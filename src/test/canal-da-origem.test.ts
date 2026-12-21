import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { CANAL } from "@/canal";

// Só no repositório de desenvolvimento: a main dele é a Nina da VIA, então a linha CANAL é "via". O
// pacote de cada canal (o remix do membro, a versão do Subido) sai sem a pasta interna, e aí este teste
// fica de fora: lá vale a linha que o pacote trouxe, e o canal.test.tsx confere que ela chega à tela.
// O nome da pasta é montado aos pedaços, como no interno-isolado.test.ts (uma linha que a cita seria
// apagada com ela).
const NOME = ["_", "interno"].join("");
const ORIGEM = existsSync(resolve(__dirname, "../..", NOME, "desenvolvimento.md"));

describe.skipIf(!ORIGEM)("o repositório de desenvolvimento", () => {
  it("é o canal da VIA (a versão do Subido troca a linha no pacote dela, nunca aqui)", () => {
    expect(CANAL).toBe("via");
  });
});
