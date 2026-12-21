// @vitest-environment node
// A sincronia dos gêmeos da linha (seção 9.9 e T14): o PATCH e a criação com a vez (P2-17) e a
// reconferência, e o erro só na coluna do gêmeo. Sobre os dublês (o mundo e a ElevenLabs falsa).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { compararGemeo, nomeDoGemeo } from "@/features/servidor/telefone-elevenlabs";

import {
  agentesNosCanaisLogica,
  ativarLinhaLogica,
  conferirLinhaLogica,
  salvarAjustesLinhaLogica,
} from "../configuracao/linha.server";
import { adicionarAgente, cenario, CTX } from "./__testes__/mundo";
import type { ElevenFalsa } from "./__testes__/eleven";
import { reconciliarAtende } from "./atende.server";
import { FALA_EQUIPE_CONFIRMADA, FALA_EQUIPE_CONTINUIDADE } from "./falas";
import { conferirGemeos, gemeosEmDia, sincronizarGemeos } from "./gemeos.server";
import type { PortasTelefone } from "./portas";
import { VEZ_MS } from "./operacoes.server";
import { VERSAO_AGENTE_TELEFONE, type FormularioLinha, type GemeoNaLinha } from "./tipos";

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

/** A linha ativa com Ana (atende, com gêmeo) e Bia, que chega depois, ainda sem gêmeo. */
async function pronto() {
  const c = cenario();
  const ana = adicionarAgente(c.mundo, { atende: true, nome: "Ana" });
  const r = await ativarLinhaLogica(CTX, TWILIO, c.portas);
  if (!r.ok) throw new Error(JSON.stringify(r));
  const bia = adicionarAgente(c.mundo, { nome: "Bia" });
  const gemeo = (id: string) => c.mundo.agentes.find((a) => a.id === id)!.linhaIdExterno;
  const patches = () =>
    c.eleven.pedidos
      .filter((p) => p.metodo === "PATCH" && p.url.includes("/v1/convai/agents/"))
      .map((p) => decodeURIComponent(new URL(p.url).pathname.split("/").pop()!));
  return { ...c, ana, bia, gemeo, patches };
}

