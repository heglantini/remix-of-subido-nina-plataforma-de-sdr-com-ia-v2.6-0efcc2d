import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  RENOVAR_MS,
  VALIDADE_MS,
  type PedidoRamal,
  type ResultadoRamal,
} from "@/features/mensageria/telefone/ramal";
import type { abrirTelefoneWeb } from "./telefoneWeb";
import { usarRamal } from "./usarRamal";

const { sessao, abrir } = vi.hoisted(() => ({
  sessao: vi.fn<(p: { data: PedidoRamal }) => Promise<ResultadoRamal>>(),
  abrir: vi.fn<typeof abrirTelefoneWeb>(),
}));
vi.mock("@/features/mensageria/telefone.functions", () => ({ sessaoRamal: sessao }));
vi.mock("./telefoneWeb", () => ({ abrirTelefoneWeb: abrir }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const credencial = { estado: "aberto", login: "123456-102", chave: "temporaria" } as const;
function acoes() {
  return sessao.mock.calls.map(([{ data }]) => data.acao);
}
async function montar() {
  vi.useFakeTimers();
  const parar = vi.fn();
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: parar }] }));
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  const telefone = { fechar: vi.fn(), atender: vi.fn(), encerrar: vi.fn() };
  abrir.mockResolvedValue(telefone);
  sessao.mockImplementation(async ({ data }) =>
    data.acao === "consultar"
      ? { estado: "disponivel" }
      : data.acao === "abrir"
        ? credencial
        : { estado: "ok" },
  );
  const t = renderHook((id: string) => usarRamal(id), { initialProps: "ana" });
  await act(async () => {});
  const ligar = async () =>
    act(async () => {
      t.result.current.ligar();
      await vi.dynamicImportSettled();
    });
  const evento = (...args: Parameters<Parameters<typeof abrirTelefoneWeb>[1]>) =>
    act(async () => {
      abrir.mock.calls[0]![1](...args);
    });
  return { ...t, ligar, evento, getUserMedia, parar, telefone };
}

it("abre só por escolha do membro e só anuncia livre depois da conexão e do servidor", async () => {
  const t = await montar();
  expect(t.result.current.fase).toBe("desligado");
  expect(t.getUserMedia).not.toHaveBeenCalled();
  await t.ligar();
  expect(t.parar).toHaveBeenCalledOnce();
  expect(t.result.current.fase).toBe("conectando");
  expect(acoes()).toEqual(["consultar", "abrir"]);
  await t.evento("livre");
  expect(t.result.current.fase).toBe("livre");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(RENOVAR_MS);
  });
  await t.evento("tocando", "1234");
  expect(t.result.current).toMatchObject({ fase: "tocando", final: "1234" });
  t.result.current.atender();
  expect(t.telefone.atender).toHaveBeenCalledOnce();
  await t.evento("atendendo");
  await t.evento("conversa");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(RENOVAR_MS);
  });
  t.result.current.encerrar();
  expect(t.telefone.encerrar).toHaveBeenCalledOnce();
  expect(t.result.current.fase).toBe("conversa");
  await t.evento("livre");
  expect(t.result.current.final).toBeUndefined();
  t.unmount();
  expect(t.telefone.fechar).toHaveBeenCalledOnce();
  expect(acoes()).toEqual([
    "consultar",
    "abrir",
    "livre",
    "livre",
    "ocupado",
    "ocupado",
    "livre",
    "sair",
  ]);
  expect(
    new Set(sessao.mock.calls.slice(1).map(([{ data }]) => "aba" in data && data.aba)).size,
  ).toBe(1);
  expect(JSON.stringify(sessao.mock.calls)).not.toContain(credencial.chave);
});

it("não abre o ramal quando o usuário recusa o microfone", async () => {
  const t = await montar();
  t.getUserMedia.mockRejectedValueOnce(new Error());
  await t.ligar();
  expect(t.result.current.fase).toBe("erro");
  expect(t.result.current.mensagem).toContain("microfone");
  expect(acoes()).toEqual(["consultar"]);
  expect(abrir).not.toHaveBeenCalled();
});

it("a abertura que chega após trocar de usuário é liberada na conta anterior", async () => {
  const t = await montar();
  let resolver!: (s: ResultadoRamal) => void;
  sessao.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolver = r;
      }),
  );
  await t.ligar();
  await act(async () => t.rerender("bia"));
  await act(async () => resolver(credencial));
  expect(abrir).not.toHaveBeenCalled();
  expect(sessao).toHaveBeenLastCalledWith({
    data: { acao: "sair", membroId: "ana", aba: expect.any(String) },
  });
  expect(t.result.current.fase).toBe("desligado");
});

it("a resposta atrasada da renovação não esconde o toque e a fila mantém a ordem", async () => {
  const t = await montar();
  await t.ligar();
  await t.evento("livre");
  let resolver!: (s: ResultadoRamal) => void;
  sessao.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolver = r;
      }),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(RENOVAR_MS);
  });
  await t.evento("tocando", "5511999991234");
  expect(t.result.current.final).toBeUndefined();
  expect(acoes().at(-1)).toBe("livre");
  await act(async () => resolver({ estado: "ok" }));
  expect(acoes().at(-1)).toBe("ocupado");
  expect(t.result.current.fase).toBe("tocando");
});

