type Evento = "livre" | "tocando" | "atendendo" | "conversa" | "erro";

// O frame tem origem opaca e não recebe permissão de captura. Encaminhamos
// só áudio mono, a partir do clique em Atender, por um canal privado.
const captador = `
class Captador extends AudioWorkletProcessor {
  bloco = new Float32Array(960)
  pos = 0
  process([entrada]) {
    if (entrada?.[0]) for (const valor of entrada[0]) {
      this.bloco[this.pos++] = valor
      if (this.pos === this.bloco.length) {
        this.port.postMessage(this.bloco)
        this.pos = 0
      }
    }
    return true
  }
}
registerProcessor("captador", Captador)
`;

export async function abrirTelefoneWeb(
  dados: { login: string; chave: string },
  avisar: (evento: Evento, final?: string, toque?: string, origem?: string) => void,
  sinal: AbortSignal,
) {
  sinal.throwIfAborted();
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.allow = "autoplay *; microphone 'none'; camera 'none'";
  frame.referrerPolicy = "no-referrer";
  frame.src = "/ramal.html";
  const { port1: canal, port2 } = new MessageChannel();
  let fase: Evento | "abrindo" | "fechado" | "encerrando" = "abrindo";
  let prazo = window.setTimeout(falhar, 20000);
  let contexto: AudioContext | undefined;
  let fluxo: MediaStream | undefined;
  let final: string | undefined;
  let toque: string | undefined;

  function liberar() {
    clearTimeout(prazo);
    fluxo?.getTracks().forEach((t) => t.stop());
    fluxo = undefined;
    void contexto?.close();
    contexto = undefined;
  }

  function fechar() {
    if (fase === "fechado") return;
    fase = "fechado";
    sinal.removeEventListener("abort", fechar);
    liberar();
    canal.close();
    port2.close();
    frame.remove();
  }

  function falhar() {
    if (fase === "fechado") return;
    fechar();
    avisar("erro");
  }

  async function capturar() {
    const audio = (contexto = new AudioContext({ sampleRate: 48000 }));
    const url = URL.createObjectURL(new Blob([captador], { type: "text/javascript" }));
    try {
      await audio.resume();
      if (audio !== contexto) return;
      await audio.audioWorklet.addModule(url);
      if (audio !== contexto) return;
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (audio !== contexto) {
        mic.getTracks().forEach((t) => t.stop());
        return;
      }
      fluxo = mic;
      for (const trilha of mic.getTracks()) trilha.onended = falhar;
      const no = new AudioWorkletNode(audio, "captador", { channelCount: 1 });
      no.onprocessorerror = falhar;
      no.port.onmessage = ({ data }) => {
        if (contexto === audio) canal.postMessage(data, [data.buffer]);
      };
      audio.createMediaStreamSource(mic).connect(no).connect(audio.destination);
      canal.postMessage("atender");
    } catch {
      if (audio === contexto) falhar();
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  canal.onmessage = ({ data }) => {
    if (fase === "fechado") return;
    if (data === "erro") return falhar();
    if (data === "livre" && fase !== "livre") {
      liberar();
      final = undefined;
      toque = undefined;
      fase = "livre";
      avisar(fase);
    } else if (data?.evento === "tocando" && fase === "livre") {
      fase = "tocando";
      final = typeof data.final === "string" && /^\d{4}$/.test(data.final) ? data.final : undefined;
      toque =
        typeof data.toque === "string" &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(data.toque)
          ? data.toque
          : undefined;
      avisar(fase, final, toque);
    } else if (
      (data === "conversa" || (data?.evento === "conversa" && data.toque === toque)) &&
      fase === "atendendo" &&
      fluxo
    ) {
      clearTimeout(prazo);
      fase = "conversa";
      const origem =
        typeof data.origem === "string" && /^[a-f0-9]{64}$/.test(data.origem)
          ? data.origem
          : undefined;
      avisar(fase, final, toque, origem);
    }
  };
  frame.onerror = falhar;
  frame.onload = () => {
    if (fase === "fechado") return;
    frame.onload = falhar;
    // O destino sandbox não possui uma origem endereçável. Só a porta
    // transferida ao documento inicial recebe os dados temporários.
    frame.contentWindow?.postMessage(null, "*", [port2]);
    canal.postMessage({ login: dados.login, chave: dados.chave });
  };
  sinal.addEventListener("abort", fechar);
  document.body.append(frame);

  return {
    atender() {
      if (fase !== "tocando") return;
      fase = "atendendo";
      prazo = window.setTimeout(falhar, 25000);
      void capturar().catch(falhar);
      avisar(fase, final);
    },
    encerrar() {
      if (fase !== "tocando" && fase !== "atendendo" && fase !== "conversa") return;
      fase = "encerrando";
      liberar();
      canal.postMessage("encerrar");
      prazo = window.setTimeout(falhar, 10000);
    },
    fechar,
  };
}
