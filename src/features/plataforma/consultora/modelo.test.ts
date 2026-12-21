import { APICallError } from "ai";
import { describe, expect, it } from "vitest";

import {
  ehRecusaDoModelo,
  escolherModelo,
  claudeQueRaciocina,
  FOLGA_RACIOCINIO,
  LIMITE_SAIDA,
  MAX_SAIDA,
  opcoesDaConsultora,
} from "./modelo";

function erroHttp(statusCode: number, message: string, responseBody?: string) {
  return new APICallError({
    message,
    url: "https://provedor.exemplo/v1",
    requestBodyValues: {},
    statusCode,
    ...(responseBody ? { responseBody } : {}),
  });
}

describe("consultora: a escolha do modelo", () => {
  it("o mais barato do mesmo provedor do cérebro", () => {
    expect(escolherModelo("anthropic", "claude-opus-5-5")).toEqual({
      modelo: "claude-haiku-5-5",
      doCerebro: false,
    });
    expect(escolherModelo("openai", "gpt-6.1-sol")).toEqual({
      modelo: "gpt-6-luna",
      doCerebro: false,
    });
    // OpenRouter: empate de preço com o GPT-6 Luna; fica o recomendado
    expect(escolherModelo("openrouter", "google/gemini-3.8-flash")).toEqual({
      modelo: "anthropic/claude-haiku-5.5",
      doCerebro: false,
    });
  });

  it("o do cérebro quando ele já é o mais barato (ou empata)", () => {
    expect(escolherModelo("anthropic", "claude-haiku-5-5")).toEqual({
      modelo: "claude-haiku-5-5",
      doCerebro: true,
    });
    expect(escolherModelo("openrouter", "openai/gpt-6-luna")).toEqual({
      modelo: "openai/gpt-6-luna",
      doCerebro: true,
    });
  });

  it("modelo fora da lista: o mais barato da lista; provedor sem lista: o do cérebro", () => {
    expect(escolherModelo("openrouter", "meta/llama-qualquer").modelo).toBe(
      "anthropic/claude-haiku-5.5",
    );
    expect(escolherModelo("groq", "whisper-large")).toEqual({
      modelo: "whisper-large",
      doCerebro: true,
    });
  });

  it("o limite de saída: o texto, mais a folga do raciocínio, em todos os provedores (30/11 e 07/12/2026)", () => {
    expect(MAX_SAIDA).toBe(500);
    // os Claude 5.x também raciocinam sem que se peça, e o max_tokens conta o raciocínio
    expect(LIMITE_SAIDA).toBe(MAX_SAIDA + FOLGA_RACIOCINIO);
    expect(LIMITE_SAIDA).toBe(2000);
  });

  it("na OpenAI e na Anthropic, o raciocínio no low, com as opções do cérebro; nos outros, só as do cérebro", () => {
    expect(opcoesDaConsultora("openai", "gpt-6-luna", { openai: { store: false } })).toEqual({
      openai: { store: false, reasoningEffort: "low", reasoningSummary: null },
    });
    const anthropic = { anthropic: { cacheControl: { type: "ephemeral" } } };
    expect(opcoesDaConsultora("anthropic", "claude-haiku-5-5", anthropic)).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" }, effort: "low" },
    });
    // as opções do cérebro não mudam
    expect(anthropic).toEqual({ anthropic: { cacheControl: { type: "ephemeral" } } });
    expect(opcoesDaConsultora("anthropic", "claude-opus-5-5", {})).toEqual({ anthropic: { effort: "low" } });
    // o Haiku 4.5 recusa o effort: os Claude 4.x e os mais antigos ficam só com as do cérebro
    expect(opcoesDaConsultora("anthropic", "claude-haiku-4-5", anthropic)).toBe(anthropic);
    expect(opcoesDaConsultora("anthropic", "claude-3-5-haiku-20241022", anthropic)).toBe(anthropic);
    expect(opcoesDaConsultora("openrouter", "openai/gpt-6-luna", {})).toEqual({});
  });

  it("o Claude que raciocina sem que se peça: da versão 5 em diante, com ou sem o prefixo do gateway", () => {
    for (const id of [
      "claude-haiku-5-5",
      "anthropic/claude-haiku-5-5",
      "anthropic/claude-haiku-5.5",
      "claude-sonnet-5",
      "claude-sonnet-5-5",
      "claude-opus-5-5",
      "claude-fable-5-2",
      " claude-opus-5 ",
    ])
      expect(claudeQueRaciocina(id), id).toBe(true);
    for (const id of [
      "claude-haiku-4-5",
      "claude-haiku-4-5-20251001",
      "claude-sonnet-4-5-20250929",
      "claude-opus-4-8",
      "claude-3-5-haiku-20241022",
      "claude-3-haiku-20240307",
      "gpt-6-luna",
      "openai/gpt-6-luna",
      "",
      null,
      undefined,
    ])
      expect(claudeQueRaciocina(id), String(id)).toBe(false);
  });

  it("a recusa do modelo: 404, ou 400 que fala do modelo; a chave e o crédito não contam", () => {
    expect(ehRecusaDoModelo(erroHttp(404, "Not Found"))).toBe(true);
    expect(
      ehRecusaDoModelo(
        erroHttp(400, "Bad Request", '{"error":{"message":"model: claude-haiku-5-5 not allowed"}}'),
      ),
    ).toBe(true);
    expect(ehRecusaDoModelo(erroHttp(400, "max_tokens too large"))).toBe(false);
    expect(ehRecusaDoModelo(erroHttp(401, "invalid x-api-key"))).toBe(false);
    expect(ehRecusaDoModelo(erroHttp(402, "Payment required: model credits"))).toBe(false);
    expect(ehRecusaDoModelo(new Error("rede"))).toBe(false);
  });
});
