// O adaptador real de PortaBancoTelefone (spec, seções 5 a 7 e 15.1): as tabelas
// e as funções dos 4 envios da telefonia, pelo supabaseAdmin. Segue o contrato da seção 7.0 (onde o
// texto da spec e o SQL diferem, vale o SQL) e o comportamento do dublê (telefone/__testes__/
// mundo.ts); os testes de contrato (src/test/banco/telefone-adaptador.test.ts) rodam este arquivo
// contra o banco local com os 4 envios.
//
// - As regras ficam nas funções do envio 3 e 4: aqui só leituras diretas e as escritas com trava
//   que a spec deixa para o servidor (a linha e as colunas linha_* dos gêmeos, como gravarLigacoes e
//   gravarSincronia fazem na conexão e no agente). Escrita com trava pede `.select("id")` e trata 0
//   linhas como "não gravou".
// - Os segredos da linha (o token e o HMAC dos callbacks) ficam cifrados em linhas_telefone.segredos
//   com aadLinha (nucleo/cifra.ts), como os da conexão. Nunca vão ao log nem ao erro.
// - Erro do banco vira ErroBanco com um código curto (o P0001 das funções traz o motivo, como
//   ligacao_invalida); nunca os detalhes do PostgREST.
// - Os instantes lidos de colunas vão como o banco devolve, salvo o atualizado_em do gêmeo, que
//   também volta como trava (seAtualizadoEm) e não pode perder os microssegundos.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";

import { colecao, ErroBanco, simOuNao } from "../nucleo/erro-banco";
import { aadLinha, cifrar, decifrar } from "../nucleo/cifra";
import { lerRamalProtegido } from "./ramal";
import { lerLinhaGravada } from "./gravada";
import type {
  DestinoPreso,
  ExtrasDaLinha,
  GemeoLido,
  LigacaoNaRodada,
  MotivoNaoRecebe,
  NovaLinha,
  PortaBancoTelefone,
  PosNaoGravado,
  ResultadoAtender,
  ResultadoDepois,
  ResultadoPrender,
} from "./portas";
import {
  CANAIS_LIGACAO,
  ORIGENS_OPOSICAO,
  PRESETS_SIP,
  PROVEDORES_LINHA,
  SEGREDO_RAMAL_WEB,
  SEGREDO_DESTINO_EQUIPE,
  SEGREDO_LINHA_HMAC,
  SEGREDO_LINHA_TOKEN,
  SITUACOES_LINHA,
  type AjustesLinha,
  type CanalLigacao,
  type HorarioLinha,
  type LigacaoTelefone,
  type LinhaLida,
  type MarcaOposicao,
  type OposicaoLida,
  type SegredosLinha,
} from "./tipos";

/** O cliente do servidor, com os tipos dos 5 envios da telefonia no types.ts gerado. */
export function clienteTelefone() {
  return supabaseAdmin;
}

type ErroPostgrest = { code?: string; message?: string } | null;

/** P2-4: o tamanho de cada página das listas inteiras. */
export const PAGINA_TELEFONE = 500;
/** P2-4: quantos valores vão em cada filtro `in` (o tamanho do endereço do pedido). */
export const LOTE_IN_TELEFONE = 100;

/**
 * P2-4, e P2-2 da revisão 2 do adaptador: a lista inteira por cursor, na ordem de uma coluna única e
 * imutável (o id, ou o número da oposição, a chave da tabela). Cada página pede só o que vem depois
 * da última chave vista (`depois`; null na primeira), até a página vazia: o PostgREST corta a
 * resposta no teto de linhas dele (db-max-rows) sem avisar, e o teto pode ser menor que a página. Ao
 * contrário do deslocamento (offset), uma linha que sai antes do cursor não empurra para a página já
 * lida outra que continua no banco. Não é uma foto (são várias leituras): quem apagaria um recurso
 * pela ausência numa lista confere pontualmente (gemeoRegistrado). A ordem que a tela mostra é feita
 * depois, em memória. Lança ErroBanco se uma página falha, ou se uma chave volta repetida (a consulta
 * fora da ordem do cursor, que nunca acabaria).
 */
export async function todasPorCursor<T>(
  operacao: string,
  chave: (linha: T) => string,
  pagina: (depois: string | null) => PromiseLike<T[]>,
): Promise<T[]> {
  const lista: T[] = [];
  const vistas = new Set<string>();
  for (let depois: string | null = null; ;) {
    const linhas = await pagina(depois);
    if (linhas.length === 0) return lista;
    for (const l of linhas) {
      const k = chave(l);
      if (vistas.has(k)) throw foraDoFormato(operacao);
      vistas.add(k);
      lista.push(l);
    }
    depois = chave(linhas[linhas.length - 1]!);
  }
}

/**
 * As linhas de uma página do PostgREST; lança ErroBanco com o código curto. Desvio 124 do PR 2: a
 * página sem representação lança fora_do_formato, em vez de parecer a página vazia que encerra a
 * lista por cursor (todasPorCursor) com o que já leu.
 */
async function linhasDe<T>(
  operacao: string,
  consulta: PromiseLike<{ data: unknown; error: ErroPostgrest }>,
): Promise<T[]> {
  const { data, error } = await consulta;
  if (error) throw falha(operacao, error);
  return colecao(operacao, data as T[] | null);
}

/**
 * O instante do banco em microssegundos (o Date.parse corta no milissegundo), para a ordem em memória
 * das listas por cursor. Sem instante: o mais antigo de todos.
 */
export function emMicros(iso: string | null | undefined): number {
  const m = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})(?:\.(\d+))?(.*)$/.exec(iso ?? "");
  const segundos = m ? Date.parse(`${m[1]!.replace(" ", "T")}${m[3]}`) : Number.NaN;
  if (!m || Number.isNaN(segundos)) return Number.NEGATIVE_INFINITY;
  return segundos * 1000 + Number((m[2] ?? "").slice(0, 6).padEnd(6, "0"));
}

