// @vitest-environment node
// A intenção única de criação e a última guarda (spec v6.13, seção 9.1, passo 4;
// decisões AH2, AI2, AI3, AI6, AJ1, AJ3, AK3 e AK4), sobre os dublês: o banco e a Nina em memória
// (telefone/__testes__/mundo.ts) e a ElevenLabs falsa (telefone/__testes__/eleven.ts). Nenhum pedido
// sai de verdade.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PAGINAS_DA_BUSCA } from "@/features/servidor/telefone-elevenlabs";

import { sincronizarGemeos } from "../telefone/gemeos.server";
import { adicionarAgente, cenario, CTX, type Mundo } from "../telefone/__testes__/mundo";
import type { ElevenFalsa, Pedido } from "../telefone/__testes__/eleven";
import { buscarIntencao, retirarIntencao, VEZ_MS } from "../telefone/operacoes.server";
import {
  AUSENCIA_DEFINITIVA_MS,
  PRAZO_ATIVACAO_MS,
  PREPARO_MAX_MS,
  RESERVA_REGISTRO_MS,
  TETO_GRAVACAO_MS,
  tetosDepoisDe,
  type CriandoNaLinha,
  type FormularioLinha,
  type LinhaGravada,
  type ResultadoLinha,
} from "../telefone/tipos";
import { ligarPorTelefoneLogica } from "./ligar-telefone.server";
import {
  agentesNosCanaisLogica,
  ativarLinhaLogica,
  conferirLinhaLogica,
  desativarLinhaLogica,
  desistirAtivacaoLinhaLogica,
  estadoLinhaLogica,
  tentarDeNovoLinhaLogica,
} from "./linha.server";

const TWILIO: FormularioLinha = {
  numero: "+55 48 3333-4444",
  nomeEmpresa: "Loja Exemplo",
  provedor: "twilio",
  twilio: { accountSid: "AC0123456789abcdef0123456789abcdef", authToken: "f".repeat(32) },
};

const LISTA_AGENTES = "/v1/convai/agents?page_size=100";
const CONVERSA_LIGAR = "cccccccc-0000-4000-8000-0000000000aa";

function ok(r: ResultadoLinha) {
  if (!r.ok) throw new Error(`esperava ok: ${JSON.stringify(r)}`);
  return r.estado;
}

function avancar(m: Mundo, ms: number) {
  m.agoraMs += ms;
}

/** A marca do pedido (o fim do nome do gêmeo). */
function marcaDoNome(p: Pedido): string {
  const nome = String((p.corpo as { name?: unknown }).name ?? "");
  return nome.split(" ").pop() ?? "";
}

