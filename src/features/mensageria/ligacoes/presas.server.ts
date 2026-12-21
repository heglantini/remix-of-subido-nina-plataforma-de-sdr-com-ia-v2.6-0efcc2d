// A ligação presa em "em andamento" (spec, "Porte da vitrine"; trazido da Nina
// vitrine em 17/11/2026). Quando a ElevenLabs põe a ligação na fila (o limite de simultâneas) e a
// pessoa desiste, recusa a ligação sem mandar o call_initiation_failure, ou o pós-chamada se perde
// (as ligações foram desativadas no meio, e a rota já não tem o segredo para conferir a
// assinatura), a ligação ficava "em andamento" para sempre, sem resumo nem transcrição.
// O worker confere na ElevenLabs as que passaram de PRESA_DEPOIS_MS e fecha o que ela confirma:
// - a que falhou, que acabou sem durar nada ou que morreu sem terminar: "não completada" (e o aviso
//   no chat, se ainda servir);
// - a que durou e cujo pós-chamada não chegou até POS_CHAMADA_ATRASADO_MS depois do fim: fechada
//   com a conversa inteira lida da ElevenLabs, como o pós-chamada faria (resumo, transcrição e a
//   passagem para a equipe, se a ferramenta foi chamada).
// Tudo dentro do prazo da chamada do worker (fimEm): cada consulta só começa se cabe nele.
// Nunca lança e não loga ids nem telefones: a falha vira um código no log.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ELEVENLABS_API } from "@/features/servidor/ligacoes-elevenlabs";

import { lerChaveIA } from "../nucleo/conexoes.server";
import { acordarMotor, tocarMotor, type DestinoDoToque } from "../nucleo/motor.server";
import {
  acharLigacao,
  avisarFalhaDaLigacao,
  encerrarLigacao,
  passarLigacaoParaEquipe,
  rearmarDepoisDaLigacao,
  type FimDaLigacao,
} from "./banco.server";
import { colecao, umValor } from "../nucleo/erro-banco";
import { portasOuProducao } from "../telefone/padrao.server";
import type { PortasTelefone } from "../telefone/portas";
import { concluirPos, identidadeDoPos, type OrigemDoPos } from "../telefone/pos.server";
import {
  CANAIS_LIGACAO,
  TETO_DESATIVAR_MS,
  type CanalLigacao,
  type LigacaoTelefone,
} from "../telefone/tipos";
import { fimDaTranscricao, pediuEquipe } from "./rotas.server";
import { DURACAO_MAX_AGENTE_S, SESSAO_VALIDA_S } from "./tipos";

/** A ligação em andamento há mais que isto, sem pós-chamada, é conferida na ElevenLabs. */
export const PRESA_DEPOIS_MS = 2 * 60 * 1000;
/** Quantas consultas sozinhas (GET de uma conversa) o worker faz por chamada. */
export const MAX_CONSULTAS_POR_CHAMADA = 5;
/** Teto de cada consulta à ElevenLabs. */
export const PRAZO_CONSULTA_MS = 5_000;
/**
 * Passado isto do início, a conversa que a ElevenLabs ainda não deu como terminada sem durar nada
 * morreu lá (na Nina vitrine, conversas ficaram "initiated" e "in-progress" por dias): a duração
 * máxima de um agente mais a folga, o mesmo prazo da sessão da ligação.
 */
export const INICIADA_MORTA_MS = SESSAO_VALIDA_S * 1000;
/**
 * A ligação que durou e terminou espera o pós-chamada de sempre; passado isto do fim dela sem
 * ele, o worker a fecha pela ElevenLabs. Bem menos que a folga do teto da espera (2 min além da
 * duração máxima do agente, ligacao_teto): a ligação fica fechada antes de a conversa voltar, e a
 * rodada depois da ligação a encontra concluída.
 */
export const POS_CHAMADA_ATRASADO_MS = 60 * 1000;
/** Quantas ligações o worker fecha por chamada (o resto fica para a próxima). */
export const MAX_FECHADAS_POR_CHAMADA = 20;
/** O que cada fechamento (as gravações no banco) reserva do prazo da chamada. */
export const RESERVA_FECHAR_MS = 3_000;

/** O que a ElevenLabs diz da conversa (GET /v1/convai/conversations/{id} ou a lista). */
export type ConversaEleven = {
  status?: string;
  metadata?: {
    call_duration_secs?: number;
    start_time_unix_secs?: number;
    termination_reason?: string;
  };
};

