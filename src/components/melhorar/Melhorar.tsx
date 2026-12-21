// Os controles do "Melhorar" (o visual E, aprovado em 07/12/2026):
//   BotaoMelhorar  a varinha ao lado do Ditar: `icone` é o redondo das caixas de mandar; `texto`, o
//                  discreto com a palavra, na linha do rótulo dos campos de formulário
//   LinhaEmProva   embaixo do campo, onde fica a faixa do ditado: com a Nina trabalhando, "A Nina está
//                  melhorando seu texto…" e o Cancelar; em prova, "Melhorado pela Nina · Manter ·
//                  Voltar ao meu texto" (e a dica); depois, o aviso do que houve. Ela leva também o
//                  espelho (a animação por cima do campo) e o que o leitor de tela ouve.
import { Check, CircleAlert, Undo2, WandSparkles, X } from "lucide-react";
import { useEffect, useRef, type MouseEvent } from "react";

import { NinaSimbolo } from "@/components/nina/NinaSimbolo";
import { ConteudoBotao, classesBotao, dadosBotao } from "@/components/subido/Botao";
import { Giro } from "@/components/subido/Giro";
import { cx, type Classes } from "@/components/subido/cx";

import { Espelho } from "./Espelho";
import {
  DICA_MELHORAR,
  ROTULO_EM_PROVA,
  ROTULO_LOVABLE,
  ROTULO_MANTER,
  ROTULO_MELHORAR,
  ROTULO_TRABALHANDO,
  ROTULO_VOLTAR,
  textoDaDica,
} from "./regras";
import type { MelhorarDoCampo } from "./useMelhorarCampo";
import estilos from "./Melhorar.module.css";

const s = estilos as Classes<
  | "sr"
  | "redondo"
  | "texto"
  | "vaga"
  | "linha"
  | "linhaTexto"
  | "linhaFonte"
  | "linhaElo"
  | "linhaEscolha"
  | "linhaManter"
  | "linhaVolta"
  | "linhaFechar"
  | "linhaDica"
>;

/** O clique não tira o foco do campo (o teclado do celular continua aberto). */
const semTirarOFoco = { onMouseDown: (ev: MouseEvent) => ev.preventDefault() };

/**
 * A varinha, ao lado do Ditar e do mesmo jeito dele. Apagada com menos de 15 letras, acima do limite,
 * com o campo desligado ou o grupo ocupado; ocupada enquanto a Nina trabalha. Só aparece com quem
 * melhore (ProvedorDitado com `melhorar`).
 */
export function BotaoMelhorar({
  melhoria: m,
  forma = "texto",
  className,
}: {
  melhoria: MelhorarDoCampo;
  forma?: "texto" | "icone" | undefined;
  className?: string | undefined;
}) {
  if (!m.disponivel) return null;
  const ocupado = m.estado === "trabalhando";
  const pode = m.podeMelhorar();
  const comum = {
    ref: m.botao,
    type: "button" as const,
    "aria-busy": ocupado || undefined,
    "aria-disabled": ocupado || !pode || undefined,
    "data-melhorar": "",
    ...semTirarOFoco,
    onClick: () => m.melhorar(),
  };
  if (forma === "icone") {
    return (
      <button {...comum} className={cx(s.redondo, className)} aria-label={DICA_MELHORAR} title={DICA_MELHORAR}>
        {ocupado ? <span className={s.vaga} /> : <WandSparkles size={20} strokeWidth={2} aria-hidden="true" />}
      </button>
    );
  }
  const visual = { variante: "discreto", tamanho: "compacto" } as const;
  return (
    <button {...comum} {...dadosBotao(visual)} className={cx(classesBotao(visual), s.texto, className)} title={DICA_MELHORAR}>
      <ConteudoBotao icone={ocupado ? <Giro tamanho={16} /> : <WandSparkles size={18} strokeWidth={2} aria-hidden="true" />}>
        {ROTULO_MELHORAR}
      </ConteudoBotao>
    </button>
  );
}

/**
 * A linha do campo. Com a Nina trabalhando, o "Cancelar". Com o texto em prova, "Melhorado pela Nina ·
 * Manter · Voltar ao meu texto": o texto só passa ao campo com o "Manter" (ou com uma edição). Quando uma
 * ação da tela esbarra na prova (o Salvar, o enviar), a linha pisca e vira "Escolha Manter ou Voltar ao
 * meu texto". Fora disso, o aviso do que houve (falha, limite do dia, segredo, texto que mudou, cancelado).
 */
