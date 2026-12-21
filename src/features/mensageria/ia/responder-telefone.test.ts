// A rodada depois de uma ligação por telefone (spec, seção 9.5, com o W9 restrito
// pela Y1 e os retornos da Y8): só a rodada pós-telefone pura prende o destino, antes do modelo; a
// mista e a normal respondem como hoje. O banco de hoje é o dublê do Supabase da pasta ia/, e o banco
// novo da telefonia é o mundo de telefone/__testes__/, pelas portas. As ligações do mundo também
// estão na tabela de hoje (espelhar), com o canal: é a consulta de hoje que acha o canal, e a porta só
// é lida para a ligação por telefone (P2-1 da revisão da integração).
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { ConexaoServidor } from "../nucleo/tipos";
import { cenario, novaLigacao, type Mundo } from "../telefone/__testes__/mundo";
import type { PortasTelefone } from "../telefone/portas";
import { banco, limparBanco, passoFerramenta, supabaseFalso } from "./__testes__/dubles";
import type { Rodada } from "./responder.server";

// a fábrica da linha de telefone sem o adaptador real (o caminho destes testes), qualquer que seja o
// valor da constante: o commit de integração só a liga (spec, seção 15.1)
vi.mock("@/features/mensageria/telefone/adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: false }));

const estado = vi.hoisted(() => ({
  modelo: null as unknown,
  falhas: [] as { rodada: string; motivo: string; passageiro: boolean }[],
  lidas: [] as unknown[],
}));

vi.mock("@/integrations/supabase/client.server", async () => ({
  supabaseAdmin: (await import("./__testes__/dubles")).supabaseFalso,
}));
vi.mock("../nucleo/conexoes.server", () => ({
  lerChaveIA: async () => ({
    id: "ch1",
    provedor: "anthropic",
    modelo: "claude-haiku-5-5",
    workspace_id: "w",
    chave: "sk-ant-teste",
  }),
  carregarConexao: async (id: string) => ({
    id,
    gateway: "zapi",
    id_externo: "inst",
    parametros: {},
    segredos: {},
    oficial: false,
  }),
  conexaoAtiva: async () => null,
}));
vi.mock("../nucleo/banco.server", () => ({
  destinoDoContato: async () => [{ tipo: "telefone", valor: "5511999990000" }],
  falharRodada: async (rodada: string, motivo: string, passageiro: boolean) => {
    estado.falhas.push({ rodada, motivo, passageiro });
  },
  ninaAtende: async () => true,
}));
vi.mock("../nucleo/midia.server", () => ({
  baixarArquivo: async () => {
    throw new Error("sem_midia");
  },
  caminhoMidia: (conversa: string, id: string) => `${conversa}/${id}`,
  enviarArquivo: async () => {},
}));
vi.mock("../gateways", () => ({
  adaptadorDe: () => ({
    marcarLidaEDigitando: async (p: unknown) => {
      estado.lidas.push(p);
    },
  }),
}));
vi.mock("./modelo.server", () => ({
  criarModelo: () => estado.modelo,
  opcoesDoProvedor: () => ({}),
}));

const { responderRodada } = await import("./responder.server");

const NUMERO_A = "5511999990000";
const NUMERO_B = "5511988887777";
const CONEXAO = "x1";
const ZAPI: ConexaoServidor = {
  id: CONEXAO,
  gateway: "zapi",
  id_externo: "inst",
  parametros: {},
  segredos: {},
  oficial: false,
};

const rodada = {
  id: "r1",
  conversa_id: "c1",
  status: "rodando",
  criado_em: "2026-12-03T14:59:30Z",
  contexto_versao_id: 2,
  provedor: "anthropic",
  modelo: "claude-haiku-5-5",
  passos: 0,
  tentativa: 1,
} as unknown as Rodada;

/** A bolha de uma ligação por telefone (tipo ligacao, sem conexão), ligada à rodada. */
function bolha(id: string, conversaEleven: string, momento: string, rodadaId = "r1") {
  return {
    id,
    conversa_id: "c1",
    conexao_id: null,
    direcao: "entrada",
    origem: "lead",
    tipo: "ligacao",
    texto: "Ligação por telefone · 3 min\nPediu o link da proposta.",
    transcricao: null,
    status: "recebida",
    apagada_em: null,
    rodada_id: rodadaId,
    id_externo: `ligacao:${conversaEleven}`,
    momento,
    criado_em: momento,
  };
}

function textoDoLead(id: string, texto: string, momento: string, rodadaId = "r1") {
  return {
    id,
    conversa_id: "c1",
    conexao_id: CONEXAO,
    direcao: "entrada",
    origem: "lead",
    tipo: "texto",
    texto,
    transcricao: null,
    status: "recebida",
    apagada_em: null,
    rodada_id: rodadaId,
    id_externo: `wamid.${id}`,
    momento,
    criado_em: momento,
  };
}

function tabelas(mensagens: Record<string, unknown>[]) {
  return {
    conversas: [{ id: "c1", contato_id: "k1", conexao_id: CONEXAO }],
    contatos: [
      {
        id: "k1",
        nome: "Ana",
        nome_whatsapp: null,
        telefone: NUMERO_A,
        email: null,
        empresa: null,
        resumo_nina: null,
        etapa_id: null,
      },
    ],
    contexto_versoes: [{ id: 2, empresa_oferta: "Loja Exemplo", itens: [] }],
    etapas: [],
    mensagens,
    ia_chaves: [{ id: "ch1", finalidade: "resposta", status: "ativa" }],
    ia_precos: [],
  };
}

/** O modelo falso: guarda os pedidos e, em cada um, o destino preso naquele instante. */
function modeloCom(mundo: Mundo, bolhas = ["Aqui está o link: https://x.y"]) {
  const pedidos: unknown[] = [];
  const presoNoModelo: unknown[] = [];
  estado.modelo = new MockLanguageModelV4({
    doGenerate: async (o) => {
      pedidos.push(o.prompt);
      presoNoModelo.push(structuredClone(mundo.rodadas.get("r1")?.presa ?? null));
      return passoFerramenta("responder", { bolhas }) as never;
    },
  });
  return { pedidos, presoNoModelo };
}

function rpc(nome: string) {
  return banco.rpcs.filter((r) => r.nome === nome);
}

/**
 * As ligações do mundo na tabela de hoje, com o canal (como o banco as guarda): a ligação por
 * telefone concluída tem o encerrada_em do fim, e seria elegível se fosse lida como do WhatsApp.
 */
function espelhar(mundo: Mundo) {
  banco.tabelas["ligacoes"] = mundo.ligacoes.map((l) => ({
    id: l.id,
    id_externo: l.idExterno,
    canal: l.canal,
    status: l.status,
    passou_equipe: l.passouEquipe,
    encerrada_em: l.encerradaEm ?? l.marcoFimEm,
    atualizado_em: l.marcoFimEm ?? l.atualizadoEm,
  }));
}

/**
 * As consultas à tabela ligacoes pelos registros da rodada (as colunas de cada select; a do
 * histórico, pela mensagem, fica de fora). Com `erro`, toda consulta à tabela devolve o erro do
 * banco. Desfeito no fim do teste.
 */
function vigiarLigacoes(erro?: { code: string; message: string }) {
  const colunas: string[] = [];
  const original = supabaseFalso.from;
  const espiao = vi.spyOn(supabaseFalso, "from").mockImplementation((tabela: string) => {
    const q = original(tabela);
    if (tabela !== "ligacoes") return q;
    type Selecionar = (c?: string, o?: { count?: string; head?: boolean }) => unknown;
    const consulta = q as unknown as { select: Selecionar };
    const select = consulta.select;
    consulta.select = (c, o) => {
      if (!c?.includes("mensagem_id")) colunas.push(c ?? "*");
      if (!erro) return select(c, o);
      const falho = {
        in: () => falho,
        eq: () => falho,
        then: (ok: (r: unknown) => unknown) =>
          Promise.resolve({ data: null, error: erro }).then(ok),
      };
      return falho;
    };
    return q;
  });
  onTestFinished(() => espiao.mockRestore());
  return colunas;
}

/** O registro de uma ligação pelo WhatsApp (tipo ligacao, com a conexão), ligado à rodada. */
function registroWhatsapp(id: string, conversaEleven: string, momento: string) {
  return { ...bolha(id, conversaEleven, momento), conexao_id: CONEXAO };
}

/**
 * O mundo com a Ana (um número só, o A) e a ligação por telefone autorizada (o pós gravou
 * texto_depois = true para a conexão e o número A há 1 min). A rodada r1 está rodando.
 */
function ligacaoAutorizada(): { mundo: Mundo; portas: PortasTelefone } {
  const { mundo, portas } = cenario();
  mundo.agoraMs = Date.parse("2026-12-03T15:00:00Z");
  mundo.conexao = { ...ZAPI };
  mundo.conversas.set("c1", {
    id: "c1",
    contatoId: "k1",
    nome: "Ana",
    numeros: [NUMERO_A],
    modo: "nina",
    ultimaDoLeadEm: "2026-12-03T10:00:00Z",
    destino: [{ tipo: "telefone", valor: NUMERO_A }],
    // P2-22: o vínculo do identificador e da fala com a conexão, explícito
    identificadores: [{ valor: NUMERO_A, conexaoId: CONEXAO }],
    falasDoLead: [{ conexaoId: CONEXAO, em: "2026-12-03T10:00:00Z" }],
  });
  novaLigacao(mundo, {
    idExterno: "conv_t1",
    conversaId: "c1",
    numeroExterno: NUMERO_A,
    status: "concluida",
    textoDepois: true,
    textoConexaoId: CONEXAO,
    textoNumero: NUMERO_A,
    marcoFimEm: "2026-12-03T14:59:00Z",
  });
  mundo.rodadas.set("r1", { aberta: true, presa: null, conversaId: "c1" });
  limparBanco(tabelas([bolha("b1", "conv_t1", "2026-12-03T14:59:10Z")]));
  espelhar(mundo);
  return { mundo, portas };
}

const opcoes = (mundo: Mundo, portas: PortasTelefone | null) => ({
  agora: mundo.agoraMs,
  telefone: portas,
});

beforeEach(() => {
  estado.falhas = [];
  estado.lidas = [];
  estado.modelo = null;
});

describe("a rodada pós-telefone pura (S1, W9 restrito pela Y1)", () => {
  it("entrega o preço combinado por escrito mesmo com voz configurada em Sempre", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    const fala = await import("./falar.server");
    const ler = vi.spyOn(fala, "lerConfigVoz").mockResolvedValue({ modo: "sempre", vozId: "voz" });
    const emUso = vi.spyOn(fala, "vozEmUso").mockResolvedValue(true);
    onTestFinished(() => {
      ler.mockRestore();
      emUso.mockRestore();
    });
    const preco = "O plano custa 229 reais por mês.";
    const { pedidos } = modeloCom(mundo, [preco]);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(1);
    expect(JSON.stringify(pedidos)).not.toContain("Esta resposta vai em áudio");
    expect(rpc("concluir_rodada")[0]?.args["p_respostas"]).toEqual([{ texto: preco }]);
    expect(estado.falhas).toEqual([]);
  });

  it("prende texto_conexao_id e texto_numero antes da 1ª chamada do modelo e gera", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    const { pedidos, presoNoModelo } = modeloCom(mundo);
    const colunas = vigiarLigacoes();
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(1);
    expect(presoNoModelo[0]).toEqual({ conexaoId: CONEXAO, numero: NUMERO_A });
    expect(mundo.chamadas.filter((c) => c === "prenderDestinoDaRodada")).toHaveLength(1);
    // P2-1 da revisão da integração: a consulta de hoje acha o canal; a porta lê os campos do pós
    expect(colunas).toHaveLength(1);
    expect(colunas[0]).toContain("canal");
    expect(mundo.chamadas.filter((c) => c === "ligacoesNaRodada")).toHaveLength(1);
    expect(estado.falhas).toEqual([]);
    expect(rpc("concluir_rodada")[0]?.args["p_respostas"]).toEqual([
      { texto: "Aqui está o link: https://x.y" },
    ]);
    // sem lida nem digitando, como depois da ligação pelo WhatsApp
    expect(estado.lidas).toEqual([]);
  });

  it("a conexão da resposta não é a autorizada: conclui vazia, sem prender nem chamar o modelo", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    mundo.conexao = { ...ZAPI, id: "x2" };
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
    expect(rpc("concluir_rodada")[0]?.args).toMatchObject({ p_respostas: [], p_passos: 0 });
  });

  it("a conexão apagada antes da rodada: sem_resposta", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    mundo.conexao = null;
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
    expect(rpc("concluir_rodada")[0]?.args).toMatchObject({ p_respostas: [], p_passos: 0 });
  });

  // AA7: a janela vencida tem dois casos. A seleção bloqueada (a pegar_rodadas da base não abre a
  // rodada com a janela oficial fechada; conversa-antigo.test.ts, "janela fechada no oficial", e
  // ciclo-telefone.test.ts) nem chega aqui. Estes são a rodada já escolhida que termina vazia
  describe("AA7: a rodada já escolhida que termina vazia (a janela da Meta)", () => {
    const META = { ...ZAPI, gateway: "meta" as const, oficial: true };

    it("a janela venceu entre a escolha e a geração (escolhida com 23h59, gerada com 24h01)", async () => {
      const { mundo, portas } = ligacaoAutorizada();
      mundo.conexao = { ...META };
      mundo.conversas.get("c1")!.falasDoLead = [{ conexaoId: CONEXAO, em: "2026-12-02T14:59:00Z" }];
      const { pedidos } = modeloCom(mundo);
      await responderRodada(rodada, opcoes(mundo, portas));
      expect(pedidos).toHaveLength(0);
      expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
      expect(rpc("concluir_rodada")[0]?.args).toMatchObject({ p_respostas: [], p_passos: 0 });
    });

    it("a conversa com a janela aberta pela fala em outra conexão, sem a prova desta (P1-9)", async () => {
      const { mundo, portas } = ligacaoAutorizada();
      mundo.conexao = { ...META };
      const ana = mundo.conversas.get("c1")!;
      // a ultima_do_lead_em agregada é recente (a seleção passa), mas a fala foi por outra conexão
      ana.ultimaDoLeadEm = "2026-12-03T14:00:00Z";
      ana.falasDoLead = [{ conexaoId: "outra", em: "2026-12-03T14:00:00Z" }];
      ana.identificadores = [{ valor: NUMERO_A, conexaoId: CONEXAO }];
      const { pedidos } = modeloCom(mundo);
      await responderRodada(rodada, opcoes(mundo, portas));
      expect(pedidos).toHaveLength(0);
      expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
      expect(rpc("concluir_rodada")[0]?.args).toMatchObject({ p_respostas: [], p_passos: 0 });
    });
  });

  it("Y8: a conexão apagada entre montar e prender: argumento_invalido, falha passageira, sem gerar", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    mundo.ganchos["prenderDestinoDaRodada"] = () => {
      mundo.conexao = null;
    };
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(mundo.rodadas.get("r1")?.presa).toBeNull();
    expect(estado.falhas).toEqual([{ rodada: "r1", motivo: "erro_provedor", passageiro: true }]);
    expect(rpc("concluir_rodada")).toEqual([]);
  });

  it("Y8: outro_destino não gera e falha passageira; ja_presa segue", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    mundo.rodadas.set("r1", { aberta: true, presa: { conexaoId: CONEXAO, numero: NUMERO_B } });
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(estado.falhas).toEqual([{ rodada: "r1", motivo: "erro_provedor", passageiro: true }]);

    const outra = ligacaoAutorizada();
    outra.mundo.rodadas.set("r1", {
      aberta: true,
      presa: { conexaoId: CONEXAO, numero: NUMERO_A },
      conversaId: "c1",
    });
    estado.falhas = [];
    const r = modeloCom(outra.mundo);
    await responderRodada(rodada, opcoes(outra.mundo, outra.portas));
    expect(r.pedidos).toHaveLength(1);
    expect(estado.falhas).toEqual([]);
  });

  it("Y8: rodada_invalida (a rodada já fechou) não faz nada e não grava", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    mundo.rodadas.set("r1", { aberta: false, presa: null });
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(estado.falhas).toEqual([]);
    expect(rpc("concluir_rodada")).toEqual([]);
  });

  it("P2-10: rodada_invalida com a rodada cancelada (a equipe, durante o histórico): conclui sem resposta", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    mundo.rodadas.set("r1", { aberta: false, presa: null });
    banco.tabelas["rodadas"] = [{ id: "r1", conversa_id: "c1", status: "cancelada" }];
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(estado.falhas).toEqual([]);
    expect(rpc("concluir_rodada")).toHaveLength(1);
    expect(rpc("concluir_rodada")[0]!.args).toMatchObject({ p_rodada: "r1", p_respostas: [] });
  });

  it("P2-10: rodada_invalida com a rodada que sumiu ou já concluiu: nada", async () => {
    for (const linhas of [[], [{ id: "r1", conversa_id: "c1", status: "concluida" }]]) {
      const { mundo, portas } = ligacaoAutorizada();
      mundo.rodadas.set("r1", { aberta: false, presa: null });
      banco.tabelas["rodadas"] = linhas;
      banco.rpcs.length = 0;
      const { pedidos } = modeloCom(mundo);
      await responderRodada(rodada, opcoes(mundo, portas));
      expect(pedidos).toHaveLength(0);
      expect(rpc("concluir_rodada")).toEqual([]);
    }
  });

  it("o banco fora no prender: lança (o ciclo falha a rodada como passageira), sem gerar", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    mundo.falhas.add("prenderDestinoDaRodada");
    const { pedidos } = modeloCom(mundo);
    await expect(responderRodada(rodada, opcoes(mundo, portas))).rejects.toThrow("banco_fora");
    expect(pedidos).toHaveLength(0);
  });

  it("duas ligações autorizadas na rodada: vale a mais recente", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    const c = mundo.conversas.get("c1")!;
    c.numeros = [NUMERO_A, NUMERO_B];
    // o gateway escolheria o B (o primeiro telefone), e o pós só autoriza assim
    c.destino = [
      { tipo: "telefone", valor: NUMERO_B },
      { tipo: "telefone", valor: NUMERO_A },
    ];
    c.identificadores = c.destino.map((d) => ({ valor: d.valor, conexaoId: CONEXAO }));
    novaLigacao(mundo, {
      idExterno: "conv_t2",
      conversaId: "c1",
      numeroExterno: NUMERO_B,
      status: "concluida",
      textoDepois: true,
      textoConexaoId: CONEXAO,
      textoNumero: NUMERO_B,
      marcoFimEm: "2026-12-03T14:59:30Z",
    });
    espelhar(mundo);
    banco.tabelas["mensagens"]!.push(bolha("b2", "conv_t2", "2026-12-03T14:59:40Z"));
    const { presoNoModelo } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(presoNoModelo[0]).toEqual({ conexaoId: CONEXAO, numero: NUMERO_B });
  });

  it("a bolha sem autorização (texto_depois false) ou fora dos 30 min: conclui vazia, sem rearmar", async () => {
    for (const parcial of [
      { textoDepois: false },
      { marcoFimEm: "2026-12-03T14:20:00Z" },
      { passouEquipe: true },
    ]) {
      const { mundo, portas } = ligacaoAutorizada();
      Object.assign(mundo.ligacoes[0]!, parcial);
      // a mesma ligação na tabela de hoje, elegível se fosse do WhatsApp: o canal da mesma consulta
      // a faz do telefone, e o telefone não a rearma
      banco.tabelas["ligacoes"] = [
        {
          id: mundo.ligacoes[0]!.id,
          id_externo: "conv_t1",
          canal: "telefone",
          status: "concluida",
          passou_equipe: false,
          encerrada_em: "2026-12-03T14:59:00Z",
          atualizado_em: "2026-12-03T14:59:00Z",
        },
      ];
      const { pedidos } = modeloCom(mundo);
      await responderRodada(rodada, opcoes(mundo, portas));
      expect(pedidos).toHaveLength(0);
      expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
      expect(rpc("concluir_rodada")[0]?.args).toMatchObject({ p_respostas: [], p_passos: 0 });
      expect(rpc("ligacao_rearmar_depois")).toEqual([]);
    }
  });
});

