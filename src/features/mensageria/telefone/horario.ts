// O horário de ligar da linha (T10), no relógio de São Paulo: a janela "Como ligar" e o dublê da
// prévia da saída (telefone/__testes__/mundo.ts) usam as mesmas contas. Puro, sem dependências.
import type { HorarioLinha } from "./tipos";

const HORA_SP = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Sao_Paulo",
  weekday: "short",
  hour: "numeric",
  hourCycle: "h23",
});

/** Dentro do horário de ligar (T10), no relógio de São Paulo. Domingo, nunca. */
export function dentroDoHorario(h: HorarioLinha, agoraMs: number): boolean {
  const partes = HORA_SP.formatToParts(new Date(agoraMs));
  const dia = partes.find((x) => x.type === "weekday")?.value;
  const hora = Number(partes.find((x) => x.type === "hour")?.value);
  if (!Number.isFinite(hora) || dia === "Sun") return false;
  const faixa = dia === "Sat" ? h.sabado : h.semana;
  return !!faixa && hora >= faixa.inicio && hora < faixa.fim;
}

const HORA_MS = 60 * 60 * 1000;

/**
 * P3-7: a próxima hora cheia em que `vale` passa a ser verdade (até 8 dias à frente), para a tela
 * reler um bloqueio que vence sozinho. São Paulo não tem horário de verão: as horas cheias de lá são
 * as do UTC. null = não acha.
 */
export function proximaHora(agoraMs: number, vale: (ms: number) => boolean): string | null {
  const primeira = Math.floor(agoraMs / HORA_MS) * HORA_MS + HORA_MS;
  for (let i = 0; i < 24 * 8; i += 1) {
    const ms = primeira + i * HORA_MS;
    if (vale(ms)) return new Date(ms).toISOString();
  }
  return null;
}

/** A meia-noite de São Paulo (o "hoje" do teto da linha). */
export function meiaNoiteSP(ms: number): boolean {
  return Number(HORA_SP.formatToParts(new Date(ms)).find((x) => x.type === "hour")?.value) === 0;
}
