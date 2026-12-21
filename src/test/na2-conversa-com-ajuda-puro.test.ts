// As partes puras da conversa com ajuda na tela (spec, 2.3, 2.5 e 5.2):
// a resposta do servidor conferida antes de aparecer, o histórico e as respostas de cada pedido, e a
// conversa de ajuda guardada por conta.
import { afterEach, describe, expect, it } from "vitest";

import {
  FRASE_SEGUIR,
  MAX_FALA,
  MAX_ITENS_AJUDA,
  MAX_SUGESTAO,
  cortarUtf16,
  lerEntradaConversa,
} from "@/features/onboarding/conversa/ajudar";
import {
  ABERTA,
  acrescentar,
  ajudaDesligadaAgora,
  epocaDasConversas,
  esquecerConversasComAjuda,
  gravarLoja,
  historicoDoPedido,
  lerLoja,
  lerNaTela,
  respostasDoPedido,
  textoDeRecuperacao,
  tirarFala,
  type FalaAjuda,
} from "@/features/onboarding/conversa/conversaComAjuda";

afterEach(() => esquecerConversasComAjuda());

describe("lerNaTela: a resposta presa ao pedido e à geração", () => {
  it("aceita as variantes do pedido, com a fala e a sugestão pelos filtros", () => {
    expect(lerNaTela({ ok: true, tipo: "resposta", geracao: 4 }, "enviar", 4)).toEqual({ ok: true, tipo: "resposta" });
    expect(lerNaTela({ ok: true, tipo: "duvida", fala: " Me conta mais. ", fonte: "cerebro", geracao: 4 }, "enviar", 4)).toEqual({
      ok: true,
      tipo: "duvida",
      fala: "Me conta mais.",
      sugestao: null,
      fonte: "cerebro",
    });
    expect(
      lerNaTela({ ok: true, tipo: "sintese", fala: "Assim?", sugestao: "Oficina", fonte: "lovable", geracao: 1 }, "enviar", 1),
    ).toMatchObject({ ok: true, tipo: "sintese", sugestao: "Oficina" });
    expect(lerNaTela({ ok: true, tipo: "explicacao", fala: "Explico.", fonte: "cerebro", geracao: 2 }, "explicar", 2)).toMatchObject({
      ok: true,
      tipo: "explicacao",
    });
  });

  it("o que não é da variante, da geração, da lista ou do limite conta como falha", () => {
    const falha = { ok: false, erro: "falha", voltaEm: null };
    // outra geração
    expect(lerNaTela({ ok: true, tipo: "resposta", geracao: 3 }, "enviar", 4)).toEqual(falha);
    // o explicar que volta resposta, e o enviar que volta explicação
    expect(lerNaTela({ ok: true, tipo: "resposta", geracao: 1 }, "explicar", 1)).toEqual(falha);
    expect(lerNaTela({ ok: true, tipo: "explicacao", fala: "x", fonte: "cerebro", geracao: 1 }, "enviar", 1)).toEqual(falha);
    // a síntese sem sugestão, a fala vazia, longa demais, a fonte desconhecida, o tipo desconhecido
    expect(lerNaTela({ ok: true, tipo: "sintese", fala: "Assim?", fonte: "cerebro", geracao: 1 }, "enviar", 1)).toEqual(falha);
    expect(lerNaTela({ ok: true, tipo: "duvida", fala: "  ", fonte: "cerebro", geracao: 1 }, "enviar", 1)).toEqual(falha);
    expect(lerNaTela({ ok: true, tipo: "duvida", fala: "a".repeat(MAX_FALA + 1), fonte: "cerebro", geracao: 1 }, "enviar", 1)).toEqual(falha);
    expect(
      lerNaTela({ ok: true, tipo: "duvida", fala: "ok", sugestao: "b".repeat(MAX_SUGESTAO + 1), fonte: "cerebro", geracao: 1 }, "enviar", 1),
    ).toEqual(falha);
    expect(lerNaTela({ ok: true, tipo: "duvida", fala: "ok", fonte: "outra", geracao: 1 }, "enviar", 1)).toEqual(falha);
    expect(lerNaTela({ ok: true, tipo: "talvez", geracao: 1 }, "enviar", 1)).toEqual(falha);
    expect(lerNaTela(null, "enviar", 1)).toEqual(falha);
    expect(lerNaTela({ ok: false, erro: "outro", geracao: 1 }, "enviar", 1)).toEqual(falha);
  });

  it("os erros conhecidos passam, com o voltaEm do teto", () => {
    expect(lerNaTela({ ok: false, erro: "teto", voltaEm: "2026-12-08T03:00:00Z", geracao: 2 }, "enviar", 2)).toEqual({
      ok: false,
      erro: "teto",
      voltaEm: "2026-12-08T03:00:00Z",
    });
    expect(lerNaTela({ ok: false, erro: "sem_acesso", geracao: 2 }, "explicar", 2)).toEqual({ ok: false, erro: "sem_acesso", voltaEm: null });
  });

  it("o que parece chave na fala vira '[chave apagada]' antes de aparecer", () => {
    const r = lerNaTela(
      { ok: true, tipo: "explicacao", fala: "Use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789", fonte: "cerebro", geracao: 1 },
      "explicar",
      1,
    );
    expect(r.ok && r.tipo === "explicacao" ? r.fala : "").not.toMatch(/sk-ant/);
  });
});

