import { BrandLogo } from "@/design-system/via/lib/BrandLogo/BrandLogo";
import { cx, type Classes } from "@/components/subido/cx";

import estilos from "./MonogramaVia.module.css";

const s = estilos as Classes<"monograma">;

type Props = {
  /** Altura em px. */
  altura?: number | undefined;
  className?: string | undefined;
};

/**
 * A marca dupla: o produto é a Nina (o símbolo dela), e o monograma da VIA assina discreto no login e
 * no rodapé do menu. É o vetor oficial, só em tinta de apoio.
 */
export function MonogramaVia({ altura = 14, className }: Props) {
  return <BrandLogo monoOnly variant="auto" size={altura} className={cx(s.monograma, className)} />;
}
