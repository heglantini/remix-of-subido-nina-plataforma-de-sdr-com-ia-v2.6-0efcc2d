// Os dublês das portas da linha (telefone/__testes__/) só entram nos testes (spec,
// seção 12 e T31): nenhum módulo de produção importa de lá, nem pelo alias, nem por caminho
// relativo. Se um importasse, a fábrica de produção poderia acabar com um banco em memória.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "../../..");
const PASTA = "__testes__";

function arquivos(dir: string): string[] {
  const lista: string[] = [];
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) lista.push(...arquivos(caminho));
    else if (/\.(m?[jt]sx?)$/.test(nome)) lista.push(caminho);
  }
  return lista;
}

/** Arquivo de teste, ou dentro de uma pasta de dublês: pode importar os dublês. */
function ehDeTeste(caminho: string): boolean {
  const rel = relative(SRC, caminho).split("\\").join("/");
  return /\.test\.[jt]sx?$/.test(rel) || rel.split("/").includes(PASTA) || rel.startsWith("test/");
}

const IMPORTA = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g;

describe("os dublês da linha ficam nos testes", () => {
  it("nenhum módulo de produção em src/ importa de telefone/__testes__/", () => {
    const culpados: string[] = [];
    for (const caminho of arquivos(SRC)) {
      if (ehDeTeste(caminho)) continue;
      const texto = readFileSync(caminho, "utf8");
      for (const m of texto.matchAll(IMPORTA)) {
        const alvo = m[1] ?? "";
        if (alvo.split("/").includes(PASTA)) culpados.push(relative(SRC, caminho));
      }
    }
    expect(culpados).toEqual([]);
  });

  it("a varredura acha o import quando ele existe (o teste não passa vazio)", () => {
    const exemplo = 'import { cenario } from "../telefone/__testes__/mundo";';
    const alvos = [...exemplo.matchAll(IMPORTA)].map((m) => m[1]);
    expect(alvos).toEqual(["../telefone/__testes__/mundo"]);
    expect(arquivos(SRC).length).toBeGreaterThan(100);
  });
});
