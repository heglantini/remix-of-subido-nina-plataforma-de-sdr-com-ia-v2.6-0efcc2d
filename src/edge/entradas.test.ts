// @vitest-environment node
// As entradas das três funções da edge (src/edge/*.server.ts; spec, §2): o
// caminho e o método exatos, o Request original e o ambiente da edge passados ao handler, o
// /versao, o ambiente fora do formato e o contexto de execução por pedido. Os handlers aqui são
// falsos; a paridade com as rotas do site, com os handlers de verdade, fica nos testes deles
// (webhook-paridade.test.ts, ligacoes/rotas.test.ts e nucleo/rota-cron.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  abortSignal: vi.fn(),
  processarWebhook: vi.fn(),
  processarLigacao: vi.fn(),
  processarLinha: vi.fn(),
  processarWorker: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: m.rpc } }));
vi.mock("@/features/mensageria/nucleo/webhook.server", () => ({
  processarWebhook: m.processarWebhook,
}));
vi.mock("@/features/mensageria/ligacoes/rotas.server", () => ({
  processarLigacao: m.processarLigacao,
}));
vi.mock("@/features/mensageria/telefone/rotas.server", () => ({
  processarLinha: m.processarLinha,
}));
vi.mock("@/features/mensageria/nucleo/worker.server", () => ({
  processarWorker: m.processarWorker,
}));

const { tratar: whatsapp } = await import("./whatsapp.server");
const { tratar: ligacoes } = await import("./ligacoes.server");
const { tratar: worker } = await import("./worker.server");
const { VERSAO_DO_PACOTE } = await import("./versao");
const { TETO_INICIO_MS } = await import("@/features/mensageria/ligacoes/tipos");
const { TEM_ADAPTADOR_TELEFONE } = await import("@/features/mensageria/telefone/adaptador");
const { emSegundoPlano } = await import("@/lib/segundo-plano");

const REF = "abcdefghij0123456789";
const AMBIENTE = { via: "edge", ref: REF };
const ID = "c0ffee00-abcd-4ef0-8123-0000000000aa";
/** O host que o runtime entrega (sem /functions/v1) e o público. */
const INTERNO = `http://${REF}.supabase.co`;
const PUBLICO = `https://${REF}.supabase.co/functions/v1`;

