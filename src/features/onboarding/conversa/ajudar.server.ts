// A lógica da conversa com ajuda do onboarding (spec, seção 2.5):
//   1. o admin ativo, com a `conta` do pedido conferida (o onboarding é só do admin); senão,
//      sem_acesso;
//   2. o freio em memória: 12 pedidos por minuto por conta, só para este uso (a recusa é ocupada);
//   3. o ciclo comum (servidor/pedido-ia.server.ts): as fontes da política cerebro_e_reserva, a
//      reserva do uso "conversa" (teto de 300 por dia, tipo de custo 'onboarding'), o provedor, a
//      saída presa ao pedido (lerSaidaConversa), a entrega e o registro do custo em segundo plano.
// Os prazos são os do pedido: o enviar tem 10 s no servidor, o explicar 12 s. O navegador recebe a
// resposta (ou "demorou") até o prazo mais FOLGA_RESPOSTA_MS. Nunca lança. O log leva só códigos;
// nem a mensagem nem a conversa ficam guardadas.
import { FOLGA_RESPOSTA_MS } from "@/features/plataforma/consultora/ajuda.server";
import { FOLGA_RACIOCINIO } from "@/features/plataforma/consultora/modelo";
import { criarLimite } from "@/features/servidor/limite";
import {
  criarRelogio,
  membroAtivo,
  pedirIA,
  responderNoPrazo,
  type ContextoPedidoIA,
  type ErroDoCiclo,
  type OpcoesDoCiclo,
} from "@/features/servidor/pedido-ia.server";

import {
  FOLGA_LOVABLE_CONVERSA_MS,
  instrucoesDaConversa,
  lerSaidaConversa,
  mensagemDaConversa,
  PRAZO_SERVIDOR_CONVERSA_MS,
  resultadoDaSaida,
  SAIDA_CONVERSA,
  type EntradaConversa,
  type ErroConversa,
  type ResultadoConversa,
  type TipoPedidoConversa,
} from "./ajudar";

export type ContextoConversaServidor = ContextoPedidoIA;

/** Quantos pedidos da conversa a mesma conta faz por minuto (o freio em memória, além do teto). */
export const FREIO_CONVERSA_POR_MINUTO = 12;
const podePedirPadrao = criarLimite(FREIO_CONVERSA_POR_MINUTO);

function log(codigo: string) {
  console.warn(`[conversa] ${codigo}`);
}

/** Os tokens de saída do pedido: o texto, mais a folga do raciocínio (que conta em todos). */
export function saidaDaConversa(pedido: TipoPedidoConversa): number {
  return SAIDA_CONVERSA[pedido] + FOLGA_RACIOCINIO;
}

/** A conversa não tem teto por membro (só o admin usa): o teto_membro, se vier, é o teto. */
function erroDaConversa(erro: ErroDoCiclo): ErroConversa {
  return erro === "teto_membro" ? "teto" : erro;
}

export type OpcoesConversa = Partial<OpcoesDoCiclo> & {
  prazoMs?: number;
  folgaRespostaMs?: number;
  /** o freio (os testes passam o deles) */
  podePedir?: (conta: string) => boolean;
};

/** O pedido da conversa: a resposta assim que existe, e nunca depois do prazo mais a folga. */
export async function ajudarNaConversaLogica(
  ctx: ContextoConversaServidor,
  e: EntradaConversa,
  opcoes: OpcoesConversa = {},
): Promise<ResultadoConversa> {
  const prazoMs = opcoes.prazoMs ?? PRAZO_SERVIDOR_CONVERSA_MS[e.pedido];
  const falha = (erro: ErroConversa, voltaEm?: string | null): ResultadoConversa =>
    voltaEm === undefined ? { ok: false, erro, geracao: e.geracao } : { ok: false, erro, voltaEm, geracao: e.geracao };
  // o prazo conta desde a entrada: quem pede, a chave e a reserva gastam dele
  const relogio = criarRelogio(prazoMs);
  return responderNoPrazo(
    prazoMs + (opcoes.folgaRespostaMs ?? FOLGA_RESPOSTA_MS),
    () => falha("demorou"),
    log,
    async (entregar) => {
      try {
        // 1. quem pede: o admin ativo, e a tela pediu por ele (a sessão não trocou em outra aba)
        const membro = await membroAtivo(ctx);
        if (!membro || membro.papel !== "admin" || membro.id !== e.conta) return falha("sem_acesso");
        // 2. o freio em memória
        if (!(opcoes.podePedir ?? podePedirPadrao)(membro.id)) {
          log("freio");
          return falha("ocupada");
        }
        // 3. o ciclo
        return await pedirIA<ResultadoConversa>(
          {
            uso: "conversa",
            membro: membro.id,
            politica: "cerebro_e_reserva",
            instrucoes: instrucoesDaConversa(),
            mensagem: mensagemDaConversa(e),
            saida: saidaDaConversa(e.pedido),
            conferir: (texto, fonte) => {
              const s = lerSaidaConversa(texto, e.pedido);
              if (!s) {
                log("saida_invalida");
                return falha("ia_indisponivel");
              }
              return resultadoDaSaida(s, fonte, e.geracao);
            },
            falha: (erro, voltaEm) => falha(erroDaConversa(erro), voltaEm),
            log,
          },
          relogio,
          {
            folgaReservaMs: opcoes.folgaReservaMs ?? FOLGA_LOVABLE_CONVERSA_MS[e.pedido],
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
