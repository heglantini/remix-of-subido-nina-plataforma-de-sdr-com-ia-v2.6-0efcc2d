import { QueryClient } from "@tanstack/react-query";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { criarAcoesBanco } from "@/features/plataforma/dados";
import { microssegundos } from "@/features/plataforma/kanban/filaObservacoes";

// A8 (revisão 3 do código): a fila das observações confere a sessão logo antes de gravar, e a
// gravação tem de sair com o token dessa sessão conferida, não com o que o cliente ler na hora do
// envio (outra aba pode trocar a sessão entre conferir e mandar). Aqui vale o supabase-js de verdade,
// com o fetch trocado: o cabeçalho que vai na requisição é o que se confere.

const URL_BANCO = "https://exemplo.supabase.co";

function clienteComOutraSessao() {
  const pedidos: { url: string; autorizacao: string | null }[] = [];
  const fetch = vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const cabecalhos = new Headers(init?.headers);
    pedidos.push({ url: String(entrada), autorizacao: cabecalhos.get("Authorization") });
    return new Response(JSON.stringify([{ id: "ct-1", atualizado_em: "2026-12-07T12:00:01.123456+00:00" }]), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  // a sessão que o cliente lê na hora do envio já é a de outra conta (a troca em outra aba)
  const cliente = createClient(URL_BANCO, "chave-publica", {
    accessToken: async () => "tk-da-outra-aba",
    global: { fetch },
  });
  return { cliente, pedidos };
}

describe("A8: a gravação das observações sai com o token conferido", () => {
  it("com o token da fila, o cabeçalho enviado é o dele, mesmo com o cliente em outra sessão", async () => {
    const { cliente, pedidos } = clienteComOutraSessao();
    const acoes = criarAcoesBanco(cliente as never, new QueryClient());
    const r = await acoes.editarContato("ct-1", { observacoes: "Liga cedo" }, { token: "tk-conferido" });
    expect(r).toEqual({ ok: true, valor: "2026-12-07T12:00:01.123456+00:00" });
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.url).toContain("/rest/v1/contatos");
    expect(pedidos[0]!.autorizacao).toBe("Bearer tk-conferido");
  });

  it("sem o token (as outras telas), vale a sessão do cliente, como antes", async () => {
    const { cliente, pedidos } = clienteComOutraSessao();
    const acoes = criarAcoesBanco(cliente as never, new QueryClient());
    await acoes.editarContato("ct-1", { observacoes: "Liga cedo" });
    expect(pedidos[0]!.autorizacao).toBe("Bearer tk-da-outra-aba");
  });
});

describe("a versão do registro em microssegundos (revisão 3 do código, B)", () => {
  it("duas gravações no mesmo milissegundo têm versões diferentes", () => {
    const a = microssegundos("2026-12-07T12:00:01.123400+00:00")!;
    const b = microssegundos("2026-12-07T12:00:01.123456+00:00")!;
    expect(b > a).toBe(true);
    expect(b - a).toBe(56n);
  });

  it("lê o fuso, a fração curta e a falta de fração", () => {
    expect(microssegundos("2026-12-07T09:00:01.5-03:00")).toBe(microssegundos("2026-12-07T12:00:01.500000Z"));
    expect(microssegundos("2026-12-07T12:00:01+00:00")! + 1n).toBe(microssegundos("2026-12-07T12:00:01.000001+00:00"));
    expect(microssegundos("não é data")).toBeNull();
  });
});
