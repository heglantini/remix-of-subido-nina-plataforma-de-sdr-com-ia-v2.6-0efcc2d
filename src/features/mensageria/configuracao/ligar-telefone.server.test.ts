// @vitest-environment node
// O "Ligar por telefone" e o "não ligar" (seções 9.4, 10 e 11.2), sobre os dublês.
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lerSessao } from "../ligacoes/sessao";
import { cenario, CTX, novaLigacao } from "../telefone/__testes__/mundo";
import { criarBancoTelefone } from "../telefone/banco.server";
import type { FormularioLinha } from "../telefone/tipos";
import {
  dentroDoHorario,
  estadoLigarTelefoneLogica,
  ligarPorTelefoneLogica,
  marcarNaoLigarLogica,
} from "./ligar-telefone.server";
import { ativarLinhaLogica } from "./linha.server";

// o cliente do adaptador real (só o podeDiscar da reconferência, P2-1 da rodada 4): o supabase-js de
// verdade, com o fetch que o teste dá
const sdk = vi.hoisted(() => ({ cliente: null as unknown }));
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return sdk.cliente;
  },
}));

const CONVERSA = "cccccccc-0000-4000-8000-0000000000aa";
/** O corpo do POST de saída, como a ElevenLabs falsa anota. */
type Corpo = Record<string, unknown> & {
  conversation_initiation_client_data: { dynamic_variables: Record<string, string> };
};
const CELULAR = "+5548988446890";

