// O contrato da linha de telefone: as entradas das funções de tela só aceitam a forma certa e nunca
// citam o valor recebido, e sem o adaptador real (S5 da revisão 2) toda lógica de tela devolve
// { ok: false, disponivel: false }.
import { describe, expect, it, vi } from "vitest";

import type { ContextoUsuario } from "../configuracao.server";
import {
  estadoLigarTelefoneLogica,
  ligarPorTelefoneLogica,
  marcarNaoLigarLogica,
} from "../configuracao/ligar-telefone.server";
import {
  agentesNosCanaisLogica,
  ativarLinhaLogica,
  conferirLinhaLogica,
  desativarLinhaLogica,
  desistirAtivacaoLinhaLogica,
  estadoLinhaLogica,
  jaApagueiLinhaLogica,
  liberarNumeroLogica,
  listarOposicoesLogica,
  salvarAjustesLinhaLogica,
  tentarDeNovoLinhaLogica,
} from "../configuracao/linha.server";
import {
  lerEntradaAjustesLinha,
  lerEntradaFormularioLinha,
  lerEntradaLigarTelefone,
  lerEntradaLinhaTelefone,
  lerEntradaTentarDeNovoTelefone,
  lerEntradaVaziaTelefone,
} from "./entradas";
import { portasDeProducao } from "./padrao.server";
import { HORARIO_PADRAO, telefoneIndisponivel } from "./tipos";

