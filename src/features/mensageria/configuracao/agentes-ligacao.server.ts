// Os agentes de voz e os limites das ligações (spec, L2, L3, L10, L11, L13,
// L14 e L19; 2.2). Só o admin (membroAdmin). As leituras são da tela, pela RLS.
//
// - Com as ligações ativas, cada agente é um agente na ElevenLabs (id_externo): criar cria lá,
//   salvar atualiza lá (PATCH) e apagar apaga lá. A sincronia monta a configuração inteira
//   (montarConfigAgente: o agente, os limites, os recursos da conexão e o Contexto inteiro, L14) e
//   grava id_externo, versao_config, sincronizado_em (o criado_em da versão do Contexto que foi
//   no prompt) e erro_sincronia.
// - Sincronias do mesmo agente ao mesmo tempo (L33): a gravação só vale se a linha ainda está como
//   a sincronia leu (atualizado_em). Se outra mudança gravou no meio, ela relê a linha e o
//   Contexto e refaz o PATCH; assim o último PATCH é sempre o de quem gravou por último.
// - A linha que atende sem id_externo (as ligações da primeira versão, ou o passo 8 da ativação que
//   não gravou) adota o agente do tronco (eleven.agenteId) em vez de criar outro (L34).
// - Um agente criado lá que não chega a uma linha, ou que nasce depois de as ligações saírem, é
//   apagado (L36).
// - Sem as ligações ativas, só a linha muda: a ativação cria os agentes a partir das linhas.
// - Atender (L11): o tronco passa para o agente (PATCH do número), a ligacao_agente_atender grava, e
//   parametros.ligacoes.eleven.agenteId acompanha (o agente ligado ao tronco, que a desmontagem
//   apaga na ordem da D17 e que a troca da chave confere, D29).
// - Atualizar (L13 e L14): leva todos os agentes para a versão do código e para o Contexto atual.
//   É o mesmo caminho que roda quando o Contexto é salvo pela tela.
// - Limites: grava configuracao.ligacoes_* e aplica call_limits a todos os agentes.
// - A voz do cartão Voz mudou (L37): os agentes sem voz própria recebem a voz nova.
// - As ligações da primeira versão (L43): ativas, com o agente no tronco e sem nenhuma linha. Ao
//   abrir a área, o admin chama adotarAgenteDoTronco: nasce a linha "Nina", que adota o agente do
//   tronco e o leva para a configuração nova. Sem desativar e ativar de novo.
// - Os endereços (spec, §5): o início que vai no agente sai do estado gravado
//   (urlDoCallbackGravado): com viaEdge, a edge do ref desta cópia; sem o marcador, a origem legada,
//   como a ativação antiga gravou. Estado que não monta o endereço não sincroniza
//   (enderecoDasLigacoesInconsistente). A prévia mexe no agente como o endereço publicado.
// Nenhuma chave, token ou segredo volta no resultado: as mensagens são as fixas.
import { PRAZO_MS, type OpcoesValidacao } from "@/features/servidor/http";
import {
  apagarRecursoEleven,
  apontarTronco,
  atualizarAgente,
  criarAgente,
  montarConfigAgente,
  VERSAO_AGENTE,
  type RecursosDoAgente,
} from "@/features/servidor/ligacoes-elevenlabs";

import { membroAdmin, type ContextoUsuario } from "../configuracao.server";
import { refDoSite } from "../endereco-site.server";
import {
  apagarLinhaAgente,
  atenderAgente,
  atualizarCamposAgente,
  gravarLimites,
  gravarSincronia,
  inserirAgente,
  lerAgente,
  lerLimites,
  listarAgentes,
  soltarAgente,
  type LinhaAgente,
} from "../ligacoes/agentes-banco.server";
import { lerContextoAtual } from "../ligacoes/banco.server";
import { agenteAtrasDoContexto } from "../ligacoes/contexto";
import { lerLigacoesGravadas, urlDoCallbackGravado } from "../ligacoes/gravadas";
import { msgLigacoes } from "../ligacoes/mensagens";
import {
  AGENTE_PADRAO,
  FAIXAS_AGENTE,
  FAIXAS_LIMITES,
  OBJETIVOS_AGENTE,
  PERFIS_AGENTE,
  USOS_AGENTE,
  type AgenteVoz,
  type ErroLigacoes,
  type FalhaLigacoes,
  type LigacoesGravadas,
  type LimitesLigacoes,
} from "../ligacoes/tipos";
import { conexaoAtiva, lerChaveIA } from "../nucleo/conexoes.server";
import { lerConfigVozTela } from "./banco.server";
import type { MarcaDeMutacao } from "../telefone/atende.server";
import type { PortasTelefone } from "../telefone/portas";
import type { CanaisAtende, ReconciliacaoDoAtender } from "../telefone/tipos";
import { gravarLigacoes } from "./ligacoes-banco.server";
import { espelharAgenteDoTronco } from "./tronco-meta.server";

export type ErroAgentes =
  | ErroLigacoes
  | "nao_encontrado"
  | "agente_que_atende"
  | "campos_invalidos"
  /** AI5: no Atender, outra escolha entrou no meio; a tela relê */
  | "escolha_mudou";
export type FalhaAgentes = { ok: false; erro: ErroAgentes; mensagem: string };
/**
 * `canais` (P2-2 e P2-12): só no Atender com a linha de telefone, o estado de cada canal tentado
 * pela reconciliação (o número da linha e o tronco da Meta), no sucesso e na falha.
 * `reconciliacao` (P3-36 e AI5): só no Atender e só numa resposta de sucesso, com a escolha pedida
 * gravada. "confirmada" só com a identidade confirmada tendo o agente pedido como quem atende;
 * "pendente" quando a reconciliação ficou para depois e passa sozinha (a vez ocupada, sem tempo, o
 * canal desconhecido, uma mudança em curso, ou outra escolha confirmada). Uma falha nunca o traz.
 */
export type ResultadoAgentes =
  | { ok: true; id?: string; canais?: CanaisAtende; reconciliacao?: ReconciliacaoDoAtender }
  | (FalhaAgentes & { canais?: CanaisAtende });

/** O admin (o cliente do próprio usuário). */
export type ContextoAgentes = ContextoUsuario;

/** fetch e prazo de cada pedido (os testes passam um fetch falso). */
export type OpcoesAgentes = OpcoesValidacao & {
  /**
   * As portas da telefonia (spec, seção 9.9). Ausente = as de produção, que sem o
   * adaptador são null: tudo segue como hoje, sem nenhuma leitura nova.
   */
  telefone?: PortasTelefone | null;
};

const falha = (erro: ErroAgentes, mensagem: string): FalhaAgentes => ({
  ok: false,
  erro,
  mensagem,
});

