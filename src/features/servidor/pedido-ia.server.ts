// O ciclo de um pedido curto à IA, o mesmo da conversa com ajuda do onboarding (ajudarNaConversa) e do
// "Melhorar" (melhorarTexto) (spec, seções 5 e 6.3). É o ciclo da
// ajuda das etapas (consultora/ajuda.server.ts), com a reserva própria (nina_ia_reservar) no lugar da
// da consultora:
//   1. as fontes pela política do texto (fontesDoTexto); nenhuma, sem_ia, sem reservar nada;
//   2. a reserva no teto do dia e na trava de um pedido por vez (nina_ia_reservar), ANTES do
//      provedor. "ocupada" espera até ESPERA_OCUPADA_MS, em passos de PASSO_OCUPADA_MS: o pedido
//      anterior da pessoa pode estar só registrando o custo;
//   3. o provedor: o modelo mais barato do provedor (escolherModelo), sem ferramentas, sem repetição
//      (maxRetries 0), com o sinal de aborto preso ao prazo do pedido. A única repetição: o modelo
//      barato recusado tenta o do cérebro. Com a chave do cérebro recusada ou sem crédito, uma vez
//      pela reserva da política (a IA do Lovable), se sobra tempo;
//   4. a resposta conferida pela feature vai ao navegador ANTES do registro;
//   5. o registro do custo (nina_ia_registrar), em segundo plano, com uma cópia das chamadas feitas
//      até a entrega e o prazo próprio. O adaptador (linhasDoRegistro) olha cada chamada antes do
//      custo: a de uso completo vai ao linhasDeCusto da consultora; a de uso faltando vira a linha
//      sem_preco, com custo nulo e os tokens que faltam nulos.
// Nunca lança: toda falha vira o resultado de falha da feature. O log leva só códigos. Nada do texto
// fica guardado.
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateText, wrapLanguageModel, type LanguageModel } from "ai";

import type { ChaveIA } from "@/features/mensageria/nucleo/conexoes.server";
import {
  ESPERA_OCUPADA_MS,
  fontesDoTexto,
  PASSO_OCUPADA_MS,
  PRAZO_BANCO_MS,
  type Fonte,
} from "@/features/plataforma/consultora/ajuda.server";
import type { PassoUsado } from "@/features/plataforma/consultora/custo.server";
import { ateOPrazo } from "@/features/plataforma/consultora/ferramentas.server";
import { ehRecusaDoModelo, escolherModelo, opcoesDaConsultora } from "@/features/plataforma/consultora/modelo";
import { usoDoModelo } from "@/features/plataforma/consultora/uso";
import type { Database, Json } from "@/integrations/supabase/types";
import { emSegundoPlano } from "@/lib/segundo-plano";

import type { FonteIA, PoliticaFontes } from "./pedido-ia";

type Cliente = SupabaseClient<Database>;
export type ContextoPedidoIA = { supabase: Cliente; userId: string };

/** O uso da reserva: a conversa com ajuda do onboarding, ou o "Melhorar". */
export type UsoIA = "conversa" | "melhorar";

/** As falhas do ciclo. A feature as traduz para os erros dela. */
export type ErroDoCiclo =
  | "sem_ia"
  | "sem_acesso"
  | "teto"
  | "teto_membro"
  | "ocupada"
  | "demorou"
  | "ia_indisponivel"
  | "falha";

/** Os provedores de texto (os de PROVEDORES da ajuda), para o classificarErroIA. */
type ProvedorTexto = "lovable" | "anthropic" | "openai" | "openrouter";

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const textoOuNulo = (v: unknown) => (typeof v === "string" ? v : null);

/* ---------- o relógio do pedido ---------- */

/** O prazo do pedido, contado desde a entrada: quem pede, a chave e a reserva gastam dele. */
export interface Relogio {
  /** aborta no prazo: a chamada ao modelo para aí */
  sinal: AbortSignal;
  venceu(): boolean;
  /** quanto sobra, em ms */
  sobra(): number;
}

export function criarRelogio(prazoMs: number): Relogio {
  const sinal = AbortSignal.timeout(prazoMs);
  const fim = performance.now() + prazoMs;
  return {
    sinal,
    venceu: () => sinal.aborted || performance.now() >= fim,
    sobra: () => fim - performance.now(),
  };
}

