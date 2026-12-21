// O que a ativação, a desativação, o "Tentar de novo" e a reconciliação de quem atende fazem sobre a
// linha (spec, seções 9.1, 9.2 e 9.9): a gravação com trava pela revisão, a
// limpeza do que a linha criou na ordem da D17, os gêmeos e o estado que o cartão mostra. Tudo pelas
// portas (portas.ts) e pelo cliente da ElevenLabs (servidor/telefone-elevenlabs.ts).
import {
  apagarRecursoLinha,
  campoDaMarca,
  criarGemeo,
  desvioZadarma,
  montarConfigGemeo,
  nomeDaCriacao,
  novaMarca,
  ORDEM_APAGAR_LINHA,
  procurarPelaMarca,
  type DadosGemeo,
} from "@/features/servidor/telefone-elevenlabs";
import type { OpcoesValidacao } from "@/features/servidor/http";

import { ATIVACAO_ABANDONADA_MS, type LimitesLigacoes } from "../ligacoes/tipos";

import { urlsDaLinha } from "./endereco";
import {
  ativacaoAbandonada,
  carimbo,
  comCriado,
  comGemeo,
  criadosNaOrdem,
  gemeosCriados,
  passoDaAtivacao,
  pendenciasDosCriados,
  podeDesistir,
  podeDesistirDaCriacao,
} from "./gravada";
import { msgLinha, textoManualDaLinha } from "./mensagens";
import { formatarNumero } from "./numero";
import type { AgenteDaTela, ExtrasDaLinha, PortasTelefone } from "./portas";
import {
  AUSENCIA_DEFINITIVA_MS,
  DESISTIR_IMPORTACAO_MS,
  DONO_DESMONTAGEM,
  PREPARO_MAX_MS,
  RESERVA_REGISTRO_MS,
  TETO_DELETE_MS,
  TETO_GET_MS,
  VERSAO_AGENTE_TELEFONE,
  type AvisoDeCriacao,
  type CriadoNaLinha,
  type CriandoNaLinha,
  type RecursoCriando,
  type SobraPossivel,
  type EstadoLinha,
  type FalhaLinha,
  type LinhaGravada,
  type LinhaLida,
  type LinhaNaTela,
  type PendenciaLinha,
} from "./tipos";

/** A vez da reconciliação de quem atende (seção 9.9): 2 min. */
export const VEZ_MS = 2 * 60 * 1000;
/** O prazo de cada PATCH de quem atende (seção 9.9, passo 3), menor que a vez. */
export const PRAZO_PATCH_MS = 30 * 1000;

export function agora(p: PortasTelefone): number {
  return p.agoraMs ? p.agoraMs() : Date.now();
}

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** As opções dos pedidos à ElevenLabs, com outro prazo quando pedido. */
export function http(p: PortasTelefone, prazoMs?: number): OpcoesValidacao | undefined {
  if (prazoMs === undefined) return p.http;
  const base = p.http ?? {};
  return { ...base, prazoMs: Math.min(prazoMs, base.prazoMs ?? prazoMs) };
}

/** A vez de quem atende está com alguém, dentro do prazo. */
export function vezOcupada(g: LinhaGravada, agoraMs: number): boolean {
  if (!g.reconciliando) return false;
  const ate = Date.parse(g.reconciliando.ate);
  return Number.isFinite(ate) && ate > agoraMs;
}

/**
 * A desativação parada (v2.3, teste real de 09/12/2026): a linha em `desativando`, sem ninguém
 * desmontando (a vez livre) e sem gravação há mais de ATIVACAO_ABANDONADA_MS. O Desativar grava
 * `desativando` pela RPC e só depois toma a vez e apaga; se o pedido morre no meio (a rede que caiu
 * no teste) ou a vez vence na limpeza, ninguém retoma. Como a ativação abandonada (D20), ela aparece
 * como com_pendencias, com o "Tentar de novo", que retoma a limpeza com a vez.
 */
export function desativacaoParada(
  linha: Pick<LinhaLida, "situacao" | "parametros">,
  agoraMs: number,
): boolean {
  if (linha.situacao !== "desativando" || vezOcupada(linha.parametros, agoraMs)) return false;
  const em = Date.parse(linha.parametros.atualizadaEm);
  return !Number.isFinite(em) || agoraMs - em > ATIVACAO_ABANDONADA_MS;
}

/**
 * A desativação parada decidida com a linha relida (1ª revisão do Sol no código): quem chama leu a
 * linha antes de outros awaits, e outra desmontagem pode ter tomado a vez no meio. Só relê quando a
 * linha em mãos já parece parada; a releitura que falha (ou outra linha) não declara parada.
 * Devolve a linha relida, se parada (3ª revisão: o estado sai dela), ou null.
 */
export async function desativacaoParadaRelida(
  p: PortasTelefone,
  linha: LinhaLida,
): Promise<LinhaLida | null> {
  if (!desativacaoParada(linha, agora(p))) return null;
  const relida = await p.banco.lerLinhaPorId(linha.id).catch(() => null);
  return relida && desativacaoParada(relida, agora(p)) ? relida : null;
}

/** A vez ainda é deste dono: o mesmo id e o prazo no futuro (seção 9.9, a reconferência). */
export function vezDe(g: LinhaGravada, dono: string, agoraMs: number): boolean {
  return g.reconciliando?.dono === dono && vezOcupada(g, agoraMs);
}

/** O fim da vez em ms (0 sem vez). */
export function fimDaVez(g: LinhaGravada): number {
  const ate = g.reconciliando ? Date.parse(g.reconciliando.ate) : NaN;
  return Number.isFinite(ate) ? ate : 0;
}

/** A folga de cada pedido dentro da vez, além do prazo dele (a gravação da resposta). */
export const FOLGA_VEZ_MS = 10 * 1000;

/** Um dono de desmontagem: o prefixo DONO_DESMONTAGEM e um id sorteado (P2-3: token único). */
export function novoDonoDesmontagem(): string {
  return `${DONO_DESMONTAGEM}:${crypto.randomUUID()}`;
}

/**
 * A vez de quem vai fazer um pedido: a linha e o dono. AI6: no desfazer da ativação, `limiteMs` é o
 * prazo dela (PRAZO_ATIVACAO_MS desde o começo): cada DELETE só sai com o teto dele e a
 * RESERVA_REGISTRO_MS cabendo, sem conferir as versões.
 */
export type VezDoPedido = { linhaId: string; dono: string; limiteMs?: number };

/**
 * A reconferência imediatamente antes de cada POST, PATCH ou DELETE (P2-3, W3): relê a linha e
 * confere que a vez ainda é deste dono, que a situação deixa e que o prazo do pedido, com a folga,
 * cabe no que resta da vez e, com `limiteMs` (P2-16, o prazo absoluto de quem chama, como o do
 * worker), também no que resta dele. A linha relida, ou o motivo de parar. Vez vencida não começa
 * pedido.
 */
