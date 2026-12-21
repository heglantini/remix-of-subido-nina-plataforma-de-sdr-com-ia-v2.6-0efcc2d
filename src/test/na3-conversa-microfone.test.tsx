// O microfone da conversa com a ajuda (spec, 2.2 e 3.4): o "Responder
// falando" entra na vez do ProvedorDitado, e o microfone e a leitura da Nina não se sobrepõem (nada se
// envia com o microfone gravando ou transcrevendo, e nada do microfone entra com a Nina lendo).
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProvedorDadosOnboarding, criarDadosOnboardingMemoria, type DadosOnboarding } from "@/features/plataforma/dados/onboarding";
import type { ResultadoTranscreverResposta } from "@/features/plataforma/dados/servidor.functions";

import { instalarMicrofone, tirarMicrofone } from "./microfone-falso";

const ponto = { x: 60, y: 120, tamanho: 40 };
const voo = {
  ativo: false,
  pousar: vi.fn(),
  voar: vi.fn(() => Promise.resolve()),
  mudarEstado: vi.fn(),
  legenda: vi.fn(),
  soltar: vi.fn(),
};

vi.mock("@/components/nina/VooNina", async (original) => ({
  ...(await original<typeof import("@/components/nina/VooNina")>()),
  useVooNina: () => voo,
  medirNina: vi.fn(() => ponto),
  rolarAteEMedir: vi.fn(() => Promise.resolve(ponto)),
  movimentoReduzido: () => false,
}));

// A vez do provedor, espiada: quem toma, com que cancelar, e quem solta.
const vez = vi.hoisted(() => ({
  tomou: [] as { dono: object; cancelar: () => void }[],
  soltou: [] as object[],
}));
vi.mock("@/components/ditado/ProvedorDitado", async (original) => {
  const m = await original<typeof import("@/components/ditado/ProvedorDitado")>();
  const { useMemo } = await import("react");
  return {
    ...m,
    useProvedorDitado: () => {
      const p = m.useProvedorDitado();
      return useMemo(
        () =>
          p && {
            ...p,
            tomarVez: (dono: object, cancelar: () => void) => {
              vez.tomou.push({ dono, cancelar });
              p.tomarVez(dono, cancelar);
            },
            soltarVez: (dono: object) => {
              vez.soltou.push(dono);
              p.soltarVez(dono);
            },
          },
        [p],
      );
    },
  };
});

import { esquecerAjudaDaAba } from "@/features/onboarding/ajuda";
import { EtapaConversa } from "@/features/onboarding/conversa";
import type { ResultadoConversa, ServidorConversa } from "@/features/onboarding/conversa/ajudar";
import { limparEstadoOnboarding, lerEstadoOnboarding } from "@/features/onboarding/estado";

async function passar(ms: number) {
  for (let feito = 0; feito < ms; feito += 20) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(20, ms - feito));
    });
  }
}
const esvaziar = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });

const ajudar = vi.fn<ServidorConversa["ajudar"]>();
let transcricao: { resolver: (r: ResultadoTranscreverResposta) => void } | null = null;
const transcrever = vi.fn<NonNullable<DadosOnboarding["transcreverResposta"]>>(
  () => new Promise((ok) => (transcricao = { resolver: ok })),
);

function montar() {
  const dados = criarDadosOnboardingMemoria({ conversa: { ajudar }, transcreverResposta: transcrever });
  dados.membro = { emCache: () => "membro-1", useConta: () => "membro-1" };
  return render(
    <ProvedorDadosOnboarding dados={dados}>
      <EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />
    </ProvedorDadosOnboarding>,
  );
}

const entrada = () => screen.getByRole("textbox", { name: "Sua resposta para a Nina" }) as HTMLTextAreaElement;
const microfone = () => screen.getByRole("button", { name: "Responder falando" });

beforeEach(() => {
  vi.useFakeTimers();
  limparEstadoOnboarding();
  esquecerAjudaDaAba();
  vi.clearAllMocks();
  ajudar.mockReset();
  ajudar.mockImplementation(async (e) => ({ ok: true, tipo: "resposta", geracao: e.geracao }) as ResultadoConversa);
  transcricao = null;
  vez.tomou.length = 0;
  vez.soltou.length = 0;
  instalarMicrofone();
});
afterEach(() => {
  vi.useRealTimers();
  tirarMicrofone();
  window.sessionStorage.clear();
});

describe("A2: o microfone da conversa na vez e sem sobrepor a leitura da Nina", () => {
  it("o 'Responder falando' toma a vez do provedor; quem toma depois o cancela, e a vez fica livre", async () => {
    montar();
    await passar(20000);
    fireEvent.click(microfone());
    await esvaziar();
    expect(microfone()).toHaveAttribute("aria-pressed", "true");
    expect(vez.tomou).toHaveLength(1);
    const dono = vez.tomou[0]!.dono;
    // outro campo (o Ditar, o "Melhorar") toma a vez: a gravação para, sem texto
    act(() => vez.tomou[0]!.cancelar());
    await esvaziar();
    expect(microfone()).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: "Cancelar" })).toBeNull();
    expect(screen.queryByText(/Gravando/)).toBeNull();
    expect(vez.soltou).toContain(dono);
  });

  it("gravando ou transcrevendo, o enviar não manda; o texto falado entra sem apagar nada e só então se envia", async () => {
    montar();
    await passar(20000);
    fireEvent.change(entrada(), { target: { value: "Somos uma oficina" } });
    fireEvent.click(microfone());
    await esvaziar();
    fireEvent.keyDown(entrada(), { key: "Enter" });
    expect(ajudar).not.toHaveBeenCalled();
    await passar(3000);
    fireEvent.click(microfone());
    await esvaziar();
    expect(transcrever).toHaveBeenCalledTimes(1);
    // transcrevendo: o Enter e o botão de enviar não mandam
    fireEvent.keyDown(entrada(), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Enviar resposta" }));
    expect(ajudar).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Enviar resposta" })).toBeDisabled();
    await act(async () => transcricao!.resolver({ ok: true, texto: "de carros antigos" }));
    await esvaziar();
    expect(entrada().value).toBe("Somos uma oficina de carros antigos");
    fireEvent.keyDown(entrada(), { key: "Enter" });
    expect(ajudar).toHaveBeenCalledTimes(1);
    expect(ajudar.mock.calls[0]![0].texto).toBe("Somos uma oficina de carros antigos");
    await esvaziar();
    expect(lerEstadoOnboarding().conversa.respostas["empresa_oferta"]).toBe("Somos uma oficina de carros antigos");
  });

  it("com o microfone gravando, o 'Não entendi' e o 'Tentar de novo' esperam (a Nina não começa a ler)", async () => {
    montar();
    await passar(20000);
    ajudar.mockRejectedValueOnce(new Error("rede"));
    fireEvent.change(entrada(), { target: { value: "Somos uma oficina" } });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    await esvaziar();
    expect(ajudar).toHaveBeenCalledTimes(1);
    fireEvent.click(microfone());
    await esvaziar();
    expect(microfone()).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /não entendi/i }));
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(ajudar).toHaveBeenCalledTimes(1);
    expect(entrada()).not.toHaveAttribute("readonly");
  });
});
