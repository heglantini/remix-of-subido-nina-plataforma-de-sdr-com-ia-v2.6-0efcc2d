// @vitest-environment node
// A reconciliação de quem atende (seção 9.9, U5 e W3): a vez, a conferência antes de cada mutação,
// o PATCH incerto e a desmontagem no meio. Sobre os dublês (o mundo e a ElevenLabs falsa).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ativarLinhaLogica,
  conferirLinhaLogica,
  desativarLinhaLogica,
  estadoLinhaLogica,
  tentarDeNovoLinhaLogica,
} from "../configuracao/linha.server";
import { adicionarAgente, cenario, CTX, type AgenteNoMundo } from "./__testes__/mundo";
import {
  divergenciaNoTronco,
  encerrarMutacaoNoAtende,
  garantirMudancaNoAtende,
  marcarMudancaNoAtende,
  reconciliarAtende,
  reconciliarNoWorker,
} from "./atende.server";
import { FOLGA_CORTE_MS } from "../nucleo/prazo";
import { PRAZO_PATCH_MS, VEZ_MS } from "./operacoes.server";
import { ERROS_ATENDE_QUE_CONTINUAM, type FormularioLinha, type RecursoMutacao } from "./tipos";

const TWILIO: FormularioLinha = {
  numero: "+55 48 3333-4444",
  nomeEmpresa: "Loja Exemplo",
  provedor: "twilio",
  twilio: { accountSid: "AC0123456789abcdef0123456789abcdef", authToken: "f".repeat(32) },
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A linha ativa com dois Receptivos (Ana atende, Bia não), os dois com gêmeo. */
async function linhaAtiva() {
  const c = cenario();
  const ana = adicionarAgente(c.mundo, { atende: true, nome: "Ana" });
  const bia = adicionarAgente(c.mundo, { nome: "Bia" });
  const r = await ativarLinhaLogica(CTX, TWILIO, c.portas);
  if (!r.ok || r.estado.situacao !== "ativa") throw new Error(JSON.stringify(r));
  const numeroId = c.mundo.linha!.idExterno!;
  const gemeo = (a: AgenteNoMundo) => c.mundo.agentes.find((x) => x.id === a.id)!.linhaIdExterno!;
  const noNumero = () => c.eleven.estado.numeros.get(numeroId)!.agent_id;
  const escolher = async (a: AgenteNoMundo) =>
    c.mundo.banco.atender(a.id, c.mundo.linha!.parametros.atualizadaEm);
  return { ...c, ana, bia, numeroId, gemeo, noNumero, escolher };
}

describe("reconciliarAtende", () => {
  it("aponta, confirma pelo GET e só então desliga atendePendente", async () => {
    const t = await linhaAtiva();
    expect(await t.escolher(t.bia)).toBe("ok");
    expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
    // a telefone_atender nunca grava o espelho
    expect(t.mundo.linha!.parametros.eleven.agenteId).toBe(t.gemeo(t.ana));
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r.ok).toBe(true);
    expect(t.noNumero()).toBe(t.gemeo(t.bia));
    expect(t.mundo.linha!.parametros).toMatchObject({
      atendePendente: false,
      reconciliando: null,
      eleven: { agenteId: t.gemeo(t.bia) },
    });
  });

  it("só quem tem a vez faz PATCH: a segunda devolve em andamento", async () => {
    const t = await linhaAtiva();
    await t.escolher(t.bia);
    let segunda: Awaited<ReturnType<typeof reconciliarAtende>> | null = null;
    t.eleven.falhar("PATCH", "/v1/convai/phone-numbers/", () => {
      void reconciliarAtende(t.portas, { chave: "chave-voz" }).then((r) => (segunda = r));
      return null;
    });
    const antes = t.eleven.pedidosDe("PATCH", "/phone-numbers/").length;
    expect((await reconciliarAtende(t.portas, { chave: "chave-voz" })).ok).toBe(true);
    await vi.waitFor(() => expect(segunda).not.toBeNull());
    expect(segunda).toMatchObject({ ok: false, motivo: "em_andamento" });
    expect(t.eleven.pedidosDe("PATCH", "/phone-numbers/").length).toBe(antes + 1);
  });

  it("duas escolhas em paralelo: o número termina no agente do banco", async () => {
    const t = await linhaAtiva();
    await t.escolher(t.bia);
    // enquanto a primeira aponta para a Bia, alguém volta para a Ana
    t.eleven.falhar("PATCH", "/v1/convai/phone-numbers/", () => {
      void t.escolher(t.ana);
      return null;
    });
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r).toMatchObject({ ok: true, agenteId: t.ana.id });
    expect(t.noNumero()).toBe(t.gemeo(t.ana));
    expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
  });

  it("W3: PATCH sem resposta e aplicado fora de ordem; só um GET depois do prazo confirma", async () => {
    const t = await linhaAtiva();
    await t.escolher(t.bia);
    // o PATCH para a Bia some na rede (o efeito fica incerto)
    t.eleven.falhar("PATCH", "/v1/convai/phone-numbers/", "rede");
    const r1 = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r1).toMatchObject({ ok: false, motivo: "incerto", canal: "telefone" });
    const g = t.mundo.linha!.parametros;
    expect(g.atendePendente).toBe(true);
    // a vez não é limpa: vence sozinha, depois do prazo do PATCH incerto
    expect(Date.parse(g.reconciliando!.ate)).toBeGreaterThanOrEqual(
      t.mundo.agoraMs + PRAZO_PATCH_MS,
    );
    t.mundo.agoraMs += PRAZO_PATCH_MS + 1;
    expect(await reconciliarAtende(t.portas, { chave: "chave-voz" })).toMatchObject({
      motivo: "em_andamento",
    });
    // o PATCH velho chega fora de ordem e deixa o número no agente anterior
    t.eleven.estado.numeros.get(t.numeroId)!.agent_id = t.gemeo(t.ana);
    t.mundo.agoraMs += VEZ_MS;
    const r2 = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r2.ok).toBe(true);
    expect(t.noNumero()).toBe(t.gemeo(t.bia));
    expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
  });

  it("W3: a desativação entre a leitura e a criação do gêmeo: nada é criado", async () => {
    const t = await linhaAtiva();
    const nova = adicionarAgente(t.mundo, { nome: "Carla" });
    await t.mundo.banco.atender(nova.id, t.mundo.linha!.parametros.atualizadaEm);
    t.mundo.ganchos["listarGemeos"] = async () => {
      expect(await t.mundo.banco.desativarLinha(t.mundo.linha!.id, null)).toBe("desativando");
    };
    const antes = t.eleven.contagem().agentes;
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r).toMatchObject({ ok: false, motivo: "linha_mudou" });
    expect(t.eleven.contagem().agentes).toBe(antes);
    expect(t.eleven.pedidosDe("POST", "/agents/create")).toHaveLength(2);
    // a vez não é limpa: a desmontagem espera ela vencer
    expect(t.mundo.linha!.parametros.reconciliando).not.toBeNull();
  });

  it("W3: a desmontagem com a vez ocupada vai a com_pendencias (vez_ocupada) e retoma depois", async () => {
    const t = await linhaAtiva();
    await t.escolher(t.bia);
    // a reconciliação para com o PATCH incerto e segura a vez
    t.eleven.falhar("PATCH", "/v1/convai/phone-numbers/", "rede");
    expect((await reconciliarAtende(t.portas, { chave: "chave-voz" })).ok).toBe(false);
    const dono = t.mundo.linha!.parametros.reconciliando!.dono;
    const deletes = t.eleven.pedidosDe("DELETE", "/").length;
    const d = await desativarLinhaLogica(CTX, t.portas);
    expect(d).toMatchObject({ ok: true, estado: { situacao: "com_pendencias" } });
    expect(t.mundo.linha!.parametros.pendencias).toContain("vez_ocupada");
    // nada saiu, e a vez continua de quem a tinha
    expect(t.eleven.pedidosDe("DELETE", "/").length).toBe(deletes);
    expect(t.mundo.linha!.parametros.reconciliando!.dono).toBe(dono);
    // depois que a vez vence, o "Tentar de novo" desmonta
    t.mundo.agoraMs += VEZ_MS;
    const r = await tentarDeNovoLinhaLogica(CTX, t.portas);
    expect(r).toMatchObject({ ok: true, estado: { situacao: "pronta" } });
    expect(t.mundo.linha).toBeNull();
  });

  it("W3 e P2-3: a desativação durante a criação do gêmeo: o gêmeo novo fica em criados, para a desmontagem, e o número não recebe PATCH", async () => {
    const t = await linhaAtiva();
    const nova = adicionarAgente(t.mundo, { nome: "Carla" });
    await t.mundo.banco.atender(nova.id, t.mundo.linha!.parametros.atualizadaEm);
    t.eleven.falhar("POST", "/agents/create", () => {
      const l = t.mundo.linha!;
      l.situacao = "desativando";
      l.parametros.atualizadaEm = new Date(Date.parse(l.parametros.atualizadaEm) + 1).toISOString();
      return null;
    });
    const patches = t.eleven.pedidosDe("PATCH", "/phone-numbers/").length;
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r.ok).toBe(false);
    const criado = t.eleven.pedidosDe("POST", "/agents/create").length;
    expect(criado).toBe(3);
    // sem a vez certa, o gêmeo não vai para linha_id_externo, mas entra em criados (com a trava da
    // linha), e a desmontagem em curso o apaga junto
    expect(t.eleven.pedidosDe("DELETE", "/v1/convai/agents/")).toHaveLength(0);
    const novo = t.eleven.pedidosDe("POST", "/agents/create").length;
    expect(novo).toBe(3);
    expect(t.mundo.linha!.parametros.criados.filter((c) => c.tipo === "agente")).toHaveLength(3);
    expect(t.eleven.pedidosDe("PATCH", "/phone-numbers/").length).toBe(patches);
    expect(t.mundo.agentes.find((a) => a.id === nova.id)!.linhaIdExterno).toBeNull();
  });

  it("W3: o gêmeo que falta é criado com a vez e entra em criados", async () => {
    const t = await linhaAtiva();
    const nova = adicionarAgente(t.mundo, { nome: "Carla" });
    await t.mundo.banco.atender(nova.id, t.mundo.linha!.parametros.atualizadaEm);
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r.ok).toBe(true);
    const gemeo = t.gemeo(nova);
    expect(gemeo).toBeTruthy();
    expect(t.mundo.linha!.parametros.criados).toContainEqual({ tipo: "agente", id: gemeo });
    expect(t.noNumero()).toBe(gemeo);
  });

  it("W3: sem tempo para o pedido (o worker no fim da passada), nem toma a vez", async () => {
    const t = await linhaAtiva();
    await t.escolher(t.bia);
    const antes = t.mundo.linha!.parametros.atualizadaEm;
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz", restaMs: 20_000 });
    expect(r).toMatchObject({ ok: false, motivo: "sem_tempo" });
    expect(t.mundo.linha!.parametros.atualizadaEm).toBe(antes);
    expect(t.noNumero()).toBe(t.gemeo(t.ana));
  });

  it("com a linha fora de ativa, o número não recebe PATCH", async () => {
    const t = await linhaAtiva();
    await t.escolher(t.bia);
    t.mundo.linha!.situacao = "com_pendencias";
    const patches = t.eleven.pedidosDe("PATCH", "/phone-numbers/").length;
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r.ok).toBe(true);
    expect(t.eleven.pedidosDe("PATCH", "/phone-numbers/").length).toBe(patches);
    expect(t.noNumero()).toBe(t.gemeo(t.ana));
  });
});

