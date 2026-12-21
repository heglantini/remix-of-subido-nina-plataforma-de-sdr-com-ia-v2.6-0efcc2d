// @vitest-environment node
// Os callbacks da linha de telefone (spec, seções 4, 9.3, 9.5 e 10.3): o início
// com as classes da entrada, as ferramentas da equipe e do "não ligar", o pós-chamada na ordem do U3
// e do W4, e o call_initiation_failure. Sobre os dublês e os corpos de __testes__/payloads.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ativarLinhaLogica,
  conferirLinhaLogica,
  salvarAjustesLinhaLogica,
  estadoLinhaLogica,
} from "../configuracao/linha.server";
import { assinarSessao } from "../ligacoes/sessao";
import { CONTEXTO_ENCERRAR_NEUTRO, SAUDACAO_NEUTRA } from "../ligacoes/rotas.server";
import type { ConexaoServidor } from "../nucleo/tipos";
import { adicionarAgente, cenario, CTX, novaLigacao } from "./__testes__/mundo";
import { ramalLogica } from "./ramal.server";
import { lerEntradaAjustesLinha, lerEntradaRamal } from "./entradas";
import { lerLinhaGravada } from "./gravada";
import { VALIDADE_MS } from "./ramal";
import { reconciliarAtende, reconciliarNoWorker } from "./atende.server";
import {
  comBearer,
  corpoFalha,
  corpoInicio,
  corpoPos,
  pedidoDaLinha,
  pedidoDoPos,
  type OpcoesPos,
} from "./__testes__/payloads";
import {
  FALA_PEDIR_DDD,
  LEAD_ENTRADA,
  LEAD_SEM_NUMERO_RETORNO,
  LEAD_SEM_REGISTRO,
  MENSAGEM_EQUIPE_JA_TELEFONE,
  MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE,
  MENSAGEM_EQUIPE_TELEFONE,
  SAUDACAO_LIMITE_TELEFONE,
} from "./falas";
import {
  ANI_NACIONAL_PROVADO,
  FORMATOS_NACIONAIS,
  ROTAS_ANI,
  type FormatoNacional,
  type RotaAni,
} from "./numero";
import { processarLinha } from "./rotas.server";
import { NOME_NUMERO_NAO_CONFIRMADO, NOME_NUMERO_OCULTO, type FormularioLinha } from "./tipos";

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
  zadarma: { usuario: "100", senha: "senha-secreta-9" },
};
const SIP_GENERICO: FormularioLinha = {
  numero: "+55 48 3333-4444",
  nomeEmpresa: "Loja Exemplo",
  provedor: "sip",
  preset: "generico",
  sip: {
    endereco: "sip.operadora.com.br",
    transporte: "tls",
    cifraMidia: "required",
    entrada: { acl: ["200.1.2.3"] },
  },
};
const ANA = "cccccccc-0000-4000-8000-0000000000aa";
const NUMERO_ANA = "5548988446890";
const META: ConexaoServidor = {
  id: "c0000000-0000-4000-8000-000000000001",
  gateway: "zapi",
  id_externo: "x",
  parametros: {},
  segredos: {},
  oficial: false,
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

type Variaveis = Record<string, string>;

/** A linha ativa (Twilio), com a Ana na ficha e o WhatsApp não oficial conectado. */
async function linhaAtiva(formulario: FormularioLinha = TWILIO) {
  const c = cenario();
  adicionarAgente(c.mundo, { atende: true, nome: "Ana Voz" });
  const r = await ativarLinhaLogica(CTX, formulario, c.portas);
  if (!r.ok || r.estado.situacao !== "ativa") throw new Error(JSON.stringify(r));
  const l = c.mundo.linha!;
  c.mundo.conexao = META;
  c.mundo.conversas.set(ANA, {
    id: ANA,
    contatoId: "dddddddd-0000-4000-8000-0000000000aa",
    nome: "Ana Souza",
    numeros: [NUMERO_ANA],
    modo: "nina",
    ultimaDoLeadEm: new Date(c.mundo.agoraMs - 60_000).toISOString(),
    destino: [{ tipo: "telefone", valor: NUMERO_ANA }],
  });
  const opcoes = {
    portas: c.portas,
    ambiente: { via: "edge", ref: "abcdefghijklmnopqrst" },
  } as const;
  const token = l.segredos.ligacaoToken!;
  const hmac = l.segredos.ligacaoHmac!;
  const gemeo = l.parametros.eleven.agenteId!;
  let n = 0;
  const conversa = () => `conv_teste_${++n}`;
  const inicio = async (o: Partial<Parameters<typeof corpoInicio>[0]> = {}, bearer = token) => {
    const r = await processarLinha(
      pedidoDaLinha(l.id, "inicio", corpoInicio({ agente: gemeo, conversa: conversa(), ...o }), {
        authorization: `Bearer ${bearer}`,
      }),
      l.id,
      "inicio",
      opcoes,
    );
    const corpo = r.status === 200 ? ((await r.json()) as { dynamic_variables: Variaveis }) : null;
    return { status: r.status, v: corpo?.dynamic_variables ?? null };
  };
  const ferramenta = async (
    acao: "equipe" | "nao-ligar",
    sessao: string,
    bearer = token,
    corpo = "{}",
  ) => {
    const r = await processarLinha(
      pedidoDaLinha(l.id, acao, corpo, comBearer(bearer, sessao)),
      l.id,
      acao,
      opcoes,
    );
    return { status: r.status, corpo: (await r.json()) as Record<string, unknown> };
  };
  const pos = async (o: Partial<OpcoesPos> & { conversa: string }, tipo = "pos", chave = hmac) => {
    // a falha de início vem sem o phone_number_id, salvo se o teste pedir (P2-7)
    const corpo =
      tipo === "pos"
        ? corpoPos({ numeroId: l.idExterno!, ...o }, c.mundo.agoraMs)
        : corpoFalha(
            {
              conversa: o.conversa,
              ...(o.numeroId ? { numeroId: o.numeroId } : {}),
              ...(o.direcao ? { direcao: o.direcao } : {}),
              ...(o.ninaLigacao ? { ninaLigacao: o.ninaLigacao } : {}),
            },
            c.mundo.agoraMs,
          );
    const r = await processarLinha(
      await pedidoDoPos(l.id, corpo, chave, c.mundo.agoraMs),
      l.id,
      "pos-chamada",
      opcoes,
    );
    return { status: r.status, corpo: (await r.json()) as Record<string, unknown> };
  };
  return { ...c, linha: l, token, hmac, gemeo, inicio, ferramenta, pos };
}

const neutra = (v: Variaveis | null) =>
  v?.["nina_saudacao"] === SAUDACAO_NEUTRA && v["nina_contexto"] === CONTEXTO_ENCERRAR_NEUTRO;

describe("o início (seção 9.3)", () => {
  it("Bearer errado: 401, sem gravar nada", async () => {
    const t = await linhaAtiva();
    const r = await t.inicio({}, "outro-token");
    expect(r.status).toBe(401);
    expect(t.mundo.ligacoes).toHaveLength(0);
  });

  it("vinculável: a ficha pela forma canônica, só o primeiro nome e as linhas de serviço", async () => {
    const t = await linhaAtiva();
    const r = await t.inicio();
    expect(r.status).toBe(200);
    expect(r.v!["nina_saudacao"]).toMatch(/^Oi, Ana! Aqui é a Nina/);
    expect(r.v!["nina_lead"]).toBe(
      [
        LEAD_ENTRADA,
        "Primeiro nome: Ana",
        "Por escrito depois da ligação: dá, por mensagem no WhatsApp deste número.",
      ].join("\n\n"),
    );
    expect(r.v!["nina_lead"]).not.toContain("Souza");
    expect(r.v!["secret__nina_sessao"]).toBeTruthy();
    const lig = t.mundo.ligacoes[0]!;
    expect(lig).toMatchObject({ conversaId: ANA, numeroExterno: NUMERO_ANA, direcao: "entrada" });
    expect(t.mundo.acordados).toBeGreaterThan(0);
  });

  it("o ditado com DDD só vai na abertura sem número para retorno e não impede pedir a equipe", async () => {
    const t = await linhaAtiva();
    const identificada = await t.inicio();
    expect(identificada.v!["nina_lead"]).not.toContain(FALA_PEDIR_DDD);
    for (const quemLiga of ["anonymous", "+44 20 7946 0123"]) {
      const r = await t.inicio({ quemLiga });
      expect(r.v!["nina_lead"]).toContain(FALA_PEDIR_DDD);
      expect(r.v!["nina_lead"]).not.toContain(quemLiga);
      // A transferência comum não é um pedido de retorno. O contrato continua sem número.
      const equipe = await t.ferramenta("equipe", r.v!["secret__nina_sessao"]!);
      expect(equipe.corpo).toEqual({ ok: true, mensagem: MENSAGEM_EQUIPE_TELEFONE });
    }
  });

  it("genérica: número chamado divergente ou ANI oculto, com contato isolado", async () => {
    const t = await linhaAtiva();
    const casos = [
      { o: { chamado: "+554899990000" }, nome: NOME_NUMERO_NAO_CONFIRMADO },
      { o: { chamado: null }, nome: NOME_NUMERO_NAO_CONFIRMADO },
      { o: { quemLiga: "anonymous" }, nome: NOME_NUMERO_OCULTO },
      { o: { quemLiga: null }, nome: NOME_NUMERO_OCULTO },
    ];
    for (const { o, nome } of casos) {
      const antes = t.mundo.ligacoes.length;
      const r = await t.inicio(o);
      expect(r.v!["nina_saudacao"]).toMatch(/^Oi! Aqui é a Nina/);
      // sem número que a equipe possa usar: a voz pede um no "me liga depois" (revisão do PR #76)
      expect(r.v!["nina_lead"]).toBe(
        [
          LEAD_ENTRADA,
          "Por escrito depois da ligação: não dá. Não prometa mandar nada por escrito.",
          LEAD_SEM_NUMERO_RETORNO,
        ].join("\n\n"),
      );
      const lig = t.mundo.ligacoes[antes]!;
      expect(lig.conversaId).not.toBe(ANA);
      expect(lig.numeroExterno).toBeNull();
      expect(t.mundo.conversas.get(lig.conversaId)!.nome).toBe(nome);
    }
  });

  it("Y2: quem liga de fora do Brasil é genérica, com o E.164 só para mostrar; sem texto depois nem não ligar", async () => {
    const t = await linhaAtiva();
    for (const quemLiga of ["+49 911 123456", "+1 (415) 555-0100"]) {
      const antes = t.mundo.ligacoes.length;
      const r = await t.inicio({ quemLiga });
      expect(r.v!["nina_saudacao"]).toMatch(/^Oi! Aqui é a Nina/);
      expect(r.v!["nina_lead"]).toContain("Por escrito depois da ligação: não dá.");
      expect(r.v!["nina_lead"]).toContain(LEAD_SEM_NUMERO_RETORNO);
      const lig = t.mundo.ligacoes[antes]!;
      expect(lig.numeroExterno).toBe(`+${quemLiga.replace(/[^0-9]/g, "")}`);
      expect(lig.conversaId).not.toBe(ANA);
      expect(t.mundo.conversas.get(lig.conversaId)!.nome).toBe(NOME_NUMERO_NAO_CONFIRMADO);
      const sessao = r.v!["secret__nina_sessao"]!;
      expect((await t.ferramenta("nao-ligar", sessao)).corpo).toEqual({
        ok: true,
        resultado: "nao_registrado",
      });
      expect((await t.pos({ conversa: lig.idExterno })).status).toBe(200);
      expect(lig).toMatchObject({ status: "concluida", textoDepois: false });
    }
    expect(t.mundo.oposicoes.size).toBe(0);
  });

  it("com atendePendente, o gêmeo de quem atende no banco também é vinculável", async () => {
    const t = await linhaAtiva();
    const bia = adicionarAgente(t.mundo, { nome: "Bia" });
    bia.linhaIdExterno = "agent_gemeo_bia";
    // P2-31: um gêmeo desta linha (em `criados`)
    t.mundo.linha!.parametros.criados.push({ tipo: "agente", id: "agent_gemeo_bia" });
    await t.mundo.banco.atender(bia.id, t.mundo.linha!.parametros.atualizadaEm);
    const r = await t.inicio({ agente: "agent_gemeo_bia" });
    expect(r.v!["nina_saudacao"]).toMatch(/^Oi, Ana!/);
    expect(t.mundo.ligacoes[0]!.conversaId).toBe(ANA);
  });

  it("inválida: agente que não é gêmeo, linha fora de ativa, cabeçalho da Meta; nada gravado", async () => {
    const t = await linhaAtiva();
    expect(neutra((await t.inicio({ agente: "agent_de_fora" })).v)).toBe(true);
    expect(neutra((await t.inicio({ sipHeaders: { "X-Wa-Meta-User-Id": "BR.abc" } })).v)).toBe(
      true,
    );
    t.mundo.linha!.situacao = "desativando";
    expect(neutra((await t.inicio()).v)).toBe(true);
    expect(t.mundo.ligacoes).toHaveLength(0);
    expect(t.mundo.chamadas).not.toContain("iniciarEntrada");
  });

  it("recusas do banco: o limite com a despedida do telefone, o resto neutra", async () => {
    const t = await linhaAtiva();
    t.mundo.recusaEntrada = "limite_por_dia";
    const limite = await t.inicio();
    expect(limite.v!["nina_destino_equipe"]).toBe("");
    expect(limite.v!["nina_saudacao"]).toBe(SAUDACAO_LIMITE_TELEFONE);
    expect(limite.v!["nina_contexto"]).toBe(CONTEXTO_ENCERRAR_NEUTRO);
    expect(limite.v!["nina_saudacao"]).not.toMatch(/WhatsApp/);
    t.mundo.recusaEntrada = null;
    t.mundo.modoTeste = true;
    expect(neutra((await t.inicio()).v)).toBe(true);
    expect(t.mundo.ligacoes).toHaveLength(0);
  });

  it("as rotas não leem versão (seção 12), e sem o adaptador dão 404", async () => {
    const t = await linhaAtiva();
    t.mundo.edgePronta = false;
    t.mundo.chamadas.length = 0;
    expect((await t.inicio()).status).toBe(200);
    expect(t.mundo.chamadas.some((c) => c.startsWith("edgePronta"))).toBe(false);
    const sem = await processarLinha(
      pedidoDaLinha(t.linha.id, "inicio", "{}"),
      t.linha.id,
      "inicio",
      { portas: null },
    );
    expect(sem.status).toBe(404);
  });

  it("o teto estourado: abertura sem nome, sem sessão, e a gravação termina depois", async () => {
    const t = await linhaAtiva();
    let soltar!: () => void;
    t.mundo.ganchos["iniciarEntrada"] = () => new Promise<void>((ok) => (soltar = ok));
    const r = await processarLinha(
      pedidoDaLinha(
        t.linha.id,
        "inicio",
        corpoInicio({ agente: t.gemeo, conversa: "conv_lento" }),
        comBearer(t.token),
      ),
      t.linha.id,
      "inicio",
      { portas: t.portas, tetoInicioMs: 20 },
    );
    const v = ((await r.json()) as { dynamic_variables: Variaveis }).dynamic_variables;
    expect(v["nina_destino_equipe"]).toBe("");
    expect(v["nina_saudacao"]).toMatch(/^Oi! Aqui é a Nina/);
    expect(v["secret__nina_sessao"]).toBe("");
    // a vinculável traz o número: sem a linha do número para retorno. Sem a sessão, a linha de que
    // nada fica registrado (3ª revisão do PR #78: nada de "anotei")
    expect(v["nina_lead"]).toBe(
      [
        LEAD_ENTRADA,
        "Por escrito depois da ligação: não dá. Não prometa mandar nada por escrito.",
        LEAD_SEM_REGISTRO,
      ].join("\n\n"),
    );
    expect(LEAD_SEM_REGISTRO).not.toMatch(/—/);
    soltar();
    await vi.waitFor(() => expect(t.mundo.ligacoes).toHaveLength(1));
  });

  it("o teto estourado na genérica: a abertura sem sessão leva a linha do número para retorno (2ª revisão do PR #78)", async () => {
    const t = await linhaAtiva();
    for (const o of [{ quemLiga: null }, { quemLiga: "anonymous" }, { chamado: "+554899990000" }]) {
      let soltar!: () => void;
      t.mundo.ganchos["iniciarEntrada"] = () => new Promise<void>((ok) => (soltar = ok));
      const antes = t.mundo.ligacoes.length;
      const r = await processarLinha(
        pedidoDaLinha(
          t.linha.id,
          "inicio",
          corpoInicio({ agente: t.gemeo, conversa: `conv_lento_gen_${antes}`, ...o }),
          comBearer(t.token),
        ),
        t.linha.id,
        "inicio",
        { portas: t.portas, tetoInicioMs: 20 },
      );
      const v = ((await r.json()) as { dynamic_variables: Variaveis }).dynamic_variables;
      expect(v["secret__nina_sessao"]).toBe("");
      // sem a linha, o "me liga depois" do prompt perguntaria "É neste número?" com o número oculto
      expect(v["nina_lead"]).toContain(FALA_PEDIR_DDD);
      expect((await t.ferramenta("equipe", v["secret__nina_sessao"]!)).status).toBe(401);
      expect(v["nina_lead"]).toBe(
        [
          LEAD_ENTRADA,
          "Por escrito depois da ligação: não dá. Não prometa mandar nada por escrito.",
          LEAD_SEM_NUMERO_RETORNO,
          LEAD_SEM_REGISTRO,
        ].join("\n\n"),
      );
      soltar();
      await vi.waitFor(() => expect(t.mundo.ligacoes).toHaveLength(antes + 1));
    }
  });

  it("o teto estourado na leitura da linha ou do corpo também diz a etapa no log (2ª revisão do PR #78)", async () => {
    const t = await linhaAtiva();
    // a leitura da linha passa do teto: despedida neutra, com a etapa e o tempo
    let soltarLinha!: () => void;
    t.mundo.ganchos["lerLinhaPorId"] = () => new Promise<void>((ok) => (soltarLinha = ok));
    const r1 = await processarLinha(
      pedidoDaLinha(
        t.linha.id,
        "inicio",
        corpoInicio({ agente: t.gemeo, conversa: "conv_lenta_linha" }),
        comBearer(t.token),
      ),
      t.linha.id,
      "inicio",
      { portas: t.portas, tetoInicioMs: 20 },
    );
    expect(neutra(((await r1.json()) as { dynamic_variables: Variaveis }).dynamic_variables)).toBe(
      true,
    );
    expect(console.error).toHaveBeenCalledWith(
      "linha_inicio",
      "tempo_esgotado",
      "etapa:linha",
      expect.stringMatching(/^ms:\d+$/),
    );
    expect(console.error).not.toHaveBeenCalledWith("linha_callback", "tempo_esgotado");
    soltarLinha();
    // o corpo que não termina de chegar: despedida neutra, com a etapa do corpo
    const parado = new ReadableStream<Uint8Array>({ start: () => {} });
    const pedido = new Request(pedidoDaLinha(t.linha.id, "inicio", "{}").url, {
      method: "POST",
      headers: { "content-type": "application/json", ...comBearer(t.token) },
      body: parado,
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    const r2 = await processarLinha(pedido, t.linha.id, "inicio", {
      portas: t.portas,
      tetoInicioMs: 20,
    });
    expect(neutra(((await r2.json()) as { dynamic_variables: Variaveis }).dynamic_variables)).toBe(
      true,
    );
    expect(console.error).toHaveBeenCalledWith(
      "linha_inicio",
      "tempo_esgotado",
      "etapa:corpo",
      expect.stringMatching(/^ms:\d+$/),
    );
    // o corpo que chega e não é JSON: a despedida, com o motivo
    const r3 = await processarLinha(
      pedidoDaLinha(t.linha.id, "inicio", "nao e json", comBearer(t.token)),
      t.linha.id,
      "inicio",
      { portas: t.portas },
    );
    expect(neutra(((await r3.json()) as { dynamic_variables: Variaveis }).dynamic_variables)).toBe(
      true,
    );
    expect(console.error).toHaveBeenCalledWith("linha_inicio", "corpo_invalido");
    expect(t.mundo.ligacoes).toHaveLength(0);
  });

  it("o teto estourado deixa no log o passo, o tempo, a resposta e quanto o início levou (v2.2)", async () => {
    const t = await linhaAtiva();
    let soltar!: () => void;
    t.mundo.ganchos["iniciarEntrada"] = () => new Promise<void>((ok) => (soltar = ok));
    const r = await processarLinha(
      pedidoDaLinha(
        t.linha.id,
        "inicio",
        corpoInicio({ agente: t.gemeo, conversa: "conv_lento_log" }),
        comBearer(t.token),
      ),
      t.linha.id,
      "inicio",
      { portas: t.portas, tetoInicioMs: 20 },
    );
    expect(r.status).toBe(200);
    // o passo em que o teto pegou (a gravação da entrada) e os ms desde a chegada
    expect(console.error).toHaveBeenCalledWith(
      "linha_inicio",
      "tempo_esgotado",
      "etapa:gravar",
      expect.stringMatching(/^ms:\d+$/),
    );
    // a resposta que saiu: a abertura sem sessão (o modo teste confirmado desligado)
    expect(console.error).toHaveBeenCalledWith("linha_inicio", "sem_sessao_abertura");
    soltar();
    // quando a gravação termina, o log diz quanto o início levou de fato
    await vi.waitFor(() =>
      expect(console.error).toHaveBeenCalledWith(
        "linha_inicio",
        "terminou_depois_do_teto",
        "etapa:pronto",
        expect.stringMatching(/^ms:\d+$/),
      ),
    );
  });

  it("o teto estourado sem o modo teste lido: despedida neutra, e o log diz por quê (v2.2)", async () => {
    const t = await linhaAtiva();
    let soltarEntrada!: () => void;
    let soltarModo!: () => void;
    t.mundo.ganchos["iniciarEntrada"] = () => new Promise<void>((ok) => (soltarEntrada = ok));
    t.mundo.ganchos["modoTeste"] = () => new Promise<void>((ok) => (soltarModo = ok));
    const r = await processarLinha(
      pedidoDaLinha(
        t.linha.id,
        "inicio",
        corpoInicio({ agente: t.gemeo, conversa: "conv_lento_modo" }),
        comBearer(t.token),
      ),
      t.linha.id,
      "inicio",
      { portas: t.portas, tetoInicioMs: 20 },
    );
    expect(neutra(((await r.json()) as { dynamic_variables: Variaveis }).dynamic_variables)).toBe(
      true,
    );
    expect(console.error).toHaveBeenCalledWith(
      "linha_inicio",
      "sem_sessao_despedida",
      "modo_teste_nao_lido",
    );
    soltarModo();
    soltarEntrada();
    await vi.waitFor(() => expect(t.mundo.ligacoes).toHaveLength(1));
  });
});

describe("Y6: o PATCH tardio", () => {
  it("o número voltou ao gêmeo antigo depois da confirmação: a entrada segue, pede a reconciliação, e o número volta", async () => {
    const c = cenario();
    const ana = adicionarAgente(c.mundo, { atende: true, nome: "Ana" });
    const bia = adicionarAgente(c.mundo, { nome: "Bia" });
    const r = await ativarLinhaLogica(CTX, TWILIO, c.portas);
    if (!r.ok) throw new Error("ativar");
    const l = c.mundo.linha!;
    const gemeo = (id: string) => c.mundo.agentes.find((a) => a.id === id)!.linhaIdExterno!;
    const noNumero = () => c.eleven.estado.numeros.get(l.idExterno!)!.agent_id;
    // a escolha da Bia, confirmada
    expect(await c.mundo.banco.atender(bia.id, l.parametros.atualizadaEm)).toBe("ok");
    expect((await reconciliarAtende(c.portas, { chave: "chave-voz" })).ok).toBe(true);
    expect(noNumero()).toBe(gemeo(bia.id));
    expect(c.mundo.linha!.parametros.atendePendente).toBe(false);
    // um PATCH antigo (para a Ana), aplicado 30 s depois e depois da confirmação
    c.mundo.agoraMs += 30_000;
    c.eleven.estado.numeros.get(l.idExterno!)!.agent_id = gemeo(ana.id);
    const acordados = c.mundo.acordados;
    const resp = await processarLinha(
      pedidoDaLinha(
        l.id,
        "inicio",
        corpoInicio({ agente: gemeo(ana.id), conversa: "conv_tardio" }),
        { authorization: `Bearer ${c.mundo.linha!.segredos.ligacaoToken}` },
      ),
      l.id,
      "inicio",
      { portas: c.portas, ambiente: { via: "edge", ref: "abcdefghijklmnopqrst" } },
    );
    // atendida (é um agente desta instalação), pela classe dela
    expect(resp.status).toBe(200);
    expect(c.mundo.ligacoes).toHaveLength(1);
    await vi.waitFor(() => expect(c.mundo.linha!.parametros.atendePendente).toBe(true));
    await vi.waitFor(() => expect(c.mundo.acordados).toBeGreaterThan(acordados + 1));
    // o worker reconcilia ao lado das presas, e o número volta ao agente certo
    expect(await reconciliarNoWorker({ limiteMs: Date.now() + 60_000, portas: c.portas })).toBe(
      "ok",
    );
    expect(noNumero()).toBe(gemeo(bia.id));
    expect(c.mundo.linha!.parametros.atendePendente).toBe(false);
  });

  it("P2-8: a entrada pelo outro gêmeo da linha acha a ficha, fala o primeiro nome, oferece o texto e o pós solta a bolha na ficha", async () => {
    const t = await linhaAtiva();
    const bia = adicionarAgente(t.mundo, { nome: "Bia" });
    bia.linhaIdExterno = "agent_gemeo_bia";
    // P2-31: um gêmeo desta linha (em `criados`)
    t.mundo.linha!.parametros.criados.push({ tipo: "agente", id: "agent_gemeo_bia" });
    const contatos = t.mundo.conversas.size;
    const r = await t.inicio({ agente: "agent_gemeo_bia" });
    expect(r.v!["nina_saudacao"]).toMatch(/^Oi, Ana! Aqui é a Nina/);
    expect(r.v!["nina_lead"]).toContain("Primeiro nome: Ana");
    expect(r.v!["nina_lead"]).toContain("Por escrito depois da ligação: dá");
    // com a ficha pelo número, há número para retorno
    expect(r.v!["nina_lead"]).not.toContain(LEAD_SEM_NUMERO_RETORNO);
    const lig = t.mundo.ligacoes[0]!;
    expect(lig).toMatchObject({ conversaId: ANA, numeroExterno: NUMERO_ANA });
    // nenhum contato duplicado
    expect(t.mundo.conversas.size).toBe(contatos);
    // Y6: depois de gravar, a reconciliação é pedida
    await vi.waitFor(() => expect(t.mundo.linha!.parametros.atendePendente).toBe(true));
    expect((await t.pos({ conversa: lig.idExterno })).corpo).toEqual({ ok: true });
    expect(lig).toMatchObject({ conversaId: ANA, textoDepois: true, textoNumero: NUMERO_ANA });
  });

  it("P2-8: quem liga é o próprio número da linha (um início por engano numa saída): despedida, nada criado", async () => {
    const t = await linhaAtiva();
    const antes = t.mundo.linha!.parametros.atualizadaEm;
    const contatos = t.mundo.conversas.size;
    for (const quemLiga of ["+554833334444", "+55 48 3333-4444"]) {
      const r = await t.inicio({ quemLiga });
      expect(neutra(r.v)).toBe(true);
    }
    expect(t.mundo.ligacoes).toHaveLength(0);
    expect(t.mundo.conversas.size).toBe(contatos);
    expect(t.mundo.chamadas).not.toContain("iniciarEntrada");
    expect(t.mundo.linha!.parametros.atualizadaEm).toBe(antes);
    expect(console.error).toHaveBeenCalledWith("linha_inicio", "chamador_e_a_linha");
  });

  it("P2-31: o início por um id alheio na coluna de um agente (fora dos criados da linha): despedida, nada criado", async () => {
    const t = await linhaAtiva();
    const bia = adicionarAgente(t.mundo, { nome: "Bia" });
    bia.linhaIdExterno = "agent_alheio";
    const contatos = t.mundo.conversas.size;
    const r = await t.inicio({ agente: "agent_alheio" });
    expect(neutra(r.v)).toBe(true);
    expect(t.mundo.ligacoes).toHaveLength(0);
    expect(t.mundo.conversas.size).toBe(contatos);
    expect(t.mundo.chamadas).not.toContain("iniciarEntrada");
    expect(console.error).toHaveBeenCalledWith("linha_inicio", "agente_desconhecido");
  });

  it("pelo gêmeo de quem atende, nada é pedido", async () => {
    const t = await linhaAtiva();
    const antes = t.mundo.linha!.parametros.atualizadaEm;
    await t.inicio();
    expect(t.mundo.linha!.parametros.atendePendente).toBe(false);
    expect(t.mundo.linha!.parametros.atualizadaEm).toBe(antes);
  });
});

describe("AA5 e AB3: o ANI sem o país só vale com o formato provado do provedor", () => {
  // a rota de cada linha (AD1): a Twilio, e a Zadarma pelo preset (TCP)
  const PROVEDORES = [
    ["Twilio", TWILIO, "twilio"],
    ["Zadarma", ZADARMA, "zadarma_tcp"],
  ] as const;
  // os formatos: 11_sem_prefixo (os três primeiros), 11_com_zero e 11_com_operadora
  const NACIONAIS = [
    "48988446890",
    "(48) 98844-6890",
    "sip:48988446890@pbx.zadarma.com",
    "048988446890",
    "02148988446890",
  ];
  const COM_PAIS = [
    "+5548988446890",
    "+55 48 98844-6890",
    "005548988446890",
    "5548988446890",
    "554888446890",
    "<sip:+5548988446890@sip.rtc.elevenlabs.io>",
  ];
  const provar = (rota: RotaAni, formato: FormatoNacional) => {
    (ANI_NACIONAL_PROVADO[rota] as Record<FormatoNacional, boolean>)[formato] = true;
  };
  afterEach(() => {
    for (const formatos of Object.values(ANI_NACIONAL_PROVADO)) {
      for (const f of FORMATOS_NACIONAIS) (formatos as Record<FormatoNacional, boolean>)[f] = false;
    }
  });

  async function generica(t: Awaited<ReturnType<typeof linhaAtiva>>, quemLiga: string) {
    const antes = t.mundo.ligacoes.length;
    const r = await t.inicio({ quemLiga });
    expect(r.v!["nina_saudacao"]).toMatch(/^Oi! Aqui é a Nina/);
    expect(r.v!["nina_lead"]).toContain("Por escrito depois da ligação: não dá.");
    expect(r.v!["nina_lead"]).toContain(LEAD_SEM_NUMERO_RETORNO);
    expect(r.v!["nina_lead"]).not.toContain("Ana");
    const lig = t.mundo.ligacoes[antes]!;
    expect(lig.conversaId).not.toBe(ANA);
    expect(lig.numeroExterno).toBeNull();
    expect(t.mundo.conversas.get(lig.conversaId)!.nome).toBe(NOME_NUMERO_NAO_CONFIRMADO);
  }

  async function vinculada(t: Awaited<ReturnType<typeof linhaAtiva>>, quemLiga: string) {
    const antes = t.mundo.ligacoes.length;
    const r = await t.inicio({ quemLiga });
    expect(r.v!["nina_saudacao"]).toMatch(/^Oi, Ana! Aqui é a Nina/);
    expect(t.mundo.ligacoes[antes]).toMatchObject({ conversaId: ANA, numeroExterno: NUMERO_ANA });
  }

  async function recusada(t: Awaited<ReturnType<typeof linhaAtiva>>, quemLiga: string) {
    const antes = t.mundo.ligacoes.length;
    expect(neutra((await t.inicio({ quemLiga })).v)).toBe(true);
    expect(t.mundo.ligacoes).toHaveLength(antes);
  }

  it.each(PROVEDORES)("%s: o nacional sem o país entra como genérica, sem ficha", async (_n, f) => {
    const t = await linhaAtiva(f);
    for (const quemLiga of NACIONAIS) await generica(t, quemLiga);
    expect(t.mundo.conversas.get(ANA)!.numeros).toEqual([NUMERO_ANA]);
  });

  it.each(PROVEDORES)(
    "%s: com o país (+55, 0055, 55 e 12 ou 13 dígitos) vincula sem prova",
    async (_n, f) => {
      const t = await linhaAtiva(f);
      for (const quemLiga of COM_PAIS) await vinculada(t, quemLiga);
    },
  );

  it.each(PROVEDORES)(
    "%s: o formato provado dele vincula; o mesmo formato do outro provedor e um segundo formato sem prova, não",
    async (_n, f, provedor) => {
      const t = await linhaAtiva(f);
      // as outras rotas provadas não valem para esta
      for (const outra of ROTAS_ANI.filter((r) => r !== provedor)) provar(outra, "11_sem_prefixo");
      await generica(t, "48988446890");
      provar(provedor, "11_sem_prefixo");
      for (const quemLiga of NACIONAIS.slice(0, 3)) await vinculada(t, quemLiga);
      // o mesmo celular com o 0 ou com a operadora: outro formato, sem prova
      for (const quemLiga of NACIONAIS.slice(3)) await generica(t, quemLiga);
      provar(provedor, "11_com_zero");
      await vinculada(t, "048988446890");
      await generica(t, "02148988446890");
    },
  );

  it("SIP genérico: o nacional nunca vincula, nem com todos os formatos provados; com o país, sim", async () => {
    const t = await linhaAtiva(SIP_GENERICO);
    for (const f of FORMATOS_NACIONAIS) for (const rota of ROTAS_ANI) provar(rota, f);
    for (const quemLiga of NACIONAIS) await generica(t, quemLiga);
    await vinculada(t, "+5548988446890");
  });

  it.each(PROVEDORES)(
    "%s (AB3): com o modo teste, o nacional sem prova vai sem número e é recusado, mesmo com o número na lista",
    async (_n, f, provedor) => {
      const t = await linhaAtiva(f);
      t.mundo.modoTeste = true;
      t.mundo.listaTeste = [NUMERO_ANA];
      // a colisão: o nacional lido é o número da lista, mas sem a prova não serve
      for (const quemLiga of NACIONAIS) await recusada(t, quemLiga);
      expect(t.mundo.ligacoes).toHaveLength(0);
      // com o país, o da lista entra
      await vinculada(t, "+5548988446890");
      // o formato provado entra; o segundo formato do mesmo provedor, sem prova, segue recusado
      provar(provedor, "11_sem_prefixo");
      await vinculada(t, "48988446890");
      await recusada(t, "048988446890");
      // fora da lista, recusado mesmo provado
      await recusada(t, "48999990000");
      // sem o modo teste, o sem prova volta a ser genérica
      t.mundo.modoTeste = false;
      await generica(t, "048988446890");
    },
  );

  it("AD1: a mesma Zadarma em outro transporte é outra rota; a prova da zadarma_tcp não vale para a zadarma_tls", async () => {
    // a linha da Zadarma em TCP, provada: vincula
    const tcp = await linhaAtiva(ZADARMA);
    provar("zadarma_tcp", "11_sem_prefixo");
    await vinculada(tcp, "48988446890");
    // a mesma Zadarma, gravada em TLS, com o mesmo ANI: genérica, e recusada no modo teste
    const tls = await linhaAtiva(ZADARMA);
    const conexao = tls.mundo.linha!.parametros.conexao;
    if (conexao?.provedor !== "sip") throw new Error("a Zadarma grava a conexão SIP");
    tls.mundo.linha!.parametros.conexao = { ...conexao, transporte: "tls" };
    await generica(tls, "48988446890");
    tls.mundo.modoTeste = true;
    tls.mundo.listaTeste = [NUMERO_ANA];
    await recusada(tls, "48988446890");
    // provada a zadarma_tls, ela também vincula
    provar("zadarma_tls", "11_sem_prefixo");
    await vinculada(tls, "48988446890");
  });

  it.each([...PROVEDORES, ["SIP genérico", SIP_GENERICO, null] as const])(
    "%s (AA7): o número da própria linha, com ou sem o país, é inválido",
    async (_n, f) => {
      const t = await linhaAtiva(f);
      for (const quemLiga of [
        "+554833334444",
        "00554833334444",
        "554833334444",
        "4833334444",
        "04833334444",
        "0214833334444",
        "sip:4833334444@pbx.zadarma.com",
      ]) {
        expect(neutra((await t.inicio({ quemLiga })).v)).toBe(true);
      }
      expect(t.mundo.ligacoes).toHaveLength(0);
      expect(t.mundo.chamadas).not.toContain("iniciarEntrada");
      expect(console.error).toHaveBeenCalledWith("linha_inicio", "chamador_e_a_linha");
    },
  );
});

describe("transferência nativa da ligação", () => {
  const equipe = "5511900000002";
  const ligar = async (
    t: Awaited<ReturnType<typeof linhaAtiva>>,
    destino: string | null = equipe,
  ) =>
    salvarAjustesLinhaLogica(
      CTX,
      { linhaId: t.linha.id, campos: { transferencia: destino } },
      t.portas,
    );
  async function chamada(
    form: FormularioLinha = TWILIO,
    destino = equipe,
    domingo = false,
    hora?: number,
  ) {
    const t = await linhaAtiva(form);
    if (hora !== undefined) t.mundo.agoraMs = hora;
    if (domingo) t.mundo.agoraMs = Date.parse("2026-12-06T15:00:00Z");
    const r = await ligar(t, destino);
    expect(r).toMatchObject({ ok: true, estado: { linha: { transferencia: destino } } });
    const { v } = await t.inicio();
    expect(v!["nina_destino_equipe"]).toBe("");
    return {
      ...t,
      pedir: (corpo: unknown = { agora: true }) =>
        t.ferramenta("equipe", v!["secret__nina_sessao"]!, t.token, JSON.stringify(corpo)),
    };
  }

  it.each([
    ["Zadarma", ZADARMA, "sip_refer"],
    ["Twilio", TWILIO, "conference"],
  ] as const)(
    "%s libera o destino só depois da primeira passagem, sem novo WhatsApp",
    async (_, form, tipo) => {
      const t = await chamada(form);
      const agente = t.eleven.estado.agentes.get(t.gemeo)!;
      expect(agente.config).toMatchObject({
        workflow: { nodes: { equipe: { transfer_type: tipo } } },
      });
      expect(JSON.stringify(agente.config)).not.toContain(equipe);
      expect(JSON.stringify(t.linha.parametros)).not.toContain(equipe);
      expect(
        t.eleven.estado.ferramentas.get(t.linha.parametros.eleven.ferramentaEquipeId!)?.config,
      ).toMatchObject({
        assignments: [
          { dynamic_variable: "nina_destino_equipe", value_path: "destino", sanitize: true },
        ],
      });
      const resultados = await Promise.all([t.pedir(), t.pedir()]);
      expect(resultados.filter((r) => r.corpo["destino"] === "+" + equipe)).toHaveLength(1);
      expect(resultados.map((r) => r.corpo["transferir_agora"]).sort()).toEqual([false, true]);
      const lig = t.mundo.ligacoes[0]!;
      expect(lig.passouEquipe).toBe(true);
      expect((await t.pos({ conversa: lig.idExterno, equipe: true })).status).toBe(200);
      expect(lig.textoDepois).toBeNull();
      expect((await t.pedir()).corpo).toMatchObject({ destino: "", transferir_agora: false });
    },
  );

  it.each([{}, { agora: false }, { agora: "true" }, { agora: true, numero: "+5511900000003" }])(
    "passagem sem discar com %j",
    async (corpo) => {
      const t = await chamada();
      expect((await t.pedir(corpo)).corpo).toMatchObject({
        ok: true,
        transferir_agora: false,
        destino: "",
      });
    },
  );
  it.each([
    "hora",
    "domingo",
    "teste",
    "modo desconhecido",
    "banco",
    "linha",
    "mesmo número",
    "sem identificação",
    "reserva",
    "encerrada",
    "oposição",
    "destino bloqueado",
    "desligada ao passar",
    "equipe já assumiu",
  ])("mantém o Chat sem transferir quando %s", async (motivo) => {
    const t = await chamada(
      TWILIO,
      motivo === "mesmo número" ? NUMERO_ANA : equipe,
      motivo === "domingo",
    );
    const m = t.mundo;
    const lig = m.ligacoes[0]!;
    if (motivo === "hora") m.linha!.horario.semana.fim = 12;
    if (motivo === "teste") m.modoTeste = true;
    if (motivo === "modo desconhecido") m.modoTeste = null;
    if (motivo === "banco") m.falhas.add("oposicoesDe");
    if (motivo === "linha") t.linha.situacao = "desativando";
    if (motivo === "sem identificação") lig.numeroExterno = null;
    if (motivo === "reserva") lig.idExterno = "saida-" + lig.id;
    if (motivo === "encerrada") lig.status = "concluida";
    if (motivo === "oposição")
      await t.portas.banco.marcarOposicao({ origem: "voz", ligacaoId: lig.id });
    if (motivo === "destino bloqueado")
      await t.portas.banco.marcarOposicao({ origem: "equipe", numero: equipe, membroId: m.admin! });
    if (motivo === "desligada ao passar")
      m.ganchos["passarParaEquipe"] = () => {
        m.linha!.parametros.atualizadaEm = new Date(m.agoraMs + 10000).toISOString();
      };
    if (motivo === "equipe já assumiu") m.conversas.get(lig.conversaId)!.modo = "humano";
    expect((await t.pedir()).corpo).toMatchObject({
      ok: true,
      transferir_agora: false,
      destino: "",
    });
    expect(lig.passouEquipe).toBe(true);
  });
  it("lê o destino protegido só depois da revisão e não libera o telefone anterior", async () => {
    const t = await chamada();
    const ler = t.portas.banco.lerLinhaPorId;
    let trocou = false;
    t.portas.banco.lerLinhaPorId = async (id) => {
      if (!trocou) {
        trocou = true;
        await ligar(t, "5511900000003");
      }
      return ler(id);
    };
    expect((await t.pedir()).corpo).toMatchObject({ destino: "+5511900000003" });
  });
  it("a falta do destino permite corrigir ou desligar pelos Ajustes", async () => {
    const t = await chamada();
    delete t.linha.segredos.destinoEquipe;
    expect(await estadoLinhaLogica(CTX, t.portas)).toMatchObject({
      ok: true,
      estado: { linha: { transferenciaSemDestino: true } },
    });
    expect((await t.pedir()).corpo).toMatchObject({ destino: "", transferir_agora: false });
    expect((await ligar(t, null)).ok).toBe(true);
  });
  it("atualização incompleta do agente deixa pendência e só encaminha ao Chat", async () => {
    const t = await linhaAtiva();
    t.eleven.falhar("PATCH", "/convai/agents/", { status: 503 });
    expect(await ligar(t)).toMatchObject({
      ok: true,
      estado: { linha: { transferenciaPendente: true } },
    });
    const { v } = await t.inicio();
    const res = await t.ferramenta(
      "equipe",
      v!["secret__nina_sessao"]!,
      t.token,
      JSON.stringify({ agora: true }),
    );
    expect(res.corpo).toMatchObject({ destino: "", transferir_agora: false });
    expect(t.mundo.ligacoes[0]!.passouEquipe).toBe(true);
    expect(t.mundo.chamadas).not.toContain("resumirPedido");
  });
  it("avisa o motivo sem depender do fim do áudio e o pedido fica no Chat se o aviso falhar", async () => {
    const t = await chamada();
    expect((await t.pedir({ agora: true, motivo: "  Dúvida   de preço.  " })).corpo).toMatchObject({
      transferir_agora: true,
    });
    expect(t.mundo.ligacoes[0]!.resumo).toBe(
      "Pedido de atendimento por telefone. Dúvida de preço.",
    );
    const outro = await chamada();
    outro.mundo.falhas.add("resumirPedido");
    expect((await outro.pedir()).corpo).toMatchObject({ transferir_agora: true });
    expect(outro.mundo.ligacoes[0]!.passouEquipe).toBe(true);
  });
  it.each(["modo teste", "oposição", "fim da ligação", "devolver para a Nina"])(
    "não libera o número se mudar durante a conferência do agente (%s)",
    async (alteracao) => {
      const t = await chamada();
      const lig = t.mundo.ligacoes[0]!;
      const contexto = t.portas.nina.contexto;
      let alterou = false;
      t.portas.nina.contexto = async () => {
        const dados = await contexto();
        if (lig.passouEquipe) {
          alterou = true;
          if (alteracao === "modo teste") t.mundo.modoTeste = true;
          if (alteracao === "oposição")
            await t.portas.banco.marcarOposicao({ origem: "voz", ligacaoId: lig.id });
          if (alteracao === "fim da ligação") lig.status = "concluida";
          if (alteracao === "devolver para a Nina")
            t.mundo.conversas.get(lig.conversaId)!.modo = "nina";
        }
        return dados;
      };
      const r = await t.pedir();
      expect(alterou).toBe(true);
      expect(r.corpo).toMatchObject({ ok: true, destino: "", transferir_agora: false });
    },
  );

  it("nunca combina modo normal com a oposição liberada só depois de ativar o teste", async () => {
    const t = await chamada();
    const lig = t.mundo.ligacoes[0]!;
    await t.portas.banco.marcarOposicao({ origem: "voz", ligacaoId: lig.id });
    const modo = t.portas.nina.modoTeste;
    let mudou = false;
    let liberar!: () => void;
    const liberada = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    t.portas.nina.modoTeste = async () => {
      const inicial = await modo();
      t.mundo.modoTeste = true;
      t.mundo.oposicoes.clear();
      mudou = true;
      liberar();
      return inicial;
    };
    const oposicoes = t.portas.banco.oposicoesDe;
    t.portas.banco.oposicoesDe = async (numeros) => {
      // Aguarda a leitura do modo que já estava em andamento.
      await liberada;
      return oposicoes(numeros);
    };
    const r = await t.pedir();
    expect(mudou).toBe(true);
    expect(r.corpo).toMatchObject({ ok: true, transferir_agora: false, destino: "" });
    expect(lig.passouEquipe).toBe(true);
  });

  it("a indisponibilidade da revisão não libera o número nem desfaz o Chat", async () => {
    const t = await chamada();
    t.mundo.falhas.add("revisaoTransferencia");
    expect((await t.pedir()).corpo).toMatchObject({
      ok: true,
      destino: "",
      transferir_agora: false,
    });
    expect(t.mundo.ligacoes[0]!.passouEquipe).toBe(true);
  });

  it("Conferir linha exige o recurso de transferência enquanto a opção estiver ativa", async () => {
    const t = await chamada();
    const checar = vi.fn(async (op?: { transferencia?: boolean }) => !op?.transferencia);
    t.portas.edgePronta = checar;
    const r = await conferirLinhaLogica(CTX, t.portas);
    expect(checar).toHaveBeenCalledWith({ naHora: true, transferencia: true });
    expect(JSON.stringify(r)).toContain("Atualize as funções do servidor");
  });

  it("confere relógio e revisão após as consultas da transferência", async () => {
    const t = await chamada(TWILIO, equipe, false, Date.parse("2026-12-07T22:59:59.990Z"));
    t.linha.horario.semana.fim = 20;
    t.mundo.ganchos["passarParaEquipe"] = () => {
      t.mundo.agoraMs += 500;
    };
    expect((await t.pedir()).corpo).toMatchObject({ transferir_agora: false });
    const outro = await chamada();
    const teste = outro.portas.nina.modoTeste;
    outro.portas.nina.modoTeste = async () => {
      await ligar(outro, null);
      return teste();
    };
    expect((await outro.pedir()).corpo).toMatchObject({ transferir_agora: false });
  });
  it("só o administrador lê e altera. Desligar limpa o destino e a ferramenta, inclusive numa ligação em curso", async () => {
    const t = await chamada();
    const admin = t.mundo.admin;
    t.mundo.admin = null;
    const comum = await estadoLinhaLogica(CTX, t.portas);
    expect(comum.ok && comum.estado.linha).toBeTruthy();
    expect(JSON.stringify(comum)).not.toContain(equipe);
    expect((await ligar(t, null)).ok).toBe(false);
    t.mundo.admin = admin;
    expect((await ligar(t, "(11) 90000-0003")).ok).toBe(true);
    expect(t.linha.segredos.destinoEquipe).toBe("5511900000003");
    expect((await ligar(t, null)).ok).toBe(true);
    expect(t.linha.segredos.destinoEquipe).toBeUndefined();
    expect(t.eleven.estado.agentes.get(t.gemeo)!.config).toMatchObject({
      workflow: { nodes: { start_node: { type: "start", edge_order: [] } }, edges: {} },
      conversation_config: { agent: { prompt: { built_in_tools: { transfer_to_number: null } } } },
    });
    expect((await t.pedir()).corpo).toMatchObject({ destino: "", transferir_agora: false });
  });
  it("recusa SIP genérico, loop, número internacional, ferramenta trocada e perda da trava de gravação", async () => {
    const t = await linhaAtiva();
    expect((await ligar(await linhaAtiva(SIP_GENERICO))).ok).toBe(false);
    for (const n of [TWILIO.numero, "+14155550123", "sip:1234@example.com", ""])
      expect((await ligar(t, n)).ok).toBe(false);
    t.mundo.ganchos["gravarLinha"] = () => {
      t.linha.parametros.atualizadaEm = new Date(t.mundo.agoraMs + 3000).toISOString();
    };
    expect((await ligar(t)).ok).toBe(false);
    t.eleven.estado.ferramentas.get(t.linha.parametros.eleven.ferramentaEquipeId!)!.config = {
      name: "outra",
    };
    expect((await ligar(t)).ok).toBe(false);
    expect(t.linha.segredos.destinoEquipe).toBeUndefined();
  });
});

describe("as ferramentas (equipe e não ligar)", () => {
  it("equipe: a sessão da ligação passa para a equipe; outra linha e outro canal são recusados", async () => {
    const t = await linhaAtiva();
    const { v } = await t.inicio();
    const r = await t.ferramenta("equipe", v!["secret__nina_sessao"]!);
    expect(r).toMatchObject({
      status: 200,
      corpo: { ok: true, mensagem: MENSAGEM_EQUIPE_TELEFONE },
    });
    expect(t.mundo.ligacoes[0]!.passouEquipe).toBe(true);
    // assinada com o token de outra linha
    const lig = t.mundo.ligacoes[0]!;
    const alheia = await assinarSessao(
      "outro-token",
      ANA,
      lig.id,
      Math.floor(t.mundo.agoraMs / 1000),
    );
    expect((await t.ferramenta("equipe", alheia)).status).toBe(401);
    // a ligação de linha_id nulo (ou de outra linha), com a sessão desta linha
    const solta = novaLigacao(t.mundo, { linhaId: null, conversaId: ANA });
    const s2 = await assinarSessao(t.token, ANA, solta.id, Math.floor(t.mundo.agoraMs / 1000));
    expect((await t.ferramenta("equipe", s2)).status).toBe(401);
    expect(solta.passouEquipe).toBe(false);
    // Bearer errado
    expect((await t.ferramenta("equipe", v!["secret__nina_sessao"]!, "x")).status).toBe(401);
  });

  it("equipe e não ligar: cada recusa deixa o motivo no log, sem ids nem a sessão (v2.2)", async () => {
    const t = await linhaAtiva();
    const { v } = await t.inicio();
    const sessao = v!["secret__nina_sessao"]!;
    const erros = () => vi.mocked(console.error).mock.calls.map((c) => c.join(" "));
    // o Bearer errado
    expect((await t.ferramenta("equipe", sessao, "x")).status).toBe(401);
    expect(console.error).toHaveBeenCalledWith("linha_equipe", "bearer_recusado");
    // a sessão vazia: o início que estourou o teto não emite sessão (a r5 do teste real)
    expect((await t.ferramenta("equipe", "")).status).toBe(401);
    expect(console.error).toHaveBeenCalledWith("linha_equipe", "sessao_ausente");
    // a sessão adulterada ou vencida
    const adulterada = `${sessao.slice(0, -1)}${sessao.endsWith("0") ? "1" : "0"}`;
    expect((await t.ferramenta("equipe", adulterada)).status).toBe(401);
    expect(console.error).toHaveBeenCalledWith("linha_equipe", "sessao_recusada");
    // a ligação que não existe mais
    const lig = t.mundo.ligacoes[0]!;
    const sumida = await assinarSessao(
      t.token,
      lig.conversaId,
      "dddddddd-0000-4000-8000-00000000ffff",
      Math.floor(t.mundo.agoraMs / 1000),
    );
    expect((await t.ferramenta("equipe", sumida)).status).toBe(401);
    expect(console.error).toHaveBeenCalledWith("linha_equipe", "ligacao_nao_encontrada");
    // a ligação de outra linha
    const solta = novaLigacao(t.mundo, { linhaId: null, conversaId: lig.conversaId });
    const deOutra = await assinarSessao(
      t.token,
      lig.conversaId,
      solta.id,
      Math.floor(t.mundo.agoraMs / 1000),
    );
    expect((await t.ferramenta("equipe", deOutra)).status).toBe(401);
    expect(console.error).toHaveBeenCalledWith("linha_equipe", "ligacao_de_outra_linha");
    // o "não ligar" usa os mesmos códigos, com o rótulo dele
    expect((await t.ferramenta("nao-ligar", "")).corpo).toEqual({
      ok: true,
      resultado: "nao_registrado",
    });
    expect(console.error).toHaveBeenCalledWith("linha_nao_ligar", "sessao_ausente");
    // nada da sessão nem do token no log
    for (const e of erros()) {
      expect(e).not.toContain(sessao);
      expect(e).not.toContain(t.token);
      expect(e).not.toContain(lig.id);
    }
  });

  it("equipe: a conversa que já estava com a equipe responde ok, e só o banco fora é indisponível (revisão do PR #76)", async () => {
    const t = await linhaAtiva();
    const { v } = await t.inicio();
    const sessao = v!["secret__nina_sessao"]!;
    const lig = t.mundo.ligacoes[0]!;
    // a conversa já com a equipe: a RPC grava a passagem e devolve false (0024); não é falha
    t.mundo.conversas.get(lig.conversaId)!.modo = "humano";
    expect(await t.ferramenta("equipe", sessao)).toMatchObject({
      status: 200,
      corpo: { ok: true, mensagem: MENSAGEM_EQUIPE_JA_TELEFONE },
    });
    expect(lig.passouEquipe).toBe(true);
    // a mesma ligação de novo (já passou): ok também
    expect(await t.ferramenta("equipe", sessao)).toMatchObject({
      status: 200,
      corpo: { ok: true, mensagem: MENSAGEM_EQUIPE_JA_TELEFONE },
    });
    // o banco fora: indisponível de verdade
    t.mundo.falhas.add("passarParaEquipe");
    expect(await t.ferramenta("equipe", sessao)).toMatchObject({
      status: 503,
      corpo: { ok: false, erro: "indisponivel" },
    });
  });

  it("equipe: a conversa devolvida à Nina na mesma ligação não é dada como da equipe (revisão do PR #76, rodada 3)", async () => {
    const t = await linhaAtiva();
    const { v } = await t.inicio();
    const sessao = v!["secret__nina_sessao"]!;
    const lig = t.mundo.ligacoes[0]!;
    const conversa = t.mundo.conversas.get(lig.conversaId)!;
    expect(await t.ferramenta("equipe", sessao)).toMatchObject({
      status: 200,
      corpo: { ok: true, mensagem: MENSAGEM_EQUIPE_TELEFONE },
    });
    // a equipe devolve a conversa para a Nina, e a ferramenta é chamada de novo na mesma ligação:
    // a RPC não passa de novo (uma vez por ligação, 0024) e devolve false; a equipe não está com o
    // atendimento, e não há outro caminho do servidor para passar sem mudar o banco: não confirmado
    conversa.modo = "nina";
    // v2.2: a recusa traz o que falar e o que não prometer, como o ok (o teste real de 08/12/2026)
    expect(await t.ferramenta("equipe", sessao)).toEqual({
      status: 200,
      corpo: {
        ok: false,
        erro: "nao_confirmado",
        mensagem: MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE,
      },
    });
    expect(conversa.modo).toBe("nina");
    expect(lig.passouEquipe).toBe(true);
    // a equipe assume de novo (pela tela): aí a equipe está com o atendimento
    conversa.modo = "humano";
    expect(await t.ferramenta("equipe", sessao)).toMatchObject({
      status: 200,
      corpo: { ok: true, mensagem: MENSAGEM_EQUIPE_JA_TELEFONE },
    });
    // a leitura do modo que falha: indisponível
    conversa.modo = "nina";
    t.mundo.falhas.add("modoDaConversa");
    expect(await t.ferramenta("equipe", sessao)).toMatchObject({
      status: 503,
      corpo: { ok: false, erro: "indisponivel" },
    });
  });

  it("não ligar: registrado, ja_registrado; a genérica e a sessão recusada, nao_registrado", async () => {
    const t = await linhaAtiva();
    const vinc = await t.inicio();
    const s = vinc.v!["secret__nina_sessao"]!;
    expect((await t.ferramenta("nao-ligar", s)).corpo).toEqual({
      ok: true,
      resultado: "registrado",
    });
    expect((await t.ferramenta("nao-ligar", s)).corpo).toMatchObject({
      resultado: "ja_registrado",
    });
    expect(t.mundo.oposicoes.get(NUMERO_ANA)?.situacao).toBe("ativa");
    const gen = await t.inicio({ chamado: "+554899990000" });
    expect((await t.ferramenta("nao-ligar", gen.v!["secret__nina_sessao"]!)).corpo).toMatchObject({
      resultado: "nao_registrado",
    });
    expect((await t.ferramenta("nao-ligar", "sessao.ruim")).corpo).toMatchObject({
      resultado: "nao_registrado",
    });
    t.mundo.falhas.add("marcarOposicao");
    expect((await t.ferramenta("nao-ligar", s)).corpo).toMatchObject({
      resultado: "nao_registrado",
    });
  });
});

describe("o pós-chamada (seções 4 e 9.5)", () => {
  it("HMAC errado: 401; outro número, cabeçalho da Meta e evento desconhecido: ignorados", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const conv = t.mundo.ligacoes[0]!.idExterno;
    expect((await t.pos({ conversa: conv }, "pos", "hmac-errado")).status).toBe(401);
    expect((await t.pos({ conversa: conv, numeroId: "phnum_outro" })).corpo).toEqual({
      ignorado: true,
    });
    expect((await t.pos({ conversa: conv, semNumero: true })).corpo).toEqual({ ignorado: true });
    expect((await t.pos({ conversa: conv, doWhatsApp: true })).corpo).toEqual({ ignorado: true });
    expect(t.mundo.ligacoes[0]!.status).toBe("em_andamento");
  });

  it("U3: o conflito é descartado antes de qualquer busca", async () => {
    const t = await linhaAtiva();
    const casos: Partial<OpcoesPos>[] = [
      { direcao: null },
      { direcao: "inbound", ninaLigacao: "eeeeeeee-0000-4000-8000-000000000001" },
      { direcao: "outbound" },
    ];
    for (const c of casos) {
      t.mundo.chamadas.length = 0;
      expect((await t.pos({ conversa: "conv_x", ...c })).corpo).toEqual({ ignorado: true });
      expect(t.mundo.chamadas.filter((x) => x.startsWith("lerLigacao"))).toEqual([]);
    }
  });

  it("U3: a entrada recusada pelo limite, seguida do pós sem marcador: ignorado, nada gravado", async () => {
    const t = await linhaAtiva();
    t.mundo.recusaEntrada = "limite_por_dia";
    await t.inicio();
    t.mundo.recusaEntrada = null;
    const r = await t.pos({ conversa: "conv_teste_1" });
    expect(r.corpo).toEqual({ ignorado: true });
    expect(t.mundo.ligacoes).toHaveLength(0);
    expect(t.mundo.chamadas).not.toContain("encerrar");
  });

  it("evento de ligação de outro canal: ligacao_de_outro_canal, sem encerrar", async () => {
    const t = await linhaAtiva();
    novaLigacao(t.mundo, { canal: "whatsapp", linhaId: null, idExterno: "conv_wa" });
    expect((await t.pos({ conversa: "conv_wa" })).corpo).toEqual({ ignorado: true });
    expect(t.mundo.chamadas).not.toContain("encerrar");
  });

  it("Y5: a oposição, o encerrar e a decisão numa RPC só; o texto armado com a worker nova", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    t.mundo.chamadas.length = 0;
    const acordados = t.mundo.acordados;
    const r = await t.pos({ conversa: lig.idExterno, naoLigar: true });
    expect(r).toEqual({ status: 200, corpo: { ok: true } });
    const ordem = t.mundo.chamadas.filter((c) =>
      ["passarParaEquipe", "marcarOposicao", "encerrar", "posConcluir", "acordar"].includes(c),
    );
    expect(ordem).toEqual(["posConcluir", "acordar"]);
    expect(t.mundo.chamadas).toContain("edgePronta:naHora:nina-worker");
    expect(lig).toMatchObject({ status: "concluida", textoDepois: true, textoNumero: NUMERO_ANA });
    expect(t.mundo.oposicoes.get(NUMERO_ANA)?.situacao).toBe("ativa");
    // a RPC acordou com a bolha solta, e o pós acorda de novo
    expect(t.mundo.acordados).toBe(acordados + 2);
  });

  it("Y5: sem resposta da ferramenta, a tentativa no histórico também impede o envio que seria possível", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    expect(lig.passouEquipe).toBe(false);
    // O transcript traz só a chamada da ferramenta, sem resultado nem confirmação no banco.
    t.mundo.chamadas.length = 0;
    await t.pos({ conversa: lig.idExterno, equipe: true });
    const ordem = t.mundo.chamadas.filter((c) => ["passarParaEquipe", "posConcluir"].includes(c));
    expect(ordem).toEqual(["passarParaEquipe", "posConcluir"]);
    expect(t.mundo.chamadas).not.toContain("edgePronta:naHora:nina-worker");
    expect(lig).toMatchObject({
      status: "concluida",
      passouEquipe: true,
      textoDepois: null,
      textoNumero: null,
    });
  });

  it("com a conversa já com a equipe, o pós passa (a RPC devolve false) e não trava (revisão do PR #76)", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    t.mundo.conversas.get(lig.conversaId)!.modo = "humano";
    t.mundo.chamadas.length = 0;
    expect((await t.pos({ conversa: lig.idExterno, equipe: true })).status).toBe(200);
    const ordem = t.mundo.chamadas.filter((c) => ["passarParaEquipe", "posConcluir"].includes(c));
    expect(ordem).toEqual(["passarParaEquipe", "posConcluir"]);
    expect(lig).toMatchObject({ status: "concluida", passouEquipe: true, textoDepois: null });
  });

  it("a conversa devolvida à Nina durante a ligação: o pós não passa de novo nem a tira da Nina (revisão do PR #76, rodada 3)", async () => {
    const t = await linhaAtiva();
    const { v } = await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    await t.ferramenta("equipe", v!["secret__nina_sessao"]!);
    expect(lig.passouEquipe).toBe(true);
    t.mundo.conversas.get(lig.conversaId)!.modo = "nina";
    t.mundo.chamadas.length = 0;
    expect((await t.pos({ conversa: lig.idExterno, equipe: true })).status).toBe(200);
    // a passagem desta ligação já está gravada: o pós não chama a RPC, e a conversa fica com a Nina
    expect(t.mundo.chamadas).not.toContain("passarParaEquipe");
    expect(t.mundo.conversas.get(lig.conversaId)!.modo).toBe("nina");
    expect(lig.status).toBe("concluida");
  });

  it("a nina-worker velha ou sem resposta: o pós grava false (a decisão não fica pendente)", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    t.mundo.workerNaHora = false;
    expect((await t.pos({ conversa: lig.idExterno })).status).toBe(200);
    expect(lig).toMatchObject({ status: "concluida", textoDepois: false, textoNumero: null });
  });

  it("P2-7: a leitura do alcance que falha dá 500 e nada é decidido; o reenvio decide", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    t.mundo.falhas.add("destinoDoContato");
    t.mundo.chamadas.length = 0;
    expect((await t.pos({ conversa: lig.idExterno })).status).toBe(500);
    expect(t.mundo.chamadas).not.toContain("posConcluir");
    expect(lig).toMatchObject({ status: "em_andamento", textoDepois: null });
    t.mundo.falhas.delete("destinoDoContato");
    expect((await t.pos({ conversa: lig.idExterno })).corpo).toEqual({ ok: true });
    expect(lig).toMatchObject({ status: "concluida", textoDepois: true });
  });

  it("P2-7: a ligação que sumiu antes da RPC: 200 com log, sem 500", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    t.mundo.ganchos["posConcluir"] = () => {
      t.mundo.ligacoes.splice(0, 1);
    };
    const r = await t.pos({ conversa: lig.idExterno });
    expect(r).toEqual({ status: 200, corpo: { ignorado: true } });
    expect(console.error).toHaveBeenCalledWith("linha_pos_chamada", "pos_ligacao_sumiu");
  });

  it("sem canal de texto: grava false sem conferir a worker", async () => {
    const t = await linhaAtiva();
    t.mundo.conexao = null;
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    t.mundo.workerNaHora = false;
    await t.pos({ conversa: lig.idExterno });
    expect(lig.textoDepois).toBe(false);
    expect(t.mundo.chamadas).not.toContain("edgePronta:naHora:nina-worker");
  });

  it("Y5: queda antes da RPC (depois da equipe): 500, nada gravado; o reenvio fecha sem repetir a equipe", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    t.mundo.falhas.add("posConcluir");
    const r1 = await t.pos({ conversa: lig.idExterno, naoLigar: true, equipe: true });
    expect(r1.status).toBe(500);
    expect(lig).toMatchObject({ status: "em_andamento", passouEquipe: true, textoDepois: null });
    expect(t.mundo.oposicoes.size).toBe(0);
    t.mundo.falhas.delete("posConcluir");
    t.mundo.chamadas.length = 0;
    const r2 = await t.pos({ conversa: lig.idExterno, naoLigar: true, equipe: true });
    expect(r2.status).toBe(200);
    expect(t.mundo.chamadas).not.toContain("passarParaEquipe");
    expect(t.mundo.oposicoes.size).toBe(1);
    expect(lig.status).toBe("concluida");
  });

  it("Y5: queda depois da RPC (a resposta se perdeu): o reenvio não muda nada", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    expect((await t.pos({ conversa: lig.idExterno, naoLigar: true })).status).toBe(200);
    const antes = structuredClone(lig);
    const acordados = t.mundo.acordados;
    expect((await t.pos({ conversa: lig.idExterno, status: "failed" })).status).toBe(200);
    expect(lig).toEqual(antes);
    expect(t.mundo.oposicoes.size).toBe(1);
    // a bolha não é solta de novo (só o acordar do pós)
    expect(t.mundo.acordados).toBe(acordados + 1);
  });

  it("Y5: o pós que chega depois dos 30 min do fim grava false, para qualquer chamador", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    // fechada sem decisão há 31 min (o marco estável do fim, nunca o atualizado_em)
    lig.status = "concluida";
    lig.marcoFimEm = new Date(t.mundo.agoraMs - 31 * 60_000).toISOString();
    lig.atualizadoEm = new Date(t.mundo.agoraMs).toISOString();
    expect((await t.pos({ conversa: lig.idExterno })).status).toBe(200);
    expect(lig).toMatchObject({ textoDepois: false, textoNumero: null });
  });

  it("Y5: o primeiro pós de uma ligação aberta há 70 min fecha com o marco no teto de 32 min e grava false", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    const inicio = Date.parse(lig.iniciadaEm);
    const acordados = t.mundo.acordados;
    // o pós (o reenvio esgotado e retomado) chega 70 min depois do início, sem nada antes
    t.mundo.agoraMs = inicio + 70 * 60_000;
    expect((await t.pos({ conversa: lig.idExterno })).status).toBe(200);
    // o marco não é "agora": fica no início mais 32 min, e o prazo de 30 min já venceu
    expect(lig.marcoFimEm).toBe(new Date(inicio + 32 * 60_000).toISOString());
    expect(lig).toMatchObject({ status: "concluida", textoDepois: false, textoNumero: null });
    // nenhuma bolha solta (só o acordar do pós)
    expect(t.mundo.acordados).toBe(acordados + 1);
  });

  it("saída: confirma a reserva desta linha pela nina_ligacao e fecha; a de outra linha não", async () => {
    const t = await linhaAtiva();
    const reserva = novaLigacao(t.mundo, {
      direcao: "saida",
      conversaId: ANA,
      numeroExterno: NUMERO_ANA,
    });
    reserva.idExterno = `saida-${reserva.id}`;
    const r = await t.pos({ conversa: "conv_saida", direcao: "outbound", ninaLigacao: reserva.id });
    expect(r.corpo).toEqual({ ok: true });
    expect(reserva).toMatchObject({ idExterno: "conv_saida", status: "concluida" });
    expect(reserva.idChamada).toBe("CA0000000000000000000000000000000b");
    const alheia = novaLigacao(t.mundo, { direcao: "saida", linhaId: null });
    alheia.idExterno = `saida-${alheia.id}`;
    const r2 = await t.pos({ conversa: "conv_s2", direcao: "outbound", ninaLigacao: alheia.id });
    expect(r2.corpo).toEqual({ ignorado: true });
    expect(alheia.status).toBe("em_andamento");
  });

  it("pós de ligação em curso com a linha desativando: aceito com os segredos dela", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    t.mundo.linha!.situacao = "desativando";
    expect((await t.pos({ conversa: lig.idExterno })).corpo).toEqual({ ok: true });
    expect(lig.status).toBe("concluida");
    // a linha que saiu: 404
    t.mundo.linha = null;
    expect((await t.pos({ conversa: lig.idExterno })).status).toBe(404);
  });
});

