// A guarda do destino preso no envio (spec, seção 9.5; W9 restrito pela Y1, Y2 e
// Y8): em toda tentativa de toda saída com rodada_id, antes de resolver a conexão, só lê o que a
// rodada pós-telefone pura prendeu. O banco de hoje, os gateways e a IA são falsos, como em
// ciclo.test.ts; o banco novo da telefonia é o mundo de telefone/__testes__/, pelas portas, e, nos
// testes do P2-1 da revisão da integração, o adaptador real (telefone/banco.server.ts) sobre um
// supabaseAdmin falso: a rodada comum não depende da autorização (a RPC).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cenario, type Mundo } from "../telefone/__testes__/mundo";
import type { PortasTelefone } from "../telefone/portas";
import type { AdaptadorGateway, ConexaoServidor } from "./tipos";

// a fábrica da linha de telefone sem o adaptador real (o caminho destes testes), qualquer que seja o
// valor da constante: o commit de integração só a liga (spec, seção 15.1)
vi.mock("@/features/mensageria/telefone/adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: false }));

// banco.server, conexões, gateways, bucket e IA falsos: aqui só a ordem e as decisões do ciclo.
const m = vi.hoisted(() => ({
  eventosPendentes: vi.fn(),
  marcarEventoProcessado: vi.fn(),
  marcarEventoComErro: vi.fn(),
  pegarMidias: vi.fn(),
  concluirMidia: vi.fn(),
  desistirMidia: vi.fn(),
  gravarTranscricao: vi.fn(),
  ninaAtende: vi.fn(),
  pegarRodadas: vi.fn(),
  pegarRodadasComRetornos: vi.fn(),
  versaoEmUsoTemDocumentos: vi.fn(),
  falharRodada: vi.fn(),
  concluirRodadaVazia: vi.fn(),
  pegarEnvios: vi.fn(),
  concluirEnvio: vi.fn(),
  falharEnvio: vi.fn(),
  destinoDoContato: vi.fn(),
  registrarEntrada: vi.fn(),
  registrarSaidaCelular: vi.fn(),
  atualizarStatus: vi.fn(),
  atualizarStatusConexao: vi.fn(),
  gravarEvento: vi.fn(),
  idExternoDaMensagem: vi.fn(),
  carregarConexao: vi.fn(),
  responderRodada: vi.fn(),
  transcrever: vi.fn(),
  garantirBucket: vi.fn(),
  enviarArquivo: vi.fn(),
  urlAssinada: vi.fn(),
  baixarMidia: vi.fn(),
  enviar: vi.fn(),
  traduzir: vi.fn(),
}));

vi.mock("./banco.server", () => ({
  eventosPendentes: m.eventosPendentes,
  marcarEventoProcessado: m.marcarEventoProcessado,
  marcarEventoComErro: m.marcarEventoComErro,
  pegarMidias: m.pegarMidias,
  concluirMidia: m.concluirMidia,
  desistirMidia: m.desistirMidia,
  gravarTranscricao: m.gravarTranscricao,
  ninaAtende: m.ninaAtende,
  pegarRodadas: m.pegarRodadas,
  pegarRodadasComRetornos: m.pegarRodadasComRetornos,
  versaoEmUsoTemDocumentos: m.versaoEmUsoTemDocumentos,
  falharRodada: m.falharRodada,
  concluirRodadaVazia: m.concluirRodadaVazia,
  pegarEnvios: m.pegarEnvios,
  concluirEnvio: m.concluirEnvio,
  falharEnvio: m.falharEnvio,
  destinoDoContato: m.destinoDoContato,
  registrarEntrada: m.registrarEntrada,
  registrarSaidaCelular: m.registrarSaidaCelular,
  atualizarStatus: m.atualizarStatus,
  atualizarStatusConexao: m.atualizarStatusConexao,
  gravarEvento: m.gravarEvento,
  idExternoDaMensagem: m.idExternoDaMensagem,
  // o adaptador real da telefonia lança o ErroBanco do núcleo
  ErroBanco: class ErroBanco extends Error {
    constructor(
      readonly operacao: string,
      readonly codigo: string,
    ) {
      super(`${operacao}:${codigo}`);
    }
  },
}));
vi.mock("./conexoes.server", () => ({ carregarConexao: m.carregarConexao, conexaoAtiva: vi.fn() }));
vi.mock("@/features/mensageria/ia/responder.server", () => ({
  responderRodada: m.responderRodada,
}));
vi.mock("@/features/mensageria/ia/transcrever.server", () => ({ transcrever: m.transcrever }));
vi.mock("./midia.server", async (original) => ({
  ...(await original<typeof import("./midia.server")>()),
  garantirBucket: m.garantirBucket,
  enviarArquivo: m.enviarArquivo,
  urlAssinada: m.urlAssinada,
}));
/**
 * O supabaseAdmin que o adaptador real da telefonia usa nestes testes: a leitura simples da rodada
 * (rodadas.telefone_numero) e as RPCs, que falham (a autorização fora do ar, ou fora do cache de
 * schema do PostgREST). Guarda o que foi pedido.
 */
const sb = vi.hoisted(() => ({
  rodadas: [] as { id: string; telefone_numero: string | null }[],
  erroRodadas: null as { code: string; message: string } | null,
  /** Quando definido, a leitura devolve este `data` cru, sem erro (a resposta sem representação). */
  dadoCruRodadas: undefined as unknown,
  leiturasRodadas: 0,
  rpcs: [] as string[],
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (tabela: string) => {
      const filtros: [string, unknown][] = [];
      const c = {
        select: () => c,
        eq: (col: string, v: unknown) => (filtros.push([col, v]), c),
        limit: async (n: number) => {
          if (tabela !== "rodadas") throw new Error(`tabela não suportada: ${tabela}`);
          sb.leiturasRodadas++;
          if (sb.erroRodadas) return { data: null, error: sb.erroRodadas };
          if (sb.dadoCruRodadas !== undefined) return { data: sb.dadoCruRodadas, error: null };
          const data = sb.rodadas
            .filter((r) => filtros.every(([col, v]) => r[col as keyof typeof r] === v))
            .slice(0, n)
            .map((r) => ({ telefone_numero: r.telefone_numero }));
          return { data, error: null };
        },
      };
      return c;
    },
    rpc: async (nome: string) => {
      sb.rpcs.push(nome);
      return {
        data: null,
        error: { code: "PGRST202", message: `Could not find the function public.${nome}` },
      };
    },
  },
}));
// a espera entre bolhas avança o relógio falso, sem esperar de verdade
const esperas: number[] = [];
vi.mock("./espera", () => ({
  dormir: async (ms: number) => {
    esperas.push(ms);
    agora += ms;
  },
}));