/** O que fazer com uma ligação presa, pelo que a ElevenLabs diz. Pura. */
export type DecisaoDaPresa =
  { tipo: "nao_completada"; fim: FimDaLigacao } | { tipo: "ler_inteira" } | null;

/** O fim de uma ligação que não completou, agora. Pura. */
function fimNaoCompletada(agoraMs: number): FimDaLigacao {
  return {
    status: "nao_completada",
    encerradaEm: new Date(agoraMs).toISOString(),
    duracaoS: null,
    motivoFim: "nao_atendida",
    resumo: null,
    transcricao: [],
    custoCreditos: null,
  };
}

export function decidirPresa(
  c: ConversaEleven,
  agoraMs: number,
  iniciadaEm: string,
): DecisaoDaPresa {
  const duracao = c.metadata?.call_duration_secs ?? 0;
  const inicioMs = Date.parse(iniciadaEm);
  const idade = Number.isFinite(inicioMs) ? agoraMs - inicioMs : 0;
  const terminou = c.status === "done" || c.status === "failed";
  const morta = !terminou && idade > INICIADA_MORTA_MS;
  // morreu sem terminar depois de falar: fecha com o que a ElevenLabs tiver da conversa
  if (morta && duracao > 0) return { tipo: "ler_inteira" };
  if (c.status === "failed" || (c.status === "done" && duracao === 0) || morta) {
    return { tipo: "nao_completada", fim: fimNaoCompletada(agoraMs) };
  }
  // durou e terminou: o pós-chamada devia ter chegado até o fim mais a folga
  if (c.status === "done" && duracao > 0 && idade > duracao * 1000 + POS_CHAMADA_ATRASADO_MS) {
    return { tipo: "ler_inteira" };
  }
  return null;
}

export type ResultadoPresas = { conferidas: number; fechadas: number } | "nenhuma" | "falhou";

/** Quantas ligações presas o worker olha por chamada (no banco). */
export const MAX_CANDIDATAS = 200;
/** Páginas da lista de conversas da ElevenLabs por agente (100 por página). */
export const MAX_PAGINAS = 3;

type LinhaPresa = {
  id: string;
  id_externo: string;
  /** O canal, a linha e o id vêm da mesma consulta (P2-1 da revisão da integração). */
  canal: CanalLigacao;
  linha_id: string | null;
  iniciada_em: string;
  agente_id: string | null;
};

/** O motivo da ligação de saída que a ElevenLabs nunca confirmou (spec da saída; Opus, PR #24). */
export const MOTIVO_SAIDA_NAO_CONFIRMADA = "saida_nao_confirmada";
/** A folga depois da duração máxima do agente (a mesma do ligacao_teto, base 0031). */
const FOLGA_TETO_MS = 2 * 60 * 1000;
type ItemDaLista = { conversation_id?: string; status?: string; call_duration_secs?: number };

/**
 * Confere e fecha as ligações presas. Uma ida à lista de conversas de cada agente traz o estado de
 * todas de uma vez; a que não aparece nela é consultada sozinha, sorteada, até
 * MAX_CONSULTAS_POR_CHAMADA (as mesmas mais antigas sempre deixariam as outras de fora). Nunca
 * lança.
 */
