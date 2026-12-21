import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Fetch } from "@/features/servidor/http";
import { VERSAO_AGENTE } from "@/features/servidor/ligacoes-elevenlabs";

import type { ClienteUsuario, ContextoUsuario } from "../configuracao.server";
import type { LinhaAgente, Sincronia } from "../ligacoes/agentes-banco.server";
import {
  AGENTE_PADRAO,
  LIMITES_PADRAO,
  type AgenteVoz,
  type LigacoesGravadas,
  type LimitesLigacoes,
} from "../ligacoes/tipos";

// a fábrica da linha de telefone sem o adaptador real (o caminho destes testes), qualquer que seja o
// valor da constante: o commit de integração só a liga (spec, seção 15.1)
vi.mock("@/features/mensageria/telefone/adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: false }));

// Os agentes de voz da área Ligações (spec, 2.2): o banco em memória, a rede
// falsa e a conexão ativa com as ligações (ou sem elas).
const falso = vi.hoisted(() => ({
  /** O erro que o atualizarCamposAgente falso lança (null = grava). */
  falhaSalvar: null as string | null,
  /** Os agentes com ligação em andamento (o ligacao_agente_soltar falso recusa). */
  emLigacao: [] as string[],
  /** a versão da linha (o atualizado_em que o gatilho renova) */
  versao: 0,
  agentes: [] as LinhaAgente[],
  limites: null as LimitesLigacoes | null,
  ligacoes: null as LigacoesGravadas | null,
  contexto: { texto: "Empresa e oferta: Consultoria de IA", criadoEm: "2026-11-10T10:00:00.000Z" },
  gravadas: [] as LigacoesGravadas[],
  chave: "sk_eleven_AGENTES_CHAVE_123" as string | null,
  atenderFalha: false,
  /** quantas gravações de sincronia ainda lançam (o banco fora) */
  sincroniaFalhas: 0,
  /** roda no começo de cada gravarLigacoes (o que outra requisição grava ao mesmo tempo) */
  aoGravarLigacoes: null as null | (() => void),
  /**
   * roda depois de cada gravação da sincronia do WhatsApp (a mesma linha de ligacao_agentes do gêmeo:
   * o gatilho renova o atualizado_em dela)
   */
  aoGravarSincronia: null as null | ((id: string) => void),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy(
    {},
    {
      get: () => {
        throw new Error("banco real não pode ser usado");
      },
    },
  ),
}));
vi.mock("../ligacoes/agentes-banco.server", () => ({
  listarAgentes: async () => structuredClone(falso.agentes),
  // o ligacao_agente_soltar falso: confere e solta o id na mesma "transação"
  soltarAgente: async (id: string) => {
    const a = falso.agentes.find((x) => x.id === id);
    if (!a) return { ok: false, motivo: "nao_encontrado" };
    if (a.atende) return { ok: false, motivo: "atende" };
    if (falso.emLigacao.includes(id)) return { ok: false, motivo: "em_ligacao" };
    const idExterno = a.idExterno;
    a.idExterno = null;
    a.sincronizadoEm = null;
    return { ok: true, idExterno };
  },
  lerAgente: async (id: string) => structuredClone(falso.agentes.find((a) => a.id === id) ?? null),
  inserirAgente: async (campos: AgenteVoz, d: { atende: boolean }) => {
    // o índice único parcial: um só atende
    if (d.atende && falso.agentes.some((a) => a.atende))
      throw new Error("banco_criar_agente:23505");
    const linha: LinhaAgente = {
      ...campos,
      id: `ag_${falso.agentes.length + 1}`,
      atende: d.atende,
      idExterno: null,
      versaoConfig: 0,
      sincronizadoEm: null,
      erroSincronia: null,
      criadoEm: "2026-11-12T00:00:00.000Z",
      atualizadoEm: `v${++falso.versao}`,
    };
    falso.agentes.push(linha);
    return structuredClone(linha);
  },
  atualizarCamposAgente: async (id: string, campos: AgenteVoz) => {
    if (falso.falhaSalvar) throw new Error(falso.falhaSalvar);
    const a = falso.agentes.find((x) => x.id === id);
    if (!a) return null;
    Object.assign(a, campos, { atualizadoEm: `v${++falso.versao}` });
    return structuredClone(a);
  },
  gravarSincronia: async (id: string, s: Sincronia) => {
    const a = falso.agentes.find((x) => x.id === id);
    if (!a) return false;
    if (falso.sincroniaFalhas > 0) {
      falso.sincroniaFalhas -= 1;
      throw new Error("banco_sincronia_agente");
    }
    if (s.seAtualizadoEm !== undefined && a.atualizadoEm !== s.seAtualizadoEm) return false;
    if (s.seIdExterno !== undefined && a.idExterno !== s.seIdExterno) return false;
    a.atualizadoEm = `v${++falso.versao}`;
    if (s.idExterno !== undefined) a.idExterno = s.idExterno;
    if (s.versaoConfig !== undefined) a.versaoConfig = s.versaoConfig;
    if (s.sincronizadoEm !== undefined) a.sincronizadoEm = s.sincronizadoEm;
    a.erroSincronia = s.erroSincronia;
    falso.aoGravarSincronia?.(id);
    return true;
  },
  apagarLinhaAgente: async (
    id: string,
    o: { mesmoQueAtende?: boolean; soSemId?: boolean } = {},
  ) => {
    const antes = falso.agentes.length;
    falso.agentes = falso.agentes.filter(
      (a) =>
        a.id !== id ||
        (a.atende && !o.mesmoQueAtende) ||
        (o.soSemId === true && a.idExterno !== null),
    );
    return falso.agentes.length < antes;
  },
  atenderAgente: async (id: string) => {
    if (falso.atenderFalha) throw new Error("banco_atender_agente");
    for (const a of falso.agentes) {
      if (a.atende !== (a.id === id)) a.atualizadoEm = `v${++falso.versao}`;
      a.atende = a.id === id;
    }
  },
  lerLimites: async () => falso.limites ?? LIMITES_PADRAO,
  gravarLimites: async (l: LimitesLigacoes) => {
    falso.limites = l;
  },
}));
vi.mock("../ligacoes/banco.server", () => ({
  lerContextoAtual: async () => ({ ...falso.contexto }),
}));
vi.mock("../nucleo/conexoes.server", () => ({
  conexaoAtiva: async () =>
    falso.ligacoes
      ? {
          id: CONEXAO,
          gateway: "meta",
          id_externo: "106",
          oficial: true,
          parametros: { phoneId: "106", ligacoes: structuredClone(falso.ligacoes) },
          segredos: {},
        }
      : null,
  lerChaveIA: async () =>
    falso.chave
      ? { id: "k1", provedor: "elevenlabs", modelo: "", workspace_id: null, chave: falso.chave }
      : null,
}));
vi.mock("./banco.server", () => ({
  lerConfigVozTela: async () => ({
    modo: "quando_audio",
    voz: { id: "vozCartao", nome: "Ana" },
    erro: null,
  }),
}));
vi.mock("./ligacoes-banco.server", () => ({
  gravarLigacoes: async (_id: string, estado: LigacoesGravadas, anterior: string | null) => {
    falso.aoGravarLigacoes?.();
    if (falso.ligacoes?.atualizadaEm !== anterior) return false;
    falso.ligacoes = estado;
    falso.gravadas.push(estado);
    return true;
  },
}));

const {
  adotarAgenteDoTroncoLogica,
  apagarAgenteLigacaoLogica,
  atenderAgenteLigacaoLogica,
  atualizarAgentesLigacaoLogica,
  criarAgenteLigacaoLogica,
  lerCamposAgente,
  salvarAgenteLigacaoLogica,
  salvarLimitesLigacoesLogica,
  sincronizarContextoLigacaoLogica,
  sincronizarVozLigacaoLogica,
} = await import("./agentes-ligacao.server");

const CONEXAO = "c0ffee00-0000-4000-8000-0000000000aa";
const EL = "https://api.elevenlabs.io";

function contexto(admin = true): ContextoUsuario {
  const consulta = {
    select: () => consulta,
    eq: () => consulta,
    maybeSingle: async () => ({ data: { id: "membro-1" }, error: null }),
  };
  const supabase = {
    rpc: vi.fn(async () => ({ data: admin, error: null })),
    from: vi.fn(() => consulta),
  } as unknown as ClienteUsuario;
  return { supabase, userId: "user-1" };
}

function ativas(): LigacoesGravadas {
  return {
    versao: 1,
    situacao: "ativa",
    origem: "https://nina.exemplo.com",
    numero: "5511999990000",
    limiteMeta: "TIER_2K",
    ativadaEm: "2026-11-11T12:00:00.000Z",
    eleven: {
      segredoId: "seg_1",
      webhookId: "wh_1",
      ferramentaId: "tool_1",
      agenteId: "agent_1",
      troncoId: "phnum_1",
    },
    metaSip: true,
    pendencias: [],
    atualizadaEm: "2026-11-11T12:00:00.000Z",
  };
}

function agente(o: Partial<LinhaAgente>): LinhaAgente {
  return {
    ...AGENTE_PADRAO,
    id: "ag_x",
    atende: false,
    idExterno: null,
    versaoConfig: 1,
    sincronizadoEm: null,
    erroSincronia: null,
    criadoEm: "2026-11-01T00:00:00.000Z",
    atualizadoEm: "v0",
    ...o,
  };
}

const CAMPOS = {
  nome: "Vendas",
  uso: "receber",
  objetivo: "vendas",
  instrucoes: "Ofereça o plano anual.",
  regrasEquipe: null,
  vozId: "vozVendas",
  vozNome: "Bruno",
  perfil: "rapido",
  saudacao: "Oi, {nome}! Aqui é o time de vendas.",
  duracaoMaxS: 600,
  silencioS: 25,
};

type Chamada = { chave: string; corpo: unknown };

type Resposta = { status: number; corpo?: unknown; antes?: () => void };

function rede(respostas: Record<string, Resposta[]>) {
  const chamadas: Chamada[] = [];
  const fetch: Fetch = async (url, init) => {
    const chave = `${init?.method ?? "GET"} ${url}`;
    chamadas.push({
      chave,
      corpo: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    });
    const r = respostas[chave]?.shift();
    if (!r) throw new Error(`pedido não esperado: ${chave}`);
    r.antes?.();
    const texto = r.corpo === undefined ? "" : JSON.stringify(r.corpo);
    return { status: r.status, text: async () => texto } as unknown as Response;
  };
  return { fetch, chamadas };
}

beforeEach(() => {
  falso.emLigacao = [];
  falso.falhaSalvar = null;
  falso.agentes = [];
  falso.limites = null;
  falso.ligacoes = null;
  falso.gravadas = [];
  falso.chave = "sk_eleven_AGENTES_CHAVE_123";
  falso.atenderFalha = false;
  falso.sincroniaFalhas = 0;
  falso.aoGravarLigacoes = null;
  falso.aoGravarSincronia = null;
  falso.contexto = {
    texto: "Empresa e oferta: Consultoria de IA",
    criadoEm: "2026-11-10T10:00:00.000Z",
  };
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("lerCamposAgente", () => {
  it("apara e aceita os campos nas faixas", () => {
    expect(lerCamposAgente({ ...CAMPOS, nome: "  Vendas  " })).toEqual({
      ok: true,
      campos: { ...CAMPOS, nome: "Vendas" },
    });
  });

  it.each([
    [{ nome: "" }, "nome"],
    [{ nome: "x".repeat(61) }, "nome"],
    [{ uso: "atender" }, "para que serve"],
    [{ objetivo: "outra" }, "objetivo"],
    [{ instrucoes: "x".repeat(4001) }, "instruções"],
    [{ regrasEquipe: "   " }, "regras"],
    [{ vozId: "voz com espaço" }, "voz"],
    [{ perfil: "turbo" }, "perfil"],
    [{ saudacao: "" }, "saudação"],
    [{ duracaoMaxS: 100 }, "duração"],
    [{ silencioS: 61 }, "silêncio"],
    [{ silencioS: 25.5 }, "silêncio"],
  ])("recusa %j", (mudanca, palavra) => {
    const r = lerCamposAgente({ ...CAMPOS, ...mudanca });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.erro).toBe("campos_invalidos");
    expect(!r.ok && r.mensagem.toLowerCase()).toContain(palavra);
  });
});

describe("Receptivo e Ativo (spec, A1)", () => {
  it("o primeiro agente atende, então tem de ser Receptivo; depois dele, um Ativo nasce sem atender", async () => {
    const { fetch, chamadas } = rede({});
    const ativo = { ...CAMPOS, nome: "Retorno", uso: "ligar" };
    const r0 = await criarAgenteLigacaoLogica(contexto(), ativo, { fetch });
    expect(r0).toMatchObject({ ok: false, erro: "campos_invalidos" });
    expect(!r0.ok && r0.mensagem).toContain("Receptivo");
    expect(falso.agentes).toHaveLength(0);
    await criarAgenteLigacaoLogica(contexto(), CAMPOS, { fetch });
    expect(await criarAgenteLigacaoLogica(contexto(), ativo, { fetch })).toMatchObject({
      ok: true,
    });
    expect(falso.agentes.map((a) => [a.nome, a.uso, a.atende])).toEqual([
      ["Vendas", "receber", true],
      ["Retorno", "ligar", false],
    ]);
    expect(chamadas).toHaveLength(0);
  });

  it("o Ativo não atende o número; o que atende não vira Ativo; o Receptivo que não atende vira", async () => {
    falso.agentes = [
      agente({ id: "ag_a", atende: true }),
      agente({ id: "ag_b", uso: "ligar" }),
      agente({ id: "ag_c" }),
    ];
    const { fetch, chamadas } = rede({});
    const atender = await atenderAgenteLigacaoLogica(contexto(), "ag_b", { fetch });
    expect(atender).toMatchObject({ ok: false, erro: "campos_invalidos" });
    expect(!atender.ok && atender.mensagem).toContain("Ativo");
    const virar = await salvarAgenteLigacaoLogica(
      contexto(),
      "ag_a",
      { ...CAMPOS, uso: "ligar" },
      { fetch },
    );
    expect(virar).toMatchObject({ ok: false, erro: "campos_invalidos" });
    expect(falso.agentes.map((a) => [a.id, a.uso, a.atende])).toEqual([
      ["ag_a", "receber", true],
      ["ag_b", "ligar", false],
      ["ag_c", "receber", false],
    ]);
    expect(
      await salvarAgenteLigacaoLogica(contexto(), "ag_c", { ...CAMPOS, uso: "ligar" }, { fetch }),
    ).toMatchObject({ ok: true });
    expect(falso.agentes.find((a) => a.id === "ag_c")?.uso).toBe("ligar");
    expect(chamadas).toHaveLength(0);
  });
});

describe("as corridas do uso (Opus, PR #26)", () => {
  it("sem o uso (uma aba antiga): o agente fica com o uso atual", async () => {
    falso.agentes = [agente({ id: "ag_a", atende: true }), agente({ id: "ag_b", uso: "ligar" })];
    const { uso: _uso, ...semUso } = CAMPOS;
    const { fetch } = rede({});
    expect(await salvarAgenteLigacaoLogica(contexto(), "ag_b", semUso, { fetch })).toMatchObject({
      ok: true,
    });
    expect(falso.agentes.find((a) => a.id === "ag_b")?.uso).toBe("ligar");
    expect(lerCamposAgente(semUso)).toMatchObject({ ok: true, campos: { uso: "receber" } });
  });

  it("o banco recusa pelo check do uso (salvar e Atender ao mesmo tempo): a mensagem do uso", async () => {
    falso.agentes = [agente({ id: "ag_a", atende: true }), agente({ id: "ag_b" })];
    falso.falhaSalvar = "banco_salvar_agente:23514";
    const { fetch } = rede({});
    const r = await salvarAgenteLigacaoLogica(
      contexto(),
      "ag_b",
      { ...CAMPOS, uso: "ligar" },
      { fetch },
    );
    expect(r).toMatchObject({ ok: false, erro: "campos_invalidos" });
    expect(!r.ok && r.mensagem).toContain("mudou ao mesmo tempo");
  });
});

describe("o apagar que falha lá devolve o id com o aviso de antes (Opus, PR #26)", () => {
  it("o erro da sincronia de antes continua na linha", async () => {
    falso.ligacoes = ativas();
    falso.agentes = [
      agente({ id: "ag_nina", atende: true, idExterno: "agent_1" }),
      agente({
        id: "ag_v",
        uso: "ligar",
        idExterno: "agent_2",
        erroSincronia: "A ElevenLabs recusou.",
      }),
    ];
    const { fetch } = rede({ [`DELETE ${EL}/v1/convai/agents/agent_2`]: [{ status: 500 }] });
    expect(await apagarAgenteLigacaoLogica(contexto(), "ag_v", { fetch })).toMatchObject({
      ok: false,
      erro: "provedor_fora",
    });
    expect(falso.agentes.find((a) => a.id === "ag_v")).toMatchObject({
      idExterno: "agent_2",
      erroSincronia: "A ElevenLabs recusou.",
    });
  });
});

describe("uma sincronia recria o agente enquanto o apagar espera a ElevenLabs (Opus, PR #26)", () => {
  it("a linha com o agente novo não sai: ele não fica órfão, e a mensagem pede para tentar de novo", async () => {
    falso.ligacoes = ativas();
    falso.agentes = [
      agente({ id: "ag_nina", atende: true, idExterno: "agent_1" }),
      agente({ id: "ag_v", uso: "ligar", idExterno: "agent_2" }),
    ];
    const { fetch } = rede({
      [`DELETE ${EL}/v1/convai/agents/agent_2`]: [
        {
          status: 204,
          antes: () => {
            falso.agentes.find((a) => a.id === "ag_v")!.idExterno = "agent_3";
          },
        },
      ],
    });
    const r = await apagarAgenteLigacaoLogica(contexto(), "ag_v", { fetch });
    expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
    expect(falso.agentes.find((a) => a.id === "ag_v")?.idExterno).toBe("agent_3");
  });
});

describe("dois admins apagam o mesmo agente, e o apagar lá falha (Sol, PR #26)", () => {
  it("a linha saiu no meio: o id não volta, e a mensagem diz que o agente ficou na ElevenLabs", async () => {
    falso.ligacoes = ativas();
    falso.agentes = [
      agente({ id: "ag_nina", atende: true, idExterno: "agent_1" }),
      agente({ id: "ag_v", uso: "ligar", idExterno: "agent_2" }),
    ];
    const { fetch } = rede({
      [`DELETE ${EL}/v1/convai/agents/agent_2`]: [
        {
          status: 500,
          // o outro admin apaga a linha enquanto este espera a ElevenLabs
          antes: () => {
            falso.agentes = falso.agentes.filter((a) => a.id !== "ag_v");
          },
        },
      ],
    });
    const r = await apagarAgenteLigacaoLogica(contexto(), "ag_v", { fetch });
    expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
    expect(!r.ok && r.mensagem).toContain("Apague o agente por lá");
  });
});

describe("apagar com ligação em andamento (Sol, PR #26)", () => {
  it("recusa: apagar lá derrubaria a ligação", async () => {
    falso.agentes = [agente({ id: "ag_a", atende: true }), agente({ id: "ag_b", uso: "ligar" })];
    falso.emLigacao = ["ag_b"];
    const { fetch, chamadas } = rede({});
    const r = await apagarAgenteLigacaoLogica(contexto(), "ag_b", { fetch });
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.mensagem).toContain("numa ligação");
    expect(falso.agentes.map((a) => a.id)).toEqual(["ag_a", "ag_b"]);
    expect(chamadas).toHaveLength(0);
  });
});

describe("só o admin", () => {
  it("sem admin: sem_acesso, sem mexer em nada", async () => {
    const r = await criarAgenteLigacaoLogica(contexto(false), CAMPOS);
    expect(r).toMatchObject({ ok: false, erro: "sem_acesso" });
    expect(falso.agentes).toHaveLength(0);
  });
});

describe("sem as ligações ativas: só a linha muda", () => {
  it("criar: o primeiro atende, o segundo não; nada vai à rede", async () => {
    const { fetch, chamadas } = rede({});
    const r1 = await criarAgenteLigacaoLogica(contexto(), CAMPOS, { fetch });
    const r2 = await criarAgenteLigacaoLogica(
      contexto(),
      { ...CAMPOS, nome: "Suporte" },
      { fetch },
    );
    expect(r1).toEqual({ ok: true, id: "ag_1" });
    expect(r2).toEqual({ ok: true, id: "ag_2" });
    expect(falso.agentes.map((a) => [a.nome, a.atende, a.idExterno])).toEqual([
      ["Vendas", true, null],
      ["Suporte", false, null],
    ]);
    expect(chamadas).toHaveLength(0);
  });

  it("atender: só a ligacao_agente_atender", async () => {
    falso.agentes = [agente({ id: "ag_a", atende: true }), agente({ id: "ag_b" })];
    const { fetch, chamadas } = rede({});
    expect(await atenderAgenteLigacaoLogica(contexto(), "ag_b", { fetch })).toEqual({
      ok: true,
      id: "ag_b",
      // P3-36: sem as portas da telefonia, não há linha: o servidor diz que não precisa
      reconciliacao: "nao_precisa",
    });
    expect(falso.agentes.map((a) => a.atende)).toEqual([false, true]);
    expect(chamadas).toHaveLength(0);
  });

  it("atualizar não faz nada", async () => {
    falso.agentes = [agente({ id: "ag_a" })];
    const { fetch, chamadas } = rede({});
    expect(await atualizarAgentesLigacaoLogica(contexto(), { fetch })).toEqual({ ok: true });
    expect(chamadas).toHaveLength(0);
  });
});

describe("com as ligações ativas: cada agente é um agente na ElevenLabs (L10)", () => {
  beforeEach(() => {
    falso.ligacoes = ativas();
    falso.agentes = [agente({ id: "ag_nina", nome: "Nina", atende: true, idExterno: "agent_1" })];
  });

  it("o agente ainda ligado ao tronco (um Atender pela metade) não vira Ativo (Opus, PR #26)", async () => {
    falso.agentes.push(agente({ id: "ag_v", idExterno: "agent_2" }));
    falso.ligacoes!.eleven.agenteId = "agent_2";
    const { fetch, chamadas } = rede({});
    const r = await salvarAgenteLigacaoLogica(
      contexto(),
      "ag_v",
      { ...CAMPOS, uso: "ligar" },
      { fetch },
    );
    expect(r).toMatchObject({ ok: false, erro: "campos_invalidos" });
    expect(falso.agentes.find((a) => a.id === "ag_v")?.uso).toBe("receber");
    expect(chamadas).toHaveLength(0);
  });

  it("criar cria lá, com a voz, o perfil, o Contexto e os limites; grava id, versão e a sincronia", async () => {
    falso.limites = { simultaneas: 4, porDia: 50, porContato: 3 };
    const { fetch, chamadas } = rede({
      [`POST ${EL}/v1/convai/agents/create`]: [{ status: 200, corpo: { agent_id: "agent_9" } }],
    });
    const r = await criarAgenteLigacaoLogica(contexto(), CAMPOS, { fetch });
    expect(r).toEqual({ ok: true, id: "ag_2" });
    const corpo = chamadas[0]!.corpo as {
      name: string;
      conversation_config: {
        tts: { voice_id: string };
        agent: { prompt: { prompt: string; llm: string } };
      };
      platform_settings: { call_limits: { agent_concurrency_limit: number; daily_limit: number } };
    };
    expect(corpo.name).toBe("Nina (ligações) c0ffee00 · Vendas");
    expect(corpo.conversation_config.tts.voice_id).toBe("vozVendas");
    expect(corpo.conversation_config.agent.prompt.llm).toBe("gemini-3.1-flash-lite");
    expect(corpo.conversation_config.agent.prompt.prompt).toContain("Ofereça o plano anual.");
    expect(corpo.conversation_config.agent.prompt.prompt).toContain("Consultoria de IA");
    expect(corpo.platform_settings.call_limits).toMatchObject({
      agent_concurrency_limit: 4,
      daily_limit: 50,
    });
    expect(falso.agentes[1]).toMatchObject({
      atende: false,
      idExterno: "agent_9",
      versaoConfig: VERSAO_AGENTE,
      erroSincronia: null,
      sincronizadoEm: expect.stringMatching(/^\d{4}-/),
    });
  });

  it("criar que falha lá não deixa a linha", async () => {
    const { fetch } = rede({ [`POST ${EL}/v1/convai/agents/create`]: [{ status: 500 }] });
    const r = await criarAgenteLigacaoLogica(contexto(), CAMPOS, { fetch });
    expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
    expect(falso.agentes).toHaveLength(1);
  });

  it("sem voz própria, a voz do cartão Voz", async () => {
    const { fetch, chamadas } = rede({
      [`POST ${EL}/v1/convai/agents/create`]: [{ status: 200, corpo: { agent_id: "agent_9" } }],
    });
    await criarAgenteLigacaoLogica(contexto(), { ...CAMPOS, vozId: null }, { fetch });
    expect(chamadas[0]!.corpo).toMatchObject({
      conversation_config: { tts: { voice_id: "vozCartao" } },
    });
  });

  it("salvar atualiza lá (PATCH); a falha deixa a mudança salva e o erro na linha", async () => {
    const { fetch, chamadas } = rede({
      [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 200, corpo: {} }, { status: 404 }],
    });
    expect(await salvarAgenteLigacaoLogica(contexto(), "ag_nina", CAMPOS, { fetch })).toEqual({
      ok: true,
      id: "ag_nina",
    });
    expect(chamadas[0]!.corpo).toMatchObject({ name: "Nina (ligações) c0ffee00 · Vendas" });
    expect(falso.agentes[0]).toMatchObject({ nome: "Vendas", versaoConfig: VERSAO_AGENTE });

    const r = await salvarAgenteLigacaoLogica(
      contexto(),
      "ag_nina",
      { ...CAMPOS, nome: "X" },
      { fetch },
    );
    expect(r).toMatchObject({ ok: false, erro: "agente_nao_encontrado" });
    expect(!r.ok && r.mensagem).toMatch(
      /^A mudança ficou salva, mas não chegou ao agente de voz\./,
    );
    expect(falso.agentes[0]).toMatchObject({
      nome: "X",
      erroSincronia: expect.stringContaining("não existe mais"),
    });
  });

  it("salvar um agente que não existe: nao_encontrado", async () => {
    const r = await salvarAgenteLigacaoLogica(contexto(), "ag_sumiu", CAMPOS);
    expect(r).toMatchObject({ ok: false, erro: "nao_encontrado" });
  });

  it("apagar: o que atende não; os outros saem lá e aqui", async () => {
    falso.agentes.push(agente({ id: "ag_v", idExterno: "agent_2" }));
    const { fetch, chamadas } = rede({
      [`DELETE ${EL}/v1/convai/agents/agent_2`]: [{ status: 500 }, { status: 204 }],
    });
    expect(await apagarAgenteLigacaoLogica(contexto(), "ag_nina", { fetch })).toMatchObject({
      ok: false,
      erro: "agente_que_atende",
    });
    expect(await apagarAgenteLigacaoLogica(contexto(), "ag_v", { fetch })).toMatchObject({
      ok: false,
      erro: "provedor_fora",
    });
    expect(falso.agentes).toHaveLength(2);
    // o agente continua lá: o id voltou para a linha (Sol, PR #26)
    expect(falso.agentes.find((a) => a.id === "ag_v")?.idExterno).toBe("agent_2");
    expect(await apagarAgenteLigacaoLogica(contexto(), "ag_v", { fetch })).toEqual({
      ok: true,
      id: "ag_v",
    });
    expect(falso.agentes.map((a) => a.id)).toEqual(["ag_nina"]);
    expect(chamadas).toHaveLength(2);
  });

  it("atender (L11): o tronco passa para o agente, o banco grava e parametros acompanha", async () => {
    falso.agentes.push(agente({ id: "ag_v", idExterno: "agent_2" }));
    const { fetch, chamadas } = rede({
      [`PATCH ${EL}/v1/convai/phone-numbers/phnum_1`]: [{ status: 200, corpo: {} }],
    });
    expect(await atenderAgenteLigacaoLogica(contexto(), "ag_v", { fetch })).toEqual({
      ok: true,
      id: "ag_v",
      // P3-36: sem as portas da telefonia, não há linha: o servidor diz que não precisa
      reconciliacao: "nao_precisa",
    });
    expect(chamadas.map((c) => c.corpo)).toEqual([{ agent_id: "agent_2" }]);
    expect(falso.agentes.map((a) => [a.id, a.atende])).toEqual([
      ["ag_nina", false],
      ["ag_v", true],
    ]);
    expect(falso.ligacoes!.eleven.agenteId).toBe("agent_2");
  });

  it("atender um agente que ainda não existe lá: cria e depois troca o tronco", async () => {
    falso.agentes.push(agente({ id: "ag_v", idExterno: null }));
    const { fetch, chamadas } = rede({
      [`POST ${EL}/v1/convai/agents/create`]: [{ status: 200, corpo: { agent_id: "agent_7" } }],
      [`PATCH ${EL}/v1/convai/phone-numbers/phnum_1`]: [{ status: 200, corpo: {} }],
    });
    expect(await atenderAgenteLigacaoLogica(contexto(), "ag_v", { fetch })).toMatchObject({
      ok: true,
    });
    expect(chamadas.map((c) => c.chave)).toEqual([
      `POST ${EL}/v1/convai/agents/create`,
      `PATCH ${EL}/v1/convai/phone-numbers/phnum_1`,
    ]);
    expect(falso.ligacoes!.eleven.agenteId).toBe("agent_7");
  });

  it("atender com o tronco recusado não muda o banco; com o banco fora, o tronco volta", async () => {
    falso.agentes.push(agente({ id: "ag_v", idExterno: "agent_2" }));
    const tronco = `PATCH ${EL}/v1/convai/phone-numbers/phnum_1`;
    const { fetch, chamadas } = rede({
      [tronco]: [{ status: 500 }, { status: 200, corpo: {} }, { status: 200, corpo: {} }],
    });
    expect(await atenderAgenteLigacaoLogica(contexto(), "ag_v", { fetch })).toMatchObject({
      ok: false,
    });
    expect(falso.agentes[0]!.atende).toBe(true);
    falso.atenderFalha = true;
    expect(await atenderAgenteLigacaoLogica(contexto(), "ag_v", { fetch })).toMatchObject({
      ok: false,
      erro: "erro_ao_gravar",
    });
    expect(chamadas.slice(1).map((c) => c.corpo)).toEqual([
      { agent_id: "agent_2" },
      { agent_id: "agent_1" },
    ]);
    expect(falso.ligacoes!.eleven.agenteId).toBe("agent_1");
  });

  it("atualizar (L13): todos os agentes vão para a versão do código; quem não existe lá é criado", async () => {
    falso.agentes.push(agente({ id: "ag_v", idExterno: null, versaoConfig: 0 }));
    falso.agentes[0]!.versaoConfig = 1;
    const { fetch, chamadas } = rede({
      [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 200, corpo: {} }],
      [`POST ${EL}/v1/convai/agents/create`]: [{ status: 200, corpo: { agent_id: "agent_8" } }],
    });
    expect(await atualizarAgentesLigacaoLogica(contexto(), { fetch })).toEqual({ ok: true });
    expect(chamadas).toHaveLength(2);
    expect(falso.agentes.map((a) => [a.idExterno, a.versaoConfig])).toEqual([
      ["agent_1", VERSAO_AGENTE],
      ["agent_8", VERSAO_AGENTE],
    ]);
  });

  it("atualizar com falha: diz quantos não foram", async () => {
    falso.agentes.push(agente({ id: "ag_v", idExterno: "agent_2" }));
    const { fetch } = rede({
      [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 500 }],
      [`PATCH ${EL}/v1/convai/agents/agent_2`]: [{ status: 500 }],
    });
    const r = await atualizarAgentesLigacaoLogica(contexto(), { fetch });
    expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
    expect(!r.ok && r.mensagem).toMatch(/^2 agentes não foram atualizados\./);
  });

  it("o Contexto salvo (L14): só os agentes atrás dele recebem o PATCH com o Contexto novo", async () => {
    falso.agentes = [
      agente({ id: "ag_a", idExterno: "agent_1", sincronizadoEm: "2026-11-09T00:00:00.000Z" }),
      agente({ id: "ag_b", idExterno: "agent_2", sincronizadoEm: "2026-11-11T00:00:00.000Z" }),
      agente({ id: "ag_c", idExterno: null }),
    ];
    const { fetch, chamadas } = rede({
      [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 200, corpo: {} }],
    });
    expect(await sincronizarContextoLigacaoLogica(contexto(), { fetch })).toEqual({ ok: true });
    expect(chamadas.map((c) => c.chave)).toEqual([`PATCH ${EL}/v1/convai/agents/agent_1`]);
    expect(
      (chamadas[0]!.corpo as { conversation_config: { agent: { prompt: { prompt: string } } } })
        .conversation_config.agent.prompt.prompt,
    ).toContain("Consultoria de IA");
    // o carimbo é o criado_em da versão do Contexto que foi no prompt (L35), não a hora do servidor
    expect(falso.agentes[0]!.sincronizadoEm).toBe(falso.contexto.criadoEm);
  });

  it("a voz do cartão mudou (L37): só os agentes lá sem voz própria recebem o PATCH com a voz nova", async () => {
    falso.agentes = [
      agente({ id: "ag_a", idExterno: "agent_1", vozId: null }),
      agente({ id: "ag_b", idExterno: "agent_2", vozId: "vozPropria" }),
      agente({ id: "ag_c", idExterno: null, vozId: null }),
    ];
    const { fetch, chamadas } = rede({
      [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 200, corpo: {} }],
    });
    expect(await sincronizarVozLigacaoLogica(contexto(), { fetch })).toEqual({ ok: true });
    expect(chamadas.map((c) => c.chave)).toEqual([`PATCH ${EL}/v1/convai/agents/agent_1`]);
    expect(chamadas[0]!.corpo).toMatchObject({
      conversation_config: { tts: { voice_id: "vozCartao" } },
    });
  });

  it("limites: grava e leva o call_limits a todos os agentes que existem lá", async () => {
    falso.agentes.push(agente({ id: "ag_v", idExterno: "agent_2" }));
    const { fetch, chamadas } = rede({
      [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 200, corpo: {} }],
      [`PATCH ${EL}/v1/convai/agents/agent_2`]: [{ status: 200, corpo: {} }],
    });
    const limites = { simultaneas: 5, porDia: 300, porContato: 4 };
    expect(await salvarLimitesLigacoesLogica(contexto(), limites, { fetch })).toEqual({ ok: true });
    expect(falso.limites).toEqual(limites);
    for (const c of chamadas) {
      expect(c.corpo).toMatchObject({
        platform_settings: { call_limits: { agent_concurrency_limit: 5, daily_limit: 300 } },
      });
    }
    expect(chamadas).toHaveLength(2);
  });

  it("limites fora da faixa: recusa sem gravar", async () => {
    const r = await salvarLimitesLigacoesLogica(contexto(), {
      simultaneas: 0,
      porDia: 100,
      porContato: 10,
    });
    expect(r).toMatchObject({ ok: false, erro: "campos_invalidos" });
    expect(falso.limites).toBeNull();
  });

  it("sem a chave da voz, com as ligações ativas: sem_chave_voz", async () => {
    falso.chave = null;
    const r = await criarAgenteLigacaoLogica(contexto(), CAMPOS);
    expect(r).toMatchObject({ ok: false, erro: "sem_chave_voz" });
    expect(falso.agentes).toHaveLength(1);
  });
});