const adaptador: AdaptadorGateway = {
  gateway: "zapi",
  validarWebhook: async () => true,
  traduzir: (...a) => m.traduzir(...a),
  baixarMidia: (...a) => m.baixarMidia(...a),
  enviar: (...a) => m.enviar(...a),
  marcarLidaEDigitando: async () => {},
  montarConexao: () => {
    throw new Error("nao");
  },
};
vi.mock("../gateways", () => ({
  adaptadorDe: (g: string) => (g === "zapi" || g === "meta" ? adaptador : null),
}));

const {
  rodarCiclo,
  ERRO_DESTINO_MUDOU,
  ERRO_FORA_DO_TESTE,
  ERRO_JANELA_FECHADA,
  ERRO_META_REENGAJAMENTO,
} = await import("./ciclo.server");
const { ErroGateway } = await import("./tipos");
const { criarBancoTelefone } = await import("../telefone/banco.server");

const CONEXAO = "11111111-1111-4111-8111-111111111111";
const OUTRA = "11111111-1111-4111-8111-222222222222";
const CONVERSA = "22222222-2222-4222-8222-222222222222";
const RODADA = "44444444-4444-4444-8444-444444444444";
const ID = "33333333-3333-4333-8333-000000000001";
const NUMERO_A = "5511999990000";
const conexao: ConexaoServidor = {
  id: CONEXAO,
  gateway: "zapi",
  id_externo: "inst",
  parametros: {},
  segredos: {},
  oficial: false,
};

function saida(extra: Record<string, unknown> = {}) {
  return {
    id: ID,
    conversa_id: CONVERSA,
    conexao_id: CONEXAO,
    rodada_id: RODADA,
    tipo: "texto",
    texto: "Aqui está o link.",
    tentativas: 0,
    reenvios: 0,
    midia_ref_externa: null,
    midia_caminho: null,
    midia_mime: null,
    midia_nome: null,
    ...extra,
  };
}

let agora = 0;

/**
 * O mundo com a rodada RODADA presa no número A pela conexão de hoje. A ficha da conversa tem o A
 * guardado com 12 dígitos (o celular antigo) e outro número, os dois nesta conexão (P2-22: o
 * vínculo é explícito): é dela que a autorização tira o destino (AD2).
 */
function presa(numero: string | null = NUMERO_A, conexaoId: string | null = CONEXAO) {
  const { mundo, portas } = cenario();
  mundo.agoraMs = agora;
  mundo.rodadas.set(RODADA, { aberta: false, presa: { conexaoId, numero }, conversaId: CONVERSA });
  mundo.conversas.set(CONVERSA, {
    id: CONVERSA,
    contatoId: "d",
    nome: null,
    numeros: [],
    modo: "nina",
    ultimaDoLeadEm: null,
    destino: [],
    identificadores: [
      { valor: "551199990000", conexaoId: CONEXAO },
      { valor: "5511988887777", conexaoId: CONEXAO },
    ],
  });
  return { mundo, portas };
}

async function enviarCom(portas: PortasTelefone | null | undefined, ...envios: unknown[]) {
  for (const e of envios) m.pegarEnvios.mockResolvedValueOnce([e]);
  return rodarCiclo({
    somenteEnvios: true,
    orcamentoMs: 12_000,
    ...(portas !== undefined ? { telefone: portas } : {}),
  });
}

const leituras = (mundo: Mundo) =>
  mundo.chamadas.filter((c) => c === "destinoAutorizadoDaRodada").length;
/** As leituras simples da rodada (o `presa`, pela tabela), antes da autorização. */
const leiturasSimples = (mundo: Mundo) =>
  mundo.chamadas.filter((c) => c === "rodadaTemDestinoPreso").length;