/**
 * O resultado assim que existe (antes do registro do custo), e nunca depois de `limiteMs`: a leitura
 * de quem pede, a da chave e a reserva também podem travar. O trabalho segue até o registro mesmo
 * depois da resposta ou com a aba fechada (waitUntil).
 */
export async function responderNoPrazo<R>(
  limiteMs: number,
  demorou: () => R,
  log: (codigo: string) => void,
  trabalho: (entregar: (r: R) => void) => Promise<R>,
): Promise<R> {
  let entregar: (r: R) => void = () => {};
  const pronta = new Promise<R>((ok) => {
    entregar = ok;
  });
  const t = trabalho((r) => entregar(r));
  emSegundoPlano(t);
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const esgotou = new Promise<R>((ok) => {
    relogio = setTimeout(() => {
      log("resposta_demorou");
      ok(demorou());
    }, limiteMs);
  });
  try {
    return await Promise.race([pronta, t, esgotou]);
  } finally {
    clearTimeout(relogio);
  }
}

/* ---------- quem pede ---------- */

export type MembroAtivo = { id: string; papel: "admin" | "atendente" };

/**
 * O membro ativo da sessão (a mesma pergunta da eh_membro), com o papel, numa leitura só, como na
 * consultora. A `conta` do pedido se confere contra o id dele (contaDoPedidoConfere). null = sem
 * acesso (sem membro, inativo ou a leitura falhou).
 */
export async function membroAtivo(ctx: ContextoPedidoIA): Promise<MembroAtivo | null> {
  try {
    const r = await ctx.supabase
      .from("membros")
      .select("id, papel")
      .eq("user_id", ctx.userId)
      .eq("ativo", true)
      .maybeSingle();
    if (r.error || !r.data) return null;
    return { id: r.data.id, papel: r.data.papel === "admin" ? "admin" : "atendente" };
  } catch {
    return null;
  }
}

async function clienteAdmin(): Promise<Cliente> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/* ---------- o custo ---------- */

/** Uma chamada que o provedor respondeu, com o uso guardado no instante da resposta. */
export type Chamada = { provedor: ChaveIA["provedor"]; usado: PassoUsado };

function idDoPedido(usado: PassoUsado): string | null {
  const h = usado.passo.response.headers ?? {};
  return h["request-id"] ?? h["x-request-id"] ?? (usado.passo.response.id || null);
}

const numeroOuNulo = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * As linhas da nina_ia_registrar, uma por chamada, numeradas de 1 a 8 na ordem das chamadas. O uso
 * completo (entrada e saída em número) vai ao linhasDeCusto da consultora. O uso faltando não passa
 * por ele (que conta a falta como zero): a linha sai aqui, com os tokens que vieram, os que faltam
 * nulos, custo nulo e sem_preco. Falta de informação não vira custo zero.
 */
export async function linhasDoRegistro(chamadas: readonly Chamada[]): Promise<Json[]> {
  const { limparUsoBruto } = await import("@/features/mensageria/ia/custo.server");
  const { linhasDeCusto } = await import("@/features/plataforma/consultora/custo.server");
  const linhas: Json[] = [];
  for (const c of chamadas.slice(0, 8)) {
    const u = c.usado.passo.usage;
    if (numeroOuNulo(u.inputTokens) !== null && numeroOuNulo(u.outputTokens) !== null) {
      linhas.push(...(await linhasDeCusto(c.provedor, [c.usado])));
      continue;
    }
    linhas.push({
      provedor: c.provedor,
      modelo: c.usado.modelo,
      passo: 0,
      tokens_entrada: numeroOuNulo(u.inputTokens),
      tokens_cache_leitura: numeroOuNulo(u.inputTokenDetails?.cacheReadTokens),
      tokens_cache_escrita: numeroOuNulo(u.inputTokenDetails?.cacheWriteTokens),
      tokens_saida: numeroOuNulo(u.outputTokens),
      tokens_raciocinio: numeroOuNulo(u.outputTokenDetails?.reasoningTokens),
      custo_usd: null,
      custo_origem: "sem_preco",
      preco_id: null,
      request_id: idDoPedido(c.usado),
      uso_bruto: limparUsoBruto(u.raw ?? null),
    });
  }
  return linhas.map((l, i) => ({ ...(l as Record<string, Json>), passo: i + 1 }));
}