type CorpoAgente = { conversation_config: { agent: { prompt: { prompt: string } } } };
const promptDe = (c: { corpo: unknown }) =>
  (c.corpo as CorpoAgente).conversation_config.agent.prompt.prompt;

describe("o início que vai no agente sai do estado gravado (spec, §5)", () => {
  const REF_SITE = import.meta.env["VITE_SUPABASE_PROJECT_ID"] as string;
  type CorpoInicio = {
    platform_settings: {
      workspace_overrides: { conversation_initiation_client_data_webhook: { url: string } };
    };
  };
  const inicioDe = (c: { corpo: unknown } | undefined) =>
    (c?.corpo as CorpoInicio | undefined)?.platform_settings.workspace_overrides
      .conversation_initiation_client_data_webhook.url;
  const patch = `PATCH ${EL}/v1/convai/agents/agent_2`;

  beforeEach(() => {
    falso.agentes = [
      agente({ id: "ag_nina", nome: "Nina", atende: true, idExterno: "agent_1" }),
      agente({ id: "ag_v", idExterno: "agent_2" }),
    ];
  });

  it("o legado (a origem gravada, sem o marcador): a sincronia preserva o endereço antigo do site", async () => {
    falso.ligacoes = ativas();
    const { fetch, chamadas } = rede({ [patch]: [{ status: 200, corpo: {} }] });
    const r = await salvarAgenteLigacaoLogica(contexto(), "ag_v", CAMPOS, { fetch });
    expect(r).toEqual({ ok: true, id: "ag_v" });
    expect(inicioDe(chamadas.find((c) => c.chave === patch))).toBe(
      `https://nina.exemplo.com/api/public/ligacoes/${CONEXAO}/inicio`,
    );
  });

  it("viaEdge (a origem vazia): o início é o da edge desta cópia", async () => {
    falso.ligacoes = { ...ativas(), origem: "", viaEdge: true };
    const { fetch, chamadas } = rede({ [patch]: [{ status: 200, corpo: {} }] });
    const r = await salvarAgenteLigacaoLogica(contexto(), "ag_v", CAMPOS, { fetch });
    expect(r).toEqual({ ok: true, id: "ag_v" });
    expect(inicioDe(chamadas.find((c) => c.chave === patch))).toBe(
      `https://${REF_SITE}.supabase.co/functions/v1/nina-ligacoes/${CONEXAO}/inicio`,
    );
  });

  it.each([
    [
      "viaEdge com a origem gravada",
      { origem: "https://nina.exemplo.com", viaEdge: true as const },
    ],
    ["o legado sem origem", { origem: "" }],
    ["o legado com a origem da prévia", { origem: "https://id-preview--abc.lovable.app" }],
    ["o legado com a base da edge na origem", { origem: `https://${REF_SITE}.supabase.co` }],
  ])("inconsistente (%s): não sincroniza nem vai à rede", async (_caso, l) => {
    falso.ligacoes = { ...ativas(), ...l };
    const { fetch, chamadas } = rede({});
    expect(await atualizarAgentesLigacaoLogica(contexto(), { fetch })).toMatchObject({
      ok: false,
      erro: "endereco_indisponivel",
    });
    expect(await salvarAgenteLigacaoLogica(contexto(), "ag_v", CAMPOS, { fetch })).toMatchObject({
      ok: false,
      erro: "endereco_indisponivel",
    });
    expect(chamadas).toHaveLength(0);
  });

  it("nada depende de onde veio o pedido: o atualizar leva todos os agentes à ElevenLabs", async () => {
    falso.ligacoes = { ...ativas(), origem: "", viaEdge: true };
    const { fetch, chamadas } = rede({
      [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 200, corpo: {} }],
      [patch]: [{ status: 200, corpo: {} }],
    });
    expect(await atualizarAgentesLigacaoLogica(contexto(), { fetch })).toEqual({ ok: true });
    expect(chamadas.map((c) => c.chave).sort()).toEqual(
      [`PATCH ${EL}/v1/convai/agents/agent_1`, patch].sort(),
    );
  });
});