describe("o histórico e as respostas de cada pedido", () => {
  it("vão só as falas da pessoa e as explicações da Nina (sem a frase de seguir), as 8 mais novas", () => {
    const falas: FalaAjuda[] = [];
    for (let i = 1; i <= 6; i++) {
      falas.push({ id: falas.length + 1, de: "eu", texto: `pergunta ${i}` });
      falas.push({ id: falas.length + 1, de: "nina", tipo: "duvida", texto: `resposta ${i}`, ...(i === 6 ? { sugestao: "sug" } : {}) });
    }
    falas.push({ id: 99, de: "nina", tipo: "seguir", texto: FRASE_SEGUIR });
    const h = historicoDoPedido(falas);
    expect(h).toHaveLength(MAX_ITENS_AJUDA);
    expect(h.at(-1)).toEqual({ de: "nina", texto: "resposta 6\nsug" });
    expect(h.some((m) => m.texto === FRASE_SEGUIR)).toBe(false);
  });

  it("as respostas: só os campos do Contexto, sem as vazias", () => {
    const r = respostasDoPedido({ empresa_oferta: "Oficina", preco: "  ", outro: "x" } as never);
    expect(r).toEqual({ empresa_oferta: "Oficina" });
  });
});

describe("a conversa de ajuda guardada por conta", () => {
  it("cada conta tem a sua; o Sair esquece tudo e muda a época", () => {
    const a = acrescentar(lerLoja("a"), "preco", [{ de: "eu", texto: "oi" }]);
    gravarLoja("a", a.loja);
    expect(lerLoja("a").falas.preco).toHaveLength(1);
    expect(lerLoja("b").falas.preco).toBeUndefined();
    gravarLoja("a", tirarFala(lerLoja("a"), "preco", a.ids[0]!));
    expect(lerLoja("a").falas.preco).toEqual([]);
    const antes = epocaDasConversas();
    esquecerConversasComAjuda();
    expect(epocaDasConversas()).toBe(antes + 1);
    expect(lerLoja("a").falas).toEqual({});
  });

  it("a ajuda desligada pelo teto volta no fim dele; a de sem_acesso fica", () => {
    const base = lerLoja(null);
    expect(ajudaDesligadaAgora({ ...base, desligada: { motivo: "teto", ate: 1000 } }, 999)).toBe(true);
    expect(ajudaDesligadaAgora({ ...base, desligada: { motivo: "teto", ate: 1000 } }, 1000)).toBe(false);
    expect(ajudaDesligadaAgora({ ...base, desligada: { motivo: "sem_acesso", ate: null } }, 5)).toBe(true);
  });

  it("o texto de recuperação de cada estado", () => {
    expect(textoDeRecuperacao(ABERTA)).toBeNull();
    expect(textoDeRecuperacao({ fase: "pensando", p: 1, m: "m" })).toBe("m");
    expect(textoDeRecuperacao({ fase: "pendente", p: 1, m: "m", podeTentar: true })).toBe("m");
    expect(textoDeRecuperacao({ fase: "sintese", p: 1, m: "m", idFala: 2, sugestao: "s" })).toBe("s");
    expect(textoDeRecuperacao({ fase: "ajuda", p: 1, m: "m", idFala: 2 })).toBeNull();
  });
});

describe("B3: o corte do pedido na unidade do servidor (UTF-16), sem partir emoji", () => {
  it("uma conversa longa com emoji passa na entrada do servidor, e nenhum texto termina com meio emoji", () => {
    const falas: FalaAjuda[] = [
      { id: 1, de: "eu", texto: `Vendemos 😀 ${"😀".repeat(1500)}` },
      { id: 2, de: "nina", tipo: "duvida", texto: `Me conta mais. ${"🙂".repeat(400)}`, sugestao: "🙂".repeat(1000) },
    ];
    const ajuda = historicoDoPedido(falas);
    const respostas = respostasDoPedido({ empresa_oferta: "🚗".repeat(900), preco: `a${"💰".repeat(800)}` });
    const pedido = { conta: "c", indice: 1, pedido: "explicar", texto: "", ajuda, respostas, geracao: 1 };
    expect(() => lerEntradaConversa(pedido)).not.toThrow();
    for (const t of [...ajuda.map((m) => m.texto), ...Object.values(respostas)]) {
      expect(t).not.toMatch(/[\uD800-\uDBFF]$/);
      expect(t).not.toMatch(/^[\uDC00-\uDFFF]/);
    }
    // e o pedido seguinte, com a mesma conversa, também passa (antes, todos eram recusados)
    expect(() => lerEntradaConversa({ ...pedido, pedido: "enviar", texto: "😀".repeat(2000) })).not.toThrow();
  });

  it("cortarUtf16 para antes de um par partido e não mexe no que cabe", () => {
    expect(cortarUtf16("a😀", 2)).toBe("a");
    expect(cortarUtf16("ab😀", 4)).toBe("ab😀");
    expect(cortarUtf16("abc", 2)).toBe("ab");
    expect(cortarUtf16("😀😀", 3)).toBe("😀");
  });
});
