// O "Melhorar" no servidor (spec, seções 4.2, 5, 6.3 e 8, "Servidor"),
// com o modelo FALSO do AI SDK e o banco falso: quem pode e a conta (o admin nos tipos só dele), o
// segredo na entrada e na saída, o freio em memória, a reserva do uso melhorar e a espera de ocupada,
// a política de fontes (o so_cerebro nunca chega à IA do Lovable), a conferência, os prazos e o
// aborto, e o registro com resposta inválida e sem dados de uso. Nada vai a provedor nem a banco.
// @vitest-environment node
import { APICallError } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clienteDoUsuario } from "@/features/plataforma/consultora/__testes__/banco";
import { FOLGA_RACIOCINIO } from "@/features/plataforma/consultora/modelo";

import {
  bancoIA,
  CEREBRO,
  mensagemDoPrompt,
  modeloFalso,
  modeloPreso,
  preco,
  RESERVA_OK,
  usoFaltando,
  type RespostaFalsa,
} from "./__testes__/pedido-ia";
import { criarLimite } from "./limite";
import type { EntradaMelhorar, TipoMelhorar } from "./melhorar";
import { FREIO_MELHORAR_POR_MINUTO, melhorarTextoLogica, saidaDoMelhorar } from "./melhorar.server";

const estado = vi.hoisted(() => ({
  chave: null as unknown,
  lovable: null as string | null,
  modelos: {} as Record<string, unknown>,
  criados: [] as { provedor: string; modelo: string }[],
  admin: null as unknown,
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return estado.admin;
  },
}));
vi.mock("@/features/mensageria/ia/chaves.server", () => ({
  lerChaveUtilizavel: async () => estado.chave,
}));
vi.mock("@/features/ia/lovable.server", () => ({
  chaveDoLovable: () => estado.lovable,
}));
vi.mock("@/features/mensageria/ia/modelo.server", () => ({
  criarModelo: (chave: { provedor: string; modelo: string }) => {
    estado.criados.push({ provedor: chave.provedor, modelo: chave.modelo });
    return estado.modelos[chave.provedor];
  },
  opcoesDoProvedor: () => ({}),
}));

function modelo(provedor: string, resposta: RespostaFalsa) {
  const m = modeloFalso(resposta);
  estado.modelos[provedor] = m.modelo;
  return m.pedidos;
}

function banco(o: Parameters<typeof bancoIA>[0] = {}) {
  const b = bancoIA(o);
  estado.admin = b.cliente;
  return b;
}

const ctx = (papel: "admin" | "atendente" = "admin", membro?: { id: string; papel: "admin" | "atendente" } | null) => ({
  supabase: clienteDoUsuario({ papel, ...(membro !== undefined ? { membro } : {}) }).cliente as never,
  userId: "u1",
});

function entrada(tipo: TipoMelhorar = "mensagem_lead", texto = "oi quero saber do orçamento que mandei ontem", limite = 4_000): EntradaMelhorar {
  return { conta: "m1", tipo, texto, limite, campo: tipo === "resposta_onboarding" ? "preco" : null, geracao: 6 };
}

const BOM = '{"texto":"Oi! Quero saber do orçamento que mandei ontem.","dica":"Dica: diga o número do pedido"}';
const livre = { podePedir: () => true };
const melhorar = (e: EntradaMelhorar = entrada(), opcoes = {}, c = ctx()) => melhorarTextoLogica(c, e, { ...livre, ...opcoes });
const recusada401 = () => {
  throw new APICallError({ message: "invalid x-api-key", url: "u", requestBodyValues: {}, statusCode: 401 });
};

beforeEach(() => {
  estado.chave = { ok: true, chave: CEREBRO, status: "ativa" };
  estado.lovable = null;
  estado.modelos = {};
  estado.criados = [];
});

