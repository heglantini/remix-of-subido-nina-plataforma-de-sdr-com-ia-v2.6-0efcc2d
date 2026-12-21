import {
  ArrowLeft,
  ArrowRight,
  AudioLines,
  Check,
  CircleSlash,
  Clock,
  ListChecks,
  Minus,
  PhoneCall,
  PhoneIncoming,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Botao, cx } from "@/components/subido";
import type { Classes } from "@/components/subido/cx";
import onbEstilos from "@/features/onboarding/Onboarding.module.css";

import { focaveisDe } from "../../comum/focaveis";
import { devolverFoco, entrarNaPilha, noTopo, type CamadaModal } from "../../comum/pilhaModal";
import { NOME_PASSO, type IdPasso, type TipoLigacao } from "./logica";
import {
  acoesDoPasso,
  alvoAoFechar,
  BlocoPronto,
  BlocoVoz,
  BlocoWhatsApp,
  IconeTipo,
  mostraAvancar,
  opcoesDeTipo,
  progressoDe,
  rotuloAvancar,
  s as p,
  useAoLigar,
  useIr,
  type OpcaoTipo,
} from "./pecas";
import { CenaTelefone } from "./PassoTelefone";
import { PassoTeste } from "./PassoTeste";
import { ENTENDER, T, TEL, TIPO, textoDoPasso, tituloDoPasso } from "./textos";
import type { Assistente } from "./useAssistente";
import estilos from "./TelaCheia.module.css";

// O assistente em tela cheia, igual ao onboarding: por cima da área, com a mesma barra de passos
// numerados do onboarding (as classes são as dele), um passo por tela e o botão de seguir embaixo. O
// passo do telefone tem as telas dele (PassoTelefone.tsx), e o teste, o dele (PassoTeste.tsx). As
// gavetas de sempre ("Ativar linha", "Ver como liberar") abrem por cima.

const onb = onbEstilos as Classes<
  | "app"
  | "sr"
  | "nav"
  | "marca"
  | "nina"
  | "ninaSvg"
  | "nsDisco"
  | "nsPonto"
  | "ninaTxt"
  | "ninaEstado"
  | "passos"
  | "passosLista"
  | "passo"
  | "num"
  | "n"
  | "check"
  | "rotulo"
  | "acao"
  | "sair"
  | "sairTxt"
  | "palco"
>;

const s = estilos as Classes<
  | "cheia"
  | "cena"
  | "heroi"
  | "disco"
  | "titulo"
  | "apoio"
  | "conteudo"
  | "ladrilhos"
  | "ladrilho"
  | "caixa"
  | "ladIcone"
  | "ladCorpo"
  | "ladNome"
  | "ladOQue"
  | "ladPrecisa"
  | "pilula"
  | "ladMotivo"
  | "entender"
  | "entCartao"
  | "entCab"
  | "entLista"
  | "cartao"
  | "pe"
  | "aviso"
  | "estado"
  | "estadoNome"
  | "sair"
  | "sairTxt"
  | "puladoNum"
>;

const ID_TITULO = "la-a-titulo";

export function AssistenteTelaCheia({ a }: { a: Assistente }) {
  // o portal só existe no navegador
  const [montado, setMontado] = useState(false);
  useEffect(() => setMontado(true), []);
  if (!a.aberto || !montado) return null;
  return createPortal(
    // fora do [data-identidade] da página: o contêiner leva a identidade para herdar a fonte
    <div data-identidade="subido">
      <TelaCheia a={a} />
    </div>,
    document.body,
  );
}

