import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

import { Botao, cx } from "@/components/subido";
import { s as lista } from "@/features/onboarding/lista";

import { c } from "../../configuracao/estilos";
import { DialogoZernio, GavetaVerificacao } from "../Ativacao";
import { tf } from "../estilosTelefone";
import { GavetaLinha } from "../Linha";
import { faseDoCartao, itensDoCartao } from "../verificacao";
import type { TipoLigacao } from "./logica";
import { IconeTipo, s } from "./pecas";
import { T, TEL } from "./textos";
import type { Assistente } from "./useAssistente";
import { AssistenteTelaCheia } from "./TelaCheia";
import { GuiaParado } from "./GuiaParado";

// O assistente "Configurar ligações" no topo da área Ligações. Sem nada ligado, um convite fica no
// lugar dos dois cartões; com um tipo ligado, o cartão dele fica como é e o do outro vira "Acrescentar".
// O assistente abre em tela cheia. O que não é o caminho feliz (a ativação que parou no meio, um erro,
// uma pendência, as funções velhas do servidor com a linha gravada) continua no cartão de sempre. Quem
// fecha no meio do caminho ("Continuar depois") acha no topo o guia parado, que diz onde parou e é por
// onde se continua. A linha ligada que ainda não atende os clientes tem a faixa dela.

interface PropsTopo {
  a: Assistente;
  /** O topo do WhatsApp de sempre (o cartão, o resumo das ativas ou as pendências). */
  topoWhats: ReactNode;
  /** O cartão da linha de telefone de sempre; null sem a linha nesta conta. */
  cartaoLinha: ReactNode;
}

/** O que mostrar de cada tipo no topo. */
type Modo = "ligado" | "limpo" | "cartao" | "fora";

function modoWhats(a: Assistente): Modo {
  if (a.sw.k === "ativo") return "ligado";
  if (a.aberto) return "limpo";
  if (a.sw.k === "lendo" || a.sw.k === "pendente") return "cartao";
  return a.controle.acao === null && !a.controle.erro ? "limpo" : "cartao";
}

function modoTelefone(a: Assistente): Modo {
  // as funções do servidor de antes da telefonia: o assistente não oferece ligar, mas o cartão de
  // sempre fica, com o aviso e, com a linha gravada, o Desativar de emergência
  if (a.linha.funcoes) return "cartao";
  if (a.st.k === "fora") return "fora";
  if (a.st.k === "ativo") return "ligado";
  if (a.aberto) return "limpo";
  if (a.st.k !== "livre") return "cartao";
  const k = a.controleLinha;
  const e = a.linha.estado;
  // o cartão de sempre tem recado para dar (um erro, as sobras de uma linha que saiu, o aviso da Twilio)
  const comRecado =
    !!k.acao ||
    !!k.erro ||
    !!k.razao ||
    k.sobrasDoFim.length > 0 ||
    !!e?.sobras?.length ||
    !!e?.avisoTwilio;
  return comRecado || a.linha.semResposta ? "cartao" : "limpo";
}

export function TopoComAssistente({ a, topoWhats, cartaoLinha }: PropsTopo) {
  const mw = modoWhats(a);
  const mt = modoTelefone(a);
  const lendo = a.sw.k === "lendo" || a.st.k === "lendo";
  const nadaLigado = mw === "limpo" && (mt === "limpo" || mt === "fora");
  // fechado no meio do caminho, o guia parado diz onde parou e é por ele que se continua (no lugar do
  // convite e do "Acrescentar")
  const guiaParado = !a.aberto && a.emAndamento && !lendo;
  // fora do caminho: a linha ligada que ainda não atende (falta apontar na Zadarma, o desvio, o agente
  // que falhou no número) tem a faixa dela, que abre o caminho com o telefone marcado. O agente ainda
  // sendo aplicado não tem o que fazer: o cartão da linha já diz "aplicando no número"
  const comFaltaTelefone =
    !a.aberto &&
    !a.emAndamento &&
    !lendo &&
    !!a.faltaTelefone &&
    !(a.faltaTelefone === "atende" && a.atendeTelefone === "aplicando");

  // as gavetas de sempre, quando o cartão que as desenha não está na tela
  const gavetaLinha =
    mt === "limpo" ? <GavetaLinha controle={a.controleLinha} aoAvisar={a.avisar} /> : null;
  const estado = a.controle.estado;
  const antes = !!estado && (estado.situacao === "pronta" || estado.situacao === "indisponivel");
  const gavetaVerificacao =
    mw === "limpo" && a.detalhes && estado && antes ? (
      <GavetaVerificacao
        controle={a.controle}
        fase={faseDoCartao(estado)}
        itens={itensDoCartao(estado)}
        simulador={null}
      />
    ) : null;

  let fundo: ReactNode;
  if (lendo && !a.aberto)
    // o cartão das funções velhas não espera a leitura do outro tipo: a saída de emergência fica à mão
    fundo =
      mt === "cartao" && a.linha.funcoes ? (
        <div className={tf.tfTopo} data-lg-topos="">
          <div className={s.espera} aria-busy="true" />
          {cartaoLinha}
        </div>
      ) : (
        <div className={s.espera} aria-busy="true" />
      );
  else if (nadaLigado) fundo = guiaParado ? null : <Convite a={a} />;
  else {
    // um tipo ligado (ou com recado): os cartões de sempre, e "Acrescentar" no lugar do que falta
    const whats =
      mw === "limpo" ? guiaParado ? null : <CartaoAcrescentar a={a} tipo="whatsapp" /> : topoWhats;
    const tel =
      mt === "fora" ? null : mt === "limpo" ? (
        guiaParado ? null : (
          <CartaoAcrescentar a={a} tipo="telefone" />
        )
      ) : (
        cartaoLinha
      );
    fundo =
      whats && tel ? (
        <div className={tf.tfTopo} data-lg-topos="">
          {whats}
          {tel}
        </div>
      ) : (
        (whats ?? tel)
      );
  }

  return (
    <>
      {guiaParado ? <GuiaParado a={a} /> : null}
      {comFaltaTelefone ? <FaltaNoTelefone a={a} /> : null}
      {fundo}
      <AssistenteTelaCheia a={a} />
      {/* o Ativar do assistente, sem o cartão na tela: a confirmação da Zernio (Z5) */}
      {mw === "limpo" ? <DialogoZernio controle={a.controle} /> : null}
      {gavetaLinha}
      {gavetaVerificacao}
    </>
  );
}

