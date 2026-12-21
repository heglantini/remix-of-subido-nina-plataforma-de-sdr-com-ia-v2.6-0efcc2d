// A lógica da Nina de ajuda do onboarding (spec, seção 4). É uma porta
// de entrada própria, ao lado da consultora (não parametriza a perguntarConsultoraLogica):
//   1. o login e o admin ativo (só o admin faz o onboarding); senão, sem_acesso;
//   2. a fonte (escolherFontes, a mesma no estado e na pergunta): a chave do cérebro, se houver uma
//      utilizável; senão, a IA do Lovable (a LOVABLE_API_KEY do ambiente, sem chave da pessoa);
//      nenhuma, sem_ia, sem reservar nada;
//   3. a reserva no teto do dia e na trava de uma pergunta por vez, as MESMAS da consultora
//      (consultora_reservar), ANTES do provedor;
//   4. o provedor: um passo, sem ferramentas, sem repetição, até PRAZO_AJUDA_MS. Se a chave do
//      cérebro for recusada ou estiver sem crédito na hora, uma vez pela IA do Lovable, na mesma
//      reserva (se sobra tempo);
//   5. a resposta conferida (conferirAjuda: sem segredo, sem marcador desconhecido, com teto) e a
//      fonte, para a tela dizer quando é a IA do Lovable. Ela vai ao navegador já;
//   6. num finally, depois da resposta, o registro do custo (consultora_registrar), uma linha por
//      chamada, com o provedor de cada uma, em segundo plano.
// O navegador nunca espera mais que o prazo (mais uma folga), nem se o banco travar antes do modelo.
// Nunca lança: toda falha vira { ok: false, erro } com código fixo. O log leva só códigos.
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateText, wrapLanguageModel, type LanguageModel, type ModelMessage } from "ai";

import { chaveDoLovable } from "@/features/ia/lovable.server";
import type { ChaveIA } from "@/features/mensageria/nucleo/conexoes.server";
import type { PoliticaFontes } from "@/features/servidor/pedido-ia";
import type { Database, Json } from "@/integrations/supabase/types";
import { emSegundoPlano } from "@/lib/segundo-plano";

import {
  conferirAjuda,
  historicoDaAjuda,
  instrucoesDaAjuda,
  MAX_PERGUNTA_AJUDA,
  mensagemDaAjuda,
  type EntradaAjuda,
  type ErroAjuda,
  type EstadoAjuda,
  type FonteAjuda,
  type ResultadoAjuda,
} from "./ajuda";
import type { PassoUsado } from "./custo.server";
import { ateOPrazo } from "./ferramentas.server";
import { ehRecusaDoModelo, escolherModelo, LIMITE_SAIDA, opcoesDaConsultora } from "./modelo";
import { usoDoModelo } from "./uso";

type Cliente = SupabaseClient<Database>;
export type ContextoAjudaServidor = { supabase: Cliente; userId: string };

/** O prazo da pergunta inteira (as duas chamadas, se a reserva entrar). */
export const PRAZO_AJUDA_MS = 25_000;
/** A chamada pela IA do Lovable, depois da recusa da chave do cérebro, só começa se sobra isto. */
export const FOLGA_RESERVA_MS = 8_000;
/** O prazo próprio do registro do custo no banco. */
export const PRAZO_BANCO_MS = 5_000;
/** O navegador espera a resposta até o prazo da pergunta mais isto; depois, recebe "demorou". */
export const FOLGA_RESPOSTA_MS = 1_000;
/**
 * A reserva recusada como "ocupada" espera até isto, tentando de novo a cada PASSO_OCUPADA_MS: a
 * pergunta anterior da pessoa pode já ter respondido e estar só registrando o custo (o registro vem
 * depois da resposta e leva até PRAZO_BANCO_MS).
 */
export const ESPERA_OCUPADA_MS = PRAZO_BANCO_MS + 1_000;
export const PASSO_OCUPADA_MS = 500;
/** O modelo da IA do Lovable na ajuda (o recomendado e mais barato da lista). */
export const MODELO_LOVABLE_AJUDA = "anthropic/claude-haiku-5-5";

const PROVEDORES = new Set(["lovable", "anthropic", "openai", "openrouter"]);
/** Os provedores de texto que a ajuda usa (os de PROVEDORES), para o classificarErroIA. */
type ProvedorTexto = "lovable" | "anthropic" | "openai" | "openrouter";

