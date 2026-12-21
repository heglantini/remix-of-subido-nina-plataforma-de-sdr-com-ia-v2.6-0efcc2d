// O número da linha (spec, seção 8). A discagem usa a mesma tabela de casos da
// telefone_numero_discavel (src/test/banco/telefone-numeros-casos.ts): paridade SQL e TypeScript.
import { describe, expect, it } from "vitest";

import { CASOS_CANONICO, CASOS_DISCAGEM } from "@/test/banco/telefone-numeros-casos";

import {
  ANI_NACIONAL_PROVADO,
  canonicaDoChamador,
  canonicaDoRecebido,
  discavelDoGuardado,
  discavelDoPedido,
  ehCanonico,
  ehFixoBR,
  formatarNumero,
  numeroDaLinha,
  numeroDoChamador,
  numeroParaDiscar,
  telefoneCanonico,
  FORMATOS_NACIONAIS,
  type Chamador,
  type FormatoNacional,
} from "./numero";

describe("numeroDoChamador (seção 8.1, AA5)", () => {
  const br = (brasil: string) => ({ brasil });
  const nac = (nacional: string, formato: FormatoNacional) => ({ nacional, formato });
  const fora = (estrangeiro: string) => ({ estrangeiro });
  const casos: [string | null, Chamador | null][] = [
    // "+" e de 8 a 15 dígitos
    ["+5548988446890", br("5548988446890")],
    ["+14155550100", fora("+14155550100")],
    ["+55 (48) 98844-6890", br("5548988446890")],
    ["+1234567", null],
    ["+1234567890123456", null],
    // o código do país nunca começa com zero
    ["+0123456789", null],
    // "+55" passa pela validação brasileira e sai na forma canônica (o celular de 12 ganha o 9)
    ["+5501988446890", null],
    ["+5548188446890", null],
    ["+554888446890", br("5548988446890")],
    // "00" e internacional
    ["0014155550100", fora("+14155550100")],
    ["005548988446890", br("5548988446890")],
    // 12 ou 13 dígitos com 55: com o país
    ["5548988446890", br("5548988446890")],
    ["554833334444", br("554833334444")],
    ["554888446890", br("5548988446890")],
    // AA5: 10 ou 11 dígitos, sem o país
    ["48988446890", nac("5548988446890", "11_sem_prefixo")],
    ["4833334444", nac("554833334444", "10_sem_prefixo")],
    ["(48) 3333-4444", nac("554833334444", "10_sem_prefixo")],
    ["48.3333.4444", nac("554833334444", "10_sem_prefixo")],
    // "0" + DDD + número
    ["048988446890", nac("5548988446890", "11_com_zero")],
    ["04833334444", nac("554833334444", "10_com_zero")],
    // "0" + operadora + DDD + número
    ["02148988446890", nac("5548988446890", "11_com_operadora")],
    ["0154833334444", nac("554833334444", "10_com_operadora")],
    // 8 ou 9 dígitos: até a prova da Zadarma, não identificado
    ["988446890", null],
    ["33334444", null],
    // URI SIP: só a parte do usuário, antes da limpeza
    ["sip:+5548988446890@sip.rtc.elevenlabs.io", br("5548988446890")],
    ["<sip:5548988446890@pbx.zadarma.com;user=phone>", br("5548988446890")],
    ["sips:048988446890@op.com:5061", nac("5548988446890", "11_com_zero")],
    ["sip:48988446890@pbx.zadarma.com", nac("5548988446890", "11_sem_prefixo")],
    ["sip:anonymous@anonymous.invalid", null],
    ["sip:pbx.zadarma.com", null],
    ["sip:;tag=1@host", null],
    // ocultos e vazios
    ["", null],
    ["   ", null],
    ["anonymous", null],
    ["Unknown", null],
    ["private", null],
    ["restricted", null],
    [null, null],
    // outro caractere: não engole ramal
    ["48988446890;ext=12", null],
    ["48988446890,12", null],
    ["48988446890#", null],
    ["*48988446890", null],
    ["48988446890 ramal 2", null],
    ["tel:+5548988446890", null],
    ["+55 48 98844‑6890", null],
    ["‎+5548988446890", null],
    // P2-13: tabulação ou quebra de linha nas pontas também recusa (só o espaço comum sai)
    ["\t+5548988446890", null],
    ["+5548988446890\n", null],
    ["\r\n48988446890", null],
    ["sip:+5548988446890@host\t", null],
    ["  +5548988446890  ", br("5548988446890")],
    // Y2: fora do Brasil, com o "+" ou o "00", fica fora (o ambíguo alemão +49 911 123456 tem 11
    // dígitos e, sem o "+", seria lido como um celular do DDD 49)
    ["+49 911 123456", fora("+49911123456")],
    ["0049 911 123456", fora("+49911123456")],
    ["sip:+49911123456@sip.rtc.elevenlabs.io", fora("+49911123456")],
    // sem o "+", a regra dos 10 ou 11 dígitos do Brasil vale, mas como nacional: só vincula com o
    // formato provado do provedor (AA5)
    ["49 911 123456", nac("5549911123456", "11_sem_prefixo")],
    // DDD e primeiro dígito
    ["1088446890", null],
    ["01988446890", nac("5519988446890", "10_com_zero")],
    ["4818844689", null],
  ];
  it.each(casos)("%j → %j", (entrada, esperado) => {
    expect(numeroDoChamador(entrada)).toEqual(esperado);
  });

  it("a forma canônica do Brasil, com ou sem o país; o de fora e o oculto não têm", () => {
    expect(canonicaDoChamador({ brasil: "5548988446890" })).toBe("5548988446890");
    expect(canonicaDoChamador({ nacional: "5548988446890", formato: "11_sem_prefixo" })).toBe(
      "5548988446890",
    );
    expect(canonicaDoChamador({ estrangeiro: "+49911123456" })).toBeNull();
    expect(canonicaDoChamador(null)).toBeNull();
  });

  it("AA5, AB3 e AD1: nenhum formato provado em nenhuma rota; o SIP genérico não tem entrada", () => {
    expect(Object.keys(ANI_NACIONAL_PROVADO).sort()).toEqual([
      "twilio",
      "zadarma_tcp",
      "zadarma_tls",
    ]);
    for (const formatos of Object.values(ANI_NACIONAL_PROVADO)) {
      expect(Object.keys(formatos).sort()).toEqual([...FORMATOS_NACIONAIS].sort());
      expect(Object.values(formatos).every((v) => v === false)).toBe(true);
    }
  });
});