const TWILIO: FormularioLinha = {
  numero: "+55 48 3333-4444",
  nomeEmpresa: "Loja Exemplo",
  provedor: "twilio",
  twilio: { accountSid: "AC0123456789abcdef0123456789abcdef", authToken: "f".repeat(32) },
};
const ZADARMA: FormularioLinha = {
  numero: "+55 48 3333-4444",
  nomeEmpresa: "Loja Exemplo",
  provedor: "sip",
  preset: "zadarma",
  zadarma: { usuario: "100", senha: "senha-1" },
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function pronto(form: FormularioLinha = TWILIO) {
  const c = cenario();
  const r = await ativarLinhaLogica(CTX, form, c.portas);
  if (!r.ok) throw new Error(JSON.stringify(r));
  c.mundo.conversas.set(CONVERSA, {
    id: CONVERSA,
    contatoId: "dddddddd-0000-4000-8000-0000000000aa",
    nome: "Maria Souza",
    // como o banco guarda (Y2): o identificador do WhatsApp com o país, o de fora com o "+", o fixo,
    // e o alemão que o WhatsApp guarda sem o "+" (49 911 123456), que nunca vira do Brasil
    numeros: ["5548988446890", "+1 212 555 0100", "554832221111", "49911123456"],
    modo: "nina",
    ultimaDoLeadEm: null,
    destino: [],
  });
  return c;
}

describe("ligarPorTelefoneLogica", () => {
  it("Twilio: reserva, variáveis com a sessão da linha, liga e confirma com o callSid", async () => {
    const { mundo, eleven, portas } = await pronto();
    const r = await ligarPorTelefoneLogica(
      CTX,
      { conversaId: CONVERSA, numero: CELULAR, objetivo: "  confirmar a visita " },
      portas,
    );
    expect(r.ok).toBe(true);
    const lig = mundo.ligacoes.at(-1)!;
    expect(lig).toMatchObject({
      canal: "telefone",
      direcao: "saida",
      numeroExterno: "5548988446890",
    });
    expect(lig.idExterno).toMatch(/^conv_/);
    expect(lig.idChamada).toMatch(/^CA/);
    const [post] = eleven.pedidosDe("POST", "/twilio/outbound-call");
    const corpo = post!.corpo as Corpo;
    const gemeo = mundo.agentes.find((a) => a.atende)!.linhaIdExterno;
    expect(corpo).toMatchObject({
      agent_id: gemeo,
      agent_phone_number_id: mundo.linha!.idExterno,
      to_number: "+5548988446890",
      telephony_call_config: { ringing_timeout_secs: 30, twilio_machine_detection: false },
    });
    const vars = corpo["conversation_initiation_client_data"]["dynamic_variables"];
    expect(vars["nina_ligacao"]).toBe(lig.id);
    expect(vars["nina_destino_equipe"]).toBe("");
    expect(vars["nina_saudacao"]).toContain("Loja Exemplo");
    expect(vars["nina_lead"]).toContain(
      "Objetivo desta ligação, definido pela equipe: confirmar a visita",
    );
    expect(vars["nina_lead"]).toContain("Por escrito depois da ligação");
    // a sessão assinada com o token da linha, com l = a reserva (T29)
    const sessao = await lerSessao(
      mundo.linha!.segredos.ligacaoToken!,
      vars["secret__nina_sessao"],
      Math.floor(mundo.agoraMs / 1000),
    );
    expect(sessao).toMatchObject({ conversaId: CONVERSA, conversaEleven: lig.id });
    expect(mundo.acordados).toBeGreaterThan(0);
  });

  it("SIP: pelo tronco da linha, com o sip_call_id no id_chamada", async () => {
    const { mundo, eleven, portas } = await pronto(ZADARMA);
    expect(
      (await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas)).ok,
    ).toBe(true);
    expect(eleven.pedidosDe("POST", "/sip-trunk/outbound-call")).toHaveLength(1);
    expect(mundo.ligacoes.at(-1)!.idChamada).toMatch(/^sip-/);
  });

  it("as recusas antes da reserva viram a mensagem certa, sem reservar", async () => {
    const { mundo, portas } = await pronto();
    const casos: [string, string][] = [
      ["+1 212 555 0100", "fora_do_brasil"],
      ["+5511988887777", "numero_nao_e_do_contato"],
      // o alemão guardado, lido pela regra da borda, daria este celular: não é do contato
      ["+5549911123456", "numero_nao_e_do_contato"],
      // formatado ou sem o país: não é o discável do seletor
      ["+55 11 98888-7777", "numero_invalido"],
      ["12", "numero_invalido"],
    ];
    for (const [numero, erro] of casos) {
      expect(
        await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero }, portas),
      ).toMatchObject({ erro });
    }
    mundo.linha!.saidaLigada = false;
    expect(
      await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
    ).toMatchObject({
      erro: "saida_desligada",
    });
    mundo.linha!.saidaLigada = true;
    mundo.ativo = null;
    expect(
      await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
    ).toMatchObject({
      erro: "sem_acesso",
    });
    expect(mundo.ligacoes).toHaveLength(0);
  });

  it("a recusa da reserva (oposição, tentativas) e a do discar (fecha sem sair)", async () => {
    const { mundo, eleven, portas } = await pronto();
    mundo.oposicoes.set("5548988446890", {
      numero: "5548988446890",
      situacao: "ativa",
      desde: "2026-12-01T10:00:00.000Z",
      origem: "voz",
      ligacaoId: null,
      liberadoEm: null,
    });
    expect(
      await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
    ).toMatchObject({
      erro: "nao_ligar",
    });
    mundo.oposicoes.clear();
    mundo.recusaSaida = "limite_tentativas_contato";
    const t = await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas);
    expect(t).toMatchObject({ erro: "limite_tentativas_contato" });
    expect((t as { mensagem: string }).mensagem).toContain("3 tentativas");
    mundo.recusaSaida = null;
    mundo.recusaDiscar = "fora_do_horario";
    expect(
      await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
    ).toMatchObject({
      erro: "fora_do_horario",
    });
    expect(mundo.ligacoes.at(-1)).toMatchObject({
      status: "nao_completada",
      motivoFim: "nao_saiu",
    });
    expect(eleven.pedidosDe("POST", "outbound-call")).toHaveLength(0);
  });

  it("reserva_fechada (U6, seção 11.2): o código e o texto próprios, sem fechar de novo", async () => {
    const { mundo, portas } = await pronto();
    mundo.ganchos["podeDiscar"] = () => {
      const g = mundo.ligacoes.at(-1)!;
      g.status = "nao_completada";
      g.motivoFim = "saida_nao_confirmada";
    };
    expect(
      await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
    ).toEqual({
      ok: false,
      erro: "reserva_fechada",
      mensagem: "Esta ligação já foi encerrada. Tente de novo.",
    });
    expect(mundo.chamadas.filter((c) => c === "encerrar")).toHaveLength(0);
    expect(mundo.ligacoes.at(-1)!.motivoFim).toBe("saida_nao_confirmada");
  });

  it("contrato final do PR 1: a reserva confirmada durante a espera (ligacao_invalida) não fecha nem disca", async () => {
    const { mundo, portas, eleven } = await pronto();
    mundo.ganchos["podeDiscar"] = () => {
      const g = mundo.ligacoes.at(-1)!;
      g.idExterno = "conv_confirmada";
    };
    expect(
      await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
    ).toMatchObject({ erro: "ligacao_invalida" });
    expect(mundo.chamadas.filter((c) => c === "encerrar")).toHaveLength(0);
    expect(mundo.ligacoes.at(-1)).toMatchObject({
      status: "em_andamento",
      idExterno: "conv_confirmada",
    });
    expect(eleven.pedidosDe("POST", "outbound-call")).toHaveLength(0);
  });

  describe("P2-14: a autorização de discar é a última leitura antes do provedor", () => {
    /** O que o mundo chamou do fim das leituras preparatórias ao provedor. */
    const ultimas = (mundo: { chamadas: string[] }) => mundo.chamadas.slice(-2);

    it("na ordem de sempre: a identidade relida, depois o podeDiscar, e logo o POST", async () => {
      const { mundo, eleven, portas } = await pronto();
      let postsNoPodeDiscar = -1;
      mundo.ganchos["podeDiscar"] = () => {
        postsNoPodeDiscar = eleven.pedidosDe("POST", "outbound-call").length;
      };
      expect(
        (await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas)).ok,
      ).toBe(true);
      expect(postsNoPodeDiscar).toBe(0);
      expect(eleven.pedidosDe("POST", "outbound-call")).toHaveLength(1);
      const i = mundo.chamadas.lastIndexOf("podeDiscar");
      // antes dele, a releitura da identidade; depois, só o que vem depois do POST
      expect(mundo.chamadas.slice(0, i)).toContain("lerLigacao");
      expect(mundo.chamadas.lastIndexOf("lerLigacao")).toBeLessThan(i);
      expect(mundo.chamadas.slice(i + 1)).toEqual(["confirmarSaida", "acordar"]);
    });

    // cada evento chega durante a releitura da identidade (a última leitura preparatória)
    const eventos: [
      string,
      (m: Awaited<ReturnType<typeof pronto>>["mundo"]) => void,
      { erro: string; fecha: boolean },
    ][] = [
      [
        "a reserva fechada (as presas)",
        (m) => {
          Object.assign(m.ligacoes.at(-1)!, {
            status: "nao_completada",
            motivoFim: "saida_nao_confirmada",
          });
        },
        { erro: "reserva_fechada", fecha: false },
      ],
      [
        "a reserva confirmada (o id real gravado)",
        (m) => {
          m.ligacoes.at(-1)!.idExterno = "conv_outra";
        },
        { erro: "ligacao_invalida", fecha: false },
      ],
      [
        "a oposição nova",
        (m) => {
          m.oposicoes.set("5548988446890", {
            numero: "5548988446890",
            situacao: "ativa",
            desde: "2026-12-01T10:00:00.000Z",
            origem: "equipe",
            ligacaoId: null,
            liberadoEm: null,
          });
        },
        { erro: "nao_ligar", fecha: true },
      ],
      [
        "o fim do horário",
        (m) => {
          // o relógio passa para domingo, quando a linha nunca liga
          let ms = m.agoraMs;
          while (new Date(ms).getUTCDay() !== 0 || new Date(ms).getUTCHours() !== 15) {
            ms += 60 * 60 * 1000;
          }
          m.agoraMs = ms;
        },
        { erro: "fora_do_horario", fecha: true },
      ],
    ];
    for (const [nome, evento, esperado] of eventos) {
      it(`${nome} durante a releitura: nada no provedor`, async () => {
        const { mundo, eleven, portas } = await pronto();
        let vezes = 0;
        // a segunda leitura da reserva é a releitura logo antes do podeDiscar
        mundo.ganchos["lerLigacao"] = () => {
          vezes++;
          mundo.ganchos["lerLigacao"] = () => {
            vezes++;
            evento(mundo);
          };
        };
        const r = await ligarPorTelefoneLogica(
          CTX,
          { conversaId: CONVERSA, numero: CELULAR },
          portas,
        );
        expect(vezes).toBe(2);
        expect(r).toMatchObject({ ok: false, erro: esperado.erro });
        expect(eleven.pedidosDe("POST", "outbound-call")).toHaveLength(0);
        expect(mundo.chamadas.filter((c) => c === "encerrar")).toHaveLength(esperado.fecha ? 1 : 0);
        expect(ultimas(mundo)).not.toContain("confirmarSaida");
      });
    }
  });

  it("success: false, 5xx e resposta sem id: incerto, a reserva fica e nada é refeito", async () => {
    const respostas = [
      { status: 200, corpo: { success: false, conversation_id: null } },
      { status: 503 },
      { status: 200, corpo: { success: true } },
    ];
    for (const resposta of respostas) {
      const { mundo, eleven, portas } = await pronto();
      eleven.falhar("POST", "/twilio/outbound-call", resposta);
      expect(
        await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
      ).toMatchObject({
        erro: "talvez_tenha_saido",
      });
      expect(mundo.ligacoes.at(-1)!.status).toBe("em_andamento");
      expect(mundo.chamadas).not.toContain("encerrar");
      expect(eleven.pedidosDe("POST", "/twilio/outbound-call")).toHaveLength(1);
    }
  });

  it("recusa clara do provedor: fecha sem sair", async () => {
    const { mundo, eleven, portas } = await pronto();
    eleven.falhar("POST", "/twilio/outbound-call", { status: 400, corpo: { detail: "x" } });
    expect(
      await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
    ).toMatchObject({
      erro: "provedor_fora",
    });
    expect(mundo.ligacoes.at(-1)).toMatchObject({
      status: "nao_completada",
      motivoFim: "nao_saiu",
    });
  });

  it("P2-9: a linha reposta, o gêmeo recriado ou a chave trocada no meio: fecha sem sair, nada no provedor", async () => {
    const mudancas: ((m: Awaited<ReturnType<typeof pronto>>["mundo"]) => void)[] = [
      // entre a leitura e a reserva: outra linha (outro id e outro número importado)
      (m) => {
        m.ganchos["iniciarSaida"] = () => {
          m.linha = {
            ...m.linha!,
            id: "77777777-0000-4000-8000-000000000001",
            idExterno: "phnum_novo",
          };
        };
      },
      // entre a leitura e a reserva: uma sincronia recriou o gêmeo de quem atende
      (m) => {
        m.ganchos["iniciarSaida"] = () => {
          m.agentes.find((a) => a.atende)!.linhaIdExterno = "agent_recriado";
        };
      },
      // durante a montagem das variáveis: a chave da voz trocada
      (m) => {
        m.ganchos["contexto"] = () => {
          m.chave = "outra-chave";
        };
      },
    ];
    for (const mudar of mudancas) {
      const { mundo, eleven, portas } = await pronto();
      mudar(mundo);
      expect(
        await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
      ).toMatchObject({ erro: "ligacao_invalida" });
      expect(eleven.pedidosDe("POST", "outbound-call")).toHaveLength(0);
      expect(mundo.ligacoes.at(-1)).toMatchObject({
        status: "nao_completada",
        motivoFim: "nao_saiu",
      });
      expect(console.error).toHaveBeenCalledWith("telefone_saida_identidade_mudou");
    }
  });

  it("W6: com a edge velha na hora, nada é reservado", async () => {
    const { mundo, portas } = await pronto();
    mundo.edgeNaHora = false;
    expect(
      await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
    ).toMatchObject({
      motivo: "funcoes_velhas",
    });
    expect(mundo.ligacoes).toHaveLength(0);
  });

  it("o fixo não promete texto depois", async () => {
    const { eleven, portas } = await pronto();
    expect(
      (await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: "+554832221111" }, portas))
        .ok,
    ).toBe(true);
    const [post] = eleven.pedidosDe("POST", "/twilio/outbound-call");
    const vars = (post!.corpo as Corpo)["conversation_initiation_client_data"]["dynamic_variables"];
    expect(vars["nina_lead"]).toContain("Por escrito depois da ligação: não dá.");
  });
});

