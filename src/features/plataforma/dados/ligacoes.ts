import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  adotarAgenteDoTronco,
  apagarAgenteLigacao,
  atenderAgenteLigacao,
  atualizarAgentesLigacao,
  criarAgenteLigacao,
  salvarAgenteLigacao,
  salvarLimitesLigacoes,
  sincronizarContextoLigacao,
} from "@/features/mensageria/ligacoes.functions";
import { agenteAtrasDoContexto } from "@/features/mensageria/ligacoes/contexto";
import { resumoUtil, semMarcasDeEmocao } from "@/features/mensageria/ligacoes/registro";
import { VERSAO_AGENTE } from "@/features/mensageria/ligacoes/tipos";
import { TEM_ADAPTADOR_TELEFONE } from "@/features/mensageria/telefone/adaptador";
import type {
  CanaisAtende,
  CanalLigacao,
  ReconciliacaoDoAtender,
} from "@/features/mensageria/telefone/tipos";

import { CHAVES } from "./chaves";
import type { ClienteSupabase } from "./colunas";
import { estadoLigacoesExemplo } from "./configuracao";
import { paraLeitura, pronta } from "./leitura";
import { RELER_SEM_TEMPO_REAL_MS, repetirSoFalha } from "./leituras";
import { useClienteDados, useDados, useModoDados } from "./ProvedorDados";
import { CHAVES_TELEFONE } from "./telefone";
import type { Leitura, Resultado } from "./tipos";
import { VERSAO_AGENTE_EXEMPLO } from "../exemplo/ligacoes";
import { useExemplo } from "../exemplo/ProvedorExemplo";
import type { EstadoExemplo } from "../exemplo/tipos";
import {
  LIMITES_PADRAO,
  type AgenteLigacao,
  type CamposAgente,
  type FalaLigacao,
  type Ligacao,
  type LigacaoGuardada,
  type LimitesLigacoes,
} from "../ligacoes/tipos";
import { TEXTO_ESCOLHA_MUDOU } from "../ligacoes/textos";

// As leituras e as ações da área Ligações (spec, 2.3; fase A2). A tela lê só
// daqui, como as outras áreas: `useHistoricoLigacoes`, `useAgentesLigacao`, `useLimitesLigacoes`,
// `useSituacaoLigacoes` e `useAcoesLigacoes`.
//
// - exemplo (os testes e a demo): o estado do ProvedorExemplo (os agentes, o histórico e os limites)
//   e as ações do reducer (exemplo/ligacoes.ts), assíncronas;
// - banco (fase B): as leituras pelo cliente do navegador, sob a RLS (todo membro lê): `ligacoes`
//   (as 300 mais recentes, com o contato pela conversa; no tempo real, o "em andamento" vira
//   "concluída" sem recarregar), `ligacao_agentes` (relida no foco e a cada 60 s; o "atrás do
//   Contexto" compara a sincronia com a versão mais recente do Contexto, L14) e os limites de
//   `configuracao`. As ações são as funções de servidor da área (mensageria/ligacoes.functions.ts,
//   só admin), que levam cada mudança para a ElevenLabs; depois de cada uma, tudo de CHAVES.ligacoes
//   é relido. A ativação e a desativação não passam por aqui: são as funções de servidor da
//   Configuração (dados/configuracao.ts).

/** Os agentes de voz e a versão da configuração que o código aplica hoje (L13). */
export interface AgentesLigacao {
  agentes: AgenteLigacao[];
  /** A versão "do código": agente com `versaoConfig` menor tem atualização (o aviso da aba Agentes). */
  versaoCodigo: number;
}

/** A situação das ligações no que todo membro lê (o topo do atendente, que não chama o servidor). */
export interface SituacaoLigacoes {
  ativas: boolean;
  /** O número com as ligações ativas (o nome da conexão). */
  numero: string | null;
}

/**
 * O que a resposta do Atender trouxe (cada campo só quando veio bem formado). A `reconciliacao`
 * (P3-36): `nao_precisa` = não havia linha de telefone no pedido; `confirmada` = os canais
 * confirmaram; `pendente` = a escolha ficou gravada e a troca nos números ainda não confirmou.
 */
export interface RespostaAtender {
  reconciliacao?: ReconciliacaoDoAtender | undefined;
  canais?: CanaisAtende | undefined;
}

const RECONCILIACOES: readonly string[] = ["nao_precisa", "confirmada", "pendente"];

/**
 * AI5: o erro do Atender quando outra escolha entrou no meio (a tela mostra o texto da seção 11.1 e
 * relê). Preso ao tipo da função do servidor: se o contrato trocar o nome, o build quebra aqui.
 */
type ErroDoAtender = Extract<
  Awaited<ReturnType<typeof atenderAgenteLigacao>>,
  { ok: false }
>["erro"];
const ESCOLHA_MUDOU = "escolha_mudou" satisfies ErroDoAtender;

/** A resposta crua do Atender no formato da tela; a forma inesperada fica de fora, sem lançar. */
export function respostaDoAtender(bruto: unknown): RespostaAtender {
  const o = bruto && typeof bruto === "object" ? (bruto as Record<string, unknown>) : {};
  const rec = o["reconciliacao"];
  const canais = o["canais"];
  return {
    ...(typeof rec === "string" && RECONCILIACOES.includes(rec)
      ? { reconciliacao: rec as ReconciliacaoDoAtender }
      : {}),
    ...(canais && typeof canais === "object" ? { canais: canais as CanaisAtende } : {}),
  };
}