describe("L34: a linha que atende sem id_externo adota o agente do tronco", () => {
  beforeEach(() => {
    falso.ligacoes = ativas();
  });

  it("ligações da primeira versão, sem linha: o Novo agente adota o agente do tronco (PATCH) e passa a atender", async () => {
    const { fetch, chamadas } = rede({
      [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 200, corpo: {} }],
    });
    const r = await criarAgenteLigacaoLogica(contexto(), CAMPOS, { fetch });
    expect(r).toEqual({ ok: true, id: "ag_1" });
    // nenhum agente novo fora do tronco, e o tronco não muda
    expect(chamadas.map((c) => c.chave)).toEqual([`PATCH ${EL}/v1/convai/agents/agent_1`]);
    expect(falso.agentes).toEqual([
      expect.objectContaining({ atende: true, idExterno: "agent_1", versaoConfig: VERSAO_AGENTE }),
    ]);
    expect(falso.ligacoes!.eleven.agenteId).toBe("agent_1");
  });

  it("a ElevenLabs recusa o PATCH da adoção: a linha nova sai, sem ter atendido", async () => {
    const { fetch } = rede({ [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 500 }] });
    const r = await criarAgenteLigacaoLogica(contexto(), CAMPOS, { fetch });
    expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
    expect(falso.agentes).toEqual([]);
  });

  it("o passo 8 não gravou o id: o Atualizar adota o agente do tronco em vez de criar outro", async () => {
    falso.agentes = [agente({ id: "ag_nina", atende: true, idExterno: null, versaoConfig: 0 })];
    const { fetch, chamadas } = rede({
      [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 200, corpo: {} }],
    });
    expect(await atualizarAgentesLigacaoLogica(contexto(), { fetch })).toEqual({ ok: true });
    expect(chamadas.map((c) => c.chave)).toEqual([`PATCH ${EL}/v1/convai/agents/agent_1`]);
    expect(falso.agentes[0]).toMatchObject({ idExterno: "agent_1", versaoConfig: VERSAO_AGENTE });
  });
});

