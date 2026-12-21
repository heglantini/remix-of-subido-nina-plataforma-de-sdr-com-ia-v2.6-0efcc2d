import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { RamalNaNina } from "./RamalNaNina";
import { usarRamal } from "./usarRamal";

vi.mock("./usarRamal", () => ({ usarRamal: vi.fn() }));

function montar(fase: ReturnType<typeof usarRamal>["fase"], mensagem = "") {
  const ramal = {
    fase,
    mensagem,
    final: "1234",
    ligar: vi.fn(),
    desligar: vi.fn(),
    atender: vi.fn(),
    encerrar: vi.fn(),
  };
  vi.mocked(usarRamal).mockReturnValue(ramal);
  const barra = document.createElement("div");
  const barraMovel = document.createElement("div");
  const tela = render(<RamalNaNina membroId="membro" barra={barra} barraMovel={barraMovel} />);
  return { ramal, barra, barraMovel, tela };
}

it("não exibe controles sem autorização", () => {
  const { barra, barraMovel, tela } = montar("oculto");
  expect(
    barra.childElementCount + barraMovel.childElementCount + tela.container.childElementCount,
  ).toBe(0);
});

it("liga só com clique e usa o mesmo ramal nas duas barras", () => {
  const { ramal, barra, barraMovel, tela } = montar("desligado");
  expect(usarRamal).toHaveBeenCalledWith("membro");
  expect(ramal.ligar).not.toHaveBeenCalled();
  for (const alvo of [barra, barraMovel]) {
    fireEvent.click(within(alvo).getByRole("button", { name: /Ficar disponível/ }));
  }
  expect(ramal.ligar).toHaveBeenCalledTimes(2);
  tela.unmount();
  expect(barra.childElementCount + barraMovel.childElementCount).toBe(0);
});

it.each(["livre", "conectando"] as const)("desliga o ramal em %s", (fase) => {
  const { barra, ramal } = montar(fase);
  fireEvent.click(within(barra).getByRole("button"));
  expect(ramal.desligar).toHaveBeenCalledOnce();
});

it("anuncia o final e permite assumir com um clique", () => {
  const { ramal } = montar("tocando");
  expect(screen.getByRole("alert").textContent).toContain("final 1234");
  fireEvent.click(screen.getByRole("button", { name: "Assumir ligação" }));
  expect(ramal.atender).toHaveBeenCalledOnce();
});

it.each(["tocando", "atendendo", "conversa"] as const)("encerra só a chamada em %s", (fase) => {
  const { ramal } = montar(fase);
  fireEvent.click(
    screen.getByRole("button", { name: fase === "tocando" ? "Recusar" : "Desligar ligação" }),
  );
  expect(ramal.encerrar).toHaveBeenCalledOnce();
  expect(ramal.desligar).not.toHaveBeenCalled();
  expect(ramal.atender).not.toHaveBeenCalled();
});

it("mostra o erro e permite tentar de novo", () => {
  const { ramal } = montar("erro", "Permita o acesso ao microfone.");
  expect(screen.getByRole("alert").textContent).toContain("Permita o acesso ao microfone.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  expect(ramal.ligar).toHaveBeenCalledOnce();
});
