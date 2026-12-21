import { useSyncExternalStore } from "react";

import { MARCA } from "@/canal";
import { withViewTransition } from "@/design-system/via/lib/_shared/motion";
import { STORAGE_KEY, applyTheme, type Theme } from "@/design-system/via/lib/theming/theming-core";

// O tema da VIA: claro por padrão, escuro quando a pessoa pede (data-theme="dark" no <html>, com a
// escolha no localStorage). O ThemeProvider do DS não é usado: ele lê o localStorage na montagem, e a
// primeira pintura do servidor (sempre clara) não bateria com a do navegador. O canal Subido não tem
// tema escuro (src/canal.ts): a página é sempre clara e o botão de tema não aparece.

export type Tema = Theme;

/** A mesma chave do DS: a escolha vale para qualquer peça dele que leia o tema. */
export const CHAVE_TEMA = STORAGE_KEY;

/**
 * O script que roda no <head>, antes da primeira pintura, para a tela não piscar clara. Sem escolha
 * guardada (ou com o localStorage bloqueado, como em prévia dentro de iframe), fica claro. Sem tema
 * escuro no canal, fica claro sempre, mesmo com uma escolha antiga guardada.
 */
export function scriptTema(temaEscuro: boolean): string {
  if (!temaEscuro) return `document.documentElement.dataset.theme="light";`;
  return `(function(){var t="light";try{if(localStorage.getItem(${JSON.stringify(CHAVE_TEMA)})==="dark")t="dark"}catch(e){}document.documentElement.dataset.theme=t})();`;
}

export const SCRIPT_TEMA = scriptTema(MARCA.temaEscuro);

function temaDaPagina(): Tema {
  return document.documentElement.dataset["theme"] === "dark" ? "dark" : "light";
}

function assinar(avisar: () => void): () => void {
  const observador = new MutationObserver(avisar);
  observador.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observador.disconnect();
}

/** O tema que está na página. No servidor e na hidratação é o claro; depois, o de verdade. */
export function useTema(): Tema {
  return useSyncExternalStore(assinar, temaDaPagina, () => "light");
}

/** Troca o tema da página inteira num crossfade e guarda a escolha. */
export function trocarTema(tema: Tema): void {
  if (tema !== temaDaPagina()) withViewTransition(() => applyTheme(tema));
  try {
    window.localStorage.setItem(CHAVE_TEMA, tema);
  } catch {
    // sem localStorage (aba privada, iframe), a escolha vale só até recarregar
  }
}
