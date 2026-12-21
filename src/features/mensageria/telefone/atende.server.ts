// A reconciliação de quem atende (spec, seção 9.9, com o U5 da revisão 3 e o W3
// da revisão 4). O banco é a fonte da verdade (T30): a telefone_atender grava quem atende e liga
// atendePendente; esta função leva os números ao agente do banco e só desliga atendePendente depois
// de um GET que confirma.
//
// Uma por vez: só quem tem a vez (parametros.reconciliando = { ate, dono }, 2 min, sem renovar) faz
// PATCH ou cria gêmeo. Antes de cada mutação, ela confere de novo que ainda tem a vez, o estado da
// linha e se o tempo que resta (o menor entre o fim da vez e o de quem chama) cabe no prazo do
// pedido (W3); se não cabe, para e fica pendente. Só o dono limpa a vez, e só ao confirmar: numa
// falha ou num PATCH sem resposta clara, ela vence sozinha, e a reconciliação seguinte, que só
// começa depois, confere pelo GET.
//
// Canais (P2-2 da revisão 1 do PR 2): o número da linha (com a linha ativa, ou no fim da ativação
// dela) e o tronco da Meta (as ligações pelo WhatsApp ativas). Esta é a entrada única: ela descobre
// os canais vivos (PortaNina.canalMeta) no instante da vez e de novo antes de cada mutação, tenta
// todos (a falha de um não impede o outro), grava o estado de cada um em parametros.canais e só
// desliga atendePendente quando todos os vivos confirmam. Sem a linha (o fim de uma desmontagem),
// só o tronco da Meta, sem a vez, como o Atender de hoje.
//
// AB1 (revisão 7) e AC2 (revisão 8): cada passada começa pelo GET de cada canal vivo, em paralelo,
// com 5 s cada e só se couber. O GET classifica o canal: confirmado (já no agente do escolhido, sem
// PATCH), divergente (leu outro agente) ou desconhecido (a leitura falhou ou não coube). Os PATCHes
// vão, um por vez e enquanto o prazo couber, primeiro aos divergentes e depois aos desconhecidos; na
// mesma classe, o tronco da Meta e depois o número da linha (seção 9.9, passo 5). O que não coube
// fica com o erro sem_tempo, o progresso dos outros é gravado, e a passada seguinte recomeça pelo
// GET. A pendência só termina com todos os canais vivos confirmados na mesma passada, para a mesma
// escolha (quem atende e os ids dele e da linha em cada canal, relidos antes de gravar).
//
// P2-16: um prazo absoluto só (o menor entre o fim da vez e o de quem chama) vale da primeira leitura
// à última gravação. Nenhum pedido à ElevenLabs começa sem caber nele: o GET (5 s), o PATCH e o POST
// do gêmeo (30 s, com a folga do GET e da gravação depois). Assim, o trabalho que passou do prazo de
// quem chama (o worker que parou de esperar) não faz mutação.
import { apontarNumero, lerNumero } from "@/features/servidor/telefone-elevenlabs";

import { carimbo, gemeosDaLinha, mesmaIdentidade } from "./gravada";
import { msgLinha } from "./mensagens";
import {
  agora,
  criarGemeoNaLinha,
  fimDaVez,
  http,
  iso,
  novoDono,
  PRAZO_PATCH_MS,
  resolverAntesDeCriar,
  tomarVez,
  vezDe,
  vezOcupada,
} from "./operacoes.server";
import type { AgenteDaTela, GemeoLido, PortasTelefone } from "./portas";
import {
  CANAL_DA_MUTACAO,
  ERROS_ATENDE_QUE_CONTINUAM,
  MUTACAO_EM_CURSO_MS,
  RESERVA_REGISTRO_MS,
  type CanaisAtende,
  type CanalAtende,
  type EstadoCanalAtende,
  type FalhaLinha,
  type IdentidadeConfirmada,
  type LinhaGravada,
  type LinhaLida,
  type MutacaoEmCurso,
  type RecursoMutacao,
  RENOVAR_MUTACAO_MS,
  TETO_CRIACAO_MS,
  TETO_PATCH_ATIVACAO_MS,
} from "./tipos";

/** O que um pedido precisa de tempo, além do prazo dele: o GET (5 s) e a gravação depois. */
const FOLGA_MS = 10 * 1000;
/** O prazo para criar um gêmeo (o POST), dentro da vez. */
const PRAZO_CRIAR_MS = PRAZO_PATCH_MS;
/**
 * O prazo de cada GET de um número (seção 9.9, passo 4): o das consultas das presas
 * (PRAZO_CONSULTA_MS, presas.server.ts). Ele só começa se couber no que resta (P2-16).
 */
export const PRAZO_GET_MS = 5 * 1000;
const VOLTAS = 3;
/** AC2: a ordem dos PATCHes na mesma classe (seção 9.9, passo 5): o tronco da Meta, depois o número. */
const ORDEM_DOS_CANAIS: readonly CanalAtende[] = ["whatsapp", "telefone"];

/**
 * As falhas de um pedido que passam sozinhas (o canal continua, pendência 5 do PR 3): o provedor fora,
 * o tempo esgotado, a leitura ou a gravação que falhou, a vez perdida no meio. As outras (a chave, o
 * crédito, o prompt grande, a voz, o endereço) pedem ação.
 */
const FALHAS_PASSAGEIRAS: ReadonlySet<FalhaLinha["erro"]> = new Set<FalhaLinha["erro"]>([
  "provedor_fora",
  "tempo_esgotado",
  "erro_ao_ler",
  "erro_ao_gravar",
  "ativacao_interrompida",
  "em_andamento",
]);

export type OpcoesReconciliar = {
  chave: string;
  /**
   * P3-47: o Tentar de novo da linha ativa procura pela marca a intenção de criação que ficou na
   * linha (AI3 e AJ1, a mesma recuperação da criação), com a vez e o prazo desta reconciliação, antes
   * da primeira volta. O desfecho inconclusivo deixa a intenção, e a linha segue ativa.
   */
  resolverIntencao?: boolean;
  /** O tempo que resta a quem chama (o worker passa o que sobra da passada, W3). */
  restaMs?: number;
  /**
   * P2-30: o fim absoluto de quem chama (em ms do relógio das portas), em vez de `restaMs`: não
   * depende do instante em que a reconciliação começa (uma leitura demorada antes dela não ganha
   * prazo novo). Com os dois, vale o menor.
   */
  fimMs?: number;
  /**
   * A própria ativação da linha (seção 9.1, passo 4.7): aponta o número com a linha em "ativando", e
   * a confirmação leva a linha a "ativa", com ativadaEm, na mesma gravação.
   */
  ativacao?: boolean;
  /**
   * AF2 (revisão 11 da spec): na ativação, a conferência das funções da edge na hora, logo antes da
   * gravação que leva a linha a "ativa". false = uma função velha: nada é gravado como ativa, a vez
   * é solta e a reconciliação devolve funcoes_velhas (quem ativa desfaz, como numa falha).
   */
  antesDeAtivar?: () => Promise<boolean>;
  /**
   * AG2 e AI2: só na ativação, as versões das duas funções na última guarda de cada mudança fora do
   * app (a criação do gêmeo e cada PATCH), em paralelo com a releitura. false = uma velha: o pedido
   * não sai, e a reconciliação devolve funcoes_velhas. Na ativação, os tetos são os da tabela do
   * caminho obrigatório (TETO_CRIACAO_MS e TETO_PATCH_ATIVACAO_MS), e `restaMs` já desconta a
   * reserva do registro e a gravação da transição: a transição só começa dentro dele (AH2).
   */
  versoes?: () => Promise<boolean>;
  /** AH2: na ativação, o limite absoluto do registro de um id aceito (o prazo dela e a reserva). */
  registrarAteMs?: number;
  /**
   * v2.3 (1ª revisão do Sol no código): a linha que quem chama tinha na mão (o Tentar de novo e o
   * Conferir do cartão). Se a linha atual é outra, ou não há linha, nada é feito: linha_mudou (ou
   * sem_linha) sem canal, antes da vez.
   */
  linhaId?: string;
};

