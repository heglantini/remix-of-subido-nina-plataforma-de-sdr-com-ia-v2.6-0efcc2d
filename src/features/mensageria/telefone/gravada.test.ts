// O estado gravado da linha: a leitura segura do JSON e as operações puras.
import { describe, expect, it } from "vitest";

import {
  ativacaoAbandonada,
  carimbo,
  comCriado,
  criadosNaOrdem,
  lerLinhaGravada,
  novaGravada,
  passoDaAtivacao,
  pendenciasDosCriados,
  podeDesistir,
} from "./gravada";
import { DESISTIR_IMPORTACAO_MS, RECURSOS_LINHA, type LinhaGravada } from "./tipos";

const AGORA = Date.parse("2026-12-03T15:00:00.000Z");
const SIP = {
  provedor: "sip" as const,
  endereco: "pbx.zadarma.com",
  transporte: "tcp" as const,
  cifraMidia: "disabled" as const,
  entrada: { acl: ["185.45.152.0/23"] },
};

describe("lerLinhaGravada", () => {
  it("lê de volta o que a ativação grava", () => {
    let g: LinhaGravada = novaGravada(SIP, AGORA);
    g = comCriado(g, "segredo", "sec_1");
    g = { ...g, importando: { numero: "554833334444", em: new Date(AGORA).toISOString() } };
    g = {
      ...g,
      atendePendente: true,
      reconciliando: { ate: new Date(AGORA + 120_000).toISOString(), dono: "d1" },
      reenvio: "pendente",
      pendencias: ["importacao_incerta"],
    };
    expect(lerLinhaGravada(JSON.parse(JSON.stringify(g)))).toEqual(g);
    const tw = novaGravada({ provedor: "twilio", contaFinal4: "ab12" }, AGORA);
    expect(lerLinhaGravada(tw)).toEqual(tw);
  });

  it("fora do formato dá null (quem chama não grava por cima)", () => {
    const g = novaGravada(SIP, AGORA);
    expect(lerLinhaGravada(null)).toBeNull();
    expect(lerLinhaGravada({ ...g, versao: 2 })).toBeNull();
    expect(lerLinhaGravada({ ...g, atualizadaEm: "ontem" })).toBeNull();
    expect(lerLinhaGravada({ ...g, criados: [{ tipo: "tronco", id: "x" }] })).toBeNull();
    expect(lerLinhaGravada({ ...g, pendencias: ["meta"] })).toBeNull();
    expect(lerLinhaGravada({ ...g, importando: { numero: "+55", em: g.atualizadaEm } })).toBeNull();
    expect(
      lerLinhaGravada({ ...g, conexao: { provedor: "twilio", contaFinal4: "senha" } }),
    ).toBeNull();
    expect(lerLinhaGravada({ ...g, conexao: { ...SIP, entrada: {} } })).toBeNull();
    expect(lerLinhaGravada({ ...g, eleven: { ...g.eleven, agenteId: 3 } })).toBeNull();
  });

  it("AG1: as mudanças em curso voltam iguais, uma por operação; ausentes, nulas ou vazias, nenhuma; a entrada fora do formato conta como posta na última gravação (nunca some por não ser lida)", () => {
    const g = novaGravada(SIP, AGORA);
    const desde = new Date(AGORA + 5).toISOString();
    const vence = new Date(AGORA + 5 + 10 * 60_000).toISOString();
    const posta = {
      recurso: "tronco_meta" as const,
      desde: g.atualizadaEm,
      venceEm: new Date(Date.parse(g.atualizadaEm) + 10 * 60_000).toISOString(),
    };
    const com: LinhaGravada = {
      ...g,
      mutacoesEmCurso: {
        op1: { recurso: "tronco_meta", desde, venceEm: vence },
        op2: { recurso: "gemeos", desde, venceEm: vence },
      },
    };
    expect(lerLinhaGravada(JSON.parse(JSON.stringify(com)))).toEqual(com);
    expect(lerLinhaGravada({ ...g, mutacoesEmCurso: null })).toEqual(g);
    expect(lerLinhaGravada({ ...g, mutacoesEmCurso: {} })).toEqual(g);
    expect(lerLinhaGravada(g)).not.toHaveProperty("mutacoesEmCurso");
    for (const ruim of [
      { desde: "ontem", recurso: "tronco_meta", venceEm: vence },
      { desde, recurso: "x", venceEm: vence },
      { desde, recurso: "gemeos" },
      "sim",
    ]) {
      expect(
        lerLinhaGravada({
          ...g,
          mutacoesEmCurso: { op1: com.mutacoesEmCurso!["op1"], opRuim: ruim },
        })?.mutacoesEmCurso,
      ).toEqual({ op1: com.mutacoesEmCurso!["op1"], opRuim: posta });
    }
    // o mapa que não é um objeto: uma entrada só, posta na última gravação
    for (const ruim of ["sim", 3, true]) {
      expect(lerLinhaGravada({ ...g, mutacoesEmCurso: ruim })?.mutacoesEmCurso).toEqual({
        ilegivel: posta,
      });
    }
    // o vencimento além da validade contada do início volta ao teto
    const longe = { recurso: "gemeos", desde, venceEm: "3000-01-01T00:00:00.000Z" };
    expect(lerLinhaGravada({ ...g, mutacoesEmCurso: { op: longe } })?.mutacoesEmCurso).toEqual({
      op: { recurso: "gemeos", desde, venceEm: vence },
    });
  });

  it("atendePendente e reconciliando ausentes (linha antiga) leem como desligados", () => {
    const g = novaGravada(SIP, AGORA);
    expect(lerLinhaGravada({ ...g, atendePendente: undefined })?.atendePendente).toBe(false);
    expect(lerLinhaGravada({ ...g, reconciliando: undefined })?.reconciliando).toBeNull();
    expect(lerLinhaGravada({ ...g, reconciliando: { ate: "x" } })).toBeNull();
  });

  it("P2-2: o estado por canal; ausente é vazio, e a entrada que não lê sai sem recusar a linha", () => {
    const g = novaGravada(SIP, AGORA);
    expect(g.canais).toEqual({});
    expect(lerLinhaGravada({ ...g, canais: undefined })?.canais).toEqual({});
    const ok = {
      estado: "confirmado",
      agenteId: "ag_1",
      erro: null,
      continua: false,
      em: g.atualizadaEm,
    };
    const lida = lerLinhaGravada({
      ...g,
      canais: {
        telefone: ok,
        whatsapp: { ...ok, estado: "talvez" },
        outro: ok,
      },
    });
    expect(lida?.canais).toEqual({ telefone: ok });
    expect(
      lerLinhaGravada({
        ...g,
        canais: { whatsapp: { ...ok, estado: "erro", erro: "incerto", continua: true } },
      })?.canais.whatsapp,
    ).toEqual({ ...ok, estado: "erro", erro: "incerto", continua: true });
    expect(lerLinhaGravada({ ...g, canais: "x" })?.canais).toEqual({});
  });

  it("pendência 5 do PR 3: continua gravado vale; sem ele (o estado antigo), o padrão do motivo", () => {
    const g = novaGravada(SIP, AGORA);
    const erro = (e: string, continua?: boolean) =>
      lerLinhaGravada({
        ...g,
        canais: {
          telefone: {
            estado: "erro",
            agenteId: "ag_1",
            erro: e,
            ...(continua === undefined ? {} : { continua }),
            em: g.atualizadaEm,
          },
        },
      })?.canais.telefone?.continua;
    for (const e of ["sem_tempo", "incerto", "perdeu_a_vez", "em_andamento", "erro_ao_gravar"]) {
      expect(erro(e)).toBe(true);
    }
    expect(erro("nao_confirmou")).toBe(false);
    expect(erro("linha_mudou")).toBe(false);
    expect(erro("nao_confirmou", true)).toBe(true);
    expect(erro("sem_tempo", false)).toBe(false);
    // confirmado nunca continua
    expect(
      lerLinhaGravada({
        ...g,
        canais: {
          telefone: {
            estado: "confirmado",
            agenteId: "ag_1",
            erro: null,
            continua: true,
            em: g.atualizadaEm,
          },
        },
      })?.canais.telefone?.continua,
    ).toBe(false);
  });
});

