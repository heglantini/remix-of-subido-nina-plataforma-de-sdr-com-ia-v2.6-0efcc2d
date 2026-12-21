import { useEffect, useRef, useState } from "react";
import { sessaoRamal } from "@/features/mensageria/telefone.functions";
import { RENOVAR_MS, VALIDADE_MS } from "@/features/mensageria/telefone/ramal";
import type { abrirTelefoneWeb } from "./telefoneWeb";

type Tela = {
  fase:
    "oculto" | "desligado" | "conectando" | "livre" | "tocando" | "atendendo" | "conversa" | "erro";
  mensagem?: string;
  final?: string | undefined;
};
type Telefone = Awaited<ReturnType<typeof abrirTelefoneWeb>>;
type Comandos = {
  ligar: () => void;
  desligar: () => void;
  atender: () => void;
  encerrar: () => void;
};
const tente = "Confira a conexão e a configuração do Telefone Web na Zadarma.";

// A casca mantém uma instância durante toda a navegação, inclusive quando as
// barras móvel e desktop trocam de lugar. Nada é gravado no armazenamento da aba.
function useRamal(membroId: string) {
  const [tela, mostrar] = useState<Tela>({ fase: "oculto" });
  const acoes = useRef<Comandos | null>(null);
  useEffect(() => {
    let ativo = true;
    let telefone: Telefone | undefined;
    let sessao: AbortController | undefined;
    let renovar: number | undefined;
    let validade: number | undefined;
    let revisao = 0;
    let aba: string | undefined;
    let fase: Tela["fase"] = "oculto";

    function alterar(estado: Tela) {
      fase = estado.fase;
      if (ativo) mostrar(estado);
    }

    function soltar(id: string) {
      void sessaoRamal({ data: { membroId, aba: id, acao: "sair" } }).catch(() => {});
    }

    function fechar(estado: Tela = { fase: "desligado" }) {
      revisao++;
      window.clearInterval(renovar);
      window.clearTimeout(validade);
      sessao?.abort();
      sessao = undefined;
      telefone?.fechar();
      telefone = undefined;
      if (aba) soltar(aba);
      aba = undefined;
      alterar(estado);
    }

    async function consultar() {
      if (!ativo || sessao) return;
      const n = ++revisao;
      const r = await sessaoRamal({ data: { acao: "consultar", membroId } }).catch(() => null);
      if (ativo && n === revisao)
        alterar({ fase: r?.estado === "disponivel" ? "desligado" : "oculto" });
    }

    async function ligar() {
      if (sessao || !ativo || (fase !== "desligado" && fase !== "erro")) return;
      ++revisao;
      sessao = new AbortController();
      const { signal } = sessao;
      alterar({ fase: "conectando" });
      const falhar = (mensagem = tente) => {
        if (!signal.aborted) fechar({ fase: "erro", mensagem });
      };
      try {
        const fluxo = await navigator.mediaDevices.getUserMedia({ audio: true });
        for (const t of fluxo.getTracks()) t.stop();
      } catch {
        falhar("Permita o uso do microfone neste navegador e tente de novo.");
        return;
      }
      if (signal.aborted) return;
      try {
        const id = crypto.randomUUID();
        // O servidor pode ter registrado a aba mesmo quando a resposta se perde.
        const r = await sessaoRamal({ data: { membroId, acao: "abrir", aba: id } }).catch(
          (erro) => {
            soltar(id);
            throw erro;
          },
        );
        if (signal.aborted) {
          if (r.estado === "aberto") soltar(id);
          return;
        }
        if (r.estado === "oculto") return fechar({ fase: "oculto" });
        if (r.estado === "ocupado")
          return falhar("O ramal já está aberto. Feche a outra aba ou aguarde um minuto.");
        if (r.estado !== "aberto") return falhar();
        aba = id;
        let estado: "livre" | "ocupado" | undefined;
        let fila = Promise.resolve();
        let atual: string | undefined;
        let sequencia = 0;
        function enviar(acao: "livre" | "ocupado", toque?: string) {
          const ordem = ++sequencia;
          // A renovação anterior nunca pode sobrescrever um toque ou o fim da chamada.
          fila = fila
            .then(async () => {
              if (signal.aborted) return;
              const sinalizar = () =>
                sessaoRamal({
                  data: {
                    membroId,
                    acao,
                    aba: id,
                    sequencia: ordem,
                    ...(acao === "ocupado" && toque ? { toque } : {}),
                  },
                });
              // Somente o sinal de presença é idempotente. Um erro de transporte
              // não deve desligar a voz. O prazo original vale até a confirmação.
              const resposta = await sinalizar().catch(async (erro) => {
                if (!(erro instanceof TypeError) || signal.aborted) throw erro;
                await new Promise<void>((resolve) => window.setTimeout(resolve, 750));
                if (signal.aborted) throw erro;
                return sinalizar();
              });
              if (signal.aborted) return;
              if (resposta.estado === "oculto") return fechar({ fase: "oculto" });
              if (resposta.estado !== "ok") return falhar();
              window.clearTimeout(validade);
              validade = window.setTimeout(() => falhar(), VALIDADE_MS);
              if (acao === "livre" && estado === "livre") alterar({ fase: "livre" });
            })
            .catch(() => falhar());
        }
        validade = window.setTimeout(() => falhar(), VALIDADE_MS);
        function assumir(final?: string, toque?: string, origem?: string) {
          // A confirmação do áudio vem depois do toque, mesmo com a gravação do
          // ocupado pendente. Nenhum erro do Chat deve desligar o telefone.
          const avisar = (assumiu: boolean) => {
            if (!signal.aborted && fase === "conversa" && atual === toque)
              alterar({
                fase: "conversa",
                final,
                mensagem: assumiu
                  ? "Você assumiu a conversa no Chat."
                  : "Confira no Chat quem está com a conversa.",
              });
          };
          if (!toque || !origem || toque !== atual) return avisar(false);
          fila = fila.then(async () => {
            if (signal.aborted) return;
            const limite = new AbortController();
            const prazo = window.setTimeout(() => limite.abort(), 8000);
            try {
              const res = await sessaoRamal({
                data: { acao: "assumir", membroId, aba: id, toque, origem },
                signal: limite.signal,
              });
              avisar(res.estado === "chat" && res.assumiu);
            } catch {
              avisar(false);
            } finally {
              window.clearTimeout(prazo);
            }
          });
        }
        const { abrirTelefoneWeb } = await import("./telefoneWeb");
        if (signal.aborted) return;
        const fone = await abrirTelefoneWeb(
          { login: r.login, chave: r.chave },
          (evento, final, toque, origem) => {
            if (signal.aborted) return;
            if (evento === "erro") return falhar();
            const proximo = evento === "livre" ? "livre" : "ocupado";
            if (estado !== proximo) {
              estado = proximo;
              atual = evento === "tocando" ? toque : undefined;
              enviar(proximo, atual);
            }
            if (evento !== "livre")
              alterar({ fase: evento, ...(final && /^\d{4}$/.test(final) ? { final } : {}) });
            if (evento === "conversa") assumir(final, toque, origem);
          },
          signal,
        );
        if (signal.aborted) return fone.fechar();
        telefone = fone;
        renovar = window.setInterval(() => {
          if (estado) enviar(estado);
        }, RENOVAR_MS);
      } catch {
        falhar();
      }
    }

    function sair() {
      if (sessao) fechar();
    }
    function mudou() {
      sair();
      void consultar();
    }
    function voltou() {
      if (fase === "oculto" || fase === "desligado") void consultar();
    }
    acoes.current = {
      ligar: () => void ligar(),
      desligar: () => fechar(),
      atender: () => telefone?.atender(),
      encerrar: () => telefone?.encerrar(),
    };
    void consultar();
    window.addEventListener("nina:ramal-alterado", mudou);
    window.addEventListener("focus", voltou);
    window.addEventListener("pagehide", sair);
    window.addEventListener("offline", sair);
    return () => {
      ativo = false;
      acoes.current = null;
      window.removeEventListener("nina:ramal-alterado", mudou);
      window.removeEventListener("focus", voltou);
      window.removeEventListener("pagehide", sair);
      window.removeEventListener("offline", sair);
      sair();
    };
  }, [membroId]);
  return {
    ...tela,
    ligar: () => acoes.current?.ligar(),
    desligar: () => acoes.current?.desligar(),
    atender: () => acoes.current?.atender(),
    encerrar: () => acoes.current?.encerrar(),
  };
}
export { useRamal as usarRamal };