/** O gêmeo da conta com este nome no fim (a marca). */
function idPelaMarca(eleven: ElevenFalsa, marca: string): string | undefined {
  for (const [id, a] of eleven.estado.agentes) if (a.name.endsWith(` ${marca}`)) return id;
  return undefined;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A linha ativa com Ana atendendo (e os outros agentes pedidos). */
async function linhaAtiva(nomes: string[] = []) {
  const c = cenario();
  const ana = adicionarAgente(c.mundo, { atende: true, nome: "Ana" });
  const outros = nomes.map((nome) => adicionarAgente(c.mundo, { nome }));
  expect(ok(await ativarLinhaLogica(CTX, TWILIO, c.portas))!.situacao).toBe("ativa");
  return { ...c, ana, outros };
}

describe("AK3 e AK4: a intenção guarda o nome do POST, e a desistência o mostra", () => {
  it("Desistir depois de renomear e de apagar A, com a busca inconclusiva: a sobra mostra o nome da intenção", async () => {
    for (const mudanca of ["renomear", "apagar"] as const) {
      const { mundo, eleven, portas } = cenario();
      const ana = adicionarAgente(mundo, { atende: true, nome: "Ana" });
      // o POST do gêmeo foi aceito e a resposta caiu; toda busca pela marca falha
      eleven.falhar("POST", "/agents/create", "rede", { aplicar: true });
      eleven.falhar("GET", LISTA_AGENTES, { status: 500 }, { vezes: 100 });
      const e = ok(await ativarLinhaLogica(CTX, TWILIO, portas))!;
      expect(e.situacao).toBe("com_pendencias");
      expect(e.pendencias).toContain("criacao_incerta");
      const nomeDoPost = String(
        (eleven.pedidosDe("POST", "/agents/create")[0]!.corpo as { name: string }).name,
      );
      expect(nomeDoPost).toContain("Ana");
      expect(e.criacaoIncerta).toMatchObject({
        tipo: "agente",
        nome: nomeDoPost,
        campo: "nome",
        podeDesistir: false,
      });
      // cedo: a desistência não muda nada
      expect(ok(await desistirAtivacaoLinhaLogica(CTX, portas))!.criacaoIncerta).toBeTruthy();
      if (mudanca === "renomear") ana.nome = "Ana Paula";
      else mundo.agentes.splice(mundo.agentes.indexOf(ana), 1);
      avancar(mundo, 3 * 60_000);
      const antes = ok(await estadoLinhaLogica(CTX, portas))!;
      expect(antes.criacaoIncerta).toMatchObject({ nome: nomeDoPost, podeDesistir: true });
      const depois = ok(await desistirAtivacaoLinhaLogica(CTX, portas))!;
      expect(depois.criacaoIncerta).toBeUndefined();
      expect(depois.pendencias).not.toContain("criacao_incerta");
      expect(depois.sobras).toEqual([
        expect.objectContaining({ tipo: "agente", nome: nomeDoPost, marca: expect.any(String) }),
      ]);
      expect(mundo.linha!.parametros.criando).toBeUndefined();
    }
  });

  it("a sobra de um DELETE que falhou mostra o nome e o id, e o card e o aviso final do Desativar a trazem", async () => {
    const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia"]);
    const bia = outros[0]!;
    // a Bia perde o gêmeo; a criação de novo é aceita e a resposta cai
    bia.linhaIdExterno = null;
    eleven.falhar("POST", "/agents/create", "rede", { aplicar: true });
    await sincronizarGemeos({ portas, agenteIds: [bia.id] });
    // AI3: a linha ativa segue ativa; só as criações esperam
    expect(mundo.linha!.situacao).toBe("ativa");
    const perdido = eleven.pedidosDe("POST", "/agents/create").at(-1)!;
    const marca = marcaDoNome(perdido);
    const idPerdido = idPelaMarca(eleven, marca)!;
    expect(idPerdido).toBeTruthy();
    expect(mundo.linha!.parametros.criando).toMatchObject({ tipo: "agente", marca });
    // sem resposta clara, a vez vence sozinha (seção 9.9)
    avancar(mundo, VEZ_MS + 1);
    // a próxima sincronia acha pela marca, não adota, e o DELETE falha: vai para as sobras
    eleven.falhar("DELETE", `/agents/${idPerdido}`, { status: 500 }, { vezes: 10 });
    await sincronizarGemeos({ portas, agenteIds: [bia.id] });
    expect(bia.linhaIdExterno).toBeTruthy();
    expect(bia.linhaIdExterno).not.toBe(idPerdido);
    const nomePerdido = String((perdido.corpo as { name: string }).name);
    const e = ok(await estadoLinhaLogica(CTX, portas))!;
    expect(e.situacao).toBe("ativa");
    expect(e.sobras).toEqual([
      expect.objectContaining({ tipo: "agente", nome: nomePerdido, marca, id: idPerdido }),
    ]);
    // o Desativar apaga o resto, e o aviso final ainda traz a sobra
    const fim = await desativarLinhaLogica(CTX, portas);
    expect(fim.ok).toBe(true);
    expect(JSON.stringify(fim)).toContain(idPerdido);
    expect(eleven.estado.agentes.has(idPerdido)).toBe(true);
  });

  it("a retirada de um importando antigo que encontra uma intenção nova não a remove", async () => {
    for (const nova of ["criando", "importando"] as const) {
      const { mundo, portas } = cenario();
      adicionarAgente(mundo, { atende: true, nome: "Ana" });
      const edge = portas.edgePronta;
      const criando: CriandoNaLinha = {
        tipo: "agente",
        marca: "m0novaintencao",
        ate: new Date(mundo.agoraMs + 200_000).toISOString(),
        nome: "Linha · Bia m0novaintencao",
      };
      const importando = { numero: "554833334444", em: new Date(mundo.agoraMs + 5).toISOString() };
      let feito = false;
      portas.edgePronta = async (o) => {
        // a guarda da importação: o relógio passa do orçamento, e uma intenção nova entra antes
        // da retirada do importando
        if (!feito && o?.naHora && mundo.linha?.parametros.importando) {
          feito = true;
          avancar(mundo, 100_000);
          mundo.ganchos["gravarLinha"] = () => {
            mundo.linha!.parametros = {
              ...mundo.linha!.parametros,
              ...(nova === "criando" ? { criando } : { importando }),
              atualizadaEm: new Date(mundo.agoraMs + 1).toISOString(),
            };
          };
        }
        return edge(o);
      };
      const r = await ativarLinhaLogica(CTX, TWILIO, portas);
      expect(feito).toBe(true);
      expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
      if (nova === "criando") expect(mundo.linha!.parametros.criando).toEqual(criando);
      else expect(mundo.linha!.parametros.importando).toEqual(importando);
    }
  });

  it("na ativação sem tempo para o gêmeo de B, nenhum apontamento novo para A começa depois de a escolha ser B, e a linha não vira ativa", async () => {
    const { mundo, eleven, portas } = cenario();
    const ana = adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const bia = adicionarAgente(mundo, { nome: "Bia" });
    const inicio = mundo.agoraMs;
    let desde = -1;
    eleven.falhar("POST", "/agents/create", () => {
      // o gêmeo de A sai; antes do registro, a escolha vira B, e o prazo que resta (25 s até o fim
      // da reconciliação, 105 s depois do início) cabe um PATCH (20 s) mas não a criação de B (30 s)
      mundo.ganchos["gravarLinha"] = async () => {
        expect(await mundo.banco.atender(bia.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
        mundo.agoraMs = inicio + 80_000;
        desde = eleven.pedidos.length;
      };
      return null;
    });
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(desde).toBeGreaterThan(0);
    expect(r.ok).toBe(false);
    expect(mundo.linha!.situacao).not.toBe("ativa");
    const gemeoDeA = eleven.pedidosDe("POST", "/agents/create")[0]!;
    const idDeA = idPelaMarca(eleven, marcaDoNome(gemeoDeA));
    const depois = eleven.pedidos.slice(desde);
    expect(
      depois.filter(
        (p) =>
          p.metodo === "PATCH" &&
          p.url.includes("/phone-numbers/") &&
          JSON.stringify(p.corpo).includes(String(idDeA)),
      ),
    ).toEqual([]);
    // nenhum POST para B (não havia tempo)
    expect(depois.filter((p) => p.metodo === "POST")).toEqual([]);
    expect(ana.atende).toBe(false);
  });
});

describe("AJ3 (a): o Atender durante a ativação", () => {
  it("A criado, B sem gêmeo, prazo suficiente: o número termina em B", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const bia = adicionarAgente(mundo, { nome: "Bia" });
    let uma = false;
    eleven.falhar("POST", "/agents/create", () => {
      if (!uma) {
        uma = true;
        mundo.ganchos["gravarLinha"] = async () => {
          expect(await mundo.banco.atender(bia.id, mundo.linha!.parametros.atualizadaEm)).toBe(
            "ok",
          );
        };
      }
      return null;
    });
    const e = ok(await ativarLinhaLogica(CTX, TWILIO, portas))!;
    expect(e.situacao).toBe("ativa");
    expect(bia.linhaIdExterno).toBeTruthy();
    const numero = [...eleven.estado.numeros.values()][0]!;
    expect(JSON.stringify(numero)).toContain(bia.linhaIdExterno!);
  });
});

describe("AJ1: o gêmeo achado pela marca nunca é adotado", () => {
  /** A e B com o mesmo nome e configurações diferentes; a criação do gêmeo de A perde a resposta. */
  async function perdido() {
    const c = await linhaAtiva(["Ana", "Ana"]);
    const [a, b] = c.outros as [(typeof c.outros)[0], (typeof c.outros)[0]];
    a.linhaIdExterno = null;
    b.linhaIdExterno = null;
    a.instrucoes = "Vende sapatos.";
    b.instrucoes = "Agenda consultas.";
    c.eleven.falhar("POST", "/agents/create", "rede", { aplicar: true });
    await sincronizarGemeos({ portas: c.portas, agenteIds: [a.id] });
    const posts = c.eleven.pedidosDe("POST", "/agents/create");
    // sem resposta clara, a vez vence sozinha (seção 9.9)
    avancar(c.mundo, VEZ_MS + 1);
    const marca = marcaDoNome(posts.at(-1)!);
    const id = idPelaMarca(c.eleven, marca)!;
    expect(id).toBeTruthy();
    expect(b.linhaIdExterno).toBeNull();
    return { ...c, a, b, marca, id, postsAntes: posts.length };
  }

  it("B acha o gêmeo de A pela marca: apaga e cria o seu com marca nova", async () => {
    const { mundo, eleven, portas, b, marca, id, postsAntes } = await perdido();
    await sincronizarGemeos({ portas, agenteIds: [b.id] });
    expect(eleven.pedidosDe("DELETE", `/agents/${id}`)).toHaveLength(1);
    expect(eleven.estado.agentes.has(id)).toBe(false);
    expect(b.linhaIdExterno).toBeTruthy();
    expect(b.linhaIdExterno).not.toBe(id);
    const novo = eleven.pedidosDe("POST", "/agents/create").slice(postsAntes);
    expect(novo).toHaveLength(1);
    expect(marcaDoNome(novo[0]!)).not.toBe(marca);
    expect(JSON.stringify(eleven.estado.agentes.get(b.linhaIdExterno!))).toContain(
      "Agenda consultas.",
    );
    expect(mundo.linha!.parametros.criando).toBeUndefined();
    expect(mundo.linha!.parametros.sobras ?? []).toEqual([]);
  });

  it("A apagado no meio: o gêmeo achado é apagado do mesmo jeito", async () => {
    const { mundo, eleven, portas, a, b, id } = await perdido();
    mundo.agentes.splice(mundo.agentes.indexOf(a), 1);
    await sincronizarGemeos({ portas, agenteIds: [b.id] });
    expect(eleven.estado.agentes.has(id)).toBe(false);
    expect(b.linhaIdExterno).toBeTruthy();
    expect(b.linhaIdExterno).not.toBe(id);
  });

  it("o DELETE falha: a sobra leva o nome, a marca e o id, e B ganha o seu", async () => {
    const { mundo, eleven, portas, b, marca, id } = await perdido();
    eleven.falhar("DELETE", `/agents/${id}`, { status: 500 }, { vezes: 10 });
    await sincronizarGemeos({ portas, agenteIds: [b.id] });
    expect(eleven.estado.agentes.has(id)).toBe(true);
    expect(mundo.linha!.parametros.sobras).toEqual([
      expect.objectContaining({ tipo: "agente", marca, id, nome: expect.stringContaining(marca) }),
    ]);
    expect(b.linhaIdExterno).toBeTruthy();
    expect(b.linhaIdExterno).not.toBe(id);
    expect(mundo.linha!.parametros.criando).toBeUndefined();
  });

  it("o id já está na coluna de A: só a intenção sai, sem DELETE", async () => {
    const { mundo, eleven, portas, a, b, id } = await perdido();
    a.linhaIdExterno = id;
    await sincronizarGemeos({ portas, agenteIds: [b.id] });
    expect(eleven.pedidosDe("DELETE", `/agents/${id}`)).toHaveLength(0);
    expect(eleven.estado.agentes.has(id)).toBe(true);
    expect(mundo.linha!.parametros.criando).toBeUndefined();
    expect(b.linhaIdExterno).toBeTruthy();
    expect(b.linhaIdExterno).not.toBe(id);
  });
});

describe("AI3: uma intenção incerta segura as criações até ter desfecho", () => {
  it("uma criação incerta segura a seguinte; erro ao listar e lista cedo são inconclusivos; a ausência vale com a lista inteira 2 min depois", async () => {
    const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia", "Caio"]);
    const [bia, caio] = outros as [(typeof outros)[0], (typeof outros)[0]];
    bia.linhaIdExterno = null;
    caio.linhaIdExterno = null;
    // o POST da Bia não chega a criar (rede, sem aplicar): fica incerto, e o do Caio não começa
    eleven.falhar("POST", "/agents/create", "rede");
    await sincronizarGemeos({ portas, agenteIds: [bia.id, caio.id] });
    const posts = () => eleven.pedidosDe("POST", "/agents/create").length;
    const antes = posts();
    const c = mundo.linha!.parametros.criando!;
    expect(c).toMatchObject({ tipo: "agente" });
    expect(c.nome).toContain("Bia");
    expect(caio.linhaIdExterno).toBeNull();
    expect(mundo.linha!.situacao).toBe("ativa");
    // a lista inteira sem a marca, mas cedo: inconclusivo
    expect(await buscarIntencao(portas, "chave", c)).toEqual({ r: "inconclusivo" });
    // erro ao listar: inconclusivo, e nenhuma criação começa
    avancar(mundo, VEZ_MS + 1);
    let falharLista = true;
    eleven.falhar("GET", LISTA_AGENTES, () => (falharLista ? { status: 500 } : null), {
      vezes: 100,
    });
    expect(await buscarIntencao(portas, "chave", c)).toEqual({ r: "inconclusivo" });
    avancar(mundo, AUSENCIA_DEFINITIVA_MS);
    const listas = eleven.pedidosDe("GET", LISTA_AGENTES).length;
    await sincronizarGemeos({ portas, agenteIds: [bia.id, caio.id] });
    expect(posts()).toBe(antes);
    // a primeira busca inconclusiva segura as seguintes: o Caio nem busca
    expect(eleven.pedidosDe("GET", LISTA_AGENTES).length - listas).toBe(1);
    expect(mundo.linha!.parametros.criando).toEqual(c);
    expect(mundo.linha!.situacao).toBe("ativa");
    // a lista inteira, 2 min depois do `ate`: ausência definitiva, e as criações seguem
    falharLista = false;
    avancar(mundo, VEZ_MS + 1);
    expect(await buscarIntencao(portas, "chave", c)).toEqual({ r: "ausente" });
    await sincronizarGemeos({ portas, agenteIds: [bia.id, caio.id] });
    expect(mundo.linha!.parametros.criando).toBeUndefined();
    expect(bia.linhaIdExterno).toBeTruthy();
    expect(caio.linhaIdExterno).toBeTruthy();
  });

  it("P2-26 e P2-29: a lista que diz ter mais sem cursor, ou que diz ter acabado com o cursor da continuação, não esquece a intenção; a lista inteira acha, apaga o primeiro e só então cria; o Desativar alcança tudo", async () => {
    for (const envelope of [
      { agents: [], has_more: true },
      { agents: [], has_more: false, next_cursor: "pagina2" },
    ]) {
      const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia"]);
      const bia = outros[0]!;
      bia.linhaIdExterno = null;
      // a criação da Bia é aceita, e a resposta se perde
      eleven.falhar("POST", "/agents/create", "rede", { aplicar: true });
      await sincronizarGemeos({ portas, agenteIds: [bia.id] });
      const c = mundo.linha!.parametros.criando!;
      const primeiro = idPelaMarca(eleven, c.marca)!;
      expect(primeiro).toBeTruthy();
      const posts = () => eleven.pedidosDe("POST", "/agents/create").length;
      const antes = posts();
      // 200 s depois (a vez venceu, e já passaram 2 min do `ate`): o envelope contraditório
      avancar(mundo, 200_000);
      let malformada = true;
      eleven.falhar(
        "GET",
        LISTA_AGENTES,
        () => (malformada ? { status: 200, corpo: envelope } : null),
        { vezes: 100 },
      );
      await sincronizarGemeos({ portas, agenteIds: [bia.id] });
      expect(mundo.linha!.parametros.criando).toEqual(c);
      expect(posts()).toBe(antes);
      expect(bia.linhaIdExterno).toBeNull();
      expect(eleven.estado.agentes.has(primeiro)).toBe(true);
      // a lista inteira, com a marca: o primeiro sai (AJ1), e só então a criação nova
      malformada = false;
      avancar(mundo, VEZ_MS + 1);
      await sincronizarGemeos({ portas, agenteIds: [bia.id] });
      expect(eleven.estado.agentes.has(primeiro)).toBe(false);
      const apagou = eleven.pedidos.findIndex(
        (p) => p.metodo === "DELETE" && p.url.endsWith(`/agents/${primeiro}`),
      );
      const criou = eleven.pedidos.indexOf(eleven.pedidosDe("POST", "/agents/create").at(-1)!);
      expect(apagou).toBeGreaterThan(-1);
      expect(apagou).toBeLessThan(criou);
      expect(posts()).toBe(antes + 1);
      const novo = bia.linhaIdExterno!;
      expect(novo).toBeTruthy();
      expect(novo).not.toBe(primeiro);
      expect(mundo.linha!.parametros.criando).toBeUndefined();
      // o Desativar alcança o gêmeo novo (o primeiro já saiu), e a conta fica sem nenhum
      avancar(mundo, VEZ_MS + 1);
      expect(ok(await desativarLinhaLogica(CTX, portas))!.situacao).toBe("pronta");
      expect(mundo.linha).toBeNull();
      expect(eleven.estado.agentes.size).toBe(0);
      expect(bia.linhaIdExterno).toBeNull();
    }
  });

  it("P2-29: o Desativar com o fim contraditório não apaga a linha nem esquece o primeiro: com_pendencias com a criacao_incerta", async () => {
    const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia"]);
    const bia = outros[0]!;
    bia.linhaIdExterno = null;
    eleven.falhar("POST", "/agents/create", "rede", { aplicar: true });
    await sincronizarGemeos({ portas, agenteIds: [bia.id] });
    const c = mundo.linha!.parametros.criando!;
    const primeiro = idPelaMarca(eleven, c.marca)!;
    avancar(mundo, 200_000);
    eleven.falhar(
      "GET",
      LISTA_AGENTES,
      { status: 200, corpo: { agents: [], has_more: false, next_cursor: "pagina2" } },
      { vezes: 100 },
    );
    const e = ok(await desativarLinhaLogica(CTX, portas))!;
    expect(e.situacao).toBe("com_pendencias");
    expect(e.pendencias).toContain("criacao_incerta");
    expect(mundo.linha!.parametros.criando).toEqual(c);
    expect(eleven.estado.agentes.has(primeiro)).toBe(true);
  });

  it("uma página sem a marca e a seguinte com ela: achou", async () => {
    const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia"]);
    const bia = outros[0]!;
    bia.linhaIdExterno = null;
    eleven.falhar("POST", "/agents/create", "rede");
    await sincronizarGemeos({ portas, agenteIds: [bia.id] });
    const c = mundo.linha!.parametros.criando!;
    // a marca aparece depois (o provedor criou atrasado), no fim da segunda página
    eleven.estado.porPagina = 1;
    eleven.estado.agentes.set("agent_atrasado", { name: c.nome, config: {} });
    expect(await buscarIntencao(portas, "chave", c)).toEqual({
      r: "achou",
      ids: ["agent_atrasado"],
    });
  });

  it("a lista que passa do limite de páginas nunca dá ausência, mesmo 2 min depois", async () => {
    const { mundo, eleven, portas } = cenario();
    const c: CriandoNaLinha = {
      tipo: "agente",
      marca: "m0semresposta",
      ate: new Date(mundo.agoraMs - 10 * 60_000).toISOString(),
      nome: "x",
    };
    eleven.estado.porPagina = 1;
    for (let i = 0; i <= PAGINAS_DA_BUSCA; i += 1) {
      eleven.estado.agentes.set(`agent_outro_${i}`, { name: `Outro ${i}`, config: {} });
    }
    expect(await buscarIntencao(portas, "chave", c)).toEqual({ r: "inconclusivo" });
    // com uma página a menos, a lista fica inteira: aí sim, ausente
    eleven.estado.agentes.delete(`agent_outro_${PAGINAS_DA_BUSCA}`);
    expect(await buscarIntencao(portas, "chave", c)).toEqual({ r: "ausente" });
  });

  it("AJ3 (b): a retirada por CAS confere a mesma marca; com outra intenção na linha, nada muda", async () => {
    const { mundo, portas } = await linhaAtiva();
    const c: CriandoNaLinha = {
      tipo: "agente",
      marca: "m0intencaonova",
      ate: new Date(mundo.agoraMs + 20_000).toISOString(),
      nome: "Linha · Bia m0intencaonova",
    };
    mundo.linha!.parametros = { ...mundo.linha!.parametros, criando: c };
    const antes = JSON.stringify(mundo.linha!.parametros);
    const anotar = (g: LinhaGravada) => ({
      ...g,
      sobras: [{ tipo: "agente" as const, nome: "velha" }],
    });
    expect(await retirarIntencao(portas, mundo.linha!.id, "m0intencaovelha", anotar)).toBe("outra");
    expect(JSON.stringify(mundo.linha!.parametros)).toBe(antes);
    const r = await retirarIntencao(portas, mundo.linha!.id, c.marca, anotar);
    expect(r).not.toBe("outra");
    expect(mundo.linha!.parametros.criando).toBeUndefined();
    expect(mundo.linha!.parametros.sobras).toEqual([{ tipo: "agente", nome: "velha" }]);
  });

  it("a marca vazia nunca dá ausência", async () => {
    const { mundo, portas } = cenario();
    const c: CriandoNaLinha = {
      tipo: "agente",
      marca: "",
      ate: new Date(mundo.agoraMs - 10 * 60_000).toISOString(),
      nome: "x",
    };
    expect(await buscarIntencao(portas, "chave", c)).toEqual({ r: "inconclusivo" });
  });

  it("webhook achado pela marca: só é apagado, nunca reaproveitado", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    eleven.falhar("POST", "/workspace/webhooks", "rede", { aplicar: true });
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(r.ok).toBe(false);
    expect(eleven.estado.webhooks.size).toBe(0);
    expect(eleven.pedidosDe("DELETE", "/workspace/webhooks/")).toHaveLength(1);
    expect(eleven.contagem()).toMatchObject({ segredos: 0, webhooks: 0, agentes: 0, numeros: 0 });
  });

  it("a resposta perdida, com a busca que falha: o Tentar de novo e o Desativar acham pela marca e apagam", async () => {
    for (const acao of ["tentar", "desativar"] as const) {
      const { mundo, eleven, portas } = cenario();
      adicionarAgente(mundo, { atende: true, nome: "Ana" });
      eleven.falhar("POST", "/convai/secrets", "rede", { aplicar: true });
      // a busca pela marca, logo depois, falha (só depois de o segredo existir)
      eleven.falhar("GET", "/convai/secrets", () =>
        eleven.estado.segredos.size > 0 ? { status: 500 } : null,
      );
      // a ativação desfaz; a busca falha, e a intenção fica (com_pendencias, criacao_incerta)
      expect(await ativarLinhaLogica(CTX, TWILIO, portas)).toMatchObject({
        ok: false,
        erro: "provedor_fora",
      });
      const e = ok(await estadoLinhaLogica(CTX, portas))!;
      expect(e.situacao).toBe("com_pendencias");
      expect(e.pendencias).toContain("criacao_incerta");
      expect(e.criacaoIncerta).toMatchObject({ tipo: "segredo", campo: "nome" });
      expect(eleven.estado.segredos.size).toBe(1);
      const r =
        acao === "tentar"
          ? await tentarDeNovoLinhaLogica(CTX, portas)
          : await desativarLinhaLogica(CTX, portas);
      expect([acao, r.ok]).toEqual([acao, true]);
      expect(eleven.estado.segredos.size).toBe(0);
      expect(mundo.linha).toBeNull();
    }
  });
});

describe("AI2: a última guarda colada no pedido", () => {
  it("nada entre a guarda e o envio, em todos os tipos (a importação também)", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const problemas: string[] = [];
    const conferir = (tipo: string) => () => {
      const ch = mundo.chamadas;
      let ultimaGuarda = -1;
      ch.forEach((x, i) => {
        if (x.startsWith("edgePronta:naHora")) ultimaGuarda = i;
      });
      const ultimaGravacao = ch.lastIndexOf("gravarLinha");
      // depois das versões, só as leituras da guarda: a linha (a posse) e quem atende (P2-24)
      const depois = ch
        .slice(ultimaGuarda + 1)
        .filter((x) => x !== "lerLinhaPorId" && x !== "listarAgentes");
      if (ultimaGuarda < 0 || ultimaGravacao > ultimaGuarda || depois.length > 0) {
        problemas.push(`${tipo}: ${JSON.stringify(ch.slice(ultimaGravacao))}`);
      }
      return null;
    };
    const tipos: [string, string][] = [
      ["segredo", "/convai/secrets"],
      ["webhook", "/workspace/webhooks"],
      ["ferramenta", "/convai/tools"],
      ["numero", "/convai/phone-numbers"],
      ["agente", "/agents/create"],
    ];
    for (const [tipo, trecho] of tipos) {
      eleven.falhar("POST", trecho, conferir(tipo), { vezes: 10 });
    }
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas))!.situacao).toBe("ativa");
    expect(problemas).toEqual([]);
    for (const [, trecho] of tipos)
      expect(eleven.pedidosDe("POST", trecho).length).toBeGreaterThan(0);
  });

  it("a guarda recusa pela posse (o carimbo mudou no preparo): a intenção sai sem busca, e o pedido recomeça com marca nova", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const edge = portas.edgePronta;
    const marcas: string[] = [];
    portas.edgePronta = async (o) => {
      const c = mundo.linha?.parametros.criando;
      if (o?.naHora && c?.tipo === "webhook") {
        marcas.push(c.marca);
        // outra gravação na linha (só o carimbo), uma vez, antes da leitura da guarda
        if (marcas.length === 1) {
          mundo.linha!.parametros = {
            ...mundo.linha!.parametros,
            atualizadaEm: new Date(mundo.agoraMs + 5_000).toISOString(),
          };
        }
      }
      return edge(o);
    };
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas))!.situacao).toBe("ativa");
    expect(marcas).toHaveLength(2);
    expect(marcas[0]).not.toBe(marcas[1]);
    const posts = eleven.pedidosDe("POST", "/workspace/webhooks");
    expect(posts).toHaveLength(1);
    expect(JSON.stringify(posts[0]!.corpo)).toContain(marcas[1]!);
    expect(eleven.pedidosDe("GET", "/workspace/webhooks")).toHaveLength(0);
  });

  it("o preparo que passa do `ate` da intenção, com orçamento sobrando: o pedido não sai", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const edge = portas.edgePronta;
    portas.edgePronta = async (o) => {
      if (o?.naHora && mundo.linha?.parametros.criando?.tipo === "webhook") {
        avancar(mundo, PREPARO_MAX_MS + 1);
      }
      return edge(o);
    };
    expect(await ativarLinhaLogica(CTX, TWILIO, portas)).toMatchObject({
      ok: false,
      erro: "tempo_esgotado",
    });
    expect(eleven.pedidosDe("POST", "/workspace/webhooks")).toHaveLength(0);
    expect(mundo.linha!.situacao).toBe("ativando");
    expect(mundo.linha!.parametros.criando).toBeUndefined();
  });

  it("a guarda recusa pelas versões: nao_enviado, sem busca; o desfazer sai na hora (AI6)", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const edge = portas.edgePronta;
    portas.edgePronta = async (o) => {
      if (o?.naHora && mundo.linha?.parametros.criando?.tipo === "webhook")
        mundo.edgeNaHora = false;
      return edge(o);
    };
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(r.ok).toBe(false);
    expect(eleven.pedidosDe("POST", "/workspace/webhooks")).toHaveLength(0);
    expect(eleven.pedidosDe("GET", "/workspace/webhooks")).toHaveLength(0);
    // o segredo, criado antes, saiu mesmo com a função velha
    expect(eleven.pedidosDe("DELETE", "/convai/secrets/")).toHaveLength(1);
    expect(eleven.contagem()).toMatchObject({ segredos: 0, webhooks: 0 });
    expect(mundo.linha).toBeNull();
  });

  it("AI6: o desfazer por função velha que falha deixa a pendência funcoes_velhas", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const edge = portas.edgePronta;
    portas.edgePronta = async (o) => {
      if (o?.naHora && mundo.linha?.parametros.criando?.tipo === "webhook")
        mundo.edgeNaHora = false;
      return edge(o);
    };
    eleven.falhar("DELETE", "/convai/secrets/", { status: 500 }, { vezes: 10 });
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(r.ok).toBe(false);
    expect(mundo.linha!.situacao).toBe("com_pendencias");
    expect(mundo.linha!.parametros.pendencias).toContain("funcoes_velhas");
  });

  it("a guarda da importação recusa: o importando sai, sem importação incerta", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const edge = portas.edgePronta;
    let feito = false;
    portas.edgePronta = async (o) => {
      if (!feito && o?.naHora && mundo.linha?.parametros.importando) {
        feito = true;
        avancar(mundo, 100_000);
      }
      return edge(o);
    };
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    expect(eleven.pedidosDe("POST", "/convai/phone-numbers")).toHaveLength(0);
    expect(mundo.linha!.parametros.importando ?? null).toBeNull();
    expect(mundo.linha!.parametros.pendencias).not.toContain("importacao_incerta");
  });

  it("dez agentes opcionais: o receptivo e o número ficam ativos primeiro, e os outros entram pela sincronia", async () => {
    const { mundo, eleven, portas } = cenario();
    const ana = adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const outros = Array.from({ length: 10 }, (_, i) =>
      adicionarAgente(mundo, { nome: `Agente ${i + 1}` }),
    );
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas))!.situacao).toBe("ativa");
    const posts = eleven.pedidosDe("POST", "/agents/create");
    expect(String((posts[0]!.corpo as { name: string }).name)).toContain("Ana");
    const iPatch = eleven.pedidos.findIndex(
      (p) => p.metodo === "PATCH" && p.url.includes("/phone-numbers/"),
    );
    const iSegundo = eleven.pedidos.indexOf(posts[1]!);
    expect(iPatch).toBeGreaterThan(-1);
    expect(iPatch).toBeLessThan(iSegundo);
    expect(ana.linhaIdExterno).toBeTruthy();
    expect(outros.every((a) => a.linhaIdExterno)).toBe(true);
  });

  it("dez agentes, sem tempo para a sincronia: a linha fica ativa, e os outros sem gêmeo (gemeoExiste falso)", async () => {
    const { mundo, eleven, portas } = cenario();
    const ana = adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const outros = Array.from({ length: 10 }, (_, i) =>
      adicionarAgente(mundo, { nome: `Agente ${i + 1}` }),
    );
    eleven.falhar("PATCH", "/phone-numbers/", () => {
      avancar(mundo, 100_000);
      return null;
    });
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas))!.situacao).toBe("ativa");
    expect(eleven.pedidosDe("POST", "/agents/create")).toHaveLength(1);
    const r = await agentesNosCanaisLogica(CTX, portas);
    if (!r.ok) throw new Error("esperava ok");
    const de = (id: string) => r.agentes.find((a) => a.agenteId === id)!;
    expect(de(ana.id).gemeoExiste).toBe(true);
    expect(outros.every((a) => de(a.id).gemeoExiste === false)).toBe(true);
  });
});