/** As portas com o adaptador real do banco da telefonia (sobre o supabaseAdmin falso). */
function portasReais(): PortasTelefone {
  const { portas } = cenario();
  return { ...portas, banco: criarBancoTelefone() };
}

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  agora = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => agora);
  m.pegarEnvios.mockResolvedValue([]);
  m.carregarConexao.mockResolvedValue(conexao);
  // a ficha com um LID, o número A guardado com 12 dígitos (o celular antigo) e outro número
  m.destinoDoContato.mockResolvedValue([
    { tipo: "lid", valor: "123456789" },
    { tipo: "telefone", valor: "551199990000" },
    { tipo: "telefone", valor: "5511988887777" },
  ]);
  m.enviar.mockResolvedValue({ id_externo: "W1", id_gateway: "G1" });
  sb.rodadas = [];
  sb.erroRodadas = null;
  sb.dadoCruRodadas = undefined;
  sb.leiturasRodadas = 0;
  sb.rpcs = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a guarda do destino preso no envio", () => {
  it("com o destino preso: só o identificador do número preso, com o valor dele (Y2)", async () => {
    const { mundo, portas } = presa();
    const r = await enviarCom(portas, saida());
    expect(r.envios.enviados).toBe(1);
    expect(m.enviar.mock.calls[0]?.[0]).toMatchObject({
      destino: [{ tipo: "telefone", valor: "551199990000" }],
    });
    // AC3: a leitura de antes (o diagnóstico) e a última, colada no pedido; o leitor de sempre não
    expect(leituras(mundo)).toBe(2);
    expect(m.destinoDoContato).not.toHaveBeenCalled();
  });

  it("o identificador trocado entre a geração e o envio: destino_da_ligacao_mudou, sem cair em outro", async () => {
    const { mundo, portas } = presa();
    mundo.conversas.get(CONVERSA)!.identificadores = [
      { valor: "5511988887777", conexaoId: CONEXAO },
    ];
    await enviarCom(portas, saida());
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_DESTINO_MUDOU, true);
  });

  it("a repetição do envio também confere (cada tentativa lê de novo)", async () => {
    const { mundo, portas } = presa();
    m.enviar.mockRejectedValueOnce(new Error("rede"));
    await enviarCom(portas, saida(), saida({ tentativas: 1 }));
    expect(leituras(mundo)).toBe(4);
    expect(m.enviar).toHaveBeenCalledTimes(2);
    for (const c of m.enviar.mock.calls) {
      expect(c[0]).toMatchObject({ destino: [{ tipo: "telefone", valor: "551199990000" }] });
    }
  });

  it("a conexão da mensagem não é a presa: destino_da_ligacao_mudou, sem enviar", async () => {
    const { portas } = presa(NUMERO_A, OUTRA);
    await enviarCom(portas, saida());
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_DESTINO_MUDOU, true);
  });

  it("Y8: a conexão apagada depois de prender (telefone_conexao_id nulo): falha antes de resolver a conexão", async () => {
    const { portas } = presa(NUMERO_A, null);
    await enviarCom(portas, saida());
    expect(m.carregarConexao).not.toHaveBeenCalled();
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_DESTINO_MUDOU, true);
  });

  it("erro na leitura do destino preso: erro_interno passageiro, sem enviar", async () => {
    const { mundo, portas } = presa();
    mundo.falhas.add("destinoAutorizadoDaRodada");
    await enviarCom(portas, saida());
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.carregarConexao).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, "erro_interno", false);
  });

  it("a rodada sem destino preso (mista ou normal): o envio segue como hoje", async () => {
    const { mundo, portas } = cenario();
    await enviarCom(portas, saida());
    // P2-1 da revisão da integração: só a leitura simples; a autorização (a RPC), não
    expect(leiturasSimples(mundo)).toBe(1);
    expect(leituras(mundo)).toBe(0);
    expect(m.enviar.mock.calls[0]?.[0]).toMatchObject({
      destino: [
        { tipo: "lid", valor: "123456789" },
        { tipo: "telefone", valor: "551199990000" },
        { tipo: "telefone", valor: "5511988887777" },
      ],
    });
  });

  it("a saída sem rodada (a da equipe) não lê nada", async () => {
    const { mundo, portas } = presa();
    await enviarCom(portas, saida({ rodada_id: null }));
    expect(leiturasSimples(mundo)).toBe(0);
    expect(leituras(mundo)).toBe(0);
    expect(m.enviar).toHaveBeenCalledTimes(1);
  });

  it("sem as portas (a fábrica de produção sem o adaptador): nada é lido, o envio segue como hoje", async () => {
    const { mundo } = presa();
    await enviarCom(undefined, saida());
    await enviarCom(null, saida());
    expect(leituras(mundo)).toBe(0);
    expect(m.enviar).toHaveBeenCalledTimes(2);
  });
});