describe("melhorar: o fluxo", () => {
  it("o atendente melhora uma mensagem: reserva o uso melhorar antes, um pedido sem ferramentas, registra como respondida", async () => {
    const b = banco();
    const pedidos = modelo("anthropic", BOM);
    expect(await melhorar(entrada(), {}, ctx("atendente"))).toEqual({
      ok: true,
      texto: "Oi! Quero saber do orçamento que mandei ontem.",
      dica: "diga o número do pedido",
      fonte: "cerebro",
      geracao: 6,
    });
    expect(b.reservas()[0]!.args).toEqual({ p_membro: "m1", p_uso: "melhorar" });
    await b.esperarRegistro();
    expect(b.registro()!.args).toMatchObject({ p_reserva: "r1", p_resultado: "respondida" });
    expect(b.linhas().map((l) => [l["passo"], l["provedor"]])).toEqual([[1, "anthropic"]]);
    expect(pedidos[0]!.tools).toBeUndefined();
    // a saída: um terço do limite mais a dica, e a folga do raciocínio (também na Anthropic)
    expect(pedidos[0]!.maxOutputTokens).toBe(1_434 + FOLGA_RACIOCINIO);
    expect(saidaDoMelhorar(4_000)).toBe(1_434 + FOLGA_RACIOCINIO);
  });

  it("o texto vai só dentro de <dados>", async () => {
    banco();
    const pedidos = modelo("anthropic", BOM);
    await melhorar(entrada("observacao", "TEXTO_X cliente pediu desconto", 2_000));
    const m = mensagemDoPrompt(pedidos[0]!);
    const dentro = m.slice(m.indexOf("<dados>"), m.lastIndexOf("</dados>"));
    expect(dentro).toContain("TEXTO_X");
    expect(m.replace(dentro, "")).not.toContain("TEXTO_X");
  });
});

describe("melhorar: quem pode e a conta", () => {
  it("os tipos das telas só do admin recusam o atendente, sem reservar", async () => {
    const b = banco();
    modelo("anthropic", BOM);
    for (const tipo of [
      "texto_permissao",
      "contexto_ensinar",
      "contexto_campo",
      "instrucoes_agente",
      "passar_equipe_agente",
      "saudacao_agente",
      "resposta_onboarding",
    ] as const) {
      expect(await melhorar(entrada(tipo, "oi {nome} tudo bem", 300), {}, ctx("atendente")), tipo).toEqual({
        ok: false,
        erro: "sem_acesso",
        geracao: 6,
      });
    }
    // os tipos de leads são dos dois
    for (const tipo of ["mensagem_lead", "observacao", "pedido_ligacao", "objetivo_ligacao"] as const) {
      expect(await melhorar(entrada(tipo, "posso te ligar amanhã de manhã?", 500), {}, ctx("atendente")), tipo).not.toMatchObject({
        erro: "sem_acesso",
      });
    }
    expect(b.reservas()).toHaveLength(4);
  });

  it("sem membro e outra conta: sem_acesso, sem reservar nem chamar o modelo", async () => {
    const b = banco();
    modelo("anthropic", BOM);
    expect(await melhorar(entrada(), {}, ctx("admin", null))).toEqual({ ok: false, erro: "sem_acesso", geracao: 6 });
    expect(await melhorar({ ...entrada(), conta: "m2" })).toEqual({ ok: false, erro: "sem_acesso", geracao: 6 });
    expect(b.rpcs).toHaveLength(0);
    expect(estado.criados).toHaveLength(0);
  });
});

describe("melhorar: o segredo", () => {
  it("na entrada: o texto que o filtro mudaria é recusado, sem reservar nem chamar o modelo", async () => {
    const b = banco();
    modelo("anthropic", BOM);
    expect(await melhorar(entrada("observacao", "a senha do portal é senha=lua-azul-7", 2_000))).toEqual({
      ok: false,
      erro: "segredo",
      geracao: 6,
    });
    expect(b.rpcs).toHaveLength(0);
    expect(estado.criados).toHaveLength(0);
  });

  it("na saída: o resultado com algo parecido com chave é recusado e registrado como falhou", async () => {
    const b = banco();
    modelo("anthropic", '{"texto":"Use o token: abcDEF123456 para entrar.","dica":null}');
    expect(await melhorar()).toEqual({ ok: false, erro: "segredo", geracao: 6 });
    await b.esperarRegistro();
    expect(b.registro()!.args["p_resultado"]).toBe("falhou");
    expect(b.linhas()).toHaveLength(1);
  });
});

