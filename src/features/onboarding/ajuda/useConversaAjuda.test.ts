import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PRAZO_NAVEGADOR_AJUDA_MS, type EstadoAjuda, type PedidoAjuda, type ResultadoAjuda, type ServidorAjuda } from "@/features/plataforma/consultora/ajuda";
import type { DiagnosticoEvolution } from "@/features/servidor/diagnostico-evolution";

import { anexarDiagnostico, esquecerErrosDaAba, limparErroDaEtapa, mostrarErroDaEtapa } from "./erroDaEtapa";
import { esquecerSegredosDaTela } from "./segredosNaTela";
import { esquecerConversasAjuda, textoDoErroAjuda, useConversaAjuda } from "./useConversaAjuda";

type Pendente = { pedido: PedidoAjuda; responder: (r: ResultadoAjuda) => void; falhar: () => void };

function servidorFalso() {
  const pendentes: Pendente[] = [];
  const servidor: ServidorAjuda = {
    perguntar: vi.fn(
      (pedido: PedidoAjuda) =>
        new Promise<ResultadoAjuda>((resolve, reject) => {
          pendentes.push({ pedido, responder: resolve, falhar: () => reject(new Error("rede")) });
        }),
    ),
    estado: vi.fn(async () => ({ ok: true as const, disponivel: true, fonte: "cerebro" as const, motivo: null, restantes: 40 })),
  };
  return { servidor, pendentes };
}

function ok(geracao: number, texto = "Resposta.", extra: Partial<Extract<ResultadoAjuda, { ok: true }>> = {}): ResultadoAjuda {
  return { ok: true, texto, guias: [], conferida: true, fonte: "lovable", restantes: 49, geracao, ...extra };
}

afterEach(() => {
  esquecerErrosDaAba();
  esquecerConversasAjuda();
  limparErroDaEtapa();
  esquecerSegredosDaTela();
  document.body.innerHTML = "";
});