export async function vezAinda(
  p: PortasTelefone,
  vez: VezDoPedido,
  precisaMs: number,
  situacoes?: readonly LinhaLida["situacao"][],
  limiteMs: number = Infinity,
): Promise<LinhaLida | "sem_linha" | "perdeu_a_vez" | "linha_mudou" | "sem_tempo" | "erro"> {
  let l: LinhaLida | null;
  try {
    l = await p.banco.lerLinhaPorId(vez.linhaId);
  } catch {
    return "erro";
  }
  if (!l) return "sem_linha";
  if (!vezDe(l.parametros, vez.dono, agora(p))) return "perdeu_a_vez";
  if (situacoes && !situacoes.includes(l.situacao)) return "linha_mudou";
  if (Math.min(fimDaVez(l.parametros), limiteMs) - agora(p) < precisaMs + FOLGA_VEZ_MS) {
    return "sem_tempo";
  }
  return l;
}

/** Um dono novo para a vez: um id sorteado. */
export function novoDono(): string {
  return crypto.randomUUID();
}

/** Para quem a vez é tomada: o que a linha tem de ser, conferido a cada leitura (P2-15). */
export type FinalidadeDaVez = {
  /** A linha relida ainda deixa esta vez; false = "linha_mudou", sem gravar. */
  pode: (l: LinhaLida) => boolean;
  /** A situação gravada junto com a vez (a ativação abandonada vira desativando, P2-15). */
  situacao?: (l: LinhaLida) => LinhaLida["situacao"] | undefined;
  /**
   * v2.3 (4ª revisão do Sol no código): `pode` vale antes da vez ocupada, em cada leitura, inclusive
   * na última (a reconciliação presa ao cartão: a linha fora de ativa é linha_mudou, mesmo com a vez
   * da desmontagem).
   */
  antesDaVez?: boolean;
  /** Cada linha relida depois de uma CAS perdida (quem chama guarda a última). */
  aoReler?: (l: LinhaLida) => void;
};

/**
 * Toma a vez com trava pela revisão (seção 9.9, passo 1): 2 min, sem renovar. `mudar` acrescenta o
 * que vai na mesma gravação (a reconciliação liga atendePendente). P2-15: com `finalidade`, cada
 * leitura (a primeira e as releituras depois de perder a trava) confere que a linha ainda deixa
 * esta vez, e a situação dela pode mudar na mesma gravação. Devolve a linha com a vez, "ocupada"
 * (outro a tem dentro do prazo), "linha_mudou" (a finalidade não vale mais), "sem_linha" ou "erro"
 * (o banco falhou). P2-30: com `ateMs`, nenhuma CAS depois dele ("sem_tempo", nada gravado).
 */
export async function tomarVez(
  p: PortasTelefone,
  linha: LinhaLida,
  dono: string,
  mudar: (g: LinhaGravada) => LinhaGravada = (g) => g,
  finalidade?: FinalidadeDaVez,
  ateMs = Infinity,
): Promise<LinhaLida | "ocupada" | "linha_mudou" | "sem_linha" | "erro" | "sem_tempo"> {
  let atual: LinhaLida | null = linha;
  try {
    for (let t = 0; t < 3 && atual; t += 1) {
      if (agora(p) > ateMs) return "sem_tempo";
      if (finalidade?.antesDaVez && !finalidade.pode(atual)) return "linha_mudou";
      if (vezOcupada(atual.parametros, agora(p))) return "ocupada";
      if (finalidade && !finalidade.pode(atual)) return "linha_mudou";
      const g: LinhaGravada = {
        ...mudar(atual.parametros),
        reconciliando: { ate: iso(agora(p) + VEZ_MS), dono },
        atualizadaEm: carimbo(atual.parametros.atualizadaEm, agora(p)),
      };
      const situacao = finalidade?.situacao?.(atual);
      const extras = situacao && situacao !== atual.situacao ? { situacao } : undefined;
      if (await p.banco.gravarLinha(atual.id, g, atual.parametros.atualizadaEm, extras)) {
        return { ...atual, ...(extras ?? {}), parametros: g };
      }
      atual = await p.banco.lerLinhaPorId(atual.id);
      if (atual) finalidade?.aoReler?.(atual);
    }
  } catch {
    return "erro";
  }
  if (atual && finalidade?.antesDaVez && !finalidade.pode(atual)) return "linha_mudou";
  return atual ? "ocupada" : "sem_linha";
}

/** O que identifica a "mesma" ativação: muda só com o progresso dela (ou com outra gravação). */
function marcaDoProgresso(g: LinhaGravada): string {
  return JSON.stringify([
    g.criados,
    g.importando,
    g.criando ?? null,
    g.pendencias,
    g.eleven,
    g.reenvio,
    g.conexao,
  ]);
}

/**
 * A gravação com trava de um processo que é dono da linha (a ativação, a limpeza). `mudar` recebe o
 * estado gravado mais novo e devolve o novo. Se a trava perder, relê: se a linha ainda está como
 * este processo a deixou (só a telefone_atender gravou no meio: atendePendente e a revisão), adota
 * a revisão nova e grava de novo; senão, devolve "perdeu" (outro processo mexeu).
 */
export type Progresso = {
  linhaId: string;
  /** O último estado que este processo gravou (ou leu, se ainda não gravou). */
  g: LinhaGravada;
  situacao: LinhaLida["situacao"];
};

export async function progredir(
  p: PortasTelefone,
  pr: Progresso,
  mudar: (g: LinhaGravada) => LinhaGravada,
  extras?: ExtrasDaLinha,
  ateMs = Infinity,
): Promise<"ok" | "perdeu" | "erro" | "sem_tempo"> {
  for (let tentativa = 0; tentativa < 3; tentativa += 1) {
    // P2-27: depois do prazo, nenhuma CAS nova (a linha fica como está). P2-36: "sem_tempo" é a
    // recusa comprovada: nenhuma CAS deste processo teve efeito (as de antes foram recusadas pela
    // trava; uma porta que lança devolve "erro", porque a gravação pode ter acontecido)
    if (agora(p) > ateMs) return "sem_tempo";
    const novo = { ...mudar(pr.g), atualizadaEm: carimbo(pr.g.atualizadaEm, agora(p)) };
    let ok: boolean;
    try {
      ok = await p.banco.gravarLinha(pr.linhaId, novo, pr.g.atualizadaEm, extras);
    } catch {
      return "erro";
    }
    if (ok) {
      pr.g = novo;
      if (extras?.situacao) pr.situacao = extras.situacao;
      return "ok";
    }
    let lida: LinhaLida | null;
    try {
      lida = await p.banco.lerLinhaPorId(pr.linhaId);
    } catch {
      return "erro";
    }
    if (!lida || lida.situacao !== pr.situacao) return "perdeu";
    if (marcaDoProgresso(lida.parametros) !== marcaDoProgresso(pr.g)) return "perdeu";
    pr.g = lida.parametros;
  }
  return "perdeu";
}

// ---------------------------------------------------------------------------
// A intenção única de criação (seção 9.1, passo 4: AH2, AI2, AI3, AJ1 e AJ3)
// ---------------------------------------------------------------------------

