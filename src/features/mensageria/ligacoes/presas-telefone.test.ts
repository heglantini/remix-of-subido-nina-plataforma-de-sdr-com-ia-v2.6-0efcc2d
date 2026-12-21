// @vitest-environment node
// As presas com a telefonia (spec, seção 9.6, com a Y5 da revisão 5): a ligação
// por telefone presa em "em andamento" fecha pela telefone_pos_concluir (a porta do dublê), sem o
// aviso de falha, sem o rearme e sem o texto depois; os gêmeos da linha entram na lista; sem as
// portas, nada muda. As do WhatsApp seguem pelo banco.server de sempre (o mock abaixo).
import { beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({
  tabelas: {} as Record<string, Record<string, unknown>[]>,
  encerradas: [] as string[],
  avisos: [] as string[],
  equipe: [] as string[],
  rearmes: [] as string[],
  toques: 0,
}));
vi.mock("@/integrations/supabase/client.server", () => {
  type Linha = Record<string, unknown>;
  // só os filtros que as presas usam; o or (a nova tentativa do aviso) não filtra aqui
  const consulta = (tabela: string) => {
    const filtros: ((r: Linha) => boolean)[] = [];
    let colunas: string[] | null = null;
    let teto = Infinity;
    const resposta = async () => {
      const linhas = (banco.tabelas[tabela] ?? [])
        .filter((r) => filtros.every((f) => f(r)))
        .sort((a, b) => (String(a["iniciada_em"]) < String(b["iniciada_em"]) ? -1 : 1))
        .slice(0, teto);
      const data = colunas
        ? linhas.map((r) => Object.fromEntries(colunas!.map((k) => [k, r[k] ?? null])))
        : linhas;
      return { data, error: null };
    };
    const c: Record<string, unknown> = {};
    const add = (f: (r: Linha) => boolean) => {
      filtros.push(f);
      return c;
    };
    c["select"] = (lista: string) => {
      colunas = lista.split(",").map((k) => k.trim());
      return c;
    };
    c["order"] = () => c;
    c["eq"] = (k: string, v: unknown) => add((r) => r[k] === v);
    c["is"] = (k: string, v: unknown) => add((r) => (r[k] ?? null) === v);
    c["gte"] = (k: string, v: string) => add((r) => r[k] != null && String(r[k]) >= v);
    c["lt"] = (k: string, v: string) => add((r) => r[k] != null && String(r[k]) < v);
    c["in"] = (k: string, v: unknown[]) => add((r) => v.includes(r[k]));
    c["not"] = (k: string) => add((r) => (r[k] ?? null) !== null);
    c["or"] = () => c;
    c["limit"] = (n: number) => {
      teto = n;
      return resposta();
    };
    c["then"] = (ok: (v: unknown) => unknown) => resposta().then(ok);
    return c;
  };
  return { supabaseAdmin: { from: consulta } };
});
vi.mock("../nucleo/motor.server", () => ({
  acordarMotor: async () => {
    banco.toques++;
    return "tocado";
  },
}));
vi.mock("../nucleo/conexoes.server", () => ({
  lerChaveIA: async () => ({ provedor: "elevenlabs", chave: "sk_teste" }),
}));
vi.mock("./banco.server", () => ({
  acharLigacao: async (id: string) => ({ id: `lig_${id}` }),
  encerrarLigacao: async (id: string) => {
    banco.encerradas.push(id);
    return { ligacaoId: `lig_${id}`, conversaId: "c" };
  },
  avisarFalhaDaLigacao: async (ligacaoId: string) => {
    banco.avisos.push(ligacaoId);
    return "avisada";
  },
  rearmarDepoisDaLigacao: async (ligacaoId: string) => {
    banco.rearmes.push(ligacaoId);
    return true;
  },
  passarLigacaoParaEquipe: async (ligacaoId: string) => {
    banco.equipe.push(ligacaoId);
    return true;
  },
}));

const { fecharLigacoesPresas, fecharPresasDaLinha } = await import("./presas.server");
const { adicionarAgente, cenario, novaLigacao } = await import("../telefone/__testes__/mundo");
const { concluirPos } = await import("../telefone/pos.server");
const { CAMPO_NAO_LIGAR } = await import("../telefone/tipos");

