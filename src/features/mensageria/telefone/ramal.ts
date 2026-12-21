import type { PresencaRamal, RamalProtegido } from "./tipos";

export type PedidoRamal = { membroId: string } & (
  | { acao: "consultar" }
  | { acao: "abrir" | "sair"; aba: string }
  | { acao: "livre" | "ocupado"; aba: string; sequencia: number; toque?: string }
  | { acao: "assumir"; aba: string; toque: string; origem: string }
);

export type ResultadoRamal =
  | { estado: "oculto" | "disponivel" | "ocupado" | "ok" | "erro" }
  | { estado: "chat"; assumiu: boolean }
  | { estado: "aberto"; login: string; chave: string };

/** A sessão pode perder uma renovação. A hora é sempre a do servidor. */
export const RENOVAR_MS = 20_000;
export const VALIDADE_MS = 55_000;
export const RESERVA_MS = 45_000;

export function dominioDoRamal(origem: string | null): string | null {
  if (!origem) return null;
  try {
    const u = new URL(origem);
    return u.protocol === "https:" &&
      u.origin === origem &&
      !u.port &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(u.hostname)
      ? u.hostname
      : null;
  } catch {
    return null;
  }
}

export function lerRamalProtegido(valor: unknown): RamalProtegido | null {
  if (!valor || typeof valor !== "object") return null;
  const { loginDaNina, ramal, membroId, dominio, chave, segredo } =
    valor as Partial<RamalProtegido>;
  if (
    typeof loginDaNina !== "string" ||
    !/^\d+-\d{3}$/.test(loginDaNina) ||
    typeof ramal !== "string" ||
    !/^[1-9]\d{2}$/.test(ramal) ||
    loginDaNina.endsWith("-" + ramal) ||
    typeof membroId !== "string" ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(membroId) ||
    typeof dominio !== "string" ||
    dominioDoRamal("https://" + dominio) !== dominio ||
    typeof chave !== "string" ||
    !chave ||
    /[\s:]/.test(chave) ||
    typeof segredo !== "string" ||
    !segredo ||
    /\s/.test(segredo)
  )
    return null;
  return { loginDaNina, ramal, membroId, dominio, chave, segredo };
}

export function loginDoAtendente(r: RamalProtegido): string {
  return r.loginDaNina.slice(0, -3) + r.ramal;
}

export function livre(p: PresencaRamal | undefined, agora: number): p is PresencaRamal {
  return !!p && p.estado === "livre" && p.ate > agora && p.reservadoAte <= agora;
}
