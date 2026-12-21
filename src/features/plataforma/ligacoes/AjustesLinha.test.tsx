import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HORARIO_PADRAO, type LinhaNaTela } from "@/features/mensageria/telefone/tipos";
import { AjustesLinha } from "./AjustesLinha";
import { TEXTO_AJUSTES_LINHA as A } from "./textos-telefone";

const { salvar, modo } = vi.hoisted(() => ({
  salvar: vi.fn(async () => ({ ok: true })),
  modo: vi.fn(() => "banco"),
}));
vi.mock("../dados/telefone", () => ({
  useAcoesLinha: () => ({ salvarAjustes: salvar }),
  useOposicoesTelefone: () => ({ oposicoes: [] }),
}));
vi.mock("../dados/ProvedorDados", () => ({
  useModoDados: modo,
  useDados: () => ({
    useMembros: () => ({
      dados: [
        { id: "m1", nome: "Ana", ativo: true, user_id: "outro-id" },
        { id: "m2", nome: "Bia", ativo: false },
      ],
    }),
  }),
}));

afterEach(() => {
  cleanup();
  salvar.mockClear();
  modo.mockReturnValue("banco");
});

const navegador = { ramal: "201", membroId: "m1" };
function abrir(campos: Partial<LinhaNaTela> = {}) {
  const linha: LinhaNaTela = {
    id: "teste",
    nomeEmpresa: "Teste",
    numeroDigitos: "5511900000900",
    numero: "+55 11 90000-0900",
    provedor: "sip",
    preset: "zadarma",
    saidaLigada: true,
    hoje: { feitas: 0, teto: 30 },
    tentativasPorContato: 3,
    horario: HORARIO_PADRAO,
    ativadaEm: null,
    atende: null,
    escolhido: null,
    atendePendente: false,
    canais: {},
    reenvio: null,
    desvioSip: null,
    entradaSip: null,
    ...campos,
  };
  render(<AjustesLinha linha={linha} ativa avisar={vi.fn()} />);
}
function mudar(rotulo: string, value: string) {
  fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });
}
function alternar() {
  fireEvent.click(screen.getByLabelText(A.transferencia));
}
function enviar() {
  fireEvent.click(screen.getByText(A.salvar));
}
async function conferir(campos: object) {
  enviar();
  await waitFor(() => expect(screen.queryByText(A.desfazer)).toBeNull());
  expect(salvar).toHaveBeenCalledExactlyOnceWith({ linhaId: "teste", campos });
}

it("troca telefone por ramal, valida o par de chaves e envia apenas o membro ativo", async () => {
  abrir({ transferencia: "5511900000002" });
  mudar(A.modo, "web");
  expect(screen.queryByText("Bia")).toBeNull();
  expect(screen.getByText(window.location.hostname)).toBeInTheDocument();
  for (const valor of ["099", "99", "1000", "1a0"]) {
    mudar(A.ramal, valor);
    enviar();
    expect(screen.getByText(A.erroRamal)).toBeInTheDocument();
  }
  mudar(A.ramal, "201");
  enviar();
  expect(screen.getByText(A.erroMembro)).toBeInTheDocument();
  mudar(A.atendente, "m1");
  mudar(A.chave, "ficticia");
  enviar();
  expect(screen.getByText(A.erroChaves)).toBeInTheDocument();
  mudar(A.segredo, "inventado");
  for (const campo of [A.chave, A.segredo]) {
    expect(screen.getByLabelText(campo)).toHaveAttribute("type", "password");
    expect(screen.getByLabelText(campo)).not.toHaveAttribute("value");
  }
  await conferir({ navegador: { ...navegador, chave: "ficticia", segredo: "inventado" } });
});

it("edita o ramal sem reenviar chaves e mantém o aviso pendente", async () => {
  abrir({ navegador, transferenciaPendente: true });
  expect(screen.getByText(A.transferenciaPendente)).toBeInTheDocument();
  mudar(A.segredo, "inventado");
  enviar();
  expect(screen.getByText(A.erroChaves)).toBeInTheDocument();
  fireEvent.click(screen.getByText(A.desfazer));
  expect(screen.getByLabelText(A.segredo)).toHaveValue("");
  mudar(A.ramal, "999");
  await conferir({ navegador: { ...navegador, ramal: "999" } });
});

it("descarta chaves ao voltar ao telefone", async () => {
  abrir({ navegador });
  mudar(A.chave, "ficticia");
  mudar(A.modo, "telefone");
  mudar(A.destino, "(11) 90000-0002");
  await conferir({ transferencia: "5511900000002" });
});

it.each([{ navegador }, { transferenciaSemDestino: true }])(
  "desliga sem enviar navegador (%j)",
  async (campos) => {
    abrir(campos);
    if ("transferenciaSemDestino" in campos)
      expect(screen.getByText(A.transferenciaSemDestino)).toBeInTheDocument();
    alternar();
    await conferir({ transferencia: null });
  },
);

it("mantém só telefone na Twilio", () => {
  abrir({ provedor: "twilio", preset: null });
  alternar();
  expect(screen.queryByLabelText(A.modo)).toBeNull();
  expect(screen.getByLabelText(A.destino)).toBeInTheDocument();
});

it("não recebe chaves no exemplo", () => {
  modo.mockReturnValue("exemplo");
  abrir();
  alternar();
  expect(screen.getByText("Na Nina")).toBeDisabled();
  expect(screen.queryByLabelText(A.chave)).toBeNull();
  expect(screen.queryByLabelText(A.segredo)).toBeNull();
});