const pedido = (url: string, method = "POST", init: RequestInit = {}) =>
  new Request(url, { method, ...init });

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.rpc.mockReturnValue({ abortSignal: m.abortSignal });
  m.abortSignal.mockResolvedValue({ data: { modo: "normal" }, error: null });
  m.processarWebhook.mockImplementation(async () => new Response("ok"));
  m.processarLigacao.mockImplementation(async () => Response.json({ ok: true }));
  m.processarLinha.mockImplementation(async () => Response.json({ linha: true }));
  m.processarWorker.mockImplementation(async () => Response.json({ passadas: 1 }));
  vi.stubEnv("SUPABASE_URL", `https://${REF}.supabase.co`);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("modo de distribuição (base 0088)", () => {
  const entradas = [
    ["GET", `/nina-whatsapp/meta/${ID}`, whatsapp],
    ["POST", `/nina-whatsapp/zernio/${ID}`, whatsapp],
    ["POST", `/nina-ligacoes/${ID}/inicio`, ligacoes],
    ["POST", `/nina-ligacoes/linha/${ID}/inicio`, ligacoes],
    ["POST", "/nina-worker", worker],
  ] as const;

  function semTrabalho() {
    expect(m.processarWebhook).not.toHaveBeenCalled();
    expect(m.processarLigacao).not.toHaveBeenCalled();
    expect(m.processarLinha).not.toHaveBeenCalled();
    expect(m.processarWorker).not.toHaveBeenCalled();
  }

  it.each(entradas)(
    "%s %s: só o normal explícito do banco local libera",
    async (metodo, caminho, tratar) => {
      const chamar = () =>
        tratar(pedido(`https://outro.example${caminho}?p_ref=outro&p_canal=via`, metodo));
      const recusas = [
        { data: { modo: "nova" }, error: null },
        { data: { modo: "modelo" }, error: null },
        { data: { modo: "modelo", projeto: ID }, error: null },
        { data: { modo: "normal", projeto: ID }, error: null },
        { data: { modo: "outro" }, error: null },
        { data: [{ modo: "normal" }], error: null },
        { data: null, error: null },
        { data: { modo: "normal" }, error: { message: "distribuicao_divergente" } },
        { data: { modo: "normal" } },
      ];
      for (const resposta of recusas) {
        m.abortSignal.mockResolvedValueOnce(resposta);
        const r = await chamar();
        expect(r.status).toBe(503);
        expect(r.headers.get("cache-control")).toBe("no-store");
        expect(r.body).toBeNull();
      }
      m.abortSignal.mockRejectedValueOnce(new Error("falha de rede"));
      expect((await chamar()).status).toBe(503);
      m.rpc.mockImplementationOnce(() => {
        throw new Error("sem chave");
      });
      expect((await chamar()).status).toBe(503);
      semTrabalho();
      expect(console.error).not.toHaveBeenCalled();
      // O erro não fica guardado, nem o sucesso libera o pedido seguinte.
      expect((await chamar()).status).toBe(200);
      m.abortSignal.mockResolvedValueOnce({ data: { modo: "modelo" }, error: null });
      expect((await chamar()).status).toBe(503);
      expect(m.rpc).toHaveBeenCalledTimes(recusas.length + 4);
      for (const chamada of m.rpc.mock.calls) {
        expect(chamada).toEqual(["modo_distribuicao_nina", { p_ref: REF, p_canal: null }]);
      }
    },
  );

  it.each(entradas)(
    "%s %s: aborta em 1,2 s e ignora um normal tardio",
    async (metodo, caminho, tratar) => {
      vi.useFakeTimers();
      let responder!: (resposta: unknown) => void;
      m.abortSignal.mockReturnValueOnce(
        new Promise((ok) => {
          responder = ok;
        }),
      );
      const resposta = tratar(pedido(INTERNO + caminho, metodo));
      await vi.advanceTimersByTimeAsync(1199);
      const sinal = m.abortSignal.mock.calls[0]![0] as AbortSignal;
      expect(sinal.aborted).toBe(false);
      semTrabalho();
      await vi.advanceTimersByTimeAsync(1);
      expect(sinal.aborted).toBe(true);
      expect((await resposta).status).toBe(503);
      responder({ data: { modo: "normal" }, error: null });
      await vi.advanceTimersByTimeAsync(0);
      semTrabalho();
    },
  );

  it("o tempo da consulta conta nos tetos da ligação, da linha e do worker", async () => {
    vi.useFakeTimers({ now: 10_000 });
    m.abortSignal.mockImplementation(async () => {
      vi.advanceTimersByTime(350);
      return { data: { modo: "normal" }, error: null };
    });
    await ligacoes(pedido(`${INTERNO}/nina-ligacoes/${ID}/inicio`));
    await ligacoes(pedido(`${INTERNO}/nina-ligacoes/linha/${ID}/inicio`));
    await worker(pedido(`${INTERNO}/nina-worker`));
    expect(m.processarLigacao.mock.calls[0]![3].tetoInicioMs).toBe(TETO_INICIO_MS - 350);
    expect(m.processarLinha.mock.calls[0]![3].tetoInicioMs).toBe(TETO_INICIO_MS - 350);
    expect(m.processarWorker.mock.calls[0]![2]).toBe(10_700);
  });
});