describe("melhorar: o freio em memória", () => {
  it("20 por minuto por conta; a recusa é ocupada, sem reservar", async () => {
    expect(FREIO_MELHORAR_POR_MINUTO).toBe(20);
    const b = banco();
    modelo("anthropic", BOM);
    expect(await melhorar(entrada(), { podePedir: () => false })).toEqual({ ok: false, erro: "ocupada", geracao: 6 });
    expect(b.rpcs).toHaveLength(0);
    const freio = criarLimite(1);
    expect(await melhorar(entrada(), { podePedir: freio })).toMatchObject({ ok: true });
    expect(await melhorar(entrada(), { podePedir: freio })).toMatchObject({ ok: false, erro: "ocupada" });
    expect(freio("m2")).toBe(true);
  });
});

describe("melhorar: a reserva", () => {
  it("teto e teto_membro voltam com a hora em que o dia vira, sem chamar o provedor", async () => {
    const pedidos = modelo("anthropic", BOM);
    banco({ reservas: [{ ok: false, motivo: "teto", voltaEm: "2026-12-08T03:00:00Z" }] });
    expect(await melhorar()).toEqual({ ok: false, erro: "teto", voltaEm: "2026-12-08T03:00:00Z", geracao: 6 });
    banco({ reservas: [{ ok: false, motivo: "teto_membro", voltaEm: "2026-12-08T03:00:00Z" }] });
    expect(await melhorar()).toEqual({ ok: false, erro: "teto_membro", voltaEm: "2026-12-08T03:00:00Z", geracao: 6 });
    expect(pedidos).toHaveLength(0);
  });

  it("ocupada enquanto o anterior registra: espera e tenta de novo; a reserva que falha no banco: falha", async () => {
    const ocupada = { ok: false, motivo: "ocupada", prazo: "x" };
    const b = banco({ reservas: [ocupada, RESERVA_OK] });
    modelo("anthropic", BOM);
    expect(await melhorar(entrada(), { passoOcupadaMs: 5, esperaOcupadaMs: 60 })).toMatchObject({ ok: true });
    expect(b.reservas()).toHaveLength(2);
    banco({ erroReserva: "parametro_invalido" });
    expect(await melhorar()).toEqual({ ok: false, erro: "falha", geracao: 6 });
  });
});

describe("melhorar: a política de fontes (o so_cerebro nunca chega à IA do Lovable)", () => {
  it("so_cerebro sem o cérebro, com a IA do Lovable no ambiente: sem_ia, sem reservar nem criar modelo", async () => {
    estado.chave = { ok: false, motivo: "sem_chave" };
    estado.lovable = "lovable-chave-falsa";
    const b = banco();
    modelo("lovable", BOM);
    for (const tipo of ["mensagem_lead", "observacao", "pedido_ligacao", "objetivo_ligacao"] as const) {
      expect(await melhorar(entrada(tipo, "posso te ligar amanhã de manhã?", 500)), tipo).toEqual({
        ok: false,
        erro: "sem_ia",
        geracao: 6,
      });
    }
    expect(b.rpcs).toHaveLength(0);
    expect(estado.criados).toHaveLength(0);
  });

  it("so_cerebro com a chave do cérebro recusada: ia_indisponivel, e a IA do Lovable não é chamada", async () => {
    estado.lovable = "lovable-chave-falsa";
    const b = banco();
    modelo("anthropic", recusada401);
    const lovable = modelo("lovable", BOM);
    expect(await melhorar()).toEqual({ ok: false, erro: "ia_indisponivel", geracao: 6 });
    expect(lovable).toHaveLength(0);
    expect(estado.criados.map((c) => c.provedor)).toEqual(["anthropic"]);
    await b.esperarRegistro();
    expect(b.registro()!.args["p_resultado"]).toBe("falhou");
  });

  it("so_cerebro com o cérebro na IA do Lovable: vai a ela (é para onde as conversas já vão)", async () => {
    estado.chave = { ok: true, chave: { ...CEREBRO, provedor: "lovable", modelo: "google/gemini-3-flash" }, status: "ativa" };
    banco();
    modelo("lovable", BOM);
    expect(await melhorar()).toMatchObject({ ok: true, fonte: "lovable" });
  });

  it("cerebro_e_reserva: a chave recusada cai na IA do Lovable, com 8 s sobrando", async () => {
    estado.lovable = "lovable-chave-falsa";
    banco();
    modelo("anthropic", recusada401);
    modelo("lovable", '{"texto":"Atendemos de segunda a sexta.","dica":null}');
    const e = entrada("contexto_campo", "atendemos de segunda a sexta", 2_000);
    expect(await melhorar(e)).toEqual({ ok: true, texto: "Atendemos de segunda a sexta.", dica: null, fonte: "lovable", geracao: 6 });
    // com menos de 8 s sobrando, não troca
    banco();
    estado.criados = [];
    expect(await melhorar(e, { prazoMs: 7_000 })).toMatchObject({ ok: false, erro: "ia_indisponivel" });
    expect(estado.criados.map((c) => c.provedor)).toEqual(["anthropic"]);
  });

  it("cerebro_e_reserva sem o cérebro: a IA do Lovable é a principal", async () => {
    estado.chave = { ok: false, motivo: "sem_chave" };
    estado.lovable = "lovable-chave-falsa";
    banco();
    modelo("lovable", '{"texto":"Oi, {nome}! Aqui é a equipe.","dica":null}');
    expect(await melhorar(entrada("saudacao_agente", "oi {nome} aqui é a equipe", 300))).toMatchObject({ ok: true, fonte: "lovable" });
  });
});