/**
 * AI3: as recusas claras de uma criação: o pedido não criou nada, e a intenção sai. As outras falhas
 * (tempo, rede, 5xx, resposta sem id) são incertas, e a intenção fica para a busca pela marca.
 */
export const RECUSAS_DEFINITIVAS: ReadonlySet<string> = new Set([
  "chave_invalida",
  "chave_sem_acesso_agentes",
  "prompt_grande",
]);

/** AI3: o desfecho da busca pela marca. */
export type DesfechoDaBusca =
  { r: "achou"; ids: string[] } | { r: "ausente" } | { r: "inconclusivo" };

/**
 * AI3: a busca de uma intenção pela marca, com três desfechos. A ausência só é definitiva com a lista
 * completa (todas as páginas lidas sem erro) e AUSENCIA_DEFINITIVA_MS depois do `ate`; um erro, a
 * lista incompleta, a marca vazia ou o tempo curto dão inconclusivo. Nunca lança.
 */
export async function buscarIntencao(
  p: PortasTelefone,
  chave: string,
  c: CriandoNaLinha,
  ateMs = Infinity,
): Promise<DesfechoDaBusca> {
  if (!c.marca) return { r: "inconclusivo" };
  // P2-30: cada página (também a primeira) só começa com o GET cabendo até `ateMs`; parar por ele é
  // inconclusivo
  const b = await procurarPelaMarca(
    chave,
    c.tipo,
    c.marca,
    http(p, TETO_GET_MS),
    () => agora(p) + TETO_GET_MS <= ateMs,
  );
  if (!b.ok) return { r: "inconclusivo" };
  if (b.ids.length > 0) return { r: "achou", ids: b.ids };
  const ate = Date.parse(c.ate);
  if (!b.completa || !Number.isFinite(ate) || agora(p) - ate < AUSENCIA_DEFINITIVA_MS) {
    return { r: "inconclusivo" };
  }
  return { r: "ausente" };
}

/**
 * AI3 e AJ3: tira a intenção por CAS, só se ela ainda é a mesma (a marca) e `pode` deixa; `mudar` vai
 * na mesma gravação (o id em `criados`, a sobra). Relê e tenta de novo até 3 vezes. Devolve a linha
 * gravada, "outra" (a intenção já é outra, ou `pode` recusou), "sem_linha" ou "erro".
 */
export async function retirarIntencao(
  p: PortasTelefone,
  linhaId: string,
  marca: string,
  mudar: (g: LinhaGravada) => LinhaGravada = (g) => g,
  pode: (l: LinhaLida) => boolean = () => true,
  ateMs = Infinity,
): Promise<LinhaLida | "outra" | "sem_linha" | "erro" | "sem_tempo"> {
  try {
    let atual = await p.banco.lerLinhaPorId(linhaId);
    for (let t = 0; t < 3; t += 1) {
      // P2-27: cada CAS (e cada releitura entre elas) só dentro do prazo do registro; depois dele,
      // a intenção fica para a busca pela marca
      if (agora(p) > ateMs) return "sem_tempo";
      if (!atual) return "sem_linha";
      if (atual.parametros.criando?.marca !== marca || !pode(atual)) return "outra";
      const { criando: _sai, ...resto } = mudar(atual.parametros);
      const g: LinhaGravada = {
        ...resto,
        atualizadaEm: carimbo(atual.parametros.atualizadaEm, agora(p)),
      };
      if (await p.banco.gravarLinha(atual.id, g, atual.parametros.atualizadaEm)) {
        return { ...atual, parametros: g };
      }
      atual = await p.banco.lerLinhaPorId(linhaId);
    }
  } catch {
    return "erro";
  }
  return "erro";
}

/** AI3 e AJ1: os ids achados pela marca entram em `criados` (a limpeza os apaga; nada é adotado). */
function comAchados(tipo: RecursoCriando, ids: readonly string[]) {
  return (g: LinhaGravada): LinhaGravada => ids.reduce((x, id) => comCriado(x, tipo, id), g);
}

/**
 * AI3 (seção 9.2, passo 3): na desmontagem e no desfazer da ativação, com a vez, a busca da intenção
 * gravada. Achou: o recurso entra em `criados` e sai com a limpeza (o webhook e o gêmeo achados só
 * saem, AI3 e AJ1); ausência definitiva: a intenção sai; inconclusivo: ela fica, e a limpeza deixa a
 * linha com_pendencias com a criacao_incerta. Devolve a linha de agora; "erro" = o banco falhou.
 */
export async function resolverNaDesmontagem(
  p: PortasTelefone,
  chave: string | null,
  linha: LinhaLida,
  dono: string,
  ateMs = Infinity,
): Promise<LinhaLida | "erro"> {
  const c = linha.parametros.criando;
  if (!c) return linha;
  // P2-27 e P2-30: cada página da busca só começa com o GET cabendo até o limite (o do registro, no
  // desfazer da ativação; sempre dentro da vez desta desmontagem), e o desfecho só é gravado até ele;
  // fora disso, a intenção fica (criacao_incerta) para a limpeza
  const ate = Math.min(ateMs, fimDaVez(linha.parametros) - FOLGA_VEZ_MS);
  const d: DesfechoDaBusca = chave ? await buscarIntencao(p, chave, c, ate) : { r: "inconclusivo" };
  if (d.r === "inconclusivo") return linha;
  const r = await retirarIntencao(
    p,
    linha.id,
    c.marca,
    d.r === "achou" ? comAchados(c.tipo, d.ids) : undefined,
    (l) => vezDe(l.parametros, dono, agora(p)),
    ateMs,
  );
  if (r === "erro") return "erro";
  if (typeof r !== "string") return r;
  // a intenção já é outra, ou a vez passou: a linha de agora (cada DELETE confere a vez)
  try {
    return (await p.banco.lerLinhaPorId(linha.id)) ?? linha;
  } catch {
    return "erro";
  }
}

/**
 * AI2 e AI3 (seção 9.9): grava a intenção de uma criação por CAS, com a vez deste dono e a linha numa
 * das `situacoes`. Uma intenção que já existe segura esta ("criacao_incerta"). Devolve a linha gravada
 * ou o motivo de não começar.
 */
async function gravarIntencao(
  p: PortasTelefone,
  vez: VezDoPedido,
  situacoes: readonly LinhaLida["situacao"][],
  c: CriandoNaLinha,
  ateMs = Infinity,
): Promise<LinhaLida | "criacao_incerta" | "perdeu_a_vez" | "erro" | "sem_tempo"> {
  try {
    let atual = await p.banco.lerLinhaPorId(vez.linhaId);
    for (let t = 0; t < 3; t += 1) {
      // P2-30: a admissão de uma intenção nova, só dentro do prazo (depois de cada leitura)
      if (agora(p) > ateMs) return "sem_tempo";
      if (!atual || !vezDe(atual.parametros, vez.dono, agora(p))) return "perdeu_a_vez";
      if (!situacoes.includes(atual.situacao)) return "perdeu_a_vez";
      if (atual.parametros.criando) return "criacao_incerta";
      const g: LinhaGravada = {
        ...atual.parametros,
        criando: c,
        atualizadaEm: carimbo(atual.parametros.atualizadaEm, agora(p)),
      };
      if (await p.banco.gravarLinha(atual.id, g, atual.parametros.atualizadaEm)) {
        return { ...atual, parametros: g };
      }
      atual = await p.banco.lerLinhaPorId(vez.linhaId);
    }
  } catch {
    return "erro";
  }
  return "erro";
}