describe("L33: sincronias do mesmo agente ao mesmo tempo", () => {
  beforeEach(() => {
    falso.ligacoes = ativas();
    falso.agentes = [agente({ id: "ag_nina", nome: "Nina", atende: true, idExterno: "agent_1" })];
  });

  it("outra sincronia grava no meio: relê e refaz o PATCH com o Contexto mais novo; o carimbo é dele", async () => {
    const PATCH = `PATCH ${EL}/v1/convai/agents/agent_1`;
    const { fetch, chamadas } = rede({
      [PATCH]: [
        {
          status: 200,
          corpo: {},
          // enquanto este PATCH (com o Contexto velho) anda, o Contexto muda e outra sincronia
          // grava a linha com ele
          antes: () => {
            falso.contexto = {
              texto: "Empresa e oferta: Contexto NOVO",
              criadoEm: "2026-11-12T09:00:00.000Z",
            };
            Object.assign(falso.agentes[0]!, {
              sincronizadoEm: "2026-11-12T09:00:00.000Z",
              atualizadoEm: "v_outra",
            });
          },
        },
        { status: 200, corpo: {} },
      ],
    });
    expect(await atualizarAgentesLigacaoLogica(contexto(), { fetch })).toEqual({ ok: true });
    expect(chamadas).toHaveLength(2);
    expect(promptDe(chamadas[0]!)).toContain("Consultoria de IA");
    // o último PATCH é o do Contexto que está no carimbo
    expect(promptDe(chamadas[1]!)).toContain("Contexto NOVO");
    expect(falso.agentes[0]!.sincronizadoEm).toBe("2026-11-12T09:00:00.000Z");
  });

  it("a linha muda a cada tentativa: desiste e marca o agente como atrás (versão 0, sem carimbo)", async () => {
    const PATCH = `PATCH ${EL}/v1/convai/agents/agent_1`;
    const mexer = () => {
      falso.agentes[0]!.atualizadoEm = `v_outra_${++falso.versao}`;
    };
    const { fetch, chamadas } = rede({
      [PATCH]: Array.from({ length: 4 }, () => ({ status: 200, corpo: {}, antes: mexer })),
    });
    const r = await atualizarAgentesLigacaoLogica(contexto(), { fetch });
    expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
    expect(chamadas).toHaveLength(4);
    expect(falso.agentes[0]).toMatchObject({ versaoConfig: 0, sincronizadoEm: null });
  });
});

describe("L36: o agente criado lá que não chega a uma linha", () => {
  beforeEach(() => {
    falso.ligacoes = ativas();
    falso.agentes = [agente({ id: "ag_nina", nome: "Nina", atende: true, idExterno: "agent_1" })];
  });

  it("a gravação do id falha: o agente criado sai lá e a linha nova também", async () => {
    falso.sincroniaFalhas = 1;
    const { fetch, chamadas } = rede({
      [`POST ${EL}/v1/convai/agents/create`]: [{ status: 200, corpo: { agent_id: "agent_9" } }],
      [`DELETE ${EL}/v1/convai/agents/agent_9`]: [{ status: 204 }],
    });
    const r = await criarAgenteLigacaoLogica(contexto(), CAMPOS, { fetch });
    expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
    expect(chamadas.map((c) => c.chave)).toContain(`DELETE ${EL}/v1/convai/agents/agent_9`);
  });

  it("as ligações saem enquanto o agente é criado: ele sai lá e a linha fica sem id", async () => {
    const { fetch, chamadas } = rede({
      [`POST ${EL}/v1/convai/agents/create`]: [
        {
          status: 200,
          corpo: { agent_id: "agent_9" },
          antes: () => {
            falso.ligacoes = { ...falso.ligacoes!, situacao: "com_pendencias" };
          },
        },
      ],
      [`DELETE ${EL}/v1/convai/agents/agent_9`]: [{ status: 204 }],
    });
    const r = await criarAgenteLigacaoLogica(contexto(), CAMPOS, { fetch });
    expect(r).toEqual({ ok: true, id: "ag_2" });
    expect(chamadas.map((c) => c.chave)).toContain(`DELETE ${EL}/v1/convai/agents/agent_9`);
    expect(falso.agentes[1]).toMatchObject({ idExterno: null });
  });
});

describe("L24 e L11: o Atender e o Apagar com o tronco", () => {
  const TRONCO = `PATCH ${EL}/v1/convai/phone-numbers/phnum_1`;
  beforeEach(() => {
    falso.ligacoes = ativas();
    falso.agentes = [
      agente({ id: "ag_nina", nome: "Nina", atende: true, idExterno: "agent_1" }),
      agente({ id: "ag_v", idExterno: "agent_2" }),
    ];
  });

  it("outra gravação passa à frente no espelho: relê e grava o agente do tronco", async () => {
    let primeira = true;
    falso.aoGravarLigacoes = () => {
      if (!primeira) return;
      primeira = false;
      falso.ligacoes = { ...falso.ligacoes!, atualizadaEm: "2026-11-12T08:00:00.000Z" };
    };
    const { fetch } = rede({ [TRONCO]: [{ status: 200, corpo: {} }] });
    expect(await atenderAgenteLigacaoLogica(contexto(), "ag_v", { fetch })).toEqual({
      ok: true,
      id: "ag_v",
      // P3-36: sem as portas da telefonia, não há linha: o servidor diz que não precisa
      reconciliacao: "nao_precisa",
    });
    expect(falso.ligacoes!.eleven.agenteId).toBe("agent_2");
  });

  it("o espelho não grava: a troca não conta como feita; o Atender repetido reconcilia", async () => {
    falso.aoGravarLigacoes = () => {
      falso.ligacoes = { ...falso.ligacoes!, atualizadaEm: `${++falso.versao}` };
    };
    const { fetch, chamadas } = rede({
      [TRONCO]: [
        { status: 200, corpo: {} },
        { status: 200, corpo: {} },
      ],
    });
    const r = await atenderAgenteLigacaoLogica(contexto(), "ag_v", { fetch });
    expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
    expect(falso.ligacoes!.eleven.agenteId).toBe("agent_1");
    // o tronco e a linha já são do ag_v; repetir aponta o tronco de novo e grava o espelho
    falso.aoGravarLigacoes = null;
    expect(await atenderAgenteLigacaoLogica(contexto(), "ag_v", { fetch })).toEqual({
      ok: true,
      id: "ag_v",
      // P3-36: sem as portas da telefonia, não há linha: o servidor diz que não precisa
      reconciliacao: "nao_precisa",
    });
    expect(chamadas.map((c) => c.corpo)).toEqual([
      { agent_id: "agent_2" },
      { agent_id: "agent_2" },
    ]);
    expect(falso.ligacoes!.eleven.agenteId).toBe("agent_2");
  });

  it("uma troca posterior no meio do espelho: não grava por cima dela", async () => {
    falso.agentes.push(agente({ id: "ag_w", idExterno: "agent_3" }));
    let primeira = true;
    falso.aoGravarLigacoes = () => {
      if (!primeira) return;
      primeira = false;
      for (const a of falso.agentes) a.atende = a.id === "ag_w";
      falso.ligacoes = {
        ...falso.ligacoes!,
        eleven: { ...falso.ligacoes!.eleven, agenteId: "agent_3" },
        atualizadaEm: "2026-11-12T08:00:00.000Z",
      };
    };
    const { fetch } = rede({ [TRONCO]: [{ status: 200, corpo: {} }] });
    expect(await atenderAgenteLigacaoLogica(contexto(), "ag_v", { fetch })).toMatchObject({
      ok: true,
    });
    expect(falso.ligacoes!.eleven.agenteId).toBe("agent_3");
  });

  it("apagar recusa o agente ainda ligado ao tronco, mesmo sem a marca de atender", async () => {
    falso.ligacoes = {
      ...ativas(),
      eleven: { ...ativas().eleven, agenteId: "agent_2" },
    };
    const { fetch, chamadas } = rede({});
    expect(await apagarAgenteLigacaoLogica(contexto(), "ag_v", { fetch })).toMatchObject({
      ok: false,
      erro: "agente_que_atende",
    });
    expect(chamadas).toHaveLength(0);
    expect(falso.agentes).toHaveLength(2);
  });
});

