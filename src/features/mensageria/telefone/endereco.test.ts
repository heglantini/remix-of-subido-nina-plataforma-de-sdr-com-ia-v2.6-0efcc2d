import { describe, expect, it } from "vitest";

import { urlLinhaEdge } from "../nucleo/endereco-edge";
import { urlsDaLinha } from "./endereco";

const REF = "abcdefghijklmnopqrst";
const LINHA = "11111111-2222-4333-8444-555555555555";

describe("os endereços da linha (T5)", () => {
  it("monta as quatro ações na nina-ligacoes", () => {
    expect(urlLinhaEdge(REF, LINHA, "pos-chamada")).toBe(
      `https://${REF}.supabase.co/functions/v1/nina-ligacoes/linha/${LINHA}/pos-chamada`,
    );
    expect(urlsDaLinha(REF, LINHA)).toEqual({
      inicio: `https://${REF}.supabase.co/functions/v1/nina-ligacoes/linha/${LINHA}/inicio`,
      equipe: `https://${REF}.supabase.co/functions/v1/nina-ligacoes/linha/${LINHA}/equipe`,
      "nao-ligar": `https://${REF}.supabase.co/functions/v1/nina-ligacoes/linha/${LINHA}/nao-ligar`,
      "pos-chamada": `https://${REF}.supabase.co/functions/v1/nina-ligacoes/linha/${LINHA}/pos-chamada`,
    });
  });

  it("ref ou linha fora do formato não viram outro endereço", () => {
    expect(() => urlLinhaEdge("REF", LINHA, "inicio")).toThrow("ref_invalido");
    expect(() => urlLinhaEdge(REF, "../x", "inicio")).toThrow("linha_invalida");
    expect(urlsDaLinha(null, LINHA)).toBeNull();
    expect(urlsDaLinha(REF, "ABCDEF00-2222-4333-8444-555555555555")).toBeNull();
  });
});
