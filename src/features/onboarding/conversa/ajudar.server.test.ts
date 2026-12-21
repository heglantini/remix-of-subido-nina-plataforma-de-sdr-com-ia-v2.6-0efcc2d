// A conversa com ajuda do onboarding no servidor (spec, seções 2.5,
// 6.3 e 8, "Servidor"), com o modelo FALSO do AI SDK e o banco falso: quem pode e a conta, o freio em
// memória, a reserva e a espera de ocupada, a saída presa ao pedido, a troca para a IA do Lovable, os
// prazos e o aborto, e o registro com resposta inválida e sem dados de uso. Nada vai a provedor nem
// a banco.
// @vitest-environment node
import { APICallError } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clienteDoUsuario } from "@/features/plataforma/consultora/__testes__/banco";
import { FOLGA_RACIOCINIO } from "@/features/plataforma/consultora/modelo";
import { CHAVE_APAGADA } from "@/features/plataforma/consultora/segredos";
import { criarLimite } from "@/features/servidor/limite";
import {
  bancoIA,
  CEREBRO,
  mensagemDoPrompt,
  modeloFalso,
  modeloPreso,
  preco,
  RESERVA_OK,
  textoDoPrompt,
  usoFaltando,
  type RespostaFalsa,
} from "@/features/servidor/__testes__/pedido-ia";

import { lerEntradaConversa, type EntradaConversa } from "./ajudar";
import { ajudarNaConversaLogica, FREIO_CONVERSA_POR_MINUTO, saidaDaConversa } from "./ajudar.server";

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

const ENVIAR: EntradaConversa = {
  conta: "m1",
  indice: 2,
  pedido: "enviar",
  texto: "uns duzentos reais",
  ajuda: [],
  respostas: { empresa_oferta: "Doceria da esquina, bolos" },
  geracao: 4,
};
const EXPLICAR: EntradaConversa = { ...ENVIAR, pedido: "explicar", texto: "" };

/** Sem o freio padrão (12 por minuto) entre um teste e outro. */
const livre = { podePedir: () => true };
const ajudar = (e: EntradaConversa, opcoes = {}, c = ctx()) => ajudarNaConversaLogica(c, e, { ...livre, ...opcoes });

beforeEach(() => {
  estado.chave = { ok: true, chave: CEREBRO, status: "ativa" };
  estado.lovable = null;
  estado.modelos = {};
  estado.criados = [];
});

describe("conversa: o fluxo", () => {
  it("enviar que é resposta: reserva o uso conversa antes, um pedido sem ferramentas e registra como respondida", async () => {
    const b = banco();
    const pedidos = modelo("anthropic", '{"tipo":"resposta"}');
    expect(await ajudar(ENVIAR)).toEqual({ ok: true, tipo: "resposta", geracao: 4 });
    await b.esperarRegistro();
    expect(b.rpcs.map((r) => r.nome)).toEqual(["nina_ia_reservar", "nina_ia_registrar"]);
    expect(b.reservas()[0]!.args).toEqual({ p_membro: "m1", p_uso: "conversa" });
    expect(b.registro()!.args).toMatchObject({ p_reserva: "r1", p_resultado: "respondida" });
    expect(b.linhas().map((l) => [l["passo"], l["provedor"]])).toEqual([[1, "anthropic"]]);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.tools).toBeUndefined();
    // o modelo barato do provedor, não o do cérebro
    expect(estado.criados[0]!.modelo).not.toBe(CEREBRO.modelo);
  });

  it("enviar que é dúvida, com a sugestão, e a síntese: a fala e a fonte", async () => {
    banco();
    modelo("anthropic", '{"tipo":"duvida","fala":"Faixa é o menor e o maior valor. Quanto cobra?","sugestao":"uns duzentos reais"}');
    expect(await ajudar(ENVIAR)).toEqual({
      ok: true,
      tipo: "duvida",
      fala: "Faixa é o menor e o maior valor. Quanto cobra?",
      sugestao: "uns duzentos reais",
      fonte: "cerebro",
      geracao: 4,
    });
    banco();
    modelo("anthropic", '```json\n{"tipo":"sintese","fala":"Posso usar assim?","sugestao":"Bolos e tortas"}\n```');
    expect(await ajudar({ ...ENVIAR, texto: "as duas" })).toMatchObject({ ok: true, tipo: "sintese", sugestao: "Bolos e tortas" });
  });

  it("explicar: a explicação, com a saída menor (300) que a do enviar (700)", async () => {
    banco();
    const pedidos = modelo("anthropic", '{"tipo":"explicacao","fala":"Aqui é quanto custa o que você vende."}');
    expect(await ajudar(EXPLICAR)).toEqual({
      ok: true,
      tipo: "explicacao",
      fala: "Aqui é quanto custa o que você vende.",
      fonte: "cerebro",
      geracao: 4,
    });
    banco();
    const doEnviar = modelo("anthropic", '{"tipo":"resposta"}');
    await ajudar(ENVIAR);
    // o texto, mais a folga do raciocínio, também na Anthropic (os Claude 5.x raciocinam sem que se peça)
    expect(pedidos[0]!.maxOutputTokens).toBe(300 + FOLGA_RACIOCINIO);
    expect(doEnviar[0]!.maxOutputTokens).toBe(700 + FOLGA_RACIOCINIO);
    expect(saidaDaConversa("enviar")).toBe(700 + FOLGA_RACIOCINIO);
    expect(saidaDaConversa("explicar")).toBe(300 + FOLGA_RACIOCINIO);
  });

  it("os dados da pessoa vão só dentro de <dados>, e a chave colada não chega ao modelo", async () => {
    banco();
    const pedidos = modelo("anthropic", '{"tipo":"resposta"}');
    const e = lerEntradaConversa({
      ...ENVIAR,
      texto: "MENSAGEM_X com token: abcDEF123456",
      ajuda: [{ de: "eu", texto: "AJUDA_X senha=lua-azul-7" }],
    });
    await ajudar(e);
    const mensagem = mensagemDoPrompt(pedidos[0]!);
    const dentro = mensagem.slice(mensagem.indexOf("<dados>"), mensagem.lastIndexOf("</dados>"));
    expect(dentro).toContain("MENSAGEM_X");
    expect(dentro).toContain("AJUDA_X");
    expect(mensagem.replace(dentro, "")).not.toMatch(/MENSAGEM_X|AJUDA_X/);
    expect(textoDoPrompt(pedidos[0]!)).not.toMatch(/abcDEF123456|lua-azul-7/);
    expect(textoDoPrompt(pedidos[0]!)).toContain(CHAVE_APAGADA);
  });
});

