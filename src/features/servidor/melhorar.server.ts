// A lógica do "Melhorar" (spec, seção 4.2):
//   1. o membro ativo, com a `conta` do pedido conferida; os tipos das telas só do admin
//      (texto_permissao, contexto_*, *_agente e resposta_onboarding) exigem admin. Senão, sem_acesso;
//   2. o texto que o filtro de segredo mudaria é recusado (segredo), sem ir à IA;
//   3. o freio em memória: 20 pedidos por minuto por conta, só para este uso (a recusa é ocupada);
//   4. o ciclo comum (pedido-ia.server.ts): as fontes da política do tipo (so_cerebro nunca chega à
//      IA do Lovable no lugar do cérebro), a reserva do uso "melhorar" (300 por dia na instalação, 100
//      por membro, tipo de custo 'consultora'), o provedor, a conferência (conferirMelhorado), a
//      entrega e o registro do custo em segundo plano.
// O prazo é de 12 s até 1.000 letras e 20 s acima. Nunca lança. O log leva só códigos; o texto não
// fica guardado.
import { FOLGA_RESPOSTA_MS } from "@/features/plataforma/consultora/ajuda.server";
import { FOLGA_RACIOCINIO } from "@/features/plataforma/consultora/modelo";

import { criarLimite } from "./limite";
import {
  conferirMelhorado,
  FOLGA_LOVABLE_MELHORAR_MS,
  instrucoesDoMelhorar,
  mensagemDoMelhorar,
  prazoServidorMelhorar,
  REGRAS_DO_TIPO,
  saidaBaseMelhorar,
  temSegredo,
  type EntradaMelhorar,
  type ErroMelhorar,
  type ResultadoMelhorar,
} from "./melhorar";
import {
  criarRelogio,
  membroAtivo,
  pedirIA,
  responderNoPrazo,
  type ContextoPedidoIA,
  type OpcoesDoCiclo,
} from "./pedido-ia.server";

export type ContextoMelhorarServidor = ContextoPedidoIA;

/** Quantos "Melhorar" a mesma conta pede por minuto (o freio em memória, além dos tetos). */
export const FREIO_MELHORAR_POR_MINUTO = 20;
const podePedirPadrao = criarLimite(FREIO_MELHORAR_POR_MINUTO);

function log(codigo: string) {
  console.warn(`[melhorar] ${codigo}`);
}

/** Os tokens de saída: um terço do limite mais a dica, e a folga do raciocínio (que conta em todos). */
export function saidaDoMelhorar(limite: number): number {
  return saidaBaseMelhorar(limite) + FOLGA_RACIOCINIO;
}

export type OpcoesMelhorar = Partial<OpcoesDoCiclo> & {
  prazoMs?: number;
  folgaRespostaMs?: number;
  /** o freio (os testes passam o deles) */
  podePedir?: (conta: string) => boolean;
};

/** O pedido do "Melhorar": a resposta assim que existe, e nunca depois do prazo mais a folga. */
export async function melhorarTextoLogica(
  ctx: ContextoMelhorarServidor,
  e: EntradaMelhorar,
  opcoes: OpcoesMelhorar = {},
): Promise<ResultadoMelhorar> {
  const prazoMs = opcoes.prazoMs ?? prazoServidorMelhorar(e.texto);
  const falha = (erro: ErroMelhorar, voltaEm?: string | null): ResultadoMelhorar =>
    voltaEm === undefined ? { ok: false, erro, geracao: e.geracao } : { ok: false, erro, voltaEm, geracao: e.geracao };
  const regra = REGRAS_DO_TIPO[e.tipo];
  // o prazo conta desde a entrada: quem pede, a chave e a reserva gastam dele
  const relogio = criarRelogio(prazoMs);
  return responderNoPrazo(
    prazoMs + (opcoes.folgaRespostaMs ?? FOLGA_RESPOSTA_MS),
    () => falha("demorou"),
    log,
    async (entregar) => {
      try {
        // 1. quem pede: membro ativo, a tela pediu por ele, e o admin nos tipos só dele
        const membro = await membroAtivo(ctx);
        if (!membro || membro.id !== e.conta) return falha("sem_acesso");
        if (regra.soAdmin && membro.papel !== "admin") return falha("sem_acesso");
        // 2. nunca se melhora um texto mutilado pelo filtro
        if (temSegredo(e.texto)) return falha("segredo");
        // 3. o freio em memória
        if (!(opcoes.podePedir ?? podePedirPadrao)(membro.id)) {
          log("freio");
          return falha("ocupada");
        }
        // 4. o ciclo
        return await pedirIA<ResultadoMelhorar>(
          {
            uso: "melhorar",
            membro: membro.id,
            politica: regra.politica,
            instrucoes: instrucoesDoMelhorar(),
            mensagem: mensagemDoMelhorar(e),
            saida: saidaDoMelhorar(e.limite),
            conferir: (texto, fonte) => {
              const c = conferirMelhorado(texto, e);
              if (!c.ok) {
                log(`conferencia_${c.erro}`);
                return falha(c.erro);
              }
              return { ok: true, texto: c.texto, dica: c.dica, fonte, geracao: e.geracao };
            },
            falha: (erro, voltaEm) => falha(erro, voltaEm),
            log,
          },
          relogio,
          {
            // a reserva só existe onde a política deixa (so_cerebro não tem): a folga vale para ela
            folgaReservaMs: opcoes.folgaReservaMs ?? FOLGA_LOVABLE_MELHORAR_MS,
            ...(opcoes.prazoBancoMs !== undefined ? { prazoBancoMs: opcoes.prazoBancoMs } : {}),
            ...(opcoes.esperaOcupadaMs !== undefined ? { esperaOcupadaMs: opcoes.esperaOcupadaMs } : {}),
            ...(opcoes.passoOcupadaMs !== undefined ? { passoOcupadaMs: opcoes.passoOcupadaMs } : {}),
          },
          entregar,
        );
      } catch {
        log("falha");
        return falha("falha");
      }
    },
  );
}