describe("AH2: o registro até o limite absoluto, e a retomada com a importação incerta", () => {
  it("o id que volta depois do prazo e antes do limite é registrado; depois do limite, não, e fica para a busca", async () => {
    for (const [depoisMs, registra] of [
      [125_000, true],
      [131_000, false],
    ] as const) {
      const { mundo, eleven, portas } = cenario();
      adicionarAgente(mundo, { atende: true, nome: "Ana" });
      const inicio = mundo.agoraMs;
      eleven.falhar("POST", "/convai/secrets", () => {
        mundo.agoraMs = inicio + depoisMs;
        return null;
      });
      expect(await ativarLinhaLogica(CTX, TWILIO, portas)).toMatchObject({
        ok: false,
        erro: "tempo_esgotado",
      });
      expect(eleven.estado.segredos.size).toBe(1);
      const l = mundo.linha!;
      expect([depoisMs, l.situacao]).toEqual([depoisMs, "ativando"]);
      expect([depoisMs, l.parametros.criados.length > 0]).toEqual([depoisMs, registra]);
      expect([depoisMs, l.parametros.criando === undefined]).toEqual([depoisMs, registra]);
      // nada mais saiu depois do segredo
      expect(eleven.pedidosDe("POST", "/workspace/webhooks")).toHaveLength(0);
      // depois do abandono, o Tentar de novo limpa: pelo id ou pela marca
      avancar(mundo, 3 * 60_000);
      expect((await tentarDeNovoLinhaLogica(CTX, portas)).ok).toBe(true);
      expect([depoisMs, eleven.estado.segredos.size, mundo.linha]).toEqual([depoisMs, 0, null]);
    }
  });

  it("a retomada com importando e função velha não desmonta nada; o Desativar espera; com as funções em dia, o Tentar de novo acha o número pelo rótulo", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    eleven.falhar("POST", "/convai/phone-numbers", "rede", { aplicar: true });
    const e = ok(await ativarLinhaLogica(CTX, TWILIO, portas))!;
    expect(e.situacao).toBe("com_pendencias");
    expect(mundo.linha!.parametros.importando).toBeTruthy();
    const pedidos = eleven.pedidos.length;
    mundo.edgeNaHora = false;
    avancar(mundo, 3 * 60_000);
    expect(await tentarDeNovoLinhaLogica(CTX, portas)).toMatchObject({ ok: false });
    expect(eleven.pedidos.length).toBe(pedidos);
    expect(mundo.linha!.parametros.importando).toBeTruthy();
    // a importação pendente: o Desativar não desmonta
    expect(await desativarLinhaLogica(CTX, portas)).toMatchObject({
      ok: false,
      erro: "com_pendencias",
      mensagem: expect.stringContaining("ainda não confirmou o número"),
    });
    expect(eleven.pedidosDe("DELETE", "")).toHaveLength(0);
    mundo.edgeNaHora = true;
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas))!.situacao).toBe("ativa");
    expect(eleven.estado.numeros.size).toBe(1);
    expect(mundo.linha!.parametros.importando ?? null).toBeNull();
  });
});

