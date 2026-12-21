// A Nina de ajuda do onboarding no servidor (spec, seção 4), com o
// modelo FALSO do AI SDK e o banco falso: só o admin, a fonte (o cérebro ou a IA do Lovable), a
// reserva antes do provedor, a troca para a IA do Lovable quando a chave é recusada, o registro do
// custo no finally e a resposta conferida. Nada vai a provedor nem a banco.
// @vitest-environment node
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { criarClienteFalso } from "../dados/testes/clienteFalso";
import { clienteDoUsuario } from "./__testes__/banco";
import type { ContextoAjuda } from "./ajuda";
import { estadoAjudaLogica, MODELO_LOVABLE_AJUDA, perguntarAjudaLogica } from "./ajuda.server";
import { CHAVE_APAGADA } from "./segredos";

const estado = vi.hoisted(() => ({
  chave: null as unknown,
  lovable: null as string | null,
  /** um modelo falso por provedor */
  modelos: {} as Record<string, unknown>,
  criados: [] as { provedor: string; modelo: string }[],
  admin: null as unknown,
  /** quanto a leitura da chave demora */
  atrasoChaveMs: 0,
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return estado.admin;
  },
}));
vi.mock("@/features/mensageria/ia/chaves.server", () => ({
  lerChaveUtilizavel: async () => {
    if (estado.atrasoChaveMs) await new Promise((r) => setTimeout(r, estado.atrasoChaveMs));
    return estado.chave;
  },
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

const CEREBRO = { id: "k1", provedor: "anthropic", modelo: "claude-opus-5-5", workspace_id: null, chave: "sk-segredo" };
const SEGREDO = "T3sTeAjUdAs3rv1d0rK3yF4k3xYz9Q";

const CONTEXTO: ContextoAjuda = {
  etapa: "conexao",
  gateway: "evolution",
  erro: { titulo: "O servidor respondeu, mas recusou a chave.", texto: "" },
  diagnostico: null,
};

function uso(entrada = 1000, saida = 50) {
  return {
    inputTokens: { total: entrada, noCache: entrada, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: saida, text: saida, reasoning: undefined },
  };
}

type Pedido = { prompt: unknown; tools: unknown; maxOutputTokens: number | undefined };

function modelo(provedor: string, resposta: string | (() => never)): Pedido[] {
  const pedidos: Pedido[] = [];
  estado.modelos[provedor] = new MockLanguageModelV4({
    doGenerate: async (o) => {
      pedidos.push({ prompt: o.prompt, tools: o.tools, maxOutputTokens: o.maxOutputTokens });
      if (typeof resposta === "function") return resposta();
      return {
        content: [{ type: "text" as const, text: resposta }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: uso(),
        warnings: [],
      } as never;
    },
  });
  return pedidos;
}

type Rpc = { nome: string; args: Record<string, unknown> };

function admin(reserva: unknown = { ok: true, pergunta: "p1", prazo: "x", teto: 50, usadas: 3, restantes: 47 }, atrasoReservaMs = 0) {
  const rpcs: Rpc[] = [];
  const falso = criarClienteFalso({
    rpc: (nome, args) => {
      rpcs.push({ nome, args });
      if (nome === "consultora_reservar") {
        const r = { data: reserva, error: null };
        return atrasoReservaMs ? new Promise((ok) => setTimeout(() => ok(r), atrasoReservaMs)) : r;
      }
      if (nome === "consultora_registrar") return { data: { ok: true, repetida: false }, error: null };
      if (nome === "consultora_uso") return { data: { teto: 50, usadas: 42, restantes: 8 }, error: null };
      return undefined;
    },
    consulta: (c) => (c.tabela === "ia_precos" ? { data: [], error: null } : undefined),
  });
  estado.admin = falso.cliente;
  return rpcs;
}

const ctx = (papel: "admin" | "atendente" = "admin") => ({
  supabase: clienteDoUsuario({ papel }).cliente as never,
  userId: "u1",
});

const registro = (rpcs: Rpc[]) => rpcs.find((r) => r.nome === "consultora_registrar");
/** O registro vem depois da resposta (em segundo plano): espera ele chegar. */
const esperarRegistro = (rpcs: Rpc[]) => vi.waitFor(() => expect(registro(rpcs)).toBeDefined());
const linhas = (rpcs: Rpc[]) => (registro(rpcs)!.args["p_chamadas"] as Record<string, unknown>[]) ?? [];

function textoDoPrompt(p: Pedido): string {
  return JSON.stringify(p.prompt);
}

beforeEach(() => {
  estado.atrasoChaveMs = 0;
  estado.chave = { ok: true, chave: CEREBRO, status: "ativa" };
  estado.lovable = null;
  estado.modelos = {};
  estado.criados = [];
});

describe("ajuda: o fluxo no servidor", () => {
  it("com a chave do cérebro: reserva antes, um passo sem ferramentas, registra o custo e devolve os guias", async () => {
    const rpcs = admin();
    const pedidos = modelo("anthropic", "Use o endereço com https.\n1. Abra o painel.\n[[guia:evolution]]");
    const r = await perguntarAjudaLogica(ctx(), { pergunta: "deu erro na chave", historico: [], contexto: CONTEXTO, geracao: 2, conta: "m1" });
    expect(r).toEqual({
      ok: true,
      texto: "Use o endereço com https.\n1. Abra o painel.",
      guias: ["evolution"],
      conferida: true,
      fonte: "cerebro",
      restantes: 47,
      geracao: 2,
    });
    await esperarRegistro(rpcs);
    expect(rpcs.map((x) => x.nome)).toEqual(["consultora_reservar", "consultora_registrar"]);
    expect(registro(rpcs)!.args["p_resultado"]).toBe("respondida");
    expect(linhas(rpcs).map((l) => [l["passo"], l["provedor"]])).toEqual([[1, "anthropic"]]);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.tools).toBeUndefined();
    // os dados da tela vão dentro de <dados>, com a etapa e o erro
    expect(textoDoPrompt(pedidos[0]!)).toContain("<dados>");
    expect(textoDoPrompt(pedidos[0]!)).toContain("recusou a chave");
  });

  it("sem chave do cérebro, dentro do Lovable: responde pela IA do Lovable e diz isso", async () => {
    estado.chave = { ok: false, motivo: "sem_chave" };
    estado.lovable = "lovable-chave-falsa";
    const rpcs = admin();
    modelo("lovable", "Escolha a IA do Lovable para começar sem chave.");
    const r = await perguntarAjudaLogica(ctx(), {
      pergunta: "qual escolho?",
      historico: [],
      contexto: { etapa: "cerebro", gateway: null, erro: null, diagnostico: null },
      geracao: 1,
      conta: "m1",
    });
    expect(r).toMatchObject({ ok: true, fonte: "lovable" });
    expect(estado.criados[0]).toEqual({ provedor: "lovable", modelo: MODELO_LOVABLE_AJUDA });
    await esperarRegistro(rpcs);
    expect(linhas(rpcs).map((l) => l["provedor"])).toEqual(["lovable"]);
  });

  it("sem chave e fora do Lovable: sem_ia, sem reservar", async () => {
    estado.chave = { ok: false, motivo: "sem_chave" };
    const rpcs = admin();
    const r = await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 0, conta: "m1" });
    expect(r).toEqual({ ok: false, erro: "sem_ia", geracao: 0 });
    expect(rpcs).toHaveLength(0);
  });

  it("a chave que não abre (cifra, banco) também cai na IA do Lovable", async () => {
    estado.chave = { ok: false, motivo: "cifra_invalida", id: "k1" };
    estado.lovable = "lovable-chave-falsa";
    admin();
    modelo("lovable", "Tudo certo.");
    expect(await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 0, conta: "m1" })).toMatchObject({
      ok: true,
      fonte: "lovable",
    });
  });

  it("atendente não usa a ajuda: sem_acesso, sem reservar", async () => {
    const rpcs = admin();
    const r = await perguntarAjudaLogica(ctx("atendente"), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 0, conta: "m1" });
    expect(r).toEqual({ ok: false, erro: "sem_acesso", geracao: 0 });
    expect(rpcs).toHaveLength(0);
  });

  it("a tela perguntou por outra conta (a sessão trocou em outra aba): sem_acesso, sem reservar nem chamar o modelo; a própria conta segue", async () => {
    const rpcs = admin();
    modelo("anthropic", "Pronto.");
    const outra = await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 0, conta: "m2" });
    expect(outra).toEqual({ ok: false, erro: "sem_acesso", geracao: 0 });
    expect(rpcs).toHaveLength(0);
    expect(estado.criados).toHaveLength(0);
    const propria = await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 1, conta: "m1" });
    expect(propria).toMatchObject({ ok: true, texto: "Pronto.", geracao: 1 });
    await esperarRegistro(rpcs);
  });

  it("a chave do cérebro recusada na hora: uma vez pela IA do Lovable, na mesma reserva", async () => {
    estado.lovable = "lovable-chave-falsa";
    const rpcs = admin();
    modelo("anthropic", () => {
      throw new APICallError({ message: "invalid x-api-key", url: "u", requestBodyValues: {}, statusCode: 401 });
    });
    modelo("lovable", "Pela IA do Lovable.");
    const r = await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 4, conta: "m1" });
    expect(r).toMatchObject({ ok: true, texto: "Pela IA do Lovable.", fonte: "lovable", geracao: 4 });
    expect(rpcs.filter((x) => x.nome === "consultora_reservar")).toHaveLength(1);
    await esperarRegistro(rpcs);
    expect(linhas(rpcs).map((l) => [l["passo"], l["provedor"]])).toEqual([[1, "lovable"]]);
  });

  it("erro que não é da chave não troca de fonte", async () => {
    estado.lovable = "lovable-chave-falsa";
    const rpcs = admin();
    modelo("anthropic", () => {
      throw new APICallError({ message: "overloaded", url: "u", requestBodyValues: {}, statusCode: 500 });
    });
    const lovable = modelo("lovable", "não devia");
    const r = await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 0, conta: "m1" });
    expect(r).toMatchObject({ ok: false, erro: "ia_indisponivel" });
    expect(lovable).toHaveLength(0);
    await esperarRegistro(rpcs);
    expect(registro(rpcs)!.args["p_resultado"]).toBe("falhou");
  });

  it("teto e ocupada: devolve sem chamar o provedor", async () => {
    admin({ ok: false, motivo: "teto", voltaEm: "2026-12-05T03:00:00Z" });
    const pedidos = modelo("anthropic", "x");
    expect(await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 0, conta: "m1" })).toEqual({
      ok: false,
      erro: "teto",
      geracao: 0,
      voltaEm: "2026-12-05T03:00:00Z",
      restantes: 0,
    });
    admin({ ok: false, motivo: "ocupada" });
    expect(await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 0, conta: "m1" }, { esperaOcupadaMs: 0 })).toMatchObject({
      erro: "ocupada",
    });
    expect(pedidos).toHaveLength(0);
  });

  it("a chave colada não vai ao modelo, e a que o modelo repetir não volta", async () => {
    admin();
    const pedidos = modelo("anthropic", `Não cole a chave ${SEGREDO} aqui.`);
    const r = await perguntarAjudaLogica(ctx(), {
      pergunta: `a minha chave é ${SEGREDO}`,
      historico: [{ pergunta: `antes: ${SEGREDO}`, resposta: "ok" }],
      contexto: CONTEXTO,
      geracao: 0,
      conta: "m1",
    });
    expect(textoDoPrompt(pedidos[0]!)).not.toContain(SEGREDO);
    expect(r.ok && r.texto).toBe(`Não cole a chave ${CHAVE_APAGADA} aqui.`);
  });

  it("a senha com aspas tipográficas ou colada ao marcador não chega ao provedor", async () => {
    admin();
    const pedidos = modelo("anthropic", "Ok.");
    await perguntarAjudaLogica(ctx(), {
      pergunta: "Senha: \u2018casa verde\u2019 e a outra senha=[chave apagada]girassol7",
      historico: [{ pergunta: "senha: \u201clua azul\u201d", resposta: "Escreva para fulano@exemplo.com.br" }],
      contexto: CONTEXTO,
      geracao: 0,
      conta: "m1",
    });
    const prompt = textoDoPrompt(pedidos[0]!);
    for (const vazado of ["casa verde", "girassol7", "lua azul", "fulano@exemplo.com.br"]) expect(prompt).not.toContain(vazado);
  });

  it("a senha com 'é' e aspas, o valor longo entre aspas e o rótulo do JSON não chegam ao provedor", async () => {
    admin();
    const pedidos = modelo("anthropic", "Ok.");
    const longo = Array.from({ length: 40 }, (_, i) => `trecho${i}`).join(" ");
    await perguntarAjudaLogica(ctx(), {
      pergunta: `senha é \u201ccasa verde7\u201d e o token: "${longo}"`,
      historico: [{ pergunta: '{"password": "lua azul", "apikey": "sol amarelo"}', resposta: "Ok." }],
      contexto: CONTEXTO,
      geracao: 0,
      conta: "m1",
    });
    const prompt = textoDoPrompt(pedidos[0]!);
    for (const vazado of ["casa verde7", "trecho39", "trecho0", "lua azul", "sol amarelo"]) expect(prompt, vazado).not.toContain(vazado);
  });

  it("o prazo conta desde a entrada: a reserva que demora deixa o modelo sem chamada, e a reserva é registrada como falhou", async () => {
    const rpcs = admin(undefined, 80);
    const pedidos = modelo("anthropic", "Ok.");
    const r = await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 0, conta: "m1" }, { prazoMs: 40 });
    expect(r).toMatchObject({ ok: false, erro: "demorou" });
    // nem o modelo é montado
    expect(estado.criados).toHaveLength(0);
    expect(pedidos).toHaveLength(0);
    await esperarRegistro(rpcs);
    expect(registro(rpcs)!.args["p_resultado"]).toBe("falhou");
  });

  it("o banco trava antes do modelo: o navegador recebe demorou no prazo, e o trabalho segue sem chamar o modelo", async () => {
    const rpcs = admin(undefined, 300);
    const pedidos = modelo("anthropic", "Ok.");
    const inicio = performance.now();
    const r = await perguntarAjudaLogica(
      ctx(),
      { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 7, conta: "m1" },
      { prazoMs: 40, folgaRespostaMs: 20 },
    );
    expect(r).toEqual({ ok: false, erro: "demorou", geracao: 7 });
    expect(performance.now() - inicio).toBeLessThan(250);
    // a reserva chega depois da resposta: o modelo não é chamado, e ela é registrada como falhou
    await esperarRegistro(rpcs);
    expect(registro(rpcs)!.args["p_resultado"]).toBe("falhou");
    expect(pedidos).toHaveLength(0);
  });

  it("ocupada enquanto a anterior registra o custo: espera um pouco e tenta de novo; ocupada de verdade continua ocupada", async () => {
    const ocupada = { data: { ok: false, motivo: "ocupada", prazo: "x" }, error: null };
    const livre = { data: { ok: true, pergunta: "p2", restantes: 8 }, error: null };
    let respostas = [ocupada, ocupada, livre];
    const rpcs: Rpc[] = [];
    const falso = criarClienteFalso({
      rpc: (nome, args) => {
        rpcs.push({ nome, args });
        if (nome === "consultora_reservar") return respostas.shift() ?? ocupada;
        if (nome === "consultora_registrar") return { data: { ok: true }, error: null };
        return undefined;
      },
      consulta: (c) => (c.tabela === "ia_precos" ? { data: [], error: null } : undefined),
    });
    estado.admin = falso.cliente;
    modelo("anthropic", "Segunda resposta.");
    const opcoes = { passoOcupadaMs: 5, esperaOcupadaMs: 60 };
    const r = await perguntarAjudaLogica(ctx(), { pergunta: "e agora?", historico: [], contexto: CONTEXTO, geracao: 2, conta: "m1" }, opcoes);
    expect(r).toMatchObject({ ok: true, texto: "Segunda resposta.", restantes: 8 });
    expect(rpcs.filter((x) => x.nome === "consultora_reservar")).toHaveLength(3);
    // a que segue ocupada além da espera volta como ocupada, sem chamar o modelo
    respostas = [];
    rpcs.length = 0;
    estado.criados = [];
    const r2 = await perguntarAjudaLogica(ctx(), { pergunta: "e agora?", historico: [], contexto: CONTEXTO, geracao: 3, conta: "m1" }, opcoes);
    expect(r2).toMatchObject({ ok: false, erro: "ocupada" });
    expect(rpcs.filter((x) => x.nome === "consultora_reservar").length).toBeGreaterThan(1);
    expect(estado.criados).toHaveLength(0);
  });

  it("a espera pela ocupada é contada no relógio: reservas lentas não a esticam", async () => {
    const ocupada = { data: { ok: false, motivo: "ocupada", prazo: "x" }, error: null };
    const rpcs: Rpc[] = [];
    const falso = criarClienteFalso({
      rpc: (nome, args) => {
        rpcs.push({ nome, args });
        if (nome === "consultora_reservar") return new Promise((ok) => setTimeout(() => ok(ocupada), 40));
        return undefined;
      },
      consulta: (c) => (c.tabela === "ia_precos" ? { data: [], error: null } : undefined),
    });
    estado.admin = falso.cliente;
    modelo("anthropic", "Nunca.");
    const inicio = performance.now();
    const r = await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 1, conta: "m1" }, {
      passoOcupadaMs: 5,
      esperaOcupadaMs: 60,
    });
    expect(r).toMatchObject({ ok: false, erro: "ocupada" });
    // pela soma das pausas seriam 13 reservas (uns 580 ms); pelo relógio, no máximo 3
    const reservas = rpcs.filter((x) => x.nome === "consultora_reservar").length;
    expect(reservas).toBeGreaterThanOrEqual(2);
    expect(reservas).toBeLessThanOrEqual(3);
    expect(performance.now() - inicio).toBeLessThan(400);
  });

  it("a resposta não espera o registro do custo", async () => {
    let soltar: () => void = () => {};
    const rpcs: Rpc[] = [];
    const falso = criarClienteFalso({
      rpc: (nome, args) => {
        rpcs.push({ nome, args });
        if (nome === "consultora_reservar") return { data: { ok: true, pergunta: "p1", restantes: 9 }, error: null };
        if (nome === "consultora_registrar") return new Promise((ok) => (soltar = () => ok({ data: { ok: true }, error: null })));
        return undefined;
      },
      consulta: (c) => (c.tabela === "ia_precos" ? { data: [], error: null } : undefined),
    });
    estado.admin = falso.cliente;
    modelo("anthropic", "Pronto.");
    // o registro só termina quando o teste soltar (o prazo do banco é maior que o do teste)
    const r = await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 1, conta: "m1" }, { prazoBancoMs: 60_000 });
    expect(r).toMatchObject({ ok: true, texto: "Pronto.", restantes: 9 });
    // a resposta chegou com o registro ainda pendente
    await esperarRegistro(rpcs);
    soltar();
  });

  it("a chave que demora a ser lida passa do prazo: nada é reservado nem chamado", async () => {
    const rpcs = admin();
    const pedidos = modelo("anthropic", "Ok.");
    estado.atrasoChaveMs = 80;
    const r = await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 0, conta: "m1" }, { prazoMs: 40 });
    expect(r).toMatchObject({ ok: false, erro: "demorou" });
    expect(pedidos).toHaveLength(0);
    expect(rpcs).toHaveLength(0);
  });

  it("resposta vazia vira a frase segura, com o guia que veio", async () => {
    admin();
    modelo("anthropic", "[[guia:evolution]]");
    const r = await perguntarAjudaLogica(ctx(), { pergunta: "oi", historico: [], contexto: CONTEXTO, geracao: 0, conta: "m1" });
    expect(r).toMatchObject({ ok: true, conferida: false, guias: ["evolution"] });
  });
});

describe("ajuda: o estado", () => {
  it("diz a fonte que a pergunta vai usar", async () => {
    admin();
    expect(await estadoAjudaLogica(ctx())).toEqual({ ok: true, disponivel: true, fonte: "cerebro", motivo: null, restantes: 8 });
    estado.chave = { ok: false, motivo: "sem_chave" };
    estado.lovable = "lovable-chave-falsa";
    expect(await estadoAjudaLogica(ctx())).toMatchObject({ disponivel: true, fonte: "lovable" });
    estado.lovable = null;
    expect(await estadoAjudaLogica(ctx())).toEqual({ ok: true, disponivel: false, fonte: null, motivo: "sem_ia", restantes: null });
  });

  it("atendente: sem_acesso", async () => {
    admin();
    expect(await estadoAjudaLogica(ctx("atendente"))).toEqual({ ok: false, erro: "sem_acesso" });
  });
});