describe("reconciliarNoWorker (seção 9.6, ao lado das presas)", () => {
  const limite = (ms: number) => Date.now() + ms;

  it("com atendePendente e a vez livre, reconcilia com o prazo da passada", async () => {
    const t = await linhaAtiva();
    await t.escolher(t.bia);
    expect(await reconciliarNoWorker({ limiteMs: limite(60_000), portas: t.portas })).toBe("ok");
    expect(t.noNumero()).toBe(t.gemeo(t.bia));
    expect(t.mundo.linha!.parametros).toMatchObject({ atendePendente: false, reconciliando: null });
  });

  it("sem atendePendente, nada é pedido nem gravado", async () => {
    const t = await linhaAtiva();
    const antes = t.mundo.linha!.parametros.atualizadaEm;
    const patches = t.eleven.pedidosDe("PATCH", "/phone-numbers/").length;
    const chamadas = t.mundo.chamadas.length;
    expect(await reconciliarNoWorker({ limiteMs: limite(60_000), portas: t.portas })).toBe("nada");
    expect(t.mundo.linha!.parametros.atualizadaEm).toBe(antes);
    expect(t.eleven.pedidosDe("PATCH", "/phone-numbers/").length).toBe(patches);
    // só a leitura da linha e, desde a AH1, a da identidade (a conexão, os agentes e os gêmeos),
    // sem gravar nada: a identidade é a confirmada
    const depois = t.mundo.chamadas.slice(chamadas);
    expect(depois[0]).toBe("lerLinha");
    expect([...depois.slice(1)].sort()).toEqual(["canalMeta", "listarAgentes", "listarGemeos"]);
  });

  it("com a vez ocupada, devolve em andamento sem ler a chave nem pedir nada", async () => {
    const t = await linhaAtiva();
    await t.escolher(t.bia);
    const g = t.mundo.linha!.parametros;
    t.mundo.linha!.parametros = {
      ...g,
      reconciliando: { ate: new Date(t.mundo.agoraMs + 60_000).toISOString(), dono: "outra" },
    };
    const patches = t.eleven.pedidosDe("PATCH", "/phone-numbers/").length;
    const chaves = t.mundo.chamadas.filter((x) => x === "chaveDaVoz").length;
    expect(await reconciliarNoWorker({ limiteMs: limite(60_000), portas: t.portas })).toBe(
      "em_andamento",
    );
    expect(t.eleven.pedidosDe("PATCH", "/phone-numbers/").length).toBe(patches);
    expect(t.mundo.chamadas.filter((x) => x === "chaveDaVoz").length).toBe(chaves);
  });

  it("no fim da passada (W3), não toma a vez: atendePendente fica para a próxima", async () => {
    const t = await linhaAtiva();
    await t.escolher(t.bia);
    const antes = t.mundo.linha!.parametros.atualizadaEm;
    expect(await reconciliarNoWorker({ limiteMs: limite(20_000), portas: t.portas })).toBe(
      "sem_tempo",
    );
    expect(t.mundo.linha!.parametros).toMatchObject({ atendePendente: true, atualizadaEm: antes });
    expect(t.noNumero()).toBe(t.gemeo(t.ana));
  });

  it("sem as portas, não lê nada; com o banco fora, não lança", async () => {
    expect(await reconciliarNoWorker({ limiteMs: limite(60_000), portas: null })).toBe("nada");
    const t = await linhaAtiva();
    await t.escolher(t.bia);
    t.mundo.falhas.add("lerLinha");
    expect(await reconciliarNoWorker({ limiteMs: limite(60_000), portas: t.portas })).toBe(
      "falhou",
    );
  });

  it("com a linha fora de ativa e sem a Meta, não reconcilia (a ativação acerta no fim dela)", async () => {
    const t = await linhaAtiva();
    await t.escolher(t.bia);
    t.mundo.linha!.situacao = "com_pendencias";
    expect(await reconciliarNoWorker({ limiteMs: limite(60_000), portas: t.portas })).toBe("nada");
    expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
  });
});

describe("P2-3: a vez conferida imediatamente antes de cada pedido", () => {
  it("o relógio passa da vez durante as leituras do contexto: o POST do gêmeo não começa", async () => {
    const t = await linhaAtiva();
    const nova = adicionarAgente(t.mundo, { nome: "Carla" });
    await t.mundo.banco.atender(nova.id, t.mundo.linha!.parametros.atualizadaEm);
    const criados = t.mundo.linha!.parametros.criados.length;
    // a leitura lenta do contexto consome a vez inteira
    t.mundo.ganchos["contexto"] = () => {
      t.mundo.agoraMs += VEZ_MS;
    };
    const posts = t.eleven.pedidosDe("POST", "/agents/create").length;
    const patches = t.eleven.pedidosDe("PATCH", "/phone-numbers/").length;
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r.ok).toBe(false);
    expect(t.mundo.chamadas).toContain("contexto");
    expect(t.eleven.pedidosDe("POST", "/agents/create")).toHaveLength(posts);
    expect(t.eleven.pedidosDe("PATCH", "/phone-numbers/")).toHaveLength(patches);
    expect(t.mundo.linha!.parametros.criados).toHaveLength(criados);
    expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
  });

  it("o prazo do POST com a folga não cabe no resto da vez: não começa", async () => {
    const t = await linhaAtiva();
    const nova = adicionarAgente(t.mundo, { nome: "Carla" });
    await t.mundo.banco.atender(nova.id, t.mundo.linha!.parametros.atualizadaEm);
    // sobra menos que o prazo do POST mais a folga
    t.mundo.ganchos["contexto"] = () => {
      t.mundo.agoraMs += VEZ_MS - PRAZO_PATCH_MS;
    };
    const posts = t.eleven.pedidosDe("POST", "/agents/create").length;
    expect((await reconciliarAtende(t.portas, { chave: "chave-voz" })).ok).toBe(false);
    expect(t.eleven.pedidosDe("POST", "/agents/create")).toHaveLength(posts);
  });

  it("registro tardio: a vez vence durante o POST; o gêmeo entra em criados, sem linha_id_externo, e a desmontagem o alcança", async () => {
    const t = await linhaAtiva();
    const nova = adicionarAgente(t.mundo, { nome: "Carla" });
    await t.mundo.banco.atender(nova.id, t.mundo.linha!.parametros.atualizadaEm);
    let gemeo = "";
    const patches = t.eleven.pedidosDe("PATCH", "/phone-numbers/").length;
    t.eleven.falhar("POST", "/agents/create", () => {
      t.mundo.agoraMs += VEZ_MS;
      return null;
    });
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r.ok).toBe(false);
    const agentes = t.mundo.linha!.parametros.criados.filter((c) => c.tipo === "agente");
    expect(agentes).toHaveLength(3);
    gemeo = agentes[2]!.id;
    expect(t.eleven.estado.agentes.has(gemeo)).toBe(true);
    expect(t.mundo.agentes.find((a) => a.id === nova.id)!.linhaIdExterno).toBeNull();
    expect(t.eleven.pedidosDe("DELETE", "/")).toHaveLength(0);
    expect(t.eleven.pedidosDe("PATCH", "/phone-numbers/")).toHaveLength(patches);
    // a desmontagem depois apaga o registrado tarde
    t.mundo.agoraMs += VEZ_MS;
    const d = await desativarLinhaLogica(CTX, t.portas);
    expect(d.ok).toBe(true);
    expect(t.eleven.estado.agentes.has(gemeo)).toBe(false);
    expect(t.mundo.linha).toBeNull();
  });
});