describe("conversa: quem pode e a conta", () => {
  it("atendente, sem membro e outra conta: sem_acesso, sem reservar nem chamar o modelo", async () => {
    const b = banco();
    modelo("anthropic", '{"tipo":"resposta"}');
    expect(await ajudar(ENVIAR, {}, ctx("atendente"))).toEqual({ ok: false, erro: "sem_acesso", geracao: 4 });
    expect(await ajudar(ENVIAR, {}, ctx("admin", null))).toEqual({ ok: false, erro: "sem_acesso", geracao: 4 });
    expect(await ajudar({ ...ENVIAR, conta: "m2" })).toEqual({ ok: false, erro: "sem_acesso", geracao: 4 });
    expect(b.rpcs).toHaveLength(0);
    expect(estado.criados).toHaveLength(0);
  });

  it("a reserva recusada por sem_acesso (o membro saiu no meio): sem_acesso", async () => {
    banco({ erroReserva: "sem_acesso" });
    const pedidos = modelo("anthropic", '{"tipo":"resposta"}');
    expect(await ajudar(ENVIAR)).toEqual({ ok: false, erro: "sem_acesso", geracao: 4 });
    expect(pedidos).toHaveLength(0);
  });
});

describe("conversa: o freio em memória", () => {
  it("12 por minuto por conta; a recusa é ocupada, sem reservar", async () => {
    expect(FREIO_CONVERSA_POR_MINUTO).toBe(12);
    const b = banco();
    modelo("anthropic", '{"tipo":"resposta"}');
    expect(await ajudar(ENVIAR, { podePedir: () => false })).toEqual({ ok: false, erro: "ocupada", geracao: 4 });
    expect(b.rpcs).toHaveLength(0);
    // o freio é por conta: a conta vem conferida, e é ela a chave do freio
    const contas: string[] = [];
    const freio = criarLimite(1);
    const podePedir = (c: string) => (contas.push(c), freio(c));
    expect(await ajudar(ENVIAR, { podePedir })).toMatchObject({ ok: true });
    expect(await ajudar(ENVIAR, { podePedir })).toMatchObject({ ok: false, erro: "ocupada" });
    expect(contas).toEqual(["m1", "m1"]);
  });
});

