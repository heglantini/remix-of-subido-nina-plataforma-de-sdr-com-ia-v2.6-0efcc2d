import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, ChevronLeft, Minus, TriangleAlert, X } from "lucide-react";

import { JanelaClipe } from "@/components/nina/JanelaClipe";
import { NinaSimbolo } from "@/components/nina/NinaSimbolo";
import { cx, type Classes } from "@/components/subido/cx";
import { CLIPES_ONBOARDING, TEXTO_CLIPE, clipeDe, type IdClipe } from "@/features/onboarding/clipes";
import { MAX_PERGUNTA_AJUDA } from "@/features/plataforma/consultora/ajuda";
// O painel é o "Fale com a Nina" da plataforma: as mesmas classes, para ser o mesmo painel aos olhos
// de quem usa. Só o miolo muda (o assunto no topo e os guias em vídeo nas respostas).
import estilosPainel from "@/features/plataforma/PainelNina.module.css";

import { LINHA_LOVABLE, NOME_DA_ETAPA } from "./roteiro";
import { colarSemSegredos } from "./segredosNaTela";
import { ID_CAMPO, ID_PAINEL, type Ajuda } from "./useAjuda";
import { textoDoErroAjuda } from "./useConversaAjuda";
import estilos from "./PainelAjuda.module.css";

const p = estilosPainel as Classes<
  | "np"
  | "abrindo"
  | "fechando"
  | "dentro"
  | "cab"
  | "cabTexto"
  | "voltar"
  | "min"
  | "fechar"
  | "botaoIcone"
  | "rolo"
  | "lista"
  | "boas"
  | "olho"
  | "saudacao"
  | "corpo2"
  | "msg"
  | "turno"
  | "eu"
  | "ninaMsg"
  | "autor"
  | "texto"
  | "pontos"
  | "base"
  | "chips"
  | "chip"
  | "sr"
  | "compositor"
  | "entrada"
  | "enviar"
>;

const s = estilos as Classes<
  | "area"
  | "painel"
  | "assunto"
  | "assuntoIcone"
  | "assuntoTexto"
  | "assuntoValor"
  | "assuntoLinha"
  | "falaTexto"
  | "guias"
  | "guia"
  | "guiaPlay"
  | "fonte"
>;

/** Enter envia; Shift+Enter quebra a linha; o Enter que confirma um acento (IME) não envia. */
function ehEnviar(ev: KeyboardEvent<HTMLTextAreaElement>): boolean {
  return ev.key === "Enter" && !ev.shiftKey && !ev.nativeEvent.isComposing && ev.nativeEvent.keyCode !== 229;
}

/** O triângulo do play (lucide play), o mesmo do "Ver onde achar". */
const IC_PLAY = "m6 3 14 9-14 9z";

/** Um guia em vídeo que a resposta indica: abre o clipe do onboarding, com os passos em texto. */
function Guia({ id }: { id: IdClipe }) {
  const [aberto, setAberto] = useState(false);
  const clipe = clipeDe(id, CLIPES_ONBOARDING);
  if (!clipe) return null;
  const texto = TEXTO_CLIPE[clipe.id];
  return (
    <>
      <button type="button" className={s.guia} aria-haspopup="dialog" onClick={() => setAberto(true)}>
        <svg className={s.guiaPlay} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d={IC_PLAY} />
        </svg>
        {texto.titulo}
      </button>
      {aberto ? <JanelaClipe clipe={clipe} titulo={texto.titulo} passosEmTexto aoFechar={() => setAberto(false)} /> : null}
    </>
  );
}

/**
 * "Fale com a Nina" dentro do onboarding: o mesmo painel da plataforma, abrindo do mesmo canto.
 * Quando a pessoa travou, o topo da conversa mostra o que a Nina viu, e a resposta já vem.
 */