function log(codigo: string) {
  console.warn(`[ajuda] ${codigo}`);
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const numOuNulo = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const textoOuNulo = (v: unknown) => (typeof v === "string" ? v : null);

async function adminAtivo(ctx: ContextoAjudaServidor): Promise<{ id: string } | null> {
  const r = await ctx.supabase
    .from("membros")
    .select("id, papel")
    .eq("user_id", ctx.userId)
    .eq("ativo", true)
    .maybeSingle();
  if (r.error || !r.data || r.data.papel !== "admin") return null;
  return { id: r.data.id };
}

async function clienteAdmin(): Promise<Cliente> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

export type Fonte = { chave: ChaveIA; fonte: FonteAjuda };
export type Fontes = { principal: Fonte; reserva: Fonte | null };

const fonteDe = (chave: ChaveIA): FonteAjuda => (chave.provedor === "lovable" ? "lovable" : "cerebro");

/**
 * As fontes da ajuda, na ordem: a principal e a reserva (a IA do Lovable, quando a principal é a
 * chave do cérebro de outro provedor). null = nenhuma. A mesma escolha no estado e na pergunta.
 */
export async function escolherFontes(): Promise<{ principal: Fonte; reserva: Fonte | null } | null> {
  const doLovable = chaveDoLovable();
  const lovable: Fonte | null = doLovable
    ? {
        chave: { id: "lovable", provedor: "lovable", modelo: MODELO_LOVABLE_AJUDA, workspace_id: null, chave: doLovable },
        fonte: "lovable",
      }
    : null;
  let cerebro: ChaveIA | null = null;
  let semCredito = false;
  try {
    const { lerChaveUtilizavel } = await import("@/features/mensageria/ia/chaves.server");
    const lida = await lerChaveUtilizavel("resposta");
    if (lida.ok && PROVEDORES.has(lida.chave.provedor)) {
      cerebro = lida.chave;
      semCredito = lida.status === "sem_credito";
    }
  } catch {
    // a chave não pôde ser lida (banco, cifra): segue sem ela
    log("chave_ilegivel");
  }
  if (cerebro && !(semCredito && lovable)) {
    const principal: Fonte = { chave: cerebro, fonte: fonteDe(cerebro) };
    return { principal, reserva: cerebro.provedor !== "lovable" ? lovable : null };
  }
  if (lovable) return { principal: lovable, reserva: null };
  if (cerebro) return { principal: { chave: cerebro, fonte: fonteDe(cerebro) }, reserva: null };
  return null;
}

/**
 * As fontes de um texto pela política dele (spec, seção 5.1). null =
 * nenhuma (sem_ia).
 * - cerebro_e_reserva: a escolha de hoje (escolherFontes), sem mudança.
 * - so_cerebro (textos com dados de leads): só a chave do cérebro, como a conversa com o lead usa.
 *   Sem chave utilizável, ou com um provedor fora dos de texto: null, e nunca a IA do Lovable no
 *   lugar dela. Com a chave sem crédito, ela mesma (a falha volta como ia_indisponivel). O cérebro
 *   que já é a IA do Lovable vale: é para onde as conversas já vão.
 */
export async function fontesDoTexto(politica: PoliticaFontes): Promise<Fontes | null> {
  if (politica === "cerebro_e_reserva") return escolherFontes();
  try {
    const { lerChaveUtilizavel } = await import("@/features/mensageria/ia/chaves.server");
    const lida = await lerChaveUtilizavel("resposta");
    if (!lida.ok || !PROVEDORES.has(lida.chave.provedor)) return null;
    return { principal: { chave: lida.chave, fonte: fonteDe(lida.chave) }, reserva: null };
  } catch {
    // a chave não pôde ser lida (banco, cifra): sem cérebro, sem IA
    log("chave_ilegivel");
    return null;
  }
}

type Chamada = { provedor: ChaveIA["provedor"]; usado: PassoUsado };

/** Uma pergunta ao modelo de uma fonte: o mais barato do provedor; se ele for recusado, o do cérebro. */
async function chamar(
  f: Fonte,
  mensagens: ModelMessage[],
  sinal: AbortSignal,
  chamadas: Chamada[],
): Promise<string> {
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
        instructions: instrucoesDaAjuda(),
        messages: mensagens,
        maxOutputTokens: LIMITE_SAIDA,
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

type OpcoesAjuda = {
  prazoMs?: number;
  prazoBancoMs?: number;
  folgaReservaMs?: number;
  folgaRespostaMs?: number;
  esperaOcupadaMs?: number;
  passoOcupadaMs?: number;
};

/**
 * A pergunta da ajuda. A resposta volta assim que existe (antes do registro do custo), e nunca
 * depois do prazo mais FOLGA_RESPOSTA_MS: a leitura de quem pergunta, a da chave e a reserva também
 * podem travar. O trabalho segue até o registro mesmo depois da resposta ou com a aba fechada
 * (waitUntil); passado o prazo, ele não chama o modelo.
 */
export async function perguntarAjudaLogica(
  ctx: ContextoAjudaServidor,
  e: EntradaAjuda,
  opcoes: OpcoesAjuda = {},
): Promise<ResultadoAjuda> {
  let entregar: (r: ResultadoAjuda) => void = () => {};
  const pronta = new Promise<ResultadoAjuda>((ok) => {
    entregar = ok;
  });
  const trabalho = perguntar(ctx, e, opcoes, (r) => entregar(r));
  emSegundoPlano(trabalho);
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const esgotou = new Promise<ResultadoAjuda>((ok) => {
    relogio = setTimeout(
      () => {
        log("resposta_demorou");
        ok({ ok: false, erro: "demorou", geracao: e.geracao });
      },
      (opcoes.prazoMs ?? PRAZO_AJUDA_MS) + (opcoes.folgaRespostaMs ?? FOLGA_RESPOSTA_MS),
    );
  });
  try {
    return await Promise.race([pronta, trabalho, esgotou]);
  } finally {
    clearTimeout(relogio);
  }
}

async function perguntar(
  ctx: ContextoAjudaServidor,
  e: EntradaAjuda,
  opcoes: OpcoesAjuda,
  entregar: (r: ResultadoAjuda) => void,
): Promise<ResultadoAjuda> {
  const geracao = e.geracao;
  const falha = (
    erro: ErroAjuda,
    extra: Partial<Extract<ResultadoAjuda, { ok: false }>> = {},
  ): ResultadoAjuda => ({ ok: false, erro, geracao, ...extra });
  const pergunta = e.pergunta.trim();
  if (!pergunta || pergunta.length > MAX_PERGUNTA_AJUDA) return falha("pergunta_invalida");
  // o prazo conta desde a entrada: quem pergunta, a chave e a reserva gastam dele, e o modelo só tem
  // o que sobrou (nenhuma chamada ao modelo começa depois do prazo)
  const prazoMs = opcoes.prazoMs ?? PRAZO_AJUDA_MS;
  const sinal = AbortSignal.timeout(prazoMs);
  const fim = performance.now() + prazoMs;
  const venceu = () => sinal.aborted || performance.now() >= fim;
  try {
    // 1. quem pergunta
    const membro = await adminAtivo(ctx);
    if (!membro) return falha("sem_acesso");
    // a tela perguntou por outra conta (a sessão trocou em outra aba): nada da conversa dela segue
    if (e.conta !== membro.id) return falha("sem_acesso");

    // 2. a fonte
    const fontes = await escolherFontes();
    if (!fontes) return falha("sem_ia");
    // sem reserva ainda: o prazo vencido não deixa nada a registrar
    if (venceu()) return falha("demorou");

    // 3. a reserva, antes do provedor (o teto e a trava da consultora)
    const admin = await clienteAdmin();
    const reservar = () => admin.rpc("consultora_reservar", { p_membro: membro.id });
    const ocupada = (x: Awaited<ReturnType<typeof reservar>>) => !x.error && obj(x.data)["motivo"] === "ocupada";
    let reserva = await reservar();
    // a anterior pode estar só registrando o custo: espera um pouco por ela, dentro do prazo. A espera
    // é contada no relógio (as tentativas lentas gastam dela), não pela soma das pausas
    const passo = opcoes.passoOcupadaMs ?? PASSO_OCUPADA_MS;
    const espera = opcoes.esperaOcupadaMs ?? ESPERA_OCUPADA_MS;
    const desde = performance.now();
    while (ocupada(reserva) && !venceu()) {
      const resta = espera - (performance.now() - desde);
      if (resta <= 0) break;
      await new Promise((ok) => setTimeout(ok, Math.min(passo, resta)));
      if (venceu() || performance.now() - desde >= espera) break;
      reserva = await reservar();
    }
    if (reserva.error) {
      log("reserva_falhou");
      return /sem_acesso/.test(reserva.error.message ?? "") ? falha("sem_acesso") : falha("falha");
    }
    const r = obj(reserva.data);
    if (r["ok"] !== true) {
      if (r["motivo"] === "teto") return falha("teto", { voltaEm: textoOuNulo(r["voltaEm"]), restantes: 0 });
      if (r["motivo"] === "ocupada") return falha("ocupada");
      return falha("falha");
    }
    const idPergunta = String(r["pergunta"]);
    const restantes = numOuNulo(r["restantes"]);

    // 4. o provedor
    const mensagens: ModelMessage[] = [
      ...historicoDaAjuda(e.historico),
      { role: "user", content: mensagemDaAjuda(pergunta, e.contexto, new Date()) },
    ];
    const chamadas: Chamada[] = [];
    let usada = fontes.principal;
    let texto: string | null = null;
    let erroFinal: ErroAjuda | null = null;
    // 5. a resposta conferida
    const resposta = (): ResultadoAjuda => {
      if (erroFinal || texto === null) return falha(erroFinal ?? "ia_indisponivel", { restantes });
      const c = conferirAjuda(texto);
      if (!c.ok) log("resposta_vazia");
      return { ok: true, texto: c.texto, guias: c.guias, conferida: c.ok, fonte: usada.fonte, restantes, geracao };
    };
    let resultado: ResultadoAjuda | null = null;
    const { classificarErroIA } = await import("@/features/mensageria/ia/erros");
    try {
      try {
        // a reserva já foi feita: o prazo vencido segue até o registro, como "falhou"
        if (venceu()) throw new Error("prazo");
        texto = await chamar(fontes.principal, mensagens, sinal, chamadas);
      } catch (erro) {
        if (venceu() || !fontes.reserva) throw erro;
        const classe = classificarErroIA(erro, fontes.principal.chave.provedor as ProvedorTexto);
        const sobra = fim - performance.now();
        if (
          (classe.motivo !== "chave_invalida" && classe.motivo !== "sem_credito") ||
          sobra < (opcoes.folgaReservaMs ?? FOLGA_RESERVA_MS)
        )
          throw erro;
        log(`reserva_lovable_${classe.codigo}`);
        usada = fontes.reserva;
        texto = await chamar(fontes.reserva, mensagens, sinal, chamadas);
      }
      if (venceu()) {
        texto = null;
        erroFinal = "demorou";
      }
    } catch (erro) {
      if (venceu()) erroFinal = "demorou";
      else {
        const classe = classificarErroIA(erro, usada.chave.provedor as ProvedorTexto);
        log(`provedor_${classe.codigo}`);
        erroFinal = "ia_indisponivel";
      }
    } finally {
      // a resposta vai ao navegador antes do registro
      resultado = resposta();
      entregar(resultado);
      // 6. o custo real, sempre (até a pergunta que falhou pode ter custado)
      const feitas = [...chamadas];
      try {
        await ateOPrazo(
          (async () => {
            const { linhasDeCusto } = await import("./custo.server");
            const linhas: Json[] = [];
            for (const provedor of [...new Set(feitas.map((c) => c.provedor))]) {
              const desta = feitas.filter((c) => c.provedor === provedor).map((c) => c.usado);
              linhas.push(...(await linhasDeCusto(provedor, desta)));
            }
            // a numeração dos passos segue a ordem das chamadas da pergunta
            const numeradas = linhas.slice(0, 8).map((l, i) => ({ ...(l as Record<string, Json>), passo: i + 1 }));
            const respondida = texto !== null && erroFinal === null && numeradas.length > 0;
            const reg = await admin.rpc("consultora_registrar", {
              p_pergunta: idPergunta,
              p_resultado: respondida ? "respondida" : "falhou",
              p_chamadas: numeradas as Json,
            });
            if (reg.error) log("registro_falhou");
          })(),
          AbortSignal.timeout(opcoes.prazoBancoMs ?? PRAZO_BANCO_MS),
          "registro",
        );
      } catch (erro) {
        log(erro instanceof Error && erro.message === "prazo" ? "registro_demorou" : "registro_falhou");
      }
    }
    return resultado;
  } catch {
    log("falha");
    return falha("falha");
  }
}

/** Se a ajuda atende agora, por qual fonte, e quantas perguntas restam (a tela pergunta ao abrir). */
export async function estadoAjudaLogica(ctx: ContextoAjudaServidor): Promise<EstadoAjuda> {
  try {
    const membro = await adminAtivo(ctx);
    if (!membro) return { ok: false, erro: "sem_acesso" };
    const fontes = await escolherFontes();
    if (!fontes) return { ok: true, disponivel: false, fonte: null, motivo: "sem_ia", restantes: null };
    const admin = await clienteAdmin();
    const uso = await admin.rpc("consultora_uso", { p_membro: membro.id });
    if (uso.error) return { ok: false, erro: "falha" };
    const restantes = numOuNulo(obj(uso.data)["restantes"]);
    if (restantes !== null && restantes <= 0)
      return { ok: true, disponivel: false, fonte: fontes.principal.fonte, motivo: "teto", restantes: 0 };
    return { ok: true, disponivel: true, fonte: fontes.principal.fonte, motivo: null, restantes };
  } catch {
    return { ok: false, erro: "falha" };
  }
}
