// Ligações pelo WhatsApp na Configuração (spec, 2.6): ler o estado, ativar e
// desativar. Só o admin (membroAdmin).
//
// - estado: só lê o banco (nenhuma chamada externa).
// - estado: "ativando" parado há mais de 2 minutos aparece como "com_pendencias", com a lista do
//   que a ativação criou (D20).
// - verificar (seção 21): só lê. Confere os requisitos e, na Meta, o token, o limite de 2.000, a
//   saúde do número e que o número não manda as ligações para outro servidor SIP (D19); na
//   ElevenLabs, que a chave enxerga os agentes. Grava o resultado em
//   parametros.ligacoesElegibilidade, que o estado devolve.
// - ativar: faz a mesma verificação e, reprovada, devolve a falha do primeiro item com a lista.
//   Aprovada, liga o SIP na Meta com as chamadas desligadas e lê a senha SIP (antes da ElevenLabs:
//   se a Meta recusar, nada foi criado lá), cria, nesta ordem, o segredo, o webhook pós-chamada, a
//   ferramenta e o agente na ElevenLabs, cria o tronco, o liga ao agente e só então liga as
//   chamadas na Meta (D18). Logo depois do webhook, tenta ligar o reenvio dele
//   (spec, seção 23): melhor esforço, sem desmontar nada se falhar e sem tentar
//   de novo depois. O resultado vai em parametros.ligacoes.reenvio ("ligado" ou "pendente"), na
//   gravação seguinte da ativação. A recusa da Meta por limite ou pausa (138015, 138014) corrige a
//   verificação guardada. Cada recurso criado é gravado em parametros.ligacoes (situação
//   "ativando", com atualizadaEm novo) antes do passo seguinte. A primeira gravação é a trava do
//   duplo clique; as seguintes só valem com a conexão ativa e na mesma ativação (D21): senão a
//   ativação para e desmonta o que criou. Falha em qualquer passo desmonta o que já saiu e
//   devolve o erro do passo; o que não sair fica como pendência ("com_pendencias").
//   Antes de gravar "ativa", confere que a chave da voz guardada ainda é a que ela usou; se mudou
//   e a nova não lê o agente, desmonta com a chave da memória (D29). Depois de "ativa", cria o
//   modelo da Meta do pedido de permissão para ligar fora das 24 h (spec,
//   seção 1), em segundo plano: a resposta não espera a Meta, e a falha não desmonta nada.
// - desativar: Meta (só se o app ligou), depois a ordem da D17 (tronco, agente, ferramenta,
//   webhook, segredo). Tudo saiu: limpa parametros.ligacoes e os dois segredos. Senão grava
//   "com_pendencias" com a lista. Sem o token da Meta (a conexão já saiu), a Meta vira
//   "meta_manual", que só o desativar seguinte (o "Já desliguei") tira (D23). Com 401 da
//   ElevenLabs (chave revogada), o que ficou lá vira "eleven_manual", que só o desativar seguinte
//   (o "Já apaguei") tira (D30): com a chave guardada, ele tenta os DELETE antes (2xx, 404 e 401
//   confirmam; outra falha mantém a pendência).
// - desmontarLigacoes: a mesma desmontagem, para o Desconectar e o Trocar de WhatsApp (D15), com
//   um teto de tempo e sem nunca lançar.
// - Os endereços (spec, §5): a ativação (e a reativação) monta as três URLs
//   dos callbacks pela edge desta cópia, com o ref do .env (refDoSite) e os montadores de
//   ligacoes/gravadas.ts, e grava a origem vazia com viaEdge: true (o site antigo anexaria
//   /api/public/ligacoes/... a uma origem gravada). Nada vem do pedido: a prévia ativa como o
//   endereço publicado. O estado antigo (a origem gravada, sem o marcador) fica como está.
// - A Zernio (spec): a conexão oficial da Zernio também tem ligações, só
//   de entrada. A verificação lê o número e as chamadas pela Zernio; a ativação gera o usuário e a
//   senha digest (só em memória), cria tudo na ElevenLabs como na Meta (o tronco sem domínio remoto
//   e sem a saída) e liga as chamadas na Zernio por último, encaminhando para a ElevenLabs. Não há
//   o modelo do pedido de permissão. A desmontagem desliga as chamadas na Zernio no lugar da Meta.
//   O campo metaSip, a pendência "meta" e o requisito conexaoMeta valem para os dois (Z11).
// - Os agentes de voz (spec, L2 e 2.2): a ativação cria a linha do agente
//   "Nina" (AGENTE_PADRAO, atende, sem voz própria: usa a do cartão Voz e acompanha a troca, L37)
//   se ainda não há nenhuma; numa reativação,
//   reaproveita as linhas. O agente que atende é criado na ElevenLabs no passo do agente, a partir
//   da linha, com os limites da conta e o Contexto inteiro (L14); o id dele fica em
//   parametros.ligacoes.eleven.agenteId (o agente ligado ao tronco). Os outros agentes são criados
//   depois de "ativa", sem bloquear a ativação (o que falhar fica em erro_sincronia). A
//   desmontagem apaga também os outros agentes (depois da Meta e do tronco, antes do agente do
//   tronco, da ferramenta, do webhook e do segredo) e zera o id_externo das linhas que saíram; as
//   linhas ficam. Sem conseguir ler as linhas, fica a pendência "agente".
// - D28: toda desmontagem fora da ativação marca o estado antes (uma gravação com a trava do
//   atualizadaEm lido): a ativação em curso perde a trava na próxima gravação e desmonta o que
//   criou. A gravação do fim também tem a trava: se alguém gravou depois, relê e junta as
//   pendências. A ativação que perde a trava para outra ativação desmonta só a ElevenLabs dela e
//   não desliga a Meta (que é da nova).
//
// A chave da ElevenLabs, o token da Meta, o ligacaoToken, o segredo HMAC e a senha SIP nunca
// voltam no resultado nem vão para o log: as mensagens são as fixas de ligacoes/mensagens.ts e o
// log só leva códigos.
import { formatarNumero } from "@/features/servidor/numero-whatsapp";
import { PRAZO_MS, type OpcoesValidacao } from "@/features/servidor/http";
import {
  apagarRecursoEleven,
  VERSAO_AGENTE,
  chaveLeAgente,
  conferirAcessoAgentes,
  criarAgente,
  criarFerramentaEquipe,
  criarSegredo,
  criarTronco,
  criarWebhookPosChamada,
  ligarReenvioDoWebhook,
  ligarSaidaDoTronco,
  ligarTroncoAoAgente,
  ORDEM_APAGAR,
  type RecursoEleven,
} from "@/features/servidor/ligacoes-elevenlabs";
import {
  conferirSipMeta,
  desligarSipMeta,
  ligarCallbackMeta,
  lerNumeroMeta,
  lerSenhaSipMeta,
  ligarChamadasMeta,
  ligarSipMeta,
} from "@/features/servidor/ligacoes-meta";
import {
  conferirChamadasZernio,
  desligarChamadasZernio,
  lerNumeroZernio,
  ligarChamadasZernio,
  type FimDesligarZernio,
} from "@/features/servidor/ligacoes-zernio";

import { membroAdmin, type ContextoUsuario } from "../configuracao.server";
import {
  atenderAgente,
  gravarSincronia,
  inserirAgente,
  lerLimites,
  listarAgentes,
  zerarIdsExternos,
  type LinhaAgente,
} from "../ligacoes/agentes-banco.server";
import { lerContextoAtual } from "../ligacoes/banco.server";
import {
  avaliarElegibilidade,
  lerElegibilidade,
  reprovadaPelaMeta,
  type Avaliacao,
} from "../ligacoes/elegibilidade";
import { refDoSite } from "../endereco-site.server";
import {
  ativacaoAbandonada,
  callbacksGravados,
  criadosNaAtivacao,
  lerLigacoesGravadas,
} from "../ligacoes/gravadas";
import { msgLigacoes } from "../ligacoes/mensagens";
import {
  AGENTE_PADRAO,
  ATIVACAO_ABANDONADA_MS,
  CHAVE_ELEGIBILIDADE,
  requisitosCumpridos,
  type AlvoLigacoes,
  type Elegibilidade,
  type EstadoLigacoes,
  type FalhaLigacoes,
  type LigacoesGravadas,
  type PendenciaLigacoes,
  type ProvedorLigacoes,
  type RequisitosLigacoes,
  type ResultadoLigacoes,
} from "../ligacoes/tipos";
import { gerarSegredo } from "../nucleo/cifra";
import { carregarConexao, conexaoAtiva, lerChaveIA } from "../nucleo/conexoes.server";
import { segredosCompletos } from "../nucleo/segredos";
import type { ConexaoServidor } from "../nucleo/tipos";
import type { PortasTelefone } from "../telefone/portas";
import {
  ligacoesVigentes,
  encerrarMutacaoDoTronco,
  garantirMutacaoDoTronco,
  marcarMutacaoDoTronco,
  reconciliarDepoisDaAtivacao,
  sincronizarAgente,
  type Ambiente,
} from "./agentes-ligacao.server";
import { lerConfigVozTela, lerResumoChaveIA } from "./banco.server";
import {
  gravarElegibilidade,
  lerVersaoConexao,
  lerVersaoConexaoAtiva,
  type VersaoConexao,
  gravarLigacoes,
  gravarProgressoLigacoes,
  idConexaoComLigacoesPendentes,
  iniciarLigacoes,
  limparLigacoes,
} from "./ligacoes-banco.server";
import { prepararModeloNaAtivacao } from "./permissao-modelo.server";
import { emSegundoPlano } from "@/lib/segundo-plano";

/**
 * fetch e prazo de cada pedido (os testes passam um fetch falso). `ref`: o ref do projeto que monta
 * os endereços da edge na ativação; ausente = o do site (refDoSite), nunca o do pedido.
 */
export type OpcoesLigacoes = OpcoesValidacao & {
  ref?: string | null;
  /**
   * As portas da telefonia (spec, seção 9.9). Ausente = as de produção, que sem o
   * adaptador são null: nada novo é lido.
   */
  telefone?: PortasTelefone | null;
};

