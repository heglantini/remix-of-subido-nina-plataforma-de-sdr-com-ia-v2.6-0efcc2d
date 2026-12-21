import { webcrypto, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, expect, it, vi } from "vitest";
import { abrirTelefoneWeb } from "./telefoneWeb";

const dados = { login: "123-456", chave: "ficticia" };
const html = readFileSync("public/ramal.html", "utf8");
const codigo = html.split("<script>")[1]!.split("</script>")[0]!;
const abortar = new AbortController();
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Executa o script do próprio frame, simulando só o browser e o provedor.
async function ramal(login = dados.login) {
  const avisar = vi.fn();
  const porta = () => ({ onmessage: vi.fn(), close: vi.fn(), postMessage: vi.fn() });
  const port1 = porta(),
    port2 = porta();
  port1.postMessage.mockImplementation((data) => port2.onmessage({ data }));
  port2.postMessage.mockImplementation((data) => port1.onmessage({ data }));
  vi.stubGlobal(
    "MessageChannel",
    class {
      port1 = port1;
      port2 = port2;
    },
  );
  const controle = new AbortController();
  const telefone = await abrirTelefoneWeb(dados, avisar, controle.signal);
  const frame = document.querySelector("iframe")!;
  const parent = {};
  const eventos: Record<string, () => void> = {};
  const ouvir = vi.fn();
  const janela = {
    io: () => ({
      on: (nome: string, fn: () => void) => {
        eventos[nome] = fn;
      },
    }),
  };
  const iniciar = vi.fn().mockReturnValue("BROWSER_SUPPORTED");
  const registrar = vi.fn(() => {
    const opcoes = iniciar.mock.calls[0]![0];
    opcoes.getStatusMessage("registered");
    opcoes.getStatusMessage("connected");
    janela.io();
  });
  const desligar = vi.fn();
  const atender = vi.fn();
  const remoto = {
    onplaying: null as (() => void) | null,
    pause: vi.fn(),
    paused: true,
    readyState: 0,
    srcObject: null as null | { getAudioTracks: () => { readyState: string }[] },
  };
  const fim = vi.fn();
  const ambiente = {
    self: { origin: "null", crypto: webcrypto },
    TextEncoder,
    crypto: webcrypto,
    parent,
    window: Object.assign(janela, { zdrmWebPhone: { webCallSession: { on: fim } } }),
    AudioContext: class {
      createMediaStreamDestination = () => ({ stream: { getTracks: () => [] } });
      resume = vi.fn();
      close = vi.fn();
    },
    navigator: {},
    console: {},
    addEventListener: ouvir,
    removeEventListener: vi.fn(),
    document: {
      head: { append: (script: HTMLScriptElement) => script.onload?.(new Event("load")) },
      body: { append: vi.fn() },
      createElement: () => ({}),
      getElementById: () => remoto,
    },
    ZadarmaWebphoneAPI: class {
      init = iniciar;
      reg = registrar;
      finishCall = desligar;
      answer = atender;
      zadarmaCallbackAnswer = vi.fn();
    },
  };
  runInNewContext(codigo, ambiente);
  vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {
    ouvir.mock.calls[0]![1]({ source: parent, ports: [port2] });
  });
  frame.dispatchEvent(new Event("load"));
  await vi.waitFor(() => expect(iniciar).toHaveBeenCalled());
  const opcoes = iniciar.mock.calls[0]![0];
  opcoes.getSipsCallback({ pbx: [{ name: login }] });
  return {
    telefone,
    avisar,
    eventos,
    registrar,
    opcoes,
    frame,
    controle,
    desligar,
    remoto,
    fim,
    atender,
  };
}

it("só anuncia disponibilidade após init do push e fecha na desconexão", async () => {
  const { avisar, registrar, eventos, frame } = await ramal();
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(frame.outerHTML).not.toContain(dados.chave);
  expect(registrar).toHaveBeenCalledWith(dados.login);
  expect(avisar).not.toHaveBeenCalled();
  eventos["init"]!();
  eventos["init"]!();
  eventos["disconnect"]!();
  expect(avisar.mock.calls).toEqual([["livre"], ["erro"]]);
  expect(frame.isConnected).toBe(false);
});

it("recusa até um login que contém o ramal como prefixo", async () => {
  const { registrar, avisar } = await ramal(dados.login + "7");
  expect(registrar).not.toHaveBeenCalled();
  expect(avisar).toHaveBeenCalledWith("erro");
});

it("limita o identificador, permite recusar e trata cancelamento remoto", async () => {
  const { telefone, avisar, eventos, opcoes, desligar } = await ramal();
  eventos["init"]!();
  opcoes.getStatusMessage("incoming", { caller: "+55 11 90000-4321" });
  telefone.encerrar();
  expect(desligar).toHaveBeenCalledOnce();
  expect(avisar).toHaveBeenCalledTimes(2);
  opcoes.getStatusMessage("canceled");
  opcoes.getStatusMessage("incoming", { caller: "oculto" });
  opcoes.callbackEndCall();
  expect(avisar).toHaveBeenLastCalledWith("tocando", undefined, expect.any(String));
  opcoes.getStatusMessage("canceled");
  opcoes.callbackEndCall();
  expect(avisar.mock.calls).toEqual([
    ["livre"],
    ["tocando", "4321", expect.any(String)],
    ["livre"],
    ["tocando", undefined, expect.any(String)],
    ["livre"],
  ]);
  telefone.fechar();
});

