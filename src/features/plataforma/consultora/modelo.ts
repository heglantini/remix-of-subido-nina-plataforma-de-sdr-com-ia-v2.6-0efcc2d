// A escolha do modelo da Nina consultora (spec, decisão 14 e seção 6): a chave é
// sempre a do cérebro, e o modelo é o mais barato da lista curada do mesmo provedor. Puro.
import { APICallError, RetryError, type JSONValue } from "ai";

import { formatoDaIA } from "@/features/ia/lovable";
import { modelosDo, type ProvedorIA } from "@/features/ia/modelos";

export interface ModeloEscolhido {
  modelo: string;
  /** O modelo é o do cérebro (sem um mais barato na lista). */
  doCerebro: boolean;
}

const custo = (m: { precoEntrada: number; precoSaida: number }) => m.precoEntrada + m.precoSaida;

/** Os tokens de saída de cada passo para o texto (a resposta tem até oitenta palavras). */
export const MAX_SAIDA = 500;
/**
 * A folga para o raciocínio, em todos os provedores: o limite de saída inclui o raciocínio.
 * - Na OpenAI (GPT-5 em diante) e na OpenRouter, com só os 500, a pergunta aberta gastava tudo
 *   raciocinando e voltava sem texto (status incomplete, max_output_tokens), e a resposta vazia virava
 *   a frase segura (ensaio de 30/11/2026, com o GPT-6 Luna).
 * - Os Claude 5.x (Haiku, Sonnet e Opus 5.5) raciocinam sem que se peça (o raciocínio adaptativo é o
 *   padrão deles), e o max_tokens da Anthropic também conta o raciocínio. Na cópia de teste da v1.5
 *   (07/12/2026, Claude Haiku 5.5 pela IA do Lovable), 4 de 6 pedidos gastaram de 332 a 500 dos 500
 *   tokens raciocinando, e a resposta voltou vazia ou cortada no meio da frase.
 */
export const FOLGA_RACIOCINIO = 1500;

/** O limite de saída de cada passo (maxOutputTokens): o texto, mais a folga do raciocínio. */
export const LIMITE_SAIDA = MAX_SAIDA + FOLGA_RACIOCINIO;

type OpcoesProvedor = Record<string, Record<string, JSONValue>>;

/**
 * O Claude que raciocina sem que se peça e aceita o `effort`: da versão 5 em diante (Haiku 5.5, Sonnet
 * 5 e 5.5, Opus 5 e 5.5, Fable). O Haiku 4.5 recusa o `effort`, então os 4.x e os mais antigos ficam
 * sem ele. Pelo id, com ou sem o prefixo do gateway ("anthropic/claude-haiku-5-5").
 */
export function claudeQueRaciocina(modelo: string | null | undefined): boolean {
  const m = /^(?:anthropic\/)?claude-(?:haiku|sonnet|opus|fable|mythos)-(\d+)(?:[.-]|$)/.exec((modelo ?? "").trim());
  return m !== null && Number(m[1]) >= 5;
}

/**
 * As opções do provedor dos pedidos curtos (a consultora, a ajuda da conversa e o Melhorar): as do
 * cérebro (opcoesDoProvedor) e o raciocínio no "low".
 * - Na OpenAI, o padrão dos GPT-6 é "medium"; "low" vale em todos, e o "none" o GPT-6.1 Sol recusa.
 * - Na Anthropic, só nos Claude 5 em diante (claudeQueRaciocina): o esforço padrão do Claude Haiku 5.5
 *   é "medium"; "low" vale em todos eles, e desligar o raciocínio ("disabled") o Sonnet e o Opus 5.5
 *   recusam. O modelo é o desta chamada: a 2ª tentativa, com o modelo do cérebro, decide de novo.
 * Esses pedidos só escolhem ferramentas, explicam um campo ou reescrevem um texto: o raciocínio curto
 * basta, e responde dentro do prazo.
 */
export function opcoesDaConsultora(
  provedor: string,
  modelo: string | undefined,
  doCerebro: OpcoesProvedor,
): OpcoesProvedor {
  // pelo formato do pedido: na IA do Lovable, o openai/* e o anthropic/* também levam o "low"
  const formato = formatoDaIA(provedor, modelo);
  if (formato === "openai")
    return {
      ...doCerebro,
      openai: { ...doCerebro["openai"], reasoningEffort: "low", reasoningSummary: null },
    };
  if (formato === "anthropic" && claudeQueRaciocina(modelo))
    return { ...doCerebro, anthropic: { ...doCerebro["anthropic"], effort: "low" } };
  return doCerebro;
}

/**
 * 1. os candidatos são os da lista curada do provedor do cérebro;
 * 2. fica o de menor preço (entrada + saída, por milhão de tokens); no empate, o recomendado;
 * 3. se o do cérebro está na lista e custa o mesmo ou menos, fica o do cérebro;
 * 4. sem lista para o provedor, fica o do cérebro.
 */
export function escolherModelo(provedor: string, modeloCerebro: string): ModeloEscolhido {
  const lista = modelosDo(provedor as ProvedorIA);
  if (!lista.length) return { modelo: modeloCerebro, doCerebro: true };
  const barato = [...lista].sort(
    (a, b) => custo(a) - custo(b) || Number(b.recomendado) - Number(a.recomendado),
  )[0]!;
  const cerebro = lista.find((m) => m.id === modeloCerebro);
  if (cerebro && custo(cerebro) <= custo(barato)) return { modelo: modeloCerebro, doCerebro: true };
  if (barato.id === modeloCerebro) return { modelo: modeloCerebro, doCerebro: true };
  return { modelo: barato.id, doCerebro: false };
}