/** Teto da desmontagem no Desconectar e no Trocar (D15): o resto fica como pendência. */
export const TETO_DESMONTAR_LIGACOES_MS = 12_000;

// ---------- leitura ----------

type Alvo = { conexao: ConexaoServidor; ligacoes: LigacoesGravadas };

type Leitura = {
  requisitos: RequisitosLigacoes;
  /**
   * a conexão ativa, se for oficial com ligações (a da Meta ou a da Zernio) com os segredos
   * completos (o nome ficou da Meta: spec, Z11)
   */
  meta: ConexaoServidor | null;
  /** a conexão que tem parametros.ligacoes: a ativa, ou uma antiga com pendências (D15) */
  alvo: Alvo | null;
  /**
   * a última verificação da conexão ativa (seção 21); null com a conexão caída (o que foi
   * conferido pode não valer mais)
   */
  elegibilidade: Elegibilidade | null;
  /** a versão da conexão ativa, lida antes de tudo: a verificação só é gravada nela */
  versao: VersaoConexao | null;
};

/** A conexão oficial com ligações: a da Meta ou a da Zernio, com os segredos completos. */
function ehConexaoMeta(c: ConexaoServidor | null): c is ConexaoServidor {
  return (
    c !== null &&
    (c.gateway === "meta" || c.gateway === "zernio") &&
    segredosCompletos(c.gateway, c.segredos)
  );
}

/** O provedor das ligações de uma conexão oficial. */
function provedorDa(c: ConexaoServidor): ProvedorLigacoes {
  return c.gateway === "zernio" ? "zernio" : "meta";
}

/** O id do número no provedor: o phoneId da Meta, ou o accountId da Zernio (o id_externo). */
function phoneIdDa(c: ConexaoServidor): string {
  const v = c.parametros["phoneId"];
  return c.gateway !== "zernio" && typeof v === "string" && v.trim() ? v.trim() : c.id_externo;
}

/** A credencial do provedor: o token da Meta, ou a chave da Zernio. "" = não há. */
function credencialDa(c: ConexaoServidor): string {
  return (c.gateway === "zernio" ? c.segredos["apiKey"] : c.segredos["token"]) ?? "";
}

/** Lê os requisitos e a conexão com ligações. Só banco; lança se o banco falhar. */
async function ler(): Promise<Leitura> {
  // a versão antes do token (seção 21): qualquer escrita depois dela invalida o que for conferido
  const versao = await lerVersaoConexaoAtiva();
  const ativa = await conexaoAtiva();
  const resumo = await lerResumoChaveIA("voz");
  const voz = await lerConfigVozTela();
  const meta = ehConexaoMeta(ativa) ? ativa : null;
  const requisitos: RequisitosLigacoes = {
    conexaoMeta: meta !== null,
    chaveVoz:
      resumo !== null &&
      resumo.provedor === "elevenlabs" &&
      resumo.status === "ativa" &&
      resumo.temChave,
    vozEscolhida: voz.voz !== null,
  };

  let alvo: Alvo | null = null;
  const daAtiva = ativa ? lerLigacoesGravadas(ativa.parametros) : null;
  if (ativa && daAtiva) {
    alvo = { conexao: ativa, ligacoes: daAtiva };
  } else {
    const id = await idConexaoComLigacoesPendentes();
    const antiga = id ? await carregarConexao(id) : null;
    const ligacoes = antiga ? lerLigacoesGravadas(antiga.parametros) : null;
    if (antiga && ligacoes) alvo = { conexao: antiga, ligacoes };
  }
  const conectada = !!ativa && versao?.id === ativa.id && versao.status === "conectada";
  const elegibilidade = conectada ? lerElegibilidade(ativa.parametros[CHAVE_ELEGIBILIDADE]) : null;
  return { requisitos, meta, alvo, elegibilidade, versao };
}

/** A conexão oficial ativa: o provedor e o id (a confirmação da Zernio se prende a ele). */
type ConexaoOficial = { provedor: ProvedorLigacoes; id: string };

/** A conexão oficial ativa da leitura (null = não há). */
function provedorDaLeitura(l: Leitura): ConexaoOficial | null {
  return l.meta ? { provedor: provedorDa(l.meta), id: l.meta.id } : null;
}

/** A espera do "Já desliguei" da Zernio depois da última escrita (spec, Z4). */
export const ESPERA_ESCRITA_ZERNIO_MS = 5 * 60_000;

/**
 * O "Já desliguei" da Zernio chegou cedo demais: a pendência manual gravada, com uma escrita à
 * Zernio há menos de 5 minutos (ou com o instante ilegível, que conta como agora).
 */
function zernioRecente(l: LigacoesGravadas): boolean {
  if (l.provedor !== "zernio" || !l.pendencias.includes(META_MANUAL)) return false;
  const em = l.zernio?.escritaEm;
  if (!em) return false;
  const t = Date.parse(em);
  return !Number.isFinite(t) || Date.now() - t < ESPERA_ESCRITA_ZERNIO_MS;
}

/** A ativação parada há mais de 2 minutos (D20), pelo relógio de agora. */
function abandonada(l: LigacoesGravadas): boolean {
  return ativacaoAbandonada(l, Date.now(), ATIVACAO_ABANDONADA_MS);
}

function montarEstado(
  requisitos: RequisitosLigacoes,
  l: LigacoesGravadas | null,
  elegibilidade: Elegibilidade | null = null,
  /** a conexão oficial ativa (sem ligações gravadas, é o provedor dela que vale) */
  daConexao: ConexaoOficial | null = null,
  /** a conexão das ligações gravadas (`l`): com a versão, o alvo do desativar (Sol, rodada 9) */
  alvoId: string | null = null,
): EstadoLigacoes {
  // a tela só recebe os campos na Zernio (ausente = a Meta): o provedor e, da conexão ativa, o id
  // que a confirmação do admin leva (spec, Z5)
  const zernio = (l ? (l.provedor ?? "meta") : daConexao?.provedor) === "zernio";
  const provedor = zernio
    ? {
        provedor: "zernio" as const,
        ...(daConexao?.provedor === "zernio" ? { conexaoId: daConexao.id } : {}),
      }
    : {};
  // o que a tela mostra, para o desativar e o "Já desliguei" irem presos a isso (Sol, rodada 9)
  const alvo = l && alvoId ? { alvo: { conexaoId: alvoId, versao: l.atualizadaEm } } : {};
  // D20: a ativação abandonada aparece com a lista do que criou, para o "Tentar de novo" desmontar
  if (l && abandonada(l)) {
    return {
      situacao: "com_pendencias",
      requisitos,
      ...provedor,
      ...alvo,
      elegibilidade,
      numero: null,
      ativadaEm: null,
      pendencias: criadosNaAtivacao(l),
      abandonada: true,
    };
  }
  const situacao = l ? l.situacao : requisitosCumpridos(requisitos) ? "pronta" : "indisponivel";
  return {
    situacao,
    requisitos,
    ...provedor,
    ...alvo,
    elegibilidade,
    numero: l?.situacao === "ativa" && l.numero ? formatarNumero(l.numero) : null,
    ativadaEm: l?.ativadaEm ?? null,
    pendencias: l?.pendencias ?? [],
  };
}

/**
 * Um ISO novo para atualizadaEm, sempre depois do anterior (a trava do progresso compara). Nunca
 * volta a um valor já gravado, nem com o relógio parado ou atrasado: uma versão repetida deixaria
 * passar quem leu a antiga (Sol, rodada 7 da spec da Zernio).
 */
function carimbo(anterior = ""): string {
  const antes = Date.parse(anterior);
  const agora = Date.now();
  return new Date(Number.isFinite(antes) ? Math.max(agora, antes + 1) : agora).toISOString();
}

async function estadoAtual(): Promise<ResultadoLigacoes> {
  try {
    const leitura = await ler();
    return {
      ok: true,
      estado: montarEstado(
        leitura.requisitos,
        leitura.alvo?.ligacoes ?? null,
        leitura.elegibilidade,
        provedorDaLeitura(leitura),
        leitura.alvo?.conexao.id ?? null,
      ),
    };
  } catch {
    return msgLigacoes.erroAoLer();
  }
}

/** A chave da ElevenLabs guardada (finalidade voz), decifrada. null = não há. Lança se não abriu. */
async function lerChaveDaVoz(): Promise<string | null> {
  const k = await lerChaveIA("voz");
  return k && k.provedor === "elevenlabs" && k.chave.trim() ? k.chave : null;
}

/** O mesmo, sem lançar: null = não há ou não abriu. */
async function chaveDaVoz(): Promise<string | null> {
  try {
    return await lerChaveDaVoz();
  } catch {
    return null;
  }
}

/** O estado das ligações da conexão como está agora no banco. null = não há. Lança se o banco falhar. */
async function lerGravadas(conexaoId: string): Promise<LigacoesGravadas | null> {
  const c = await carregarConexao(conexaoId);
  return c ? lerLigacoesGravadas(c.parametros) : null;
}

// ---------- desmontar (D17) ----------

const CAMPO_DO_RECURSO: Record<RecursoEleven, keyof LigacoesGravadas["eleven"]> = {
  tronco: "troncoId",
  agente: "agenteId",
  ferramenta: "ferramentaId",
  webhook: "webhookId",
  segredo: "segredoId",
};

/** As pendências que só o admin tira, no painel do provedor (D23 e D30). */
const META_MANUAL: PendenciaLigacoes = "meta_manual";
const ELEVEN_MANUAL: PendenciaLigacoes = "eleven_manual";

type Acesso = {
  /** a chave da ElevenLabs; null = sem chave (os recursos de lá ficam como pendência) */
  chave: string | null;
  /**
   * o token da Meta, ou a chave da Zernio (o provedor é o do estado desmontado); null = a conexão
   * já perdeu os segredos (desconectada)
   */
  token: string | null;
  /**
   * true = o token vai sumir logo depois (Desconectar, Trocar): a Meta que não sair já vira
   * "meta_manual" (D34), porque ninguém vai conseguir tentar de novo pelo app
   */
  tokenVaiSumir?: boolean;
  /** o phoneId da Meta, ou o accountId da Zernio */
  phoneId: string;
  /**
   * true = a marca da desmontagem (D28) não foi gravada: na Zernio, nenhum pedido sai, porque o
   * carimbo da escrita ficaria só em memória e outro "Já desliguei" no meio não acharia a espera
   * (Z4; Sol, rodada 7). O provedor fica como "tentar de novo" (ou "meta_manual", pela regra de
   * sempre)
   */
  semMarca?: boolean;
  /**
   * true = o desfazer da ativação: sem a marca, a Zernio, que pode ter recebido o POST, fica para o
   * admin conferir ("meta_manual"), não para o "tentar de novo" (Z4; Sol, rodada 9)
   */
  manualSemMarca?: boolean;
};

