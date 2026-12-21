import { cleanup, fireEvent, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TELEFONE_INDISPONIVEL } from "@/features/mensageria/telefone/tipos";
import { T } from "@/features/plataforma/ligacoes/assistente/textos";

import {
  AGORA,
  carregar,
  estadoWhats,
  guardar,
  montar,
  reiniciarBanco,
  servidorConfiguracao,
  tela,
} from "./assistente-banco";
import { imitarScrollDosElementos } from "./rolagem";

// O assistente "Configurar ligações" com o adaptador da telefonia desligado, como está no código
// hoje: o servidor não oferece a linha, o Histórico não lê as colunas do telefone, e o convite, o
// Escolher (sem a linha de apoio que fala dos dois) e a linha da Configuração falam só das ligações
// pelo WhatsApp. Com o adaptador ligado,
// o la2-assistente-banco.test.tsx. A constante fica presa em false aqui, para o teste valer
// também depois do commit que liga o adaptador.

vi.mock("@/features/mensageria/telefone/adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: false }));

vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return { ...real, movimentoReduzido: () => true, rolarAteEMedir: () => Promise.resolve(null) };
});

let desfazer = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AGORA);
  desfazer = imitarScrollDosElementos();
  reiniciarBanco();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  desfazer();
  localStorage.clear();
  sessionStorage.clear();
});

/** Sem a telefonia nesta conta, e com as ligações pelo WhatsApp para ativar. */
const semTelefone = (comConfiguracao = false) =>
  montar({
    estadoLinha: async () => TELEFONE_INDISPONIVEL,
    configuracao: servidorConfiguracao(async () => estadoWhats("livre")),
    comConfiguracao,
  });

describe("sem o adaptador da telefonia", () => {
  it("o Histórico não pede as colunas do telefone", async () => {
    const { f } = semTelefone();
    await carregar();
    const select = f.consultas.find((c) => c.tabela === "ligacoes" && c.op === "select");
    expect(select).toBeDefined();
    expect(String(select?.valor)).not.toMatch(/\bcanal\b|numero_externo|linha_id/);
  });

  it("o convite fala só do WhatsApp, com um ícone, e o Escolher só tem o WhatsApp, sem o 'pode ser os dois'", async () => {
    semTelefone();
    await carregar();
    const convite = document.querySelector<HTMLElement>("[data-la-convite]")!;
    expect(convite).toHaveAttribute("data-so-whatsapp");
    expect(convite).toHaveTextContent(T.convite.textoSoWhatsApp);
    expect(convite).not.toHaveTextContent(T.convite.texto);
    // só o ícone do WhatsApp (o do telefone é um svg)
    expect(convite.querySelectorAll("[data-tamanho='g']")).toHaveLength(1);
    expect(convite.querySelector("[data-tamanho='g'] img")).not.toBeNull();
    fireEvent.click(within(convite).getByRole("button", { name: T.convite.botao }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(tela()!.querySelector("[data-la-opcao='whatsapp']")).not.toBeNull();
    expect(tela()!.querySelector("[data-la-opcao='telefone']")).toBeNull();
    // com um tipo só, a linha de apoio (que fala dos dois) não aparece; o título fica
    expect(tela()!.querySelector("h1")).toHaveTextContent(T.escolher.titulo);
    expect(tela()).not.toHaveTextContent(T.escolher.texto);
  });

  it("o guia do caminho parado também mostra só o WhatsApp", async () => {
    guardar({ aberto: false, passo: "whatsapp", marcados: { whatsapp: true, telefone: false } });
    semTelefone();
    await carregar();
    const arte = document.querySelector<HTMLElement>("[data-la='guia'] header > span")!;
    expect(arte.querySelectorAll("[data-tamanho]")).toHaveLength(1);
    expect(arte.querySelector("[data-tamanho] img")).not.toBeNull();
  });

  it("a linha da Configuração fala só do WhatsApp", async () => {
    semTelefone(true);
    await carregar();
    const linha = document.getElementById("cfg-linha-ligacoes")!;
    expect(linha).toHaveAttribute("data-la-configuracao");
    expect(linha).toHaveTextContent("Ligações pelo WhatsApp");
    expect(linha).not.toHaveTextContent("e por telefone");
    expect(linha).toHaveTextContent(T.convite.textoSoWhatsApp);
  });
});
