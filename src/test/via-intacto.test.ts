import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// A pasta src/design-system/via/ é cópia do DS da VIA, presa a um commit. Este teste confere os
// hashes gravados no MANIFEST.sha256, sem rede: edição à mão (ou do agente do Lovable) aparece aqui.

const PASTA = path.resolve(__dirname, "../design-system/via");

function arquivos(pasta: string): string[] {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = path.join(pasta, nome);
    return statSync(caminho).isDirectory() ? arquivos(caminho) : [caminho];
  });
}

const manifesto = new Map(
  readFileSync(path.join(PASTA, "MANIFEST.sha256"), "utf-8")
    .trim()
    .split("\n")
    .map((linha) => {
      const [hash = "", rel = ""] = linha.split("  ");
      return [rel, hash] as const;
    }),
);

describe("a cópia do DS da VIA", () => {
  it("tem os mesmos arquivos do manifesto, nem a mais nem a menos", () => {
    const naPasta = arquivos(PASTA)
      .map((caminho) => path.relative(PASTA, caminho).split(path.sep).join("/"))
      .filter((rel) => rel !== "MANIFEST.sha256")
      .sort();
    expect(naPasta).toEqual([...manifesto.keys()].sort());
  });

  it("não foi editada: cada arquivo bate com o hash gravado", () => {
    const diferentes = [...manifesto].filter(
      ([rel, hash]) =>
        createHash("sha256")
          .update(readFileSync(path.join(PASTA, rel)))
          .digest("hex") !== hash,
    );
    expect(diferentes.map(([rel]) => rel)).toEqual([]);
  });
});