/**
 * A lista de pendências de um estado: "meta" (ou "meta_manual") se a Meta ficou ligada, e cada
 * recurso da ElevenLabs que ainda tem id, na ordem da D17 (ou só "eleven_manual", D30).
 */
function pendenciasDo(
  e: LigacoesGravadas,
  manuais: { meta: boolean; eleven: boolean },
): PendenciaLigacoes[] {
  const lista: PendenciaLigacoes[] = [];
  if (e.metaSip) lista.push(manuais.meta ? META_MANUAL : "meta");
  const restam = ORDEM_APAGAR.filter((r) => e.eleven[CAMPO_DO_RECURSO[r]]);
  if (restam.length > 0) lista.push(...(manuais.eleven ? [ELEVEN_MANUAL] : restam));
  return lista;
}

/**
 * Desliga as chamadas no provedor do estado: o SIP na Meta, ou o encaminhamento na Zernio, com dono
 * (spec, Z4 e Z7). "saiu" = desligado; "desligou" = a Zernio aceitou um
 * DELETE agora (uma escrita que a Meta pode aplicar depois); "ficou" = tentar de novo; "manual" =
 * só o admin confere no painel (o 404 da Zernio; sem o id do número lá, também).
 */
async function desligarNoProvedor(
  e: LigacoesGravadas,
  credencial: string,
  phoneId: string,
  opcoes: OpcoesLigacoes,
): Promise<FimDesligarZernio> {
  if (e.provedor !== "zernio") {
    return (await desligarSipMeta(credencial, phoneId, opcoes)) ? "saiu" : "ficou";
  }
  const numeroId = e.zernio?.numeroId;
  const usuario = e.zernio?.usuario;
  return numeroId
    ? desligarChamadasZernio(
        credencial,
        { accountId: phoneId, numeroId, numero: e.numero, ...(usuario ? { usuario } : {}) },
        opcoes,
      )
    : "manual";
}

/**
 * Apaga o que o estado diz que existe, na ordem: Meta (só se metaSip), tronco, agente, ferramenta,
 * webhook e segredo. 404 conta como apagado. Devolve o estado com os ids que saíram em null e a
 * lista do que ficou. Com `limite` (Date.now() de quando parar), um passo sem tempo vira pendência
 * sem chamar ninguém. Um 401 da ElevenLabs (a chave foi revogada) para os pedidos de lá, e o que
 * ficou vira "eleven_manual" (D30). `depoisDoTronco` roda uma vez, logo depois do passo do tronco
 * (os outros agentes de voz, L26: o número já não chega a eles, e a Meta saiu antes de tudo). Com `confirmar` (o desativar do admin), um "eleven_manual" já
 * gravado é o "Já apaguei": com a chave guardada, os DELETE da D17 confirmam (2xx, 404 e 401 tiram
 * o id; outra falha mantém o "eleven_manual"); sem chave, os ids saem sem chamar ninguém. Nunca
 * lança.
 */
async function desmontar(
  estado: LigacoesGravadas,
  acesso: Acesso,
  opcoes: OpcoesLigacoes | undefined,
  limite?: number,
  confirmar = false,
  depoisDoTronco?: () => Promise<void>,
): Promise<LigacoesGravadas> {
  const e: LigacoesGravadas = { ...estado, eleven: { ...estado.eleven } };
  /** o prazo de um pedido; null = o teto acabou */
  const prazo = (): number | null => {
    const base = opcoes?.prazoMs ?? PRAZO_MS;
    if (limite === undefined) return base;
    const sobra = limite - Date.now();
    return sobra > 0 ? Math.min(base, sobra) : null;
  };

  let metaManual = false;
  if (e.metaSip) {
    if (acesso.token === null) {
      // a conexão já perdeu o token (Desconectar): o app não alcança mais a Meta, e as ligações
      // só saem pelo painel da Meta (D23). A primeira vez vira "meta_manual"; o desativar seguinte,
      // com "meta_manual" já gravado, é o "Já desliguei" do admin e tira a pendência.
      if (estado.pendencias.includes(META_MANUAL)) e.metaSip = false;
      else metaManual = true;
    } else {
      const ms = prazo();
      // Z4: sem a marca gravada, nenhum pedido à Zernio (Sol, rodada 7)
      const semPedido = ms === null || (e.provedor === "zernio" && acesso.semMarca === true);
      // Z4: o DELETE da Zernio pode sair daqui; o instante fica gravado para a espera do "Já
      // desliguei"
      if (!semPedido && e.provedor === "zernio" && e.zernio) {
        e.zernio = { ...e.zernio, escritaEm: new Date().toISOString() };
      }
      const fim: FimDesligarZernio = semPedido
        ? "ficou"
        : await desligarNoProvedor(e, acesso.token, acesso.phoneId, { ...opcoes, prazoMs: ms });
      // na Zernio, a palavra do admin só vale com a Zernio respondendo e sem escrita neste clique:
      // um DELETE que expirou do nosso lado, ou que a Zernio aceitou agora, pode efetivar depois da
      // conferência do admin e desligar uma ativação nova (Z4). A pendência fica, com a espera nova
      // Sol, rodada 8: o DELETE que saiu e voltou 401, 403 ou 404 ("tentou") também: a leitura
      // acabou de achar o nosso encaminhamento ligado
      const palavraDoAdmin =
        confirmar &&
        estado.pendencias.includes(META_MANUAL) &&
        !(e.provedor === "zernio" && (fim === "ficou" || fim === "desligou" || fim === "tentou"));
      // Z4 e Z7: na Zernio, o desligar nunca prova o estado na Meta (o DELETE só avisa a Meta em
      // melhor esforço) e um POST em andamento ou sem resposta pode chegar depois dele. Fora o
      // "tentar de novo", só o "Já desliguei" do admin, conferindo nos painéis, fecha
      const soOAdmin = e.provedor === "zernio" && fim !== "ficou" && !palavraDoAdmin;
      if ((fim === "saiu" || fim === "desligou") && !soOAdmin) e.metaSip = false;
      // o "Já desliguei" do admin (desativar com "meta_manual" gravado): vale a palavra dele
      else if (palavraDoAdmin) e.metaSip = false;
      // D34: o token vai sumir (Desconectar, Trocar), então só o painel da Meta desliga; e um
      // "meta_manual" já gravado (outra desmontagem chegou antes) não volta a ser "meta". Na
      // Zernio, todo desligar que não é "tentar de novo" (Z4, Z7)
      else if (
        soOAdmin ||
        acesso.tokenVaiSumir ||
        (semPedido && acesso.semMarca === true && acesso.manualSemMarca === true) ||
        estado.pendencias.includes(META_MANUAL) ||
        fim === "manual"
      )
        metaManual = true;
    }
  }

  let elevenManual = false;
  if (confirmar && estado.pendencias.includes(ELEVEN_MANUAL)) {
    // o "Já apaguei" (D30): o admin diz que apagou no painel da ElevenLabs. Com a chave guardada,
    // os DELETE da D17 confirmam: 2xx e 404 (já não existe) e 401 (a chave não alcança a conta:
    // vale a palavra do admin, para este e os próximos) tiram o id; outra falha, ou o teto de
    // tempo, mantém a pendência manual. Sem chave, vale a palavra do admin.
    let palavraDoAdmin = false;
    for (const recurso of ORDEM_APAGAR) {
      if (recurso === "agente" && depoisDoTronco) await depoisDoTronco();
      const campo = CAMPO_DO_RECURSO[recurso];
      const id = e.eleven[campo];
      if (!id) continue;
      if (palavraDoAdmin || acesso.chave === null) {
        e.eleven[campo] = null;
        continue;
      }
      const ms = prazo();
      if (ms === null) {
        elevenManual = true;
        continue;
      }
      const fim = await apagarRecursoEleven(acesso.chave, recurso, id, { ...opcoes, prazoMs: ms });
      if (fim === "ficou") {
        elevenManual = true;
        continue;
      }
      e.eleven[campo] = null;
      if (fim === "chave_recusada") palavraDoAdmin = true;
    }
  } else {
    for (const recurso of ORDEM_APAGAR) {
      if (recurso === "agente" && depoisDoTronco) await depoisDoTronco();
      const campo = CAMPO_DO_RECURSO[recurso];
      const id = e.eleven[campo];
      if (!id || acesso.chave === null || elevenManual) continue;
      const ms = prazo();
      if (ms === null) continue;
      const fim = await apagarRecursoEleven(acesso.chave, recurso, id, { ...opcoes, prazoMs: ms });
      if (fim === "saiu") e.eleven[campo] = null;
      // a chave foi revogada: os outros pedidos dariam o mesmo 401 (D30)
      else if (fim === "chave_recusada") elevenManual = true;
    }
  }

  e.pendencias = pendenciasDo(e, { meta: metaManual, eleven: elevenManual });
  if (e.pendencias.length > 0) e.situacao = "com_pendencias";
  return e;
}

/** Quantas vezes uma gravação com trava relê e tenta de novo (cada perda é alguém que gravou no meio). */
const TENTATIVAS_TRAVA = 4;

/**
 * D28: marca o estado antes de desmontar, com a trava do atualizadaEm lido. A ativação em curso
 * perde a trava na próxima gravação dela. Perdeu a trava (alguém gravou depois da leitura): relê e
 * marca de novo, com o estado novo. Devolve o estado marcado (o atualizadaEm dele é a trava do
 * fim), null se as ligações já saíram, ou "aguarde" se `aguardar` (o "Já desliguei" da Zernio)
 * recusou a versão que ia ser travada. Na Zernio com as chamadas ligadas, a marca já grava o
 * `escritaEm` (Z4): a desmontagem pode mandar o DELETE, e outro "Já desliguei" que chegue no meio
 * acha a espera nova no banco, antes do fim desta. Com `soEsta` (o desativar preso à versão que a
 * tela mostrou; Sol, rodada 9), perder a trava devolve "mudou", sem reler nem marcar a versão nova.
 * Lança se o banco falhar.
 */
