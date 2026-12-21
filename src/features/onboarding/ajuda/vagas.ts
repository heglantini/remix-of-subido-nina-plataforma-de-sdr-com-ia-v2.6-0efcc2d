import { useSyncExternalStore } from "react";

/**
 * Os lugares dentro da etapa onde a Nina de ajuda aparece (spec, seção 3,
 * desenho C "Dentro da etapa"): debaixo do título, no pé do formulário, no palco do erro e colada no
 * aviso do erro. A etapa marca o lugar (VagaAjuda) e a AjudaOnboarding, ao lado do palco, põe o
 * conteúdo nele por portal. Sem a AjudaOnboarding montada (o servidor da ajuda não veio, um teste da
 * etapa sozinha), as vagas não renderizam nada.
 */
export type OndeVaga = "topo" | "pe" | "erro" | "aviso";

interface Estado {
  /** Quantas AjudaOnboarding estão montadas (0: as vagas não aparecem). */
  ligada: number;
  vagas: Partial<Record<OndeVaga, HTMLElement>>;
}

let estado: Estado = { ligada: 0, vagas: {} };
const ouvintes = new Set<() => void>();

function publicar(proximo: Estado) {
  estado = proximo;
  for (const f of ouvintes) f();
}

function assinar(f: () => void) {
  ouvintes.add(f);
  return () => {
    ouvintes.delete(f);
  };
}

const ler = () => estado;

export function useVagasAjuda(): Estado {
  return useSyncExternalStore(assinar, ler, ler);
}

/** A AjudaOnboarding montou (devolve o desligar, para o efeito). */
export function ligarAjuda(): () => void {
  publicar({ ...estado, ligada: estado.ligada + 1 });
  return () => publicar({ ...estado, ligada: Math.max(0, estado.ligada - 1) });
}

/** A vaga montou (`el`) ou saiu (`null`, com o `antes` que ela tinha: só ele sai da lista). */
export function registrarVaga(onde: OndeVaga, el: HTMLElement | null, antes: HTMLElement | null = null) {
  const vagas = { ...estado.vagas };
  if (el) {
    if (vagas[onde] === el) return;
    vagas[onde] = el;
  } else if (antes && vagas[onde] === antes) {
    delete vagas[onde];
  } else {
    return;
  }
  publicar({ ...estado, vagas });
}