export async function fecharLigacoesPresas(
  opcoes: {
    /** Prazo absoluto (ms) da chamada do worker: nenhuma consulta começa sem caber nele. */
    fimEm?: number;
    agoraMs?: number;
    fetch?: typeof fetch;
    embaralhar?: <T>(xs: T[]) => T[];
    /**
     * O destino do toque do worker que confere (na edge, o da edge: nucleo/worker.server.ts). Sem
     * ele, o do site, sem origem, como sempre.
     */
    destino?: DestinoDoToque;
    /**
     * As portas da telefonia (spec, seção 9.6). Ausente = as de produção, que sem
     * o adaptador são null: as presas seguem exatamente como hoje, sem nenhuma leitura nova.
     */
    telefone?: PortasTelefone | null;
  } = {},
): Promise<ResultadoPresas> {
  const agoraMs = opcoes.agoraMs ?? Date.now();
  const fimEm = opcoes.fimEm ?? Number.POSITIVE_INFINITY;
  const buscar = opcoes.fetch ?? fetch;
  const embaralhar = opcoes.embaralhar ?? embaralharAoAcaso;
  const cabe = () => Date.now() + PRAZO_CONSULTA_MS <= fimEm;
  const cabeFechar = () =>
    Date.now() + RESERVA_FECHAR_MS <= fimEm && fechadas < MAX_FECHADAS_POR_CHAMADA;
  let fechadas = 0;
  let concluidas = 0;
  // a ligação concluída solta a rodada que esperava por ela (a rodada depois da ligação): o toque
  // com renovar, porque a conversa armada desde o começo da ligação parece item preso
  const tocarSeConcluiu = async () => {
    if (concluidas === 0) return;
    const toque = opcoes.destino
      ? tocarMotor(opcoes.destino, { renovar: true })
      : acordarMotor(null, { renovar: true });
    await toque.catch(() => undefined);
  };
  try {
    const { data, error } = await supabaseAdmin
      .from("ligacoes")
      .select("id, id_externo, canal, linha_id, iniciada_em, agente_id")
      .eq("status", "em_andamento")
      .lt("iniciada_em", new Date(agoraMs - PRESA_DEPOIS_MS).toISOString())
      .order("iniciada_em", { ascending: true })
      .limit(MAX_CANDIDATAS);
    if (error) return "falhou";
    // desvio 124 do PR 2: só a lista prova que não há presa. A resposta sem representação, ou com
    // um canal fora do enum, lança aqui: a passada é inconclusiva ("falhou", no catch), sem nenhuma
    // gravação, nem a nova tentativa dos avisos
    const todas = colecao("ligacoes_presas", data).filter((l): l is LinhaPresa =>
      Boolean(l.id_externo),
    );
    for (const l of todas) umValor("ligacoes_presas", l.canal, CANAIS_LIGACAO);
    // o aviso de falha que não gravou na primeira vez, mesmo sem nenhuma ligação presa agora
    await repetirAvisos(agoraMs);
    if (todas.length === 0) return "nenhuma";
    // as ligações por telefone entre as presas (seção 9.6): fecham pela telefone_pos_concluir (Y5),
    // sem o aviso de falha nem o rearme do WhatsApp. O canal, a linha e o id vêm da mesma consulta
    // que achou as presas (P2-1 da revisão da integração): nenhuma leitura a mais, e a passada das
    // do WhatsApp não depende da porta. Sem as portas, nenhuma (as presas seguem como hoje)
    const tel = await portasOuProducao(opcoes.telefone);
    const doTelefone = new Map<string, { id: string; linhaId: string | null }>(
      tel
        ? todas
            .filter((l) => l.canal === "telefone")
            .map((l) => [l.id_externo, { id: l.id, linhaId: l.linha_id }])
        : [],
    );
    // P1-15: as de telefone cujo fechamento voltou id_divergente (a confirmação gravou o id real
    // antes da trava): relidas pelo uuid e fechadas pela conversa lida com o id real, nesta passada
    const divergentes: { id: string; idUsado: string }[] = [];
    // o fechamento sem a conversa (não completada): o telefone pela telefone_pos_concluir (Y5), sem
    // oposição nem texto depois; o WhatsApp pela ligacao_encerrar de sempre. O telefone vai com a
    // linha dela (nula no legado, AA2; e a linha apagada no meio de um pós, P1-13) e pelo id; a
    // reserva nunca confirmada, pelo uuid e pelo provisório esperado juntos (P1-15). id_divergente
    // vai para a releitura; o resto que a RPC não grava (sumiu, mudou de linha) é definitivo: só log
    const fecharSem = async (
      idExterno: string,
      fim: FimDaLigacao,
    ): Promise<{ ligacaoId: string; conversaId: string } | null | "id_divergente"> => {
      const t = tel ? doTelefone.get(idExterno) : undefined;
      if (!tel || !t) return await encerrarLigacao(idExterno, fim);
      const r = await tel.banco.posConcluir({
        linhaId: t.linhaId,
        ligacaoId: idExterno.startsWith("saida-") ? t.id : null,
        idExterno,
        fim,
        naoLigar: false,
        textoDepois: false,
        conexaoId: null,
      });
      if (r === "id_divergente") {
        divergentes.push({ id: t.id, idUsado: idExterno });
        return r;
      }
      if (typeof r === "string") console.error("ligacao_presa", `telefone_${r}`);
      return null;
    };
    // a ligação de saída que a ElevenLabs nunca confirmou: o id dela lá não se sabe, então não há
    // o que consultar; passado o teto mais longo (30 min + 2, não o do agente, que é editável e pode
    // estar menor aqui que lá; Sol, PR #26), a chamada já acabou de todo jeito, e ela fecha como
    // não completada (um pós-chamada que chegue depois confirma pela nina_ligacao e conclui)
    const provisorias = todas.filter((l) => l.id_externo.startsWith("saida-"));
    if (provisorias.length > 0) {
      const teto = DURACAO_MAX_AGENTE_S * 1000 + FOLGA_TETO_MS;
      for (const l of provisorias) {
        if (!cabeFechar()) break;
        if (agoraMs - Date.parse(l.iniciada_em) <= teto) continue;
        const r = await fecharSem(l.id_externo, {
          ...fimNaoCompletada(agoraMs),
          motivoFim: MOTIVO_SAIDA_NAO_CONFIRMADA,
        });
        if (r !== "id_divergente") fechadas++;
      }
    }
    const linhas = todas.filter((l) => !l.id_externo.startsWith("saida-"));
    if (linhas.length === 0 && divergentes.length === 0) {
      return { conferidas: provisorias.length, fechadas };
    }
    const k = await lerChaveIA("voz");
    const chave = k && k.provedor === "elevenlabs" && k.chave.trim() ? k.chave : null;
    if (!chave && linhas.length > 0) return "falhou";
    // P1-15: a releitura e a consulta pelo id real (sem a chave, a ligação fica aberta e a passada
    // seguinte a vê pelo id real). As que não cabem no prazo também ficam para a seguinte
    const fecharDivergentes = async () => {
      while (tel && divergentes.length > 0 && cabeFechar() && cabe()) {
        const d = divergentes.shift()!;
        const relida = await relerDivergente(tel, d.id, d.idUsado);
        if (typeof relida === "string") continue;
        const r = await fecharPresaDeTelefone(tel, relida, chave, agoraMs, buscar, "presas", true);
        if (r !== "aberta") fechadas++;
        if (r === "concluida") concluidas++;
      }
    };
    await fecharDivergentes();
    if (linhas.length === 0 || !chave) {
      await tocarSeConcluiu();
      return { conferidas: provisorias.length, fechadas };
    }
    const desdeS = Math.floor(Date.parse(linhas[0]!.iniciada_em) / 1000) - 60;
    const lista = await estadosNaLista(chave, await agentesDaVoz(tel), desdeS, buscar, cabe);
    // as que a lista mostrou primeiro (decidem sem consulta, ou com a consulta que lê a conversa
    // inteira): as antigas que nunca se resolvem não tomam a vez delas
    linhas.sort((a, b) => Number(lista.has(b.id_externo)) - Number(lista.has(a.id_externo)));
    const sozinhas = new Set(
      embaralhar(linhas.filter((l) => !lista.has(l.id_externo)))
        .slice(0, MAX_CONSULTAS_POR_CHAMADA)
        .map((l) => l.id_externo),
    );
    let consultas = 0;
    for (const l of linhas) {
      if (!cabeFechar()) break;
      let c = lista.get(l.id_externo) ?? null;
      let inteira: Record<string, unknown> | null = null;
      if (!c) {
        if (!sozinhas.has(l.id_externo) || !cabe()) continue;
        consultas++;
        const lida = await consultarInteira(l.id_externo, chave, buscar);
        // a consulta gastou o prazo: as gravações ficam para a próxima chamada
        if (!cabeFechar()) break;
        if (!lida.ok) {
          // a ElevenLabs não acha mais a conversa (o agente foi apagado, ou ela sumiu): passada a
          // duração máxima mais a folga, fecha como não completada, sem aviso (já é tarde; o
          // motivo próprio a tira da nova tentativa de aviso)
          if (lida.status === 404 && agoraMs - Date.parse(l.iniciada_em) > INICIADA_MORTA_MS) {
            const r = await fecharSem(l.id_externo, {
              ...fimNaoCompletada(agoraMs),
              motivoFim: MOTIVO_NAO_ENCONTRADA,
            });
            if (r !== "id_divergente") fechadas++;
          } else console.error("ligacao_presa", "consulta_falhou");
          continue;
        }
        inteira = lida.dados;
        c = inteira as ConversaEleven;
      }
      const decisao = decidirPresa(c, agoraMs, l.iniciada_em);
      if (!decisao) continue;
      if (decisao.tipo === "nao_completada") {
        const gravada = await fecharSem(l.id_externo, decisao.fim);
        if (gravada === "id_divergente") continue;
        fechadas++;
        // a que não completou vira mensagem no chat, se ainda servir (o banco decide). O aviso de
        // falha não vale para o telefone (seção 9.6)
        if (
          gravada &&
          !doTelefone.has(l.id_externo) &&
          (await avisarFalhaDaLigacao(gravada.ligacaoId, gravada.conversaId)) === "erro"
        )
          console.error("ligacao_presa", "aviso_falhou");
        continue;
      }
      // durou e o pós-chamada não veio: a conversa inteira, como o pós-chamada a traria
      if (!inteira) {
        if (consultas >= MAX_CONSULTAS_POR_CHAMADA || !cabe()) continue;
        consultas++;
        const lida = await consultarInteira(l.id_externo, chave, buscar);
        if (!lida.ok) {
          console.error("ligacao_presa", "consulta_falhou");
          continue;
        }
        inteira = lida.dados;
        // a consulta gastou o prazo: as gravações ficam para a próxima chamada
        if (!cabeFechar()) break;
      }
      // a ligação por telefone fecha como o pós dela (Y5, seção 9.6): a equipe e a
      // telefone_pos_concluir, com a oposição da análise lida da conversa inteira e, na concluída, o
      // pedido da textoDepoisAlcanca (o prazo conta do fim real da chamada); sem o rearme. Se a
      // equipe ou a RPC falham, a ligação continua presa e a próxima passada repete
      if (tel && doTelefone.has(l.id_externo)) {
        const lig = await tel.banco.lerLigacaoPorIdExterno(l.id_externo);
        if (!lig) continue;
        const fim = fimDaTranscricao({}, inteira, agoraMs);
        try {
          const r = await concluirPos(tel, lig, fim, inteira, agoraMs, "presas");
          if (r === "id_divergente") {
            divergentes.push({ id: lig.id, idUsado: lig.idExterno });
            continue;
          }
          fechadas++;
          if (typeof r === "string") console.error("ligacao_presa", `telefone_${r}`);
          else if (fim.status === "concluida") concluidas++;
        } catch {
          console.error("ligacao_presa", "telefone_falhou");
        }
        continue;
      }
      // a passagem para a equipe antes do fechamento: se ela falhar, a ligação continua presa e a
      // próxima chamada repete as duas (o banco passa uma vez só por ligação)
      if (pediuEquipe(inteira["transcript"])) {
        const lig = await acharLigacao(l.id_externo);
        if (lig) await passarLigacaoParaEquipe(lig.id);
      }
      const fim = fimDaTranscricao({}, inteira, agoraMs);
      const fechada = await encerrarLigacao(l.id_externo, fim);
      fechadas++;
      if (fechada && fim.status === "concluida") {
        if ((await rearmarDepoisDaLigacao(fechada.ligacaoId)) === "erro") {
          console.error("ligacao_presa", "rearme_falhou");
        }
        concluidas++;
      }
    }
    // as que divergiram nesta volta (o caminho só pelo id, P1-15)
    await fecharDivergentes();
    await tocarSeConcluiu();
    return { conferidas: linhas.length, fechadas };
  } catch (erro) {
    console.error("ligacao_presa", erro instanceof Error ? erro.message.slice(0, 60) : "erro");
    return "falhou";
  }
}