function erroDeChamada(erro: unknown): APICallError | null {
  let atual: unknown = erro;
  for (let i = 0; i < 5 && atual; i++) {
    if (APICallError.isInstance(atual)) return atual;
    if (RetryError.isInstance(atual)) {
      atual = atual.lastError;
      continue;
    }
    atual = (atual as { cause?: unknown }).cause;
  }
  return null;
}

/**
 * O provedor recusou o modelo (e não a chave nem o pedido): 404, ou 400 que fala do modelo. A chave
 * restrita a um workspace, ou a conta da OpenRouter sem esse modelo. Aí a pergunta repete uma vez
 * com o modelo do cérebro.
 */
export function ehRecusaDoModelo(erro: unknown): boolean {
  const e = erroDeChamada(erro);
  if (!e) return false;
  if (e.statusCode === 404) return true;
  if (e.statusCode !== 400) return false;
  const corpo = typeof e.responseBody === "string" ? e.responseBody : "";
  return /model/i.test(`${e.message} ${corpo}`);
}

// ---------------------------------------------------------------------------
// o erro de uma chamada (spec, seção 6: "O passo que falhou com o GPT-6 Luna")
// ---------------------------------------------------------------------------

/**
 * Os códigos que dizem que o pedido nem foi atendido (e não é cobrado): o limite de pedidos (429), o
 * serviço indisponível (503) e a sobrecarga da Anthropic (529). A chamada repete uma vez. O 500, o
 * 502 e o 504 não: um gateway pode devolvê-los depois de o provedor ter atendido e cobrado, e a
 * repetição pagaria duas vezes sem a primeira entrar no registro (rodada 1 do Sol da v1, S1).
 */
const REPETE: ReadonlySet<number> = new Set([429, 503, 529]);
/** A espera antes de repetir, sem `retry-after`. */
export const ESPERA_REPETIR_MS = 1000;
/** Acima disto (o `retry-after` pede mais), não repete: o prazo da pergunta é curto. */
export const MAX_ESPERA_REPETIR_MS = 3000;

function cabecalho(e: APICallError, nome: string): string | undefined {
  for (const [k, v] of Object.entries(e.responseHeaders ?? {}))
    if (k.toLowerCase() === nome) return v;
  return undefined;
}

/**
 * Quanto esperar antes de repetir a chamada que falhou (nulo = não repete). Só 429, 503 e 529 (acima).
 * Rede, tempo, 408, os outros 5xx e o resto não repetem: o pedido pode ter sido atendido. O
 * `retry-after` (ou `retry-after-ms`) manda na espera; acima de MAX_ESPERA_REPETIR_MS, não repete.
 */
export function esperaParaRepetir(erro: unknown, agora = Date.now()): number | null {
  const e = erroDeChamada(erro);
  if (!e || e.statusCode === undefined || !REPETE.has(e.statusCode)) return null;
  let ms = ESPERA_REPETIR_MS;
  const emMs = cabecalho(e, "retry-after-ms");
  const depois = cabecalho(e, "retry-after");
  if (emMs !== undefined && emMs.trim() !== "" && Number.isFinite(Number(emMs))) ms = Number(emMs);
  else if (depois !== undefined && depois.trim() !== "") {
    const s = Number(depois);
    if (Number.isFinite(s)) ms = s * 1000;
    else {
      const quando = Date.parse(depois);
      if (Number.isFinite(quando)) ms = quando - agora;
    }
  }
  ms = Math.max(0, ms);
  return ms > MAX_ESPERA_REPETIR_MS ? null : ms;
}

/** Só o que é código: letras, algarismos, "_", ".", "-", "[" e "]", até 60. */
const CODIGO_SEGURO = /^[A-Za-z0-9_.[\]-]{1,60}$/;

/**
 * O erro de uma chamada, só em código, para o log: o status e o tipo, o código e o parâmetro do
 * corpo do erro (o formato da OpenAI e o da Anthropic); fora de uma chamada HTTP, o nome do erro.
 * Nunca a mensagem, que pode trazer texto.
 */
export function detalheDoErro(erro: unknown): string {
  const e = erroDeChamada(erro);
  if (!e) {
    const nome = erro instanceof Error ? erro.name : "";
    return `erro=${CODIGO_SEGURO.test(nome) ? nome : "desconhecido"}`;
  }
  const partes = [e.statusCode !== undefined ? `http_${e.statusCode}` : "http_sem_status"];
  let corpo: unknown;
  try {
    corpo = typeof e.responseBody === "string" ? JSON.parse(e.responseBody) : undefined;
  } catch {
    corpo = undefined;
  }
  const obj = (v: unknown): Record<string, unknown> =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const err = obj(obj(corpo)["error"]);
  for (const [rotulo, v] of [
    ["tipo", err["type"]],
    ["codigo", err["code"]],
    ["param", err["param"]],
  ] as const) {
    if (typeof v === "string" && CODIGO_SEGURO.test(v)) partes.push(`${rotulo}=${v}`);
  }
  return partes.join(" ");
}