describe("AB2: a autorização nova da rodada pura, antes de gerar e no insert", () => {
  const META = { ...ZAPI, gateway: "meta" as const, oficial: true };

  it("o modo teste ligado com outro número da ficha na lista: prende, lê, e conclui vazia sem gerar", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { mundo, portas } = ligacaoAutorizada();
    // a geração segue o modo teste por ficha (Y1): a nina_atende diz sim; o banco, pelo número preso
    mundo.modoTeste = true;
    mundo.listaTeste = [NUMERO_B];
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(mundo.chamadas).toContain("prenderDestinoDaRodada");
    expect(mundo.chamadas).toContain("destinoAutorizadoDaRodada");
    expect(estado.falhas).toEqual([]);
    expect(rpc("concluir_rodada")[0]?.args).toMatchObject({ p_respostas: [], p_passos: 0 });
    expect(log).toHaveBeenCalledWith("rodada_pos_telefone", "fora_do_teste");
    log.mockRestore();
  });

  it("a janela da Meta vence entre o alcance e a leitura do banco: conclui vazia, sem gerar", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { mundo, portas } = ligacaoAutorizada();
    mundo.conexao = { ...META };
    // a fala do lead pela conexão 23h59 antes: o alcance passa, e o relógio anda até a leitura
    mundo.conversas.get("c1")!.falasDoLead = [{ conexaoId: CONEXAO, em: "2026-12-02T15:01:00Z" }];
    mundo.ganchos["destinoAutorizadoDaRodada"] = () => {
      mundo.agoraMs += 2 * 60 * 1000;
    };
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(estado.falhas).toEqual([]);
    expect(rpc("concluir_rodada")[0]?.args).toMatchObject({ p_respostas: [], p_passos: 0 });
    expect(log).toHaveBeenCalledWith("rodada_pos_telefone", "janela_fechada");
    log.mockRestore();
  });

  it("a janela perto de vencer, ainda aberta na leitura: gera e responde", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    mundo.conexao = { ...META };
    mundo.conversas.get("c1")!.falasDoLead = [{ conexaoId: CONEXAO, em: "2026-12-02T15:01:00Z" }];
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(1);
    expect(rpc("concluir_rodada")[0]?.args["p_respostas"]).toEqual([
      { texto: "Aqui está o link: https://x.y" },
    ]);
  });

  it("P2-19: o par perdido depois de prender (a conexão apagada, o número de pé): conclui vazia, sem gerar", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { mundo, portas } = ligacaoAutorizada();
    // o SQL deixa o número e zera a conexão; sem a Meta, a autorização ainda diria que pode
    mundo.ganchos["destinoAutorizadoDaRodada"] = () => {
      mundo.rodadas.get("r1")!.presa = { conexaoId: null, numero: NUMERO_A };
    };
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(estado.falhas).toEqual([]);
    expect(rpc("concluir_rodada")[0]?.args).toMatchObject({ p_respostas: [], p_passos: 0 });
    expect(log).toHaveBeenCalledWith("rodada_pos_telefone", "destino_da_ligacao_mudou");
    log.mockRestore();
  });

  it("AD2: o identificador do número sai da ficha depois de prender (sem destino): conclui vazia, sem gerar", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { mundo, portas } = ligacaoAutorizada();
    mundo.ganchos["destinoAutorizadoDaRodada"] = () => {
      mundo.conversas.get("c1")!.identificadores = [];
    };
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(rpc("concluir_rodada")[0]?.args).toMatchObject({ p_respostas: [], p_passos: 0 });
    expect(log).toHaveBeenCalledWith("rodada_pos_telefone", "destino_da_ligacao_mudou");
    log.mockRestore();
  });

  it("erro na leitura da autorização: lança (passageira pelo ciclo), sem gerar", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    mundo.falhas.add("destinoAutorizadoDaRodada");
    const { pedidos } = modeloCom(mundo);
    await expect(responderRodada(rodada, opcoes(mundo, portas))).rejects.toThrow();
    expect(pedidos).toHaveLength(0);
    expect(rpc("concluir_rodada")).toEqual([]);
  });

  it("o gatilho do insert recusa com janela_fechada: conclui vazia, sem erro_provedor nem equipe", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    banco.respostaRpc = (nome, args) => {
      if (nome !== "concluir_rodada") return { data: null, error: null };
      const vazio = Array.isArray(args["p_respostas"]) && args["p_respostas"].length === 0;
      return vazio
        ? { data: null, error: null }
        : { data: null, error: { code: "P0001", message: "janela_fechada" } };
    };
    modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(estado.falhas).toEqual([]);
    expect(rpc("concluir_rodada").map((c) => c.args["p_respostas"])).toEqual([
      [{ texto: "Aqui está o link: https://x.y" }],
      [],
    ]);
  });

  it("a conclusão vazia depois do janela_fechada também falha: lança, sem erro_provedor", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    banco.respostaRpc = (nome) =>
      nome === "concluir_rodada"
        ? { data: null, error: { code: "P0001", message: "janela_fechada" } }
        : { data: null, error: null };
    modeloCom(mundo);
    await expect(responderRodada(rodada, opcoes(mundo, portas))).rejects.toThrow(
      "banco_concluir_rodada",
    );
    expect(estado.falhas).toEqual([]);
  });

  it("a rodada normal com janela_fechada no insert segue como hoje (erro_provedor)", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    banco.tabelas["mensagens"]!.push(textoDoLead("t1", "E o preço?", "2026-12-03T14:59:20Z"));
    banco.respostaRpc = (nome) =>
      nome === "concluir_rodada"
        ? { data: null, error: { code: "P0001", message: "janela_fechada" } }
        : { data: null, error: null };
    modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
    expect(estado.falhas).toEqual([{ rodada: "r1", motivo: "erro_provedor", passageiro: false }]);
  });
});