/**
 * AI3 e AJ1 (seção 9.9): antes de uma criação na linha com a vez, a intenção que ficou sem desfecho
 * passa pela busca. O gêmeo achado nunca é adotado: se o id já está na coluna de algum agente, só a
 * intenção sai; senão, ele sai por um DELETE de compensação (a vez e o orçamento, AI6), e, se o
 * DELETE falhar, a marca e o id vão para `sobras`. Outro tipo achado entra em `criados` (a limpeza o
 * apaga). Ausência definitiva: a intenção sai. Inconclusivo: "criacao_incerta", e nada é criado.
 * P2-2 da revisão 2 do adaptador: o "já está na coluna" é conferido no banco, id por id, logo antes
 * da guarda da vez e do DELETE (gemeoRegistrado), nunca pela ausência numa lista: a lista inteira é
 * lida em várias páginas, e o registro só acontece com a vez, que é desta busca.
 */
export async function resolverAntesDeCriar(
  p: PortasTelefone,
  chave: string,
  linhaId: string,
  dono: string,
  limiteMs: number,
): Promise<"ok" | "criacao_incerta" | "erro"> {
  let l: LinhaLida | null;
  try {
    l = await p.banco.lerLinhaPorId(linhaId);
  } catch {
    return "erro";
  }
  const c = l?.parametros.criando;
  if (!l || !c) return "ok";
  // P2-30: a busca dentro do prazo de admitir (e da vez)
  const d = await buscarIntencao(
    p,
    chave,
    c,
    Math.min(limiteMs, fimDaVez(l.parametros) - FOLGA_VEZ_MS),
  );
  if (d.r === "inconclusivo") return "criacao_incerta";
  let mudar: ((g: LinhaGravada) => LinhaGravada) | undefined;
  if (d.r === "achou" && c.tipo === "agente") {
    const sobras: SobraPossivel[] = [];
    for (const id of d.ids) {
      // a criação foi registrada e só a intenção ficou: nada a apagar (conferido no banco, pontual)
      let registrado: boolean;
      try {
        registrado = await p.banco.gemeoRegistrado(id);
      } catch {
        return "erro";
      }
      if (registrado) continue;
      const vale = await vezAinda(p, { linhaId, dono }, TETO_DELETE_MS, undefined, limiteMs);
      const saiu =
        typeof vale !== "string" &&
        (await apagarRecursoLinha(chave, "agente", id, http(p, TETO_DELETE_MS))) === "saiu";
      if (!saiu) sobras.push({ tipo: "agente", nome: c.nome, marca: c.marca, id });
    }
    if (sobras.length > 0) mudar = (g) => ({ ...g, sobras: [...(g.sobras ?? []), ...sobras] });
  } else if (d.r === "achou") {
    mudar = comAchados(c.tipo, d.ids);
  }
  // P2-27: o registro do desfecho só até o limite do registro; fora dele, a intenção fica (a próxima
  // busca a resolve) e nada novo começa
  const r = await retirarIntencao(
    p,
    linhaId,
    c.marca,
    mudar,
    (x) => vezDe(x.parametros, dono, agora(p)),
    limiteMs + RESERVA_REGISTRO_MS,
  );
  if (r === "sem_tempo") return "criacao_incerta";
  return r === "erro" || r === "sem_linha" ? "erro" : "ok";
}

/**
 * AI3, AJ3 e AK3: o aviso de um recurso talvez criado, para a tela: o nome do pedido (o guardado) e,
 * só com ela, a marca e o campo que a mostra.
 */
function avisoDe(x: { tipo: RecursoCriando; nome: string; marca?: string; id?: string }) {
  const aviso: AvisoDeCriacao = {
    tipo: x.tipo,
    nome: x.nome,
    marca: x.marca || null,
    campo: x.marca ? campoDaMarca(x.tipo) : null,
  };
  return x.id ? { ...aviso, id: x.id } : aviso;
}

/** AI3: as sobras de uma linha, para o aviso final do Desativar (a linha que saiu). */
export function avisosDasSobras(linha: LinhaLida): AvisoDeCriacao[] {
  return (linha.parametros.sobras ?? []).map(avisoDe);
}

// ---------------------------------------------------------------------------
// A limpeza (seção 9.2, na ordem da D17)
// ---------------------------------------------------------------------------

export type FimDaLimpeza = {
  /** O que ficou na ElevenLabs. */
  restantes: CriadoNaLinha[];
  /** A chave foi recusada (401): o que ficou vira eleven_manual (D30). */
  elevenManual: boolean;
  /** Os ids de gêmeos que saíram (para zerar linha_id_externo). */
  gemeosQueSairam: string[];
  /** A vez acabou (ou passou para outro) no meio: o resto não foi pedido (P2-3). */
  perdeuAVez?: boolean;
};

/**
 * Apaga o que `criados` lista, na ordem da D17. Sem chave, nada sai (eleven_manual). Com
 * `confirmar` (o "Já apaguei", D30), a 401 também confirma: o admin disse que apagou à mão.
 */
export async function apagarCriados(
  p: PortasTelefone,
  chave: string | null,
  criados: readonly CriadoNaLinha[],
  confirmar = false,
  vez?: VezDoPedido,
): Promise<FimDaLimpeza> {
  const restantes: CriadoNaLinha[] = [];
  const gemeosQueSairam: string[] = [];
  let elevenManual = false;
  let parou = false;
  // AI6: no desfazer da ativação, o teto do DELETE e a reserva dentro do prazo dela
  const tetoDelete = vez?.limiteMs !== undefined ? TETO_DELETE_MS : PRAZO_PATCH_MS;
  const limite = vez?.limiteMs !== undefined ? vez.limiteMs - RESERVA_REGISTRO_MS : Infinity;
  for (const c of criadosNaOrdem(criados, ORDEM_APAGAR_LINHA)) {
    // P2-3: cada DELETE só começa com a vez ainda deste dono e o prazo dele cabendo nela
    if (
      !parou &&
      chave &&
      vez &&
      typeof (await vezAinda(p, vez, tetoDelete, undefined, limite)) === "string"
    ) {
      parou = true;
    }
    if (parou) {
      restantes.push(c);
      continue;
    }
    if (!chave) {
      if (confirmar) {
        if (c.tipo === "agente") gemeosQueSairam.push(c.id);
        continue;
      }
      restantes.push(c);
      elevenManual = true;
      continue;
    }
    const fim = await apagarRecursoLinha(chave, c.tipo, c.id, http(p, tetoDelete));
    if (fim === "saiu" || (fim === "chave_recusada" && confirmar)) {
      if (c.tipo === "agente") gemeosQueSairam.push(c.id);
      continue;
    }
    if (fim === "chave_recusada") elevenManual = true;
    restantes.push(c);
  }
  return { restantes, elevenManual, gemeosQueSairam, ...(parou ? { perdeuAVez: true } : {}) };
}