async function invalidar(
  conexaoId: string,
  lida: LigacoesGravadas,
  aguardar?: (l: LigacoesGravadas) => boolean,
  soEsta = false,
): Promise<LigacoesGravadas | null | "aguarde" | "mudou"> {
  let atual: LigacoesGravadas | null = lida;
  for (let i = 0; i < TENTATIVAS_TRAVA && atual; i++) {
    if (aguardar?.(atual)) return "aguarde";
    const jaPendente = atual.situacao === "com_pendencias";
    const marcado: LigacoesGravadas = {
      ...atual,
      situacao: "com_pendencias",
      // as pendências gravadas ficam (o "meta_manual" e o "eleven_manual" dependem delas)
      pendencias: jaPendente ? atual.pendencias : criadosNaAtivacao(atual),
      ...(atual.provedor === "zernio" && atual.metaSip && atual.zernio
        ? { zernio: { ...atual.zernio, escritaEm: new Date().toISOString() } }
        : {}),
      atualizadaEm: carimbo(atual.atualizadaEm),
    };
    if (await gravarLigacoes(conexaoId, marcado, atual.atualizadaEm)) return marcado;
    if (soEsta) return "mudou";
    atual = await lerGravadas(conexaoId);
  }
  if (atual) throw new Error("ligacoes_trava_disputada");
  return null;
}

/**
 * O que a desmontagem (`antes` → `fim`) sabe, somado ao que outra gravou depois (`gravada`): um id
 * que esta tentou apagar fica como ela terminou (saiu ou ficou); um que ela não conhecia fica como
 * o outro gravou. O mesmo para a Meta. As pendências manuais de qualquer um dos dois continuam.
 */
function juntarFim(
  antes: LigacoesGravadas,
  fim: LigacoesGravadas,
  gravada: LigacoesGravadas,
): LigacoesGravadas {
  const eleven = { ...gravada.eleven };
  for (const campo of Object.keys(eleven) as (keyof LigacoesGravadas["eleven"])[]) {
    const nosso = antes.eleven[campo];
    const deles = gravada.eleven[campo];
    // um id diferente do nosso no mesmo campo: o deles fica, a não ser que o nosso também ficou
    if (nosso)
      eleven[campo] = deles && deles !== nosso ? (fim.eleven[campo] ?? deles) : fim.eleven[campo];
  }
  // Z4: a junção só acontece quando outro gravou depois da nossa marca. Na Zernio, um escritaEm
  // igual ou depois do nosso é outra desmontagem que pode ter mandado o DELETE (a marca dela
  // carimba), e ele pode efetivar depois da conferência do admin: as chamadas contam como ligadas
  // até um novo "Já desliguei". Os ISO comparam pela ordem do texto
  const outraEscrita =
    gravada.provedor === "zernio" &&
    (gravada.zernio?.escritaEm ?? "") >= (antes.zernio?.escritaEm ?? "") &&
    !!gravada.zernio?.escritaEm;
  const metaSip = antes.metaSip
    ? fim.metaSip || (outraEscrita && gravada.metaSip)
    : gravada.metaSip;
  const manual = (p: PendenciaLigacoes) =>
    fim.pendencias.includes(p) || gravada.pendencias.includes(p);
  const juntado: LigacoesGravadas = { ...gravada, eleven, metaSip };
  // a espera do "Já desliguei" conta da escrita mais recente das duas
  const escritas = [fim.zernio?.escritaEm, gravada.zernio?.escritaEm].filter(
    (x): x is string => !!x,
  );
  if (juntado.zernio && escritas.length > 0) {
    const ultima = escritas.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
    juntado.zernio = { ...juntado.zernio, escritaEm: ultima };
  }
  return {
    ...juntado,
    pendencias: pendenciasDo(juntado, { meta: manual(META_MANUAL), eleven: manual(ELEVEN_MANUAL) }),
  };
}

/**
 * Grava o fim da desmontagem (`antes` → `fim`), com a trava `anterior` (o atualizadaEm que a
 * desmontagem leu ou marcou; null = a conexão estava sem ligações): sem pendência, limpa
 * parametros.ligacoes e os dois segredos; com pendência, grava "com_pendencias". Se alguém gravou
 * depois (D28), relê: um "com_pendencias" é outra desmontagem (o Desconectar, a ativação que
 * desfez) e as duas se juntam; sem ligações, só grava se ainda ficou algo; um "ativando" ou "ativa"
 * é outra ativação, e nada é gravado por cima dela. `nossos` são outros atualizadaEm que esta
 * desmontagem pode ter gravado (a gravação da ativação que entrou mas voltou com erro). Devolve
 * o que ficou em parametros.ligacoes: o atualizadaEm do "com_pendencias" gravado, null (sem
 * ligações) ou undefined (não gravou: outra ativação está lá). Lança se o banco falhar.
 */
async function gravarFim(
  conexaoId: string,
  antes: LigacoesGravadas,
  fim: LigacoesGravadas,
  anterior: string | null,
  nossos: readonly string[] = [],
): Promise<string | null | undefined> {
  let alvo = fim;
  let trava = anterior;
  for (let i = 0; i < TENTATIVAS_TRAVA; i++) {
    let gravou: boolean;
    let atualizadaEm: string | null = null;
    if (alvo.pendencias.length === 0) {
      // sem ligações e nada ficou: nada a gravar
      if (trava === null) return null;
      gravou = await limparLigacoes(conexaoId, trava);
    } else {
      atualizadaEm = carimbo(trava ?? "");
      gravou = await gravarLigacoes(
        conexaoId,
        { ...alvo, situacao: "com_pendencias", atualizadaEm },
        trava,
      );
    }
    if (gravou) return atualizadaEm;
    const agora = await lerGravadas(conexaoId);
    if (agora === null) trava = null;
    else if (nossos.includes(agora.atualizadaEm)) trava = agora.atualizadaEm;
    else if (agora.situacao === "com_pendencias") {
      alvo = juntarFim(antes, alvo, agora);
      trava = agora.atualizadaEm;
    } else {
      if (alvo.pendencias.length > 0) console.error("ligacoes_pendencias_sem_registro");
      return undefined;
    }
  }
  throw new Error("ligacoes_trava_disputada");
}

/**
 * O estado da ativação que parou somado ao que a conexão tem agora (as pendências que a
 * desmontagem do Desconectar ou do desativar gravou): um id de qualquer um dos dois ainda existe.
 */
function juntar(nossa: LigacoesGravadas, gravada: LigacoesGravadas): LigacoesGravadas {
  const eleven = { ...nossa.eleven };
  for (const campo of Object.keys(eleven) as (keyof LigacoesGravadas["eleven"])[]) {
    eleven[campo] = nossa.eleven[campo] ?? gravada.eleven[campo];
  }
  return {
    ...gravada,
    eleven,
    metaSip: nossa.metaSip || gravada.metaSip,
  };
}

function acessoDa(c: ConexaoServidor, chave: string | null): Acesso {
  const token = credencialDa(c);
  return {
    chave,
    token: token.trim() ? token : null,
    phoneId: phoneIdDa(c),
  };
}

type Desmontagem = { antes: LigacoesGravadas; fim: LigacoesGravadas };

/**
 * A desmontagem fora da ativação (desativar, Desconectar, Trocar), com a D28: marca o estado antes
 * de ler a chave e desmontar. Se a marca falhar no banco, desmonta mesmo assim, pelo estado lido
 * (o Desconectar não pode deixar a Meta ligada por isso). Quem chama grava o fim (gravarFim) com a
 * trava da marca. null = as ligações já tinham saído; "aguarde" = o "Já desliguei" da Zernio
 * chegou dentro da espera da última escrita, conferida na versão que ia ser travada (Z4); "mudou" =
 * com `soEsta`, outra gravação entrou depois da versão que a tela mostrou (nada foi desmontado);
 * "falhou" = com `soEsta`, a marca não gravou: sem ela, a versão não está confirmada, e nada é
 * desmontado (Sol, rodada 10). Nunca lança.
 */
async function desmontarMarcando(
  conexao: ConexaoServidor,
  lida: LigacoesGravadas,
  opcoes: OpcoesLigacoes | undefined,
  limite: number | undefined,
  modo: "desativar" | "desconectar",
  soEsta = false,
): Promise<Desmontagem | null | "aguarde" | "mudou" | "falhou"> {
  // o desativar do admin confirma o "Já apaguei" (D30); o Desconectar e o Trocar levam o token
  // embora logo depois (D34)
  const desativar = modo === "desativar";
  let antes: LigacoesGravadas | null | "aguarde" | "mudou";
  let marcou = true;
  try {
    antes = await invalidar(conexao.id, lida, desativar ? zernioRecente : undefined, soEsta);
  } catch {
    console.error("ligacoes_marcar_falhou");
    // preso à tela, sem a marca não há prova de que a versão é a mesma (outra sessão pode ter
    // concluído e ativado de novo): nenhum provedor é chamado. Sem a tela (Desconectar, aba de
    // antes desta versão), desmonta pelo estado lido, como antes
    if (soEsta) return "falhou";
    antes = lida;
    marcou = false;
  }
  if (antes === "aguarde" || antes === "mudou") return antes;
  if (!antes) return null;
  // a chave é lida só depois da marca: o que a ativação criar daqui em diante, ela mesma desfaz.
  // Z4: na Zernio, sem a marca gravada, nenhum pedido sai para lá (o carimbo da escrita ficaria só
  // em memória, e outro "Já desliguei" no meio não acharia a espera; Sol, rodada 7), e o clique
  // não vale como confirmação
  const acesso: Acesso = { ...acessoDa(conexao, await chaveDaVoz()), semMarca: !marcou };
  const confirmar = desativar && (marcou || antes.provedor !== "zernio");
  // a Meta e o tronco primeiro (o número para de receber ligações, mesmo se o teto acabar depois);
  // os outros agentes de voz logo depois do tronco, antes do agente dele, da ferramenta, do webhook
  // e do segredo (L26)
  let outros: OutrosAgentes = { apagados: [], ficaram: false, recusada: false };
  const marcado = antes;
  let fim = await desmontar(
    marcado,
    { ...acesso, tokenVaiSumir: !desativar },
    opcoes,
    limite,
    confirmar,
    async () => {
      outros = await apagarOutrosAgentes(marcado, acesso.chave, opcoes, limite);
    },
  );
  const saiu = antes.eleven.agenteId && !fim.eleven.agenteId ? [antes.eleven.agenteId] : [];
  try {
    // as linhas ficam (a reativação recria a partir delas); só o id da ElevenLabs sai
    await zerarIdsExternos([...outros.apagados, ...saiu]);
  } catch {
    console.error("ligacoes_zerar_agentes_falhou");
  }
  const falta: PendenciaLigacoes[] = [];
  if (outros.recusada && !fim.pendencias.includes(ELEVEN_MANUAL)) falta.push(ELEVEN_MANUAL);
  else if (outros.ficaram && !fim.pendencias.includes("agente")) falta.push("agente");
  if (falta.length > 0)
    fim = { ...fim, situacao: "com_pendencias", pendencias: [...fim.pendencias, ...falta] };
  return { antes, fim };
}