describe("P2-24: a escolha conferida por último na guarda de cada pedido", () => {
  it("ativação: a escolha vira B durante a leitura das versões da guarda do PATCH, com 25 s: nenhum PATCH para A, nenhum POST para B, e a linha não vira ativa", async () => {
    const { mundo, eleven, portas } = cenario();
    const ana = adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const bia = adicionarAgente(mundo, { nome: "Bia" });
    const inicio = mundo.agoraMs;
    const edge = portas.edgePronta;
    let desde = -1;
    portas.edgePronta = async (o) => {
      // a guarda do PATCH: o gêmeo de Ana já registrado e nenhum PATCH ainda
      if (
        desde < 0 &&
        o?.naHora &&
        ana.linhaIdExterno &&
        eleven.pedidosDe("PATCH", "/phone-numbers/").length === 0
      ) {
        const v = await edge(o);
        expect(await mundo.banco.atender(bia.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
        mundo.agoraMs = inicio + 80_000;
        desde = eleven.pedidos.length;
        return v;
      }
      return edge(o);
    };
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(desde).toBeGreaterThan(0);
    expect(r.ok).toBe(false);
    expect(mundo.linha!.situacao).toBe("ativando");
    const depois = eleven.pedidos.slice(desde);
    expect(depois.filter((p) => p.metodo === "PATCH")).toEqual([]);
    expect(depois.filter((p) => p.metodo === "POST")).toEqual([]);
    expect(bia.linhaIdExterno).toBeNull();
    expect(mundo.agentes.find((a) => a.atende)?.id).toBe(bia.id);
  });

  it("linha ativa: Caio gravado enquanto a guarda do PATCH para Bia relê a linha, com o PATCH lento: nenhum PATCH para Bia, e o número não fica nela", async () => {
    const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia", "Caio"]);
    const [bia, caio] = outros as [(typeof outros)[0], (typeof outros)[0]];
    expect(await mundo.banco.atender(bia.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
    // o PATCH leva 20 s
    eleven.falhar(
      "PATCH",
      "/phone-numbers/",
      () => {
        avancar(mundo, 20_000);
        return null;
      },
      { vezes: 10 },
    );
    // a guarda do PATCH: a leitura da linha depois da leitura dos gêmeos do passo 2
    let trocou = -1;
    mundo.ganchos["listarGemeos"] = () => {
      mundo.ganchos["lerLinhaPorId"] = async () => {
        // a leitura da linha espera: o que corre em paralelo com ela já terminou
        await new Promise((r) => setTimeout(r, 0));
        expect(await mundo.banco.atender(caio.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
        trocou = eleven.pedidos.length;
      };
    };
    const { reconciliarAtende } = await import("../telefone/atende.server");
    await reconciliarAtende(portas, { chave: "chave", restaMs: 50_000 });
    expect(trocou).toBeGreaterThan(-1);
    const paraBia = eleven.pedidos
      .slice(trocou)
      .filter(
        (p) =>
          p.metodo === "PATCH" &&
          p.url.includes("/phone-numbers/") &&
          JSON.stringify(p.corpo).includes(bia.linhaIdExterno!),
      );
    expect(paraBia).toEqual([]);
    const numero = [...eleven.estado.numeros.values()][0]!;
    expect(JSON.stringify(numero)).not.toContain(bia.linhaIdExterno!);
    expect(mundo.agentes.find((a) => a.atende)?.id).toBe(caio.id);
    expect(mundo.linha!.situacao).toBe("ativa");
  });

  it("ativação: a escolha vira B no preparo do gêmeo de A: nenhum POST para A no caminho obrigatório, e o número termina no gêmeo de B", async () => {
    const { mundo, eleven, portas } = cenario();
    const ana = adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const bia = adicionarAgente(mundo, { nome: "Bia" });
    let preparando = "";
    mundo.ganchos["contexto"] = async () => {
      preparando = mundo.linha!.parametros.criando?.nome ?? "";
      expect(await mundo.banco.atender(bia.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
    };
    const e = ok(await ativarLinhaLogica(CTX, TWILIO, portas))!;
    // a troca entrou no preparo do gêmeo de Ana
    expect(preparando).toContain("Ana");
    expect(e.situacao).toBe("ativa");
    const posts = eleven.pedidosDe("POST", "/agents/create");
    const nome = (i: number) => String((posts[i]!.corpo as { name: string }).name);
    // o primeiro POST (o caminho obrigatório) é o de Bia; o de Ana só vem depois do número em Bia,
    // pela sincronia dos outros (gêmeo opcional)
    expect(nome(0)).toContain("Bia");
    const patch = eleven.pedidos.findIndex(
      (p) => p.metodo === "PATCH" && p.url.includes("/phone-numbers/"),
    );
    expect(JSON.stringify(eleven.pedidos[patch]!.corpo)).toContain(bia.linhaIdExterno!);
    for (let i = 1; i < posts.length; i += 1) {
      expect(eleven.pedidos.indexOf(posts[i]!)).toBeGreaterThan(patch);
    }
    expect(ana.linhaIdExterno).toBeTruthy();
    const numero = [...eleven.estado.numeros.values()][0]!;
    expect(JSON.stringify(numero)).toContain(bia.linhaIdExterno!);
  });
});

describe("P2-25: o registro do gêmeo preso à linha que o criou", () => {
  /** A sincronia de Bia, com a linha desmontada inteira durante a gravação do id na coluna. */
  async function desmontadaNoRegistro(semCondicaoNaPorta: boolean) {
    const c = await linhaAtiva();
    const { mundo, eleven, portas } = c;
    const bia = adicionarAgente(mundo, { nome: "Bia" });
    if (semCondicaoNaPorta) {
      // um adaptador que não faz a condição da linha na mesma instrução: só a conferência depois
      // de gravar segura
      const gravar = portas.banco.gravarGemeo.bind(portas.banco);
      portas.banco.gravarGemeo = (id, s) => {
        const { seDaLinha: _, seVez: __, ...resto } = s;
        return gravar(id, resto);
      };
    }
    let desativou: ResultadoLinha | null = null;
    let noCriados = false;
    mundo.ganchos["gravarGemeo"] = async () => {
      // o POST foi aceito e o id já está em `criados`; a vez vence e o Desativar vai até o fim
      noCriados = mundo.linha!.parametros.criados.some((x) => x.tipo === "agente" && x.id !== null);
      avancar(mundo, VEZ_MS + 1);
      desativou = await desativarLinhaLogica(CTX, portas);
    };
    const fim = await sincronizarGemeos({ portas, agenteIds: [bia.id] });
    return { ...c, bia, fim, desativou: desativou as ResultadoLinha | null, noCriados };
  }

  for (const semCondicaoNaPorta of [false, true]) {
    it(`a desmontagem no meio do registro: sem a linha, a coluna fica nula e nada é anunciado; reativar dá um id novo da linha nova${semCondicaoNaPorta ? " (só a conferência depois de gravar)" : ""}`, async () => {
      const { mundo, eleven, portas, bia, fim, desativou, noCriados } =
        await desmontadaNoRegistro(semCondicaoNaPorta);
      expect(noCriados).toBe(true);
      expect(desativou).toMatchObject({ ok: true });
      expect(mundo.linha).toBeNull();
      expect(bia.linhaIdExterno).toBeNull();
      expect(fim?.criados ?? 0).toBe(0);
      expect(eleven.contagem().agentes).toBe(0);
      // reativar: o gêmeo de Bia é novo, existe e é da linha nova
      expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas))!.situacao).toBe("ativa");
      expect(bia.linhaIdExterno).toBeTruthy();
      expect(eleven.estado.agentes.has(bia.linhaIdExterno!)).toBe(true);
      expect(
        mundo.linha!.parametros.criados.some(
          (x) => x.tipo === "agente" && x.id === bia.linhaIdExterno,
        ),
      ).toBe(true);
    });
  }

  for (const semCondicaoNaPorta of [false, true]) {
    it(`P2-28: o registro solto entre o zerarGemeos e o apagarLinha do Desativar${semCondicaoNaPorta ? " (só a conferência depois de gravar)" : " (com a condição da porta, a escrita nem acontece)"}: nada é contado, a coluna fica nula, e o Desativar apaga a linha e o gêmeo`, async () => {
      const { mundo, eleven, portas } = await linhaAtiva();
      const bia = adicionarAgente(mundo, { nome: "Bia" });
      // o valor da coluna de Bia depois de cada escrita (a porta com ou sem a condição)
      const colunas: (string | null)[] = [];
      const gravar = portas.banco.gravarGemeo.bind(portas.banco);
      portas.banco.gravarGemeo = async (id, sg) => {
        const { seDaLinha: _, seVez: __, ...resto } = sg;
        const r = await gravar(id, semCondicaoNaPorta ? resto : sg);
        if (id === bia.id) colunas.push(bia.linhaIdExterno);
        return r;
      };
      // 1. a escrita da coluna fica suspensa, com o id já em `criados`
      let soltar!: () => void;
      const solta = new Promise<void>((r) => (soltar = r));
      let suspensa!: () => void;
      const suspendeu = new Promise<void>((r) => (suspensa = r));
      let idNosCriados = "";
      mundo.ganchos["gravarGemeo"] = async () => {
        idNosCriados =
          mundo.linha!.parametros.criados.find(
            (x) => x.tipo === "agente" && x.id !== mundo.agentes[0]!.linhaIdExterno,
          )?.id ?? "";
        suspensa();
        await solta;
      };
      const sincronia = sincronizarGemeos({ portas, agenteIds: [bia.id] });
      await suspendeu;
      expect(idNosCriados).toBeTruthy();
      // 2. a vez vence; o Desativar vai até o apagarLinha, depois dos DELETE e do zerarGemeos
      avancar(mundo, VEZ_MS + 1);
      let noApagar: { situacao: string; coluna: string | null; existe: boolean } | null = null;
      let fimDaSincronia: Awaited<typeof sincronia> = null;
      mundo.ganchos["apagarLinha"] = async () => {
        noApagar = {
          situacao: mundo.linha!.situacao,
          coluna: bia.linhaIdExterno,
          existe: eleven.estado.agentes.has(idNosCriados),
        };
        // 3. a escrita suspensa sai agora, e a sincronia termina
        soltar();
        fimDaSincronia = await sincronia;
      };
      const desativou = await desativarLinhaLogica(CTX, portas);
      expect(noApagar).toEqual({ situacao: "desativando", coluna: null, existe: false });
      expect(fimDaSincronia).toMatchObject({ criados: 0 });
      expect(desativou).toMatchObject({ ok: true });
      expect(mundo.linha).toBeNull();
      expect(bia.linhaIdExterno).toBeNull();
      expect(eleven.estado.agentes.has(idNosCriados)).toBe(false);
      expect(mundo.chamadas).toContain("zerarGemeos");
      if (semCondicaoNaPorta) expect(colunas).toContain(idNosCriados);
      else expect(colunas.every((c) => c === null)).toBe(true);
    });
  }

  it("um id alheio na coluna (fora dos criados da linha) conta como sem gêmeo: a sincronia cria um da linha e troca a coluna por CAS; a tela não o usa", async () => {
    const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia"]);
    const bia = outros[0]!;
    bia.linhaIdExterno = "agent_alheio";
    const r = await agentesNosCanaisLogica(CTX, portas);
    if (!r.ok) throw new Error("esperava ok");
    expect(r.agentes.find((a) => a.agenteId === bia.id)!.gemeoExiste).toBe(false);
    await sincronizarGemeos({ portas, agenteIds: [bia.id] });
    expect(bia.linhaIdExterno).not.toBe("agent_alheio");
    expect(eleven.estado.agentes.has(bia.linhaIdExterno!)).toBe(true);
    expect(
      mundo.linha!.parametros.criados.some(
        (x) => x.tipo === "agente" && x.id === bia.linhaIdExterno,
      ),
    ).toBe(true);
  });

  it("P2-31: o Ligar com um id alheio na coluna de quem atende (o recurso existe na conta): zero reserva e zero discagem", async () => {
    const { mundo, eleven, portas, ana } = await linhaAtiva();
    // um gêmeo que existe na conta, mas não é desta linha (fora dos `criados`)
    const proprio = ana.linhaIdExterno!;
    eleven.estado.agentes.set("agent_alheio", structuredClone(eleven.estado.agentes.get(proprio)!));
    ana.linhaIdExterno = "agent_alheio";
    mundo.conversas.set(CONVERSA_LIGAR, {
      id: CONVERSA_LIGAR,
      contatoId: "dddddddd-0000-4000-8000-0000000000aa",
      nome: "Maria Souza",
      numeros: ["5548988446890"],
      modo: "nina",
      ultimaDoLeadEm: null,
      destino: [],
    });
    const ligacoes = mundo.ligacoes.length;
    const r = await ligarPorTelefoneLogica(
      CTX,
      { conversaId: CONVERSA_LIGAR, numero: "+5548988446890" },
      portas,
    );
    expect(r).toMatchObject({ ok: false });
    expect(mundo.ligacoes).toHaveLength(ligacoes);
    expect(mundo.chamadas).not.toContain("iniciarSaida");
    expect(eleven.pedidos.filter((p) => p.url.includes("outbound-call"))).toEqual([]);
  });

  it("P2-31: o diagnóstico não conta o id alheio na coluna de quem atende (o recurso existe na conta): o agente que atende não está no telefone", async () => {
    const { eleven, portas, ana } = await linhaAtiva();
    const proprio = ana.linhaIdExterno!;
    eleven.estado.agentes.set("agent_alheio", structuredClone(eleven.estado.agentes.get(proprio)!));
    // o número também aponta para ele: sem o filtro, tudo pareceria em dia
    for (const n of eleven.estado.numeros.values()) n.agent_id = "agent_alheio";
    ana.linhaIdExterno = "agent_alheio";
    const r = await conferirLinhaLogica(CTX, portas);
    if (!r.ok || !("itens" in r)) throw new Error(JSON.stringify(r));
    expect(r.itens.find((i) => i.id === "gemeos")).toMatchObject({ estado: "erro" });
  });
});

describe("P3-47: o Tentar de novo da linha ativa procura a intenção pela marca", () => {
  /** A linha ativa com o receptivo confirmado e a criação do gêmeo opcional de Bia incerta. */
  async function comIntencaoDeBia(aplicar: boolean) {
    const c = await linhaAtiva(["Bia"]);
    const bia = c.outros[0]!;
    bia.linhaIdExterno = null;
    c.eleven.falhar("POST", "/agents/create", "rede", { aplicar });
    await sincronizarGemeos({ portas: c.portas, agenteIds: [bia.id] });
    const intencao = c.mundo.linha!.parametros.criando!;
    expect(intencao).toMatchObject({ tipo: "agente" });
    expect(c.mundo.linha!.parametros.atendePendente).toBe(false);
    avancar(c.mundo, VEZ_MS + 1);
    return { ...c, bia, intencao };
  }

  it("inconclusiva, depois achada pela marca: o clique busca, apaga o gêmeo achado (AJ1), e a linha e o receptivo seguem ativos", async () => {
    const { mundo, eleven, portas, ana, intencao } = await comIntencaoDeBia(true);
    const perdido = idPelaMarca(eleven, intencao.marca)!;
    // 1º clique: a lista falha, a intenção fica
    eleven.falhar("GET", LISTA_AGENTES, { status: 500 });
    const buscas = () => eleven.pedidosDe("GET", LISTA_AGENTES).length;
    const antes = buscas();
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas))!.situacao).toBe("ativa");
    expect(buscas()).toBe(antes + 1);
    expect(mundo.linha!.parametros.criando).toEqual(intencao);
    // 2º clique: a lista inteira acha a marca; o gêmeo não é adotado, sai, e a intenção também
    avancar(mundo, VEZ_MS + 1);
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas))!.situacao).toBe("ativa");
    expect(eleven.estado.agentes.has(perdido)).toBe(false);
    expect(mundo.linha!.parametros.criando).toBeUndefined();
    expect(mundo.agentes.find((a) => a.atende)?.id).toBe(ana.id);
    const numero = [...eleven.estado.numeros.values()][0]!;
    expect(JSON.stringify(numero)).toContain(ana.linhaIdExterno!);
  });

  it("ausência definitiva, com o agente original apagado: o clique busca e retira a intenção; a linha segue ativa", async () => {
    const { mundo, eleven, portas, bia, intencao } = await comIntencaoDeBia(false);
    mundo.agentes.splice(mundo.agentes.indexOf(bia), 1);
    avancar(mundo, AUSENCIA_DEFINITIVA_MS + 30_000);
    const antes = eleven.pedidosDe("GET", LISTA_AGENTES).length;
    expect(Date.parse(intencao.ate) + AUSENCIA_DEFINITIVA_MS).toBeLessThan(mundo.agoraMs);
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas))!.situacao).toBe("ativa");
    expect(eleven.pedidosDe("GET", LISTA_AGENTES).length).toBeGreaterThan(antes);
    expect(mundo.linha!.parametros.criando).toBeUndefined();
    expect(mundo.linha!.situacao).toBe("ativa");
  });
});

