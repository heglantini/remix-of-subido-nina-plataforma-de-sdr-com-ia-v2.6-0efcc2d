import { type Classes } from "@/components/subido/cx";

import { Balao } from "./Balao";
import { DESPEDIDA } from "./roteiro";
import estilos from "./Ajuda.module.css";

const s = estilos as Classes<"ninho">;

/**
 * O fim, no Preparo: a Nina está no palco, falando. No canto fica marcado o lugar dela, e é para lá
 * que ela voa quando a plataforma abre (o voo do Preparo ao `#nina-gatilho`, que já existe). Uma Nina
 * só na tela: aqui o canto mostra a casa, não outra Nina.
 */
export function FimNoCanto() {
  return (
    <>
      <span className={s.ninho} aria-hidden="true" data-ajuda-ninho="" />
      <Balao rotulo="Recado da Nina" texto={DESPEDIDA} atraso={700} />
    </>
  );
}
