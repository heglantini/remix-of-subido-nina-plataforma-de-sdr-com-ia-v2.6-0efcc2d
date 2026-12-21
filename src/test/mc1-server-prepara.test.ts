import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A entrada do servidor (src/server.ts) e a cópia que se prepara sozinha (spec-motor-acordado,
// decisão 1) e registra o endereço do motor na edge (spec, §3): cada instância
// pede prepararCopia() e motor_endereco_edge(ref do .env) juntos até os dois darem certo (no máximo
// 1 vez a cada 30 s), com teto de 2 s na página e sem espera na API, sem quebrar nem atrasar mais
// que isso a resposta. A entrada do TanStack e o motor são falsos; o adaptador do site
// (motor-site.server.ts) é o de verdade.
const m = vi.hoisted(() => ({
  fetch: vi.fn(),
  rpc: vi.fn(),
  abortSignal: vi.fn(),
  prepararCopia: vi.fn(),
  garantirEnderecoEdge: vi.fn(),
  tocarMotor: vi.fn(),
  processarWorker: vi.fn(),
  processarLigacao: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: m.rpc } }));
vi.mock("@tanstack/react-start/server-entry", () => ({ default: { fetch: m.fetch } }));
vi.mock("@/features/mensageria/nucleo/worker.server", () => ({
  processarWorker: m.processarWorker,
}));
vi.mock("@/features/mensageria/ligacoes/rotas.server", () => ({
  processarLigacao: m.processarLigacao,
}));
vi.mock("@/features/mensageria/nucleo/motor.server", () => ({
  prepararCopia: m.prepararCopia,
  garantirEnderecoEdge: m.garantirEnderecoEdge,
  tocarMotor: m.tocarMotor,
}));

const REF_SITE = import.meta.env["VITE_SUPABASE_PROJECT_ID"] as string;

type Entrada = { fetch: (r: Request, env: unknown, ctx: unknown) => Promise<Response> };
/** Um módulo novo por teste: o "já preparei" é de cada instância. */
let entrada: Entrada;

const pedido = () => new Request("https://nina.exemplo.com/app");