/** O que saiu dos outros agentes de voz; `ficaram` = algum pode ter ficado lá (vira a pendência "agente"). */
type OutrosAgentes = { apagados: string[]; ficaram: boolean; recusada: boolean };

/**
 * Apaga na ElevenLabs os agentes de voz que não são o do tronco (os que o admin criou na área
 * Ligações): os das linhas com id_externo, menos o eleven.agenteId (que a desmontagem apaga na
 * ordem da D17). 404 conta como apagado; 401 (a chave foi revogada) também sai da linha, e o que
 * ficou lá vira "eleven_manual" (D30). Sem conseguir ler as linhas, não dá para saber se sobrou
 * algum: conta como "ficaram" (a pendência "agente"; o "Tentar de novo" relê). Nunca lança.
 */
async function apagarOutrosAgentes(
  antes: LigacoesGravadas,
  chave: string | null,
  opcoes: OpcoesLigacoes | undefined,
  limite: number | undefined,
): Promise<OutrosAgentes> {
  let ids: string[];
  try {
    ids = (await listarAgentes())
      .map((a) => a.idExterno)
      .filter((id): id is string => !!id && id !== antes.eleven.agenteId);
  } catch {
    console.error("ligacoes_ler_agentes_falhou");
    return { apagados: [], ficaram: true, recusada: false };
  }
  const r: OutrosAgentes = { apagados: [], ficaram: false, recusada: false };
  if (ids.length === 0) return r;
  if (chave === null) return { ...r, ficaram: true };
  for (const id of ids) {
    const base = opcoes?.prazoMs ?? PRAZO_MS;
    const ms = limite === undefined ? base : Math.min(base, limite - Date.now());
    if (ms <= 0) {
      r.ficaram = true;
      continue;
    }
    const fim = await apagarRecursoEleven(chave, "agente", id, { ...opcoes, prazoMs: ms });
    if (fim === "ficou") r.ficaram = true;
    else {
      r.apagados.push(id);
      if (fim === "chave_recusada") r.recusada = true;
    }
  }
  return r;
}

/**
 * A desmontagem das ligações da conexão que sai (D15: Desconectar e Trocar de WhatsApp), antes de
 * ela perder os segredos. Sem bloquear: nunca lança, e o que não sair dentro do teto fica como
 * pendência no cartão. Devolve a lista de pendências (vazia = saiu tudo, ou não havia ligações).
 */
export async function desmontarLigacoes(
  conexao: ConexaoServidor,
  opcoes?: OpcoesLigacoes & { tetoMs?: number },
): Promise<string[]> {
  const ligacoes = lerLigacoesGravadas(conexao.parametros);
  if (!ligacoes) return [];
  try {
    const limite = Date.now() + (opcoes?.tetoMs ?? TETO_DESMONTAR_LIGACOES_MS);
    const r = await desmontarMarcando(conexao, ligacoes, opcoes, limite, "desconectar");
    // o "aguarde" e o "mudou" são só do desativar (o Desconectar não espera nem se prende à tela)
    if (!r || r === "aguarde" || r === "mudou" || r === "falhou") return [];
    try {
      await gravarFim(conexao.id, r.antes, r.fim, r.antes.atualizadaEm);
    } catch {
      console.error("ligacoes_desmontar_gravar_falhou");
    }
    return r.fim.pendencias;
  } catch {
    console.error("ligacoes_desmontar_falhou");
    return ["erro"];
  }
}

/** O mesmo, pelo id (o Trocar de WhatsApp só tem o id da anterior). Nunca lança. */
export async function desmontarLigacoesDaConexao(
  conexaoId: string,
  opcoes?: OpcoesLigacoes & { tetoMs?: number },
): Promise<string[]> {
  let conexao: ConexaoServidor | null;
  try {
    conexao = await carregarConexao(conexaoId);
  } catch {
    console.error("ligacoes_desmontar_ler_falhou");
    return ["erro"];
  }
  return conexao ? desmontarLigacoes(conexao, opcoes) : [];
}

// ---------- funções da Configuração ----------

export async function estadoLigacoesLogica(ctx: ContextoUsuario): Promise<ResultadoLigacoes> {
  const membroId = await membroAdmin(ctx);
  if (!membroId) return msgLigacoes.semAcesso();
  return estadoAtual();
}

/**
 * A verificação (seção 21): os requisitos da Nina e, na Meta, o token, o limite, a saúde do número
 * e o SIP livre; na ElevenLabs, se a chave cria agentes. Só lê: nada é criado em lugar nenhum.
 * Sem a conexão da Meta, os itens da Meta ficam "nao_conferido"; sem a chave, o da ElevenLabs.
 */
async function conferir(
  leitura: Leitura,
  chave: string | null,
  opcoes: OpcoesLigacoes | undefined,
): Promise<Avaliacao & { numero: string | null; numeroId: string | null }> {
  const requisitos = { ...leitura.requisitos, chaveVoz: leitura.requisitos.chaveVoz && !!chave };
  const conexao = leitura.meta;
  let numero: Awaited<ReturnType<typeof lerNumeroMeta>> | undefined;
  let sip: FalhaLigacoes | null | undefined;
  /** na Zernio, o id do número lá (o {id} do ligar), lido junto com as chamadas */
  let numeroId: string | null = null;
  if (conexao) {
    const token = credencialDa(conexao);
    const phoneId = phoneIdDa(conexao);
    if (conexao.gateway === "zernio") {
      // Z5: o número, o limite e a saúde pela Zernio, e as chamadas desligadas lá
      numero = await lerNumeroZernio(token, phoneId, opcoes);
      if (numero.ok) {
        const chamadas = await conferirChamadasZernio(token, phoneId, opcoes);
        sip = chamadas.ok ? null : chamadas;
        if (chamadas.ok) numeroId = chamadas.numeroId;
      }
    } else {
      numero = await lerNumeroMeta(token, phoneId, opcoes);
      if (numero.ok) sip = await conferirSipMeta(token, phoneId, opcoes);
    }
  }
  const agentes = chave ? await conferirAcessoAgentes(chave, opcoes) : undefined;
  const avaliacao = avaliarElegibilidade({
    requisitos,
    ...(numero !== undefined ? { numero } : {}),
    ...(sip !== undefined ? { sip } : {}),
    ...(agentes !== undefined ? { agentes } : {}),
  });
  return { ...avaliacao, numero: numero?.ok ? numero.numero : null, numeroId };
}

/** Grava a verificação sem lançar (é só a memória do cartão). */
/**
 * Grava a verificação sem lançar (é só a memória do cartão), se a conexão ainda está na versão
 * lida antes de conferir (null = não leu: não grava).
 */
async function guardarElegibilidade(
  versao: VersaoConexao | null,
  conexaoId: string,
  e: Elegibilidade,
  seLigacoes?: string | null,
  seConferidaEm?: string,
): Promise<void> {
  if (!versao || versao.id !== conexaoId) return;
  try {
    await gravarElegibilidade(versao, e, seLigacoes, seConferidaEm);
  } catch {
    console.error("ligacoes_elegibilidade_gravar_falhou");
  }
}

/**
 * O "Verificar" da tela (seção 21): confere tudo, grava o resultado na conexão ativa e devolve o
 * estado com a elegibilidade. Com as ligações já ativas, ativando ou com pendências, não confere
 * nada (o SIP da Meta já é o delas) e devolve o estado como está.
 */
export async function verificarLigacoesLogica(
  ctx: ContextoUsuario,
  opcoes?: OpcoesLigacoes,
): Promise<ResultadoLigacoes> {
  const membroId = await membroAdmin(ctx);
  if (!membroId) return msgLigacoes.semAcesso();
  let leitura: Leitura;
  try {
    leitura = await ler();
  } catch {
    return msgLigacoes.erroAoLer();
  }
  if (leitura.alvo) {
    return {
      ok: true,
      estado: montarEstado(
        leitura.requisitos,
        leitura.alvo.ligacoes,
        leitura.elegibilidade,
        provedorDaLeitura(leitura),
        leitura.alvo.conexao.id,
      ),
    };
  }
  const chave = leitura.requisitos.chaveVoz ? await chaveDaVoz() : null;
  const { elegibilidade } = await conferir(leitura, chave, opcoes);
  if (leitura.meta) await guardarElegibilidade(leitura.versao, leitura.meta.id, elegibilidade);
  return {
    ok: true,
    estado: montarEstado(leitura.requisitos, null, elegibilidade, provedorDaLeitura(leitura)),
  };
}

