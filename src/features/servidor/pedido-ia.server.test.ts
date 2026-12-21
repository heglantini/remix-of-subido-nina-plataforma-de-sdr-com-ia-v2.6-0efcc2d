// O que a conversa com ajuda e o "Melhorar" têm em comum no servidor
// (spec, seções 5.1 e 6.3): a política de fontes de cada texto
// (fontesDoTexto, ao lado do escolherFontes, que não muda) e o adaptador de custo (linhasDoRegistro).
// Com o banco falso: nada vai a provedor nem a banco.
// @vitest-environment node
import type { LanguageModelUsage } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { escolherFontes, fontesDoTexto } from "@/features/plataforma/consultora/ajuda.server";

import { bancoIA, CEREBRO, preco } from "./__testes__/pedido-ia";
import { linhasDoRegistro, type Chamada } from "./pedido-ia.server";

const estado = vi.hoisted(() => ({
  chave: null as unknown,
  lovable: null as string | null,
  admin: null as unknown,
  quebrarChave: false,
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return estado.admin;
  },
}));
vi.mock("@/features/mensageria/ia/chaves.server", () => ({
  lerChaveUtilizavel: async () => {
    if (estado.quebrarChave) throw new Error("banco_ler_chave");
    return estado.chave;
  },
}));
vi.mock("@/features/ia/lovable.server", () => ({
  chaveDoLovable: () => estado.lovable,
}));

beforeEach(() => {
  estado.chave = { ok: true, chave: CEREBRO, status: "ativa" };
  estado.lovable = null;
  estado.quebrarChave = false;
  estado.admin = bancoIA().cliente;
});

describe("a política de fontes (seção 5.1)", () => {
  it("so_cerebro: só o cérebro, sem reserva, mesmo com a IA do Lovable no ambiente", async () => {
    estado.lovable = "lovable-chave-falsa";
    const f = await fontesDoTexto("so_cerebro");
    expect(f?.principal).toMatchObject({ fonte: "cerebro", chave: { provedor: "anthropic" } });
    expect(f?.reserva).toBeNull();
  });

  it("so_cerebro: sem a chave do cérebro, nenhuma fonte (sem_ia), e nunca a IA do Lovable no lugar", async () => {
    estado.lovable = "lovable-chave-falsa";
    for (const lida of [
      { ok: false, motivo: "sem_chave" },
      { ok: false, motivo: "chave_fora_de_uso", id: "k1" },
      { ok: false, motivo: "cifra_invalida", id: "k1" },
    ]) {
      estado.chave = lida;
      expect(await fontesDoTexto("so_cerebro")).toBeNull();
    }
    estado.quebrarChave = true;
    expect(await fontesDoTexto("so_cerebro")).toBeNull();
  });

  it("so_cerebro: provedor fora dos de texto, nenhuma fonte", async () => {
    estado.lovable = "lovable-chave-falsa";
    estado.chave = { ok: true, chave: { ...CEREBRO, provedor: "groq" }, status: "ativa" };
    expect(await fontesDoTexto("so_cerebro")).toBeNull();
  });

  it("so_cerebro: a chave sem crédito continua sendo o cérebro (a falha volta como ia_indisponivel)", async () => {
    estado.lovable = "lovable-chave-falsa";
    estado.chave = { ok: true, chave: CEREBRO, status: "sem_credito" };
    const f = await fontesDoTexto("so_cerebro");
    expect(f).toEqual({ principal: { chave: CEREBRO, fonte: "cerebro" }, reserva: null });
  });

  it("so_cerebro: o cérebro que já é a IA do Lovable vale (é para onde as conversas vão)", async () => {
    const doLovable = { ...CEREBRO, provedor: "lovable", modelo: "google/gemini-3-flash" };
    estado.chave = { ok: true, chave: doLovable, status: "ativa" };
    const f = await fontesDoTexto("so_cerebro");
    expect(f).toEqual({ principal: { chave: doLovable, fonte: "lovable" }, reserva: null });
  });

  it("cerebro_e_reserva: é a escolha de hoje (escolherFontes)", async () => {
    estado.lovable = "lovable-chave-falsa";
    expect(await fontesDoTexto("cerebro_e_reserva")).toEqual(await escolherFontes());
    expect((await fontesDoTexto("cerebro_e_reserva"))?.reserva?.fonte).toBe("lovable");
    estado.chave = { ok: false, motivo: "sem_chave" };
    expect((await fontesDoTexto("cerebro_e_reserva"))?.principal.fonte).toBe("lovable");
    estado.chave = { ok: true, chave: CEREBRO, status: "sem_credito" };
    expect((await fontesDoTexto("cerebro_e_reserva"))?.principal.fonte).toBe("lovable");
    estado.lovable = null;
    estado.chave = { ok: false, motivo: "sem_chave" };
    expect(await fontesDoTexto("cerebro_e_reserva")).toBeNull();
  });
});