export type MotivoNaoConfirmou =
  | "em_andamento"
  | "sem_linha"
  | "sem_tempo"
  | "perdeu_a_vez"
  | "linha_mudou"
  | "sem_agente"
  | "nao_confirmou"
  | "incerto"
  | "erro_ao_gravar"
  | "funcoes_velhas"
  // AF1: a confirmação valeu, mas o marcador de mutação em curso segura a baixa (continua)
  | "mudanca_em_curso"
  // AI3: uma intenção de criação sem desfecho segura a criação do gêmeo (continua)
  | "criacao_incerta"
  // AK4: a escolha mudou depois da leitura da volta: nenhum pedido novo para o agente de antes; a
  // releitura do passo 5 pede outra volta (nunca fica gravado nos canais)
  | "escolha_mudou";

export type FimDaReconciliacao =
  | {
      ok: true;
      agenteId: string;
      gemeoId: string | null;
      /** A linha gravada; null no modo só da Meta (sem a linha). */
      linha: LinhaLida | null;
      /** O estado de cada canal tentado nesta reconciliação (P2-2). */
      canais: CanaisAtende;
    }
  | {
      ok: false;
      motivo: MotivoNaoConfirmou;
      canal: CanalAtende | null;
      falha?: FalhaLinha;
      /**
       * Pendência 5 do PR 3: a falha passa sozinha enquanto atendePendente estiver ligado (a passada
       * seguinte refaz); false = pede ação ("Tentar de novo").
       */
      continua: boolean;
      canais: CanaisAtende;
    };

/** AC2: o que o GET de um canal disse sobre ele. */
type Leitura = "confirmado" | "divergente" | "desconhecido";

/** O número da linha conta como canal: ativa, ou em "ativando" na própria ativação. */
function telefoneConta(l: LinhaLida, ativacao: boolean): boolean {
  return l.situacao === "ativa" || (ativacao && l.situacao === "ativando");
}

/**
 * As falhas que param a reconciliação inteira (as outras são de um canal só). O sem_tempo de um
 * canal (AB1) não está aqui: ele para os PATCHes, mas grava o progresso dos outros antes.
 */
function paraTudo(motivo: MotivoNaoConfirmou, canal: CanalAtende | null): boolean {
  return (
    motivo === "sem_linha" ||
    motivo === "perdeu_a_vez" ||
    motivo === "erro_ao_gravar" ||
    motivo === "sem_agente" ||
    // o número da linha que deixou de valer (a desativação): para, como antes; o tronco da Meta que
    // sumiu só sai da conta, e a releitura no fim percebe
    (motivo === "linha_mudou" && canal === "telefone")
  );
}

/** Pendência 5 do PR 3: o padrão de `continua` para cada motivo (o nao_confirmou diz o seu). */
function continuaPorPadrao(motivo: MotivoNaoConfirmou): boolean {
  return (ERROS_ATENDE_QUE_CONTINUAM as readonly string[]).includes(motivo);
}

type Falha = Extract<FimDaReconciliacao, { ok: false }>;

