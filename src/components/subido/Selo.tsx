import "@/design-system/via/lib/Pill/Pill.css";

import type { ReactNode } from "react";
import { cx, type Classes } from "./cx";
import estilos from "./Selo.module.css";

const s = estilos as Classes<"selo" | "icone">;

type Props = {
  tom?: "rosa" | "menta" | "areia" | "azul" | "neutro" | undefined;
  /** categoria: fundo suave · fato: contorno, tinta de apoio ("Recomendado"). */
  variante?: "categoria" | "fato" | undefined;
  compacto?: boolean | undefined;
  icone?: ReactNode;
  className?: string | undefined;
  children: ReactNode;
};

/**
 * Categoria: a Pill da VIA (11px, peso 500), sem cor de categoria: o `tom` fica no dado, e o que separa
 * é o ícone e o texto. **Nunca estado** (estado é `Estado`, texto + ícone) e nunca botão.
 */
export function Selo({
  tom = "neutro",
  variante = "categoria",
  compacto = false,
  icone,
  className,
  children,
}: Props) {
  return (
    <span
      className={cx("via-pill", "via-pill--md", "via-pill--default", s.selo, className)}
      data-tom={variante === "fato" ? undefined : tom}
      data-variante={variante}
      data-compacto={compacto || undefined}
    >
      {icone ? (
        <span className={s.icone} aria-hidden="true">
          {icone}
        </span>
      ) : null}
      {children}
    </span>
  );
}
