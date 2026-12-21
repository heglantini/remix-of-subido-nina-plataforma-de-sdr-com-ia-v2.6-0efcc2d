import type { Ref } from "react";

import { NinaSimbolo, type EstadoNina } from "@/components/nina/NinaSimbolo";
import { type Classes } from "@/components/subido/cx";

import { ID_GATILHO } from "./useAjuda";
import estilos from "./Ajuda.module.css";

const s = estilos as Classes<"gatilho" | "ponto" | "chamado">;

interface Props {
  aoAbrir: () => void;
  /** Ela está falando (um balão aberto): o símbolo vira o balão de fala. */
  falando?: boolean;
  /** Há um recado que a pessoa ainda não abriu: o ponto no canto do símbolo. */
  pendente?: boolean;
  /** Os dois anéis que chamam a atenção, uma vez (a apresentação). */
  chamar?: boolean;
  /** Sem a entrada (o símbolo acabou de pousar aqui, vindo do palco). */
  semEntrada?: boolean;
  /** No lugar, mas fora de cena (ela está no palco ou em voo): serve para medir o canto. */
  oculto?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * A miniatura da Nina no canto: o mesmo botão da plataforma (`#nina-gatilho`), no mesmo lugar e do
 * mesmo tamanho. Quem conhece aqui reconhece lá.
 */
export function Gatilho({
  aoAbrir,
  falando = false,
  pendente = false,
  chamar = false,
  semEntrada = false,
  oculto = false,
  ref,
}: Props) {
  const estado: EstadoNina = falando ? "fala" : "acordada";
  return (
    <button
      ref={ref}
      type="button"
      id={ID_GATILHO}
      data-nina-gatilho=""
      data-ajuda-gatilho=""
      data-sem-entrada={semEntrada || oculto ? "" : undefined}
      data-oculto={oculto ? "" : undefined}
      tabIndex={oculto ? -1 : undefined}
      aria-hidden={oculto || undefined}
      className={s.gatilho}
      onClick={aoAbrir}
      aria-label={pendente ? "Fale com a Nina (ela viu o erro e pode ajudar)" : "Fale com a Nina"}
      aria-haspopup="dialog"
    >
      {chamar ? <span className={s.chamado} aria-hidden="true" /> : null}
      <NinaSimbolo decorativo tamanho={52} estado={estado} />
      {pendente ? <span className={s.ponto} aria-hidden="true" /> : null}
    </button>
  );
}