const ANA = "cccccccc-0000-4000-8000-0000000000aa";
const NUMERO_ANA = "5548988446890";
const CONEXAO = "c0000000-0000-4000-8000-000000000001";
/** A linha das ligações por telefone (a desativação não as soltou; o legado vem com null). */
const LINHA = "bbbbbbbb-0000-4000-8000-0000000000aa";

/** O mundo com o agente de voz de hoje (agent_nina) e o gêmeo dele na linha (agent_gemeo). */
function mundoComLinha() {
  const c = cenario();
  adicionarAgente(c.mundo, {
    atende: true,
    idExterno: "agent_nina",
    linhaIdExterno: "agent_gemeo",
  });
  c.mundo.conversas.set(ANA, {
    id: ANA,
    contatoId: "dddddddd-0000-4000-8000-0000000000aa",
    nome: "Ana Souza",
    numeros: [NUMERO_ANA],
    modo: "nina",
    ultimaDoLeadEm: null,
    destino: [{ tipo: "telefone", valor: NUMERO_ANA }],
  });
  const haMin = (m: number) => new Date(c.mundo.agoraMs - m * 60_000).toISOString();
  /**
   * A ligação presa nos dois lados: na tabela que as presas leem (com o id, o canal e a linha: a
   * mesma consulta os traz, P2-1 da revisão da integração) e no mundo das portas.
   */
  const presa = (
    idExterno: string,
    minutos: number,
    canal: "telefone" | "whatsapp",
    linhaId: string | null = canal === "telefone" ? LINHA : null,
  ) => {
    const lig = novaLigacao(c.mundo, {
      idExterno,
      canal,
      linhaId,
      conversaId: ANA,
      numeroExterno: canal === "telefone" ? NUMERO_ANA : null,
      iniciadaEm: haMin(minutos),
      direcao: idExterno.startsWith("saida-") ? "saida" : "entrada",
    });
    banco.tabelas["ligacoes"]!.push({
      id: lig.id,
      id_externo: idExterno,
      canal,
      linha_id: linhaId,
      iniciada_em: haMin(minutos),
      agente_id: null,
      status: "em_andamento",
    });
    return lig;
  };
  return { ...c, presa };
}

