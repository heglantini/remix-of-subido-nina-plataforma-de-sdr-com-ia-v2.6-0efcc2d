import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  CircleHelp,
  Clock,
  Copy,
  ExternalLink,
  Info,
  KeyRound,
  PhoneForwarded,
  PhoneIncoming,
  Play,
  Send,
  ShoppingBag,
  Smartphone,
  PhoneCall,
  SquarePen,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { Aviso, Botao, cx } from "@/components/subido";
import type { Classes } from "@/components/subido/cx";
import { JanelaClipe } from "@/components/nina/JanelaClipe";
import { clipeDe } from "@/features/onboarding/clipes";
import { Dobra } from "@/features/onboarding/lista";

import {
  PAGINA_ENTRADAS_CONFERIDAS,
  useLerEntradasDaLinha,
  useLerLinhaDeBase,
  type EntradaConferida,
  type PosicaoNaOrdem,
} from "../../dados/ligacoes";
import { useOuvirAvisos } from "../../dados/tempoReal";
import { CallerIdZadarma, DesvioZadarma } from "../Linha";
import { TEXTO_LINHA } from "../textos-telefone";
import { Andamento, BlocoTelefone, IconeTipo } from "./pecas";
import {
  PRAZO_CONFERENCIA_MS,
  avisoDaLinha,
  conferenciaVencida,
  finalDoNumero,
  instanteLocal,
  lerAteABase,
  ligacaoQueChegou,
  type InstanteLocal,
} from "./logica";
import { T, TEL } from "./textos";
import type { Assistente, Operadora } from "./useAssistente";
import estilosA from "./TelaCheia.module.css";
import estilos from "./PassoTelefone.module.css";

// O passo do telefone do assistente. Começa pelo que a pessoa quer: os clientes ligam no número de
// sempre (desviado para a Nina) ou num número novo. Os dois precisam do número da Nina na Zadarma:
// quem não tem conta vê os quatro passos, cada um com o vídeo; quem já tem (ou acabou de comprar o
// número) preenche a gaveta "Ativar linha" de sempre, com a Zadarma já escolhida. Ligada a linha, a
// pessoa aponta o número para a Nina na Zadarma e, no número de sempre, desvia as ligações do celular,
// com a conferência na tela. Do celular, ela só escolhe a operadora (o número do desvio muda com ela).
// A central telefônica própria (Twilio ou outra operadora com SIP) fica numa tela à parte, com o
// pedido pronto para quem cuida dela, e abre a mesma gaveta.
//
// No modo exemplo a conferência é simulada. Fora dele, ela lê do banco as ligações de entrada da
// linha (de poucos em poucos segundos e a cada aviso do tempo real) e marca a primeira que não estava
// no banco quando a tela orientou a pedir a ligação; no desvio, a pessoa confirma que foi a de teste.
// Antes de tudo, o número precisa ter confirmado o agente que atende (o mesmo estado do cartão da
// linha).

const a$ = estilosA as Classes<
  "cena" | "heroi" | "titulo" | "apoio" | "conteudo" | "cartao" | "pe"
>;
const sd = estilos as Classes<
  | "escolhas"
  | "escolha"
  | "escIcone"
  | "escNome"
  | "escTexto"
  | "escPe"
  | "escSeta"
  | "link"
  | "porque"
  | "porqueTexto"
  | "lista"
  | "item"
  | "itemNum"
  | "itemCorpo"
  | "itemNome"
  | "itemTexto"
  | "itemLink"
  | "video"
  | "videoCapa"
  | "videoPlay"
  | "videoFalta"
  | "espera"
  | "pronta"
  | "desvio"
  | "ninaNumero"
  | "ninaNumeroRotulo"
  | "ninaNumeroValor"
  | "ninaNumeroDica"
  | "operadoras"
  | "operadorasLinha"
  | "operadora"
  | "ajustes"
  | "conferirAcoes"
  | "dicas"
  | "pedido"
  | "pedidoTexto"
  | "quando"
  | "quandoOpcao"
  | "quandoNome"
  | "quandoTexto"
  | "colunas"
  | "codigo"
  | "codigoValor"
  | "notas"
  | "conferir"
  | "conferirCab"
  | "conferirEstado"
  | "pulso"
  | "meu"
  | "meuCab"
  | "meuSeta"
  | "meuCorpo"
  | "sr"
  | "atendeErro"
  | "zadarma"
>;
const s = sd;

const soDigitos = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

/**
 * A gaveta "Ativar linha" de sempre. Quem tem (ou acabou de comprar) o número na Zadarma a abre com a
 * Zadarma escolhida, mesmo que antes tenha passado pela central própria.
 */
function abrirGaveta(a: Assistente, zadarma = false) {
  const k = a.controleLinha;
  if (zadarma && k.rascunho.caminho !== "zadarma")
    k.setRascunho({ ...k.rascunho, caminho: "zadarma" });
  k.abrirGaveta();
}

async function copiar(a: Assistente, texto: string, ok: string, falhou: string) {
  try {
    await navigator.clipboard.writeText(texto);
    a.avisar(ok);
  } catch {
    a.avisar(falhou, "erro");
  }
}

/** A cena do passo do telefone, no lugar da cena comum da tela cheia. */
export function CenaTelefone({ a, idTitulo }: { a: Assistente; idTitulo: string }) {
  const { st, controleLinha, linha } = a;
  const ativando = controleLinha.acao === "ativar" || linha.estado?.situacao === "ativando";

  // a cada tela de dentro do passo, o foco vai para o título e a tela volta ao topo
  const etapa = a.etapaTelefone;
  const primeira = useRef(true);
  useEffect(() => {
    if (primeira.current) {
      primeira.current = false;
      return;
    }
    document.querySelector("[data-la='tela']")?.scrollTo({ top: 0 });
    document.getElementById(idTitulo)?.focus({ preventScroll: true });
  }, [etapa, idTitulo]);

  if (st.k === "ativo")
    return a.ondeAtende === "meu" ? (
      <Desvio a={a} idTitulo={idTitulo} />
    ) : (
      <Ligado a={a} idTitulo={idTitulo} />
    );
  // a ativação andando, a ativação pela metade, o que falta para a linha (a voz) e a linha que esta
  // conta não tem continuam no bloco de sempre
  if (ativando || st.k !== "livre" || linha.estado?.situacao !== "pronta")
    return (
      <Moldura
        a={a}
        idTitulo={idTitulo}
        titulo={T.telefone.titulo}
        heroi={<Heroi />}
        rodape={<Pe a={a} />}
      >
        <div className={a$.cartao} data-centro="">
          <BlocoTelefone a={a} tamanho="grande" />
        </div>
      </Moldura>
    );
  // as telas de depois dependem de onde os clientes vão ligar: sem a resposta, a pergunta vem antes
  if (!a.ondeAtende) return <Onde a={a} idTitulo={idTitulo} />;
  if (etapa === "conta") return <Conta a={a} idTitulo={idTitulo} />;
  if (etapa === "comprar") return <Comprar a={a} idTitulo={idTitulo} />;
  if (etapa === "central") return <Central a={a} idTitulo={idTitulo} />;
  return <Onde a={a} idTitulo={idTitulo} />;
}

function Heroi({ icone }: { icone?: ReactNode }) {
  return <div className={a$.heroi}>{icone ?? <IconeTipo tipo="telefone" tamanho="g" />}</div>;
}

/** O ícone grande do herói, no lugar do ícone do telefone. */
function IconeGrande({ children }: { children: ReactNode }) {
  return (
    <span className={s.escIcone} data-grande="" aria-hidden="true">
      {children}
    </span>
  );
}

function Moldura({
  a,
  idTitulo,
  titulo,
  texto,
  heroi,
  largo = false,
  rodape,
  children,
}: {
  a: Assistente;
  idTitulo: string;
  titulo: string;
  texto?: ReactNode;
  heroi?: ReactNode;
  largo?: boolean;
  rodape?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={a$.cena} data-largo={largo ? "" : undefined} data-la-d-etapa={a.etapaTelefone}>
      {heroi}
      <h1 id={idTitulo} tabIndex={-1} className={a$.titulo}>
        {titulo}
      </h1>
      {texto ? <p className={a$.apoio}>{texto}</p> : null}
      <div className={a$.conteudo}>{children}</div>
      {rodape}
    </div>
  );
}

