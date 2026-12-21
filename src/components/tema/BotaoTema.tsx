import { Moon, Sun } from "lucide-react";
import type { ComponentProps } from "react";

import { MARCA } from "@/canal";
import { BotaoIcone } from "@/components/subido";

import { trocarTema, useTema } from "./tema";

type Props = Pick<
  ComponentProps<typeof BotaoIcone>,
  "variante" | "tamanho" | "alinharDica" | "ladoDica" | "className"
>;

/** Troca entre o tema claro e o escuro. O rótulo diz o que o clique faz. Some no canal sem tema escuro. */
export function BotaoTema(props: Props) {
  return MARCA.temaEscuro ? <Botao {...props} /> : null;
}

function Botao({ variante = "discreto", tamanho, ...resto }: Props) {
  const escuro = useTema() === "dark";
  const lado = tamanho === "compacto" ? 18 : 20;
  return (
    <BotaoIcone
      {...resto}
      variante={variante}
      tamanho={tamanho}
      rotulo={escuro ? "Usar o tema claro" : "Usar o tema escuro"}
      icone={
        escuro ? <Sun size={lado} strokeWidth={1.75} /> : <Moon size={lado} strokeWidth={1.75} />
      }
      onClick={() => trocarTema(escuro ? "light" : "dark")}
      data-botao-tema=""
    />
  );
}
