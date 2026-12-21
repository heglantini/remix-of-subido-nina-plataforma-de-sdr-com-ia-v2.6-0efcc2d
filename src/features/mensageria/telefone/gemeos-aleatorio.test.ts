// @vitest-environment node
// 9ª a 11ª revisões do Sol no PR #78: intercalações aleatórias da sincronia dos gêmeos, sobre os
// dublês (o mundo e a ElevenLabs falsa), com semente fixa e um relógio virtual (quem espera dorme até
// a hora dele, e as outras tarefas correm no meio). Em cada rodada, quatro lotes de confusão: duas a
// quatro sincronias (de todos, de um agente, ou o "Atualizar"), as gravações (voz, limites, agente,
// nome e a função antiga da edge que grava a linha sem o registro; às vezes o prompt de um agente
// passa de 2 MB) e um observador, juntos. Cada passo do banco tem a latência comum; por lote, poucos
// passos travam de 20 s a 130 s depois de aplicar, e poucos caem (antes de aplicar, ou com a
// resposta perdida depois). O dublê separa o adaptador do HTTP (11ª revisão): o adaptador real faz
// as recusas locais (o prompt acima de 2 MB) sem chegar ao HTTP, e só o HTTP conta como envio. O
// PATCH dá 503 ou leva de 0 a 45 s; a ElevenLabs o aplica em algum momento entre o envio e a
// resposta, e no que passa do prazo, até 10 s depois de o cliente desistir (o pressuposto da folga
// da vez). Três invariantes:
// - I1: nenhum gêmeo aparece "em dia" sem que o último PATCH (ou a criação) que chegou à ElevenLabs
//   tenha levado a configuração de agora. Conferida num retrato do banco, durante e depois de cada
//   lote e a cada clique;
// - I2: depois da confusão, com o banco no ar, os quatro gêmeos com erro de antes e de zero a três
//   falhando sempre (503 depois de 25,9 s ou 27,9 s, mais 600 ms da gravação da marca), um gêmeo sem
//   falha fica em dia em no máximo N = 2 cliques do "Atualizar". O saudável responde em 0 a 14 s, e
//   a ElevenLabs aplica o pedido em algum momento antes da resposta. Com três de 28,5 s na frente,
//   sobram menos de 40 s, e o saudável vai no 2º clique;
// - I3 (10ª revisão): a `tentativaEm` de um gêmeo só avança se um PATCH para ele saiu pelo HTTP.
// Conferido: o 06873e2 quebra a I3 na rodada 4 (a recusa local avançava a hora); as revisões de
// aa6d7e3 a eeffdd9 gravavam a hora antes do PATCH e quebram a I3 na rodada 0. Só com a I1 e a I2
// (GEMEOS_SO_I1_I2=1), o aa6d7e3 quebra a I1 (o PATCH antigo depois da vez) e o da68329 a I2 (o
// corte de 40 s depois da gravação).
import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  montarConfigGemeo,
  type ConfigGemeo,
  type DadosGemeo,
} from "@/features/servidor/telefone-elevenlabs";

import { ativarLinhaLogica } from "../configuracao/linha.server";
import { adicionarAgente, cenario, CTX, type AgenteNoMundo } from "./__testes__/mundo";
import { gemeosEmDia, sincronizarGemeos } from "./gemeos.server";
import { montarDadosDoGemeo, VEZ_MS } from "./operacoes.server";
import type { AgenteDaTela, GemeoLido, PortasTelefone } from "./portas";
import type { FormularioLinha, GemeoNaLinha } from "./tipos";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** O que a ElevenLabs falsa recebeu e aplicou, e as decisões do acaso, por rodada. */
const sim = vi.hoisted(() => ({
  ligado: false,
  /** O corpo (JSON) do último PATCH ou criação aplicado, por id do gêmeo. */
  chegou: new Map<string, string>(),
  /**
   * Decide o PATCH: 503 ou não, quando a resposta volta (`ms`) e quando a ElevenLabs aplica
   * (`aplicaEm`, desde o envio).
   */
  decidir: null as null | ((id: string) => { falha: boolean; ms: number; aplicaEm: number }),
  /** Passa o tempo (com o relógio do mundo) e deixa as outras correrem. */
  esperar: null as null | ((ms: number) => Promise<void>),
  /** Uma tarefa solta (a aplicação depois da resposta), que o relógio virtual espera terminar. */
  soltar: null as null | ((tarefa: () => Promise<void>) => void),
  /** Cada requisição HTTP de PATCH que saiu de fato: o gêmeo (para a I3). */
  despachou: null as null | ((id: string) => void),
  /** Quantas vezes o adaptador foi chamado e quantas o HTTP saiu (a recusa local não sai). */
  contagem: { adaptador: 0, http: 0 },
}));

