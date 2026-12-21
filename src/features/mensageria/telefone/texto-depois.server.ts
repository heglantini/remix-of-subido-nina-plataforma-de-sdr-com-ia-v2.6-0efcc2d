// O texto depois da ligação por telefone (spec, seção 9.5, com o R3, o S1 e o U1).
//
// textoDepoisAlcanca: a Nina consegue mandar texto, depois da ligação, para o mesmo número que falou
// na ligação? Só com as quatro: uma conexão de texto ativa; a janela aberta (na Meta, 24 h desde a
// última fala do lead por esta conexão, porque a ligação por telefone não abre a janela, T7, e só
// com um identificador telefone na ficha nesta conexão, Y3 com o P1-9); o destino que o gateway ativo escolheria é um telefone com a mesma forma
// canônica brasileira do número da ligação (LID, BSUID e a conversa da Zernio não provam o número;
// o número de fora do Brasil não tem forma canônica, Y2); e o número não é fixo do Brasil. A mesma
// função dá a linha "Por escrito depois da ligação" do início, a decisão do pós-chamada e a
// conferência da rodada pós-telefone pura.
import type { Identificador } from "../nucleo/tipos";
import { ehFixoBR, telefoneCanonico } from "./numero";
import type { JanelaDoContato, PortaNina } from "./portas";

/** A janela da Meta para texto livre. */
export const JANELA_META_MS = 24 * 60 * 60 * 1000;

export type Alcance = { alcanca: boolean; conexaoId: string | null };

const NAO: Alcance = { alcanca: false, conexaoId: null };

/**
 * O identificador que o gateway usaria: todos escolhem o primeiro telefone em dígitos (Meta em
 * gateways/meta/index.ts, Evolution em gateways/evolution/index.ts, Z-API em gateways/zapi/api.ts).
 * A Zernio fala pela conversa dela, que não prova o número: null.
 */
export function telefoneDoDestino(
  gateway: string,
  destino: readonly Identificador[],
): string | null {
  if (gateway === "zernio") return null;
  const tel = destino.find((d) => d.tipo === "telefone" && /^\d{5,20}$/.test(d.valor.trim()));
  return tel ? tel.valor.trim() : null;
}

/** Nunca lança: a leitura que falha conta como "não alcança". */
export async function textoDepoisAlcanca(
  nina: PortaNina,
  conversaId: string,
  numeroExterno: string | null,
  agoraMs: number,
): Promise<Alcance> {
  try {
    return await alcanceOuErro(nina, conversaId, numeroExterno, agoraMs);
  } catch {
    return NAO;
  }
}

/**
 * O mesmo cálculo, mas o erro de leitura lança: a rodada pós-telefone pura (seção 9.5) confere de
 * novo antes de gerar e, com o banco fora, falha como passageira em vez de perder o texto.
 */
export async function alcanceOuErro(
  nina: PortaNina,
  conversaId: string,
  numeroExterno: string | null,
  agoraMs: number,
): Promise<Alcance> {
  // a entrada genérica não tem número; o de fora do Brasil não tem forma canônica (Y2): nunca
  const alvo = telefoneCanonico(numeroExterno);
  if (!alvo || ehFixoBR(alvo)) return NAO;
  const conexao = await nina.conexaoAtiva();
  if (!conexao) return NAO;
  const destino = await nina.destinoDoContato(conversaId, conexao.id);
  const tel = telefoneDoDestino(conexao.gateway, destino);
  if (!tel || telefoneCanonico(tel) !== alvo) return NAO;
  if (conexao.gateway === "meta") {
    const janela = await nina.janelaDoContato(conversaId, conexao.id);
    if (!provaDaJanelaMeta(janela, conexao.id, alvo, agoraMs)) return NAO;
  }
  return { alcanca: true, conexaoId: conexao.id };
}

/**
 * Y3 (com o P1-9 do PR 1) e P2-5: a janela da Meta só se atribui ao número que ligou quando a ficha
 * tem exatamente um identificador `telefone` NESTA conexão, com a forma canônica dele, e o lead falou
 * nesta conversa por esta conexão nas últimas 24 h. A fala por outra conexão (outro gateway, ou a
 * mesma Meta antes de trocar) não prova nada. Desde a v2.1 (9ª revisão do Sol no PR #75), só a fala
 * do próprio número: a fala e a ligação do lead contam pelo autor gravado (`falas[alvo]`); B, que
 * escreve pelo BSUID da ficha de A com o telefone dele, não abre a janela de A. As de antes da v2.1
 * (sem autor) contam para qualquer número (`ultimaSemAutorEm`), como antes. A ligação da empresa
 * atendida conta pelo número discado, gravado na bolha dela (10ª revisão): o Ligar que disca para B,
 * na ficha de A, não abre a janela de A. A mesma regra do banco (a telefone_janela_vale).
 */
export function provaDaJanelaMeta(
  janela: JanelaDoContato,
  conexaoId: string,
  alvo: string,
  agoraMs: number,
): boolean {
  const daConexao = janela.telefones.filter((t) => t.conexaoId === conexaoId);
  if (daConexao.length !== 1 || telefoneCanonico(daConexao[0]!.valor) !== alvo) return false;
  const doNumero = Object.hasOwn(janela.falas, alvo) ? janela.falas[alvo] : undefined;
  return [doNumero, janela.ultimaSemAutorEm].some((x) => {
    const em = x ? Date.parse(x) : NaN;
    return Number.isFinite(em) && em + JANELA_META_MS > agoraMs;
  });
}
