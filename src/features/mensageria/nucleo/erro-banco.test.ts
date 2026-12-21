// O helper único do desvio 124 do PR 2: a resposta do PostgREST sem representação (data null,
// error null) nunca é a lista vazia, o false nem o valor do enum.
import { describe, expect, it } from "vitest";

import { colecao, ErroBanco, simOuNao, umValor } from "./erro-banco";

describe("erro-banco (desvio 124 do PR 2)", () => {
  it("colecao: só a lista vale; null, undefined e o objeto lançam fora_do_formato com a operação", () => {
    expect(colecao("op", [])).toEqual([]);
    expect(colecao("op", [1, 2])).toEqual([1, 2]);
    for (const cru of [null, undefined, {}, "x", 0]) {
      const erro = (() => {
        try {
          colecao("op", cru as never);
          return null;
        } catch (e) {
          return e;
        }
      })();
      expect(erro).toBeInstanceOf(ErroBanco);
      expect(erro).toMatchObject({ operacao: "op", codigo: "fora_do_formato" });
      expect(String((erro as Error).message)).toBe("op:fora_do_formato");
    }
  });

  it("colecao com o máximo: a lista maior lança; a vazia e a do tamanho certo valem", () => {
    expect(colecao("op", [], 1)).toEqual([]);
    expect(colecao("op", [{ id: 1 }], 1)).toEqual([{ id: 1 }]);
    expect(() => colecao("op", [{ id: 1 }, { id: 2 }], 1)).toThrow("op:fora_do_formato");
  });

  it("simOuNao: só o booleano do banco; null não é false", () => {
    expect(simOuNao("op", true)).toBe(true);
    expect(simOuNao("op", false)).toBe(false);
    for (const cru of [null, undefined, "true", 1]) {
      expect(() => simOuNao("op", cru)).toThrow("op:fora_do_formato");
    }
  });

  it("umValor: só um valor do enum; o desconhecido nunca vira o canal legado", () => {
    const CANAIS = ["whatsapp", "telefone"] as const;
    expect(umValor("op", "telefone", CANAIS)).toBe("telefone");
    expect(umValor("op", "whatsapp", CANAIS)).toBe("whatsapp");
    for (const cru of [null, undefined, "sip", "", "WHATSAPP"]) {
      expect(() => umValor("op", cru, CANAIS)).toThrow("op:fora_do_formato");
    }
  });
});