/**
 * O HTTP do PATCH de um gêmeo (11ª revisão): só aqui a requisição "sai". O adaptador real
 * (atualizarGemeo) faz as recusas locais antes (o prompt acima de 2 MB), sem chegar aqui. A
 * ElevenLabs falsa aplica o corpo em algum momento entre o envio e a resposta; no pedido que passa do
 * prazo, o cliente desiste no prazo, e ela aplica até 10 s depois (o pressuposto da folga da vez).
 */
async function httpDoPatch(url: string, init: RequestInit, prazo: number, base: Fetch) {
  const id = decodeURIComponent(new URL(url).pathname.split("/").pop()!);
  sim.contagem.http += 1;
  sim.despachou?.(id);
  // O PATCH limpa a ferramenta com null. Na configuração efetiva isso equivale a não tê-la.
  // Esta simulação mantém a transferência desligada e exige a limpeza a cada PATCH.
  const pedido = JSON.parse(String(init.body)) as {
    workflow?: unknown;
    conversation_config: { agent: { prompt: { built_in_tools: Record<string, unknown> } } };
  };
  const ferramentas = pedido.conversation_config.agent.prompt.built_in_tools;
  expect(ferramentas["transfer_to_number"]).toBeNull();
  delete ferramentas["transfer_to_number"];
  expect(pedido.workflow).toEqual({
    nodes: { start_node: { type: "start", edge_order: [] } },
    edges: {},
  });
  delete pedido.workflow;
  const corpo = JSON.stringify(pedido);
  const aplicar = async () => {
    sim.chegou.set(id, corpo);
    return base(url, init);
  };
  if (!sim.ligado || !sim.decidir || !sim.esperar || !sim.soltar) return aplicar();
  const esperar = sim.esperar;
  const d = sim.decidir(id);
  if (d.falha) {
    await esperar(Math.min(d.ms, prazo));
    if (d.ms > prazo) throw new Error("tempo_esgotado");
    return { status: 503, text: async () => "" } as unknown as Response;
  }
  if (d.ms <= prazo) {
    const a = Math.min(d.aplicaEm, d.ms);
    await esperar(a);
    const r = await aplicar();
    await esperar(d.ms - a);
    return r;
  }
  const a = Math.min(d.aplicaEm, prazo + 10_000);
  if (a <= prazo) {
    await esperar(a);
    await aplicar();
    await esperar(prazo - a);
  } else {
    sim.soltar(async () => {
      await esperar(a);
      await aplicar();
    });
    await esperar(prazo);
  }
  throw new Error("tempo_esgotado");
}

vi.mock("@/features/servidor/telefone-elevenlabs", async (original) => {
  const real = await original<typeof import("@/features/servidor/telefone-elevenlabs")>();
  return {
    ...real,
    atualizarGemeo: (
      chave: string,
      id: string,
      config: ConfigGemeo,
      opcoes?: { prazoMs?: number; fetch?: Fetch },
    ) => {
      sim.contagem.adaptador += 1;
      const base = opcoes!.fetch!;
      return real.atualizarGemeo(chave, id, config, {
        ...opcoes,
        fetch: (url: string, init?: RequestInit) =>
          httpDoPatch(url, init ?? {}, opcoes?.prazoMs ?? Infinity, base),
      });
    },
    criarGemeo: async (chave: string, d: DadosGemeo, opcoes?: { prazoMs?: number }) => {
      const r = await real.criarGemeo(chave, d, opcoes);
      if (r.ok) {
        const { marca: _m, ...semMarca } = d;
        void _m;
        sim.chegou.set(r.agenteId, JSON.stringify(real.montarConfigGemeo(semMarca)));
      }
      return r;
    },
  };
});

