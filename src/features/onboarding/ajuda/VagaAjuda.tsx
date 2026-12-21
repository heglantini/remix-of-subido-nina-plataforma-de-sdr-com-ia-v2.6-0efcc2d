import { useCallback, useRef } from "react";

import { registrarVaga, useVagasAjuda, type OndeVaga } from "./vagas";

/**
 * Um lugar dentro da etapa onde a Nina de ajuda pode aparecer (debaixo do título, no pé do
 * formulário, no palco do erro, colada no aviso). Sem a ajuda ligada não renderiza nada: a etapa
 * fica como era. Com ela, deixa um contêiner vazio, e a AjudaOnboarding põe o conteúdo por portal.
 */
export function VagaAjuda({ onde }: { onde: OndeVaga }) {
  const { ligada } = useVagasAjuda();
  const atual = useRef<HTMLDivElement | null>(null);
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      const antes = atual.current;
      atual.current = el;
      registrarVaga(onde, el, antes);
    },
    [onde],
  );
  if (!ligada) return null;
  return <div ref={ref} data-ajuda-vaga={onde} style={{ display: "contents" }} />;
}