describe("nina-whatsapp", () => {
  it.each([INTERNO, PUBLICO])(
    "%s/nina-whatsapp/<gateway>/<conexão>: o mesmo Request, o gateway, a conexão e o ambiente da edge",
    async (base) => {
      for (const gateway of ["meta", "zernio", "zapi", "evolution"]) {
        for (const metodo of ["GET", "POST"]) {
          m.processarWebhook.mockClear();
          const req = pedido(`${base}/nina-whatsapp/${gateway}/${ID}?t=abc&hub.mode=x`, metodo);
          const r = await whatsapp(req);
          expect(await r.text()).toBe("ok");
          expect(m.processarWebhook).toHaveBeenCalledTimes(1);
          const [recebido, g, c, ambiente] = m.processarWebhook.mock.calls[0]!;
          // o próprio Request, sem cópia: o corpo, a query e os cabeçalhos chegam como vieram
          expect(recebido).toBe(req);
          expect([g, c, ambiente]).toEqual([gateway, ID, AMBIENTE]);
        }
      }
    },
  );

  it.each([
    "/nina-whatsapp",
    "/nina-whatsapp/meta",
    `/nina-whatsapp/meta/${ID}/x`,
    `/nina-whatsapp/meta/${ID}/`,
    `/nina-whatsapp//meta/${ID}`,
    `/nina-whatsapp/outro/${ID}`,
    `/nina-whatsapp/META/${ID}`,
    `/nina-whatsapp/meta/${ID.toUpperCase()}`,
    `/nina-whatsapp/meta/${ID}x`,
    `/nina-whatsapp/meta/${ID.replace(/-/g, "")}`,
    `/nina-whatsapp/meta%2F${ID}`,
    `/nina-whatsapp/${ID}/meta`,
    `/nina-worker/meta/${ID}`,
    `/x/nina-whatsapp/meta/${ID}`,
    `/functions/v2/nina-whatsapp/meta/${ID}`,
    `/functions/nina-whatsapp/meta/${ID}`,
    `/functions/v1/functions/v1/nina-whatsapp/meta/${ID}`,
    `/api/public/whatsapp/meta/${ID}`,
    "/nina-whatsapp/versao/x",
    "/",
  ])("%s: 404, sem chamar o handler", async (caminho) => {
    const r = await whatsapp(pedido(`${INTERNO}${caminho}`));
    expect(r.status).toBe(404);
    expect(await r.text()).toBe("nao_encontrado");
    expect(m.processarWebhook).not.toHaveBeenCalled();
  });

  it.each(["PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"])("%s: 405", async (metodo) => {
    const r = await whatsapp(pedido(`${INTERNO}/nina-whatsapp/meta/${ID}`, metodo));
    expect(r.status).toBe(405);
    expect(m.processarWebhook).not.toHaveBeenCalled();
  });
});

describe("nina-ligacoes", () => {
  it.each([INTERNO, PUBLICO])(
    "%s/nina-ligacoes/<conexão>/<ação>: POST ao handler",
    async (base) => {
      for (const acao of ["inicio", "equipe", "pos-chamada"]) {
        m.processarLigacao.mockClear();
        const req = pedido(`${base}/nina-ligacoes/${ID}/${acao}`, "POST", { body: "{}" });
        const r = await ligacoes(req);
        expect(await r.json()).toEqual({ ok: true });
        const [recebido, c, a, opcoes] = m.processarLigacao.mock.calls[0]!;
        expect(recebido).toBe(req);
        expect([c, a, opcoes]).toEqual([
          ID,
          acao,
          acao === "inicio"
            ? { ambiente: AMBIENTE, tetoInicioMs: expect.any(Number) }
            : { ambiente: AMBIENTE },
        ]);
      }
    },
  );

  it.each([
    `/nina-ligacoes/${ID}`,
    `/nina-ligacoes/${ID}/outra`,
    `/nina-ligacoes/${ID}/inicio/x`,
    `/nina-ligacoes/${ID}/inicio/`,
    `/nina-ligacoes/${ID.toUpperCase()}/inicio`,
    `/nina-ligacoes/inicio/${ID}`,
    `/nina-whatsapp/${ID}/inicio`,
    `/api/public/ligacoes/${ID}/inicio`,
  ])("%s: 404 em JSON, sem chamar o handler", async (caminho) => {
    const r = await ligacoes(pedido(`${INTERNO}${caminho}`));
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ erro: "nao_encontrado" });
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(m.processarLigacao).not.toHaveBeenCalled();
  });

  it("GET num callback: 405", async () => {
    const r = await ligacoes(pedido(`${INTERNO}/nina-ligacoes/${ID}/inicio`, "GET"));
    expect(r.status).toBe(405);
    expect(await r.json()).toEqual({ erro: "metodo_nao_permitido" });
    expect(m.processarLigacao).not.toHaveBeenCalled();
  });
});