describe("a janela e o não ligar", () => {
  it("os números do contato, o fixo, a oposição e o motivo do padrão", async () => {
    const { mundo, portas } = await pronto();
    mundo.oposicoes.set("554832221111", {
      numero: "554832221111",
      situacao: "ativa",
      desde: "2026-12-01T10:00:00.000Z",
      origem: "equipe",
      ligacaoId: null,
      liberadoEm: null,
    });
    const r = await estadoLigarTelefoneLogica(CTX, CONVERSA, portas);
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.estado.numeros.map((n) => [n.formatado, n.motivo, n.fixo, !!n.oposicao])).toEqual([
      ["+55 48 98844-6890", null, false, false],
      ["+1 212 555 0100", "fora_do_brasil", false, false],
      ["+55 48 3222-1111", null, true, true],
      ["49911123456", "numero_invalido", false, false],
    ]);
    expect(r.estado).toMatchObject({ linhaAtiva: true, motivo: null, podeLiberar: true });
    // domingo: fora do horário
    mundo.agoraMs = Date.parse("2026-12-06T15:00:00.000Z");
    const d = await estadoLigarTelefoneLogica(CTX, CONVERSA, portas);
    expect(d).toMatchObject({ ok: true, estado: { motivo: "fora_do_horario" } });
  });

  it("P3-7: o bloqueio de um número não vale para o outro; o motivo geral vale para todos e diz quando reler", async () => {
    const { mundo, portas } = await pronto();
    mundo.oposicoes.set("5548988446890", {
      numero: "5548988446890",
      situacao: "ativa",
      desde: "2026-12-01T10:00:00.000Z",
      origem: "equipe",
      ligacaoId: null,
      liberadoEm: null,
    });
    const r = await estadoLigarTelefoneLogica(CTX, CONVERSA, portas);
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.estado.numeros.map((n) => n.bloqueio)).toEqual([
      "nao_ligar",
      "fora_do_brasil",
      null,
      "numero_invalido",
    ]);
    expect(r.estado).toMatchObject({ motivo: "nao_ligar", motivoGeral: null, reavaliarEm: null });
    // domingo 12:00 em São Paulo: fora do horário para todos, e a tela relê na segunda às 9h
    mundo.agoraMs = Date.parse("2026-12-06T15:00:00.000Z");
    const d = await estadoLigarTelefoneLogica(CTX, CONVERSA, portas);
    if (!d.ok) throw new Error(JSON.stringify(d));
    expect(d.estado).toMatchObject({
      motivoGeral: "fora_do_horario",
      reavaliarEm: "2026-12-07T12:00:00.000Z",
    });
    expect(d.estado.numeros[2]!.bloqueio).toBeNull();
    // o limite da linha vence à meia-noite de São Paulo
    mundo.agoraMs = Date.parse("2026-12-03T15:00:00.000Z");
    mundo.linha!.tetoDiario = 0;
    const t = await estadoLigarTelefoneLogica(CTX, CONVERSA, portas);
    expect(t).toMatchObject({
      ok: true,
      estado: { motivoGeral: "limite_da_linha", reavaliarEm: "2026-12-04T03:00:00.000Z" },
    });
  });

  it("P2-11: a janela lê a prévia do banco: o andamento com a hora de reler, o modo teste por número, o contato anterior e o código estranho", async () => {
    const { mundo, portas } = await pronto();
    const ler = async () => {
      const r = await estadoLigarTelefoneLogica(CTX, CONVERSA, portas);
      if (!r.ok) throw new Error(JSON.stringify(r));
      return r.estado;
    };
    // uma ligação em andamento na conversa: geral, e a tela relê no fim do teto de 32 min
    const lig = novaLigacao(mundo, { conversaId: CONVERSA, direcao: "saida" });
    const andamento = await ler();
    expect(andamento).toMatchObject({
      motivo: "ligacao_em_andamento",
      motivoGeral: "ligacao_em_andamento",
      reavaliarEm: new Date(Date.parse(lig.iniciadaEm) + 32 * 60_000).toISOString(),
    });
    expect(mundo.chamadas).toContain("saidaPrevia");
    lig.status = "concluida";
    // o modo teste é do número: bloqueio de cada um, sem geral
    mundo.recusaSaida = "fora_do_teste";
    const teste = await ler();
    expect(teste.motivoGeral).toBeNull();
    expect(teste.numeros.map((n) => n.bloqueio)).toEqual([
      "fora_do_teste",
      "fora_do_brasil",
      "fora_do_teste",
      "numero_invalido",
    ]);
    // o contato anterior vale para todos
    mundo.recusaSaida = "sem_contato_anterior";
    expect(await ler()).toMatchObject({
      motivo: "sem_contato_anterior",
      motivoGeral: "sem_contato_anterior",
    });
    // um código que o servidor não conhece não vira texto cru
    mundo.recusaSaida = "codigo_novo_do_banco";
    const estranho = await ler();
    expect(estranho.motivo).toBe("ligacao_invalida");
    expect(estranho.texto).not.toContain("codigo_novo");
    // a prévia que falha: erro_ao_ler, nunca "pode ligar"
    mundo.recusaSaida = null;
    mundo.falhas.add("saidaPrevia");
    expect(await estadoLigarTelefoneLogica(CTX, CONVERSA, portas)).toMatchObject({
      ok: false,
      erro: "erro_ao_ler",
    });
  });

  it("dentroDoHorario no relógio de São Paulo", () => {
    const h = { semana: { inicio: 9, fim: 20 }, sabado: { inicio: 10, fim: 16 } };
    expect(dentroDoHorario(h, Date.parse("2026-12-03T11:59:00.000Z"))).toBe(false); // 08:59
    expect(dentroDoHorario(h, Date.parse("2026-12-03T12:00:00.000Z"))).toBe(true); // 09:00
    expect(dentroDoHorario(h, Date.parse("2026-12-03T23:00:00.000Z"))).toBe(false); // 20:00
    expect(dentroDoHorario(h, Date.parse("2026-12-05T13:00:00.000Z"))).toBe(true); // sáb 10:00
    expect(dentroDoHorario({ ...h, sabado: null }, Date.parse("2026-12-05T13:00:00.000Z"))).toBe(
      false,
    );
  });

  it("marcar não ligar pela equipe", async () => {
    const { mundo, portas } = await pronto();
    expect(
      await marcarNaoLigarLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
    ).toEqual({
      ok: true,
      resultado: "marcada",
    });
    expect(
      await marcarNaoLigarLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, portas),
    ).toEqual({
      ok: true,
      resultado: "ja_marcada",
    });
    expect(
      await marcarNaoLigarLogica(CTX, { conversaId: CONVERSA, numero: "+5511988887777" }, portas),
    ).toMatchObject({ erro: "numero_nao_e_do_contato" });
    expect(mundo.oposicoes.get("5548988446890")).toMatchObject({ origem: "equipe" });
  });

  it("P3-11: a leitura que falha dá erro_ao_ler, nunca a indisponibilidade confirmada", async () => {
    const { mundo, portas } = await pronto();
    for (const passo of ["lerLinha", "oposicoesDe", "contarSaidasHoje", "numerosDoContato"]) {
      mundo.falhas.add(passo);
      const r = await estadoLigarTelefoneLogica(CTX, CONVERSA, portas);
      expect(r, passo).toEqual(expect.objectContaining({ ok: false, erro: "erro_ao_ler" }));
      expect(r, passo).not.toHaveProperty("disponivel");
      mundo.falhas.delete(passo);
    }
    expect((await estadoLigarTelefoneLogica(CTX, CONVERSA, portas)).ok).toBe(true);
  });

  it("sem adaptador: indisponível", async () => {
    for (const r of [
      await estadoLigarTelefoneLogica(CTX, CONVERSA, null),
      await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, null),
      await marcarNaoLigarLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, null),
    ]) {
      expect(r).toMatchObject({ disponivel: false, motivo: "sem_adaptador" });
    }
  });
});