/* ---------- o convite ---------- */

/**
 * O convite no lugar dos dois cartões: os dois tipos lado a lado e o botão que abre o caminho. Sem o
 * telefone nesta conta, o convite fala só do WhatsApp.
 */
export function Convite({ a }: { a: Assistente }) {
  const comTelefone = a.st.k !== "fora";
  return (
    <section
      className={s.convite}
      aria-labelledby="la-convite-titulo"
      data-la-convite=""
      data-so-whatsapp={comTelefone ? undefined : ""}
    >
      <div className={s.conviteArte}>
        <span className={s.conviteDupla} aria-hidden="true">
          <IconeTipo tipo="whatsapp" tamanho="g" />
          {comTelefone ? <IconeTipo tipo="telefone" tamanho="g" /> : null}
        </span>
      </div>
      <div className={s.conviteTexto}>
        <h2 id="la-convite-titulo" tabIndex={-1}>
          {T.convite.titulo}
        </h2>
        <p>{comTelefone ? T.convite.texto : T.convite.textoSoWhatsApp}</p>
      </div>
      <div className={s.conviteAcoes}>
        <Botao
          id="la-abrir"
          tamanho="grande"
          iconeDepois={<ArrowRight size={18} strokeWidth={2} aria-hidden="true" />}
          onClick={a.abrir}
        >
          {a.emAndamento ? T.convite.continuar : T.convite.botao}
        </Botao>
      </div>
    </section>
  );
}

/**
 * A linha ligada fora do caminho, que ainda não atende os clientes. A faixa diz o que falta e abre o
 * assistente, com o telefone marcado, até a conferência.
 */
function FaltaNoTelefone({ a }: { a: Assistente }) {
  if (!a.faltaTelefone) return null;
  return (
    <section
      className={s.convite}
      aria-labelledby="la-falta-telefone"
      data-la-convite=""
      data-compacto=""
      data-la-falta-telefone=""
    >
      <div className={s.conviteArte}>
        <span className={s.conviteDupla} aria-hidden="true">
          <IconeTipo tipo="telefone" tamanho="m" />
        </span>
      </div>
      <div className={s.conviteTexto}>
        <h2 id="la-falta-telefone" tabIndex={-1}>
          {TEL.pendente.titulo}
        </h2>
        <p>{`${TEL.falta[a.faltaTelefone]}.`}</p>
      </div>
      <div className={s.conviteAcoes}>
        <Botao
          id="la-terminar-telefone"
          iconeDepois={<ArrowRight size={18} strokeWidth={2} aria-hidden="true" />}
          onClick={a.abrirTelefone}
        >
          {TEL.pendente.botao}
        </Botao>
      </div>
    </section>
  );
}

/** No lugar do cartão do tipo que falta ligar: o mesmo desenho do cartão vizinho, com um botão só. */
function CartaoAcrescentar({ a, tipo }: { a: Assistente; tipo: TipoLigacao }) {
  const id = `la-acrescentar-${tipo}`;
  return (
    <section
      className={cx(c.cfCartao, c.cfBlk, s.acrescentar)}
      aria-labelledby={`${id}-m ${id}-h`}
      data-la-acrescentar={tipo}
    >
      <header className={c.cfBlkCab}>
        <span className={lista.linhaIcone} aria-hidden="true">
          <IconeTipo tipo={tipo} tamanho="p" />
        </span>
        <div className={c.cfBlkTitulo}>
          <p className={c.cfMeta} id={`${id}-m`}>
            {T.acrescentar[tipo]}
          </p>
          <h2 id={`${id}-h`} tabIndex={-1} className={c.cfBlkH}>
            Ainda não ligado
          </h2>
        </div>
      </header>
      <p className={cx(c.cfApoio, s.acrescentarTexto)}>{T.acrescentar.texto[tipo]}</p>
      <div className={c.cfBlkPe}>
        <div className={c.cfDir}>
          <Botao id={`la-abrir-${tipo}`} onClick={a.abrir}>
            {a.emAndamento ? T.convite.continuar : T.acrescentar.botao}
          </Botao>
        </div>
      </div>
    </section>
  );
}