export interface AcoesLigacoes {
  /** Só o admin. `id` = o agente novo (o primeiro agente já nasce atendendo). */
  criarAgente(campos: CamposAgente): Promise<Resultado>;
  /** Só o admin. Leva a configuração inteira para a ElevenLabs (L10). */
  salvarAgente(agenteId: string, campos: CamposAgente): Promise<Resultado>;
  /** Só o admin. Recusa `agente_que_atende` para o agente que atende (L10). */
  apagarAgente(agenteId: string): Promise<Resultado>;
  /**
   * Só o admin. Este agente passa a atender as ligações (L11). O `valor` traz o que a resposta disse
   * da reconciliação (P3-36) e o estado de cada canal nela (P3-18), quando vieram.
   */
  atender(agenteId: string): Promise<Resultado<RespostaAtender>>;
  /** Só o admin. Leva os agentes para a versão do código (L13). */
  atualizarAgentes(): Promise<Resultado>;
  /** Só o admin. */
  salvarLimites(limites: LimitesLigacoes): Promise<Resultado>;
}

/* ---------- apoio ---------- */

/** O nome do contato como as listas mostram: o da ficha, ou o do WhatsApp; nulo sem nenhum. */
function nomeDoContato(
  c: { nome: string | null; nome_whatsapp: string | null } | undefined,
): string | null {
  return c?.nome?.trim() || c?.nome_whatsapp?.trim() || null;
}

/** As ligações guardadas com o contato (pela conversa) e o nome do agente. */
export function juntarLigacoes(
  guardadas: readonly LigacaoGuardada[],
  estado: Pick<EstadoExemplo, "conversas" | "contatos">,
  agentes: readonly AgenteLigacao[],
): Ligacao[] {
  const conversas = new Map(estado.conversas.map((c) => [c.id, c]));
  const contatos = new Map(estado.contatos.map((c) => [c.id, c]));
  const nomes = new Map(agentes.map((a) => [a.id, a.nome]));
  return (
    guardadas
      // a conversa apagada (cascade) leva a ligação junto
      .filter((l) => conversas.has(l.conversaId))
      .map((l) => {
        const contato = contatos.get(conversas.get(l.conversaId)!.contato_id);
        return {
          ...l,
          contatoId: contato?.id ?? null,
          nome: nomeDoContato(contato),
          telefone: contato?.telefone ?? null,
          agenteNome: l.agenteId ? (nomes.get(l.agenteId) ?? null) : null,
        };
      })
  );
}

/* ---------- modo exemplo ---------- */

function useHistoricoExemplo(): Leitura<Ligacao[]> {
  const { estado } = useExemplo();
  const { historicoLigacoes, conversas, contatos, ligacaoAgentes } = estado;
  return useMemo(
    () =>
      pronta(
        juntarLigacoes(historicoLigacoes ?? [], { conversas, contatos }, ligacaoAgentes ?? []),
      ),
    [historicoLigacoes, conversas, contatos, ligacaoAgentes],
  );
}

function useAgentesExemplo(): Leitura<AgentesLigacao> {
  const { estado } = useExemplo();
  const agentes = estado.ligacaoAgentes;
  return useMemo(
    () => pronta({ agentes: agentes ?? [], versaoCodigo: VERSAO_AGENTE_EXEMPLO }),
    [agentes],
  );
}

function useLimitesExemplo(): Leitura<LimitesLigacoes> {
  const { estado } = useExemplo();
  const limites = estado.limitesLigacoes;
  return useMemo(() => pronta(limites ?? LIMITES_PADRAO), [limites]);
}

function useSituacaoExemplo(): Leitura<SituacaoLigacoes | null> {
  const { estado } = useExemplo();
  const { conexao, chaves, configuracao, ligacoes } = estado;
  return useMemo(() => {
    const e = estadoLigacoesExemplo({ conexao, chaves, configuracao, ligacoes });
    return pronta({ ativas: e.situacao === "ativa", numero: e.numero });
  }, [conexao, chaves, configuracao, ligacoes]);
}

function useAcoesExemplo(): AcoesLigacoes {
  const { acoes } = useExemplo();
  return useMemo<AcoesLigacoes>(
    () => ({
      criarAgente: async (campos) => acoes.criarAgenteLigacao(campos, VERSAO_AGENTE_EXEMPLO),
      salvarAgente: async (id, campos) =>
        acoes.salvarAgenteLigacao(id, campos, VERSAO_AGENTE_EXEMPLO),
      apagarAgente: async (id) => acoes.apagarAgenteLigacao(id),
      atender: async (id) => {
        const r = acoes.atenderAgenteLigacao(id);
        return r.ok ? { ok: true, valor: respostaDoAtender(r) } : r;
      },
      atualizarAgentes: async () => acoes.atualizarAgentesLigacao(VERSAO_AGENTE_EXEMPLO),
      salvarLimites: async (limites) => acoes.salvarLimitesLigacoes(limites),
    }),
    [acoes],
  );
}

/* ---------- modo banco ---------- */

/** Quantas ligações o Histórico lê (as mais recentes). */
export const LIMITE_HISTORICO_LIGACOES = 300;

const VALE_MS = 15_000;

const COLUNAS_AGENTE =
  "id, nome, uso, objetivo, instrucoes, regras_equipe, voz_id, voz_nome, perfil, saudacao, duracao_max_s, " +
  "silencio_s, atende, id_externo, versao_config, sincronizado_em, erro_sincronia, criado_em, atualizado_em";