describe("P2-27: o fim absoluto até a última escrita", () => {
  /** O pedido de criar a ferramenta nina_nao_ligar (a última criação antes da importação). */
  const ehNaoLigar = (p: Pedido) => JSON.stringify(p.corpo).includes("nina_nao_ligar");

  /** A linha ativa com a pendência ligada e os recursos certos (nenhum PATCH precisa sair). */
  async function comPendencia() {
    const c = await linhaAtiva();
    c.mundo.linha!.parametros.atendePendente = true;
    return c;
  }

  /** O gancho na 2ª listarAgentes de uma reconciliação (a releitura do passo 5). */
  function naReleitura(m: Mundo, f: () => void) {
    m.ganchos["listarAgentes"] = () => {
      m.ganchos["listarAgentes"] = f;
    };
  }

  it("o relógio vence na última releitura, sem PATCH a fazer: sem_tempo, e atendePendente fica (com 60 s, o estado dos canais ainda grava; com 61 s, nada)", async () => {
    const { reconciliarAtende } = await import("../telefone/atende.server");
    for (const passo of [60_000, 61_000]) {
      const { mundo, eleven, portas } = await comPendencia();
      const desde = eleven.pedidos.length;
      let foto = "";
      naReleitura(mundo, () => {
        avancar(mundo, passo);
        foto = JSON.stringify(mundo.linha);
      });
      const r = await reconciliarAtende(portas, { chave: "chave", restaMs: 50_000 });
      expect(foto).not.toBe("");
      expect(r).toMatchObject({ ok: false, motivo: "sem_tempo" });
      expect(mundo.linha!.parametros.atendePendente).toBe(true);
      expect(mundo.linha!.situacao).toBe("ativa");
      // nenhum pedido que muda a conta
      expect(eleven.pedidos.slice(desde).filter((p) => p.metodo !== "GET")).toEqual([]);
      if (passo === 61_000) expect(JSON.stringify(mundo.linha)).toBe(foto);
      else expect(mundo.linha!.parametros.reconciliando).toBeNull();
    }
  });

  it("o relógio vence na releitura do gravarCanais: nada é gravado depois dela", async () => {
    const { reconciliarAtende } = await import("../telefone/atende.server");
    const { mundo, eleven, portas } = await comPendencia();
    const desde = eleven.pedidos.length;
    let foto = "";
    naReleitura(mundo, () => {
      // passa do prazo de admitir (50 s), dentro do de registrar (60 s)
      avancar(mundo, 55_000);
      mundo.ganchos["lerLinhaPorId"] = () => {
        avancar(mundo, 10_000);
        foto = JSON.stringify(mundo.linha);
      };
    });
    const r = await reconciliarAtende(portas, { chave: "chave", restaMs: 50_000 });
    expect(foto).not.toBe("");
    expect(r).toMatchObject({ ok: false, motivo: "sem_tempo" });
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    expect(mundo.linha!.parametros.atendePendente).toBe(true);
    expect(eleven.pedidos.slice(desde).filter((p) => p.metodo !== "GET")).toEqual([]);
  });

  it("a falha da criação que volta depois do limite (recusa clara ou rede): nada é gravado nem desfeito, e a intenção fica", async () => {
    for (const resposta of [{ status: 401 }, "rede"] as const) {
      const { mundo, eleven, portas } = cenario();
      adicionarAgente(mundo, { atende: true, nome: "Ana" });
      const t0 = mundo.agoraMs;
      let foto = "";
      eleven.falhar("POST", "/v1/convai/tools", (p) => {
        if (!ehNaoLigar(p)) return null;
        mundo.agoraMs = t0 + PRAZO_ATIVACAO_MS + RESERVA_REGISTRO_MS + 1;
        foto = JSON.stringify(mundo.linha);
        return resposta;
      });
      const r = await ativarLinhaLogica(CTX, TWILIO, portas);
      expect(foto).not.toBe("");
      expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
      const i = eleven.pedidos.findIndex((p) => p.metodo === "POST" && ehNaoLigar(p));
      expect(eleven.pedidos.slice(i + 1)).toEqual([]);
      expect(JSON.stringify(mundo.linha)).toBe(foto);
      expect(mundo.linha!.situacao).toBe("ativando");
      expect(mundo.linha!.parametros.criando).toMatchObject({ tipo: "ferramenta_nao_ligar" });
      expect(eleven.contagem()).toMatchObject({ segredos: 1, webhooks: 1, ferramentas: 1 });
    }
  });

  it("a falha da importação que volta depois do limite (recusa clara ou incerta): o importando fica, e nada é gravado nem desfeito", async () => {
    for (const resposta of [{ status: 401 }, "rede"] as const) {
      const { mundo, eleven, portas } = cenario();
      adicionarAgente(mundo, { atende: true, nome: "Ana" });
      const t0 = mundo.agoraMs;
      let foto = "";
      eleven.falhar("POST", "/v1/convai/phone-numbers", () => {
        mundo.agoraMs = t0 + PRAZO_ATIVACAO_MS + RESERVA_REGISTRO_MS + 1;
        foto = JSON.stringify(mundo.linha);
        return resposta;
      });
      const r = await ativarLinhaLogica(CTX, TWILIO, portas);
      expect(foto).not.toBe("");
      expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
      const i = eleven.pedidos.findIndex(
        (p) => p.metodo === "POST" && p.url.includes("/v1/convai/phone-numbers"),
      );
      expect(eleven.pedidos.slice(i + 1)).toEqual([]);
      expect(JSON.stringify(mundo.linha)).toBe(foto);
      expect(mundo.linha!.parametros.importando).toBeTruthy();
      expect(mundo.linha!.parametros.pendencias).toEqual([]);
    }
  });

  it("o prazo acaba na releitura entre duas CAS do registro: a segunda não sai, e a intenção fica para a busca", async () => {
    const { mundo, eleven, portas } = cenario();
    const ana = adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const t0 = mundo.agoraMs;
    let foto = "";
    eleven.falhar("POST", "/v1/convai/tools", (p) => {
      if (!ehNaoLigar(p)) return null;
      // o POST lento volta dentro do limite do registro (fim + 10 s)
      mundo.agoraMs = t0 + PRAZO_ATIVACAO_MS + 5_000;
      // a 1ª CAS do registro perde para um Atender; a releitura passa do limite
      mundo.ganchos["gravarLinha"] = async () => {
        expect(await mundo.banco.atender(ana.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
        mundo.ganchos["lerLinhaPorId"] = () => {
          avancar(mundo, 10_000);
          foto = JSON.stringify(mundo.linha);
        };
      };
      return null;
    });
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(foto).not.toBe("");
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    const i = eleven.pedidos.findIndex((p) => p.metodo === "POST" && ehNaoLigar(p));
    expect(eleven.pedidos.slice(i + 1)).toEqual([]);
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    const criada = [...eleven.estado.ferramentas.keys()].find((id) =>
      JSON.stringify(eleven.estado.ferramentas.get(id)).includes("nina_nao_ligar"),
    )!;
    expect(criada).toBeTruthy();
    expect(mundo.linha!.parametros.criados.some((c) => c.id === criada)).toBe(false);
    expect(mundo.linha!.parametros.criando).toMatchObject({ tipo: "ferramenta_nao_ligar" });
  });

  it("o prazo acaba na releitura entre duas CAS do registro do gêmeo (sincronia com o prazo da ativação): nada gravado, nem a coluna nem o erro", async () => {
    const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia"]);
    const bia = outros[0]!;
    bia.linhaIdExterno = null;
    const limiteMs = mundo.agoraMs + 40_000;
    let foto = "";
    eleven.falhar("POST", "/agents/create", () => {
      mundo.agoraMs = limiteMs + 5_000;
      mundo.ganchos["gravarLinha"] = async () => {
        const ana = mundo.agentes.find((a) => a.atende)!;
        expect(await mundo.banco.atender(ana.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
        mundo.ganchos["lerLinhaPorId"] = () => {
          avancar(mundo, 10_000);
          foto = JSON.stringify([mundo.linha, mundo.agentes]);
        };
      };
      return null;
    });
    const desde = eleven.pedidos.length;
    await sincronizarGemeos({ portas, agenteIds: [bia.id], limiteMs });
    expect(foto).not.toBe("");
    expect(JSON.stringify([mundo.linha, mundo.agentes])).toBe(foto);
    // o POST é o último pedido
    expect(
      eleven.pedidos
        .slice(desde)
        .map((p) => p.metodo)
        .at(-1),
    ).toBe("POST");
    expect(eleven.pedidos.slice(desde).filter((p) => p.metodo !== "GET")).toHaveLength(1);
    expect(bia.linhaIdExterno).toBeNull();
    expect(bia.linhaErroSincronia ?? null).toBeNull();
    expect(mundo.linha!.parametros.criando).toMatchObject({ tipo: "agente" });
  });

  it("a guarda que recusa pelas versões depois do limite (a leitura lenta): nada é gravado nem desfeito", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const t0 = mundo.agoraMs;
    const edge = portas.edgePronta;
    let foto = "";
    let desde = -1;
    portas.edgePronta = async (o) => {
      if (o?.naHora && mundo.linha?.parametros.criando?.tipo === "webhook") {
        mundo.edgeNaHora = false;
        mundo.agoraMs = t0 + PRAZO_ATIVACAO_MS + RESERVA_REGISTRO_MS + 1;
        foto = JSON.stringify(mundo.linha);
        desde = eleven.pedidos.length;
      }
      return edge(o);
    };
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(foto).not.toBe("");
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    // nem o webhook, nem a busca, nem o DELETE do segredo
    expect(eleven.pedidos.slice(desde)).toEqual([]);
    expect(eleven.contagem()).toMatchObject({ segredos: 1, webhooks: 0 });
    expect(mundo.linha!.parametros.criando).toMatchObject({ tipo: "webhook" });
  });

  it("fimDaAtivacao: a função velha vista depois do limite (com a vez da reconciliação ainda valendo) não desfaz nada; a linha fica em ativando", async () => {
    const { mundo, eleven, portas } = cenario();
    const ana = adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const t0 = mundo.agoraMs;
    // a importação leva 60 s: a reconciliação começa (e toma a vez) aos 60 s
    eleven.falhar("POST", "/v1/convai/phone-numbers", () => {
      mundo.agoraMs = t0 + 60_000;
      return null;
    });
    const edge = portas.edgePronta;
    let foto = "";
    let desde = -1;
    portas.edgePronta = async (o) => {
      // a guarda do PATCH do número (o gêmeo de Ana já registrado): a leitura lenta das versões
      if (o?.naHora && ana.linhaIdExterno && desde < 0) {
        mundo.edgeNaHora = false;
        mundo.agoraMs = t0 + PRAZO_ATIVACAO_MS + RESERVA_REGISTRO_MS + 1;
        foto = JSON.stringify(mundo.linha);
        desde = eleven.pedidos.length;
      }
      return edge(o);
    };
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(foto).not.toBe("");
    // a vez da reconciliação ainda valia: só o limite segura o desfazer
    expect(Date.parse(JSON.parse(foto).parametros.reconciliando.ate)).toBeGreaterThan(
      mundo.agoraMs,
    );
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    expect(eleven.pedidos.slice(desde)).toEqual([]);
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    expect(mundo.linha!.situacao).toBe("ativando");
  });

  it("o desfazer chamado depois do limite (a lista de números que falha tarde): nada é gravado nem apagado", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const t0 = mundo.agoraMs;
    let foto = "";
    let desde = -1;
    eleven.falhar(
      "GET",
      "/v1/convai/phone-numbers",
      () => {
        if (!mundo.linha?.parametros.criados.some((c) => c.tipo === "ferramenta_nao_ligar")) {
          return null;
        }
        mundo.agoraMs = t0 + PRAZO_ATIVACAO_MS + RESERVA_REGISTRO_MS + 1;
        foto = JSON.stringify(mundo.linha);
        desde = eleven.pedidos.length;
        return { status: 500 };
      },
      { vezes: 1 },
    );
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(foto).not.toBe("");
    expect(r.ok).toBe(false);
    expect(eleven.pedidos.slice(desde)).toEqual([]);
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    expect(eleven.contagem()).toMatchObject({ segredos: 1, webhooks: 1, ferramentas: 2 });
  });

  it("a segunda tentativa da limpeza do desfazer, depois de um conflito: o DELETE extra não cabe e não sai; a gravação, só até o limite do registro", async () => {
    for (const depois of [PRAZO_ATIVACAO_MS - 8_000, PRAZO_ATIVACAO_MS + RESERVA_REGISTRO_MS + 1]) {
      const { mundo, eleven, portas } = cenario();
      adicionarAgente(mundo, { atende: true, nome: "Ana" });
      const t0 = mundo.agoraMs;
      // a recusa clara aos 50 s (a vez do desfazer, tomada então, iria até os 170 s): o desfazer
      // apaga o segredo, o webhook e a ferramenta da equipe
      eleven.falhar("POST", "/v1/convai/tools", (p) => {
        if (!ehNaoLigar(p)) return null;
        mundo.agoraMs = t0 + 50_000;
        return { status: 401 };
      });
      let foto = "";
      eleven.falhar("DELETE", "/v1/convai/secrets/", () => {
        // no fim da linha (apagarLinha), outro processo registrou um gêmeo nela
        mundo.ganchos["apagarLinha"] = () => {
          mundo.agoraMs = t0 + depois;
          const g = mundo.linha!.parametros;
          g.criados = [...g.criados, { tipo: "agente", id: "agent_tardio" }];
          g.atualizadaEm = new Date(Date.parse(g.atualizadaEm) + 1).toISOString();
          foto = JSON.stringify(mundo.linha);
        };
        return null;
      });
      expect((await ativarLinhaLogica(CTX, TWILIO, portas)).ok).toBe(false);
      expect(foto).not.toBe("");
      // a vez do desfazer ainda valia: só o prazo da ativação segura o DELETE e a gravação
      expect(Date.parse(JSON.parse(foto).parametros.reconciliando.ate)).toBeGreaterThan(
        mundo.agoraMs + 20_000,
      );
      expect(eleven.pedidosDe("DELETE", "agent_tardio")).toEqual([]);
      expect(mundo.linha!.parametros.criados.map((c) => c.id)).toContain("agent_tardio");
      if (depois > PRAZO_ATIVACAO_MS + RESERVA_REGISTRO_MS) {
        expect(JSON.stringify(mundo.linha)).toBe(foto);
      } else {
        expect(mundo.linha!.situacao).toBe("com_pendencias");
        expect(mundo.linha!.parametros.criados.map((c) => c.id)).toEqual(["agent_tardio"]);
      }
    }
  });
});

describe("P2-30: o fim absoluto também no preparo, nas compensações e nas escritas auxiliares", () => {
  const LIMITE = PRAZO_ATIVACAO_MS + RESERVA_REGISTRO_MS + 1;
  const ehNaoLigar = (p: Pedido) => JSON.stringify(p.corpo).includes("nina_nao_ligar");

  it("o preparo do gêmeo obrigatório passa do limite: nenhum POST, e a intenção não enviada fica (nada gravado)", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const t0 = mundo.agoraMs;
    let foto = "";
    mundo.ganchos["contexto"] = () => {
      mundo.agoraMs = t0 + LIMITE;
      foto = JSON.stringify(mundo.linha);
    };
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(foto).not.toBe("");
    expect(JSON.parse(foto).parametros.criando).toMatchObject({ tipo: "agente" });
    expect(r.ok).toBe(false);
    expect(eleven.pedidosDe("POST", "/agents/create")).toEqual([]);
    expect(JSON.stringify(mundo.linha)).toBe(foto);
  });

  it("metaNoFim: o fim absoluto da ativação vence na leitura do canal da Meta, depois do desfazer: nenhum PATCH do tronco", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana", idExterno: "agent_a" });
    // o tronco da Meta ativo e divergente (em outro agente)
    mundo.meta = { conexaoId: "cx_1", troncoId: "phnum_meta", agenteNoTronco: "agent_x" };
    eleven.estado.numeros.set("phnum_meta", {
      phone_number_id: "phnum_meta",
      phone_number: "+5511999990000",
      label: null,
      provider: "sip_trunk",
      agent_id: "agent_x",
    });
    const t0 = mundo.agoraMs;
    // a recusa clara do segredo: o desfazer apaga a linha e chama o metaNoFim
    eleven.falhar("POST", "/v1/convai/secrets", { status: 401 });
    let desde = -1;
    mundo.ganchos["apagarLinha"] = () => {
      mundo.ganchos["canalMeta"] = () => {
        mundo.agoraMs = t0 + LIMITE;
        desde = eleven.pedidos.length;
      };
    };
    expect((await ativarLinhaLogica(CTX, TWILIO, portas)).ok).toBe(false);
    expect(mundo.linha).toBeNull();
    expect(desde).toBeGreaterThan(-1);
    expect(eleven.pedidos.slice(desde)).toEqual([]);
    expect(eleven.estado.numeros.get("phnum_meta")!.agent_id).toBe("agent_x");
    expect(mundo.meta.agenteNoTronco).toBe("agent_x");
  });

  it("metaNoFim: o GET do tronco divergente consome o fim absoluto: o PATCH não começa", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana", idExterno: "agent_a" });
    mundo.meta = { conexaoId: "cx_1", troncoId: "phnum_meta", agenteNoTronco: "agent_x" };
    eleven.estado.numeros.set("phnum_meta", {
      phone_number_id: "phnum_meta",
      phone_number: "+5511999990000",
      label: null,
      provider: "sip_trunk",
      agent_id: "agent_x",
    });
    const t0 = mundo.agoraMs;
    eleven.falhar("POST", "/v1/convai/secrets", { status: 401 });
    let leu = false;
    eleven.falhar("GET", "/v1/convai/phone-numbers/phnum_meta", () => {
      // dentro do fim da ativação, mas sem lugar para o PATCH antes dele
      leu = true;
      mundo.agoraMs = t0 + 80_000;
      return null;
    });
    expect((await ativarLinhaLogica(CTX, TWILIO, portas)).ok).toBe(false);
    expect(mundo.linha).toBeNull();
    expect(leu).toBe(true);
    expect(eleven.pedidosDe("PATCH", "phnum_meta")).toEqual([]);
    expect(eleven.estado.numeros.get("phnum_meta")!.agent_id).toBe("agent_x");
  });

  it("metaNoFim: o tronco já no agente, e o GET que o confirma volta depois do limite do registro: o espelho não é gravado", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana", idExterno: "agent_a" });
    // o tronco da Meta já aponta para o agente, e o espelho está velho: só o GET confirma
    mundo.meta = { conexaoId: "cx_1", troncoId: "phnum_meta", agenteNoTronco: "agent_velho" };
    eleven.estado.numeros.set("phnum_meta", {
      phone_number_id: "phnum_meta",
      phone_number: "+5511999990000",
      label: null,
      provider: "sip_trunk",
      agent_id: "agent_a",
    });
    const t0 = mundo.agoraMs;
    eleven.falhar("POST", "/v1/convai/secrets", { status: 401 });
    let leu = false;
    eleven.falhar("GET", "/v1/convai/phone-numbers/phnum_meta", () => {
      leu = true;
      mundo.agoraMs = t0 + LIMITE;
      return null;
    });
    expect((await ativarLinhaLogica(CTX, TWILIO, portas)).ok).toBe(false);
    expect(mundo.linha).toBeNull();
    expect(leu).toBe(true);
    expect(mundo.chamadas).not.toContain("espelharMeta");
    expect(mundo.meta.agenteNoTronco).toBe("agent_velho");
  });

  it("a renovação da posse antes do reenvio, depois do fim de admitir: nada mais é gravado nem pedido (sem PATCH do reenvio, sem desfazer)", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const t0 = mundo.agoraMs;
    let ch = -1;
    let desde = -1;
    eleven.falhar("POST", "/v1/workspace/webhooks", () => {
      // o webhook volta depois do fim de admitir, ainda dentro do registro
      mundo.agoraMs = t0 + PRAZO_ATIVACAO_MS + 1;
      ch = mundo.chamadas.length;
      desde = eleven.pedidos.length;
      return null;
    });
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(ch).toBeGreaterThan(-1);
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    // só o registro do webhook
    expect(mundo.chamadas.slice(ch).filter((x) => x === "gravarLinha")).toHaveLength(1);
    expect(mundo.linha!.parametros.eleven.webhookId).toBeTruthy();
    expect(eleven.pedidos.slice(desde)).toEqual([]);
  });

  it("fimDaAtivacao: o limite vence entre a releitura e a CAS da falha: nada é gravado", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const t0 = mundo.agoraMs;
    // o PATCH do número sem resposta clara: a reconciliação não confirma (incerto)
    eleven.falhar("PATCH", "/v1/convai/phone-numbers/", { status: 500 });
    let foto = "";
    const gancho = () => {
      // a releitura do fimDaAtivacao: o estado dos canais já gravado pela reconciliação
      if (mundo.linha?.parametros.canais?.telefone?.estado === "erro" && !foto) {
        mundo.agoraMs = t0 + LIMITE;
        foto = JSON.stringify(mundo.linha);
      } else mundo.ganchos["lerLinhaPorId"] = gancho;
    };
    mundo.ganchos["lerLinhaPorId"] = gancho;
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(foto).not.toBe("");
    // P2-37: a linha lida já passou dos 2 minutos sem progresso (o abandono): sem a espera
    // confirmada, a orientação de atualizar
    expect(r).toMatchObject({ ok: false, erro: "resultado_incerto" });
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    expect(mundo.linha!.situacao).toBe("ativando");
  });

  it("finalizarLimpeza do desfazer: o limite vence no zerarGemeos (com a vez ainda valendo): a linha não é apagada nem gravada", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const t0 = mundo.agoraMs;
    // a recusa clara aos 50 s (a vez do desfazer, tomada então, vai até os 170 s): o desfazer apaga
    // o segredo, o webhook e a ferramenta da equipe
    eleven.falhar("POST", "/v1/convai/tools", (p) => {
      if (!ehNaoLigar(p)) return null;
      mundo.agoraMs = t0 + 50_000;
      return { status: 401 };
    });
    let foto = "";
    eleven.falhar("DELETE", "/v1/convai/secrets/", () => {
      // no fim da linha (apagarLinha), outro processo registrou um gêmeo nela: a segunda volta da
      // limpeza o apaga e zera a coluna dele, e o zerar leva o tempo até depois do limite
      mundo.ganchos["apagarLinha"] = () => {
        const g = mundo.linha!.parametros;
        g.criados = [...g.criados, { tipo: "agente", id: "agent_tardio" }];
        g.atualizadaEm = new Date(Date.parse(g.atualizadaEm) + 1).toISOString();
        mundo.ganchos["zerarGemeos"] = () => {
          mundo.agoraMs = t0 + LIMITE;
          foto = JSON.stringify(mundo.linha);
        };
      };
      return null;
    });
    const rr = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(rr.ok).toBe(false);
    expect(foto).not.toBe("");
    expect(eleven.pedidosDe("DELETE", "agent_tardio")).toHaveLength(1);
    // a vez do desfazer ainda valia: só o limite segura
    expect(Date.parse(JSON.parse(foto).parametros.reconciliando.ate)).toBeGreaterThan(
      mundo.agoraMs,
    );
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    const depois = mundo.chamadas.slice(mundo.chamadas.lastIndexOf("zerarGemeos") + 1);
    expect(depois).not.toContain("apagarLinha");
    expect(depois).not.toContain("gravarLinha");
  });

  it("a busca em que a primeira página consome o prazo: a segunda não sai, a intenção fica e nada é criado", async () => {
    const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia"]);
    const bia = outros[0]!;
    bia.linhaIdExterno = null;
    eleven.falhar("POST", "/agents/create", "rede", { aplicar: true });
    await sincronizarGemeos({ portas, agenteIds: [bia.id] });
    const c = mundo.linha!.parametros.criando!;
    avancar(mundo, 200_000);
    const limiteMs = mundo.agoraMs + 60_000;
    eleven.falhar("GET", LISTA_AGENTES, () => {
      mundo.agoraMs = limiteMs + 1;
      return { status: 200, corpo: { agents: [], has_more: true, next_cursor: "c2" } };
    });
    const posts = eleven.pedidosDe("POST", "/agents/create").length;
    await sincronizarGemeos({ portas, agenteIds: [bia.id], limiteMs });
    expect(eleven.pedidosDe("GET", LISTA_AGENTES)).toHaveLength(1);
    expect(eleven.pedidosDe("GET", "cursor=c2")).toEqual([]);
    expect(mundo.linha!.parametros.criando).toEqual(c);
    expect(eleven.pedidosDe("POST", "/agents/create")).toHaveLength(posts);
  });

  it("o espelho da Meta confirmado só pelo GET: o prazo do registro vence no GET, e o espelho não é gravado", async () => {
    const { reconciliarAtende } = await import("../telefone/atende.server");
    const c = cenario();
    const { mundo, eleven, portas } = c;
    adicionarAgente(mundo, { atende: true, nome: "Ana", idExterno: "agent_a" });
    mundo.meta = { conexaoId: "cx_1", troncoId: "phnum_meta", agenteNoTronco: "agent_a" };
    eleven.estado.numeros.set("phnum_meta", {
      phone_number_id: "phnum_meta",
      phone_number: "+5511999990000",
      label: null,
      provider: "sip_trunk",
      agent_id: "agent_a",
    });
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas))!.situacao).toBe("ativa");
    // o espelho desatualizado, e a pendência ligada: o tronco já está no agente (só o GET confirma)
    mundo.meta.agenteNoTronco = "agent_velho";
    mundo.linha!.parametros.atendePendente = true;
    const desde = eleven.pedidos.length;
    eleven.falhar("GET", "/v1/convai/phone-numbers/phnum_meta", () => {
      avancar(mundo, 61_000);
      return null;
    });
    const espelhos = mundo.chamadas.filter((x) => x === "espelharMeta").length;
    const r = await reconciliarAtende(portas, { chave: "chave", restaMs: 50_000 });
    expect(r.ok).toBe(false);
    expect(mundo.chamadas.filter((x) => x === "espelharMeta")).toHaveLength(espelhos);
    expect(mundo.meta.agenteNoTronco).toBe("agent_velho");
    expect(eleven.pedidos.slice(desde).filter((p) => p.metodo !== "GET")).toEqual([]);
    expect(mundo.linha!.parametros.atendePendente).toBe(true);
  });

  for (const quando of ["preparo", "resposta", "leitura"] as const) {
    const titulo = {
      preparo: "no preparo: o PATCH não sai",
      resposta: "na resposta do PATCH: nada é registrado",
      leitura:
        "na leitura do deixarAtras (o PATCH recusado pelo prazo de admitir): nenhum gêmeo fica atrás",
    }[quando];
    it(`o PATCH da sincronia com o prazo da ativação, o registro vence ${titulo}, e nenhuma escrita depois`, async () => {
      const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia", "Caio"]);
      const bia = outros[0]!;
      const caio = outros[1]!;
      bia.linhaVersaoConfig = 0;
      expect(caio.linhaVersaoConfig).toBeGreaterThan(0);
      const limiteMs = mundo.agoraMs + 60_000;
      let foto = "";
      const vencer = () => {
        mundo.agoraMs = limiteMs + RESERVA_REGISTRO_MS + 1;
        foto = JSON.stringify([mundo.linha, mundo.agentes]);
      };
      if (quando === "preparo") mundo.ganchos["contexto"] = vencer;
      else if (quando === "resposta") {
        eleven.falhar("PATCH", `/agents/${bia.linhaIdExterno}`, () => {
          vencer();
          return null;
        });
      } else {
        // o preparo passa do prazo de admitir (o PATCH não sai, e a sincronia para); a leitura do
        // deixarAtras passa do registro
        mundo.ganchos["contexto"] = () => {
          mundo.agoraMs = limiteMs + 1;
          mundo.ganchos["listarGemeos"] = vencer;
        };
      }
      const desde = eleven.pedidos.length;
      await sincronizarGemeos({ portas, agenteIds: [bia.id, caio.id], limiteMs });
      expect(foto).not.toBe("");
      const patches = eleven.pedidos.slice(desde).filter((p) => p.metodo === "PATCH");
      expect(patches).toHaveLength(quando === "resposta" ? 1 : 0);
      expect(JSON.stringify([mundo.linha, mundo.agentes])).toBe(foto);
    });
  }

  it("a tomada da vez da sincronia, com a leitura da linha depois do prazo de admitir: a vez não é gravada, e nada sai", async () => {
    const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia"]);
    const bia = outros[0]!;
    bia.linhaVersaoConfig = 0;
    const limiteMs = mundo.agoraMs + 60_000;
    let foto = "";
    mundo.ganchos["lerLinha"] = () => {
      mundo.agoraMs = limiteMs + 1;
      foto = JSON.stringify([mundo.linha, mundo.agentes]);
    };
    const desde = eleven.pedidos.length;
    const r = await sincronizarGemeos({ portas, agenteIds: [bia.id], limiteMs });
    expect(foto).not.toBe("");
    expect(r).toMatchObject({ adiados: 1 });
    expect(eleven.pedidos.slice(desde)).toEqual([]);
    expect(JSON.stringify([mundo.linha, mundo.agentes])).toBe(foto);
  });

  it("a tomada da vez da reconciliação do atende, com a leitura da linha que consome o prazo de quem chama: a vez não é gravada, e nada sai", async () => {
    const { reconciliarAtende } = await import("../telefone/atende.server");
    const { mundo, eleven, portas } = await linhaAtiva();
    mundo.linha!.parametros.atendePendente = true;
    let foto = "";
    mundo.ganchos["lerLinha"] = () => {
      // sem lugar para o primeiro PATCH (com a folga) no que resta
      avancar(mundo, 20_000);
      foto = JSON.stringify(mundo.linha);
    };
    const desde = eleven.pedidos.length;
    const r = await reconciliarAtende(portas, { chave: "chave", restaMs: 50_000 });
    expect(foto).not.toBe("");
    expect(r).toMatchObject({ ok: false, motivo: "sem_tempo" });
    expect(eleven.pedidos.slice(desde)).toEqual([]);
    expect(JSON.stringify(mundo.linha)).toBe(foto);
  });

  it("a intenção do gêmeo, com a leitura dela depois do prazo de admitir: a intenção não é gravada, e nada é criado", async () => {
    const { mundo, eleven, portas, outros } = await linhaAtiva(["Bia"]);
    const bia = outros[0]!;
    bia.linhaIdExterno = null;
    const limiteMs = mundo.agoraMs + 60_000;
    // as leituras da linha na criação: a da volta, a da reconferência, a da busca e a da intenção
    let leituras = 0;
    let foto = "";
    const contar = () => {
      leituras += 1;
      if (leituras === 4) {
        mundo.agoraMs = limiteMs + 1;
        foto = JSON.stringify(mundo.linha);
      } else mundo.ganchos["lerLinhaPorId"] = contar;
    };
    mundo.ganchos["lerLinhaPorId"] = contar;
    const posts = eleven.pedidosDe("POST", "/agents/create").length;
    await sincronizarGemeos({ portas, agenteIds: [bia.id], limiteMs });
    expect(foto).not.toBe("");
    expect(JSON.parse(foto).parametros.criando).toBeUndefined();
    expect(mundo.linha!.parametros.criando).toBeUndefined();
    expect(mundo.chamadas.slice(mundo.chamadas.lastIndexOf("lerLinhaPorId"))).not.toContain(
      "gravarLinha",
    );
    expect(eleven.pedidosDe("POST", "/agents/create")).toHaveLength(posts);
  });

  it("a baixa da vez da sincronia: a leitura dela passa do registro, e a vez não é gravada (vence sozinha)", async () => {
    const { mundo, portas, outros } = await linhaAtiva(["Bia"]);
    const bia = outros[0]!;
    bia.linhaVersaoConfig = 0;
    const limiteMs = mundo.agoraMs + 60_000;
    let foto = "";
    // o PATCH da Bia sai e é registrado (as colunas e, na 6ª revisão do PR #78, a confirmação na
    // linha); a releitura da baixa da vez passa do registro
    mundo.ganchos["gravarGemeo"] = () => {
      mundo.ganchos["gravarLinha"] = () => {
        mundo.ganchos["lerLinhaPorId"] = () => {
          mundo.agoraMs = limiteMs + RESERVA_REGISTRO_MS + 1;
          foto = JSON.stringify(mundo.linha);
        };
      };
    };
    const r = await sincronizarGemeos({ portas, agenteIds: [bia.id], limiteMs });
    expect(r).toMatchObject({ atualizados: 1 });
    expect(foto).not.toBe("");
    expect(JSON.parse(foto).parametros.reconciliando).toBeTruthy();
    expect(JSON.stringify(mundo.linha)).toBe(foto);
  });

  it("AG1: a marca do gêmeo de quem atende, com a leitura dela depois do prazo de admitir: a marca não é gravada, e nada é criado", async () => {
    const { mundo, eleven, portas, ana } = await linhaAtiva();
    ana.linhaIdExterno = null;
    const limiteMs = mundo.agoraMs + 60_000;
    // a leitura da marca (a primeira da linha depois da sincronia começar) passa do prazo de admitir
    mundo.ganchos["listarGemeos"] = () => {
      mundo.ganchos["lerLinha"] = () => {
        mundo.agoraMs = limiteMs + 1;
      };
    };
    const posts = eleven.pedidosDe("POST", "/agents/create").length;
    expect(mundo.linha!.parametros.atendePendente).toBe(false);
    await sincronizarGemeos({ portas, agenteIds: [ana.id], limiteMs });
    expect(mundo.agoraMs).toBe(limiteMs + 1);
    expect(mundo.linha!.parametros.atendePendente).toBe(false);
    expect(mundo.linha!.parametros.mutacoesEmCurso ?? {}).toEqual({});
    expect(eleven.pedidosDe("POST", "/agents/create")).toHaveLength(posts);
  });

  it("AG1: o fim da marca depois do registro não é gravado (a entrada vence sozinha), nem o resto", async () => {
    const { mundo, eleven, portas, ana } = await linhaAtiva();
    ana.linhaIdExterno = null;
    const limiteMs = mundo.agoraMs + 60_000;
    let foto = "";
    eleven.falhar("POST", "/agents/create", () => {
      mundo.agoraMs = limiteMs + RESERVA_REGISTRO_MS + 1;
      foto = JSON.stringify(mundo.linha);
      return null;
    });
    await sincronizarGemeos({ portas, agenteIds: [ana.id], limiteMs });
    expect(foto).not.toBe("");
    const entradas = Object.values(JSON.parse(foto).parametros.mutacoesEmCurso ?? {});
    expect(entradas).toEqual([expect.objectContaining({ recurso: "gemeos" })]);
    expect(JSON.stringify(mundo.linha)).toBe(foto);
  });

  for (const depois of ["reenvio", "ferramenta", "lista"] as const) {
    const oQue = {
      reenvio: "com o reenvio",
      ferramenta: "com a última ferramenta",
      lista: "com a lista de números da importação",
    }[depois];
    it(`a admissão do passo seguinte, ${oQue} de volta depois do fim de admitir: o registro do que voltou entra, e a intenção nova não`, async () => {
      const { mundo, eleven, portas } = cenario();
      adicionarAgente(mundo, { atende: true, nome: "Ana" });
      const t0 = mundo.agoraMs;
      let ch = -1;
      let desde = -1;
      const tarde = () => {
        mundo.agoraMs = t0 + PRAZO_ATIVACAO_MS + 1;
        ch = mundo.chamadas.length;
        desde = eleven.pedidos.length;
        return null;
      };
      if (depois === "reenvio") eleven.falhar("PATCH", "/v1/workspace/webhooks/", tarde);
      else if (depois === "ferramenta") {
        eleven.falhar("POST", "/v1/convai/tools", (p) => (ehNaoLigar(p) ? tarde() : null));
      } else {
        // a segunda lista (a da importação; a primeira é a conferência do começo)
        let listas = 0;
        eleven.falhar(
          "GET",
          "/v1/convai/phone-numbers",
          (p) => (p.url.endsWith("/phone-numbers") && ++listas === 2 ? tarde() : null),
          { vezes: 10 },
        );
      }
      const r = await ativarLinhaLogica(CTX, TWILIO, portas);
      expect(ch).toBeGreaterThan(-1);
      expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
      // só o registro do que voltou (a lista não registra nada)
      expect(mundo.chamadas.slice(ch).filter((x) => x === "gravarLinha")).toHaveLength(
        depois === "lista" ? 0 : 1,
      );
      expect(mundo.linha!.parametros.criando).toBeUndefined();
      expect(mundo.linha!.parametros.importando).toBeNull();
      if (depois === "reenvio") expect(mundo.linha!.parametros.reenvio).toBe("ligado");
      else expect(mundo.linha!.parametros.eleven.ferramentaNaoLigarId).toBeTruthy();
      expect(mundo.linha!.situacao).toBe("ativando");
      expect(eleven.pedidos.slice(desde)).toEqual([]);
    });
  }

  it("o reenvio que volta depois do limite: nada é gravado nem desfeito", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const t0 = mundo.agoraMs;
    let foto = "";
    let desde = -1;
    eleven.falhar("PATCH", "/v1/workspace/webhooks/", () => {
      mundo.agoraMs = t0 + LIMITE;
      foto = JSON.stringify(mundo.linha);
      desde = eleven.pedidos.length;
      return null;
    });
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(foto).not.toBe("");
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    expect(eleven.pedidos.slice(desde)).toEqual([]);
  });

  it("a retomada da importação em que a lista de números demora até o fim: o importando fica, e nada é gravado", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    eleven.falhar("POST", "/convai/phone-numbers", "rede", { aplicar: true });
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas))!.situacao).toBe("com_pendencias");
    avancar(mundo, 3 * 60_000);
    const t1 = mundo.agoraMs;
    let foto = "";
    eleven.falhar("GET", "/v1/convai/phone-numbers", (p) => {
      if (p.url.split("?")[0]!.endsWith("/phone-numbers/")) return null;
      mundo.agoraMs = t1 + PRAZO_ATIVACAO_MS - 5_000;
      foto = JSON.stringify(mundo.linha);
      return null;
    });
    const r = await tentarDeNovoLinhaLogica(CTX, portas);
    expect(foto).not.toBe("");
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    expect(mundo.linha!.parametros.importando).toBeTruthy();
  });
});