export async function reconciliarAtende(
  p: PortasTelefone,
  opcoes: OpcoesReconciliar,
): Promise<FimDaReconciliacao> {
  const ativacao = opcoes.ativacao === true;
  /** AI2: os tetos dos pedidos (na ativação, os da tabela do caminho obrigatório). */
  const tetoCriar = ativacao ? TETO_CRIACAO_MS : PRAZO_CRIAR_MS;
  const tetoPatch = ativacao ? TETO_PATCH_ATIVACAO_MS : PRAZO_PATCH_MS;
  const inicio = agora(p);
  /** O fim de quem chama (no worker, o fim da passada, W3). */
  const fimDeQuemChama = Math.min(
    opcoes.restaMs === undefined ? Infinity : inicio + opcoes.restaMs,
    opcoes.fimMs ?? Infinity,
  );
  /** O estado de cada canal tentado (P2-2), devolvido e gravado. */
  const canais: CanaisAtende = {};
  const falhou = (
    motivo: MotivoNaoConfirmou,
    canal: CanalAtende | null = null,
    falha?: FalhaLinha,
    continua: boolean = continuaPorPadrao(motivo),
  ): Falha => ({
    ok: false,
    motivo,
    canal,
    ...(falha ? { falha } : {}),
    continua,
    canais: { ...canais },
  });
  const marcar = (
    canal: CanalAtende,
    agenteId: string,
    erro: MotivoNaoConfirmou | null,
    continua: boolean = erro ? continuaPorPadrao(erro) : false,
  ) => {
    const e: EstadoCanalAtende = {
      estado: erro ? "erro" : "confirmado",
      agenteId,
      erro,
      continua: erro ? continua : false,
      em: iso(agora(p)),
    };
    canais[canal] = e;
  };

  if (fimDeQuemChama - inicio < tetoPatch + FOLGA_MS) return falhou("sem_tempo");

  // 1. toma a vez (com atendePendente ligado), com trava pela revisão. Sem a linha, só a Meta
  let linha: Awaited<ReturnType<typeof tomarVez>>;
  const dono = novoDono();
  try {
    const lida = await p.banco.lerLinha();
    if (opcoes.linhaId !== undefined && !lida) return falhou("sem_linha");
    // 3ª revisão do Sol no código: a mesma linha fora de ativa também, antes de olhar a vez (com o
    // dono da desmontagem já nela, a tomada diria ocupada)
    if (
      opcoes.linhaId !== undefined &&
      lida &&
      (lida.id !== opcoes.linhaId || lida.situacao !== "ativa")
    )
      return falhou("linha_mudou");
    if (!lida) {
      const ateMs = opcoes.registrarAteMs ?? fimDeQuemChama + RESERVA_REGISTRO_MS;
      return await soMeta(p, opcoes.chave, fimDeQuemChama, ateMs, falhou, marcar, canais);
    }
    // P2-30: a tomada (e cada CAS dela) só com o primeiro PATCH ainda cabendo no prazo de quem chama
    linha = await tomarVez(
      p,
      lida,
      dono,
      (g) => ({ ...g, atendePendente: true }),
      // 2ª revisão do Sol no código: com a linha do cartão, só a linha ainda ativa (a mesma linha que
      // entrou em desativando no meio do clique devolve linha_mudou, sem a vez)
      opcoes.linhaId !== undefined
        ? { pode: (l) => l.situacao === "ativa", antesDaVez: true }
        : undefined,
      fimDeQuemChama - tetoPatch - FOLGA_MS,
    );
  } catch {
    return falhou("erro_ao_gravar");
  }
  if (linha === "sem_tempo") return falhou("sem_tempo");
  if (linha === "erro") return falhou("erro_ao_gravar");
  if (linha === "sem_linha") return falhou("sem_linha");
  if (linha === "ocupada") return falhou("em_andamento");
  // só com a linha do cartão (a finalidade acima) a tomada devolve linha_mudou
  if (linha === "linha_mudou") return falhou("linha_mudou");
  const linhaId = linha.id;
  /** O número da linha valia como canal quando a vez foi tomada (a desativação no meio para tudo). */
  const telefoneNaVez = telefoneConta(linha, ativacao);
  /**
   * P2-16: o prazo absoluto da passada inteira, o menor entre o fim da vez e o fim de quem chama.
   * Nenhum pedido à ElevenLabs começa sem caber nele.
   */
  const limite = Math.min(fimDaVez(linha.parametros), fimDeQuemChama);
  const cabe = (precisaMs: number) => limite - agora(p) >= precisaMs;
  /**
   * P2-27: o prazo de registrar o que já foi aceito (o estado dos canais), maior que o de admitir
   * trabalho novo (`limite`): na ativação, o limite absoluto dela; fora, o limite mais a reserva do
   * registro. Depois dele, nenhuma escrita.
   */
  const limiteRegistro = opcoes.registrarAteMs ?? limite + RESERVA_REGISTRO_MS;
  if (opcoes.resolverIntencao && linha.parametros.criando) {
    const r = await resolverAntesDeCriar(p, opcoes.chave, linhaId, dono, limite).catch(
      () => "erro" as const,
    );
    if (r === "erro") console.error("linha_atende_intencao", "erro");
  }

  /**
   * Antes de cada mutação (W3 e P2-2): ainda tem a vez, a linha ainda deixa, o canal ainda vive e o
   * tempo cabe.
   */
  const conferir = async (
    precisaMs: number,
    canal: CanalAtende,
    troncoId: string | undefined,
    alvoId: string,
  ): Promise<{ ok: true; linha: LinhaLida } | Falha> => {
    // P2-24: as leituras lentas primeiro (AG2: as versões, só na ativação; o tronco da Meta);
    // depois a linha (a posse) e, por último, quem atende (AK4): nenhuma leitura fica velha
    // esperando outra terminar, e a escolha gravada no meio da guarda é vista
    const [metaAgora, emDia] = await Promise.all([
      canal === "whatsapp" ? p.nina.canalMeta() : null,
      opcoes.versoes ? opcoes.versoes().catch(() => false) : true,
    ]);
    if (!emDia) return falhou("funcoes_velhas", canal, undefined, false);
    const l = await p.banco.lerLinhaPorId(linhaId);
    if (!l) return falhou("sem_linha", canal);
    const agentesAgora = await p.nina.listarAgentes();
    if (!vezDe(l.parametros, dono, agora(p))) return falhou("perdeu_a_vez", canal);
    if (canal === "telefone" && !telefoneConta(l, ativacao)) return falhou("linha_mudou", canal);
    if (canal === "whatsapp" && metaAgora?.troncoId !== troncoId) {
      return falhou("linha_mudou", canal);
    }
    if (agentesAgora.find((a) => a.atende)?.id !== alvoId) return falhou("escolha_mudou", canal);
    if (!cabe(precisaMs + FOLGA_MS)) return falhou("sem_tempo", canal);
    return { ok: true, linha: l };
  };

  /** AB1 e AC2: o GET de um número, com 5 s, e só se couber no prazo (P2-16). */
  const ler = async (numeroId: string, agenteEleven: string): Promise<Leitura> => {
    if (!cabe(PRAZO_GET_MS)) return "desconhecido";
    const lido = await lerNumero(opcoes.chave, numeroId, http(p, PRAZO_GET_MS));
    if (!lido.ok) return "desconhecido";
    return lido.numero.agenteId === agenteEleven ? "confirmado" : "divergente";
  };

  /** Aponta um número para o agente e confirma pelo GET. */
  const apontarEConfirmar = async (
    canal: CanalAtende,
    numeroId: string,
    agenteEleven: string,
    alvoId: string,
  ): Promise<{ ok: true } | Falha> => {
    const c = await conferir(tetoPatch, canal, canal === "whatsapp" ? numeroId : undefined, alvoId);
    if (!c.ok) return c;
    const f = await apontarNumero(opcoes.chave, numeroId, agenteEleven, http(p, tetoPatch));
    // sem resposta clara, o PATCH pode chegar depois do GET: para este canal aqui, e a vez, que não
    // é limpa, só vence depois do prazo dele (W3); a reconciliação seguinte confere de novo
    if (f) return falhou("incerto", canal, f);
    // o GET da confirmação também só começa se couber (a folga do PATCH o reserva)
    if (!cabe(PRAZO_GET_MS)) return falhou("sem_tempo", canal);
    const lido = await lerNumero(opcoes.chave, numeroId, http(p, PRAZO_GET_MS));
    if (!lido.ok || lido.numero.agenteId !== agenteEleven) {
      // o número que sumiu da conta pede ação; a leitura que falhou e o agente que outro PATCH
      // deixou (W3) passam sozinhos
      const ausente = "ausente" in lido;
      return falhou(
        "nao_confirmou",
        canal,
        ausente ? msgLinha.provedorFora() : undefined,
        !ausente,
      );
    }
    return { ok: true };
  };

  /** O número da linha: o gêmeo de quem atende (cria se falta, com a vez) e o PATCH. */
  const noTelefone = async (
    numeroDaLinha: string,
    alvo: AgenteDaTela,
    gemeoLido: (GemeoLido & { alheio?: string }) | null,
  ): Promise<{ ok: true; gemeoId: string } | Falha> => {
    let gemeoId = gemeoLido?.linhaIdExterno ?? null;
    if (!gemeoId) {
      // AI2: na ativação, a criação reserva o PATCH e o GET que vêm depois dela (fora dela, o PATCH
      // que não couber fica para a passada seguinte, P2-16)
      const depois = ativacao ? tetoPatch + FOLGA_MS : 0;
      const c = await conferir(
        tetoCriar + (ativacao ? tetoPatch : 0),
        "telefone",
        undefined,
        alvo.id,
      );
      if (!c.ok) return c;
      const criado = await criarGemeoNaLinha(
        p,
        opcoes.chave,
        c.linha,
        alvo,
        ["ativa", ...(ativacao ? (["ativando"] as const) : [])],
        dono,
        // P2-16: o POST, depois das leituras do contexto, só começa se couber no prazo absoluto;
        // P2-17: a revisão do gêmeo lida antes dos dados; AI2: o teto, os pedidos que faltam e,
        // na ativação, as versões na última guarda
        {
          limiteMs: limite,
          tetoMs: tetoCriar,
          depoisMs: depois,
          revisao: gemeoLido?.atualizadoEm ?? null,
          ...(opcoes.versoes ? { versoes: opcoes.versoes } : {}),
          registrarAteMs: limiteRegistro,
          conferirEscolha: true,
          colunaAtual: gemeoLido?.alheio ?? null,
        },
      );
      if (criado === "sem_tempo") return falhou("sem_tempo", "telefone");
      if (criado === "escolha_mudou") return falhou("escolha_mudou", "telefone");
      if (criado === "criacao_incerta") return falhou("criacao_incerta", "telefone");
      if (criado === "funcoes_velhas") {
        return falhou("funcoes_velhas", "telefone", undefined, false);
      }
      if (!criado.ok) {
        return falhou("nao_confirmou", "telefone", criado, FALHAS_PASSAGEIRAS.has(criado.erro));
      }
      gemeoId = criado.gemeoId;
    }
    const r = await apontarEConfirmar("telefone", numeroDaLinha, gemeoId, alvo.id);
    return r.ok ? { ok: true, gemeoId } : r;
  };

  /** O tronco da Meta: o agente da Meta de quem atende, o PATCH (só se não confirmado) e o espelho. */
  const naMeta = async (
    troncoId: string,
    conexaoId: string,
    agenteEleven: string,
    confirmado: boolean,
    alvoId: string,
  ): Promise<{ ok: true } | Falha> => {
    if (!confirmado) {
      const r = await apontarEConfirmar("whatsapp", troncoId, agenteEleven, alvoId);
      if (!r.ok) return r;
    }
    // P2-27: o espelho é escrita: só até o prazo do registro
    if (agora(p) > limiteRegistro) return falhou("sem_tempo", "whatsapp");
    // AE1: o espelho é do tronco que o GET leu. O tronco que mudou desde a leitura é linha_mudou (a
    // releitura do passo 5 pede outra volta, que confere o novo); a trava disputada passa sozinha
    if (!(await p.nina.espelharMeta(conexaoId, troncoId, agenteEleven))) {
      if ((await p.nina.canalMeta())?.troncoId !== troncoId)
        return falhou("linha_mudou", "whatsapp");
      return falhou("nao_confirmou", "whatsapp", undefined, true);
    }
    return { ok: true };
  };

  try {
    for (let volta = 0; volta < VOLTAS; volta += 1) {
      for (const k of Object.keys(canais) as CanalAtende[]) delete canais[k];
      // 2. a escolha: quem atende no banco, a linha, o tronco da Meta e os gêmeos, em paralelo (P2-16)
      const [agentes, lida, meta, gemeosLidos] = await Promise.all([
        p.nina.listarAgentes(),
        p.banco.lerLinhaPorId(linhaId),
        p.nina.canalMeta(),
        p.banco.listarGemeos(),
      ]);
      const alvo = agentes.find((a) => a.atende);
      if (!alvo) return falhou("sem_agente");
      if (!lida) return falhou("sem_linha");
      // P2-25: só vale o gêmeo que esta linha criou
      const gemeos = gemeosDaLinha(lida.parametros, gemeosLidos);
      let l0: LinhaLida = lida;
      const comTelefone = telefoneConta(l0, ativacao);
      // o número que deixou de valer desde a vez (a desativação no meio): para, como no paraTudo
      if (telefoneNaVez && !comTelefone) return falhou("linha_mudou", "telefone");
      // AI1: a divergência que esta leitura descobre na linha ativa é reaberta por ela mesma, antes de
      // confirmar, com a vez mantida, e a baixa usa o carimbo novo: uma leitura de outro (a tela)
      // durante a confirmação acha a mesma divergência já observada e não grava nada. A reconciliação
      // nunca invalida a própria vez
      const idLida = identidadeDe({
        linha: l0,
        comTelefone,
        meta,
        alvo,
        gemeoId: gemeoDe(gemeos, alvo),
      });
      if (l0.situacao === "ativa" && divergenciaNova(l0.parametros, idLida)) {
        if (!vezDe(l0.parametros, dono, agora(p))) return falhou("perdeu_a_vez");
        // P2-27: a reabertura é escrita: só até o prazo do registro
        if (agora(p) > limiteRegistro) return falhou("sem_tempo");
        const g = reaberta(l0.parametros, idLida, agora(p));
        if (!(await p.banco.gravarLinha(linhaId, g, l0.parametros.atualizadaEm))) continue;
        l0 = { ...l0, parametros: g };
      }
      const numeroDaLinha = comTelefone ? l0.idExterno : null;
      const gemeoLido = comTelefone ? (gemeos.find((x) => x.agenteId === alvo.id) ?? null) : null;
      const gemeoLidoId = gemeoLido?.linhaIdExterno ?? null;
      let gemeoId: string | null = null;
      /** A primeira falha de canal (as outras ficam em `canais`). */
      let primeira: Falha | null = null;

      // 3. AB1 e AC2: o GET de cada canal vivo, em paralelo, antes de qualquer PATCH. O canal sem
      // o gêmeo de quem atende é divergente sem leitura
      const [lidoTelefone, lidoMeta] = await Promise.all([
        numeroDaLinha && gemeoLidoId ? ler(numeroDaLinha, gemeoLidoId) : null,
        meta && alvo.idExterno ? ler(meta.troncoId, alvo.idExterno) : null,
      ]);
      const classe: Partial<Record<CanalAtende, Leitura>> = {};
      if (comTelefone) {
        if (!numeroDaLinha) {
          marcar("telefone", alvo.id, "nao_confirmou", false);
          primeira = falhou("nao_confirmou", "telefone", undefined, false);
        } else if (!gemeoLidoId) {
          classe.telefone = "divergente";
        } else {
          classe.telefone = lidoTelefone ?? "desconhecido";
          if (classe.telefone === "confirmado") {
            gemeoId = gemeoLidoId;
            marcar("telefone", alvo.id, null);
          }
        }
      }
      if (meta) {
        if (!alvo.idExterno) {
          // o escolhido sem o agente da Meta: o Atualizar todos o cria (pede ação)
          marcar("whatsapp", alvo.id, "nao_confirmou", false);
          primeira ??= falhou("nao_confirmou", "whatsapp", undefined, false);
        } else {
          classe.whatsapp = lidoMeta ?? "desconhecido";
          if (classe.whatsapp === "confirmado") {
            // já no escolhido: só o espelho
            const r = await naMeta(meta.troncoId, meta.conexaoId, alvo.idExterno, true, alvo.id);
            if (r.ok) marcar("whatsapp", alvo.id, null);
            // o tronco mudou desde o GET (AE1): sem marca, e a releitura do passo 5 pede outra volta
            else if (r.motivo !== "linha_mudou") {
              marcar("whatsapp", alvo.id, r.motivo, r.continua);
              primeira ??= r;
            }
          }
        }
      }

      // 4. AC2: os divergentes e depois os desconhecidos; na mesma classe, o tronco da Meta e depois
      // o número da linha. Um por vez, cada um depois da reconferência, enquanto o prazo couber
      const fila = (["divergente", "desconhecido"] as const).flatMap((k) =>
        ORDEM_DOS_CANAIS.filter((canal) => classe[canal] === k),
      );
      for (let i = 0; i < fila.length; i += 1) {
        const canal = fila[i]!;
        let r: { ok: true } | Falha;
        if (canal === "telefone") {
          const t = await noTelefone(numeroDaLinha!, alvo, gemeoLido);
          if (t.ok) gemeoId = t.gemeoId;
          r = t.ok ? { ok: true } : t;
        } else {
          r = await naMeta(meta!.troncoId, meta!.conexaoId, alvo.idExterno!, false, alvo.id);
        }
        if (r.ok) {
          marcar(canal, alvo.id, null);
          continue;
        }
        if (r.motivo === "sem_tempo") {
          // AB1: o que não coube fica para a próxima passada, com o progresso dos outros gravado
          for (const resto of fila.slice(i)) marcar(resto, alvo.id, "sem_tempo");
          primeira ??= falhou("sem_tempo", canal);
          break;
        }
        if (paraTudo(r.motivo, canal)) return r;
        // AK4: a escolha mudou: este canal não aponta para o agente de antes, e a releitura do
        // passo 5 pede outra volta, com a escolha nova
        if (r.motivo === "escolha_mudou") continue;
        if (canal === "whatsapp" && r.motivo === "linha_mudou") continue;
        marcar(canal, alvo.id, r.motivo, r.continua);
        primeira ??= r;
      }

      // 5. relê a escolha inteira (P2-16): a linha (a vez, a situação e o id do número), quem atende
      // e os ids dele em cada canal (o agente da Meta e o gêmeo) e o tronco da Meta
      const [l, agentesDepois, metaDepois, gemeosRelidos] = await Promise.all([
        p.banco.lerLinhaPorId(linhaId),
        p.nina.listarAgentes(),
        p.nina.canalMeta(),
        comTelefone ? p.banco.listarGemeos() : null,
      ]);
      if (!l) return falhou("sem_linha");
      const gemeosDepois = gemeosRelidos ? gemeosDaLinha(l.parametros, gemeosRelidos) : null;
      if (!vezDe(l.parametros, dono, agora(p))) return falhou("perdeu_a_vez");
      const alvoDepois = agentesDepois.find((a) => a.atende);
      // AH1 e AI1: a identidade que esta volta confirma (a do início dela, com o gêmeo confirmado) e
      // a relida no fim (quem atende, o id do número, o tronco e os ids de quem atende em cada canal)
      // têm de ser a mesma, senão nada baixa
      const confirmada = identidadeDe({
        linha: l0,
        comTelefone,
        meta,
        alvo,
        gemeoId,
      });
      const relida = identidadeDe({
        linha: l,
        comTelefone: telefoneConta(l, ativacao),
        meta: metaDepois,
        alvo: alvoDepois,
        gemeoId: gemeoDe(gemeosDepois, alvoDepois),
      });
      const mudou = !mesmaIdentidade(confirmada, relida);

      if (primeira) {
        // um canal não confirmou: grava o estado de cada um (com a vez e a trava), sem desligar
        // atendePendente nem limpar a vez, e para. Nada de nova volta: um PATCH incerto não se
        // repete nesta vez (W3)
        await gravarCanais(
          p,
          linhaId,
          dono,
          limiteRegistro,
          canais,
          comTelefone && canais.telefone?.estado === "confirmado" ? gemeoId : null,
        );
        return { ...primeira, canais: { ...canais } };
      }
      if (mudou) continue;

      // 6. todos os canais vivos confirmaram para a mesma escolha. AE1: a baixa é presa ao carimbo
      // lido no início desta volta (depois da vez), não ao da releitura: a marca de uma mudança num
      // recurso (marcarMudancaNoAtende), mesmo antes da releitura, derruba a baixa, e a volta
      // seguinte confere o recurso novo. O gêmeo que esta volta criou também gravou na linha: a baixa
      // fica para a volta seguinte, que o confirma pelo GET.
      // AG1 (seção 9.9, passo 8): a baixa só com nenhuma entrada de mudança em curso que segure
      // esta vez (as que venceram antes de ela começar, no passo 1, não seguram), o carimbo ainda o
      // do início da volta (a trava abaixo) e a confirmação começada depois do último vencimento.
      // Com alguma que segura: só o estado dos canais, com o do recurso de cada uma como
      // mudanca_em_curso, e a vez solta; atendePendente e as entradas ficam
      const seguram = entradasQueSeguram([l0.parametros, l.parametros], inicio);
      if (seguram.length > 0) {
        for (const e of seguram) {
          marcar(CANAL_DA_MUTACAO[e.recurso], alvo.id, "mudanca_em_curso", true);
        }
        await gravarCanais(p, linhaId, dono, limiteRegistro, canais, null, { soltarVez: true });
        return falhou("mudanca_em_curso", CANAL_DA_MUTACAO[seguram[0]!.recurso], undefined, true);
      }
      const vaiAtivar = ativacao && l.situacao === "ativando";
      // AF2: as funções da edge na hora, logo antes da transição para "ativa"
      if (vaiAtivar && opcoes.antesDeAtivar && !(await opcoes.antesDeAtivar())) {
        await gravarCanais(p, linhaId, dono, limiteRegistro, canais, null, { soltarVez: true });
        return falhou("funcoes_velhas", null, undefined, false);
      }
      // AH2 e P2-27: a baixa (e a transição) só começa dentro do prazo (restaMs já reserva a
      // gravação dela e o registro); depois dele, atendePendente fica, e a linha em "ativando"
      // segue o abandono
      if (agora(p) > limite) {
        await gravarCanais(p, linhaId, dono, limiteRegistro, canais, null, { soltarVez: true });
        return falhou("sem_tempo", null, undefined, false);
      }
      // AG1: as entradas vencidas (todas, aqui) saem na mesma escrita da baixa. AH1 e AI1: a baixa
      // grava a identidade confirmada e apaga o observado
      const { mutacoesEmCurso: _vencidas, observado: _observado, ...semMarca } = l.parametros;
      const g: LinhaGravada = {
        ...semMarca,
        confirmado: confirmada,
        eleven: {
          ...l.parametros.eleven,
          agenteId: comTelefone ? gemeoId : l.parametros.eleven.agenteId,
        },
        canais: { ...l.parametros.canais, ...canais },
        atendePendente: false,
        reconciliando: null,
        ...(vaiAtivar ? { ativadaEm: iso(agora(p)) } : {}),
        atualizadaEm: carimbo(l.parametros.atualizadaEm, agora(p)),
      };
      const extras = vaiAtivar ? { situacao: "ativa" as const } : undefined;
      if (await p.banco.gravarLinha(linhaId, g, l0.parametros.atualizadaEm, extras)) {
        return {
          ok: true,
          agenteId: alvo.id,
          gemeoId,
          linha: { ...l, situacao: extras?.situacao ?? l.situacao, parametros: g },
          canais: { ...canais },
        };
      }
      // alguém gravou no meio (a telefone_atender, por exemplo): mais uma volta
    }
    return falhou("nao_confirmou", null, undefined, true);
  } catch {
    return falhou("erro_ao_gravar");
  }
}