export const msgAgentes = {
  semAcesso: () => falha("sem_acesso", "Só um admin pode mudar os agentes e os limites."),
  naoEncontrado: () => falha("nao_encontrado", "Este agente não existe mais. Atualize a página."),
  agenteQueAtende: () =>
    falha(
      "agente_que_atende",
      "Este agente atende as ligações. Escolha outro para atender antes de apagar.",
    ),
  camposInvalidos: (texto: string) => falha("campos_invalidos", texto),
  /** Só um agente Receptivo atende o número (spec, A1). */
  ativoNaoAtende: () =>
    falha(
      "campos_invalidos",
      "Este agente é Ativo: ele faz ligações e não atende o número. Mude para Receptiva para ele atender.",
    ),
  queAtendeFicaReceptivo: () =>
    falha(
      "campos_invalidos",
      "Este agente atende as ligações do número, então ele fica Receptivo. Escolha outro para atender antes de mudar.",
    ),
  recriadoNoMeio: () =>
    falha(
      "erro_ao_gravar",
      "Outra mudança neste agente chegou ao mesmo tempo, e ele voltou para a ElevenLabs. Tente apagar de novo.",
    ),
  ficouNaEleven: () =>
    falha(
      "provedor_fora",
      "O agente saiu da Nina, mas não deu para apagá-lo na ElevenLabs. Apague o agente por lá, em Agents.",
    ),
  /** P2-6: o número da linha ainda aponta para o gêmeo dele, ou a troca de quem atende não terminou. */
  trocaPendente: () =>
    falha(
      "agente_que_atende",
      "O número de telefone ainda pode estar com este agente: a troca de quem atende não terminou. Use Tentar de novo no cartão da linha, em Ligações, e apague depois.",
    ),
  emLigacao: () =>
    falha(
      "agente_que_atende",
      "Este agente está numa ligação agora. Apague depois que ela terminar.",
    ),
  usoMudouNoMeio: () =>
    falha(
      "campos_invalidos",
      "Só um agente Receptivo atende o número, e este agente mudou ao mesmo tempo. Atualize a página e tente de novo.",
    ),
  primeiroReceptivo: () =>
    falha(
      "campos_invalidos",
      "O primeiro agente atende as ligações do número, então ele tem de ser Receptivo.",
    ),
  naoApagou: () =>
    falha(
      "provedor_fora",
      "Não deu para apagar o agente na ElevenLabs agora. Tente de novo em alguns minutos.",
    ),
  /** O que ficou salvo na Nina e não chegou à ElevenLabs. */
  salvoSemSincronia: (f: { erro: ErroAgentes; mensagem: string }) =>
    falha(f.erro, `A mudança ficou salva, mas não chegou ao agente de voz. ${f.mensagem}`),
  /** A linha mudou a cada tentativa: a sincronia desistiu (o agente fica marcado como atrás). */
  mudouNoMeio: (): FalhaLigacoes => ({
    ok: false,
    erro: "erro_ao_gravar",
    mensagem:
      "Outra mudança neste agente chegou ao mesmo tempo. Clique em Atualizar para levar a última.",
  }),
  /** Atender com a linha de telefone (seção 9.9): a troca ficou no banco, os números não confirmaram. */
  atendeSemConfirmar: (gravar: boolean) =>
    falha(
      gravar ? "erro_ao_gravar" : "provedor_fora",
      "A troca ficou salva, mas os números ainda não passaram para este agente. Use Tentar de novo no cartão da linha, em Ligações.",
    ),
  /** AI5: outro Atender gravou outra escolha no meio deste (a tela relê). */
  escolhaMudou: () =>
    falha(
      "escolha_mudou",
      "Outra pessoa escolheu outro agente agora há pouco. Confira e escolha de novo.",
    ),
  /** A linha de telefone mudou a cada tentativa do Atender (a trava pela revisão). */
  linhaMudouNoMeio: () =>
    falha(
      "erro_ao_gravar",
      "A linha de telefone mudou ao mesmo tempo. Atualize a página e tente de novo.",
    ),
  algunsSemSincronia: (n: number, f: { erro: ErroLigacoes; mensagem: string }) =>
    falha(
      f.erro,
      n === 1
        ? `Um agente não foi atualizado. ${f.mensagem}`
        : `${n} agentes não foram atualizados. ${f.mensagem}`,
    ),
  /**
   * O "Atualizar" que não levou a configuração a todos os gêmeos do telefone (2ª revisão do Sol no PR
   * #78): o PATCH que falhou, ou a vez ocupada. O botão continua na tela até dar certo.
   */
  telefoneSemSincronia: (n: number, mensagem: string | undefined) =>
    falha(
      "provedor_fora",
      `${n === 1 ? "Um agente não foi atualizado no telefone." : `${n} agentes não foram atualizados no telefone.`} ${mensagem ?? "Outra atualização estava em andamento. Clique em Atualizar de novo em instantes."}`,
    ),
  /** A sincronia do telefone parou por um erro inesperado antes de contar os agentes (3ª revisão). */
  telefoneInterrompido: () =>
    falha(
      "erro_ao_ler",
      "Não deu para atualizar os agentes no telefone agora. Clique em Atualizar de novo em instantes.",
    ),
};

// ---------- conferência dos campos (as faixas dos checks da ligacao_agentes) ----------

function textoLimpo(v: unknown): string | null {
  return typeof v === "string" ? v.trim() : null;
}

function inteiroNa(v: unknown, faixa: { min: number; max: number }): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= faixa.min && v <= faixa.max
    ? v
    : null;
}