const COLUNAS_LIGACAO =
  "id, conversa_id, mensagem_id, agente_id, direcao, status, iniciada_em, encerrada_em, duracao_s, " +
  "motivo_fim, resumo, transcricao, passou_equipe, objetivo";

/**
 * P3-9: as colunas do canal de cada ligação (spec, seção 5.2). Elas entram no
 * select do Histórico e no do bloco da ligação no Chat junto com o adaptador real do banco; antes
 * dele, a leitura fica a de hoje e o Histórico não mostra selo. O leitor é o `canalDaLinha`.
 */
export const COLUNAS_CANAL_LIGACAO = "canal, numero_externo";

/**
 * As leituras das ligações pedem o canal (P3-9). Presa à decisão do adaptador real (P3-14): a
 * mesma constante que o servidor segue em `temAdaptadorTelefone` (um teste confere que as duas
 * andam juntas). Sem o adaptador, o banco ainda não tem `ligacoes.canal` nem
 * `ligacoes.numero_externo`, e o select com elas falharia a leitura inteira; com ele, a migration
 * já está aplicada, e o telefone sai do cartão do WhatsApp e ganha o teto de 32 min.
 */
export const HISTORICO_LE_CANAL: boolean = TEM_ADAPTADOR_TELEFONE;

/**
 * As colunas do bloco da ligação no Chat, com as do canal quando `comCanal` (spec,
 * seção 15, P3-25): o canal dá o teto de 32 min do telefone, e o número vem na mesma projeção do
 * Histórico.
 */
export function colunasDaLigacaoDaMensagem(comCanal: boolean = HISTORICO_LE_CANAL): string {
  const base =
    "id, status, iniciada_em, duracao_s, resumo, transcricao, passou_equipe, ligacao_agentes(nome)";
  return comCanal ? `${base}, ${COLUNAS_CANAL_LIGACAO}` : base;
}

/**
 * A linha de telefone de cada ligação (`ligacoes.linha_id`, spec, seção 5.2): só o
 * Histórico a pede, junto com as colunas do canal. A conferência do assistente "Configurar ligações"
 * só aceita a ligação que chegou na linha que ela olha (a outra linha, ou a de antes, não conta).
 */
export const COLUNA_LINHA_LIGACAO = "linha_id";

/** As colunas do Histórico, com as do canal (e a linha) quando `comCanal`. */
export function colunasDoHistorico(comCanal: boolean = HISTORICO_LE_CANAL): string {
  const base = comCanal
    ? `${COLUNAS_LIGACAO}, ${COLUNAS_CANAL_LIGACAO}, ${COLUNA_LINHA_LIGACAO}`
    : COLUNAS_LIGACAO;
  return `${base}, conversas(contato_id, contatos(id, nome, nome_whatsapp, telefone))`;
}

/** Uma linha de `ligacao_agentes` como o banco devolve. */
export interface LinhaAgenteBanco {
  id: string;
  nome: string;
  /** Receptivo ou Ativo (spec, A1); ausente = Receptivo (o padrão do banco). */
  uso?: AgenteLigacao["uso"] | undefined;
  objetivo: AgenteLigacao["objetivo"];
  instrucoes: string;
  regras_equipe: string | null;
  voz_id: string | null;
  voz_nome: string | null;
  perfil: AgenteLigacao["perfil"];
  saudacao: string;
  duracao_max_s: number;
  silencio_s: number;
  atende: boolean;
  id_externo: string | null;
  versao_config: number;
  sincronizado_em: string | null;
  erro_sincronia: string | null;
  criado_em: string;
  atualizado_em: string;
}

/** Uma linha de `ligacoes` como o banco devolve (com o contato, pela conversa, no Histórico). */
export interface LinhaLigacaoBanco {
  id: string;
  conversa_id: string;
  mensagem_id: string | null;
  agente_id: string | null;
  direcao: Ligacao["direcao"];
  status: Ligacao["status"];
  iniciada_em: string;
  encerrada_em: string | null;
  duracao_s: number | null;
  motivo_fim: string | null;
  resumo: string | null;
  transcricao: unknown;
  passou_equipe: boolean;
  /** O objetivo da ligação de saída (A3); nulo sem objetivo. */
  objetivo?: string | null | undefined;
  /** P3-9: o canal e o número do outro lado, quando a leitura os trouxer (COLUNAS_CANAL_LIGACAO). */
  canal?: string | null | undefined;
  numero_externo?: string | null | undefined;
  /** A linha de telefone da ligação, quando a leitura a trouxer (COLUNA_LINHA_LIGACAO). */
  linha_id?: string | null | undefined;
  conversas?: {
    contato_id: string;
    contatos: {
      id: string;
      nome: string | null;
      nome_whatsapp: string | null;
      telefone: string | null;
    } | null;
  } | null;
}

/** O agente na forma da tela; `contextoEm` é a versão mais recente do Contexto (L14). */
export function agenteDaLinha(l: LinhaAgenteBanco, contextoEm: string | null): AgenteLigacao {
  return {
    id: l.id,
    nome: l.nome,
    uso: l.uso === "ligar" ? "ligar" : "receber",
    objetivo: l.objetivo,
    instrucoes: l.instrucoes,
    regrasEquipe: l.regras_equipe,
    vozId: l.voz_id,
    vozNome: l.voz_nome,
    perfil: l.perfil,
    saudacao: l.saudacao,
    duracaoMaxS: l.duracao_max_s,
    silencioS: l.silencio_s,
    atende: l.atende,
    versaoConfig: l.versao_config,
    erroSincronia: l.erro_sincronia,
    atrasadoContexto: !!l.id_externo && agenteAtrasDoContexto(l.sincronizado_em, contextoEm),
    semAgenteLa: !l.id_externo,
    criadoEm: l.criado_em,
    atualizadoEm: l.atualizado_em,
  };
}