/** O rodapé de uma tela do passo: voltar (à tela de antes, ou ao passo anterior) e as ações. */
function Pe({ a, voltar, children }: { a: Assistente; voltar?: () => void; children?: ReactNode }) {
  return (
    <div className={a$.pe}>
      <Botao
        variante="discreto"
        tamanho="grande"
        icone={<ArrowLeft size={18} strokeWidth={2} aria-hidden="true" />}
        onClick={voltar ?? a.voltar}
      >
        {T.voltar}
      </Botao>
      {children}
    </div>
  );
}

function FazerDepois({ a }: { a: Assistente }) {
  return (
    <Botao id="la-pular-telefone" variante="contorno" tamanho="grande" onClick={a.pular}>
      {T.telefone.pular}
    </Botao>
  );
}

function Escolha({
  id,
  icone,
  nome,
  texto,
  pe,
  seta,
  aoClicar,
}: {
  id: string;
  icone: ReactNode;
  nome: string;
  texto: string;
  pe: string;
  seta?: ReactNode;
  aoClicar: () => void;
}) {
  return (
    <button type="button" id={id} className={s.escolha} onClick={aoClicar}>
      <span className={s.escIcone} aria-hidden="true">
        {icone}
      </span>
      <span className={s.escNome}>{nome}</span>
      <span className={s.escTexto}>{texto}</span>
      <span className={s.escPe}>{pe}</span>
      <span className={s.escSeta} aria-hidden="true">
        {seta ?? <ArrowRight size={18} strokeWidth={2} />}
      </span>
    </button>
  );
}

/* ---------- 1. onde os clientes vão ligar ---------- */

function Onde({ a, idTitulo }: { a: Assistente; idTitulo: string }) {
  const [porque, setPorque] = useState(false);
  const idPorque = useId();
  const escolher = (o: "meu" | "novo") => {
    a.setOndeAtende(o);
    a.irEtapa("conta");
  };
  return (
    <Moldura
      a={a}
      idTitulo={idTitulo}
      titulo={TEL.onde.titulo}
      texto={TEL.onde.texto}
      heroi={<Heroi />}
      largo
      rodape={
        <Pe a={a} voltar={a.voltarEtapa}>
          <FazerDepois a={a} />
        </Pe>
      }
    >
      <div className={s.escolhas}>
        <Escolha
          id="la-d-meu"
          icone={<PhoneForwarded size={24} strokeWidth={1.75} />}
          nome={TEL.onde.meu}
          texto={TEL.onde.meuTexto}
          pe={TEL.onde.meuPe}
          aoClicar={() => escolher("meu")}
        />
        <Escolha
          id="la-d-novo"
          icone={<PhoneCall size={24} strokeWidth={1.75} />}
          nome={TEL.onde.novo}
          texto={TEL.onde.novoTexto}
          pe={TEL.onde.novoPe}
          aoClicar={() => escolher("novo")}
        />
      </div>
      <div className={s.porque} data-aberto={porque ? "" : undefined}>
        <button
          type="button"
          className={s.link}
          aria-expanded={porque}
          aria-controls={idPorque}
          onClick={() => setPorque((v) => !v)}
        >
          <CircleHelp size={16} strokeWidth={2} aria-hidden="true" />
          {TEL.onde.porque}
        </button>
        <Dobra aberta={porque}>
          <p id={idPorque} className={s.porqueTexto}>
            {TEL.onde.porqueTexto}
          </p>
        </Dobra>
      </div>
      <button
        type="button"
        id="la-d-central"
        className={s.link}
        onClick={() => {
          a.setOndeAtende("central");
          a.irEtapa("central");
        }}
      >
        <Building2 size={16} strokeWidth={2} aria-hidden="true" />
        {TEL.onde.central}
      </button>
    </Moldura>
  );
}

/* ---------- 2. a conta na Zadarma: já tem ou não ---------- */

function Conta({ a, idTitulo }: { a: Assistente; idTitulo: string }) {
  return (
    <Moldura
      a={a}
      idTitulo={idTitulo}
      titulo={TEL.conta.titulo}
      texto={a.ondeAtende === "meu" ? TEL.conta.textoMeu : TEL.conta.textoNovo}
      heroi={<Heroi />}
      largo
      rodape={
        <Pe a={a} voltar={a.voltarEtapa}>
          <FazerDepois a={a} />
        </Pe>
      }
    >
      <div className={s.escolhas}>
        {/* o id do "Ativar linha" do cartão: a gaveta devolve o foco para ele ao fechar */}
        <Escolha
          id="lg-linha-ativar"
          icone={<KeyRound size={24} strokeWidth={1.75} />}
          nome={TEL.conta.tenho}
          texto={TEL.conta.tenhoTexto}
          pe={TEL.conta.tenhoPe}
          aoClicar={() => abrirGaveta(a, true)}
        />
        <Escolha
          id="la-d-nao-tenho"
          icone={<ShoppingBag size={24} strokeWidth={1.75} />}
          nome={TEL.conta.naoTenho}
          texto={TEL.conta.naoTenhoTexto}
          pe={TEL.conta.naoTenhoPe}
          aoClicar={() => a.irEtapa("comprar")}
        />
      </div>
    </Moldura>
  );
}

/* ---------- 3. comprar o número na Zadarma, com os vídeos ---------- */

function Comprar({ a, idTitulo }: { a: Assistente; idTitulo: string }) {
  return (
    <Moldura
      a={a}
      idTitulo={idTitulo}
      titulo={TEL.comprar.titulo}
      texto={TEL.comprar.texto}
      rodape={
        <Pe a={a} voltar={a.voltarEtapa}>
          <Botao variante="contorno" tamanho="grande" onClick={a.fechar}>
            {T.sair}
          </Botao>
          <Botao
            id="lg-linha-ativar"
            tamanho="grande"
            iconeDepois={<ArrowRight size={18} strokeWidth={2} aria-hidden="true" />}
            onClick={() => abrirGaveta(a, true)}
          >
            {TEL.comprar.jaTenho}
          </Botao>
        </Pe>
      }
    >
      <ol className={s.lista}>
        {TEL.comprar.itens.map((it, i) => (
          <li key={it.clipe} className={s.item}>
            <span className={s.itemNum} aria-hidden="true">
              {i + 1}
            </span>
            <div className={s.itemCorpo}>
              <span className={s.itemNome}>{it.nome}</span>
              <span className={s.itemTexto}>{it.texto}</span>
              {i === 0 ? (
                <a
                  className={s.itemLink}
                  href={TEL.comprar.enderecoZadarma}
                  target="_blank"
                  rel="noreferrer"
                >
                  {TEL.comprar.abrir}
                  <ExternalLink size={14} strokeWidth={2} aria-hidden="true" />
                  <span className={s.sr}> (abre em outra aba)</span>
                </a>
              ) : null}
            </div>
            <Video clipe={it.clipe} titulo={it.video} />
          </li>
        ))}
      </ol>
      <p className={s.espera}>
        <Clock size={16} strokeWidth={2} aria-hidden="true" />
        <span>{TEL.comprar.espera}</span>
      </p>
    </Moldura>
  );
}

/**
 * A capa do vídeo de um passo: abre o clipe na janela de sempre (com os passos em texto). Enquanto o
 * clipe não está no catálogo (os da Zadarma estão sendo gravados), fica a capa vazia com o aviso.
 */