/** Como terminou uma presa da linha: fechada (sem texto), concluida (pelo pós) ou ainda aberta. */
type FimDaPresaDaLinha = "fechada" | "concluida" | "aberta";

/**
 * AA2 (revisão 6 da spec): as presas só desta linha, que a desativação chama quando a
 * telefone_linha_desativar devolve ligacao_presa. Fecha, com a linha ainda existindo e pela
 * telefone_pos_concluir, cada ligação de telefone da linha em andamento há o teto fixo (32 min) ou
 * mais, com as três saídas da passada do worker (AB4): o estado que a ElevenLabs conhece fecha pela
 * conversa lida (a equipe e a análise, ou não completada pelo que ela diz); a ausência definitiva
 * (404 passada a sessão) fecha não completada, como nao_encontrada; a falha passageira (tempo, rede,
 * 401, 5xx) e a conversa ainda viva lá não fecham, e a ligação fica aberta (também sem a chave). A
 * reserva nunca confirmada fecha pelo uuid e pelo provisório esperado, como saida_nao_confirmada
 * (P1-15: se a confirmação gravou o id real antes, a ligação é relida e fechada pela conversa com
 * esse id). Em todas, sem texto depois (AB4: fora da nina-worker, a decisão é sempre false). true =
 * nenhuma presa ficou aberta (a desativação tenta de novo; o banco decide). Nunca lança.
 */