/**
 * AH1 e AI6: a identidade dos recursos de quem atende, das leituras feitas: o id do número da linha
 * (só com o telefone valendo como canal), o do tronco da Meta e, com a chave no id de quem atende, o
 * id externo de cada canal aplicável que tem id (o gêmeo no telefone, o agente da Meta no WhatsApp).
 */
export function identidadeDe(d: {
  linha: LinhaLida;
  comTelefone: boolean;
  meta: { troncoId: string } | null;
  alvo: AgenteDaTela | undefined;
  /** O gêmeo de quem atende (o linha_id_externo dele), ou null. */
  gemeoId: string | null;
}): IdentidadeConfirmada {
  const agentes: IdentidadeConfirmada["agentes"] = {};
  if (d.alvo) {
    const gemeo = d.comTelefone ? d.gemeoId : null;
    agentes[d.alvo.id] = {
      ...(gemeo ? { telefone: gemeo } : {}),
      ...(d.meta && d.alvo.idExterno ? { whatsapp: d.alvo.idExterno } : {}),
    };
  }
  return {
    numeroId: d.comTelefone ? d.linha.idExterno : null,
    troncoId: d.meta?.troncoId ?? null,
    agentes,
  };
}

/** AH1: a identidade de agora da linha ativa, lida do banco (a conexão, os agentes e os gêmeos). */
async function identidadeAtual(p: PortasTelefone, linha: LinhaLida): Promise<IdentidadeConfirmada> {
  const [meta, agentes, gemeos] = await Promise.all([
    p.nina.canalMeta(),
    p.nina.listarAgentes(),
    p.banco.listarGemeos(),
  ]);
  const alvo = agentes.find((a) => a.atende);
  return identidadeDe({
    linha,
    comTelefone: true,
    meta,
    alvo,
    // a identidade do banco como está (um id alheio na coluna difere da confirmada e reabre)
    gemeoId: gemeoDe(gemeos, alvo),
  });
}