describe("as operações", () => {
  it("carimbo anda sempre para a frente", () => {
    const a = carimbo(null, AGORA);
    expect(carimbo(a, AGORA)).toBe(new Date(AGORA + 1).toISOString());
    expect(carimbo(a, AGORA + 10)).toBe(new Date(AGORA + 10).toISOString());
  });

  it("criados na ordem da D17 e as pendências", () => {
    const criados = [
      { tipo: "segredo" as const, id: "s" },
      { tipo: "agente" as const, id: "a1" },
      { tipo: "numero" as const, id: "n" },
      { tipo: "agente" as const, id: "a2" },
    ];
    expect(criadosNaOrdem(criados, RECURSOS_LINHA).map((c) => c.id)).toEqual([
      "n",
      "a1",
      "a2",
      "s",
    ]);
    expect(pendenciasDosCriados(criados, false)).toEqual(["numero", "agente", "segredo"]);
    expect(pendenciasDosCriados(criados, true)).toEqual(["eleven_manual"]);
    expect(pendenciasDosCriados([], true)).toEqual([]);
    expect(pendenciasDosCriados(criados, false, true)[0]).toBe("importacao_incerta");
  });

  it("abandonada depois de 2 min em ativando; desistir depois de 15 min do importando", () => {
    const g = novaGravada(SIP, AGORA);
    const linha = { situacao: "ativando" as const, parametros: g };
    expect(ativacaoAbandonada(linha, AGORA + 2 * 60_000)).toBe(false);
    expect(ativacaoAbandonada(linha, AGORA + 2 * 60_000 + 1)).toBe(true);
    expect(ativacaoAbandonada({ ...linha, situacao: "ativa" }, AGORA + 1e9)).toBe(false);
    const imp = { ...g, importando: { numero: "554833334444", em: g.atualizadaEm } };
    expect(podeDesistir(imp, AGORA + DESISTIR_IMPORTACAO_MS - 1)).toBe(false);
    expect(podeDesistir(imp, AGORA + DESISTIR_IMPORTACAO_MS)).toBe(true);
    expect(podeDesistir(g, AGORA + 1e9)).toBe(false);
  });

  it("o passo da barra pelo que já foi criado", () => {
    let g = novaGravada(SIP, AGORA);
    expect(passoDaAtivacao(g)).toBe("conferindo_chave");
    g = comCriado(g, "segredo", "s");
    expect(passoDaAtivacao(g)).toBe("criando_recursos");
    g = comCriado(g, "ferramenta_nao_ligar", "t");
    expect(passoDaAtivacao(g)).toBe("criando_agentes");
    g = comCriado(g, "agente", "a");
    expect(passoDaAtivacao(g)).toBe("ligando_numero");
    g = comCriado(g, "numero", "n");
    expect(passoDaAtivacao(g)).toBe("conferindo");
    expect(comCriado(g, "numero", "n")).toBe(g);
  });
});