describe("L43: as ligações da primeira versão (ativas, sem nenhuma linha)", () => {
  const PATCH = `PATCH ${EL}/v1/convai/agents/agent_1`;
  beforeEach(() => {
    falso.ligacoes = ativas();
  });

  it("nasce a linha Nina, que adota o agente do tronco com a configuração nova e o Contexto", async () => {
    const { fetch, chamadas } = rede({ [PATCH]: [{ status: 200, corpo: {} }] });
    const r = await adotarAgenteDoTroncoLogica(contexto(), { fetch });
    expect(r).toEqual({ ok: true, id: "ag_1" });
    // nenhum agente novo lá, e o tronco não muda
    expect(chamadas.map((c) => c.chave)).toEqual([PATCH]);
    expect(chamadas[0]!.corpo).toMatchObject({
      conversation_config: { tts: { voice_id: "vozCartao" } },
    });
    expect(promptDe(chamadas[0]!)).toContain("Consultoria de IA");
    expect(falso.agentes).toEqual([
      expect.objectContaining({
        nome: "Nina",
        atende: true,
        vozId: null,
        idExterno: "agent_1",
        versaoConfig: VERSAO_AGENTE,
        sincronizadoEm: falso.contexto.criadoEm,
        erroSincronia: null,
      }),
    ]);
    expect(falso.ligacoes!.eleven.agenteId).toBe("agent_1");
    expect(falso.gravadas).toEqual([]);
  });

  it("repetir não faz nada: com a linha que atende lá, nem vai à rede", async () => {
    falso.agentes = [agente({ id: "ag_nina", atende: true, idExterno: "agent_1" })];
    const { fetch, chamadas } = rede({});
    expect(await adotarAgenteDoTroncoLogica(contexto(), { fetch })).toEqual({ ok: true });
    expect(chamadas).toHaveLength(0);
    expect(falso.agentes).toHaveLength(1);
  });

  it("duas abas ao mesmo tempo: uma linha só, ligada ao agente do tronco", async () => {
    const { fetch, chamadas } = rede({
      [PATCH]: [
        { status: 200, corpo: {} },
        { status: 200, corpo: {} },
        { status: 200, corpo: {} },
      ],
    });
    const [a, b] = await Promise.all([
      adotarAgenteDoTroncoLogica(contexto(), { fetch }),
      adotarAgenteDoTroncoLogica(contexto(), { fetch }),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(falso.agentes).toEqual([
      expect.objectContaining({ atende: true, idExterno: "agent_1", versaoConfig: VERSAO_AGENTE }),
    ]);
    // só PATCH no agente do tronco: nenhum agente criado lá
    expect(new Set(chamadas.map((c) => c.chave))).toEqual(new Set([PATCH]));
  });

  it("a ElevenLabs recusa: a linha fica com o erro no cartão, e a próxima abertura adota", async () => {
    const { fetch } = rede({
      [PATCH]: [{ status: 500 }, { status: 200, corpo: {} }],
    });
    expect(await adotarAgenteDoTroncoLogica(contexto(), { fetch })).toMatchObject({
      ok: false,
      erro: "provedor_fora",
    });
    expect(falso.agentes).toEqual([
      expect.objectContaining({ atende: true, idExterno: null, erroSincronia: expect.any(String) }),
    ]);
    expect(await adotarAgenteDoTroncoLogica(contexto(), { fetch })).toEqual({
      ok: true,
      id: "ag_1",
    });
    expect(falso.agentes).toEqual([
      expect.objectContaining({ idExterno: "agent_1", erroSincronia: null }),
    ]);
  });

  it("sem as ligações ativas, ou sem agente no tronco: nada muda", async () => {
    const { fetch, chamadas } = rede({});
    falso.ligacoes = null;
    expect(await adotarAgenteDoTroncoLogica(contexto(), { fetch })).toEqual({ ok: true });
    falso.ligacoes = { ...ativas(), eleven: { ...ativas().eleven, agenteId: null } };
    expect(await adotarAgenteDoTroncoLogica(contexto(), { fetch })).toEqual({ ok: true });
    expect(chamadas).toHaveLength(0);
    expect(falso.agentes).toEqual([]);
  });

  it("só o admin", async () => {
    const { fetch, chamadas } = rede({});
    expect(await adotarAgenteDoTroncoLogica(contexto(false), { fetch })).toMatchObject({
      ok: false,
      erro: "sem_acesso",
    });
    expect(chamadas).toHaveLength(0);
    expect(falso.agentes).toEqual([]);
  });
});

describe("a sincronia não mexe no webhook pós-chamada (spec, seção 23)", () => {
  // o reenvio só se liga na ativação, no webhook que acabou de nascer: um webhook que já existe
  // pode ter sido renomeado ou desligado pelo cliente, e o PATCH da ElevenLabs regrava os dois
  const AGENTE_1 = `PATCH ${EL}/v1/convai/agents/agent_1`;
  const AGENTE_2 = `PATCH ${EL}/v1/convai/agents/agent_2`;
  const OK: Resposta = { status: 200, corpo: {} };
  type Caso = {
    rodar: (fetch: Fetch) => Promise<unknown>;
    antes?: () => void;
    /** novas a cada teste: a rede falsa consome as respostas */
    respostas: () => Record<string, Resposta[]>;
  };
  const casos: [string, Caso][] = [
    [
      "criar um agente",
      {
        rodar: (fetch) => criarAgenteLigacaoLogica(contexto(), CAMPOS, { fetch }),
        respostas: () => ({
          [`POST ${EL}/v1/convai/agents/create`]: [{ status: 200, corpo: { agent_id: "agent_9" } }],
        }),
      },
    ],
    [
      "salvar um agente",
      {
        rodar: (fetch) => salvarAgenteLigacaoLogica(contexto(), "ag_v", CAMPOS, { fetch }),
        respostas: () => ({ [AGENTE_2]: [OK] }),
      },
    ],
    [
      "Atender",
      {
        rodar: (fetch) => atenderAgenteLigacaoLogica(contexto(), "ag_v", { fetch }),
        respostas: () => ({ [`PATCH ${EL}/v1/convai/phone-numbers/phnum_1`]: [OK] }),
      },
    ],
    [
      "Atualizar",
      {
        antes: () => {
          for (const a of falso.agentes) a.versaoConfig = 0;
        },
        rodar: (fetch) => atualizarAgentesLigacaoLogica(contexto(), { fetch }),
        respostas: () => ({ [AGENTE_1]: [OK], [AGENTE_2]: [OK] }),
      },
    ],
    [
      "salvar o Contexto",
      {
        rodar: (fetch) => sincronizarContextoLigacaoLogica(contexto(), { fetch }),
        respostas: () => ({ [AGENTE_1]: [OK], [AGENTE_2]: [OK] }),
      },
    ],
    [
      "trocar a voz do cartão",
      {
        rodar: (fetch) => sincronizarVozLigacaoLogica(contexto(), { fetch }),
        respostas: () => ({ [AGENTE_1]: [OK], [AGENTE_2]: [OK] }),
      },
    ],
    [
      "salvar os limites",
      {
        rodar: (fetch) =>
          salvarLimitesLigacoesLogica(
            contexto(),
            { simultaneas: 2, porDia: 30, porContato: 2 },
            { fetch },
          ),
        respostas: () => ({ [AGENTE_1]: [OK], [AGENTE_2]: [OK] }),
      },
    ],
    [
      "adotar o agente do tronco (L43)",
      {
        antes: () => {
          falso.agentes = [];
        },
        rodar: (fetch) => adotarAgenteDoTroncoLogica(contexto(), { fetch }),
        respostas: () => ({ [AGENTE_1]: [OK] }),
      },
    ],
  ];

  describe.each([
    ["ativadas antes do reenvio (sem o campo)", undefined],
    ["com o reenvio pendente", "pendente" as const],
  ])("%s", (_estado, reenvio) => {
    beforeEach(() => {
      falso.ligacoes = { ...ativas(), ...(reenvio ? { reenvio } : {}) };
      falso.agentes = [
        agente({ id: "ag_nina", nome: "Nina", atende: true, idExterno: "agent_1" }),
        agente({ id: "ag_v", nome: "Vendas", idExterno: "agent_2" }),
      ];
    });

    it.each(casos)("%s vai só aos agentes e ao tronco, nunca ao webhook", async (_acao, caso) => {
      caso.antes?.();
      const { fetch, chamadas } = rede(caso.respostas());
      expect(await caso.rodar(fetch)).toMatchObject({ ok: true });
      expect(chamadas.length).toBeGreaterThan(0);
      expect(chamadas.filter((c) => c.chave.includes("/v1/workspace/webhooks"))).toEqual([]);
      // o estado do reenvio fica como a ativação deixou
      expect(falso.ligacoes?.reenvio).toBe(reenvio);
    });
  });
});

// ---------- Atender com a linha de telefone (spec, seção 9.9) ----------

describe("Atender com a linha de telefone (seção 9.9)", () => {
  /** A linha ativa nos dublês da telefonia, com Ana atendendo e Bia, os dois também no banco daqui. */
  async function comLinha() {
    const { adicionarAgente, cenario, CTX } = await import("../telefone/__testes__/mundo");
    const { ativarLinhaLogica } = await import("./linha.server");
    const c = cenario();
    const ana = adicionarAgente(c.mundo, { atende: true, nome: "Ana", idExterno: "agent_1" });
    const bia = adicionarAgente(c.mundo, { nome: "Bia", idExterno: "agent_b" });
    const r = await ativarLinhaLogica(
      CTX,
      {
        numero: "+55 48 3333-4444",
        nomeEmpresa: "Loja Exemplo",
        provedor: "twilio",
        twilio: { accountSid: `AC${"0".repeat(32)}`, authToken: "f".repeat(32) },
      },
      c.portas,
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
    // P2-2: o canal da Meta pela porta, ligada como na produção (a conexão daqui, dublada)
    const meta = await import("./tronco-meta.server");
    c.portas.nina.canalMeta = meta.canalMetaDasLigacoes;
    c.portas.nina.espelharMeta = (conexaoId, tronco, id) =>
      meta.espelharAgenteDoTronco(conexaoId, null, id, tronco);
    falso.agentes = [
      agente({ id: ana.id, atende: true, idExterno: "agent_1" }),
      agente({ id: bia.id, idExterno: "agent_b" }),
    ];
    // a mesma tabela nos dois dublês: o que a soltar_canais solta some também do banco daqui
    const soltar = c.mundo.banco.soltarCanais.bind(c.mundo.banco);
    c.mundo.banco.soltarCanais = async (id) => {
      const r = await soltar(id);
      const a = falso.agentes.find((x) => x.id === id);
      if (a && r.motivo === null) a.idExterno = null;
      return r;
    };
    // e o que a apagar sem canais apaga também (P2-6)
    const apagarSem = c.mundo.banco.apagarAgenteSemCanais.bind(c.mundo.banco);
    c.mundo.banco.apagarAgenteSemCanais = async (id) => {
      const ok = await apagarSem(id);
      if (ok) falso.agentes = falso.agentes.filter((a) => a.id !== id);
      return ok;
    };
    const gemeo = (id: string) => c.mundo.agentes.find((a) => a.id === id)?.linhaIdExterno;
    const noNumero = () => c.eleven.estado.numeros.get(c.mundo.linha!.idExterno!)?.agent_id;
    return { ...c, ana, bia, gemeo, noNumero };
  }

  it("sem a Meta: a telefone_atender grava, a reconciliação cria o gêmeo e aponta o número", async () => {
    const { mundo, portas, ana, bia, gemeo, noNumero } = await comLinha();
    expect(noNumero()).toBe(gemeo(ana.id));
    const { fetch, chamadas } = rede({});
    const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
    // P2-12: o estado por canal; sem a Meta, só o número da linha
    expect(r).toMatchObject({
      ok: true,
      id: bia.id,
      canais: { telefone: { estado: "confirmado", agenteId: bia.id, erro: null } },
    });
    expect(r.ok && r.canais?.whatsapp).toBeUndefined();
    expect(mundo.agentes.find((a) => a.atende)?.id).toBe(bia.id);
    expect(gemeo(bia.id)).toBeTruthy();
    expect(noNumero()).toBe(gemeo(bia.id));
    expect(mundo.linha!.parametros).toMatchObject({ atendePendente: false, reconciliando: null });
    // nada do Atender de hoje: nem o tronco, nem a ligacao_agente_atender
    expect(chamadas).toHaveLength(0);
    expect(falso.agentes.find((a) => a.atende)?.id).toBe(ana.id);
  });

  it("com a Meta: o tronco também passa, pela reconciliação, e o espelho acompanha", async () => {
    const { eleven, portas, bia, gemeo, noNumero } = await comLinha();
    falso.ligacoes = ativas();
    eleven.estado.numeros.set("phnum_1", {
      phone_number_id: "phnum_1",
      phone_number: "+5511999990000",
      label: null,
      provider: "sip_trunk",
      agent_id: "agent_1",
    });
    const { fetch, chamadas } = rede({});
    const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
    expect(r).toMatchObject({
      ok: true,
      id: bia.id,
      canais: {
        telefone: { estado: "confirmado", agenteId: bia.id },
        whatsapp: { estado: "confirmado", agenteId: bia.id },
      },
    });
    expect(eleven.estado.numeros.get("phnum_1")?.agent_id).toBe("agent_b");
    expect(falso.ligacoes?.eleven.agenteId).toBe("agent_b");
    expect(noNumero()).toBe(gemeo(bia.id));
    expect(chamadas).toHaveLength(0);
  });

  it("Atualizar: o PATCH do gêmeo que falha é falha, e o seguinte, que dá certo, leva a versão (2ª revisão do PR #78)", async () => {
    const { mundo, eleven, portas, ana } = await comLinha();
    const { VERSAO_AGENTE_TELEFONE } = await import("../telefone/tipos");
    const { VEZ_MS } = await import("../telefone/operacoes.server");
    // uma linha da v2.1: o gêmeo da Ana, que existe, numa versão anterior
    const gemeoDaAna = () => mundo.agentes.find((a) => a.id === ana.id)!;
    expect(gemeoDaAna().linhaIdExterno).toBeTruthy();
    gemeoDaAna().linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
    let fora = true;
    eleven.falhar("PATCH", "/v1/convai/agents/", () => (fora ? { status: 500 } : null), {
      vezes: 100,
    });
    const { fetch, chamadas } = rede({});
    const r = await atualizarAgentesLigacaoLogica(contexto(), { fetch, telefone: portas });
    // sem o WhatsApp ativo, só o telefone: a falha chega à tela, e não um sucesso
    expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
    expect(!r.ok && r.mensagem).toMatch(/atualizados? no telefone\. /);
    expect(gemeoDaAna().linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE - 1);
    expect(gemeoDaAna().linhaErroSincronia).toBeTruthy();
    expect(chamadas).toHaveLength(0);
    // com a ElevenLabs de volta e a vez da tentativa que falhou vencida, o Atualizar dá certo
    fora = false;
    mundo.agoraMs += VEZ_MS;
    const ok = await atualizarAgentesLigacaoLogica(contexto(), {
      fetch: rede({}).fetch,
      telefone: portas,
    });
    expect(ok).toEqual({ ok: true });
    expect(gemeoDaAna()).toMatchObject({
      linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
      linhaErroSincronia: null,
    });
  });

  it("Atualizar com o WhatsApp ativo: o WhatsApp em dia não esconde a falha do telefone (2ª revisão do PR #78)", async () => {
    const { mundo, eleven, portas, ana } = await comLinha();
    const { VERSAO_AGENTE_TELEFONE } = await import("../telefone/tipos");
    falso.ligacoes = ativas();
    // o gêmeo da Ana numa versão anterior (o Atualizar pula os gêmeos em dia, 3ª revisão)
    mundo.agentes.find((a) => a.id === ana.id)!.linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
    eleven.falhar("PATCH", "/v1/convai/agents/", { status: 500 }, { vezes: 10 });
    const { fetch, chamadas } = rede({
      [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 200, corpo: {} }],
      [`PATCH ${EL}/v1/convai/agents/agent_b`]: [{ status: 200, corpo: {} }],
    });
    const r = await atualizarAgentesLigacaoLogica(contexto(), { fetch, telefone: portas });
    expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
    expect(!r.ok && r.mensagem).toMatch(/atualizados? no telefone\. /);
    // os agentes do WhatsApp foram levados à versão do código
    expect(chamadas.map((c) => c.chave)).toEqual([
      `PATCH ${EL}/v1/convai/agents/agent_1`,
      `PATCH ${EL}/v1/convai/agents/agent_b`,
    ]);
    expect(falso.agentes.map((a) => a.versaoConfig)).toEqual([VERSAO_AGENTE, VERSAO_AGENTE]);
    expect(mundo.agentes.find((a) => a.id === ana.id)!.linhaErroSincronia).toBeTruthy();
    // o WhatsApp também falhando: os dois textos (o telefone, com a vez da tentativa anterior)
    const ambos = await atualizarAgentesLigacaoLogica(contexto(), {
      fetch: rede({
        [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 500 }],
        [`PATCH ${EL}/v1/convai/agents/agent_b`]: [{ status: 200, corpo: {} }],
      }).fetch,
      telefone: portas,
    });
    expect(!ambos.ok && ambos.mensagem).toMatch(
      /^Um agente não foi atualizado\. .+ no telefone\. /,
    );
  });

  it("Atualizar: a leitura da linha que falha antes do 1º PATCH é falha, e não um sucesso com os contadores zerados (3ª revisão do PR #78)", async () => {
    for (const comWhatsapp of [false, true]) {
      const { mundo, eleven, portas } = await comLinha();
      if (comWhatsapp) falso.ligacoes = ativas();
      const antes = eleven.pedidosDe("PATCH", "/v1/convai/agents/").length;
      mundo.falhas.add("lerLinha");
      const r = await atualizarAgentesLigacaoLogica(contexto(), {
        fetch: rede({
          [`PATCH ${EL}/v1/convai/agents/agent_1`]: [{ status: 200, corpo: {} }],
          [`PATCH ${EL}/v1/convai/agents/agent_b`]: [{ status: 200, corpo: {} }],
        }).fetch,
        telefone: portas,
      });
      expect(r).toMatchObject({ ok: false, erro: "erro_ao_ler" });
      expect(!r.ok && r.mensagem).toMatch(/^Não deu para atualizar os agentes no telefone agora\./);
      expect(eleven.pedidosDe("PATCH", "/v1/convai/agents/")).toHaveLength(antes);
      falso.ligacoes = null;
    }
  });

  it("Atualizar com quatro gêmeos e o PATCH lento: cada clique avança, sem refazer os que já estão em dia (3ª revisão do PR #78)", async () => {
    const { adicionarAgente } = await import("../telefone/__testes__/mundo");
    const { sincronizarGemeos } = await import("../telefone/gemeos.server");
    const { VERSAO_AGENTE_TELEFONE } = await import("../telefone/tipos");
    const { VEZ_MS } = await import("../telefone/operacoes.server");
    const { mundo, eleven, portas, ana, bia } = await comLinha();
    const carla = adicionarAgente(mundo, { nome: "Carla" });
    const duda = adicionarAgente(mundo, { nome: "Duda" });
    await sincronizarGemeos({ portas });
    const quatro = [ana, bia, carla, duda].map((a) => mundo.agentes.find((x) => x.id === a.id)!);
    for (const a of quatro) {
      expect(a.linhaIdExterno).toBeTruthy();
      // uma linha da v2.1: os quatro gêmeos numa versão anterior
      a.linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
    }
    // cada PATCH leva 28 s: na vez de 2 min, cabem três
    eleven.falhar(
      "PATCH",
      "/v1/convai/agents/",
      () => {
        mundo.agoraMs += 28_000;
        return null;
      },
      { vezes: 100 },
    );
    const patches = () =>
      eleven
        .pedidosDe("PATCH", "/v1/convai/agents/")
        .map((p) => decodeURIComponent(new URL(p.url).pathname.split("/").pop()!));
    let antes = patches().length;
    const r1 = await atualizarAgentesLigacaoLogica(contexto(), {
      fetch: rede({}).fetch,
      telefone: portas,
    });
    expect(r1).toMatchObject({ ok: false, erro: "provedor_fora" });
    const primeiro = patches().slice(antes);
    expect(primeiro).toHaveLength(3);
    const emDia = quatro.filter((a) => a.linhaVersaoConfig === VERSAO_AGENTE_TELEFONE);
    expect(emDia.map((a) => a.linhaIdExterno).sort()).toEqual([...primeiro].sort());
    // o segundo clique, depois da vez do primeiro: só o que faltou
    mundo.agoraMs += VEZ_MS;
    antes = patches().length;
    const r2 = await atualizarAgentesLigacaoLogica(contexto(), {
      fetch: rede({}).fetch,
      telefone: portas,
    });
    expect(r2).toEqual({ ok: true });
    const segundo = patches().slice(antes);
    expect(segundo).toHaveLength(1);
    expect(primeiro).not.toContain(segundo[0]);
    for (const a of quatro) {
      expect(a).toMatchObject({
        linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
        linhaErroSincronia: null,
      });
    }
  });

  it("Atualizar com quatro gêmeos atrasados e os três primeiros devolvendo 503 depois de 28 s: o quarto, saudável, é atendido no clique seguinte (5ª revisão do PR #78)", async () => {
    const { adicionarAgente } = await import("../telefone/__testes__/mundo");
    const { sincronizarGemeos } = await import("../telefone/gemeos.server");
    const { VERSAO_AGENTE_TELEFONE } = await import("../telefone/tipos");
    const { VEZ_MS } = await import("../telefone/operacoes.server");
    const { mundo, eleven, portas, ana, bia } = await comLinha();
    const carla = adicionarAgente(mundo, { nome: "Carla" });
    const duda = adicionarAgente(mundo, { nome: "Duda" });
    await sincronizarGemeos({ portas });
    const quatro = [ana, bia, carla, duda].map((a) => mundo.agentes.find((x) => x.id === a.id)!);
    for (const a of quatro) {
      expect(a.linhaIdExterno).toBeTruthy();
      // uma linha da v2.1: os quatro gêmeos numa versão anterior
      a.linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
    }
    const nome = new Map(quatro.map((a) => [a.linhaIdExterno!, a.nome]));
    // os três primeiros respondem 503 depois de 28 s, sempre; o da Duda responde na hora
    for (const a of quatro.slice(0, 3)) {
      eleven.falhar(
        "PATCH",
        `/v1/convai/agents/${a.linhaIdExterno}`,
        () => {
          mundo.agoraMs += 28_000;
          return { status: 503 };
        },
        { vezes: 100 },
      );
    }
    const clique = async () => {
      const antes = eleven.pedidosDe("PATCH", "/v1/convai/agents/").length;
      const r = await atualizarAgentesLigacaoLogica(contexto(), {
        fetch: rede({}).fetch,
        telefone: portas,
      });
      expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
      const feitos = eleven
        .pedidosDe("PATCH", "/v1/convai/agents/")
        .slice(antes)
        .map((p) => nome.get(decodeURIComponent(new URL(p.url).pathname.split("/").pop()!)));
      // a vez da tentativa que falhou vence sozinha: o clique seguinte, depois dela
      mundo.agoraMs += VEZ_MS;
      return feitos;
    };
    // 1º clique: na vez de 2 min, cabem os três que falham; a Duda fica sem tempo
    expect(await clique()).toEqual(["Ana", "Bia", "Carla"]);
    expect(quatro[3]).toMatchObject({ linhaVersaoConfig: VERSAO_AGENTE_TELEFONE - 1 });
    // 2º clique: quem ficou sem tempo vem primeiro, e quem falhou por último vai para o fim
    expect(await clique()).toEqual(["Duda", "Ana", "Bia", "Carla"]);
    expect(quatro[3]).toMatchObject({
      linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
      linhaErroSincronia: null,
    });
    // 3º clique: só os que ainda falham, do que falhou há mais tempo ao mais recente
    expect(await clique()).toEqual(["Ana", "Bia", "Carla"]);
    for (const a of quatro.slice(0, 3)) {
      expect(a.linhaErroSincronia).toBeTruthy();
      expect(a.linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE - 1);
    }
  });

  it("a voz nova com a leitura da linha falhando antes do PATCH: o gêmeo fica pendente, e o Atualizar seguinte manda a voz (4ª revisão do PR #78)", async () => {
    const { VERSAO_AGENTE_TELEFONE } = await import("../telefone/tipos");
    const { mundo, eleven, portas, ana } = await comLinha();
    const gemeoDaAna = () => mundo.agentes.find((a) => a.id === ana.id)!;
    const id = gemeoDaAna().linhaIdExterno!;
    expect(id).toBeTruthy();
    expect(gemeoDaAna()).toMatchObject({
      linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
      linhaErroSincronia: null,
    });
    const patchesDoGemeo = () =>
      eleven.pedidosDe("PATCH", "/v1/convai/agents/").filter((p) => p.url.endsWith(`/${id}`));
    const antes = patchesDoGemeo().length;
    // a voz nova é salva, e a leitura da linha falha uma vez, antes de qualquer PATCH
    mundo.voz = "voz-nova";
    mundo.ganchos["lerLinha"] = async () => {
      throw new Error("banco_fora");
    };
    expect(
      await sincronizarVozLigacaoLogica(contexto(), { fetch: rede({}).fetch, telefone: portas }),
    ).toEqual({ ok: true });
    expect(patchesDoGemeo()).toHaveLength(antes);
    // o gêmeo não fica "em dia" com a voz antiga
    expect(gemeoDaAna().linhaVersaoConfig).toBe(0);
    // o Atualizar seguinte manda a configuração com a voz nova
    const r = await atualizarAgentesLigacaoLogica(contexto(), {
      fetch: rede({}).fetch,
      telefone: portas,
    });
    expect(r).toEqual({ ok: true });
    expect(patchesDoGemeo()).toHaveLength(antes + 1);
    expect(JSON.stringify(patchesDoGemeo().at(-1)!.corpo)).toContain("voz-nova");
    expect(gemeoDaAna()).toMatchObject({
      linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
      linhaErroSincronia: null,
    });
  });

  it("a voz antiga lida por uma sincronia antes de a nova ser gravada, sem a 2ª requisição: o gêmeo aparece atrás, e o Atualizar manda a voz nova (6ª revisão do PR #78)", async () => {
    const { sincronizarGemeos } = await import("../telefone/gemeos.server");
    const { agentesNosCanaisLogica } = await import("./linha.server");
    const { CTX } = await import("../telefone/__testes__/mundo");
    const { VERSAO_AGENTE_TELEFONE } = await import("../telefone/tipos");
    const { mundo, eleven, portas, ana, bia } = await comLinha();
    const linhaDe = (id: string) => mundo.agentes.find((a) => a.id === id)!;
    const id = linhaDe(ana.id).linhaIdExterno!;
    const patchesDe = (gemeo: string) =>
      eleven.pedidosDe("PATCH", "/v1/convai/agents/").filter((p) => p.url.endsWith(`/${gemeo}`));
    const telefone = async (agenteId: string) => {
      const r = await agentesNosCanaisLogica(CTX, portas);
      if (!r.ok) throw new Error("esperava ok");
      return r.agentes.find((a) => a.agenteId === agenteId)!.telefone;
    };
    expect(await telefone(ana.id)).toBe("em_dia");
    const antes = mundo.voz!;
    // uma sincronia (de outra mudança) lê a voz da Ana; a voz nova é gravada logo depois dessa
    // leitura, e a aba fecha antes da 2ª requisição (a sincronia da voz nunca chega)
    const vozPadrao = portas.nina.vozPadrao.bind(portas.nina);
    let gravouANova = false;
    portas.nina.vozPadrao = async () => {
      const v = await vozPadrao();
      if (!gravouANova) {
        gravouANova = true;
        mundo.voz = "voz-nova";
      }
      return v;
    };
    expect(await sincronizarGemeos({ portas })).toMatchObject({ atualizados: 2, falhas: 0 });
    portas.nina.vozPadrao = vozPadrao;
    // o PATCH antigo saiu com a voz antiga, e as colunas do gêmeo dizem "em dia"
    const ultimo = JSON.stringify(patchesDe(id).at(-1)!.corpo);
    expect(ultimo).toContain(antes);
    expect(ultimo).not.toContain("voz-nova");
    expect(linhaDe(ana.id)).toMatchObject({
      linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
      linhaErroSincronia: null,
    });
    // sem a prova (o hash do que foi não é o da configuração de agora), a tela mostra atrás; a Bia,
    // que recebeu a voz nova, está em dia
    expect(await telefone(ana.id)).toBe("atras");
    expect(await telefone(bia.id)).toBe("em_dia");
    // o Atualizar manda a voz nova só para a Ana
    const daAna = patchesDe(id).length;
    const daBia = patchesDe(linhaDe(bia.id).linhaIdExterno!).length;
    expect(
      await atualizarAgentesLigacaoLogica(contexto(), { fetch: rede({}).fetch, telefone: portas }),
    ).toEqual({ ok: true });
    expect(patchesDe(id)).toHaveLength(daAna + 1);
    expect(JSON.stringify(patchesDe(id).at(-1)!.corpo)).toContain("voz-nova");
    expect(patchesDe(linhaDe(bia.id).linhaIdExterno!)).toHaveLength(daBia);
    expect(await telefone(ana.id)).toBe("em_dia");
  });

  it("a voz nova com o banco fora na leitura da linha e na gravação da pendência: sem nenhuma escrita depois da mudança, o gêmeo aparece atrás, e o Atualizar manda a voz (5ª e 6ª revisões do PR #78)", async () => {
    const { agentesNosCanaisLogica } = await import("./linha.server");
    const { CTX } = await import("../telefone/__testes__/mundo");
    const { VERSAO_AGENTE_TELEFONE } = await import("../telefone/tipos");
    const { mundo, eleven, portas, ana } = await comLinha();
    const linhaDaAna = () => mundo.agentes.find((a) => a.id === ana.id)!;
    const id = linhaDaAna().linhaIdExterno!;
    const patchesDoGemeo = () =>
      eleven.pedidosDe("PATCH", "/v1/convai/agents/").filter((p) => p.url.endsWith(`/${id}`));
    const telefone = async () => {
      const r = await agentesNosCanaisLogica(CTX, portas);
      if (!r.ok) throw new Error("esperava ok");
      return r.agentes.find((a) => a.agenteId === ana.id)!.telefone;
    };
    // a voz nova é salva, e a sincronia dela encontra o banco fora nas duas etapas
    mundo.voz = "voz-nova";
    mundo.falhas.add("lerLinha");
    mundo.falhas.add("gravarGemeo");
    const antes = patchesDoGemeo().length;
    expect(
      await sincronizarVozLigacaoLogica(contexto(), { fetch: rede({}).fetch, telefone: portas }),
    ).toEqual({ ok: true });
    mundo.falhas.delete("lerLinha");
    mundo.falhas.delete("gravarGemeo");
    expect(patchesDoGemeo()).toHaveLength(antes);
    // nada marcou a pendência: as colunas seguem como antes, e mesmo assim não há prova de em dia
    expect(linhaDaAna().linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE);
    expect(await telefone()).toBe("atras");
    expect(
      await atualizarAgentesLigacaoLogica(contexto(), { fetch: rede({}).fetch, telefone: portas }),
    ).toEqual({ ok: true });
    expect(patchesDoGemeo()).toHaveLength(antes + 1);
    expect(JSON.stringify(patchesDoGemeo().at(-1)!.corpo)).toContain("voz-nova");
    expect(await telefone()).toBe("em_dia");
  });

  it("Atualizar com o WhatsApp ativo: quatro gêmeos com erro de antes, os três primeiros com 503 depois de 28 s e o quarto recuperado; a sincronia do WhatsApp renova o atualizado_em na ordem da tela, e mesmo assim o quarto é atendido (6ª revisão do PR #78)", async () => {
    const { adicionarAgente } = await import("../telefone/__testes__/mundo");
    const { sincronizarGemeos } = await import("../telefone/gemeos.server");
    const { VERSAO_AGENTE_TELEFONE } = await import("../telefone/tipos");
    const { VEZ_MS } = await import("../telefone/operacoes.server");
    const { mundo, eleven, portas, ana, bia } = await comLinha();
    const carla = adicionarAgente(mundo, { nome: "Carla", idExterno: "agent_c" });
    const duda = adicionarAgente(mundo, { nome: "Duda", idExterno: "agent_d" });
    await sincronizarGemeos({ portas });
    // os quatro também no WhatsApp: a mesma linha de ligacao_agentes
    falso.ligacoes = ativas();
    falso.agentes = [
      ...falso.agentes,
      agente({ id: carla.id, idExterno: "agent_c" }),
      agente({ id: duda.id, idExterno: "agent_d" }),
    ];
    // o gatilho do banco: cada gravação do WhatsApp deixa o atualizado_em da linha mais novo que todos
    let seq = 0;
    falso.aoGravarSincronia = (id) => {
      const a = mundo.agentes.find((x) => x.id === id);
      if (!a) return;
      const ultimo = Math.max(
        mundo.agoraMs,
        ...mundo.agentes.map((x) => Date.parse(x.atualizadoEm)),
      );
      a.atualizadoEm = new Date(ultimo + 1).toISOString();
      seq += 1;
    };
    const quatro = [ana, bia, carla, duda].map((a) => mundo.agentes.find((x) => x.id === a.id)!);
    // o erro de uma tentativa de antes em cada um, as tentativas na ordem da tela
    for (const [i, a] of quatro.entries()) {
      expect(a.linhaIdExterno).toBeTruthy();
      a.linhaErroSincronia = "A ElevenLabs não respondeu.";
      (mundo.linha!.parametros.gemeos ??= {})[a.id] = {
        id: a.linhaIdExterno!,
        enviado: null,
        tentativaEm: new Date(mundo.agoraMs - 60_000 + i).toISOString(),
      };
    }
    // a sincronia do WhatsApp de antes (o clique anterior) deixou o atualizado_em na ordem da tela
    for (const a of quatro) falso.aoGravarSincronia(a.id);
    const nome = new Map(quatro.map((a) => [a.linhaIdExterno!, a.nome]));
    for (const a of quatro.slice(0, 3)) {
      eleven.falhar(
        "PATCH",
        `/v1/convai/agents/${a.linhaIdExterno}`,
        () => {
          mundo.agoraMs += 28_000;
          return { status: 503 };
        },
        { vezes: 100 },
      );
    }
    const whatsapp = () =>
      Object.fromEntries(
        ["agent_1", "agent_b", "agent_c", "agent_d"].map((x) => [
          `PATCH ${EL}/v1/convai/agents/${x}`,
          [{ status: 200, corpo: {} }],
        ]),
      );
    const clique = async () => {
      const antes = eleven.pedidosDe("PATCH", "/v1/convai/agents/").length;
      const r = await atualizarAgentesLigacaoLogica(contexto(), {
        fetch: rede(whatsapp()).fetch,
        telefone: portas,
      });
      expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
      const feitos = eleven
        .pedidosDe("PATCH", "/v1/convai/agents/")
        .slice(antes)
        .map((p) => nome.get(decodeURIComponent(new URL(p.url).pathname.split("/").pop()!)));
      mundo.agoraMs += VEZ_MS;
      return feitos;
    };
    expect(await clique()).toEqual(["Ana", "Bia", "Carla"]);
    // o atualizado_em renovado pelo WhatsApp não muda a ordem: quem o telefone não tentou vem antes
    expect(await clique()).toEqual(["Duda", "Ana", "Bia", "Carla"]);
    expect(quatro[3]).toMatchObject({
      linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
      linhaErroSincronia: null,
    });
    expect(await clique()).toEqual(["Ana", "Bia", "Carla"]);
    // os três cliques também levaram o WhatsApp dos quatro
    expect(seq).toBe(4 + 12);
  });

  it("o cenário do Sol na 8ª revisão: Ana, Bia e Carla devolvem 503 depois de 26,5 s, sobram 40,5 s para a Duda, recuperada, e a gravação da tentativa leva 600 ms; a Duda recebe o PATCH no 1º clique (8ª revisão do PR #78)", async () => {
    const { adicionarAgente } = await import("../telefone/__testes__/mundo");
    const { sincronizarGemeos } = await import("../telefone/gemeos.server");
    const { VERSAO_AGENTE_TELEFONE } = await import("../telefone/tipos");
    const { VEZ_MS } = await import("../telefone/operacoes.server");
    const { mundo, eleven, portas, ana, bia } = await comLinha();
    const carla = adicionarAgente(mundo, { nome: "Carla" });
    const duda = adicionarAgente(mundo, { nome: "Duda" });
    await sincronizarGemeos({ portas });
    const quatro = [ana, bia, carla, duda].map((a) => mundo.agentes.find((x) => x.id === a.id)!);
    // o erro de uma tentativa de antes em cada um, as tentativas na ordem da tela
    for (const [i, a] of quatro.entries()) {
      a.linhaErroSincronia = "A ElevenLabs não respondeu.";
      (mundo.linha!.parametros.gemeos ??= {})[a.id] = {
        id: a.linhaIdExterno!,
        enviado: null,
        tentativaEm: new Date(mundo.agoraMs - 60_000 + i).toISOString(),
      };
    }
    // cada gravação da marca do envio leva 600 ms
    const gravar = portas.banco.gravarLinha.bind(portas.banco);
    portas.banco.gravarLinha = async (id, g, se, extras) => {
      const antes = mundo.linha?.parametros.gemeos ?? {};
      const ok = await gravar(id, g, se, extras);
      const tentativa = Object.entries(g.gemeos ?? {}).some(
        ([k, e]) => e.enviado === null && !!e.envio && antes[k]?.envio !== e.envio,
      );
      if (ok && tentativa) mundo.agoraMs += 600;
      return ok;
    };
    // Ana, Bia e Carla: 503 depois de 25,9 s de PATCH (26,5 s por tentativa, com a gravação)
    for (const a of quatro.slice(0, 3)) {
      eleven.falhar(
        "PATCH",
        `/v1/convai/agents/${a.linhaIdExterno}`,
        () => {
          mundo.agoraMs += 25_900;
          return { status: 503 };
        },
        { vezes: 100 },
      );
    }
    const nome = new Map(quatro.map((a) => [a.linhaIdExterno!, a.nome]));
    const sobrouParaDuda: number[] = [];
    const clique = async () => {
      const antes = eleven.pedidosDe("PATCH", "/v1/convai/agents/").length;
      const inicio = mundo.agoraMs;
      const r = await atualizarAgentesLigacaoLogica(contexto(), {
        fetch: rede({}).fetch,
        telefone: portas,
      });
      expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
      sobrouParaDuda.push(Math.round((inicio + VEZ_MS - mundo.agoraMs) / 100) / 10);
      const feitos = eleven
        .pedidosDe("PATCH", "/v1/convai/agents/")
        .slice(antes)
        .map((p) => nome.get(decodeURIComponent(new URL(p.url).pathname.split("/").pop()!)));
      mundo.agoraMs += VEZ_MS;
      return feitos;
    };
    expect(await clique()).toEqual(["Ana", "Bia", "Carla", "Duda"]);
    expect(quatro[3]).toMatchObject({
      linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
      linhaErroSincronia: null,
    });
    // os 40,5 s que sobraram para a Duda, menos a gravação dela (0,6 s)
    expect(sobrouParaDuda[0]).toBe(39.9);
    expect(await clique()).toEqual(["Ana", "Bia", "Carla"]);
    expect(await clique()).toEqual(["Ana", "Bia", "Carla"]);
  });

  it("o número que não confirma: a troca fica no banco, atendePendente ligado e o aviso", async () => {
    const { mundo, eleven, portas, ana, bia } = await comLinha();
    eleven.falhar("PATCH", "/v1/convai/phone-numbers/", { status: 503 });
    const { fetch } = rede({});
    const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
    expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
    expect(!r.ok && r.mensagem).toContain("Use Tentar de novo no cartão da linha");
    expect(mundo.agentes.find((a) => a.atende)?.id).toBe(bia.id);
    expect(mundo.linha!.parametros.atendePendente).toBe(true);
    expect(falso.agentes.find((a) => a.atende)?.id).toBe(ana.id);
  });

  it("Apagar: solta os dois canais e apaga o agente da Meta e o gêmeo", async () => {
    const { mundo, eleven, portas, bia, gemeo } = await comLinha();
    // Bia ganha o gêmeo (atende e volta para Ana)
    const { fetch: f1 } = rede({});
    expect(
      await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch: f1, telefone: portas }),
    ).toMatchObject({ ok: true });
    const anaId = mundo.agentes.find((a) => a.id !== bia.id)!.id;
    expect(
      await atenderAgenteLigacaoLogica(contexto(), anaId, { fetch: f1, telefone: portas }),
    ).toMatchObject({ ok: true });
    const g = gemeo(bia.id)!;
    expect(eleven.estado.agentes.has(g)).toBe(true);
    const { fetch, chamadas } = rede({
      [`DELETE ${EL}/v1/convai/agents/agent_b`]: [{ status: 200, corpo: {} }],
    });
    expect(
      await apagarAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas }),
    ).toEqual({
      ok: true,
      id: bia.id,
    });
    expect(chamadas.map((c) => c.chave)).toEqual([`DELETE ${EL}/v1/convai/agents/agent_b`]);
    expect(eleven.estado.agentes.has(g)).toBe(false);
    expect(falso.agentes.some((a) => a.id === bia.id)).toBe(false);
  });

  it("Apagar: o gêmeo que fica lá volta para a coluna dele, e a linha do agente não sai", async () => {
    const { mundo, eleven, portas, bia, gemeo } = await comLinha();
    const { fetch: f1 } = rede({});
    expect(
      await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch: f1, telefone: portas }),
    ).toMatchObject({ ok: true });
    const anaId = mundo.agentes.find((a) => a.id !== bia.id)!.id;
    expect(
      await atenderAgenteLigacaoLogica(contexto(), anaId, { fetch: f1, telefone: portas }),
    ).toMatchObject({ ok: true });
    const g = gemeo(bia.id)!;
    eleven.falhar("DELETE", "/v1/convai/agents/", { status: 500 });
    const { fetch } = rede({
      [`DELETE ${EL}/v1/convai/agents/agent_b`]: [{ status: 200, corpo: {} }],
    });
    const r = await apagarAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
    expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
    expect(gemeo(bia.id)).toBe(g);
    expect(falso.agentes.some((a) => a.id === bia.id)).toBe(true);
  });

  it("P2-6: Apagar com a troca ainda pendente (o número ainda no gêmeo dele) é recusado", async () => {
    const { mundo, eleven, portas, bia, gemeo, noNumero } = await comLinha();
    const { fetch: f1 } = rede({});
    expect(
      await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch: f1, telefone: portas }),
    ).toMatchObject({ ok: true });
    // a volta para Ana gravou no banco, mas o PATCH do número não confirmou
    const anaId = mundo.agentes.find((a) => a.id !== bia.id)!.id;
    eleven.falhar("PATCH", "/v1/convai/phone-numbers/", { status: 503 });
    expect(
      await atenderAgenteLigacaoLogica(contexto(), anaId, { fetch: f1, telefone: portas }),
    ).toMatchObject({ ok: false });
    expect(mundo.agentes.find((a) => a.atende)?.id).toBe(anaId);
    const g = gemeo(bia.id)!;
    expect(noNumero()).toBe(g);
    const { fetch, chamadas } = rede({});
    const r = await apagarAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
    expect(r).toMatchObject({ ok: false, erro: "agente_que_atende" });
    expect(chamadas).toHaveLength(0);
    expect(eleven.estado.agentes.has(g)).toBe(true);
    expect(gemeo(bia.id)).toBe(g);
    expect(mundo.agentes.some((a) => a.id === bia.id)).toBe(true);
  });

  it("P2-6: Apagar contra uma sincronia que recria o gêmeo no meio: a linha do agente fica", async () => {
    const { mundo, eleven, portas, bia, gemeo } = await comLinha();
    const { fetch: f1 } = rede({});
    expect(
      await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch: f1, telefone: portas }),
    ).toMatchObject({ ok: true });
    const anaId = mundo.agentes.find((a) => a.id !== bia.id)!.id;
    expect(
      await atenderAgenteLigacaoLogica(contexto(), anaId, { fetch: f1, telefone: portas }),
    ).toMatchObject({ ok: true });
    // logo antes da instrução final, uma sincronia grava um gêmeo novo para Bia
    mundo.ganchos["apagarAgenteSemCanais"] = async () => {
      mundo.agentes.find((a) => a.id === bia.id)!.linhaIdExterno = "agent_recriado";
    };
    const { fetch } = rede({
      [`DELETE ${EL}/v1/convai/agents/agent_b`]: [{ status: 200, corpo: {} }],
    });
    const r = await apagarAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
    expect(r.ok).toBe(false);
    expect(gemeo(bia.id)).toBe("agent_recriado");
    expect(mundo.agentes.some((a) => a.id === bia.id)).toBe(true);
    expect(falso.agentes.some((a) => a.id === bia.id)).toBe(true);
    expect(eleven.estado.agentes.size).toBeGreaterThan(0);
  });

  it("Salvar com a linha: o gêmeo do agente recebe o PATCH; o que falta nasce (seção 9.9)", async () => {
    const { mundo, eleven, portas, ana, bia, gemeo } = await comLinha();
    const { fetch, chamadas } = rede({});
    const r = await salvarAgenteLigacaoLogica(
      contexto(),
      ana.id,
      { ...CAMPOS, nome: "Ana Nova" },
      { fetch, telefone: portas },
    );
    expect(r).toEqual({ ok: true, id: ana.id });
    expect(chamadas).toHaveLength(0);
    const patchDoGemeo = eleven.pedidos.find(
      (p) => p.metodo === "PATCH" && p.url.endsWith(`/v1/convai/agents/${gemeo(ana.id)}`),
    );
    expect(patchDoGemeo).toBeTruthy();
    // o Contexto mudou: todos acompanham, e Caio, que chegou sem gêmeo, ganha o dele
    const { adicionarAgente } = await import("../telefone/__testes__/mundo");
    const caio = adicionarAgente(mundo, { nome: "Caio" });
    expect(gemeo(bia.id)).toBeTruthy();
    expect(gemeo(caio.id)).toBeNull();
    expect(await sincronizarContextoLigacaoLogica(contexto(), { fetch, telefone: portas })).toEqual(
      { ok: true },
    );
    expect(gemeo(caio.id)).toBeTruthy();
    expect(mundo.linha!.parametros.reconciliando).toBeNull();
  });

  it("P3-36: a reconciliação na resposta do Atender: confirmada, ou pendente (a vez ocupada, sem tempo, um canal desconhecido)", async () => {
    const { mundo, eleven, portas, ana, bia } = await comLinha();
    const { fetch } = rede({});
    const atender = (id: string) =>
      atenderAgenteLigacaoLogica(contexto(), id, { fetch, telefone: portas });
    // confirmada: os canais aplicáveis confirmados
    expect(await atender(bia.id)).toMatchObject({ ok: true, reconciliacao: "confirmada" });
    // pendente: a vez de outra reconciliação ocupada (a escolha fica gravada)
    const g = mundo.linha!.parametros;
    mundo.linha!.parametros = {
      ...g,
      reconciliando: { dono: "outro", ate: new Date(mundo.agoraMs + 60_000).toISOString() },
    };
    const ocupada = await atender(ana.id);
    expect(ocupada).toEqual({ ok: true, id: ana.id, reconciliacao: "pendente" });
    expect(mundo.agentes.find((a) => a.atende)?.id).toBe(ana.id);
    mundo.linha!.parametros = { ...mundo.linha!.parametros, reconciliando: null };
    // pendente: o GET e o PATCH do número que não respondem (o canal desconhecido, incerto)
    eleven.falhar("GET", "/phone-numbers/", { status: 503 }, { vezes: 10 });
    eleven.falhar("PATCH", "/phone-numbers/", "rede", { vezes: 10 });
    // AI5: o pedido que falhou é falha, sem `reconciliacao` (ela só vem num sucesso)
    const incerto = await atender(bia.id);
    expect(incerto).toMatchObject({ ok: false });
    expect(incerto).not.toHaveProperty("reconciliacao");
    expect(mundo.agentes.find((a) => a.atende)?.id).toBe(bia.id);
  });

  it("P3-36: sem tempo para o PATCH, a escolha fica gravada e a reconciliação, pendente", async () => {
    const { mundo, portas, bia } = await comLinha();
    const { fetch } = rede({});
    // a vez nasce já curta: o prazo da vez que resta não cabe o PATCH
    const { VEZ_MS } = await import("../telefone/operacoes.server");
    mundo.ganchos["gravarLinha"] = () => {
      mundo.agoraMs += VEZ_MS - 1_000;
    };
    const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
    expect(r).toMatchObject({ ok: true, reconciliacao: "pendente" });
    expect(mundo.agentes.find((a) => a.atende)?.id).toBe(bia.id);
  });

  describe("AI5: o Atender só fala em sucesso com a escolha pedida gravada", () => {
    /** A revisão da linha que muda sem trocar a escolha (uma reabertura, a vez). */
    const soRevisao = (mundo: Awaited<ReturnType<typeof comLinha>>["mundo"]) => {
      const g = mundo.linha!.parametros;
      mundo.linha!.parametros = {
        ...g,
        atualizadaEm: new Date(Date.parse(g.atualizadaEm) + 1).toISOString(),
      };
    };

    it("o conflito só de revisão regrava a escolha (até 2 vezes) e confirma", async () => {
      const { mundo, portas, bia, noNumero, gemeo } = await comLinha();
      const { fetch } = rede({});
      let conflitos = 0;
      const armar = () => {
        mundo.ganchos["atender"] = () => {
          conflitos += 1;
          soRevisao(mundo);
          if (conflitos < 2) armar();
        };
      };
      armar();
      const antes = mundo.chamadas.filter((x) => x === "atender").length;
      const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
      expect(r).toMatchObject({ ok: true, id: bia.id, reconciliacao: "confirmada" });
      expect(mundo.chamadas.filter((x) => x === "atender").length - antes).toBe(3);
      expect(mundo.agentes.find((a) => a.atende)?.id).toBe(bia.id);
      expect(noNumero()).toBe(gemeo(bia.id));
    });

    it("três conflitos só de revisão: falha, sem `reconciliacao` e sem anunciar a escolha; a reconciliação confirma a de antes", async () => {
      const { mundo, portas, ana, bia, noNumero, gemeo } = await comLinha();
      const { fetch } = rede({});
      const armar = () => {
        mundo.ganchos["atender"] = () => {
          soRevisao(mundo);
          armar();
        };
      };
      armar();
      const antes = mundo.chamadas.filter((x) => x === "atender").length;
      const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
      delete mundo.ganchos["atender"];
      // a gravação e no máximo 2 regravações
      expect(mundo.chamadas.filter((x) => x === "atender").length - antes).toBe(3);
      expect(r).toMatchObject({ ok: false, erro: "erro_ao_gravar" });
      expect(r).not.toHaveProperty("reconciliacao");
      expect(mundo.agentes.find((a) => a.atende)?.id).toBe(ana.id);
      expect(noNumero()).toBe(gemeo(ana.id));
    });

    it("a escolha já gravada por outro Atender igual conta como gravada", async () => {
      const { mundo, portas, bia } = await comLinha();
      const { fetch } = rede({});
      mundo.ganchos["atender"] = async () => {
        expect(await mundo.banco.atender(bia.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
      };
      const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
      expect(r).toMatchObject({ ok: true, id: bia.id, reconciliacao: "confirmada" });
    });

    it("outro Atender com outra escolha no meio: escolha_mudou, sem sucesso, e a outra fica", async () => {
      const { adicionarAgente } = await import("../telefone/__testes__/mundo");
      const { mundo, portas, bia } = await comLinha();
      const caio = adicionarAgente(mundo, { nome: "Caio" });
      const { fetch } = rede({});
      mundo.ganchos["atender"] = async () => {
        expect(await mundo.banco.atender(caio.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
      };
      const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
      expect(r).toEqual({
        ok: false,
        erro: "escolha_mudou",
        mensagem: "Outra pessoa escolheu outro agente agora há pouco. Confira e escolha de novo.",
      });
      expect(mundo.agentes.find((a) => a.atende)?.id).toBe(caio.id);
    });

    it("P2-23: Z grava Caio na primeira leitura de quem atende, depois da revisão: Caio fica, sem sucesso nem PATCH para Bia", async () => {
      const { adicionarAgente } = await import("../telefone/__testes__/mundo");
      const { mundo, eleven, portas, ana, bia, noNumero, gemeo } = await comLinha();
      const caio = adicionarAgente(mundo, { nome: "Caio" });
      const { fetch } = rede({});
      const antes = mundo.chamadas.length;
      const pedidos = eleven.pedidos.length;
      mundo.ganchos["listarAgentes"] = async () => {
        expect(await mundo.banco.atender(caio.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
      };
      const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
      // o gancho rodou na primeira leitura de quem atende, depois da leitura da revisão
      const depois = mundo.chamadas.slice(antes);
      expect(depois.indexOf("lerLinha")).toBeLessThan(depois.indexOf("listarAgentes"));
      expect(mundo.ganchos["listarAgentes"]).toBeUndefined();
      expect(r).toMatchObject({ ok: false, erro: "escolha_mudou" });
      expect(r).not.toHaveProperty("reconciliacao");
      // o banco e o número no dublê: Caio escolhido, o número ainda no gêmeo de Ana, nenhum PATCH
      expect(mundo.agentes.find((a) => a.atende)?.id).toBe(caio.id);
      expect(mundo.chamadas.slice(antes).filter((x) => x === "atender")).toEqual(["atender"]);
      expect(noNumero()).toBe(gemeo(ana.id));
      expect(
        eleven.pedidos.slice(pedidos).filter((p) => p.metodo === "PATCH" || p.metodo === "POST"),
      ).toEqual([]);
    });

    it("P2-23: o par ambíguo com a escolha pedida já gravada conta como gravada, sem regravar", async () => {
      const { mundo, portas, bia } = await comLinha();
      const { fetch } = rede({});
      const antes = mundo.chamadas.length;
      mundo.ganchos["listarAgentes"] = async () => {
        expect(await mundo.banco.atender(bia.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
      };
      const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
      expect(r).toMatchObject({ ok: true, id: bia.id, reconciliacao: "confirmada" });
      // só a gravação do outro Atender (a do gancho); esta não regravou
      expect(mundo.chamadas.slice(antes).filter((x) => x === "atender")).toEqual(["atender"]);
    });

    it("AJ3: a releitura lê a revisão antes de quem atende; Z gravado entre as duas barra a regravação", async () => {
      const { adicionarAgente } = await import("../telefone/__testes__/mundo");
      const { mundo, portas, bia } = await comLinha();
      const caio = adicionarAgente(mundo, { nome: "Caio" });
      const { fetch } = rede({});
      // o 1º Atender perde só pela revisão; Z (Caio) entra logo antes da releitura da linha. Com
      // quem atende lido antes da revisão, a regravação passaria com a revisão de Z e o apagaria
      mundo.ganchos["atender"] = () => {
        soRevisao(mundo);
        mundo.ganchos["lerLinha"] = async () => {
          expect(await mundo.banco.atender(caio.id, mundo.linha!.parametros.atualizadaEm)).toBe(
            "ok",
          );
        };
      };
      const antes = mundo.chamadas.length;
      const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
      expect(r).toMatchObject({ ok: false, erro: "escolha_mudou" });
      expect(mundo.agentes.find((a) => a.atende)?.id).toBe(caio.id);
      const depois = mundo.chamadas.slice(antes);
      const conflito = depois.indexOf("atender");
      expect(depois.indexOf("lerLinha", conflito)).toBeLessThan(
        depois.indexOf("listarAgentes", conflito),
      );
    });

    it("a reconciliação que confirma outra escolha (Y entrou depois de gravar X) nunca anuncia X: pendente", async () => {
      const { mundo, eleven, portas, ana, bia, noNumero, gemeo } = await comLinha();
      const { fetch } = rede({});
      // X (Bia) gravada; durante o GET do número na reconciliação, Y (Ana) volta a ser escolhida
      let uma = false;
      eleven.falhar("GET", "/phone-numbers/", () => {
        if (!uma) void mundo.banco.atender(ana.id, mundo.linha!.parametros.atualizadaEm);
        uma = true;
        return null;
      });
      const r = await atenderAgenteLigacaoLogica(contexto(), bia.id, { fetch, telefone: portas });
      expect(r).toMatchObject({ ok: true, id: bia.id, reconciliacao: "pendente" });
      expect(mundo.agentes.find((a) => a.atende)?.id).toBe(ana.id);
      expect(noNumero()).toBe(gemeo(ana.id));
      expect(mundo.linha!.parametros.confirmado!.agentes).toHaveProperty(ana.id);
    });
  });

  it("regressão: com as portas e sem linha, o Atender de hoje, com a reconciliação que não se aplica (P3-36)", async () => {
    const { cenario } = await import("../telefone/__testes__/mundo");
    const { mundo, portas } = cenario();
    falso.agentes = [agente({ id: "ag_a", atende: true }), agente({ id: "ag_b" })];
    const { fetch, chamadas } = rede({});
    expect(
      await atenderAgenteLigacaoLogica(contexto(), "ag_b", { fetch, telefone: portas }),
    ).toEqual({ ok: true, id: "ag_b", reconciliacao: "nao_precisa" });
    expect(falso.agentes.map((a) => [a.id, a.atende])).toEqual([
      ["ag_a", false],
      ["ag_b", true],
    ]);
    expect(chamadas).toHaveLength(0);
    expect(mundo.chamadas.filter((c) => !c.startsWith("lerLinha"))).toEqual([]);
  });

  it("P3-36: sem as portas da telefonia (a produção sem o adaptador), todo sucesso do Atender diz que não precisa; a falha nunca traz o campo", async () => {
    falso.agentes = [
      agente({ id: "ag_a", atende: true }),
      agente({ id: "ag_b" }),
      agente({ id: "ag_c", uso: "ligar" }),
    ];
    const { fetch } = rede({});
    // a troca, e o mesmo pedido repetido (já atende: nada a fazer)
    for (let i = 0; i < 2; i += 1) {
      expect(await atenderAgenteLigacaoLogica(contexto(), "ag_b", { fetch })).toEqual({
        ok: true,
        id: "ag_b",
        reconciliacao: "nao_precisa",
      });
    }
    // as falhas: o agente Ativo e o que não existe
    for (const id of ["ag_c", "ag_x"]) {
      const r = await atenderAgenteLigacaoLogica(contexto(), id, { fetch });
      expect(r.ok).toBe(false);
      expect(r).not.toHaveProperty("reconciliacao");
    }
  });
});

describe("AE1: o espelho do tronco preso ao tronco que a reconciliação leu", () => {
  it("só grava se o tronco das ligações ainda é o lido; sem o tronco, como hoje", async () => {
    const { espelharAgenteDoTronco } = await import("./tronco-meta.server");
    falso.ligacoes = ativas();
    // a ativação trocou o tronco depois do GET: nada a gravar, e o false diz que não espelhou
    expect(await espelharAgenteDoTronco(CONEXAO, null, "agent_b", "phnum_antigo")).toBe(false);
    expect(falso.ligacoes.eleven.agenteId).toBe("agent_1");
    expect(await espelharAgenteDoTronco(CONEXAO, null, "agent_b", "phnum_1")).toBe(true);
    expect(falso.ligacoes.eleven.agenteId).toBe("agent_b");
    // o Atender de hoje (sem o tronco) não muda
    expect(await espelharAgenteDoTronco(CONEXAO, null, "agent_c")).toBe(true);
    expect(falso.ligacoes.eleven.agenteId).toBe("agent_c");
  });
});