function chamada(modelo: string, u: Partial<LanguageModelUsage>, provedor: Chamada["provedor"] = "anthropic"): Chamada {
  return {
    provedor,
    usado: {
      modelo,
      passo: {
        usage: {
          inputTokens: undefined,
          inputTokenDetails: { noCacheTokens: undefined, cacheReadTokens: undefined, cacheWriteTokens: undefined },
          outputTokens: undefined,
          outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
          totalTokens: undefined,
          ...u,
        },
        providerMetadata: undefined,
        response: { id: `req-${modelo}`, headers: {} },
      },
    },
  };
}

describe("o adaptador de custo (seção 6.3)", () => {
  it("uso completo vai ao linhasDeCusto: o preço da tabela, os tokens e o custo", async () => {
    estado.admin = bancoIA({ precos: [preco("claude-haiku-5-5")] }).cliente;
    const [l] = (await linhasDoRegistro([chamada("claude-haiku-5-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 })])) as Record<
      string,
      unknown
    >[];
    expect(l).toMatchObject({
      provedor: "anthropic",
      modelo: "claude-haiku-5-5",
      passo: 1,
      tokens_entrada: 1_000_000,
      tokens_saida: 1_000_000,
      custo_usd: 6,
      custo_origem: "tabela",
      preco_id: "preco-claude-haiku-5-5",
      request_id: "req-claude-haiku-5-5",
    });
  });

  it("sem uso, com uso parcial e com preço cadastrado: sem_preco e custo nulo, e o que falta fica nulo", async () => {
    estado.admin = bancoIA({ precos: [preco("claude-haiku-5-5")] }).cliente;
    const linhas = (await linhasDoRegistro([
      chamada("claude-haiku-5-5", {}),
      chamada("claude-haiku-5-5", { inputTokens: 900 }),
      chamada("claude-haiku-5-5", { outputTokens: 40, raw: { output_tokens: 40 } as never }),
    ])) as Record<string, unknown>[];
    for (const l of linhas) {
      expect(l["custo_usd"]).toBeNull();
      expect(l["custo_origem"]).toBe("sem_preco");
      expect(l["preco_id"]).toBeNull();
      expect(l["provedor"]).toBe("anthropic");
      expect(l["modelo"]).toBe("claude-haiku-5-5");
      expect(l["request_id"]).toBe("req-claude-haiku-5-5");
    }
    expect(linhas.map((l) => [l["tokens_entrada"], l["tokens_saida"]])).toEqual([
      [null, null],
      [900, null],
      [null, 40],
    ]);
    // a falta não vira zero
    expect(linhas.map((l) => l["tokens_raciocinio"])).toEqual([null, null, null]);
    expect(linhas[2]!["uso_bruto"]).toEqual({ output_tokens: 40 });
  });

  it("as linhas são numeradas de 1 em diante na ordem das chamadas, misturando os dois caminhos, até 8", async () => {
    estado.admin = bancoIA({ precos: [] }).cliente;
    const linhas = (await linhasDoRegistro([
      chamada("claude-haiku-5-5", { inputTokens: 10, outputTokens: 5 }),
      chamada("claude-opus-5-5", {}),
      chamada("modelo-x", { inputTokens: 1, outputTokens: 1 }, "lovable"),
    ])) as Record<string, unknown>[];
    expect(linhas.map((l) => [l["passo"], l["modelo"], l["custo_origem"]])).toEqual([
      [1, "claude-haiku-5-5", "sem_preco"],
      [2, "claude-opus-5-5", "sem_preco"],
      [3, "modelo-x", "sem_preco"],
    ]);
    // com uso completo e sem preço, o linhasDeCusto põe zero onde não falta nada: os tokens vieram
    expect(linhas[0]).toMatchObject({ tokens_entrada: 10, tokens_saida: 5 });
    const muitas = await linhasDoRegistro(Array.from({ length: 10 }, () => chamada("m", {})));
    expect(muitas.map((l) => (l as Record<string, unknown>)["passo"])).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});