it("para o microfone se a captura abrir depois do abort", async () => {
  const { telefone, avisar, controle, eventos, opcoes } = await ramal();
  eventos["init"]!();
  opcoes.getStatusMessage("incoming", {});
  const stop = vi.fn();
  let resolver!: (fluxo: unknown) => void;
  const getUserMedia = vi.fn(
    () =>
      new Promise((resolve) => {
        resolver = resolve;
      }),
  );
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("URL", { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() });
  vi.stubGlobal(
    "AudioContext",
    class {
      resume = vi.fn();
      close = vi.fn();
      audioWorklet = { addModule: vi.fn() };
    },
  );
  telefone.atender();
  await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce());
  controle.abort();
  resolver({ getTracks: () => [{ stop }] });
  await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
  expect(avisar).toHaveBeenLastCalledWith("atendendo", undefined);
});

it("desmonta se o registro não responder", async () => {
  vi.useFakeTimers();
  const avisar = vi.fn();
  await abrirTelefoneWeb(dados, avisar, abortar.signal);
  vi.advanceTimersByTime(20000);
  expect(avisar).toHaveBeenCalledWith("erro");
  expect(document.querySelector("iframe")).toBeNull();
});

it.each(["antes", "depois", "ao receber unmute"])(
  "atende duas vezes com a tarifa em cache e áudio começando %s da confirmação",
  async (ordem) => {
    const { telefone, avisar, eventos, opcoes, remoto, fim, atender } = await ramal();
    eventos["init"]!();
    vi.stubGlobal("URL", { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() });
    vi.stubGlobal(
      "AudioContext",
      class {
        resume = vi.fn();
        close = vi.fn();
        audioWorklet = { addModule: vi.fn() };
        createMediaStreamSource = () => ({ connect: () => ({ connect: vi.fn() }) });
      },
    );
    vi.stubGlobal(
      "AudioWorkletNode",
      class {
        port = {};
      },
    );
    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    });
    const criarTrilha = () =>
      Object.assign(new EventTarget(), {
        readyState: "live",
        muted: ordem === "ao receber unmute",
        enabled: true,
      });
    let trilha = criarTrilha();
    const tocar = () => {
      remoto.paused = false;
      remoto.readyState = 4;
      trilha = criarTrilha();
      remoto.srcObject = { getAudioTracks: () => [trilha] };
      remoto.onplaying?.();
    };
    const preco = { cost: 0 };
    for (const final of ["1234", "4321"]) {
      const numero = "554899999" + final;
      opcoes.getStatusMessage("incoming", {
        caller: final === "1234" ? "+" + numero : numero.slice(2),
      });
      const toque = avisar.mock.calls.at(-1)![2];
      const origem = createHash("sha256")
        .update(toque + ":" + numero)
        .digest("hex");
      telefone.atender();
      const rodada = final === "1234" ? 1 : 2;
      await vi.waitFor(() => expect(atender).toHaveBeenCalledTimes(rodada));
      // No primeiro atendimento o SDK v8 verifica o callback da tarifa.
      // Na próxima chamada ele reutiliza o valor e chama a função diretamente.
      if (rodada === 1) opcoes.callbackGetPrice?.(preco);
      else opcoes.callbackGetPrice(preco);
      if (ordem === "antes") tocar();
      expect(avisar).toHaveBeenLastCalledWith("atendendo", final);
      opcoes.getStatusMessage("confirmed");
      if (ordem !== "antes") {
        expect(avisar).toHaveBeenLastCalledWith("atendendo", final);
        tocar();
      }
      if (ordem === "ao receber unmute") {
        // Deixe a prova de origem resolver enquanto o WebRTC não recebe áudio.
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(avisar).toHaveBeenLastCalledWith("atendendo", final);
        const antiga = trilha;
        tocar();
        antiga.muted = false;
        antiga.dispatchEvent(new Event("unmute"));
        expect(avisar).toHaveBeenLastCalledWith("atendendo", final);
        trilha.muted = false;
        trilha.dispatchEvent(new Event("unmute"));
      }
      await vi.waitFor(() =>
        expect(avisar).toHaveBeenLastCalledWith("conversa", final, toque, origem),
      );
      expect(JSON.stringify(avisar.mock.calls)).not.toContain(numero);
      expect(fim.mock.calls[rodada - 1]![0]).toBe("ended");
      const encerrar = fim.mock.calls[rodada - 1]![1];
      if (rodada === 2) {
        fim.mock.calls[0]![1]();
        opcoes.callbackEndCall();
        expect(avisar).toHaveBeenLastCalledWith("conversa", final, toque, origem);
      }
      encerrar();
      expect(avisar).toHaveBeenLastCalledWith("livre");
    }
    opcoes.getStatusMessage("incoming", { caller: "55556789" });
    fim.mock.calls[1]![1]();
    opcoes.callbackEndCall();
    expect(avisar).toHaveBeenLastCalledWith("tocando", "6789", expect.any(String));
    telefone.fechar();
  },
);