describe("nina-ligacoes: a linha de telefone (spec, seção 12)", () => {
  it.each([INTERNO, PUBLICO])(
    "%s/nina-ligacoes/linha/<linha>/<ação>: POST ao handler da linha",
    async (base) => {
      for (const acao of ["inicio", "equipe", "nao-ligar", "pos-chamada"]) {
        m.processarLinha.mockClear();
        const req = pedido(`${base}/nina-ligacoes/linha/${ID}/${acao}`, "POST", { body: "{}" });
        const r = await ligacoes(req);
        expect(await r.json()).toEqual({ linha: true });
        expect(m.processarLinha).toHaveBeenCalledTimes(1);
        const [recebido, l, a, opcoes] = m.processarLinha.mock.calls[0]!;
        expect(recebido).toBe(req);
        expect([l, a, opcoes]).toEqual([
          ID,
          acao,
          acao === "inicio"
            ? { ambiente: AMBIENTE, tetoInicioMs: expect.any(Number) }
            : { ambiente: AMBIENTE },
        ]);
        expect(m.processarLigacao).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    // "linha" sem id, sem ação, ou com a ação e sem o id
    "/nina-ligacoes/linha",
    `/nina-ligacoes/linha/${ID}`,
    "/nina-ligacoes/linha/inicio",
    // segmento a mais
    `/nina-ligacoes/linha/${ID}/inicio/x`,
    `/nina-ligacoes/linha/${ID}/inicio/`,
    `/nina-ligacoes/linha/linha/${ID}/inicio`,
    // uuid inválido
    `/nina-ligacoes/linha/${ID.toUpperCase()}/inicio`,
    "/nina-ligacoes/linha/123/inicio",
    "/nina-ligacoes/linha/..%2Fx/inicio",
    // ação fora da lista (a "nao-ligar" é só da linha; "pos_chamada" não é "pos-chamada")
    `/nina-ligacoes/linha/${ID}/outra`,
    `/nina-ligacoes/linha/${ID}/pos_chamada`,
    `/nina-ligacoes/linha/${ID}/versao`,
    `/nina-ligacoes/${ID}/nao-ligar`,
    `/nina-ligacoes/LINHA/${ID}/inicio`,
    `/nina-whatsapp/linha/${ID}/inicio`,
  ])("%s: 404 em JSON, sem chamar nenhum handler", async (caminho) => {
    const r = await ligacoes(pedido(`${INTERNO}${caminho}`));
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ erro: "nao_encontrado" });
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(m.processarLinha).not.toHaveBeenCalled();
    expect(m.processarLigacao).not.toHaveBeenCalled();
  });

  it.each(["GET", "PUT", "DELETE"])("%s num callback da linha: 405", async (metodo) => {
    const r = await ligacoes(pedido(`${INTERNO}/nina-ligacoes/linha/${ID}/inicio`, metodo));
    expect(r.status).toBe(405);
    expect(await r.json()).toEqual({ erro: "metodo_nao_permitido" });
    expect(m.processarLinha).not.toHaveBeenCalled();
  });

  it("sem o ambiente da edge: 500, como nas ligações, sem chamar o handler", async () => {
    vi.stubEnv("SUPABASE_URL", "https://c--abc-prod.lovable.cloud");
    const r = await ligacoes(pedido(`${INTERNO}/nina-ligacoes/linha/${ID}/inicio`));
    expect(r.status).toBe(500);
    expect(m.processarLinha).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith("edge_ambiente", "ref_invalido");
  });
});