/** O gêmeo de um agente, pela lista lida (null sem o agente ou sem gêmeo). */
function gemeoDe(
  gemeos: readonly GemeoLido[] | null,
  alvo: AgenteDaTela | undefined,
): string | null {
  if (!alvo) return null;
  return gemeos?.find((x) => x.agenteId === alvo.id)?.linhaIdExterno ?? null;
}

/** AI1: a leitura precisa reabrir: a identidade difere do confirmado e é uma divergência nova. */
function divergenciaNova(g: LinhaGravada, atual: IdentidadeConfirmada): boolean {
  if (mesmaIdentidade(atual, g.confirmado)) return false;
  return !(g.atendePendente && mesmaIdentidade(atual, g.observado));
}

/** AI1: a gravação da reabertura: a pendência aberta, o observado e o carimbo novo (vez e mapa ficam). */
function reaberta(g: LinhaGravada, atual: IdentidadeConfirmada, agoraMs: number): LinhaGravada {
  return {
    ...g,
    atendePendente: true,
    observado: atual,
    atualizadaEm: carimbo(g.atualizadaEm, agoraMs),
  };
}

/** Quantas vezes a reabertura relê e compara de novo quando o carimbo muda. */
const TENTATIVAS_REABRIR = 3;

/**
 * AH1 e AI1 (seção 9.9, "A identidade confirmada e a pendência derivada"): toda leitura do estado da
 * linha pelo servidor (a tela, o Atender, o Ligar, o worker ao decidir, o pós-chamada) compara a
 * identidade de agora com o `confirmado`. Só a linha ativa. Não grava nada com a identidade igual ao
 * `confirmado`, nem com a pendência já aberta para a mesma identidade (`observado`). Nos outros
 * casos, reabre por CAS do carimbo: atendePendente, o `observado` igual à de agora e carimbo novo, sem
 * tocar na vez nem no mapa; com o carimbo mudado, relê e compara de novo. "reaberta" = gravou (quem
 * chama pode acordar o worker; a linha gravada vem junto). Nunca lança.
 */
