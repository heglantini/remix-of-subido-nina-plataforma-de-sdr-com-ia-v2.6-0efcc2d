// textoDepoisAlcanca (seção 9.5, R3): as quatro condições.
import { describe, expect, it } from "vitest";

import type { ConexaoServidor } from "../nucleo/tipos";
import { cenario } from "./__testes__/mundo";
import { alcanceOuErro, JANELA_META_MS, textoDepoisAlcanca } from "./texto-depois.server";

const CONVERSA = "cccccccc-0000-4000-8000-0000000000bb";
const NUMERO = "5548988446890";

function conexao(gateway: ConexaoServidor["gateway"]): ConexaoServidor {
  return {
    id: "c0000000-0000-4000-8000-000000000001",
    gateway,
    id_externo: "x",
    parametros: {},
    segredos: {},
    oficial: gateway === "meta",
  };
}

function mundoCom(
  gateway: ConexaoServidor["gateway"] | null,
  destino: { tipo: string; valor: string }[],
) {
  const { mundo } = cenario();
  mundo.conexao = gateway ? conexao(gateway) : null;
  const em = new Date(mundo.agoraMs - 60_000).toISOString();
  mundo.conversas.set(CONVERSA, {
    id: CONVERSA,
    contatoId: "d",
    nome: null,
    numeros: [NUMERO],
    modo: "nina",
    ultimaDoLeadEm: em,
    destino: destino as never,
    // P2-22: o vínculo de cada identificador e de cada fala com a conexão, sempre explícito
    identificadores: destino
      .filter((d) => d.tipo === "telefone")
      .map((d) => ({ valor: d.valor, conexaoId: mundo.conexao?.id ?? null })),
    falasDoLead: mundo.conexao ? [{ conexaoId: mundo.conexao.id, em }] : [],
  });
  return mundo;
}