describe("P2-1 da revisão da integração: a rodada comum não depende da autorização (a RPC)", () => {
  /** O pedido ao gateway sem as portas (o de antes da telefonia), para comparar. */
  async function pedidoDeAntes() {
    await enviarCom(null, saida());
    const pedido = m.enviar.mock.calls.at(-1)?.[0];
    m.enviar.mockClear();
    m.falharEnvio.mockClear();
    return pedido;
  }

  it("com as portas e sem linha, a rodada comum com a autorização fora do ar: o envio sai igual ao de antes, sem chamar a autorização", async () => {
    const antes = await pedidoDeAntes();
    const { mundo, portas } = cenario();
    expect(mundo.linha).toBeNull();
    mundo.falhas.add("destinoAutorizadoDaRodada");
    const r = await enviarCom(portas, saida());
    expect(r.envios.enviados).toBe(1);
    expect(m.enviar).toHaveBeenCalledTimes(1);
    expect(m.enviar.mock.calls[0]?.[0]).toEqual(antes);
    expect(m.falharEnvio).not.toHaveBeenCalled();
    expect(leiturasSimples(mundo)).toBe(1);
    expect(leituras(mundo)).toBe(0);
  });

  it("com o adaptador real: a rodada comum (telefone_numero nulo, ou a rodada que não existe), com a RPC fora do cache de schema, sai igual à de antes, sem chamar a RPC", async () => {
    const antes = await pedidoDeAntes();
    for (const rodadas of [[{ id: RODADA, telefone_numero: null }], []]) {
      sb.rodadas = rodadas;
      sb.rpcs = [];
      sb.leiturasRodadas = 0;
      m.enviar.mockClear();
      const r = await enviarCom(portasReais(), saida());
      expect(r.envios.enviados).toBe(1);
      expect(m.enviar.mock.calls[0]?.[0]).toEqual(antes);
      expect(m.falharEnvio).not.toHaveBeenCalled();
      expect(sb.leiturasRodadas).toBe(1);
      expect(sb.rpcs).toEqual([]);
    }
  });

  it("com o adaptador real: a rodada com destino preso e a RPC fora: não envia, erro_interno passageiro (nunca o caminho comum)", async () => {
    sb.rodadas = [{ id: RODADA, telefone_numero: NUMERO_A }];
    await enviarCom(portasReais(), saida());
    expect(sb.rpcs).toEqual(["telefone_destino_autorizado"]);
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.carregarConexao).not.toHaveBeenCalled();
    expect(m.destinoDoContato).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, "erro_interno", false);
  });

  it("a rodada presa passa pelas duas leituras da autorização; o par que some entre a leitura simples e a autorização é o destino que mudou, sem cair no caminho comum", async () => {
    const { mundo, portas } = presa();
    await enviarCom(portas, saida());
    expect(leiturasSimples(mundo)).toBe(1);
    expect(leituras(mundo)).toBe(2);
    expect(m.enviar).toHaveBeenCalledTimes(1);
    expect(m.destinoDoContato).not.toHaveBeenCalled();
    // o par sumiu entre as duas leituras
    m.enviar.mockClear();
    const outro = presa();
    outro.mundo.ganchos["destinoAutorizadoDaRodada"] = () => {
      outro.mundo.rodadas.get(RODADA)!.presa = null;
    };
    await enviarCom(outro.portas, saida());
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.destinoDoContato).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_DESTINO_MUDOU, true);
  });

  it("a leitura simples da rodada falha (o dublê e o adaptador real): não envia, erro_interno passageiro, sem a autorização", async () => {
    const { mundo, portas } = presa();
    mundo.falhas.add("rodadaTemDestinoPreso");
    await enviarCom(portas, saida());
    expect(leituras(mundo)).toBe(0);
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.carregarConexao).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, "erro_interno", false);
    m.falharEnvio.mockClear();
    sb.erroRodadas = { code: "57014", message: "canceling statement due to statement timeout" };
    await enviarCom(portasReais(), saida());
    expect(sb.rpcs).toEqual([]);
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, "erro_interno", false);
  });

  it("rodada 2: a leitura simples sem dados e sem erro (ou fora do formato) não vale como rodada comum: não envia, erro_interno passageiro, sem a autorização", async () => {
    const indeterminadas: unknown[] = [
      null,
      {},
      [{}],
      [{ telefone_numero: 5548999990000 }],
      [null],
    ];
    for (const cru of indeterminadas) {
      sb.dadoCruRodadas = cru;
      // o adaptador lança o erro curto dele, e não responde "comum"
      await expect(criarBancoTelefone().rodadaTemDestinoPreso(RODADA)).rejects.toMatchObject({
        operacao: "telefone_rodada_presa",
        codigo: "fora_do_formato",
      });
      sb.rpcs = [];
      sb.leiturasRodadas = 0;
      m.enviar.mockClear();
      m.carregarConexao.mockClear();
      m.falharEnvio.mockClear();
      await enviarCom(portasReais(), saida());
      expect(sb.leiturasRodadas).toBe(1);
      expect(sb.rpcs).toEqual([]);
      expect(m.enviar).not.toHaveBeenCalled();
      expect(m.carregarConexao).not.toHaveBeenCalled();
      expect(m.falharEnvio).toHaveBeenCalledWith(ID, "erro_interno", false);
    }
    // a lista vazia devolvida pelo SELECT continua sendo a rodada comum
    sb.dadoCruRodadas = [];
    m.falharEnvio.mockClear();
    const r = await enviarCom(portasReais(), saida());
    expect(r.envios.enviados).toBe(1);
    expect(m.falharEnvio).not.toHaveBeenCalled();
  });

  it("P3-1 da rodada 3: mais de uma linha para a mesma rodada é fora do formato, nunca a 1ª nem 'alguma presa'; a vazia e a única decidem", async () => {
    const demais: unknown[] = [
      [{ telefone_numero: null }, { telefone_numero: null }],
      [{ telefone_numero: "5548999990000" }, { telefone_numero: null }],
      [{ telefone_numero: null }, { telefone_numero: "5548999990000" }],
    ];
    for (const cru of demais) {
      sb.dadoCruRodadas = cru;
      await expect(criarBancoTelefone().rodadaTemDestinoPreso(RODADA)).rejects.toMatchObject({
        operacao: "telefone_rodada_presa",
        codigo: "fora_do_formato",
      });
      sb.rpcs = [];
      m.enviar.mockClear();
      m.falharEnvio.mockClear();
      await enviarCom(portasReais(), saida());
      expect(sb.rpcs).toEqual([]);
      expect(m.enviar).not.toHaveBeenCalled();
      expect(m.falharEnvio).toHaveBeenCalledWith(ID, "erro_interno", false);
    }
    // a lista vazia e a única linha sem destino: a rodada comum; a única com destino: presa
    sb.dadoCruRodadas = [];
    await expect(criarBancoTelefone().rodadaTemDestinoPreso(RODADA)).resolves.toBe(false);
    sb.dadoCruRodadas = [{ telefone_numero: null }];
    await expect(criarBancoTelefone().rodadaTemDestinoPreso(RODADA)).resolves.toBe(false);
    sb.dadoCruRodadas = [{ telefone_numero: "5548999990000" }];
    await expect(criarBancoTelefone().rodadaTemDestinoPreso(RODADA)).resolves.toBe(true);
  });
});

