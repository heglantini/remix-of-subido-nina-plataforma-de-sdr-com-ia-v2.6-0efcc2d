import { beforeEach, describe, expect, it, vi } from "vitest";

// Supabase falso que registra cada consulta (tabela, operação, filtros) e devolve o que o teste
// mandar, na ordem.
const falso = vi.hoisted(() => {
  type Consulta = { tabela: string; op: string; valores?: unknown; filtros: unknown[][] };
  const estado = {
    consultas: [] as Consulta[],
    respostas: [] as { data: unknown; error: unknown }[],
    rpcs: [] as { nome: string; args: unknown }[],
    respostaRpc: { data: null, error: null } as { data: unknown; error: unknown },
  };
  const proxima = () => estado.respostas.shift() ?? { data: null, error: null };
  function from(tabela: string) {
    const q: Consulta = { tabela, op: "select", filtros: [] };
    estado.consultas.push(q);
    const b: Record<string, unknown> = {};
    const filtro =
      (nome: string) =>
      (...a: unknown[]) => (q.filtros.push([nome, ...a]), b);
    Object.assign(b, {
      select: () => b,
      insert: (v: unknown) => ((q.op = "insert"), (q.valores = v), b),
      update: (v: unknown) => ((q.op = "update"), (q.valores = v), b),
      delete: () => ((q.op = "delete"), b),
      eq: filtro("eq"),
      is: filtro("is"),
      lt: filtro("lt"),
      in: filtro("in"),
      order: filtro("order"),
      limit: filtro("limit"),
      single: () => b,
      maybeSingle: () => b,
      then: (ok: (r: unknown) => unknown, erro?: (e: unknown) => unknown) =>
        Promise.resolve(proxima()).then(ok, erro),
    });
    return b;
  }
  const supabaseAdmin = {
    from,
    rpc: async (nome: string, args: unknown) => {
      estado.rpcs.push({ nome, args });
      return estado.respostaRpc;
    },
  };
  return { estado, supabaseAdmin };
});

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: falso.supabaseAdmin }));

const banco = await import("./banco.server");

function consulta(i: number) {
  const q = falso.estado.consultas[i];
  if (!q) throw new Error(`sem consulta ${i}`);
  return q;
}
function rpc(i: number) {
  const r = falso.estado.rpcs[i];
  if (!r) throw new Error(`sem rpc ${i}`);
  return r;
}

beforeEach(() => {
  falso.estado.consultas = [];
  falso.estado.respostas = [];
  falso.estado.rpcs = [];
  falso.estado.respostaRpc = { data: null, error: null };
});