/** A ordem do banco pelo instante (crescente) e, no empate, pela chave única. */
export function porInstante<T>(instante: (x: T) => string | null, chave: (x: T) => string) {
  return (a: T, b: T): number =>
    emMicros(instante(a)) - emMicros(instante(b)) ||
    (chave(a) < chave(b) ? -1 : chave(a) > chave(b) ? 1 : 0);
}

/** P2-4: os valores em lotes de LOTE_IN_TELEFONE (cada lote, página por página). */
function emLotes(valores: readonly string[]): string[][] {
  const lotes: string[][] = [];
  for (let i = 0; i < valores.length; i += LOTE_IN_TELEFONE)
    lotes.push(valores.slice(i, i + LOTE_IN_TELEFONE));
  return lotes;
}

/** O código curto do erro: o motivo do P0001 das nossas funções, ou o código do Postgres. */
function falha(operacao: string, e: ErroPostgrest): ErroBanco {
  const codigo = e?.code ?? "desconhecido";
  const msg = e?.message ?? "";
  if (codigo === "P0001" && /^[a-z_]{1,60}$/.test(msg)) return new ErroBanco(operacao, msg);
  return new ErroBanco(operacao, codigo);
}

/** Uma resposta fora do formato combinado (o SQL mudou sem o adaptador). */
function foraDoFormato(operacao: string): ErroBanco {
  return new ErroBanco(operacao, "fora_do_formato");
}

/** O texto, se é um dos valores conhecidos; senão, a resposta está fora do formato. */
function umDe<T extends string>(operacao: string, v: unknown, valores: readonly T[]): T {
  if (typeof v === "string" && (valores as readonly string[]).includes(v)) return v as T;
  throw foraDoFormato(operacao);
}

/** A primeira linha da função que devolve uma tabela (sempre uma linha, pelo contrato). */
function primeira<T>(operacao: string, data: T[] | T | null): T {
  const linha = Array.isArray(data) ? data[0] : data;
  if (!linha) throw foraDoFormato(operacao);
  return linha;
}

/** O início do dia de hoje em São Paulo (sem horário de verão desde 2019: UTC-3), em ISO. */
const DIA_SP = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function inicioDoDiaSP(agoraMs: number): string {
  return new Date(`${DIA_SP.format(new Date(agoraMs))}T00:00:00-03:00`).toISOString();
}

// ---------------------------------------------------------------------------
// A linha
// ---------------------------------------------------------------------------

const COLUNAS_LINHA =
  "id, provedor, preset, numero, id_externo, situacao, nome_empresa, saida_ligada, teto_diario, " +
  "tentativas_por_contato, semana_inicio, semana_fim, sabado_inicio, sabado_fim, parametros, " +
  "criado_por, criado_em, atualizado_em";

type LinhaDoBanco = {
  id: string;
  provedor: string;
  preset: string | null;
  numero: string;
  id_externo: string | null;
  situacao: string;
  nome_empresa: string;
  saida_ligada: boolean;
  teto_diario: number;
  tentativas_por_contato: number;
  semana_inicio: number;
  semana_fim: number;
  sabado_inicio: number | null;
  sabado_fim: number | null;
  parametros: unknown;
  criado_por: string | null;
  criado_em: string;
  atualizado_em: string;
};

/** A linha como a porta devolve. O parametros fora do formato é erro ao ler (gravada.ts). */
function linhaLida(l: LinhaDoBanco): LinhaLida {
  const operacao = "telefone_ler_linha";
  const parametros = lerLinhaGravada(l.parametros);
  if (!parametros) throw foraDoFormato(operacao);
  const horario: HorarioLinha = {
    semana: { inicio: l.semana_inicio, fim: l.semana_fim },
    sabado:
      l.sabado_inicio !== null && l.sabado_fim !== null
        ? { inicio: l.sabado_inicio, fim: l.sabado_fim }
        : null,
  };
  return {
    id: l.id,
    provedor: umDe(operacao, l.provedor, PROVEDORES_LINHA),
    preset: l.preset === null ? null : umDe(operacao, l.preset, PRESETS_SIP),
    numero: l.numero,
    idExterno: l.id_externo,
    situacao: umDe(operacao, l.situacao, SITUACOES_LINHA),
    nomeEmpresa: l.nome_empresa,
    saidaLigada: l.saida_ligada,
    tetoDiario: l.teto_diario,
    tentativasPorContato: l.tentativas_por_contato,
    horario,
    parametros,
    criadoPor: l.criado_por,
    criadoEm: l.criado_em,
    atualizadoEm: l.atualizado_em,
  };
}

