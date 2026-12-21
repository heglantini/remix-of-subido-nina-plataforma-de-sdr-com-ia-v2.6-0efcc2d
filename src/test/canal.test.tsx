import { render, screen } from "@testing-library/react";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Canal } from "@/canal";

// O canal (src/canal.ts) decide a telemetria, o data-marca do <html>, o logo, o tema escuro e as cores da
// página de erro. Os casos de cada canal carregam os módulos de novo com o canal trocado, como se a linha
// fosse a outra; os do canal compilado usam a linha como está. Assim, trocar só a linha CANAL deixa este
// arquivo verde nos dois canais. Que a linha deste repositório é a da VIA, quem confere é o
// canal-da-origem.test.ts, que só vale no repositório de desenvolvimento.

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  HeadContent: () => null,
  Scripts: () => null,
}));

/** Os módulos que leem o canal, com o canal trocado (ou o compilado, sem canal). */
async function noCanal(canal?: Canal) {
  vi.resetModules();
  vi.doUnmock("@/canal");
  if (canal)
    vi.doMock("@/canal", async () => {
      const real = await vi.importActual<typeof import("@/canal")>("@/canal");
      return { ...real, CANAL: canal, MARCA: real.configDoCanal(canal) };
    });
  const { Route } = await import("@/routes/__root");
  const { SCRIPT_TEMA } = await import("@/components/tema/tema");
  const { BotaoTema } = await import("@/components/tema/BotaoTema");
  const { Marca } = await import("@/components/marca/Marca");
  const { renderErrorPage } = await import("@/lib/error-page");
  // o shellComponent é do TanStack Start, fora do tipo do roteador
  const { shellComponent: Casca } = Route.options as unknown as {
    shellComponent: (p: { children: ReactNode }) => ReactNode;
  };
  const head = Route.options.head!({} as never) as {
    links: { rel: string; href: string }[];
    scripts: { src: string }[];
  };
  return { Casca, head, SCRIPT_TEMA, BotaoTema, Marca, renderErrorPage };
}

/** Roda o script do tema como no <head>, com a escolha guardada, e devolve o tema da página. */
function temaDaPrimeiraPintura(script: string, guardado: string | null): string | undefined {
  delete document.documentElement.dataset["theme"];
  if (guardado === null) window.localStorage.removeItem("via-theme");
  else window.localStorage.setItem("via-theme", guardado);
  new Function(script)();
  return document.documentElement.dataset["theme"];
}

afterEach(() => {
  vi.doUnmock("@/canal");
  window.localStorage.removeItem("via-theme");
  delete document.documentElement.dataset["theme"];
});

const sha256 = (texto: string) => createHash("sha256").update(texto).digest("hex");

/** O que cada canal entrega; o canal compilado tem de entregar o dele. */
const ESPERADO = {
  via: { telemetria: "nina-sdr-viver-de-ia", temaEscuro: true, logo: "Viver de IA" },
  subido: { telemetria: "nina-sdr-subido", temaEscuro: false, logo: "Subido AI" },
} as const;

describe("o canal compilado (a linha CANAL como está)", () => {
  it("é um dos dois, com a configuração dele", async () => {
    const { CANAL, MARCA, configDoCanal } =
      await vi.importActual<typeof import("@/canal")>("@/canal");
    expect(["via", "subido"]).toContain(CANAL);
    expect(MARCA).toEqual(configDoCanal(CANAL));
    expect(configDoCanal("via")).toEqual({
      canal: "via",
      telemetria: "nina-sdr-viver-de-ia",
      temaEscuro: true,
    });
    expect(configDoCanal("subido")).toEqual({
      canal: "subido",
      telemetria: "nina-sdr-subido",
      temaEscuro: false,
    });
  });

  it("chega ao <html>, à telemetria, ao tema, ao logo e à página de erro", async () => {
    const { CANAL } = await vi.importActual<typeof import("@/canal")>("@/canal");
    const { scriptTema } =
      await vi.importActual<typeof import("@/components/tema/tema")>("@/components/tema/tema");
    const esperado = ESPERADO[CANAL];
    const { Casca, head, SCRIPT_TEMA, BotaoTema, Marca, renderErrorPage } = await noCanal();
    expect(renderToStaticMarkup(<Casca>conteúdo</Casca>)).toMatch(
      new RegExp(`^<html lang="pt-BR" data-marca="${CANAL}">`),
    );
    expect(head.scripts[0]!.src).toContain(`?solution=${esperado.telemetria}&value=`);
    expect(SCRIPT_TEMA).toBe(scriptTema(esperado.temaEscuro));
    const { container } = render(<BotaoTema />);
    expect(container.childElementCount).toBe(esperado.temaEscuro ? 1 : 0);
    render(<Marca />);
    expect(screen.getByRole("img", { name: esperado.logo })).toBeInTheDocument();
    expect(renderErrorPage()).toBe((await noCanal(CANAL)).renderErrorPage());
  });
});

