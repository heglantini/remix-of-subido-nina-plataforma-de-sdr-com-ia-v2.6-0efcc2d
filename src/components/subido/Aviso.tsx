import "@/design-system/via/lib/Alert/Alert.css";

import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import { cx, type Classes } from "./cx";
import estilos from "./Aviso.module.css";

const s = estilos as Classes<"aviso" | "icone" | "texto" | "titulo" | "acao" | "fechar">;

export type TomAviso = "info" | "atencao" | "erro" | "sucesso";

const ICONES: Record<TomAviso, ReactNode> = {
  info: <Info size={16} strokeWidth={1.9} aria-hidden="true" />,
  atencao: <TriangleAlert size={16} strokeWidth={1.9} aria-hidden="true" />,
  erro: <CircleAlert size={16} strokeWidth={1.9} aria-hidden="true" />,
  sucesso: <CircleCheck size={16} strokeWidth={1.9} aria-hidden="true" />,
};

/** O tom da Nina no Alert da VIA. */
const TOM_VIA: Record<TomAviso, string> = {
  info: "via-alert--info",
  atencao: "via-alert--attn",
  erro: "via-alert--danger",
  sucesso: "via-alert--success",
};

type Props = {
  tom?: TomAviso | undefined;
  titulo?: ReactNode;
  /** Saída do aviso: "Tentar de novo", "Ver proposta". Botao/BotaoLink compacto. */
  acao?: ReactNode;
  /** Uma linha, menos recheio: aviso dentro de card ou acima do conteúdo no celular. */
  compacto?: boolean | undefined;
  /** Só quando o aviso é dispensável. */
  aoFechar?: (() => void) | undefined;
  /** Troca o ícone padrão do tom (por exemplo, um `Giro` enquanto processa). */
  icone?: ReactNode;
  className?: string | undefined;
  children?: ReactNode;
};

/**
 * Aviso dentro do fluxo: o Alert da VIA, com a API da Nina. Estado se lê pelo texto e pelo ícone; a cor só reforça.
 * Erro e atenção entram como `alert` para o leitor de tela anunciar na hora.
 * Sem faixa lateral.
 */
export function Aviso({
  tom = "info",
  titulo,
  acao,
  compacto = false,
  aoFechar,
  icone,
  className,
  children,
}: Props) {
  return (
    <div
      className={cx(
        "via-alert",
        TOM_VIA[tom],
        compacto ? "via-alert--compact" : "via-alert--banner",
        s.aviso,
        className,
      )}
      data-tom={tom}
      data-compacto={compacto || undefined}
      role={tom === "erro" || tom === "atencao" ? "alert" : "status"}
    >
      <span className={cx("via-alert__icon", s.icone)}>{icone ?? ICONES[tom]}</span>
      <div className={s.texto}>
        {titulo ? <strong className={cx("via-alert__title", s.titulo)}>{titulo}</strong> : null}
        {children ? <div className="via-alert__text">{children}</div> : null}
      </div>
      {acao ? <div className={s.acao}>{acao}</div> : null}
      {aoFechar ? (
        <button type="button" className={s.fechar} aria-label="Dispensar aviso" onClick={aoFechar}>
          <X size={18} strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
