// AG5 (spec, seção 12): a pausa de ensaio NINA_ENSAIO_PAUSA pelas entradas do
// código, com as pegadas DE VERDADE de banco.server.ts (só o supabaseAdmin é falso): a passada do
// worker (a mesma do cron do site), com o caminho com retornos e o recuo para a pegar_rodadas, e a
// passada curta do site (só os envios). A pegada pausada devolve vazio sem chamar a RPC. Os outros
// acessos ao banco, as conexões, os gateways e a IA são falsos, como em ciclo-telefone.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AdaptadorGateway, ConexaoServidor } from "./tipos";

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  versaoEmUsoTemDocumentos: vi.fn(),
  falharRodada: vi.fn(),
  concluirEnvio: vi.fn(),
  falharEnvio: vi.fn(),
  destinoDoContato: vi.fn(),
  carregarConexao: vi.fn(),
  responderRodada: vi.fn(),
  enviar: vi.fn(),
}));

// as três pegadas são as de verdade; o resto de banco.server, falso
vi.mock("./banco.server", async (original) => ({
  ...(await original<typeof import("./banco.server")>()),
  eventosPendentes: vi.fn(async () => []),
  pegarMidias: vi.fn(async () => []),
  ninaAtende: vi.fn(async () => true),
  versaoEmUsoTemDocumentos: m.versaoEmUsoTemDocumentos,
  falharRodada: m.falharRodada,
  concluirRodadaVazia: vi.fn(),
  concluirEnvio: m.concluirEnvio,
  falharEnvio: m.falharEnvio,
  destinoDoContato: m.destinoDoContato,
  registrarSaidaCelular: vi.fn(),
  atualizarStatus: vi.fn(),
  atualizarStatusConexao: vi.fn(),
  gravarEvento: vi.fn(),
  idExternoDaMensagem: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: m.rpc } }));
vi.mock("./conexoes.server", () => ({ carregarConexao: m.carregarConexao, conexaoAtiva: vi.fn() }));
vi.mock("@/features/mensageria/ia/responder.server", () => ({
  responderRodada: m.responderRodada,
}));
vi.mock("@/features/mensageria/ia/transcrever.server", () => ({ transcrever: vi.fn() }));
vi.mock("./espera", () => ({ dormir: async () => {} }));
const adaptador: AdaptadorGateway = {
  gateway: "zapi",
  validarWebhook: async () => true,
  traduzir: () => {
    throw new Error("nao");
  },
  baixarMidia: async () => {
    throw new Error("nao");
  },
  enviar: (...a) => m.enviar(...a),
  marcarLidaEDigitando: async () => {},
  montarConexao: () => {
    throw new Error("nao");
  },
};
vi.mock("../gateways", () => ({ adaptadorDe: () => adaptador }));

const { rodarCiclo } = await import("./ciclo.server");
const banco = await import("./banco.server");

const CONEXAO = "11111111-1111-4111-8111-111111111111";
const CONVERSA = "22222222-2222-4222-8222-222222222222";
const conexao: ConexaoServidor = {
  id: CONEXAO,
  gateway: "zapi",
  id_externo: "inst",
  parametros: {},
  segredos: {},
  oficial: false,
};
const RODADA = { id: "rod-x", conversa_id: CONVERSA, tentativa: 1 };
const SAIDA = {
  id: "33333333-3333-4333-8333-000000000001",
  conversa_id: CONVERSA,
  conexao_id: CONEXAO,
  rodada_id: null,
  tipo: "texto",
  texto: "Oi!",
  tentativas: 0,
  reenvios: 0,
  midia_ref_externa: null,
  midia_caminho: null,
  midia_mime: null,
  midia_nome: null,
};

/** O que cada RPC devolve, uma resposta por chamada (depois, vazio). */
let filas: Record<string, { data?: unknown; error?: unknown }[]> = {};
const chamadas = (rpc: string) => m.rpc.mock.calls.filter((c) => c[0] === rpc).length;
const pegadasDeRodada = () => chamadas("pegar_rodadas") + chamadas("pegar_rodadas_com_retornos");

/** Uma rodada e uma saída esperando, de qualquer conversa. */
function encherFilas() {
  filas = {
    pegar_rodadas_com_retornos: [{ data: [RODADA] }],
    pegar_envios: [{ data: [SAIDA] }],
  };
}
/** A passada do worker (e do cron do site, o mesmo laço). */
const passada = () =>
  rodarCiclo({ eventos: false, midias: false, orcamentoMs: 45_000, telefone: null });