describe("a rodada mista e a normal (Y1): respondem como hoje, sem prender", () => {
  it("a bolha autorizada com uma fala real do lead: rodada normal, com o bloco depois da ligação", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    banco.tabelas["mensagens"]!.push(textoDoLead("t1", "Manda o link?", "2026-12-03T14:59:20Z"));
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(1);
    expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
    expect(mundo.rodadas.get("r1")?.presa).toBeNull();
    expect(JSON.stringify(pedidos[0])).toContain("Depois da ligação");
    expect(rpc("concluir_rodada")[0]?.args["p_respostas"]).toEqual([
      { texto: "Aqui está o link: https://x.y" },
    ]);
  });

  it("a rodada normal, sem bolha de ligação, não lê nada da telefonia", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    banco.tabelas["mensagens"] = [textoDoLead("t1", "Oi", "2026-12-03T14:59:20Z")];
    mundo.chamadas.length = 0;
    modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(mundo.chamadas).toEqual([]);
    expect(rpc("concluir_rodada")).toHaveLength(1);
  });

  it("sem as portas (a fábrica de produção sem o adaptador): nenhuma porta é chamada", async () => {
    const { mundo } = ligacaoAutorizada();
    mundo.chamadas.length = 0;
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, null));
    await responderRodada(rodada, { agora: mundo.agoraMs });
    expect(mundo.chamadas).toEqual([]);
    // sem a telefonia, a ligação por telefone da tabela de hoje (concluída há 1 min) não vira do
    // WhatsApp: o canal é da mesma consulta, e a rodada termina vazia
    expect(banco.tabelas["ligacoes"]).toMatchObject([{ canal: "telefone", status: "concluida" }]);
    expect(pedidos).toHaveLength(0);
    expect(rpc("ligacao_rearmar_depois")).toEqual([]);
  });
});

