// @vitest-environment node
// As portas de produção da linha (spec, seção 15.1): o ref (o da edge, que
// src/edge registra, ou o do site), a conferência das funções da edge (U7, W6, T31) e a fábrica,
// que só monta as portas reais com TEM_ADAPTADOR_TELEFONE ligado. O banco e o que já existe têm os
// testes de contrato contra o banco local (src/test/banco/telefone-adaptador.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const REF = "abcdefghijklmnopqrst";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock("./adaptador");
  vi.resetModules();
});

describe("a fábrica de produção", () => {
  it("com a constante desligada, null (o padrão até o commit de integração)", async () => {
    vi.doMock("./adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: false }));
    const { portasDeProducao, usarRefDaEdge } = await import("./padrao.server");
    usarRefDaEdge(() => REF);
    expect(await portasDeProducao()).toBeNull();
  });

  it("com a constante ligada, as portas reais; no site (sem registro), o ref do .env", async () => {
    vi.doMock("./adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: true }));
    const { portasDeProducao } = await import("./padrao.server");
    const { refDoSite } = await import("../endereco-site.server");
    const portas = await portasDeProducao();
    expect(portas).not.toBeNull();
    expect(Object.keys(portas!).sort()).toEqual(["banco", "edgePronta", "nina", "ref"]);
    expect(portas!.ref).toBe(refDoSite());
  });

  it("na edge, o ref que src/edge registra, lido a cada montagem", async () => {
    vi.doMock("./adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: true }));
    const { portasDeProducao, usarRefDaEdge } = await import("./padrao.server");
    let ref: string | null = REF;
    usarRefDaEdge(() => ref);
    expect((await portasDeProducao())!.ref).toBe(REF);
    ref = null;
    expect((await portasDeProducao())!.ref).toBeNull();
  });
});

describe("a conferência da edge nas portas reais", () => {
  /** A edge falsa: quem declara a telefonia no GET .../versao. */
  function edge(declaram: readonly string[]) {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (u: string | URL) => {
      const url = String(u);
      urls.push(url);
      const funcao = /functions\/v1\/([a-z-]+)\/versao$/.exec(url)?.[1] ?? "";
      const recursos = declaram.includes(funcao) ? ["telefonia"] : [];
      return new Response(JSON.stringify({ funcao, versao: "1", recursos }), { status: 200 });
    });
    return urls;
  }

  it("confere a nina-worker e a nina-ligacoes do ref; com `funcoes`, só elas; com `naHora`, sem a guarda", async () => {
    const { portasReais } = await import("./producao.server");
    const { esquecerConferenciaDaEdge } = await import("./edge-pronta");
    esquecerConferenciaDaEdge();
    const urls = edge(["nina-worker"]);
    const portas = portasReais(REF);
    expect(portas.ref).toBe(REF);
    expect(await portas.edgePronta()).toBe(false);
    expect(urls.sort()).toEqual([
      `https://${REF}.supabase.co/functions/v1/nina-ligacoes/versao`,
      `https://${REF}.supabase.co/functions/v1/nina-worker/versao`,
    ]);
    // a guardada vale sem naHora; naHora lê de novo
    urls.length = 0;
    expect(await portas.edgePronta()).toBe(false);
    expect(urls).toEqual([]);
    expect(await portas.edgePronta({ naHora: true })).toBe(false);
    expect(urls).toHaveLength(2);
    // o pós-chamada confere só a nina-worker (seção 9.5)
    urls.length = 0;
    expect(await portas.edgePronta({ funcoes: ["nina-worker"] })).toBe(true);
    expect(urls).toEqual([`https://${REF}.supabase.co/functions/v1/nina-worker/versao`]);
    esquecerConferenciaDaEdge();
  });

  it("sem ref, a edge conta como velha, sem pedido", async () => {
    const { portasReais } = await import("./producao.server");
    const urls = edge(["nina-worker", "nina-ligacoes"]);
    const portas = portasReais(null);
    expect(portas.ref).toBeNull();
    expect(await portas.edgePronta({ naHora: true })).toBe(false);
    expect(urls).toEqual([]);
  });
});
