// O conteúdo do formulário do "Ativar linha" e dos Ajustes (seções 9.1 e 11.1).
import { describe, expect, it } from "vitest";

import { montarImportacaoSip } from "@/features/servidor/telefone-elevenlabs";

import { enderecoDaAcl, validarAjustes, validarFormulario } from "./formulario";
import type { FormularioLinha } from "./tipos";

const LINHA = "11111111-0000-4000-8000-000000000001";
const SENHA = "senha-secreta-9";

function generico(entrada: unknown, extra: Record<string, unknown> = {}): FormularioLinha {
  return {
    numero: "+55 11 3333-4444",
    nomeEmpresa: "Loja",
    provedor: "sip",
    preset: "generico",
    sip: {
      endereco: "sip.operadora.com.br",
      transporte: "tls",
      cifraMidia: "required",
      entrada,
      ...extra,
    },
  } as FormularioLinha;
}

describe("validarFormulario", () => {
  it("SIP genérico com ACL e com digest: os corpos da importação", () => {
    const acl = validarFormulario(
      generico({ acl: ["200.1.2.3", " 200.1.2.0/24 ", "", "200.1.2.3"] }),
    );
    if (!acl.ok || acl.linha.credenciais.provedor !== "sip") throw new Error("esperava ok");
    expect(acl.linha.conexao).toEqual({
      provedor: "sip",
      endereco: "sip.operadora.com.br",
      transporte: "tls",
      cifraMidia: "required",
      entrada: { acl: ["200.1.2.3", "200.1.2.0/24"] },
    });
    expect(
      montarImportacaoSip({
        linhaId: LINHA,
        numero: acl.linha.numero,
        sip: acl.linha.credenciais.sip,
      }),
    ).toMatchSnapshot();
    const digest = validarFormulario(
      generico(
        { digest: { usuario: "entrada", senha: SENHA } },
        { usuario: "saida", senha: SENHA, dominioFrom: "operadora.com.br" },
      ),
    );
    if (!digest.ok || digest.linha.credenciais.provedor !== "sip") throw new Error("esperava ok");
    // nada de senha no que fica gravado
    expect(JSON.stringify(digest.linha.conexao)).not.toContain(SENHA);
    expect(digest.linha.conexao).toMatchObject({ entrada: { digest: true } });
    expect(
      montarImportacaoSip({
        linhaId: LINHA,
        numero: digest.linha.numero,
        sip: digest.linha.credenciais.sip,
      }),
    ).toMatchSnapshot();
  });

  it("SIP genérico sem ACL nem digest: recusa (R2)", () => {
    expect(validarFormulario(generico({ acl: [] }))).toMatchObject({
      erro: "sip_sem_identificacao",
    });
    expect(validarFormulario(generico({ acl: ["  "] }))).toMatchObject({
      erro: "sip_sem_identificacao",
    });
    expect(validarFormulario(generico({ digest: { usuario: "", senha: "x" } }))).toMatchObject({
      erro: "sip_sem_identificacao",
    });
  });

  it("os campos fora do formato, sem citar o valor", () => {
    const casos: [FormularioLinha, string][] = [
      [{ ...generico({ acl: ["1.2.3.4"] }), numero: "+1 212 555 0100" }, "numero"],
      [{ ...generico({ acl: ["1.2.3.4"] }), nomeEmpresa: "  " }, "nomeEmpresa"],
      [{ ...generico({ acl: ["1.2.3.4"] }), nomeEmpresa: "x".repeat(61) }, "nomeEmpresa"],
      [generico({ acl: ["1.2.3.4/4"] }), "entrada"],
      [generico({ acl: ["999.1.1.1"] }), "entrada"],
      [generico({ acl: ["1.2.3.4"] }, { endereco: "sip://x" }), "endereco"],
      [generico({ acl: ["1.2.3.4"] }, { usuario: "só usuário" }), "usuario"],
      [generico({ acl: ["1.2.3.4"] }, { usuario: "u" }), "usuario"],
      [generico({ acl: ["1.2.3.4"] }, { dominioFrom: "x:5060" }), "dominioFrom"],
    ];
    for (const [f, campo] of casos) {
      const r = validarFormulario(f);
      expect(r).toMatchObject({ ok: false, campo });
      expect(JSON.stringify(r)).not.toContain(SENHA);
    }
    const twilio = validarFormulario({
      numero: "+55 48 3333-4444",
      nomeEmpresa: "Loja",
      provedor: "twilio",
      twilio: { accountSid: "AC123", authToken: SENHA },
    });
    expect(twilio).toMatchObject({ erro: "twilio_invalido" });
    expect(JSON.stringify(twilio)).not.toContain(SENHA);
  });

  it("enderecoDaAcl", () => {
    expect(enderecoDaAcl("185.45.152.0/23")).toBe("185.45.152.0/23");
    expect(enderecoDaAcl("8.8.8.8")).toBe("8.8.8.8");
    expect(enderecoDaAcl("8.8.8.8/7")).toBeNull();
    expect(enderecoDaAcl("8.8.8")).toBeNull();
    expect(enderecoDaAcl("8.8.8.8/24/1")).toBeNull();
  });
});

describe("validarAjustes", () => {
  const base = {
    nomeEmpresa: "  Loja   Nova ",
    saidaLigada: true,
    tetoDiario: 50,
    tentativasPorContato: 3,
    horario: { semana: { inicio: 9, fim: 20 }, sabado: { inicio: 10, fim: 16 } },
  };

  it("aceita e limpa o nome", () => {
    expect(validarAjustes(base)).toMatchObject({ ok: true, ajustes: { nomeEmpresa: "Loja Nova" } });
  });

  it.each([
    { tetoDiario: 501 },
    { tentativasPorContato: 0 },
    { horario: { semana: { inicio: 9, fim: 22 }, sabado: null } },
    { horario: { semana: { inicio: 12, fim: 12 }, sabado: null } },
    { horario: { semana: { inicio: 9, fim: 20 }, sabado: { inicio: 7, fim: 10 } } },
  ])("recusa %j", (mudar) => {
    expect(validarAjustes({ ...base, ...mudar })).toMatchObject({
      ok: false,
      erro: "campos_invalidos",
    });
  });
});