describe("P2-1 da revisão da integração: o canal vem da consulta que já busca a ligação", () => {
  /** A rodada só com o registro de uma ligação pelo WhatsApp concluída há 1 min. */
  function depoisDoWhatsapp() {
    const t = ligacaoAutorizada();
    const tabelasDoWhatsapp = {
      ...tabelas([registroWhatsapp("w1", "conv_w1", "2026-12-03T14:59:10Z")]),
      ligacoes: [
        {
          id: "lw1",
          id_externo: "conv_w1",
          canal: "whatsapp",
          status: "concluida",
          passou_equipe: false,
          encerrada_em: "2026-12-03T14:59:00Z",
          atualizado_em: "2026-12-03T14:59:00Z",
        },
      ],
    };
    limparBanco(tabelasDoWhatsapp);
    t.mundo.chamadas.length = 0;
    return { ...t, tabelasDoWhatsapp };
  }

  it("depois de uma ligação pelo WhatsApp, com as portas e a porta fora do ar: responde igual à de sem as portas, numa consulta só, sem ler a porta", async () => {
    const { mundo, portas, tabelasDoWhatsapp } = depoisDoWhatsapp();
    const antes = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, null));
    const concluirAntes = rpc("concluir_rodada").map((r) => r.args);
    expect(antes.pedidos).toHaveLength(1);
    expect(JSON.stringify(antes.pedidos[0])).toContain("Depois da ligação");

    limparBanco(tabelasDoWhatsapp);
    mundo.falhas.add("ligacoesNaRodada");
    const colunas = vigiarLigacoes();
    const agora = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(agora.pedidos).toEqual(antes.pedidos);
    expect(rpc("concluir_rodada").map((r) => r.args)).toEqual(concluirAntes);
    expect(estado.falhas).toEqual([]);
    expect(mundo.chamadas).not.toContain("ligacoesNaRodada");
    expect(colunas).toEqual([
      "id_externo, canal, status, encerrada_em, atualizado_em, passou_equipe",
    ]);
  });

  it("a rodada vazia depois de uma ligação pelo WhatsApp que não terminou bem: sem ler a porta, e o rearme lê o canal na própria consulta", async () => {
    const { mundo, portas } = depoisDoWhatsapp();
    // fechada há mais de 30 min: não é a rodada depois da ligação (conclui vazia e confere o rearme)
    Object.assign(banco.tabelas["ligacoes"]![0]!, {
      encerrada_em: "2026-12-03T14:00:00Z",
      atualizado_em: "2026-12-03T14:00:00Z",
    });
    mundo.falhas.add("ligacoesNaRodada");
    const colunas = vigiarLigacoes();
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(rpc("concluir_rodada")[0]?.args).toMatchObject({ p_respostas: [], p_passos: 0 });
    expect(mundo.chamadas).not.toContain("ligacoesNaRodada");
    expect(colunas).toHaveLength(2);
    expect(colunas.every((c) => c.includes("canal"))).toBe(true);
  });

  it("a ligação por telefone com a porta fora do ar: lança, sem tratar a ligação como do WhatsApp", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    mundo.falhas.add("ligacoesNaRodada");
    const { pedidos } = modeloCom(mundo);
    await expect(responderRodada(rodada, opcoes(mundo, portas))).rejects.toThrow();
    expect(pedidos).toHaveLength(0);
    expect(rpc("concluir_rodada")).toEqual([]);
    expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
  });

  it("a consulta das ligações falha: lança banco_ligacoes, sem ler a porta e sem responder", async () => {
    const colunas = vigiarLigacoes({
      code: "57014",
      message: "canceling statement due to statement timeout",
    });
    for (const montar of [depoisDoWhatsapp, ligacaoAutorizada]) {
      const { mundo, portas } = montar();
      mundo.chamadas.length = 0;
      colunas.length = 0;
      const { pedidos } = modeloCom(mundo);
      await expect(responderRodada(rodada, opcoes(mundo, portas))).rejects.toThrow(
        "banco_ligacoes",
      );
      expect(pedidos).toHaveLength(0);
      expect(rpc("concluir_rodada")).toEqual([]);
      expect(mundo.chamadas).not.toContain("ligacoesNaRodada");
      expect(colunas).toHaveLength(1);
    }
  });

  // Desvio 124 do PR 2 (o P2-1 da rodada 3 do Sol na integração): só a lista que o banco devolveu
  // prova o canal e a ausência. A resposta sem representação (data null, error null), o canal fora
  // do enum e a porta que não devolve a ligação achada por telefone lançam antes do modelo (a rodada
  // falha passageira pelo ciclo), sem prender, sem concluir e nunca como ligação do WhatsApp
  describe("desvio 124 do PR 2: a leitura sem representação lança, sem gravar", () => {
    const montagens = [
      ["depois do WhatsApp", depoisDoWhatsapp],
      ["depois do telefone", ligacaoAutorizada],
    ] as const;

    for (const [nome, montar] of montagens) {
      it(`${nome}: a consulta das ligações sem representação lança fora_do_formato, sem ler a porta`, async () => {
        const { mundo, portas } = montar();
        mundo.chamadas.length = 0;
        banco.semRepresentacao = (t) => t === "ligacoes";
        const { pedidos } = modeloCom(mundo);
        await expect(responderRodada(rodada, opcoes(mundo, portas))).rejects.toThrow(
          "banco_ligacoes:fora_do_formato",
        );
        expect(pedidos).toHaveLength(0);
        expect(rpc("concluir_rodada")).toEqual([]);
        expect(mundo.chamadas).not.toContain("ligacoesNaRodada");
        expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
      });

      it(`${nome}: a ligação com um canal fora do enum lança fora_do_formato, nunca vira do WhatsApp`, async () => {
        const { mundo, portas } = montar();
        mundo.chamadas.length = 0;
        banco.tabelas["ligacoes"]![0]!["canal"] = "sip";
        const { pedidos } = modeloCom(mundo);
        await expect(responderRodada(rodada, opcoes(mundo, portas))).rejects.toThrow(
          "banco_ligacoes:fora_do_formato",
        );
        expect(pedidos).toHaveLength(0);
        expect(rpc("concluir_rodada")).toEqual([]);
        expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
      });

      it(`${nome}: as entradas da rodada sem representação lançam antes do modelo, sem prender nem concluir`, async () => {
        const { mundo, portas } = montar();
        mundo.chamadas.length = 0;
        banco.semRepresentacao = (t) => t === "mensagens";
        const { pedidos } = modeloCom(mundo);
        await expect(responderRodada(rodada, opcoes(mundo, portas))).rejects.toThrow(
          "banco_entradas:fora_do_formato",
        );
        expect(pedidos).toHaveLength(0);
        expect(rpc("concluir_rodada")).toEqual([]);
        expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
        expect(estado.lidas).toEqual([]);
      });
    }

    it("a porta que não devolve a ligação que a consulta achou por telefone (ou a devolve com outro canal): lança, sem prender nem gerar", async () => {
      for (const estragar of [
        (m: Mundo) => void (m.ligacoes.length = 0),
        (m: Mundo) => void (m.ligacoes[0]!.canal = "whatsapp"),
      ]) {
        const { mundo, portas } = ligacaoAutorizada();
        mundo.chamadas.length = 0;
        estragar(mundo);
        const { pedidos } = modeloCom(mundo);
        await expect(responderRodada(rodada, opcoes(mundo, portas))).rejects.toThrow(
          "telefone_ligacoes_na_rodada:incompleta",
        );
        expect(mundo.chamadas).toContain("ligacoesNaRodada");
        expect(pedidos).toHaveLength(0);
        expect(rpc("concluir_rodada")).toEqual([]);
        expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
      }
    });

    it("a lista vazia continua valendo: o registro sem linha em ligacoes responde como antes, sem ler a porta", async () => {
      const { mundo, portas, tabelasDoWhatsapp } = depoisDoWhatsapp();
      const semLinha = { ...tabelasDoWhatsapp, ligacoes: [] };
      limparBanco(semLinha);
      const sem = modeloCom(mundo);
      await responderRodada(rodada, opcoes(mundo, null));
      const concluirSem = rpc("concluir_rodada").map((r) => r.args);
      limparBanco(semLinha);
      const com = modeloCom(mundo);
      await responderRodada(rodada, opcoes(mundo, portas));
      expect(com.pedidos).toEqual(sem.pedidos);
      expect(rpc("concluir_rodada").map((r) => r.args)).toEqual(concluirSem);
      expect(concluirSem).toHaveLength(1);
      expect(estado.falhas).toEqual([]);
      expect(mundo.chamadas).not.toContain("ligacoesNaRodada");
    });
  });
});