/**
 * Depois de apagar: se nada ficou, apaga a linha; se ficou, grava com_pendencias com a lista. A
 * gravação tem trava; se outro processo gravou no meio (um gêmeo novo em `criados`, por exemplo),
 * relê, apaga também o que apareceu e tenta de novo, até 3 vezes. Devolve a linha que ficou (null =
 * saiu) ou "erro".
 */
export async function finalizarLimpeza(
  p: PortasTelefone,
  chave: string | null,
  linha: LinhaLida,
  inicial: FimDaLimpeza,
  confirmar = false,
  dono?: string,
  extra: readonly PendenciaLinha[] = [],
  limiteMs?: number,
): Promise<LinhaLida | null | "erro" | "perdeu_a_vez"> {
  // P2-27: no desfazer da ativação, as gravações (o registro do que já saiu) só até o limite do
  // registro, e os DELETE da tentativa extra com o mesmo orçamento dos primeiros (AI6); o que não
  // couber fica na linha para a limpeza seguinte
  const registrarAte = limiteMs !== undefined ? limiteMs + RESERVA_REGISTRO_MS : Infinity;
  let atual = linha;
  let fim = inicial;
  const apagados = new Set(
    linha.parametros.criados
      .filter((c) => !inicial.restantes.some((r) => r.tipo === c.tipo && r.id === c.id))
      .map((c) => `${c.tipo}:${c.id}`),
  );
  for (let tentativa = 0; tentativa < 3; tentativa += 1) {
    try {
      if (agora(p) > registrarAte) return "perdeu_a_vez";
      if (fim.gemeosQueSairam.length > 0) {
        await p.banco.zerarGemeos(fim.gemeosQueSairam);
        // P2-30: o zerar pode ter levado o tempo do registro; a linha só sai ou muda dentro dele
        if (agora(p) > registrarAte) return "perdeu_a_vez";
      }
      // P2-3: só grava o fim com a vez ainda sua (CAS com o dono): outra desmontagem que tomou a
      // vez vencida grava o dela
      if (dono !== undefined && !vezDe(atual.parametros, dono, agora(p))) return "perdeu_a_vez";
      // AI3: com uma intenção sem desfecho, a linha não sai (o recurso talvez exista)
      const criando = atual.parametros.criando !== undefined;
      if (fim.restantes.length === 0 && !atual.parametros.importando && !criando) {
        if (await p.banco.apagarLinha(atual.id, atual.parametros.atualizadaEm)) return null;
      } else {
        const g: LinhaGravada = {
          ...atual.parametros,
          criados: fim.restantes,
          pendencias: [
            ...pendenciasDosCriados(
              fim.restantes,
              fim.elevenManual,
              atual.parametros.importando !== null,
              criando,
            ),
            ...extra,
          ],
          // só o dono limpa a vez: a desmontagem limpa a dela, nunca a de outro
          reconciliando:
            dono !== undefined && atual.parametros.reconciliando?.dono === dono
              ? null
              : atual.parametros.reconciliando,
          atualizadaEm: carimbo(atual.parametros.atualizadaEm, agora(p)),
        };
        if (
          await p.banco.gravarLinha(atual.id, g, atual.parametros.atualizadaEm, {
            situacao: "com_pendencias",
          })
        ) {
          return { ...atual, situacao: "com_pendencias", parametros: g };
        }
      }
      const lida = await p.banco.lerLinhaPorId(atual.id);
      if (!lida) return null;
      atual = lida;
    } catch {
      return "erro";
    }
    // o que apareceu em `criados` depois da leitura (e ainda não foi apagado por esta limpeza)
    const novos = atual.parametros.criados.filter((c) => !apagados.has(`${c.tipo}:${c.id}`));
    const outra = await apagarCriados(
      p,
      chave,
      novos,
      confirmar,
      dono !== undefined
        ? { linhaId: atual.id, dono, ...(limiteMs !== undefined ? { limiteMs } : {}) }
        : undefined,
    );
    for (const c of novos) {
      if (!outra.restantes.some((r) => r.tipo === c.tipo && r.id === c.id)) {
        apagados.add(`${c.tipo}:${c.id}`);
      }
    }
    fim = {
      restantes: outra.restantes,
      elevenManual: outra.elevenManual || fim.elevenManual,
      gemeosQueSairam: outra.gemeosQueSairam,
    };
  }
  return "erro";
}

// ---------------------------------------------------------------------------
// Os gêmeos (seção 3 e 9.9)
// ---------------------------------------------------------------------------

/** O que a configuração dos gêmeos lê da Nina (a voz do cartão, os limites e o Contexto). */
export type BaseDosGemeos = {
  vozPadrao: string | null;
  limites: LimitesLigacoes;
  contexto: { texto: string; criadoEm: string | null };
};

/** As leituras da Nina que a configuração dos gêmeos usa, uma vez para vários agentes. */
export async function lerBaseDosGemeos(p: PortasTelefone): Promise<BaseDosGemeos> {
  const [vozPadrao, limites, contexto] = await Promise.all([
    p.nina.vozPadrao(),
    p.nina.limites(),
    p.nina.contexto(),
  ]);
  return { vozPadrao, limites, contexto };
}

type LinhaDoGemeo = Pick<LinhaLida, "id" | "nomeEmpresa"> & { parametros: LinhaGravada };

/** O que falta na linha para montar a configuração de um gêmeo (null = nada). */
function faltaNaLinha(linha: LinhaDoGemeo, ref: string | null): FalhaLinha | null {
  const e = linha.parametros.eleven;
  if (!urlsDaLinha(ref, linha.id)) return msgLinha.semEndereco();
  if (!e.segredoId || !e.webhookId || !e.ferramentaEquipeId || !e.ferramentaNaoLigarId) {
    return msgLinha.provedorFora();
  }
  return null;
}

/** Os dados de um gêmeo a partir das leituras já feitas (puro). */
export function montarDadosDoGemeo(
  base: BaseDosGemeos,
  linha: LinhaDoGemeo,
  agente: AgenteDaTela,
  ref: string | null,
): DadosGemeo | FalhaLinha {
  const falta = faltaNaLinha(linha, ref);
  if (falta) return falta;
  const e = linha.parametros.eleven;
  const urls = urlsDaLinha(ref, linha.id)!;
  const vozId = agente.vozId ?? base.vozPadrao;
  if (!vozId) return msgLinha.semVoz();
  return {
    agente: { ...agente, vozId },
    limites: base.limites,
    contexto: base.contexto.texto,
    nomeEmpresa: linha.nomeEmpresa,
    ...(linha.parametros.transferencia ? { transferencia: linha.parametros.transferencia } : {}),
    recursos: {
      linhaId: linha.id,
      urlInicio: urls.inicio,
      segredoId: e.segredoId!,
      webhookId: e.webhookId!,
      ferramentaEquipeId: e.ferramentaEquipeId!,
      ferramentaNaoLigarId: e.ferramentaNaoLigarId!,
    },
  };
}