function Video({ clipe: id, titulo }: { clipe: string; titulo: string }) {
  const [aberto, setAberto] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  const clipe = clipeDe(id);
  if (!clipe)
    return (
      <span className={s.videoFalta} role="img" aria-label={`${titulo}: vídeo em gravação`}>
        <Play size={18} strokeWidth={2} aria-hidden="true" />
        <span aria-hidden="true">Vídeo em gravação</span>
      </span>
    );
  return (
    <>
      <button
        ref={botao}
        type="button"
        className={s.video}
        aria-haspopup="dialog"
        aria-label={`Ver o vídeo: ${titulo}`}
        onClick={() => setAberto(true)}
      >
        <img className={s.videoCapa} src={clipe.cartaz} alt="" />
        <span className={s.videoPlay} aria-hidden="true">
          <Play size={18} strokeWidth={2.2} />
        </span>
      </button>
      {aberto ? (
        <JanelaClipe
          clipe={clipe}
          titulo={titulo}
          passosEmTexto
          aoFechar={() => {
            setAberto(false);
            botao.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}

/* ---------- à parte: a central telefônica própria ---------- */

function Central({ a, idTitulo }: { a: Assistente; idTitulo: string }) {
  const empresa = a.controleLinha.rascunho.nomeEmpresa;
  const pedido = TEL.central.pedido(empresa);
  const [ver, setVer] = useState(false);
  const idPedido = useId();
  // o pedido aberto leva o foco (o leitor de tela lê o texto antes de copiar)
  const caixa = useRef<HTMLElement>(null);
  useEffect(() => {
    if (ver) caixa.current?.focus();
  }, [ver]);
  return (
    <Moldura
      a={a}
      idTitulo={idTitulo}
      titulo={TEL.central.titulo}
      texto={TEL.central.texto}
      heroi={
        <Heroi
          icone={
            <IconeGrande>
              <Building2 size={28} strokeWidth={1.75} />
            </IconeGrande>
          }
        />
      }
      largo
      rodape={<Pe a={a} voltar={a.voltarEtapa} />}
    >
      <div className={s.escolhas}>
        <Escolha
          id="la-d-mandar"
          icone={<Send size={24} strokeWidth={1.75} />}
          nome={TEL.central.mandar}
          texto={TEL.central.mandarTexto}
          pe={TEL.central.mandarPe}
          seta={<ChevronDown size={18} strokeWidth={2} />}
          aoClicar={() => setVer(true)}
        />
        {/* o id do "Ativar linha" do cartão: a gaveta devolve o foco para ele ao fechar */}
        <Escolha
          id="lg-linha-ativar"
          icone={<SquarePen size={24} strokeWidth={1.75} />}
          nome={TEL.central.eu}
          texto={TEL.central.euTexto}
          pe={TEL.central.euPe}
          aoClicar={() => abrirGaveta(a)}
        />
      </div>
      {ver ? (
        <section ref={caixa} tabIndex={-1} className={s.pedido} aria-labelledby={idPedido}>
          <h2 id={idPedido}>{TEL.central.pedidoTitulo}</h2>
          <p className={s.pedidoTexto}>{pedido}</p>
          <Botao
            id="la-d-copiar-pedido"
            variante="contorno"
            tamanho="compacto"
            icone={<Copy size={14} strokeWidth={2} aria-hidden="true" />}
            onClick={() => void copiar(a, pedido, TEL.central.copiado, TEL.central.naoCopiou)}
          >
            {TEL.central.copiarPedido}
          </Botao>
        </section>
      ) : null}
      <button type="button" className={s.link} onClick={a.voltarEtapa}>
        {TEL.central.naoSei}
      </button>
    </Moldura>
  );
}

/* ---------- ligado, com um número novo: o que a Nina arrumou ---------- */

/**
 * A tela que aparece quando a linha liga leva o foco para o título: sem isso, ele cai no Continuar, e
 * quem usa o teclado pula o desvio sem ver.
 */
function useFocoNoTitulo(idTitulo: string) {
  useEffect(() => {
    document.querySelector("[data-la='tela']")?.scrollTo({ top: 0 });
    document.getElementById(idTitulo)?.focus({ preventScroll: true });
  }, [idTitulo]);
}

function RodapeLigado({ a }: { a: Assistente }) {
  return (
    <div className={a$.pe}>
      <Botao
        variante="discreto"
        tamanho="grande"
        icone={<ArrowLeft size={18} strokeWidth={2} aria-hidden="true" />}
        onClick={a.voltar}
      >
        {T.voltar}
      </Botao>
      <Botao
        id="la-avancar"
        tamanho="grande"
        iconeDepois={<ArrowRight size={18} strokeWidth={2} aria-hidden="true" />}
        onClick={a.avancar}
      >
        {T.continuar}
      </Botao>
    </div>
  );
}

function Ligado({ a, idTitulo }: { a: Assistente; idTitulo: string }) {
  useFocoNoTitulo(idTitulo);
  const numero = a.st.k === "ativo" ? a.st.numero : null;
  const desvio = a.linha.estado?.linha?.desvioSip ?? null;
  // na Zadarma, a pessoa aponta o número para a Nina: o passo só acaba com a ligação conferida
  const manual = !!desvio;
  const faltaApontar = manual && a.apontadoAs === null;
  // a linha criada só atende depois de o número confirmar o agente
  const atende = a.atendeTelefone === "ok";
  return (
    <Moldura
      a={a}
      idTitulo={idTitulo}
      titulo={
        faltaApontar ? TEL.ligado.tituloManual : atende ? TEL.ligado.titulo : TEL.prontoFalta.titulo
      }
      texto={
        faltaApontar
          ? TEL.ligado.textoManual(numero)
          : atende
            ? TEL.ligado.texto(numero)
            : undefined
      }
      heroi={<Heroi />}
      rodape={manual || !atende ? <RodapeDesvio a={a} /> : <RodapeLigado a={a} />}
    >
      <AtendeNoNumero a={a} />
      {desvio && faltaApontar ? (
        // conferido, o endereço já cumpriu o papel (ele continua no cartão da linha, nas Ligações)
        <CartaoZadarma a={a} endereco={desvio} />
      ) : null}
      {manual ? <Conferir a={a} modo="apontar" numero={numero} /> : null}
      {/* na central própria o número já é o da empresa: não há o que desviar */}
      {a.ondeAtende === "central" ? null : <MeuNumero a={a} numero={numero} />}
    </Moldura>
  );
}

/**
 * O agente no número da linha ligada, enquanto ele não confirmou: o andamento, ou a falha que pede
 * "Tentar de novo" (a mesma ação do cartão da linha). Confirmado, nada.
 */
function AtendeNoNumero({ a }: { a: Assistente }) {
  const k = a.controleLinha;
  if (!a.atendeTelefone || a.atendeTelefone === "ok") return null;
  if (a.atendeTelefone === "aplicando")
    return (
      <div className={a$.cartao} data-la-atende="aplicando">
        <Andamento titulo={TEL.atende.aplicando} />
      </div>
    );
  return (
    <div className={cx(a$.cartao, s.atendeErro)} data-la-atende="erro">
      {k.erro ? (
        <Aviso tom="erro" compacto>
          {k.erro}
        </Aviso>
      ) : null}
      <p className={s.quandoTexto}>{TEXTO_LINHA.pendenciaAtende}</p>
      <div className={s.conferirAcoes}>
        <Botao
          id="la-atende-tentar"
          variante="contorno"
          carregando={k.acao === "tentar"}
          disabled={k.acao !== null}
          onClick={k.tentarDeNovo}
        >
          {TEXTO_LINHA.tentarDeNovo}
        </Botao>
      </div>
    </div>
  );
}

/**
 * O endereço para apontar o número na Zadarma (o de sempre), com o aviso no modo exemplo, e o
 * CallerID do ramal, que a Nina precisa para ligar para fora.
 */
function CartaoZadarma({ a, endereco }: { a: Assistente; endereco: string }) {
  return (
    <div className={cx(a$.cartao, s.zadarma)}>
      {a.demo ? (
        <p className={s.ninaNumeroDica} data-exemplo="">
          {TEL.ligado.exemplo}
        </p>
      ) : null}
      <DesvioZadarma endereco={endereco} aoAvisar={a.avisar} semCopiar={a.demo} />
      <CallerIdZadarma />
    </div>
  );
}

/** Quem escolheu um número novo: o desvio do número de sempre fica como extra, fechado. */
function MeuNumero({ a, numero }: { a: Assistente; numero: string | null }) {
  const [aberto, setAberto] = useState(false);
  const id = useId();
  return (
    <section className={s.meu} data-aberto={aberto ? "" : undefined}>
      <button
        type="button"
        className={s.meuCab}
        aria-expanded={aberto}
        aria-controls={id}
        onClick={() => setAberto((v) => !v)}
      >
        <Smartphone size={20} strokeWidth={1.75} aria-hidden="true" />
        <span>{TEL.meuNumero.titulo}</span>
        <ChevronDown className={s.meuSeta} size={18} strokeWidth={2} aria-hidden="true" />
      </button>
      <Dobra aberta={aberto}>
        <div className={s.meuCorpo} id={id}>
          <p>{TEL.meuNumero.texto}</p>
          <PassosDesvio a={a} numero={numero} />
        </div>
      </Dobra>
    </section>
  );
}

/* ---------- ligado, com o número de sempre: o desvio é o passo ---------- */

/**
 * O rodapé do desvio: o Continuar só aparece com a ligação conferida. Antes, a saída é "Terminar
 * depois", que deixa o passo do telefone para depois no caminho e no resumo.
 */
function RodapeDesvio({ a }: { a: Assistente }) {
  return (
    <div className={a$.pe}>
      <Botao
        variante="discreto"
        tamanho="grande"
        icone={<ArrowLeft size={18} strokeWidth={2} aria-hidden="true" />}
        onClick={a.voltar}
      >
        {T.voltar}
      </Botao>
      {a.telefonePronto ? (
        <Botao
          id="la-avancar"
          tamanho="grande"
          iconeDepois={<ArrowRight size={18} strokeWidth={2} aria-hidden="true" />}
          onClick={a.avancar}
        >
          {T.continuar}
        </Botao>
      ) : (
        <Botao id="la-d-depois" variante="contorno" tamanho="grande" onClick={a.pular}>
          {TEL.desvio.terminarDepois}
        </Botao>
      )}
    </div>
  );
}

function Desvio({ a, idTitulo }: { a: Assistente; idTitulo: string }) {
  useFocoNoTitulo(idTitulo);
  const numero = a.st.k === "ativo" ? a.st.numero : null;
  const desvioSip = a.linha.estado?.linha?.desvioSip ?? null;
  // na Zadarma, o número ainda precisa ser apontado para a Nina; com o desvio conferido, ele já
  // aponta (a ligação desviada passou por lá)
  const falta = !!desvioSip && a.desvio.conferidoAs === null;
  // a linha criada só atende depois de o número confirmar o agente: até lá, o estado dele no lugar
  // do "a Nina já atende"
  const atende = a.atendeTelefone === "ok";
  return (
    <Moldura
      a={a}
      idTitulo={idTitulo}
      titulo={TEL.desvio.titulo}
      texto={TEL.desvio.texto}
      heroi={
        <Heroi
          icone={
            <IconeGrande>
              <PhoneForwarded size={28} strokeWidth={1.75} />
            </IconeGrande>
          }
        />
      }
      rodape={<RodapeDesvio a={a} />}
    >
      <AtendeNoNumero a={a} />
      {atende || falta ? (
        <p className={s.pronta} data-falta={falta ? "" : undefined}>
          <span aria-hidden="true">
            {falta ? <Info size={14} strokeWidth={2.4} /> : <Check size={14} strokeWidth={2.6} />}
          </span>
          {falta ? TEL.desvio.prontaManual(numero) : TEL.desvio.pronta(numero)}
        </p>
      ) : null}
      {falta && desvioSip ? <CartaoZadarma a={a} endereco={desvioSip} /> : null}
      <div className={s.desvio}>
        <PassosDesvio a={a} numero={numero} />
      </div>
      <Conferir a={a} modo="desvio" numero={numero} />
    </Moldura>
  );
}

const OPERADORAS: readonly Operadora[] = ["tim", "vivo", "claro", "outra"];

/** O número da Nina em partes: o DDD e o número local (null fora do Brasil). */
function partesDoNumero(numero: string): { ddd: string; resto: string; local: string } | null {
  const d = soDigitos(numero);
  if (!d.startsWith("55") || d.length < 12) return null;
  const ddd = d.slice(2, 4);
  const resto = d.slice(4);
  return { ddd, resto, local: `${resto.slice(0, -4)}-${resto.slice(-4)}` };
}

type Alvo = {
  /** Só dígitos, para o código e a cópia (com XX na operadora "Outra" de outro DDD). */
  valor: string;
  /** Separado, para ler. */
  mostra: string;
  /** Falta o código da operadora (a pessoa troca o XX): sem botão de copiar. */
  incompleto: boolean;
};

/**
 * O número da Nina como a operadora pede no desvio (textos.ts, TEL.desvio): a TIM sempre com 0 + 41 +
 * DDD; as outras, sem nada no mesmo DDD e com o interurbano fora dele. null = falta responder o DDD.
 */
function alvoDoDesvio(numero: string, op: Operadora, mesmoDdd: boolean | null): Alvo | null {
  const p = partesDoNumero(numero);
  if (!p) {
    const d = soDigitos(numero);
    return { valor: d, mostra: numero, incompleto: false };
  }
  const { ddd, resto, local } = p;
  if (op === "tim")
    return { valor: `041${ddd}${resto}`, mostra: `0 41 ${ddd} ${local}`, incompleto: false };
  if (mesmoDdd === null) return null;
  if (mesmoDdd) return { valor: resto, mostra: local, incompleto: false };
  if (op === "claro")
    return { valor: `0${ddd}${resto}`, mostra: `0 ${ddd} ${local}`, incompleto: false };
  if (op === "vivo")
    return { valor: `015${ddd}${resto}`, mostra: `0 15 ${ddd} ${local}`, incompleto: false };
  return { valor: `0XX${ddd}${resto}`, mostra: `0 XX ${ddd} ${local}`, incompleto: true };
}

/** Uma pergunta de resposta curta, em pílulas (a operadora, o DDD). */
function Pilulas<V extends string>({
  legenda,
  opcoes,
  valor,
  aoEscolher,
}: {
  legenda: string;
  opcoes: readonly { v: V; rotulo: string }[];
  valor: V | null;
  aoEscolher: (v: V) => void;
}) {
  const nome = useId();
  return (
    <fieldset className={s.operadoras}>
      <legend>{legenda}</legend>
      <div className={s.operadorasLinha}>
        {opcoes.map((o) => (
          <label key={o.v} className={s.operadora}>
            <input
              type="radio"
              name={nome}
              value={o.v}
              checked={valor === o.v}
              onChange={() => aoEscolher(o.v)}
            />
            {o.rotulo}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * O desvio do celular: a operadora (e o DDD, fora da TIM), quando passar para a Nina e o código para
 * digitar no app Telefone, que serve em qualquer celular. O caminho pelos ajustes fica recolhido. As
 * escolhas ficam no assistente: mudar uma desfaz a conferência.
 */
function PassosDesvio({ a, numero }: { a: Assistente; numero: string | null }) {
  const { desvio } = a;
  const op = desvio.operadora;
  const [ajustes, setAjustes] = useState(false);
  const idAjustes = useId();
  const nomeQuando = useId();
  const partes = numero ? partesDoNumero(numero) : null;
  const alvo = numero && op ? alvoDoDesvio(numero, op, desvio.mesmoDdd) : null;
  const servico = desvio.quando === "sempre" ? "21" : "61";
  const codigo = alvo ? TEL.desvio.codigo(servico, alvo.valor) : null;
  const passos = TEL.desvio.passos[desvio.quando];
  // a operadora escolhida, sem a resposta do DDD: o que falta é essa resposta
  const faltaDdd = !!op && !alvo && !!partes;
  return (
    <>
      {a.demo ? (
        <p className={s.ninaNumeroDica} data-exemplo="">
          {TEL.desvio.exemplo}
        </p>
      ) : null}
      <Pilulas
        legenda={TEL.desvio.operadora}
        opcoes={OPERADORAS.map((o) => ({ v: o, rotulo: TEL.desvio.operadoras[o] }))}
        valor={op}
        aoEscolher={(o) => a.escolherDesvio({ operadora: o })}
      />
      {op === "tim" ? <p className={s.quandoTexto}>{TEL.desvio.soTimPos}</p> : null}
      {op && op !== "tim" && partes ? (
        <Pilulas
          legenda={TEL.desvio.ddd(partes.ddd)}
          opcoes={[
            { v: "sim", rotulo: TEL.desvio.sim },
            { v: "nao", rotulo: TEL.desvio.nao },
          ]}
          valor={desvio.mesmoDdd === null ? null : desvio.mesmoDdd ? "sim" : "nao"}
          aoEscolher={(v) => a.escolherDesvio({ mesmoDdd: v === "sim" })}
        />
      ) : null}
      {!alvo || !codigo ? (
        <p className={s.quandoTexto}>
          {faltaDdd && partes ? TEL.desvio.escolhaDdd(partes.ddd) : TEL.desvio.escolha}
        </p>
      ) : (
        <>
          <fieldset className={s.quando}>
            <legend>{TEL.desvio.quando}</legend>
            {(["sempre", "naoAtende"] as const).map((q) => (
              <label key={q} className={s.quandoOpcao}>
                <input
                  type="radio"
                  name={nomeQuando}
                  value={q}
                  checked={desvio.quando === q}
                  onChange={() => a.escolherDesvio({ quando: q })}
                />
                <span className={s.quandoNome}>{TEL.desvio[q]}</span>
                <span className={s.quandoTexto}>
                  {q === "sempre" ? TEL.desvio.sempreTexto : TEL.desvio.naoAtendeTexto}
                </span>
              </label>
            ))}
          </fieldset>
          <div className={s.codigo}>
            <span className={s.ninaNumeroRotulo}>
              {a.demo ? TEL.desvio.codigoTituloExemplo : TEL.desvio.codigoTitulo}
            </span>
            <code className={s.codigoValor}>{codigo}</code>
            {alvo.incompleto || a.demo ? null : (
              <Botao
                variante="contorno"
                tamanho="compacto"
                aria-label={TEL.desvio.copiarCodigo}
                icone={<Copy size={14} strokeWidth={2} aria-hidden="true" />}
                onClick={() =>
                  void copiar(a, codigo, TEL.desvio.codigoCopiado, TEL.desvio.naoCopiou)
                }
              >
                {TEL.desvio.copiar}
              </Botao>
            )}
            <p className={s.ninaNumeroDica}>
              {alvo.incompleto ? `${TEL.desvio.outraCodigo} ` : ""}
              {TEL.desvio.confirma}
            </p>
            <p className={s.ninaNumeroDica}>
              {desvio.quando === "naoAtende" ? `${TEL.desvio.ocupado} ${TEL.desvio.trocar} ` : ""}
              {TEL.desvio.desligar(servico)}
            </p>
            {op === "tim" ? null : (
              <p className={s.ninaNumeroDica}>
                {TEL.desvio.naoPublica(!op || op === "outra" ? null : TEL.desvio.operadoras[op])}
              </p>
            )}
          </div>
          <div className={s.porque} data-aberto={ajustes ? "" : undefined}>
            <button
              type="button"
              className={s.link}
              aria-expanded={ajustes}
              aria-controls={idAjustes}
              onClick={() => setAjustes((v) => !v)}
            >
              <Smartphone size={16} strokeWidth={2} aria-hidden="true" />
              {a.demo ? TEL.desvio.ajustesExemplo : TEL.desvio.ajustes}
            </button>
            <Dobra aberta={ajustes}>
              <div id={idAjustes} className={s.ajustes}>
                <div className={s.ninaNumero}>
                  <span className={s.ninaNumeroRotulo}>{TEL.desvio.numeroNina}</span>
                  <span className={s.ninaNumeroValor}>{alvo.mostra}</span>
                  {alvo.incompleto ? (
                    <span className={s.ninaNumeroDica}>{TEL.desvio.numeroOutra}</span>
                  ) : a.demo ? null : (
                    <Botao
                      variante="contorno"
                      tamanho="compacto"
                      aria-label={TEL.desvio.copiarNumero}
                      icone={<Copy size={14} strokeWidth={2} aria-hidden="true" />}
                      onClick={() =>
                        void copiar(a, alvo.valor, TEL.desvio.copiado, TEL.desvio.naoCopiou)
                      }
                    >
                      {TEL.desvio.copiar}
                    </Botao>
                  )}
                </div>
                <div className={s.colunas}>
                  {(["iphone", "android"] as const).map((so) => (
                    <div key={so}>
                      <h3>{TEL.desvio[so]}</h3>
                      {passos[so].length === 1 ? (
                        <p className={s.quandoTexto}>{passos[so][0]}</p>
                      ) : (
                        <ol>
                          {passos[so].map((p) => (
                            <li key={p}>{p}</li>
                          ))}
                        </ol>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </Dobra>
          </div>
        </>
      )}
      <ul className={s.notas}>
        {TEL.desvio.notas.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </>
  );
}

/**
 * A conferência: parada; olhando as ligações ("esperando"); olhando, já passado o aviso de um minuto
 * ("demorou", com as dicas abertas e o Parar); ou passada do prazo, sem olhar mais ("expirou").
 */
type Conferencia = "parada" | "esperando" | "demorou" | "expirou";

/** Quanto a conferência espera antes de dizer que não chegou (e abrir as dicas). */
const ESPERA_CONFERENCIA_MS = 60_000;
/** No modo exemplo: quando a ligação simulada "chega". */
const ESPERA_EXEMPLO_MS = 4200;
/** O final do número da ligação simulada do exemplo (no desvio, a pessoa confirma que foi a dela). */
const FINAL_EXEMPLO = "4321";

/**
 * A linha de base da orientação: lendo, lida (os ids das ligações que já estavam no banco e, com a
 * página cheia, a fronteira dela) ou com a leitura que falhou.
 */
type LinhaDeBase =
  | { k: "lendo" }
  | { k: "ok"; ids: ReadonlySet<string>; fronteira: PosicaoNaOrdem | null }
  | { k: "falhou" };

/**
 * De quanto em quanto tempo a conferência relê as ligações da linha enquanto espera: o tempo real
 * acelera, mas o aviso pode se perder.
 */
const RELEITURA_MS = 3000;

/**
 * A vigia de uma tentativa (um toque em Conferir, fora do exemplo): o que a conferência olha, o
 * token (único, para a resposta de outra tentativa nunca valer), o cancelamento da leitura no ar, se
 * há uma leitura no ar, se outra foi pedida durante ela, e a releitura.
 */
interface Vigia {
  token: string;
  linhaId: string;
  chave: string;
  base: ReadonlySet<string>;
  fronteira: PosicaoNaOrdem | null;
  antes: Set<string>;
  toque: InstanteLocal;
  ate: number;
  avisoEm: number;
  controle: AbortController;
  emVoo: boolean;
  pendente: boolean;
  releitura: ReturnType<typeof setInterval> | null;
}

/** Um token novo (sem o crypto.randomUUID, fora de https, um que também não se repete na página). */
let tokens = 0;
function novoToken(): string {
  tokens += 1;
  return globalThis.crypto?.randomUUID?.() ?? `vigia-${Date.now()}-${tokens}`;
}

/** A ligação que chegou no desvio, esperando a pessoa dizer se foi a de teste. */
interface Candidata {
  id: string;
  hora: string;
  final: string | null;
}

/** A hora no fuso de Brasília ("14:05"); sem uma data que preste, a de agora. */
function horaDe(quando: Date | string = new Date()): string {
  const d = typeof quando === "string" ? new Date(quando) : quando;
  return new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  }).format(Number.isNaN(d.getTime()) ? new Date() : d);
}

/** As escolhas que o código precisa: a operadora e, fora da TIM, o DDD (com número do Brasil). */
function desvioEscolhido(a: Assistente): boolean {
  const { operadora, mesmoDdd } = a.desvio;
  if (!operadora) return false;
  const numero = a.st.k === "ativo" ? a.st.numero : null;
  return operadora === "tim" || mesmoDdd !== null || !numero || !partesDoNumero(numero);
}

/** O que ainda falta escolher antes de conferir o desvio (null = nada). */
function antesDeConferir(a: Assistente, numero: string | null): string | null {
  if (desvioEscolhido(a)) return null;
  const partes = numero ? partesDoNumero(numero) : null;
  return a.desvio.operadora && partes
    ? TEL.desvio.conferir.antesDdd(partes.ddd)
    : TEL.desvio.conferir.antes;
}

/**
 * A conferência de que a ligação chega na Nina. No desvio, a pessoa pede para alguém ligar no número
 * de sempre; na linha da Zadarma ("apontar"), liga no número da Nina, depois de apontá-lo lá. A tela
 * avisa quando a Nina atender: no toque, a cada RELEITURA_MS e a cada aviso do tempo real que pode
 * trazer a ligação, ela lê do banco as ligações de entrada da linha (página a página, até a linha de
 * base: lerAteABase) e pega a primeira que não estava na linha de base (ligacaoQueChegou). Cada toque
 * é uma tentativa, com a sua vigia: uma leitura por vez (o aviso que chega durante uma leitura pede
 * outra logo depois dela, sem cancelar a que está no ar), cancelada quando a tentativa acaba (ao
 * parar, expirar, marcar, mudar a linha ou uma escolha, fechar o assistente ou tocar de novo); a
 * resposta só vale para a vigia de agora. A linha de base é de cada orientação (ao abrir, ao mudar
 * uma escolha ou a linha, ao Parar, ao expirar, ao marcar, no fim de cada conferência): as ligações
 * que já estavam no banco, lidas dele depois de a orientação estar na tela, na ordem e no limite do
 * Histórico. Com a página
 * cheia, a ligação que não passa da fronteira dela (a mais antiga da página, na ordem do banco) também
 * já estava lá. Até a linha de base chegar, o Conferir fica desligado (a resposta de uma orientação de
 * antes não vale). A ligação de teste que já entrou no Histórico antes do toque conta, se a tela a viu
 * pouco antes dele; a que já estava no banco na orientação, não; a que só existe no cache do Histórico
 * (já apagada, ou fora da página), também não. Nenhum relógio de outra máquina entra: a ligação começa
 * gravada no banco, e o que é novo se sabe pelo id. A prova é de registro novo que o banco mostra, não
 * da ordem da discagem: a ligação discada pouco antes da orientação e gravada depois da linha de base
 * conta, salvo quando a posição dela cai atrás de uma ligação da linha de base (a leitura para ali).
 * A aba escondida não refaz a linha de base: no celular, a pessoa sai para o discador, liga e volta,
 * e a ligação dela vale. No número apontado, a ligação que chega é a
 * prova. No desvio, ela só prova que a Nina atendeu uma ligação (a operadora não diz para qual número
 * ela foi discada): a tela mostra o final do número que ligou e pergunta se foi a de teste; o "Não"
 * volta a esperar, sem contar essa. Passado um minuto sem nada, diz que não chegou e abre as dicas, e
 * segue olhando até o prazo, que é do toque e não se renova (com o Parar à mão); o Sim e o Não depois
 * do prazo não valem. A conferência é da linha em que começou: outra linha no lugar a encerra, e o
 * resultado nunca vale para outra. O do desvio vale para as escolhas de quando foi feito (mudar a
 * operadora, o DDD ou o quando o desfaz). No modo exemplo a ligação é simulada e chega depois de
 * alguns segundos.
 */
function Conferir({
  a,
  modo,
  numero,
}: {
  a: Assistente;
  modo: "desvio" | "apontar";
  numero: string | null;
}) {
  const { demo } = a;
  const noDesvio = modo === "desvio";
  const hora = noDesvio ? a.desvio.conferidoAs : a.apontadoAs;
  const marcar = noDesvio ? a.conferirDesvio : a.conferirApontamento;
  // no desvio, sem a operadora (e o DDD) não há código: não há o que conferir ainda
  const antes = noDesvio ? antesDeConferir(a, numero) : null;
  // fora do exemplo, o que é ligação nova só se sabe com o Histórico lido (e com a linha ligada)
  const ligacoes = a.ligacoes;
  const linha = a.linhaConferida;
  const semBase = !demo && (!ligacoes || !linha);
  const textos = noDesvio
    ? {
        titulo: TEL.desvio.conferir.titulo,
        texto: demo ? TEL.desvio.conferir.textoExemplo : TEL.desvio.conferir.texto,
        esperando: demo ? TEL.desvio.conferir.esperandoExemplo : TEL.desvio.conferir.esperando,
        dicas: TEL.desvio.conferir.dicas,
      }
    : {
        titulo: TEL.apontar.titulo,
        texto: demo ? TEL.apontar.textoExemplo : TEL.apontar.texto(numero),
        esperando: demo ? TEL.desvio.conferir.esperandoExemplo : TEL.apontar.esperando,
        dicas: TEL.apontar.dicas,
      };
  const [c, setC] = useState<Conferencia>("parada");
  const [candidata, setCandidata] = useState<Candidata | null>(null);
  const [dicas, setDicas] = useState(false);
  const idDicas = useId();
  const aviso = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prazo = useRef<ReturnType<typeof setTimeout> | null>(null);
  const estado = useRef<HTMLDivElement>(null);
  const acoes = useRef<HTMLDivElement>(null);
  /**
   * A linha de base da orientação de agora (os ids das ligações que já estavam no banco): cada
   * orientação é uma geração, e só a resposta da geração de agora vale. Enquanto ela não chega, o
   * Conferir fica desligado; se falhar, ele diz que não deu, com o "Tentar de novo". O estado é o da
   * tela; o `baseAgora` é o que os handlers e o efeito leem (o mesmo, sem esperar o render).
   */
  const lerBase = useLerLinhaDeBase();
  const [base, setBaseNaTela] = useState<LinhaDeBase>({ k: "lendo" });
  const baseAgora = useRef<LinhaDeBase>(base);
  const setBase = (b: LinhaDeBase) => {
    baseAgora.current = b;
    setBaseNaTela(b);
  };
  const geracao = useRef(0);
  const [geracaoNaTela, setGeracaoNaTela] = useState(0);
  // dá para conferir: com as escolhas feitas, as ligações lidas e, fora do exemplo, a linha de base
  const pode = antes === null && !semBase && (demo || base.k === "ok");
  /**
   * A tela passou a orientar a pedir a ligação para esta linha e estas escolhas: uma geração nova,
   * com a linha de base lida de novo (depois do render que mostra a orientação).
   */
  const orientar = () => {
    if (demo) return;
    geracao.current += 1;
    setBase({ k: "lendo" });
    setGeracaoNaTela(geracao.current);
  };
  useEffect(() => {
    const n = geracaoNaTela;
    if (demo || n === 0 || n !== geracao.current) return;
    lerBase().then(
      (b) => {
        if (n === geracao.current)
          setBase({ k: "ok", ids: new Set(b.ids), fronteira: b.fronteira });
      },
      () => {
        if (n === geracao.current) setBase({ k: "falhou" });
      },
    );
  }, [geracaoNaTela]);
  /**
   * Quando a tela viu cada ligação pela primeira vez (no aparelho): a de teste que entrou no Histórico
   * antes do toque conta se a tela a viu pouco antes dele.
   */
  const vistas = useRef(new Map<string, InstanteLocal>());
  useEffect(() => {
    const agora = instanteLocal();
    for (const l of ligacoes ?? []) if (!vistas.current.has(l.id)) vistas.current.set(l.id, agora);
  }, [ligacoes]);
  /**
   * Fora do modo exemplo, a tentativa em curso (o toque em Conferir) e a vigia dela: o token, a linha
   * olhada (o id e a chave da ativação), a linha de base da orientação (com a fronteira), as ligações
   * que não contam (as das conferências encerradas e as que a pessoa disse que não eram o teste), o
   * toque, o fim do prazo (absoluto, do toque), a hora do aviso de que não chegou, o cancelamento da
   * leitura no ar e a releitura.
   */
  const vigia = useRef<Vigia | null>(null);
  const lerPagina = useLerEntradasDaLinha();
  /** As ligações das conferências encerradas (a recusada, a que ficou sem resposta, a que marcou). */
  const encerradas = useRef(new Set<string>());
  const candidataAgora = useRef(candidata);
  candidataAgora.current = candidata;
  const pararRelogios = () => {
    if (aviso.current) clearTimeout(aviso.current);
    if (prazo.current) clearTimeout(prazo.current);
    aviso.current = null;
    prazo.current = null;
  };
  const limpar = () => {
    pararRelogios();
    const v = vigia.current;
    vigia.current = null;
    if (!v) return;
    v.controle.abort();
    if (v.releitura) clearInterval(v.releitura);
  };
  /** A conferência acabou: as ligações dela não voltam na próxima (`fim` = a que marcou). */
  const encerrar = (fim?: string) => {
    for (const id of vigia.current?.antes ?? []) encerradas.current.add(id);
    if (candidataAgora.current) encerradas.current.add(candidataAgora.current.id);
    if (fim) encerradas.current.add(fim);
    limpar();
  };
  useEffect(() => limpar, []);
  /**
   * O botão com o foco vai sumir (o Parar, o Sim, o Não): o foco passa para o estado, que diz o que
   * aconteceu. Fora das ações, o foco fica onde está.
   */
  const focarEstadoSeSair = () => {
    const ativo = document.activeElement;
    if (ativo && acoes.current?.contains(ativo))
      requestAnimationFrame(() => estado.current?.focus({ preventScroll: true }));
  };
  // mudou uma escolha do desvio, ou a linha (outra no lugar, desligada): a espera que estava rodando
  // era de antes, e a tela orienta de novo
  const { operadora, mesmoDdd, quando } = a.desvio;
  const escolhas = noDesvio ? `${operadora}|${mesmoDdd}|${quando}` : "";
  const chaveLinha = linha?.chave ?? null;
  useEffect(() => {
    focarEstadoSeSair();
    encerrar();
    setCandidata(null);
    setC("parada");
    orientar();
  }, [escolhas, chaveLinha]);

  /** Passou do prazo: a conferência para, sem a ligação que estava para confirmar. */
  const expirar = () => {
    focarEstadoSeSair();
    encerrar();
    setCandidata(null);
    setC("expirou");
    setDicas(true);
    orientar();
  };
  /** O aviso de um minuto (se ainda não passou) e o fim do prazo, que não muda até a conferência acabar. */
  const armarAviso = (v: { avisoEm: number }) => {
    if (aviso.current) clearTimeout(aviso.current);
    aviso.current = null;
    const falta = v.avisoEm - Date.now();
    if (falta <= 0) return;
    aviso.current = setTimeout(() => {
      aviso.current = null;
      setC("demorou");
      setDicas(true);
    }, falta);
  };
  const armarPrazo = (v: { ate: number }) => {
    if (prazo.current) clearTimeout(prazo.current);
    prazo.current = setTimeout(expirar, Math.max(0, v.ate - Date.now()));
  };

  /**
   * O foco do Parar e do "Tentar de novo" (o botão que sai): a intenção de devolvê-lo é da geração que
   * eles começaram. Com a linha de base dela lida, ele vai para o Conferir; com a leitura que falhou,
   * para o "Tentar de novo". Nos dois, só se a pessoa não o levou para outro lugar (ele está no corpo
   * da página, nas ações da conferência ou no estado, onde o "Tentar de novo" o deixa esperando),
   * conferido de novo no quadro em que vai.
   */
  const botaoConferir = useRef<HTMLButtonElement>(null);
  const botaoLerDeNovo = useRef<HTMLButtonElement>(null);
  const focoNaGeracao = useRef<number | null>(null);
  const focoAqui = () => {
    const ativo = document.activeElement;
    return (
      !ativo ||
      ativo === document.body ||
      ativo === estado.current ||
      !!acoes.current?.contains(ativo)
    );
  };
  useEffect(() => {
    const n = focoNaGeracao.current;
    if (n === null || n !== geracao.current || base.k === "lendo") return;
    focoNaGeracao.current = null;
    const alvo = base.k === "ok" ? botaoConferir : botaoLerDeNovo;
    requestAnimationFrame(() => {
      if (n === geracao.current && focoAqui()) alvo.current?.focus();
    });
  }, [base]);

  /**
   * Pede uma leitura à vigia: com outra no ar (ou a pergunta do desvio na tela), fica pendente e sai
   * logo depois dela. A resposta só vale com a tentativa ainda de pé (o token de agora).
   */
  const pedirLeitura = (v: Vigia) => {
    if (vigia.current?.token !== v.token) return;
    // o relógio da aba pode ter parado (a aba suspensa): o prazo vale pela hora, não pelo relógio
    if (conferenciaVencida(v, Date.now())) {
      expirar();
      return;
    }
    if (v.emVoo || candidataAgora.current) {
      v.pendente = true;
      return;
    }
    v.emVoo = true;
    v.pendente = false;
    const token = v.token;
    lerAteABase(
      (cursor) => lerPagina(v.linhaId, cursor, v.controle.signal),
      v,
      PAGINA_ENTRADAS_CONFERIDAS,
    )
      .then(
        (novas) => {
          if (vigia.current?.token === token) atual.current.aoLer(v, novas);
        },
        // a leitura que falhou: a próxima (a releitura ou um aviso) tenta de novo
        () => {},
      )
      .finally(() => {
        v.emVoo = false;
        if (v.pendente) atual.current.pedirLeitura(v);
      });
  };
  /** A leitura voltou: a primeira ligação nova da linha (pelas regras de ligacaoQueChegou), se houver. */
  const aoLer = (v: Vigia, novas: readonly EntradaConferida[]) => {
    if (vigia.current?.token !== v.token || candidataAgora.current) return;
    if (conferenciaVencida(v, Date.now())) {
      expirar();
      return;
    }
    const agora = instanteLocal();
    for (const l of novas) if (!vistas.current.has(l.id)) vistas.current.set(l.id, agora);
    const tentativa = {
      linhaId: v.linhaId,
      base: v.base,
      fronteira: v.fronteira,
      antes: v.antes,
      vistas: vistas.current,
      toque: v.toque,
    };
    const chegou = ligacaoQueChegou(novas, tentativa);
    if (!chegou) return;
    focarEstadoSeSair();
    if (noDesvio) {
      // a ligação pode ser uma qualquer, direto no número da Nina: a pessoa confirma, dentro do prazo
      if (aviso.current) clearTimeout(aviso.current);
      aviso.current = null;
      const x = {
        id: chegou.id,
        hora: horaDe(chegou.iniciadaEm),
        final: finalDoNumero(chegou.numeroExterno),
      };
      candidataAgora.current = x;
      setCandidata(x);
      return;
    }
    encerrar(chegou.id);
    marcar(horaDe(chegou.iniciadaEm), v.chave);
    setC("parada");
    orientar();
  };
  /** O que a releitura, o aviso e a leitura que volta chamam: o desta renderização. */
  const atual = useRef({ pedirLeitura, aoLer });
  atual.current = { pedirLeitura, aoLer };
  // o aviso do tempo real que pode trazer a ligação de teste lê na hora (a releitura cobre o perdido)
  useOuvirAvisos((x) => {
    const v = vigia.current;
    if (!demo && v && avisoDaLinha(x, v.linhaId)) atual.current.pedirLeitura(v);
  });

  const conferir = () => {
    if (!pode) return;
    // fora do exemplo, só com a linha de base desta orientação (a ref, não a tela), as ligações e a
    // linha: antes de mudar qualquer estado
    const b = baseAgora.current;
    if (!demo && (!ligacoes || !linha || b.k !== "ok")) return;
    limpar();
    setCandidata(null);
    marcar(null);
    setDicas(false);
    setC("esperando");
    // o resultado leva o foco (o botão que a pessoa tocou some)
    requestAnimationFrame(() => estado.current?.focus());
    if (demo) {
      aviso.current = setTimeout(() => {
        aviso.current = null;
        focarEstadoSeSair();
        if (noDesvio) setCandidata({ id: "exemplo", hora: horaDe(), final: FINAL_EXEMPLO });
        else {
          marcar(horaDe(), linha?.chave);
          setC("parada");
        }
      }, ESPERA_EXEMPLO_MS);
      return;
    }
    if (!linha || b.k !== "ok") return;
    const toque = instanteLocal();
    const v: Vigia = {
      token: novoToken(),
      linhaId: linha.id,
      chave: linha.chave,
      base: b.ids,
      fronteira: b.fronteira,
      antes: new Set(encerradas.current),
      toque,
      ate: toque.data + PRAZO_CONFERENCIA_MS,
      avisoEm: toque.data + ESPERA_CONFERENCIA_MS,
      controle: new AbortController(),
      emVoo: false,
      pendente: false,
      releitura: null,
    };
    vigia.current = v;
    armarAviso(v);
    armarPrazo(v);
    // a leitura do toque, e a releitura enquanto espera (até o fim da tentativa)
    v.releitura = setInterval(() => atual.current.pedirLeitura(v), RELEITURA_MS);
    pedirLeitura(v);
  };
  const parar = () => {
    encerrar();
    setCandidata(null);
    setC("parada");
    orientar();
    if (demo) requestAnimationFrame(() => botaoConferir.current?.focus());
    else focoNaGeracao.current = geracao.current;
  };
  /** Foi a de teste: o desvio está conferido, com a hora em que ela chegou (dentro do prazo). */
  const sim = () => {
    const x = candidata;
    if (!x) return;
    const v = vigia.current;
    if (!demo && (!v || conferenciaVencida(v, Date.now()))) {
      expirar();
      return;
    }
    focarEstadoSeSair();
    const chave = demo ? linha?.chave : v?.chave;
    encerrar(x.id);
    setCandidata(null);
    setC("parada");
    orientar();
    marcar(x.hora, chave);
  };
  /**
   * Não foi: essa não conta, e a espera continua até o mesmo prazo (o Não não o renova). No exemplo,
   * para.
   */
  const nao = () => {
    const x = candidata;
    if (!x) return;
    const v = vigia.current;
    if (demo || !v) {
      focarEstadoSeSair();
      setCandidata(null);
      encerrar();
      setC("parada");
      orientar();
      return;
    }
    if (conferenciaVencida(v, Date.now())) {
      expirar();
      return;
    }
    focarEstadoSeSair();
    candidataAgora.current = null;
    setCandidata(null);
    v.antes = new Set([...v.antes, x.id]);
    const passouOAviso = Date.now() >= v.avisoEm;
    setC(passouOAviso ? "demorou" : "esperando");
    setDicas(passouOAviso);
    armarAviso(v);
    // a espera continua: lê de novo, sem essa
    pedirLeitura(v);
  };
  const vigiando = c === "esperando" || c === "demorou";
  const botao = demo ? TEL.desvio.conferir.botaoExemplo : TEL.desvio.conferir.botao;
  // o que falta antes de conferir: as escolhas do desvio, a primeira leitura das ligações ou a linha
  // de base (sem ela, não dá para saber o que é ligação nova)
  const semLinhaDeBase = !demo && ligacoes !== undefined && !!linha && base.k !== "ok";
  const falhou = ligacoes === undefined ? a.historicoFalhou : base.k === "falhou";
  // as dicas ficam enquanto a linha de base é relida (sem piscar a cada orientação); some com a
  // leitura que falhou, como com a do Histórico
  const dicasNaTela = antes === null && !semBase && (demo || base.k !== "falhou");
  const falta =
    antes ??
    ((semBase && ligacoes === undefined) || semLinhaDeBase
      ? falhou
        ? TEL.desvio.conferir.semLeitura
        : TEL.desvio.conferir.lendo
      : null);
  return (
    <section
      className={s.conferir}
      aria-labelledby="la-d-conferir"
      data-estado={hora ? "chegou" : candidata ? "confirmar" : c}
    >
      <div className={s.conferirCab}>
        <PhoneIncoming size={20} strokeWidth={1.75} aria-hidden="true" />
        <div>
          <h2 id="la-d-conferir">{textos.titulo}</h2>
          <p>{textos.texto}</p>
        </div>
      </div>
      <div className={s.conferirEstado} role="status" tabIndex={-1} ref={estado}>
        {hora ? (
          <p data-ok="">
            <span aria-hidden="true">
              <Check size={14} strokeWidth={2.6} />
            </span>
            {TEL.desvio.conferir.chegou(hora)}
          </p>
        ) : candidata ? (
          <p data-pergunta="">{TEL.desvio.conferir.pergunta(candidata.final, candidata.hora)}</p>
        ) : vigiando ? (
          <p>
            <span className={s.pulso} aria-hidden="true" />
            {c === "demorou" ? TEL.desvio.conferir.demorou : textos.esperando}
          </p>
        ) : c === "expirou" ? (
          <p>{TEL.desvio.conferir.demorou}</p>
        ) : null}
      </div>
      <div className={s.conferirAcoes} ref={acoes}>
        {candidata && !hora ? (
          <>
            <Botao id="la-d-conferir-sim" variante="contorno" onClick={sim}>
              {TEL.desvio.conferir.sim}
            </Botao>
            <Botao id="la-d-conferir-nao" variante="discreto" onClick={nao}>
              {TEL.desvio.conferir.nao}
            </Botao>
          </>
        ) : vigiando && !hora ? (
          <Botao variante="discreto" onClick={parar}>
            {TEL.desvio.conferir.parar}
          </Botao>
        ) : (
          <>
            <Botao
              id="la-d-conferir-botao"
              ref={botaoConferir}
              variante={hora ? "discreto" : "contorno"}
              disabled={!pode}
              aria-describedby={falta === null ? undefined : "la-d-conferir-antes"}
              onClick={conferir}
            >
              {hora || c === "expirou" ? TEL.desvio.conferir.deNovo : botao}
            </Botao>
            {falta !== null && antes === null && falhou ? (
              <Botao
                variante="discreto"
                ref={botaoLerDeNovo}
                onClick={() => {
                  if (ligacoes === undefined) a.lerHistoricoDeNovo();
                  // a linha de base que falhou: uma orientação nova, lida de novo (o foco vai junto)
                  if (baseAgora.current.k === "falhou") {
                    const levar = focoAqui();
                    // o botão sai da tela durante a leitura: o foco espera no estado (sem cair no
                    // título do passo)
                    if (levar) estado.current?.focus({ preventScroll: true });
                    orientar();
                    if (levar) focoNaGeracao.current = geracao.current;
                  }
                }}
              >
                {TEL.desvio.conferir.lerDeNovo}
              </Botao>
            ) : null}
          </>
        )}
      </div>
      {falta === null ? null : (
        <p id="la-d-conferir-antes" className={s.quandoTexto}>
          {falta}
        </p>
      )}
      {hora || candidata || !dicasNaTela ? null : (
        <div className={s.porque} data-aberto={dicas ? "" : undefined}>
          <button
            type="button"
            className={s.link}
            aria-expanded={dicas}
            aria-controls={idDicas}
            onClick={() => setDicas((v) => !v)}
          >
            <CircleHelp size={16} strokeWidth={2} aria-hidden="true" />
            {TEL.desvio.conferir.naoChegou}
          </button>
          <Dobra aberta={dicas}>
            <ul id={idDicas} className={s.dicas}>
              {textos.dicas.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </Dobra>
        </div>
      )}
    </section>
  );
}
