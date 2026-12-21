import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, ChevronRight } from "lucide-react";

import { NinaSimbolo } from "@/components/nina/NinaSimbolo";
import { Botao } from "@/components/subido";
import { type Classes } from "@/components/subido/cx";

import { ETAPAS_COM_AJUDA, useMedia } from "./comum";
import { FimNoCanto } from "./Fim";
import { Gatilho } from "./Gatilho";
import { APRESENTACAO, CHAMADA } from "./roteiro";
import type { Ajuda } from "./useAjuda";
import estilos from "./AjudaNaEtapa.module.css";

const s = estilos as Classes<
  | "chamada"
  | "chamadaTexto"
  | "chamadaSeta"
  | "travou"
  | "bandeja"
  | "bandejaTexto"
  | "socorro"
  | "socorroTexto"
  | "socorroAcao"
>;

/**
 * A Nina de ajuda dentro da etapa (o desenho C, escolhido em 07/12/2026). A ajuda mora no fluxo: uma
 * chamada debaixo do título ("Oi, eu sou a Nina" na 1ª vez), "Travou? Pergunte à Nina" ao lado do
 * Conectar e, quando dá erro, a oferta junto do próprio erro. Tudo abre o mesmo painel. A miniatura
 * do canto fica quieta, e acende quando a pessoa passa por uma dessas linhas: é a mesma Nina.
 */