describe("P2-2: todos os canais vivos, cada um com o seu estado", () => {
  const TRONCO = "phnum_meta";
  const limite = (ms: number) => Date.now() + ms;

  /** A linha ativa e as ligações pelo WhatsApp ativas: Ana atende (agent_a na Meta), Bia (agent_b). */
  async function comDoisCanais(o: { metaAntes?: boolean } = {}) {
    const c = cenario();
    const ana = adicionarAgente(c.mundo, { atende: true, nome: "Ana", idExterno: "agent_a" });
    const bia = adicionarAgente(c.mundo, { nome: "Bia", idExterno: "agent_b" });
    const ligarMeta = () => {
      c.mundo.meta = { conexaoId: "cx_1", troncoId: TRONCO, agenteNoTronco: "agent_a" };
      c.eleven.estado.numeros.set(TRONCO, {
        phone_number_id: TRONCO,
        phone_number: "+5511999990000",
        label: null,
        provider: "sip_trunk",
        agent_id: "agent_a",
      });
    };
    if (o.metaAntes !== false) ligarMeta();
    const r = await ativarLinhaLogica(CTX, TWILIO, c.portas);
    if (!r.ok || r.estado.situacao !== "ativa") throw new Error(JSON.stringify(r));
    const gemeo = (a: AgenteNoMundo) => c.mundo.agentes.find((x) => x.id === a.id)!.linhaIdExterno!;
    const noNumero = () => c.eleven.estado.numeros.get(c.mundo.linha!.idExterno!)!.agent_id;
    const noTronco = () => c.eleven.estado.numeros.get(TRONCO)?.agent_id;
    const escolher = async (a: AgenteNoMundo) =>
      c.mundo.banco.atender(a.id, c.mundo.linha!.parametros.atualizadaEm);
    return { ...c, ana, bia, gemeo, noNumero, noTronco, escolher, ligarMeta };
  }

  it("os dois confirmam: o número e o tronco no escolhido, o espelho e os dois estados gravados", async () => {
    const t = await comDoisCanais();
    await t.escolher(t.bia);
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r).toMatchObject({
      ok: true,
      canais: {
        telefone: { estado: "confirmado", agenteId: t.bia.id, erro: null },
        whatsapp: { estado: "confirmado", agenteId: t.bia.id, erro: null },
      },
    });
    expect(t.noNumero()).toBe(t.gemeo(t.bia));
    expect(t.noTronco()).toBe("agent_b");
    expect(t.mundo.meta!.agenteNoTronco).toBe("agent_b");
    expect(t.mundo.linha!.parametros).toMatchObject({
      atendePendente: false,
      reconciliando: null,
      canais: { telefone: { estado: "confirmado" }, whatsapp: { estado: "confirmado" } },
    });
  });

  it("a Meta falha: o número confirma, os estados ficam gravados, atendePendente continua; o worker termina depois", async () => {
    const t = await comDoisCanais();
    await t.escolher(t.bia);
    t.eleven.falhar("PATCH", `/phone-numbers/${TRONCO}`, { status: 503 });
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r).toMatchObject({ ok: false, motivo: "incerto", canal: "whatsapp" });
    expect(t.noNumero()).toBe(t.gemeo(t.bia));
    expect(t.noTronco()).toBe("agent_a");
    const g = t.mundo.linha!.parametros;
    expect(g.atendePendente).toBe(true);
    expect(g.canais).toMatchObject({
      telefone: { estado: "confirmado", agenteId: t.bia.id },
      whatsapp: { estado: "erro", agenteId: t.bia.id, erro: "incerto" },
    });
    // o número já está no gêmeo dela: o espelho acompanha
    expect(g.eleven.agenteId).toBe(t.gemeo(t.bia));
    // a passada seguinte do worker, sem nova ligação, depois que a vez vence
    t.mundo.agoraMs += VEZ_MS;
    expect(await reconciliarNoWorker({ limiteMs: limite(60_000), portas: t.portas })).toBe("ok");
    expect(t.noTronco()).toBe("agent_b");
    expect(t.mundo.meta!.agenteNoTronco).toBe("agent_b");
    expect(t.mundo.linha!.parametros).toMatchObject({
      atendePendente: false,
      canais: { whatsapp: { estado: "confirmado", agenteId: t.bia.id } },
    });
  });

  it("o número falha e o tronco ainda é tentado; o Conferir recupera depois", async () => {
    const t = await comDoisCanais();
    await t.escolher(t.bia);
    const numeroId = t.mundo.linha!.idExterno!;
    t.eleven.falhar("PATCH", `/phone-numbers/${numeroId}`, { status: 503 });
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r).toMatchObject({ ok: false, canal: "telefone" });
    expect(t.noTronco()).toBe("agent_b");
    expect(t.mundo.linha!.parametros).toMatchObject({
      atendePendente: true,
      canais: {
        telefone: { estado: "erro", agenteId: t.bia.id },
        whatsapp: { estado: "confirmado", agenteId: t.bia.id },
      },
    });
    t.mundo.agoraMs += VEZ_MS;
    const d = await conferirLinhaLogica(CTX, t.portas);
    expect(d.ok).toBe(true);
    expect(t.noNumero()).toBe(t.gemeo(t.bia));
    expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
  });

  it("o espelho da Meta que não grava fica como erro do canal", async () => {
    const t = await comDoisCanais();
    await t.escolher(t.bia);
    t.portas.nina.espelharMeta = async () => false;
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r).toMatchObject({ ok: false, motivo: "nao_confirmou", canal: "whatsapp" });
    expect(t.mundo.linha!.parametros.canais.whatsapp).toMatchObject({ estado: "erro" });
    expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
  });

  it("o tronco da Meta some no meio: sai da conta, sem PATCH, e o número confirma sozinho", async () => {
    const t = await comDoisCanais();
    await t.escolher(t.bia);
    // a desmontagem das ligações pelo WhatsApp entre o número e o tronco
    let leituras = 0;
    const patches = t.eleven.pedidosDe("PATCH", `/phone-numbers/${TRONCO}`).length;
    const canalMeta = t.portas.nina.canalMeta.bind(t.portas.nina);
    t.portas.nina.canalMeta = async () => {
      leituras += 1;
      if (leituras === 2) t.mundo.meta = null;
      return canalMeta();
    };
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r).toMatchObject({ ok: true, canais: { telefone: { estado: "confirmado" } } });
    expect(r.canais.whatsapp).toBeUndefined();
    expect(t.eleven.pedidosDe("PATCH", `/phone-numbers/${TRONCO}`)).toHaveLength(patches);
    expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
  });

  it("um Atender no meio da ativação da linha: o fim dela leva o número e o tronco ao escolhido", async () => {
    const c = cenario();
    adicionarAgente(c.mundo, { atende: true, nome: "Ana", idExterno: "agent_a" });
    const bia = adicionarAgente(c.mundo, { nome: "Bia", idExterno: "agent_b" });
    c.mundo.meta = { conexaoId: "cx_1", troncoId: TRONCO, agenteNoTronco: "agent_a" };
    c.eleven.estado.numeros.set(TRONCO, {
      phone_number_id: TRONCO,
      phone_number: "+5511999990000",
      label: null,
      provider: "sip_trunk",
      agent_id: "agent_a",
    });
    // a telefone_atender grava Bia enquanto a ativação importa o número
    c.eleven.falhar("POST", "/v1/convai/phone-numbers", () => {
      void c.mundo.banco.atender(bia.id, c.mundo.linha!.parametros.atualizadaEm);
      return null;
    });
    const r = await ativarLinhaLogica(CTX, TWILIO, c.portas);
    expect(r).toMatchObject({ ok: true, estado: { situacao: "ativa" } });
    const gemeoBia = c.mundo.agentes.find((a) => a.id === bia.id)!.linhaIdExterno;
    expect(c.eleven.estado.numeros.get(c.mundo.linha!.idExterno!)!.agent_id).toBe(gemeoBia);
    expect(c.eleven.estado.numeros.get(TRONCO)!.agent_id).toBe("agent_b");
    expect(c.mundo.meta!.agenteNoTronco).toBe("agent_b");
    expect(c.mundo.linha!.parametros.atendePendente).toBe(false);
  });

  it("um Atender durante a desmontagem da linha: em andamento, e o fim dela leva o tronco da Meta", async () => {
    const t = await comDoisCanais();
    let noMeio: Awaited<ReturnType<typeof reconciliarAtende>> | null = null;
    let uma = true;
    t.eleven.falhar("DELETE", "/v1/convai/phone-numbers/", () => {
      if (!uma) return null;
      uma = false;
      // o Atender de Bia com a desmontagem segurando a vez
      t.mundo.ganchos["zerarGemeos"] = async () => {
        await t.escolher(t.bia);
        noMeio = await reconciliarAtende(t.portas, { chave: "chave-voz" });
      };
      return null;
    });
    const d = await desativarLinhaLogica(CTX, t.portas);
    expect(d).toMatchObject({ ok: true, estado: { situacao: "pronta" } });
    expect(noMeio).toMatchObject({ ok: false, motivo: "em_andamento" });
    expect(t.mundo.linha).toBeNull();
    // sem a linha, o fim da desmontagem levou só o tronco, sem a vez
    expect(t.noTronco()).toBe("agent_b");
    expect(t.mundo.meta!.agenteNoTronco).toBe("agent_b");
  });

  it("sem a linha e com o tronco já no escolhido: só o GET e o espelho, sem PATCH", async () => {
    const t = await comDoisCanais();
    t.mundo.linha = null;
    const patches = t.eleven.pedidosDe("PATCH", `/phone-numbers/${TRONCO}`).length;
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r).toMatchObject({
      ok: true,
      linha: null,
      canais: { whatsapp: { estado: "confirmado" } },
    });
    expect(t.eleven.pedidosDe("PATCH", `/phone-numbers/${TRONCO}`)).toHaveLength(patches);
  });

  it("a linha em com_pendencias com a Meta: o worker leva só o tronco", async () => {
    const t = await comDoisCanais();
    await t.escolher(t.bia);
    t.mundo.linha!.situacao = "com_pendencias";
    const numero = t.noNumero();
    expect(await reconciliarNoWorker({ limiteMs: limite(60_000), portas: t.portas })).toBe("ok");
    expect(t.noTronco()).toBe("agent_b");
    expect(t.noNumero()).toBe(numero);
    // o estado do número é o da última vez que ele contou (a ativação, com Ana)
    expect(t.mundo.linha!.parametros.canais.telefone?.agenteId).toBe(t.ana.id);
    expect(t.mundo.linha!.parametros.canais.whatsapp?.agenteId).toBe(t.bia.id);
  });
});