describe("conversa: a reserva", () => {
  it("teto: devolve sem chamar o provedor; o teto_membro (que a conversa não tem) também vira teto", async () => {
    banco({ reservas: [{ ok: false, motivo: "teto", voltaEm: "2026-12-08T03:00:00Z" }] });
    const pedidos = modelo("anthropic", '{"tipo":"resposta"}');
    expect(await ajudar(ENVIAR)).toEqual({ ok: false, erro: "teto", voltaEm: "2026-12-08T03:00:00Z", geracao: 4 });
    banco({ reservas: [{ ok: false, motivo: "teto_membro", voltaEm: "2026-12-08T03:00:00Z" }] });
    expect(await ajudar(ENVIAR)).toMatchObject({ ok: false, erro: "teto" });
    expect(pedidos).toHaveLength(0);
  });

  it("ocupada enquanto a anterior registra: espera e tenta de novo; ocupada de verdade continua ocupada", async () => {
    const ocupada = { ok: false, motivo: "ocupada", prazo: "x" };
    let b = banco({ reservas: [ocupada, ocupada, RESERVA_OK] });
    modelo("anthropic", '{"tipo":"resposta"}');
    const opcoes = { passoOcupadaMs: 5, esperaOcupadaMs: 60 };
    expect(await ajudar(ENVIAR, opcoes)).toMatchObject({ ok: true, tipo: "resposta" });
    expect(b.reservas()).toHaveLength(3);
    b = banco({ reservas: [ocupada] });
    estado.criados = [];
    expect(await ajudar(ENVIAR, opcoes)).toEqual({ ok: false, erro: "ocupada", geracao: 4 });
    expect(b.reservas().length).toBeGreaterThan(1);
    expect(estado.criados).toHaveLength(0);
  });

  it("sem chave e fora do Lovable: sem_ia, sem reservar", async () => {
    estado.chave = { ok: false, motivo: "sem_chave" };
    const b = banco();
    expect(await ajudar(ENVIAR)).toEqual({ ok: false, erro: "sem_ia", geracao: 4 });
    expect(b.rpcs).toHaveLength(0);
  });
});

describe("conversa: a política cerebro_e_reserva", () => {
  it("sem chave do cérebro, dentro do Lovable: responde pela IA do Lovable e diz isso", async () => {
    estado.chave = { ok: false, motivo: "sem_chave" };
    estado.lovable = "lovable-chave-falsa";
    const b = banco();
    modelo("lovable", '{"tipo":"explicacao","fala":"Aqui é o preço."}');
    expect(await ajudar(EXPLICAR)).toMatchObject({ ok: true, fonte: "lovable" });
    await b.esperarRegistro();
    expect(b.linhas().map((l) => l["provedor"])).toEqual(["lovable"]);
  });

  it("a chave do cérebro recusada na hora: uma vez pela IA do Lovable, na mesma reserva", async () => {
    estado.lovable = "lovable-chave-falsa";
    const b = banco();
    modelo("anthropic", () => {
      throw new APICallError({ message: "invalid x-api-key", url: "u", requestBodyValues: {}, statusCode: 401 });
    });
    modelo("lovable", '{"tipo":"resposta"}');
    expect(await ajudar(ENVIAR)).toEqual({ ok: true, tipo: "resposta", geracao: 4 });
    expect(b.reservas()).toHaveLength(1);
    await b.esperarRegistro();
    expect(b.linhas().map((l) => [l["passo"], l["provedor"]])).toEqual([[1, "lovable"]]);
  });

  it("sem tempo para a IA do Lovable (menos de 4 s no enviar): ia_indisponivel", async () => {
    estado.lovable = "lovable-chave-falsa";
    banco();
    modelo("anthropic", () => {
      throw new APICallError({ message: "invalid x-api-key", url: "u", requestBodyValues: {}, statusCode: 401 });
    });
    const lovable = modelo("lovable", '{"tipo":"resposta"}');
    expect(await ajudar(ENVIAR, { prazoMs: 3_000 })).toMatchObject({ ok: false, erro: "ia_indisponivel" });
    expect(lovable).toHaveLength(0);
  });
});