export async function ativarLigacoesLogica(
  ctx: ContextoUsuario,
  opcoes?: OpcoesLigacoes,
  /**
   * `numeroLivre`: o admin confirmou que as ligações do número não estão ligadas em outro sistema,
   * para a conexão que a tela mostrou (o id dela; spec, Z5). A Zernio
   * exige; a Meta lê isso direto (D33) e ignora.
   */
  entrada: { numeroLivre?: string } = {},
): Promise<ResultadoLigacoes> {
  const membroId = await membroAdmin(ctx);
  if (!membroId) return msgLigacoes.semAcesso();

  let leitura: Leitura;
  try {
    leitura = await ler();
  } catch {
    return msgLigacoes.erroAoLer();
  }
  // duplo clique, uma ativação parada (D20) ou uma desativação que deixou pendências: ninguém é
  // chamado
  if (leitura.alvo) {
    const l = leitura.alvo.ligacoes;
    if (abandonada(l)) return msgLigacoes.ativacaoAbandonada();
    return l.situacao === "com_pendencias" ? msgLigacoes.comPendencias() : msgLigacoes.jaAtiva();
  }
  const { requisitos } = leitura;
  // a confirmação do admin, antes de qualquer pedido, presa à conexão que a tela mostrou (Z5): a
  // que chega para outra conexão não vale em nenhum provedor (outra aba trocou o WhatsApp com o
  // diálogo aberto, inclusive para a Meta; Sol, rodada 9). Na Zernio, sem ela, nada começa
  if (entrada.numeroLivre !== undefined && entrada.numeroLivre !== leitura.meta?.id) {
    return msgLigacoes.conexaoMudou();
  }
  if (leitura.meta?.gateway === "zernio" && entrada.numeroLivre !== leitura.meta.id) {
    return msgLigacoes.zernioConfirmar();
  }

  // 1. a verificação (seção 21), antes de criar qualquer coisa: os requisitos da Nina; na Meta, o
  // token, o limite de 2.000, a saúde do número e nenhum outro servidor SIP (D19); na ElevenLabs,
  // a chave enxerga os agentes. Reprovada, devolve a falha do primeiro item, com a lista.
  const chave = requisitos.chaveVoz ? await chaveDaVoz() : null;
  const avaliacao = await conferir(leitura, chave, opcoes);
  const conexao = leitura.meta;
  if (conexao) await guardarElegibilidade(leitura.versao, conexao.id, avaliacao.elegibilidade);
  if (avaliacao.falha) return avaliacao.falha;
  if (!conexao || !chave || avaliacao.numero === null) return msgLigacoes.naoElegivel();
  /** na Zernio (spec): o id do número lá, lido na verificação */
  const zernio = conexao.gateway === "zernio" ? avaliacao.numeroId : null;
  if (conexao.gateway === "zernio" && !zernio) return msgLigacoes.naoElegivel();
  const numeroMeta = avaliacao.numero;
  const limiteMeta = avaliacao.elegibilidade.limiteMeta;

  let vozId: string;
  try {
    const voz = (await lerConfigVozTela()).voz;
    if (!voz) return msgLigacoes.semVoz();
    vozId = voz.id;
  } catch {
    return msgLigacoes.erroAoLer();
  }
  // o token da Meta, ou a chave da Zernio; o phoneId da Meta, ou o accountId da Zernio
  const token = credencialDa(conexao);
  const phoneId = phoneIdDa(conexao);
  // os endereços da edge desta cópia (spec, §5): a origem vazia com o marcador
  // viaEdge, e as três URLs pelos montadores do estado gravado (os mesmos da edição e da sincronia).
  // Sem o ref válido, nada é criado
  const ref = opcoes?.ref !== undefined ? opcoes.ref : refDoSite();
  const urls = callbacksGravados({ origem: "", viaEdge: true }, ref, conexao.id);
  if (!urls) return msgLigacoes.semEnderecoDasLigacoes();

  // os agentes de voz: a linha do "Nina" nasce aqui (L2); numa reativação, as linhas ficam
  let atende: LinhaAgente;
  try {
    atende = await garantirAgenteQueAtende(membroId);
  } catch {
    return msgLigacoes.erroAoGravar();
  }
  let limites: Awaited<ReturnType<typeof lerLimites>>;
  let contexto: string;
  /** o criado_em da versão do Contexto que vai no prompt: o sincronizado_em do agente (L35) */
  let contextoEm: string | null;
  try {
    const [l, c] = await Promise.all([lerLimites(), lerContextoAtual()]);
    limites = l;
    contexto = c.texto;
    contextoEm = c.criadoEm;
  } catch {
    return msgLigacoes.erroAoLer();
  }

  const ligacaoToken = gerarSegredo();
  let e: LigacoesGravadas = {
    versao: 1,
    situacao: "ativando",
    origem: "",
    viaEdge: true,
    numero: numeroMeta,
    limiteMeta,
    ativadaEm: null,
    eleven: {
      segredoId: null,
      webhookId: null,
      ferramentaId: null,
      agenteId: null,
      troncoId: null,
    },
    metaSip: false,
    ...(zernio ? { provedor: "zernio" as const, zernio: { numeroId: zernio } } : {}),
    pendencias: [],
    atualizadaEm: carimbo(),
  };
  try {
    if (!(await iniciarLigacoes(conexao.id, e, ligacaoToken))) {
      // a trava perdeu: outra ativação começou antes, ou a conexão saiu (Desconectar, Trocar)
      const agora = await conexaoAtiva();
      return agora?.id === conexao.id ? msgLigacoes.jaAtiva() : msgLigacoes.semConexaoMeta();
    }
  } catch {
    return msgLigacoes.erroAoGravar();
  }
  /** O atualizadaEm da última gravação desta ativação (a trava do progresso, D21). */
  let gravadoEm = e.atualizadaEm;

  // a chave e o token ficam em memória: a desmontagem os usa mesmo se a conexão saiu no meio (D21)
  const acesso: Acesso = { chave, token, phoneId };
  /**
   * Falha num passo, ou a ativação perdeu a trava (D21, D28): desmonta o que saiu e devolve o
   * erro. Se a conexão ainda tem esta ativação, grava o fim por cima. Se uma desmontagem de outro
   * caminho (Desconectar, desativar) marcou ou gravou pendências, junta as duas. Se começou outra
   * ativação depois, desmonta só a ElevenLabs desta (a Meta é da nova) e não grava nada por cima.
   */
  /**
   * O que o desfazer deixou em parametros.ligacoes (gravarFim): a recusa tardia só corrige a
   * verificação guardada se a linha ainda está assim (Sol, rodada 3: senão é outra ativação).
   */
  let fimGravado: string | null | undefined;
  const desfazer = async (falha: FalhaLigacoes): Promise<FalhaLigacoes> => {
    // a última gravação desta ativação, ou a que ela mandou e voltou com erro (pode ter entrado)
    const nossos = [gravadoEm, e.atualizadaEm];
    let gravada: LigacoesGravadas | null;
    try {
      gravada = await lerGravadas(conexao.id);
    } catch {
      // sem a leitura, desmonta e grava o fim como se ainda fosse esta ativação
      gravada = { ...e, atualizadaEm: gravadoEm };
    }
    const nossa =
      gravada !== null &&
      gravada.situacao !== "com_pendencias" &&
      nossos.includes(gravada.atualizadaEm);
    if (gravada !== null && !nossa && gravada.situacao !== "com_pendencias") {
      // D28: outra ativação; a Meta pode já ser dela
      const fim = await desmontar({ ...e, metaSip: false }, acesso, opcoes);
      if (fim.pendencias.length > 0) console.error("ligacoes_ativar_pendencias_sem_registro");
      return falha;
    }
    let antes = gravada && !nossa ? juntar(e, gravada) : e;
    let trava = gravada?.atualizadaEm ?? null;
    // Z4: na Zernio com a reserva feita, o DELETE do desfazer só sai com a marca gravada antes (o
    // escritaEm novo trava o "Já desliguei" a partir dele, mesmo se o fim não gravar; Sol, rodada
    // 8). Sem a marca, nenhum pedido à Zernio: a pendência fica para o "Tentar de novo"
    let semMarca = false;
    if (antes.provedor === "zernio" && antes.metaSip && antes.zernio) {
      // a marca é a de toda desmontagem (D28): "com_pendencias", com o que falta desmontar, nunca o
      // "ativa" da memória (a gravação final da ativação pode ter falhado; Sol, rodada 9)
      const marcado: LigacoesGravadas = {
        ...antes,
        situacao: "com_pendencias",
        pendencias:
          antes.situacao === "com_pendencias" ? antes.pendencias : criadosNaAtivacao(antes),
        zernio: { ...antes.zernio, escritaEm: new Date().toISOString() },
        atualizadaEm: carimbo(trava ?? ""),
      };
      try {
        if (trava !== null && (await gravarLigacoes(conexao.id, marcado, trava))) {
          antes = marcado;
          trava = marcado.atualizadaEm;
        } else semMarca = true;
      } catch {
        semMarca = true;
      }
      if (semMarca) console.error("ligacoes_desfazer_marcar_falhou");
    }
    const fim = await desmontar(antes, { ...acesso, semMarca, manualSemMarca: true }, opcoes);
    try {
      fimGravado = await gravarFim(
        conexao.id,
        antes,
        fim,
        trava,
        trava ? [...nossos, trava] : nossos,
      );
    } catch {
      console.error("ligacoes_ativar_desfazer_gravar_falhou");
    }
    return falha;
  };
  /**
   * Grava o progresso, só se a conexão continua ativa e nesta ativação (D21). Se perdeu, ou se o
   * banco falhar, desfaz tudo. null = gravou.
   */
  const progresso = async (segredos?: { ligacaoHmac?: string }): Promise<FalhaLigacoes | null> => {
    e = { ...e, atualizadaEm: carimbo(gravadoEm) };
    let valeu: boolean;
    try {
      valeu = await gravarProgressoLigacoes(conexao.id, e, gravadoEm, segredos);
    } catch {
      return desfazer(msgLigacoes.erroAoGravar());
    }
    if (!valeu) return desfazer(msgLigacoes.ativacaoInterrompida());
    gravadoEm = e.atualizadaEm;
    return null;
  };
  /**
   * Uma recusa da Meta no ligar (138015 ou 138014, seção 21): desfaz e corrige a verificação
   * guardada, para o cartão mostrar o motivo. As outras falhas só desfazem.
   */
  const recusaDaMeta = async (falha: FalhaLigacoes): Promise<FalhaLigacoes> => {
    const fim = await desfazer(falha);
    const elegibilidade = reprovadaPelaMeta(avaliacao.elegibilidade, falha);
    if (!elegibilidade) return fim;
    // a recusa vale para o número e o token desta ativação: só grava se a conexão ainda usa os
    // mesmos (consertar o token no meio faz a recusa não valer mais)
    try {
      const agora = fimGravado === undefined ? null : await lerVersaoConexao(conexao.id);
      const atual = agora ? await carregarConexao(conexao.id) : null;
      if (atual && phoneIdDa(atual) === phoneId && credencialDa(atual) === token) {
        // só por cima do que este desfazer deixou: outra ativação depois dele fica como está
        // e só por cima da verificação que esta ativação gravou: outra, depois dela, fica (Sol,
        // rodada 4)
        await guardarElegibilidade(
          agora,
          conexao.id,
          elegibilidade,
          fimGravado,
          avaliacao.elegibilidade.conferidaEm,
        );
      }
    } catch {
      console.error("ligacoes_elegibilidade_gravar_falhou");
    }
    return { ...fim, elegibilidade };
  };
  const url = (acao: "inicio" | "equipe" | "pos-chamada") => urls[acao];

  // 2. Meta: liga o SIP com as chamadas desligadas (D18), antes de criar qualquer coisa na
  // ElevenLabs (o endereço SIP de lá é fixo): se a Meta recusar, nada foi criado lá. Gravado
  // antes: se o pedido cair no meio, a desmontagem desliga. Depois, lê a senha.
  // Na Zernio (Z3), nada aqui: o usuário e a senha digest do encaminhamento nascem agora, só em
  // memória, e as chamadas são ligadas lá no fim (passo 5)
  let falhou: FalhaLigacoes | null;
  let senha: { ok: true; senha: string };
  const usuarioZernio = zernio
    ? `nina${gerarSegredo()
        .replace(/[^A-Za-z0-9]/g, "")
        .slice(0, 20)}`
    : null;
  if (zernio) {
    senha = { ok: true, senha: gerarSegredo() };
  } else {
    e = { ...e, metaSip: true };
    falhou = await progresso();
    if (falhou) return falhou;
    const ligou = await ligarSipMeta(token, phoneId, opcoes);
    if (!ligou.ok) {
      // recusa clara: a Meta não mudou nada, e a desmontagem não desliga o que não ligou
      if (ligou.aplicado === "nao") e = { ...e, metaSip: false };
      const { aplicado: _aplicado, ...falha } = ligou;
      return recusaDaMeta(falha);
    }
    const lida = await lerSenhaSipMeta(token, phoneId, opcoes);
    if (!lida.ok) return desfazer(lida);
    senha = lida;
  }

  // 3. ElevenLabs: segredo, webhook pós-chamada, ferramenta e agente
  const segredo = await criarSegredo(chave, { conexaoId: conexao.id, token: ligacaoToken }, opcoes);
  if (!segredo.ok) return desfazer(segredo);
  e = { ...e, eleven: { ...e.eleven, segredoId: segredo.segredoId } };
  falhou = await progresso();
  if (falhou) return falhou;

  const webhook = await criarWebhookPosChamada(
    chave,
    { conexaoId: conexao.id, url: url("pos-chamada") },
    opcoes,
  );
  if (!webhook.ok) return desfazer(webhook);
  e = { ...e, eleven: { ...e.eleven, webhookId: webhook.webhookId } };
  if (!webhook.hmac) {
    // criou sem devolver o segredo da assinatura: o pós-chamada não teria como conferir
    falhou = await progresso();
    return falhou ?? desfazer(msgLigacoes.elevenFora());
  }
  falhou = await progresso({ ligacaoHmac: webhook.hmac });
  if (falhou) return falhou;
  // o reenvio do pós-chamada (seção 23): a criação não tem o campo, e sem ele a ElevenLabs não
  // reenvia o evento que recebeu 5xx (o servidor frio, o banco fora). Só aqui, no webhook que
  // acabou de nascer: nada mexe num webhook que já existe. Melhor esforço: o webhook funciona sem
  // ele, então a falha não desmonta nada e ninguém tenta de novo (o passo manual da seção 23). O
  // resultado vai na gravação seguinte da ativação, a da ferramenta
  const reenvio = await ligarReenvioDoWebhook(
    chave,
    { conexaoId: conexao.id, webhookId: webhook.webhookId },
    opcoes,
  );
  if (reenvio) console.error("ligacoes_reenvio_pendente", reenvio.erro);
  e = { ...e, reenvio: reenvio ? "pendente" : "ligado" };

  const ferramenta = await criarFerramentaEquipe(
    chave,
    { urlEquipe: url("equipe"), segredoId: segredo.segredoId },
    opcoes,
  );
  if (!ferramenta.ok) return desfazer(ferramenta);
  e = { ...e, eleven: { ...e.eleven, ferramentaId: ferramenta.ferramentaId } };
  falhou = await progresso();
  if (falhou) return falhou;

  // o agente que atende, a partir da linha dele (a voz própria ou a do cartão Voz), com os limites
  // da conta e o Contexto inteiro (spec, L2, L14 e L19)
  const recursos = {
    conexaoId: conexao.id,
    urlInicio: url("inicio"),
    segredoId: segredo.segredoId,
    webhookId: webhook.webhookId,
    ferramentaId: ferramenta.ferramentaId,
  };
  const agente = await criarAgente(
    chave,
    { agente: { ...atende, vozId: atende.vozId ?? vozId }, limites, recursos, contexto },
    opcoes,
  );
  if (!agente.ok) return desfazer(agente);
  e = { ...e, eleven: { ...e.eleven, agenteId: agente.agenteId } };
  falhou = await progresso();
  if (falhou) return falhou;

  // 4. ElevenLabs: o tronco com a senha da Meta (ou o usuário e a senha da Zernio; só em memória)
  // e ligado ao agente
  const tronco = await criarTronco(
    chave,
    {
      conexaoId: conexao.id,
      numero: e.numero,
      senha: senha.senha,
      ...(usuarioZernio ? { zernio: { usuario: usuarioZernio } } : {}),
    },
    opcoes,
  );
  if (!tronco.ok) return desfazer(tronco);
  e = { ...e, eleven: { ...e.eleven, troncoId: tronco.troncoId } };
  falhou = await progresso();
  if (falhou) return falhou;
  const ligado = await ligarTroncoAoAgente(chave, tronco.troncoId, agente.agenteId, opcoes);
  if (ligado) return desfazer(ligado);
  if (zernio && usuarioZernio) {
    // 5. Zernio (Z4): as chamadas, só agora, com o tronco pronto (D18). Sem a saída do tronco nem
    // o callback: a Zernio só recebe.
    // A releitura antes da reserva: as chamadas têm de continuar desligadas lá, no mesmo número.
    // Senão (outra ativação, ou o painel no meio), desfaz sem marcar nada da Zernio, e nada de lá é
    // desligado depois
    const agora = await conferirChamadasZernio(token, phoneId, opcoes);
    if (!agora.ok || agora.numeroId !== zernio) {
      return desfazer(agora.ok ? msgLigacoes.zernioReconectar() : agora);
    }
    // a reserva, com a trava D21: um Desconectar ou um desativar no meio já mudou o estado, e o
    // POST não sai. O usuário vai junto: é a marca do desligar com dono
    e = {
      ...e,
      metaSip: true,
      zernio: { numeroId: zernio, usuario: usuarioZernio, escritaEm: new Date().toISOString() },
    };
    falhou = await progresso();
    if (falhou) return falhou;
    const ligou = await ligarChamadasZernio(
      token,
      {
        accountId: phoneId,
        numeroId: zernio,
        numero: e.numero,
        usuario: usuarioZernio,
        senha: senha.senha,
      },
      opcoes,
    );
    if (!ligou.ok) {
      const { aplicado, ...falha } = ligou;
      // a recusa antes de escrever: nada a desligar. O resto, a desmontagem desliga com dono e
      // deixa a pendência manual (Z4)
      if (aplicado === "nao") e = { ...e, metaSip: false };
      return recusaDaMeta(falha);
    }
  } else {
    // a saída do tronco (spec, seção 1). Se falhar, a ativação segue: a
    // entrada não depende dela, e o primeiro "Ligar" completa
    const saidaDoTronco = await ligarSaidaDoTronco(
      chave,
      tronco.troncoId,
      { numero: e.numero, senha: senha.senha },
      opcoes,
    );
    if (saidaDoTronco) console.error("ligacoes_ativar_saida_falhou", saidaDoTronco.erro);

    // 5. Meta: as chamadas, só agora, com o tronco pronto (D18)
    const chamadas = await ligarChamadasMeta(token, phoneId, opcoes);
    if (!chamadas.ok) return recusaDaMeta(chamadas);
    // o callback de 7 dias para quem ligou (spec da saída, seção 1), à parte e sem travar a
    // ativação, mesmo se a saída do tronco falhou (quem liga ganha os 7 dias de todo jeito). A
    // marca só com os dois; sem ela, o primeiro "Ligar" refaz (Opus e Sol, PR #24)
    const callback = await ligarCallbackMeta(token, phoneId, opcoes);
    if (!callback.ok) console.error("ligacoes_ativar_callback_falhou", callback.erro);
    if (!saidaDoTronco && callback.ok) e = { ...e, saida: true };
  }

  // 6. a chave da voz ainda é a usada (D29): trocada por uma que não lê o agente (outra conta),
  // desmonta com a chave da memória
  let guardada: string | null;
  try {
    guardada = await lerChaveDaVoz();
  } catch {
    return desfazer(msgLigacoes.erroAoLer());
  }
  if (guardada !== chave) {
    const mesmaConta =
      guardada !== null && (await chaveLeAgente(guardada, agente.agenteId, opcoes));
    if (!mesmaConta) return desfazer(msgLigacoes.chaveTrocada());
  }

  // 7. ativa. AE1 e AG1: com a linha de telefone, a marca (com a entrada desta ativação em
  // mutacoesEmCurso) vem antes de o tronco passar a valer, e a entrada sai depois do passo 8. Sem a
  // marca gravada, o tronco não passa a valer: a ativação desfaz, como numa falha passageira
  const marca = await marcarMutacaoDoTronco(opcoes);
  if (marca === "falhou") return desfazer(msgLigacoes.erroAoGravar());
  if (!(await garantirMutacaoDoTronco(marca, opcoes))) {
    await encerrarMutacaoDoTronco(marca, opcoes);
    return desfazer(msgLigacoes.erroAoGravar());
  }
  e = { ...e, situacao: "ativa", ativadaEm: new Date().toISOString() };
  falhou = await progresso();
  if (falhou) return falhou;
  // a aprovação desta ativação é a prova mais nova: grava de novo, presa ao estado "ativa" que ela
  // acabou de gravar (a recusa tardia de outra ativação pode ter passado por cima no meio; Opus,
  // rodada 4)
  try {
    const versaoFim = await lerVersaoConexao(conexao.id);
    await guardarElegibilidade(versaoFim, conexao.id, avaliacao.elegibilidade, gravadoEm);
  } catch {
    console.error("ligacoes_elegibilidade_gravar_falhou");
  }

  // 8. as linhas dos agentes: o que atende ganha o id da ElevenLabs; os outros são criados agora
  // (sem bloquear: o que falhar fica em erro_sincronia, e o "Atualizar" da área Ligações refaz).
  // AE1 e AG1: a entrada do passo 7 cobre este também, renovada antes de cada publicação
  await registrarAgentesDaAtivacao(
    atende,
    agente.agenteId,
    {
      chave,
      conexaoId: conexao.id,
      ligacoes: e,
      recursos,
      limites,
      contexto,
      vozPadrao: vozId,
      contextoEm,
    },
    opcoes,
    () => garantirMutacaoDoTronco(marca, opcoes),
  );
  // AG1: o tronco e o agente dele estão publicados: a entrada sai, e atendePendente fica ligado
  await encerrarMutacaoDoTronco(marca, opcoes);
  // 8.5. com a linha de telefone, a reconciliação de quem atende leva o tronco e o número da linha
  // ao agente do banco (spec, seção 9.9). Em segundo plano, como o passo 9: a
  // ativação já terminou, e o que não confirmar fica com atendePendente
  emSegundoPlano(
    reconciliarDepoisDaAtivacao({ chave, conexaoId: conexao.id, ligacoes: e }, opcoes),
  );
  // 9. o modelo do pedido de permissão para ligar fora das 24 h (spec, seção
  // 1): criado em segundo plano, depois de gravar "ativa". A resposta não espera a Meta (ela pode
  // demorar ou nem responder: revisão do Sol, PR #40, achado 1) e a falha nunca trava a ativação (sem
  // o ID da conta, ou com a Meta recusando, o cartão do pedido, em Ajustes, mostra o que falta)
  // Na Zernio, não: o pedido de permissão é da saída, que a Zernio ainda não tem (Z8)
  if (!zernio) {
    emSegundoPlano(
      prepararModeloNaAtivacao(conexao, opcoes).catch(() =>
        console.error("ligacoes_ativar_modelo_falhou", "excecao"),
      ),
    );
  }
  return {
    ok: true,
    estado: montarEstado(
      requisitos,
      e,
      avaliacao.elegibilidade,
      { provedor: provedorDa(conexao), id: conexao.id },
      conexao.id,
    ),
  };
}