describe("nina-worker", () => {
  it.each([INTERNO, PUBLICO])(
    "%s/nina-worker: POST ao handler, com o relógio da 1ª linha",
    async (base) => {
      const relogio = vi.spyOn(Date, "now").mockReturnValue(7_000_000);
      const req = pedido(`${base}/nina-worker`, "POST", { headers: { "x-nina-motor": "k" } });
      const r = await worker(req);
      relogio.mockRestore();
      expect(await r.json()).toEqual({ passadas: 1 });
      expect(m.processarWorker).toHaveBeenCalledWith(req, AMBIENTE, 7_000_000);
      expect(m.processarWorker.mock.calls[0]![0]).toBe(req);
    },
  );

  it.each(["/nina-worker/", "/nina-worker/x", "/nina-worker//", "/functions/v1/nina-worker/x"])(
    "%s: 404",
    async (caminho) => {
      const r = await worker(pedido(`${INTERNO}${caminho}`));
      expect(r.status).toBe(404);
      expect(m.processarWorker).not.toHaveBeenCalled();
    },
  );

  it.each(["GET", "PUT"])("%s: 405", async (metodo) => {
    const r = await worker(pedido(`${INTERNO}/nina-worker`, metodo));
    expect(r.status).toBe(405);
    expect(m.processarWorker).not.toHaveBeenCalled();
  });
});

describe("GET .../versao", () => {
  const funcoes = [
    ["nina-whatsapp", whatsapp],
    ["nina-ligacoes", ligacoes],
    ["nina-worker", worker],
  ] as const;

  it.each(funcoes)(
    "%s: o nome, a versão do pacote e os recursos, sem banco e sem ambiente",
    async (nome, f) => {
      vi.stubEnv("SUPABASE_URL", "");
      for (const base of [INTERNO, PUBLICO]) {
        const r = await f(pedido(`${base}/${nome}/versao`, "GET"));
        expect(r.status).toBe(200);
        expect(r.headers.get("cache-control")).toBe("no-store");
        // Y4: sem o adaptador real, a resposta é a de antes (uma versão sem telefonia); com ele, a
        // telefonia em `recursos`. O valor da constante é o do commit
        expect(await r.json()).toEqual({
          funcao: nome,
          versao: VERSAO_DO_PACOTE,
          ...(TEM_ADAPTADOR_TELEFONE
            ? { recursos: ["telefonia", "transferencia_telefone_v2", "ramal_web_zadarma_v2"] }
            : {}),
        });
      }
      expect((await f(pedido(`${INTERNO}/${nome}/versao`, "POST"))).status).toBe(405);
      expect(m.rpc).not.toHaveBeenCalled();
      expect(m.processarWebhook).not.toHaveBeenCalled();
      expect(m.processarLigacao).not.toHaveBeenCalled();
      expect(m.processarWorker).not.toHaveBeenCalled();
    },
  );
});