describe("conversa: a saída presa ao pedido e o registro", () => {
  it("o explicar que volta resposta, a síntese sem sugestão e o JSON quebrado: ia_indisponivel, registrado como falhou com a chamada", async () => {
    for (const [e, texto] of [
      [EXPLICAR, '{"tipo":"resposta"}'],
      [ENVIAR, '{"tipo":"sintese","fala":"Posso?"}'],
      [ENVIAR, '{"tipo":"duvida","fala":'],
      [ENVIAR, '{"tipo":"duvida","fala":"   "}'],
    ] as const) {
      const b = banco();
      modelo("anthropic", texto);
      expect(await ajudar(e)).toEqual({ ok: false, erro: "ia_indisponivel", geracao: 4 });
      await b.esperarRegistro();
      expect(b.registro()!.args["p_resultado"]).toBe("falhou");
      // a resposta inválida também custou: entra no registro
      expect(b.linhas()).toHaveLength(1);
    }
  });

  it("sem dados de uso: a linha sem_preco, com os tokens nulos e o custo nulo, mesmo com o preço cadastrado", async () => {
    const b = banco({ precos: [preco("claude-haiku-5-5")] });
    modelo("anthropic", { texto: '{"tipo":"resposta"}', uso: usoFaltando() });
    expect(await ajudar(ENVIAR)).toMatchObject({ ok: true });
    await b.esperarRegistro();
    expect(b.registro()!.args["p_resultado"]).toBe("respondida");
    expect(b.linhas()).toEqual([
      expect.objectContaining({
        passo: 1,
        provedor: "anthropic",
        tokens_entrada: null,
        tokens_saida: null,
        custo_usd: null,
        custo_origem: "sem_preco",
        preco_id: null,
        request_id: "req-1",
      }),
    ]);
  });

  it("a resposta não espera o registro do custo", async () => {
    const b = banco({ registroPreso: true });
    modelo("anthropic", '{"tipo":"resposta"}');
    expect(await ajudar(ENVIAR, { prazoBancoMs: 60_000 })).toMatchObject({ ok: true });
    await b.esperarRegistro();
    b.soltar();
  });
});

describe("conversa: os prazos e o aborto", () => {
  it("o provedor preso: o pedido é abortado no prazo, o navegador recebe demorou, e a reserva é registrada como falhou", async () => {
    const b = banco();
    const m = modeloPreso();
    estado.modelos["anthropic"] = m.modelo;
    const inicio = performance.now();
    expect(await ajudar(ENVIAR, { prazoMs: 40 })).toEqual({ ok: false, erro: "demorou", geracao: 4 });
    expect(performance.now() - inicio).toBeLessThan(1_000);
    expect(m.abortado()).toBe(true);
    await b.esperarRegistro();
    expect(b.registro()!.args).toMatchObject({ p_resultado: "falhou", p_chamadas: [] });
  });

  it("a resposta que chega depois do prazo é ignorada e não entra no registro", async () => {
    const b = banco();
    modelo("anthropic", { texto: '{"tipo":"resposta"}', atrasoMs: 120 });
    expect(await ajudar(ENVIAR, { prazoMs: 40, folgaRespostaMs: 300 })).toMatchObject({ ok: false, erro: "demorou" });
    await b.esperarRegistro();
    expect(b.registro()!.args).toMatchObject({ p_resultado: "falhou", p_chamadas: [] });
  });

  it("o banco trava antes do modelo: demorou no prazo mais a folga, e o trabalho segue sem chamar o modelo", async () => {
    const b = banco({ atrasoReservaMs: 300 });
    const pedidos = modelo("anthropic", '{"tipo":"resposta"}');
    const inicio = performance.now();
    expect(await ajudar(ENVIAR, { prazoMs: 40, folgaRespostaMs: 20 })).toEqual({ ok: false, erro: "demorou", geracao: 4 });
    expect(performance.now() - inicio).toBeLessThan(250);
    await b.esperarRegistro();
    expect(b.registro()!.args["p_resultado"]).toBe("falhou");
    expect(pedidos).toHaveLength(0);
  });

  it("os prazos padrão do servidor: o enviar aborta aos 10 s e o explicar aos 12 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      // o AbortSignal.timeout não segue o relógio falso: confere só o prazo da resposta ao navegador
      banco({ atrasoReservaMs: 60_000 });
      modelo("anthropic", '{"tipo":"resposta"}');
      const enviar = ajudar(ENVIAR);
      let pronto = false;
      void enviar.then(() => (pronto = true));
      await vi.advanceTimersByTimeAsync(10_500);
      expect(pronto).toBe(false);
      await vi.advanceTimersByTimeAsync(600);
      expect(await enviar).toMatchObject({ erro: "demorou" });
      const explicar = ajudar(EXPLICAR);
      let pronto2 = false;
      void explicar.then(() => (pronto2 = true));
      await vi.advanceTimersByTimeAsync(12_500);
      expect(pronto2).toBe(false);
      await vi.advanceTimersByTimeAsync(600);
      expect(await explicar).toMatchObject({ erro: "demorou" });
    } finally {
      vi.useRealTimers();
    }
  });
});