// a fábrica da linha de telefone sem o adaptador real (o caminho destes testes), qualquer que seja o
// valor da constante: o commit de integração só a liga (spec, seção 15.1)
vi.mock("./adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: false }));

const ctx = { supabase: {}, userId: "u" } as unknown as ContextoUsuario;
const CONVERSA = "11111111-1111-4111-8111-111111111111";

describe("as entradas da linha", () => {
  it("Twilio, Zadarma e SIP genérico com ACL e com digest", () => {
    expect(
      lerEntradaFormularioLinha({
        formulario: {
          numero: "+55 48 3333-4444",
          nomeEmpresa: "Loja",
          provedor: "twilio",
          twilio: { accountSid: "AC1", authToken: "t" },
        },
      }).formulario.provedor,
    ).toBe("twilio");
    expect(
      lerEntradaFormularioLinha({
        formulario: {
          numero: "+55 48 3333-4444",
          nomeEmpresa: "Loja",
          provedor: "sip",
          preset: "zadarma",
          zadarma: { usuario: "u", senha: "s" },
        },
      }).formulario,
    ).toMatchObject({ preset: "zadarma" });
    const generico = (entrada: unknown) =>
      lerEntradaFormularioLinha({
        formulario: {
          numero: "+55 48 3333-4444",
          nomeEmpresa: "Loja",
          provedor: "sip",
          preset: "generico",
          sip: { endereco: "sip.op.com", transporte: "tcp", cifraMidia: "disabled", entrada },
        },
      }).formulario;
    expect(generico({ acl: ["1.2.3.4/32"] })).toMatchObject({
      sip: { entrada: { acl: ["1.2.3.4/32"] } },
    });
    expect(generico({ digest: { usuario: "a", senha: "b" } })).toMatchObject({
      sip: { entrada: { digest: { usuario: "a" } } },
    });
    expect(() => generico({})).toThrow("Pedido inválido.");
  });

  it("o erro nunca cita o valor recebido", () => {
    const segredo = "segredo-que-nao-pode-vazar";
    let mensagem = "";
    try {
      lerEntradaFormularioLinha({
        formulario: {
          numero: "+55",
          nomeEmpresa: "x",
          provedor: "twilio",
          twilio: { accountSid: segredo, authToken: 42 },
        },
      });
    } catch (e) {
      mensagem = String(e);
    }
    expect(mensagem).toContain("Pedido inválido.");
    expect(mensagem).not.toContain(segredo);
  });

  it("ajustes, ligar e vazio", () => {
    expect(
      lerEntradaAjustesLinha({
        linhaId: CONVERSA,
        campos: { saidaLigada: false, horario: HORARIO_PADRAO },
      }),
    ).toEqual({ linhaId: CONVERSA, campos: { saidaLigada: false, horario: HORARIO_PADRAO } });
    // P3-4: só os campos mudados; nenhum, ou um tipo errado, recusa
    expect(() => lerEntradaAjustesLinha({ linhaId: CONVERSA, campos: {} })).toThrow();
    expect(() =>
      lerEntradaAjustesLinha({ linhaId: CONVERSA, campos: { saidaLigada: "sim" } }),
    ).toThrow();
    expect(() => lerEntradaAjustesLinha({ campos: { saidaLigada: true } })).toThrow();
    expect(lerEntradaLigarTelefone({ conversaId: CONVERSA, numero: "48999990000" })).toEqual({
      conversaId: CONVERSA,
      numero: "48999990000",
    });
    expect(() => lerEntradaLigarTelefone({ conversaId: "x", numero: "1" })).toThrow();
    expect(lerEntradaVaziaTelefone(undefined)).toEqual({});
    expect(() => lerEntradaVaziaTelefone({ a: 1 })).toThrow();
    // v2.3: o Desativar e o Tentar de novo com o id da linha do cartão, opcional (o cliente de antes)
    expect(lerEntradaLinhaTelefone(undefined)).toEqual({});
    expect(lerEntradaLinhaTelefone(null)).toEqual({});
    expect(lerEntradaLinhaTelefone({})).toEqual({});
    expect(lerEntradaLinhaTelefone({ linhaId: CONVERSA })).toEqual({ linhaId: CONVERSA });
    expect(() => lerEntradaLinhaTelefone({ linhaId: "x" })).toThrow();
    expect(() => lerEntradaLinhaTelefone({ linhaId: 1 })).toThrow();
    expect(() => lerEntradaLinhaTelefone({ linhaId: CONVERSA, a: 1 })).toThrow();
    expect(() => lerEntradaLinhaTelefone("x")).toThrow();
  });

  it("lerEntradaTentarDeNovoTelefone: a linha e a intenção da linha ativa (5ª revisão do Sol no código)", () => {
    expect(lerEntradaTentarDeNovoTelefone(undefined)).toEqual({});
    expect(lerEntradaTentarDeNovoTelefone({})).toEqual({});
    expect(lerEntradaTentarDeNovoTelefone({ linhaId: CONVERSA })).toEqual({ linhaId: CONVERSA });
    expect(lerEntradaTentarDeNovoTelefone({ linhaId: CONVERSA, ativa: true })).toEqual({
      linhaId: CONVERSA,
      ativa: true,
    });
    expect(lerEntradaTentarDeNovoTelefone({ ativa: false })).toEqual({ ativa: false });
    expect(() => lerEntradaTentarDeNovoTelefone({ linhaId: CONVERSA, ativa: "sim" })).toThrow();
    expect(() => lerEntradaTentarDeNovoTelefone({ linhaId: "x", ativa: true })).toThrow();
    expect(() => lerEntradaTentarDeNovoTelefone({ linhaId: CONVERSA, a: 1 })).toThrow();
    expect(() => lerEntradaTentarDeNovoTelefone("x")).toThrow();
  });
});

describe("sem o adaptador real (S5)", () => {
  it("a fábrica de produção devolve null", async () => {
    expect(await portasDeProducao()).toBeNull();
  });

  it("toda lógica de tela devolve { ok: false, disponivel: false }", async () => {
    const resultados = await Promise.all([
      estadoLinhaLogica(ctx),
      ativarLinhaLogica(ctx, {
        numero: "+55 48 3333-4444",
        nomeEmpresa: "Loja",
        provedor: "twilio",
        twilio: { accountSid: "AC1", authToken: "t" },
      }),
      desativarLinhaLogica(ctx),
      tentarDeNovoLinhaLogica(ctx),
      desistirAtivacaoLinhaLogica(ctx),
      jaApagueiLinhaLogica(ctx),
      salvarAjustesLinhaLogica(ctx, { linhaId: CONVERSA, campos: { nomeEmpresa: "Loja" } }),
      conferirLinhaLogica(ctx),
      listarOposicoesLogica(ctx),
      liberarNumeroLogica(ctx, "5548999990000"),
      agentesNosCanaisLogica(ctx),
      estadoLigarTelefoneLogica(ctx, CONVERSA),
      ligarPorTelefoneLogica(ctx, { conversaId: CONVERSA, numero: "48999990000" }),
      marcarNaoLigarLogica(ctx, { conversaId: CONVERSA, numero: "48999990000" }),
    ]);
    for (const r of resultados) {
      expect(r).toEqual({ ok: false, disponivel: false, motivo: "sem_adaptador" });
      expect(telefoneIndisponivel(r)).toBe(true);
    }
  });
});
