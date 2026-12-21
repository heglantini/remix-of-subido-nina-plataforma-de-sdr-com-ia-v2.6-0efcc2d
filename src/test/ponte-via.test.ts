import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// A ponte (src/styles/subido.css): os nomes --sb-* que as telas usam, apontando para os tokens da VIA.

const SRC = path.resolve(__dirname, "..");
const ler = (rel: string) => readFileSync(path.join(SRC, rel), "utf-8");
const semComentario = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

const ponte = semComentario(ler("styles/subido.css"));
const tokensVia = semComentario(ler("design-system/via/styles/tokens.css"));

/** As variáveis declaradas num CSS, com o último valor de cada uma. */
function declaradas(css: string): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) mapa.set(m[1]!, m[2]!.trim());
  return mapa;
}

const daPonte = declaradas(ponte);
const daVia = declaradas(tokensVia);

/** Nomes que não vêm da VIA, e por quê. Nome novo aqui precisa de motivo. */
const EXCECOES: Record<string, string> = {
  "--sb-whatsapp": "cor de marca de terceiro",
  "--sb-grafite": "fundo do logo de terceiro que só funciona no escuro",
  "--sb-fs-destaque": "medida fluida entre dois degraus da escala",
  "--sb-fs-secao": "título de seção de 22px, entre h4 (18) e h3 (24)",
  "--sb-lh-cartao": "a VIA não tem 1,3",
  "--sb-lh-ui": "a VIA não tem 1,4 (é o da pílula dela, escrito direto)",
  "--sb-ls-corpo": "a VIA não tem token para o corpo (a regra é de -0,005 a -0,018em)",
  "--sb-ls-rotulo": "o -0,004em da pílula da VIA não é token",
  "--sb-ls-sigla": "sigla em capa",
  "--sb-ls-gigante": "numeral gigante",
  "--sb-controle": "alvo de toque",
  "--sb-controle-campo": "alvo de toque",
  "--sb-controle-principal": "alvo de toque",
  "--sb-controle-compacto": "alvo de toque",
  "--sb-item-nav": "alvo de toque",
  "--sb-sidebar": "layout",
  "--sb-sidebar-trilho": "layout",
  "--sb-trilho-item-l": "layout",
  "--sb-trilho-item-a": "layout",
  "--sb-topo": "layout",
  "--sb-topo-celular": "layout",
  "--sb-conteudo-max": "layout",
  "--sb-conteudo-amplo": "layout",
  "--sb-coluna-apoio": "layout",
  "--sb-coluna-apoio-max": "layout",
  "--sb-lista-max": "layout",
  "--sb-dock-altura": "layout",
  "--sb-ease-mola-leve": "mola entre a smooth e a bounce",
  "--sb-ease-travessia": "percurso longo do símbolo",
};

function chegaNaVia(nome: string, vistos: string[] = []): boolean {
  if (nome in EXCECOES || vistos.includes(nome)) return false;
  const valor = daPonte.get(nome);
  if (valor === undefined) return false;
  if (/var\(--via-/.test(valor)) return true;
  const usados = [...valor.matchAll(/var\((--(?:sb|app)-[\w-]+)\)/g)].map((m) => m[1]!);
  return usados.some((u) => u in EXCECOES || chegaNaVia(u, [...vistos, nome]));
}

function arquivosCss(pasta: string): string[] {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = path.join(pasta, nome);
    if (caminho.endsWith(path.join("design-system", "via"))) return [];
    if (statSync(caminho).isDirectory()) return arquivosCss(caminho);
    return nome.endsWith(".css") ? [caminho] : [];
  });
}

describe("a ponte de tokens", () => {
  it("leva todo --sb-* e --app-* a um token da VIA, salvo as exceções com motivo", () => {
    const soltos = [...daPonte.keys()]
      .filter((nome) => /^--(sb|app)-/.test(nome))
      .filter((nome) => !(nome in EXCECOES) && !chegaNaVia(nome));
    expect(soltos).toEqual([]);
  });

  it("não tem exceção sobrando", () => {
    for (const nome of Object.keys(EXCECOES)) {
      expect(daPonte.has(nome), nome).toBe(true);
      expect(daPonte.get(nome), nome).not.toMatch(/^var\(--via-[\w-]+\)$/);
    }
  });

  it("só usa token que a VIA tem", () => {
    const usados = new Set([...ponte.matchAll(/var\((--via-[\w-]+)/g)].map((m) => m[1]!));
    expect([...usados].filter((nome) => !daVia.has(nome))).toEqual([]);
  });

  it("ninguém fora da cópia redefine um --via-*, salvo os tokens da marca Subido", () => {
    // o arquivo da marca só vale com data-marca="subido": src/test/marcas.test.ts confere o escopo
    const marca = path.join(SRC, "styles", "marcas", "subido.css");
    const culpados = arquivosCss(SRC).filter(
      (caminho) =>
        caminho !== marca &&
        /(^|[\s{;])--via-(?!mx|my|rim|spec)[\w-]+\s*:/.test(
          semComentario(readFileSync(caminho, "utf-8")),
        ),
    );
    expect(culpados.map((c) => path.relative(SRC, c))).toEqual([]);
  });

  it("todo --sb-*, --app-* e --via-* usado pelas telas existe", () => {
    const faltando = new Set<string>();
    for (const caminho of arquivosCss(SRC)) {
      const css = semComentario(readFileSync(caminho, "utf-8"));
      const locais = declaradas(css);
      for (const m of css.matchAll(/var\((--(?:sb|app|via)-[\w-]+)\s*([,)])/g)) {
        const nome = m[1]!;
        // com valor de reserva, ou escrita pela própria tela (style inline), não precisa existir na folha
        if (m[2] === "," || daPonte.has(nome) || daVia.has(nome) || locais.has(nome)) continue;
        faltando.add(`${path.relative(SRC, caminho)}: ${nome}`);
      }
    }
    expect([...faltando]).toEqual([]);
  });
});