/**
 * O agente que atende as ligações (L2, L3): sem nenhuma linha, nasce o "Nina" com os padrões, sem
 * voz própria (a do cartão Voz, que ele acompanha quando a voz do cartão muda, L37); com linhas e
 * nenhuma atendendo, a mais antiga passa a atender. Lança se o banco falhar.
 */
async function garantirAgenteQueAtende(membroId: string): Promise<LinhaAgente> {
  const agentes = await listarAgentes();
  const ja = agentes.find((a) => a.atende);
  if (ja) return ja;
  const primeiro = agentes[0];
  if (!primeiro) {
    return inserirAgente({ ...AGENTE_PADRAO }, { atende: true, criadoPor: membroId });
  }
  await atenderAgente(primeiro.id);
  return { ...primeiro, atende: true };
}

/**
 * O passo 8 da ativação. Nunca lança: a ativação já terminou.
 * - O agente do tronco vai para a linha que atende agora, relida (um Atender no meio, que sem as
 *   ligações ativas só muda a linha, ganha o tronco). Se é a linha de que o agente nasceu, só grava;
 *   se é outra, ou se a linha mudou desde a leitura, a sincronia leva a configuração dela ao agente
 *   do tronco (L34).
 * - Se a gravação falha, o erro fica em erro_sincronia: o "Atualizar" adota o agente do tronco.
 * - Os outros nascem agora (sem bloquear: o que falhar fica em erro_sincronia).
 * - Se as ligações saíram no meio (Desconectar, desativar), o id não fica na linha (L36).
 */