describe("Y4: os recursos do GET .../versao seguem a fábrica", () => {
  it("com o adaptador real, declara a telefonia; sem ele, a resposta de antes", async () => {
    const { recursosDaEdge, respostaDaVersao } = await import("./comum.server");
    const { temAdaptadorTelefone } = await import("@/features/mensageria/telefone/padrao.server");
    // a fábrica de produção deste pacote segue a constante do commit
    expect(temAdaptadorTelefone()).toBe(TEM_ADAPTADOR_TELEFONE);
    expect(recursosDaEdge()).toEqual(
      TEM_ADAPTADOR_TELEFONE
        ? ["telefonia", "transferencia_telefone_v2", "ramal_web_zadarma_v2"]
        : [],
    );
    // uma fábrica falsa, com e sem o adaptador
    expect(await respostaDaVersao("nina-worker", true).json()).toEqual({
      funcao: "nina-worker",
      versao: VERSAO_DO_PACOTE,
      recursos: ["telefonia", "transferencia_telefone_v2", "ramal_web_zadarma_v2"],
    });
    expect(await respostaDaVersao("nina-worker", false).json()).toEqual({
      funcao: "nina-worker",
      versao: VERSAO_DO_PACOTE,
    });
    // e o que o site lê dela: só a com o adaptador está pronta para a linha
    const { declaraTelefonia } = await import("@/features/mensageria/telefone/edge-pronta");
    expect(
      declaraTelefonia(await respostaDaVersao("nina-worker", true).json(), "nina-worker"),
    ).toBe(true);
    expect(
      declaraTelefonia(await respostaDaVersao("nina-worker", false).json(), "nina-worker"),
    ).toBe(false);
  });

  it("AE3: a fábrica lê a constante que a tela também lê (telefone/adaptador.ts)", async () => {
    vi.resetModules();
    vi.doMock("@/features/mensageria/telefone/adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: true }));
    try {
      const { temAdaptadorTelefone } = await import("@/features/mensageria/telefone/padrao.server");
      const { recursosDaEdge } = await import("./comum.server");
      expect(temAdaptadorTelefone()).toBe(true);
      expect(recursosDaEdge()).toEqual([
        "telefonia",
        "transferencia_telefone_v2",
        "ramal_web_zadarma_v2",
      ]);
    } finally {
      vi.doUnmock("@/features/mensageria/telefone/adaptador");
      vi.resetModules();
    }
  });
});

describe("a fábrica da linha de telefone lê o ref desta função (seção 15.1)", () => {
  it("com o adaptador, as portas de produção levam o ref do SUPABASE_URL, lido a cada montagem", async () => {
    vi.resetModules();
    vi.doMock("@/features/mensageria/telefone/adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: true }));
    try {
      await import("./comum.server");
      const { portasDeProducao } = await import("@/features/mensageria/telefone/padrao.server");
      vi.stubEnv("SUPABASE_URL", `https://${REF}.supabase.co`);
      expect((await portasDeProducao())?.ref).toBe(REF);
      vi.stubEnv("SUPABASE_URL", "https://c--abc-prod.lovable.cloud");
      expect((await portasDeProducao())?.ref).toBeNull();
    } finally {
      vi.doUnmock("@/features/mensageria/telefone/adaptador");
      vi.resetModules();
    }
  });
});

describe("o ambiente: o ref do SUPABASE_URL da função", () => {
  it.each([
    undefined,
    "",
    "https://c--abc-prod.lovable.cloud",
    `http://${REF}.supabase.co`,
    `https://${REF}.supabase.co/functions/v1`,
    `https://${REF}.supabase.co:443`,
  ])("SUPABASE_URL %s: 500, sem chamar nenhum handler", async (valor) => {
    if (valor === undefined) vi.stubEnv("SUPABASE_URL", undefined);
    else vi.stubEnv("SUPABASE_URL", valor);
    const respostas = await Promise.all([
      whatsapp(pedido(`${INTERNO}/nina-whatsapp/meta/${ID}`)),
      ligacoes(pedido(`${INTERNO}/nina-ligacoes/${ID}/inicio`)),
      worker(pedido(`${INTERNO}/nina-worker`)),
    ]);
    expect(respostas.map((r) => r.status)).toEqual([500, 500, 500]);
    expect(m.rpc).not.toHaveBeenCalled();
    expect(m.processarWebhook).not.toHaveBeenCalled();
    expect(m.processarLigacao).not.toHaveBeenCalled();
    expect(m.processarWorker).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith("edge_ambiente", "ref_invalido");
  });

  it("o ref nunca vem do pedido (Host, Origin, Referer, x-forwarded-host)", async () => {
    const req = pedido(`${INTERNO}/nina-whatsapp/meta/${ID}`, "POST", {
      headers: {
        host: "zzzzzzzzzz9876543210.supabase.co",
        origin: "https://zzzzzzzzzz9876543210.supabase.co",
        referer: "https://zzzzzzzzzz9876543210.supabase.co/",
        "x-forwarded-host": "zzzzzzzzzz9876543210.supabase.co",
      },
    });
    await whatsapp(req);
    expect(m.rpc).toHaveBeenCalledWith("modo_distribuicao_nina", { p_ref: REF, p_canal: null });
    expect(m.processarWebhook.mock.calls[0]![3]).toEqual(AMBIENTE);
  });

  it("o erro que escapa do handler vira 500, com só um código no log", async () => {
    m.processarWorker.mockRejectedValueOnce(new Error("segredo: sk_123 vazou"));
    const r = await worker(pedido(`${INTERNO}/nina-worker`));
    expect(r.status).toBe(500);
    expect(await r.text()).toBe("erro");
    expect(console.error).toHaveBeenCalledWith("nina-worker_erro", "erro_interno");
  });
});

describe("o trabalho depois da resposta (EdgeRuntime.waitUntil, lib/segundo-plano.ts)", () => {
  it("cada pedido entrega ao waitUntil só o seu trabalho, mesmo com pedidos ao mesmo tempo", async () => {
    const entregues: unknown[] = [];
    vi.stubGlobal("EdgeRuntime", { waitUntil: (p: Promise<unknown>) => entregues.push(p) });
    const trabalhos: Record<string, Promise<string>> = {};
    m.processarWebhook.mockImplementation(async (req: Request, gateway: string) => {
      // os dois pedidos se intercalam antes de pedir o segundo plano
      await new Promise((ok) => setTimeout(ok, gateway === "meta" ? 5 : 0));
      const trabalho = Promise.resolve(gateway);
      trabalhos[gateway] = trabalho;
      emSegundoPlano(trabalho);
      return new Response(gateway);
    });
    const [a, b] = await Promise.all([
      whatsapp(pedido(`${INTERNO}/nina-whatsapp/meta/${ID}`)),
      whatsapp(pedido(`${INTERNO}/nina-whatsapp/zapi/${ID}`)),
    ]);
    expect([await a.text(), await b.text()]).toEqual(["meta", "zapi"]);
    expect(entregues).toHaveLength(2);
    // o que o waitUntil recebe é a promessa protegida (nunca rejeita), uma por pedido
    expect(((await Promise.all(entregues)) as string[]).sort()).toEqual(["meta", "zapi"]);
    // fora de um pedido não há contexto: nada vai ao waitUntil
    emSegundoPlano(Promise.resolve("fora"));
    expect(entregues).toHaveLength(2);
  });

  it("sem EdgeRuntime, ou com o waitUntil que lança, o pedido responde e o trabalho corre", async () => {
    let correu = 0;
    m.processarLigacao.mockImplementation(async () => {
      emSegundoPlano(
        Promise.resolve().then(() => {
          correu++;
        }),
      );
      emSegundoPlano(Promise.reject(new Error("falhou depois da resposta")));
      return Response.json({ ok: true });
    });
    vi.stubGlobal("EdgeRuntime", undefined);
    expect((await ligacoes(pedido(`${INTERNO}/nina-ligacoes/${ID}/inicio`))).status).toBe(200);
    vi.stubGlobal("EdgeRuntime", {
      waitUntil: () => {
        throw new Error("fora da requisição");
      },
    });
    expect((await ligacoes(pedido(`${INTERNO}/nina-ligacoes/${ID}/inicio`))).status).toBe(200);
    vi.stubGlobal("EdgeRuntime", { waitUntil: "não é função" });
    expect((await ligacoes(pedido(`${INTERNO}/nina-ligacoes/${ID}/inicio`))).status).toBe(200);
    await new Promise((ok) => setTimeout(ok, 0));
    expect(correu).toBe(3);
  });

  it("a rejeição entregue ao waitUntil vem protegida (nunca rejeita)", async () => {
    const entregues: Promise<unknown>[] = [];
    vi.stubGlobal("EdgeRuntime", { waitUntil: (p: Promise<unknown>) => entregues.push(p) });
    m.processarWorker.mockImplementation(async () => {
      emSegundoPlano(Promise.reject(new Error("x")));
      return new Response("ok");
    });
    await worker(pedido(`${INTERNO}/nina-worker`));
    expect(entregues).toHaveLength(1);
    await expect(entregues[0]).resolves.toBeUndefined();
  });
});
