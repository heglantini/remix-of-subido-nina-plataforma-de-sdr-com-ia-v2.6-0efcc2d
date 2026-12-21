import "@/design-system/via/lib/Spinner/Spinner.css";

import { cx, type Classes } from "./cx";
import estilos from "./Giro.module.css";

const s = estilos as Classes<"envoltorio" | "giro" | "oculto">;

type Props = {
  tamanho?: 16 | 18 | 24 | undefined;
  /** Com rótulo, o giro se anuncia (`role="status"`). Sem rótulo, é decoração de um
      controle que já declara `aria-busy`. */
  rotulo?: string | undefined;
  className?: string | undefined;
};

/** O traço do Spinner da VIA. O tom dela não entra: a cor é a do controle em volta. */
function Traco({ tamanho, className }: { tamanho: number; className?: string | undefined }) {
  return (
    <span
      className={cx("via-spinner", s.giro, className)}
      data-tamanho={tamanho}
      aria-hidden="true"
    >
      <svg className="via-spinner__svg" viewBox="0 0 24 24" fill="none">
        <circle className="via-spinner__track" cx="12" cy="12" r="10" />
        <circle className="via-spinner__head" cx="12" cy="12" r="10" />
      </svg>
    </span>
  );
}

/**
 * Giro de carregamento DENTRO de controle (botão, campo, linha). Carregando de
 * ÁREA é `Esqueleto` com a forma do conteúdo, nunca um giro no meio da tela.
 */
export function Giro({ tamanho = 18, rotulo, className }: Props) {
  if (!rotulo) return <Traco tamanho={tamanho} className={className} />;
  return (
    <span className={cx(s.envoltorio, className)} role="status">
      <Traco tamanho={tamanho} />
      <span className={s.oculto}>{rotulo}</span>
    </span>
  );
}
