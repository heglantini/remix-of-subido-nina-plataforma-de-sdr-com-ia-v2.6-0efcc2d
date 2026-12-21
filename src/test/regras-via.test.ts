import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// As regras da marca da VIA que dá para conferir lendo o código (regras do projeto, "Visual"). Vale para o que
// é nosso: a cópia do DS, os arquivos gerados e o shadcn ficam de fora. Os tokens da marca Subido
// (src/styles/marcas/subido.css) são as cores dela: só eles podem ter as cores do Subido, e só valem
// com data-marca="subido" (src/test/marcas.test.ts).

const SRC = path.resolve(__dirname, "..");
const FORA = [
  "design-system",
  "test",
  path.join("integrations", "supabase"),
  path.join("components", "ui"),
];

function arquivos(pasta: string, filtro: RegExp): string[] {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = path.join(pasta, nome);
    const rel = path.relative(SRC, caminho);
    if (FORA.some((f) => rel === f || rel.startsWith(f + path.sep))) return [];
    if (statSync(caminho).isDirectory()) return arquivos(caminho, filtro);
    return filtro.test(nome) && !/\.(test|spec)\./.test(nome) ? [caminho] : [];
  });
}

const semComentario = (texto: string) =>
  texto.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1");
const ler = (caminho: string) => semComentario(readFileSync(caminho, "utf-8"));
const rel = (caminho: string) => path.relative(SRC, caminho).split(path.sep).join("/");

const folhas = arquivos(SRC, /\.css$/);
const telas = arquivos(SRC, /\.tsx$/);

/** O arquivo de tokens da marca Subido: as cores dele são as da marca, não cor solta numa tela. */
const MARCA_SUBIDO = "styles/marcas/subido.css";

/** Cor crua permitida, e por quê. */
const COR_CRUA: Record<string, RegExp> = {
  // a paleta da marca Subido, em token
  [MARCA_SUBIDO]: /^#[0-9a-f]{6}$/i,
  // cor de marca de terceiro e o fundo do logo que só funciona no escuro
  "styles/subido.css": /^#(25d366|16181d)$/i,
  // a mídia simulada do exemplo (foto, vídeo e figurinha que o lead "mandou") fixa as próprias cores
  "features/plataforma/comum/Bolha.tsx": /^#[0-9a-f]{3,8}$/i,
};

const HEX = /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;

/** Os blocos de declaração de um CSS, com o seletor. */
function blocos(css: string): { seletor: string; corpo: string }[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    seletor: m[1]!.trim().replace(/\s+/g, " "),
    corpo: m[2]!,
  }));
}

/** As camadas de uma sombra: as vírgulas de fora dos parênteses. */
function camadasDe(valor: string): string[] {
  const camadas: string[] = [""];
  let fundo = 0;
  for (const letra of valor) {
    if (letra === "(") fundo += 1;
    if (letra === ")") fundo -= 1;
    if (letra === "," && fundo === 0) camadas.push("");
    else camadas[camadas.length - 1] += letra;
  }
  return camadas.map((c) => c.trim());
}