describe("P2-4: a conversa vista com a sessão", () => {
  it("membro ativo sem visibilidade: leitura, reserva e oposição recusadas, nada no provedor", async () => {
    const { mundo, eleven, portas } = await pronto();
    mundo.conversas.get(CONVERSA)!.invisivelPara = [CTX.userId];
    const pedidos = eleven.pedidos.length;
    const chamadas = mundo.chamadas.length;
    const lida = await estadoLigarTelefoneLogica(CTX, CONVERSA, portas);
    const ligar = await ligarPorTelefoneLogica(
      CTX,
      { conversaId: CONVERSA, numero: CELULAR },
      portas,
    );
    const marcar = await marcarNaoLigarLogica(
      CTX,
      { conversaId: CONVERSA, numero: CELULAR },
      portas,
    );
    for (const r of [lida, ligar, marcar]) {
      expect(r).toMatchObject({ ok: false, erro: "conversa_nao_encontrada" });
    }
    expect(eleven.pedidos.length).toBe(pedidos);
    // depois da conversa recusada, nada mais é lido nem gravado: nem a linha, nem a reserva
    const depois = mundo.chamadas.slice(chamadas);
    // (a conferência das funções da edge vem antes de tudo e não lê o banco da Nina)
    expect(
      depois.filter(
        (c) => !c.startsWith("edgePronta") && !["membroAtivo", "numerosDoContato"].includes(c),
      ),
    ).toEqual([]);
    expect(mundo.ligacoes).toHaveLength(0);
    expect(mundo.oposicoes.size).toBe(0);
    // outro membro, que vê a conversa, segue
    const outro = { ...CTX, userId: "outro" };
    expect((await estadoLigarTelefoneLogica(outro, CONVERSA, portas)).ok).toBe(true);
  });
});