describe("o canal da VIA", () => {
  it("manda a telemetria com a chave da VIA e o <html> sai com data-marca=via", async () => {
    const { Casca, head } = await noCanal("via");
    expect(head.scripts).toHaveLength(1);
    expect(head.scripts[0]!.src).toBe(
      "https://qrcizipfdygtvxivyqin.supabase.co/functions/v1/via?solution=nina-sdr-viver-de-ia&value=gravou:mensagens,alterou:contatos,chamou:assumir_conversa,chamou:devolver_para_nina&endpoint=https://qrcizipfdygtvxivyqin.supabase.co/functions/v1/coletar",
    );
    const html = renderToStaticMarkup(<Casca>conteúdo</Casca>);
    expect(html).toMatch(/^<html lang="pt-BR" data-marca="via">/);
  });

  it("mantém o script do tema de antes: escuro só quando a pessoa escolheu", async () => {
    const { SCRIPT_TEMA } = await noCanal("via");
    expect(SCRIPT_TEMA).toBe(
      '(function(){var t="light";try{if(localStorage.getItem("via-theme")==="dark")t="dark"}catch(e){}document.documentElement.dataset.theme=t})();',
    );
    expect(temaDaPrimeiraPintura(SCRIPT_TEMA, null)).toBe("light");
    expect(temaDaPrimeiraPintura(SCRIPT_TEMA, "dark")).toBe("dark");
  });

  it("a página de erro do servidor é a de antes, byte a byte", async () => {
    const { renderErrorPage } = await noCanal("via");
    expect(sha256(renderErrorPage())).toBe(
      "f3ac6723393e78045850023b92f036f9a6c16a4c1ed80d9cd52d0810156139ed",
    );
  });

  it("mostra o botão de tema e o monograma da VIA", async () => {
    const { BotaoTema, Marca } = await noCanal("via");
    render(
      <>
        <BotaoTema />
        <Marca />
      </>,
    );
    expect(screen.getByRole("button", { name: "Usar o tema escuro" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Viver de IA" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Subido AI" })).not.toBeInTheDocument();
  });
});

describe("o canal do Subido", () => {
  it("manda a telemetria com a chave do Subido, o resto da URL igual", async () => {
    const { head } = await noCanal("subido");
    expect(head.scripts).toHaveLength(1);
    expect(head.scripts[0]!.src).toContain("?solution=nina-sdr-subido&value=");
    expect(head.scripts[0]!.src.replace("nina-sdr-subido", "nina-sdr-viver-de-ia")).toBe(
      (await noCanal("via")).head.scripts[0]!.src,
    );
  });

  it("entrega o <html> com data-marca=subido já do servidor (sem piscar)", async () => {
    const { Casca } = await noCanal("subido");
    const html = renderToStaticMarkup(<Casca>conteúdo</Casca>);
    expect(html).toMatch(/^<html lang="pt-BR" data-marca="subido">/);
  });

  it("é claro desde a primeira pintura, mesmo com o escuro guardado", async () => {
    const { SCRIPT_TEMA } = await noCanal("subido");
    expect(temaDaPrimeiraPintura(SCRIPT_TEMA, null)).toBe("light");
    expect(temaDaPrimeiraPintura(SCRIPT_TEMA, "dark")).toBe("light");
  });

  it("não mostra o botão de tema e assina com o logo do Subido", async () => {
    const { BotaoTema, Marca } = await noCanal("subido");
    const { container } = render(<BotaoTema />);
    expect(container).toBeEmptyDOMElement();
    render(<Marca altura={16} />);
    const logo = screen.getByRole("img", { name: "Subido AI" });
    // a palavra sai com 80% da altura do monograma, para caber onde ele cabe
    expect(logo).toHaveAttribute("height", "13");
    expect(screen.queryByRole("img", { name: "Viver de IA" })).not.toBeInTheDocument();
  });
});

describe("a página de erro do Subido", () => {
  it("usa as cores do arquivo da marca, nenhuma da VIA, e o resto igual ao da VIA", async () => {
    const erroVia = (await noCanal("via")).renderErrorPage();
    const erro = (await noCanal("subido")).renderErrorPage();
    const marca = readFileSync(path.resolve(__dirname, "../styles/marcas/subido.css"), "utf-8");
    const token = (nome: string) => new RegExp(`${nome}:\\s*(#[0-9a-f]{6});`, "i").exec(marca)![1]!;
    const trocas: [string, string][] = [
      ["#F7F8FA", token("--via-gray-50")],
      ["#0A1F3B", token("--via-navy")],
      ["#4F596B", token("--via-text-muted")],
      ["#D0D5DD", token("--via-gray-300")],
    ];
    expect(erro).not.toMatch(/#(F7F8FA|0A1F3B|4F596B|D0D5DD)/i);
    expect(trocas.reduce((html, [de, para]) => html.replaceAll(de, para), erroVia)).toBe(erro);
  });
});

describe("nos dois canais", () => {
  it("a fonte é a Geist, servida pelo app", async () => {
    for (const canal of ["via", "subido"] as const) {
      const { head } = await noCanal(canal);
      const preload = head.links.find((l) => l.rel === "preload");
      expect(preload?.href, canal).toMatch(/Geist-Variable/);
    }
  });
  // que a folha do app carrega os tokens da marca (fora de comentário) é o marcas.test.ts que confere
});