describe("P2-32 e P2-33: a admissão do Ativar e do Tentar de novo dentro do prazo do clique", () => {
  const LIMITE = PRAZO_ATIVACAO_MS + RESERVA_REGISTRO_MS + 1;

  /** A ativação parada no PATCH do número (com_pendencias com só o atende), com a vez já vencida. */
  async function presaNoAtende() {
    const c = cenario();
    adicionarAgente(c.mundo, { atende: true, nome: "Ana" });
    c.eleven.falhar("PATCH", "/v1/convai/phone-numbers/", "rede");
    const e = ok(await ativarLinhaLogica(CTX, TWILIO, c.portas))!;
    expect(e.situacao).toBe("com_pendencias");
    expect(e.pendencias).toEqual(["atende"]);
    avancar(c.mundo, VEZ_MS + 1);
    return c;
  }

  for (const vence of ["versoes", "conflito"] as const) {
    it(`P2-32: o Tentar de novo com o prazo vencido ${vence === "versoes" ? "na leitura das versões" : "na releitura de um conflito da CAS"}: a linha fica em com_pendencias (atende e carimbo), nada sai, e o clique seguinte retoma na hora`, async () => {
      const { mundo, eleven, portas } = await presaNoAtende();
      const t1 = mundo.agoraMs;
      const edge = portas.edgePronta;
      let feito = false;
      let foto = JSON.stringify(mundo.linha);
      portas.edgePronta = async (o) => {
        if (o?.naHora && !feito) {
          feito = true;
          if (vence === "versoes") mundo.agoraMs = t1 + LIMITE;
          else {
            // outra gravação no meio (só o carimbo, como a do Atender): a CAS perde, e a releitura
            // (a mesma ativação) leva o prazo
            const g = mundo.linha!.parametros;
            g.atualizadaEm = new Date(Date.parse(g.atualizadaEm) + 1).toISOString();
            mundo.ganchos["lerLinhaPorId"] = () => {
              mundo.agoraMs = t1 + LIMITE;
              foto = JSON.stringify(mundo.linha);
            };
          }
        }
        return edge(o);
      };
      const desde = eleven.pedidos.length;
      const r = await tentarDeNovoLinhaLogica(CTX, portas);
      expect(r).toMatchObject({
        ok: false,
        erro: "tempo_esgotado",
        mensagem: expect.stringContaining("nada mudou"),
      });
      expect(JSON.stringify(mundo.linha)).toBe(foto);
      expect(mundo.linha!.situacao).toBe("com_pendencias");
      expect(mundo.linha!.parametros.pendencias).toEqual(["atende"]);
      if (vence === "conflito") expect(mundo.chamadas).toContain("lerLinhaPorId");
      expect(eleven.pedidos.slice(desde)).toEqual([]);
      // o clique seguinte, na hora: retoma o fim e ativa
      expect(ok(await tentarDeNovoLinhaLogica(CTX, portas))!.situacao).toBe("ativa");
    });
  }

  for (const atraso of ["leituras", "acesso", "lista"] as const) {
    it(`P2-33: o Ativar com o prazo vencido ${{ leituras: "nas leituras dos requisitos", acesso: "na conferência de acesso", lista: "na lista de números" }[atraso]}: nenhum pedido depois, nenhum agente novo e nenhuma linha`, async () => {
      // uma conta sem agentes: o Ativar criaria a Nina padrão para atender
      const { mundo, eleven, portas } = cenario();
      const t0 = mundo.agoraMs;
      let desde = -1;
      const tarde = () => {
        mundo.agoraMs = t0 + LIMITE;
        desde = eleven.pedidos.length;
      };
      if (atraso === "leituras") mundo.ganchos["chaveDaVoz"] = tarde;
      else {
        let uma = false;
        eleven.falhar(
          "GET",
          atraso === "acesso" ? "/v1/convai/agents?page_size=1" : "/v1/convai/phone-numbers",
          (p) => {
            if (uma || (atraso === "acesso" && !p.url.endsWith("page_size=1"))) return null;
            uma = true;
            tarde();
            return null;
          },
          { vezes: 10 },
        );
      }
      const r = await ativarLinhaLogica(CTX, TWILIO, portas);
      expect(desde).toBeGreaterThan(-1);
      expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
      expect(eleven.pedidos.slice(desde)).toEqual([]);
      expect(eleven.pedidosDe("GET", "/v1/convai/phone-numbers")).toHaveLength(
        atraso === "lista" ? 1 : 0,
      );
      expect(mundo.agentes).toEqual([]);
      expect(mundo.chamadas).not.toContain("garantirAgenteQueAtende");
      expect(mundo.linha).toBeNull();
    });
  }

  it("P2-33: o Tentar de novo com importando e as versões que levam o prazo: a lista não sai, o importando fica, o Desativar responde como antes, e o clique seguinte retoma", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    // a importação aceita, e a resposta perdida
    eleven.falhar("POST", "/convai/phone-numbers", "rede", { aplicar: true });
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas))!.situacao).toBe("com_pendencias");
    expect(mundo.linha!.parametros.importando).toBeTruthy();
    avancar(mundo, 3 * 60_000);
    const t1 = mundo.agoraMs;
    const edge = portas.edgePronta;
    let feito = false;
    portas.edgePronta = async (o) => {
      if (o?.naHora && !feito) {
        feito = true;
        mundo.agoraMs = t1 + PRAZO_ATIVACAO_MS;
      }
      return edge(o);
    };
    const foto = JSON.stringify(mundo.linha);
    // o Desativar de antes (não muda a linha com a importação sem desfecho)
    const desativarAntes = await desativarLinhaLogica(CTX, portas);
    expect(desativarAntes.ok).toBe(false);
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    const desde = eleven.pedidos.length;
    const r = await tentarDeNovoLinhaLogica(CTX, portas);
    expect(feito).toBe(true);
    expect(r).toMatchObject({
      ok: false,
      erro: "tempo_esgotado",
      mensagem: expect.stringContaining("nada mudou"),
    });
    expect(eleven.pedidos.slice(desde)).toEqual([]);
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    expect(mundo.linha!.parametros.importando).toBeTruthy();
    // o Desativar responde como antes, sem mudar a linha
    expect(await desativarLinhaLogica(CTX, portas)).toEqual(desativarAntes);
    expect(JSON.stringify(mundo.linha)).toBe(foto);
    // o clique seguinte, na hora: acha o número pelo rótulo e segue
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas))!.situacao).toBe("ativa");
  });
});

