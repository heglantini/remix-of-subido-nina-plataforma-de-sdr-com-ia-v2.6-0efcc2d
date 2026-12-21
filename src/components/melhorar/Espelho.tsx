// O espelho do campo: uma camada fixa, por cima do campo de texto, com a mesma letra, o mesmo recuo e a
// mesma largura. Enquanto a Nina trabalha, ela seleciona o texto, espera a resposta com o símbolo dela
// como cursor, apaga e redigita o texto novo à vista. Em prova, ficam marcadas as palavras que mudaram.
// O campo de verdade, por baixo, já tem o texto certo (escondido enquanto a Nina trabalha): quando a
// animação acaba, a camada sai e o texto está no mesmo lugar. Nada aqui recebe clique nem foco.
import { Fragment, useEffect, useLayoutEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { NinaSimbolo } from "@/components/nina/NinaSimbolo";
import { type Classes } from "@/components/subido/cx";

import { espacoAntes, mudou, type Parte } from "./comparar";
import type { CampoMelhoravel, MelhorarDoCampo } from "./useMelhorarCampo";
import estilos from "./Melhorar.module.css";

const s = estilos as Classes<"camada" | "recorte" | "folha" | "marca" | "selecao" | "cursor">;

type Caixa = { x: number; y: number; l: number; a: number; rolagem: number };

/** Onde o campo está na janela, quadro a quadro, enquanto a camada está à vista. */
function useCaixa(campo: MelhorarDoCampo["campo"], ativo: boolean): Caixa | null {
  const [caixa, setCaixa] = useState<Caixa | null>(null);
  useLayoutEffect(() => {
    if (!ativo) {
      setCaixa(null);
      return;
    }
    let quadro = 0;
    const ler = () => {
      const el = campo.current;
      if (el) {
        const r = el.getBoundingClientRect();
        const nova = {
          x: Math.round(r.left + el.clientLeft),
          y: Math.round(r.top + el.clientTop),
          l: el.clientWidth,
          a: el.clientHeight,
          rolagem: el.scrollTop,
        };
        setCaixa((c) =>
          c && c.x === nova.x && c.y === nova.y && c.l === nova.l && c.a === nova.a && c.rolagem === nova.rolagem
            ? c
            : nova,
        );
      }
      quadro = requestAnimationFrame(ler);
    };
    ler();
    return () => cancelAnimationFrame(quadro);
  }, [campo, ativo]);
  return caixa;
}

/** A letra e o recuo do campo, para o texto do espelho quebrar nas mesmas linhas. */
function estiloDoCampo(el: CampoMelhoravel, cor: string): CSSProperties {
  const c = getComputedStyle(el);
  return {
    fontFamily: c.fontFamily,
    fontSize: c.fontSize,
    fontWeight: c.fontWeight,
    fontStyle: c.fontStyle,
    lineHeight: c.lineHeight,
    letterSpacing: c.letterSpacing,
    wordSpacing: c.wordSpacing,
    textAlign: c.textAlign as CSSProperties["textAlign"],
    paddingTop: c.paddingTop,
    paddingRight: c.paddingRight,
    paddingBottom: c.paddingBottom,
    paddingLeft: c.paddingLeft,
    color: cor || c.color,
  };
}

export function Espelho({ m }: { m: MelhorarDoCampo }) {
  const ativo = m.estado === "trabalhando" || (m.estado === "em_prova" && !!m.prova);
  const caixa = useCaixa(m.campo, ativo);
  // a letra do campo se lê uma vez por pedido (o campo fica com a cor transparente durante a animação)
  const estilo = useMemo(
    () => (ativo && m.campo.current ? estiloDoCampo(m.campo.current, m.cor) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ativo, m.rodada, m.cor],
  );
  if (!ativo || !caixa || !estilo || typeof document === "undefined") return null;
  return createPortal(
    <div
      className={s.camada}
      data-fase={m.estado === "trabalhando" ? "trabalhando" : "prova"}
      aria-hidden="true"
      style={{ transform: `translate(${caixa.x}px, ${caixa.y}px)`, width: caixa.l, height: caixa.a }}
    >
      {m.estado === "trabalhando" ? (
        <Reescreve key={m.rodada} m={m} estilo={estilo} />
      ) : (
        <div className={s.recorte}>
          <div
            className={s.folha}
            style={{ ...estilo, color: "transparent", transform: `translateY(${-caixa.rolagem}px)` }}
          >
            <TextoNovo partes={m.prova?.partes ?? []} />
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}

type Nova = Extract<Parte, { depois: string }>;

/** As palavras do texto novo, com o que cada uma precisa para a marca do que mudou correr em trechos. */
function novasDe(partes: readonly Parte[]) {
  const novas = partes.filter((p): p is Nova => p.tipo !== "saiu");
  const lista = novas.map((p) => p.depois);
  return novas.map((p, k) => {
    const marcada = mudou(p);
    const espaco = espacoAntes(lista, k);
    const colaAntes = marcada && k > 0 && mudou(novas[k - 1]!) && espaco === " ";
    const colaDepois = marcada && k < novas.length - 1 && mudou(novas[k + 1]!) && espacoAntes(lista, k + 1) === " ";
    return { p, marcada, espaco, colaAntes, colaDepois };
  });
}

/**
 * O texto novo, com as palavras que mudaram marcadas. Palavras marcadas seguidas formam um trecho só: o
 * espaço entre elas vai dentro da marca da primeira.
 */
function TextoNovo({ partes }: { partes: readonly Parte[] }): ReactNode {
  return (
    <>
      {novasDe(partes).map(({ p, marcada, espaco, colaAntes, colaDepois }, k) => (
        <Fragment key={k}>
          {colaAntes ? "" : espaco}
          {marcada ? (
            <span className={s.marca} data-ini={!colaAntes || undefined} data-fim={!colaDepois || undefined}>
              {p.depois}
              {colaDepois ? " " : ""}
            </span>
          ) : (
            p.depois
          )}
        </Fragment>
      ))}
    </>
  );
}

const limitar = (min: number, v: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * A Nina seleciona o texto e espera a resposta com o símbolo dela no lugar do cursor; quando o texto
 * novo chega, apaga a seleção e o redigita, com as palavras que mudaram marcadas. No fim, chama
 * `concluir` (o texto fica em prova).
 */
function Reescreve({ m, estilo }: { m: MelhorarDoCampo; estilo: CSSProperties }) {
  const antes = m.partiu;
  const chegou = m.chegada;
  const novas = useMemo(() => novasDe(chegou?.partes ?? []), [chegou]);
  const totalNovo = chegou?.texto.length ?? 0;
  // o tempo corre a partir da chegada do resultado
  const [t, setT] = useState(0);
  const [ligada, setLigada] = useState(false);
  const concluir = m.concluir;

  const RESPIRA = 260;
  const apaga = limitar(260, antes.length * 5, 520);
  const digita = limitar(900, totalNovo * 17, 2100);
  const FIM = 520;
  const total = RESPIRA + apaga + digita + FIM;

  useEffect(() => {
    const q = requestAnimationFrame(() => setLigada(true));
    return () => cancelAnimationFrame(q);
  }, []);

  useEffect(() => {
    if (!chegou) return;
    const inicio = performance.now();
    let quadro = 0;
    const andar = (agora: number) => {
      const passou = agora - inicio;
      setT(passou);
      if (passou < total) quadro = requestAnimationFrame(andar);
      else concluir();
    };
    quadro = requestAnimationFrame(andar);
    return () => cancelAnimationFrame(quadro);
  }, [chegou, total, concluir]);

  const apagando = !!chegou && t >= RESPIRA && t < RESPIRA + apaga;
  const escrevendo = !!chegou && t >= RESPIRA + apaga;
  const acabou = !!chegou && t >= RESPIRA + apaga + digita;
  const sobram = apagando ? Math.round(antes.length * (1 - (t - RESPIRA) / apaga)) : antes.length;
  const escritas = escrevendo ? Math.min(totalNovo, Math.round(totalNovo * ((t - RESPIRA - apaga) / digita))) : 0;

  let conta = 0;
  return (
    <div className={s.recorte}>
      <div className={s.folha} style={estilo}>
        {!escrevendo ? (
          <span className={s.selecao} data-ligada={ligada || undefined}>
            {antes.slice(0, sobram)}
          </span>
        ) : (
          novas.map(({ p, marcada, espaco, colaAntes, colaDepois }, k) => {
            const inicio = conta + espaco.length;
            conta = inicio + p.depois.length;
            if (escritas <= inicio - espaco.length) return null;
            const visivel = p.depois.slice(0, Math.max(0, escritas - inicio));
            const cola = colaDepois && escritas > conta ? " " : "";
            return (
              <Fragment key={k}>
                {colaAntes ? "" : espaco}
                {marcada ? (
                  <span className={s.marca} data-ini={!colaAntes || undefined} data-fim={!cola || undefined}>
                    {visivel}
                    {cola}
                  </span>
                ) : (
                  visivel
                )}
              </Fragment>
            );
          })
        )}
        <span className={s.cursor} data-fim={acabou || undefined} data-espera={!chegou || undefined}>
          <NinaSimbolo
            tamanho={18}
            estado={acabou ? "check" : chegou ? "fala" : "carregando"}
            digitando={escrevendo && !acabou}
            decorativo
          />
        </span>
      </div>
    </div>
  );
}