/** A ElevenLabs falsa: a lista de cada agente e as conversas sozinhas. */
function elevenFalsa(listas: Record<string, object[]>, sozinhas: Record<string, object> = {}) {
  const urls: string[] = [];
  const f = (async (url: string) => {
    urls.push(url);
    const agente = /agent_id=([^&]+)/.exec(url)?.[1];
    if (agente) {
      return new Response(JSON.stringify({ conversations: listas[agente] ?? [], has_more: false }));
    }
    const corpo = sozinhas[url.split("/").at(-1)!];
    return corpo ? new Response(JSON.stringify(corpo)) : new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
  return { f, urls };
}

/** A conversa inteira de uma ligação concluída de 3 min, com a equipe e o "não ligar" se pedidos. */
function inteira(id: string, o: { equipe?: boolean; naoLigar?: boolean; inicio?: string } = {}) {
  return {
    conversation_id: id,
    status: "done",
    metadata: {
      call_duration_secs: 180,
      termination_reason: "end_call",
      // o começo real (o fim real é ele mais a duração); sem ele, o fim cai em "agora"
      ...(o.inicio ? { start_time_unix_secs: Math.floor(Date.parse(o.inicio) / 1000) } : {}),
    },
    analysis: {
      transcript_summary: "Quer saber o preço.",
      ...(o.naoLigar ? { data_collection_results: { [CAMPO_NAO_LIGAR]: { value: true } } } : {}),
    },
    transcript: [
      { role: "user", message: "Oi.", time_in_call_secs: 1 },
      {
        role: "agent",
        message: "Oi!",
        time_in_call_secs: 2,
        ...(o.equipe ? { tool_calls: [{ tool_name: "nina_passar_para_equipe" }] } : {}),
      },
    ],
  };
}

beforeEach(() => {
  banco.tabelas = { ligacao_agentes: [{ id_externo: "agent_nina" }], ligacoes: [] };
  banco.encerradas = [];
  banco.avisos = [];
  banco.equipe = [];
  banco.rearmes = [];
  banco.toques = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("as presas com a telefonia (seção 9.6, Y5)", () => {
  it("a de telefone que perdeu o pós fecha pela telefone_pos_concluir, com a equipe e a oposição, sem rearme; a do WhatsApp segue igual", async () => {
    const t = mundoComLinha();
    const tel = t.presa("conv_tel", 20, "telefone");
    t.presa("conv_wa", 20, "whatsapp");
    const { f, urls } = elevenFalsa(
      {
        agent_nina: [{ conversation_id: "conv_wa", status: "done", call_duration_secs: 180 }],
        agent_gemeo: [{ conversation_id: "conv_tel", status: "done", call_duration_secs: 180 }],
      },
      {
        conv_tel: inteira("conv_tel", { equipe: true, naoLigar: true }),
        conv_wa: inteira("conv_wa"),
      },
    );
    const r = await fecharLigacoesPresas({
      agoraMs: t.mundo.agoraMs,
      fetch: f,
      telefone: t.portas,
    });
    expect(r).toEqual({ conferidas: 2, fechadas: 2 });
    // os gêmeos da linha entram na lista de conversas
    expect(urls.some((u) => u.includes("agent_id=agent_gemeo"))).toBe(true);
    // o telefone: a equipe antes, e a RPC de uma vez
    const ordem = t.mundo.chamadas.filter((x) => x === "passarParaEquipe" || x === "posConcluir");
    expect(ordem).toEqual(["passarParaEquipe", "posConcluir"]);
    expect(tel).toMatchObject({ status: "concluida", passouEquipe: true, textoDepois: null });
    expect(tel.marcoFimEm).not.toBeNull();
    expect(t.mundo.oposicoes.get(NUMERO_ANA)?.situacao).toBe("ativa");
    // o WhatsApp: o encerrar, a equipe e o rearme de sempre, e nada do telefone por ele
    expect(banco.encerradas).toEqual(["conv_wa"]);
    expect(banco.rearmes).toEqual(["lig_conv_wa"]);
    expect(banco.equipe).toEqual([]);
    // as duas concluídas soltam a rodada que esperava: um toque, com renovar
    expect(banco.toques).toBe(1);
  });

  it("Y5: sem pós (nem webhook nem reenvio), a passada fecha pela RPC com o pedido do texto, e o prazo conta do fim real", async () => {
    const t = mundoComLinha();
    t.mundo.conexao = {
      id: CONEXAO,
      gateway: "zapi",
      id_externo: "x",
      parametros: {},
      segredos: {},
      oficial: false,
    };
    // uma que acabou há ~17 min (dentro dos 30) e uma que acabou há ~42 min
    const nova = t.presa("conv_nova", 20, "telefone");
    const velha = t.presa("conv_velha", 45, "telefone");
    const lista = [
      { conversation_id: "conv_nova", status: "done", call_duration_secs: 180 },
      { conversation_id: "conv_velha", status: "done", call_duration_secs: 180 },
    ];
    const { f } = elevenFalsa(
      { agent_gemeo: lista },
      {
        conv_nova: inteira("conv_nova", { inicio: nova.iniciadaEm }),
        conv_velha: inteira("conv_velha", { inicio: velha.iniciadaEm }),
      },
    );
    const r = await fecharLigacoesPresas({
      agoraMs: t.mundo.agoraMs,
      fetch: f,
      telefone: t.portas,
    });
    expect(r).toEqual({ conferidas: 2, fechadas: 2 });
    // dentro do prazo: o texto depois sai (a RPC solta a bolha e acorda), sem conferir a versão
    expect(nova).toMatchObject({ status: "concluida", textoDepois: true, textoNumero: NUMERO_ANA });
    expect(t.mundo.chamadas.some((x) => x.startsWith("edgePronta"))).toBe(false);
    // fora do prazo: false, e a promessa da voz fica no log
    expect(velha).toMatchObject({ status: "concluida", textoDepois: false, textoNumero: null });
    expect(console.error).toHaveBeenCalledWith("ligacao_presa", "telefone_texto_prazo_vencido");
    // o pós que chega depois (reenvio atrasado) encontra a decisão tomada e não solta de novo
    const acordados = t.mundo.acordados;
    const tardio = await concluirPos(
      t.portas,
      (await t.portas.banco.lerLigacaoPorIdExterno("conv_nova"))!,
      {
        status: "concluida",
        motivoFim: null,
        encerradaEm: nova.encerradaEm,
        duracaoS: 180,
        resumo: null,
        transcricao: [],
        custoCreditos: null,
      },
      { transcript: [] },
      t.mundo.agoraMs,
      "pos",
    );
    expect(typeof tardio === "string" ? tardio : tardio.decisao).toBe("ja_decidida");
    expect(t.mundo.acordados).toBe(acordados);
  });

  it("a de telefone que falhou fecha pela RPC, sem o aviso de falha no chat", async () => {
    const t = mundoComLinha();
    const tel = t.presa("conv_tel", 10, "telefone");
    t.presa("conv_wa", 10, "whatsapp");
    const { f } = elevenFalsa({
      agent_nina: [{ conversation_id: "conv_wa", status: "failed" }],
      agent_gemeo: [{ conversation_id: "conv_tel", status: "failed" }],
    });
    const r = await fecharLigacoesPresas({
      agoraMs: t.mundo.agoraMs,
      fetch: f,
      telefone: t.portas,
    });
    expect(r).toEqual({ conferidas: 2, fechadas: 2 });
    expect(tel.status).toBe("nao_completada");
    expect(t.mundo.chamadas).toContain("posConcluir");
    // só o WhatsApp avisa no chat
    expect(banco.encerradas).toEqual(["conv_wa"]);
    expect(banco.avisos).toEqual(["lig_conv_wa"]);
    expect(banco.toques).toBe(0);
  });

  it("a saída de telefone nunca confirmada fecha como saida_nao_confirmada pela RPC, depois de 32 min", async () => {
    const t = mundoComLinha();
    const nova = t.presa("saida-nova", 20, "telefone");
    const velha = t.presa("saida-velha", 40, "telefone");
    const { f, urls } = elevenFalsa({});
    const r = await fecharLigacoesPresas({
      agoraMs: t.mundo.agoraMs,
      fetch: f,
      telefone: t.portas,
    });
    expect(r).toEqual({ conferidas: 2, fechadas: 1 });
    expect(velha).toMatchObject({ status: "nao_completada", motivoFim: "saida_nao_confirmada" });
    expect(nova.status).toBe("em_andamento");
    expect(banco.encerradas).toEqual([]);
    expect(urls).toEqual([]);
  });

  it("P1-15: a reserva nunca confirmada fecha pelo uuid e pelo provisório esperado, juntos", async () => {
    const t = mundoComLinha();
    const velha = t.presa("saida-velha", 40, "telefone");
    const espia = vi.spyOn(t.portas.banco, "posConcluir");
    await fecharLigacoesPresas({
      agoraMs: t.mundo.agoraMs,
      fetch: elevenFalsa({}).f,
      telefone: t.portas,
    });
    expect(espia.mock.calls[0]![0]).toMatchObject({
      linhaId: LINHA,
      ligacaoId: velha.id,
      idExterno: "saida-velha",
      textoDepois: false,
    });
  });

  describe("P1-15: a confirmação do id real antes da trava do fechamento sem prova", () => {
    /** A reserva provisória de 40 min (o provisório é saida-<uuid>, como na RPC). */
    function reserva(t: ReturnType<typeof mundoComLinha>) {
      const lig = t.presa("saida-x", 40, "telefone");
      lig.idExterno = `saida-${lig.id}`;
      banco.tabelas["ligacoes"]!.at(-1)!["id_externo"] = lig.idExterno;
      // a confirmação grava o id real entre a leitura das presas e a trava da RPC
      t.mundo.ganchos["posConcluir"] = () => {
        lig.idExterno = "conv_real";
      };
      return lig;
    }

    it("id_divergente: relê pelo uuid, consulta pelo id real e fecha pela conversa (com o texto, na passada do worker)", async () => {
      const t = mundoComLinha();
      t.mundo.conexao = {
        id: CONEXAO,
        gateway: "zapi",
        id_externo: "x",
        parametros: {},
        segredos: {},
        oficial: false,
      };
      const lig = reserva(t);
      // a ligação real durou 30 min e acabou há ~10: dentro do prazo do texto depois
      const conversa = inteira("conv_real", { inicio: lig.iniciadaEm });
      conversa.metadata.call_duration_secs = 30 * 60;
      const { f, urls } = elevenFalsa({}, { conv_real: conversa });
      const espia = vi.spyOn(t.portas.banco, "posConcluir");
      const r = await fecharLigacoesPresas({
        agoraMs: t.mundo.agoraMs,
        fetch: f,
        telefone: t.portas,
      });
      expect(r).toEqual({ conferidas: 1, fechadas: 1 });
      expect(espia.mock.calls.map((c) => [c[0].ligacaoId, c[0].idExterno])).toEqual([
        [lig.id, `saida-${lig.id}`],
        [lig.id, "conv_real"],
      ]);
      await expect(espia.mock.results[0]!.value).resolves.toBe("id_divergente");
      expect(t.mundo.chamadas).toContain("lerLigacao");
      expect(urls.filter((u) => u.endsWith("/conversations/conv_real"))).toHaveLength(1);
      // fechou concluída pelo id real; fora da desativação, o texto depois segue a regra de sempre
      expect(lig).toMatchObject({ status: "concluida", idExterno: "conv_real", textoDepois: true });
      expect(banco.toques).toBe(1);
    });

    it("a consulta pelo id real que falha (500) deixa a relida aberta, sem contar; a passada seguinte a vê pelo id real", async () => {
      const t = mundoComLinha();
      const lig = reserva(t);
      const f = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
      const r = await fecharLigacoesPresas({
        agoraMs: t.mundo.agoraMs,
        fetch: f,
        telefone: t.portas,
      });
      expect(r).toEqual({ conferidas: 1, fechadas: 0 });
      expect(lig).toMatchObject({ status: "em_andamento", idExterno: "conv_real" });
      expect(console.error).toHaveBeenCalledWith("ligacao_presa", "consulta_falhou");
    });

    it("a relida que já fechou (a confirmação e o pós antes da trava): nada mais a fazer", async () => {
      const t = mundoComLinha();
      const lig = reserva(t);
      t.mundo.ganchos["posConcluir"] = () => {
        Object.assign(lig, { idExterno: "conv_real", status: "concluida" });
      };
      const { f, urls } = elevenFalsa({});
      const espia = vi.spyOn(t.portas.banco, "posConcluir");
      const r = await fecharLigacoesPresas({
        agoraMs: t.mundo.agoraMs,
        fetch: f,
        telefone: t.portas,
      });
      expect(r).toEqual({ conferidas: 1, fechadas: 0 });
      expect(espia).toHaveBeenCalledTimes(1);
      expect(urls).toEqual([]);
    });

    it("o caminho só pelo id também diverge (o id mudou depois da trava): relida e fechada pelo id novo", async () => {
      const t = mundoComLinha();
      const lig = t.presa("conv_tel", 20, "telefone");
      const { f } = elevenFalsa(
        { agent_gemeo: [{ conversation_id: "conv_tel", status: "failed" }] },
        { conv_novo: { conversation_id: "conv_novo", status: "failed" } },
      );
      t.mundo.ganchos["posConcluir:trava"] = () => {
        lig.idExterno = "conv_novo";
      };
      const espia = vi.spyOn(t.portas.banco, "posConcluir");
      const r = await fecharLigacoesPresas({
        agoraMs: t.mundo.agoraMs,
        fetch: f,
        telefone: t.portas,
      });
      expect(espia.mock.calls.map((c) => [c[0].ligacaoId, c[0].idExterno])).toEqual([
        [null, "conv_tel"],
        [null, "conv_novo"],
      ]);
      await expect(espia.mock.results[0]!.value).resolves.toBe("id_divergente");
      expect(r).toEqual({ conferidas: 1, fechadas: 1 });
      expect(lig).toMatchObject({ status: "nao_completada", idExterno: "conv_novo" });
    });
  });

  it("P1-13: o pós com a linha apagada no meio sai ligacao_de_outro_canal sem gravar; a passada fecha pelo legado, sem a linha e com false", async () => {
    const t = mundoComLinha();
    t.mundo.conexao = {
      id: CONEXAO,
      gateway: "zapi",
      id_externo: "x",
      parametros: {},
      segredos: {},
      oficial: false,
    };
    const lig = t.presa("conv_tel", 20, "telefone");
    const dados = inteira("conv_tel", { inicio: lig.iniciadaEm });
    // a exclusão final da linha chega entre a busca e a trava da ligação no pós (o banco solta a
    // linha da ligação: o mundo e a tabela que as presas leem)
    t.mundo.ganchos["posConcluir:trava"] = () => {
      lig.linhaId = null;
      banco.tabelas["ligacoes"]!.at(-1)!["linha_id"] = null;
    };
    const fim = {
      status: "concluida" as const,
      motivoFim: null,
      encerradaEm: new Date(t.mundo.agoraMs).toISOString(),
      duracaoS: 180,
      resumo: null,
      transcricao: [],
      custoCreditos: null,
    };
    const pos = await concluirPos(
      t.portas,
      (await t.portas.banco.lerLigacaoPorIdExterno("conv_tel"))!,
      fim,
      dados,
      t.mundo.agoraMs,
      "pos",
    );
    expect(pos).toBe("ligacao_de_outro_canal");
    expect(lig).toMatchObject({ status: "em_andamento", textoDepois: null, marcoFimEm: null });
    // a passada seguinte: a ligação sem linha é a do legado
    const espia = vi.spyOn(t.portas.banco, "posConcluir");
    const { f } = elevenFalsa({}, { conv_tel: dados });
    const r = await fecharLigacoesPresas({
      agoraMs: t.mundo.agoraMs,
      fetch: f,
      telefone: t.portas,
    });
    expect(r).toEqual({ conferidas: 1, fechadas: 1 });
    expect(espia.mock.calls[0]![0]).toMatchObject({
      linhaId: null,
      idExterno: "conv_tel",
      textoDepois: false,
    });
    expect(lig).toMatchObject({ status: "concluida", textoDepois: false });
  });

  it("P1-13: o legado sem linha que falhou ou nunca confirmou também fecha pela RPC, com a linha nula", async () => {
    const t = mundoComLinha();
    const falhou = t.presa("conv_leg", 20, "telefone", null);
    const reservaLegada = t.presa("saida-leg", 40, "telefone", null);
    const { f } = elevenFalsa({}, { conv_leg: { conversation_id: "conv_leg", status: "failed" } });
    const espia = vi.spyOn(t.portas.banco, "posConcluir");
    const r = await fecharLigacoesPresas({
      agoraMs: t.mundo.agoraMs,
      fetch: f,
      telefone: t.portas,
    });
    expect(r).toEqual({ conferidas: 1, fechadas: 2 });
    expect(espia.mock.calls.map((c) => c[0].linhaId)).toEqual([null, null]);
    expect(falhou.status).toBe("nao_completada");
    expect(reservaLegada).toMatchObject({
      status: "nao_completada",
      motivoFim: "saida_nao_confirmada",
    });
  });

  it("AA2: a ligação legada sem linha fecha pela RPC com a linha nula e false, sem ler o alcance", async () => {
    const t = mundoComLinha();
    t.mundo.conexao = {
      id: CONEXAO,
      gateway: "zapi",
      id_externo: "x",
      parametros: {},
      segredos: {},
      oficial: false,
    };
    const legada = t.presa("conv_leg", 20, "telefone", null);
    const { f } = elevenFalsa(
      { agent_gemeo: [{ conversation_id: "conv_leg", status: "done", call_duration_secs: 180 }] },
      { conv_leg: inteira("conv_leg", { inicio: legada.iniciadaEm }) },
    );
    const espia = vi.spyOn(t.portas.banco, "posConcluir");
    const r = await fecharLigacoesPresas({
      agoraMs: t.mundo.agoraMs,
      fetch: f,
      telefone: t.portas,
    });
    expect(r).toEqual({ conferidas: 1, fechadas: 1 });
    expect(espia.mock.calls[0]![0]).toMatchObject({
      linhaId: null,
      ligacaoId: null,
      idExterno: "conv_leg",
      textoDepois: false,
    });
    expect(legada).toMatchObject({ status: "concluida", textoDepois: false, textoNumero: null });
    expect(t.mundo.chamadas).not.toContain("conexaoAtiva");
  });

  it("o que a RPC não grava (outro canal, id divergente) fica no log, sem lançar", async () => {
    const t = mundoComLinha();
    t.presa("conv_tel", 20, "telefone");
    const { f } = elevenFalsa(
      { agent_gemeo: [{ conversation_id: "conv_tel", status: "done", call_duration_secs: 180 }] },
      { conv_tel: inteira("conv_tel") },
    );
    vi.spyOn(t.portas.banco, "posConcluir").mockResolvedValueOnce("ligacao_de_outro_canal");
    const r = await fecharLigacoesPresas({
      agoraMs: t.mundo.agoraMs,
      fetch: f,
      telefone: t.portas,
    });
    expect(r).toEqual({ conferidas: 1, fechadas: 1 });
    expect(console.error).toHaveBeenCalledWith("ligacao_presa", "telefone_ligacao_de_outro_canal");
  });

  it("a equipe ou a RPC que falham deixam a ligação presa; a passada seguinte fecha", async () => {
    const t = mundoComLinha();
    const tel = t.presa("conv_tel", 20, "telefone");
    const { f } = elevenFalsa(
      { agent_gemeo: [{ conversation_id: "conv_tel", status: "done", call_duration_secs: 180 }] },
      { conv_tel: inteira("conv_tel", { equipe: true }) },
    );
    const passar = () =>
      fecharLigacoesPresas({ agoraMs: t.mundo.agoraMs, fetch: f, telefone: t.portas });
    t.mundo.falhas.add("passarParaEquipe");
    expect(await passar()).toEqual({ conferidas: 1, fechadas: 0 });
    expect(tel.status).toBe("em_andamento");
    expect(t.mundo.chamadas).not.toContain("posConcluir");
    t.mundo.falhas.delete("passarParaEquipe");
    t.mundo.falhas.add("posConcluir");
    expect(await passar()).toEqual({ conferidas: 1, fechadas: 0 });
    expect(tel).toMatchObject({ status: "em_andamento", passouEquipe: true, marcoFimEm: null });
    t.mundo.falhas.delete("posConcluir");
    expect(await passar()).toEqual({ conferidas: 1, fechadas: 1 });
    expect(tel.status).toBe("concluida");
    // a equipe passou uma vez só
    expect(t.mundo.chamadas.filter((x) => x === "passarParaEquipe")).toHaveLength(2);
  });

  it("P2-7: a leitura do alcance que falha deixa a ligação presa, sem decidir false; a passada seguinte decide", async () => {
    const t = mundoComLinha();
    const tel = t.presa("conv_tel", 20, "telefone");
    const { f } = elevenFalsa(
      { agent_gemeo: [{ conversation_id: "conv_tel", status: "done", call_duration_secs: 180 }] },
      { conv_tel: inteira("conv_tel") },
    );
    const passar = () =>
      fecharLigacoesPresas({ agoraMs: t.mundo.agoraMs, fetch: f, telefone: t.portas });
    t.mundo.falhas.add("conexaoAtiva");
    expect(await passar()).toEqual({ conferidas: 1, fechadas: 0 });
    expect(tel).toMatchObject({ status: "em_andamento", textoDepois: null });
    expect(t.mundo.chamadas).not.toContain("posConcluir");
    t.mundo.falhas.delete("conexaoAtiva");
    expect(await passar()).toEqual({ conferidas: 1, fechadas: 1 });
    expect(tel.status).toBe("concluida");
    expect(tel.textoDepois).not.toBeNull();
  });

  it("P2-1 da revisão da integração: o canal, a linha e o id vêm da consulta das presas; a porta das ligações da rodada nunca é lida, e a fora do ar não para a passada", async () => {
    const t = mundoComLinha();
    const tel = t.presa("conv_tel", 10, "telefone");
    t.presa("conv_wa", 10, "whatsapp");
    t.mundo.falhas.add("ligacoesNaRodada");
    const espia = vi.spyOn(t.portas.banco, "posConcluir");
    const { f } = elevenFalsa({
      agent_nina: [{ conversation_id: "conv_wa", status: "failed" }],
      agent_gemeo: [{ conversation_id: "conv_tel", status: "failed" }],
    });
    const r = await fecharLigacoesPresas({
      agoraMs: t.mundo.agoraMs,
      fetch: f,
      telefone: t.portas,
    });
    expect(r).toEqual({ conferidas: 2, fechadas: 2 });
    expect(t.mundo.chamadas).not.toContain("ligacoesNaRodada");
    // o telefone pelo canal da tabela, com a linha dela; o WhatsApp como hoje
    expect(espia.mock.calls.map((c) => [c[0].idExterno, c[0].linhaId])).toEqual([
      ["conv_tel", LINHA],
    ]);
    expect(tel.status).toBe("nao_completada");
    expect(banco.encerradas).toEqual(["conv_wa"]);
    expect(banco.avisos).toEqual(["lig_conv_wa"]);
  });

  it("sem as portas (a produção sem o adaptador), as presas seguem como hoje e não leem nada novo", async () => {
    const t = mundoComLinha();
    t.presa("conv_tel", 20, "telefone");
    const { f, urls } = elevenFalsa({
      agent_nina: [{ conversation_id: "conv_tel", status: "failed" }],
    });
    const r = await fecharLigacoesPresas({ agoraMs: t.mundo.agoraMs, fetch: f, telefone: null });
    expect(r).toEqual({ conferidas: 1, fechadas: 1 });
    expect(banco.encerradas).toEqual(["conv_tel"]);
    expect(banco.avisos).toEqual(["lig_conv_tel"]);
    expect(urls.every((u) => !u.includes("agent_gemeo"))).toBe(true);
    expect(t.mundo.chamadas).toEqual([]);
  });
});

describe("P2-18: as consultas das presas não seguem redirecionamento", () => {
  /**
   * A ElevenLabs que responde tudo com um 302 para outro endereço. O fetch de verdade, no modo
   * padrão, segue o 3xx levando o cabeçalho próprio (xi-api-key): aqui, o pedido sem o "manual"
   * segue, chega ao outro endereço com a chave e recebe o 404 de lá.
   */
  function elevenQueRedireciona() {
    const pedidos: { url: string; redirect: RequestRedirect | undefined; chave: string | null }[] =
      [];
    const f = (async (url: string, init?: RequestInit) => {
      const chave = new Headers(init?.headers).get("xi-api-key");
      pedidos.push({ url, redirect: init?.redirect, chave });
      if (init?.redirect === "manual") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://outro.example/x" },
        });
      }
      pedidos.push({ url: "https://outro.example/x", redirect: init?.redirect, chave });
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    return { f, pedidos };
  }

  it("a passada do worker: a lista e a consulta param no 302, que não vale como o 404 da conversa sumida", async () => {
    const t = mundoComLinha();
    // passada a duração máxima mais a folga: um 404 de verdade a fecharia como não encontrada
    const lig = t.presa("conv_tel", 40, "telefone");
    const { f, pedidos } = elevenQueRedireciona();
    const r = await fecharLigacoesPresas({
      agoraMs: t.mundo.agoraMs,
      fetch: f,
      telefone: t.portas,
    });
    expect(r).toEqual({ conferidas: 1, fechadas: 0 });
    expect(lig).toMatchObject({ status: "em_andamento", motivoFim: null });
    expect(pedidos.length).toBeGreaterThanOrEqual(3);
    // só a origem fixa, sempre com o redirecionamento manual
    expect(pedidos.every((p) => p.url.startsWith("https://api.elevenlabs.io/"))).toBe(true);
    expect(pedidos.every((p) => p.redirect === "manual")).toBe(true);
    expect(pedidos.some((p) => p.url.endsWith("/conversations/conv_tel"))).toBe(true);
    expect(console.error).toHaveBeenCalledWith("ligacao_presa", "consulta_falhou");
  });

  it("a desativação: o 302 deixa a ligação aberta (falha passageira), nunca fechada como não encontrada", async () => {
    const t = mundoComLinha();
    const lig = t.presa("conv_tel", 40, "telefone");
    const { f, pedidos } = elevenQueRedireciona();
    const fechou = await fecharPresasDaLinha(t.portas, LINHA, "sk_teste", {
      agoraMs: t.mundo.agoraMs,
      fetch: f,
    });
    expect(fechou).toBe(false);
    expect(lig).toMatchObject({ status: "em_andamento", motivoFim: null });
    expect(pedidos).toEqual([
      {
        url: "https://api.elevenlabs.io/v1/convai/conversations/conv_tel",
        redirect: "manual",
        chave: "sk_teste",
      },
    ]);
  });
});