const TWILIO: FormularioLinha = {
  numero: "+55 48 3333-4444",
  nomeEmpresa: "Loja Exemplo",
  provedor: "twilio",
  twilio: { accountSid: "AC0123456789abcdef0123456789abcdef", authToken: "f".repeat(32) },
};

/**
 * Só para conferir as revisões anteriores, que gravavam a hora antes do PATCH (e por isso quebram a
 * I3 logo de cara): GEMEOS_SO_I1_I2=1 desliga a I3 e conta a gravação da hora como a da marca.
 */
const SO_I1_I2 = process.env["GEMEOS_SO_I1_I2"] === "1";
/** A semente fixa; outra, só para explorar: SEMENTE_GEMEOS=<n> npx vitest run <este arquivo>. */
const SEMENTE = Number(process.env["SEMENTE_GEMEOS"] ?? 20261209);
const RODADAS = 2000;
/** I2: em quantos cliques um gêmeo sem falha fica em dia (4 gêmeos, três tentativas por vez). */
const N_CLIQUES = 2;

/** mulberry32: o acaso com semente. */
function acaso(semente: number) {
  let a = semente >>> 0;
  const prox = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    prox,
    int: (n: number) => Math.floor(prox() * n),
    chance: (p: number) => prox() < p,
    um: <T>(xs: readonly T[]) => xs[Math.floor(prox() * xs.length)]!,
  };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  // o hash sem a fila de threads do Node: a ordem das tarefas depende só da semente
  vi.spyOn(globalThis.crypto.subtle, "digest").mockImplementation(async (_alg, dados) => {
    const bytes =
      dados instanceof ArrayBuffer
        ? new Uint8Array(dados)
        : new Uint8Array(
            (dados as ArrayBufferView).buffer,
            (dados as ArrayBufferView).byteOffset,
            (dados as ArrayBufferView).byteLength,
          );
    const h = createHash("sha256").update(bytes).digest();
    return h.buffer.slice(h.byteOffset, h.byteOffset + h.byteLength) as ArrayBuffer;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  sim.ligado = false;
  sim.decidir = null;
  sim.esperar = null;
});

function telaDe(a: AgenteNoMundo): AgenteDaTela {
  const {
    linhaIdExterno: _1,
    linhaVersaoConfig: _2,
    linhaSincronizadoEm: _3,
    linhaErroSincronia: _4,
    atualizadoEm: _5,
    ...tela
  } = structuredClone(a);
  void [_1, _2, _3, _4, _5];
  return tela;
}

function lidoDe(a: AgenteNoMundo): GemeoLido {
  return {
    agenteId: a.id,
    linhaIdExterno: a.linhaIdExterno,
    linhaVersaoConfig: a.linhaVersaoConfig,
    linhaSincronizadoEm: a.linhaSincronizadoEm,
    linhaErroSincronia: a.linhaErroSincronia,
    atualizadoEm: a.atualizadoEm,
  };
}