const VOZ_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Os campos do agente vindos da tela, conferidos; ou o texto do primeiro problema. Sem o uso (uma
 * aba aberta antes da versão que o trouxe), vale `usoPadrao`: o atual do agente, ao salvar
 * (Opus, PR #26).
 */
export function lerCamposAgente(
  v: unknown,
  usoPadrao: AgenteVoz["uso"] = "receber",
): { ok: true; campos: AgenteVoz } | FalhaAgentes {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const ruim = (t: string) => msgAgentes.camposInvalidos(t);
  const nome = textoLimpo(o["nome"]);
  if (!nome || nome.length > FAIXAS_AGENTE.nome.max)
    return ruim("Dê um nome ao agente, de até 60 letras.");
  const uso = o["uso"] === undefined ? usoPadrao : o["uso"];
  if (typeof uso !== "string" || !(USOS_AGENTE as readonly string[]).includes(uso))
    return ruim("Escolha para que serve o agente: Receptiva ou Ativa.");
  const objetivo = o["objetivo"];
  if (typeof objetivo !== "string" || !(OBJETIVOS_AGENTE as readonly string[]).includes(objetivo))
    return ruim("Escolha o objetivo do agente.");
  const instrucoes = textoLimpo(o["instrucoes"] ?? "");
  if (instrucoes === null || instrucoes.length > FAIXAS_AGENTE.instrucoes.max)
    return ruim("As instruções podem ter até 4.000 letras.");
  let regrasEquipe: string | null = null;
  if (o["regrasEquipe"] !== null && o["regrasEquipe"] !== undefined) {
    const r = textoLimpo(o["regrasEquipe"]);
    if (!r || r.length > FAIXAS_AGENTE.regrasEquipe.max)
      return ruim("As regras para passar para a equipe têm de ter de 1 a 2.000 letras.");
    regrasEquipe = r;
  }
  const vozId = o["vozId"] === null || o["vozId"] === undefined ? null : o["vozId"];
  if (vozId !== null && (typeof vozId !== "string" || !VOZ_ID.test(vozId)))
    return ruim("Escolha uma voz da lista.");
  const vozNomeBruto = vozId === null ? null : textoLimpo(o["vozNome"]);
  const vozNome = vozNomeBruto ? vozNomeBruto.slice(0, 120) : null;
  const perfil = o["perfil"];
  if (typeof perfil !== "string" || !(PERFIS_AGENTE as readonly string[]).includes(perfil))
    return ruim("Escolha o perfil do agente.");
  const saudacao = textoLimpo(o["saudacao"]);
  if (!saudacao || saudacao.length > FAIXAS_AGENTE.saudacao.max)
    return ruim("Escreva a saudação, de até 300 letras.");
  const duracaoMaxS = inteiroNa(o["duracaoMaxS"], FAIXAS_AGENTE.duracaoMaxS);
  if (duracaoMaxS === null) return ruim("A duração máxima vai de 3 a 30 minutos.");
  const silencioS = inteiroNa(o["silencioS"], FAIXAS_AGENTE.silencioS);
  if (silencioS === null) return ruim("O silêncio vai de 10 a 60 segundos.");
  return {
    ok: true,
    campos: {
      nome,
      uso: uso as AgenteVoz["uso"],
      objetivo: objetivo as AgenteVoz["objetivo"],
      instrucoes,
      regrasEquipe,
      vozId: vozId as string | null,
      vozNome,
      perfil: perfil as AgenteVoz["perfil"],
      saudacao,
      duracaoMaxS,
      silencioS,
    },
  };
}

/** Os limites vindos da tela, conferidos (as faixas dos checks da configuracao). */
export function lerLimitesEntrada(
  v: unknown,
): { ok: true; limites: LimitesLigacoes } | FalhaAgentes {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const simultaneas = inteiroNa(o["simultaneas"], FAIXAS_LIMITES.simultaneas);
  const porDia = inteiroNa(o["porDia"], FAIXAS_LIMITES.porDia);
  const porContato = inteiroNa(o["porContato"], FAIXAS_LIMITES.porContato);
  if (simultaneas === null || porDia === null || porContato === null)
    return msgAgentes.camposInvalidos("Confira os limites: algum ficou fora da faixa.");
  return { ok: true, limites: { simultaneas, porDia, porContato } };
}

// ---------- o ambiente da sincronia ----------

/** O que a sincronia com a ElevenLabs precisa, com as ligações ativas. */
export type Ambiente = {
  chave: string;
  conexaoId: string;
  ligacoes: LigacoesGravadas;
  recursos: RecursosDoAgente;
  limites: LimitesLigacoes;
  /** O Contexto inteiro em texto (L14). */
  contexto: string;
  /** A voz do cartão Voz (a de quem não escolheu voz própria). */
  vozPadrao: string | null;
  /**
   * O criado_em da versão do Contexto que vai no prompt: é o sincronizado_em gravado (L14, L35).
   * Um relógio só (o do banco): se o Contexto mudar no meio, a versão nova é mais recente e o
   * agente aparece atrás. null = ainda não há Contexto.
   */
  contextoEm: string | null;
};

/**
 * As ligações ativas com tudo o que a sincronia precisa. null = as ligações não estão ativas (só a
 * linha muda). Falha = estão ativas, mas falta a chave, ou o estado gravado não monta o endereço do
 * início (spec, §5). Lança se o banco falhar.
 */
export async function lerAmbiente(): Promise<Ambiente | null | FalhaLigacoes> {
  const conexao = await conexaoAtiva();
  const ligacoes = conexao ? lerLigacoesGravadas(conexao.parametros) : null;
  if (!conexao || !ligacoes || ligacoes.situacao !== "ativa") return null;
  const { segredoId, webhookId, ferramentaId } = ligacoes.eleven;
  if (!segredoId || !webhookId || !ferramentaId) return null;
  // o início pelo estado gravado: a edge com viaEdge; o legado, só pela origem gravada válida
  const urlInicio = urlDoCallbackGravado(ligacoes, refDoSite(), conexao.id, "inicio");
  if (urlInicio === null) return msgLigacoes.enderecoDasLigacoesInconsistente();
  const k = await lerChaveIA("voz");
  if (!k || k.provedor !== "elevenlabs" || !k.chave.trim()) return msgLigacoes.semChaveVoz();
  const [limites, contexto, voz] = await Promise.all([
    lerLimites(),
    lerContextoAtual(),
    lerConfigVozTela(),
  ]);
  return {
    chave: k.chave,
    conexaoId: conexao.id,
    ligacoes,
    recursos: {
      conexaoId: conexao.id,
      urlInicio,
      segredoId,
      webhookId,
      ferramentaId,
    },
    limites,
    contexto: contexto.texto,
    vozPadrao: voz.voz?.id ?? null,
    contextoEm: contexto.criadoEm,
  };
}

/** As ligações do ambiente continuam ativas, na mesma conexão (nada as desmontou no meio). */
export async function ligacoesVigentes(amb: Pick<Ambiente, "conexaoId">): Promise<boolean> {
  const conexao = await conexaoAtiva();
  if (!conexao || conexao.id !== amb.conexaoId) return false;
  return lerLigacoesGravadas(conexao.parametros)?.situacao === "ativa";
}

function ehFalha(v: unknown): v is FalhaLigacoes {
  return !!v && typeof v === "object" && (v as { ok?: unknown }).ok === false;
}

type FalhaSincronia = { erro: ErroLigacoes; mensagem: string };

/** Quantas vezes uma gravação com trava relê e tenta de novo (cada perda é alguém que gravou no meio). */
const TENTATIVAS = 4;
/**
 * AI5: quantas vezes o Atender com a linha regrava quando só a revisão mudou (uma reabertura da
 * pendência, a vez), com a escolha ainda a de antes.
 */
const REGRAVAR_ATENDER = 2;

/** Apaga lá um agente que não ficou em nenhuma linha. Nunca lança; o que não sair vai para o log. */
async function apagarAgenteSolto(chave: string, idExterno: string, opcoes?: OpcoesAgentes) {
  const fim = await apagarRecursoEleven(chave, "agente", idExterno, {
    ...opcoes,
    prazoMs: opcoes?.prazoMs ?? PRAZO_MS,
  });
  if (fim !== "saiu") console.error("ligacoes_agente_solto_ficou");
}

/**
 * Leva um agente para a ElevenLabs: PATCH se ele já existe lá, criar se não. Grava o resultado na
 * linha (id_externo, versao_config, sincronizado_em; ou erro_sincronia). null = deu certo (ou as
 * ligações saíram no meio, e só a linha ficou). Nunca lança por causa da rede; lança se o banco
 * falhar.
 *
 * - A gravação só vale se a linha ainda está como foi lida (atualizado_em, L33). Se outra mudança
 *   gravou no meio (outra sincronia, o admin salvou, o Atender), relê a linha e o ambiente e refaz
 *   o PATCH com o que está gravado agora. Desistindo, a linha fica marcada como atrás (versão 0 e
 *   sem sincronizado_em): o início da ligação manda o Contexto, e a aba Agentes oferece Atualizar.
 * - A linha que atende sem id_externo adota o agente do tronco (eleven.agenteId), em vez de criar
 *   outro fora do tronco (L34). `adotarDoTronco` faz o mesmo para uma linha que ainda não atende
 *   (o primeiro agente criado com as ligações da primeira versão ativas).
 * - O agente criado aqui que não chega a uma linha sai lá. Depois de gravar um id novo, confere que
 *   as ligações continuam ativas; se a desmontagem passou no meio, desfaz (L36).
 */
export async function sincronizarAgente(
  linha: LinhaAgente,
  amb: Ambiente,
  opcoes?: OpcoesAgentes,
  modo: { adotarDoTronco?: boolean } = {},
): Promise<FalhaSincronia | null> {
  let atual = linha;
  let ambiente = amb;
  /** O agente que esta sincronia criou lá e que ainda não está gravado em nenhuma linha. */
  let solto: string | null = null;
  /** Algum PATCH ou criação desta sincronia pode ter chegado lá sem a gravação correspondente. */
  let mexeuLa = false;
  const largarSolto = async () => {
    if (solto) await apagarAgenteSolto(ambiente.chave, solto, opcoes);
    solto = null;
  };
  const gravarFalha = async (f: FalhaSincronia) => {
    // um PATCH desta sincronia pode ter passado por cima de um mais novo: marca como atrás
    await gravarSincronia(
      atual.id,
      mexeuLa
        ? { erroSincronia: f.mensagem, versaoConfig: 0, sincronizadoEm: null }
        : { erroSincronia: f.mensagem },
    );
  };

  for (let tentativa = 0; tentativa < TENTATIVAS; tentativa++) {
    if (tentativa > 0) {
      // a linha mudou no meio: relê a linha e, depois dela, o ambiente (o Contexto lido depois da
      // linha nunca é mais velho que o de quem gravou nela)
      const relida = await lerAgente(atual.id);
      const novo = relida ? await lerAmbiente() : null;
      if (!relida || !novo || ehFalha(novo)) {
        // a linha saiu, ou as ligações saíram: nada mais a levar lá
        await largarSolto();
        return ehFalha(novo) ? novo : null;
      }
      // o apagar soltou o agente no meio (ligacao_agente_soltar): nada a recriar lá (Opus, PR #26)
      if (atual.idExterno && !relida.idExterno) {
        await largarSolto();
        return null;
      }
      atual = relida;
      ambiente = novo;
      // outra sincronia já criou e gravou o agente desta linha: o daqui sobra
      if (solto && atual.idExterno && atual.idExterno !== solto) await largarSolto();
    }

    const vozId = atual.vozId ?? ambiente.vozPadrao;
    if (!vozId) {
      await largarSolto();
      const f = msgLigacoes.semVoz();
      await gravarFalha(f);
      return f;
    }
    const dados = {
      agente: { ...atual, vozId },
      limites: ambiente.limites,
      recursos: ambiente.recursos,
      contexto: ambiente.contexto,
    };
    let idExterno = atual.idExterno ?? solto;
    const doTronco = ambiente.ligacoes.eleven.agenteId;
    const adotou = !idExterno && (atual.atende || !!modo.adotarDoTronco) && !!doTronco;
    if (adotou) idExterno = doTronco;
    if (idExterno) {
      const f = await atualizarAgente(ambiente.chave, idExterno, montarConfigAgente(dados), opcoes);
      if (f) {
        await largarSolto();
        await gravarFalha(f);
        return f;
      }
    } else {
      const r = await criarAgente(ambiente.chave, dados, opcoes);
      if (!r.ok) {
        await gravarFalha(r);
        return r;
      }
      idExterno = r.agenteId;
      solto = r.agenteId;
    }
    mexeuLa = true;

    let gravou: boolean;
    try {
      gravou = await gravarSincronia(atual.id, {
        idExterno,
        versaoConfig: VERSAO_AGENTE,
        sincronizadoEm: ambiente.contextoEm,
        erroSincronia: null,
        seAtualizadoEm: atual.atualizadoEm,
      });
    } catch (e) {
      // não se sabe se gravou: confere; sem como conferir, o agente criado aqui sai
      if (solto) {
        const conferida = await lerAgente(atual.id).catch(() => null);
        if (conferida?.idExterno !== solto) await largarSolto();
      }
      throw e;
    }
    if (!gravou) continue;

    const idNovo = idExterno !== atual.idExterno;
    const criadoAqui = solto === idExterno;
    solto = null;
    // um id novo na linha (criado ou adotado): a desmontagem pode ter passado no meio (L36)
    if (idNovo && !(await ligacoesVigentes(ambiente))) {
      if (criadoAqui) await apagarAgenteSolto(ambiente.chave, idExterno, opcoes);
      await gravarSincronia(atual.id, {
        idExterno: null,
        sincronizadoEm: null,
        erroSincronia: null,
        seIdExterno: idExterno,
      });
    }
    return null;
  }

  await largarSolto();
  const f = msgAgentes.mudouNoMeio();
  await gravarFalha(f);
  return f;
}

/**
 * O agente passa a atender (L11): o tronco aponta para ele, a ligacao_agente_atender grava e
 * parametros.ligacoes acompanha. A troca só conta como feita com as três; repetir reconcilia o que
 * faltou (o tronco é um PATCH idempotente). Se o banco falhar depois do PATCH do tronco, o tronco
 * volta para quem estava nele.
 */
async function trocarQuemAtende(
  novo: LinhaAgente,
  amb: Ambiente,
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes> {
  const troncoId = amb.ligacoes.eleven.troncoId;
  if (!troncoId) return msgLigacoes.elevenFora();
  // o agente ainda não existe lá (a criação falhou antes): cria agora
  let idExterno = novo.idExterno;
  if (!idExterno) {
    const f = await sincronizarAgente(novo, amb, opcoes);
    if (f) return { ok: false, ...f };
    idExterno = (await lerAgente(novo.id))?.idExterno ?? null;
    if (!idExterno) return msgAgentes.naoEncontrado();
  }
  const noTronco = amb.ligacoes.eleven.agenteId;
  // 1. o número passa para o agente (PATCH do tronco), se ainda não é dele
  if (noTronco !== idExterno || novo.atende) {
    const f = await apontarTronco(amb.chave, troncoId, idExterno, opcoes);
    if (f) return f;
  }
  // 2. o banco; se falhar, o número volta para quem estava no tronco
  if (!novo.atende) {
    try {
      await atenderAgente(novo.id);
    } catch (e) {
      if (noTronco && noTronco !== idExterno)
        await apontarTronco(amb.chave, troncoId, noTronco, opcoes);
      throw e;
    }
  }
  // 3. parametros.ligacoes acompanha o agente do tronco
  if (!(await espelharAgenteDoTronco(amb.conexaoId, novo.id, idExterno)))
    return msgLigacoes.erroAoGravar();
  return { ok: true, id: novo.id };
}

/** O eleven.agenteId das ligações da conexão ativa (o agente ligado ao tronco); null = nenhum. */
async function agenteDoTronco(): Promise<string | null> {
  const conexao = await conexaoAtiva();
  const l = conexao ? lerLigacoesGravadas(conexao.parametros) : null;
  return l?.eleven.agenteId ?? null;
}

// ---------- as funções da área ----------

type Acao<T> = (membroId: string) => Promise<T>;

/** Confere o admin e transforma uma falha do banco na mensagem fixa. */
async function comoAdmin(
  ctx: ContextoAgentes,
  acao: Acao<ResultadoAgentes>,
): Promise<ResultadoAgentes> {
  const membroId = await membroAdmin(ctx);
  if (!membroId) return msgAgentes.semAcesso();
  try {
    return await acao(membroId);
  } catch (e) {
    // o check ligacao_agentes_atende_recebe (23514): o uso e o "atende" mudaram ao mesmo tempo
    // (salvar e Atender juntos); a mensagem diz o que aconteceu (Opus, PR #26)
    if (e instanceof Error && e.message.endsWith(":23514")) return msgAgentes.usoMudouNoMeio();
    console.error("ligacoes_agentes_banco");
    return msgLigacoes.erroAoGravar();
  }
}

export async function criarAgenteLigacaoLogica(
  ctx: ContextoAgentes,
  entrada: unknown,
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes> {
  const lido = lerCamposAgente(entrada);
  return comoAdmin(ctx, async (membroId) => {
    if (!lido.ok) return lido;
    const amb = await lerAmbiente();
    if (ehFalha(amb)) return amb;
    // o primeiro agente atende (o número precisa de um); com as ligações ativas, só depois de ter
    // o tronco (L34): até lá, o tronco continua no agente que já atende
    const primeiro = (await listarAgentes()).length === 0;
    if (primeiro && lido.campos.uso !== "receber") return msgAgentes.primeiroReceptivo();
    const linha = await inserirAgente(lido.campos, {
      atende: primeiro && !amb,
      criadoPor: membroId,
    });
    if (!amb) {
      await gemeosDe(opcoes, [linha.id]);
      return { ok: true, id: linha.id };
    }
    // o primeiro, com as ligações da primeira versão ativas (sem linha), adota o agente do tronco
    const f = await sincronizarAgente(linha, amb, opcoes, { adotarDoTronco: primeiro });
    if (f) {
      // criar na tela cria lá (L10): sem o agente lá, a linha sai (mesmo se já atende)
      await apagarLinhaAgente(linha.id, { mesmoQueAtende: true });
      return { ok: false, ...f };
    }
    if (primeiro) {
      const relida = await lerAgente(linha.id);
      if (!relida) return msgAgentes.naoEncontrado();
      // as ligações saíram no meio (só a linha ficou): ela atende como sem as ligações
      if (!relida.idExterno) await atenderAgente(relida.id);
      else {
        const r = await trocarQuemAtende(relida, amb, opcoes);
        if (!r.ok) return r;
      }
    }
    await gemeosDe(opcoes, [linha.id]);
    return { ok: true, id: linha.id };
  });
}

export async function salvarAgenteLigacaoLogica(
  ctx: ContextoAgentes,
  agenteId: string,
  entrada: unknown,
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes> {
  return comoAdmin(ctx, async () => {
    const antes = await lerAgente(agenteId);
    if (!antes) return msgAgentes.naoEncontrado();
    const lido = lerCamposAgente(entrada, antes.uso);
    if (!lido.ok) return lido;
    // só um Receptivo atende (A1): o que atende não vira Ativo (o check do banco também recusa), nem o
    // que ainda está ligado ao tronco (um Atender pela metade; Opus, PR #26)
    if (lido.campos.uso !== "receber") {
      if (antes.atende) return msgAgentes.queAtendeFicaReceptivo();
      if (antes.idExterno && antes.idExterno === (await agenteDoTronco())) {
        return msgAgentes.queAtendeFicaReceptivo();
      }
    }
    const linha = await atualizarCamposAgente(agenteId, lido.campos);
    if (!linha) return msgAgentes.naoEncontrado();
    await gemeosDe(opcoes, [linha.id]);
    const amb = await lerAmbiente();
    if (ehFalha(amb)) return msgAgentes.salvoSemSincronia(amb);
    if (amb) {
      const f = await sincronizarAgente(linha, amb, opcoes);
      if (f) return msgAgentes.salvoSemSincronia(f);
    }
    return { ok: true, id: linha.id };
  });
}

export async function apagarAgenteLigacaoLogica(
  ctx: ContextoAgentes,
  agenteId: string,
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes> {
  return comoAdmin(ctx, async () => {
    const linha = await lerAgente(agenteId);
    if (!linha) return msgAgentes.naoEncontrado();
    if (linha.atende) return msgAgentes.agenteQueAtende();
    // o agente ainda ligado ao tronco (um Atender no meio) também não sai
    if (linha.idExterno && linha.idExterno === (await agenteDoTronco())) {
      return msgAgentes.agenteQueAtende();
    }
    // solta o agente na mesma transação que confere que ele não atende nem está numa ligação: uma
    // saída com ele espera ou recusa, e o apagar lá não derruba ligação nenhuma (Sol, PR #26). Com
    // a telefonia, a ligacao_agente_soltar_canais solta também o gêmeo da linha (seção 9.9)
    const tel = await portasDaTelefonia(opcoes);
    // P2-6: nem o agente cujo gêmeo o número da linha ainda aponta (o espelho só muda depois do GET
    // que confirma), nem o que tem gêmeo enquanto uma troca não terminou (um PATCH para ele pode estar
    // a caminho)
    if (tel && (await gemeoEmUso(tel, linha.id))) return msgAgentes.trocaPendente();
    const solto = tel ? await soltarCanaisDoAgente(tel, linha.id) : await soltarAgente(linha.id);
    if (!solto.ok) {
      if (solto.motivo === "nao_encontrado") return msgAgentes.naoEncontrado();
      if (solto.motivo === "atende") return msgAgentes.agenteQueAtende();
      return msgAgentes.emLigacao();
    }
    const gemeo = tel
      ? ((solto as { linhaIdExterno?: string | null }).linhaIdExterno ?? null)
      : null;
    /** O gêmeo solto volta para a coluna dele (o agente não saiu, ou o gêmeo ficou lá). */
    const devolverGemeo = async () => {
      if (!tel || !gemeo) return true;
      const voltou = await tel.banco.gravarGemeo(linha.id, {
        linhaIdExterno: gemeo,
        seLinhaIdExterno: null,
      });
      if (!voltou) console.error("ligacoes_gemeo_orfao");
      return voltou;
    };
    if (solto.idExterno) {
      const idExterno = solto.idExterno;
      const k = await lerChaveIA("voz");
      const chave = k && k.provedor === "elevenlabs" && k.chave.trim() ? k.chave : null;
      // sem a chave, o agente lá fica fora do alcance do app (nada a fazer por aqui)
      if (chave) {
        const fim = await apagarRecursoEleven(chave, "agente", idExterno, {
          ...opcoes,
          prazoMs: opcoes?.prazoMs ?? PRAZO_MS,
        });
        if (fim === "ficou" || fim === "chave_recusada") {
          await devolverGemeo();
          // o agente continua lá: o id volta para a linha (sem carimbo: fica marcado como atrás)
          const voltou = await gravarSincronia(linha.id, {
            idExterno,
            // o aviso de desatualizado de antes continua (Opus, PR #26)
            erroSincronia: linha.erroSincronia,
            seIdExterno: null,
          });
          // o id não voltou: a linha saiu no meio (outro admin apagou ao mesmo tempo) ou ganhou outro
          // agente (uma sincronia recriou). O agente antigo ficou lá, sem linha aqui, e quem apagou
          // precisa saber (Sol e Opus, PR #26)
          if (!voltou) {
            console.error("ligacoes_agente_orfao");
            return msgAgentes.ficouNaEleven();
          }
          return fim === "ficou" ? msgAgentes.naoApagou() : msgLigacoes.chaveInvalida();
        }
      }
    }
    // o gêmeo da linha de telefone (seção 9.9): o que não sair volta para a coluna dele
    if (tel && gemeo) {
      const chave = await tel.nina.chaveDaVoz();
      if (chave) {
        const { http } = await import("../telefone/operacoes.server");
        const fim = await apagarRecursoEleven(chave, "agente", gemeo, http(tel, PRAZO_MS));
        if (fim === "ficou" || fim === "chave_recusada") {
          if (!(await devolverGemeo())) return msgAgentes.ficouNaEleven();
          return fim === "ficou" ? msgAgentes.naoApagou() : msgLigacoes.chaveInvalida();
        }
      }
    }
    // só a linha ainda sem agente lá: se uma sincronia recriou o agente no meio, ele não fica órfão
    // (Opus, PR #26). Com a telefonia, numa instrução só, também sem o gêmeo e sem atender (P2-6)
    const apagou = tel
      ? await tel.banco.apagarAgenteSemCanais(linha.id)
      : await apagarLinhaAgente(linha.id, { soSemId: true });
    if (!apagou) {
      const agora = await lerAgente(linha.id);
      if (!agora) return msgAgentes.naoEncontrado();
      console.error("ligacoes_agente_recriado");
      return msgAgentes.recriadoNoMeio();
    }
    return { ok: true, id: linha.id };
  });
}

/**
 * Os gêmeos da linha de telefone acompanham a mudança (seção 9.9): o PATCH dos que existem e a
 * criação dos que faltam, com a vez. Sem as portas ou sem a linha ativa, nada (null). Nunca lança: o
 * erro fica na coluna do gêmeo. Só o "Atualizar" lê o fim; nas outras ações, o resultado do WhatsApp
 * não muda.
 */
async function gemeosDe(
  opcoes: OpcoesAgentes | undefined,
  agenteIds?: readonly string[],
  soAtrasados?: boolean,
) {
  const { sincronizarGemeos } = await import("../telefone/gemeos.server");
  return sincronizarGemeos({
    portas: opcoes?.telefone,
    ...(agenteIds ? { agenteIds } : {}),
    ...(soAtrasados ? { soAtrasados } : {}),
  });
}

/**
 * O resultado do "Atualizar" com o dos gêmeos do telefone (2ª revisão do Sol no PR #78): o gêmeo que
 * não recebeu a configuração (falha ou vez ocupada) faz o "Atualizar" falhar, mesmo com o WhatsApp em
 * dia, para a tela não dizer que deu certo. Com o WhatsApp também falhando, os dois textos. A
 * sincronia interrompida por um erro inesperado (a leitura da linha que falha antes de qualquer
 * PATCH, por exemplo) também é falha, mesmo com os contadores zerados (3ª revisão).
 */
function comOTelefone(
  r: ResultadoAgentes,
  t: Awaited<ReturnType<typeof gemeosDe>>,
): ResultadoAgentes {
  const n = t ? t.falhas + t.adiados : 0;
  if (n === 0 && !t?.interrompida) return r;
  const tel =
    n === 0
      ? msgAgentes.telefoneInterrompido()
      : msgAgentes.telefoneSemSincronia(n, t?.ultimaFalha);
  return r.ok ? tel : falha(r.erro, `${r.mensagem} ${tel.mensagem}`);
}

/** As portas da telefonia (as passadas, ou as de produção: null sem o adaptador). */
async function portasDaTelefonia(opcoes?: OpcoesAgentes): Promise<PortasTelefone | null> {
  const { portasOuProducao } = await import("../telefone/padrao.server");
  return portasOuProducao(opcoes?.telefone);
}

/**
 * P2-6: o gêmeo do agente ainda pode estar no número da linha: é o que o espelho `eleven.agenteId`
 * aponta (ele só muda depois do GET que confirma), ou uma troca de quem atende não terminou
 * (`atendePendente`: um PATCH para ele pode estar a caminho). Sem a linha, ou sem o gêmeo, não.
 */
async function gemeoEmUso(p: PortasTelefone, agenteId: string): Promise<boolean> {
  const [linha, gemeos] = await Promise.all([p.banco.lerLinha(), p.banco.listarGemeos()]);
  const gemeo = gemeos.find((g) => g.agenteId === agenteId)?.linhaIdExterno ?? null;
  if (!linha || !gemeo) return false;
  return linha.parametros.eleven.agenteId === gemeo || linha.parametros.atendePendente;
}

/** A ligacao_agente_soltar_canais no formato da soltarAgente, com o gêmeo solto junto. */
async function soltarCanaisDoAgente(
  p: PortasTelefone,
  agenteId: string,
): Promise<
  | { ok: false; motivo: "nao_encontrado" | "atende" | "em_ligacao" }
  | { ok: true; idExterno: string | null; linhaIdExterno: string | null }
> {
  const r = await p.banco.soltarCanais(agenteId);
  if (r.motivo === null)
    return { ok: true, idExterno: r.idExterno, linhaIdExterno: r.linhaIdExterno };
  if (r.motivo === "nao_encontrado" || r.motivo === "atende")
    return { ok: false, motivo: r.motivo };
  return { ok: false, motivo: "em_ligacao" };
}

/**
 * O Atender com a linha de telefone, em qualquer situação dela (seção 9.9, T30): o banco é a fonte
 * da verdade. 1. Com a Meta ativa, garante o agente da Meta, como hoje (o gêmeo do telefone é da
 * reconciliação, com a vez); 2. a telefone_atender grava quem atende e liga atendePendente, com a
 * trava pela revisão (perdeu: relê e tenta de novo); 3. a reconciliarAtende leva o número da linha e
 * o tronco da Meta ao agente do banco. Com a revisão que mudou a cada tentativa, nada é desfeito: a
 * reconciliação só leva ao estado do banco. "sem_portas" ou "sem_linha": vale o Atender de hoje, sem
 * mudança (P3-36: com as portas e sem a linha, a resposta diz que a reconciliação não se aplica).
 */
async function atenderComLinha(
  novo: LinhaAgente,
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes | "sem_portas" | "sem_linha"> {
  const p = await portasDaTelefonia(opcoes);
  if (!p) return "sem_portas";
  let linha = await p.banco.lerLinha();
  if (!linha) return "sem_linha";
  // AI5 e P2-23: a escolha de antes (quem atendia quando o Atender começou) e a revisão inicial são
  // um par coerente, lido antes de qualquer preparo demorado: a revisão, quem atende e a revisão de
  // novo. A revisão que mudou no meio deixa o par ambíguo: a escolha lida pode ser de outro Atender
  // que entrou depois deste começar, e não autoriza regravar. Aí só vale a escolha pedida já
  // gravada; senão, escolha_mudou (a tela relê)
  const quemAtende = async () => (await p.nina.listarAgentes()).find((a) => a.atende)?.id ?? null;
  const anterior = await quemAtende();
  const revisaoDepois = await p.banco.lerLinha();
  if (!revisaoDepois) return "sem_linha";
  let gravou = false;
  if (revisaoDepois.parametros.atualizadaEm !== linha.parametros.atualizadaEm) {
    if ((await quemAtende()) !== novo.id) return msgAgentes.escolhaMudou();
    gravou = true;
  }
  const amb = await lerAmbiente();
  if (ehFalha(amb)) return amb;
  const troncoId = amb?.ligacoes.eleven.troncoId ?? null;
  if (amb) {
    if (!troncoId) return msgLigacoes.elevenFora();
    if (!novo.idExterno) {
      const f = await sincronizarAgente(novo, amb, opcoes);
      if (f) return { ok: false, ...f };
    }
  }
  // a revisão que muda sem trocar a escolha (uma reabertura, a vez) regrava; outra escolha que
  // entra no meio para tudo
  for (let i = 0; i <= REGRAVAR_ATENDER && linha && !gravou; i++) {
    const r = await p.banco.atender(novo.id, linha.parametros.atualizadaEm);
    if (r === "ok") {
      gravou = true;
      break;
    }
    if (r === "sem_linha") return "sem_linha";
    if (r === "agente_nao_encontrado") return msgAgentes.naoEncontrado();
    if (r === "ativo_nao_atende") return msgAgentes.ativoNaoAtende();
    // revisao_mudou: relê a linha e a escolha
    linha = await p.banco.lerLinha();
    const atual = await quemAtende();
    if (atual === novo.id) {
      // a escolha já é esta (outro Atender igual, ou este mesmo gravou): conta como gravada
      gravou = true;
      break;
    }
    if (atual !== anterior) return msgAgentes.escolhaMudou();
  }
  if (!linha) return "sem_linha";
  const chave = amb ? amb.chave : await p.nina.chaveDaVoz();
  if (!chave) {
    return gravou
      ? msgAgentes.salvoSemSincronia(msgLigacoes.semChaveVoz())
      : msgLigacoes.semChaveVoz();
  }
  const { reconciliarAtende } = await import("../telefone/atende.server");
  // P2-2: a reconciliação descobre os canais vivos (o número da linha e o tronco da Meta) sozinha.
  // Sem gravar (a revisão mudou a cada tentativa), ela só leva ao estado do banco, e a resposta não
  // fala em sucesso
  const rec = await reconciliarAtende(p, { chave });
  if (!gravou) return msgAgentes.linhaMudouNoMeio();
  // P3-36 e AI5: "confirmada" só com a identidade confirmada tendo este agente como quem atende; a
  // que confirmou outra escolha (outro Atender no meio) é "pendente", e nunca anuncia esta
  if (rec.ok) {
    return {
      ok: true,
      id: novo.id,
      canais: rec.canais,
      reconciliacao: rec.agenteId === novo.id ? "confirmada" : "pendente",
    };
  }
  // em_andamento: outra reconciliação tem a vez e relê o banco antes de terminar
  if (rec.motivo === "em_andamento") return { ok: true, id: novo.id, reconciliacao: "pendente" };
  // AF1 (uma mudança em curso segura a baixa) e o que não coube no prazo (o canal desconhecido que
  // fica para a passada seguinte): a escolha gravada, aplicando. O pedido que falhou (incerto, não
  // confirmou) é falha, com o aviso e sem `reconciliacao` (AI5)
  if (rec.motivo === "mudanca_em_curso" || rec.motivo === "sem_tempo")
    return { ok: true, id: novo.id, canais: rec.canais, reconciliacao: "pendente" };
  console.error("ligacoes_atender_linha", rec.motivo, rec.canal ?? "");
  return { ...msgAgentes.atendeSemConfirmar(rec.motivo === "erro_ao_gravar"), canais: rec.canais };
}

/**
 * AE1 (revisão 10 da spec) e AG1 (revisão 12): com a linha de telefone, a ativação das ligações pelo
 * WhatsApp marca a linha (atendePendente, um carimbo novo e a entrada desta operação em
 * mutacoesEmCurso) antes de mudar o que a reconciliação de quem atende confere: o tronco passa a
 * valer no "ativa" (passo 7) e o agente dele vai à linha de quem atende (passo 8). A reconciliação
 * que estava no meio perde a baixa, e a que começa depois não dá a baixa enquanto a entrada vale.
 * Devolve a marca, para garantirMutacaoDoTronco antes de cada publicação e encerrarMutacaoDoTronco
 * depois do passo 8; null = nada a marcar (sem as portas ou sem a linha); "falhou" = a linha existe
 * e a marca não gravou: a mudança não começa. Nunca lança.
 */
export async function marcarMutacaoDoTronco(
  opcoes?: OpcoesAgentes,
): Promise<MarcaDeMutacao | null | "falhou"> {
  try {
    const p = await portasDaTelefonia(opcoes);
    if (!p) return null;
    const { marcarMudancaNoAtende } = await import("../telefone/atende.server");
    const r = await marcarMudancaNoAtende(p, "tronco_meta");
    if (r === "falhou") console.error("ligacoes_ativar_marcar_atende", "falhou");
    return r === "sem_linha" ? null : r;
  } catch {
    console.error("ligacoes_ativar_marcar_atende", "excecao");
    return "falhou";
  }
}

/**
 * AG1: antes de cada publicação da ativação (o tronco no passo 7, os agentes no passo 8), a entrada
 * desta operação ainda vale por 2 min, ou é renovada. true = pode publicar (sem marca, sempre);
 * false = não renovou: não publica. Nunca lança.
 */
export async function garantirMutacaoDoTronco(
  marca: MarcaDeMutacao | null,
  opcoes?: OpcoesAgentes,
): Promise<boolean> {
  if (!marca) return true;
  try {
    const p = await portasDaTelefonia(opcoes);
    if (!p) return true;
    const { garantirMudancaNoAtende } = await import("../telefone/atende.server");
    if (await garantirMudancaNoAtende(p, marca)) return true;
    console.error("ligacoes_ativar_renovar_mutacao", "falhou");
    return false;
  } catch {
    console.error("ligacoes_ativar_renovar_mutacao", "excecao");
    return false;
  }
}

/**
 * AG1: o toque final da mudança do tronco, depois do passo 8: apaga só a entrada desta ativação e
 * deixa atendePendente ligado, para o passo 8.5 (e o worker) confirmar o tronco novo. Se a ativação
 * cai antes daqui, a entrada vence sozinha em 10 min. Nunca lança.
 */
export async function encerrarMutacaoDoTronco(
  marca: MarcaDeMutacao | null,
  opcoes?: OpcoesAgentes,
): Promise<void> {
  if (!marca) return;
  try {
    const p = await portasDaTelefonia(opcoes);
    if (!p) return;
    const { encerrarMutacaoNoAtende } = await import("../telefone/atende.server");
    if (!(await encerrarMutacaoNoAtende(p, marca)))
      console.error("ligacoes_ativar_encerrar_mutacao", "falhou");
  } catch {
    console.error("ligacoes_ativar_encerrar_mutacao", "excecao");
  }
}

/**
 * A reconciliação de quem atende no fim da ativação das ligações pelo WhatsApp, quando há a linha
 * de telefone (seção 9.9, "Quando a reconciliação roda" e "As duas ordens de ativação"): leva o
 * tronco da Meta e o número da linha ao agente que atende no banco. Sem as portas ou sem a linha,
 * nada é lido. Nunca lança; o que não confirmar fica com atendePendente, para o worker ou o Conferir.
 */
export async function reconciliarDepoisDaAtivacao(
  amb: Pick<Ambiente, "chave" | "conexaoId" | "ligacoes">,
  opcoes?: OpcoesAgentes,
): Promise<void> {
  try {
    const p = await portasDaTelefonia(opcoes);
    if (!p || !(await p.banco.lerLinha())) return;
    const { reconciliarAtende } = await import("../telefone/atende.server");
    const r = await reconciliarAtende(p, { chave: amb.chave });
    if (!r.ok && r.motivo !== "em_andamento" && r.motivo !== "mudanca_em_curso") {
      console.error("ligacoes_ativar_reconciliar", r.motivo, r.canal ?? "");
    }
  } catch {
    console.error("ligacoes_ativar_reconciliar", "excecao");
  }
}

export async function atenderAgenteLigacaoLogica(
  ctx: ContextoAgentes,
  agenteId: string,
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes> {
  return comoAdmin(ctx, async () => {
    const novo = await lerAgente(agenteId);
    if (!novo) return msgAgentes.naoEncontrado();
    if (novo.uso !== "receber") return msgAgentes.ativoNaoAtende();
    const comLinha = await atenderComLinha(novo, opcoes);
    if (typeof comLinha !== "string") return comLinha;
    // P3-36: sem a linha no pedido, a reconciliação não se aplica, e o sucesso diz isso. Sem as
    // portas da telefonia (a produção sem o adaptador), também não há linha, por definição: o
    // servidor manda o campo, e a tela não adivinha
    const naoPrecisa = (r: ResultadoAgentes): ResultadoAgentes =>
      r.ok ? { ...r, reconciliacao: "nao_precisa" } : r;
    const amb = await lerAmbiente();
    if (ehFalha(amb)) return amb;
    if (!amb) {
      if (!novo.atende) await atenderAgente(novo.id);
      return naoPrecisa({ ok: true, id: novo.id });
    }
    // já atende e o tronco já é dele: nada a fazer. Já atende e o espelho não gravou: reconcilia
    if (novo.atende && novo.idExterno && amb.ligacoes.eleven.agenteId === novo.idExterno)
      return naoPrecisa({ ok: true, id: novo.id });
    return naoPrecisa(await trocarQuemAtende(novo, amb, opcoes));
  });
}

/**
 * Leva os agentes para a versão do código e para o Contexto atual (L13 e L14). Com as ligações
 * ativas, todos os agentes: os que já existem lá recebem o PATCH; os que não existem são criados.
 * Sem as ligações ativas, nada a fazer.
 */
export async function atualizarAgentesLigacaoLogica(
  ctx: ContextoAgentes,
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes> {
  return comoAdmin(ctx, async () => {
    // só os gêmeos que não estão em dia: cada clique avança (3ª revisão do Sol no PR #78)
    const telefone = await gemeosDe(opcoes, undefined, true);
    const amb = await lerAmbiente();
    if (ehFalha(amb)) return amb;
    // com o WhatsApp ativo, a mesma ação leva os agentes de lá; o telefone entra no resultado
    const whatsapp: ResultadoAgentes = amb
      ? await sincronizarTodos(amb, await listarAgentes(), opcoes)
      : { ok: true };
    return comOTelefone(whatsapp, telefone);
  });
}

async function sincronizarTodos(
  amb: Ambiente,
  agentes: readonly LinhaAgente[],
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes> {
  let falhas = 0;
  let ultima: { erro: ErroLigacoes; mensagem: string } | null = null;
  for (const a of agentes) {
    const f = await sincronizarAgente(a, amb, opcoes);
    if (f) {
      falhas += 1;
      ultima = f;
    }
  }
  return ultima ? msgAgentes.algunsSemSincronia(falhas, ultima) : { ok: true };
}

/**
 * O Contexto foi salvo pela tela (L14): os agentes que existem na ElevenLabs e estão atrás dele
 * recebem o Contexto novo. Não bloqueia o salvar: um erro vira erro_sincronia, que a aba Agentes
 * mostra. Também só o admin (quem salva o Contexto).
 */
export async function sincronizarContextoLigacaoLogica(
  ctx: ContextoAgentes,
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes> {
  return comoAdmin(ctx, async () => {
    await gemeosDe(opcoes);
    const amb = await lerAmbiente();
    if (ehFalha(amb)) return amb;
    if (!amb) return { ok: true };
    const contexto = await lerContextoAtual();
    const atras = (await listarAgentes()).filter(
      (a) => a.idExterno && agenteAtrasDoContexto(a.sincronizadoEm, contexto.criadoEm),
    );
    return sincronizarTodos(amb, atras, opcoes);
  });
}

/**
 * A voz do cartão Voz mudou (L37): os agentes que existem na ElevenLabs e usam a voz do cartão
 * (voz_id nulo) recebem o PATCH com a voz nova. Como o do Contexto: não bloqueia o salvar da voz, e
 * um erro vira erro_sincronia, que a aba Agentes mostra. Só o admin (quem escolhe a voz).
 */
export async function sincronizarVozLigacaoLogica(
  ctx: ContextoAgentes,
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes> {
  return comoAdmin(ctx, async () => {
    await gemeosDe(opcoes);
    const amb = await lerAmbiente();
    if (ehFalha(amb)) return amb;
    if (!amb) return { ok: true };
    const daVozDoCartao = (await listarAgentes()).filter((a) => a.idExterno && !a.vozId);
    return sincronizarTodos(amb, daVozDoCartao, opcoes);
  });
}

/**
 * As ligações da primeira versão, ativadas antes de existir ligacao_agentes (L43): estão ativas, o
 * agente está no tronco (eleven.agenteId), e nenhuma linha. Nasce a linha "Nina" (AGENTE_PADRAO,
 * atende, sem voz própria: a do cartão Voz, L37), que adota o agente do tronco (L34): o PATCH leva a
 * configuração nova e o Contexto, e o id_externo dela passa a ser o agente do tronco. Também conserta
 * a linha que atende sem id_externo (o passo 8 que não gravou).
 *
 * A tela do admin chama ao abrir a área; repetir não faz nada (com a linha que atende já lá, nem vai
 * à rede). Duas abas ao mesmo tempo: o índice único do `atende` deixa uma linha só (a outra relê e
 * segue com ela), e as duas sincronias da mesma linha se acertam pela trava do atualizado_em (L33).
 * Se a ElevenLabs recusar, a linha fica, com o erro_sincronia no cartão, e a próxima abertura tenta
 * de novo.
 */
export async function adotarAgenteDoTroncoLogica(
  ctx: ContextoAgentes,
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes> {
  return comoAdmin(ctx, async (membroId) => {
    const amb = await lerAmbiente();
    if (ehFalha(amb)) return amb;
    if (!amb || !amb.ligacoes.eleven.agenteId) return { ok: true };
    let agentes = await listarAgentes();
    if (agentes.length === 0) {
      try {
        await inserirAgente({ ...AGENTE_PADRAO }, { atende: true, criadoPor: membroId });
      } catch (e) {
        // outra aba criou a linha no meio (o índice único do atende): vale a dela
        if ((await listarAgentes()).length === 0) throw e;
      }
      agentes = await listarAgentes();
    }
    const quem = agentes.find((a) => a.atende);
    if (!quem || quem.idExterno) return { ok: true };
    const f = await sincronizarAgente(quem, amb, opcoes);
    return f ? { ok: false, ...f } : { ok: true, id: quem.id };
  });
}

export async function salvarLimitesLigacoesLogica(
  ctx: ContextoAgentes,
  entrada: unknown,
  opcoes?: OpcoesAgentes,
): Promise<ResultadoAgentes> {
  const lido = lerLimitesEntrada(entrada);
  return comoAdmin(ctx, async () => {
    if (!lido.ok) return lido;
    await gravarLimites(lido.limites);
    await gemeosDe(opcoes);
    const amb = await lerAmbiente();
    if (ehFalha(amb)) return msgAgentes.salvoSemSincronia(amb);
    if (!amb) return { ok: true };
    // os limites vão a todos os agentes que já existem lá (call_limits)
    const r = await sincronizarTodos(
      { ...amb, limites: lido.limites },
      (await listarAgentes()).filter((a) => a.idExterno),
      opcoes,
    );
    return r.ok ? r : msgAgentes.salvoSemSincronia(r);
  });
}