/**
 * As falas gravadas (`[{papel: "lead"|"nina", texto, segundos}]`) na forma da tela, sem as marcas de
 * emoção (as ligações gravadas antes da limpeza também saem limpas). O que vier fora do formato sai.
 */
export function falasDaLinha(json: unknown): FalaLigacao[] {
  if (!Array.isArray(json)) return [];
  const falas: FalaLigacao[] = [];
  for (const f of json) {
    if (!f || typeof f !== "object") continue;
    const o = f as Record<string, unknown>;
    const papel = o["papel"] === "lead" ? "lead" : o["papel"] === "nina" ? "agente" : null;
    const texto = typeof o["texto"] === "string" ? semMarcasDeEmocao(o["texto"]) : "";
    if (!papel || !texto) continue;
    const seg = o["segundos"];
    falas.push({
      papel,
      texto,
      segundos: typeof seg === "number" && Number.isFinite(seg) && seg > 0 ? Math.floor(seg) : 0,
    });
  }
  return falas;
}

/**
 * P3-9: o canal e o número de uma linha de `ligacoes`, quando a leitura os traz. Sem a coluna (a
 * leitura de hoje), nada: a ligação fica sem canal, e o Histórico, sem selo. Com ela, o WhatsApp é
 * "whatsapp" e o telefone leva o número (a forma canônica, ou o "+" de fora do Brasil; nulo no
 * oculto). Um valor que a tela não conhece fica sem canal.
 */
export function canalDaLinha(
  l: Pick<LinhaLigacaoBanco, "canal" | "numero_externo" | "linha_id">,
): Pick<Ligacao, "canal" | "numeroExterno" | "linhaId"> {
  if (l.canal === "whatsapp") return { canal: "whatsapp" };
  if (l.canal !== "telefone") return {};
  const n = typeof l.numero_externo === "string" ? l.numero_externo.trim() : "";
  // a linha só quando a leitura a traz (sem ela, a ligação fica sem linha, e a conferência não a conta)
  const linha = typeof l.linha_id === "string" && l.linha_id ? { linhaId: l.linha_id } : {};
  return { canal: "telefone", numeroExterno: /^\+?\d{8,15}$/.test(n) ? n : null, ...linha };
}

/** A ligação na forma da tela, com o contato (pela conversa) e o nome do agente. */
export function ligacaoDaLinha(
  l: LinhaLigacaoBanco,
  nomesAgentes: ReadonlyMap<string, string>,
): Ligacao {
  const contato = l.conversas?.contatos ?? null;
  return {
    id: l.id,
    conversaId: l.conversa_id,
    mensagemId: l.mensagem_id,
    agenteId: l.agente_id,
    direcao: l.direcao,
    status: l.status,
    iniciadaEm: l.iniciada_em,
    encerradaEm: l.encerrada_em,
    duracaoS: l.duracao_s,
    motivoFim: l.motivo_fim,
    // o aviso da ElevenLabs de que não resumiu, gravado antes do filtro do pós-chamada, é sem resumo
    resumo: resumoUtil(l.resumo) || null,
    transcricao: falasDaLinha(l.transcricao),
    passouEquipe: l.passou_equipe,
    objetivo: typeof l.objetivo === "string" && l.objetivo.trim() ? l.objetivo.trim() : null,
    contatoId: contato?.id ?? l.conversas?.contato_id ?? null,
    nome: nomeDoContato(contato ?? undefined),
    telefone: contato?.telefone ?? null,
    agenteNome: l.agente_id ? (nomesAgentes.get(l.agente_id) ?? null) : null,
    ...canalDaLinha(l),
  };
}

function exigirCliente(cliente: ClienteSupabase | null, quem: string): ClienteSupabase {
  if (!cliente) throw new Error(`${quem} só funciona no <ProvedorDados fonte="banco">.`);
  return cliente;
}