/** O que um gêmeo desta linha precisa para ser criado ou atualizado. null = falta algo. */
export async function dadosDoGemeo(
  p: PortasTelefone,
  linha: LinhaDoGemeo,
  agente: AgenteDaTela,
  ref: string | null,
): Promise<DadosGemeo | FalhaLinha> {
  const falta = faltaNaLinha(linha, ref);
  if (falta) return falta;
  return montarDadosDoGemeo(await lerBaseDosGemeos(p), linha, agente, ref);
}

/**
 * O hash da configuração de um gêmeo (6ª revisão do Sol no PR #78): o corpo do PATCH, sem a marca
 * da criação no nome. A criação e o PATCH com os mesmos dados dão o mesmo hash, e qualquer mudança
 * que vai à ElevenLabs (a voz, os limites, o nome da empresa, o Contexto, os campos do agente, o
 * prompt do código) dá outro.
 */
export async function hashDaConfig(d: DadosGemeo): Promise<string> {
  const { marca: _marca, ...semMarca } = d;
  void _marca;
  const texto = JSON.stringify(montarConfigGemeo(semMarca));
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto)));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** O que a criação de um gêmeo recebe além do básico (P2-16, P2-17, AI2 e AI3). */
export type OpcoesCriarGemeo = {
  /**
   * O prazo absoluto de quem chama (P2-16): o POST só começa se ele e `depoisMs` couberem até aqui.
   * Quem chama já tirou a RESERVA_REGISTRO_MS (AH2).
   */
  limiteMs?: number;
  /** AI2: o teto do POST (e o prazo HTTP dele). Ausente = PRAZO_PATCH_MS. */
  tetoMs?: number;
  /** AI2: os tetos dos pedidos obrigatórios que vêm depois deste (na ativação, o PATCH e o GET). */
  depoisMs?: number;
  /**
   * AG2 e AI2: só no contexto da ativação, as versões das duas funções na última guarda, em paralelo
   * com a releitura da posse. false = uma velha: o pedido não sai, e a criação devolve
   * "funcoes_velhas".
   */
  versoes?: () => Promise<boolean>;
  /** AH2: na ativação, o limite absoluto do registro (o prazo dela mais a reserva). */
  registrarAteMs?: number;
  /**
   * P2-24: a criação feita pela reconciliação (o gêmeo de quem atende): a última guarda relê quem
   * atende por último, depois das versões e da linha, e a escolha que mudou tira a intenção não
   * enviada e devolve "escolha_mudou" (a reconciliação volta a ler a escolha do banco).
   */
  conferirEscolha?: boolean;
  /**
   * P2-25: o valor da coluna linha_id_externo que a gravação troca por CAS: null (vazia) ou o id
   * alheio, fora dos `criados` desta linha (gemeosDaLinha).
   */
  colunaAtual?: string | null;
  /**
   * P2-17: a revisão (atualizado_em) da linha do agente em ligacao_agentes, lida antes de montar a
   * configuração. Se ela mudou até o registro (um Salvar no meio), o id vai para a coluna, mas a
   * configuração não é dada como atual: o gêmeo fica "atrás" (linha_versao_config 0, sem
   * linha_sincronizado_em), e a sincronia seguinte o leva ao estado novo. null = sem a revisão (a
   * linha do agente ainda sem gêmeo não muda o registro).
   */
  revisao?: string | null;
  /**
   * AG1: a criação marcada como mudança em curso (o gêmeo de quem atende pela sincronia): no passo 1,
   * antes da intenção, a entrada da operação ainda vale por 2 min, ou é renovada. false = nada é
   * pedido.
   */
  antesDePublicar?: () => Promise<boolean>;
};

/** Quantas vezes a criação recomeça do passo 1 quando só o carimbo mudou (AI2: um Atender no meio). */
const RECOMECOS_DA_CRIACAO = 3;

/**
 * Cria o gêmeo de um agente na linha, na ordem de todo pedido (AI2, seção 9.1, passo 1): 1. a
 * intenção `criando` por CAS, com a vez (e a marca de mutação da AG1, antes); 2. o preparo (as
 * leituras do contexto); 3. a última guarda, só de leitura: as versões (no contexto da ativação), a
 * posse (o carimbo da intenção, a vez e a situação) e o orçamento, com o relógio de depois das
 * leituras; 4. o POST na hora. O id entra em `criados` e a intenção sai na mesma gravação, só com a
 * mesma marca (AJ3), mesmo sem a vez (assim a desmontagem sempre o alcança); linha_id_externo, só
 * com a vez. A guarda que recusa tira a intenção sem busca (`nao_enviado`). A recusa clara do
 * provedor tira a intenção; a falha incerta a deixa para a busca pela marca. AI3: com uma intenção
 * sem desfecho, a busca vem antes, e o inconclusivo devolve "criacao_incerta" sem pedir nada.
 * "sem_tempo" = o pedido não coube, e nada foi pedido.
 */
export async function criarGemeoNaLinha(
  p: PortasTelefone,
  chave: string,
  linha: LinhaLida,
  agente: AgenteDaTela,
  situacoes: readonly LinhaLida["situacao"][],
  dono: string,
  opcoes: OpcoesCriarGemeo = {},
): Promise<
  | { ok: true; gemeoId: string }
  | FalhaLinha
  | "sem_tempo"
  | "criacao_incerta"
  | "funcoes_velhas"
  | "escolha_mudou"