describe("textoDepoisAlcanca", () => {
  it("o telefone do destino com a mesma forma canônica: alcança, com a conexão", async () => {
    for (const gateway of ["meta", "evolution", "zapi"] as const) {
      const m = mundoCom(gateway, [{ tipo: "telefone", valor: "554888446890" }]);
      expect(await textoDepoisAlcanca(m.nina, CONVERSA, NUMERO, m.agoraMs)).toEqual({
        alcanca: true,
        conexaoId: m.conexao!.id,
      });
    }
  });

  it("não alcança: sem conexão, Zernio, LID, BSUID, outro número, fixo, genérica", async () => {
    const casos: [
      ConexaoServidor["gateway"] | null,
      { tipo: string; valor: string }[],
      string | null,
    ][] = [
      [null, [{ tipo: "telefone", valor: NUMERO }], NUMERO],
      ["zernio", [{ tipo: "telefone", valor: NUMERO }], NUMERO],
      ["evolution", [{ tipo: "lid", valor: "1234567" }], NUMERO],
      ["meta", [{ tipo: "bsuid", valor: "BR.abc" }], NUMERO],
      ["zapi", [{ tipo: "telefone", valor: "5511988887777" }], NUMERO],
      ["zapi", [{ tipo: "telefone", valor: "554832221111" }], "554832221111"],
      ["zapi", [{ tipo: "telefone", valor: NUMERO }], null],
    ];
    for (const [gateway, destino, numero] of casos) {
      const m = mundoCom(gateway, destino);
      expect(await textoDepoisAlcanca(m.nina, CONVERSA, numero, m.agoraMs)).toEqual({
        alcanca: false,
        conexaoId: null,
      });
    }
  });

  it("na Meta, a janela de 24 h desde a última do lead (a ligação não abre a janela)", async () => {
    const m = mundoCom("meta", [{ tipo: "telefone", valor: NUMERO }]);
    const c = m.conversas.get(CONVERSA)!;
    c.falasDoLead = [
      { conexaoId: m.conexao!.id, em: new Date(m.agoraMs - JANELA_META_MS).toISOString() },
    ];
    expect((await textoDepoisAlcanca(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(false);
    c.falasDoLead = [];
    expect((await textoDepoisAlcanca(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(false);
  });

  it("Y3: na Meta, a janela só vale com um identificador telefone só na ficha (o do número que ligou)", async () => {
    // a janela aberta pelo B, a ligação do A: com os dois na ficha, não promete
    const dois = mundoCom("meta", [
      { tipo: "telefone", valor: NUMERO },
      { tipo: "telefone", valor: "5511988887777" },
    ]);
    expect(await textoDepoisAlcanca(dois.nina, CONVERSA, NUMERO, dois.agoraMs)).toEqual({
      alcanca: false,
      conexaoId: null,
    });
    // com o BSUID junto, mas um telefone só: promete
    const um = mundoCom("meta", [
      { tipo: "bsuid", valor: "BR.abc" },
      { tipo: "telefone", valor: NUMERO },
    ]);
    expect((await textoDepoisAlcanca(um.nina, CONVERSA, NUMERO, um.agoraMs)).alcanca).toBe(true);
    // fora da Meta, os dois números seguem a regra de hoje (o primeiro telefone)
    const zapi = mundoCom("zapi", [
      { tipo: "telefone", valor: NUMERO },
      { tipo: "telefone", valor: "5511988887777" },
    ]);
    expect((await textoDepoisAlcanca(zapi.nina, CONVERSA, NUMERO, zapi.agoraMs)).alcanca).toBe(
      true,
    );
  });

  it("Y2: o número de fora do Brasil nunca alcança", async () => {
    const m = mundoCom("zapi", [{ tipo: "telefone", valor: "+49911123456" }]);
    expect((await textoDepoisAlcanca(m.nina, CONVERSA, "+49911123456", m.agoraMs)).alcanca).toBe(
      false,
    );
  });

  it("alcanceOuErro: o mesmo cálculo, mas o banco fora lança", async () => {
    const m = mundoCom("zapi", [{ tipo: "telefone", valor: NUMERO }]);
    expect((await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(true);
    m.falhas.add("destinoDoContato");
    await expect(alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).rejects.toThrow("banco_fora");
  });

  it("o banco fora: não alcança, sem lançar", async () => {
    const m = mundoCom("meta", [{ tipo: "telefone", valor: NUMERO }]);
    m.falhas.add("conexaoAtiva");
    expect((await textoDepoisAlcanca(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(false);
  });
});

describe("P2-5 e Y3 com o P1-9: a prova da janela da Meta pela conexão", () => {
  const HORA = 60 * 60 * 1000;
  const OUTRA = "c0000000-0000-4000-8000-000000000002";

  it("a troca de conexão: a Meta X antiga, outro gateway recente e a X de volta não provam janela", async () => {
    const m = mundoCom("meta", [{ tipo: "telefone", valor: NUMERO }]);
    const x = m.conexao!.id;
    const c = m.conversas.get(CONVERSA)!;
    // o lead falou pela X há 30 h, depois pela Evolution (outra conexão) há 1 h; a X voltou a ser a
    // ativa. O ultima_do_lead_em agregado (1 h) abriria a janela; a prova pela conexão não abre
    c.ultimaDoLeadEm = new Date(m.agoraMs - HORA).toISOString();
    c.falasDoLead = [
      { conexaoId: x, em: new Date(m.agoraMs - 30 * HORA).toISOString() },
      { conexaoId: OUTRA, em: new Date(m.agoraMs - HORA).toISOString() },
    ];
    expect(await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).toEqual({
      alcanca: false,
      conexaoId: null,
    });
    // a fala recente pela própria X abre
    c.falasDoLead.push({ conexaoId: x, em: new Date(m.agoraMs - 2 * HORA).toISOString() });
    expect((await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(true);
  });

  it("o único telefone tem de ser desta conexão: o de outra conexão, ou sem conexão, não prova", async () => {
    const m = mundoCom("meta", [{ tipo: "telefone", valor: NUMERO }]);
    const x = m.conexao!.id;
    const c = m.conversas.get(CONVERSA)!;
    for (const conexaoId of [OUTRA, null]) {
      c.identificadores = [{ valor: NUMERO, conexaoId }];
      expect((await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(false);
    }
    // um nesta conexão e outro de outra: só o desta conta, e ele bate
    c.identificadores = [
      { valor: NUMERO, conexaoId: x },
      { valor: "5511988887777", conexaoId: OUTRA },
    ];
    expect((await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(true);
    // dois nesta conexão: a janela pode ser do outro
    c.identificadores.push({ valor: "5511977776666", conexaoId: x });
    expect((await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(false);
  });

  it("P2-22: o ultima_do_lead_em agregado sozinho não prova; a ligação pelo WhatsApp por esta conexão abre a janela como na base", async () => {
    const m = mundoCom("meta", [{ tipo: "telefone", valor: NUMERO }]);
    const x = m.conexao!.id;
    const c = m.conversas.get(CONVERSA)!;
    c.falasDoLead = [];
    c.ultimaDoLeadEm = new Date(m.agoraMs - HORA).toISOString();
    expect((await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(false);
    const iniciadaEm = new Date(m.agoraMs - HORA).toISOString();
    // a da empresa não atendida não abre; a da empresa concluída e a do lead, sim
    c.ligacoesWhatsapp = [{ conexaoId: x, direcao: "saida", status: "nao_completada", iniciadaEm }];
    expect((await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(false);
    c.ligacoesWhatsapp = [{ conexaoId: x, direcao: "saida", status: "concluida", iniciadaEm }];
    expect((await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(true);
    c.ligacoesWhatsapp = [
      { conexaoId: x, direcao: "entrada", status: "nao_completada", iniciadaEm },
    ];
    expect((await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(true);
    // por outra conexão, não
    c.ligacoesWhatsapp = [
      { conexaoId: OUTRA, direcao: "entrada", status: "concluida", iniciadaEm },
    ];
    expect((await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(false);
  });

  it("v2.1 (9ª revisão do Sol no PR #75): só a fala do próprio número prova; a de B pelo BSUID da ficha de A não abre a janela de A, nem a ligação de B; a sem autor (de antes da v2.1) conta como antes", async () => {
    const B = "5511977776666";
    const m = mundoCom("meta", [{ tipo: "telefone", valor: NUMERO }]);
    const x = m.conexao!.id;
    const c = m.conversas.get(CONVERSA)!;
    const em = new Date(m.agoraMs - HORA).toISOString();
    const alcanca = async () => (await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca;
    // a fala de B (autor B), a fala sem um número só ("") e a ligação de B: nenhuma prova a de A
    c.falasDoLead = [
      { conexaoId: x, em, numero: B },
      { conexaoId: x, em, numero: "" },
    ];
    c.ligacoesWhatsapp = [
      { conexaoId: x, direcao: "entrada", status: "concluida", iniciadaEm: em, numero: B },
    ];
    expect(await alcanca()).toBe(false);
    // a fala de A prova; a de A por outra conexão, não
    c.falasDoLead = [{ conexaoId: OUTRA, em, numero: NUMERO }];
    expect(await alcanca()).toBe(false);
    c.falasDoLead = [{ conexaoId: x, em, numero: NUMERO }];
    expect(await alcanca()).toBe(true);
    // a fala de A de 25 h atrás e a de B agora: não prova
    c.falasDoLead = [
      { conexaoId: x, em: new Date(m.agoraMs - 25 * HORA).toISOString(), numero: NUMERO },
      { conexaoId: x, em, numero: B },
    ];
    expect(await alcanca()).toBe(false);
    // a ligação de A prova; a sem autor (de antes da v2.1) também
    c.falasDoLead = [];
    for (const lig of [
      {
        conexaoId: x,
        direcao: "entrada" as const,
        status: "nao_completada",
        iniciadaEm: em,
        numero: NUMERO,
      },
      { conexaoId: x, direcao: "entrada" as const, status: "nao_completada", iniciadaEm: em },
    ]) {
      c.ligacoesWhatsapp = [lig];
      expect(await alcanca(), JSON.stringify(lig)).toBe(true);
    }
    c.ligacoesWhatsapp = [];
    c.falasDoLead = [{ conexaoId: x, em }];
    expect(await alcanca()).toBe(true);
  });

  // 10ª revisão do Sol no PR #75: o Ligar disca para o telefone mais novo da ficha (B, por outra
  // conexão), e a resposta de B abria a janela de A. A ligação da empresa atendida conta pelo número
  // discado, gravado na bolha dela
  it("10ª revisão do Sol no PR #75: a ligação da empresa atendida por B (o Ligar discou para B, na ficha de A) não abre a janela de A; a discada para A abre; a sem o número (o servidor de antes) conta como antes; a não atendida, não", async () => {
    const B = "5511977776666";
    const m = mundoCom("meta", [{ tipo: "telefone", valor: NUMERO }]);
    const x = m.conexao!.id;
    const c = m.conversas.get(CONVERSA)!;
    // A nesta conexão; B na mesma ficha, por outra conexão
    c.identificadores = [
      { valor: NUMERO, conexaoId: x },
      { valor: B, conexaoId: OUTRA },
    ];
    c.falasDoLead = [];
    const em = new Date(m.agoraMs - HORA).toISOString();
    const saida = (status: string, numero?: string) => ({
      conexaoId: x,
      direcao: "saida" as const,
      status,
      iniciadaEm: em,
      ...(numero === undefined ? {} : { numero }),
    });
    const alcanca = async () => (await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca;
    for (const [lig, esperado] of [
      [saida("concluida", B), false],
      [saida("concluida", ""), false],
      [saida("nao_completada", NUMERO), false],
      [saida("concluida", NUMERO), true],
      [saida("concluida"), true],
    ] as const) {
      c.ligacoesWhatsapp = [lig];
      expect(await alcanca(), JSON.stringify(lig)).toBe(esperado);
    }
  });

  it("os outros gateways não têm janela: a fala por outra conexão não importa", async () => {
    const m = mundoCom("evolution", [{ tipo: "telefone", valor: NUMERO }]);
    m.conversas.get(CONVERSA)!.falasDoLead = [];
    expect((await alcanceOuErro(m.nina, CONVERSA, NUMERO, m.agoraMs)).alcanca).toBe(true);
  });
});