/* ---------- a chamada ---------- */

type Prompt = {
  instrucoes: string;
  mensagem: string;
  /** os tokens de saída da chamada: o texto mais a folga do raciocínio */
  saida: number;
};

/** Um pedido ao modelo de uma fonte: o mais barato do provedor; se ele for recusado, o do cérebro. */
async function chamar(f: Fonte, p: Prompt, sinal: AbortSignal, chamadas: Chamada[], log: (c: string) => void): Promise<string> {
  const { criarModelo, opcoesDoProvedor } = await import("@/features/mensageria/ia/modelo.server");
  const { provedor } = f.chave;
  const medido = (modelo: string): LanguageModel =>
    wrapLanguageModel({
      model: criarModelo({ ...f.chave, modelo }) as Parameters<typeof wrapLanguageModel>[0]["model"],
      middleware: {
        specificationVersion: "v4",
        // o custo de cada chamada, guardado no instante em que o provedor responde
        wrapGenerate: async ({ doGenerate }) => {
          const r = await doGenerate();
          chamadas.push({
            provedor,
            usado: {
              modelo,
              passo: {
                usage: usoDoModelo(r.usage),
                providerMetadata: r.providerMetadata,
                response: { id: r.response?.id, headers: r.response?.headers },
              },
            },
          });
          return r;
        },
      },
    });
  const pedir = async (modelo: string) => {
    const r = await ateOPrazo(
      generateText({
        model: medido(modelo),
        instructions: p.instrucoes,
        messages: [{ role: "user", content: p.mensagem }],
        maxOutputTokens: p.saida,
        maxRetries: 0,
        abortSignal: sinal,
        providerOptions: opcoesDaConsultora(provedor, modelo, opcoesDoProvedor({ provedor, modelo })),
      }),
      sinal,
      "geracao",
    );
    return r.text;
  };
  const escolha = escolherModelo(provedor, f.chave.modelo);
  const antes = chamadas.length;
  try {
    return await pedir(escolha.modelo);
  } catch (erro) {
    if (!escolha.doCerebro && chamadas.length === antes && !sinal.aborted && ehRecusaDoModelo(erro)) {
      log("modelo_recusado");
      return await pedir(f.chave.modelo);
    }
    throw erro;
  }
}

/* ---------- o ciclo ---------- */

export type OpcoesDoCiclo = {
  /** a reserva da política (a IA do Lovable) só começa se sobra isto */
  folgaReservaMs: number;
  prazoBancoMs?: number;
  esperaOcupadaMs?: number;
  passoOcupadaMs?: number;
};

export interface PedidoIA<R extends { ok: boolean }> extends Prompt {
  uso: UsoIA;
  /** o id do membro que pede (já conferido com a conta do pedido) */
  membro: string;
  politica: PoliticaFontes;
  /** a resposta do modelo conferida, com a fonte que respondeu: o resultado, bom ou de falha */
  conferir: (texto: string, fonte: FonteIA) => R;
  /** o resultado de uma falha do ciclo */
  falha: (erro: ErroDoCiclo, voltaEm?: string | null) => R;
  log: (codigo: string) => void;
}

/**
 * O ciclo inteiro: fontes, reserva, provedor, conferência, entrega e registro. Devolve o resultado
 * depois do registro; `entregar` recebe o mesmo resultado antes dele.
 */