export async function fecharPresasDaLinha(
  tel: PortasTelefone,
  linhaId: string,
  chave: string | null,
  opcoes: { agoraMs?: number; fetch?: typeof fetch } = {},
): Promise<boolean> {
  const agoraMs = opcoes.agoraMs ?? Date.now();
  const buscar = opcoes.fetch ?? fetch;
  let lidas: LigacaoTelefone[];
  try {
    lidas = await tel.banco.ligacoesEmAndamentoDaLinha(linhaId);
  } catch {
    console.error("ligacao_presa", "linha_leitura_falhou");
    return false;
  }
  let abertas = 0;
  let concluidas = 0;
  for (const lig of lidas) {
    // dentro do teto, a ligação pode estar viva: a desativação espera (em_andamento)
    if (agoraMs - Date.parse(lig.iniciadaEm) < TETO_DESATIVAR_MS) {
      abertas++;
      continue;
    }
    try {
      const r = await fecharPresaDeTelefone(tel, lig, chave, agoraMs, buscar, "desativar");
      if (r === "aberta") abertas++;
      if (r === "concluida") concluidas++;
    } catch {
      console.error("ligacao_presa", "telefone_falhou");
      abertas++;
    }
  }
  // a concluída solta a rodada que esperava por ela (como a passada do worker)
  if (concluidas > 0) await tel.nina.acordar(null).catch(() => undefined);
  return abertas === 0;
}