describe("sincronizarGemeos", () => {
  it("o PATCH do que existe e a criação do que falta, com a vez limpa no fim", async () => {
    const { mundo, eleven, portas, ana, bia, gemeo, patches } = await pronto();
    expect(gemeo(bia.id)).toBeNull();
    const r = await sincronizarGemeos({ portas });
    expect(r).toEqual({ atualizados: 1, criados: 1, falhas: 0, adiados: 0 });
    expect(patches()).toEqual([gemeo(ana.id)]);
    expect(eleven.estado.agentes.has(gemeo(bia.id)!)).toBe(true);
    expect(mundo.agentes.find((a) => a.id === bia.id)).toMatchObject({
      linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
      linhaErroSincronia: null,
    });
    // a criação não mexe em quem atende nem nos números
    expect(eleven.estado.numeros.get(mundo.linha!.idExterno!)?.agent_id).toBe(gemeo(ana.id));
    expect(mundo.linha!.parametros.reconciliando).toBeNull();
    expect(mundo.linha!.parametros.criados.map((c) => c.id)).toContain(gemeo(bia.id));
  });

  it("P2-17: com a vez ocupada, nada é pedido; o gêmeo que existe fica atrás e a criação fica para depois", async () => {
    const { mundo, portas, ana, bia, gemeo, patches } = await pronto();
    const ate = new Date(mundo.agoraMs + VEZ_MS).toISOString();
    mundo.linha!.parametros = { ...mundo.linha!.parametros, reconciliando: { ate, dono: "outro" } };
    const antes = patches().length;
    expect(await sincronizarGemeos({ portas })).toEqual({
      atualizados: 0,
      criados: 0,
      falhas: 0,
      adiados: 2,
    });
    expect(patches()).toHaveLength(antes);
    expect(gemeo(bia.id)).toBeNull();
    expect(mundo.agentes.find((a) => a.id === ana.id)).toMatchObject({
      linhaIdExterno: gemeo(ana.id),
      linhaVersaoConfig: 0,
    });
    expect(mundo.linha!.parametros.reconciliando).toMatchObject({ dono: "outro" });
    // com a vez livre, a sincronia seguinte leva o gêmeo ao estado novo
    mundo.agoraMs += VEZ_MS;
    expect(await sincronizarGemeos({ portas, agenteIds: [ana.id] })).toMatchObject({
      atualizados: 1,
    });
    expect(mundo.agentes.find((a) => a.id === ana.id)!.linhaVersaoConfig).toBe(
      VERSAO_AGENTE_TELEFONE,
    );
  });

  it("o PATCH que falha só marca a coluna de erro do gêmeo", async () => {
    const { mundo, eleven, portas, ana, gemeo } = await pronto();
    eleven.falhar("PATCH", "/v1/convai/agents/", { status: 500 });
    const r = await sincronizarGemeos({ portas, agenteIds: [ana.id] });
    expect(r).toMatchObject({ atualizados: 0, falhas: 1 });
    expect(mundo.agentes.find((a) => a.id === ana.id)).toMatchObject({
      linhaIdExterno: gemeo(ana.id),
    });
    expect(mundo.agentes.find((a) => a.id === ana.id)!.linhaErroSincronia).toBeTruthy();
  });

  it("sem as portas, sem a linha ativa ou sem a chave: nada", async () => {
    const { mundo, portas } = await pronto();
    expect(await sincronizarGemeos({ portas: null })).toBeNull();
    mundo.linha!.situacao = "desativando";
    expect(await sincronizarGemeos({ portas })).toBeNull();
    const vazio = cenario();
    expect(await sincronizarGemeos({ portas: vazio.portas })).toBeNull();
  });

  it("P2-6: dois Atualizar todos ao mesmo tempo criam um gêmeo só", async () => {
    const { mundo, eleven, portas, bia, gemeo } = await pronto();
    const criacoes = () =>
      eleven.pedidos.filter((p) => p.metodo === "POST" && p.url.includes("/agents/create")).length;
    const antes = criacoes();
    // o segundo roda inteiro entre a leitura do primeiro e a vez dele
    let dentro: Awaited<ReturnType<typeof sincronizarGemeos>> = null;
    mundo.ganchos["gravarLinha"] = async () => {
      dentro = await sincronizarGemeos({ portas });
    };
    const fora = await sincronizarGemeos({ portas });
    expect(dentro).toMatchObject({ criados: 1 });
    expect(fora).toMatchObject({ criados: 0, adiados: 0 });
    expect(criacoes() - antes).toBe(1);
    expect(eleven.estado.agentes.has(gemeo(bia.id)!)).toBe(true);
    expect(mundo.linha!.parametros.reconciliando).toBeNull();
  });

  it("P2-6 e P2-17: um Salvar no meio do PATCH: ele não fica em dia, e a mesma vez manda a configuração nova", async () => {
    const { mundo, eleven, portas, ana, gemeo, patches } = await pronto();
    const a = mundo.agentes.find((x) => x.id === ana.id)!;
    mundo.agoraMs += 60_000;
    const antes = patches().length;
    // o Salvar grava a linha do agente entre o PATCH desta leitura e a marca de sincronizado
    mundo.ganchos["gravarGemeo"] = () => {
      a.nome = "Ana Nova";
      a.atualizadoEm = new Date(mundo.agoraMs + 1).toISOString();
      mundo.agoraMs += 1_000;
    };
    const r = await sincronizarGemeos({ portas, agenteIds: [ana.id] });
    expect(r).toMatchObject({ atualizados: 1, falhas: 0, adiados: 0 });
    expect(patches().slice(antes)).toEqual([gemeo(ana.id), gemeo(ana.id)]);
    expect(eleven.estado.agentes.get(gemeo(ana.id)!)!.name).toContain("Ana Nova");
    // o carimbo é o da segunda leitura, depois do Salvar
    expect(a.linhaSincronizadoEm).toBe(new Date(mundo.agoraMs).toISOString());
    expect(mundo.linha!.parametros.reconciliando).toBeNull();
  });

  it("P2-17: a linha do agente muda a cada volta: o gêmeo fica atrás, sem carimbo novo", async () => {
    const { mundo, portas, ana } = await pronto();
    const a = mundo.agentes.find((x) => x.id === ana.id)!;
    const antes = a.linhaSincronizadoEm;
    mundo.agoraMs += 60_000;
    let salvos = 0;
    const salvar = () => {
      salvos += 1;
      a.atualizadoEm = new Date(mundo.agoraMs + salvos).toISOString();
    };
    // um Salvar no meio de cada PATCH (o gancho se apaga depois de rodar)
    const original = portas.banco.gravarGemeo.bind(portas.banco);
    portas.banco.gravarGemeo = async (id, s) => {
      if (s.seAtualizadoEm !== undefined) salvar();
      return original(id, s);
    };
    const r = await sincronizarGemeos({ portas, agenteIds: [ana.id] });
    expect(r).toMatchObject({ atualizados: 0, falhas: 0, adiados: 1 });
    expect(a.linhaSincronizadoEm).toBe(antes);
    expect(a.linhaVersaoConfig).toBe(0);
  });

  it("P2-17: um Salvar durante a criação: o id vai para a coluna, mas a configuração fica atrás", async () => {
    const { mundo, eleven, portas, bia, gemeo } = await pronto();
    const b = mundo.agentes.find((x) => x.id === bia.id)!;
    mundo.agoraMs += 60_000;
    // o Salvar grava a linha do agente enquanto o POST está no ar
    eleven.falhar("POST", "/agents/create", () => {
      b.nome = "Beatriz Nova";
      b.atualizadoEm = new Date(mundo.agoraMs + 1).toISOString();
      return null;
    });
    const r = await sincronizarGemeos({ portas, agenteIds: [bia.id] });
    expect(r).toMatchObject({ criados: 1, falhas: 0 });
    expect(gemeo(bia.id)).toBeTruthy();
    expect(b).toMatchObject({ linhaVersaoConfig: 0, linhaSincronizadoEm: null });
    // a sincronia seguinte leva a configuração nova
    expect(await sincronizarGemeos({ portas, agenteIds: [bia.id] })).toMatchObject({
      atualizados: 1,
    });
    expect(eleven.estado.agentes.get(gemeo(bia.id)!)!.name).toContain("Beatriz Nova");
    expect(b.linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE);
  });

  it("P2-17 (a sonda do Sol): o PATCH antigo segurado e liberado por último não vence a configuração nova", async () => {
    const { mundo, eleven, portas, bia, gemeo } = await pronto();
    // Bia com gêmeo, em dia
    await sincronizarGemeos({ portas, agenteIds: [bia.id] });
    const b = mundo.agentes.find((x) => x.id === bia.id)!;
    const id = gemeo(bia.id)!;
    mundo.agoraMs += 60_000;
    // o primeiro PATCH (Bia) responde 200, mas só é aplicado lá no fim
    let preso: { name: string } | null = null;
    eleven.falhar("PATCH", `/v1/convai/agents/${id}`, (p) => {
      preso = p.corpo as { name: string };
      return { status: 200 };
    });
    let segunda: Awaited<ReturnType<typeof sincronizarGemeos>> = null;
    mundo.ganchos["gravarGemeo"] = async () => {
      // o Salvar de Beatriz Nova e a sincronia dele, inteira, com o primeiro PATCH ainda no ar
      b.nome = "Beatriz Nova";
      b.atualizadoEm = new Date(mundo.agoraMs + 1).toISOString();
      mundo.agoraMs += 1_000;
      segunda = await sincronizarGemeos({ portas, agenteIds: [bia.id] });
      // e o PATCH antigo chega à ElevenLabs por último
      eleven.estado.agentes.get(id)!.name = preso!.name;
    };
    const primeira = await sincronizarGemeos({ portas, agenteIds: [bia.id] });
    // a segunda não fez PATCH (a vez era da primeira): deixou o gêmeo atrás
    expect(segunda).toMatchObject({ atualizados: 0, adiados: 1 });
    // a primeira releu e mandou a configuração nova, ainda com a vez
    expect(primeira).toMatchObject({ atualizados: 1 });
    expect(eleven.estado.agentes.get(id)!.name).toContain("Beatriz Nova");
    expect(b).toMatchObject({
      linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
      linhaErroSincronia: null,
    });
  });

  it("P2-6: o carimbo de sincronizado é o instante da leitura, não o do fim", async () => {
    const { mundo, portas, ana } = await pronto();
    mundo.agoraMs += 60_000;
    const lido = new Date(mundo.agoraMs).toISOString();
    mundo.ganchos["gravarGemeo"] = () => {
      mundo.agoraMs += 30_000;
    };
    await sincronizarGemeos({ portas, agenteIds: [ana.id] });
    expect(mundo.agentes.find((x) => x.id === ana.id)!.linhaSincronizadoEm).toBe(lido);
  });

  it("mudar o nome da empresa nos Ajustes sincroniza os gêmeos", async () => {
    const { mundo, portas, ana, gemeo, patches } = await pronto();
    const r = await salvarAjustesLinhaLogica(
      CTX,
      { linhaId: mundo.linha!.id, campos: { nomeEmpresa: "Loja Nova" } },
      portas,
    );
    expect(r.ok).toBe(true);
    expect(patches()).toContain(gemeo(ana.id));
  });

  it("a leitura da linha que falha antes de qualquer PATCH: a sincronia diz que parou no meio (3ª revisão do PR #78)", async () => {
    for (const passo of ["lerLinha", "listarAgentes"]) {
      const { mundo, portas, ana, patches } = await pronto();
      const antes = patches().length;
      mundo.falhas.add(passo);
      const r = await sincronizarGemeos({ portas });
      expect(r).toEqual({
        atualizados: 0,
        criados: 0,
        falhas: 0,
        adiados: 0,
        interrompida: true,
      });
      expect(patches()).toHaveLength(antes);
      // 4ª revisão: a mudança que não chegou deixa o gêmeo pendente, para o "Atualizar" mandar
      expect(mundo.agentes.find((a) => a.id === ana.id)!.linhaVersaoConfig).toBe(0);
    }
  });

  it("a vez que não se toma por erro do banco: o gêmeo que existe fica pendente, como com a vez ocupada (4ª revisão do PR #78)", async () => {
    const { mundo, portas, ana, patches } = await pronto();
    const antes = patches().length;
    mundo.ganchos["gravarLinha"] = async () => {
      throw new Error("banco_fora");
    };
    const r = await sincronizarGemeos({ portas, agenteIds: [ana.id] });
    expect(r).toMatchObject({ atualizados: 0, adiados: 1 });
    expect(patches()).toHaveLength(antes);
    expect(mundo.agentes.find((a) => a.id === ana.id)!.linhaVersaoConfig).toBe(0);
  });

  it("o erro inesperado no meio: só os gêmeos que não receberam a mudança ficam pendentes; o Atualizar (soAtrasados) não marca nada (4ª revisão do PR #78)", async () => {
    const { mundo, portas, ana, bia, patches } = await pronto();
    // Bia ganha o gêmeo: os dois em dia
    expect(await sincronizarGemeos({ portas })).toMatchObject({ criados: 1 });
    const linhaDe = (id: string) => mundo.agentes.find((a) => a.id === id)!;
    // o banco cai logo depois do 1º PATCH: o 1º gêmeo recebeu a mudança, o 2º não
    mundo.agoraMs += VEZ_MS;
    const antes = patches().length;
    const listar = portas.nina.listarAgentes.bind(portas.nina);
    portas.nina.listarAgentes = async () => {
      if (patches().length > antes) throw new Error("banco_fora");
      return listar();
    };
    const r = await sincronizarGemeos({ portas });
    expect(r).toMatchObject({ atualizados: 1, interrompida: true });
    expect(patches()).toHaveLength(antes + 1);
    const recebeu = patches().at(-1) === linhaDe(ana.id).linhaIdExterno ? ana : bia;
    const naoRecebeu = recebeu === ana ? bia : ana;
    expect(linhaDe(recebeu.id).linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE);
    expect(linhaDe(naoRecebeu.id).linhaVersaoConfig).toBe(0);
    // o "Atualizar" interrompido não traz mudança nova: o gêmeo em dia continua em dia
    mundo.agoraMs += VEZ_MS;
    mundo.falhas.add("listarAgentes");
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
      interrompida: true,
    });
    mundo.falhas.delete("listarAgentes");
    expect(linhaDe(recebeu.id).linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE);
    // e o "Atualizar" seguinte manda só o pendente
    portas.nina.listarAgentes = listar;
    mundo.agoraMs += VEZ_MS;
    const depois = patches().length;
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
      atualizados: 1,
    });
    expect(patches().slice(depois)).toEqual([linhaDe(naoRecebeu.id).linhaIdExterno]);
    expect(linhaDe(naoRecebeu.id).linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE);
  });

  it("o erro inesperado depois do prazo da ativação: a recuperação não grava nada (5ª revisão do PR #78)", async () => {
    const { RESERVA_REGISTRO_MS } = await import("./tipos");
    const { mundo, portas, ana, patches } = await pronto();
    const linhaDe = (id: string) => mundo.agentes.find((a) => a.id === id)!;
    expect(linhaDe(ana.id).linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE);
    const antes = patches().length;
    const gravados: string[] = [];
    const gravar = portas.banco.gravarGemeo.bind(portas.banco);
    portas.banco.gravarGemeo = async (id, s) => {
      gravados.push(id);
      return gravar(id, s);
    };
    // o prazo da ativação já venceu (com a reserva do registro), e a leitura da linha falha
    const limiteMs = mundo.agoraMs - RESERVA_REGISTRO_MS - 1;
    mundo.falhas.add("lerLinha");
    const r = await sincronizarGemeos({ portas, limiteMs });
    expect(r).toMatchObject({ atualizados: 0, interrompida: true });
    expect(patches()).toHaveLength(antes);
    // nenhuma escrita depois do prazo: o gêmeo fica como a coluna diz
    expect(gravados).toEqual([]);
    expect(linhaDe(ana.id).linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE);
    // dentro do prazo, a mesma falha deixa o gêmeo pendente (4ª revisão)
    expect(await sincronizarGemeos({ portas, limiteMs: mundo.agoraMs + VEZ_MS })).toMatchObject({
      interrompida: true,
    });
    expect(linhaDe(ana.id).linhaVersaoConfig).toBe(0);
  });

  it("com a vez ocupada e a releitura da linha falhando: os adiados contam com a leitura que mostrou a vez, sem erro (5ª revisão do Sol no código)", async () => {
    const { mundo, portas, patches } = await pronto();
    const ate = new Date(mundo.agoraMs + VEZ_MS).toISOString();
    mundo.linha!.parametros = { ...mundo.linha!.parametros, reconciliando: { ate, dono: "outro" } };
    mundo.falhas.add("lerLinhaPorId");
    const antes = patches().length;
    expect(await sincronizarGemeos({ portas })).toEqual({
      atualizados: 0,
      criados: 0,
      falhas: 0,
      adiados: 2,
    });
    expect(patches()).toHaveLength(antes);
  });

  it("soAtrasados (o Atualizar): só os gêmeos que não estão em dia recebem o PATCH ou são criados (3ª revisão do PR #78)", async () => {
    const { mundo, eleven, portas, ana, bia, gemeo, patches } = await pronto();
    const carla = adicionarAgente(mundo, { nome: "Carla" });
    const duda = adicionarAgente(mundo, { nome: "Duda" });
    const eva = adicionarAgente(mundo, { nome: "Eva" });
    // todos com o gêmeo em dia
    expect(await sincronizarGemeos({ portas })).toMatchObject({ criados: 4, falhas: 0 });
    const linhaDe = (id: string) => mundo.agentes.find((a) => a.id === id)!;
    for (const a of [ana, bia, carla, duda, eva]) {
      expect(linhaDe(a.id).linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE);
    }
    // em dia, nada é pedido
    let antes = patches().length;
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toEqual({
      atualizados: 0,
      criados: 0,
      falhas: 0,
      adiados: 0,
    });
    expect(patches()).toHaveLength(antes);
    // Bia numa versão anterior, Carla com erro, Duda sincronizada antes do Contexto e Eva sem gêmeo
    linhaDe(bia.id).linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
    linhaDe(carla.id).linhaErroSincronia = "A ElevenLabs não respondeu.";
    linhaDe(duda.id).linhaSincronizadoEm = "2026-11-30T10:00:00.000Z";
    eleven.estado.agentes.delete(linhaDe(eva.id).linhaIdExterno!);
    linhaDe(eva.id).linhaIdExterno = null;
    antes = patches().length;
    const r = await sincronizarGemeos({ portas, soAtrasados: true });
    expect(r).toEqual({ atualizados: 3, criados: 1, falhas: 0, adiados: 0 });
    expect(patches().slice(antes).sort()).toEqual(
      [gemeo(bia.id), gemeo(carla.id), gemeo(duda.id)].sort(),
    );
    expect(patches().slice(antes)).not.toContain(gemeo(ana.id));
    for (const a of [ana, bia, carla, duda, eva]) {
      expect(linhaDe(a.id)).toMatchObject({
        linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
        linhaErroSincronia: null,
      });
    }
    // sem soAtrasados (o Contexto, a voz, os limites), todos recebem a mudança
    antes = patches().length;
    expect(await sincronizarGemeos({ portas })).toMatchObject({ atualizados: 5 });
    expect(patches().slice(antes)).toHaveLength(5);
  });

  it("soAtrasados com a vez ocupada: só os atrasados contam e ficam atrás; o gêmeo em dia continua em dia (3ª revisão do PR #78)", async () => {
    const { mundo, portas, ana } = await pronto();
    // Bia ganha o gêmeo; Ana fica numa versão anterior
    expect(await sincronizarGemeos({ portas })).toMatchObject({ criados: 1 });
    const linhaDe = (id: string) => mundo.agentes.find((a) => a.id === id)!;
    linhaDe(ana.id).linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
    const ate = new Date(mundo.agoraMs + VEZ_MS).toISOString();
    mundo.linha!.parametros = { ...mundo.linha!.parametros, reconciliando: { ate, dono: "outro" } };
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toEqual({
      atualizados: 0,
      criados: 0,
      falhas: 0,
      adiados: 1,
    });
    const bia = mundo.agentes.find((a) => a.id !== ana.id)!;
    expect(bia.linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE);
    // 5ª revisão: o "Atualizar" não grava nada no atrasado (ele já está atrás, e a gravação mudaria a
    // ordem do rodízio)
    expect(linhaDe(ana.id).linhaVersaoConfig).toBe(VERSAO_AGENTE_TELEFONE - 1);
  });

  it("soAtrasados com gêmeos que falham sempre e a vez curta: os que o telefone tentou por último vão para o fim, e cada clique avança, mesmo com o atualizado_em renovado por outro (5ª e 6ª revisões do PR #78)", async () => {
    const { mundo, eleven, portas, ana, bia, patches } = await pronto();
    const carla = adicionarAgente(mundo, { nome: "Carla" });
    const duda = adicionarAgente(mundo, { nome: "Duda" });
    const eva = adicionarAgente(mundo, { nome: "Eva" });
    expect(await sincronizarGemeos({ portas })).toMatchObject({ criados: 4, falhas: 0 });
    const cinco = [ana, bia, carla, duda, eva].map((a) =>
      mundo.agentes.find((x) => x.id === a.id)!,
    );
    for (const a of cinco) a.linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
    const nome = new Map(cinco.map((a) => [a.linhaIdExterno!, a.nome]));
    // os cinco devolvem 503 depois de 28 s: na vez de 2 min, cabem três por clique
    eleven.falhar(
      "PATCH",
      "/v1/convai/agents/",
      () => {
        mundo.agoraMs += 28_000;
        return { status: 503 };
      },
      { vezes: 100 },
    );
    const clique = async () => {
      mundo.agoraMs += VEZ_MS;
      // 6ª revisão: outra gravação (a sincronia do WhatsApp) renova o atualizado_em de todos, na ordem
      // da tela; o rodízio não depende dele
      for (const [i, a] of cinco.entries()) {
        a.atualizadoEm = new Date(mundo.agoraMs + i).toISOString();
      }
      const antes = patches().length;
      const r = await sincronizarGemeos({ portas, soAtrasados: true });
      expect(r).toMatchObject({ atualizados: 0, falhas: 3, adiados: 2 });
      return patches()
        .slice(antes)
        .map((id) => nome.get(id));
    };
    expect(await clique()).toEqual(["Ana", "Bia", "Carla"]);
    // quem ficou sem tempo (sem erro) vem primeiro; depois, o que falhou há mais tempo
    expect(await clique()).toEqual(["Duda", "Eva", "Ana"]);
    expect(await clique()).toEqual(["Bia", "Carla", "Duda"]);
    expect(await clique()).toEqual(["Eva", "Ana", "Bia"]);
  });

  it("a prova do em dia: a criação e o PATCH registram o hash do que a ElevenLabs confirmou; a configuração que muda depois deixa o gêmeo atrás (6ª revisão do PR #78)", async () => {
    const { mundo, portas, ana, bia } = await pronto();
    expect(await sincronizarGemeos({ portas })).toMatchObject({ atualizados: 1, criados: 1 });
    const emDia = async () =>
      gemeosEmDia(
        portas,
        mundo.linha!,
        await portas.nina.listarAgentes(),
        await portas.banco.listarGemeos(),
      );
    expect([...(await emDia())].sort()).toEqual([ana.id, bia.id].sort());
    const registro = mundo.linha!.parametros.gemeos!;
    expect(registro[bia.id]).toMatchObject({
      id: mundo.agentes.find((a) => a.id === bia.id)!.linhaIdExterno,
      enviado: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    // a voz, os limites, o nome da empresa e o Contexto entram no hash; a mesma configuração, não
    mundo.voz = "voz-outra";
    expect(await emDia()).toEqual(new Set());
    mundo.voz = "voz-1";
    expect(await emDia()).toEqual(new Set([ana.id, bia.id]));
    mundo.linha!.nomeEmpresa = "Loja Nova";
    expect(await emDia()).toEqual(new Set());
  });

  it("o PATCH cuja confirmação não foi gravada não deixa valer o hash de antes: a configuração que volta ao que era fica atrás (6ª revisão do PR #78)", async () => {
    const { mundo, eleven, portas, ana, patches } = await pronto();
    const linhaDe = (id: string) => mundo.agentes.find((a) => a.id === id)!;
    const emDia = async () =>
      gemeosEmDia(
        portas,
        mundo.linha!,
        await portas.nina.listarAgentes(),
        await portas.banco.listarGemeos(),
      );
    expect((await emDia()).has(ana.id)).toBe(true);
    // a voz 2 vai à ElevenLabs, as colunas ficam em dia, e a confirmação na linha não é gravada
    mundo.voz = "voz-2";
    mundo.ganchos["gravarGemeo"] = () => {
      mundo.ganchos["gravarLinha"] = async () => {
        throw new Error("banco_fora");
      };
    };
    const antes = patches().length;
    expect(await sincronizarGemeos({ portas, agenteIds: [ana.id] })).toMatchObject({
      atualizados: 0,
      adiados: 1,
    });
    expect(patches()).toHaveLength(antes + 1);
    expect(JSON.stringify(eleven.pedidos.at(-1)!.corpo)).toContain("voz-2");
    expect(mundo.linha!.parametros.gemeos![ana.id]!.enviado).toBeNull();
    // a voz volta à de antes: a ElevenLabs tem a 2, e o hash de antes não vale mais, mesmo com as
    // colunas em dia (a marcação de atrás também pode não ser gravada)
    expect(linhaDe(ana.id).linhaVersaoConfig).toBe(0);
    linhaDe(ana.id).linhaVersaoConfig = VERSAO_AGENTE_TELEFONE;
    mundo.voz = "voz-1";
    expect((await emDia()).has(ana.id)).toBe(false);
  });

  it("a confirmação depois do prazo da ativação não é gravada: o gêmeo fica sem a prova, adiado (6ª revisão do PR #78)", async () => {
    const { RESERVA_REGISTRO_MS } = await import("./tipos");
    const { mundo, portas, ana } = await pronto();
    mundo.agentes.find((a) => a.id === ana.id)!.linhaVersaoConfig = 0;
    const limiteMs = mundo.agoraMs + 60_000;
    // o PATCH sai e as colunas são gravadas; a leitura da confirmação passa do registro
    mundo.ganchos["gravarGemeo"] = () => {
      mundo.ganchos["lerLinhaPorId"] = () => {
        mundo.agoraMs = limiteMs + RESERVA_REGISTRO_MS + 1;
      };
    };
    const antes = JSON.stringify(mundo.linha!.parametros.gemeos![ana.id]);
    expect(await sincronizarGemeos({ portas, agenteIds: [ana.id], limiteMs })).toMatchObject({
      atualizados: 0,
      adiados: 1,
    });
    const depois = mundo.linha!.parametros.gemeos![ana.id]!;
    expect(JSON.stringify(depois)).not.toBe(antes);
    expect(depois.enviado).toBeNull();
  });

  it("a gravação da tentativa que demora a responder: a vez vence, outra sincronia manda e confirma a voz nova, e o PATCH antigo não sai depois (7ª revisão do PR #78)", async () => {
    const { mundo, eleven, portas, ana } = await pronto();
    const linhaDe = (id: string) => mundo.agentes.find((a) => a.id === id)!;
    const gemeo = linhaDe(ana.id).linhaIdExterno!;
    const patchesDaAna = () =>
      eleven.pedidos.filter((x) => x.metodo === "PATCH" && x.url.endsWith(`/${gemeo}`));
    const emDia = async () =>
      gemeosEmDia(
        portas,
        mundo.linha!,
        await portas.nina.listarAgentes(),
        await portas.banco.listarGemeos(),
      );
    // a Ana atrás: o "Atualizar" (S1) a pega
    linhaDe(ana.id).linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
    const antes = mundo.voz!;
    // a gravação da tentativa do S1 chega ao banco, mas a resposta demora: no meio, a vez do S1 vence,
    // a voz nova é gravada, e outra sincronia (S2, a da voz) manda e confirma a nova
    const gravar = portas.banco.gravarLinha.bind(portas.banco);
    let atrasou = false;
    let s2: unknown = null;
    portas.banco.gravarLinha = async (id, g, se, extras) => {
      const ok = await gravar(id, g, se, extras);
      if (!atrasou && ok && g.gemeos?.[ana.id]?.enviado === null) {
        atrasou = true;
        mundo.agoraMs += VEZ_MS + 1;
        mundo.voz = "voz-nova";
        s2 = await sincronizarGemeos({ portas, agenteIds: [ana.id] });
      }
      return ok;
    };
    const s1 = await sincronizarGemeos({ portas, agenteIds: [ana.id], soAtrasados: true });
    portas.banco.gravarLinha = gravar;
    expect(atrasou).toBe(true);
    expect(s2).toMatchObject({ atualizados: 1, falhas: 0 });
    expect(s1).toMatchObject({ atualizados: 0 });
    // o último PATCH da Ana é o da voz nova: o S1 parou antes de mandar a antiga
    const ultimo = JSON.stringify(patchesDaAna().at(-1)!.corpo);
    expect(ultimo).toContain("voz-nova");
    expect(ultimo).not.toContain(`"${antes}"`);
    // e o em dia que a tela mostra é verdadeiro
    expect((await emDia()).has(ana.id)).toBe(true);
  });

  it("o processo parado entre a reconferência e o PATCH: sem metade do prazo antes da folga do fim da vez, o PATCH não sai (7ª revisão do PR #78)", async () => {
    const { mundo, portas, ana, patches } = await pronto();
    mundo.agentes.find((a) => a.id === ana.id)!.linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
    // depois da gravação da tentativa, a reconferência lê a linha e confere a vez e o tempo (duas
    // leituras do relógio); na leitura seguinte do relógio, a do prazo do PATCH, o processo ficou
    // parado 100 s
    let fase = 0;
    let depois = 0;
    const gravar = portas.banco.gravarLinha.bind(portas.banco);
    portas.banco.gravarLinha = async (id, g, se, extras) => {
      const ok = await gravar(id, g, se, extras);
      if (fase === 0 && ok && g.gemeos?.[ana.id]?.enviado === null) fase = 1;
      return ok;
    };
    const ler = portas.banco.lerLinhaPorId.bind(portas.banco);
    portas.banco.lerLinhaPorId = async (id) => {
      const l = await ler(id);
      if (fase === 1) fase = 2;
      return l;
    };
    const relogio = portas.agoraMs!;
    portas.agoraMs = () => {
      if (fase === 2 && ++depois === 3) mundo.agoraMs += VEZ_MS - 20_000;
      return relogio();
    };
    const antes = patches().length;
    const r = await sincronizarGemeos({ portas, agenteIds: [ana.id], soAtrasados: true });
    expect(depois).toBeGreaterThanOrEqual(3);
    expect(r).toMatchObject({ atualizados: 0, adiados: 1 });
    expect(patches()).toHaveLength(antes);
  });

  it("uma função antiga da edge que grava a linha sem o registro dos gêmeos: entre a tentativa e o PATCH, a tentativa é gravada de novo; depois da confirmação, o gêmeo fica atrás até o Atualizar (7ª revisão do PR #78)", async () => {
    const { mundo, portas, ana, patches } = await pronto();
    const emDia = async () =>
      gemeosEmDia(
        portas,
        mundo.linha!,
        await portas.nina.listarAgentes(),
        await portas.banco.listarGemeos(),
      );
    /** O que a função antiga grava: a linha inteira, com o parser de antes (sem `gemeos`). */
    const gravacaoAntiga = () => {
      const { gemeos: _sai, ...resto } = mundo.linha!.parametros;
      void _sai;
      mundo.linha!.parametros = {
        ...resto,
        atualizadaEm: new Date(mundo.agoraMs + 5).toISOString(),
      };
    };
    mundo.agentes.find((a) => a.id === ana.id)!.linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
    // a função antiga grava logo depois da tentativa: a reconferência não acha a tentativa, grava de
    // novo, e o PATCH sai com a posse conferida
    const gravar = portas.banco.gravarLinha.bind(portas.banco);
    let apagou = false;
    portas.banco.gravarLinha = async (id, g, se, extras) => {
      const ok = await gravar(id, g, se, extras);
      if (!apagou && ok && g.gemeos?.[ana.id]?.enviado === null) {
        apagou = true;
        gravacaoAntiga();
      }
      return ok;
    };
    const antes = patches().length;
    expect(
      await sincronizarGemeos({ portas, agenteIds: [ana.id], soAtrasados: true }),
    ).toMatchObject({ atualizados: 1 });
    portas.banco.gravarLinha = gravar;
    expect(apagou).toBe(true);
    expect(patches()).toHaveLength(antes + 1);
    expect((await emDia()).has(ana.id)).toBe(true);
    // a função antiga grava de novo, depois da confirmação: sem o registro, não há prova (atrás)
    gravacaoAntiga();
    expect((await emDia()).has(ana.id)).toBe(false);
    mundo.agoraMs += VEZ_MS;
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
      atualizados: 1,
    });
    expect(patches()).toHaveLength(antes + 2);
    expect((await emDia()).has(ana.id)).toBe(true);
  });

  describe("10ª revisão do PR #78: sem reversão; a tentativaEm só avança com o PATCH despachado", () => {
    /** A Ana atrás, para o "Atualizar"; o registro dela e os PATCHes. */
    async function anaAtras() {
      const t = await pronto();
      const linhaDe = (id: string) => t.mundo.agentes.find((a) => a.id === id)!;
      linhaDe(t.ana.id).linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
      const registro = () => t.mundo.linha!.parametros.gemeos?.[t.ana.id];
      const noRegistro = (r: GemeoNaLinha) => {
        const l = t.mundo.linha!;
        l.parametros = {
          ...l.parametros,
          gemeos: { ...l.parametros.gemeos, [t.ana.id]: r },
          atualizadaEm: new Date(Date.parse(l.parametros.atualizadaEm) + 1).toISOString(),
        };
      };
      /** A gravação da marca do envio da Ana (a que troca a marca e limpa a confirmação). */
      const ehMarca = (g: { gemeos?: Record<string, GemeoNaLinha> }) => {
        const nova = g.gemeos?.[t.ana.id];
        return !!nova?.envio && nova.enviado === null && nova.envio !== registro()?.envio;
      };
      const emDia = async () =>
        (
          await gemeosEmDia(
            t.portas,
            t.mundo.linha!,
            await t.portas.nina.listarAgentes(),
            await t.portas.banco.listarGemeos(),
          )
        ).has(t.ana.id);
      const atualizar = () =>
        sincronizarGemeos({ portas: t.portas, agenteIds: [t.ana.id], soAtrasados: true });
      return { ...t, linhaDe, registro, noRegistro, ehMarca, emDia, atualizar };
    }

    it("o PATCH que não sai por falta de tempo deixa a confirmação limpa e a tentativaEm de antes: o gêmeo mantém o lugar na fila (8ª revisão)", async () => {
      const t = await anaAtras();
      const antes = structuredClone(t.registro()!);
      const gravar = t.portas.banco.gravarLinha.bind(t.portas.banco);
      t.portas.banco.gravarLinha = async (id, g, se, extras) => {
        const marca = t.ehMarca(g);
        const ok = await gravar(id, g, se, extras);
        // a gravação da marca leva 100 s: a reconferência não acha os 25 s
        if (marca && ok) t.mundo.agoraMs += 100_000;
        return ok;
      };
      const n = t.patches().length;
      expect(await t.atualizar()).toMatchObject({ atualizados: 0, adiados: 1 });
      t.portas.banco.gravarLinha = gravar;
      expect(t.patches()).toHaveLength(n);
      expect(t.registro()).toMatchObject({
        id: antes.id,
        enviado: null,
        tentativaEm: antes.tentativaEm,
      });
      expect(await t.emDia()).toBe(false);
      t.mundo.agoraMs += VEZ_MS;
      expect(await t.atualizar()).toMatchObject({ atualizados: 1 });
      expect(t.patches()).toHaveLength(n + 1);
      expect(await t.emDia()).toBe(true);
    });

    it("a confirmação válida que chega antes da marca: a marca a limpa (o atrás falso aceito), a tentativaEm fica a da confirmação, e o Atualizar seguinte resolve (9ª revisão, 1º efeito)", async () => {
      const t = await anaAtras();
      const confirmado = structuredClone(t.registro()!);
      // um envio de antes ainda sem resultado; o resultado dele chega antes da 1ª gravação da marca
      t.noRegistro({ ...confirmado, enviado: null, envio: "envio-de-antes" });
      const chegou = { ...confirmado, envio: "envio-de-antes" };
      const gravar = t.portas.banco.gravarLinha.bind(t.portas.banco);
      let marcas = 0;
      t.portas.banco.gravarLinha = async (id, g, se, extras) => {
        const marca = t.ehMarca(g);
        if (marca) marcas += 1;
        if (marca && marcas === 1) t.noRegistro(chegou);
        const ok = await gravar(id, g, se, extras);
        if (marca && marcas === 2 && ok) t.mundo.agoraMs += 100_000;
        return ok;
      };
      const n = t.patches().length;
      await t.atualizar();
      t.portas.banco.gravarLinha = gravar;
      expect(marcas).toBe(2);
      expect(t.patches()).toHaveLength(n);
      expect(t.registro()).toMatchObject({ enviado: null, tentativaEm: confirmado.tentativaEm });
      expect(await t.emDia()).toBe(false);
      t.mundo.agoraMs += VEZ_MS;
      expect(await t.atualizar()).toMatchObject({ atualizados: 1 });
      expect(await t.emDia()).toBe(true);
    });

    it("a marca de outra sincronia que chega antes da nossa: nenhuma das duas despacha, e a tentativaEm não volta nem avança (9ª revisão, 2º efeito)", async () => {
      const t = await anaAtras();
      const antes = structuredClone(t.registro()!);
      const gravar = t.portas.banco.gravarLinha.bind(t.portas.banco);
      let marcas = 0;
      t.portas.banco.gravarLinha = async (id, g, se, extras) => {
        const marca = t.ehMarca(g);
        if (marca) marcas += 1;
        // a marca de outra sincronia entra antes da nossa 1ª gravação
        if (marca && marcas === 1) t.noRegistro({ ...antes, enviado: null, envio: "outra" });
        const ok = await gravar(id, g, se, extras);
        if (marca && marcas === 2 && ok) t.mundo.agoraMs += 100_000;
        return ok;
      };
      const n = t.patches().length;
      await t.atualizar();
      t.portas.banco.gravarLinha = gravar;
      expect(t.patches()).toHaveLength(n);
      expect(t.registro()!.tentativaEm).toBe(antes.tentativaEm);
    });

    it("duas sincronias que marcam e não despacham (a 1ª com a resposta da marca atrasada, a 2ª sem tempo): a tentativaEm fica a de antes (10ª revisão, 1º P2)", async () => {
      const t = await anaAtras();
      const antes = structuredClone(t.registro()!);
      const gravar = t.portas.banco.gravarLinha.bind(t.portas.banco);
      let marcas = 0;
      t.portas.banco.gravarLinha = async (id, g, se, extras) => {
        const marca = t.ehMarca(g);
        if (marca) marcas += 1;
        const ok = await gravar(id, g, se, extras);
        if (marca && ok && marcas === 1) {
          // a resposta da marca do S1 demora: a vez dele vence, e o S2 marca e fica sem tempo
          t.mundo.agoraMs += VEZ_MS + 1;
          await t.atualizar();
        } else if (marca && ok && marcas === 2) {
          t.mundo.agoraMs += 100_000;
        }
        return ok;
      };
      const n = t.patches().length;
      expect(await t.atualizar()).toMatchObject({ atualizados: 0 });
      t.portas.banco.gravarLinha = gravar;
      expect(marcas).toBe(2);
      expect(t.patches()).toHaveLength(n);
      expect(t.registro()).toMatchObject({ enviado: null, tentativaEm: antes.tentativaEm });
      t.mundo.agoraMs += VEZ_MS;
      expect(await t.atualizar()).toMatchObject({ atualizados: 1 });
      expect(t.patches()).toHaveLength(n + 1);
      expect(Date.parse(t.registro()!.tentativaEm!)).toBeGreaterThan(
        Date.parse(antes.tentativaEm!),
      );
      expect(await t.emDia()).toBe(true);
    });

    it("o banco grava a marca e a resposta se perde: nada despacha, a tentativaEm fica a de antes, e o Atualizar seguinte resolve (10ª revisão, 2º P2)", async () => {
      const t = await anaAtras();
      const antes = structuredClone(t.registro()!);
      const gravar = t.portas.banco.gravarLinha.bind(t.portas.banco);
      let perdeu = false;
      t.portas.banco.gravarLinha = async (id, g, se, extras) => {
        const marca = t.ehMarca(g);
        const ok = await gravar(id, g, se, extras);
        if (marca && ok && !perdeu) {
          perdeu = true;
          throw new Error("banco_fora");
        }
        return ok;
      };
      const n = t.patches().length;
      expect(await t.atualizar()).toMatchObject({ atualizados: 0 });
      t.portas.banco.gravarLinha = gravar;
      expect(perdeu).toBe(true);
      expect(t.patches()).toHaveLength(n);
      expect(t.registro()).toMatchObject({ enviado: null, tentativaEm: antes.tentativaEm });
      expect(await t.emDia()).toBe(false);
      t.mundo.agoraMs += VEZ_MS;
      expect(await t.atualizar()).toMatchObject({ atualizados: 1 });
      expect(await t.emDia()).toBe(true);
    });
  });

  describe("11ª revisão do PR #78", () => {
    it("o prompt acima de 2 MB é recusado sem HTTP: o erro fica na coluna, nenhum PATCH sai, e a tentativaEm não avança (1º P2)", async () => {
      const { mundo, portas, ana, patches } = await pronto();
      const linhaDe = (id: string) => mundo.agentes.find((a) => a.id === id)!;
      linhaDe(ana.id).linhaVersaoConfig = VERSAO_AGENTE_TELEFONE - 1;
      const antes = structuredClone(mundo.linha!.parametros.gemeos![ana.id]!);
      linhaDe(ana.id).instrucoes = "x".repeat(2_100_000);
      const n = patches().length;
      expect(
        await sincronizarGemeos({ portas, agenteIds: [ana.id], soAtrasados: true }),
      ).toMatchObject({ atualizados: 0, falhas: 1 });
      expect(patches()).toHaveLength(n);
      expect(linhaDe(ana.id).linhaErroSincronia).toBeTruthy();
      expect(mundo.linha!.parametros.gemeos![ana.id]).toMatchObject({
        enviado: null,
        tentativaEm: antes.tentativaEm,
      });
    });

    // limite da v2.3 (12ª revisão): com as gravações dos resultados falhando sem parar, as horas não
    // mudam, e o rodízio pode exigir mais cliques. O rodízio sorteado da 11ª revisão, que cobria este
    // caso só em probabilidade, saiu: ele atrasava o caso normal (o teste seguinte)
    it.todo(
      "três gêmeos com 503 em 28 s e as gravações dos resultados falhando sempre: o quarto recebe o PATCH (limite da v2.3)",
    );

    it("três gêmeos com 503 em 28 s, o banco gravando e cliques a cada 8 min: o saudável recebe o PATCH até o 2º clique, em qualquer hora de clique (12ª revisão)", async () => {
      // vinte horas de começo diferentes: a ordem não pode depender da hora do clique
      for (let variante = 0; variante < 20; variante += 1) {
        const { mundo, eleven, portas, ana, bia } = await pronto();
        mundo.agoraMs += variante * 7_919;
        const carla = adicionarAgente(mundo, { nome: "Carla" });
        const duda = adicionarAgente(mundo, { nome: "Duda" });
        expect(await sincronizarGemeos({ portas })).toMatchObject({ criados: 3 });
        const quatro = [ana, bia, carla, duda].map((a) =>
          mundo.agentes.find((x) => x.id === a.id)!,
        );
        // o erro de uma tentativa de um minuto atrás em cada um, na ordem da tela
        for (const [i, a] of quatro.entries()) {
          a.linhaErroSincronia = "A ElevenLabs não respondeu.";
          mundo.linha!.parametros.gemeos![a.id] = {
            id: a.linhaIdExterno!,
            enviado: null,
            tentativaEm: new Date(mundo.agoraMs - 60_000 + i).toISOString(),
            envio: null,
          };
        }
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
        const daDuda = () =>
          eleven.pedidos.filter(
            (x) => x.metodo === "PATCH" && x.url.endsWith(`/${quatro[3]!.linhaIdExterno}`),
          ).length;
        let recebeuNo = 0;
        for (let clique = 1; clique <= 4 && !recebeuNo; clique += 1) {
          const n = daDuda();
          await sincronizarGemeos({ portas, soAtrasados: true });
          if (daDuda() > n) recebeuNo = clique;
          mundo.agoraMs += 8 * 60_000;
        }
        expect([variante, recebeuNo >= 1 && recebeuNo <= 2]).toEqual([variante, true]);
        expect(quatro[3]).toMatchObject({
          linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
          linhaErroSincronia: null,
        });
      }
    });

    it("a tela lê o hash de A, a sincronia aplica a voz B, a configuração volta para A, e só então a tela lê a voz: a Ana não aparece em dia com B na ElevenLabs (3º P2)", async () => {
      const { mundo, portas, ana, eleven } = await pronto();
      const gemeo = mundo.agentes.find((a) => a.id === ana.id)!.linhaIdExterno!;
      const ultimoDaAna = () =>
        JSON.stringify(
          eleven.pedidos.filter((x) => x.metodo === "PATCH" && x.url.endsWith(`/${gemeo}`)).at(-1)
            ?.corpo,
        );
      const telefone = async () => {
        const r = await agentesNosCanaisLogica(CTX, portas);
        if (!r.ok) throw new Error("esperava ok");
        return r.agentes.find((a) => a.agenteId === ana.id)!.telefone;
      };
      expect(await telefone()).toBe("em_dia");
      const a = mundo.voz!;
      // depois de a tela ler a linha (o hash de A), e antes de ler a voz: a voz B é gravada, a
      // sincronia a manda e confirma, e a voz volta para A
      mundo.ganchos["vozPadrao"] = async () => {
        mundo.voz = "voz-b";
        await sincronizarGemeos({ portas, agenteIds: [ana.id] });
        mundo.voz = a;
      };
      expect(await telefone()).toBe("atras");
      expect(ultimoDaAna()).toContain("voz-b");
      // e o Atualizar seguinte manda a voz A de novo
      mundo.agoraMs += VEZ_MS;
      expect(
        await sincronizarGemeos({ portas, agenteIds: [ana.id], soAtrasados: true }),
      ).toMatchObject({ atualizados: 1 });
      expect(ultimoDaAna()).toContain(a);
      expect(await telefone()).toBe("em_dia");
    });
  });

  describe("AG1: o gêmeo de quem atende é um recurso da confirmação", () => {
    /** Ana (quem atende) sem o gêmeo: a sincronia o cria. As gravações da linha, com as entradas. */
    async function semGemeoDeQuemAtende() {
      const t = await pronto();
      const a = t.mundo.agentes.find((x) => x.id === t.ana.id)!;
      t.eleven.estado.agentes.delete(a.linhaIdExterno!);
      a.linhaIdExterno = null;
      const gravacoes: { recursos: string[]; pendente: boolean }[] = [];
      const gravar = t.portas.banco.gravarLinha.bind(t.portas.banco);
      t.portas.banco.gravarLinha = async (id, g, anterior, extras) => {
        gravacoes.push({
          recursos: Object.values(g.mutacoesEmCurso ?? {}).map((e) => e.recurso),
          pendente: g.atendePendente,
        });
        return gravar(id, g, anterior, extras);
      };
      return { ...t, gravacoes, gravar };
    }

    it("a sincronia marca antes do POST, a entrada vale durante ele, e sai depois; a pendência fica, e a reconciliação aponta o número ao gêmeo novo", async () => {
      const { mundo, eleven, portas, ana, gemeo, gravacoes } = await semGemeoDeQuemAtende();
      let noPost: { recursos: string[]; pendente: boolean } | null = null;
      eleven.falhar("POST", "/agents/create", () => {
        const g = mundo.linha!.parametros;
        noPost = {
          recursos: Object.values(g.mutacoesEmCurso ?? {}).map((e) => e.recurso),
          pendente: g.atendePendente,
        };
        return null;
      });
      const r = await sincronizarGemeos({ portas, agenteIds: [ana.id] });
      expect(r).toMatchObject({ criados: 1, falhas: 0 });
      expect(noPost).toEqual({ recursos: ["gemeos"], pendente: true });
      expect(gravacoes.filter((x) => x.recursos.includes("gemeos"))).not.toHaveLength(0);
      expect(mundo.linha!.parametros.mutacoesEmCurso).toBeUndefined();
      expect(mundo.linha!.parametros.atendePendente).toBe(true);
      expect((await reconciliarAtende(portas, { chave: "chave-voz" })).ok).toBe(true);
      expect(eleven.estado.numeros.get(mundo.linha!.idExterno!)?.agent_id).toBe(gemeo(ana.id));
      expect(mundo.linha!.parametros.atendePendente).toBe(false);
    });

    it("sem a marca gravada, o gêmeo de quem atende não é criado: o erro fica na coluna dele", async () => {
      const { mundo, eleven, portas, ana, gemeo, gravar } = await semGemeoDeQuemAtende();
      portas.banco.gravarLinha = async (id, g, anterior, extras) => {
        if (Object.keys(g.mutacoesEmCurso ?? {}).length > 0) throw new Error("banco_fora");
        return gravar(id, g, anterior, extras);
      };
      const posts = eleven.pedidosDe("POST", "/agents/create").length;
      const r = await sincronizarGemeos({ portas, agenteIds: [ana.id] });
      expect(r).toMatchObject({ criados: 0, falhas: 1 });
      expect(eleven.pedidosDe("POST", "/agents/create")).toHaveLength(posts);
      expect(gemeo(ana.id)).toBeNull();
      expect(mundo.agentes.find((x) => x.id === ana.id)!.linhaErroSincronia).toBeTruthy();
    });

    it("a entrada perto de vencer é renovada antes do POST; a que não renova não deixa o POST sair, e sai no fim", async () => {
      const { mundo, eleven, portas, ana, gemeo, gravar } = await semGemeoDeQuemAtende();
      // logo depois da marca, a entrada fica com 1 min de validade (o relógio andou)
      let marcas = 0;
      let renovacaoFalha = false;
      portas.banco.gravarLinha = async (id, g, anterior, extras) => {
        const minhas = Object.entries(g.mutacoesEmCurso ?? {});
        if (minhas.length > 0 && marcas > 0 && renovacaoFalha) return false;
        const ok = await gravar(id, g, anterior, extras);
        if (ok && minhas.length > 0 && marcas === 0) {
          marcas += 1;
          const [opId] = minhas[0]!;
          mundo.linha!.parametros.mutacoesEmCurso![opId]!.venceEm = new Date(
            mundo.agoraMs + 60_000,
          ).toISOString();
        }
        return ok;
      };
      let vencimentoNoPost = 0;
      eleven.falhar("POST", "/agents/create", () => {
        const e = Object.values(mundo.linha!.parametros.mutacoesEmCurso ?? {});
        vencimentoNoPost = e.length === 1 ? Date.parse(e[0]!.venceEm) : 0;
        return null;
      });
      expect(await sincronizarGemeos({ portas, agenteIds: [ana.id] })).toMatchObject({
        criados: 1,
      });
      expect(vencimentoNoPost - mundo.agoraMs).toBeGreaterThan(9 * 60_000);
      expect(mundo.linha!.parametros.mutacoesEmCurso).toBeUndefined();
      // a renovação que não grava: nada de POST, e a entrada da sincronia sai no fim
      const a = mundo.agentes.find((x) => x.id === ana.id)!;
      eleven.estado.agentes.delete(a.linhaIdExterno!);
      a.linhaIdExterno = null;
      marcas = 0;
      renovacaoFalha = true;
      const posts = eleven.pedidosDe("POST", "/agents/create").length;
      const r = await sincronizarGemeos({ portas, agenteIds: [ana.id] });
      expect(r).toMatchObject({ criados: 0, falhas: 1 });
      expect(eleven.pedidosDe("POST", "/agents/create")).toHaveLength(posts);
      expect(gemeo(ana.id)).toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// v2.3: a conferência remota no "Conferir linha" (os limites 5b e 5c do PR #78, seção 9.7)
// ---------------------------------------------------------------------------

/** O valor no caminho ("a.b.c") de um corpo da ElevenLabs. */
function em(o: unknown, caminho: string): unknown {
  if (!caminho) return o;
  return caminho
    .split(".")
    .reduce<unknown>((x, k) => (x as Record<string, unknown> | null | undefined)?.[k], o);
}

/** Troca (ou tira, com undefined) o valor no caminho. */
function poe(o: unknown, caminho: string, v: unknown): void {
  const ks = caminho.split(".");
  const ultimo = ks.pop()!;
  const pai = em(o, ks.join(".")) as Record<string, unknown>;
  if (v === undefined) delete pai[ultimo];
  else pai[ultimo] = v;
}

describe("v2.3: a conferência remota dos gêmeos no Conferir linha", () => {
  /** A linha ativa com Ana (atende) e Bia, as duas com o gêmeo em dia. */
  async function tudoEmDia() {
    const c = await pronto();
    expect(await sincronizarGemeos({ portas: c.portas })).toMatchObject({ criados: 1, falhas: 0 });
    return c;
  }

  async function itemGemeos(portas: PortasTelefone) {
    const r = await conferirLinhaLogica(CTX, portas);
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.itens.find((i) => i.id === "gemeos")!;
  }

  /** A configuração que a ElevenLabs falsa guarda para o gêmeo (o painel muda esta). */
  const guardada = (eleven: ElevenFalsa, id: string) => eleven.estado.agentes.get(id)!.config;

  /** O corpo que o GET do gêmeo devolve agora. */
  async function corpoDoGet(eleven: ElevenFalsa, id: string): Promise<unknown> {
    const r = await eleven.fetch(`${eleven.base}/v1/convai/agents/${id}`, { method: "GET" });
    return r.json();
  }

  async function telefoneDe(portas: PortasTelefone, agenteId: string) {
    const r = await agentesNosCanaisLogica(CTX, portas);
    if (!r.ok) throw new Error("esperava ok");
    return r.agentes.find((a) => a.agenteId === agenteId)!.telefone;
  }

  const ATRAS = "Algum agente está atrás no telefone. Use Atualizar todos.";
  const NAO_VERIFICADO = "Não deu para ler todos os agentes na ElevenLabs agora.";

  it("a configuração igual: em dia, sem nenhuma gravação e sem PATCH", async () => {
    const { eleven, portas, patches } = await tudoEmDia();
    const grava = vi.spyOn(portas.banco, "gravarLinha");
    const n = patches().length;
    expect(await itemGemeos(portas)).toEqual({
      id: "gemeos",
      estado: "ok",
      texto: "Os agentes estão em dia no telefone.",
    });
    expect(grava).not.toHaveBeenCalled();
    expect(patches()).toHaveLength(n);
    // um GET de cada gêmeo
    expect(eleven.pedidosDe("GET", "/v1/convai/agents/agent_")).toHaveLength(2);
  });

  it.each([
    ["a voz", "conversation_config.tts.voice_id", "voz-do-painel"],
    ["o prompt", "conversation_config.agent.prompt.prompt", "Editado à mão no painel."],
    ["só o limite diário", "platform_settings.call_limits.daily_limit", 3],
  ])(
    "a edição à mão de %s no painel (5c): o Conferir mostra atrás e tira a prova sem PATCH; o Atualizar manda e o Conferir seguinte dá em dia",
    async (_, caminho, valor) => {
      const { mundo, eleven, portas, ana, bia, gemeo, patches } = await tudoEmDia();
      expect(await itemGemeos(portas)).toMatchObject({ estado: "ok" });
      const antes = { ...mundo.linha!.parametros.gemeos![ana.id]! };
      const daBia = { ...mundo.linha!.parametros.gemeos![bia.id]! };
      poe(guardada(eleven, gemeo(ana.id)!), caminho, valor);
      const n = patches().length;
      expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao", texto: ATRAS });
      // nenhum PATCH; a prova caiu, com a tentativaEm igual (o lugar no rodízio) e uma marca nova
      expect(patches()).toHaveLength(n);
      const depois = mundo.linha!.parametros.gemeos![ana.id]!;
      expect(depois).toMatchObject({ id: antes.id, enviado: null, tentativaEm: antes.tentativaEm });
      expect(typeof depois.envio).toBe("string");
      expect(depois.envio).not.toBe(antes.envio ?? null);
      expect(mundo.linha!.parametros.gemeos![bia.id]).toEqual(daBia);
      // a aba Agentes também mostra atrás
      expect(await telefoneDe(portas, ana.id)).toBe("atras");
      expect(await telefoneDe(portas, bia.id)).toBe("em_dia");
      // o Atualizar manda o PATCH só da Ana, e o Conferir seguinte dá em dia
      expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
        atualizados: 1,
        falhas: 0,
        adiados: 0,
      });
      expect(patches().slice(n)).toEqual([gemeo(ana.id)]);
      expect(await itemGemeos(portas)).toMatchObject({ estado: "ok" });
      expect(await telefoneDe(portas, ana.id)).toBe("em_dia");
    },
  );

  it("o PATCH antigo aplicado depois da confirmação nova (5b): o Conferir acusa e tira a prova; o Atualizar resolve", async () => {
    const { mundo, eleven, portas, ana, gemeo, patches } = await tudoEmDia();
    const id = gemeo(ana.id)!;
    const velha = JSON.parse(JSON.stringify(guardada(eleven, id))) as unknown;
    mundo.voz = "voz-nova";
    expect(await sincronizarGemeos({ portas })).toMatchObject({ atualizados: 2, falhas: 0 });
    expect(await itemGemeos(portas)).toMatchObject({ estado: "ok" });
    // o PATCH com a voz de antes, segurado na rede depois da folga, chega por último
    eleven.estado.agentes.get(id)!.config = velha;
    expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao", texto: ATRAS });
    expect(mundo.linha!.parametros.gemeos![ana.id]!.enviado).toBeNull();
    const n = patches().length;
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
      atualizados: 1,
    });
    expect(patches().slice(n)).toEqual([id]);
    expect(em(guardada(eleven, id), "conversation_config.tts.voice_id")).toBe("voz-nova");
    expect(await itemGemeos(portas)).toMatchObject({ estado: "ok" });
  });

  it("três gêmeos divergentes: as três provas caem numa gravação só", async () => {
    const { mundo, eleven, portas, ana, bia, gemeo } = await tudoEmDia();
    const carla = adicionarAgente(mundo, { nome: "Carla" });
    expect(await sincronizarGemeos({ portas })).toMatchObject({ criados: 1, falhas: 0 });
    expect(await itemGemeos(portas)).toMatchObject({ estado: "ok" });
    for (const a of [ana, bia, carla]) {
      poe(guardada(eleven, gemeo(a.id)!), "conversation_config.tts.voice_id", "voz-do-painel");
    }
    const grava = vi.spyOn(portas.banco, "gravarLinha");
    expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao", texto: ATRAS });
    expect(grava).toHaveBeenCalledTimes(1);
    for (const a of [ana, bia, carla]) {
      expect(mundo.linha!.parametros.gemeos![a.id]!.enviado).toBeNull();
    }
  });

  it.each([
    [
      "a allowlist com um domínio",
      "platform_settings.auth.allowlist",
      [{ hostname: "exemplo.com.br" }],
    ],
    [
      "o webhook de início tirado (null)",
      "platform_settings.workspace_overrides.conversation_initiation_client_data_webhook",
      null,
    ],
    ["o campo nao_ligar tirado da coleta", "platform_settings.data_collection", {}],
    [
      "o cabeçalho do início tirado",
      "platform_settings.workspace_overrides.conversation_initiation_client_data_webhook.request_headers",
      {},
    ],
    ["uma ferramenta a menos", "conversation_config.agent.prompt.tool_ids", ["tool_0001"]],
    ["um texto no lugar de um objeto", "platform_settings.call_limits", "sem limite"],
  ])("%s no painel é diferença: a prova cai", async (_, caminho, valor) => {
    const { mundo, eleven, portas, ana, gemeo } = await tudoEmDia();
    poe(guardada(eleven, gemeo(ana.id)!), caminho, valor);
    expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao", texto: ATRAS });
    expect(mundo.linha!.parametros.gemeos![ana.id]!.enviado).toBeNull();
  });

  it("as listas valem sem a ordem, e o nome com a marca da criação não conta", async () => {
    const { mundo, eleven, portas, ana, gemeo } = await tudoEmDia();
    const id = gemeo(ana.id)!;
    const c = guardada(eleven, id);
    const ids = em(c, "conversation_config.agent.prompt.tool_ids") as string[];
    poe(c, "conversation_config.agent.prompt.tool_ids", [...ids].reverse());
    eleven.estado.agentes.get(id)!.name = nomeDoGemeo(mundo.linha!.id, "Ana", "m-0123abcd");
    const grava = vi.spyOn(portas.banco, "gravarLinha");
    expect(await itemGemeos(portas)).toMatchObject({ estado: "ok" });
    expect(grava).not.toHaveBeenCalled();
  });

  it.each<[string, (c: unknown) => unknown]>([
    ["sem platform_settings (a resposta truncada)", (c) => poe(c, "platform_settings", undefined)],
    [
      "sem uma chave mandada, fora dos mapas",
      (c) => poe(c, "conversation_config.tts.voice_id", undefined),
    ],
    ["sem o mapa da coleta inteiro", (c) => poe(c, "platform_settings.data_collection", undefined)],
    ["sem o agent_id", (c) => poe(c, "agent_id", undefined)],
    ["com o agent_id de outro agente", (c) => poe(c, "agent_id", "agent_9999")],
    ["fora do formato (uma lista)", () => []],
    ["com o prompt que não é objeto", (c) => poe(c, "conversation_config.agent.prompt", "x")],
  ])("o GET %s: não verificado, nada gravado", async (_, mexer) => {
    const { mundo, eleven, portas, ana, gemeo } = await tudoEmDia();
    const id = gemeo(ana.id)!;
    const corpo = await corpoDoGet(eleven, id);
    const trocado = mexer(corpo);
    eleven.falhar("GET", `/v1/convai/agents/${id}`, {
      status: 200,
      corpo: trocado === undefined ? corpo : trocado,
    });
    const antes = JSON.stringify(mundo.linha!.parametros);
    const grava = vi.spyOn(portas.banco, "gravarLinha");
    expect(await itemGemeos(portas)).toMatchObject({
      estado: "nao_verificado",
      texto: NAO_VERIFICADO,
    });
    expect(grava).not.toHaveBeenCalled();
    expect(JSON.stringify(mundo.linha!.parametros)).toBe(antes);
  });

  it("o GET com erro: não verificado, nada gravado; o 404 é ausente (o de quem atende, erro)", async () => {
    const { eleven, portas, ana, bia, gemeo } = await tudoEmDia();
    eleven.falhar("GET", `/v1/convai/agents/${gemeo(bia.id)!}`, { status: 503 });
    const grava = vi.spyOn(portas.banco, "gravarLinha");
    expect(await itemGemeos(portas)).toMatchObject({ estado: "nao_verificado" });
    eleven.falhar("GET", `/v1/convai/agents/${gemeo(bia.id)!}`, "rede");
    expect(await itemGemeos(portas)).toMatchObject({ estado: "nao_verificado" });
    expect(grava).not.toHaveBeenCalled();
    eleven.falhar("GET", `/v1/convai/agents/${gemeo(bia.id)!}`, { status: 404 });
    expect(await itemGemeos(portas)).toMatchObject({
      estado: "atencao",
      texto: "Algum agente não está no telefone. Use Atualizar todos.",
    });
    eleven.falhar("GET", `/v1/convai/agents/${gemeo(ana.id)!}`, { status: 404 });
    expect(await itemGemeos(portas)).toMatchObject({
      estado: "erro",
      texto: "O agente que atende não está no telefone.",
    });
  });

  it("com a vez de uma sincronia: atrás, nada gravado, e a liberação da vez dela passa; o Conferir seguinte, com a vez livre, tira a prova", async () => {
    const { mundo, eleven, portas, ana, gemeo } = await tudoEmDia();
    poe(guardada(eleven, gemeo(ana.id)!), "conversation_config.tts.voice_id", "voz-do-painel");
    // uma sincronia tem a vez, e já leu a linha para a liberar no fim (uma tentativa só)
    mundo.linha!.parametros = {
      ...mundo.linha!.parametros,
      reconciliando: { ate: new Date(mundo.agoraMs + VEZ_MS).toISOString(), dono: "sincronia" },
    };
    const lida = mundo.linha!.parametros;
    const grava = vi.spyOn(portas.banco, "gravarLinha");
    expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao", texto: ATRAS });
    expect(grava).not.toHaveBeenCalled();
    expect(mundo.linha!.parametros.gemeos![ana.id]!.enviado).not.toBeNull();
    grava.mockRestore();
    const liberada = {
      ...lida,
      reconciliando: null,
      atualizadaEm: new Date(Date.parse(lida.atualizadaEm) + 1).toISOString(),
    };
    expect(await portas.banco.gravarLinha(mundo.linha!.id, liberada, lida.atualizadaEm)).toBe(true);
    expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao", texto: ATRAS });
    expect(mundo.linha!.parametros.gemeos![ana.id]!.enviado).toBeNull();
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
      atualizados: 1,
    });
    expect(await itemGemeos(portas)).toMatchObject({ estado: "ok" });
  });

  it("uma sincronia marca o envio entre a foto e a gravação: o registro mudou, nada é gravado", async () => {
    const { mundo, eleven, portas, ana, gemeo } = await tudoEmDia();
    const id = gemeo(ana.id)!;
    poe(guardada(eleven, id), "conversation_config.tts.voice_id", "voz-do-painel");
    let uma = true;
    eleven.falhar("GET", `/v1/convai/agents/${id}`, () => {
      if (uma) {
        uma = false;
        const g = mundo.linha!.parametros;
        mundo.linha!.parametros = {
          ...g,
          gemeos: {
            ...g.gemeos,
            [ana.id]: { ...g.gemeos![ana.id]!, enviado: null, envio: "envio-da-sincronia" },
          },
          atualizadaEm: new Date(Date.parse(g.atualizadaEm) + 1).toISOString(),
        };
      }
      return null;
    });
    const grava = vi.spyOn(portas.banco, "gravarLinha");
    expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao", texto: ATRAS });
    expect(grava).not.toHaveBeenCalled();
    expect(mundo.linha!.parametros.gemeos![ana.id]!.envio).toBe("envio-da-sincronia");
  });

  it("uma sincronia confirma uma configuração nova depois do GET: não verificado, nada gravado pelo Conferir", async () => {
    const { mundo, eleven, portas, ana, bia, gemeo } = await tudoEmDia();
    const antes = { ...mundo.linha!.parametros.gemeos![ana.id]! };
    const daBia = { ...mundo.linha!.parametros.gemeos![bia.id]! };
    let uma = true;
    eleven.falhar("GET", `/v1/convai/agents/${gemeo(ana.id)!}`, () => {
      if (uma) {
        uma = false;
        // a resposta (igual à prova) já saiu; antes da revalidação, a voz muda e a sincronia da Ana a
        // manda e confirma
        mundo.ganchos["lerLinhaPorId"] = async () => {
          mundo.voz = "voz-nova";
          await sincronizarGemeos({ portas, agenteIds: [ana.id] });
        };
      }
      return null;
    });
    expect(await itemGemeos(portas)).toMatchObject({
      estado: "nao_verificado",
      texto: NAO_VERIFICADO,
    });
    const depois = mundo.linha!.parametros.gemeos![ana.id]!;
    expect(depois.enviado).not.toBeNull();
    expect(depois.enviado).not.toBe(antes.enviado);
    expect(mundo.linha!.parametros.gemeos![bia.id]).toEqual(daBia);
  });

  it("quem atende sem gêmeo na leitura de antes e a conferência que não se faz: não verificado, não a falta", async () => {
    const { mundo, eleven, portas, bia } = await tudoEmDia();
    // Bia passa a atender, sem gêmeo na linha
    for (const x of mundo.agentes) x.atende = x.id === bia.id;
    mundo.agentes.find((x) => x.id === bia.id)!.linhaIdExterno = null;
    // o banco cai logo antes da conferência dos gêmeos (depois da leitura do número)
    let uma = true;
    eleven.falhar("GET", "/v1/convai/phone-numbers/", () => {
      if (uma) {
        uma = false;
        mundo.ganchos["listarAgentes"] = () => {
          mundo.falhas.add("lerLinhaPorId");
        };
      }
      return null;
    });
    const item = await itemGemeos(portas);
    mundo.falhas.delete("lerLinhaPorId");
    expect(item).toMatchObject({ estado: "nao_verificado", texto: NAO_VERIFICADO });
  });

  it("a lista que muda durante os GETs (um gêmeo que sai, outro quem atende): não verificado", async () => {
    const mudancas: ((c: Awaited<ReturnType<typeof tudoEmDia>>) => void)[] = [
      (c) => {
        c.mundo.agentes.find((x) => x.id === c.bia.id)!.linhaIdExterno = null;
      },
      (c) => {
        for (const x of c.mundo.agentes) x.atende = x.id === c.bia.id;
      },
    ];
    for (const mudar of mudancas) {
      const c = await tudoEmDia();
      let uma = true;
      c.eleven.falhar("GET", `/v1/convai/agents/${c.gemeo(c.bia.id)!}`, () => {
        if (uma) {
          uma = false;
          mudar(c);
        }
        return null;
      });
      expect(await itemGemeos(c.portas)).toMatchObject({ estado: "nao_verificado" });
    }
  });

  it("a linha que deixa de estar ativa durante o GET: nada em dia, nada gravado", async () => {
    const { mundo, eleven, portas, ana, gemeo } = await tudoEmDia();
    const id = gemeo(ana.id)!;
    poe(guardada(eleven, id), "conversation_config.tts.voice_id", "voz-do-painel");
    let uma = true;
    eleven.falhar("GET", `/v1/convai/agents/${id}`, () => {
      if (uma) {
        uma = false;
        mundo.linha!.situacao = "desativando";
      }
      return null;
    });
    const grava = vi.spyOn(portas.banco, "gravarLinha");
    expect(await itemGemeos(portas)).toMatchObject({ estado: "nao_verificado" });
    expect(grava).not.toHaveBeenCalled();
    expect(mundo.linha!.parametros.gemeos![ana.id]!.enviado).not.toBeNull();
  });

  it("a foto é a da linha deste Conferir: com outro id, ou fora de ativa, nada a conferir e nenhum GET", async () => {
    const { mundo, eleven, portas } = await tudoEmDia();
    const n = eleven.pedidos.length;
    expect(
      await conferirGemeos(portas, mundo.chave!, "bbbbbbbb-0000-4000-8000-00000000000b"),
    ).toBeNull();
    mundo.linha!.situacao = "com_pendencias";
    expect(await conferirGemeos(portas, mundo.chave!, mundo.linha!.id)).toBeNull();
    expect(eleven.pedidos).toHaveLength(n);
  });

  it("a gravação do Conferir entre a leitura e a tomada da vez de um Atualizar: ele toma a vez na tentativa seguinte e manda o PATCH", async () => {
    const { mundo, eleven, portas, ana, gemeo, patches } = await tudoEmDia();
    poe(guardada(eleven, gemeo(ana.id)!), "conversation_config.tts.voice_id", "voz-do-painel");
    mundo.ganchos["chaveDaVoz"] = async () => {
      expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao" });
    };
    const n = patches().length;
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
      atualizados: 1,
      adiados: 0,
    });
    expect(patches().slice(n)).toEqual([gemeo(ana.id)]);
  });

  it("a tomarVez que esgota as tentativas: o Atualizar conta como adiado o gêmeo cuja prova caiu no meio", async () => {
    const { mundo, eleven, portas, ana, gemeo, patches } = await tudoEmDia();
    poe(guardada(eleven, gemeo(ana.id)!), "conversation_config.tts.voice_id", "voz-do-painel");
    mundo.ganchos["chaveDaVoz"] = async () => {
      expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao" });
      // as três tentativas da tomada perdem o CAS
      vi.spyOn(portas.banco, "gravarLinha").mockResolvedValue(false);
    };
    const n = patches().length;
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
      atualizados: 0,
      adiados: 1,
    });
    expect(patches()).toHaveLength(n);
  });

  // 1ª revisão do Sol no código: as gravações do Conferir (sem a vez) disputam o CAS da tomada
  it.each([
    [3, 3],
    [6, 10],
  ])(
    "%i Conferir que gravam antes de cada CAS da tomada (%i gêmeos): o Atualizar ganha as rodadas a mais e manda os PATCHes no mesmo clique",
    async (conferir, total) => {
      const { mundo, eleven, portas, ana, bia, gemeo, patches } = await tudoEmDia();
      const outros = Array.from({ length: total - 2 }, (_, i) =>
        adicionarAgente(mundo, { nome: `Agente ${i + 3}` }),
      );
      expect(await sincronizarGemeos({ portas })).toMatchObject({ criados: total - 2, falhas: 0 });
      expect(await itemGemeos(portas)).toMatchObject({ estado: "ok" });
      // antes de cada CAS da tomada, um Conferir acha outro gêmeo editado à mão e tira a prova dele
      const editados = [ana, bia, ...outros].slice(0, conferir);
      const fila = [...editados];
      const armar = () => {
        mundo.ganchos["gravarLinha"] = async () => {
          const a = fila.shift()!;
          poe(guardada(eleven, gemeo(a.id)!), "conversation_config.tts.voice_id", "voz-do-painel");
          expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao", texto: ATRAS });
          expect(mundo.linha!.parametros.gemeos![a.id]!.enviado).toBeNull();
          if (fila.length) armar();
        };
      };
      mundo.ganchos["chaveDaVoz"] = armar;
      const n = patches().length;
      expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
        atualizados: conferir,
        adiados: 0,
        falhas: 0,
      });
      expect(fila).toEqual([]);
      expect(patches().slice(n).sort()).toEqual(editados.map((a) => gemeo(a.id)!).sort());
      expect(await itemGemeos(portas)).toMatchObject({ estado: "ok" });
    },
  );

  it("as CAS perdidas sem nenhuma prova caindo: só a rodada a mais, e o Atualizar para (adiado)", async () => {
    const { mundo, eleven, portas, ana, gemeo, patches } = await tudoEmDia();
    poe(guardada(eleven, gemeo(ana.id)!), "conversation_config.tts.voice_id", "voz-do-painel");
    expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao" });
    // outra gravação sem a vez a cada CAS (o carimbo muda, as provas não)
    let tomadas = 0;
    const armar = () => {
      mundo.ganchos["gravarLinha"] = () => {
        tomadas += 1;
        mundo.linha!.parametros = {
          ...mundo.linha!.parametros,
          atualizadaEm: new Date(
            Date.parse(mundo.linha!.parametros.atualizadaEm) + 1,
          ).toISOString(),
        };
        if (tomadas < 50) armar();
      };
    };
    mundo.ganchos["chaveDaVoz"] = armar;
    const n = patches().length;
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
      atualizados: 0,
      adiados: 1,
    });
    expect(patches()).toHaveLength(n);
    // as 3 tentativas e as 3 da rodada a mais, e mais nada
    expect(tomadas).toBe(6);
    delete mundo.ganchos["gravarLinha"];
  });

  // 3ª revisão do Sol no código
  it("uma prova retirada e outra nova na mesma volta (o total igual): a retirada conta, e o Atualizar ganha a rodada", async () => {
    const { mundo, portas, ana, gemeo, patches } = await tudoEmDia();
    adicionarAgente(mundo, { nome: "Carla" });
    const duda = adicionarAgente(mundo, { nome: "Duda" });
    expect(await sincronizarGemeos({ portas })).toMatchObject({ criados: 2, falhas: 0 });
    // a Duda sem prova
    mundo.linha!.parametros.gemeos![duda.id]!.enviado = null;
    /** Uma gravação sem a vez antes de cada CAS; na 4ª, a prova da Ana cai e a Duda ganha uma. */
    const acoes: (() => void)[] = [
      () => {},
      () => {},
      () => {},
      () => {
        const gs = mundo.linha!.parametros.gemeos!;
        gs[ana.id] = { ...gs[ana.id]!, enviado: null };
        gs[duda.id] = { ...gs[duda.id]!, enviado: "f".repeat(64) };
      },
      () => {},
      () => {},
    ];
    const armar = () => {
      mundo.ganchos["gravarLinha"] = () => {
        acoes.shift()!();
        mundo.linha!.parametros = {
          ...mundo.linha!.parametros,
          atualizadaEm: new Date(
            Date.parse(mundo.linha!.parametros.atualizadaEm) + 1,
          ).toISOString(),
        };
        if (acoes.length) armar();
      };
    };
    mundo.ganchos["chaveDaVoz"] = armar;
    const n = patches().length;
    const r = await sincronizarGemeos({ portas, soAtrasados: true });
    expect(acoes).toEqual([]);
    expect(r).toMatchObject({ adiados: 0, falhas: 0 });
    expect(patches().slice(n)).toContain(gemeo(ana.id));
  });

  it("a última releitura da tomada cruza o prazo de quem chama: nenhuma leitura a mais, nem para a rodada nem para os adiados", async () => {
    const { mundo, eleven, portas, ana, gemeo, patches } = await tudoEmDia();
    poe(guardada(eleven, gemeo(ana.id)!), "conversation_config.tts.voice_id", "voz-do-painel");
    expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao" });
    const limiteMs = mundo.agoraMs + 60_000;
    let cas = 0;
    const armar = () => {
      mundo.ganchos["gravarLinha"] = () => {
        cas += 1;
        mundo.linha!.parametros = {
          ...mundo.linha!.parametros,
          atualizadaEm: new Date(
            Date.parse(mundo.linha!.parametros.atualizadaEm) + 1,
          ).toISOString(),
        };
        // a 3ª CAS perde, e a releitura dela já passa do prazo
        if (cas === 3) {
          mundo.ganchos["lerLinhaPorId"] = () => {
            mundo.agoraMs += 60_001;
          };
        } else armar();
      };
    };
    mundo.ganchos["chaveDaVoz"] = armar;
    const ler = vi.spyOn(portas.banco, "lerLinhaPorId");
    const n = patches().length;
    expect(await sincronizarGemeos({ portas, soAtrasados: true, limiteMs })).toMatchObject({
      atualizados: 0,
      adiados: 1,
    });
    expect(cas).toBe(3);
    expect(ler).toHaveBeenCalledTimes(3);
    expect(patches()).toHaveLength(n);
    // a saída foi pela vez perdida (não por erro do banco): nenhuma gravação do erro, e a prova da Ana
    // segue a que o Conferir deixou
    expect(mundo.linha!.parametros.gemeos![ana.id]!.enviado).toBeNull();
  });

  it("o GET divergente e, antes da revalidação, uma sincronia que confirma a configuração nova: não verificado, não atrás", async () => {
    const { mundo, eleven, portas, ana, bia, gemeo, patches } = await tudoEmDia();
    const id = gemeo(ana.id)!;
    poe(guardada(eleven, id), "conversation_config.tts.voice_id", "voz-do-painel");
    let uma = true;
    eleven.falhar("GET", `/v1/convai/agents/${id}`, () => {
      if (uma) {
        uma = false;
        // a resposta (a do painel) já saiu; antes da gravação do Conferir, a voz muda e a sincronia
        // da Ana manda e confirma
        mundo.ganchos["lerLinhaPorId"] = async () => {
          mundo.voz = "voz-nova";
          await sincronizarGemeos({ portas, agenteIds: [ana.id] });
        };
      }
      return null;
    });
    const n = patches().length;
    expect(await itemGemeos(portas)).toMatchObject({
      estado: "nao_verificado",
      texto: NAO_VERIFICADO,
    });
    // a sincronia mandou o PATCH, e a prova dela ficou
    expect(patches().slice(n)).toEqual([id]);
    expect(mundo.linha!.parametros.gemeos![ana.id]!.enviado).not.toBeNull();
    expect(em(guardada(eleven, id), "conversation_config.tts.voice_id")).toBe("voz-nova");
    // a Ana em dia (a voz nova é da conta: a Bia, que não foi mandada, fica atrás)
    expect(await telefoneDe(portas, ana.id)).toBe("em_dia");
    expect(await telefoneDe(portas, bia.id)).toBe("atras");
  });

  it("três gêmeos com 503 em 28 s e cliques a cada 8 min, com um Conferir entre os cliques: o saudável recebe o PATCH até o 2º clique (I2 do PR #78)", async () => {
    for (let variante = 0; variante < 20; variante += 1) {
      const { mundo, eleven, portas, ana, bia } = await pronto();
      mundo.agoraMs += variante * 7_919;
      const carla = adicionarAgente(mundo, { nome: "Carla" });
      const duda = adicionarAgente(mundo, { nome: "Duda" });
      expect(await sincronizarGemeos({ portas })).toMatchObject({ criados: 3 });
      const quatro = [ana, bia, carla, duda].map((a) => mundo.agentes.find((x) => x.id === a.id)!);
      for (const [i, a] of quatro.entries()) {
        a.linhaErroSincronia = "A ElevenLabs não respondeu.";
        mundo.linha!.parametros.gemeos![a.id] = {
          id: a.linhaIdExterno!,
          enviado: null,
          tentativaEm: new Date(mundo.agoraMs - 60_000 + i).toISOString(),
          envio: null,
        };
      }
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
      const daDuda = () =>
        eleven.pedidos.filter(
          (x) => x.metodo === "PATCH" && x.url.endsWith(`/${quatro[3]!.linhaIdExterno}`),
        ).length;
      let recebeuNo = 0;
      for (let clique = 1; clique <= 4 && !recebeuNo; clique += 1) {
        const n = daDuda();
        await sincronizarGemeos({ portas, soAtrasados: true });
        if (daDuda() > n) recebeuNo = clique;
        mundo.agoraMs += 4 * 60_000;
        await conferirLinhaLogica(CTX, portas);
        mundo.agoraMs += 4 * 60_000;
      }
      expect([variante, recebeuNo >= 1 && recebeuNo <= 2]).toEqual([variante, true]);
    }
  });

  // 4ª revisão do Sol no código: os gêmeos cuja prova o Conferir tirou vão depois do rodízio
  it.each([18_000, 28_000])(
    "os quatro do #78 (três com 503 em 28 s) e mais seis com a prova tirada pelo Conferir (PATCH de %i ms): o saudável recebe o PATCH até o 2º clique",
    async (msPatch) => {
      for (let variante = 0; variante < 10; variante += 1) {
        const { mundo, eleven, portas, ana, bia, gemeo } = await pronto();
        mundo.agoraMs += variante * 7_919;
        const carla = adicionarAgente(mundo, { nome: "Carla" });
        const duda = adicionarAgente(mundo, { nome: "Duda" });
        const seis = Array.from({ length: 6 }, (_, i) =>
          adicionarAgente(mundo, { nome: `Extra ${i + 1}` }),
        );
        expect(await sincronizarGemeos({ portas })).toMatchObject({ criados: 9 });
        // os seis, editados à mão no painel: o Conferir tira a prova deles
        for (const a of seis) {
          poe(guardada(eleven, gemeo(a.id)!), "conversation_config.tts.voice_id", "voz-do-painel");
        }
        expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao", texto: ATRAS });
        for (const a of seis) expect(mundo.linha!.parametros.gemeos![a.id]!.enviado).toBeNull();
        // os quatro como no I2 do #78
        const quatro = [ana, bia, carla, duda].map((a) =>
          mundo.agentes.find((x) => x.id === a.id)!,
        );
        for (const [i, a] of quatro.entries()) {
          a.linhaErroSincronia = "A ElevenLabs não respondeu.";
          mundo.linha!.parametros.gemeos![a.id] = {
            id: a.linhaIdExterno!,
            enviado: null,
            tentativaEm: new Date(mundo.agoraMs - 60_000 + i).toISOString(),
            envio: null,
          };
        }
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
        for (const a of seis) {
          eleven.falhar(
            "PATCH",
            `/v1/convai/agents/${gemeo(a.id)!}`,
            () => {
              mundo.agoraMs += msPatch;
              return null;
            },
            { vezes: 100 },
          );
        }
        const daDuda = () =>
          eleven.pedidos.filter(
            (x) => x.metodo === "PATCH" && x.url.endsWith(`/${quatro[3]!.linhaIdExterno}`),
          ).length;
        let recebeuNo = 0;
        for (let clique = 1; clique <= 5 && !recebeuNo; clique += 1) {
          const n = daDuda();
          await sincronizarGemeos({ portas, soAtrasados: true });
          if (daDuda() > n) recebeuNo = clique;
          mundo.agoraMs += 4 * 60_000;
          await conferirLinhaLogica(CTX, portas);
          mundo.agoraMs += 4 * 60_000;
        }
        expect([variante, recebeuNo >= 1 && recebeuNo <= 2]).toEqual([variante, true]);
      }
    },
  );

  // 5ª revisão do Sol no código: só a marca do Conferir manda o gêmeo para o fim; o PATCH que a
  // ElevenLabs aceitou e cuja confirmação não foi gravada fica na frente, como na v2.2
  it("o PATCH aceito sem a confirmação gravada e três com 503 em 28 s: o saudável recebe o PATCH no 1º clique", async () => {
    for (let variante = 0; variante < 10; variante += 1) {
      const { mundo, eleven, portas, ana, bia } = await pronto();
      mundo.agoraMs += variante * 7_919;
      const carla = adicionarAgente(mundo, { nome: "Carla" });
      const duda = adicionarAgente(mundo, { nome: "Duda" });
      expect(await sincronizarGemeos({ portas })).toMatchObject({ criados: 3 });
      // a voz 2 chega à ElevenLabs no gêmeo da Duda, e só a confirmação na linha se perde
      mundo.voz = "voz-2";
      mundo.ganchos["gravarGemeo"] = () => {
        mundo.ganchos["gravarLinha"] = async () => {
          throw new Error("banco_fora");
        };
      };
      expect(await sincronizarGemeos({ portas, agenteIds: [duda.id] })).toMatchObject({
        atualizados: 0,
        adiados: 1,
      });
      const daDuda = mundo.agentes.find((x) => x.id === duda.id)!;
      const registro = mundo.linha!.parametros.gemeos![duda.id]!;
      expect([daDuda.linhaErroSincronia ?? null, registro.enviado]).toEqual([null, null]);
      expect(registro.envio).toBeTruthy();
      // o banco volta; os outros três, com erro e tentados antes, devolvem 503 em 28 s
      const tres = [ana, bia, carla].map((a) => mundo.agentes.find((x) => x.id === a.id)!);
      for (const [i, a] of tres.entries()) {
        a.linhaErroSincronia = "A ElevenLabs não respondeu.";
        mundo.linha!.parametros.gemeos![a.id] = {
          id: a.linhaIdExterno!,
          enviado: null,
          tentativaEm: new Date(mundo.agoraMs - 60_000 + i).toISOString(),
          envio: null,
        };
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
      mundo.agoraMs += 8 * 60_000;
      const patchesDaDuda = () =>
        eleven.pedidos.filter(
          (x) => x.metodo === "PATCH" && x.url.endsWith(`/${daDuda.linhaIdExterno}`),
        ).length;
      const n = patchesDaDuda();
      await sincronizarGemeos({ portas, soAtrasados: true });
      expect([variante, patchesDaDuda() - n]).toEqual([variante, 1]);
      expect([variante, mundo.linha!.parametros.gemeos![duda.id]!.enviado]).not.toEqual([
        variante,
        null,
      ]);
    }
  });

  // 6ª revisão do Sol no código: a contagem nunca fica abaixo da v2.2 (a linha do começo)
  it("o gêmeo sem prova no começo e a vez ocupada: uma confirmação de passagem na releitura não o tira da contagem", async () => {
    const { mundo, portas, ana } = await tudoEmDia();
    const provado = mundo.linha!.parametros.gemeos![ana.id]!;
    expect(provado.enviado).toBeTruthy();
    const semProva = (envio: string) => {
      mundo.linha!.parametros = {
        ...mundo.linha!.parametros,
        gemeos: {
          ...mundo.linha!.parametros.gemeos,
          [ana.id]: { ...provado, enviado: null, envio },
        },
      };
    };
    semProva("envio-1");
    const ate = new Date(mundo.agoraMs + VEZ_MS).toISOString();
    mundo.linha!.parametros = { ...mundo.linha!.parametros, reconciliando: { ate, dono: "outro" } };
    // a sincronia que tem a vez confirma o gêmeo bem na releitura e, logo depois, marca outro envio
    mundo.ganchos["lerLinhaPorId"] = () => {
      mundo.linha!.parametros = {
        ...mundo.linha!.parametros,
        gemeos: { ...mundo.linha!.parametros.gemeos, [ana.id]: provado },
      };
      mundo.ganchos["listarAgentes"] = () => semProva("envio-2");
    };
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
      atualizados: 0,
      adiados: 1,
    });
  });

  // 7ª revisão do Sol no código: as duas linhas da contagem com a mesma voz, os mesmos limites e o
  // mesmo Contexto, lidos uma vez só (como na v2.2, uma leitura)
  it("a contagem com a linha do começo e a relida lê a voz, os limites e o Contexto uma vez só: uma 2ª leitura que falharia não interrompe", async () => {
    const { mundo, portas } = await tudoEmDia();
    const ate = new Date(mundo.agoraMs + VEZ_MS).toISOString();
    mundo.linha!.parametros = { ...mundo.linha!.parametros, reconciliando: { ate, dono: "outro" } };
    let depois = -1;
    mundo.ganchos["lerLinhaPorId"] = () => {
      depois = mundo.chamadas.length;
      // a 1ª leitura dos limites passa; uma 2ª, se houvesse, falharia
      mundo.ganchos["limites"] = () => {
        mundo.ganchos["limites"] = async () => {
          throw new Error("banco_fora");
        };
      };
    };
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toEqual({
      atualizados: 0,
      criados: 0,
      falhas: 0,
      adiados: 0,
    });
    expect(depois).toBeGreaterThanOrEqual(0);
    const daContagem = mundo.chamadas.slice(depois);
    expect(
      ["vozPadrao", "limites", "contexto"].map((n) => daContagem.filter((c) => c === n).length),
    ).toEqual([1, 1, 1]);
  });

  it("a última linha que a tomada leu entra na contagem dos adiados, mesmo depois do prazo", async () => {
    const { mundo, eleven, portas, ana, gemeo } = await tudoEmDia();
    const limiteMs = mundo.agoraMs + 60_000;
    let cas = 0;
    const armar = () => {
      mundo.ganchos["gravarLinha"] = async () => {
        cas += 1;
        if (cas < 3) {
          mundo.linha!.parametros = {
            ...mundo.linha!.parametros,
            atualizadaEm: new Date(
              Date.parse(mundo.linha!.parametros.atualizadaEm) + 1,
            ).toISOString(),
          };
          armar();
          return;
        }
        // antes da 3ª CAS, um Conferir tira a prova da Ana; a releitura depois dela cruza o prazo
        poe(guardada(eleven, gemeo(ana.id)!), "conversation_config.tts.voice_id", "voz-do-painel");
        expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao" });
        mundo.ganchos["lerLinhaPorId"] = () => {
          mundo.agoraMs += 60_001;
        };
      };
    };
    mundo.ganchos["chaveDaVoz"] = armar;
    const r = await sincronizarGemeos({ portas, soAtrasados: true, limiteMs });
    expect(cas).toBe(3);
    expect(r).toMatchObject({ atualizados: 0, adiados: 1 });
    // a prova da Ana caiu na 3ª CAS: a contagem a vê pela última linha que a tomada leu
    expect(mundo.linha!.parametros.gemeos![ana.id]!.enviado).toBeNull();
  });

  it("uma prova que nasce e cai durante o clique não paga rodada a mais: no máximo 1 + as provas do começo", async () => {
    const { mundo, portas, bia } = await tudoEmDia();
    // no começo, só a Ana com prova
    mundo.linha!.parametros.gemeos![bia.id]!.enviado = null;
    const provaDaBia = "e".repeat(64);
    const acoes: (() => void)[] = [
      // a 1ª CAS: outra sincronia prova a Bia
      () => {
        mundo.linha!.parametros.gemeos![bia.id]!.enviado = provaDaBia;
      },
      () => {},
      () => {},
      // a rodada a mais: a prova da Bia cai
      () => {
        mundo.linha!.parametros.gemeos![bia.id]!.enviado = null;
      },
    ];
    let tomadas = 0;
    const armar = () => {
      mundo.ganchos["gravarLinha"] = () => {
        tomadas += 1;
        (acoes.shift() ?? (() => {}))();
        mundo.linha!.parametros = {
          ...mundo.linha!.parametros,
          atualizadaEm: new Date(
            Date.parse(mundo.linha!.parametros.atualizadaEm) + 1,
          ).toISOString(),
        };
        if (tomadas < 50) armar();
      };
    };
    mundo.ganchos["chaveDaVoz"] = armar;
    expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
      atualizados: 0,
    });
    // as 3 tentativas e as 3 da rodada a mais: a prova da Bia não era do começo
    expect(tomadas).toBe(6);
    delete mundo.ganchos["gravarLinha"];
  });

  it.each([3, 4, 5, 6, 7, 8, 9, 10, 11])(
    "o gêmeo com o prompt %i aparece atrás e o Atualizar leva as regras do prompt 12",
    async (versao) => {
      expect(VERSAO_AGENTE_TELEFONE).toBe(12);
      const { mundo, eleven, portas, ana, bia, gemeo, patches } = await tudoEmDia();
      // A v3 não tinha a fala da equipe. A v4 mandava repetir antes de conferir o DDD.
      for (const a of [ana, bia]) {
        mundo.agentes.find((x) => x.id === a.id)!.linhaVersaoConfig = versao;
        mundo.linha!.parametros.gemeos![a.id]!.enviado = "0".repeat(64);
        const c = guardada(eleven, gemeo(a.id)!);
        const prompt = em(c, "conversation_config.agent.prompt.prompt") as string;
        // A v5 já conferia o DDD. A v6 respondia às perguntas curtas, mas confundia um novo pedido.
        // Até a v8 a equipe confirmava sem pergunta, e a Nina pedia que a pessoa desligasse.
        // A v9 tratava o aceite simples, mas não o pedido direto do preço por texto.
        // A v10 confundia a insistência sobre o contato por WhatsApp com pedir algo por escrito.
        // A v11 podia falar a despedida e esperar mais uma resposta antes de desligar.
        poe(
          c,
          "conversation_config.agent.prompt.built_in_tools.end_call.description",
          "Encerre a ligação junto com a despedida. Não use por causa de silêncio: se a pessoa não responder, a ligação se encerra sozinha.",
        );
        let antigo = prompt
          .replace(
            '- Se a fala chegar vazia ("...") ou você não entender, diga leve "não peguei, pode repetir?" somente se a conversa ainda estiver em andamento. Depois do fim confirmado, se a ligação ficar aberta e vier silêncio ou fala vazia, use end_call de novo imediatamente, sem falar.',
            '- Se a fala chegar vazia ("...") ou você não entender, diga leve "não peguei, pode repetir?".',
          )
          .replace(
            ' Comece direto com "Assim que a ligação terminar". Não acrescente introdução nem justificativa sobre o início ou a duração da ligação.',
            "",
          )
          .replace(
            ' Faça a chamada da ferramenta no mesmo turno da despedida, antes de esperar outra fala. Dizer "Até mais!" por si só não encerra a ligação.',
            "",
          )
          .replace(
            'voltar a se despedir, confirmar o fim ou cobrar o desligamento ("não vai desligar?")',
            "voltar a se despedir ou confirmar o fim",
          )
          .replace(
            "Só durante uma conversa em andamento, sem confirmação do fim da ligação, se a pessoa ficar em silêncio",
            "Se a pessoa ficar em silêncio",
          );
        if (versao < 11)
          antigo = antigo
            .replace(
              /Antes de responder sobre o envio por escrito, confira suas falas anteriores nesta ligação[\s\S]*?\n\n/,
              "",
            )
            .replace(/^- Depois de um retorno sem confirmação,.*\n/m, "")
            .replace(/^- Se você já usou nina_passar_para_equipe nesta ligação,.*\n/m, "")
            .replace(
              "Se der e você ainda não usou a ferramenta nina_passar_para_equipe nesta ligação,",
              "Se der, e a ferramenta nina_passar_para_equipe ainda não respondeu ok nesta ligação,",
            )
            .replace(
              "e você não usou a ferramenta nina_passar_para_equipe nesta ligação, lembre",
              "e a ferramenta nina_passar_para_equipe não respondeu ok nesta ligação, lembre",
            );
        if (versao < 10) {
          antigo = antigo
            .replace(
              /- Ouça a fala inteira\.[\s\S]*?(?=\n- Encerre quando a pessoa)/,
              '- Ouça a fala inteira. Só confirme o envio se for possível e se a equipe ainda não tiver assumido. Nesse caso, se a pessoa só aceitou o envio por escrito, diga "Combinado. Precisa de mais alguma coisa?" e espere. O objetivo desse pedido já foi atendido. Não emende convite, agendamento ou nova oferta, mesmo que as instruções da empresa peçam isso.\n- Se junto do aceite vier outro pedido, atenda esse pedido sem fazer a pergunta. Por exemplo, em "pode mandar e quero falar com a equipe", consulte a equipe em silêncio. Se ela disser "pode mandar, era só isso", encerre direto.',
            )
            .replace(
              ' Use a frase exata "Você vai receber a mensagem no WhatsApp deste número."',
              "",
            );
        }
        if (versao < 9) {
          antigo = antigo
            .split("\n")
            .map((l) =>
              l.startsWith("- Depois de usar a ferramenta, se ela responder ok ao pedido")
                ? '- Depois de usar a ferramenta, se ela responder ok ao pedido para falar com alguém da equipe (ou a um caso de passar para a equipe), diga só "Pronto, alguém da equipe continua com você depois da ligação.": a frase inteira, sem acrescentar por onde nem quando a equipe continua (nada de mensagem, de ligação nem de "assim que a gente desligar").'
                : l,
            )
            .join("\n")
            .replace(
              /(\nEncerrar\n)[\s\S]*?(?=\n- Um "tchau" solto)/,
              "$1" +
                '- Se o contexto atualizado (mais abaixo) disser que esta ligação não continua, siga ele: despeça-se e use end_call na hora, sem atender. Fora isso, encerre só quando a pessoa se despedir com clareza ("tchau", "valeu, era isso", "pode encerrar") ou pedir para não receber mais ligações. Aí, fora o pedido para não ligar mais (que segue a parte "Não ligar mais"), se você combinou mandar algo por escrito e a ferramenta nina_passar_para_equipe não respondeu ok nesta ligação, lembre numa frase que vai chegar por mensagem no WhatsApp deste número; despeça-se numa frase curta, diga "pode desligar aí" e use end_call junto com o tchau.',
            );
        }
        if (versao < 8) {
          antigo = antigo
            .replace(", exceto quando faltar a duração de um serviço.", ".")
            .replace(
              " Essa orientação não se aplica a uma simples pergunta sobre a duração de um serviço.",
              "",
            )
            .replace(
              "Ao responder sobre outro assunto, não acrescente essa frase.",
              "Ao responder sobre outro assunto, como a duração de uma avaliação, não acrescente essa frase.",
            )
            .split("\n")
            .filter((l) => !l.startsWith("- Se perguntarem quanto tempo dura um serviço"))
            .filter((l) => versao >= 7 || !l.includes("Quero falar com alguém da equipe de novo"))
            .filter((l) => versao >= 6 || !l.includes(FALA_EQUIPE_CONTINUIDADE))
            .join("\n");
        }
        if (versao < 5) {
          antigo = antigo.replace(
            "Confira o DDD antes de repetir qualquer dígito.",
            "Repita o número devagar para ela confirmar.",
          );
        }
        if (versao === 3)
          antigo = antigo.replaceAll(
            "Pronto, alguém da equipe continua com você depois da ligação.",
            "",
          );
        expect(antigo.includes("Vocês vão me chamar no WhatsApp?")).toBe(versao >= 11);
        expect(antigo).not.toContain("no mesmo turno da despedida");
        expect(antigo.includes("pedir diretamente algo por escrito")).toBe(versao >= 10);
        expect(antigo.includes("Você vai receber a mensagem no WhatsApp deste número.")).toBe(
          versao >= 10,
        );
        expect(antigo.includes("pode desligar aí")).toBe(versao < 9);
        expect(antigo.includes("Posso encerrar por aqui?")).toBe(versao >= 9);
        expect(antigo.includes("só aceitou o envio por escrito")).toBe(versao >= 9);
        expect(antigo.includes(FALA_EQUIPE_CONTINUIDADE)).toBe(versao >= 6);
        expect(antigo.includes("Quero falar com alguém da equipe de novo")).toBe(versao >= 7);
        expect(antigo.includes("só informe a duração indicada")).toBe(versao >= 8);
        poe(c, "conversation_config.agent.prompt.prompt", antigo);
      }
      expect(await itemGemeos(portas)).toMatchObject({ estado: "atencao", texto: ATRAS });
      expect(await telefoneDe(portas, ana.id)).toBe("atras");
      const n = patches().length;
      expect(await sincronizarGemeos({ portas, soAtrasados: true })).toMatchObject({
        atualizados: 2,
        falhas: 0,
      });
      expect(patches().slice(n).sort()).toEqual([gemeo(ana.id), gemeo(bia.id)].sort());
      for (const a of [ana, bia]) {
        expect(mundo.agentes.find((x) => x.id === a.id)!.linhaVersaoConfig).toBe(12);
        const prompt = em(
          guardada(eleven, gemeo(a.id)!),
          "conversation_config.agent.prompt.prompt",
        );
        expect(prompt).toContain(FALA_EQUIPE_CONFIRMADA);
        expect(prompt).not.toContain("pode desligar aí");
        expect(prompt).toContain("Não emende convite, agendamento ou nova oferta");
        expect(prompt).toContain("Vocês vão me chamar no WhatsApp?");
        expect(prompt).toContain("no mesmo turno da despedida");
        expect(
          em(
            guardada(eleven, gemeo(a.id)!),
            "conversation_config.agent.prompt.built_in_tools.end_call.description",
          ),
        ).toContain("no mesmo turno da despedida");
        expect(prompt).toContain("pedir diretamente algo por escrito");
        expect(prompt).toContain("te mando o valor por mensagem no WhatsApp deste número");
        expect(prompt).toContain("junto do aceite ou do pedido de envio");
        expect(prompt).toContain("responda à dúvida e pare ali, sem fazer pergunta.");
        expect(prompt).toContain("Você vai receber a mensagem no WhatsApp deste número.");
        expect(prompt).toContain("use end_call de novo na hora");
        expect(prompt).toContain("Confira o DDD antes de repetir qualquer dígito.");
        expect(prompt).toContain(FALA_EQUIPE_CONTINUIDADE);
        expect(prompt).toContain("Tem alguém aí?");
        expect(prompt).toContain("Quero falar com alguém da equipe de novo");
        expect(prompt).toContain(
          "só informe a duração indicada no contexto da empresa para esse serviço.",
        );
      }
      expect(await itemGemeos(portas)).toMatchObject({ estado: "ok" });
    },
  );
});