export function opcoesAgentesLigacao(cliente: ClienteSupabase) {
  return queryOptions({
    queryKey: [...CHAVES.ligacoes, "agentes"] as const,
    queryFn: async (): Promise<LinhaAgenteBanco[]> => {
      const { data, error } = await cliente
        .from("ligacao_agentes")
        .select(COLUNAS_AGENTE)
        .order("criado_em", { ascending: true })
        .order("id", { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as LinhaAgenteBanco[];
    },
    staleTime: VALE_MS,
    retry: repetirSoFalha,
    // ligacao_agentes não está no tempo real: relê no foco e a cada 60 s
    refetchInterval: RELER_SEM_TEMPO_REAL_MS,
    refetchOnWindowFocus: "always",
  });
}

export function opcoesHistoricoLigacoes(cliente: ClienteSupabase) {
  return queryOptions({
    queryKey: [...CHAVES.ligacoes, "historico"] as const,
    queryFn: async (): Promise<LinhaLigacaoBanco[]> => {
      const { data, error } = await cliente
        .from("ligacoes")
        .select(colunasDoHistorico())
        .order("iniciada_em", { ascending: false })
        .order("id", { ascending: false })
        .limit(LIMITE_HISTORICO_LIGACOES);
      if (error) throw error;
      return (data ?? []) as unknown as LinhaLigacaoBanco[];
    },
    staleTime: VALE_MS,
    retry: repetirSoFalha,
  });
}

/** A posição de uma ligação na ordem do Histórico, a do banco: `iniciada_em` e, no empate, o `id`. */
export interface PosicaoNaOrdem {
  iniciadaEm: string;
  id: string;
}

/** As colunas da linha de base da conferência: o id e a posição dele na ordem do Histórico. */
export const COLUNAS_LINHA_DE_BASE = "id, iniciada_em";

/**
 * A linha de base lida: os ids da página e, quando a página veio cheia (o limite do Histórico), a
 * posição da última, a mais antiga dela (a fronteira). A ligação que não passa da fronteira na
 * mesma ordem (a mais antiga que ela) já estava no banco, só não coube na página.
 */
export interface LinhaDeBaseLida {
  ids: string[];
  fronteira: PosicaoNaOrdem | null;
}

/**
 * Lê agora, direto do banco, as ligações que o Histórico lê (a mesma ordem e o mesmo limite, sob a
 * mesma RLS), só com o id e a posição: a linha de base da conferência do passo do telefone no
 * assistente "Configurar ligações". A leitura não passa pelo cache do Histórico, que o tempo real pode
 * cancelar ou trocar por uma resposta de antes. Sem o cliente do banco (o modo exemplo, em que a
 * conferência é simulada), recusa.
 */
export function useLerLinhaDeBase(): () => Promise<LinhaDeBaseLida> {
  const cliente = useClienteDados();
  return useCallback(async () => {
    if (!cliente) throw new Error("sem o banco");
    const { data, error } = await cliente
      .from("ligacoes")
      .select(COLUNAS_LINHA_DE_BASE)
      .order("iniciada_em", { ascending: false })
      .order("id", { ascending: false })
      .limit(LIMITE_HISTORICO_LIGACOES);
    if (error) throw error;
    const linhas = data ?? [];
    const ultima = linhas[linhas.length - 1];
    return {
      ids: linhas.map((l) => l.id),
      fronteira:
        ultima && linhas.length >= LIMITE_HISTORICO_LIGACOES
          ? { iniciadaEm: ultima.iniciada_em, id: ultima.id }
          : null,
    };
  }, [cliente]);
}

/** O tamanho de cada página da leitura da conferência (as entradas da linha, da mais nova). */
export const PAGINA_ENTRADAS_CONFERIDAS = 50;

/** As colunas da ligação que a conferência lê (as do canal só existem com o adaptador). */
export const COLUNAS_ENTRADA_CONFERIDA = `id, direcao, iniciada_em, ${COLUNAS_CANAL_LIGACAO}, ${COLUNA_LINHA_LIGACAO}`;

/** Uma ligação de entrada pelo telefone numa linha, como a conferência a lê. */
export type EntradaConferida = Pick<
  Ligacao,
  "id" | "direcao" | "canal" | "iniciadaEm" | "linhaId" | "numeroExterno"
>;

/** A leitura parada (a conferência acabou, ou outra começou): a resposta não vale mais. */
class LeituraParada extends Error {
  constructor() {
    super("leitura parada");
  }
}

/**
 * Lê agora, direto do banco, uma página das ligações de entrada pelo telefone de uma linha, na ordem
 * do Histórico (`iniciada_em` e `id`, da mais nova): a conferência do passo do telefone no assistente
 * "Configurar ligações". Com `depois`, só as que vêm depois dessa posição na mesma ordem (o cursor:
 * a última da página anterior). Sem cache: cada chamada é uma leitura nova, e o `sinal` a cancela
 * (a conferência que acabou não espera a resposta). Sem o canal na leitura (antes do adaptador,
 * HISTORICO_LE_CANAL), não há ligação pelo telefone: a página vem vazia, sem ler. Sem o cliente do
 * banco (o modo exemplo, em que a conferência é simulada), recusa.
 */
export function useLerEntradasDaLinha(): (
  linhaId: string,
  depois: PosicaoNaOrdem | null,
  sinal: AbortSignal,
) => Promise<EntradaConferida[]> {
  const cliente = useClienteDados();
  return useCallback(
    async (linhaId, depois, sinal) => {
      if (!cliente) throw new Error("sem o banco");
      if (sinal.aborted) throw new LeituraParada();
      if (!HISTORICO_LE_CANAL) return [];
      let q = cliente
        .from("ligacoes")
        .select(COLUNAS_ENTRADA_CONFERIDA)
        // as colunas do canal e da linha só entram nos tipos gerados com o adaptador
        .filter("linha_id", "eq", linhaId)
        .filter("canal", "eq", "telefone")
        .eq("direcao", "entrada");
      // o cursor com o valor que o próprio banco devolveu (entre aspas: a hora tem ".", ":" e "+")
      if (depois)
        q = q.or(
          `iniciada_em.lt."${depois.iniciadaEm}",and(iniciada_em.eq."${depois.iniciadaEm}",id.lt."${depois.id}")`,
        );
      const { data, error } = await q
        .order("iniciada_em", { ascending: false })
        .order("id", { ascending: false })
        .limit(PAGINA_ENTRADAS_CONFERIDAS)
        .abortSignal(sinal);
      if (sinal.aborted) throw new LeituraParada();
      if (error) throw error;
      return ((data ?? []) as unknown as LinhaEntradaConferida[]).map((l) => ({
        id: l.id,
        direcao: l.direcao,
        canal: l.canal ?? undefined,
        iniciadaEm: l.iniciada_em,
        linhaId: l.linha_id,
        numeroExterno: l.numero_externo,
      }));
    },
    [cliente],
  );
}

interface LinhaEntradaConferida {
  id: string;
  direcao: Ligacao["direcao"];
  iniciada_em: string;
  canal?: Ligacao["canal"] | null;
  numero_externo: string | null;
  linha_id: string | null;
}

export function opcoesLimitesLigacoes(cliente: ClienteSupabase) {
  return queryOptions({
    queryKey: [...CHAVES.ligacoes, "limites"] as const,
    queryFn: async (): Promise<LimitesLigacoes> => {
      const { data, error } = await cliente
        .from("configuracao")
        .select("ligacoes_simultaneas, ligacoes_por_dia, ligacoes_por_contato")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      // sem a linha, ou com uma coluna fora do formato, o padrão daquele limite
      const n = (v: unknown, padrao: number) => (Number.isInteger(v) ? (v as number) : padrao);
      return {
        simultaneas: n(data?.ligacoes_simultaneas, LIMITES_PADRAO.simultaneas),
        porDia: n(data?.ligacoes_por_dia, LIMITES_PADRAO.porDia),
        porContato: n(data?.ligacoes_por_contato, LIMITES_PADRAO.porContato),
      };
    },
    staleTime: VALE_MS,
    retry: repetirSoFalha,
  });
}

/** A ligação de uma mensagem do tipo "ligacao" (o bloco do Chat). Nula = não achada. */
export function opcoesLigacaoDaMensagem(cliente: ClienteSupabase, mensagemId: string) {
  return queryOptions({
    queryKey: [...CHAVES.ligacoes, "da-mensagem", mensagemId] as const,
    queryFn: async (): Promise<LigacaoDaMensagem | null> => {
      const { data, error } = await cliente
        .from("ligacoes")
        .select(colunasDaLigacaoDaMensagem())
        .eq("mensagem_id", mensagemId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const l = data as unknown as {
        id: string;
        status: Ligacao["status"];
        iniciada_em: string;
        duracao_s: number | null;
        resumo: string | null;
        transcricao: unknown;
        passou_equipe: boolean;
        ligacao_agentes: { nome: string } | null;
        canal?: string | null;
        numero_externo?: string | null;
      };
      return {
        id: l.id,
        status: l.status,
        iniciadaEm: l.iniciada_em,
        duracaoS: l.duracao_s,
        resumo: l.resumo,
        transcricao: falasDaLinha(l.transcricao),
        passouEquipe: l.passou_equipe,
        agenteNome: l.ligacao_agentes?.nome ?? null,
        ...(l.canal === "telefone" || l.canal === "whatsapp" ? { canal: l.canal } : {}),
        ...(typeof l.numero_externo === "string" ? { numeroExterno: l.numero_externo } : {}),
      };
    },
    staleTime: VALE_MS,
    retry: repetirSoFalha,
  });
}

/** A data da versão mais recente do Contexto (o "em dia" dos agentes, L14). */
function useContextoEm(): string | null {
  const contexto = useDados().useContextoAtual();
  return contexto.dados?.criado_em ?? null;
}

function useAgentesBanco(): Leitura<AgentesLigacao> {
  const cliente = exigirCliente(useClienteDados(), "useAgentesLigacao()");
  const q = useQuery(opcoesAgentesLigacao(cliente));
  const contextoEm = useContextoEm();
  const leitura = paraLeitura(q);
  const dados = useMemo(
    () =>
      q.data
        ? { agentes: q.data.map((l) => agenteDaLinha(l, contextoEm)), versaoCodigo: VERSAO_AGENTE }
        : undefined,
    [q.data, contextoEm],
  );
  return { ...leitura, dados };
}

function useHistoricoBanco(): Leitura<Ligacao[]> {
  const cliente = exigirCliente(useClienteDados(), "useHistoricoLigacoes()");
  const q = useQuery(opcoesHistoricoLigacoes(cliente));
  const agentes = useQuery(opcoesAgentesLigacao(cliente));
  const leitura = paraLeitura(q);
  const dados = useMemo(() => {
    if (!q.data) return undefined;
    const nomes = new Map((agentes.data ?? []).map((a) => [a.id, a.nome]));
    return q.data.map((l) => ligacaoDaLinha(l, nomes));
  }, [q.data, agentes.data]);
  return { ...leitura, dados };
}

function useLimitesBanco(): Leitura<LimitesLigacoes> {
  const cliente = exigirCliente(useClienteDados(), "useLimitesLigacoes()");
  return paraLeitura(useQuery(opcoesLimitesLigacoes(cliente)));
}

/**
 * O que todo membro lê (o membro não lê `conexoes.parametros`): as ligações estão ativas quando o
 * agente que atende existe na ElevenLabs (a desativação zera o id_externo); o número é o nome da
 * conexão ativa.
 */
function useSituacaoBanco(): Leitura<SituacaoLigacoes | null> {
  const cliente = exigirCliente(useClienteDados(), "useSituacaoLigacoes()");
  const q = useQuery(opcoesAgentesLigacao(cliente));
  const conexao = useDados().useConexaoAtiva();
  const leitura = paraLeitura(q);
  const nome = conexao.dados?.nome ?? null;
  const dados = useMemo(() => {
    if (!q.data) return undefined;
    const ativas = q.data.some((a) => a.atende && !!a.id_externo);
    return { ativas, numero: ativas ? nome : null };
  }, [q.data, nome]);
  return { ...leitura, dados };
}

/** As funções de servidor da área (troca nos testes por ServidorLigacoesContexto). */
export interface ServidorLigacoes {
  criarAgente(campos: CamposAgente): Promise<unknown>;
  salvarAgente(agenteId: string, campos: CamposAgente): Promise<unknown>;
  apagarAgente(agenteId: string): Promise<unknown>;
  atender(agenteId: string): Promise<unknown>;
  atualizarAgentes(): Promise<unknown>;
  sincronizarContexto(): Promise<unknown>;
  salvarLimites(limites: LimitesLigacoes): Promise<unknown>;
  adotarAgenteDoTronco(): Promise<unknown>;
}

export const SERVIDOR_LIGACOES: ServidorLigacoes = {
  criarAgente: (campos) => criarAgenteLigacao({ data: { campos: { ...campos } } }),
  salvarAgente: (agenteId, campos) =>
    salvarAgenteLigacao({ data: { agenteId, campos: { ...campos } } }),
  apagarAgente: (agenteId) => apagarAgenteLigacao({ data: { agenteId } }),
  atender: (agenteId) => atenderAgenteLigacao({ data: { agenteId } }),
  atualizarAgentes: () => atualizarAgentesLigacao({ data: {} }),
  sincronizarContexto: () => sincronizarContextoLigacao({ data: {} }),
  salvarLimites: (limites) => salvarLimitesLigacoes({ data: { limites: { ...limites } } }),
  adotarAgenteDoTronco: () => adotarAgenteDoTronco({ data: {} }),
};

/** Troca as funções de servidor (testes). Sem provedor, valem as de verdade. */
export const ServidorLigacoesContexto = createContext<ServidorLigacoes>(SERVIDOR_LIGACOES);

/**
 * A resposta de uma função de servidor como `Resultado`. As recusas que a tela conhece ficam com o
 * código; as outras vão como `falha`, com a frase fixa do servidor no `detalhe` (nunca o texto cru
 * de um erro de rede).
 */
export function resultadoDoServidor(r: unknown): Resultado {
  if (!r || typeof r !== "object") return { ok: false, erro: "falha" };
  const o = r as Record<string, unknown>;
  if (o["ok"] === true)
    return typeof o["id"] === "string" ? { ok: true, id: o["id"] } : { ok: true };
  const erro = typeof o["erro"] === "string" ? o["erro"] : "falha";
  const mensagem =
    typeof o["mensagem"] === "string" && o["mensagem"].trim() ? o["mensagem"] : undefined;
  if (erro === "sem_acesso" || erro === "nao_encontrado" || erro === "agente_que_atende")
    return mensagem ? { ok: false, erro, detalhe: mensagem } : { ok: false, erro };
  return mensagem ? { ok: false, erro: "falha", detalhe: mensagem } : { ok: false, erro: "falha" };
}

function useAcoesBanco(): AcoesLigacoes {
  const servidor = useContext(ServidorLigacoesContexto);
  const qc = useQueryClient();
  return useMemo<AcoesLigacoes>(() => {
    const chamar = async (f: () => Promise<unknown>): Promise<Resultado> => {
      let r: Resultado;
      try {
        r = resultadoDoServidor(await f());
      } catch {
        // nunca o texto cru: pode citar a entrada
        r = { ok: false, erro: "falha" };
      }
      // a recusa também pode ter mudado a linha (o erro_sincronia): relê sempre. Com a linha de
      // telefone, os gêmeos e quem atende no número também mudam: o cartão da linha e os canais
      // releem (P3-6)
      await qc.invalidateQueries({ queryKey: CHAVES.ligacoes });
      void qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
      void qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.canais });
      if (!r.ok && r.erro === "sem_acesso") void qc.invalidateQueries({ queryKey: CHAVES.eu });
      return r;
    };
    return {
      criarAgente: (campos) => chamar(() => servidor.criarAgente(campos)),
      salvarAgente: (id, campos) => chamar(() => servidor.salvarAgente(id, campos)),
      apagarAgente: (id) => chamar(() => servidor.apagarAgente(id)),
      atender: async (id) => {
        let bruto: unknown;
        const r = await chamar(async () => (bruto = await servidor.atender(id)));
        if (r.ok) return { ...r, valor: respostaDoAtender(bruto) };
        // AI5: outra escolha entrou no meio; o chamar já releu a lista e a linha
        const erro =
          bruto && typeof bruto === "object" ? (bruto as Record<string, unknown>)["erro"] : null;
        return erro === ESCOLHA_MUDOU
          ? { ok: false, erro: "falha", detalhe: TEXTO_ESCOLHA_MUDOU }
          : r;
      },
      atualizarAgentes: () => chamar(() => servidor.atualizarAgentes()),
      salvarLimites: (limites) => chamar(() => servidor.salvarLimites(limites)),
    };
  }, [servidor, qc]);
}

/**
 * Depois de salvar o Contexto pela tela (L14): os agentes atrás dele recebem o Contexto novo, sem
 * bloquear quem salvou. Um erro fica no erro_sincronia do agente (a aba Agentes avisa). No exemplo,
 * não faz nada.
 */
export function useSincronizarAgentesComContexto(): () => void {
  const servidor = useContext(ServidorLigacoesContexto);
  const qc = useQueryClient();
  const modo = useModoDados();
  return useCallback(() => {
    if (modo !== "banco") return;
    void servidor
      .sincronizarContexto()
      .catch(() => undefined)
      .then(() => qc.invalidateQueries({ queryKey: CHAVES.ligacoes }));
  }, [servidor, qc, modo]);
}

/**
 * As ligações da primeira versão (L43): ativas e sem o agente que atende na lista (nenhuma linha,
 * ou a que atende sem o agente lá). O admin, ao abrir a área, chama `adotarAgenteDoTronco` uma vez:
 * nasce a linha "Nina", ligada ao agente que já está no número. Devolve true enquanto prepara (a aba
 * Agentes mostra o carregando no lugar do "nenhum agente"). Uma vez por montagem: o que falhar fica
 * no cartão (erro_sincronia) e a próxima abertura tenta de novo. No exemplo, não faz nada.
 */
export function useAdotarAgenteDoTronco(
  ativas: boolean,
  agentes: readonly AgenteLigacao[] | undefined,
): boolean {
  return ADOTAR[useModoDados()](ativas, agentes);
}

function useAdotarBanco(ativas: boolean, agentes: readonly AgenteLigacao[] | undefined): boolean {
  const servidor = useContext(ServidorLigacoesContexto);
  const qc = useQueryClient();
  const tentou = useRef(false);
  const vivo = useRef(true);
  const [preparando, setPreparando] = useState(false);
  const falta = ativas && !!agentes && !agentes.some((a) => a.atende && !a.semAgenteLa);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);
  useEffect(() => {
    if (!falta || tentou.current) return;
    tentou.current = true;
    setPreparando(true);
    void servidor
      .adotarAgenteDoTronco()
      .catch(() => undefined)
      .then(() => qc.invalidateQueries({ queryKey: CHAVES.ligacoes }))
      .finally(() => {
        if (vivo.current) setPreparando(false);
      });
  }, [falta, servidor, qc]);
  return preparando;
}

