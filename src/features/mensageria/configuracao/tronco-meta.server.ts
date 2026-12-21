// O tronco da Meta (as ligações pelo WhatsApp) visto pela reconciliação de quem atende
// (spec, seção 9.9, e P2-2 da revisão 1 do PR 2): o canal vivo agora e o espelho
// do agente ligado ao tronco. O Atender de hoje (agentes-ligacao.server.ts) usa o mesmo espelho; a
// porta da telefonia (PortaNina.canalMeta e espelharMeta) liga nestas duas na produção.
import { lerAgente } from "../ligacoes/agentes-banco.server";
import { lerLigacoesGravadas } from "../ligacoes/gravadas";
import type { LigacoesGravadas } from "../ligacoes/tipos";
import { conexaoAtiva } from "../nucleo/conexoes.server";
import { gravarLigacoes } from "./ligacoes-banco.server";

/** As tentativas contra a trava das ligações (a mesma conta de agentes-ligacao.server.ts). */
const TENTATIVAS = 4;

/**
 * Um ISO novo para atualizadaEm, sempre depois do anterior (a trava das ligações compara): nunca
 * volta a um valor já gravado, como o de configuracao/ligacoes.server.ts.
 */
function carimbo(anterior = ""): string {
  const antes = Date.parse(anterior);
  const agora = Date.now();
  return new Date(Number.isFinite(antes) ? Math.max(agora, antes + 1) : agora).toISOString();
}

/**
 * O canal da Meta vivo agora: a conexão ativa com as ligações em "ativa" e o tronco criado. null =
 * sem o canal. Lança se o banco falhar.
 */
export async function canalMetaDasLigacoes(): Promise<{
  conexaoId: string;
  troncoId: string;
} | null> {
  const conexao = await conexaoAtiva();
  const l = conexao ? lerLigacoesGravadas(conexao.parametros) : null;
  if (!conexao || !l || l.situacao !== "ativa" || !l.eleven.troncoId) return null;
  return { conexaoId: conexao.id, troncoId: l.eleven.troncoId };
}

/**
 * parametros.ligacoes.eleven.agenteId passa a ser o agente ligado ao tronco (L24), com a trava do
 * atualizadaEm: perdeu, relê e tenta de novo. Para sem gravar quando não há mais o que espelhar:
 * as ligações não estão mais ativas (a desmontagem cuida dos dois agentes), ou a linha não atende
 * mais (uma troca posterior, que espelha o dela). false = desistiu (a trava foi disputada demais).
 * Com `troncoId` (a reconciliação da telefonia, AE1 da revisão 10 da spec), só espelha se o tronco
 * ainda é o que o GET dela leu: outro tronco = false, sem gravar. Lança se o banco falhar.
 */
export async function espelharAgenteDoTronco(
  conexaoId: string,
  linhaId: string | null,
  idExterno: string,
  troncoId?: string,
): Promise<boolean> {
  for (let i = 0; i < TENTATIVAS; i++) {
    const conexao = await conexaoAtiva();
    const l = conexao?.id === conexaoId ? lerLigacoesGravadas(conexao.parametros) : null;
    if (!l || l.situacao !== "ativa") return true;
    if (troncoId !== undefined && l.eleven.troncoId !== troncoId) return false;
    if (l.eleven.agenteId === idExterno) return true;
    // sem linhaId (a reconciliação da telefonia), quem atende é relido por ela depois de espelhar
    if (linhaId !== null && !(await lerAgente(linhaId))?.atende) return true;
    const novo: LigacoesGravadas = {
      ...l,
      eleven: { ...l.eleven, agenteId: idExterno },
      atualizadaEm: carimbo(l.atualizadaEm),
    };
    if (await gravarLigacoes(conexaoId, novo, l.atualizadaEm)) return true;
  }
  return false;
}