> {
  const teto = opcoes.tetoMs ?? PRAZO_PATCH_MS;
  const limite = opcoes.limiteMs ?? Infinity;
  const depois = opcoes.depoisMs ?? 0;
  const ref = p.ref !== undefined ? p.ref : (await import("../endereco-site.server")).refDoSite();
  const antes = await resolverAntesDeCriar(p, chave, linha.id, dono, limite);
  if (antes === "criacao_incerta") return "criacao_incerta";
  if (antes === "erro") return msgLinha.erroAoGravar();
  // P2-27 e P2-30: o prazo de registrar (o id, a recusa clara e a intenção não enviada), maior que o
  // de admitir trabalho novo (`limite`)
  const registrarAte = opcoes.registrarAteMs ?? limite + RESERVA_REGISTRO_MS;
  for (let volta = 0; volta < RECOMECOS_DA_CRIACAO; volta += 1) {
    // 1. a marca de mutação (AG1) e a intenção, por CAS, com a vez
    if (opcoes.antesDePublicar && !(await opcoes.antesDePublicar())) return msgLinha.erroAoGravar();
    const marca = novaMarca();
    const ate = agora(p) + PREPARO_MAX_MS;
    const comIntencao = await gravarIntencao(
      p,
      { linhaId: linha.id, dono },
      situacoes,
      {
        tipo: "agente",
        marca,
        ate: iso(ate),
        nome: nomeDaCriacao(linha.id, "agente", marca, agente.nome),
      },
      limite,
    );
    if (comIntencao === "sem_tempo") return "sem_tempo";
    if (comIntencao === "criacao_incerta") return "criacao_incerta";
    if (comIntencao === "erro") return msgLinha.erroAoGravar();
    if (comIntencao === "perdeu_a_vez") return msgLinha.ativacaoInterrompida();
    // P2-30: a intenção não enviada sai só até o prazo do registro; depois dele, fica (a busca acha
    // a ausência)
    const naoEnviado = () =>
      retirarIntencao(p, linha.id, marca, undefined, undefined, registrarAte);
    // 2. o preparo
    const dados = await dadosDoGemeo(p, comIntencao, agente, ref).catch(() => msgLinha.erroAoLer());
    if ("ok" in dados) {
      await naoEnviado();
      return dados;
    }
    // 6ª revisão do Sol no PR #78: o hash da configuração criada vai para o registro do gêmeo junto
    // do id, e só ele prova que o gêmeo está em dia
    const enviado = await hashDaConfig(dados);
    // 3. a última guarda: nada de escrita nem de espera entre ela e o POST. P2-24: as versões (a
    // leitura lenta) primeiro; depois a linha (a posse) e, por último, quem atende, para nenhuma
    // leitura ficar velha esperando outra
    const emDia = opcoes.versoes ? await opcoes.versoes().catch(() => false) : true;
    if (!emDia) {
      await naoEnviado();
      return "funcoes_velhas";
    }
    let lida: LinhaLida | null;
    let quemAtende: string | null = null;
    try {
      lida = await p.banco.lerLinhaPorId(linha.id);
      if (opcoes.conferirEscolha) {
        quemAtende = (await p.nina.listarAgentes()).find((a) => a.atende)?.id ?? null;
      }
    } catch {
      await naoEnviado();
      return msgLinha.erroAoLer();
    }
    const t = agora(p);
    const comVez =
      lida !== null &&
      vezDe(lida.parametros, dono, t) &&
      situacoes.includes(lida.situacao) &&
      lida.parametros.criando?.marca === marca;
    if (!comVez) {
      await naoEnviado();
      return msgLinha.ativacaoInterrompida();
    }
    // P2-24: a escolha que mudou no preparo não recomeça com o agente de antes
    if (opcoes.conferirEscolha && quemAtende !== agente.id) {
      await naoEnviado();
      return "escolha_mudou";
    }
    if (lida!.parametros.atualizadaEm !== comIntencao.parametros.atualizadaEm) {
      // a posse pelo carimbo: outro gravou no meio (um Atender); recomeça do passo 1
      if (typeof (await naoEnviado()) === "string") return msgLinha.ativacaoInterrompida();
      continue;
    }
    if (
      t > ate ||
      fimDaVez(lida!.parametros) - t < teto + FOLGA_VEZ_MS ||
      limite - t < teto + depois
    ) {
      await naoEnviado();
      return "sem_tempo";
    }
    // 4. o envio, na hora
    const enviadoEm = agora(p);
    const criado = await criarGemeo(chave, { ...dados, marca }, http(p, teto));
    // P2-27: o registro do que voltou (o id, ou a recusa clara) só até o limite do registro; depois
    // dele, nada é gravado, e a intenção fica para a busca pela marca
    if (!criado.ok) {
      if (RECUSAS_DEFINITIVAS.has(criado.erro)) {
        await retirarIntencao(p, linha.id, marca, undefined, undefined, registrarAte);
      }
      return criado;
    }
    if (agora(p) > registrarAte) return msgLinha.ativacaoInterrompida();
    // o registro: o id em `criados` e a intenção fora, só com a mesma marca (AJ3), até o limite
    const reg = await retirarIntencao(
      p,
      linha.id,
      marca,
      (g) =>
        comGemeo(comCriado(g, "agente", criado.agenteId), agente.id, {
          id: criado.agenteId,
          enviado,
          tentativaEm: carimbo(g.gemeos?.[agente.id]?.tentativaEm ?? null, enviadoEm),
          envio: null,
        }),
      undefined,
      registrarAte,
    );
    // a linha saiu, ou a intenção já é outra (o Desistir a pôs em `sobras`): o gêmeo fica para a
    // busca pela marca (ou na sobra que a tela mostra)
    if (typeof reg === "string") return msgLinha.ativacaoInterrompida();
    if (
      !vezDe(reg.parametros, dono, agora(p)) ||
      !situacoes.includes(reg.situacao) ||
      agora(p) > registrarAte
    ) {
      return msgLinha.ativacaoInterrompida();
    }
    const gravou = await registrarGemeoCriado(p, agente.id, criado.agenteId, {
      revisao: opcoes.revisao,
      linhaId: linha.id,
      colunaAtual: opcoes.colunaAtual ?? null,
      ateMs: registrarAte,
      dono,
      situacoes,
    }).catch(() => false);
    // outro gravou um gêmeo no meio: o novo fica só em `criados`, para a limpeza
    if (!gravou) return msgLinha.ativacaoInterrompida();
    return { ok: true, gemeoId: criado.agenteId };
  }
  return msgLinha.ativacaoInterrompida();
}

/**
 * O registro do gêmeo criado em linha_id_externo, com trava pelo id do canal (a coluna ainda vazia,
 * P2-6). P2-17: com a revisão lida antes dos dados, a configuração só é dada como atual se a linha
 * do agente não mudou; se mudou, o id vai mesmo assim, sem a versão nem o carimbo de sincronizado
 * (o gêmeo fica "atrás"). P2-25 e P2-28: a gravação vale só com a linha que criou o id ainda
 * existindo, com ele em `criados`, numa das `situacoes` e com a vez de `dono` (a porta confere na
 * mesma escrita, e a releitura depois dela confere de novo). false = não registrou (outro gravou um
 * gêmeo no meio, ou a linha saiu, mudou de situação ou perdeu a vez).
 */