describe("AB1: a reconciliação progride entre passadas", () => {
  const TRONCO = "phnum_meta";
  /**
   * O prazo real que o worker dá à reconciliação: o orçamento do laço (45 s) mais a folga do corte,
   * menos a reserva do fim (3 s), contado do início da chamada (worker-telefone.test.ts confere a
   * mesma conta em processarWorker).
   */
  const PASSADA_MS = 45_000 + FOLGA_CORTE_MS - 3_000;
  const HORA = 60 * 60_000;

  /** A linha ativa e o tronco da Meta, com a Ana confirmada nos dois; todo PATCH leva 25 s. */
  async function comPatchLento() {
    const c = cenario();
    const ana = adicionarAgente(c.mundo, { atende: true, nome: "Ana", idExterno: "agent_a" });
    const bia = adicionarAgente(c.mundo, { nome: "Bia", idExterno: "agent_b" });
    c.mundo.meta = { conexaoId: "cx_1", troncoId: TRONCO, agenteNoTronco: "agent_a" };
    c.eleven.estado.numeros.set(TRONCO, {
      phone_number_id: TRONCO,
      phone_number: "+5511999990000",
      label: null,
      provider: "sip_trunk",
      agent_id: "agent_a",
    });
    const r = await ativarLinhaLogica(CTX, TWILIO, c.portas);
    if (!r.ok || r.estado.situacao !== "ativa") throw new Error(JSON.stringify(r));
    const numeroId = c.mundo.linha!.idExterno!;
    c.eleven.falhar(
      "PATCH",
      "/v1/convai/phone-numbers/",
      () => {
        c.mundo.agoraMs += 25_000;
        return null;
      },
      { vezes: 1000 },
    );
    const gemeo = (a: AgenteNoMundo) => c.mundo.agentes.find((x) => x.id === a.id)!.linhaIdExterno!;
    const noNumero = () => c.eleven.estado.numeros.get(numeroId)!.agent_id;
    const noTronco = () => c.eleven.estado.numeros.get(TRONCO)!.agent_id;
    const escolher = async (a: AgenteNoMundo) =>
      c.mundo.banco.atender(a.id, c.mundo.linha!.parametros.atualizadaEm);
    const patches = () =>
      c.eleven.pedidosDe("PATCH", "/phone-numbers/").map((x) => x.url.split("/").at(-1));
    const passada = () =>
      reconciliarNoWorker({ limiteMs: Date.now() + PASSADA_MS, portas: c.portas });
    return { ...c, ana, bia, numeroId, gemeo, noNumero, noTronco, escolher, patches, passada };
  }

  it("primeiro PATCH de 25 s e dois canais, no prazo do worker: a 1ª passada leva o tronco da Meta (AC2, a ordem da spec); a da hora, só o número", async () => {
    const t = await comPatchLento();
    await t.escolher(t.bia);
    const antes = t.patches().length;
    // a 1ª passada: os dois GETs, o PATCH do tronco (25 s) e o do número que não cabe mais
    expect(await t.passada()).toBe("sem_tempo");
    expect(t.patches().slice(antes)).toEqual([TRONCO]);
    expect(t.noTronco()).toBe("agent_b");
    expect(t.mundo.meta!.agenteNoTronco).toBe("agent_b");
    expect(t.noNumero()).toBe(t.gemeo(t.ana));
    expect(t.mundo.linha!.parametros).toMatchObject({
      atendePendente: true,
      eleven: { agenteId: t.gemeo(t.ana) },
      canais: {
        whatsapp: { estado: "confirmado", agenteId: t.bia.id, erro: null, continua: false },
        telefone: { estado: "erro", agenteId: t.bia.id, erro: "sem_tempo", continua: true },
      },
    });
    // a instalação ociosa até a passada da hora (a manutencao_nina acorda o worker, AA4)
    t.mundo.agoraMs += HORA;
    const meio = t.patches().length;
    expect(await t.passada()).toBe("ok");
    // o tronco, já no escolhido, só recebe o GET; o número, o único PATCH
    expect(t.patches().slice(meio)).toEqual([t.numeroId]);
    expect(t.noNumero()).toBe(t.gemeo(t.bia));
    expect(t.mundo.linha!.parametros).toMatchObject({
      atendePendente: false,
      reconciliando: null,
      eleven: { agenteId: t.gemeo(t.bia) },
      canais: {
        telefone: { estado: "confirmado", agenteId: t.bia.id },
        whatsapp: { estado: "confirmado", agenteId: t.bia.id },
      },
    });
  });

  it("os dois canais já no escolhido (a pendência sem divergência): só os GETs, nenhum PATCH", async () => {
    const t = await comPatchLento();
    await t.escolher(t.ana);
    const antes = t.patches().length;
    const inicio = t.mundo.agoraMs;
    expect(await t.passada()).toBe("ok");
    expect(t.patches().length).toBe(antes);
    expect(t.mundo.agoraMs).toBe(inicio);
    expect(t.eleven.pedidosDe("GET", `/phone-numbers/${t.numeroId}`).length).toBeGreaterThan(0);
    expect(t.eleven.pedidosDe("GET", `/phone-numbers/${TRONCO}`).length).toBeGreaterThan(0);
    expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
  });

  it("a escolha muda entre as passadas: o progresso vale só para o escolhido de agora", async () => {
    const t = await comPatchLento();
    await t.escolher(t.bia);
    expect(await t.passada()).toBe("sem_tempo");
    expect(t.noTronco()).toBe("agent_b");
    // volta para a Ana antes da passada seguinte: o tronco confirmado para a Bia não vale mais, e
    // o número, que nunca saiu da Ana, já está certo
    t.mundo.agoraMs += VEZ_MS;
    await t.escolher(t.ana);
    t.mundo.agoraMs += HORA;
    const meio = t.patches().length;
    expect(await t.passada()).toBe("ok");
    expect(t.patches().slice(meio)).toEqual([TRONCO]);
    expect(t.noNumero()).toBe(t.gemeo(t.ana));
    expect(t.noTronco()).toBe("agent_a");
    expect(t.mundo.linha!.parametros).toMatchObject({
      atendePendente: false,
      canais: {
        telefone: { estado: "confirmado", agenteId: t.ana.id },
        whatsapp: { estado: "confirmado", agenteId: t.ana.id },
      },
    });
  });

  it("W3 continua: o PATCH incerto no número não se repete na vez, e a passada seguinte recomeça pelo GET", async () => {
    const t = await comPatchLento();
    await t.escolher(t.bia);
    t.eleven.falhar("PATCH", `/phone-numbers/${t.numeroId}`, "rede");
    // a regra da rede vem depois da lenta: a lenta só avança o relógio e segue para a da rede
    const r1 = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r1).toMatchObject({ ok: false, motivo: "incerto", canal: "telefone" });
    // o tronco, divergente, ainda foi tentado nesta vez
    expect(t.noTronco()).toBe("agent_b");
    expect(t.mundo.linha!.parametros.reconciliando).not.toBeNull();
    t.mundo.agoraMs += VEZ_MS;
    const meio = t.patches().length;
    expect(await t.passada()).toBe("ok");
    // o tronco já confirmado não recebe outro PATCH
    expect(t.patches().slice(meio)).toEqual([t.numeroId]);
    expect(t.noNumero()).toBe(t.gemeo(t.bia));
  });
});