describe("melhorar: a conferência e o registro", () => {
  it("o resultado que não coube, a marca perdida e o JSON quebrado: o texto fica como estava, e a chamada entra no registro", async () => {
    for (const [e, texto, erro] of [
      [entrada("objetivo_ligacao", "confirmar a visita", 30), '{"texto":"Confirmar a visita de amanhã e o horário combinado."}', "nao_coube"],
      [entrada("saudacao_agente", "oi {nome} tudo bem", 300), '{"texto":"Oi! Tudo bem?"}', "ia_indisponivel"],
      [entrada(), "Oi! Quero saber do orçamento.", "ia_indisponivel"],
    ] as const) {
      const b = banco();
      modelo("anthropic", texto);
      expect(await melhorar(e)).toEqual({ ok: false, erro, geracao: 6 });
      await b.esperarRegistro();
      expect(b.registro()!.args["p_resultado"]).toBe("falhou");
      expect(b.linhas()).toHaveLength(1);
    }
  });

  it("sem dados de uso: a linha sem_preco, com o que falta nulo e o custo nulo, mesmo com o preço cadastrado", async () => {
    const b = banco({ precos: [preco("claude-haiku-5-5")] });
    modelo("anthropic", { texto: BOM, uso: usoFaltando(800) });
    expect(await melhorar()).toMatchObject({ ok: true });
    await b.esperarRegistro();
    expect(b.linhas()).toEqual([
      expect.objectContaining({ passo: 1, tokens_entrada: 800, tokens_saida: null, custo_usd: null, custo_origem: "sem_preco", preco_id: null }),
    ]);
  });
});

describe("melhorar: os prazos e o aborto", () => {
  it("o provedor preso: abortado no prazo, demorou, e a reserva registrada como falhou, sem chamadas", async () => {
    const b = banco();
    const m = modeloPreso();
    estado.modelos["anthropic"] = m.modelo;
    expect(await melhorar(entrada(), { prazoMs: 40 })).toEqual({ ok: false, erro: "demorou", geracao: 6 });
    expect(m.abortado()).toBe(true);
    await b.esperarRegistro();
    expect(b.registro()!.args).toMatchObject({ p_resultado: "falhou", p_chamadas: [] });
  });

  it("a resposta atrasada é ignorada", async () => {
    const b = banco();
    modelo("anthropic", { texto: BOM, atrasoMs: 120 });
    expect(await melhorar(entrada(), { prazoMs: 40, folgaRespostaMs: 300 })).toMatchObject({ ok: false, erro: "demorou" });
    await b.esperarRegistro();
    expect(b.registro()!.args).toMatchObject({ p_resultado: "falhou", p_chamadas: [] });
  });

  it("o prazo padrão: 12 s até 1.000 letras e 20 s acima (mais a folga da resposta)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      for (const [texto, prazo] of [
        ["a ".repeat(500), 12_000],
        ["a ".repeat(501), 20_000],
      ] as const) {
        banco({ atrasoReservaMs: 60_000 });
        modelo("anthropic", BOM);
        const p = melhorar(entrada("mensagem_lead", texto));
        let pronto = false;
        void p.then(() => (pronto = true));
        await vi.advanceTimersByTimeAsync(prazo + 500);
        expect(pronto, `${prazo}`).toBe(false);
        await vi.advanceTimersByTimeAsync(600);
        expect(await p).toMatchObject({ erro: "demorou" });
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