describe("banco.server", () => {
  it("gravarEvento: índice único repetido = duplicado", async () => {
    falso.estado.respostas.push({ data: null, error: { code: "23505", message: "dup" } });
    await expect(banco.gravarEvento("zapi", "c", "e1", "entrada", {})).resolves.toEqual({
      duplicado: true,
    });
    falso.estado.respostas.push({ data: { id: 42 }, error: null });
    await expect(banco.gravarEvento("zapi", "c", "e2", "entrada", {})).resolves.toEqual({
      duplicado: false,
      id: 42,
    });
  });

  it("erro do banco vira exceção só com o código", async () => {
    falso.estado.respostaRpc = {
      data: null,
      error: { code: "23514", message: "new row ... segredo", details: "Failing row (abc)" },
    };
    await expect(banco.pegarEnvios(20)).rejects.toThrow(/^pegar_envios:23514$/);
    falso.estado.respostaRpc = {
      data: null,
      error: { code: "P0001", message: "mensagem_invalida" },
    };
    await expect(banco.registrarEntrada("c", [], undefined, {} as never)).rejects.toThrow(
      "registrar_entrada:mensagem_invalida",
    );
  });

  it("registrarEntrada manda p_ids e p_msg no formato do banco", async () => {
    falso.estado.respostaRpc = {
      data: [{ mensagem_id: "m", conversa_id: "v", nova: true }],
      error: null,
    };
    const ids = [{ tipo: "telefone" as const, valor: "5511" }];
    const msg = {
      id_externo: "X",
      tipo: "texto" as const,
      momento: "2026-10-29T00:00:00Z",
      evento_id: 3,
    };
    const r = await banco.registrarEntrada("c", ids, "Nome", msg);
    expect(r).toEqual({ mensagem_id: "m", conversa_id: "v", nova: true });
    expect(rpc(0)).toEqual({
      nome: "registrar_entrada",
      args: { p_conexao: "c", p_ids: ids, p_nome_whatsapp: "Nome", p_msg: msg },
    });
  });

  it("marcarEventoComErro: falhar_evento num comando só (soma a tentativa e solta a trava no banco)", async () => {
    await banco.marcarEventoComErro(9, "status_sem_mensagem");
    expect(falso.estado.rpcs).toEqual([
      { nome: "falhar_evento", args: { p_id: 9, p_erro: "status_sem_mensagem" } },
    ]);
    // nada de ler e gravar a linha à parte
    expect(falso.estado.consultas).toEqual([]);
  });

  it("marcarEventoComErro corta o erro em 200 letras e lança só com o código", async () => {
    await banco.marcarEventoComErro(9, "x".repeat(250));
    expect((rpc(0).args as { p_erro: string }).p_erro).toHaveLength(200);
    falso.estado.respostaRpc = { data: null, error: { code: "08006", message: "caiu" } };
    await expect(banco.marcarEventoComErro(9, "e")).rejects.toThrow(/^marcar_evento_erro:08006$/);
  });

  it("eventosPendentes: pegar_eventos_pendentes com o limite (a trava e as regras são do banco)", async () => {
    const linha = { id: 7, gateway: "zapi", conexao_id: "c", payload: {}, tentativas: 1 };
    falso.estado.respostaRpc = { data: [linha], error: null };
    await expect(banco.eventosPendentes(20)).resolves.toEqual([linha]);
    expect(falso.estado.rpcs).toEqual([
      { nome: "pegar_eventos_pendentes", args: { p_limite: 20 } },
    ]);
    expect(falso.estado.consultas).toEqual([]);
    falso.estado.respostaRpc = { data: null, error: { code: "57014", message: "x" } };
    await expect(banco.eventosPendentes(20)).rejects.toThrow(/^eventos_pendentes:57014$/);
  });

  it("desvio 124 do PR 2: as filas (eventos, mídias, envios) só valem com a lista; a sem representação lança", async () => {
    // a lista vazia é "nada a fazer"
    falso.estado.respostaRpc = { data: [], error: null };
    await expect(banco.eventosPendentes(20)).resolves.toEqual([]);
    await expect(banco.pegarMidias(5)).resolves.toEqual([]);
    await expect(banco.pegarEnvios(20)).resolves.toEqual([]);
    // a sem representação (data null, error null) não é "nada a fazer": o ciclo trata como erro
    falso.estado.respostaRpc = { data: null, error: null };
    await expect(banco.eventosPendentes(20)).rejects.toThrow(/^eventos_pendentes:fora_do_formato$/);
    await expect(banco.pegarMidias(5)).rejects.toThrow(/^pegar_midias:fora_do_formato$/);
    await expect(banco.pegarEnvios(20)).rejects.toThrow(/^pegar_envios:fora_do_formato$/);
    // nem um objeto no lugar da lista
    falso.estado.respostaRpc = { data: { id: 1 }, error: null };
    await expect(banco.pegarEnvios(20)).rejects.toThrow(/^pegar_envios:fora_do_formato$/);
  });

  it("a limpeza dos eventos antigos saiu do servidor (é do relógio do banco)", () => {
    expect("limparEventosAntigos" in banco).toBe(false);
  });

  it("destinoDoContato devolve os identificadores na prioridade do banco", async () => {
    falso.estado.respostas.push(
      { data: [{ contato_id: "k" }], error: null },
      {
        data: [
          { tipo: "telefone", valor: "5511" },
          { tipo: "bsuid", valor: "BR.1" },
        ],
        error: null,
      },
    );
    await expect(banco.destinoDoContato("v")).resolves.toEqual([
      { tipo: "bsuid", valor: "BR.1" },
      { tipo: "telefone", valor: "5511" },
    ]);
  });

  it("destinoDoContato com a conexão tira a conversa da Zernio de outra conta", async () => {
    falso.estado.respostas.push(
      { data: [{ contato_id: "k" }], error: null },
      {
        data: [
          { tipo: "zernio_conversa", valor: "conv_conta_antiga", conexao_id: "A" },
          { tipo: "zernio_conversa", valor: "conv_sem_conexao", conexao_id: null },
          { tipo: "zernio_conversa", valor: "conv_conta_atual", conexao_id: "B" },
          { tipo: "telefone", valor: "5511", conexao_id: "A" },
        ],
        error: null,
      },
    );
    await expect(banco.destinoDoContato("v", "B")).resolves.toEqual([
      { tipo: "telefone", valor: "5511" },
      { tipo: "zernio_conversa", valor: "conv_conta_atual" },
      { tipo: "zernio_conversa", valor: "conv_sem_conexao" },
    ]);
  });

  it("destinoDoContato com a conexão, na ficha de um número só, põe a forma que ela recebeu antes da outra (a ficha do WhatsApp sem o 9)", async () => {
    // quem ligou pela linha (o número com o 9, sem conexão) e depois escreveu pela Evolution (o JID
    // sem o 9, na conexão B): a resposta pela B sai para o JID exato
    const ficha = {
      data: [
        {
          tipo: "telefone",
          valor: "5548988446890",
          conexao_id: null,
          criado_em: "2026-12-08T13:00:00.000001+00:00",
        },
        {
          tipo: "telefone",
          valor: "554888446890",
          conexao_id: "B",
          criado_em: "2026-12-08T14:00:00+00:00",
        },
      ],
      error: null,
    };
    falso.estado.respostas.push({ data: [{ contato_id: "k" }], error: null }, ficha);
    await expect(banco.destinoDoContato("v", "B")).resolves.toEqual([
      { tipo: "telefone", valor: "554888446890" },
      { tipo: "telefone", valor: "5548988446890" },
    ]);
    // sem a conexão, a ordem lida, como antes
    falso.estado.respostas.push({ data: [{ contato_id: "k" }], error: null }, ficha);
    await expect(banco.destinoDoContato("v")).resolves.toEqual([
      { tipo: "telefone", valor: "5548988446890" },
      { tipo: "telefone", valor: "554888446890" },
    ]);
    // a prioridade do tipo vence a conexão: o bsuid de outra conexão continua antes do telefone
    falso.estado.respostas.push(
      { data: [{ contato_id: "k" }], error: null },
      {
        data: [
          { tipo: "telefone", valor: "554888446890", conexao_id: "B" },
          { tipo: "bsuid", valor: "BR.1", conexao_id: "A" },
        ],
        error: null,
      },
    );
    await expect(banco.destinoDoContato("v", "B")).resolves.toEqual([
      { tipo: "bsuid", valor: "BR.1" },
      { tipo: "telefone", valor: "554888446890" },
    ]);
  });

  it("destinoDoContato com a conexão, na ficha de um número só: a forma desta conexão primeiro, em qualquer ordem lida; as duas na mesma situação (as duas nesta conexão, ou nenhuma) saem na ordem lida, a de antes da v2.1, sem olhar a data (9ª revisão do Sol no PR #75)", async () => {
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const com9 = (conexao_id: string | null, criado_em: string, n: number) => ({
      id: id(n),
      tipo: "telefone",
      valor: "5548988446890",
      conexao_id,
      criado_em,
    });
    const sem9 = (conexao_id: string | null, criado_em: string, n: number) => ({
      ...com9(conexao_id, criado_em, n),
      valor: "554888446890",
    });
    const lido = (lidas: { valor: string }[]) => lidas.map((l) => l.valor);
    const casos = [
      // só a de 12 nesta conexão (B): ela primeiro, mesmo mais velha
      {
        linhas: [
          com9(null, "2026-12-08T15:00:00+00:00", 1),
          sem9("B", "2026-12-08T13:00:00+00:00", 2),
        ],
        esperado: () => ["554888446890", "5548988446890"],
      },
      // a de 12 em outra conexão (A) e a de 13 sem conexão (a da ligação): nenhuma é desta conexão,
      // e a de outra conexão não passa na frente: a ordem lida
      {
        linhas: [
          com9(null, "2026-12-08T13:00:00+00:00", 1),
          sem9("A", "2026-12-08T16:00:00+00:00", 2),
        ],
        esperado: lido,
      },
      // as duas nesta conexão (a ficha antiga): a ordem lida, sem o desempate pela data
      {
        linhas: [
          com9("B", "2026-12-08T13:00:00.000002+00:00", 1),
          sem9("B", "2026-12-08T13:00:00.000001+00:00", 2),
        ],
        esperado: lido,
      },
    ];
    for (const { linhas, esperado } of casos) {
      for (const lidas of [linhas, [...linhas].reverse()]) {
        falso.estado.respostas.push(
          { data: [{ contato_id: "k" }], error: null },
          { data: lidas, error: null },
        );
        expect((await banco.destinoDoContato("v", "B")).map((d) => d.valor)).toEqual(
          esperado(lidas),
        );
      }
    }
  });

  it("destinoDoContato com a conexão, na ficha mista (números diferentes, ou um sem forma canônica): a ordem de antes da v2.1, a do tipo e, entre os telefones, a ordem lida, sem olhar a conexão nem a data (8ª revisão do Sol no PR #75)", async () => {
    const linhas = [
      {
        id: "00000000-0000-4000-8000-000000000001",
        tipo: "telefone",
        valor: "5548977776666",
        conexao_id: "A",
        criado_em: "2026-12-08T12:00:00+00:00",
      },
      {
        id: "00000000-0000-4000-8000-000000000002",
        tipo: "telefone",
        valor: "5548988446890",
        conexao_id: null,
        criado_em: "2026-12-08T13:00:00+00:00",
      },
      {
        id: "00000000-0000-4000-8000-000000000003",
        tipo: "telefone",
        valor: "554888446890",
        conexao_id: "B",
        criado_em: "2026-12-08T14:00:00+00:00",
      },
      { tipo: "zernio_conversa", valor: "conv_a", conexao_id: "A" },
      { tipo: "lid", valor: "111", conexao_id: "A" },
    ];
    for (const lidas of [linhas, [...linhas].reverse()]) {
      const telefones = lidas.filter((l) => l.tipo === "telefone").map((l) => l.valor);
      for (const cx of ["A", "B"]) {
        falso.estado.respostas.push(
          { data: [{ contato_id: "k" }], error: null },
          { data: lidas, error: null },
        );
        const destino = await banco.destinoDoContato("v", cx);
        expect(destino.map((d) => d.valor)).toEqual([
          "111",
          ...telefones,
          ...(cx === "A" ? ["conv_a"] : []),
        ]);
      }
    }
    // um telefone sem forma canônica (o alemão como o WhatsApp o guarda) também faz a ficha mista
    const alemao = [
      {
        id: "00000000-0000-4000-8000-000000000004",
        tipo: "telefone",
        valor: "5548988446890",
        conexao_id: null,
        criado_em: "2026-12-08T12:00:00+00:00",
      },
      {
        id: "00000000-0000-4000-8000-000000000005",
        tipo: "telefone",
        valor: "49911123456",
        conexao_id: "B",
        criado_em: "2026-12-08T13:00:00+00:00",
      },
    ];
    falso.estado.respostas.push(
      { data: [{ contato_id: "k" }], error: null },
      { data: alemao, error: null },
    );
    expect((await banco.destinoDoContato("v", "B")).map((d) => d.valor)).toEqual([
      "5548988446890",
      "49911123456",
    ]);
  });

  it("destinoDoContato (desvio 124): só a lista vazia prova a conversa sem destino; a sem representação lança", async () => {
    // a conversa que não existe: nenhum destino, sem ler os identificadores
    falso.estado.respostas.push({ data: [], error: null });
    await expect(banco.destinoDoContato("v")).resolves.toEqual([]);
    expect(falso.estado.consultas).toHaveLength(1);
    expect(consulta(0).filtros).toContainEqual(["limit", 1]);
    // a leitura da conversa sem representação
    falso.estado.respostas.push({ data: null, error: null });
    await expect(banco.destinoDoContato("v")).rejects.toThrow("destino_conversa:fora_do_formato");
    // a lista de identificadores sem representação (antes: "nenhum destino")
    falso.estado.respostas.push(
      { data: [{ contato_id: "k" }], error: null },
      { data: null, error: null },
    );
    await expect(banco.destinoDoContato("v")).rejects.toThrow(
      "destino_identificadores:fora_do_formato",
    );
    // o erro explícito continua com o código
    falso.estado.respostas.push({ data: null, error: { code: "57014", message: "x" } });
    await expect(banco.destinoDoContato("v")).rejects.toThrow("destino_conversa:57014");
    // a lista vazia de identificadores continua valendo "nenhum"
    falso.estado.respostas.push(
      { data: [{ contato_id: "k" }], error: null },
      { data: [], error: null },
    );
    await expect(banco.destinoDoContato("v")).resolves.toEqual([]);
  });

  it("gravarTranscricao que não acha a mensagem é erro", async () => {
    falso.estado.respostas.push({ data: [], error: null });
    await expect(banco.gravarTranscricao("m", "oi")).rejects.toThrow(
      "gravar_transcricao:mensagem_nao_encontrada",
    );
  });

  it("idExternoDaMensagem: só devolve o id da citada quando ela é da mesma conexão", async () => {
    falso.estado.respostas.push({
      data: { id_externo: " wamid.X ", conexao_id: "A" },
      error: null,
    });
    await expect(banco.idExternoDaMensagem("m7", "A")).resolves.toBe("wamid.X");
    expect(consulta(0)).toMatchObject({ tabela: "mensagens", op: "select" });
    expect(consulta(0).filtros).toContainEqual(["eq", "id", "m7"]);

    falso.estado.respostas.push({ data: { id_externo: "wamid.X", conexao_id: "B" }, error: null });
    await expect(banco.idExternoDaMensagem("m7", "A")).resolves.toBeNull();
    falso.estado.respostas.push({ data: { id_externo: null, conexao_id: "A" }, error: null });
    await expect(banco.idExternoDaMensagem("m7", "A")).resolves.toBeNull();
    falso.estado.respostas.push({ data: null, error: null });
    await expect(banco.idExternoDaMensagem("m7", "A")).resolves.toBeNull();
  });

  it("idExternoDaMensagem: erro do banco vira exceção só com o código", async () => {
    falso.estado.respostas.push({ data: null, error: { code: "08006", message: "detalhe" } });
    await expect(banco.idExternoDaMensagem("m7", "A")).rejects.toThrow("citacao_mensagem:08006");
  });

  it("pegarRodadasComRetornos: pegar_rodadas_com_retornos com os dois limites; pegarRodadas (o recuo) continua", async () => {
    const rodadas = [{ id: "r1" }, { id: "r2" }];
    falso.estado.respostaRpc = { data: rodadas, error: null };
    await expect(banco.pegarRodadasComRetornos(1, 1)).resolves.toEqual(rodadas);
    await banco.pegarRodadasComRetornos(1, 0);
    expect(falso.estado.rpcs).toEqual([
      { nome: "pegar_rodadas_com_retornos", args: { p_limite: 1, p_limite_puras: 1 } },
      { nome: "pegar_rodadas_com_retornos", args: { p_limite: 1, p_limite_puras: 0 } },
    ]);

    falso.estado.rpcs = [];
    falso.estado.respostaRpc = { data: [], error: null };
    await expect(banco.pegarRodadasComRetornos(1, 1)).resolves.toEqual([]);
    await expect(banco.pegarRodadas(1)).resolves.toEqual([]);
    expect(falso.estado.rpcs[1]).toEqual({ nome: "pegar_rodadas", args: { p_limite: 1 } });

    // desvio 124 do PR 2: a resposta sem representação não é "nenhuma rodada" (o ciclo trata
    // o erro, como o de banco)
    falso.estado.respostaRpc = { data: null, error: null };
    await expect(banco.pegarRodadasComRetornos(1, 1)).rejects.toThrow(
      /^pegar_rodadas_com_retornos:fora_do_formato$/,
    );
    await expect(banco.pegarRodadas(1)).rejects.toThrow(/^pegar_rodadas:fora_do_formato$/);

    // erro: só o código, como as outras
    falso.estado.respostaRpc = { data: null, error: { code: "57014", message: "detalhe" } };
    await expect(banco.pegarRodadasComRetornos(1, 1)).rejects.toThrow(
      /^pegar_rodadas_com_retornos:57014$/,
    );
  });

  it("marcarWorkerVisto grava worker_visto_em e worker_retornos_em (o mesmo instante) na linha 1; falha ou 0 linhas só vai para o log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      falso.estado.respostas.push({ data: [{ id: 1 }], error: null });
      const agora = new Date("2026-11-02T12:00:00.000Z");
      await expect(banco.marcarWorkerVisto(agora)).resolves.toBe(true);
      expect(consulta(0)).toMatchObject({
        tabela: "configuracao",
        op: "update",
        valores: {
          worker_visto_em: "2026-11-02T12:00:00.000Z",
          worker_retornos_em: "2026-11-02T12:00:00.000Z",
        },
      });
      // um update só, com as duas colunas e nada mais
      expect(Object.keys(consulta(0).valores as object).sort()).toEqual([
        "worker_retornos_em",
        "worker_visto_em",
      ]);
      expect(falso.estado.consultas).toHaveLength(1);
      expect(consulta(0).filtros).toContainEqual(["eq", "id", 1]);
      expect(log).not.toHaveBeenCalled();

      falso.estado.respostas.push({ data: null, error: { code: "08006", message: "detalhe" } });
      await expect(banco.marcarWorkerVisto()).resolves.toBe(false);
      expect(log).toHaveBeenLastCalledWith("worker_visto_falhou", "worker_visto:08006");

      falso.estado.respostas.push({ data: [], error: null });
      await expect(banco.marcarWorkerVisto()).resolves.toBe(false);
      expect(log).toHaveBeenLastCalledWith("worker_visto_falhou", "worker_visto:sem_configuracao");
    } finally {
      log.mockRestore();
    }
  });

  it("concluirEnvio sem ids manda texto vazio (o banco trata como nulo)", async () => {
    await banco.concluirEnvio("m", undefined, null);
    expect(rpc(0).args).toEqual({ p_msg: "m", p_id_externo: "", p_id_gateway: "" });
  });
});