/** Uma rodada: a linha ativa com quatro agentes e os gêmeos em dia, e as portas com o acaso. */
async function rodada(n: number) {
  const r = acaso(SEMENTE + n);
  const { mundo, eleven, portas: base } = cenario();
  // o prazo de cada pedido é o que a sincronia pede (sem o teto de 1 s dos outros testes)
  const portas: PortasTelefone = { ...base, http: { fetch: eleven.fetch } };
  adicionarAgente(mundo, { atende: true, nome: "Ana" });
  const ativou = await ativarLinhaLogica(CTX, TWILIO, portas);
  if (!ativou.ok) throw new Error(JSON.stringify(ativou));
  for (const nome of ["Bia", "Carla", "Duda"]) adicionarAgente(mundo, { nome });
  const criou = await sincronizarGemeos({ portas });
  if (!criou || criou.criados !== 3) throw new Error(`setup: ${JSON.stringify(criou)}`);

  const registro: string[] = [];
  const log = (s: string) => registro.push(`${Math.round(mundo.agoraMs / 100) / 10}s ${s}`);
  const ceder = async () => {
    for (let k = r.int(4); k > 0; k -= 1) await Promise.resolve();
  };
  let caos = true;
  /**
   * O relógio virtual da confusão: quem espera dorme até a hora dele, e as outras tarefas correm no
   * meio. Quando todas estão paradas, o relógio pula para o próximo despertar (rodar). Fora da
   * confusão (o I2, uma tarefa só), esperar só avança o relógio.
   */
  const fila: { t: number; seq: number; acordar: () => void }[] = [];
  let seq = 0;
  const esperar = async (ms: number) => {
    if (!caos) {
      mundo.agoraMs += ms;
      return;
    }
    if (ms <= 0) return ceder();
    await new Promise<void>((acordar) => fila.push({ t: mundo.agoraMs + ms, seq: seq++, acordar }));
  };
  /** As tarefas soltas (a ElevenLabs aplicando um PATCH depois de o cliente desistir). */
  let soltas = 0;
  const soltar = (tarefa: () => Promise<void>) => {
    soltas += 1;
    void tarefa().finally(() => {
      soltas -= 1;
    });
  };
  /** Roda as tarefas juntas até todas terminarem, pulando o relógio quando todas dormem. */
  const rodar = async (tarefas: Promise<unknown>[]) => {
    let fim = false;
    const todas = Promise.allSettled(tarefas).then((x) => {
      fim = true;
      return x;
    });
    const pausa = () => new Promise((ok) => setImmediate(ok));
    const acabou = () => fim && soltas === 0;
    for (let passos = 0; !acabou(); passos += 1) {
      // todas as tarefas param (os imports dinâmicos levam alguns giros do laço de eventos)
      for (let k = 0; k < 6; k += 1) await pausa();
      for (let k = 0; !acabou() && fila.length === 0 && k < 200; k += 1) await pausa();
      if (acabou()) break;
      if (fila.length === 0) throw new Error(`rodada ${n}: tarefas presas sem despertar`);
      if (passos > 100_000) throw new Error(`rodada ${n}: passos demais`);
      fila.sort((a, b) => a.t - b.t || a.seq - b.seq);
      const prox = fila.shift()!;
      mundo.agoraMs = Math.max(mundo.agoraMs, prox.t);
      prox.acordar();
    }
    const fins = await todas;
    for (const f of fins) if (f.status === "rejected") throw f.reason;
  };

  // I3 (10ª revisão): a `tentativaEm` de um gêmeo só avança se um PATCH para ele foi despachado.
  // Cada despacho guarda a hora; o avanço tem de ser para a hora de um despacho ainda não usado (ou
  // um milissegundo depois da anterior, quando o relógio não andou), e consome esse despacho
  const despachos = new Map<string, number[]>();
  let contarDespachos = false;
  sim.despachou = (id) => {
    if (!contarDespachos) return;
    despachos.set(id, [...(despachos.get(id) ?? []), mundo.agoraMs]);
  };
  type Registros = Record<string, GemeoNaLinha>;
  const fotos = new Map<string, Registros>();
  const fotografar = () => {
    const l = mundo.linha!;
    fotos.set(l.parametros.atualizadaEm, structuredClone(l.parametros.gemeos ?? {}));
  };
  fotografar();
  const violacoes: string[] = [];
  const gravarCru = portas.banco.gravarLinha.bind(portas.banco);
  portas.banco.gravarLinha = async (id, g, se, extras) => {
    const ok = await gravarCru(id, g, se, extras);
    if (!ok) return ok;
    const antes = fotos.get(se) ?? {};
    const depois = g.gemeos ?? {};
    fotografar();
    if (!contarDespachos || SO_I1_I2) return ok;
    for (const k of Object.keys(depois)) {
      const b = antes[k];
      const a = depois[k]!;
      if (process.env["DEBUG_GEMEOS"] && JSON.stringify(a) !== JSON.stringify(b ?? null)) {
        log(`registro ${k.slice(-4)}: ${JSON.stringify(b ?? null)} -> ${JSON.stringify(a)}`);
      }
      const tb = b?.tentativaEm ? Date.parse(b.tentativaEm) : -Infinity;
      const ta = a.tentativaEm ? Date.parse(a.tentativaEm) : -Infinity;
      if (ta <= tb) continue;
      const lista = despachos.get(a.id) ?? [];
      const i = lista.findIndex((d) => d === ta || (ta === tb + 1 && d <= ta));
      if (i < 0) {
        // guardada, e não lançada: o código de produção engole o erro da gravação (melhor esforço)
        violacoes.push(
          `I3 (rodada ${n}): a tentativaEm de ${a.id} avançou para ${a.tentativaEm} sem PATCH ` +
            `despachado nessa hora\n` +
            registro.join("\n"),
        );
      } else {
        lista.splice(i, 1);
      }
    }
    return ok;
  };

  // o banco e a Nina com atrasos e falhas: antes de cada passo, as outras correm; às vezes o banco
  // cai antes, ou depois de gravar (a resposta se perde); a gravação às vezes é lenta
  // Por lote, poucos passos travam muito (a resposta demora de 20 s a 130 s, depois de aplicar) e
  // poucos caem (o banco fora antes de aplicar, ou a resposta perdida depois); os outros só levam a
  // latência comum. Assim as sincronias andam, e as janelas de corrida aparecem
  let passo = 0;
  const travas = new Map<number, number>();
  const quedas = new Map<number, "antes" | "depois">();
  const novoLote = () => {
    passo = 0;
    travas.clear();
    quedas.clear();
    for (let k = r.int(5); k > 0; k -= 1)
      travas.set(r.int(90), r.um([20_000, 45_000, 70_000, 130_000]));
    for (let k = r.int(3); k > 0; k -= 1) quedas.set(r.int(90), r.chance(0.5) ? "antes" : "depois");
  };
  const embrulhar = <T extends object>(alvo: T, nomes: readonly string[]) => {
    for (const nome of nomes) {
      const orig = (alvo as Record<string, unknown>)[nome] as (...a: unknown[]) => Promise<unknown>;
      (alvo as Record<string, unknown>)[nome] = async (...args: unknown[]) => {
        if (!caos) return orig.apply(alvo, args);
        const i = passo++;
        if (r.chance(0.3)) await esperar(r.um([200, 1_000, 2_000]));
        else await ceder();
        if (quedas.get(i) === "antes") {
          log(`banco fora em ${nome}`);
          throw new Error("banco_fora");
        }
        const v = await orig.apply(alvo, args);
        // a gravação da linha (a tentativa, a confirmação, a reversão) é a que mais trava
        const trava =
          travas.get(i) ??
          (nome === "gravarLinha" && r.chance(0.06) ? r.um([70_000, 130_000]) : undefined);
        if (trava) {
          log(`${nome} demora ${trava / 1000} s para responder`);
          await esperar(trava);
        }
        if (quedas.get(i) === "depois") {
          log(`${nome} aplicou e a resposta se perdeu`);
          throw new Error("banco_fora");
        }
        return v;
      };
    }
  };
  embrulhar(portas.banco, [
    "lerLinha",
    "lerLinhaPorId",
    "listarGemeos",
    "gravarGemeo",
    "gravarLinha",
  ]);
  embrulhar(portas.nina, ["listarAgentes", "vozPadrao", "limites", "contexto", "chaveDaVoz"]);

  /** I1 num retrato do banco: em dia só com o último corpo que chegou igual à configuração de agora. */
  const confereI1 = async (onde: string) => {
    if (violacoes.length > 0) throw new Error(violacoes[0]);
    const retrato = {
      voz: mundo.voz,
      limites: structuredClone(mundo.limites),
      contexto: structuredClone(mundo.contexto),
      linha: structuredClone(mundo.linha!),
      agentes: structuredClone(mundo.agentes),
      chegou: new Map(sim.chegou),
    };
    const p = {
      ...portas,
      nina: {
        ...portas.nina,
        vozPadrao: async () => retrato.voz,
        limites: async () => retrato.limites,
        contexto: async () => retrato.contexto,
      },
    } as PortasTelefone;
    const emDia = await gemeosEmDia(
      p,
      retrato.linha,
      retrato.agentes.map(telaDe),
      retrato.agentes.map(lidoDe),
    );
    for (const agenteId of emDia) {
      if (violacoes.length > 0) throw new Error(violacoes[0]);
      const a = retrato.agentes.find((x) => x.id === agenteId)!;
      const dados = montarDadosDoGemeo(
        { vozPadrao: retrato.voz, limites: retrato.limites, contexto: retrato.contexto },
        retrato.linha,
        telaDe(a),
        portas.ref ?? null,
      );
      if ("ok" in dados) throw new Error("dados");
      const agora = JSON.stringify(montarConfigGemeo(dados));
      if (retrato.chegou.get(a.linhaIdExterno!) !== agora) {
        throw new Error(
          `I1 (${onde}, rodada ${n}): ${a.nome} em dia sem o último PATCH com a configuração de agora\n` +
            registro.join("\n"),
        );
      }
    }
  };

  return {
    r,
    mundo,
    eleven,
    portas,
    log,
    esperar,
    ceder,
    rodar,
    soltar,
    fotografar,
    novoLote,
    contarDespachos: () => {
      contarDespachos = true;
    },
    confereI1,
    desligar: () => (caos = false),
    registro,
  };
}