describe("numeroParaDiscar (seção 8.2): a tabela do banco", () => {
  it.each(CASOS_DISCAGEM.map((c) => [c.entrada, c] as const))("%j", (_entrada, caso) => {
    const r = numeroParaDiscar(caso.entrada);
    if (caso.canonica === null) {
      expect(r).toEqual({ ok: false, motivo: caso.motivo });
    } else {
      expect(r).toEqual({ ok: true, discavel: `+${caso.canonica}`, digitos: caso.canonica });
    }
  });

  it("sem texto: numero_invalido", () => {
    expect(numeroParaDiscar(null)).toEqual({ ok: false, motivo: "numero_invalido" });
    expect(numeroParaDiscar(undefined)).toEqual({ ok: false, motivo: "numero_invalido" });
  });
});

describe("canonicaDoRecebido (S2)", () => {
  it("o called_number e o caller_id na forma de discar", () => {
    expect(canonicaDoRecebido("+5548988446890")).toBe("5548988446890");
    expect(canonicaDoRecebido("sip:554888446890@host")).toBe("5548988446890");
    expect(canonicaDoRecebido("+554833334444")).toBe("554833334444");
    expect(canonicaDoRecebido("+14155550100")).toBeNull();
    // Y2: a forma canônica é só brasileira; o de fora não entra em comparação nenhuma
    expect(canonicaDoRecebido("+49 911 123456")).toBeNull();
    expect(numeroParaDiscar("+49 911 123456")).toEqual({ ok: false, motivo: "fora_do_brasil" });
    expect(canonicaDoRecebido("anonymous")).toBeNull();
    // o número chamado nacional (sem o país) compara com o da linha: ele não acha ficha nenhuma
    expect(canonicaDoRecebido("4833334444")).toBe("554833334444");
    expect(canonicaDoRecebido("04833334444")).toBe("554833334444");
  });

  it("fixo e celular com a mesma numero_chave não são iguais", () => {
    // 55 48 3844-6890 (fixo) e 55 48 9 3844-6890 (celular) dividem a chave tolerante
    expect(canonicaDoRecebido("+554838446890")).toBe("554838446890");
    expect(canonicaDoRecebido("+5548938446890")).toBe("5548938446890");
  });
});