describe("Y10, variante B: o contatos.telefone digitado", () => {
  it("a cópia de um identificador segue a regra estrita; o digitado passa pela regra da borda", async () => {
    const { mundo, portas } = await pronto();
    const conversa = mundo.conversas.get(CONVERSA)!;
    // a cópia do identificador alemão continua sem o 55; o digitado "(48) 99111-2222" vira do Brasil
    conversa.telefoneDoContato = "49911123456";
    let e = await estadoLigarTelefoneLogica(CTX, CONVERSA, portas);
    if (!e.ok) throw new Error(JSON.stringify(e));
    expect(e.estado.numeros.find((n) => n.valor === "49911123456")!.discavel).toBeNull();
    conversa.telefoneDoContato = "(48) 99111-2222";
    e = await estadoLigarTelefoneLogica(CTX, CONVERSA, portas);
    if (!e.ok) throw new Error(JSON.stringify(e));
    expect(e.estado.numeros.find((n) => n.valor === "(48) 99111-2222")!.discavel).toBe(
      "+5548991112222",
    );
    // a mesma regra no Ligar e na oposição
    const r = await ligarPorTelefoneLogica(
      CTX,
      { conversaId: CONVERSA, numero: "+5548991112222" },
      portas,
    );
    expect(r.ok).toBe(true);
    expect(
      await marcarNaoLigarLogica(CTX, { conversaId: CONVERSA, numero: "+5548991112222" }, portas),
    ).toMatchObject({ ok: true, resultado: "marcada" });
    // o alemão do identificador nunca vira o celular 5549911123456
    expect(
      await marcarNaoLigarLogica(CTX, { conversaId: CONVERSA, numero: "+5549911123456" }, portas),
    ).toMatchObject({ erro: "numero_nao_e_do_contato" });
  });
});