async function registrarAgentesDaAtivacao(
  atende: LinhaAgente,
  agenteId: string,
  amb: Ambiente,
  opcoes: OpcoesLigacoes | undefined,
  /**
   * AG1: antes de cada publicação (o agente de quem atende e cada um dos outros), com a linha de
   * telefone: a entrada da ativação ainda vale, ou foi renovada. false = para aqui, sem publicar.
   */
  antesDePublicar: () => Promise<boolean> = async () => true,
): Promise<void> {
  let agentes: LinhaAgente[];
  try {
    agentes = await listarAgentes();
  } catch {
    console.error("ligacoes_agentes_ativacao_falhou");
    return;
  }
  const quem = agentes.find((a) => a.atende) ?? agentes.find((a) => a.id === atende.id);
  if (!(await antesDePublicar())) return;
  if (quem) {
    try {
      const mesma = quem.id === atende.id;
      const gravou =
        mesma &&
        (await gravarSincronia(quem.id, {
          idExterno: agenteId,
          versaoConfig: VERSAO_AGENTE,
          sincronizadoEm: amb.contextoEm,
          erroSincronia: null,
          seAtualizadoEm: quem.atualizadoEm,
        }));
      if (!gravou) {
        // outra linha atende agora, ou a linha mudou: a configuração dela vai ao agente do tronco
        await sincronizarAgente({ ...quem, idExterno: null }, amb, opcoes, {
          adotarDoTronco: true,
        });
      } else if (!(await ligacoesVigentes(amb))) {
        await gravarSincronia(quem.id, {
          idExterno: null,
          sincronizadoEm: null,
          erroSincronia: null,
          seIdExterno: agenteId,
        });
      }
    } catch {
      console.error("ligacoes_agente_tronco_falhou");
      try {
        await gravarSincronia(quem.id, { erroSincronia: msgLigacoes.erroAoGravar().mensagem });
      } catch {
        console.error("ligacoes_agente_tronco_erro_falhou");
      }
    }
  }
  // o id_externo antigo (de uma ativação anterior) já não existe lá: cada um nasce de novo
  for (const a of agentes) {
    if (a.id === quem?.id) continue;
    if (!(await antesDePublicar())) return;
    try {
      await sincronizarAgente({ ...a, idExterno: null }, amb, opcoes);
    } catch {
      console.error("ligacoes_agentes_ativacao_falhou");
    }
  }
}

export async function desativarLigacoesLogica(
  ctx: ContextoUsuario,
  opcoes?: OpcoesLigacoes,
  /**
   * As ligações que a tela mostrou (`estado.alvo`: a conexão e a versão). O clique só vale para
   * elas (Sol, rodada 9). Ausente (a aba aberta antes desta versão), vale o alvo atual, como antes.
   */
  entrada: { alvo?: AlvoLigacoes } = {},
): Promise<ResultadoLigacoes> {
  const membroId = await membroAdmin(ctx);
  if (!membroId) return msgLigacoes.semAcesso();

  let leitura: Leitura;
  try {
    leitura = await ler();
  } catch {
    return msgLigacoes.erroAoLer();
  }
  // nada a desativar: devolve o estado como está (o segundo clique não é erro)
  if (!leitura.alvo)
    return {
      ok: true,
      estado: montarEstado(
        leitura.requisitos,
        null,
        leitura.elegibilidade,
        provedorDaLeitura(leitura),
      ),
    };

  const { conexao, ligacoes } = leitura.alvo;
  // o desativar e o "Já desliguei" vão presos ao que a tela mostrou: se outra aba concluiu, trocou de
  // WhatsApp ou ativou de novo, nada é desmontado, e a tela relê (Sol, rodada 9)
  const visto = entrada.alvo;
  if (visto && (conexao.id !== visto.conexaoId || ligacoes.atualizadaEm !== visto.versao)) {
    return msgLigacoes.ligacoesMudaram();
  }
  // o "Já desliguei" da Zernio só vale 5 minutos depois da última escrita mandada a ela (Z4): antes
  // disso, um POST ou um DELETE ainda em andamento pode efetivar depois. Nenhum pedido sai. A
  // espera é conferida de novo na versão que a marca trava (outro clique no meio)
  if (zernioRecente(ligacoes)) return msgLigacoes.zernioAguarde();
  // o desativar é o do admin: confirma as pendências manuais ("Já desliguei", "Já apaguei")
  const r = await desmontarMarcando(conexao, ligacoes, opcoes, undefined, "desativar", !!visto);
  if (r === "aguarde") return msgLigacoes.zernioAguarde();
  if (r === "mudou") return msgLigacoes.ligacoesMudaram();
  if (r === "falhou") return msgLigacoes.erroAoGravar();
  if (!r)
    return {
      ok: true,
      estado: montarEstado(
        leitura.requisitos,
        null,
        leitura.elegibilidade,
        provedorDaLeitura(leitura),
      ),
    };
  try {
    await gravarFim(conexao.id, r.antes, r.fim, r.antes.atualizadaEm);
  } catch {
    return msgLigacoes.erroAoGravar();
  }
  // o que ficou no banco: o fim pode ter se juntado a outra desmontagem que gravou no meio (e
  // manter a pendência manual dela), e a tela não pode mostrar "pronta" por cima disso (Sol,
  // rodada 7). Sem conseguir reler, volta o erro de leitura, e a tela lê de novo: o fim local não
  // tem a versão gravada, e a tela não pode ficar com uma pendência sem o alvo (Sol, rodadas 8 e 10)
  return estadoAtual();
}