// P2-2 da rodada 4 do Sol na integração: a rodada pura confere o alcance pela leitura de verdade da
// conexão ativa (a do núcleo, sobre o dublê do Supabase). A resposta sem representação lança (a
// rodada falha passageira pelo ciclo e tenta de novo), nunca conclui vazia; zero linhas de verdade
// conclui vazia, como a conexão apagada; a linha válida prende e gera, como antes.
describe("P2-2 da rodada 4: a conexão ativa da rodada pura pela leitura do núcleo", () => {
  /** A porta lê a conexão ativa pelo núcleo de verdade (a tabela conexoes do dublê). */
  async function pelaLeituraReal(portas: PortasTelefone, ativa: boolean) {
    const real = await vi.importActual<typeof import("../nucleo/conexoes.server")>(
      "../nucleo/conexoes.server",
    );
    vi.spyOn(portas.nina, "conexaoAtiva").mockImplementation(() => real.conexaoAtiva());
    banco.tabelas["conexoes"] = [
      {
        id: CONEXAO,
        gateway: "zapi",
        id_externo: "inst",
        parametros: {},
        segredos: {},
        oficial: false,
        ativa,
      },
    ];
  }

  it("sem representação: lança fora_do_formato, sem concluir vazia, sem prender nem gerar", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    await pelaLeituraReal(portas, true);
    banco.semRepresentacao = (t) => t === "conexoes";
    const { pedidos } = modeloCom(mundo);
    await expect(responderRodada(rodada, opcoes(mundo, portas))).rejects.toThrow(
      "banco_ler_conexao:fora_do_formato",
    );
    expect(pedidos).toHaveLength(0);
    expect(rpc("concluir_rodada")).toEqual([]);
    expect(estado.falhas).toEqual([]);
    expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
    expect(mundo.rodadas.get("r1")?.presa).toBeNull();
  });

  it("zero linhas de verdade (nenhuma conexão ativa): conclui vazia, sem prender nem gerar", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    await pelaLeituraReal(portas, false);
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(0);
    expect(mundo.chamadas).not.toContain("prenderDestinoDaRodada");
    expect(rpc("concluir_rodada")[0]?.args).toMatchObject({ p_respostas: [], p_passos: 0 });
  });

  it("a linha válida: prende e gera, como antes", async () => {
    const { mundo, portas } = ligacaoAutorizada();
    await pelaLeituraReal(portas, true);
    const { pedidos, presoNoModelo } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(1);
    expect(presoNoModelo[0]).toEqual({ conexaoId: CONEXAO, numero: NUMERO_A });
    expect(estado.falhas).toEqual([]);
    expect(rpc("concluir_rodada")[0]?.args["p_respostas"]).toEqual([
      { texto: "Aqui está o link: https://x.y" },
    ]);
  });
});