describe("useConversaAjuda", () => {
  it("pergunta, mostra digitando e grava a resposta com a troca no histórico seguinte", async () => {
    const { servidor, pendentes } = servidorFalso();
    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "cerebro", gateway: null }));

    act(() => result.current.perguntar("  Qual IA eu escolho?  "));
    expect(result.current.digitando).toBe(true);
    expect(result.current.mensagens).toEqual([{ id: 1, de: "eu", texto: "Qual IA eu escolho?" }]);
    expect(pendentes[0]!.pedido).toMatchObject({
      pergunta: "Qual IA eu escolho?",
      historico: [],
      geracao: 0,
      contexto: { etapa: "cerebro", gateway: null, erro: null, diagnostico: null },
    });

    await act(async () => pendentes[0]!.responder(ok(0, "A Claude é um bom começo.")));
    expect(result.current.digitando).toBe(false);
    expect(result.current.mensagens.at(-1)).toEqual({ id: 2, de: "nina", texto: "A Claude é um bom começo." });
    expect(result.current.fonte).toBe("lovable");
    expect(result.current.restantes).toBe(49);

    act(() => result.current.perguntar("E a chave?"));
    expect(pendentes[1]!.pedido.historico).toEqual([{ pergunta: "Qual IA eu escolho?", resposta: "A Claude é um bom começo." }]);
  });

  it("não manda pergunta vazia nem uma segunda enquanto a primeira não voltou", () => {
    const { servidor } = servidorFalso();
    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "cerebro", gateway: null }));
    act(() => result.current.perguntar("   "));
    expect(servidor.perguntar).not.toHaveBeenCalled();
    act(() => result.current.perguntar("Um"));
    act(() => result.current.perguntar("Dois"));
    expect(servidor.perguntar).toHaveBeenCalledTimes(1);
  });

  it("o erro da etapa na tela vai no contexto, com o diagnóstico da mesma tentativa", () => {
    const { servidor, pendentes } = servidorFalso();
    const tentativa = mostrarErroDaEtapa(
      { etapa: "conexao", gateway: "evolution", titulo: "Não conectou", texto: "O servidor recusou a chave." },
      { conta: null },
    )!;
    const diag = { endereco: "sem_https" } as unknown as DiagnosticoEvolution;
    expect(anexarDiagnostico(tentativa, diag)).toBe(true);
    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "conexao", gateway: null }));

    act(() => result.current.perguntar("O que faço?", { sobreOErro: true }));
    expect(result.current.mensagens[0]).toMatchObject({ sobreOErro: true });
    expect(pendentes[0]!.pedido.contexto).toEqual({
      etapa: "conexao",
      gateway: "evolution",
      erro: { titulo: "Não conectou", texto: "O servidor recusou a chave." },
      diagnostico: diag,
    });
  });

  it("sem saber a conta, a ajuda não responde: nada vai ao servidor, nem a pergunta nem o estado", () => {
    const { servidor } = servidorFalso();
    const { result, rerender } = renderHook(({ conta }) => useConversaAjuda({ servidor, conta, etapa: "cerebro", gateway: null }), {
      initialProps: { conta: null as string | null },
    });
    expect(result.current.disponivel).toBe(false);
    act(() => result.current.conferir());
    act(() => result.current.perguntar("Oi"));
    expect(servidor.estado).not.toHaveBeenCalled();
    expect(servidor.perguntar).not.toHaveBeenCalled();
    expect(result.current.mensagens).toHaveLength(0);
    // a conta chegou: a ajuda volta a perguntar
    rerender({ conta: "u1" });
    expect(result.current.disponivel).toBeNull();
    act(() => result.current.perguntar("Oi"));
    expect(servidor.perguntar).toHaveBeenCalledTimes(1);
  });

  it("o erro do formulário de outra conta não vai ao servidor, nem com o diagnóstico; o da conta que pergunta vai", () => {
    const { servidor, pendentes } = servidorFalso();
    const tentativa = mostrarErroDaEtapa({ etapa: "conexao", gateway: "evolution", titulo: "Da u1", texto: "" }, { conta: "u1" })!;
    anexarDiagnostico(tentativa, { endereco: "sem_https" } as unknown as DiagnosticoEvolution);
    const { result, rerender } = renderHook(({ conta }) => useConversaAjuda({ servidor, conta, etapa: "conexao", gateway: null }), {
      initialProps: { conta: "u2" },
    });
    act(() => result.current.perguntar("O que faço?"));
    expect(pendentes[0]!.pedido.contexto).toMatchObject({ erro: null, diagnostico: null });
    // o servidor confere que a sessão é a da conta que pergunta
    expect(pendentes[0]!.pedido.conta).toBe("u2");
    rerender({ conta: "u1" });
    act(() => result.current.perguntar("E agora?"));
    expect(pendentes[1]!.pedido.contexto).toMatchObject({ erro: { titulo: "Da u1" }, diagnostico: { endereco: "sem_https" } });
  });

  it("o erro de outra etapa não entra; o diagnóstico de tentativa velha é recusado", () => {
    const { servidor, pendentes } = servidorFalso();
    const velha = mostrarErroDaEtapa({ etapa: "conexao", gateway: "evolution", titulo: "A", texto: "" }, { conta: null })!;
    mostrarErroDaEtapa({ etapa: "conexao", gateway: "evolution", titulo: "B", texto: "" }, { conta: null });
    expect(anexarDiagnostico(velha, { endereco: "ok" } as unknown as DiagnosticoEvolution)).toBe(false);

    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "voz", gateway: null }));
    act(() => result.current.perguntar("Oi"));
    expect(pendentes[0]!.pedido.contexto.erro).toBeNull();
  });

  it("limpar descarta a resposta que chega depois (geração velha)", async () => {
    const { servidor, pendentes } = servidorFalso();
    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "cerebro", gateway: null }));
    act(() => result.current.perguntar("Um"));
    act(() => result.current.limpar());
    expect(result.current.mensagens).toEqual([]);
    expect(result.current.digitando).toBe(false);
    await act(async () => pendentes[0]!.responder(ok(0, "Velha")));
    expect(result.current.mensagens).toEqual([]);

    act(() => result.current.perguntar("Dois"));
    expect(pendentes[1]!.pedido.geracao).toBe(1);
  });

  it("cada conta tem a sua conversa; a resposta vai para a conta que perguntou", async () => {
    const { servidor, pendentes } = servidorFalso();
    const { result, rerender } = renderHook((p: { conta: string }) => useConversaAjuda({ servidor, conta: p.conta, etapa: "cerebro", gateway: null }), {
      initialProps: { conta: "u1" },
    });
    act(() => result.current.perguntar("Da u1"));
    rerender({ conta: "u2" });
    expect(result.current.mensagens).toEqual([]);
    expect(result.current.digitando).toBe(false);
    // a u2 pergunta enquanto a da u1 está no ar
    act(() => result.current.perguntar("Da u2"));
    expect(servidor.perguntar).toHaveBeenCalledTimes(2);
    await act(async () => pendentes[0]!.responder(ok(0, "Para u1")));
    expect(result.current.mensagens.map((m) => m.texto)).toEqual(["Da u2"]);
    rerender({ conta: "u1" });
    expect(result.current.mensagens.map((m) => m.texto)).toEqual(["Da u1", "Para u1"]);
    expect(result.current.digitando).toBe(false);
    act(() => result.current.perguntar("De novo"));
    expect(servidor.perguntar).toHaveBeenCalledTimes(3);
  });

  it("fechar o painel com a pergunta no ar: ao abrir, ainda digitando, e a resposta chega", async () => {
    const { servidor, pendentes } = servidorFalso();
    const primeiro = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "cerebro", gateway: null }));
    act(() => primeiro.result.current.perguntar("Oi"));
    primeiro.unmount();
    const segundo = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "cerebro", gateway: null }));
    expect(segundo.result.current.digitando).toBe(true);
    await act(async () => pendentes[0]!.responder(ok(0, "Olá")));
    expect(segundo.result.current.digitando).toBe(false);
    expect(segundo.result.current.mensagens.map((m) => m.texto)).toEqual(["Oi", "Olá"]);
  });

  it("sair com a pergunta no ar: a resposta que chega depois não recria a conversa (voltar com a mesma conta)", async () => {
    const { servidor, pendentes } = servidorFalso();
    const antes = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "cerebro", gateway: null }));
    act(() => antes.result.current.perguntar("Qual é a senha certa?"));
    antes.unmount();
    // o Sair
    esquecerConversasAjuda();
    await act(async () => pendentes[0]!.responder(ok(0, "Resposta da sessão anterior")));
    // a mesma conta entra de novo: conversa vazia, e a pergunta seguinte não leva a troca antiga
    const depois = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "cerebro", gateway: null }));
    expect(depois.result.current.mensagens).toEqual([]);
    expect(depois.result.current.digitando).toBe(false);
    act(() => depois.result.current.perguntar("Oi"));
    expect(pendentes[1]!.pedido.historico).toEqual([]);
    // a falha de rede atrasada também não volta
    const outro = servidorFalso();
    const terceiro = renderHook(() => useConversaAjuda({ servidor: outro.servidor, conta: "u2", etapa: "cerebro", gateway: null }));
    act(() => terceiro.result.current.perguntar("Oi"));
    esquecerConversasAjuda();
    await act(async () => outro.pendentes[0]!.falhar());
    expect(terceiro.result.current.mensagens).toEqual([]);
  });

  it("a conversa sobrevive a fechar e abrir o painel (desmontar) na mesma aba", async () => {
    const { servidor, pendentes } = servidorFalso();
    const primeiro = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "cerebro", gateway: null }));
    act(() => primeiro.result.current.perguntar("Oi"));
    await act(async () => pendentes[0]!.responder(ok(0, "Olá")));
    primeiro.unmount();
    const segundo = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "conexao", gateway: null }));
    expect(segundo.result.current.mensagens.map((m) => m.texto)).toEqual(["Oi", "Olá"]);
  });

  it("recusa do servidor vira texto fixo e não entra no histórico; teto marca indisponível", async () => {
    const { servidor, pendentes } = servidorFalso();
    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "cerebro", gateway: null }));
    act(() => result.current.perguntar("Um"));
    await act(async () => pendentes[0]!.responder({ ok: false, erro: "teto", geracao: 0 }));
    expect(result.current.mensagens.at(-1)!.texto).toBe(textoDoErroAjuda("teto"));
    expect(result.current.disponivel).toBe(false);
    expect(result.current.motivo).toBe("teto");

    act(() => result.current.perguntar("Dois"));
    expect(pendentes[1]!.pedido.historico).toEqual([]);
    await act(async () => pendentes[1]!.falhar());
    expect(result.current.mensagens.at(-1)!.texto).toBe(textoDoErroAjuda("falha"));
    expect(result.current.digitando).toBe(false);
  });

  it("o estado lido antes da resposta da pergunta chega velho: não religa depois do teto nem troca a fonte", async () => {
    const { servidor, pendentes } = servidorFalso();
    const estados: ((r: EstadoAjuda) => void)[] = [];
    servidor.estado = vi.fn(() => new Promise<EstadoAjuda>((ok) => estados.push(ok)));
    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "cerebro", gateway: null }));
    // abriu o painel (confere) e perguntou; o teto chega antes do estado
    act(() => result.current.conferir());
    act(() => result.current.perguntar("Um"));
    await act(async () => pendentes[0]!.responder({ ok: false, erro: "teto", geracao: 0 }));
    await act(async () => estados[0]!({ ok: true, disponivel: true, fonte: "cerebro", motivo: null, restantes: 3 }));
    expect(result.current).toMatchObject({ disponivel: false, motivo: "teto" });
    // a fonte que a resposta deu também fica: o estado velho não a troca
    act(() => result.current.conferir());
    await act(async () => estados[1]!({ ok: true, disponivel: true, fonte: "cerebro", motivo: null, restantes: 40 }));
    expect(result.current.fonte).toBe("cerebro");
    act(() => result.current.conferir());
    act(() => result.current.limpar());
    act(() => result.current.perguntar("Dois"));
    await act(async () => pendentes[1]!.responder(ok(1, "Pela IA do Lovable.")));
    await act(async () => estados[2]!({ ok: true, disponivel: true, fonte: "cerebro", motivo: null, restantes: 40 }));
    expect(result.current.fonte).toBe("lovable");
    // duas leituras no ar: só a última vale
    act(() => result.current.conferir());
    act(() => result.current.conferir());
    await act(async () => estados[4]!({ ok: true, disponivel: true, fonte: "lovable", motivo: null, restantes: 7 }));
    await act(async () => estados[3]!({ ok: true, disponivel: false, fonte: null, motivo: "sem_ia", restantes: null }));
    expect(result.current).toMatchObject({ disponivel: true, restantes: 7 });
  });

  it("o pedido que não volta (o login ou a rede travaram): depois do prazo do navegador, demorou, e a resposta atrasada não entra", async () => {
    vi.useFakeTimers();
    try {
      const { servidor, pendentes } = servidorFalso();
      const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "cerebro", gateway: null }));
      act(() => result.current.perguntar("Um"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PRAZO_NAVEGADOR_AJUDA_MS - 100);
      });
      expect(result.current.digitando).toBe(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(result.current.digitando).toBe(false);
      expect(result.current.mensagens.at(-1)!.texto).toBe(textoDoErroAjuda("demorou"));
      // a resposta que chega depois não aparece
      await act(async () => pendentes[0]!.responder(ok(0, "Tarde demais.")));
      expect(result.current.mensagens.map((m) => m.texto)).not.toContain("Tarde demais.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("guias da resposta viram parte da mensagem; o estado vem do servidor ao conferir", async () => {
    const { servidor, pendentes } = servidorFalso();
    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "conexao", gateway: "evolution" }));
    await act(async () => result.current.conferir());
    expect(result.current.disponivel).toBe(true);
    expect(result.current.fonte).toBe("cerebro");
    act(() => result.current.perguntar("Como acho a chave?"));
    await act(async () => pendentes[0]!.responder(ok(0, "Veja o guia.", { guias: ["evolution"] as never })));
    expect(result.current.mensagens.at(-1)!.guias).toEqual(["evolution"]);
  });

  it("a chave colada na pergunta sai antes de tudo: nem o chat, nem o histórico, nem o servidor a veem", async () => {
    // a chave da Evolution não tem cara de chave; só o campo de segredo da tela diz que é
    const chave = "minhaChaveGlobalDaEvolution2026";
    const el = document.createElement("input");
    el.type = "text";
    el.setAttribute("data-segredo", "");
    el.value = chave;
    document.body.append(el);
    const { servidor, pendentes } = servidorFalso();
    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "conexao", gateway: "evolution" }));
    act(() => result.current.perguntar(`A chave é ${chave}, está certa?`));
    expect(result.current.mensagens[0]!.texto).toBe("A chave é [chave apagada], está certa?");
    expect(pendentes[0]!.pedido.pergunta).toBe("A chave é [chave apagada], está certa?");
    await act(async () => pendentes[0]!.responder(ok(0, "Não consigo ver a chave por aqui.")));
    act(() => result.current.perguntar("E agora?"));
    expect(JSON.stringify(pendentes[1]!.pedido)).not.toContain(chave);
  });

  it("a resposta que repete o valor de um campo de segredo aparece apagada, no chat e no histórico", async () => {
    // só letras e com espaço: o filtro do servidor não tem como saber que é chave
    const chave = "casa verde";
    const el = document.createElement("input");
    el.type = "password";
    el.value = chave;
    document.body.append(el);
    const { servidor, pendentes } = servidorFalso();
    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "conexao", gateway: "evolution" }));
    act(() => result.current.perguntar("Por que não conectou?"));
    await act(async () => pendentes[0]!.responder(ok(0, "Você usou casa verde como chave? Use a global.")));
    expect(result.current.mensagens.at(-1)!.texto).toBe("Você usou [chave apagada] como chave? Use a global.");
    act(() => result.current.perguntar("E agora?"));
    expect(pendentes[1]!.pedido.historico).toEqual([
      { pergunta: "Por que não conectou?", resposta: "Você usou [chave apagada] como chave? Use a global." },
    ]);
  });

  it("o histórico reenviado passa pelos valores da tela de agora: o que virou chave depois não volta ao servidor", async () => {
    const { servidor, pendentes } = servidorFalso();
    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "conexao", gateway: "evolution" }));
    // antes de preencher o campo, "casa verde" é só texto
    act(() => result.current.perguntar("Onde devo colar casa verde?"));
    await act(async () => pendentes[0]!.responder(ok(0, "Cole casa verde no campo Chave.")));
    // depois, a pessoa põe esse valor no campo da chave
    const el = document.createElement("input");
    el.type = "password";
    el.value = "casa verde";
    document.body.append(el);
    act(() => result.current.perguntar("E agora?"));
    expect(pendentes[1]!.pedido.historico).toEqual([
      { pergunta: "Onde devo colar [chave apagada]?", resposta: "Cole [chave apagada] no campo Chave." },
    ]);
    expect(JSON.stringify(pendentes[1]!.pedido)).not.toContain("casa verde");
  });

  it("trocou de conta: o estado que a conta anterior pediu e chega depois não vale para a nova", async () => {
    const respostas: Array<(r: EstadoAjuda) => void> = [];
    const { servidor } = servidorFalso();
    servidor.estado = vi.fn(() => new Promise<EstadoAjuda>((r) => respostas.push(r)));
    const { result, rerender } = renderHook((p: { conta: string }) => useConversaAjuda({ servidor, conta: p.conta, etapa: "cerebro", gateway: null }), {
      initialProps: { conta: "u1" },
    });
    act(() => result.current.conferir());
    rerender({ conta: "u2" });
    // a conta nova começa sem saber se a ajuda atende
    expect(result.current.disponivel).toBeNull();
    await act(async () => respostas[0]!({ ok: true, disponivel: false, fonte: null, motivo: "teto", restantes: 0 }));
    expect(result.current.disponivel).toBeNull();
    expect(result.current.motivo).toBeNull();
    // o que a conta nova pede vale
    act(() => result.current.conferir());
    await act(async () => respostas[1]!({ ok: true, disponivel: true, fonte: "lovable", motivo: null, restantes: 40 }));
    expect(result.current.disponivel).toBe(true);
    expect(result.current.fonte).toBe("lovable");
    // e a leitura de antes de ir e voltar (u2 e de novo u1) também não vale: o estado recomeçou
    rerender({ conta: "u1" });
    act(() => result.current.conferir());
    rerender({ conta: "u2" });
    rerender({ conta: "u1" });
    await act(async () => respostas[2]!({ ok: true, disponivel: false, fonte: null, motivo: "teto", restantes: 0 }));
    expect(result.current.disponivel).toBeNull();
  });

  it("a recusa que chega depois de limpar a conversa (outra etapa) não desliga a conversa nova", async () => {
    const { servidor, pendentes } = servidorFalso();
    const { result } = renderHook(() => useConversaAjuda({ servidor, conta: "u1", etapa: "conexao", gateway: null }));
    await act(async () => result.current.conferir());
    act(() => result.current.perguntar("Um"));
    act(() => result.current.perguntar("Dois")); // não sai: a primeira está no ar
    act(() => result.current.limpar());
    await act(async () => pendentes[0]!.responder({ ok: false, erro: "sem_ia", geracao: 0 }));
    expect(result.current.disponivel).toBe(true);
    expect(result.current.motivo).toBeNull();
    expect(result.current.mensagens).toEqual([]);
    // a de agora, sim, vale
    act(() => result.current.perguntar("Três"));
    await act(async () => pendentes[1]!.responder({ ok: false, erro: "teto", geracao: 1 }));
    expect(result.current.disponivel).toBe(false);
    expect(result.current.motivo).toBe("teto");
  });

  it("trocou de conta com o estado já lido: volta a não se saber", async () => {
    const { servidor } = servidorFalso();
    const { result, rerender } = renderHook((p: { conta: string }) => useConversaAjuda({ servidor, conta: p.conta, etapa: "cerebro", gateway: null }), {
      initialProps: { conta: "u1" },
    });
    await act(async () => result.current.conferir());
    expect(result.current.disponivel).toBe(true);
    rerender({ conta: "u2" });
    expect(result.current.disponivel).toBeNull();
    expect(result.current.fonte).toBeNull();
  });

  it("os textos de erro não têm travessão", () => {
    for (const e of ["sem_acesso", "pergunta_invalida", "sem_ia", "teto", "ocupada", "demorou", "ia_indisponivel", "falha"] as const) {
      expect(textoDoErroAjuda(e)).not.toMatch(/[—–]/);
    }
  });
});