describe("P2-10: a conexão que some depois da guarda", () => {
  it("P2-10: a conexão presa some depois da guarda: destino_da_ligacao_mudou, não conexao_inexistente", async () => {
    const { portas } = presa();
    m.carregarConexao.mockResolvedValue(null);
    await enviarCom(portas, saida());
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_DESTINO_MUDOU, true);
  });

  it("sem destino preso, a conexão que some segue como hoje (conexao_inexistente)", async () => {
    const { portas } = cenario();
    m.carregarConexao.mockResolvedValue(null);
    await enviarCom(portas, saida());
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, "conexao_inexistente", true);
  });

  it("AC3: a regra da janela é uma só (a do banco): o envio não lê a janela pelo TypeScript", async () => {
    const { mundo, portas } = presa();
    await enviarCom(portas, saida());
    expect(mundo.chamadas).not.toContain("janelaDoContato");
    expect(m.enviar).toHaveBeenCalledTimes(1);
  });
});

describe("AC3 e AD2: a última leitura colada no pedido ao gateway", () => {
  const META: ConexaoServidor = { ...conexao, gateway: "meta", oficial: true };
  const HORA = 60 * 60 * 1000;
  const MIN = 60 * 1000;

  /** A rodada presa no número A pela Meta, com a fala do lead pela conexão em `em`. */
  function naMeta(em: number) {
    const c = presa();
    c.mundo.conexao = { ...META };
    m.carregarConexao.mockResolvedValue(META);
    const conversa = c.mundo.conversas.get(CONVERSA)!;
    conversa.identificadores = [{ valor: "551199990000", conexaoId: CONEXAO }];
    conversa.falasDoLead = [{ conexaoId: CONEXAO, em: new Date(em).toISOString() }];
    return c;
  }

  it("AD2: o identificador troca de 12 para 13 dígitos durante a preparação: o gateway recebe o novo", async () => {
    const { mundo, portas } = presa();
    m.carregarConexao.mockImplementation(async () => {
      mundo.conversas.get(CONVERSA)!.identificadores = [
        { valor: "5511999990000", conexaoId: CONEXAO },
        { valor: "5511988887777", conexaoId: CONEXAO },
      ];
      return conexao;
    });
    await enviarCom(portas, saida());
    expect(m.enviar).toHaveBeenCalledTimes(1);
    expect(m.enviar.mock.calls[0]?.[0]).toMatchObject({
      destino: [{ tipo: "telefone", valor: "5511999990000" }],
    });
  });

  it("AD2 (P2-20): o identificador da conexão presa vence o de outra; no empate, o mais recente, em qualquer ordem", async () => {
    const casos: [{ valor: string; conexaoId: string | null; em?: string }[], string][] = [
      [
        [
          { valor: "551199990000", conexaoId: OUTRA },
          { valor: "5511999990000", conexaoId: CONEXAO },
        ],
        "5511999990000",
      ],
      [
        [
          { valor: "5511999990000", conexaoId: CONEXAO },
          { valor: "551199990000", conexaoId: OUTRA },
        ],
        "5511999990000",
      ],
      [
        [
          { valor: "551199990000", conexaoId: CONEXAO, em: "2026-12-01T00:00:00Z" },
          { valor: "5511999990000", conexaoId: CONEXAO, em: "2026-12-02T00:00:00Z" },
        ],
        "5511999990000",
      ],
      [
        [
          { valor: "5511999990000", conexaoId: CONEXAO, em: "2026-12-02T00:00:00Z" },
          { valor: "551199990000", conexaoId: CONEXAO, em: "2026-12-01T00:00:00Z" },
        ],
        "5511999990000",
      ],
    ];
    for (const [identificadores, esperado] of casos) {
      vi.clearAllMocks();
      m.carregarConexao.mockResolvedValue(conexao);
      m.enviar.mockResolvedValue({ id_externo: "W1" });
      const { mundo, portas } = presa();
      mundo.conversas.get(CONVERSA)!.identificadores = identificadores;
      await enviarCom(portas, saida());
      expect(m.enviar.mock.calls[0]?.[0]).toMatchObject({
        destino: [{ tipo: "telefone", valor: esperado }],
      });
    }
  });

  it("AC3: o relógio anda durante a preparação, depois de uma 1ª leitura válida: janela_fechada, zero chamadas ao gateway", async () => {
    const { mundo, portas } = naMeta(agora - 24 * HORA + MIN);
    // o relógio do banco anda 2 min durante a preparação (o now() da última leitura)
    m.carregarConexao.mockImplementation(async () => {
      mundo.agoraMs += 2 * MIN;
      return META;
    });
    await enviarCom(portas, saida());
    expect(leituras(mundo)).toBe(2);
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_JANELA_FECHADA, true);
  });

  it("AC3: o modo teste liga durante a preparação: fora_do_teste, zero chamadas ao gateway", async () => {
    const { mundo, portas } = presa();
    // a busca da citada é o último preparo antes do pedido
    m.idExternoDaMensagem.mockImplementation(async () => {
      mundo.modoTeste = true;
      return "W0";
    });
    await enviarCom(portas, saida({ responde_a_id: "55555555-5555-4555-8555-555555555555" }));
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_FORA_DO_TESTE, true);
  });

  it("AC3: o par perdido durante a preparação: destino_da_ligacao_mudou, zero chamadas ao gateway", async () => {
    const { mundo, portas } = presa();
    m.carregarConexao.mockImplementation(async () => {
      mundo.rodadas.get(RODADA)!.presa = { conexaoId: null, numero: NUMERO_A };
      return conexao;
    });
    await enviarCom(portas, saida());
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_DESTINO_MUDOU, true);
  });

  it("AC3: a Meta recusa pela janela (131047) na rodada pura: janela_fechada; na normal, o código de sempre", async () => {
    const { portas } = naMeta(agora - HORA);
    m.enviar.mockRejectedValueOnce(new ErroGateway(ERRO_META_REENGAJAMENTO, true));
    await enviarCom(portas, saida());
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_JANELA_FECHADA, true);

    m.falharEnvio.mockReset();
    const normal = cenario();
    m.enviar.mockRejectedValueOnce(new ErroGateway(ERRO_META_REENGAJAMENTO, true));
    await enviarCom(normal.portas, saida());
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_META_REENGAJAMENTO, true);
  });
});