const ADOTAR = { banco: useAdotarBanco, exemplo: () => false } as const;

/* ---------- a ligação de uma mensagem do Chat ---------- */

/** O que o bloco da ligação no Chat mostra (a linha de `ligacoes` da mensagem do tipo "ligacao"). */
export interface LigacaoDaMensagem {
  id: string;
  status: Ligacao["status"];
  iniciadaEm: string;
  duracaoS: number | null;
  resumo: string | null;
  transcricao: FalaLigacao[];
  passouEquipe: boolean;
  agenteNome: string | null;
  /** O canal, quando a leitura o traz (P3-14): o telefone conta 32 min de andamento (T35). */
  canal?: CanalLigacao | undefined;
  /** O número do outro lado na ligação por telefone, quando a leitura o traz (P3-25). */
  numeroExterno?: string | undefined;
}

function useLigacaoDaMensagemBanco(mensagemId: string): Leitura<LigacaoDaMensagem | null> {
  const cliente = exigirCliente(useClienteDados(), "useLigacaoDaMensagem()");
  return paraLeitura(useQuery(opcoesLigacaoDaMensagem(cliente, mensagemId)));
}

function useLigacaoDaMensagemExemplo(mensagemId: string): Leitura<LigacaoDaMensagem | null> {
  const { estado } = useExemplo();
  const { historicoLigacoes, ligacaoAgentes } = estado;
  return useMemo(() => {
    const l = (historicoLigacoes ?? []).find((x) => x.mensagemId === mensagemId);
    if (!l) return pronta(null);
    const agente = (ligacaoAgentes ?? []).find((a) => a.id === l.agenteId);
    return pronta({
      id: l.id,
      status: l.status,
      iniciadaEm: l.iniciadaEm,
      duracaoS: l.duracaoS,
      resumo: l.resumo,
      transcricao: l.transcricao,
      passouEquipe: l.passouEquipe,
      agenteNome: agente?.nome ?? null,
      ...(l.canal ? { canal: l.canal } : {}),
      ...(l.numeroExterno ? { numeroExterno: l.numeroExterno } : {}),
    });
  }, [historicoLigacoes, ligacaoAgentes, mensagemId]);
}