describe("P2-34: as provas próprias da renovação AG1 e da reconferência do Ligar", () => {
  it("a renovação da marca AG1 perto de vencer, com a leitura depois do prazo: a entrada fica como estava (não renova)", async () => {
    const { mundo, eleven, portas, ana } = await linhaAtiva();
    ana.linhaIdExterno = null;
    const limiteMs = mundo.agoraMs + 60_000;
    let entrada = "";
    let opId = "";
    // as leituras da linha pelo lerLinha depois do começo da volta: a da marca e a da renovação
    mundo.ganchos["listarGemeos"] = () => {
      mundo.ganchos["lerLinha"] = () => {
        mundo.ganchos["lerLinha"] = () => {
          // a renovação: a entrada desta operação perto de vencer, e o relógio depois do prazo
          const m = mundo.linha!.parametros.mutacoesEmCurso!;
          opId = Object.keys(m)[0]!;
          m[opId] = { ...m[opId]!, venceEm: new Date(mundo.agoraMs + 1_000).toISOString() };
          mundo.agoraMs = limiteMs + RESERVA_REGISTRO_MS + 1;
          entrada = JSON.stringify(m[opId]);
        };
      };
    };
    const posts = eleven.pedidosDe("POST", "/agents/create").length;
    await sincronizarGemeos({ portas, agenteIds: [ana.id], limiteMs });
    expect(entrada).not.toBe("");
    expect(JSON.stringify(mundo.linha!.parametros.mutacoesEmCurso![opId])).toBe(entrada);
    expect(eleven.pedidosDe("POST", "/agents/create")).toHaveLength(posts);
  });

  it("a reconferência do Ligar: o gêmeo deixa de ser desta linha depois da reserva (o mesmo id na coluna e na conta): fecha como nao_saiu, sem discar", async () => {
    const { mundo, eleven, portas, ana } = await linhaAtiva();
    const proprio = ana.linhaIdExterno!;
    mundo.conversas.set(CONVERSA_LIGAR, {
      id: CONVERSA_LIGAR,
      contatoId: "dddddddd-0000-4000-8000-0000000000aa",
      nome: "Maria Souza",
      numeros: ["5548988446890"],
      modo: "nina",
      ultimaDoLeadEm: null,
      destino: [],
    });
    let reservou = false;
    // depois da reserva, na montagem das variáveis: o id sai dos `criados` da linha, e a coluna e a
    // conta continuam com ele
    mundo.ganchos["iniciarSaida"] = () => {
      reservou = true;
      mundo.ganchos["contexto"] = () => {
        const g = mundo.linha!.parametros;
        g.criados = g.criados.filter((c) => !(c.tipo === "agente" && c.id === proprio));
      };
    };
    const ligacoes = mundo.ligacoes.length;
    const r = await ligarPorTelefoneLogica(
      CTX,
      { conversaId: CONVERSA_LIGAR, numero: "+5548988446890" },
      portas,
    );
    expect(reservou).toBe(true);
    expect(r).toMatchObject({ ok: false, erro: "ligacao_invalida" });
    expect(ana.linhaIdExterno).toBe(proprio);
    expect(eleven.estado.agentes.has(proprio)).toBe(true);
    expect(mundo.ligacoes).toHaveLength(ligacoes + 1);
    expect(mundo.ligacoes.at(-1)).toMatchObject({
      status: "nao_completada",
      motivoFim: "nao_saiu",
    });
    expect(eleven.pedidos.filter((p) => p.url.includes("outbound-call"))).toEqual([]);
  });
});