describe("P2-22: o dublê da telefone_destino_autorizado segue o SQL, sem inferir pela ativa", () => {
  const HORA = 60 * 60 * 1000;

  it("a conexão da Meta que saiu de ativa, mas existe, tem a própria janela; a fala por outra conexão não a abre", async () => {
    // a rodada presa na conexão antiga (a da Meta, ainda existente); a ativa agora é outra
    const { mundo, portas } = presa(NUMERO_A, OUTRA);
    mundo.conexao = { ...conexao, gateway: "meta", oficial: true };
    mundo.outrasConexoes = [{ id: OUTRA, gateway: "meta" }];
    const conversa = mundo.conversas.get(CONVERSA)!;
    conversa.identificadores = [{ valor: "551199990000", conexaoId: OUTRA }];
    // o lead falou há 1 h, mas pela conexão ativa (CONEXAO), e o agregado é recente
    conversa.ultimaDoLeadEm = new Date(agora - HORA).toISOString();
    conversa.falasDoLead = [{ conexaoId: CONEXAO, em: new Date(agora - HORA).toISOString() }];
    const ler = () => portas.banco.destinoAutorizadoDaRodada(RODADA);
    expect(await ler()).toMatchObject({ podeReceber: false, motivo: "janela_fechada" });
    // a ligação pelo WhatsApp do lead pela conexão antiga abre a janela dela (base 0028)
    conversa.ligacoesWhatsapp = [
      {
        conexaoId: OUTRA,
        direcao: "entrada",
        status: "nao_atendida",
        iniciadaEm: new Date(agora - 2 * HORA).toISOString(),
      },
    ];
    expect(await ler()).toMatchObject({
      podeReceber: true,
      motivo: null,
      destino: "551199990000",
    });
    // a da empresa só conta concluída (base 0035)
    conversa.ligacoesWhatsapp[0] = {
      ...conversa.ligacoesWhatsapp[0]!,
      direcao: "saida",
      status: "nao_completada",
    };
    expect(await ler()).toMatchObject({ podeReceber: false, motivo: "janela_fechada" });
    // a conexão antiga apagada: fora da Meta não há janela a conferir
    mundo.outrasConexoes = [];
    expect(await ler()).toMatchObject({ podeReceber: true, motivo: null });
  });

  it("Y10 B: o contatos.telefone digitado, com os dígitos na lista e convertido para o número preso, serve ao modo teste; a cópia de um identificador, não", async () => {
    const { mundo, portas } = presa();
    mundo.modoTeste = true;
    // a lista guarda os dígitos como a pessoa digitou (sem o 55): a forma canônica não os acha
    mundo.listaTeste = ["11999990000"];
    const conversa = mundo.conversas.get(CONVERSA)!;
    const ler = () => portas.banco.destinoAutorizadoDaRodada(RODADA);
    expect(await ler()).toMatchObject({ podeReceber: false, motivo: "fora_do_teste" });
    conversa.telefoneDoContato = "(11) 99999-0000";
    expect(await ler()).toMatchObject({ podeReceber: true, motivo: null });
    // o mesmo valor guardado como identificador: é cópia do gateway, não digitado
    conversa.identificadores = [
      ...conversa.identificadores!,
      { valor: "(11) 99999-0000", conexaoId: CONEXAO },
    ];
    expect(await ler()).toMatchObject({ podeReceber: false, motivo: "fora_do_teste" });
    // os dígitos certos, mas de outro número depois da conversão: fora
    conversa.identificadores = conversa.identificadores!.slice(0, -1);
    conversa.telefoneDoContato = "(11) 98888-7777";
    mundo.listaTeste = ["11988887777"];
    expect(await ler()).toMatchObject({ podeReceber: false, motivo: "fora_do_teste" });
  });
});