beforeEach(async () => {
  m.rpc.mockReset().mockReturnValue({ abortSignal: m.abortSignal });
  m.abortSignal.mockReset().mockResolvedValue({ data: { modo: "normal" }, error: null });
  m.fetch.mockReset().mockImplementation(async () => new Response("pagina", { status: 200 }));
  m.prepararCopia.mockReset().mockResolvedValue("pronta");
  m.garantirEnderecoEdge.mockReset().mockResolvedValue(true);
  m.tocarMotor.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.resetModules();
  entrada = (await import("@/server")).default as Entrada;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("src/server.ts: distribuição, primeiro cadastro e instalação com motor", () => {
  it("prepara e registra a edge uma vez só por instância, em várias requisições, quando dá certo", async () => {
    for (let i = 0; i < 3; i++) {
      const r = await entrada.fetch(pedido(), {}, {});
      expect(r.status).toBe(200);
      expect(await r.text()).toBe("pagina");
    }
    expect(m.prepararCopia).toHaveBeenCalledTimes(1);
    // o endereço da nina-worker do ref do .env, nunca do pedido (nina.exemplo.com)
    expect(m.garantirEnderecoEdge).toHaveBeenCalledTimes(1);
    expect(m.garantirEnderecoEdge).toHaveBeenCalledWith(REF_SITE);
    expect(m.fetch).toHaveBeenCalledTimes(3);
    // o preparo não é toque: nada de acordar o motor
    expect(m.tocarMotor).not.toHaveBeenCalled();
  });

  it.each([
    ["devolve false", () => m.garantirEnderecoEdge.mockResolvedValueOnce(false)],
    ["lança", () => m.garantirEnderecoEdge.mockRejectedValueOnce(new Error("rede"))],
  ])(
    "o registro que %s não fica lembrado: os dois são pedidos de novo 30 s depois",
    async (_caso, falhar) => {
      let agora = Date.parse("2026-11-03T12:00:00Z");
      vi.spyOn(Date, "now").mockImplementation(() => agora);
      falhar();
      expect((await entrada.fetch(pedido(), {}, {})).status).toBe(200);
      agora += 29_999;
      await entrada.fetch(pedido(), {}, {});
      expect(m.garantirEnderecoEdge).toHaveBeenCalledTimes(1);
      agora += 1;
      await entrada.fetch(pedido(), {}, {});
      expect(m.garantirEnderecoEdge).toHaveBeenCalledTimes(2);
      expect(m.prepararCopia).toHaveBeenCalledTimes(2);
      // com os dois certos, nunca mais
      agora += 60 * 60 * 1000;
      await entrada.fetch(pedido(), {}, {});
      expect(m.garantirEnderecoEdge).toHaveBeenCalledTimes(2);
    },
  );

  it("o registro que não volta também segura a página no máximo 2 s", async () => {
    vi.useFakeTimers();
    m.garantirEnderecoEdge.mockReturnValue(new Promise(() => {}));
    let respondeu = false;
    const primeira = entrada.fetch(pedido(), {}, {}).then((r) => ((respondeu = true), r));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(respondeu).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await primeira).status).toBe(200);
  });

  it.each([
    ["VITE_SUPABASE_PROJECT_ID", "ref-invalido"],
    ["VITE_SUPABASE_URL", "http://exemplo.invalid"],
    ["VITE_SUPABASE_URL", "https://exemplo.invalid"],
    ["VITE_SUPABASE_URL", "https://c--abc-prod.lovable.cloud"],
    ["SUPABASE_URL", "http://" + REF_SITE + ".supabase.co"],
    ["SUPABASE_URL", "https://c--00000000-0000-0000-0000-000000000000-prod.lovable.cloud"],
    ["SUPABASE_URL", "https://c--fc926069-5e18-4c8d-89a1-ab87d06d7baa-prod.lovable.cloud"],
    ["SUPABASE_PROJECT_ID", "outra123456789012345"],
    ["SUPABASE_URL", "https://outra123456789012345.supabase.co"],
  ])("sem um ref coerente em %s, não consulta nem prepara", async (nome, valor) => {
    vi.stubEnv(nome, valor);
    expect((await entrada.fetch(pedido(), {}, {})).status).toBe(503);
    expect(m.rpc).not.toHaveBeenCalled();
    expect(m.prepararCopia).not.toHaveBeenCalled();
    expect(m.garantirEnderecoEdge).not.toHaveBeenCalled();
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it("na visita à instalação vazia, o cadastro pode abrir sem preparar nem registrar o motor", async () => {
    m.abortSignal.mockResolvedValueOnce({ data: { modo: "nova" }, error: null });
    m.fetch.mockResolvedValueOnce(
      new Response("pagina", {
        headers: { "content-type": "text/html", "cache-control": "public", "x-teste": "ok" },
      }),
    );
    const r = await entrada.fetch(new Request("https://site.invalid/criar-conta"), {}, {});
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(r.headers.get("x-teste")).toBe("ok");
    expect(await r.text()).toBe("pagina");
    expect(m.prepararCopia).not.toHaveBeenCalled();
    expect(m.garantirEnderecoEdge).not.toHaveBeenCalled();
    await entrada.fetch(pedido(), {}, {});
    expect(m.prepararCopia).toHaveBeenCalledOnce();
  });

  it("em uma instalação nova, nem o cron pode iniciar um preparo antes do cadastro", async () => {
    m.abortSignal.mockResolvedValue({ data: { modo: "nova" }, error: null });
    for (const path of [
      "/api/public/cron/mensageria",
      "/api/public/ligacoes/exemplo/inicio",
      "/%61pi/public/cron/mensageria",
    ]) {
      const chamada = new Request("https://site.invalid" + path, {
        method: "POST",
        headers: { authorization: "Bearer teste" },
      });
      const r = await entrada.fetch(chamada, {}, {});
      expect(r.status).toBe(503);
      expect(r.headers.get("cache-control")).toBe("private, no-store");
      expect(await r.text()).toBe("");
    }
    expect(m.fetch).not.toHaveBeenCalled();
    expect(m.prepararCopia).not.toHaveBeenCalled();
    expect(m.garantirEnderecoEdge).not.toHaveBeenCalled();
  });

  it("reconfere a cópia que acaba de virar modelo antes do servidor, do preparo e da API", async () => {
    const projeto = "12badbee-0011-4477-abba-0123456789ab";
    const waitUntil = vi.fn();
    m.abortSignal.mockResolvedValue({ data: { modo: "modelo", projeto }, error: null });
    const req = new Request("https://site.invalid/criar-conta?canal=outro", {
      headers: { cookie: "sessao=teste" },
    });
    const r = await entrada.fetch(req, {}, { waitUntil });
    expect(await r.text()).toContain("https://lovable.dev/projects/" + projeto + "/remix");
    const api = new Request("https://site.invalid/api/public/cron/mensageria", { method: "POST" });
    expect((await entrada.fetch(api, {}, { waitUntil })).status).toBe(403);
    expect(m.rpc).toHaveBeenCalledTimes(2);
    expect(m.rpc).toHaveBeenCalledWith("modo_distribuicao_nina", {
      p_ref: REF_SITE,
      p_canal: (await import("@/canal")).CANAL,
    });
    expect(m.abortSignal.mock.calls[0]?.[0]).toBeInstanceOf(AbortSignal);
    expect(m.prepararCopia).not.toHaveBeenCalled();
    expect(m.garantirEnderecoEdge).not.toHaveBeenCalled();
    expect(m.fetch).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("a falha depois do acesso normal não libera nem uma instância já preparada", async () => {
    await entrada.fetch(pedido(), {}, {});
    m.abortSignal.mockResolvedValueOnce({ data: { modo: "normal" }, error: { code: "erro" } });
    expect((await entrada.fetch(pedido(), {}, {})).status).toBe(503);
    expect(m.fetch).toHaveBeenCalledOnce();
  });

  it("o preparo que falha ou lança não quebra a resposta", async () => {
    m.prepararCopia.mockRejectedValue(new Error("sem SUPABASE_SERVICE_ROLE_KEY"));
    const r = await entrada.fetch(pedido(), {}, {});
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("pagina");
  });

  it("o preparo que não volta atrasa a 1ª resposta no máximo 2 s; as seguintes não esperam", async () => {
    vi.useFakeTimers();
    m.prepararCopia.mockReturnValue(new Promise(() => {}));
    let respondeu = false;
    const primeira = entrada.fetch(pedido(), {}, {}).then((r) => ((respondeu = true), r));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(respondeu).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(respondeu).toBe(true);
    expect((await primeira).status).toBe(200);

    let segunda = false;
    void entrada.fetch(pedido(), {}, {}).then(() => (segunda = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(segunda).toBe(true);
    expect(m.prepararCopia).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["devolve falhou", () => m.prepararCopia.mockResolvedValueOnce("falhou")],
    ["lança", () => m.prepararCopia.mockRejectedValueOnce(new Error("rede"))],
  ])("o preparo que %s é pedido de novo 30 s depois, e não antes", async (_caso, falhar) => {
    let agora = Date.parse("2026-11-03T12:00:00Z");
    vi.spyOn(Date, "now").mockImplementation(() => agora);
    falhar();
    await entrada.fetch(pedido(), {}, {});
    expect(m.prepararCopia).toHaveBeenCalledTimes(1);
    agora += 29_999;
    await entrada.fetch(pedido(), {}, {});
    expect(m.prepararCopia).toHaveBeenCalledTimes(1);
    agora += 1;
    await entrada.fetch(pedido(), {}, {});
    expect(m.prepararCopia).toHaveBeenCalledTimes(2);
  });

  it.each(["pronta", "preparada"])("depois de %s, nunca mais pede o preparo", async (resultado) => {
    let agora = Date.parse("2026-11-03T12:00:00Z");
    vi.spyOn(Date, "now").mockImplementation(() => agora);
    m.prepararCopia.mockResolvedValue(resultado);
    await entrada.fetch(pedido(), {}, {});
    for (const passo of [30_000, 60 * 60 * 1000, 24 * 60 * 60 * 1000]) {
      agora += passo;
      await entrada.fetch(pedido(), {}, {});
    }
    expect(m.prepararCopia).toHaveBeenCalledTimes(1);
  });

  it("as rotas legadas contam a consulta do modo e a entrada do TanStack nos prazos", async () => {
    vi.useFakeTimers({ now: 10_000 });
    const { Route: cron } = await import("@/routes/api/public/cron/mensageria");
    const { Route: ligacao } = await import("@/routes/api/public/ligacoes/$conexao/$acao");
    m.abortSignal.mockImplementation(async () => {
      vi.advanceTimersByTime(1_100);
      return { data: { modo: "normal" }, error: null };
    });
    m.processarWorker.mockResolvedValueOnce(new Response("ok"));
    m.processarLigacao.mockResolvedValueOnce(new Response("ok"));
    const conexao = "11111111-1111-4111-8111-111111111111";
    for (const [rota, caminho] of [
      [cron, "/api/p%75blic/cron/mensageria"],
      [ligacao, `/API/public/ligacoes/${conexao}/inicio`],
    ] as const) {
      m.fetch.mockImplementationOnce((request, { context }) => {
        vi.advanceTimersByTime(200);
        const { server } = rota.options as unknown as {
          server: { handlers: { POST: (ctx: unknown) => Promise<Response> } };
        };
        return server.handlers.POST({ request, context, params: { conexao, acao: "inicio" } });
      });
      const api = new Request(`https://site.invalid${caminho}`, { method: "POST" });
      expect((await entrada.fetch(api, undefined, undefined)).status).toBe(200);
    }
    expect(m.processarWorker.mock.calls[0]![2]).toBe(10_000);
    expect(m.processarLigacao.mock.calls[0]![3].tetoInicioMs).toBe(4_000 - 1_100 - 200);
  });

  it("na API pública, o preparo que não volta não atrasa a resposta, e o waitUntil o segura", async () => {
    vi.useFakeTimers();
    const pendurado = new Promise(() => {});
    m.prepararCopia.mockReturnValue(pendurado);
    const waitUntil = vi.fn();
    let respondeu = false;
    const api = new Request("https://nina.exemplo.com/api/public/cron/mensageria", {
      method: "POST",
    });
    const resposta = entrada.fetch(api, {}, { waitUntil }).then((r) => ((respondeu = true), r));
    await vi.advanceTimersByTimeAsync(0);
    expect(respondeu).toBe(true);
    expect((await resposta).status).toBe(200);
    expect(m.prepararCopia).toHaveBeenCalledTimes(1);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(waitUntil.mock.calls[0]![0]).toBeInstanceOf(Promise);
  });

  it("na página, o waitUntil também recebe o preparo (ele segue depois do teto)", async () => {
    const waitUntil = vi.fn();
    const r = await entrada.fetch(pedido(), {}, { waitUntil });
    expect(r.status).toBe(200);
    expect(waitUntil).toHaveBeenCalledTimes(1);
  });

  it("a página de erro continua igual quando a entrada lança", async () => {
    m.fetch.mockRejectedValue(new Error("quebrou"));
    const r = await entrada.fetch(pedido(), {}, {});
    expect(r.status).toBe(500);
    expect(r.headers.get("content-type")).toContain("text/html");
  });
});