export function PainelAjuda({ ajuda }: { ajuda: Ajuda }) {
  const { painel: fase, telaCheia, mensagens, digitando, sugestoes, assunto, disponivel, motivo, fonte } = ajuda;
  const [rascunho, setRascunho] = useState("");
  const semResposta = disponivel === false;
  // o foco está no campo (o campo que desliga perde o foco sem a pessoa sair dele: isso não conta)
  const campoFocado = useRef(false);

  // a ajuda deixou de responder com o foco no campo (o campo desliga e o foco cairia no nada): o
  // foco vai ao painel. Com a pessoa fora do campo, o foco fica onde ela deixou
  useEffect(() => {
    if (!semResposta || typeof document === "undefined") return;
    const ativo = document.activeElement;
    const noCampo = ativo instanceof HTMLElement && ativo.id === ID_CAMPO;
    const caiu = campoFocado.current && (ativo === null || ativo === document.body);
    campoFocado.current = false;
    if (noCampo || caiu) document.getElementById(ID_PAINEL)?.focus({ preventScroll: true });
  }, [semResposta]);

  if (fase === "fechado") return null;
  const tecla = (ev: KeyboardEvent<HTMLElement>) => {
    if (ev.key === "Escape" && !ev.defaultPrevented) {
      ev.preventDefault();
      ajuda.minimizar();
      return;
    }
    if (ev.key !== "Tab" || !telaCheia) return;
    const painel = ev.currentTarget;
    const focaveis = Array.from(painel.querySelectorAll<HTMLElement>("button, [href], textarea, [tabindex='0']")).filter(
      (el) => !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0,
    );
    if (!focaveis.length) return;
    const primeiro = focaveis[0]!;
    const ultimo = focaveis[focaveis.length - 1]!;
    if (ev.shiftKey && (document.activeElement === primeiro || document.activeElement === painel)) {
      ev.preventDefault();
      ultimo.focus();
    } else if (!ev.shiftKey && document.activeElement === ultimo) {
      ev.preventDefault();
      primeiro.focus();
    }
  };

  const enviar = () => {
    const texto = rascunho.trim();
    if (!texto || digitando || semResposta) return;
    setRascunho("");
    ajuda.perguntar(texto.slice(0, MAX_PERGUNTA_AJUDA));
  };
  // a chave colada no campo já aparece apagada: nem o rascunho guarda o valor, nem um pedaço dele
  // (colarSemSegredos). Sem nada a apagar nem a cortar, fica a colagem comum
  const aoColar = (ev: ClipboardEvent<HTMLTextAreaElement>) => {
    const colado = ev.clipboardData?.getData("text") ?? "";
    if (!colado) return;
    const el = ev.currentTarget;
    const ini = el.selectionStart ?? rascunho.length;
    const fim = el.selectionEnd ?? ini;
    const r = colarSemSegredos(rascunho, ini, fim, colado, MAX_PERGUNTA_AJUDA);
    if (!r) return;
    ev.preventDefault();
    setRascunho(r.texto);
    setTimeout(() => {
      if (el.isConnected) el.setSelectionRange(r.cursor, r.cursor);
    }, 0);
  };
  const aoSubmeter = (ev: FormEvent) => {
    ev.preventDefault();
    enviar();
  };

  let anterior: "eu" | "nina" | null = null;
  const itens = mensagens.map((m) => {
    const novoTurno = anterior === null || anterior !== m.de;
    anterior = m.de;
    return { m, novoTurno };
  });
  const ultimoDe = mensagens[mensagens.length - 1]?.de ?? null;

  return (
    <div className={s.area}>
      <section
        id={ID_PAINEL}
        className={cx(p.np, s.painel, fase === "abrindo" && p.abrindo, fase === "fechando" && p.fechando)}
        role="dialog"
        aria-modal={telaCheia || undefined}
        aria-labelledby="ajuda-titulo"
        tabIndex={-1}
        onKeyDown={tecla}
        data-ajuda-painel=""
        data-fase={fase}
      >
        <div className={p.dentro}>
          {/* div, e não header: dentro de um diálogo o header viraria um segundo "banner" da página */}
          <div className={p.cab}>
            <button
              type="button"
              className={cx(p.botaoIcone, p.voltar)}
              onClick={ajuda.minimizar}
              aria-label="Voltar para a etapa"
            >
              <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <NinaSimbolo decorativo tamanho={40} estado={digitando ? "fala" : "acordada"} digitando={digitando} />
            <div className={p.cabTexto}>
              <h2 id="ajuda-titulo">Fale com a Nina</h2>
              <p>{digitando ? "digitando…" : "Online"}</p>
            </div>
            <button
              type="button"
              className={cx(p.botaoIcone, p.min)}
              onClick={ajuda.minimizar}
              aria-label="Minimizar a conversa (Esc)"
            >
              <Minus size={20} strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button type="button" className={cx(p.botaoIcone, p.fechar)} onClick={ajuda.fechar} aria-label="Fechar o chat">
              <X size={20} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
          <div className={p.rolo}>
            <div className={p.lista} role="log" aria-live="polite" aria-label="Conversa com a Nina">
              {assunto ? (
                <div className={s.assunto}>
                  <span className={s.assuntoIcone} aria-hidden="true">
                    <TriangleAlert size={18} strokeWidth={1.75} />
                  </span>
                  <p className={s.assuntoTexto}>
                    <span>Etapa {NOME_DA_ETAPA[assunto.etapa]} · o que eu vi</span>
                    <b>{assunto.titulo}</b>
                    {assunto.valor ? <code className={s.assuntoValor}>{assunto.valor}</code> : null}
                    {assunto.linha ? <span className={s.assuntoLinha}>{assunto.linha}</span> : null}
                  </p>
                </div>
              ) : (
                <div className={p.boas}>
                  <p className={p.olho}>Etapa {NOME_DA_ETAPA[ajuda.etapa]} · ajuda na configuração</p>
                  <h3 className={p.saudacao}>Oi. Em que posso te ajudar?</h3>
                  <p className={p.corpo2}>
                    {semResposta
                      ? textoDoErroAjuda(motivo === "teto" ? "teto" : "sem_ia")
                      : "Pergunte qualquer coisa da configuração, ou escolha uma das opções abaixo."}
                  </p>
                </div>
              )}
              {itens.map(({ m, novoTurno }) => (
                <div key={m.id} className={cx(p.msg, m.de === "eu" ? p.eu : p.ninaMsg, novoTurno && p.turno)}>
                  {m.de === "nina" && novoTurno ? (
                    <p className={p.autor}>
                      <NinaSimbolo decorativo tamanho={20} />
                      <span>Nina</span>
                    </p>
                  ) : null}
                  <p className={cx(p.texto, s.falaTexto)}>
                    <span className={p.sr}>{m.de === "eu" ? "Você: " : "Nina: "}</span>
                    {m.texto}
                  </p>
                  {m.guias?.length ? (
                    <div className={s.guias}>
                      {m.guias.map((g) => (
                        <Guia key={g} id={g} />
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
              {digitando ? (
                <div className={cx(p.msg, p.ninaMsg, (ultimoDe === null || ultimoDe === "eu") && p.turno)}>
                  <span className={p.pontos} aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className={p.sr}>A Nina está digitando</span>
                </div>
              ) : null}
            </div>
          </div>
          <div className={p.base}>
            {fonte === "lovable" ? <p className={s.fonte}>{LINHA_LOVABLE}</p> : null}
            {!digitando && !semResposta && sugestoes.length > 0 && mensagens.length === 0 ? (
              <div className={p.chips} role="group" aria-label="Sugestões">
                {sugestoes.map((sug) => (
                  <button key={sug} type="button" className={p.chip} onClick={() => ajuda.perguntar(sug)}>
                    {sug}
                  </button>
                ))}
              </div>
            ) : null}
            <form className={p.compositor} onSubmit={aoSubmeter} data-varias-linhas={rascunho.includes("\n") || undefined}>
              <label htmlFor={ID_CAMPO} className={p.sr}>
                Pergunte para a Nina. Enter envia; Shift e Enter quebram a linha.
              </label>
              <textarea
                id={ID_CAMPO}
                className={p.entrada}
                rows={1}
                maxLength={MAX_PERGUNTA_AJUDA}
                placeholder={semResposta ? "A Nina não responde por aqui agora" : "Pergunte para a Nina"}
                disabled={semResposta}
                value={rascunho}
                onChange={(ev) => setRascunho(ev.target.value)}
                onPaste={aoColar}
                onFocus={() => (campoFocado.current = true)}
                onBlur={(ev) => {
                  if (!ev.currentTarget.disabled) campoFocado.current = false;
                }}
                onKeyDown={(ev) => {
                  if (!ehEnviar(ev)) return;
                  ev.preventDefault();
                  enviar();
                }}
              />
              <button
                type="submit"
                className={p.enviar}
                disabled={digitando || semResposta || !rascunho.trim()}
                aria-label="Enviar a pergunta"
              >
                <ArrowUp size={20} strokeWidth={2} aria-hidden="true" />
              </button>
            </form>
          </div>
        </div>
      </section>
    </div>
  );
}