describe("as exclusões do inventário (seção 7.2)", () => {
  /**
   * A rodada r1 só leu a resposta ao pedido de permissão (a retomada). Antes dela: a fala do lead
   * pelo WhatsApp sem resposta (rodada r0, concluída) e, depois, a bolha de uma ligação por telefone
   * consumida (rodada r0b, suprimida).
   */
  function retomada() {
    const t = ligacaoAutorizada();
    banco.tabelas["mensagens"] = [
      textoDoLead("t0", "Quanto custa?", "2026-12-03T14:00:00Z", "r0"),
      bolha("b0", "conv_t1", "2026-12-03T14:30:00Z", "r0b"),
      {
        ...textoDoLead("p1", "Permitiu ligações por 7 dias", "2026-12-03T14:59:20Z"),
        tipo: "permissao_ligacao",
      },
    ];
    banco.tabelas["rodadas"] = [
      { id: "r0", conversa_id: "c1", status: "concluida" },
      { id: "r0b", conversa_id: "c1", status: "suprimida" },
    ];
    return t;
  }

  it("falaSemResposta ignora a bolha do telefone: a fala do WhatsApp de antes é retomada", async () => {
    const { mundo, portas } = retomada();
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, portas));
    expect(pedidos).toHaveLength(1);
    expect(JSON.stringify(pedidos[0])).toContain("Quanto custa?");
  });

  it("sem as portas, a mesma conversa segue a regra de hoje (a bolha é a última, e a rodada dela foi suprimida)", async () => {
    const { mundo } = retomada();
    const { pedidos } = modeloCom(mundo);
    await responderRodada(rodada, opcoes(mundo, null));
    expect(pedidos).toHaveLength(0);
  });
});