describe("P2-16 e AC2: um prazo só para a passada inteira", () => {
  const TRONCO = "phnum_meta";
  const PASSADA_MS = 45_000 + FOLGA_CORTE_MS - 3_000;
  const HORA = 60 * 60_000;

  /**
   * A linha ativa e o tronco da Meta, com a Ana nos dois. `getMs` e `patchMs` dão a latência de
   * cada GET e PATCH de número no relógio do mundo; os pedidos que saem juntos (o GET dos dois
   * canais) contam em paralelo: cada um termina no início dele mais a latência.
   */
  async function comLatencia(o: { getMs?: number; patchMs?: number } = {}) {
    const c = cenario();
    const ana = adicionarAgente(c.mundo, { atende: true, nome: "Ana", idExterno: "agent_a" });
    const bia = adicionarAgente(c.mundo, { nome: "Bia", idExterno: "agent_b" });
    c.mundo.meta = { conexaoId: "cx_1", troncoId: TRONCO, agenteNoTronco: "agent_a" };
    c.eleven.estado.numeros.set(TRONCO, {
      phone_number_id: TRONCO,
      phone_number: "+5511999990000",
      label: null,
      provider: "sip_trunk",
      agent_id: "agent_a",
    });
    const r = await ativarLinhaLogica(CTX, TWILIO, c.portas);
    if (!r.ok || r.estado.situacao !== "ativa") throw new Error(JSON.stringify(r));
    const numeroId = c.mundo.linha!.idExterno!;
    const base = c.portas.http!.fetch!;
    c.portas.http = {
      ...c.portas.http,
      fetch: async (url, init) => {
        const metodo = init?.method ?? "GET";
        const ms = !String(url).includes("/phone-numbers/")
          ? 0
          : metodo === "GET"
            ? (o.getMs ?? 0)
            : metodo === "PATCH"
              ? (o.patchMs ?? 0)
              : 0;
        if (ms > 0) {
          const inicio = c.mundo.agoraMs;
          // um tique: os pedidos que saíram juntos começam no mesmo instante
          await new Promise((r) => setTimeout(r, 0));
          c.mundo.agoraMs = Math.max(c.mundo.agoraMs, inicio + ms);
        }
        return base(url, init);
      },
    };
    const gemeo = (a: AgenteNoMundo) => c.mundo.agentes.find((x) => x.id === a.id)!.linhaIdExterno!;
    const noNumero = () => c.eleven.estado.numeros.get(numeroId)!.agent_id;
    const noTronco = () => c.eleven.estado.numeros.get(TRONCO)!.agent_id;
    const escolher = async (a: AgenteNoMundo) =>
      c.mundo.banco.atender(a.id, c.mundo.linha!.parametros.atualizadaEm);
    const patches = () =>
      c.eleven.pedidosDe("PATCH", "/phone-numbers/").map((x) => x.url.split("/").at(-1));
    const passada = () =>
      reconciliarNoWorker({ limiteMs: Date.now() + PASSADA_MS, portas: c.portas });
    return { ...c, ana, bia, numeroId, gemeo, noNumero, noTronco, escolher, patches, passada };
  }

  it("GETs de 4 s saem juntos: na passada do worker ainda cabe um PATCH de 25 s", async () => {
    const t = await comLatencia({ getMs: 4_000, patchMs: 25_000 });
    await t.escolher(t.bia);
    const antes = t.patches().length;
    const inicio = t.mundo.agoraMs;
    expect(await t.passada()).toBe("sem_tempo");
    // os dois GETs juntos custaram 4 s, não 8: o PATCH do tronco coube (43 s de 40 s)
    expect(t.patches().slice(antes)).toEqual([TRONCO]);
    expect(t.noTronco()).toBe("agent_b");
    // e nada passou do prazo da passada
    expect(t.mundo.agoraMs - inicio).toBeLessThanOrEqual(PASSADA_MS);
    // a passada da hora leva o número
    t.mundo.agoraMs += HORA;
    expect(await t.passada()).toBe("ok");
    expect(t.noNumero()).toBe(t.gemeo(t.bia));
  });

  it("AC2: o GET do tronco falha por várias passadas; o número divergente converge na primeira", async () => {
    const t = await comLatencia({ patchMs: 25_000 });
    await t.escolher(t.bia);
    t.eleven.falhar("GET", `/phone-numbers/${TRONCO}`, { status: 500 }, { vezes: 1000 });
    const antes = t.patches().length;
    // 1ª passada: o número (divergente) antes do tronco (desconhecido), que não cabe mais
    expect(await t.passada()).toBe("sem_tempo");
    expect(t.patches().slice(antes)).toEqual([t.numeroId]);
    expect(t.noNumero()).toBe(t.gemeo(t.bia));
    expect(t.mundo.linha!.parametros.canais).toMatchObject({
      telefone: { estado: "confirmado", agenteId: t.bia.id },
      whatsapp: { estado: "erro", erro: "sem_tempo", continua: true },
    });
    // as passadas seguintes: o número segue confirmado só pelo GET; o tronco, sem leitura, fica
    // pendente (o PATCH sai, mas o GET da confirmação também falha), e continua sozinho
    for (let i = 0; i < 3; i += 1) {
      t.mundo.agoraMs += HORA;
      const meio = t.patches().length;
      expect(await t.passada()).toBe("nao_confirmou");
      expect(t.patches().slice(meio)).toEqual([TRONCO]);
      expect(t.noNumero()).toBe(t.gemeo(t.bia));
      expect(t.mundo.linha!.parametros).toMatchObject({
        atendePendente: true,
        canais: {
          telefone: { estado: "confirmado", agenteId: t.bia.id },
          whatsapp: { estado: "erro", erro: "nao_confirmou", continua: true },
        },
      });
    }
  });

  it("AC2: na mesma classe, o tronco da Meta antes do número (seção 9.9, passo 5)", async () => {
    const t = await comLatencia();
    await t.escolher(t.bia);
    const antes = t.patches().length;
    expect((await reconciliarAtende(t.portas, { chave: "chave-voz" })).ok).toBe(true);
    expect(t.patches().slice(antes)).toEqual([TRONCO, t.numeroId]);
  });

  it("a preparação do gêmeo leva 55 s: o POST não começa, mesmo com a vez ainda longe do fim", async () => {
    const t = await comLatencia();
    const carla = adicionarAgente(t.mundo, { nome: "Carla", idExterno: "agent_c" });
    t.eleven.estado.numeros.get(TRONCO)!.agent_id = "agent_c";
    t.mundo.meta!.agenteNoTronco = "agent_c";
    await t.escolher(carla);
    t.mundo.ganchos["contexto"] = () => {
      t.mundo.agoraMs += 55_000;
    };
    const posts = t.eleven.pedidosDe("POST", "/agents/create").length;
    const criados = t.mundo.linha!.parametros.criados.length;
    expect(await t.passada()).toBe("sem_tempo");
    expect(t.mundo.chamadas).toContain("contexto");
    expect(t.eleven.pedidosDe("POST", "/agents/create")).toHaveLength(posts);
    expect(t.mundo.linha!.parametros.criados).toHaveLength(criados);
    expect(t.mundo.linha!.parametros.canais.telefone).toMatchObject({
      erro: "sem_tempo",
      continua: true,
    });
    // a passada da hora cria e aponta
    t.mundo.agoraMs += HORA;
    expect(await t.passada()).toBe("ok");
    expect(t.noNumero()).toBe(t.gemeo(carla));
  });

  it("a gravação do gêmeo leva 20 s: o PATCH do número que não cabe mais fica para a passada da hora", async () => {
    const t = await comLatencia();
    const carla = adicionarAgente(t.mundo, { nome: "Carla", idExterno: "agent_c" });
    t.eleven.estado.numeros.get(TRONCO)!.agent_id = "agent_c";
    t.mundo.meta!.agenteNoTronco = "agent_c";
    await t.escolher(carla);
    t.mundo.ganchos["gravarGemeo"] = () => {
      t.mundo.agoraMs += 20_000;
    };
    const antes = t.patches().length;
    expect(await t.passada()).toBe("sem_tempo");
    // o gêmeo foi criado e registrado, mas o número não recebeu PATCH
    expect(t.gemeo(carla)).toBeTruthy();
    expect(t.patches().slice(antes)).toEqual([]);
    t.mundo.agoraMs += HORA;
    expect(await t.passada()).toBe("ok");
    expect(t.patches().slice(antes)).toEqual([t.numeroId]);
    expect(t.noNumero()).toBe(t.gemeo(carla));
  });

  it("os ids externos de cada canal são relidos antes de limpar atendePendente", async () => {
    const t = await comLatencia();
    await t.escolher(t.ana);
    // depois da confirmação do tronco, o agente da Meta da Ana é recriado com outro id
    t.mundo.ganchos["espelharMeta"] = () => {
      t.mundo.agentes.find((a) => a.id === t.ana.id)!.idExterno = "agent_a2";
    };
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r.ok).toBe(true);
    // a confirmação para o id antigo não vale: a volta seguinte leva o tronco ao novo
    expect(t.noTronco()).toBe("agent_a2");
    expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
  });

  it("AD3: o tronco trocado sem troca de agente não conta como confirmado", async () => {
    const t = await comLatencia();
    await t.escolher(t.ana);
    const novo = t.eleven.numeroNaConta({
      phone_number: "+5511999990001",
      label: null,
      provider: "sip_trunk",
      agent_id: "agent_x",
    });
    // depois da confirmação do tronco antigo, a conexão da Meta passa a outro tronco
    t.mundo.ganchos["espelharMeta"] = () => {
      t.mundo.meta = { ...t.mundo.meta!, troncoId: novo };
    };
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r.ok).toBe(true);
    expect(t.eleven.estado.numeros.get(novo)!.agent_id).toBe("agent_a");
    expect(t.eleven.pedidosDe("PATCH", `/phone-numbers/${novo}`)).toHaveLength(1);
  });

  it("o GET da confirmação também só começa se couber no prazo", async () => {
    // um PATCH que passa do prazo dele (43 s) deixa menos de 5 s na passada
    const t = await comLatencia({ patchMs: 43_000 });
    await t.escolher(t.bia);
    const gets = () => t.eleven.pedidosDe("GET", `/phone-numbers/${TRONCO}`).length;
    const antes = gets();
    expect(await t.passada()).toBe("sem_tempo");
    // só o GET da classificação, nenhum depois do PATCH
    expect(gets() - antes).toBe(1);
    expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
  });

  describe("AE1: a baixa só vale para o que a volta confirmou", () => {
    /** O tronco novo que a ativação das ligações pelo WhatsApp põe no lugar (em outro agente). */
    function trocarTronco(t: Awaited<ReturnType<typeof comLatencia>>) {
      const novo = t.eleven.numeroNaConta({
        phone_number: "+5511999990001",
        label: null,
        provider: "sip_trunk",
        agent_id: "agent_x",
      });
      return () => {
        t.mundo.meta = { conexaoId: "cx_1", troncoId: novo, agenteNoTronco: "agent_x" };
        return novo;
      };
    }

    it("o tronco trocado depois da última releitura e antes da baixa, com a reconciliação da ativação achando a vez ocupada: o novo não sai como confirmado", async () => {
      const t = await comLatencia();
      // a Ana já está nos dois canais: a volta só lê, espelha, relê e grava a baixa
      await t.escolher(t.ana);
      const trocar = trocarTronco(t);
      let novo = "";
      let daAtivacao: unknown = null;
      t.mundo.ganchos["espelharMeta"] = () => {
        // a gravação seguinte é a baixa: a ativação das ligações chega entre a releitura e ela
        t.mundo.ganchos["gravarLinha"] = async () => {
          const marca = await marcarMudancaNoAtende(t.portas, "tronco_meta");
          if (typeof marca === "string") throw new Error(marca);
          novo = trocar();
          // AF1: o toque final da ativação (o tronco novo publicado)
          expect(await encerrarMutacaoNoAtende(t.portas, marca)).toBe(true);
          daAtivacao = await reconciliarAtende(t.portas, { chave: "chave-voz" });
        };
      };
      const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
      expect(daAtivacao).toMatchObject({ ok: false, motivo: "em_andamento" });
      // a baixa da volta velha perdeu a trava; a volta seguinte confirmou o tronco novo
      expect(r.ok).toBe(true);
      expect(t.eleven.estado.numeros.get(novo)!.agent_id).toBe("agent_a");
      expect(t.mundo.meta).toMatchObject({ troncoId: novo, agenteNoTronco: "agent_a" });
      expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
    });

    it("a marca antes da releitura e o tronco depois dela: a releitura vê o marcador e não dá a baixa (AF1); a passada seguinte confirma o tronco novo", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      const trocar = trocarTronco(t);
      let novo = "";
      t.mundo.ganchos["espelharMeta"] = async () => {
        // a ativação das ligações marca a linha aqui, antes da releitura do passo 5...
        const marca = await marcarMudancaNoAtende(t.portas, "tronco_meta");
        if (typeof marca === "string") throw new Error(marca);
        // ...e só depois da releitura o tronco novo aparece (e o toque final da ativação, AF1)
        t.mundo.ganchos["gravarLinha"] = async () => {
          novo = trocar();
          expect(await encerrarMutacaoNoAtende(t.portas, marca)).toBe(true);
        };
      };
      const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
      // nunca a baixa com o tronco novo no agente de antes
      const pendente = t.mundo.linha!.parametros.atendePendente;
      const noNovo = t.eleven.estado.numeros.get(novo)!.agent_id;
      expect(pendente || noNovo === "agent_a").toBe(true);
      // AF1: a releitura do passo 5 já traz o marcador: só os canais, e a pendência fica
      expect(r).toMatchObject({ ok: false, motivo: "mudanca_em_curso", canal: "whatsapp" });
      expect(pendente).toBe(true);
      expect((await reconciliarAtende(t.portas, { chave: "chave-voz" })).ok).toBe(true);
      expect(t.eleven.estado.numeros.get(novo)!.agent_id).toBe("agent_a");
      expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
    });

    it("o espelho é do tronco que o GET leu: o tronco que muda durante o GET não ganha o espelho", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      const novo = t.eleven.numeroNaConta({
        phone_number: "+5511999990001",
        label: null,
        provider: "sip_trunk",
        agent_id: "agent_x",
      });
      // o GET do tronco antigo confirma a Ana, e no meio dele a conexão passa ao tronco novo
      t.eleven.falhar("GET", `/phone-numbers/${TRONCO}`, () => {
        t.mundo.meta = { conexaoId: "cx_1", troncoId: novo, agenteNoTronco: "agent_x" };
        return null;
      });
      // o tronco novo não responde nesta passada
      t.eleven.falhar("GET", `/phone-numbers/${novo}`, { status: 503 }, { vezes: 10 });
      t.eleven.falhar("PATCH", `/phone-numbers/${novo}`, { status: 503 }, { vezes: 10 });
      const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
      expect(r).toMatchObject({ ok: false, canal: "whatsapp" });
      // o antigo confirmou pelo GET (sem PATCH), e o espelho dele não foi gravado no novo
      expect(t.eleven.pedidosDe("PATCH", `/phone-numbers/${TRONCO}`)).toEqual([]);
      // o espelho do tronco novo segue o agente em que ele está (agent_x), não o da Ana
      expect(t.mundo.meta).toMatchObject({ troncoId: novo, agenteNoTronco: "agent_x" });
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
    });

    it("a marca liga a pendência com um carimbo novo mesmo já ligada, com a entrada da operação; sem a linha, nada a marcar", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      const antes = t.mundo.linha!.parametros.atualizadaEm;
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
      const marca = await marcarMudancaNoAtende(t.portas, "tronco_meta");
      if (typeof marca === "string") throw new Error(marca);
      expect(marca).toEqual({
        linhaId: t.mundo.linha!.id,
        opId: expect.any(String),
        recurso: "tronco_meta",
      });
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
      const desde = t.mundo.linha!.parametros.atualizadaEm;
      expect(desde).not.toBe(antes);
      expect(t.mundo.linha!.parametros.mutacoesEmCurso).toEqual({
        [marca.opId]: {
          recurso: "tronco_meta",
          desde,
          venceEm: new Date(Date.parse(desde) + 10 * 60_000).toISOString(),
        },
      });
      // o banco que falha: "falhou", sem lançar
      t.mundo.falhas.add("gravarLinha");
      expect(await marcarMudancaNoAtende(t.portas, "tronco_meta")).toBe("falhou");
      t.mundo.falhas.delete("gravarLinha");
      t.mundo.linha = null;
      expect(await marcarMudancaNoAtende(t.portas, "tronco_meta")).toBe("sem_linha");
    });
  });

  describe("AF1 e AG1: as mudanças em curso seguram a baixa, uma entrada por operação", () => {
    /** O tronco B que a ativação das ligações publica (em outro agente). */
    function troncoB(t: Awaited<ReturnType<typeof comLatencia>>) {
      const b = t.eleven.numeroNaConta({
        phone_number: "+5511999990001",
        label: null,
        provider: "sip_trunk",
        agent_id: "agent_x",
      });
      return {
        b,
        publicar: () => {
          t.mundo.meta = { conexaoId: "cx_1", troncoId: b, agenteNoTronco: "agent_x" };
        },
      };
    }
    const MIN = 60 * 1000;
    const entradas = (t: Awaited<ReturnType<typeof comLatencia>>) =>
      t.mundo.linha!.parametros.mutacoesEmCurso ?? {};
    async function marcada(t: Awaited<ReturnType<typeof comLatencia>>, recurso: RecursoMutacao) {
      const marca = await marcarMudancaNoAtende(t.portas, recurso);
      if (typeof marca === "string") throw new Error(marca);
      return marca;
    }

    it("a pausa depois da marca: uma passada inteira com A não dá a baixa; o ativador publica B e cai antes do toque final; a passada seguinte confirma B, e a baixa só vem depois do vencimento", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      // a pendência da escolha da Ana já confirmada: A no agente dela, sem pendência
      expect(await t.passada()).toBe("ok");
      expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
      const { b, publicar } = troncoB(t);
      // o ativador marca e para aqui (a pausa)
      const marca = await marcada(t, "tronco_meta");
      // uma passada inteira com A: aplica e confirma, mas a pendência fica, e o canal da Meta (o do
      // recurso em mudança) fica mudanca_em_curso, que continua (passo 8); só o estado dos canais
      // é gravado: o espelho do número (eleven.agenteId) fica como estava
      const espelho = t.mundo.linha!.parametros.eleven.agenteId;
      t.mundo.agoraMs += MIN;
      expect(await t.passada()).toBe("mudanca_em_curso");
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
      expect(Object.keys(entradas(t))).toEqual([marca.opId]);
      expect(t.mundo.linha!.parametros.canais.whatsapp).toMatchObject({
        estado: "erro",
        erro: "mudanca_em_curso",
        continua: true,
        agenteId: t.ana.id,
      });
      expect(t.mundo.linha!.parametros.canais.telefone).toMatchObject({ estado: "confirmado" });
      expect(t.mundo.linha!.parametros.eleven.agenteId).toBe(espelho);
      expect(t.mundo.linha!.parametros.reconciliando).toBeNull();
      // o ativador publica B (a entrada ainda vale por mais de 2 min: sem renovar) e cai antes do
      // toque final (a entrada fica)
      const carimbo = t.mundo.linha!.parametros.atualizadaEm;
      expect(await garantirMudancaNoAtende(t.portas, marca)).toBe(true);
      expect(t.mundo.linha!.parametros.atualizadaEm).toBe(carimbo);
      publicar();
      // a passada seguinte confirma B (o PATCH e o espelho), sem a baixa: a entrada ainda vale
      t.mundo.agoraMs += MIN;
      expect(await t.passada()).toBe("mudanca_em_curso");
      expect(t.eleven.estado.numeros.get(b)!.agent_id).toBe("agent_a");
      expect(t.mundo.meta).toMatchObject({ troncoId: b, agenteNoTronco: "agent_a" });
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
      // vencida a entrada, a passada começada depois dá a baixa (e a apaga)
      t.mundo.agoraMs += 10 * MIN;
      expect(await t.passada()).toBe("ok");
      expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
      expect(t.mundo.linha!.parametros.mutacoesEmCurso).toBeUndefined();
    });

    it("AG1: M1 em curso e M2 concluída: a passada não dá a baixa pela M1; a M1 publica atrasada e cai antes do toque final; a pendência segue até uma confirmação começada depois do vencimento da M1, que confirma o recurso dela", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      expect(await t.passada()).toBe("ok");
      const { b, publicar } = troncoB(t);
      // M1: a ativação das ligações marca o tronco e pausa
      const m1 = await marcada(t, "tronco_meta");
      const venceM1 = Date.parse(entradas(t)[m1.opId]!.venceEm);
      // M2: a sincronia marca o gêmeo, publica e apaga só a dela; a da M1 fica
      t.mundo.agoraMs += MIN;
      const m2 = await marcada(t, "gemeos");
      expect(Object.keys(entradas(t)).sort()).toEqual([m1.opId, m2.opId].sort());
      expect(await encerrarMutacaoNoAtende(t.portas, m2)).toBe(true);
      expect(Object.keys(entradas(t))).toEqual([m1.opId]);
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
      // uma passada inteira: confirma tudo, mas a M1 vale e segura a baixa
      t.mundo.agoraMs += MIN;
      expect(await t.passada()).toBe("mudanca_em_curso");
      expect(t.mundo.linha!.parametros.canais.whatsapp).toMatchObject({ erro: "mudanca_em_curso" });
      // a M1 publica atrasada (ainda dentro da validade) e cai antes do toque final
      t.mundo.agoraMs += 3 * MIN;
      expect(await garantirMudancaNoAtende(t.portas, m1)).toBe(true);
      publicar();
      // até o vencimento da M1, nenhuma passada dá a baixa, mesmo confirmando B
      t.mundo.agoraMs += MIN;
      expect(await t.passada()).toBe("mudanca_em_curso");
      expect(t.eleven.estado.numeros.get(b)!.agent_id).toBe("agent_a");
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
      // a vez que começa 1 ms antes do vencimento não dá a baixa, mesmo terminando depois dele
      t.mundo.agoraMs = venceM1 - 1;
      t.eleven.falhar("GET", `/phone-numbers/${b}`, () => {
        t.mundo.agoraMs += 2_000;
        return null;
      });
      expect(await t.passada()).toBe("mudanca_em_curso");
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
      // a confirmação começada depois do vencimento da M1 confirma B e dá a baixa
      expect(await t.passada()).toBe("ok");
      expect(t.eleven.estado.numeros.get(b)!.agent_id).toBe("agent_a");
      expect(t.mundo.meta).toMatchObject({ troncoId: b, agenteNoTronco: "agent_a" });
      expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
      expect(t.mundo.linha!.parametros.mutacoesEmCurso).toBeUndefined();
    });

    it("AG1: a M1 vencida renova antes de publicar: a baixa de depois do vencimento não a perde, e a pendência segue até a entrada renovada vencer", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      expect(await t.passada()).toBe("ok");
      const { b, publicar } = troncoB(t);
      const m1 = await marcada(t, "tronco_meta");
      // com mais de 2 min de validade, conferir não grava nada
      t.mundo.agoraMs += MIN;
      const carimbo = t.mundo.linha!.parametros.atualizadaEm;
      expect(await garantirMudancaNoAtende(t.portas, m1)).toBe(true);
      expect(t.mundo.linha!.parametros.atualizadaEm).toBe(carimbo);
      // com menos de 2 min, renova: carimbo novo, a validade inteira de novo e a pendência ligada
      t.mundo.agoraMs += 7 * MIN + 30_000;
      expect(await garantirMudancaNoAtende(t.portas, m1)).toBe(true);
      const renovada = entradas(t)[m1.opId]!;
      expect(renovada.desde).toBe(t.mundo.linha!.parametros.atualizadaEm);
      expect(Date.parse(renovada.venceEm)).toBe(Date.parse(renovada.desde) + 10 * MIN);
      // a M1 pausa de novo e vence; a passada começada depois dá a baixa e limpa a entrada
      t.mundo.agoraMs += 11 * MIN;
      expect(await t.passada()).toBe("ok");
      expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
      expect(t.mundo.linha!.parametros.mutacoesEmCurso).toBeUndefined();
      // a M1 acorda: a entrada sumiu, então renova (a mesma escrita da marca) antes de publicar B
      expect(await garantirMudancaNoAtende(t.portas, m1)).toBe(true);
      expect(Object.keys(entradas(t))).toEqual([m1.opId]);
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
      publicar();
      // e cai antes do toque final: a pendência segue, e a passada confirma B sem a baixa
      t.mundo.agoraMs += MIN;
      expect(await t.passada()).toBe("mudanca_em_curso");
      expect(t.eleven.estado.numeros.get(b)!.agent_id).toBe("agent_a");
      // vencida a entrada renovada, a passada seguinte dá a baixa
      t.mundo.agoraMs += 10 * MIN;
      expect(await t.passada()).toBe("ok");
      expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
      // o banco que falha na renovação: false, e a operação não publica
      const m3 = await marcada(t, "tronco_meta");
      t.mundo.agoraMs += 9 * MIN;
      t.mundo.falhas.add("gravarLinha");
      expect(await garantirMudancaNoAtende(t.portas, m3)).toBe(false);
      t.mundo.falhas.delete("gravarLinha");
    });

    it("o toque final apaga só a própria entrada e deixa a pendência: a passada seguinte confirma B e dá a baixa", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      expect(await t.passada()).toBe("ok");
      const { b, publicar } = troncoB(t);
      const primeira = await marcada(t, "tronco_meta");
      // outra mudança põe a entrada dela ao lado: o toque da primeira não a apaga
      t.mundo.agoraMs += 1;
      const segunda = await marcada(t, "tronco_meta");
      expect(await encerrarMutacaoNoAtende(t.portas, primeira)).toBe(true);
      expect(Object.keys(entradas(t))).toEqual([segunda.opId]);
      publicar();
      expect(await encerrarMutacaoNoAtende(t.portas, segunda)).toBe(true);
      expect(t.mundo.linha!.parametros.mutacoesEmCurso).toBeUndefined();
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
      // apagar de novo: nada a apagar
      expect(await encerrarMutacaoNoAtende(t.portas, segunda)).toBe(true);
      expect(await t.passada()).toBe("ok");
      expect(t.eleven.estado.numeros.get(b)!.agent_id).toBe("agent_a");
      expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
      // o banco que falha no toque: false, sem lançar (a entrada vence sozinha)
      const terceira = await marcada(t, "tronco_meta");
      t.mundo.falhas.add("gravarLinha");
      expect(await encerrarMutacaoNoAtende(t.portas, terceira)).toBe(false);
      t.mundo.falhas.delete("gravarLinha");
      expect(Object.keys(entradas(t))).toEqual([terceira.opId]);
    });

    it("vencido no meio da vez: a vez começada antes do vencimento não dá a baixa, nem na volta que começa depois dele; a passada seguinte, sim", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      expect(await t.passada()).toBe("ok");
      await marcarMudancaNoAtende(t.portas, "tronco_meta");
      const outro = t.eleven.numeroNaConta({
        phone_number: "+554833334445",
        label: null,
        provider: "twilio",
        agent_id: null,
      });
      // a vez começa 1 s antes do vencimento; no GET do tronco, o relógio passa dele e o número da
      // linha muda: a volta seguinte, já depois do vencimento, aponta e confirma o número novo
      t.mundo.agoraMs += 10 * MIN - 1_000;
      let uma = false;
      t.eleven.falhar("GET", `/phone-numbers/${TRONCO}`, () => {
        if (!uma) {
          uma = true;
          t.mundo.agoraMs += 2_000;
          t.mundo.linha!.idExterno = outro;
        }
        return null;
      });
      expect(await t.passada()).toBe("mudanca_em_curso");
      expect(t.eleven.estado.numeros.get(outro)!.agent_id).toBe(t.gemeo(t.ana));
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
      expect(t.mundo.linha!.parametros.mutacoesEmCurso).toBeTruthy();
      // a passada começada depois do vencimento: a confirmação inteira dá a baixa e apaga o marcador
      expect(await t.passada()).toBe("ok");
      expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
      expect(t.mundo.linha!.parametros.mutacoesEmCurso).toBeUndefined();
    });

    it("a entrada dos gêmeos segura o canal do telefone, com o erro mudanca_em_curso que continua", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      expect(await t.passada()).toBe("ok");
      await marcarMudancaNoAtende(t.portas, "gemeos");
      const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
      expect(r).toMatchObject({ ok: false, motivo: "mudanca_em_curso", canal: "telefone" });
      if (r.ok) throw new Error("confirmou");
      expect(r.continua).toBe(true);
      expect(r.canais).toMatchObject({
        telefone: { estado: "erro", erro: "mudanca_em_curso", continua: true },
        whatsapp: { estado: "confirmado", erro: null, continua: false },
      });
      expect(t.mundo.linha!.parametros.canais.telefone).toMatchObject({
        erro: "mudanca_em_curso",
        continua: true,
      });
      expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
    });

    it("a lista dos erros que continuam é a do contrato com a tela (seção 9.9, passo 9)", () => {
      expect([...ERROS_ATENDE_QUE_CONTINUAM]).toEqual([
        "sem_tempo",
        "incerto",
        "perdeu_a_vez",
        "em_andamento",
        "erro_ao_gravar",
        "mudanca_em_curso",
        "criacao_incerta",
      ]);
    });
  });

  describe("AH1, AI1 e AI6: a identidade confirmada e a reabertura uma vez por identidade", () => {
    const MIN = 60 * 1000;
    /** Um tronco novo na conta (em outro agente), e a publicação dele na conexão (a gravação fora da linha). */
    function outroTronco(t: Awaited<ReturnType<typeof comLatencia>>, final: string) {
      const id = t.eleven.numeroNaConta({
        phone_number: `+551199999${final}`,
        label: null,
        provider: "sip_trunk",
        agent_id: "agent_x",
      });
      return {
        id,
        publicar: () => {
          t.mundo.meta = { conexaoId: "cx_1", troncoId: id, agenteNoTronco: "agent_x" };
        },
      };
    }
    /** As gravações da linha a partir de agora (o que cada uma gravou). */
    function gravacoes(t: Awaited<ReturnType<typeof comLatencia>>) {
      const espia = vi.spyOn(t.mundo.banco, "gravarLinha");
      return () => espia.mock.calls.map((c) => c[1]);
    }
    /** As gravações por CAS que perderam a trava (false), a partir de agora. */
    function perdidas(t: Awaited<ReturnType<typeof comLatencia>>) {
      const espia = vi.spyOn(t.mundo.banco, "gravarLinha");
      return async () =>
        (await Promise.all(espia.mock.results.map((r) => r.value as Promise<boolean>))).filter(
          (ok) => !ok,
        ).length;
    }
    const estado = (t: Awaited<ReturnType<typeof comLatencia>>) => estadoLinhaLogica(CTX, t.portas);

    it("AI6: a baixa grava o confirmado no formato por canal, com dois ids diferentes para o mesmo agente", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      expect(await t.passada()).toBe("ok");
      const g = t.mundo.linha!.parametros;
      expect(g.confirmado).toEqual({
        numeroId: t.numeroId,
        troncoId: TRONCO,
        agentes: { [t.ana.id]: { telefone: t.gemeo(t.ana), whatsapp: "agent_a" } },
      });
      expect(t.gemeo(t.ana)).not.toBe("agent_a");
      expect(g.observado).toBeUndefined();
      // a ativação também grava o confirmado, com o id real do número
      const c = cenario();
      const ana = adicionarAgente(c.mundo, { atende: true, nome: "Ana" });
      const r = await ativarLinhaLogica(CTX, TWILIO, c.portas);
      expect(r).toMatchObject({ ok: true, estado: { situacao: "ativa" } });
      expect(c.mundo.linha!.parametros.confirmado).toEqual({
        numeroId: c.mundo.linha!.idExterno,
        troncoId: null,
        agentes: {
          [ana.id]: { telefone: c.mundo.agentes.find((x) => x.id === ana.id)!.linhaIdExterno },
        },
      });
    });

    it("AH1: M1 suspensa, a baixa depois do vencimento, M1 grava B e cai: a leitura reabre, e a passada confirma B", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      expect(await t.passada()).toBe("ok");
      const b = outroTronco(t, "0001");
      // M1 marca, confere a própria entrada e fica suspensa antes de gravar
      const m1 = await marcarMudancaNoAtende(t.portas, "tronco_meta");
      if (typeof m1 === "string") throw new Error(m1);
      expect(await garantirMudancaNoAtende(t.portas, m1)).toBe(true);
      // a entrada vence, e uma confirmação inteira começada depois dá a baixa (com A)
      t.mundo.agoraMs += 11 * MIN;
      expect(await t.passada()).toBe("ok");
      expect(t.mundo.linha!.parametros).toMatchObject({
        atendePendente: false,
        confirmado: { troncoId: TRONCO },
      });
      // M1 grava B (fora da linha) e cai antes do toque final
      b.publicar();
      expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
      // a leitura da tela vê a diferença e reabre por CAS, com o observado
      const r = await estado(t);
      expect(r).toMatchObject({ ok: true, estado: { pendencias: ["atende"] } });
      expect(t.mundo.linha!.parametros).toMatchObject({
        atendePendente: true,
        observado: { troncoId: b.id },
        confirmado: { troncoId: TRONCO },
      });
      // a passada seguinte confirma B
      expect(await t.passada()).toBe("ok");
      expect(t.eleven.estado.numeros.get(b.id)!.agent_id).toBe("agent_a");
      expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
      expect(t.mundo.linha!.parametros.confirmado).toMatchObject({ troncoId: b.id });
      expect(t.mundo.linha!.parametros.observado).toBeUndefined();
    });

    it("o worker sem a pendência ligada também reabre a identidade diferente e reconcilia; a igual não grava nada", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      expect(await t.passada()).toBe("ok");
      const vistas = gravacoes(t);
      expect(await t.passada()).toBe("nada");
      expect(await estado(t)).toMatchObject({ ok: true });
      expect(vistas()).toHaveLength(0);
      outroTronco(t, "0002").publicar();
      expect(await t.passada()).toBe("ok");
      expect(t.mundo.linha!.parametros.confirmado!.troncoId).toBe(t.mundo.meta!.troncoId);
    });

    it("AI1: a confirmação de B não é invalidada por uma segunda leitura; a reconciliação reabre sozinha e a baixa usa o carimbo novo", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      expect(await t.passada()).toBe("ok");
      const b = outroTronco(t, "0003");
      b.publicar();
      // a primeira leitura reabre (uma vez)
      await estado(t);
      const observado = t.mundo.linha!.parametros.observado;
      expect(observado).toMatchObject({ troncoId: b.id });
      // a segunda leitura, com a mesma divergência já observada, não grava nada
      const vistas = gravacoes(t);
      await estado(t);
      expect(vistas()).toHaveLength(0);
      // durante a confirmação de B (no GET do tronco), outra leitura: nada gravado, e a baixa vem
      // na primeira volta (nenhum CAS perdido)
      const perdeu = perdidas(t);
      t.eleven.falhar("GET", `/phone-numbers/${b.id}`, () => {
        void estado(t);
        return null;
      });
      expect(await t.passada()).toBe("ok");
      const leitorGravou = vistas().filter(
        (g) => g.atendePendente && g.reconciliando === null && g.observado,
      );
      expect(leitorGravou).toHaveLength(0);
      expect(await perdeu()).toBe(0);
      expect(t.mundo.linha!.parametros).toMatchObject({
        atendePendente: false,
        confirmado: { troncoId: b.id },
      });
      // sem a leitura antes: a própria reconciliação reabre (o observado, com a vez mantida) e a
      // leitura no meio dela também não grava
      const c = outroTronco(t, "0004");
      c.publicar();
      await t.escolher(t.ana);
      const vistas2 = gravacoes(t);
      const perdeu2 = perdidas(t);
      t.eleven.falhar("GET", `/phone-numbers/${c.id}`, () => {
        void estado(t);
        return null;
      });
      expect(await t.passada()).toBe("ok");
      const reabertura = vistas2().find((g) => g.observado?.troncoId === c.id);
      expect(reabertura?.reconciliando).not.toBeNull();
      expect(vistas2().filter((g) => g.observado && g.reconciliando === null)).toHaveLength(0);
      // a reabertura veio antes do GET (da reconciliação), e a baixa não perdeu: nenhum CAS perdido
      expect(vistas2().filter((g) => g.observado?.troncoId === c.id)).toHaveLength(1);
      expect(await perdeu2()).toBe(0);
      expect(t.mundo.linha!.parametros.confirmado).toMatchObject({ troncoId: c.id });
    });

    it("AI1: uma publicação C durante a vez reabre, a baixa de B perde, e C é confirmado", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      expect(await t.passada()).toBe("ok");
      const b = outroTronco(t, "0005");
      const c = outroTronco(t, "0006");
      b.publicar();
      await estado(t);
      const vistas = gravacoes(t);
      // no meio da confirmação de B, C é publicado e uma leitura reabre (o observado C)
      t.eleven.falhar("GET", `/phone-numbers/${b.id}`, () => {
        c.publicar();
        void estado(t);
        return null;
      });
      const r = await t.passada();
      if (r !== "ok") expect(await t.passada()).toBe("ok");
      // nenhuma baixa com B: a de C só depois
      const baixas = vistas().filter((g) => !g.atendePendente);
      expect(baixas.every((g) => g.confirmado?.troncoId === c.id)).toBe(true);
      expect(vistas().some((g) => g.observado?.troncoId === c.id)).toBe(true);
      expect(t.eleven.estado.numeros.get(c.id)!.agent_id).toBe("agent_a");
      expect(t.mundo.linha!.parametros).toMatchObject({
        atendePendente: false,
        confirmado: { troncoId: c.id },
      });
    });

    it("o pós-chamada e o Ligar também reabrem; a linha fora de ativa nunca", async () => {
      const t = await comLatencia();
      await t.escolher(t.ana);
      expect(await t.passada()).toBe("ok");
      // o gêmeo de quem atende que muda fora da linha (um registro em ligacao_agentes)
      t.mundo.agentes.find((x) => x.id === t.ana.id)!.linhaIdExterno = "agent_trocado";
      const { reabrirSeMudou } = await import("./atende.server");
      expect((await reabrirSeMudou(t.portas)).r).toBe("reaberta");
      expect(t.mundo.linha!.parametros.observado!.agentes[t.ana.id]).toEqual({
        telefone: "agent_trocado",
        whatsapp: "agent_a",
      });
      expect((await reabrirSeMudou(t.portas)).r).toBe("ja_aberta");
      // fora de ativa: nada
      t.mundo.linha!.situacao = "com_pendencias";
      t.mundo.linha!.parametros = { ...t.mundo.linha!.parametros, observado: null };
      expect((await reabrirSeMudou(t.portas)).r).toBe("nada");
      // o banco que falha: "falhou", sem lançar
      t.mundo.linha!.situacao = "ativa";
      t.mundo.falhas.add("listarGemeos");
      expect((await reabrirSeMudou(t.portas)).r).toBe("falhou");
    });
  });

  it("o id do número da linha que muda no meio também é relido", async () => {
    const t = await comLatencia();
    await t.escolher(t.ana);
    const outro = t.eleven.numeroNaConta({
      phone_number: "+554833334445",
      label: null,
      provider: "twilio",
      agent_id: null,
    });
    t.mundo.ganchos["espelharMeta"] = () => {
      t.mundo.linha!.idExterno = outro;
    };
    const r = await reconciliarAtende(t.portas, { chave: "chave-voz" });
    expect(r.ok).toBe(true);
    expect(t.eleven.estado.numeros.get(outro)!.agent_id).toBe(t.gemeo(t.ana));
  });
});