describe("AA1: o modo teste no envio da rodada presa (só a pós-telefone pura)", () => {
  const NUMERO_B = "5511988887777";

  // a geração segue o modo teste de hoje, por ficha (Y1): com B na lista, a rodada sai e prende A.
  // Ligado entre o pós e a geração ou entre a geração e o envio, quem recusa é esta guarda
  it("ligado depois do pós (antes ou depois da geração), com B da mesma ficha na lista: fora_do_teste, sem enviar", async () => {
    const { mundo, portas } = presa();
    mundo.modoTeste = true;
    mundo.listaTeste = [NUMERO_B];
    await enviarCom(portas, saida());
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.carregarConexao).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_FORA_DO_TESTE, true);
  });

  it("ligado com o número preso na lista: envia só para ele", async () => {
    const { mundo, portas } = presa();
    mundo.modoTeste = true;
    // na lista com 12 dígitos (o celular antigo): vale a forma canônica
    mundo.listaTeste = ["551199990000", NUMERO_B];
    await enviarCom(portas, saida());
    expect(m.enviar).toHaveBeenCalledTimes(1);
    expect(m.enviar.mock.calls[0]?.[0]).toMatchObject({
      destino: [{ tipo: "telefone", valor: "551199990000" }],
    });
  });

  it("A tirado da lista com B ainda nela entre a 1ª tentativa e a nova: a nova falha de vez", async () => {
    const { mundo, portas } = presa();
    mundo.modoTeste = true;
    mundo.listaTeste = [NUMERO_A, NUMERO_B];
    m.enviar.mockRejectedValueOnce(new Error("rede"));
    m.pegarEnvios.mockResolvedValueOnce([saida()]);
    await rodarCiclo({ somenteEnvios: true, orcamentoMs: 12_000, telefone: portas });
    expect(m.falharEnvio).toHaveBeenLastCalledWith(ID, "erro_interno", false);
    mundo.listaTeste = [NUMERO_B];
    await enviarCom(portas, saida({ tentativas: 1 }));
    expect(m.enviar).toHaveBeenCalledTimes(1);
    expect(m.falharEnvio).toHaveBeenLastCalledWith(ID, ERRO_FORA_DO_TESTE, true);
    // a 1ª tentativa leu duas vezes (antes e colada no pedido); a nova parou na primeira
    expect(leituras(mundo)).toBe(3);
  });

  it("a rodada normal ou mista (sem destino preso) segue o modo teste de hoje: a guarda não recusa", async () => {
    const { mundo, portas } = cenario();
    mundo.modoTeste = true;
    mundo.listaTeste = [];
    await enviarCom(portas, saida());
    expect(m.enviar).toHaveBeenCalledTimes(1);
  });

  it("o par perdido vence o modo teste: destino_da_ligacao_mudou", async () => {
    const { mundo, portas } = presa(NUMERO_A, OUTRA);
    mundo.modoTeste = true;
    await enviarCom(portas, saida());
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_DESTINO_MUDOU, true);
    expect(m.falharEnvio).not.toHaveBeenCalledWith(ID, ERRO_FORA_DO_TESTE, true);
  });
});

describe("AB2: a janela da Meta relida pelo banco em cada tentativa (só a rodada pura)", () => {
  const META: ConexaoServidor = { ...conexao, gateway: "meta", oficial: true };
  const HORA = 60 * 60 * 1000;
  const MIN = 60 * 1000;

  /** A rodada presa no número A pela Meta, com o lead falando pela conexão (ou por outra) em `em`. */
  function presaComJanela(falas: { conexaoId: string; em: number }[]) {
    const c = presa();
    c.mundo.agoraMs = agora;
    c.mundo.conexao = { ...META };
    c.mundo.rodadas.get(RODADA)!.conversaId = CONVERSA;
    m.carregarConexao.mockResolvedValue(META);
    c.mundo.conversas.set(CONVERSA, {
      id: CONVERSA,
      contatoId: "d",
      nome: null,
      numeros: [],
      modo: "nina",
      ultimaDoLeadEm: null,
      destino: [],
      identificadores: [{ valor: "551199990000", conexaoId: CONEXAO }],
      falasDoLead: falas.map((f) => ({ conexaoId: f.conexaoId, em: new Date(f.em).toISOString() })),
    });
    return c;
  }

  const passar = (mundo: Mundo, ms: number) => {
    agora += ms;
    mundo.agoraMs = agora;
  };

  it("o pós válido com a janela perto de vencer: ainda envia, só para o número preso", async () => {
    const { portas } = presaComJanela([{ conexaoId: CONEXAO, em: agora - 24 * HORA + MIN }]);
    await enviarCom(portas, saida());
    expect(m.enviar).toHaveBeenCalledTimes(1);
    expect(m.enviar.mock.calls[0]?.[0]).toMatchObject({
      destino: [{ tipo: "telefone", valor: "551199990000" }],
    });
  });

  it("a janela vence entre a geração e o envio: janela_fechada definitiva, sem o gateway nem a conexão", async () => {
    const { mundo, portas } = presaComJanela([{ conexaoId: CONEXAO, em: agora - 24 * HORA + MIN }]);
    passar(mundo, 2 * MIN);
    await enviarCom(portas, saida());
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.carregarConexao).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, "janela_fechada", true);
  });

  it("a janela vence entre duas tentativas: a 2ª falha de vez, sem chamar o gateway", async () => {
    const { mundo, portas } = presaComJanela([{ conexaoId: CONEXAO, em: agora - 24 * HORA + MIN }]);
    m.enviar.mockRejectedValueOnce(new Error("rede"));
    await enviarCom(portas, saida());
    expect(m.falharEnvio).toHaveBeenLastCalledWith(ID, "erro_interno", false);
    passar(mundo, 2 * MIN);
    await enviarCom(portas, saida({ tentativas: 1 }));
    expect(m.enviar).toHaveBeenCalledTimes(1);
    expect(m.falharEnvio).toHaveBeenLastCalledWith(ID, "janela_fechada", true);
    expect(leituras(mundo)).toBe(3);
  });

  it("a conversa aberta só por outra conexão: janela_fechada, sem o gateway", async () => {
    const { portas } = presaComJanela([
      { conexaoId: CONEXAO, em: agora - 25 * HORA },
      { conexaoId: OUTRA, em: agora - HORA },
    ]);
    await enviarCom(portas, saida());
    expect(m.enviar).not.toHaveBeenCalled();
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, "janela_fechada", true);
  });

  it("a prova inteira (desvio 34 do PR 1): o número sai da ficha nesta conexão antes do envio, ou ganha um segundo, e o envio vê janela_fechada", async () => {
    for (const ficha of [[], [{ valor: "551199990000" }, { valor: "551188880000" }]]) {
      vi.clearAllMocks();
      m.carregarConexao.mockResolvedValue(META);
      const { mundo, portas } = presaComJanela([{ conexaoId: CONEXAO, em: agora - HORA }]);
      mundo.conversas.get(CONVERSA)!.identificadores = ficha.map((f) => ({
        ...f,
        conexaoId: CONEXAO,
      }));
      await enviarCom(portas, saida());
      expect(m.enviar).not.toHaveBeenCalled();
      expect(m.falharEnvio).toHaveBeenCalledWith(ID, "janela_fechada", true);
    }
  });

  it("o modo teste vem antes da janela: fora_do_teste", async () => {
    const { mundo, portas } = presaComJanela([{ conexaoId: CONEXAO, em: agora - 25 * HORA }]);
    mundo.modoTeste = true;
    await enviarCom(portas, saida());
    expect(m.falharEnvio).toHaveBeenCalledWith(ID, ERRO_FORA_DO_TESTE, true);
  });

  it("fora da Meta, a janela não conta", async () => {
    const { mundo, portas } = presaComJanela([{ conexaoId: CONEXAO, em: agora - 25 * HORA }]);
    mundo.conexao = { ...conexao };
    m.carregarConexao.mockResolvedValue(conexao);
    await enviarCom(portas, saida());
    expect(m.enviar).toHaveBeenCalledTimes(1);
  });
});