export function LinhaEmProva({ melhoria: m, className }: { melhoria: MelhorarDoCampo; className?: string | undefined }) {
  if (!m.disponivel) return null;
  return (
    <>
      <p role="status" className={s.sr}>
        {m.anuncio}
      </p>
      <Espelho m={m} />
      <Linha m={m} className={className} />
    </>
  );
}

function Linha({ m, className }: { m: MelhorarDoCampo; className?: string | undefined }) {
  const chamando = m.atencao > 0;
  // a piscada recomeça a cada chamada: os dois nomes da animação se alternam, sem remontar a linha
  // (o foco já está no "Manter" ou no "Cancelar")
  const atencao = chamando ? (m.atencao % 2 ? "a" : "b") : undefined;
  // a linha nasce embaixo do campo: num formulário que rola, ela vem para a vista
  const linha = useRef<HTMLDivElement>(null);
  const estado = m.estado === "trabalhando" ? "trabalhando" : m.estado === "em_prova" ? "prova" : m.aviso ? "aviso" : null;
  useEffect(() => {
    if (estado) linha.current?.scrollIntoView?.({ block: "nearest" });
  }, [estado]);

  if (m.estado === "trabalhando") {
    return (
      <div
        ref={linha}
        className={cx(s.linha, className)}
        data-melhorar-linha=""
        data-estado="trabalhando"
        data-atencao={atencao}
      >
        <NinaSimbolo tamanho={18} estado="carregando" decorativo />
        <span className={s.linhaTexto}>{ROTULO_TRABALHANDO}</span>
        <button
          ref={m.botaoCancelar}
          type="button"
          className={s.linhaVolta}
          // o nome diz o que cancela: o campo pode ter outro Cancelar ao lado (o do formulário)
          aria-label="Cancelar a melhora do texto"
          aria-keyshortcuts="Escape"
          data-melhorar-cancelar=""
          {...semTirarOFoco}
          onClick={m.cancelar}
        >
          Cancelar
        </button>
      </div>
    );
  }
  if (m.estado === "em_prova" && m.prova) {
    return (
      <div
        ref={linha}
        className={cx(s.linha, className)}
        data-melhorar-linha=""
        data-estado="prova"
        data-atencao={atencao}
        role="group"
        aria-label="Texto melhorado pela Nina"
      >
        <NinaSimbolo tamanho={18} estado="check" decorativo />
        {/* com a atenção chamada, a linha vira o pedido: "Escolha [Manter] ou [Voltar ao meu texto]" */}
        <span className={s.linhaTexto} data-melhorar-rotulo="">
          {chamando ? "Escolha" : ROTULO_EM_PROVA}
          {!chamando && m.prova.fonte === "lovable" ? <span className={s.linhaFonte}> · {ROTULO_LOVABLE}</span> : null}
        </span>
        {/* as duas saídas andam juntas: em coluna estreita descem as duas, nunca uma só */}
        <span className={s.linhaEscolha}>
          <button
            ref={m.botaoManter}
            type="button"
            className={s.linhaManter}
            data-melhorar-manter=""
            {...semTirarOFoco}
            onClick={m.manter}
          >
            <Check size={15} strokeWidth={2.4} aria-hidden="true" />
            {ROTULO_MANTER}
          </button>
          {chamando ? (
            <span className={s.linhaElo} aria-hidden="true">
              ou
            </span>
          ) : null}
          <button type="button" className={s.linhaVolta} data-melhorar-voltar="" {...semTirarOFoco} onClick={m.voltar}>
            <Undo2 size={15} strokeWidth={2} aria-hidden="true" />
            {ROTULO_VOLTAR}
          </button>
        </span>
        {m.prova.dica ? (
          <span className={s.linhaDica} data-melhorar-dica="">
            {textoDaDica(m.prova.dica)}
          </span>
        ) : null}
      </div>
    );
  }
  if (!m.aviso) return null;
  const falha = m.aviso.tom === "falha";
  return (
    <div
      ref={linha}
      className={cx(s.linha, className)}
      data-melhorar-linha=""
      data-estado="aviso"
      data-tom={m.aviso.tom}
      role={falha ? "alert" : undefined}
    >
      {falha ? (
        <CircleAlert size={17} strokeWidth={2} aria-hidden="true" />
      ) : (
        <NinaSimbolo tamanho={18} estado="acordada" decorativo />
      )}
      <span className={s.linhaTexto}>{m.aviso.texto}</span>
      <button type="button" className={s.linhaFechar} aria-label="Fechar o aviso" {...semTirarOFoco} onClick={m.fecharAviso}>
        <X size={15} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}