// P2-1 da rodada 4 do Sol na integração (o envio 6): a reconferência antes do provedor pela
// telefone_pode_discar_2, que devolve 'pode' ou o motivo, nunca nulo. Aqui o podeDiscar é o do
// adaptador real, sobre o supabase-js de verdade, com o fetch que responde como o PostgREST: o 200
// sem corpo (a resposta sem representação) chega como data nulo e lança, e o Ligar fecha a reserva
// sem discar. Os controles: 'pode' disca; o motivo recusa, também sem discar.
describe("P2-1 da rodada 4: a reconferência pela telefone_pode_discar_2", () => {
  /** O podeDiscar do adaptador real, com o corpo da resposta da RPC (null = 200 sem corpo). */
  function reconferencia(
    portas: Awaited<ReturnType<typeof pronto>>["portas"],
    corpo: string | null,
  ) {
    const pedidos: string[] = [];
    sdk.cliente = createClient("http://postgrest.falso", "chave-falsa-do-teste", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (url: RequestInfo | URL) => {
          pedidos.push(new URL(String(url)).pathname);
          return new Response(corpo, {
            status: 200,
            headers: corpo === null ? {} : { "content-type": "application/json" },
          });
        },
      },
    });
    const real = criarBancoTelefone();
    vi.spyOn(portas.banco, "podeDiscar").mockImplementation((id) => real.podeDiscar(id));
    return pedidos;
  }

  it("depois de uma reserva válida, a reconferência sem representação não chama o provedor: fecha a reserva sem sair e dá erro_ao_ler", async () => {
    for (const corpo of [null, "null", "1", '""', '{"motivo":null}']) {
      const { mundo, eleven, portas } = await pronto();
      const pedidos = reconferencia(portas, corpo);
      const r = await ligarPorTelefoneLogica(
        CTX,
        { conversaId: CONVERSA, numero: CELULAR },
        portas,
      );
      expect(r, String(corpo)).toMatchObject({ ok: false, erro: "erro_ao_ler" });
      expect(pedidos).toEqual(["/rest/v1/rpc/telefone_pode_discar_2"]);
      expect(eleven.pedidosDe("POST", "outbound-call")).toHaveLength(0);
      // a reserva válida existiu e fechou sem sair
      expect(mundo.ligacoes.at(-1)).toMatchObject({
        canal: "telefone",
        direcao: "saida",
        status: "nao_completada",
        motivoFim: "nao_saiu",
      });
    }
  });

  it("os controles: 'pode' disca uma vez; o motivo recusa sem discar", async () => {
    const pode = await pronto();
    const pedidos = reconferencia(pode.portas, '"pode"');
    expect(
      (await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, pode.portas))
        .ok,
    ).toBe(true);
    expect(pedidos).toEqual(["/rest/v1/rpc/telefone_pode_discar_2"]);
    expect(pode.eleven.pedidosDe("POST", "outbound-call")).toHaveLength(1);

    const recusa = await pronto();
    reconferencia(recusa.portas, '"nao_ligar"');
    expect(
      await ligarPorTelefoneLogica(CTX, { conversaId: CONVERSA, numero: CELULAR }, recusa.portas),
    ).toMatchObject({ ok: false, erro: "nao_ligar" });
    expect(recusa.eleven.pedidosDe("POST", "outbound-call")).toHaveLength(0);
    expect(recusa.mundo.ligacoes.at(-1)).toMatchObject({
      status: "nao_completada",
      motivoFim: "nao_saiu",
    });
  });
});