describe('P2-35 e P2-36: a promoção da retomada só dentro da admissão, e o "nada mudou" só com a recusa comprovada', () => {
  /** O limite de admissão da promoção a "ativando", contado do começo do clique. */
  const ADMITIR =
    PRAZO_ATIVACAO_MS - TETO_GRAVACAO_MS - RESERVA_REGISTRO_MS - tetosDepoisDe("numero");
  const NADA_MUDOU = {
    ok: false,
    erro: "tempo_esgotado",
    mensagem: expect.stringContaining("nada mudou"),
  };

  /** A importação aceita com a resposta perdida: com_pendencias com importando, 3 min depois. */
  async function importacaoPendente() {
    const c = cenario();
    const ana = adicionarAgente(c.mundo, { atende: true, nome: "Ana" });
    const bia = adicionarAgente(c.mundo, { nome: "Bia" });
    c.eleven.falhar("POST", "/convai/phone-numbers", "rede", { aplicar: true });
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, c.portas))!.situacao).toBe("com_pendencias");
    expect(c.mundo.linha!.parametros.importando).toBeTruthy();
    avancar(c.mundo, 3 * 60_000);
    return { ...c, ana, bia };
  }

  for (const [quando, depoisMs] of [
    ["logo depois do limite de admissão", ADMITIR + 1],
    ["na reserva do registro, depois do prazo do clique", PRAZO_ATIVACAO_MS + 1],
  ] as const) {
    it(`P2-35: o Atender entre a lista e a primeira CAS, e a releitura do conflito ${quando}: o importando fica, nada mudou, o Desativar responde como antes, e o clique seguinte ativa sem importar de novo`, async () => {
      const { mundo, eleven, portas, bia } = await importacaoPendente();
      const t1 = mundo.agoraMs;
      let foto = "";
      // antes da primeira CAS da promoção: o Atender escolhe a Bia (troca o carimbo, e a CAS perde);
      // a releitura do conflito leva o prazo
      mundo.ganchos["gravarLinha"] = async () => {
        expect(await portas.banco.atender(bia.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
        mundo.ganchos["lerLinhaPorId"] = () => {
          mundo.agoraMs = t1 + depoisMs;
          foto = JSON.stringify(mundo.linha);
        };
      };
      const desativarAntes = await desativarLinhaLogica(CTX, portas);
      expect(desativarAntes.ok).toBe(false);
      const desde = eleven.pedidos.length;
      const r = await tentarDeNovoLinhaLogica(CTX, portas);
      expect(foto).not.toBe("");
      expect(r).toMatchObject(NADA_MUDOU);
      expect(JSON.stringify(mundo.linha)).toBe(foto);
      expect(mundo.linha!.situacao).toBe("com_pendencias");
      expect(mundo.linha!.parametros.importando).toBeTruthy();
      expect(mundo.linha!.parametros.pendencias).toContain("importacao_incerta");
      expect(bia.atende).toBe(true);
      // só a lista saiu neste clique
      expect(eleven.pedidos.slice(desde).map((p) => p.metodo)).toEqual(["GET"]);
      expect(await desativarLinhaLogica(CTX, portas)).toEqual(desativarAntes);
      expect(JSON.stringify(mundo.linha)).toBe(foto);
      // o clique seguinte, na hora: acha o número pelo rótulo e ativa, sem outro POST de importação
      const importacoes = eleven.pedidosDe("POST", "/convai/phone-numbers").length;
      expect(ok(await tentarDeNovoLinhaLogica(CTX, portas))!.situacao).toBe("ativa");
      expect(eleven.pedidosDe("POST", "/convai/phone-numbers")).toHaveLength(importacoes);
    });
  }

  for (const caminho of ["atende", "importando"] as const) {
    it(`P2-36: a promoção ${caminho === "atende" ? "da ativação parada no atende" : "da retomada da importação"} gravada, com a resposta da porta perdida depois do limite: o resultado é incerto (a pessoa confere o estado), não "nada mudou"`, async () => {
      const c = cenario();
      const { mundo, eleven, portas } = c;
      adicionarAgente(mundo, { atende: true, nome: "Ana" });
      if (caminho === "atende") eleven.falhar("PATCH", "/v1/convai/phone-numbers/", "rede");
      else eleven.falhar("POST", "/convai/phone-numbers", "rede", { aplicar: true });
      expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas))!.situacao).toBe("com_pendencias");
      avancar(mundo, 3 * 60_000);
      const t1 = mundo.agoraMs;
      // a primeira gravação do clique: o banco aplica a CAS, e a resposta se perde depois do limite
      const gravar = portas.banco.gravarLinha;
      let aplicou = false;
      portas.banco.gravarLinha = async (...args) => {
        const feito = await gravar(...args);
        if (!aplicou) {
          aplicou = true;
          expect(feito).toBe(true);
          mundo.agoraMs = t1 + PRAZO_ATIVACAO_MS + 1;
          throw new Error("resposta perdida");
        }
        return feito;
      };
      const r = await tentarDeNovoLinhaLogica(CTX, portas);
      expect(aplicou).toBe(true);
      expect(mundo.linha!.situacao).toBe("ativando");
      expect(r).toMatchObject({ ok: false, erro: "resultado_incerto" });
      expect(r).not.toMatchObject({ mensagem: expect.stringContaining("nada mudou") });
    });
  }
});

describe("P2-37 e P2-38: as mensagens da retomada depois da promoção e do conflito esgotado", () => {
  const ESPERA = "A ativação passou do tempo e parou no meio. Em 2 minutos, use Tentar de novo.";
  const ATUALIZE =
    "A ação foi enviada, mas não deu para ler a linha agora. Atualize a página para ver como ficou.";

  /** A importação aceita com a resposta perdida: com_pendencias com importando, 3 min depois. */
  async function importacaoPendente() {
    const c = cenario();
    const ana = adicionarAgente(c.mundo, { atende: true, nome: "Ana" });
    const bia = adicionarAgente(c.mundo, { nome: "Bia" });
    c.eleven.falhar("POST", "/convai/phone-numbers", "rede", { aplicar: true });
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, c.portas))!.situacao).toBe("com_pendencias");
    expect(c.mundo.linha!.parametros.importando).toBeTruthy();
    avancar(c.mundo, 3 * 60_000);
    return { ...c, ana, bia };
  }

  for (const [caso, leituraMs] of [
    ["já passou do abandono (131 s)", 131_000],
    ["ainda falta tempo do abandono (100 s)", 100_000],
  ] as const) {
    it(`P2-37: a promoção gravada, e a primeira leitura da reconciliação ${caso}: ${leituraMs > 120_000 ? "atualizar a página, e o clique seguinte limpa pelo abandono" : "a espera de 2 minutos, e o clique seguinte espera"}`, async () => {
      const { mundo, eleven, portas } = await importacaoPendente();
      const t1 = mundo.agoraMs;
      // a promoção (a primeira gravação do clique) passa; a leitura da linha na reconciliação demora
      mundo.ganchos["gravarLinha"] = () => {
        mundo.ganchos["lerLinha"] = () => {
          mundo.agoraMs = t1 + leituraMs;
        };
      };
      const r = await tentarDeNovoLinhaLogica(CTX, portas);
      expect(mundo.agoraMs).toBe(t1 + leituraMs);
      expect(mundo.linha!.situacao).toBe("ativando");
      expect(mundo.linha!.parametros.importando).toBeNull();
      const promovidaEm = Date.parse(mundo.linha!.parametros.atualizadaEm);
      expect(promovidaEm).toBeLessThanOrEqual(t1 + 1);
      const numero = mundo.linha!.idExterno!;
      if (leituraMs > 120_000) {
        expect(r).toMatchObject({ ok: false, erro: "resultado_incerto", mensagem: ATUALIZE });
        // o clique seguinte, na hora: a ativação já está abandonada, e a limpeza a desmonta
        await tentarDeNovoLinhaLogica(CTX, portas);
        expect(eleven.pedidosDe("DELETE", numero)).toHaveLength(1);
        expect(mundo.linha).toBeNull();
      } else {
        expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado", mensagem: ESPERA });
        // o clique seguinte, na hora: a ativação ainda está viva, e ele só mostra o estado
        const foto = JSON.stringify(mundo.linha);
        expect(ok(await tentarDeNovoLinhaLogica(CTX, portas))!.situacao).toBe("ativando");
        expect(JSON.stringify(mundo.linha)).toBe(foto);
        expect(eleven.pedidosDe("DELETE", numero)).toHaveLength(0);
        // passados os 2 minutos do carimbo, o abandono: a limpeza desmonta
        mundo.agoraMs = promovidaEm + 120_001;
        await tentarDeNovoLinhaLogica(CTX, portas);
        expect(eleven.pedidosDe("DELETE", numero)).toHaveLength(1);
        expect(mundo.linha).toBeNull();
      }
    });
  }

  it("P2-38: três conflitos só de revisão (o Atender antes de cada CAS) esgotam as tentativas: um conflito passageiro, sem dizer que algo saiu; o número e a intenção ficam, e o clique seguinte ativa sem outro POST", async () => {
    const { mundo, eleven, portas, ana, bia } = await importacaoPendente();
    const numerosAntes = [...eleven.estado.numeros.keys()];
    expect(numerosAntes).toHaveLength(1);
    let atendeu = 0;
    const alternar = async () => {
      const quem = atendeu % 2 === 0 ? bia : ana;
      atendeu += 1;
      expect(await portas.banco.atender(quem.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
      if (atendeu < 3) mundo.ganchos["gravarLinha"] = alternar;
    };
    mundo.ganchos["gravarLinha"] = alternar;
    const desde = eleven.pedidos.length;
    const r = await tentarDeNovoLinhaLogica(CTX, portas);
    expect(atendeu).toBe(3);
    expect(r).toMatchObject({
      ok: false,
      erro: "erro_ao_gravar",
      mensagem: "Não conseguimos salvar agora. Tente de novo em instantes.",
    });
    expect(r).not.toMatchObject({ mensagem: expect.stringContaining("saiu") });
    // só a lista saiu; o importando, a pendência e o número ficam
    expect(eleven.pedidos.slice(desde).map((p) => p.metodo)).toEqual(["GET"]);
    expect(mundo.linha!.situacao).toBe("com_pendencias");
    expect(mundo.linha!.parametros.importando).toBeTruthy();
    expect(mundo.linha!.parametros.pendencias).toContain("importacao_incerta");
    expect([...eleven.estado.numeros.keys()]).toEqual(numerosAntes);
    // o clique seguinte: acha o número pelo rótulo e ativa, sem outro POST de importação
    const importacoes = eleven.pedidosDe("POST", "/convai/phone-numbers").length;
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas))!.situacao).toBe("ativa");
    expect(eleven.pedidosDe("POST", "/convai/phone-numbers")).toHaveLength(importacoes);
    expect(mundo.linha!.idExterno).toBe(numerosAntes[0]);
  });
});