/**
 * P1-15: a ligação de telefone cujo fechamento voltou id_divergente, relida pelo uuid. A que ganhou
 * outro id real e segue em andamento (a confirmação chegou antes da trava) volta para ser fechada
 * pela conversa lida com esse id. A que já fechou ou sumiu não tem o que fechar ("fechada"); sem id
 * novo, fica para a próxima vez ("aberta"). Lança se o banco falhar.
 */
async function relerDivergente(
  tel: PortasTelefone,
  ligacaoId: string,
  idUsado: string,
): Promise<LigacaoTelefone | "fechada" | "aberta"> {
  const relida = await tel.banco.lerLigacao(ligacaoId);
  if (!relida || relida.canal !== "telefone" || relida.status !== "em_andamento") return "fechada";
  if (relida.idExterno === idUsado || relida.idExterno.startsWith("saida-")) {
    console.error("ligacao_presa", "telefone_id_divergente");
    return "aberta";
  }
  return relida;
}

/**
 * Uma presa de telefone pela conversa da ElevenLabs: a da linha (fecharPresasDaLinha, origem
 * "desativar") e a relida depois de id_divergente na passada do worker (origem "presas"). Com
 * id_divergente, relê a ligação uma vez e fecha pelo id real (P1-15). Lança se o banco falhar.
 */