describe("v2.3: compararGemeo (o GET contra o que a Nina mandou)", () => {
  const ESPERADO = {
    name: "Nina (telefone) 1234abcd Ana",
    tags: ["nina-ligacoes"],
    conversation_config: {
      tts: { voice_id: "voz-1" },
      agent: { prompt: { prompt: "Oi.", tool_ids: ["tool_1", "tool_2"] } },
    },
    platform_settings: {
      call_limits: { daily_limit: 100 },
      data_collection: { nao_ligar: { type: "boolean" } },
    },
  };
  const lido = (mexer?: (c: unknown) => void) => {
    const c = JSON.parse(JSON.stringify(ESPERADO)) as Record<string, unknown>;
    c["agent_id"] = "agent_1";
    c["metadata"] = { created_at_unix_secs: 1 };
    poe(c, "conversation_config.tts.speed", 1);
    mexer?.(c);
    return c;
  };

  it("igual com os campos a mais, a outra ordem nas listas e outro nome", () => {
    expect(compararGemeo(ESPERADO, lido(), "agent_1")).toBe("igual");
    expect(
      compararGemeo(
        ESPERADO,
        lido((c) => {
          poe(c, "conversation_config.agent.prompt.tool_ids", ["tool_2", "tool_1"]);
          poe(c, "name", "Nina (telefone) 1234abcd Ana m-0001");
        }),
        "agent_1",
      ),
    ).toBe("igual");
  });

  it("diferente: outro valor, outro tipo, null, a entrada do mapa que some; e a diferença ganha da ausência", () => {
    const casos: ((c: unknown) => void)[] = [
      (c) => poe(c, "platform_settings.call_limits.daily_limit", "100"),
      (c) => poe(c, "conversation_config.tts", null),
      (c) => poe(c, "platform_settings.data_collection", {}),
      (c) => poe(c, "tags", ["nina-ligacoes", "outra"]),
      (c) => {
        poe(c, "conversation_config.tts.voice_id", undefined);
        poe(c, "conversation_config.agent.prompt.prompt", "Oi!");
      },
    ];
    for (const mexer of casos)
      expect(compararGemeo(ESPERADO, lido(mexer), "agent_1")).toBe("diferente");
  });

  it("não verificado: a chave mandada que falta, o mapa inteiro que falta, o formato e o agent_id", () => {
    const casos: ((c: unknown) => void)[] = [
      (c) => poe(c, "conversation_config.tts.voice_id", undefined),
      (c) => poe(c, "platform_settings.data_collection", undefined),
      (c) => poe(c, "platform_settings", undefined),
      (c) => poe(c, "agent_id", "agent_2"),
    ];
    for (const mexer of casos) {
      expect(compararGemeo(ESPERADO, lido(mexer), "agent_1")).toBe("nao_verificado");
    }
    expect(compararGemeo(ESPERADO, null, "agent_1")).toBe("nao_verificado");
    expect(compararGemeo(ESPERADO, "texto", "agent_1")).toBe("nao_verificado");
  });
});