async function registrarGemeoCriado(
  p: PortasTelefone,
  agenteId: string,
  gemeoId: string,
  o: {
    revisao: string | null | undefined;
    linhaId: string;
    colunaAtual: string | null;
    ateMs: number;
    dono: string;
    situacoes: readonly LinhaLida["situacao"][];
  },
): Promise<boolean> {
  const { revisao, linhaId, colunaAtual, ateMs } = o;
  // P2-27: cada CAS do registro só começa dentro do prazo do registro; fora dele, nada mais é gravado
  // (o id fica em `criados`, e a coluna, para a sincronia seguinte)
  const cabe = () => agora(p) <= ateMs;
  // P2-25: a gravação presa à linha que criou o id (a porta confere na mesma instrução)
  const emDia = {
    linhaIdExterno: gemeoId,
    linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
    linhaSincronizadoEm: iso(agora(p)),
    linhaErroSincronia: null,
    seLinhaIdExterno: colunaAtual,
    seDaLinha: linhaId,
    seVez: { dono: o.dono, situacoes: o.situacoes },
  };
  const gravou =
    (!revisao && cabe() && (await p.banco.gravarGemeo(agenteId, emDia))) ||
    (!!revisao &&
      cabe() &&
      (await p.banco.gravarGemeo(agenteId, { ...emDia, seAtualizadoEm: revisao }))) ||
    // a revisão mudou (um Salvar no meio, ou outro registro): o id, sem dar a configuração como atual
    (!!revisao &&
      cabe() &&
      (await p.banco.gravarGemeo(agenteId, {
        ...emDia,
        linhaVersaoConfig: 0,
        linhaSincronizadoEm: null,
      })));
  if (!gravou) return false;
  // P2-25: confere depois de gravar (a gravação pode ter ficado suspensa enquanto a linha saía): sem
  // a linha, ou sem o id em `criados` dela, o próprio id sai da coluna por CAS, e nada é anunciado
  let l: LinhaLida | null = null;
  try {
    l = await p.banco.lerLinhaPorId(linhaId);
  } catch {
    l = null;
  }
  // P2-28: também a situação e a vez. A desmontagem que tomar a vez depois da escrita zera a coluna
  // no zerarGemeos dela; a que a releitura já vê não anuncia o gêmeo, e o próprio id sai aqui
  if (
    l &&
    gemeosCriados(l.parametros).includes(gemeoId) &&
    o.situacoes.includes(l.situacao) &&
    vezDe(l.parametros, o.dono, agora(p))
  ) {
    return true;
  }
  // a retirada que não cabe fica para a regra do consumo (gemeosDaLinha: o id fora dos `criados` da
  // linha não vale) e para a próxima criação, que o troca por CAS
  if (!cabe()) return false;
  await p.banco
    .gravarGemeo(agenteId, {
      linhaIdExterno: null,
      linhaVersaoConfig: 0,
      linhaSincronizadoEm: null,
      linhaErroSincronia: null,
      seLinhaIdExterno: gemeoId,
    })
    .catch(() => false);
  return false;
}

// ---------------------------------------------------------------------------
// O estado do cartão (seção 11.1)
// ---------------------------------------------------------------------------

export type ExtrasDoEstado = {
  avisoTwilio?: boolean;
  /** AI3: as sobras da linha que acabou de sair (o aviso final do Desativar). */
  sobras?: AvisoDeCriacao[];
};

/** O estado que o cartão mostra, com a linha (ou sem ela). Lança se o banco falhar. */
export async function montarEstado(
  p: PortasTelefone,
  linha: LinhaLida | null,
  extras: ExtrasDoEstado = {},
): Promise<EstadoLinha> {
  const [chaveVoz, voz] = await Promise.all([p.nina.chaveDaVozAtiva(), p.nina.vozPadrao()]);
  const requisitos = { chaveVoz, vozEscolhida: !!voz };
  if (!linha) {
    return {
      situacao: chaveVoz && voz ? "pronta" : "indisponivel",
      requisitos,
      linha: null,
      passo: null,
      pendencias: [],
      ...(extras.avisoTwilio ? { avisoTwilio: true } : {}),
      ...(extras.sobras?.length ? { sobras: extras.sobras } : {}),
    };
  }
  // 3ª revisão do Sol no código: as decisões sobre a linha lida usam o instante de antes das leituras
  // auxiliares (uma gravação no meio delas não envelhece a linha em mãos)
  const agoraMs = agora(p);
  // 2ª revisão: as leituras auxiliares antes da decisão da desativação parada, para a releitura dela
  // ser a última leitura do estado
  const [agentes, gemeos, feitas] = await Promise.all([
    p.nina.listarAgentes(),
    p.banco.listarGemeos(),
    p.banco.contarSaidasHoje(linha.id),
  ]);
  // v2.3: a desativação parada também, mas sem o sinal `abandonada`, que é da ativação (o cartão diria
  // "Ativação incompleta"). Parada, o estado sai da linha relida (3ª revisão: outra desmontagem pode ter
  // tirado recursos no meio)
  const relidaParada = await desativacaoParadaRelida(p, linha);
  const parada = relidaParada !== null;
  if (relidaParada) linha = relidaParada;
  const g = linha.parametros;
  const abandonada = ativacaoAbandonada(linha, agoraMs);
  const situacao = abandonada || parada ? "com_pendencias" : linha.situacao;
  const pendencias: PendenciaLinha[] = [...g.pendencias];
  if (g.importando && situacao === "com_pendencias" && !pendencias.includes("importacao_incerta")) {
    pendencias.unshift("importacao_incerta");
  }
  if (
    linha.situacao === "ativa" &&
    g.atendePendente &&
    !vezOcupada(g, agoraMs) &&
    !pendencias.includes("atende")
  ) {
    pendencias.push("atende");
  }
  if (g.criando && situacao === "com_pendencias" && !pendencias.includes("criacao_incerta")) {
    pendencias.push("criacao_incerta");
  }
  if ((abandonada || parada) && !g.importando) {
    for (const x of pendenciasDosCriados(g.criados, false)) {
      if (!pendencias.includes(x)) pendencias.push(x);
    }
  }
  const doNumero = g.eleven.agenteId
    ? gemeos.find((x) => x.linhaIdExterno === g.eleven.agenteId)
    : undefined;
  const quem = doNumero ? agentes.find((a) => a.id === doNumero.agenteId) : undefined;
  const escolhido = agentes.find((a) => a.atende);
  const conexao = g.conexao;
  const naTela: LinhaNaTela = {
    id: linha.id,
    provedor: linha.provedor,
    preset: linha.preset,
    numero: formatarNumero(linha.numero),
    numeroDigitos: linha.numero,
    nomeEmpresa: linha.nomeEmpresa,
    ativadaEm: g.ativadaEm,
    atende: quem ? { agenteId: quem.id, nome: quem.nome } : null,
    escolhido: escolhido ? { agenteId: escolhido.id, nome: escolhido.nome } : null,
    atendePendente: g.atendePendente,
    canais: g.canais,
    hoje: { feitas, teto: linha.tetoDiario },
    saidaLigada: linha.saidaLigada,
    horario: linha.horario,
    tentativasPorContato: linha.tentativasPorContato,
    reenvio: g.reenvio,
    desvioSip: linha.preset === "zadarma" ? desvioZadarma(linha.numero) : null,
    entradaSip: conexao?.provedor === "sip" ? ("acl" in conexao.entrada ? "acl" : "digest") : null,
  };
  return {
    situacao,
    requisitos,
    linha: naTela,
    passo: situacao === "ativando" ? passoDaAtivacao(g) : null,
    pendencias,
    ...(abandonada ? { abandonada: true } : {}),
    textoManual: pendencias.includes("eleven_manual") ? textoManualDaLinha(linha.id) : null,
    ...(g.importando ? { podeDesistir: podeDesistir(g, agoraMs) } : {}),
    ...(g.importando && Number.isFinite(Date.parse(g.importando.em))
      ? { desistirEm: iso(Date.parse(g.importando.em) + DESISTIR_IMPORTACAO_MS) }
      : {}),
    ...(extras.avisoTwilio ? { avisoTwilio: true } : {}),
    ...(g.criando
      ? {
          criacaoIncerta: {
            ...avisoDe(g.criando),
            podeDesistir: podeDesistirDaCriacao(linha, agoraMs),
          },
        }
      : {}),
    ...(g.sobras?.length ? { sobras: g.sobras.map(avisoDe) } : {}),
  };
}