describe("intercalações aleatórias dos gêmeos (9ª revisão do PR #78)", () => {
  it(`semente ${SEMENTE}, ${RODADAS} rodadas: I1 sempre, e I2 em até ${N_CLIQUES} cliques`, async () => {
    // os módulos que a sincronia importa na hora, já carregados: a ordem só depende da semente
    await import("./padrao.server");
    await import("../endereco-site.server");
    const achados = { rodadas: 0, i2Cliques: [0, 0, 0] as number[], patches: 0, falhas: 0 };
    const fins: Record<string, number> = {};
    const contar = (f: Awaited<ReturnType<typeof sincronizarGemeos>>) => {
      const k = !f
        ? "nada"
        : f.interrompida
          ? "interrompida"
          : f.atualizados > 0
            ? "atualizou"
            : f.adiados > 0
              ? "adiou"
              : f.falhas > 0
                ? "falhou"
                : "vazia";
      fins[k] = (fins[k] ?? 0) + 1;
    };
    for (let n = 0; n < RODADAS; n += 1) {
      sim.chegou = new Map();
      sim.ligado = false;
      const t = await rodada(n);
      const { r, mundo, portas, log, esperar, confereI1, rodar, soltar, fotografar, novoLote } = t;
      await confereI1("depois de criar");
      t.contarDespachos();
      sim.ligado = true;
      sim.esperar = esperar;
      sim.soltar = soltar;
      sim.decidir = () => {
        const falha = r.chance(0.15);
        const ms = r.um([0, 3_000, 14_000, 26_500, 45_000]);
        achados.patches += 1;
        if (falha) achados.falhas += 1;
        // a ElevenLabs aplica em algum momento entre o envio e a resposta (ou até 10 s depois de o
        // cliente desistir, no PATCH que passa do prazo)
        return { falha, ms, aplicaEm: Math.round(r.prox() * (ms + 10_000)) };
      };
      const agentes = () => mundo.agentes.map((a) => a.id);
      const sincronia = async (rotulo: string) => {
        // começos espalhados: umas pegam a vez que outra deixou vencer no meio
        await esperar(r.um([0, 60_000, 125_000, 200_000, 300_000, 420_000]));
        // o "Atualizar" pesa dobrado: é ele que não deixa atrás quem não recebeu nada
        const tipo = Math.min(r.int(4), 2);
        const ids = agentes();
        if (tipo === 0) {
          log(`${rotulo}: sincronia de todos`);
          contar(await sincronizarGemeos({ portas }));
        } else if (tipo === 1) {
          const id = r.um(ids);
          log(`${rotulo}: sincronia de um`);
          contar(await sincronizarGemeos({ portas, agenteIds: [id] }));
        } else {
          log(`${rotulo}: Atualizar`);
          contar(await sincronizarGemeos({ portas, soAtrasados: true }));
        }
      };
      const gravacoes = async () => {
        for (let k = 4 + r.int(5); k > 0; k -= 1) {
          await esperar(r.um([0, 1_000, 15_000, 60_000]));
          // a função antiga da edge pesa dobrado: é ela que troca o registro por fora
          const o = r.int(7);
          if (o === 0) {
            mundo.voz = r.um(["voz-1", "voz-2", "voz-3"]);
            log(`voz ${mundo.voz}`);
          } else if (o === 1) {
            mundo.limites = { ...mundo.limites, porDia: r.um([10, 50, 90]) };
            log(`limites ${mundo.limites.porDia}`);
          } else if (o === 2) {
            const a = r.um(mundo.agentes);
            // às vezes o prompt passa de 2 MB: o adaptador recusa sem HTTP (a I3 confere)
            a.instrucoes = r.chance(0.04)
              ? "x".repeat(2_100_000)
              : r.um(["Seja breve.", "Ofereça a avaliação.", ""]);
            a.atualizadoEm = new Date(
              Math.max(Date.parse(a.atualizadoEm) + 1, mundo.agoraMs),
            ).toISOString();
            log(`Salvar de ${a.nome}`);
          } else if (o === 3) {
            mundo.linha!.nomeEmpresa = r.um(["Loja Exemplo", "Loja Nova", "Loja Zz"]);
            log(`nome ${mundo.linha!.nomeEmpresa}`);
          } else if (o === 4 || o === 6) {
            const { gemeos: _sai, ...resto } = mundo.linha!.parametros;
            void _sai;
            mundo.linha!.parametros = {
              ...resto,
              atualizadaEm: new Date(
                Math.max(Date.parse(resto.atualizadaEm) + 1, mundo.agoraMs),
              ).toISOString(),
            };
            fotografar();
            log("função antiga da edge grava a linha sem o registro");
          } else {
            await esperar(r.um([30_000, 90_000, 150_000]));
            log("o tempo passa");
          }
        }
      };
      const observador = async () => {
        for (let k = 0; k < 8; k += 1) {
          await esperar(r.um([0, 5_000, 20_000, 40_000]));
          await confereI1("durante");
        }
      };
      // quatro lotes de confusão: duas ou três sincronias, as gravações e o observador, juntos
      for (let lote = 0; lote < 4; lote += 1) {
        novoLote();
        const quantas = 2 + r.int(3);
        const tarefas = [
          ...Array.from({ length: quantas }, (_, i) => sincronia(`S${lote}.${i}`)),
          gravacoes(),
          observador(),
        ];
        await rodar(tarefas);
        await confereI1(`fim do lote ${lote}`);
      }

      // I2: o banco no ar, sem atrasos. Os quatro gêmeos com erro de uma tentativa de antes, em
      // ordem de tentativa sorteada; de zero a três falham sempre (503 depois de 25,9 s ou 27,9 s de
      // PATCH, mais os 600 ms da gravação da marca), os outros respondem na hora. Com três falhando
      // em 28,5 s na frente, sobram menos de 40 s, e o saudável só vai no 2º clique
      t.desligar();
      mundo.agoraMs += 2 * VEZ_MS;
      // o prompt acima de 2 MB é uma falha do gêmeo (recusa local): na I2, todos com o prompt normal
      for (const a of mundo.agentes) if (a.instrucoes.length > 10_000) a.instrucoes = "Seja breve.";
      const ordem = [...mundo.agentes].sort(() => r.prox() - 0.5);
      for (const [i, a] of ordem.entries()) {
        a.linhaErroSincronia = "A ElevenLabs não respondeu.";
        const atual = mundo.linha!.parametros.gemeos?.[a.id];
        (mundo.linha!.parametros.gemeos ??= {})[a.id] = {
          id: a.linhaIdExterno!,
          enviado: null,
          tentativaEm: new Date(mundo.agoraMs - 3_600_000 + i * 1_000).toISOString(),
          envio: atual?.envio ?? null,
        };
      }
      fotografar();
      const falham = new Set(
        [...mundo.agentes]
          .sort(() => r.prox() - 0.5)
          .slice(0, r.int(4))
          .map((a) => a.linhaIdExterno!),
      );
      const demora = r.um([25_900, 27_900]);
      // 11ª revisão: o saudável também com atraso de verdade, aplicado entre o envio e a resposta
      sim.decidir = (id) => {
        if (falham.has(id)) return { falha: true, ms: demora, aplicaEm: 0 };
        const ms = r.um([0, 3_000, 8_000, 14_000]);
        return { falha: false, ms, aplicaEm: Math.round(r.prox() * ms) };
      };
      const gravarLinha = portas.banco.gravarLinha.bind(portas.banco);
      portas.banco.gravarLinha = async (id, g, se, extras) => {
        const antes = mundo.linha?.parametros.gemeos ?? {};
        const ok = await gravarLinha(id, g, se, extras);
        const tentativa = Object.entries(g.gemeos ?? {}).some(
          ([k, e]) =>
            e.enviado === null &&
            ((!!e.envio && antes[k]?.envio !== e.envio) ||
              (SO_I1_I2 && antes[k]?.tentativaEm !== e.tentativaEm)),
        );
        if (ok && tentativa) mundo.agoraMs += 600;
        return ok;
      };
      const saudaveis = mundo.agentes
        .filter((a) => !falham.has(a.linhaIdExterno!))
        .map((a) => a.id);
      let cliques = 0;
      const emDia = async () =>
        gemeosEmDia(
          portas,
          mundo.linha!,
          await portas.nina.listarAgentes(),
          await portas.banco.listarGemeos(),
        );
      let emDiaAgora = await emDia();
      while (!saudaveis.every((id) => emDiaAgora.has(id))) {
        if (cliques === N_CLIQUES) {
          throw new Error(
            `I2 (rodada ${n}): gêmeo sem falha fora de dia depois de ${N_CLIQUES} cliques\n` +
              t.registro.join("\n"),
          );
        }
        cliques += 1;
        log(`clique ${cliques} do Atualizar`);
        await sincronizarGemeos({ portas, soAtrasados: true });
        await confereI1(`clique ${cliques}`);
        mundo.agoraMs += VEZ_MS;
        emDiaAgora = await emDia();
      }
      achados.i2Cliques[cliques] = (achados.i2Cliques[cliques] ?? 0) + 1;
      achados.rodadas += 1;
    }
    expect(achados.rodadas).toBe(RODADAS);
    // o acaso exercitou as falhas e os cliques
    expect(achados.falhas).toBeGreaterThan(100);
    process.stdout.write(
      `gemeos-aleatorio ${JSON.stringify({ ...achados, fins, ...sim.contagem })}\n`,
    );
    // a recusa local apareceu: o adaptador foi chamado mais vezes do que o HTTP saiu
    expect(sim.contagem.adaptador).toBeGreaterThan(sim.contagem.http);
  }, 600_000);
});