export function AjudaNaEtapa({ ajuda }: { ajuda: Ajuda }) {
  const [perto, setPerto] = useState(false);
  const estreito = useMedia("(max-width: 599px)");
  const semMovimento = useMedia("(prefers-reduced-motion: reduce)");
  const bandeja = useRef<HTMLDivElement | null>(null);
  // no celular, o "Travou?" do rodapé fica no mesmo lado do símbolo do canto: enquanto ele está na
  // tela, o canto cede a vez (uma Nina só à vista, como na oferta do palco do erro)
  const [travou, setTravou] = useState<HTMLButtonElement | null>(null);
  const [travouNaTela, setTravouNaTela] = useState(false);
  useEffect(() => {
    if (!estreito || !travou || typeof IntersectionObserver === "undefined") {
      setTravouNaTela(false);
      return;
    }
    const obs = new IntersectionObserver(([e]) => setTravouNaTela(!!e?.isIntersecting));
    obs.observe(travou);
    return () => obs.disconnect();
  }, [estreito, travou]);
  const noPreparo = ajuda.etapa === "preparando";
  const visivel = ETAPAS_COM_AJUDA.includes(ajuda.etapa);

  // a apresentação vale para a 1ª etapa em que ela aparece: trocou de etapa, a chamada fica só com a pergunta
  const etapaInicial = useRef(ajuda.etapa);
  const { entender } = ajuda;
  useEffect(() => {
    if (ajuda.etapa !== etapaInicial.current) entender();
  }, [ajuda.etapa, entender]);

  // a oferta do palco do erro nasce abaixo do erro (e do diagnóstico): se ela cai fora da tela, a
  // página rola só o que falta para ela aparecer, depois que ela entra (0,9 s + a entrada)
  const temOfertaNoPalco = !!ajuda.oferta && !!ajuda.vagas.erro && !!ajuda.erro;
  useEffect(() => {
    if (!temOfertaNoPalco) return;
    const t = setTimeout(
      () => {
        const el = bandeja.current;
        if (!el || el.getBoundingClientRect().bottom <= window.innerHeight) return;
        el.scrollIntoView({ block: "nearest", behavior: semMovimento ? "auto" : "smooth" });
      },
      semMovimento ? 100 : 1500,
    );
    return () => clearTimeout(t);
  }, [temOfertaNoPalco, ajuda.erro?.tentativa, ajuda.erro?.diagnostico, semMovimento]);

  if (noPreparo) return <FimNoCanto />;
  if (!visivel) return null;

  const primeira = !ajuda.apresentou;
  const { erro, vagas } = ajuda;
  const abrirErro = () => ajuda.abrir({ sobreErro: true });
  // a pessoa já abriu a conversa sobre este erro e voltou para a etapa
  const conversou = !!erro && !ajuda.pendente && ajuda.painel === "fechado";
  // no celular, a oferta do palco do erro encosta no canto: enquanto ela está lá, o símbolo do canto cede a vez
  const ofertaNoPalco = !!ajuda.oferta && !!vagas.erro;
  // passar por uma linha da ajuda acende a miniatura do canto: a pessoa vê que é a mesma Nina
  const aproxima = {
    onPointerEnter: () => setPerto(true),
    onPointerLeave: () => setPerto(false),
    onFocus: () => setPerto(true),
    onBlur: () => setPerto(false),
  };

  return (
    <>
      {vagas.topo
        ? createPortal(
            <button
              type="button"
              className={s.chamada}
              data-primeira={primeira ? "" : undefined}
              data-nina-gatilho=""
              onClick={() => ajuda.abrir({ sobreErro: ajuda.pendente })}
              aria-haspopup="dialog"
              {...aproxima}
            >
              <NinaSimbolo decorativo tamanho={primeira ? 36 : 28} />
              <span className={s.chamadaTexto}>
                {primeira ? (
                  <>
                    <b>{APRESENTACAO.titulo}</b>
                    <span>{APRESENTACAO.texto}</span>
                  </>
                ) : (
                  <span>{CHAMADA}</span>
                )}
              </span>
              <span className={s.chamadaSeta} aria-hidden="true">
                <ChevronRight size={18} strokeWidth={2} />
              </span>
            </button>,
            vagas.topo,
          )
        : null}

      {vagas.pe
        ? createPortal(
            <button
              ref={setTravou}
              type="button"
              className={s.travou}
              data-nina-gatilho=""
              onClick={() => ajuda.abrir({ sobreErro: ajuda.pendente })}
              aria-haspopup="dialog"
              {...aproxima}
            >
              <NinaSimbolo decorativo tamanho={28} />
              <span>Travou? Pergunte à Nina</span>
            </button>,
            vagas.pe,
          )
        : null}

      {vagas.erro && erro
        ? createPortal(
            ajuda.oferta ? (
              <div ref={bandeja} className={s.bandeja} role="region" aria-label="A Nina viu o erro">
                <NinaSimbolo decorativo tamanho={40} estado="fala" />
                <p className={s.bandejaTexto} aria-live="polite">
                  <b>{ajuda.oferta.vi}</b>
                  <span>{ajuda.oferta.convite}</span>
                </p>
                <Botao
                  variante="contorno"
                  tamanho="compacto"
                  onClick={abrirErro}
                  data-ajuda-abrir=""
                  iconeDepois={<ArrowRight size={16} strokeWidth={2} />}
                  {...aproxima}
                >
                  {ajuda.oferta.aceitar}
                </Botao>
              </div>
            ) : ajuda.painel === "fechado" ? (
              <button
                type="button"
                className={s.travou}
                data-nina-gatilho=""
                data-centro=""
                onClick={abrirErro}
                {...aproxima}
              >
                <NinaSimbolo decorativo tamanho={28} />
                <span>Voltar à conversa com a Nina</span>
              </button>
            ) : null,
            vagas.erro,
          )
        : null}

      {vagas.aviso && erro
        ? createPortal(
            <button
              type="button"
              className={s.socorro}
              data-nina-gatilho=""
              onClick={abrirErro}
              aria-haspopup="dialog"
              data-ajuda-abrir=""
              {...aproxima}
            >
              <NinaSimbolo decorativo tamanho={28} estado={conversou ? "acordada" : "fala"} />
              <span className={s.socorroTexto}>
                {conversou ? "Voltar à conversa sobre esse erro" : "Quer que eu veja esse erro com você?"}
              </span>
              <span className={s.socorroAcao}>
                Ver com a Nina
                <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />
              </span>
            </button>,
            vagas.aviso,
          )
        : null}

      {ajuda.painel === "fechado" && !(estreito && (ofertaNoPalco || travouNaTela)) ? (
        <Gatilho
          aoAbrir={() => ajuda.abrir({ sobreErro: ajuda.pendente })}
          falando={perto}
          pendente={ajuda.pendente}
          chamar={primeira}
        />
      ) : null}
    </>
  );
}