/* ---------- o que a tela usa ---------- */

const HISTORICO = { banco: useHistoricoBanco, exemplo: useHistoricoExemplo } as const;
const AGENTES = { banco: useAgentesBanco, exemplo: useAgentesExemplo } as const;
const LIMITES = { banco: useLimitesBanco, exemplo: useLimitesExemplo } as const;
const SITUACAO = { banco: useSituacaoBanco, exemplo: useSituacaoExemplo } as const;
const AGIR = { banco: useAcoesBanco, exemplo: useAcoesExemplo } as const;
const DA_MENSAGEM = {
  banco: useLigacaoDaMensagemBanco,
  exemplo: useLigacaoDaMensagemExemplo,
} as const;

/** O histórico das ligações, com o contato e o agente (todo membro). */
export function useHistoricoLigacoes(): Leitura<Ligacao[]> {
  return HISTORICO[useModoDados()]();
}

/** Os agentes de voz e a versão do código. */
export function useAgentesLigacao(): Leitura<AgentesLigacao> {
  return AGENTES[useModoDados()]();
}

/** Os limites das ligações da conta. */
export function useLimitesLigacoes(): Leitura<LimitesLigacoes> {
  return LIMITES[useModoDados()]();
}

/**
 * A situação das ligações como todo membro lê (o topo do atendente). O admin lê pelo servidor
 * (`estadoLigacoes`, com os requisitos e as pendências).
 */
export function useSituacaoLigacoes(): Leitura<SituacaoLigacoes | null> {
  return SITUACAO[useModoDados()]();
}

/** As ações da área. Nunca lançam: a recusada devolve o erro. */
export function useAcoesLigacoes(): AcoesLigacoes {
  return AGIR[useModoDados()]();
}

/** A ligação de uma mensagem do tipo "ligacao" (o bloco do Chat). Nula = não achada. */
export function useLigacaoDaMensagem(mensagemId: string): Leitura<LigacaoDaMensagem | null> {
  return DA_MENSAGEM[useModoDados()](mensagemId);
}