describe("AA4: a pendência de quem atende é durável (o tronco da Meta e a passada da hora)", () => {
  const TRONCO = "phnum_meta";

  /** A linha ativa e as ligações pelo WhatsApp, com a Bia escolhida e confirmada nos dois canais. */
  async function confirmadaNaBia() {
    const c = cenario();
    adicionarAgente(c.mundo, { atende: true, nome: "Ana", idExterno: "agent_a" });
    const bia = adicionarAgente(c.mundo, { nome: "Bia", idExterno: "agent_b" });
    c.mundo.meta = { conexaoId: "cx_1", troncoId: TRONCO, agenteNoTronco: "agent_a" };
    c.eleven.estado.numeros.set(TRONCO, {
      phone_number_id: TRONCO,
      phone_number: "+5511999990000",
      label: null,
      provider: "sip_trunk",
      agent_id: "agent_a",
    });
    const r = await ativarLinhaLogica(CTX, TWILIO, c.portas);
    if (!r.ok || r.estado.situacao !== "ativa") throw new Error(JSON.stringify(r));
    expect(await c.mundo.banco.atender(bia.id, c.mundo.linha!.parametros.atualizadaEm)).toBe("ok");
    expect((await reconciliarAtende(c.portas, { chave: "chave-voz" })).ok).toBe(true);
    const noTronco = () => c.eleven.estado.numeros.get(TRONCO)?.agent_id;
    expect(noTronco()).toBe("agent_b");
    return { ...c, bia, noTronco };
  }

  it("PATCH tardio só no tronco: o início pelo WhatsApp detecta, a 1ª reconciliação falha, nada mais acontece; a passada da hora reconcilia", async () => {
    const t = await confirmadaNaBia();
    const numero = t.eleven.estado.numeros.get(t.mundo.linha!.idExterno!)!.agent_id;
    // um PATCH antigo (para a Ana) aplicado só no tronco da Meta, depois da confirmação
    t.mundo.agoraMs += 30_000;
    t.eleven.estado.numeros.get(TRONCO)!.agent_id = "agent_a";
    // a ligação pelo WhatsApp chega pelo agente da Ana: detecta, grava a pendência
    expect(await divergenciaNoTronco("agent_a", t.portas)).toBe(true);
    expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
    // o worker acordado: a 1ª reconciliação falha no tronco
    t.eleven.falhar("PATCH", `/phone-numbers/${TRONCO}`, { status: 503 });
    expect(await reconciliarNoWorker({ limiteMs: Date.now() + 60_000, portas: t.portas })).not.toBe(
      "ok",
    );
    expect(t.mundo.linha!.parametros.atendePendente).toBe(true);
    expect(t.noTronco()).toBe("agent_a");
    // a ligação acaba e nenhuma atividade acorda o worker: a pendência fica gravada. A passada da
    // hora (a manutencao_nina acorda o worker com atendePendente, AA4 no banco) reconcilia
    t.mundo.agoraMs += 60 * 60_000;
    expect(await reconciliarNoWorker({ limiteMs: Date.now() + 60_000, portas: t.portas })).toBe(
      "ok",
    );
    expect(t.noTronco()).toBe("agent_b");
    expect(t.mundo.meta!.agenteNoTronco).toBe("agent_b");
    expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
    // o número da linha não foi tocado pelo PATCH tardio e continua no gêmeo da Bia
    expect(t.eleven.estado.numeros.get(t.mundo.linha!.idExterno!)!.agent_id).toBe(numero);
  });

  it("pelo agente escolhido, com a pendência já ligada, ou com a linha em ativação: nada é gravado", async () => {
    const t = await confirmadaNaBia();
    const antes = t.mundo.linha!.parametros.atualizadaEm;
    t.mundo.chamadas.length = 0;
    expect(await divergenciaNoTronco("agent_b", t.portas)).toBe(false);
    t.mundo.linha!.parametros.atendePendente = true;
    expect(await divergenciaNoTronco("agent_a", t.portas)).toBe(false);
    t.mundo.linha!.parametros.atendePendente = false;
    t.mundo.linha!.situacao = "ativando";
    expect(await divergenciaNoTronco("agent_a", t.portas)).toBe(false);
    expect(t.mundo.linha!.parametros.atualizadaEm).toBe(antes);
    expect(t.mundo.chamadas).not.toContain("gravarLinha");
  });

  it("regressão: sem a linha, só a linha é lida e nada muda; sem as portas, nada é lido", async () => {
    const c = cenario();
    adicionarAgente(c.mundo, { atende: true, nome: "Ana", idExterno: "agent_a" });
    c.mundo.chamadas.length = 0;
    expect(await divergenciaNoTronco("agent_outro", c.portas)).toBe(false);
    expect(c.mundo.chamadas).toEqual(["lerLinha"]);
    expect(await divergenciaNoTronco("agent_outro", null)).toBe(false);
    expect(c.mundo.chamadas).toEqual(["lerLinha"]);
  });

  it("a leitura que falha não lança: a ligação segue, e a próxima entrada pede de novo", async () => {
    const t = await confirmadaNaBia();
    t.mundo.falhas.add("lerLinha");
    expect(await divergenciaNoTronco("agent_a", t.portas)).toBe(false);
    expect(console.error).toHaveBeenCalledWith("meta_atende_divergente", "falhou");
  });
});