export async function reabrirSeMudou(
  p: PortasTelefone,
  linha?: LinhaLida | null,
): Promise<
  | { r: "nada" | "igual" | "ja_aberta" | "falhou"; linha?: LinhaLida | null }
  | { r: "reaberta"; linha: LinhaLida }
> {
  try {
    let atual = linha === undefined ? await p.banco.lerLinha() : linha;
    for (let t = 0; t < TENTATIVAS_REABRIR; t += 1) {
      if (!atual || atual.situacao !== "ativa") return { r: "nada", linha: atual };
      const id = await identidadeAtual(p, atual);
      if (mesmaIdentidade(id, atual.parametros.confirmado)) return { r: "igual", linha: atual };
      if (!divergenciaNova(atual.parametros, id)) return { r: "ja_aberta", linha: atual };
      const g = reaberta(atual.parametros, id, agora(p));
      if (await p.banco.gravarLinha(atual.id, g, atual.parametros.atualizadaEm)) {
        return { r: "reaberta", linha: { ...atual, parametros: g } };
      }
      atual = await p.banco.lerLinhaPorId(atual.id);
    }
  } catch {
    console.error("linha_atende_reabrir", "falhou");
  }
  return { r: "falhou" };
}

/**
 * AG1: as entradas de mudança em curso destas leituras da linha (sem repetir a operação) que seguram
 * a baixa da vez que começou em `inicioVez`: as que ainda não tinham vencido quando ela começou. Assim,
 * a vez começada antes de um vencimento não dá a baixa, mesmo terminando depois dele, e só uma
 * confirmação inteira começada depois do último vencimento dá.
 */
function entradasQueSeguram(gs: LinhaGravada[], inicioVez: number): MutacaoEmCurso[] {
  const vistas = new Map<string, MutacaoEmCurso>();
  for (const g of gs) {
    for (const [opId, e] of Object.entries(g.mutacoesEmCurso ?? {})) {
      if (!vistas.has(opId) && inicioVez < Date.parse(e.venceEm)) vistas.set(opId, e);
    }
  }
  return [...vistas.values()];
}

/**
 * Grava o estado dos canais com a vez ainda deste dono (trava pela revisão; perdeu, relê). Com o
 * número confirmado, o espelho dele também. Nunca desliga atendePendente; só solta a vez com
 * `soltarVez` (AF2: a ativação parada antes de "ativa", sem PATCH no ar). Lança se o banco falhar.
 */
async function gravarCanais(
  p: PortasTelefone,
  linhaId: string,
  dono: string,
  ateMs: number,
  canais: CanaisAtende,
  gemeoConfirmado: string | null,
  opcoes: { soltarVez?: boolean } = {},
): Promise<void> {
  for (let t = 0; t < 3; t += 1) {
    // P2-27: cada releitura e cada CAS só dentro do prazo do registro
    if (agora(p) > ateMs) return;
    const l = await p.banco.lerLinhaPorId(linhaId);
    if (!l || !vezDe(l.parametros, dono, agora(p)) || agora(p) > ateMs) return;
    const g: LinhaGravada = {
      ...l.parametros,
      eleven: gemeoConfirmado
        ? { ...l.parametros.eleven, agenteId: gemeoConfirmado }
        : l.parametros.eleven,
      canais: { ...l.parametros.canais, ...canais },
      ...(opcoes.soltarVez ? { reconciliando: null } : {}),
      atualizadaEm: carimbo(l.parametros.atualizadaEm, agora(p)),
    };
    if (await p.banco.gravarLinha(linhaId, g, l.parametros.atualizadaEm)) return;
  }
}

