// A apresentação da Nina de ajuda aparece uma vez por conta (spec, seção 3):
// a primeira vez que a pessoa vê a Nina pequena no onboarding, ela se apresenta ("pode me perguntar");
// depois, fica só o botão. A marca fica no localStorage, por conta. Sem localStorage (modo privado,
// bloqueado, servidor), nada lança: a apresentação volta na próxima vez, o que é inofensivo.
export const PREFIXO_APRESENTADA = "nina:ajuda:apresentada:v1:";

function navegador(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A Nina de ajuda já se apresentou para esta conta neste navegador. */
export function jaSeApresentou(conta: string | null): boolean {
  if (!conta) return false;
  try {
    return navegador()?.getItem(PREFIXO_APRESENTADA + conta) === "1";
  } catch {
    return false;
  }
}

/** Marca que a Nina de ajuda já se apresentou (ao fechar a apresentação ou ao abrir o painel). */
export function marcarApresentada(conta: string | null): void {
  if (!conta) return;
  try {
    navegador()?.setItem(PREFIXO_APRESENTADA + conta, "1");
  } catch {
    // sem lugar para guardar: a apresentação volta na próxima visita
  }
}