async function fecharPresaDeTelefone(
  tel: PortasTelefone,
  lig: LigacaoTelefone,
  chave: string | null,
  agoraMs: number,
  buscar: typeof fetch,
  origem: OrigemDoPos,
  relida = false,
): Promise<FimDaPresaDaLinha> {
  /** id_divergente: a releitura (uma vez só) e o fechamento pelo id real. */
  const divergiu = async (): Promise<FimDaPresaDaLinha> => {
    if (relida) {
      console.error("ligacao_presa", "telefone_id_divergente");
      return "aberta";
    }
    const nova = await relerDivergente(tel, lig.id, lig.idExterno);
    if (typeof nova === "string") return nova;
    // a desativação só fecha as desta linha (a relida que mudou de linha não é mais dela)
    if (origem === "desativar" && nova.linhaId !== lig.linhaId) return "fechada";
    return fecharPresaDeTelefone(tel, nova, chave, agoraMs, buscar, origem, true);
  };
  const semConversa = async (fim: FimDaLigacao): Promise<FimDaPresaDaLinha> => {
    const r = await tel.banco.posConcluir({
      ...identidadeDoPos(lig),
      fim,
      naoLigar: false,
      textoDepois: false,
      conexaoId: null,
    });
    if (r === "id_divergente") return divergiu();
    // a que sumiu ou mudou de linha não é mais desta linha: o banco confere de novo
    if (typeof r === "string") console.error("ligacao_presa", `telefone_${r}`);
    return "fechada";
  };
  // a saída que a ElevenLabs nunca confirmou: o id lá não se sabe, e o teto já passou
  if (lig.idExterno.startsWith("saida-")) {
    return semConversa({ ...fimNaoCompletada(agoraMs), motivoFim: MOTIVO_SAIDA_NAO_CONFIRMADA });
  }
  if (!chave) return "aberta";
  const lida = await consultarInteira(lig.idExterno, chave, buscar);
  if (!lida.ok) {
    if (lida.status === 404 && agoraMs - Date.parse(lig.iniciadaEm) > INICIADA_MORTA_MS) {
      return semConversa({ ...fimNaoCompletada(agoraMs), motivoFim: MOTIVO_NAO_ENCONTRADA });
    }
    console.error("ligacao_presa", "consulta_falhou");
    return "aberta";
  }
  const decisao = decidirPresa(lida.dados as ConversaEleven, agoraMs, lig.iniciadaEm);
  if (!decisao) return "aberta";
  if (decisao.tipo === "nao_completada") return semConversa(decisao.fim);
  const fim = fimDaTranscricao({}, lida.dados, agoraMs);
  const r = await concluirPos(tel, lig, fim, lida.dados, agoraMs, origem);
  if (r === "id_divergente") return divergiu();
  if (typeof r === "string") {
    console.error("ligacao_presa", `telefone_${r}`);
    return "fechada";
  }
  return fim.status === "concluida" ? "concluida" : "fechada";
}

/** Quanto tempo depois do fim o aviso de falha que não gravou ainda é tentado de novo. */
export const REPETIR_AVISO_MS = 15 * 60 * 1000;
/** O motivo da ligação fechada porque a ElevenLabs não a acha mais: nunca recebe aviso. */
export const MOTIVO_NAO_ENCONTRADA = "nao_encontrada";

/**
 * As ligações de entrada que fecharam como não completadas há pouco, sem o aviso no chat: tenta de
 * novo (o banco avisa uma vez só por ligação e decide se ainda serve). Nunca lança.
 */
async function repetirAvisos(agoraMs: number): Promise<void> {
  try {
    const { data, error } = await supabaseAdmin
      .from("ligacoes")
      .select("id, conversa_id, iniciada_em")
      .eq("status", "nao_completada")
      .eq("direcao", "entrada")
      // todas as falhas, menos a ligação sumida (404), que fecha sem aviso
      .or(`motivo_fim.is.null,motivo_fim.neq.${MOTIVO_NAO_ENCONTRADA}`)
      .is("aviso_falha_em", null)
      .gte("encerrada_em", new Date(agoraMs - REPETIR_AVISO_MS).toISOString())
      .limit(10);
    if (error) return;
    // desvio 124 do PR 2: só a lista vazia é "nada a avisar"; a sem representação lança e fica
    // para a próxima passada, com o diagnóstico no log
    const recentes = colecao("ligacoes_avisos", data);
    if (recentes.length === 0) return;
    // a conversa que já recebeu um aviso perto desta ligação não recebe outro (a trava de 10 min
    // do banco conta de agora: na nova tentativa, ela viraria só um atraso)
    const ids = [...new Set(recentes.map((l) => l.conversa_id).filter((x): x is string => !!x))];
    const { data: avisadas, error: e2 } = await supabaseAdmin
      .from("ligacoes")
      .select("conversa_id, aviso_falha_em")
      .in("conversa_id", ids)
      .not("aviso_falha_em", "is", null);
    if (e2) return;
    // os avisos anteriores sem representação: nenhum aviso nesta passada (sem a lista, o aviso
    // repetido pareceria o primeiro)
    const anteriores = colecao("ligacoes_avisos", avisadas);
    for (const l of recentes) {
      if (!l.conversa_id) continue;
      const inicio = Date.parse(l.iniciada_em);
      const perto = anteriores.some(
        (a) =>
          a.conversa_id === l.conversa_id &&
          Date.parse(a.aviso_falha_em ?? "") >= inicio - 10 * 60 * 1000,
      );
      if (!perto) await avisarFalhaDaLigacao(l.id, l.conversa_id);
    }
  } catch (erro) {
    // fica para a próxima chamada
    console.error("ligacao_presa", erro instanceof Error ? erro.message.slice(0, 60) : "avisos");
  }
}