describe("AA7: a precedência da fila sobre a guarda", () => {
  /**
   * A fila como a pegar_envios da base (0066): a saída da conexão que não está mais ativa vira
   * falhou/conexao_inativa e não é entregue; a da ativa vai para enviando e é entregue.
   */
  function fila(ativa: string) {
    const msgs = new Map<string, { status: string; erro: string | null; conexao: string }>();
    m.pegarEnvios.mockImplementation(async () => {
      const entregues: unknown[] = [];
      for (const [id, x] of msgs) {
        if (x.status !== "na_fila") continue;
        if (x.conexao !== ativa) Object.assign(x, { status: "falhou", erro: "conexao_inativa" });
        else {
          x.status = "enviando";
          entregues.push(saida({ id, conexao_id: x.conexao }));
        }
      }
      return entregues;
    });
    m.falharEnvio.mockImplementation(async (id: string, erro: string) => {
      Object.assign(msgs.get(id)!, { status: "falhou", erro });
    });
    return msgs;
  }

  it("a troca de conexão antes de a fila entregar: vale o conexao_inativa da fila, sem a guarda", async () => {
    const { mundo, portas } = presa();
    const msgs = fila(OUTRA);
    msgs.set(ID, { status: "na_fila", erro: null, conexao: CONEXAO });
    await rodarCiclo({ somenteEnvios: true, orcamentoMs: 12_000, telefone: portas });
    expect(msgs.get(ID)).toEqual({ status: "falhou", erro: "conexao_inativa", conexao: CONEXAO });
    expect(leituras(mundo)).toBe(0);
    expect(m.enviar).not.toHaveBeenCalled();
  });

  it("a troca depois de a fila entregar (a guarda rodou e perdeu o par): destino_da_ligacao_mudou", async () => {
    const { mundo, portas } = presa();
    const msgs = fila(CONEXAO);
    msgs.set(ID, { status: "na_fila", erro: null, conexao: CONEXAO });
    // a troca chega entre a entrega e a guarda: o par preso passa a apontar outra conexão
    mundo.ganchos["destinoAutorizadoDaRodada"] = () => {
      mundo.rodadas.get(RODADA)!.presa = { conexaoId: null, numero: NUMERO_A };
    };
    await rodarCiclo({ somenteEnvios: true, orcamentoMs: 12_000, telefone: portas });
    expect(msgs.get(ID)).toMatchObject({ status: "falhou", erro: ERRO_DESTINO_MUDOU });
    expect(leituras(mundo)).toBe(1);
    expect(m.enviar).not.toHaveBeenCalled();
  });
});

describe("AA7: a seleção bloqueada pela janela (a rodada nem nasce)", () => {
  it("a pegar_rodadas não abre a rodada (janela oficial fechada): nada é gerado, preso nem lido", async () => {
    // a regra é da base (pegar_rodadas, conversa-antigo.test.ts, "janela fechada no oficial"): a
    // bolha autorizada fica solta e o servidor não vê rodada nenhuma
    const { mundo, portas } = presa();
    m.pegarRodadasComRetornos.mockResolvedValue([]);
    m.pegarRodadas.mockResolvedValue([]);
    await rodarCiclo({ eventos: false, midias: false, orcamentoMs: 45_000, telefone: portas });
    expect(m.responderRodada).not.toHaveBeenCalled();
    expect(mundo.chamadas).toEqual([]);
    expect(m.enviar).not.toHaveBeenCalled();
  });
});