it.each(["offline", "pagehide", "nina:ramal-alterado"])(
  "encerra e descarta eventos antigos em %s",
  async (nome) => {
    const t = await montar();
    await t.ligar();
    await t.evento("livre");
    await act(async () => {
      window.dispatchEvent(new Event(nome));
    });
    await t.evento("tocando", "1234");
    expect(acoes()).toContain("sair");
    expect(abrir.mock.calls[0]![2].aborted).toBe(true);
    expect(t.result.current.fase).toBe("desligado");
  },
);

it("perde disponibilidade se a renovação trava ou a permissão é retirada", async () => {
  const t = await montar();
  await t.ligar();
  sessao.mockResolvedValueOnce({ estado: "oculto" });
  await t.evento("livre");
  expect(t.result.current.fase).toBe("oculto");
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await t.ligar();
  sessao.mockImplementationOnce(() => new Promise(() => {}));
  await act(async () => {
    abrir.mock.calls[1]![1]("livre");
    await vi.advanceTimersByTimeAsync(VALIDADE_MS);
  });
  expect(t.result.current.fase).toBe("erro");
  expect(acoes().at(-1)).toBe("sair");
});

it.each(["sucesso", "outra pessoa", "rede"])(
  "só pede o Chat depois do áudio e mantém a ligação em caso de %s",
  async (caso) => {
    const t = await montar();
    const toque = crypto.randomUUID();
    const origem = "a".repeat(64);
    await t.ligar();
    await t.evento("livre");
    await t.evento("tocando", "1234", toque);
    expect(sessao.mock.calls.at(-1)![0].data).toMatchObject({ acao: "ocupado", toque });
    await t.evento("atendendo", "1234");
    expect(acoes()).not.toContain("assumir");
    if (caso === "rede") sessao.mockRejectedValueOnce(new Error());
    else sessao.mockResolvedValueOnce({ estado: "chat", assumiu: caso === "sucesso" });
    await t.evento("conversa", "1234", toque, origem);
    expect(acoes().filter((a) => a === "assumir")).toHaveLength(1);
    expect(sessao.mock.calls.at(-1)![0].data).toMatchObject({ acao: "assumir", toque, origem });
    expect(t.result.current.fase).toBe("conversa");
    expect(t.result.current.mensagem).toContain(
      caso === "sucesso" ? "Você assumiu" : "Confira no Chat",
    );
    expect(t.telefone.fechar).not.toHaveBeenCalled();
    await t.evento("livre");
    expect(t.result.current.fase).toBe("livre");
    expect(t.result.current.mensagem).toBeUndefined();
  },
);

it("não assume ao recusar ou receber a confirmação atrasada do toque anterior", async () => {
  const t = await montar();
  await t.ligar();
  await t.evento("livre");
  const primeiro = crypto.randomUUID();
  await t.evento("tocando", "1234", primeiro);
  t.result.current.encerrar();
  await t.evento("livre");
  await t.evento("tocando", "1234", crypto.randomUUID());
  await t.evento("conversa", "1234", primeiro, "a".repeat(64));
  expect(acoes()).not.toContain("assumir");
});

it("solta somente a própria aba se a abertura foi gravada mas a resposta se perdeu", async () => {
  const t = await montar();
  sessao.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await t.ligar();
  expect(t.result.current.fase).toBe("erro");
  expect(acoes()).toEqual(["consultar", "abrir", "sair"]);
  expect(sessao.mock.calls[2]![0].data).toEqual({ ...sessao.mock.calls[1]![0].data, acao: "sair" });
});

it("repete o sinal perdido antes de assumir, sem repetir o aceite nem derrubar a voz", async () => {
  const t = await montar();
  await t.ligar();
  await t.evento("livre");
  const toque = crypto.randomUUID();
  sessao.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await t.evento("tocando", "1234", toque);
  await t.evento("conversa", "1234", toque, "b".repeat(64));
  expect(acoes().slice(-2)).toEqual(["livre", "ocupado"]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(750);
  });
  expect(acoes().slice(-3)).toEqual(["ocupado", "ocupado", "assumir"]);
  expect(sessao.mock.calls.slice(-4, -1).map(([{ data }]) => data)).toMatchObject([
    { acao: "livre", sequencia: 1 },
    { acao: "ocupado", sequencia: 2, toque },
    { acao: "ocupado", sequencia: 2, toque },
  ]);
  expect(sessao.mock.calls[3]).toEqual(sessao.mock.calls[4]);
  expect(t.result.current.fase).toBe("conversa");
  expect(t.telefone.fechar).not.toHaveBeenCalled();
});

it("não repete sinal após sair da aba nem reabre o ramal em outra sessão", async () => {
  const t = await montar();
  await t.ligar();
  sessao.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await t.evento("livre");
  t.unmount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(acoes()).toEqual(["consultar", "abrir", "livre", "sair"]);
});