/**
 * Sem a linha (P2-2, o fim de uma desmontagem): só o tronco da Meta, sem a vez, como o Atender de
 * hoje. Confere pelo GET primeiro e só faz PATCH se o tronco não está no escolhido; depois, o espelho.
 * P2-16: cada pedido só começa se couber no prazo de quem chama.
 */
async function soMeta(
  p: PortasTelefone,
  chave: string,
  fimDeQuemChama: number,
  registrarAte: number,
  falhou: (
    m: MotivoNaoConfirmou,
    c?: CanalAtende | null,
    f?: FalhaLinha,
    continua?: boolean,
  ) => Falha,
  marcar: (
    c: CanalAtende,
    agenteId: string,
    erro: MotivoNaoConfirmou | null,
    continua?: boolean,
  ) => void,
  canais: CanaisAtende,
): Promise<FimDaReconciliacao> {
  const [meta, agentes] = await Promise.all([p.nina.canalMeta(), p.nina.listarAgentes()]);
  if (!meta) return falhou("sem_linha");
  const alvo = agentes.find((a) => a.atende);
  if (!alvo) return falhou("sem_agente");
  const erro = (motivo: MotivoNaoConfirmou, f?: FalhaLinha, continua?: boolean) => {
    marcar("whatsapp", alvo.id, motivo, continua);
    return falhou(motivo, "whatsapp", f, continua);
  };
  if (!alvo.idExterno) return erro("nao_confirmou", undefined, false);
  const cabe = (ms: number) => fimDeQuemChama - agora(p) >= ms;
  const antes = cabe(PRAZO_GET_MS)
    ? await lerNumero(chave, meta.troncoId, http(p, PRAZO_GET_MS))
    : null;
  if (!antes?.ok || antes.numero.agenteId !== alvo.idExterno) {
    if (!cabe(PRAZO_PATCH_MS + FOLGA_MS)) return erro("sem_tempo");
    const f = await apontarNumero(chave, meta.troncoId, alvo.idExterno, http(p, PRAZO_PATCH_MS));
    if (f) return erro("incerto", f);
    if (!cabe(PRAZO_GET_MS)) return erro("sem_tempo");
    const lido = await lerNumero(chave, meta.troncoId, http(p, PRAZO_GET_MS));
    if (!lido.ok || lido.numero.agenteId !== alvo.idExterno) {
      const ausente = "ausente" in lido;
      return erro("nao_confirmou", ausente ? msgLinha.provedorFora() : undefined, !ausente);
    }
  }
  // P2-27: o espelho é escrita: só até o prazo do registro
  if (agora(p) > registrarAte) return erro("sem_tempo");
  if (!(await p.nina.espelharMeta(meta.conexaoId, meta.troncoId, alvo.idExterno))) {
    return erro("nao_confirmou", undefined, true);
  }
  marcar("whatsapp", alvo.id, null);
  return { ok: true, agenteId: alvo.id, gemeoId: null, linha: null, canais: { ...canais } };
}

/**
 * AG1: a operação que marcou uma mudança em curso: a linha marcada, o id da operação (a chave da
 * entrada dela em mutacoesEmCurso) e o recurso. Só ela renova e apaga a própria entrada.
 */
export type MarcaDeMutacao = { linhaId: string; opId: string; recurso: RecursoMutacao };

/** AG1: quantas vezes a escrita de uma entrada relê e tenta de novo quando o CAS perde. */
const TENTATIVAS_ENTRADA = 5;

/**
 * AG1: a escrita da marca com a entrada `opId` (nova ou renovada), por CAS do carimbo lido: liga
 * atendePendente, grava o carimbo novo e a entrada, com a validade inteira a partir dele, e mantém
 * as entradas das outras operações como lidas. false = a trava perdeu (quem chama relê).
 */
async function gravarEntrada(
  p: PortasTelefone,
  atual: LinhaLida,
  opId: string,
  recurso: RecursoMutacao,
): Promise<boolean> {
  const desde = carimbo(atual.parametros.atualizadaEm, agora(p));
  const entrada: MutacaoEmCurso = {
    recurso,
    desde,
    venceEm: new Date(Date.parse(desde) + MUTACAO_EM_CURSO_MS).toISOString(),
  };
  const g: LinhaGravada = {
    ...atual.parametros,
    atendePendente: true,
    mutacoesEmCurso: { ...(atual.parametros.mutacoesEmCurso ?? {}), [opId]: entrada },
    atualizadaEm: desde,
  };
  return p.banco.gravarLinha(atual.id, g, atual.parametros.atualizadaEm);
}

/**
 * AE1 (revisão 10 da spec) e AG1 (revisão 12): antes de mudar um recurso que compõe a confirmação
 * de quem atende fora da telefone_atender (o tronco da Meta, o número da linha, os gêmeos), liga
 * atendePendente com um carimbo novo, mesmo já ligado, e acrescenta a entrada desta operação em
 * `mutacoesEmCurso`, na mesma gravação, por CAS com releitura (nunca troca a entrada de outra). Assim,
 * a reconciliação que já estava no meio perde a trava na baixa, e a que começa depois aplica e
 * confirma, mas não dá a baixa enquanto alguma entrada vale. Antes de cada publicação externa, quem
 * marcou chama garantirMudancaNoAtende; depois de publicar, encerrarMutacaoNoAtende. "sem_linha" =
 * nada a marcar; "falhou" = não gravou (o banco falhou, ou a trava foi disputada demais): a mudança
 * não começa. Nunca lança.
 */
export async function marcarMudancaNoAtende(
  p: PortasTelefone,
  recurso: RecursoMutacao,
  ateMs = Infinity,
): Promise<MarcaDeMutacao | "sem_linha" | "falhou"> {
  const opId = novoDono();
  try {
    let atual = await p.banco.lerLinha();
    for (let t = 0; t < TENTATIVAS_ENTRADA; t += 1) {
      if (!atual) return "sem_linha";
      // P2-30: com o prazo de quem chama, nenhuma marca nova depois dele (depois de cada leitura)
      if (agora(p) > ateMs) return "falhou";
      if (await gravarEntrada(p, atual, opId, recurso)) {
        return { linhaId: atual.id, opId, recurso };
      }
      atual = await p.banco.lerLinhaPorId(atual.id);
    }
  } catch {
    // o banco falhou: quem chama não muda o recurso
  }
  return "falhou";
}

/**
 * AG1: antes de cada publicação externa da operação. Se a entrada dela sumiu (vencida e limpa por
 * uma baixa) ou vence em menos de RENOVAR_MUTACAO_MS, renova: a mesma escrita da marca, com carimbo
 * novo e a validade inteira. A linha que saiu não tem o que invalidar; se outra linha ocupou o lugar
 * (só existe uma), a entrada vai para ela, e a marca passa a apontá-la. true = pode publicar; false
 * = não renovou (o banco falhou): a operação não publica. Nunca lança.
 */