describe("ehFixoBR, formatarNumero e numeroDaLinha", () => {
  it("fixo só com 12 dígitos e local de 2 a 5", () => {
    expect(ehFixoBR("554833334444")).toBe(true);
    expect(ehFixoBR("554853334444")).toBe(true);
    expect(ehFixoBR("554863334444")).toBe(false);
    expect(ehFixoBR("5548988446890")).toBe(false);
    expect(ehFixoBR("14155550100")).toBe(false);
  });

  it("formata", () => {
    expect(formatarNumero("5548988446890")).toBe("+55 48 98844-6890");
    expect(formatarNumero("554833334444")).toBe("+55 48 3333-4444");
    expect(formatarNumero("14155550100")).toBe("+14155550100");
  });

  it("o número do formulário", () => {
    expect(numeroDaLinha("+55 48 3333-4444")).toEqual({
      digitos: "554833334444",
      discavel: "+554833334444",
    });
    expect(numeroDaLinha("+1 415 555 0100")).toBeNull();
    expect(numeroDaLinha("abc")).toBeNull();
  });
});

describe("telefoneCanonico (Y2): a regra do número guardado, a tabela do banco", () => {
  it.each(CASOS_CANONICO.map((c) => [c.guardado, c] as const))("%j", (_g, caso) => {
    expect(telefoneCanonico(caso.guardado)).toBe(caso.canonica);
    expect(ehCanonico(caso.guardado)).toBe(caso.canonica === caso.guardado);
  });

  it("o alemão guardado pelo WhatsApp nunca vira celular do Brasil (a numeroParaDiscar viraria)", () => {
    expect(numeroParaDiscar("49911123456")).toMatchObject({ ok: true, digitos: "5549911123456" });
    expect(discavelDoGuardado("49911123456")).toEqual({ ok: false, motivo: "numero_invalido" });
    expect(discavelDoGuardado("+49911123456")).toEqual({ ok: false, motivo: "fora_do_brasil" });
    expect(discavelDoPedido("+49911123456")).toEqual({ ok: false, motivo: "fora_do_brasil" });
  });

  it("o pedido da tela: o discável do seletor ou o valor guardado; nada além do 9 do celular antigo", () => {
    const celular = { ok: true, discavel: "+5548988446890", digitos: "5548988446890" };
    expect(discavelDoPedido("+5548988446890")).toEqual(celular);
    expect(discavelDoPedido("5548988446890")).toEqual(celular);
    expect(discavelDoPedido("554888446890")).toEqual(celular);
    expect(discavelDoPedido("+554888446890")).toEqual(celular);
    // formatado ou sem o país: não é a forma guardada
    expect(discavelDoPedido("+55 48 98844-6890").ok).toBe(false);
    expect(discavelDoPedido("48988446890").ok).toBe(false);
    expect(discavelDoPedido(null).ok).toBe(false);
  });
});
