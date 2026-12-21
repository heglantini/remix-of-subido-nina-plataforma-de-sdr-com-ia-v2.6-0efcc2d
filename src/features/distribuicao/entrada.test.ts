import { afterEach, describe, expect, it, vi } from "vitest";
import { consultarModo } from "./acesso";

const projeto = "d9d42021-0001-4444-8888-112233445566";
const modelo = { modo: "modelo", projeto };
const pedido = (path: string, method = "GET") =>
  new Request("https://exemplo.test" + path, { method, headers: { cookie: "sessao=antiga" } });

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock("@/canal");
  vi.resetModules();
});

describe.each(["via", "subido"])("Modelo da Nina em %s", (canal) => {
  it.each(["iframe", "document", null])(
    "guia até Remix na prévia e mantém o atalho da própria cópia (destino %s)",
    async (destino) => {
      vi.doMock("@/canal", () => ({ CANAL: canal }));
      const { antesDoPreparo } = await import("./entrada.server");
      const req = pedido("/criar-conta");
      if (destino) req.headers.set("Sec-Fetch-Dest", destino);
      const { resposta, preparar } = await antesDoPreparo(req, async () => modelo);
      expect(preparar).toBe(false);
      const html = await resposta!.text();
      const doc = new DOMParser().parseFromString(html, "text/html");
      const dicas = doc.querySelectorAll('main [data-nina-orientacao="1"]');
      expect(dicas).toHaveLength(1);
      expect(dicas[0]?.textContent).toMatch(/Remix.*canto superior direito/);
      expect(doc.querySelector("script,form,input,button,iframe")).toBeNull();
      expect(doc.links).toHaveLength(1);
      expect(doc.links[0]?.href).toBe(`https://lovable.dev/projects/${projeto}/remix`);
      expect(doc.querySelector("details code")?.textContent).toBe(doc.links[0]?.href);
      const seta = dicas[0]?.querySelector("svg");
      if (destino === "document") {
        expect(seta).toBeNull();
        expect(doc.body.textContent).not.toContain("após o login");
      } else {
        expect(seta?.getAttribute("aria-hidden")).toBe("true");
        expect(dicas[0]?.textContent).toContain("Clique em Remix");
        expect(doc.body.textContent).toContain("voltou aqui após o login");
        expect(html).toContain("prefers-reduced-motion:no-preference");
      }
    },
  );

  it("substitui toda a página, com duas saídas e sem script de aplicação", async () => {
    vi.doMock("@/canal", () => ({ CANAL: canal }));
    const { antesDoPreparo } = await import("./entrada.server");
    for (const path of ["/", "/convite?a=1", "/criar-conta", "/conversas?projeto=outro"]) {
      const { resposta: r } = await antesDoPreparo(pedido(path), async () => modelo);
      expect(r?.status).toBe(200);
      expect(r?.headers.get("cache-control")).toContain("no-store");
      const html = (await r?.text())!;
      const doc = new DOMParser().parseFromString(html, "text/html");
      expect(doc.documentElement.dataset["marca"]).toBe(canal);
      expect(doc.querySelector("footer svg")?.getAttribute("aria-label")).toBe(
        canal === "via" ? "Viver de IA" : "Subido AI",
      );
      expect(doc.querySelectorAll('main[data-nina-distribuicao="1"]')).toHaveLength(1);
      expect(doc.querySelector("script,form,input,iframe,img,button,meta[http-equiv]")).toBeNull();
      expect(doc.links).toHaveLength(1);
      const botao = doc.querySelector<HTMLAnchorElement>('a[data-nina-remix="1"]')!;
      expect(botao.href).toBe(`https://lovable.dev/projects/${projeto}/remix`);
      expect(botao.target).toBe("_blank");
      expect(botao.rel).toBe("noopener noreferrer");
      expect(botao.textContent?.trim()).toBe("Criar minha cópia no Lovable");
      expect(doc.querySelector("details code")?.textContent).toBe(botao.href);
      expect(doc.querySelector('[data-nina-orientacao="1"]')?.textContent).toMatch(
        /Remix.*canto superior direito/,
      );
      expect(doc.body.textContent).toContain("Open original project");
      expect(doc.body.textContent).toContain("Remix project");
      expect(new TextEncoder().encode(html).length).toBeLessThan(256 * 1024);
    }
  });
});

it("bloqueia ações e webhooks, inclusive com sessão", async () => {
  const { antesDoPreparo } = await import("./entrada.server");
  for (const req of [
    pedido("/", "POST"),
    pedido("/api/public/x"),
    pedido("/_serverFn/abc"),
    pedido("/api", "OPTIONS"),
  ]) {
    const { resposta: r } = await antesDoPreparo(req, async () => modelo);
    expect(r?.status).toBe(403);
    expect(await r?.text()).toBe("");
  }
  expect((await antesDoPreparo(pedido("/", "HEAD"), async () => modelo)).resposta?.body).toBeNull();
});

it("confirma cada leitura e não reaproveita o normal para uma cópia ativada", async () => {
  const { antesDoPreparo } = await import("./entrada.server");
  const ler = vi.fn().mockResolvedValueOnce({ modo: "normal" }).mockResolvedValueOnce(modelo);
  expect(await antesDoPreparo(pedido("/"), ler)).toEqual({ resposta: null, preparar: true });
  expect((await antesDoPreparo(pedido("/"), ler)).resposta?.status).toBe(200);
  expect(ler).toHaveBeenCalledTimes(2);
});

it("503 em estado incerto, sem indicar projeto, com nova tentativa", async () => {
  const { antesDoPreparo } = await import("./entrada.server");
  for (const valor of [
    null,
    {},
    { modo: "modelo" },
    { modo: "normal", projeto },
    { modo: "nova", projeto },
    { modo: "modelo", projeto: "00000000-0000-0000-0000-000000000000" },
    { modo: "modelo", projeto: '"><' },
  ]) {
    const { resposta: r } = await antesDoPreparo(pedido("/"), async () => valor);
    expect(r?.status).toBe(503);
    expect(r?.headers.get("retry-after")).toBe("5");
    const html = await r?.text();
    expect(html).not.toContain("lovable.dev");
    expect(html).not.toContain("data-nina-orientacao");
    expect(html).toContain("Tentar novamente");
    expect(html).toContain("window.location.reload()");
    expect(html).toContain("atualize esta página");
    expect(html).not.toContain('href="/"');
  }
  expect(
    await consultarModo(async () => {
      throw new Error();
    }),
  ).toEqual({ modo: "indisponivel" });
});

it("o prazo vale mesmo se o leitor não respeitar o sinal", async () => {
  vi.useFakeTimers();
  let sinal: AbortSignal | undefined;
  const leitura = consultarModo((s) => {
    sinal = s;
    return new Promise(() => {});
  });
  await vi.advanceTimersByTimeAsync(1200);
  expect(sinal?.aborted).toBe(true);
  expect(await leitura).toEqual({ modo: "indisponivel" });
});

it("preserva o cadastro no banco novo sem antecipar o preparo em uma visita", async () => {
  const { antesDoPreparo } = await import("./entrada.server");
  for (const req of [pedido("/"), pedido("/criar-conta"), pedido("/_serverFn/cadastrar", "POST")]) {
    expect(await antesDoPreparo(req, async () => ({ modo: "nova" }))).toEqual({
      resposta: null,
      preparar: false,
    });
  }
});