/** Uma cópia da lista em ordem sorteada (Fisher-Yates). */
function embaralharAoAcaso<T>(xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * Os ids dos agentes de voz na ElevenLabs (as linhas de ligacao_agentes). Com a telefonia, também
 * os gêmeos da linha (linha_id_externo, seção 9.6): a lista de conversas cobre as ligações por
 * telefone. Falha = nenhum (ou só os de hoje, se só os gêmeos falharem).
 */
async function agentesDaVoz(tel: PortasTelefone | null = null): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from("ligacao_agentes")
    .select("id_externo")
    .not("id_externo", "is", null);
  if (error) return [];
  // desvio 124 do PR 2, a lista auxiliar com o recuo previsto: sem ela, nenhum agente, e as presas
  // que a lista de conversas não mostra são consultadas uma a uma (o sorteio até
  // MAX_CONSULTAS_POR_CHAMADA); nenhuma fecha por estar fora da lista, e nenhuma de outro canal
  const ids = (data ?? []).map((a) => a.id_externo).filter((x): x is string => !!x);
  if (!tel) return ids;
  try {
    const gemeos = (await tel.banco.listarGemeos())
      .map((g) => g.linhaIdExterno)
      .filter((x): x is string => !!x && !ids.includes(x));
    return [...ids, ...gemeos];
  } catch {
    return ids;
  }
}

/** O estado das conversas recentes de cada agente, pela lista da ElevenLabs. Falha = o que leu. */
async function estadosNaLista(
  chave: string,
  agentes: string[],
  desdeS: number,
  buscar: typeof fetch,
  cabe: () => boolean,
): Promise<Map<string, ConversaEleven>> {
  const mapa = new Map<string, ConversaEleven>();
  for (const agente of agentes) {
    let cursor: string | null = null;
    for (let p = 0; p < MAX_PAGINAS; p++) {
      if (!cabe()) return mapa;
      const url =
        `${ELEVENLABS_API}/v1/convai/conversations?agent_id=${encodeURIComponent(agente)}` +
        `&page_size=100&call_start_after_unix=${desdeS}` +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
      try {
        const r = await buscar(url, {
          headers: { "xi-api-key": chave },
          redirect: "manual",
          signal: AbortSignal.timeout(PRAZO_CONSULTA_MS),
        });
        // o 3xx (ou a resposta opaca do redirecionamento) não é ok: falha passageira (P2-18)
        if (!r.ok) break;
        const d = (await r.json()) as {
          conversations?: ItemDaLista[];
          has_more?: boolean;
          next_cursor?: string | null;
        };
        for (const c of d.conversations ?? []) {
          if (c.conversation_id)
            mapa.set(c.conversation_id, {
              ...(c.status ? { status: c.status } : {}),
              metadata: { call_duration_secs: c.call_duration_secs ?? 0 },
            });
        }
        if (!d.has_more || !d.next_cursor) break;
        cursor = d.next_cursor;
      } catch {
        break;
      }
    }
  }
  return mapa;
}

type Consulta = { ok: true; dados: Record<string, unknown> } | { ok: false; status: number };

/** A conversa inteira (GET /v1/convai/conversations/{id}), no formato do pós-chamada. */
async function consultarInteira(
  id: string,
  chave: string,
  buscar: typeof fetch,
): Promise<Consulta> {
  try {
    const r = await buscar(`${ELEVENLABS_API}/v1/convai/conversations/${encodeURIComponent(id)}`, {
      headers: { "xi-api-key": chave },
      redirect: "manual",
      signal: AbortSignal.timeout(PRAZO_CONSULTA_MS),
    });
    // o redirecionamento não é seguido (levaria a chave a outro endereço, P2-18): o 3xx, ou a
    // resposta opaca de status 0, não é ok e nunca é o 404 definitivo: falha passageira
    if (!r.ok) return { ok: false, status: r.status };
    const d: unknown = await r.json();
    return d && typeof d === "object" && !Array.isArray(d)
      ? { ok: true, dados: d as Record<string, unknown> }
      : { ok: false, status: 0 };
  } catch {
    return { ok: false, status: 0 };
  }
}