/** As colunas dos Ajustes presentes (P3-4): só elas vão no UPDATE. */
function colunasDosAjustes(a: Partial<AjustesLinha>) {
  return {
    ...(a.nomeEmpresa !== undefined ? { nome_empresa: a.nomeEmpresa } : {}),
    ...(a.saidaLigada !== undefined ? { saida_ligada: a.saidaLigada } : {}),
    ...(a.tetoDiario !== undefined ? { teto_diario: a.tetoDiario } : {}),
    ...(a.tentativasPorContato !== undefined
      ? { tentativas_por_contato: a.tentativasPorContato }
      : {}),
    ...(a.horario !== undefined
      ? {
          semana_inicio: a.horario.semana.inicio,
          semana_fim: a.horario.semana.fim,
          sabado_inicio: a.horario.sabado?.inicio ?? null,
          sabado_fim: a.horario.sabado?.fim ?? null,
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// As ligações
// ---------------------------------------------------------------------------

const COLUNAS_LIGACAO =
  "id, canal, linha_id, direcao, id_externo, conversa_id, agente_id, numero_externo, status, " +
  "passou_equipe, texto_depois, iniciada_em";

type LigacaoDoBanco = {
  id: string;
  canal: string;
  linha_id: string | null;
  direcao: string;
  id_externo: string;
  conversa_id: string;
  agente_id: string | null;
  numero_externo: string | null;
  status: string;
  passou_equipe: boolean;
  texto_depois: boolean | null;
  iniciada_em: string;
};

const STATUS_LIGACAO = ["em_andamento", "concluida", "nao_completada"] as const;

function ligacaoLida(g: LigacaoDoBanco): LigacaoTelefone {
  const operacao = "telefone_ler_ligacao";
  return {
    id: g.id,
    canal: umDe(operacao, g.canal, CANAIS_LIGACAO),
    linhaId: g.linha_id,
    direcao: umDe(operacao, g.direcao, ["entrada", "saida"] as const),
    idExterno: g.id_externo,
    conversaId: g.conversa_id,
    agenteId: g.agente_id,
    numeroExterno: g.numero_externo,
    status: umDe(operacao, g.status, STATUS_LIGACAO),
    passouEquipe: g.passou_equipe,
    textoDepois: g.texto_depois,
    iniciadaEm: g.iniciada_em,
  };
}

// ---------------------------------------------------------------------------
// As oposições
// ---------------------------------------------------------------------------

const COLUNAS_OPOSICAO = "numero, situacao, desde, origem, ligacao_id, liberado_em";

type OposicaoDoBanco = {
  numero: string;
  situacao: string;
  desde: string;
  origem: string;
  ligacao_id: string | null;
  liberado_em: string | null;
};

function oposicaoLida(o: OposicaoDoBanco): OposicaoLida {
  const operacao = "telefone_ler_oposicao";
  return {
    numero: o.numero,
    situacao: umDe(operacao, o.situacao, ["ativa", "liberada"] as const),
    desde: o.desde,
    origem: umDe(operacao, o.origem, ORIGENS_OPOSICAO),
    ligacaoId: o.ligacao_id,
    liberadoEm: o.liberado_em,
  };
}

const MARCAS: readonly MarcaOposicao[] = [
  "marcada",
  "ja_marcada",
  "ignorada_liberada_depois",
  "sem_numero",
  "ligacao_invalida",
  "membro_invalido",
  "argumento_invalido",
];

const DECISOES: readonly ResultadoDepois[] = [
  "armada",
  "gravada",
  "ja_decidida",
  "conexao_invalida",
  "prazo_vencido",
  "nao_elegivel",
  "sem_janela",
  "fora_do_teste",
];

const NAO_GRAVADOS: readonly PosNaoGravado[] = [
  "nao_encontrada",
  "ligacao_de_outro_canal",
  "id_divergente",
];

// ---------------------------------------------------------------------------
// O adaptador
// ---------------------------------------------------------------------------

export type OpcoesBancoTelefone = {
  /** O relógio do prazo da vez (seVez); ausente = Date.now(). */
  agoraMs?: () => number;
};

export function criarBancoTelefone(opcoes: OpcoesBancoTelefone = {}): PortaBancoTelefone {
  const agora = () => (opcoes.agoraMs ? opcoes.agoraMs() : Date.now());
  const db = clienteTelefone;

  // Desvio 124 do PR 2: as leituras de uma linha só vão pela lista (limit 2, no máximo 1), nunca
  // pelo maybeSingle, que lê a resposta sem representação como "não existe". A lista vazia é o
  // "não existe" provado; a sem representação, ou com mais de uma linha (o erro do maybeSingle),
  // lança fora_do_formato
  async function lerLinhaPor(id: string | null): Promise<LinhaLida | null> {
    const operacao = "telefone_ler_linha";
    const base = db().from("linhas_telefone").select(COLUNAS_LINHA);
    const { data, error } = await (id === null ? base : base.eq("id", id)).limit(2);
    if (error) throw falha(operacao, error);
    const [linha] = colecao(operacao, data, 1);
    return linha ? linhaLida(linha as unknown as LinhaDoBanco) : null;
  }

  async function lerLigacaoPor(coluna: "id" | "id_externo", valor: string) {
    const operacao = "telefone_ler_ligacao";
    const { data, error } = await db()
      .from("ligacoes")
      .select(COLUNAS_LIGACAO)
      .eq(coluna, valor)
      .limit(2);
    if (error) throw falha(operacao, error);
    const [lida] = colecao(operacao, data, 1);
    return lida ? ligacaoLida(lida as unknown as LigacaoDoBanco) : null;
  }

  const banco: PortaBancoTelefone = {
    // ---- a linha ----
    lerLinha: () => lerLinhaPor(null),
    lerLinhaPorId: (id) => lerLinhaPor(id),

    async lerRamalWeb(id) {
      const op = "telefone_ler_ramal";
      const { data, error } = await db()
        .from("linhas_telefone")
        .select("segredos")
        .eq("id", id)
        .limit(2);
      if (error) throw falha(op, error);
      const [linha] = colecao(op, data, 1);
      const valor = ((linha?.segredos ?? {}) as Record<string, unknown>)[SEGREDO_RAMAL_WEB];
      if (typeof valor !== "string") return null;
      try {
        return lerRamalProtegido(
          JSON.parse(await decifrar(valor, aadLinha(id, SEGREDO_RAMAL_WEB))),
        );
      } catch {
        // Uma configuração antiga ou ilegível deixa o pedido com o Chat.
        return null;
      }
    },

    async lerSegredosLinha(id): Promise<SegredosLinha> {
      const { data, error } = await db()
        .from("linhas_telefone")
        .select("segredos")
        .eq("id", id)
        .limit(2);
      if (error) throw falha("telefone_ler_segredos", error);
      // desvio 124 do PR 2: a linha que não existe não tem segredo; a sem representação lança
      const [linha] = colecao("telefone_ler_segredos", data, 1);
      const guardados = (linha?.segredos ?? {}) as Record<string, unknown>;
      // decifra cada um com o AAD do próprio nome: o que não abre é erro (nunca o valor no erro)
      const abrir = async (nome: string): Promise<string | null> => {
        const v = guardados[nome];
        return typeof v === "string" ? decifrar(v, aadLinha(id, nome)) : null;
      };
      const [ligacaoToken, ligacaoHmac] = await Promise.all([
        abrir(SEGREDO_LINHA_TOKEN),
        abrir(SEGREDO_LINHA_HMAC),
      ]);
      // O destino opcional ilegível desabilita a transferência sem impedir os demais callbacks.
      const destinoEquipe = await abrir(SEGREDO_DESTINO_EQUIPE).catch(() => null);
      return { ligacaoToken, ligacaoHmac, ...(destinoEquipe ? { destinoEquipe } : {}) };
    },

    async criarLinha(nova: NovaLinha, ligacaoToken) {
      // o id nasce aqui: o AAD do segredo leva o id da linha
      const id = crypto.randomUUID();
      const segredos = {
        [SEGREDO_LINHA_TOKEN]: await cifrar(ligacaoToken, aadLinha(id, SEGREDO_LINHA_TOKEN)),
      };
      const { data, error } = await db()
        .from("linhas_telefone")
        .insert({
          id,
          provedor: nova.provedor,
          preset: nova.preset,
          numero: nova.numero,
          nome_empresa: nova.nomeEmpresa,
          parametros: nova.parametros as unknown as NonNullable<Json>,
          segredos,
          criado_por: nova.criadoPor,
        })
        .select("id");
      // o índice único linhas_telefone_uma: já existe uma linha (T3)
      if (error?.code === "23505") return null;
      if (error) throw falha("telefone_criar_linha", error);
      if (colecao("telefone_criar_linha", data).length !== 1) {
        throw foraDoFormato("telefone_criar_linha");
      }
      return { id };
    },

    async gravarLinha(id, parametros, seAtualizadaEm, extras?: ExtrasDaLinha) {
      const operacao = "telefone_gravar_linha";
      let segredos: Record<string, unknown> | undefined;
      const destino = extras?.ajustes?.transferencia;
      if (
        extras?.ligacaoHmac !== undefined ||
        destino !== undefined ||
        extras?.ramalWeb !== undefined
      ) {
        // o HMAC entra no segredos de agora, lido com a mesma trava (só gravarLinha o troca)
        const lido = await db()
          .from("linhas_telefone")
          .select("segredos")
          .eq("id", id)
          .eq("parametros->>atualizadaEm", seAtualizadaEm)
          .limit(1);
        if (lido.error) throw falha(operacao, lido.error);
        // desvio 124 do PR 2: só a lista vazia prova que a linha mudou (false); sem ela, lança
        const [atual] = colecao(operacao, lido.data, 1);
        if (!atual) return false;
        segredos = {
          ...((atual.segredos ?? {}) as Record<string, unknown>),
        };
        if (extras?.ligacaoHmac !== undefined) {
          segredos[SEGREDO_LINHA_HMAC] = await cifrar(
            extras.ligacaoHmac,
            aadLinha(id, SEGREDO_LINHA_HMAC),
          );
        }
        if (extras?.ramalWeb === null) delete segredos[SEGREDO_RAMAL_WEB];
        else if (extras?.ramalWeb) {
          segredos[SEGREDO_RAMAL_WEB] = await cifrar(
            JSON.stringify(extras.ramalWeb),
            aadLinha(id, SEGREDO_RAMAL_WEB),
          );
        }
        if (destino === null) delete segredos[SEGREDO_DESTINO_EQUIPE];
        else if (destino !== undefined) {
          segredos[SEGREDO_DESTINO_EQUIPE] = await cifrar(
            destino,
            aadLinha(id, SEGREDO_DESTINO_EQUIPE),
          );
        }
      }
      const { data, error } = await db()
        .from("linhas_telefone")
        .update({
          parametros: parametros as unknown as NonNullable<Json>,
          ...colunasDosAjustes(extras?.ajustes ?? {}),
          ...(extras?.situacao !== undefined ? { situacao: extras.situacao } : {}),
          ...(extras?.idExterno !== undefined ? { id_externo: extras.idExterno } : {}),
          ...(segredos !== undefined ? { segredos: segredos as NonNullable<Json> } : {}),
        })
        .eq("id", id)
        .eq("parametros->>atualizadaEm", seAtualizadaEm)
        .select("id");
      if (error) throw falha(operacao, error);
      return colecao(operacao, data, 1).length === 1;
    },

    async gravarAjustes(id, campos) {
      const colunas = colunasDosAjustes(campos);
      // sem coluna presente, nada a gravar: só se a linha ainda existe
      if (Object.keys(colunas).length === 0) return (await lerLinhaPor(id)) !== null;
      const { data, error } = await db()
        .from("linhas_telefone")
        .update(colunas)
        .eq("id", id)
        .select("id");
      if (error) throw falha("telefone_gravar_ajustes", error);
      return colecao("telefone_gravar_ajustes", data, 1).length === 1;
    },

    async apagarLinha(id, seAtualizadaEm) {
      const { data, error } = await db()
        .from("linhas_telefone")
        .delete()
        .eq("id", id)
        .eq("parametros->>atualizadaEm", seAtualizadaEm)
        .select("id");
      if (error) throw falha("telefone_apagar_linha", error);
      return colecao("telefone_apagar_linha", data, 1).length === 1;
    },

    async desativarLinha(id, atualizadaEm) {
      const operacao = "telefone_linha_desativar";
      const { data, error } = await db().rpc("telefone_linha_desativar", {
        p_linha: id,
        ...(atualizadaEm !== null ? { p_atualizada_em: atualizadaEm } : {}),
      });
      if (error) throw falha(operacao, error);
      return umDe(operacao, data, [
        "desativando",
        "em_andamento",
        "ligacao_presa",
        "sem_linha",
        "importacao_pendente",
        "linha_mudou",
      ] as const);
    },

    async contarSaidasHoje() {
      // o teto da linha na telefone_saida_conferir: toda saída por telefone desde a meia-noite de São
      // Paulo (uma linha por instalação; a da linha apagada hoje também conta, como no SQL)
      const { count, error } = await db()
        .from("ligacoes")
        .select("id", { count: "exact", head: true })
        .eq("canal", "telefone")
        .eq("direcao", "saida")
        .gte("iniciada_em", inicioDoDiaSP(agora()));
      if (error) throw falha("telefone_contar_saidas", error);
      return count ?? 0;
    },

    async ultimaLigacao(linhaId) {
      const { data, error } = await db()
        .from("ligacoes")
        .select("status, motivo_fim, iniciada_em")
        .eq("linha_id", linhaId)
        .order("iniciada_em", { ascending: false })
        .order("id", { ascending: false })
        .limit(1);
      if (error) throw falha("telefone_ultima_ligacao", error);
      // desvio 124 do PR 2: só a lista vazia é "nenhuma ligação"
      const [u] = colecao("telefone_ultima_ligacao", data, 1);
      return u ? { status: u.status, motivoFim: u.motivo_fim, iniciadaEm: u.iniciada_em } : null;
    },

    // ---- os gêmeos ----
    async listarGemeos(): Promise<GemeoLido[]> {
      // P2-2 da revisão 2: pelo cursor do id; a ordem de sempre (criado_em, id), em memória
      type Linha = {
        id: string;
        criado_em: string;
        linha_id_externo: string | null;
        linha_versao_config: number;
        linha_sincronizado_em: string | null;
        linha_erro_sincronia: string | null;
        atualizado_em: string;
      };
      const operacao = "telefone_listar_gemeos";
      const data = await todasPorCursor<Linha>(
        operacao,
        (a) => a.id,
        (depois) => {
          let q = db()
            .from("ligacao_agentes")
            .select(
              "id, criado_em, linha_id_externo, linha_versao_config, linha_sincronizado_em, " +
                "linha_erro_sincronia, atualizado_em",
            );
          if (depois !== null) q = q.gt("id", depois);
          return linhasDe<Linha>(
            operacao,
            q.order("id", { ascending: true }).limit(PAGINA_TELEFONE),
          );
        },
      );
      data.sort(
        porInstante(
          (a) => a.criado_em,
          (a) => a.id,
        ),
      );
      return data.map((a) => ({
        agenteId: a.id,
        linhaIdExterno: a.linha_id_externo,
        linhaVersaoConfig: a.linha_versao_config,
        linhaSincronizadoEm: a.linha_sincronizado_em,
        linhaErroSincronia: a.linha_erro_sincronia,
        atualizadoEm: a.atualizado_em,
      }));
    },

    async gemeoRegistrado(idExterno) {
      // P2-2 da revisão 2: a conferência pontual, sem lista (quem apagaria o recurso pela ausência)
      const { data, error } = await db()
        .from("ligacao_agentes")
        .select("id")
        .eq("linha_id_externo", idExterno)
        .limit(1);
      if (error) throw falha("telefone_gemeo_registrado", error);
      // desvio 124 do PR 2: quem apaga o recurso pela ausência só a vê na lista vazia
      return colecao("telefone_gemeo_registrado", data, 1).length > 0;
    },

    async gravarGemeo(agenteId, s) {
      // P2-25 e P2-28 (desvios 106 e 111 do PR 2): as condições da linha (seDaLinha e seVez) e os
      // dois CAS no mesmo UPDATE, pela RPC do envio 5 (nina_telefone_gemeo), que trava a linha antes
      // do agente. A releitura depois de gravar fica com quem chama (o registro do gêmeo criado)
      const sincronia: { [chave: string]: Json | undefined } = {
        linhaIdExterno: s.linhaIdExterno,
        linhaVersaoConfig: s.linhaVersaoConfig,
        linhaSincronizadoEm: s.linhaSincronizadoEm,
        linhaErroSincronia: s.linhaErroSincronia,
        seAtualizadoEm: s.seAtualizadoEm,
        seLinhaIdExterno: s.seLinhaIdExterno,
        seDaLinha: s.seDaLinha,
        seVez: s.seVez ? { dono: s.seVez.dono, situacoes: [...s.seVez.situacoes] } : undefined,
      };
      // a chave ausente não muda a coluna (ou não condiciona); a com null grava null
      for (const k of Object.keys(sincronia)) if (sincronia[k] === undefined) delete sincronia[k];
      const { data, error } = await db().rpc("telefone_gravar_gemeo", {
        p_agente: agenteId,
        p_sincronia: sincronia as Json,
      });
      if (error) throw falha("telefone_gravar_gemeo", error);
      // desvio 124 do PR 2: "não gravou" só com o false do banco; sem ele, lança
      return simOuNao("telefone_gravar_gemeo", data);
    },

    async zerarGemeos(idsExternos) {
      const ids = [...new Set(idsExternos.filter((x) => x))];
      if (ids.length === 0) return;
      const { error } = await db()
        .from("ligacao_agentes")
        .update({ linha_id_externo: null, linha_sincronizado_em: null, linha_erro_sincronia: null })
        .in("linha_id_externo", ids);
      if (error) throw falha("telefone_zerar_gemeos", error);
    },

    async apagarAgenteSemCanais(agenteId) {
      // P2-6: numa instrução só, sem SELECT antes
      const { data, error } = await db()
        .from("ligacao_agentes")
        .delete()
        .eq("id", agenteId)
        .eq("atende", false)
        .is("id_externo", null)
        .is("linha_id_externo", null)
        .select("id");
      if (error) throw falha("telefone_apagar_agente", error);
      return colecao("telefone_apagar_agente", data, 1).length === 1;
    },

    async soltarCanais(agenteId) {
      const operacao = "ligacao_agente_soltar_canais";
      const { data, error } = await db().rpc(operacao, { p_agente: agenteId });
      if (error) throw falha(operacao, error);
      const r = primeira(operacao, data) as {
        motivo: string | null;
        id_externo: string | null;
        linha_id_externo: string | null;
      };
      return {
        motivo: r.motivo ?? null,
        idExterno: r.id_externo ?? null,
        linhaIdExterno: r.linha_id_externo ?? null,
      };
    },

    // ---- as ligações por telefone ----
    async iniciarEntrada(e) {
      const operacao = "telefone_iniciar_entrada";
      const { data, error } = await db().rpc(operacao, {
        p_linha: e.linhaId,
        p_numero: e.numero as string,
        p_nome: e.nome,
        p_id_externo: e.idExterno,
        p_agente: e.agenteId as string,
        p_id_chamada: e.idChamada as string,
        p_vinculavel: e.vinculavel,
      });
      if (error) throw falha(operacao, error);
      const r = primeira(operacao, data) as {
        ligacao_id: string | null;
        conversa_id: string | null;
        permitida: boolean | null;
        motivo: string | null;
      };
      return {
        ligacaoId: r.ligacao_id ?? null,
        conversaId: r.conversa_id ?? null,
        permitida: r.permitida === true,
        motivo: r.motivo ?? null,
      };
    },

    async iniciarSaida(s) {
      const operacao = "telefone_iniciar_saida";
      const { data, error } = await db().rpc(operacao, {
        p_conversa: s.conversaId,
        p_agente: s.agenteId,
        p_objetivo: s.objetivo as string,
        p_numero: s.numero,
      });
      if (error) throw falha(operacao, error);
      const r = primeira(operacao, data) as {
        ligacao_id: string | null;
        id_externo: string | null;
        permitida: boolean | null;
        motivo: string | null;
      };
      return {
        ligacaoId: r.ligacao_id ?? null,
        idExterno: r.id_externo ?? null,
        permitida: r.permitida === true,
        motivo: r.motivo ?? null,
      };
    },

    async saidaPrevia(conversaId, numero) {
      const operacao = "telefone_saida_previa";
      const { data, error } = await db().rpc(operacao, {
        p_conversa: conversaId,
        p_numero: numero,
      });
      if (error) throw falha(operacao, error);
      const r = primeira(operacao, data) as { motivo: string | null; reavaliar_em: string | null };
      return { motivo: r.motivo ?? null, reavaliarEm: r.reavaliar_em ?? null };
    },

    async podeDiscar(ligacaoId) {
      // P2-1 da rodada 4 do Sol (o envio 6): a autorização positiva. A telefone_pode_discar_2
      // devolve 'pode' ou o motivo, nunca nulo; o nulo (a resposta sem representação, que o
      // supabase-js lê igual ao nulo escalar da telefone_pode_discar) e tudo o que não for texto
      // lançam, e o Ligar fecha a reserva sem discar. Só 'pode' vira o null (pode) da porta
      const operacao = "telefone_pode_discar_2";
      const { data, error } = await db().rpc(operacao, { p_ligacao: ligacaoId });
      if (error) throw falha(operacao, error);
      if (typeof data !== "string" || data.trim() === "") throw foraDoFormato(operacao);
      return data === "pode" ? null : data;
    },

    async confirmarSaida(ligacaoId, linhaId, idExterno, idChamada) {
      const operacao = "telefone_saida_confirmar";
      const { data, error } = await db().rpc(operacao, {
        p_ligacao: ligacaoId,
        p_linha: linhaId,
        p_id_externo: idExterno,
        p_id_chamada: idChamada as string,
      });
      if (error) throw falha(operacao, error);
      // desvio 124 do PR 2: "não confirmou" só com o false do banco; sem ele, lança
      return simOuNao(operacao, data);
    },

    async resumirPedido(id, linha, resumo) {
      // A atualização usa a publicação Realtime que o aplicativo já escuta.
      // Se o pós ganhou a corrida, jamais altere o resumo definitivo.
      const { error } = await db()
        .from("ligacoes")
        .update({ resumo })
        .eq("id", id)
        .eq("linha_id", linha)
        .eq("canal", "telefone")
        .eq("passou_equipe", true)
        .eq("status", "em_andamento")
        .is("resumo", null);
      if (error) throw falha("telefone_resumir_pedido", error);
    },
    async inicioEsperaRamal(id) {
      const op = "telefone_espera_ramal";
      // A passagem grava a ligação e a espera com o mesmo now() do Postgres.
      // Preserve a precisão até o aceite, mesmo que o pós já tenha chegado.
      const { data, error } = await db()
        .from("ligacoes")
        .select("atualizado_em")
        .eq("id", id)
        .eq("canal", "telefone")
        .eq("passou_equipe", true)
        .eq("status", "em_andamento")
        .limit(1);
      if (error) throw falha(op, error);
      const [linha] = colecao(op, data, 1);
      return linha?.atualizado_em ?? null;
    },
    async revisaoTransferencia(linha, ligacao, conversa) {
      const op = "telefone_revisao_transferencia";
      // Os quatro gatilhos de atualização gravam o instante no banco. Compare o valor
      // completo: converter para Date descartaria os microssegundos de edições próximas.
      const leituras = await Promise.all([
        db().from("configuracao").select("atualizado_em").eq("id", 1).limit(2),
        db().from("linhas_telefone").select("atualizado_em").eq("id", linha).limit(2),
        db().from("ligacoes").select("atualizado_em").eq("id", ligacao).limit(2),
        db().from("conversas").select("atualizado_em").eq("id", conversa).limit(2),
      ]);
      return leituras
        .map(({ data, error }) => {
          if (error) throw falha(op, error);
          const [registro] = colecao(op, data, 1);
          const revisao = registro?.atualizado_em;
          if (typeof revisao !== "string" || !Number.isFinite(Date.parse(revisao)))
            throw foraDoFormato(op);
          return revisao;
        })
        .join("|");
    },

    lerLigacao: (id) => lerLigacaoPor("id", id),
    lerLigacaoPorIdExterno: (idExterno) => lerLigacaoPor("id_externo", idExterno),

    async ligacoesEmAndamentoDaLinha(linhaId) {
      const operacao = "telefone_ligacoes_em_andamento";
      const data = await todasPorCursor<LigacaoDoBanco>(
        operacao,
        (l) => l.id,
        (depois) => {
          let q = db()
            .from("ligacoes")
            .select(COLUNAS_LIGACAO)
            .eq("linha_id", linhaId)
            .eq("canal", "telefone")
            .eq("status", "em_andamento");
          if (depois !== null) q = q.gt("id", depois);
          return linhasDe<LigacaoDoBanco>(
            operacao,
            q.order("id", { ascending: true }).limit(PAGINA_TELEFONE),
          );
        },
      );
      data.sort(
        porInstante(
          (l) => l.iniciada_em,
          (l) => l.id,
        ),
      );
      return data.map(ligacaoLida);
    },

    async posConcluir(p) {
      const operacao = "telefone_pos_concluir";
      const { data, error } = await db().rpc(operacao, {
        p_linha: p.linhaId as string,
        p_ligacao: p.ligacaoId as string,
        p_id_externo: p.idExterno as string,
        p_status: p.fim.status,
        // o banco aceita nulo nestes (como na ligacao_encerrar)
        p_encerrada_em: p.fim.encerradaEm as string,
        p_duracao_s: p.fim.duracaoS as number,
        p_motivo_fim: p.fim.motivoFim as string,
        p_resumo: p.fim.resumo as string,
        p_transcricao: p.fim.transcricao as unknown as Json,
        p_custo_creditos: p.fim.custoCreditos as number,
        p_nao_ligar: p.naoLigar,
        p_texto_depois: p.textoDepois,
        p_conexao: p.conexaoId as string,
      });
      if (error) throw falha(operacao, error);
      const r = primeira(operacao, data) as {
        ligacao_id: string | null;
        conversa_id: string | null;
        oposicao: string | null;
        decisao: string | null;
      };
      if ((NAO_GRAVADOS as readonly unknown[]).includes(r.decisao)) {
        return r.decisao as PosNaoGravado;
      }
      const decisao = umDe(operacao, r.decisao, DECISOES);
      if (!r.ligacao_id || !r.conversa_id) throw foraDoFormato(operacao);
      return {
        ligacaoId: r.ligacao_id,
        conversaId: r.conversa_id,
        oposicao: r.oposicao === null ? null : umDe(operacao, r.oposicao, MARCAS),
        decisao,
      };
    },

    async ligacoesNaRodada(idsExternos) {
      const r = new Map<string, LigacaoNaRodada>();
      const ids = [...new Set(idsExternos.filter((x) => x))];
      if (ids.length === 0) return r;
      const operacao = "telefone_ligacoes_na_rodada";
      const data: unknown[] = [];
      for (const lote of emLotes(ids)) {
        data.push(
          ...(await todasPorCursor<{ id: string }>(
            operacao,
            (l) => l.id,
            (depois) => {
              let q = db()
                .from("ligacoes")
                .select(
                  "id, id_externo, canal, linha_id, status, passou_equipe, marco_fim_em, " +
                    "texto_depois, texto_conexao_id, texto_numero",
                )
                .in("id_externo", lote);
              if (depois !== null) q = q.gt("id", depois);
              return linhasDe<{ id: string }>(
                operacao,
                q.order("id", { ascending: true }).limit(PAGINA_TELEFONE),
              );
            },
          )),
        );
      }
      type Linha = {
        id: string;
        id_externo: string;
        canal: CanalLigacao;
        linha_id: string | null;
        status: string;
        passou_equipe: boolean;
        marco_fim_em: string | null;
        texto_depois: boolean | null;
        texto_conexao_id: string | null;
        texto_numero: string | null;
      };
      for (const g of data as unknown as Linha[]) {
        r.set(g.id_externo, {
          id: g.id,
          canal: umDe(operacao, g.canal, CANAIS_LIGACAO),
          linhaId: g.linha_id,
          status: umDe(operacao, g.status, STATUS_LIGACAO),
          passouEquipe: g.passou_equipe,
          marcoFimEm: g.marco_fim_em,
          textoDepois: g.texto_depois,
          textoConexaoId: g.texto_conexao_id,
          textoNumero: g.texto_numero,
        });
      }
      return r;
    },

    async prenderDestinoDaRodada(rodadaId, conexaoId, numero) {
      const operacao = "telefone_prender_destino";
      const { data, error } = await db().rpc(operacao, {
        p_rodada: rodadaId,
        p_conexao: conexaoId as string,
        p_numero: numero as string,
      });
      if (error) throw falha(operacao, error);
      return umDe<ResultadoPrender>(operacao, data, [
        "presa",
        "ja_presa",
        "outro_destino",
        "rodada_invalida",
        "argumento_invalido",
      ]);
    },

    async rodadaTemDestinoPreso(rodadaId) {
      // P2-1 da revisão da integração: o `presa` da telefone_destino_autorizado, pela tabela
      const operacao = "telefone_rodada_presa";
      const { data, error } = await db()
        .from("rodadas")
        .select("telefone_numero")
        .eq("id", rodadaId)
        .limit(1);
      if (error) throw falha(operacao, error);
      // P2-1 da rodada 2: só a lista que o SELECT devolveu prova a ausência. A resposta sem
      // dados (data nulo sem erro) ou fora do formato lança, e o ciclo para sem enviar. P3-1 da
      // rodada 3: a chave primária com limit 1 dá zero ou uma linha; mais que uma lança, e a decisão
      // é explícita: a lista vazia (a rodada que não existe) ou a única linha
      const linhas = colecao<unknown>(operacao, data, 1);
      if (linhas.length === 0) return false;
      const n = (linhas[0] as { telefone_numero?: unknown } | null)?.telefone_numero;
      if (n === null) return false;
      if (typeof n === "string") return true;
      throw foraDoFormato(operacao);
    },

    async destinoAutorizadoDaRodada(rodadaId): Promise<DestinoPreso> {
      const operacao = "telefone_destino_autorizado";
      const { data, error } = await db().rpc(operacao, { p_rodada: rodadaId });
      if (error) throw falha(operacao, error);
      const r = primeira(operacao, data) as {
        presa: boolean | null;
        conexao_id: string | null;
        numero: string | null;
        pode_receber: boolean | null;
        motivo: string | null;
        destino: string | null;
      };
      return {
        presa: r.presa === true,
        conexaoId: r.conexao_id ?? null,
        numero: r.numero ?? null,
        podeReceber: r.pode_receber ?? null,
        motivo:
          r.motivo === null || r.motivo === undefined
            ? null
            : umDe<MotivoNaoRecebe>(operacao, r.motivo, ["fora_do_teste", "janela_fechada"]),
        destino: r.destino ?? null,
      };
    },

    // ---- quem atende ----
    async atender(agenteId, revisao) {
      const operacao = "telefone_atender";
      const { data, error } = await db().rpc(operacao, { p_agente: agenteId, p_revisao: revisao });
      if (error) throw falha(operacao, error);
      return umDe<ResultadoAtender>(operacao, data, [
        "ok",
        "revisao_mudou",
        "sem_linha",
        "agente_nao_encontrado",
        "ativo_nao_atende",
      ]);
    },

    // ---- o "não ligar" ----
    async marcarOposicao(m) {
      const operacao = "telefone_oposicao_marcar";
      // o banco aceita nulo no que não vale para a origem (os tipos gerados não dizem)
      const nulo = null as unknown as string;
      const { data, error } = await db().rpc(
        operacao,
        m.origem === "voz"
          ? { p_numero: nulo, p_origem: "voz", p_ligacao: m.ligacaoId, p_membro: nulo }
          : { p_numero: m.numero, p_origem: "equipe", p_ligacao: nulo, p_membro: m.membroId },
      );
      if (error) throw falha(operacao, error);
      return umDe(operacao, data, MARCAS);
    },

    async liberarOposicao(numero, membroId) {
      const operacao = "telefone_oposicao_liberar";
      const { data, error } = await db().rpc(operacao, { p_numero: numero, p_membro: membroId });
      if (error) throw falha(operacao, error);
      return umDe(operacao, data, [
        "liberada",
        "sem_oposicao",
        "membro_invalido",
        "argumento_invalido",
      ] as const);
    },

    async listarOposicoes() {
      // P2-4: a lista inteira, pelo cursor do numero (a chave da tabela); a ordem da tela (o desde
      // mais novo primeiro e, no empate, o numero), em memória
      const operacao = "telefone_listar_oposicoes";
      const data = await todasPorCursor<OposicaoDoBanco>(
        operacao,
        (o) => o.numero,
        (depois) => {
          let q = db().from("telefone_oposicoes").select(COLUNAS_OPOSICAO).eq("situacao", "ativa");
          if (depois !== null) q = q.gt("numero", depois);
          return linhasDe<OposicaoDoBanco>(
            operacao,
            q.order("numero", { ascending: true }).limit(PAGINA_TELEFONE),
          );
        },
      );
      const crescente = porInstante<OposicaoDoBanco>(
        (o) => o.desde,
        (o) => o.numero,
      );
      data.sort((a, b) => emMicros(b.desde) - emMicros(a.desde) || crescente(a, b));
      return data.map(oposicaoLida);
    },

    async oposicoesDe(numeros) {
      const r = new Map<string, OposicaoLida>();
      const lista = [...new Set(numeros.filter((n) => n))];
      if (lista.length === 0) return r;
      const operacao = "telefone_oposicoes_de";
      for (const lote of emLotes(lista)) {
        const data = await todasPorCursor<OposicaoDoBanco>(
          operacao,
          (o) => o.numero,
          (depois) => {
            let q = db()
              .from("telefone_oposicoes")
              .select(COLUNAS_OPOSICAO)
              .eq("situacao", "ativa")
              .in("numero", lote);
            if (depois !== null) q = q.gt("numero", depois);
            return linhasDe<OposicaoDoBanco>(
              operacao,
              q.order("numero", { ascending: true }).limit(PAGINA_TELEFONE),
            );
          },
        );
        for (const o of data) r.set(o.numero, oposicaoLida(o));
      }
      return r;
    },
  };
  return banco;
}