/** A passada curta do site (pedirEnvioLogica): só os envios. */
const curta = () => rodarCiclo({ somenteEnvios: true, orcamentoMs: 12_000, telefone: null });

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  filas = {};
  m.rpc.mockImplementation(async (nome: string) => {
    const r = filas[nome]?.shift();
    return { data: r?.data ?? [], error: r?.error ?? null };
  });
  m.versaoEmUsoTemDocumentos.mockResolvedValue(false);
  m.carregarConexao.mockResolvedValue(conexao);
  m.destinoDoContato.mockResolvedValue([{ tipo: "telefone", valor: "5511988887777" }]);
  m.responderRodada.mockResolvedValue(undefined);
  m.enviar.mockResolvedValue({ id_externo: "W1", id_gateway: "G1" });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("AG5: a pausa de ensaio nas entradas, com as pegadas de verdade", () => {
  it("sem o segredo, vazio ou só vírgulas e espaços: as pegadas de sempre, nas duas etapas", async () => {
    for (const valor of [undefined, "", " , ,"]) {
      m.rpc.mockClear();
      if (valor === undefined) delete process.env["NINA_ENSAIO_PAUSA"];
      else vi.stubEnv("NINA_ENSAIO_PAUSA", valor);
      encherFilas();
      const r = await passada();
      expect([valor, r.rodadas.respondidas, r.envios.enviados]).toEqual([valor, 1, 1]);
      expect(chamadas("pegar_rodadas_com_retornos")).toBeGreaterThan(0);
      expect(chamadas("pegar_envios")).toBeGreaterThan(0);
    }
  });

  it("envios: nenhuma entrada chama a pegar_envios (o worker e a passada curta do site); as rodadas seguem", async () => {
    vi.stubEnv("NINA_ENSAIO_PAUSA", "envios");
    encherFilas();
    const r = await passada();
    expect(r.rodadas.respondidas).toBe(1);
    expect(chamadas("pegar_envios")).toBe(0);
    expect(m.enviar).not.toHaveBeenCalled();
    await curta();
    expect(chamadas("pegar_envios")).toBe(0);
    // o valor é lido a cada pegada: sem o segredo, a saída que esperou sai
    vi.stubEnv("NINA_ENSAIO_PAUSA", "");
    const depois = await curta();
    expect(depois.envios.enviados).toBe(1);
    expect(chamadas("pegar_envios")).toBeGreaterThan(0);
  });

  it("envios,rodadas: nenhuma das três RPCs, nem o recuo para a pegar_rodadas", async () => {
    // sem a pausa, a pegada com os retornos que falha recua para a pegar_rodadas
    filas = { pegar_rodadas_com_retornos: [{ error: { code: "XX000" } }] };
    await passada();
    expect(chamadas("pegar_rodadas")).toBeGreaterThan(0);
    m.rpc.mockClear();
    filas = {
      pegar_rodadas_com_retornos: [{ error: { code: "XX000" } }],
      pegar_envios: [{ data: [SAIDA] }],
    };
    vi.stubEnv("NINA_ENSAIO_PAUSA", " Envios , RODADAS ");
    const r = await passada();
    await curta();
    expect(m.rpc).not.toHaveBeenCalled();
    expect(m.responderRodada).not.toHaveBeenCalled();
    expect(m.enviar).not.toHaveBeenCalled();
    expect(r.erros.rodadas).toEqual([]);
  });

  it("rodadas sem envios: só as rodadas param", async () => {
    vi.stubEnv("NINA_ENSAIO_PAUSA", "rodadas");
    encherFilas();
    const r = await passada();
    expect(pegadasDeRodada()).toBe(0);
    expect(m.responderRodada).not.toHaveBeenCalled();
    expect(r.envios.enviados).toBe(1);
  });

  it("um item desconhecido pausa as duas etapas e avisa no log sem o valor", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const valor of ["envios,tudo-x9", "todas", "*", "envio"]) {
      m.rpc.mockClear();
      aviso.mockClear();
      vi.stubEnv("NINA_ENSAIO_PAUSA", valor);
      encherFilas();
      await passada();
      await curta();
      expect([valor, m.rpc.mock.calls.length]).toEqual([valor, 0]);
      expect(aviso).toHaveBeenCalledWith("nina_ensaio_pausa", "item_desconhecido");
      expect(JSON.stringify(aviso.mock.calls)).not.toContain(valor);
    }
  });

  it("as três pegadas, chamadas direto: a etapa pausada devolve vazio sem a RPC; a outra etapa chama", async () => {
    filas = {
      pegar_rodadas: [{ data: [RODADA] }],
      pegar_rodadas_com_retornos: [{ data: [RODADA] }],
      pegar_envios: [{ data: [SAIDA] }],
    };
    vi.stubEnv("NINA_ENSAIO_PAUSA", "rodadas");
    expect(await banco.pegarRodadas(5)).toEqual([]);
    expect(await banco.pegarRodadasComRetornos(5, 1)).toEqual([]);
    expect(m.rpc).not.toHaveBeenCalled();
    expect(await banco.pegarEnvios(5)).toEqual([SAIDA]);
    vi.stubEnv("NINA_ENSAIO_PAUSA", "envios");
    expect(await banco.pegarEnvios(5)).toEqual([]);
    expect(await banco.pegarRodadas(5)).toEqual([RODADA]);
    expect(await banco.pegarRodadasComRetornos(5, 1)).toEqual([RODADA]);
    expect(m.rpc.mock.calls.map((c) => c[0])).toEqual([
      "pegar_envios",
      "pegar_rodadas",
      "pegar_rodadas_com_retornos",
    ]);
  });
});