describe("call_initiation_failure", () => {
  it("pelo conversation_id: fecha como não completada, sem aviso, e acorda o worker", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    const acordados = t.mundo.acordados;
    const antes = t.mundo.chamadas.length;
    expect((await t.pos({ conversa: lig.idExterno }, "falha")).corpo).toEqual({ ok: true });
    expect(lig.status).toBe("nao_completada");
    expect(t.mundo.acordados).toBe(acordados + 1);
    // spec v6, seção 9.5: pela telefone_pos_concluir, com o marco e sem decisão
    expect(t.mundo.chamadas.slice(antes)).toContain("posConcluir");
    expect(t.mundo.chamadas.slice(antes)).not.toContain("encerrar");
    expect(lig.marcoFimEm).not.toBeNull();
    expect(lig.textoDepois).toBeNull();
  });

  it("pela nina_ligacao do corpo, e pela da conversa na ElevenLabs; sem correlação, ignora", async () => {
    const t = await linhaAtiva();
    const r1 = novaLigacao(t.mundo, { direcao: "saida", conversaId: ANA });
    r1.idExterno = `saida-${r1.id}`;
    await t.pos({ conversa: "conv_f1", direcao: "outbound", ninaLigacao: r1.id }, "falha");
    expect(r1).toMatchObject({ status: "nao_completada", idExterno: "conv_f1" });
    // a variável só na conversa da ElevenLabs
    const r2 = novaLigacao(t.mundo, { direcao: "saida", conversaId: ANA });
    r2.idExterno = `saida-${r2.id}`;
    t.eleven.estado.conversas.set("conv_f2", {
      conversation_initiation_client_data: { dynamic_variables: { nina_ligacao: r2.id } },
    });
    await t.pos({ conversa: "conv_f2", direcao: "outbound" }, "falha");
    expect(r2.status).toBe("nao_completada");
    // nunca pelo número
    const r3 = novaLigacao(t.mundo, { direcao: "saida", numeroExterno: NUMERO_ANA });
    r3.idExterno = `saida-${r3.id}`;
    expect((await t.pos({ conversa: "conv_f3", direcao: "outbound" }, "falha")).corpo).toEqual({
      ignorado: true,
    });
    expect(r3.status).toBe("em_andamento");
  });

  it("P2-7: sem o phone_number_id, correlaciona; com o de outro número, ignora", async () => {
    const t = await linhaAtiva();
    const r1 = novaLigacao(t.mundo, { direcao: "saida", conversaId: ANA });
    r1.idExterno = `saida-${r1.id}`;
    const outro = await t.pos(
      { conversa: "conv_g1", direcao: "outbound", ninaLigacao: r1.id, numeroId: "phnum_outro" },
      "falha",
    );
    expect(outro.corpo).toEqual({ ignorado: true });
    expect(r1.status).toBe("em_andamento");
    // a conversa lida da ElevenLabs também confere o número que trouxer
    t.eleven.estado.conversas.set("conv_g2", {
      metadata: { phone_call: { phone_number_id: "phnum_outro" } },
      conversation_initiation_client_data: { dynamic_variables: { nina_ligacao: r1.id } },
    });
    expect((await t.pos({ conversa: "conv_g2", direcao: "outbound" }, "falha")).corpo).toEqual({
      ignorado: true,
    });
    expect(r1.status).toBe("em_andamento");
    // o mesmo evento sem número: fecha
    await t.pos({ conversa: "conv_g1", direcao: "outbound", ninaLigacao: r1.id }, "falha");
    expect(r1).toMatchObject({ status: "nao_completada", idExterno: "conv_g1" });
  });

  it("P2-7: a direção ou a nina_ligacao que não batem com a ligação achada: conflito", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const entrada = t.mundo.ligacoes[0]!;
    const outra = "eeeeeeee-0000-4000-8000-000000000009";
    const casos = [
      { direcao: "outbound" as const },
      { direcao: "inbound" as const, ninaLigacao: outra },
      { ninaLigacao: outra },
    ];
    for (const c of casos) {
      expect((await t.pos({ conversa: entrada.idExterno, ...c }, "falha")).corpo).toEqual({
        ignorado: true,
      });
      expect(entrada.status).toBe("em_andamento");
    }
    expect(console.error).toHaveBeenCalledWith("linha_pos_chamada", "pos_conflito");
  });
});