export async function garantirMudancaNoAtende(
  p: PortasTelefone,
  marca: MarcaDeMutacao,
  ateMs = Infinity,
): Promise<boolean> {
  try {
    let atual = await p.banco.lerLinha();
    for (let t = 0; t < TENTATIVAS_ENTRADA; t += 1) {
      if (!atual) return true;
      const e = atual.parametros.mutacoesEmCurso?.[marca.opId];
      if (atual.id === marca.linhaId && e && Date.parse(e.venceEm) - agora(p) >= RENOVAR_MUTACAO_MS)
        return true;
      // P2-30: a renovação é trabalho novo: depois do prazo de quem chama, não publica
      if (agora(p) > ateMs) return false;
      if (await gravarEntrada(p, atual, marca.opId, marca.recurso)) {
        marca.linhaId = atual.id;
        return true;
      }
      atual = await p.banco.lerLinha();
    }
  } catch {
    // o banco falhou: sem a invalidação renovada, nada é publicado
  }
  return false;
}

/**
 * AG1: o fim da mudança marcada, depois de publicá-la. Apaga só a entrada desta operação (pelo
 * `opId`), por CAS com releitura, e deixa atendePendente ligado e as entradas das outras como estão:
 * a passada seguinte confirma o recurso novo e dá a baixa quando nenhuma segurar. true = apagou, ou
 * não havia o que apagar (a linha saiu, ou a entrada já saiu numa baixa depois de vencer); false =
 * não gravou (a entrada vence sozinha). Nunca lança.
 */
export async function encerrarMutacaoNoAtende(
  p: PortasTelefone,
  marca: MarcaDeMutacao,
  ateMs = Infinity,
): Promise<boolean> {
  try {
    let atual = await p.banco.lerLinhaPorId(marca.linhaId);
    for (let t = 0; t < TENTATIVAS_ENTRADA; t += 1) {
      const todas = atual?.parametros.mutacoesEmCurso;
      if (!atual || !todas?.[marca.opId]) return true;
      // P2-30: o fim da marca só até o prazo do registro; depois, a entrada vence sozinha
      if (agora(p) > ateMs) return false;
      const { [marca.opId]: _minha, ...outras } = todas;
      const { mutacoesEmCurso: _antes, ...resto } = atual.parametros;
      const g: LinhaGravada = {
        ...resto,
        ...(Object.keys(outras).length > 0 ? { mutacoesEmCurso: outras } : {}),
        atendePendente: true,
        atualizadaEm: carimbo(atual.parametros.atualizadaEm, agora(p)),
      };
      if (await p.banco.gravarLinha(atual.id, g, atual.parametros.atualizadaEm)) return true;
      atual = await p.banco.lerLinhaPorId(marca.linhaId);
    }
  } catch {
    // o banco falhou: a entrada vence sozinha
  }
  return false;
}

/**
 * Liga atendePendente com a trava pela revisão (Y6), para o worker reconciliar quem atende. Só
 * acrescenta: com ele já ligado, nada a fazer. true = gravou agora (quem chama acorda o worker).
 * Nunca lança (a falha vai ao log; a próxima entrada pelo agente errado pede de novo).
 */
export async function pedirReconciliacao(p: PortasTelefone, linha: LinhaLida): Promise<boolean> {
  try {
    let atual: LinhaLida | null = linha;
    for (let t = 0; t < 3 && atual; t += 1) {
      if (atual.parametros.atendePendente) return false;
      const g = {
        ...atual.parametros,
        atendePendente: true,
        atualizadaEm: carimbo(atual.parametros.atualizadaEm, agora(p)),
      };
      if (await p.banco.gravarLinha(atual.id, g, atual.parametros.atualizadaEm)) return true;
      atual = await p.banco.lerLinhaPorId(atual.id);
    }
  } catch {
    console.error("linha_atende_divergente", "falhou");
  }
  return false;
}

/**
 * AA4 (revisão 6 da spec): o início de uma ligação pelo WhatsApp (o tronco da Meta). Só com uma
 * linha de telefone gravada, ativa ou em com_pendencias (as situações em que o worker reconcilia):
 * o agente que atendeu pelo tronco diferente do que o banco manda atender (o escolhido no Atender)
 * liga atendePendente, e true diz a quem chama que acorde o worker depois da gravação. Sem a linha,
 * só ela é lida, e sem as portas (a produção sem o adaptador), nada: o fluxo de hoje não muda.
 * Nunca lança.
 */
export async function divergenciaNoTronco(
  agenteEleven: string,
  portas?: PortasTelefone | null,
): Promise<boolean> {
  try {
    const { portasOuProducao } = await import("./padrao.server");
    const p = await portasOuProducao(portas);
    if (!p) return false;
    const linha = await p.banco.lerLinha();
    if (!linha || (linha.situacao !== "ativa" && linha.situacao !== "com_pendencias")) {
      return false;
    }
    if (linha.parametros.atendePendente) return false;
    const escolhido = (await p.nina.listarAgentes()).find((a) => a.atende);
    if (!escolhido?.idExterno || escolhido.idExterno === agenteEleven) return false;
    return await pedirReconciliacao(p, linha);
  } catch {
    console.error("meta_atende_divergente", "falhou");
    return false;
  }
}

/**
 * A reconciliação no worker (seção 9.6, U5, W3 e P2-2): com atendePendente ligado e a vez livre, roda
 * a reconciliarAtende (todos os canais vivos: o número da linha ativa e o tronco da Meta) ao lado das
 * presas, com o prazo da passada do worker (`limiteMs`, absoluto, em Date.now()), não o das presas.
 * Roda com a linha ativa, ou em com_pendencias com o tronco da Meta vivo (só ele conta), nunca no
 * meio de uma ativação ou desmontagem. Sem as portas (a fábrica de produção sem o adaptador), nada é lido.
 * Nunca lança.
 */
export async function reconciliarNoWorker(o: {
  limiteMs: number;
  portas?: PortasTelefone | null;
}): Promise<"nada" | "ok" | "sem_chave" | "falhou" | MotivoNaoConfirmou> {
  try {
    const { portasOuProducao } = await import("./padrao.server");
    const p = await portasOuProducao(o.portas);
    if (!p) return "nada";
    let linha = await p.banco.lerLinha();
    // AH1 e AI1: a linha ativa sem a pendência ligada, mas com a identidade diferente da confirmada,
    // reabre aqui (uma vez por identidade) e segue para a reconciliação
    if (linha?.situacao === "ativa" && !linha.parametros.atendePendente) {
      const r = await reabrirSeMudou(p, linha);
      if (r.r !== "reaberta") return "nada";
      linha = r.linha;
    }
    if (!linha || !linha.parametros.atendePendente) return "nada";
    // em com_pendencias, o número não conta: só vale com o tronco da Meta vivo
    if (linha.situacao !== "ativa" && linha.situacao !== "com_pendencias") return "nada";
    if (linha.situacao === "com_pendencias" && !(await p.nina.canalMeta())) return "nada";
    if (vezOcupada(linha.parametros, agora(p))) return "em_andamento";
    const chave = await p.nina.chaveDaVoz();
    if (!chave) return "sem_chave";
    const r = await reconciliarAtende(p, { chave, restaMs: o.limiteMs - Date.now() });
    return r.ok ? "ok" : r.motivo;
  } catch {
    console.error("linha_atende_worker", "falhou");
    return "falhou";
  }
}
