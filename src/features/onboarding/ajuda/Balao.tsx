import type { CSSProperties, ReactNode } from "react";
import { ChevronRight, X } from "lucide-react";

import { BotaoIcone } from "@/components/subido";
import { type Classes } from "@/components/subido/cx";

import { useMedia } from "./comum";
import estilos from "./Ajuda.module.css";

const s = estilos as Classes<
  | "balao"
  | "balaoTopo"
  | "balaoTitulo"
  | "balaoTexto"
  | "balaoFechar"
  | "balaoAcoes"
  | "balaoToque"
  | "balaoToqueTexto"
  | "balaoSeta"
  | "sr"
>;

interface Props {
  /** A frase forte (o que ela viu, ou quem ela é). */
  titulo?: string;
  texto?: string;
  /** Os botões do balão, no computador. Sem eles (e sem título), é um recado curto. */
  acoes?: ReactNode;
  /** No celular o balão inteiro é um botão: o toque faz a ação principal. */
  aoTocar?: () => void;
  /** O que o toque faz, para o leitor de tela ("Ver com a Nina"). */
  rotuloToque?: string;
  /** O toque abre a resposta para o erro (a marca que o piloto da demonstração procura). */
  abreResposta?: boolean;
  aoFechar?: () => void;
  /** Atraso da entrada, em ms. */
  atraso?: number;
  /** Para o leitor de tela. */
  rotulo: string;
}

/**
 * A fala da Nina, ancorada no símbolo do canto: a mesma do tour da plataforma. No celular ela vira
 * uma faixa ao lado do símbolo, no pé da tela, para não cobrir o que a pessoa está fazendo: um toque
 * faz a ação principal e o X dispensa.
 */
export function Balao({
  titulo,
  texto,
  acoes,
  aoTocar,
  rotuloToque,
  abreResposta,
  aoFechar,
  atraso = 0,
  rotulo,
}: Props) {
  const celular = useMedia("(max-width: 899px)");
  const curto = !acoes && !titulo;
  const fechar = aoFechar ? (
    <BotaoIcone
      className={s.balaoFechar}
      rotulo="Dispensar o recado"
      variante="discreto"
      tamanho={celular ? "padrao" : "compacto"}
      semDica
      icone={<X size={18} strokeWidth={1.75} aria-hidden="true" />}
      onClick={aoFechar}
    />
  ) : null;
  const estilo = { "--aj-atraso": `${atraso}ms` } as CSSProperties;

  if (celular && aoTocar) {
    return (
      <div
        className={s.balao}
        data-toque=""
        data-ajuda-balao=""
        role="region"
        aria-label={rotulo}
        style={estilo}
      >
        <button
          type="button"
          className={s.balaoToque}
          onClick={aoTocar}
          data-ajuda-abrir={abreResposta ? "" : undefined}
        >
          <span className={s.balaoToqueTexto} aria-live="polite">
            {titulo ? <b>{titulo}</b> : null}
            {texto ? <span>{texto}</span> : null}
          </span>
          <span className={s.balaoSeta} aria-hidden="true">
            <ChevronRight size={18} strokeWidth={2} />
          </span>
          {rotuloToque ? <span className={s.sr}>{rotuloToque}</span> : null}
        </button>
        {fechar}
      </div>
    );
  }

  return (
    <div
      className={s.balao}
      data-curto={curto ? "" : undefined}
      data-ajuda-balao=""
      role="region"
      aria-label={rotulo}
      style={estilo}
    >
      <div className={s.balaoTopo}>
        <div aria-live="polite">
          {titulo ? <p className={s.balaoTitulo}>{titulo}</p> : null}
          {texto && !titulo ? <p className={s.balaoTexto}>{texto}</p> : null}
        </div>
        {fechar}
      </div>
      {texto && titulo ? <p className={s.balaoTexto}>{texto}</p> : null}
      {acoes ? <div className={s.balaoAcoes}>{acoes}</div> : null}
    </div>
  );
}