export async function pedirIA<R extends { ok: boolean }>(
  p: PedidoIA<R>,
  relogio: Relogio,
  opcoes: OpcoesDoCiclo,
  entregar: (r: R) => void,
): Promise<R> {
  const { log, falha } = p;
  try {
    // 1. as fontes
    const fontes = await fontesDoTexto(p.politica);
    if (!fontes) return falha("sem_ia");
    // sem reserva ainda: o prazo vencido não deixa nada a registrar
    if (relogio.venceu()) return falha("demorou");

    // 2. a reserva, antes do provedor
    const admin = await clienteAdmin();
    const reservar = () => admin.rpc("nina_ia_reservar", { p_membro: p.membro, p_uso: p.uso });
    const ocupada = (x: Awaited<ReturnType<typeof reservar>>) => !x.error && obj(x.data)["motivo"] === "ocupada";
    let reserva = await reservar();
    // a espera é contada no relógio (as tentativas lentas gastam dela), não pela soma das pausas
    const passo = opcoes.passoOcupadaMs ?? PASSO_OCUPADA_MS;
    const espera = opcoes.esperaOcupadaMs ?? ESPERA_OCUPADA_MS;
    const desde = performance.now();
    while (ocupada(reserva) && !relogio.venceu()) {
      const resta = espera - (performance.now() - desde);
      if (resta <= 0) break;
      await new Promise((ok) => setTimeout(ok, Math.min(passo, resta)));
      if (relogio.venceu() || performance.now() - desde >= espera) break;
      reserva = await reservar();
    }
    if (reserva.error) {
      log("reserva_falhou");
      return /sem_acesso/.test(reserva.error.message ?? "") ? falha("sem_acesso") : falha("falha");
    }
    const r = obj(reserva.data);
    if (r["ok"] !== true) {
      const motivo = r["motivo"];
      if (motivo === "teto" || motivo === "teto_membro") return falha(motivo, textoOuNulo(r["voltaEm"]));
      if (motivo === "ocupada") return falha("ocupada");
      return falha("falha");
    }
    const idReserva = String(r["reserva"]);

    // 3. o provedor
    const chamadas: Chamada[] = [];
    let usada = fontes.principal;
    let texto: string | null = null;
    let erroFinal: ErroDoCiclo | null = null;
    let resultado: R | null = null;
    const { classificarErroIA } = await import("@/features/mensageria/ia/erros");
    try {
      try {
        // a reserva já foi feita: o prazo vencido segue até o registro, como "falhou"
        if (relogio.venceu()) throw new Error("prazo");
        texto = await chamar(fontes.principal, p, relogio.sinal, chamadas, log);
      } catch (erro) {
        if (relogio.venceu() || !fontes.reserva) throw erro;
        const classe = classificarErroIA(erro, fontes.principal.chave.provedor as ProvedorTexto);
        if (
          (classe.motivo !== "chave_invalida" && classe.motivo !== "sem_credito") ||
          relogio.sobra() < opcoes.folgaReservaMs
        )
          throw erro;
        log(`reserva_lovable_${classe.codigo}`);
        usada = fontes.reserva;
        texto = await chamar(fontes.reserva, p, relogio.sinal, chamadas, log);
      }
      // a resposta que chega depois do prazo é ignorada
      if (relogio.venceu()) {
        texto = null;
        erroFinal = "demorou";
      }
    } catch (erro) {
      if (relogio.venceu()) erroFinal = "demorou";
      else {
        const classe = classificarErroIA(erro, usada.chave.provedor as ProvedorTexto);
        log(`provedor_${classe.codigo}`);
        erroFinal = "ia_indisponivel";
      }
    } finally {
      // 4. a resposta vai ao navegador antes do registro
      try {
        resultado = erroFinal || texto === null ? falha(erroFinal ?? "ia_indisponivel") : p.conferir(texto, usada.fonte);
      } catch {
        log("conferencia_falhou");
        resultado = falha("ia_indisponivel");
      }
      entregar(resultado);
      // 5. o custo real, sempre (até o pedido que falhou pode ter custado)
      await registrar(admin, idReserva, resultado.ok, [...chamadas], opcoes.prazoBancoMs ?? PRAZO_BANCO_MS, log);
    }
    return resultado;
  } catch {
    log("falha");
    return falha("falha");
  }
}

async function registrar(
  admin: Cliente,
  reserva: string,
  respondeu: boolean,
  feitas: readonly Chamada[],
  prazoBancoMs: number,
  log: (codigo: string) => void,
): Promise<void> {
  try {
    await ateOPrazo(
      (async () => {
        const linhas = await linhasDoRegistro(feitas);
        // a reserva só fecha como respondida com ao menos uma chamada (a regra da nina_ia_registrar)
        const reg = await admin.rpc("nina_ia_registrar", {
          p_reserva: reserva,
          p_resultado: respondeu && linhas.length > 0 ? "respondida" : "falhou",
          p_chamadas: linhas as Json,
        });
        if (reg.error) log("registro_falhou");
      })(),
      AbortSignal.timeout(prazoBancoMs),
      "registro",
    );
  } catch (erro) {
    log(erro instanceof Error && erro.message === "prazo" ? "registro_demorou" : "registro_falhou");
  }
}

