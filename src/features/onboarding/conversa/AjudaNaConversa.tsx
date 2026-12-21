// O desenho da conversa com ajuda (spec, seção 7, a variação E):
//   a pílula "Não entendi"  embaixo do balão da pergunta da vez; com o mouse ou o foco nela, a Nina sai
//                           de trás da pílula e fala a dica ao lado (parada, ela fica escondida)
//   a faixa de ajuda        dentro da própria conversa, com a Nina na ponta da régua: o que ela explica e
//                           o que a pessoa pergunta ficam ali, sem check, porque não contam como resposta
//   a mensagem no ar        a bolha que espera a leitura da Nina, e a pendente, com a decisão da pessoa
//   o check e o "Desfazer"  na resposta confirmada
// Só desenho: os estados e as ações vêm de useConversaComAjuda.
import { Check, CircleAlert, CircleHelp, CornerDownLeft, Pencil, RotateCw, Undo2 } from "lucide-react";
import {
  Fragment,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { NinaSimbolo } from "@/components/nina/NinaSimbolo";
import { type Classes } from "@/components/subido/cx";

import {
  ACAO_DESFAZER,
  ACAO_EDITAR_ANTES,
  ACAO_JA_E_RESPOSTA,
  ACAO_TENTAR_DE_NOVO,
  ACAO_USAR_COMO_RESPOSTA,
  ACAO_USAR_SUGESTAO,
  DICA_DA_NINA,
  DICA_DA_NINA_CURTA,
  FALA_PENDENTE,
  FALA_PENDENTE_SEM_IA,
  ROTULO_AINDA_NAO_ENTENDI,
  ROTULO_NAO_ENTENDI,
  SELO_NAO_CONTA,
  TITULO_AJUDA,
  type FalaAjuda,
  type Vez,
} from "./conversaComAjuda";
import estilos from "./AjudaNaConversa.module.css";

const e = estilos as Classes<
  | "sr"
  | "vez"
  | "espia"
  | "pilula"
  | "balao"
  | "zona"
  | "aparte"
  | "cab"
  | "nina"
  | "simbolo"
  | "selo"
  | "fala"
  | "nota"
  | "minha"
  | "sugestao"
  | "acoes"
  | "acao"
  | "pensa"
  | "pontos"
  | "pendente"
  | "pendenteTexto"
  | "check"
  | "desfazer"
>;

/** As classes da conversa que a ajuda reaproveita (os balões e os pontos são os dela). */
export type ClassesDaConversa = { msg: string; bolha: string; texto: string; pontos: string; sr: string };

const DESCRICAO = `${DICA_DA_NINA} A ajuda ${SELO_NAO_CONTA}.`;

/* ---------- a dica: aberta com o mouse em cima ou com o foco do teclado ---------- */

function useDica() {
  const [sobre, setSobre] = useState(false);
  const [foco, setFoco] = useState(false);
  const [dispensada, setDispensada] = useState(false);
  const aberta = (sobre || foco) && !dispensada;
  return {
    aberta,
    dispensar: () => setDispensada(true),
    gatilho: {
      onPointerEnter: (ev: PointerEvent) => {
        if (ev.pointerType !== "touch") setSobre(true);
      },
      onPointerLeave: () => {
        setSobre(false);
        setDispensada(false);
      },
      onFocus: (ev: FocusEvent<HTMLElement>) => {
        let teclado = true;
        try {
          teclado = ev.target.matches(":focus-visible");
        } catch {
          /* navegador sem :focus-visible: todo foco conta */
        }
        if (teclado) setFoco(true);
      },
      onBlur: () => {
        setFoco(false);
        setDispensada(false);
      },
      onKeyDown: (ev: KeyboardEvent) => {
        if (ev.key === "Escape" && aberta) {
          ev.stopPropagation();
          setDispensada(true);
        }
      },
    },
  };
}

/** Quanto a Nina sai de trás da pílula para falar (o disco tem 28 px: sobram 8 px entre os dois). */
const SAIDA = 36;
/** Abaixo disto a dica não cabe nem em duas linhas: a Nina sai, mas fica calada. */
const DICA_MINIMA = 96;

type Pos = { x: number; y: number; largura: number | null };

/**
 * A fala da dica, fixa na janela (um portal: nenhum recorte da conversa a corta), ao lado da Nina, que
 * parou à direita da pílula, na altura dela. Sem espaço para a frase inteira (o celular), ela fala a
 * curta, que quebra em duas linhas se for preciso. Na linha da pílula, nunca cobre a caixa nem a pergunta.
 */
function BalaoDaNina({ pilula, aberto }: { pilula: RefObject<HTMLElement | null>; aberto: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const [curto, setCurto] = useState(false);
  useLayoutEffect(() => {
    if (!aberto) {
      setPos(null);
      setCurto(false);
      return;
    }
    const medir = () => {
      const pil = pilula.current;
      const c = ref.current;
      if (!pil || !c) return;
      const r = pil.getBoundingClientRect();
      const painel = pil.closest<HTMLElement>("[data-chat]")?.getBoundingClientRect();
      const limite = Math.min(painel?.right ?? Infinity, document.documentElement.clientWidth) - 12;
      const x = Math.round(r.right + SAIDA + 10);
      const sobra = Math.floor(limite - x);
      if (!curto && c.offsetWidth > sobra) return setCurto(true);
      if (sobra < DICA_MINIMA) return setPos(null);
      setPos({ x, y: Math.round(r.top + r.height / 2), largura: curto ? sobra : null });
    };
    medir();
    window.addEventListener("scroll", medir, true);
    window.addEventListener("resize", medir);
    return () => {
      window.removeEventListener("scroll", medir, true);
      window.removeEventListener("resize", medir);
    };
  }, [aberto, curto, pilula]);
  if (!aberto || typeof document === "undefined") return null;
  const texto = curto ? DICA_DA_NINA_CURTA : DICA_DA_NINA;
  return createPortal(
    <div
      ref={ref}
      className={e.balao}
      data-pronto={pos ? "" : undefined}
      data-nina-dica=""
      aria-hidden="true"
      style={{ left: pos?.x ?? 0, top: pos?.y ?? 0, maxWidth: pos?.largura ?? undefined }}
    >
      {texto.split(" ").map((palavra, i) => (
        <Fragment key={`${curto}-${i}`}>
          <span style={{ "--i": i } as CSSProperties}>{palavra}</span>{" "}
        </Fragment>
      ))}
    </div>,
    document.body,
  );
}

/* ---------- a pergunta da vez: o balão comum, a pílula e a Nina escondida atrás dela ---------- */

/**
 * O balão da pergunta que espera resposta e, embaixo dele, a pílula "Não entendi". Parada, a Nina fica
 * escondida atrás da pílula; com o mouse em cima (da pílula ou dela) ou com o foco do teclado na pílula,
 * ela sai e fala a dica ao lado. Depois do 1º uso a pílula diz "Ainda não entendi" e a Nina não sai mais
 * (ela já está na faixa da ajuda). Quem usa o teclado ou o leitor de tela tem a pílula: a Nina é desenho.
 */
export function PerguntaComAjuda({
  texto,
  usou,
  ocupada,
  aoPedir,
  classes,
}: {
  texto: string;
  usou: boolean;
  ocupada: boolean;
  aoPedir: () => void;
  classes: ClassesDaConversa;
}) {
  const dica = useDica();
  const pilula = useRef<HTMLButtonElement>(null);
  const idDescricao = useId();
  const fora = dica.aberta && !usou && !ocupada;
  const pedir = () => {
    dica.dispensar();
    if (!ocupada) aoPedir();
  };
  const { onPointerEnter, onPointerLeave } = dica.gatilho;
  return (
    <>
      <p className={`${classes.bolha} ${classes.texto}`}>
        <span className={classes.sr}>Nina: </span>
        {texto}
      </p>
      <div className={e.vez}>
        <button
          type="button"
          className={e.espia}
          tabIndex={-1}
          aria-hidden="true"
          data-nina-espia=""
          data-fora={fora || undefined}
          onPointerEnter={onPointerEnter}
          onPointerLeave={onPointerLeave}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={pedir}
        >
          <NinaSimbolo tamanho={28} estado={fora ? "fala" : "acordada"} decorativo className={e.simbolo} />
        </button>
        <button
          ref={pilula}
          type="button"
          className={e.pilula}
          data-nao-entendi=""
          aria-describedby={usou ? undefined : idDescricao}
          aria-disabled={ocupada || undefined}
          {...dica.gatilho}
          onClick={pedir}
        >
          <CircleHelp size={16} strokeWidth={2} aria-hidden="true" />
          {usou ? ROTULO_AINDA_NAO_ENTENDI : ROTULO_NAO_ENTENDI}
        </button>
      </div>
      <span id={idDescricao} className={e.sr}>
        {DESCRICAO}
      </span>
      <BalaoDaNina pilula={pilula} aberto={fora} />
    </>
  );
}

/* ---------- a faixa de ajuda de uma pergunta, dentro da conversa ---------- */

export interface AcoesDaAjuda {
  jaEResposta: (fala: FalaAjuda) => void;
  usarSugestao: (fala: FalaAjuda) => void;
  editarAntes: (fala: FalaAjuda) => void;
  tentarDeNovo: () => void;
  usarComoResposta: () => void;
}

function Pontos() {
  return (
    <span className={e.pontos} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

/**
 * As ações do balão da Nina: só no do último pedido da pergunta da vez. Na síntese, só as duas da
 * resposta montada: a mensagem que a gerou ("sim", "isso mesmo") não é resposta sozinha.
 */
function Acoes({ fala, acoes }: { fala: Extract<FalaAjuda, { de: "nina" }>; acoes: AcoesDaAjuda }) {
  const temM = fala.idM !== undefined && fala.tipo !== "sintese";
  if (!fala.sugestao && !temM) return null;
  return (
    <div className={e.acoes}>
      {fala.sugestao ? (
        <>
          <button
            type="button"
            className={e.acao}
            data-forte=""
            data-acao="usar"
            onClick={() => acoes.usarSugestao(fala)}
          >
            <CornerDownLeft size={15} strokeWidth={2} aria-hidden="true" />
            {ACAO_USAR_SUGESTAO}
          </button>
          <button type="button" className={e.acao} data-acao="editar" onClick={() => acoes.editarAntes(fala)}>
            <Pencil size={14} strokeWidth={2} aria-hidden="true" />
            {ACAO_EDITAR_ANTES}
          </button>
        </>
      ) : null}
      {temM ? (
        <button
          type="button"
          className={e.acao}
          data-acao="ja-e-resposta"
          data-leve={fala.sugestao ? "" : undefined}
          onClick={() => acoes.jaEResposta(fala)}
        >
          {fala.sugestao ? null : <Check size={15} strokeWidth={2.2} aria-hidden="true" />}
          {ACAO_JA_E_RESPOSTA}
        </button>
      ) : null}
    </div>
  );
}

/** Os parágrafos de uma fala da Nina (uma linha vazia separa). */
function paragrafosDaFala(texto: string): string[] {
  return texto
    .split(/\n\s*\n/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * Depois do balão de cada pergunta: a conversa de ajuda dela (a faixa), a mensagem que espera a leitura
 * da Nina (ou a pendente, com a decisão) e a Nina pensando. A faixa fica na conversa mesmo depois da
 * resposta, como histórico; as ações só valem no balão do último pedido da pergunta da vez.
 */
export function ZonaDaPergunta({
  falas,
  vez,
  acoesDe,
  motivoSemIa,
  acoes,
  classes,
}: {
  falas: readonly FalaAjuda[];
  /** O estado da pergunta, só para a pergunta da vez (null nas outras). */
  vez: Vez | null;
  acoesDe: number | null;
  motivoSemIa: string | null;
  acoes: AcoesDaAjuda;
  classes: ClassesDaConversa;
}) {
  const explicando = vez?.fase === "explicando";
  const noAr = vez && (vez.fase === "pensando" || vez.fase === "pendente") ? vez : null;
  if (!falas.length && !explicando && !noAr) return null;
  const pendente = noAr?.fase === "pendente" ? noAr : null;
  const textoPendente = pendente?.podeTentar ? FALA_PENDENTE : (motivoSemIa ?? FALA_PENDENTE_SEM_IA);
  return (
    <div className={e.zona}>
      {falas.length || explicando ? (
        <div className={e.aparte} role="group" aria-label="Ajuda da Nina para esta pergunta" data-ajuda="">
          <p className={e.cab}>
            <span className={e.nina} aria-hidden="true">
              <NinaSimbolo
                tamanho={28}
                estado={explicando ? "fala" : "acordada"}
                digitando={explicando}
                decorativo
                className={e.simbolo}
              />
            </span>
            {TITULO_AJUDA}
            <span className={e.selo}>{SELO_NAO_CONTA}</span>
          </p>
          {falas.map((f) =>
            f.de === "eu" ? (
              <p key={f.id} className={e.minha} data-fala="eu">
                <span className={e.sr}>Você, na ajuda: </span>
                {f.texto}
              </p>
            ) : (
              <div key={f.id} className={e.fala} data-fala="nina" data-tipo={f.tipo}>
                <span className={e.sr}>Nina, na ajuda: </span>
                {paragrafosDaFala(f.texto).map((paragrafo, i) => (
                  <p key={i} className={e.nota}>
                    {paragrafo}
                  </p>
                ))}
                {f.sugestao ? (
                  <p className={e.sugestao} data-sugestao="">
                    {f.sugestao}
                  </p>
                ) : null}
                {acoesDe === f.id ? <Acoes fala={f} acoes={acoes} /> : null}
              </div>
            ),
          )}
          {explicando ? (
            <p className={e.pensa}>
              <Pontos />
              <span className={e.sr}>A Nina está pensando</span>
            </p>
          ) : null}
        </div>
      ) : null}
      {noAr ? (
        <div className={classes.msg} data-de="eu" data-turno="" data-espera={noAr.fase}>
          <p className={`${classes.bolha} ${classes.texto}`}>
            <span className={classes.sr}>Você: </span>
            {noAr.m}
          </p>
          {pendente ? (
            <div className={e.pendente} role="group" aria-label="A mensagem espera a sua decisão">
              <span className={e.pendenteTexto} role="status">
                {pendente.podeTentar ? <CircleAlert size={15} strokeWidth={2} aria-hidden="true" /> : null}
                {textoPendente}
              </span>
              {pendente.podeTentar ? (
                <button type="button" className={e.acao} data-acao="tentar" onClick={acoes.tentarDeNovo}>
                  <RotateCw size={14} strokeWidth={2} aria-hidden="true" />
                  {ACAO_TENTAR_DE_NOVO}
                </button>
              ) : null}
              <button
                type="button"
                className={e.acao}
                data-forte=""
                data-acao="usar-como-resposta"
                onClick={acoes.usarComoResposta}
              >
                <Check size={15} strokeWidth={2.2} aria-hidden="true" />
                {ACAO_USAR_COMO_RESPOSTA}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {noAr?.fase === "pensando" ? (
        <div className={classes.msg} data-de="nina" data-turno="">
          <div className={classes.bolha} data-digitando="">
            <span className={classes.pontos} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className={classes.sr}>A Nina está pensando</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ---------- a resposta confirmada: o check e o "Desfazer" ---------- */

/** O check dentro da bolha da resposta que vale. `novo`: acabou de ser confirmada, e o check pula. */
export function CheckDaResposta({ novo }: { novo?: boolean }) {
  return (
    <span className={e.check} data-check="" data-novo={novo || undefined}>
      <Check size={12} strokeWidth={3} aria-hidden="true" />
      <span className={e.sr}> (resposta confirmada)</span>
    </span>
  );
}

/** Embaixo da última resposta confirmada, enquanto a pessoa não começou a próxima. */
export function BotaoDesfazer({ aoDesfazer }: { aoDesfazer: () => void }) {
  return (
    <button type="button" className={e.desfazer} data-desfazer="" onClick={aoDesfazer}>
      <Undo2 size={14} strokeWidth={2} aria-hidden="true" />
      {ACAO_DESFAZER}
    </button>
  );
}