describe("o contrato final do pós (PR 1: a linha, o uuid e o id)", () => {
  it("a entrada vai com a linha do caminho e o id, sem o uuid; a saída, com o uuid e o id confirmado", async () => {
    const t = await linhaAtiva();
    const espia = vi.spyOn(t.portas.banco, "posConcluir");
    await t.inicio();
    const entrada = t.mundo.ligacoes[0]!;
    await t.pos({ conversa: entrada.idExterno });
    expect(espia.mock.calls[0]![0]).toMatchObject({
      linhaId: t.linha.id,
      ligacaoId: null,
      idExterno: entrada.idExterno,
    });
    const reserva = novaLigacao(t.mundo, {
      direcao: "saida",
      conversaId: ANA,
      numeroExterno: NUMERO_ANA,
    });
    reserva.idExterno = `saida-${reserva.id}`;
    await t.pos({ conversa: "conv_saida", direcao: "outbound", ninaLigacao: reserva.id });
    expect(espia.mock.calls[1]![0]).toMatchObject({
      linhaId: t.linha.id,
      ligacaoId: reserva.id,
      idExterno: "conv_saida",
    });
    // a falha de início da reserva confirmada também vai pelo uuid e pelo id
    const r2 = novaLigacao(t.mundo, { direcao: "saida", conversaId: ANA });
    r2.idExterno = `saida-${r2.id}`;
    await t.pos({ conversa: "conv_f9", direcao: "outbound", ninaLigacao: r2.id }, "falha");
    expect(espia.mock.calls[2]![0]).toMatchObject({
      linhaId: t.linha.id,
      ligacaoId: r2.id,
      idExterno: "conv_f9",
    });
  });

  it("o que a RPC não grava é definitivo: 200 ignorado, sem acordar e sem pedir reenvio", async () => {
    for (const decisao of ["nao_encontrada", "ligacao_de_outro_canal", "id_divergente"] as const) {
      for (const tipo of ["pos", "falha"]) {
        const t = await linhaAtiva();
        await t.inicio();
        const lig = t.mundo.ligacoes[0]!;
        vi.spyOn(t.portas.banco, "posConcluir").mockResolvedValueOnce(decisao);
        const acordar = vi.spyOn(t.portas.nina, "acordar");
        const r = await t.pos({ conversa: lig.idExterno }, tipo);
        expect(r).toEqual({ status: 200, corpo: { ignorado: true } });
        expect(acordar).not.toHaveBeenCalled();
        const motivo =
          decisao !== "nao_encontrada"
            ? decisao
            : tipo === "pos"
              ? "pos_ligacao_sumiu"
              : "linha_falha_sem_ligacao";
        expect(console.error).toHaveBeenCalledWith("linha_pos_chamada", motivo);
      }
    }
  });

  it("AA1: o modo teste ligado entre o início e o pós: fora_do_teste, false e a promessa no log", async () => {
    const t = await linhaAtiva();
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    const acordados = t.mundo.acordados;
    // o modo teste liga depois do início, com outro número da ficha na lista (não vale)
    t.mundo.modoTeste = true;
    t.mundo.listaTeste = ["5548999990000"];
    expect((await t.pos({ conversa: lig.idExterno })).corpo).toEqual({ ok: true });
    expect(lig).toMatchObject({ status: "concluida", textoDepois: false, textoNumero: null });
    expect(console.error).toHaveBeenCalledWith("linha_pos_chamada", "telefone_texto_fora_do_teste");
    // nada armado (só o acordar do pós)
    expect(t.mundo.acordados).toBe(acordados + 1);
    // com o número na lista, a próxima arma
    t.mundo.listaTeste = [NUMERO_ANA];
    await t.inicio();
    const outra = t.mundo.ligacoes[1]!;
    await t.pos({ conversa: outra.idExterno });
    expect(outra).toMatchObject({ textoDepois: true, textoNumero: NUMERO_ANA });
  });

  it("P1-9: a janela desta conexão vence entre a leitura do servidor e a RPC: sem_janela, false", async () => {
    const t = await linhaAtiva();
    t.mundo.conexao = { ...META, gateway: "meta", oficial: true };
    await t.inicio();
    const lig = t.mundo.ligacoes[0]!;
    const ana = t.mundo.conversas.get(ANA)!;
    // P2-22: o identificador e a fala com a conexão, explícitos
    const cx = t.mundo.conexao.id;
    ana.identificadores = [{ valor: NUMERO_ANA, conexaoId: cx }];
    ana.falasDoLead = [{ conexaoId: cx, em: new Date(t.mundo.agoraMs - 60_000).toISOString() }];
    t.mundo.ganchos["posConcluir"] = () => {
      ana.falasDoLead = [
        { conexaoId: cx, em: new Date(t.mundo.agoraMs - 25 * 3_600_000).toISOString() },
      ];
    };
    expect((await t.pos({ conversa: lig.idExterno })).corpo).toEqual({ ok: true });
    expect(lig).toMatchObject({ status: "concluida", textoDepois: false });
    expect(console.error).toHaveBeenCalledWith("linha_pos_chamada", "telefone_texto_sem_janela");
  });
});

