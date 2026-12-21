import { useEffect, useState } from "react";

import { type Classes } from "@/components/subido/cx";
import type { ServidorAjuda } from "@/features/plataforma/consultora/ajuda";

import { useOnboarding } from "../estado";
import { AjudaNaEtapa } from "./AjudaNaEtapa";
import { useMedia } from "./comum";
import { PainelAjuda } from "./PainelAjuda";
import { useAjuda } from "./useAjuda";
import { ligarAjuda } from "./vagas";
import estilos from "./Ajuda.module.css";

const s = estilos as Classes<"camada" | "folga">;

const CAMPO_DE_TEXTO =
  "input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, [contenteditable='true']";

/** Há um campo de texto da etapa em foco (no celular, o teclado está aberto). */
function useCampoEmFoco(): boolean {
  const [foco, setFoco] = useState(false);
  useEffect(() => {
    const ler = () => {
      const el = document.activeElement;
      setFoco(el instanceof HTMLElement && el.matches(CAMPO_DE_TEXTO) && !el.closest("[data-ajuda-onboarding]"));
    };
    // o focusout chega antes de o foco pousar no próximo elemento
    const depois = () => setTimeout(ler, 0);
    document.addEventListener("focusin", ler);
    document.addEventListener("focusout", depois);
    return () => {
      document.removeEventListener("focusin", ler);
      document.removeEventListener("focusout", depois);
    };
  }, []);
  return foco;
}

/**
 * A Nina de ajuda dentro do onboarding (spec, seção 3; desenho C, "Dentro
 * da etapa"). Fica ao lado do palco, numa camada fixa por cima dele, e põe a ajuda nas vagas que a
 * etapa abre. Responde pela Nina consultora (`servidor`). `conta`: o id de quem está logado (a
 * conversa e a apresentação são por conta).
 */
export function AjudaOnboarding({
  servidor,
  conta,
}: {
  servidor: ServidorAjuda;
  conta: string | null;
}) {
  const { etapa } = useOnboarding();
  const ajuda = useAjuda({ etapa, servidor, conta });
  const celular = useMedia("(max-width: 899px)");
  const campoEmFoco = useCampoEmFoco();
  useEffect(() => ligarAjuda(), []);
  return (
    <>
      {/* no celular, a folga no fim da página: o que está no pé da etapa rola para cima do símbolo */}
      <div className={s.folga} aria-hidden="true" />
      <div
        className={s.camada}
        data-ajuda-onboarding=""
        data-sai-da-frente={celular && campoEmFoco && ajuda.painel === "fechado" ? "" : undefined}
      >
        <AjudaNaEtapa ajuda={ajuda} />
        {/* o rascunho é da conta e da etapa: trocou uma delas, o painel começa vazio */}
        <PainelAjuda key={`${conta ?? ""}|${etapa}`} ajuda={ajuda} />
      </div>
    </>
  );
}
