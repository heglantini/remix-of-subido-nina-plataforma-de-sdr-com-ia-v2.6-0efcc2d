// As peças falsas dos testes do servidor da conversa com ajuda e do "Melhorar"
// (spec, seção 8): o modelo falso do AI SDK, que grava cada pedido, e
// o banco falso das reservas (nina_ia_reservar e nina_ia_registrar) e dos preços. Os vi.mock ficam
// em cada arquivo de teste. Nada vai a provedor nem a banco.
import { MockLanguageModelV4 } from "ai/test";
import { vi } from "vitest";

import { criarClienteFalso, type Resposta } from "@/features/plataforma/dados/testes/clienteFalso";

export const CEREBRO = {
  id: "k1",
  provedor: "anthropic",
  modelo: "claude-opus-5-5",
  workspace_id: null,
  chave: "sk-segredo",
};

type Uso = {
  inputTokens: { total: number | undefined; noCache: number | undefined; cacheRead: undefined; cacheWrite: undefined };
  outputTokens: { total: number | undefined; text: number | undefined; reasoning: undefined };
};

function usoDe(entrada: number | undefined, saida: number | undefined): Uso {
  return {
    inputTokens: { total: entrada, noCache: entrada, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: saida, text: saida, reasoning: undefined },
  };
}

/** O uso de uma chamada. */
export function uso(entrada = 1000, saida = 50): Uso {
  return usoDe(entrada, saida);
}

/** O uso que o provedor não informou (os dois, ou só um). */
export function usoFaltando(entrada?: number, saida?: number): Uso {
  return usoDe(entrada, saida);
}

export type PedidoAoModelo = {
  prompt: unknown;
  tools: unknown;
  maxOutputTokens: number | undefined;
  abortSignal: AbortSignal | undefined;
};

export type RespostaFalsa = string | { texto: string; uso?: Uso; atrasoMs?: number } | (() => never);

/** Um modelo falso que responde sempre o mesmo, ou lança. Devolve os pedidos que recebeu. */
export function modeloFalso(resposta: RespostaFalsa): { modelo: MockLanguageModelV4; pedidos: PedidoAoModelo[] } {
  const pedidos: PedidoAoModelo[] = [];
  const modelo = new MockLanguageModelV4({
    doGenerate: async (o) => {
      pedidos.push({ prompt: o.prompt, tools: o.tools, maxOutputTokens: o.maxOutputTokens, abortSignal: o.abortSignal });
      if (typeof resposta === "function") return resposta();
      const r = typeof resposta === "string" ? { texto: resposta } : resposta;
      // o atraso não ouve o aborto: a resposta chega depois do prazo, e o servidor a ignora
      if (r.atrasoMs) await new Promise((ok) => setTimeout(ok, r.atrasoMs));
      return {
        content: [{ type: "text" as const, text: r.texto }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: r.uso ?? uso(),
        response: { id: "req-1" },
        warnings: [],
      } as never;
    },
  });
  return { modelo, pedidos };
}

/** Um modelo falso que só termina com o aborto (a chamada presa no provedor). */
export function modeloPreso(): { modelo: MockLanguageModelV4; abortado: () => boolean } {
  let abortado = false;
  const modelo = new MockLanguageModelV4({
    doGenerate: (o) =>
      new Promise((_ok, erro) => {
        o.abortSignal?.addEventListener("abort", () => {
          abortado = true;
          erro(new Error("abortado"));
        });
      }),
  });
  return { modelo, abortado: () => abortado };
}

export type Rpc = { nome: string; args: Record<string, unknown> };

export const RESERVA_OK = { ok: true, reserva: "r1", prazo: "x", restantes: 9 };

/** Um preço da tabela, vigente, para o modelo pedido. */
export function preco(modelo: string, provedor = "anthropic") {
  return {
    id: `preco-${modelo}`,
    provedor,
    modelo,
    vigente_desde: "2026-01-01",
    a_partir_de_tokens: 0,
    entrada: 1,
    saida: 5,
    cache_leitura: null,
    cache_escrita: null,
    audio_por_minuto: null,
    por_mil_caracteres: null,
  };
}

export type OpcoesBancoIA = {
  /** as respostas da nina_ia_reservar, na ordem (a última se repete) */
  reservas?: unknown[];
  atrasoReservaMs?: number;
  /** a nina_ia_reservar lança este erro */
  erroReserva?: string;
  /** o registro só termina quando o teste soltar */
  registroPreso?: boolean;
  /** os preços da tabela */
  precos?: unknown[];
};

/** O banco falso do supabaseAdmin: as reservas, o registro e os preços. */
export function bancoIA(o: OpcoesBancoIA = {}) {
  const rpcs: Rpc[] = [];
  const reservas = [...(o.reservas ?? [RESERVA_OK])];
  let soltar: () => void = () => {};
  const falso = criarClienteFalso({
    rpc: (nome, args): Resposta | Promise<Resposta> | undefined => {
      rpcs.push({ nome, args });
      if (nome === "nina_ia_reservar") {
        if (o.erroReserva) return { data: null, error: { message: o.erroReserva } };
        const data = reservas.length > 1 ? reservas.shift() : reservas[0];
        const r = { data, error: null };
        return o.atrasoReservaMs ? new Promise((ok) => setTimeout(() => ok(r), o.atrasoReservaMs)) : r;
      }
      if (nome === "nina_ia_registrar") {
        const r = { data: { ok: true, repetida: false }, error: null };
        return o.registroPreso ? new Promise((ok) => (soltar = () => ok(r))) : r;
      }
      return undefined;
    },
    consulta: (c) => (c.tabela === "ia_precos" ? { data: o.precos ?? [], error: null } : undefined),
  });
  const registro = () => rpcs.find((r) => r.nome === "nina_ia_registrar");
  return {
    cliente: falso.cliente,
    rpcs,
    soltar: () => soltar(),
    reservas: () => rpcs.filter((r) => r.nome === "nina_ia_reservar"),
    registro,
    /** o registro vem depois da resposta (em segundo plano): espera ele chegar */
    esperarRegistro: () =>
      vi.waitFor(() => {
        if (!registro()) throw new Error("sem registro");
      }),
    linhas: () => (registro()?.args["p_chamadas"] as Record<string, unknown>[] | undefined) ?? [],
  };
}

/** O texto inteiro de um pedido ao modelo (as instruções e a mensagem). */
export function textoDoPrompt(p: PedidoAoModelo): string {
  return JSON.stringify(p.prompt);
}

/** O texto da mensagem da pessoa (a última do prompt), como foi ao modelo. */
export function mensagemDoPrompt(p: PedidoAoModelo): string {
  const msgs = p.prompt as { role: string; content: { type: string; text: string }[] | string }[];
  const ultima = msgs[msgs.length - 1]!;
  return typeof ultima.content === "string" ? ultima.content : ultima.content.map((c) => c.text).join("");
}