describe("regras da marca da VIA", () => {
  it("não há cor crua fora das exceções: só token", () => {
    const achados: string[] = [];
    for (const caminho of [...folhas, ...telas]) {
      const texto = ler(caminho);
      const permitida = COR_CRUA[rel(caminho)];
      // em TSX, só conta o que está em texto entre aspas (um `#id` de âncora não é cor: começa com letra
      // fora de a-f ou tem mais que 8 caracteres)
      const valores = caminho.endsWith(".css")
        ? (texto.match(HEX) ?? [])
        : [...texto.matchAll(/["'`]([^"'`\n]*)["'`]/g)].flatMap((m) => m[1]!.match(HEX) ?? []);
      for (const cor of valores) {
        if (!permitida?.test(cor)) achados.push(`${rel(caminho)}: ${cor}`);
      }
      if (/\brgba?\(/.test(texto) && !permitida) achados.push(`${rel(caminho)}: rgb()`);
    }
    expect(achados).toEqual([]);
  });

  it("não há azul vivo nem navy do visual antigo, nem nas exceções (salvo os tokens da marca Subido)", () => {
    const velhas = /#(0b91f8|0668b8|0e1531|1c2750|7cc4ff|f5b82e)/i;
    const achados = [...folhas, ...telas].filter(
      (c) => rel(c) !== MARCA_SUBIDO && velhas.test(ler(c)),
    );
    expect(achados.map(rel)).toEqual([]);
    // o âmbar vivo do visual antigo (#f5b82e) não volta nem nos tokens do Subido
    expect(ler(path.join(SRC, MARCA_SUBIDO))).not.toMatch(/#f5b82e/i);
  });

  it("não há itálico nem caixa alta", () => {
    const achados = folhas.filter((c) =>
      /font-style:\s*(italic|oblique)|text-transform:\s*uppercase/.test(ler(c)),
    );
    expect(achados.map(rel)).toEqual([]);
  });

  it("não há barra lateral colorida", () => {
    const achados: string[] = [];
    for (const caminho of folhas) {
      for (const { seletor, corpo } of blocos(ler(caminho))) {
        const borda = /border-(?:left|inline-start):\s*([^;]+)/.exec(corpo)?.[1] ?? "";
        const grossa = /\b([2-9]|\d{2,})px\b/.test(borda) && /solid/.test(borda);
        const inset = /box-shadow:[^;]*inset\s+-?([2-9]|\d{2,})px\s+0(px)?\s+0/.test(corpo);
        if (grossa || inset) achados.push(`${rel(caminho)}: ${seletor}`);
      }
    }
    expect(achados).toEqual([]);
  });

  it("não usa Sparkles nem BrainCircuit (clichê de IA)", () => {
    const achados = telas.filter((c) => /\b(Sparkles?|BrainCircuit)\b/.test(ler(c)));
    expect(achados.map(rel)).toEqual([]);
  });

  it("o vidro tem -webkit-backdrop-filter antes do backdrop-filter (o minify apaga o outro na ordem inversa)", () => {
    const achados: string[] = [];
    for (const caminho of folhas) {
      for (const { seletor, corpo } of blocos(ler(caminho))) {
        const padrao = corpo.search(/(?<!-webkit-)backdrop-filter\s*:/);
        if (padrao < 0) continue;
        const webkit = corpo.indexOf("-webkit-backdrop-filter");
        if (webkit < 0 || webkit > padrao) achados.push(`${rel(caminho)}: ${seletor}`);
      }
    }
    expect(achados).toEqual([]);
  });

  it("a sombra de elevação não usa tinta que clareia no escuro", () => {
    const achados: string[] = [];
    for (const caminho of folhas) {
      for (const { seletor, corpo } of blocos(ler(caminho))) {
        const sombras = [...corpo.matchAll(/(?:box-shadow|filter|text-shadow)\s*:\s*([^;]*)/g)];
        for (const [, valor = ""] of sombras) {
          // anel (0 0 0 Npx), fio sem desfoque (0 1px 0) e fio por dentro (inset) não são elevação
          const ruim = camadasDe(valor.replace(/drop-shadow\(/g, "(")).some(
            (c) =>
              !/\binset\b/.test(c) &&
              !/^\(?-?[\d.]+(px)?\s+-?[\d.]+(px)?\s+0(px)?\s/.test(c) &&
              /var\(--sb-(navy|navy-2|tinta|azul|azul-texto|branco)\)|var\(--via-(navy-\d+|white|text-primary)\)/.test(
                c,
              ),
          );
          if (ruim) achados.push(`${rel(caminho)}: ${seletor}`);
        }
      }
    }
    expect(achados).toEqual([]);
  });

  it("texto e superfície não usam navy nem branco fixos onde o tema muda", () => {
    const achados: string[] = [];
    for (const caminho of folhas) {
      for (const { seletor, corpo } of blocos(ler(caminho))) {
        // o par fixo (navy com branco por cima, ou o contrário) é escolha; texto navy solto, não
        const textoNavy = /(^|[\s;])color:\s*var\(--via-navy(-deep)?\)/.test(corpo);
        const fundoClaro = /background[^;]*var\(--via-white\)/.test(corpo);
        if (textoNavy && !fundoClaro) achados.push(`${rel(caminho)}: ${seletor}`);
      }
    }
    expect(achados).toEqual([]);
  });
});
