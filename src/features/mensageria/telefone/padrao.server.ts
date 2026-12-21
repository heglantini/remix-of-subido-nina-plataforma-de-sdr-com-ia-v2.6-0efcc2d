// A fábrica das portas de produção da linha de telefone (S5 da revisão 2). O adaptador real do banco
// (telefone/banco.server.ts e nina.server.ts, montados em producao.server.ts) só entra com
// TEM_ADAPTADOR_TELEFONE ligado, no commit de integração, depois do types.ts oficial (seção 15.1).
// Desligada, a fábrica devolve null: a telefonia está indisponível (motivo sem_adaptador). Com null:
// - as rotas /linha/... da edge respondem 404;
// - as funções de tela devolvem { ok: false, disponivel: false }, e a tela não mostra o cartão;
// - os ganchos no código do WhatsApp (existemLigacoes, chaveDaMesmaConta, presas, rodada e envio)
//   seguem exatamente como hoje, sem nenhuma leitura nova no banco.
// Com as portas, ainda falta a edge certa no ar (U7 da revisão 3): abrirTelefone confere pelo
// edgePronta das portas e devolve FUNCOES_VELHAS enquanto a nina-worker ou a nina-ligacoes
// publicadas não declaram a telefonia.
// Os dublês das portas ficam em telefone/__testes__/ e nunca entram aqui (um teste confere).
import { TEM_ADAPTADOR_TELEFONE } from "./adaptador";
import type { PortasTelefone } from "./portas";
import { FUNCOES_VELHAS, TELEFONE_INDISPONIVEL, type TelefoneIndisponivel } from "./tipos";

/**
 * Este pacote tem o adaptador real (Y4)? Só então o GET .../versao da edge declara a telefonia
 * (src/edge/comum.server.ts). Lê a constante compartilhada com a tela (AE3, adaptador.ts), que muda
 * junto com portasDeProducao, no commit que trouxer o adaptador.
 */
export function temAdaptadorTelefone(): boolean {
  return TEM_ADAPTADOR_TELEFONE;
}

/** Como ler o ref desta instalação na edge; null = o site (sem registro). */
let refDaEdge: (() => string | null) | null = null;

/**
 * A edge registra aqui como ler o ref dela (src/edge/comum.server.ts, o SUPABASE_URL da função): o
 * ambiente da edge só nasce em src/edge. No site, sem registro, as portas usam o do .env.
 */
export function usarRefDaEdge(ler: () => string | null): void {
  refDaEdge = ler;
}

/** As portas de produção; null = a telefonia ainda não está disponível nesta versão. */
export async function portasDeProducao(): Promise<PortasTelefone | null> {
  if (!TEM_ADAPTADOR_TELEFONE) return null;
  const { portasReais } = await import("./producao.server");
  return portasReais(refDaEdge ? refDaEdge() : undefined);
}

/**
 * As portas que a lógica usa: as passadas (os testes passam dublês, ou null para provar o
 * indisponível) ou, sem nada, as de produção.
 */
export async function portasOuProducao(
  portas?: PortasTelefone | null,
): Promise<PortasTelefone | null> {
  return portas === undefined ? portasDeProducao() : portas;
}

/** As portas prontas para oferecer a linha, ou o porquê de não estarem. */
export type TelefoneAberto = { ok: true; portas: PortasTelefone } | TelefoneIndisponivel;

/**
 * O que ativa, liga, mostra o cartão e atende as rotas usa isto: sem portas, indisponível; com a
 * edge velha (U7), FUNCOES_VELHAS. Ativar, ligar e retomar a ativação passam `naHora` (W6): a
 * conferência é feita na hora, sem a guarda, com falha fechada; a guarda de 5 min fica para
 * mostrar o cartão. A limpeza (desativar, desistir, "já apaguei", as
 * oposições) usa só portasOuProducao: ela não liga nada e não depende da edge.
 */
export async function abrirTelefone(
  portas?: PortasTelefone | null,
  opcoes: { naHora?: boolean } = {},
): Promise<TelefoneAberto> {
  const p = await portasOuProducao(portas);
  if (!p) return TELEFONE_INDISPONIVEL;
  let pronta = false;
  try {
    pronta = await p.edgePronta(opcoes.naHora ? { naHora: true } : undefined);
  } catch {
    pronta = false;
  }
  return pronta ? { ok: true, portas: p } : FUNCOES_VELHAS;
}