describe("Ramal da equipe na Nina", () => {
  const origem = "https://nina.example.com";
  const aba = "aaaaaaaa-4444-4111-8000-cccccccccccc";
  const segunda = "bbbbbbbb-4444-4111-8000-cccccccccccc";

  async function preparar(form: FormularioLinha = ZADARMA) {
    const t = await linhaAtiva(form);
    const membroId = t.mundo.ativo!;
    const entrada = { ramal: "102", membroId, chave: "chave-privada", segredo: "segredo-privado" };
    const api = { desvio: "off", usuario: "123456-100", dominio: "nina.example.com" };
    const eleven = t.portas.http!.fetch!;
    t.portas.http!.fetch = async (url, init) => {
      const u = new URL(url);
      if (u.hostname !== "api.zadarma.com") {
        const r = await eleven(url, init);
        if (u.pathname.endsWith("/phone-numbers/" + t.linha.idExterno) && init?.method === "GET")
          return Response.json({
            ...(await r.json()),
            outbound_trunk: { address: "pbx.zadarma.com", username: api.usuario },
          });
        return r;
      }
      const ok = (dados: object) => Response.json({ status: "success", ...dados });
      switch (u.pathname) {
        case "/v1/pbx/internal/":
          return ok({ pbx_id: 123456, numbers: [100, 102, 103] });
        case "/v1/pbx/redirection/":
          return ok({
            pbx_id: 123456,
            pbx_name: u.searchParams.get("pbx_number"),
            current_status: api.desvio,
          });
        case "/v1/webrtc/":
          return ok({ is_exists: true, domains: [api.dominio] });
        case "/v1/webrtc/get_key/":
          return ok({ key: "temporaria" });
        default:
          throw new Error("Consulta inesperada");
      }
    };
    const salvar = (
      navegador: { ramal: string; membroId: string; chave?: string; segredo?: string } = entrada,
      de = origem,
    ) =>
      salvarAjustesLinhaLogica(
        CTX,
        lerEntradaAjustesLinha({ linhaId: t.linha.id, campos: { navegador } }),
        t.portas,
        de,
      );
    let sequencia = 0;
    const proxima = () => ++sequencia;
    const sessao = (acao: string, id = aba, de = origem) =>
      ramalLogica(
        CTX,
        lerEntradaRamal({
          acao,
          aba: id,
          membroId,
          sequencia: acao === "livre" || acao === "ocupado" ? proxima() : undefined,
        }),
        de,
        t.portas,
      );
    const iniciar = async () => {
      const { v } = await t.inicio();
      expect(v?.["nina_destino_equipe"]).toBe("");
      return () =>
        t.ferramenta(
          "equipe",
          v!["secret__nina_sessao"]!,
          t.token,
          JSON.stringify({ agora: true }),
        );
    };
    return { ...t, api, entrada, salvar, sessao, iniciar, proxima };
  }

  async function pronto() {
    const t = await preparar();
    expect(await t.salvar()).toMatchObject({
      ok: true,
      estado: { linha: { navegador: { ramal: "102" } } },
    });
    expect(await t.sessao("abrir")).toEqual({
      estado: "aberto",
      login: "123456-102",
      chave: "temporaria",
    });
    expect(await t.sessao("livre")).toEqual({ estado: "ok" });
    return t;
  }

  it("salva o destino fechado, sincroniza o fluxo da voz e só entrega o URI depois do Chat", async () => {
    const t = await pronto();
    const mostrar = JSON.stringify(await estadoLinhaLogica(CTX, t.portas));
    for (const valor of [t.entrada.chave, t.entrada.segredo, aba, "123456-100", "temporaria"]) {
      expect(mostrar).not.toContain(valor);
      expect(JSON.stringify(t.linha)).not.toContain(valor);
    }
    const config = t.eleven.estado.agentes.get(t.gemeo)!.config;
    expect(config).toMatchObject({
      workflow: {
        nodes: {
          equipe: {
            transfer_destination: {
              type: "sip_uri_dynamic_variable",
              sip_uri: "nina_destino_equipe",
            },
            transfer_type: "sip_refer",
          },
        },
      },
    });
    expect(JSON.stringify(config)).not.toContain("sip:102@");
    expect(lerLinhaGravada(t.linha.parametros)?.presencaRamal).toEqual(
      t.linha.parametros.presencaRamal,
    );
    const pedir = await t.iniciar();
    const tentativas = await Promise.all([pedir(), pedir()]);
    expect(tentativas.filter((r) => r.corpo["destino"] === "sip:102@pbx.zadarma.com")).toHaveLength(
      1,
    );
    const lig = t.mundo.ligacoes[0]!;
    expect(lig.passouEquipe).toBe(true);
    expect(t.linha.parametros.presencaRamal?.reservadoAte).toBeGreaterThan(t.mundo.agoraMs);
    expect((await t.sessao("livre")).estado).toBe("ok");
    expect(t.linha.parametros.presencaRamal?.reservadoAte).toBeGreaterThan(t.mundo.agoraMs);
    await t.sessao("ocupado");
    await t.sessao("livre");
    expect(t.linha.parametros.presencaRamal?.reservadoAte).toBe(0);
    await t.pos({ conversa: lig.idExterno, equipe: true });
    expect(lig.textoDepois).toBeNull();
  });

  it("só aceita o toque da aba que recebeu a transferência, mesmo após o pós", async () => {
    const t = await pronto();
    const pedir = await t.iniciar();
    expect((await pedir()).corpo["transferir_agora"]).toBe(true);
    const lig = t.mundo.ligacoes[0]!;
    const toque = crypto.randomUUID();
    const prova = "b".repeat(64);
    const membroId = t.entrada.membroId;
    const chamadas: unknown[] = [];
    const ctx = {
      ...CTX,
      supabase: {
        rpc: async (...args: unknown[]) => {
          chamadas.push(args);
          return { data: true, error: null };
        },
      },
    } as unknown as typeof CTX;
    const acao = (acao: string, id = toque, tab = aba) =>
      ramalLogica(
        ctx,
        lerEntradaRamal({
          acao,
          membroId,
          aba: tab,
          toque: id,
          origem: prova,
          sequencia: t.proxima(),
        }),
        origem,
        t.portas,
      );
    expect(await acao("assumir")).toEqual({ estado: "chat", assumiu: false });
    expect(await acao("ocupado")).toEqual({ estado: "ok" });
    expect(lerLinhaGravada(t.linha.parametros)?.presencaRamal).toMatchObject({
      toque,
      pedido: { ligacao: lig.id, membro: membroId },
    });
    await t.sessao("ocupado");
    await t.pos({ conversa: lig.idExterno, equipe: true });
    expect(await acao("assumir", toque, segunda)).toEqual({ estado: "oculto" });
    expect(await acao("assumir", crypto.randomUUID())).toEqual({ estado: "chat", assumiu: false });
    expect(chamadas).toHaveLength(0);
    expect(await acao("assumir")).toEqual({ estado: "chat", assumiu: true });
    expect(chamadas).toEqual([
      [
        "telefone_assumir_ramal",
        { p_linha: t.linha.id, p_aba: aba, p_toque: toque, p_origem: prova },
      ],
    ]);
    await t.sessao("livre");
    expect(t.linha.parametros.presencaRamal?.toque).toBeUndefined();
    expect(t.linha.parametros.presencaRamal?.pedido).toBeUndefined();
    expect(await acao("assumir")).toEqual({ estado: "chat", assumiu: false });
    expect(chamadas).toHaveLength(1);
  });

  it("uma renovação perdida que termina depois da repetição e do toque não apaga a espera", async () => {
    const t = await pronto();
    const membroId = t.entrada.membroId;
    const toque = crypto.randomUUID();
    const repetir = (acao: string, sequencia: number) =>
      ramalLogica(
        CTX,
        lerEntradaRamal({ acao, membroId, aba, sequencia, toque }),
        origem,
        t.portas,
      );
    const pedir = await t.iniciar();
    const banco = t.portas.banco;
    const gravar = banco.gravarLinha;
    banco.gravarLinha = async (...args) => {
      banco.gravarLinha = gravar;
      expect(await repetir("livre", 2)).toEqual({ estado: "ok" });
      expect((await pedir()).corpo["transferir_agora"]).toBe(true);
      expect(await repetir("ocupado", 3)).toEqual({ estado: "ok" });
      return gravar(...args);
    };
    expect(await repetir("livre", 2)).toEqual({ estado: "erro" });
    const antes = structuredClone(t.linha.parametros);
    expect(lerLinhaGravada(antes)?.presencaRamal).toMatchObject({
      sequencia: 3,
      estado: "ocupado",
      toque,
      pedido: { membro: membroId },
    });
    t.mundo.agoraMs += 1500;
    expect(await repetir("livre", 2)).toEqual({ estado: "erro" });
    expect(await repetir("ocupado", 3)).toEqual({ estado: "ok" });
    expect(t.linha.parametros).toEqual(antes);
    expect(await repetir("livre", 4)).toEqual({ estado: "ok" });
    expect(await repetir("ocupado", 3)).toEqual({ estado: "erro" });
    expect(t.linha.parametros.presencaRamal).toMatchObject({
      sequencia: 4,
      estado: "livre",
      reservadoAte: 0,
    });
    expect(t.linha.parametros.presencaRamal?.toque).toBeUndefined();
    for (const sequencia of [undefined, 0, -1, 1.1, "2", Number.MAX_SAFE_INTEGER + 1])
      expect(() => lerEntradaRamal({ acao: "livre", membroId, aba, sequencia })).toThrow();
  });

  it.each(["sinal", "reserva"])(
    "preserva o toque e a aba quando o primeiro a gravar é %s",
    async (primeiro) => {
      const t = await pronto();
      const pedir = await t.iniciar();
      const banco = t.portas.banco;
      const gravar = banco.gravarLinha;
      let enviado = false;
      const sinal = async () => expect(await t.sessao("livre")).toEqual({ estado: "ok" });
      const reservar = async () => {
        expect((await pedir()).corpo).toMatchObject({
          destino: "sip:102@pbx.zadarma.com",
          transferir_agora: true,
        });
      };
      banco.gravarLinha = async (...args) => {
        banco.gravarLinha = gravar;
        enviado = true;
        if (primeiro === "sinal") await sinal();
        else await reservar();
        return gravar(...args);
      };
      if (primeiro === "sinal") await reservar();
      else await sinal();
      expect(enviado).toBe(true);
      expect(t.linha.parametros.presencaRamal?.reservadoAte).toBeGreaterThan(t.mundo.agoraMs);
      t.mundo.agoraMs += 20000;
      await sinal();
      expect(t.linha.parametros.presencaRamal?.reservadoAte).toBeGreaterThan(t.mundo.agoraMs);
    },
  );

  it.each(["sinal", "ocupado", "oposicao", "modo teste", "sair", "novo toque"])(
    "confere o conjunto inteiro se a revisão mudar depois da reserva (%s)",
    async (caso) => {
      const t = await pronto();
      const pedir = await t.iniciar();
      const banco = t.portas.banco;
      const revisar = banco.revisaoTransferencia;
      let repeticoes = 0;
      banco.revisaoTransferencia = async (...args) => {
        repeticoes++;
        const r = await revisar(...args);
        if (repeticoes === 1) {
          t.mundo.agoraMs += 20000;
          expect(await t.sessao("livre")).toEqual({ estado: "ok" });
          if (caso === "ocupado" || caso === "novo toque") await t.sessao("ocupado");
          if (caso === "novo toque") await t.sessao("livre");
          if (caso === "sair") await t.sessao("sair");
          if (caso === "modo teste") t.mundo.modoTeste = true;
          if (caso === "oposicao")
            await banco.marcarOposicao({ origem: "voz", ligacaoId: t.mundo.ligacoes[0]!.id });
        }
        return r;
      };
      const { corpo } = await pedir();
      expect(corpo).toMatchObject({
        transferir_agora: caso === "sinal",
        destino: caso === "sinal" ? "sip:102@pbx.zadarma.com" : "",
      });
      if (caso === "sinal") expect(repeticoes).toBe(4);
      else expect(t.linha.parametros.presencaRamal?.pedido).toBeUndefined();
      expect(t.mundo.ligacoes[0]!.passouEquipe).toBe(true);
    },
  );

  it.each(["ocupado", "sair"] as const)(
    "perde a reserva se a aba marcar %s ao mesmo tempo",
    async (acao) => {
      const t = await pronto();
      const pedir = await t.iniciar();
      const banco = t.portas.banco;
      const gravar = banco.gravarLinha;
      banco.gravarLinha = async (...args) => {
        banco.gravarLinha = gravar;
        expect((await t.sessao(acao)).estado).toBe("ok");
        return gravar(...args);
      };
      expect((await pedir()).corpo).toMatchObject({ destino: "", transferir_agora: false });
      expect(t.mundo.ligacoes[0]!.passouEquipe).toBe(true);
      expect(t.linha.parametros.presencaRamal?.estado).toBe(
        acao === "sair" ? undefined : "ocupado",
      );
    },
  );

  it.each([
    "ocupado",
    "desconectado",
    "expirado",
    "sem registro",
    "desvio",
    "outro membro",
    "modo teste",
    "oposição",
    "reserva concorrente",
  ])("retém o pedido no Chat sem divulgar o ramal (%s)", async (caso) => {
    const t = await pronto();
    const pedir = await t.iniciar();
    if (caso === "ocupado") await t.sessao("ocupado");
    if (caso === "desconectado") await t.sessao("sair");
    if (caso === "expirado") t.mundo.agoraMs += VALIDADE_MS + 1;
    if (caso === "sem registro") {
      await t.sessao("sair");
      await t.sessao("abrir");
    }
    if (caso === "desvio") t.api.desvio = "on";
    if (caso === "outro membro") t.mundo.ativo = ANA;
    if (caso === "modo teste") t.mundo.modoTeste = true;
    if (caso === "oposição")
      await t.portas.banco.marcarOposicao({ origem: "voz", ligacaoId: t.mundo.ligacoes[0]!.id });
    if (caso === "reserva concorrente") t.portas.banco.gravarLinha = async () => false;
    expect((await pedir()).corpo).toMatchObject({ destino: "", transferir_agora: false });
    expect(t.mundo.ligacoes[0]!.passouEquipe).toBe(true);
  });

  it("membro, sessão e domínio precisam coincidir e só uma aba pode ficar disponível", async () => {
    const t = await pronto();
    expect(await t.sessao("consultar")).toEqual({ estado: "disponivel" });
    expect(await t.sessao("abrir", segunda)).toEqual({ estado: "ocupado" });
    for (const acao of ["livre", "ocupado", "sair"])
      expect(await t.sessao(acao, segunda)).toEqual({ estado: "oculto" });
    expect((await t.sessao("consultar", aba, "https://outra.example.com")).estado).toBe("oculto");
    t.mundo.admin = null;
    expect(JSON.stringify(await estadoLinhaLogica(CTX, t.portas))).not.toContain("navegador");
    t.mundo.ativo = ANA;
    expect(await t.sessao("abrir")).toEqual({ estado: "oculto" });
    t.mundo.ativo = t.entrada.membroId;
    t.mundo.agoraMs += VALIDADE_MS + 1;
    expect((await t.sessao("livre")).estado).toBe("erro");
    expect((await t.sessao("abrir", segunda)).estado).toBe("aberto");
    expect((await t.sessao("sair")).estado).toBe("oculto");
    expect((await t.sessao("livre", segunda)).estado).toBe("ok");
  });

  it("troca de ramal reaproveita as chaves e invalida a aba. Trocar por celular limpa o ramal", async () => {
    const t = await pronto();
    const editar = (transferencia: string | null) =>
      salvarAjustesLinhaLogica(CTX, { linhaId: t.linha.id, campos: { transferencia } }, t.portas);
    expect((await t.salvar({ ramal: "103", membroId: t.entrada.membroId })).ok).toBe(true);
    expect(t.mundo.ramalWeb?.ramal).toBe("103");
    expect(t.linha.parametros.presencaRamal).toBeUndefined();
    expect((await t.sessao("livre")).estado).toBe("oculto");
    expect((await editar("5511900000002")).ok).toBe(true);
    expect(t.mundo.ramalWeb).toBeNull();
    expect(t.linha.segredos.destinoEquipe).toBe("5511900000002");
    expect((await t.salvar()).ok).toBe(true);
    expect(t.linha.segredos.destinoEquipe).toBeUndefined();
    expect((await editar(null)).ok).toBe(true);
    expect(t.mundo.ramalWeb).toBeNull();
    expect(t.linha.parametros.transferencia).toBeUndefined();
  });

  it("recusa ramal da Nina, domínio estranho, membro inativo, segredos incompletos e pacote anterior", async () => {
    const t = await preparar();
    for (const ramal of ["100", "sip:102@pbx.zadarma.com", "102\r\n@", "999"])
      expect((await t.salvar({ ...t.entrada, ramal })).ok).toBe(false);
    expect((await t.salvar({ ...t.entrada, segredo: "" })).ok).toBe(false);
    expect((await t.salvar({ ...t.entrada, membroId: ANA })).ok).toBe(false);
    expect((await t.salvar(t.entrada, "http://nina.example.com")).ok).toBe(false);
    expect((await t.salvar(t.entrada, "https://invalido.example.com")).ok).toBe(false);
    t.portas.edgePronta = async (o) => !o?.navegador;
    expect((await t.salvar()).ok).toBe(false);
    expect(t.mundo.ramalWeb).toBeNull();
    expect(() =>
      lerEntradaAjustesLinha({
        linhaId: t.linha.id,
        campos: { transferencia: null, navegador: t.entrada },
      }),
    ).toThrow();
    expect((await (await preparar(TWILIO)).salvar()).ok).toBe(false);
  });
});
