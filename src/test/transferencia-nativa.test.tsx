import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { pedidoDaLigacao } from "@/features/mensageria/telefone/transferencia";
import { AvisoTransferencia } from "@/features/plataforma/ligacoes/AvisoTransferencia";
import type { AvisoMudanca } from "@/features/plataforma/dados/tempoReal";

let ouvir: (a: AvisoMudanca) => void;
vi.mock("@/features/plataforma/dados/tempoReal", () => ({
  useOuvirAvisos(fn: typeof ouvir) {
    ouvir = fn;
  },
}));
const chamada = {
  id: "1",
  conversa_id: "contato1",
  canal: "telefone",
  status: "em_andamento",
  passou_equipe: true,
  numero_externo: "5511900000001",
  resumo: pedidoDaLigacao("Quer os valores do clareamento."),
};
const mudanca = (n: Record<string, unknown> = {}): AvisoMudanca => ({
  table: "ligacoes",
  eventType: "UPDATE",
  new: { ...chamada, ...n },
});
afterEach(() => {
  vi.useRealTimers();
});
it("mostra um único aviso por chamada e abre a conversa certa na presença de pedidos simultâneos", () => {
  const abrir = vi.fn();
  render(<AvisoTransferencia abrir={abrir} />);
  act(() => {
    ouvir(mudanca());
    ouvir(mudanca());
    ouvir(mudanca({ id: "2", conversa_id: "contato2", resumo: pedidoDaLigacao("Outra dúvida.") }));
  });
  expect(screen.getByText("Quer os valores do clareamento.")).toBeVisible();
  expect(document.body.textContent).not.toContain(chamada.numero_externo);
  fireEvent.click(screen.getByRole("button", { name: /Próximo pedido/ }));
  expect(screen.getByText("Outra dúvida.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Abrir conversa" }));
  expect(abrir).toHaveBeenCalledWith("contato2");
  expect(screen.queryByRole("status")).toBeNull();
});
it("some em um minuto e omite dados da fala no cartão", () => {
  vi.useFakeTimers();
  render(<AvisoTransferencia abrir={vi.fn()} />);
  act(() => ouvir(mudanca({ resumo: pedidoDaLigacao("Ligue para " + chamada.numero_externo) })));
  expect(screen.getByText("A pessoa pediu para falar com a equipe.")).toBeVisible();
  act(() => vi.advanceTimersByTime(60000));
  expect(screen.queryByRole("status")).toBeNull();
});
it.each([
  { canal: "whatsapp" },
  { status: "concluida" },
  { passou_equipe: false },
  { resumo: null },
  { resumo: "Ligação normal" },
])("não cria alerta sem pedido ativo de transferência %j", (n) => {
  render(<AvisoTransferencia abrir={vi.fn()} />);
  act(() => ouvir(mudanca(n)));
  expect(screen.queryByRole("status")).toBeNull();
});

it("dá a cada pedido simultâneo um minuto visível", () => {
  vi.useFakeTimers();
  render(<AvisoTransferencia abrir={vi.fn()} />);
  act(() => {
    ouvir(mudanca());
    ouvir(mudanca({ id: "2", resumo: pedidoDaLigacao("Segundo pedido.") }));
  });
  expect(screen.getByText(/final 0001 · [+]1/)).toBeVisible();
  act(() => vi.advanceTimersByTime(60000));
  expect(screen.getByText("Segundo pedido.")).toBeVisible();
  act(() => vi.advanceTimersByTime(60000));
  expect(screen.queryByRole("status")).toBeNull();
});