function TelaCheia({ a }: { a: Assistente }) {
  const raiz = useRef<HTMLDivElement>(null);
  // o fechar do render mais novo, para quem ouve o documento
  const agora = useRef({ fechar: a.fechar });
  agora.current = { fechar: a.fechar };
  // um diálogo modal como a Gaveta: entra na pilha (trava a rolagem do fundo, e a gaveta que abrir por
  // cima passa a tratar o Esc e o Tab)
  const [camada] = useState<CamadaModal>(() => ({
    elementos: () => [raiz.current],
    focar: () => document.getElementById(ID_TITULO)?.focus({ preventScroll: true }),
  }));
  useEffect(() => entrarNaPilha(camada), [camada]);
  // quem abriu (o botão com o foco ao abrir), se ele ainda está na tela
  const [abridor] = useState<Element | null>(() =>
    typeof document !== "undefined" ? document.activeElement : null,
  );
  // ao sair, o foco volta para quem abriu (o convite, o "Continuar de onde parei", o "Acrescentar")
  // ou, no fim, para o primeiro cartão da área
  useEffect(
    () => () => {
      setTimeout(() => {
        const volta =
          abridor instanceof HTMLElement && abridor.isConnected && abridor !== document.body
            ? abridor
            : null;
        devolverFoco(volta ?? alvoAoFechar());
      }, 0);
    },
    [abridor],
  );

  // o foco não sai da tela por baixo dos panos, como na Gaveta (comum/Gaveta.tsx): o botão com o foco
  // que some numa resposta (o "Ativar agora" que vira o andamento, o "Parar" quando a ligação chega)
  // deixa o foco no body, e um controle de baixo pode pedir o foco para um cartão da área. Nos dois
  // casos o foco volta para a tela (o título do passo); com o foco no body, o Esc ainda fecha e o Tab
  // entra de novo. Com uma gaveta ou o vídeo por cima (outro modal da pilha), nada disso: o foco é
  // dele.
  useEffect(() => {
    const el = raiz.current;
    if (!el) return;
    let ultimo: Element | null = null;
    const dentro = (alvo: EventTarget | null): alvo is Node =>
      alvo instanceof Node && el.contains(alvo);
    const deOutroDialogo = (alvo: EventTarget | null) =>
      alvo instanceof Element &&
      !!alvo.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
    const aoFocar = (ev: FocusEvent) => {
      if (dentro(ev.target)) {
        ultimo = ev.target as Element;
        return;
      }
      // o foco foi para a página atrás da tela (um focar() de um cartão que está por baixo)
      if (!noTopo(camada) || deOutroDialogo(ev.target)) return;
      camada.focar();
    };
    // o elemento com o foco saiu da tela: o foco caiu no body
    const observador = new MutationObserver(() => {
      if (!noTopo(camada) || !ultimo || ultimo.isConnected) return;
      const ativo = document.activeElement;
      if (ativo && ativo !== document.body && ativo.isConnected) return;
      ultimo = null;
      camada.focar();
    });
    const tecla = (ev: globalThis.KeyboardEvent) => {
      if ((ev.key !== "Escape" && ev.key !== "Tab") || !noTopo(camada)) return;
      if (dentro(ev.target) || deOutroDialogo(ev.target)) return;
      ev.preventDefault();
      if (ev.key === "Escape") {
        agora.current.fechar();
        return;
      }
      const lista = focaveisDe(el);
      const destino = ev.shiftKey ? lista[lista.length - 1] : lista[0];
      if (destino) destino.focus();
      else camada.focar();
    };
    document.addEventListener("focusin", aoFocar);
    document.addEventListener("keydown", tecla);
    observador.observe(el, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("focusin", aoFocar);
      document.removeEventListener("keydown", tecla);
      observador.disconnect();
    };
  }, [camada]);

  // a cada passo, o foco vai para o título (o leitor de tela anuncia onde a pessoa está)
  useEffect(() => {
    raiz.current?.scrollTo({ top: 0 });
    document.getElementById(ID_TITULO)?.focus({ preventScroll: true });
  }, [a.passo]);

  // um tipo ligou: o foco volta do cartão (por baixo) para o "Continuar" do passo
  useAoLigar(a, () => {
    if (!noTopo(camada)) return;
    (document.getElementById("la-avancar") ?? document.getElementById(ID_TITULO))?.focus({
      preventScroll: true,
    });
  });

  const tecla = (ev: KeyboardEvent<HTMLDivElement>) => {
    if (!noTopo(camada)) return;
    if (ev.key === "Escape") {
      if (ev.defaultPrevented) return;
      ev.preventDefault();
      a.fechar();
      return;
    }
    if (ev.key !== "Tab") return;
    const el = ev.currentTarget;
    const lista = focaveisDe(el);
    if (!lista.length) return;
    const primeiro = lista[0]!;
    const ultimo = lista[lista.length - 1]!;
    const ativo = document.activeElement;
    if (ev.shiftKey && (ativo === primeiro || !el.contains(ativo))) {
      ev.preventDefault();
      ultimo.focus();
    } else if (!ev.shiftKey && (ativo === ultimo || !el.contains(ativo))) {
      ev.preventDefault();
      primeiro.focus();
    }
  };

  const { indice, total, rotulo } = progressoDe(a);
  const fim = a.passo === "pronto";

  return (
    <div
      ref={raiz}
      className={cx(onb.app, s.cheia)}
      role="dialog"
      aria-modal="true"
      aria-labelledby={ID_TITULO}
      data-la="tela"
      data-la-passo={a.passo}
      onKeyDown={tecla}
    >
      <header className={onb.nav}>
        <div className={onb.marca}>
          <span className={onb.nina}>
            <svg className={onb.ninaSvg} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
              <circle className={onb.nsDisco} cx="24" cy="24" r="24" />
              <path className={onb.nsPonto} d="M24 13a11 11 0 1 1 0 22H13V24a11 11 0 0 1 11-11z" />
            </svg>
            <span className={onb.ninaTxt}>
              <b>Ligações</b>
              {/* no celular a trilha fica só com os números: o nome do passo vem aqui, ao lado */}
              <span className={cx(onb.ninaEstado, s.estado)} data-la-a-onde="">
                {rotulo}
                {fim ? null : <span className={s.estadoNome}>{` · ${NOME_PASSO[a.passo]}`}</span>}
              </span>
            </span>
          </span>
        </div>
        <nav className={onb.passos} aria-label="Passos de configurar as ligações">
          <ol className={onb.passosLista}>
            {a.passos.map((id, i) => {
              // feito só o que foi feito de verdade: o passo pulado leva o traço, e não o check
              const r = a.resultados[i] ?? "depois";
              const situacao = r === "depois" ? "futuro" : r;
              const nome = NOME_PASSO[id];
              const texto = `Passo ${i + 1} de ${total}, ${nome}${
                situacao === "atual"
                  ? " (atual)"
                  : situacao === "feito"
                    ? " (feito)"
                    : situacao === "pulado"
                      ? " (ficou para depois)"
                      : ""
              }`;
              const miolo = (
                <>
                  <span className={onb.sr}>{texto}</span>
                  <span
                    className={cx(onb.num, situacao === "pulado" && s.puladoNum)}
                    aria-hidden="true"
                  >
                    {situacao === "pulado" ? (
                      <Minus size={12} strokeWidth={2.4} />
                    ) : (
                      <>
                        <span className={onb.n}>{`0${i + 1}`}</span>
                        <svg className={onb.check} viewBox="0 0 24 24">
                          <path d="M20 6 9 17l-5-5" />
                        </svg>
                      </>
                    )}
                  </span>
                  <span className={onb.rotulo} aria-hidden="true" data-texto={nome}>
                    {nome}
                  </span>
                </>
              );
              return (
                <li key={id} aria-current={situacao === "atual" ? "step" : undefined}>
                  {(situacao === "feito" || situacao === "pulado") && !fim ? (
                    <button
                      type="button"
                      className={onb.passo}
                      data-estado={situacao}
                      onClick={() => a.irPara(id)}
                    >
                      {miolo}
                    </button>
                  ) : (
                    <span className={onb.passo} data-estado={situacao}>
                      {miolo}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
        <div className={onb.acao}>
          {/* o texto fica à vista também no celular: o X sozinho não diz que o passo fica guardado */}
          <button
            type="button"
            className={cx(onb.sair, s.sair)}
            onClick={a.fechar}
            title={fim ? undefined : T.sairDica}
            data-la-sair=""
          >
            <X aria-hidden="true" />
            <span className={cx(onb.sairTxt, s.sairTxt)}>{fim ? T.fechar : T.sair}</span>
          </button>
        </div>
      </header>

      <main className={onb.palco}>
        <Cena key={a.passo} a={a} />
      </main>
    </div>
  );
}

/** O que fica acima do título de cada passo: o ícone do tipo, ou o disco do "pronto". */
function Heroi({ a }: { a: Assistente }) {
  if (a.passo === "whatsapp" || a.passo === "telefone")
    return (
      <div className={s.heroi}>
        <IconeTipo tipo={a.passo} tamanho="g" />
      </div>
    );
  if (a.passo === "voz" || a.passo === "testar")
    return (
      <div className={s.heroi}>
        <span className={p.tipoIcone} data-tamanho="g" aria-hidden="true">
          {a.passo === "voz" ? (
            <AudioLines size={28} strokeWidth={1.75} />
          ) : (
            <PhoneCall size={28} strokeWidth={1.75} />
          )}
        </span>
      </div>
    );
  // o check grande só quando alguém já fala com a Nina (no número de sempre, depois do desvio)
  if (a.passo === "pronto" && a.algoLigado && !faltaDesvio(a))
    return (
      <div className={s.heroi}>
        <span className={s.disco} aria-hidden="true">
          <Check size={44} strokeWidth={2.4} />
        </span>
      </div>
    );
  return null;
}

/**
 * No resumo: o que está ligado é só a linha que ainda não atende (falta apontar o número na Zadarma ou
 * o desvio do número de sempre). Ela existe, mas os clientes ainda não chegam na Nina.
 */
function faltaDesvio(a: Assistente): boolean {
  return a.passo === "pronto" && a.st.k === "ativo" && !!a.faltaTelefone && a.sw.k !== "ativo";
}

function Cena({ a }: { a: Assistente }) {
  const ir = useIr();
  if (a.passo === "telefone") return <CenaTelefone a={a} idTitulo={ID_TITULO} />;
  const largo = a.passo === "escolher" || a.passo === "entender";
  // "Pode ser um, pode ser os dois" só faz sentido com os dois tipos na tela
  const semApoio = a.passo === "escolher" && opcoesDeTipo(a, ir).length < 2;
  return (
    <div className={s.cena} data-largo={largo ? "" : undefined}>
      <Heroi a={a} />
      <h1 id={ID_TITULO} tabIndex={-1} className={s.titulo}>
        {faltaDesvio(a) ? TEL.prontoFalta.titulo : tituloDoPasso(a.passo, a.algoLigado)}
      </h1>
      {!semApoio && (
        <p className={s.apoio}>
          {faltaDesvio(a) && a.faltaTelefone
            ? TEL.prontoFalta.texto[a.faltaTelefone]
            : textoDoPasso(a.passo, a.algoLigado)}
        </p>
      )}
      <div className={s.conteudo}>
        <Conteudo a={a} />
      </div>
      <Rodape a={a} />
    </div>
  );
}

function Conteudo({ a }: { a: Assistente }): ReactNode {
  const passo: IdPasso = a.passo;
  if (passo === "escolher") return <Escolher a={a} />;
  if (passo === "entender") return <Entender a={a} />;
  if (passo === "voz")
    return (
      // até chegar a leitura de um tipo escolhido, a voz espera (não se sabe se o caminho segue)
      <div
        className={s.cartao}
        inert={a.esperandoTipo || undefined}
        aria-busy={a.esperandoTipo || undefined}
      >
        <BlocoVoz a={a} />
      </div>
    );
  if (passo === "whatsapp")
    return (
      <div className={s.cartao} data-centro="">
        <BlocoWhatsApp a={a} tamanho="grande" />
      </div>
    );
  if (passo === "testar") return <PassoTeste a={a} />;
  // o resumo aparece sempre: mesmo sem nada ligado, diz o que ficou para depois e o que não dá agora
  return (
    <div className={s.cartao} data-nu="">
      <BlocoPronto a={a} />
    </div>
  );
}

/* ---------- escolher: dois ladrilhos grandes ---------- */

function Escolher({ a }: { a: Assistente }) {
  const ir = useIr();
  const opcoes = opcoesDeTipo(a, ir);
  return (
    <div className={s.ladrilhos} data-um={opcoes.length === 1 ? "" : undefined}>
      {opcoes.map((o) => (
        <Ladrilho key={o.tipo} a={a} o={o} />
      ))}
    </div>
  );
}

function Ladrilho({ a, o }: { a: Assistente; o: OpcaoTipo }) {
  const t = TIPO[o.tipo];
  const icone = (
    <span className={s.ladIcone}>
      <IconeTipo tipo={o.tipo} tamanho="g" />
    </span>
  );
  if (o.estado === "livre")
    return (
      <label className={s.ladrilho} data-estado="livre" data-marcado={o.marcado ? "" : undefined}>
        <input
          type="checkbox"
          className={onb.sr}
          checked={o.marcado}
          onChange={(ev) => a.marcar(o.tipo, ev.target.checked)}
          data-la-opcao={o.tipo}
        />
        <span className={s.caixa} aria-hidden="true">
          <Check size={16} strokeWidth={2.8} />
        </span>
        {icone}
        <span className={s.ladCorpo}>
          <span className={s.ladNome}>{t.nome}</span>
          <span className={s.ladOQue}>{t.oQueE}</span>
          <span className={s.ladPrecisa}>{o.motivo ?? t.precisa}</span>
        </span>
      </label>
    );
  if (o.estado === "ligado")
    return (
      <div className={s.ladrilho} data-estado="ligado">
        {icone}
        <div className={s.ladCorpo}>
          <span className={s.ladNome}>{t.nome}</span>
          <span className={s.ladOQue}>{t.oQueE}</span>
          <span className={s.pilula} data-tom="ok">
            <Check size={14} strokeWidth={2.6} aria-hidden="true" />
            {T.escolher.jaLigado}
          </span>
        </div>
      </div>
    );
  return (
    <div className={s.ladrilho} data-estado="bloqueado">
      {icone}
      <div className={s.ladCorpo}>
        <span className={s.ladNome}>{t.nome}</span>
        <span className={s.pilula}>
          <CircleSlash size={14} strokeWidth={2.2} aria-hidden="true" />
          {T.escolher.indisponivel}
        </span>
        {o.motivo ? <span className={s.ladMotivo}>{o.motivo}</span> : null}
        {o.acao ? (
          <Botao id={o.acao.id} variante="contorno" tamanho="compacto" onClick={o.acao.aoClicar}>
            {o.acao.rotulo}
          </Botao>
        ) : null}
      </div>
    </div>
  );
}

/* ---------- entender: um cartão por tipo marcado ---------- */

function Entender({ a }: { a: Assistente }) {
  const tipos = (["whatsapp", "telefone"] as const).filter((t) => a.marcados[t]);
  return (
    <div className={s.entender} data-um={tipos.length === 1 ? "" : undefined}>
      {tipos.map((t) => (
        <CartaoEntender key={t} tipo={t} />
      ))}
    </div>
  );
}

function CartaoEntender({ tipo }: { tipo: TipoLigacao }) {
  const e = ENTENDER[tipo];
  return (
    <section className={s.entCartao} aria-labelledby={`la-a-ent-${tipo}`}>
      <header className={s.entCab}>
        <IconeTipo tipo={tipo} />
        <h2 id={`la-a-ent-${tipo}`}>{TIPO[tipo].nome}</h2>
      </header>
      <dl className={s.entLista}>
        <div>
          <PhoneIncoming size={18} strokeWidth={1.75} aria-hidden="true" />
          <dt>{T.entender.muda}</dt>
          <dd>{e.muda}</dd>
        </div>
        <div>
          <ListChecks size={18} strokeWidth={1.75} aria-hidden="true" />
          <dt>{T.entender.precisa}</dt>
          <dd>{e.precisa}</dd>
        </div>
        <div>
          <Clock size={18} strokeWidth={1.75} aria-hidden="true" />
          <dt>{T.entender.custo}</dt>
          <dd>{e.custo}</dd>
        </div>
      </dl>
    </section>
  );
}

/* ---------- o rodapé: voltar e seguir ---------- */

function Rodape({ a }: { a: Assistente }) {
  const ir = useIr();
  // o teste tem uma saída a mais: "Testar depois" (o resumo diz que o teste não foi feito)
  const extras = a.passo === "testar" ? acoesDoPasso(a, ir) : [];
  const primeiro = a.passos[0] === a.passo;
  const comVoltar = !primeiro && a.passo !== "pronto";
  const comAvancar = mostraAvancar(a);
  if (!comVoltar && !comAvancar) return null;
  const semEscolha = a.passo === "escolher" && !a.podeAvancar;
  return (
    <div className={s.pe}>
      {semEscolha ? (
        <p className={s.aviso} id="la-a-aviso" role="status">
          {T.escolher.nenhum}
        </p>
      ) : null}
      {comVoltar ? (
        <Botao
          variante="discreto"
          tamanho="grande"
          icone={<ArrowLeft size={18} strokeWidth={2} aria-hidden="true" />}
          onClick={a.voltar}
        >
          {T.voltar}
        </Botao>
      ) : null}
      {extras.map((x) => (
        <Botao key={x.id} id={x.id} variante={x.tom} tamanho="grande" onClick={x.aoClicar}>
          {x.rotulo}
        </Botao>
      ))}
      {comAvancar ? (
        <Botao
          id="la-avancar"
          tamanho="grande"
          disabled={!a.podeAvancar}
          aria-describedby={semEscolha ? "la-a-aviso" : undefined}
          iconeDepois={
            a.passo === "pronto" ? undefined : (
              <ArrowRight size={18} strokeWidth={2} aria-hidden="true" />
            )
          }
          onClick={a.avancar}
        >
          {rotuloAvancar(a)}
        </Botao>
      ) : null}
    </div>
  );
}
