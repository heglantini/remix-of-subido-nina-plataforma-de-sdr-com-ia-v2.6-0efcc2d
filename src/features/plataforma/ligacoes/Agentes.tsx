import { PhoneIncoming, PhoneOutgoing, Plus } from "lucide-react";
import { useState, type CSSProperties } from "react";

import { NinaSimbolo } from "@/components/nina/NinaSimbolo";
import { Aviso, Botao, Giro } from "@/components/subido";
import type { ResultadoListaVozes } from "@/features/servidor/vozes-tipos";

import { Gaveta } from "../comum/Gaveta";
import type { AcoesLigacoes, AgentesLigacao, RespostaAtender } from "../dados/ligacoes";
import { Carregando, ErroLeitura } from "../dados/estados";

import {
  semGemeoNoTelefone,
  type AgenteNosCanaisTela,
  type LeituraCanais,
} from "../dados/telefone";
import type { Leitura } from "../dados/tipos";
import { EditorAgente } from "./EditorAgente";
import { l } from "./estilos";
import { tf } from "./estilosTelefone";
import { SeloUso, type TomAvisoCurto } from "./pecas";
import {
  TEXTO_ATUALIZACAO_TELEFONE,
  TEXTO_CANAIS_SEM_LEITURA,
  TEXTO_CANAL,
  TEXTO_ESTADO_CANAL,
  naoApontou,
  textoAtendeComTelefone,
  textoAtendeConfirmado,
} from "./textos-telefone";
import { TEXTO_ATUALIZACAO, TEXTO_ATUALIZACAO_CONTEXTO, textoFalhaAgente } from "./textos";
import {
  TEXTO_OBJETIVO,
  TEXTO_PERFIL,
  camposPadrao,
  duracaoCurta,
  usoPadraoDoNovo,
  type AgenteLigacao,
} from "./tipos";

// A aba Agentes (spec, L2, L3, L10, L13 e 2.3; só o admin): um cartão por agente,
// com nome, objetivo e "Atende as ligações" (selo) ou "Atender as ligações" (botão); "Novo agente", que
// nasce com os padrões; o editor numa gaveta; e o aviso "Há uma atualização para os agentes" quando a
// versão aplicada de algum é menor que a do código, ou quando algum está atrás do Contexto (L14). Só
// contam os agentes que já existem na ElevenLabs (com id_externo).
// O cartão tem o símbolo da Nina: acordado e falando em quem atende, em repouso nos outros. Trocar
// quem atende acorda um e põe o outro para descansar (a transição do próprio NinaSimbolo), e o selo
// "Atende as ligações" chega ao cartão novo com uma mola curta.
// O uso (spec, A1): cada cartão tem o selo "Receptiva" ou "Ativa"; só o
// Receptivo tem o "Atender as ligações". O "Novo agente" nasce Ativo quando já há quem atenda.

/** O id do título do cartão de um agente (o foco volta para ele quando o editor fecha). */
const idCartao = (id: string) => `lg-agente-${id}`;
const ID_NOVO = "lg-novo-agente";

type Editando = { tipo: "novo" } | { tipo: "agente"; id: string } | null;

interface Props {
  leitura: Leitura<AgentesLigacao>;
  acoes: AcoesLigacoes;
  /** A voz escolhida da Nina (na Configuração): a voz de um agente novo. */
  vozPadrao: { id: string; nome: string } | null;
  /** As vozes da conta da ElevenLabs (a Configuração lista). */
  listarVozes: () => Promise<ResultadoListaVozes>;
  avisar: (texto: string, tom?: TomAvisoCurto) => void;
  /** As ligações estão ativas (o vazio não promete o "Nina" da ativação). */
  ativas?: boolean | undefined;
  /** O agente da primeira versão está sendo trazido para a lista (L43). */
  preparando?: boolean | undefined;
  /**
   * Com a linha de telefone ativa (spec, 11.1): o estado de cada agente em cada
   * canal ("WhatsApp: em dia", "Telefone: atrás"), e o erro da leitura com "Tentar de novo". Null =
   * a aba fica como era.
   */
  canais?: LeituraCanais | null | undefined;
  /** A linha de telefone existe: o editor mostra a nota da abertura fixa. */
  comTelefone?: boolean | undefined;
}

/** Os canais de um agente: "WhatsApp: em dia · Telefone: conferindo" e o erro do Atender num canal. */
function CanaisDoAgente({
  agente,
  canais,
  ocupado,
  aoTentar,
}: {
  agente: AgenteLigacao;
  canais: AgenteNosCanaisTela;
  ocupado: boolean;
  aoTentar: () => void;
}) {
  const itens = (["whatsapp", "telefone"] as const).filter((k) => canais[k] !== null);
  if (itens.length === 0) return null;
  // o Atender que não chegou ao número de um canal (P2-2, pela última reconciliação gravada na
  // linha): todos os canais que falharam e um "Tentar de novo" (P3-18). O erro da sincronia do
  // agente é outra coisa: é o "Telefone: erro", com o texto dele
  const falhas = agente.atende ? (canais.naoApontou ?? []).filter((k) => itens.includes(k)) : [];
  return (
    <>
      <ul className={tf.tfCanais} aria-label={`Canais de ${agente.nome}`} data-lg-canais="">
        {itens.map((k) => {
          const est = canais[k]!;
          return (
            <li key={k} className={tf.tfCanal} data-estado={est} data-canal={k}>
              {est === "conferindo" ? <Giro tamanho={16} /> : null}
              <span>
                {TEXTO_CANAL[k]}: <b>{TEXTO_ESTADO_CANAL[est]}</b>
              </span>
            </li>
          );
        })}
      </ul>
      {falhas.length > 0 ? (
        <p className={tf.tfCanalErro} role="status" data-lg-canal-erro={falhas.join(" ")}>
          <span className={tf.tfCanalErroLista}>
            {falhas.map((k) => (
              <span key={k} data-lg-canal-erro-item={k}>
                {TEXTO_CANAL[k]}: {naoApontou(agente.nome)}
              </span>
            ))}
          </span>
          <Botao variante="contorno" tamanho="compacto" disabled={ocupado} onClick={aoTentar}>
            Tentar de novo
          </Botao>
        </p>
      ) : null}
      {canais.erroTelefone ? (
        <p className={l.lgCartaoErro}>No telefone: {canais.erroTelefone}</p>
      ) : null}
    </>
  );
}

/**
 * O aviso do Atender (P3-36): a resposta é a fonte. "Agora X atende" só quando ela diz que a
 * reconciliação não era precisa (sem linha de telefone no pedido) ou que os canais confirmaram. A
 * pendente e a resposta sem o campo (a de antes dele) são "escolha salva": nem a linha lida pela
 * tela (que pode não ter chegado, ou ter mudado noutra sessão), nem os canais decidem isso.
 */
function avisoDoAtender(r: RespostaAtender | undefined, nome: string): string {
  return r?.reconciliacao === "nao_precisa" || r?.reconciliacao === "confirmada"
    ? textoAtendeConfirmado(nome)
    : textoAtendeComTelefone(nome);
}

/** O vazio da aba, com as ligações ativas ou não (L43). */
export const VAZIO_AGENTES_DESLIGADAS =
  "Nenhum agente ainda. O agente “Nina” nasce quando você ativa as ligações; você também pode criar um agora.";
export const VAZIO_AGENTES_ATIVAS =
  "Nenhum agente na lista. As ligações já estão ativas: crie um agente e ele passa a atender o número.";

/** A voz do cartão: a própria, ou a da Nina (o cartão Voz) para quem não escolheu (L37). */
function textoVoz(a: AgenteLigacao, vozPadrao: { nome: string } | null): string {
  if (a.vozNome) return a.vozNome;
  if (a.vozId) return "Voz própria";
  return vozPadrao ? `${vozPadrao.nome} (a voz da Nina)` : "Sem voz escolhida";
}

export function Agentes({
  leitura,
  acoes,
  vozPadrao,
  listarVozes,
  avisar,
  ativas = false,
  preparando = false,
  canais = null,
  comTelefone = false,
}: Props) {
  const [editando, setEditando] = useState<Editando>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const dados = leitura.dados;
  if (!dados) {
    if (leitura.erro)
      return (
        <ErroLeitura
          erro={leitura.erro}
          tentarDeNovo={leitura.tentarDeNovo}
          titulo="Não deu para carregar os agentes"
        />
      );
    return <Carregando forma="cartao" quantos={2} rotulo="Carregando os agentes" />;
  }

  const { agentes, versaoCodigo } = dados;
  // só conta quem já existe na ElevenLabs: o agente sem id_externo nasce com a versão 0, e o
  // "Atualizar" não muda nada nele com as ligações desligadas
  const atrasVersao = (a: AgenteLigacao) => !a.semAgenteLa && a.versaoConfig < versaoCodigo;
  const daVersao = agentes.filter(atrasVersao).length;
  const doContexto = agentes.filter((a) => a.atrasadoContexto).length;
  // P3-16: o agente atrás ou sem o gêmeo no telefone também pede o Atualizar (é o que a recusa
  // agente_indisponivel manda fazer, mesmo sem a Meta). P3-34: o "erro" sem o gêmeo comprovado
  // (a criação que falhou, ou a resposta de antes do campo) também. Na 2ª revisão do Sol no PR #78,
  // todo "erro" no telefone pede: a atualização que falhou deixa o gêmeo com a configuração antiga,
  // e o botão fica até dar certo
  const noTelefone = new Set(
    (canais?.lista ?? [])
      .filter((x) => x.telefone === "atras" || x.telefone === "erro" || semGemeoNoTelefone(x))
      .map((x) => x.agenteId),
  );
  const doTelefone = agentes.filter((a) => noTelefone.has(a.id)).length;
  const desatualizados = agentes.filter(
    (a) => atrasVersao(a) || a.atrasadoContexto || noTelefone.has(a.id),
  ).length;
  const aberto =
    editando?.tipo === "agente" ? (agentes.find((a) => a.id === editando.id) ?? null) : null;

  const atender = (a: AgenteLigacao) => {
    if (ocupado) return;
    setErro(null);
    setOcupado(`atender:${a.id}`);
    void acoes.atender(a.id).then((r) => {
      setOcupado(null);
      if (!r.ok) {
        setErro(textoFalhaAgente(r));
        return;
      }
      // com a linha de telefone, os números confirmam o agente depois (P3-6): sem a confirmação na
      // resposta, o aviso diz que a escolha ficou salva, e o cartão da linha e os canais acompanham
      avisar(avisoDoAtender(r.valor, a.nome));
      setTimeout(() => document.getElementById(idCartao(a.id))?.focus({ preventScroll: true }), 0);
    });
  };

  const atualizar = () => {
    if (ocupado) return;
    setErro(null);
    setOcupado("atualizar");
    void acoes.atualizarAgentes().then((r) => {
      setOcupado(null);
      if (!r.ok) {
        setErro(textoFalhaAgente(r));
        return;
      }
      avisar(desatualizados === 1 ? "Agente atualizado." : "Agentes atualizados.");
    });
  };

  const fechar = (foco: string | null) => {
    const anterior = editando;
    setEditando(null);
    const alvo = foco ?? (anterior?.tipo === "agente" ? idCartao(anterior.id) : ID_NOVO);
    setTimeout(() => document.getElementById(alvo)?.focus({ preventScroll: true }), 0);
  };

  return (
    <div className={l.lgAgentes}>
      {desatualizados > 0 ? (
        <Aviso
          tom="info"
          titulo="Há uma atualização para os agentes"
          acao={
            <Botao
              variante="contorno"
              tamanho="compacto"
              carregando={ocupado === "atualizar"}
              disabled={!!ocupado}
              onClick={atualizar}
            >
              Atualizar
            </Botao>
          }
        >
          {[
            daVersao > 0 ? TEXTO_ATUALIZACAO : null,
            doContexto > 0 ? TEXTO_ATUALIZACAO_CONTEXTO : null,
            doTelefone > 0 ? TEXTO_ATUALIZACAO_TELEFONE : null,
          ]
            .filter(Boolean)
            .join(" ")}
        </Aviso>
      ) : null}

      {erro ? (
        <Aviso tom="erro" compacto aoFechar={() => setErro(null)}>
          {erro}
        </Aviso>
      ) : null}

      {canais?.erro ? (
        <Aviso
          tom="erro"
          compacto
          acao={
            <Botao
              variante="contorno"
              tamanho="compacto"
              carregando={canais.lendo}
              onClick={canais.ler}
            >
              Tentar de novo
            </Botao>
          }
        >
          <span data-lg-canais-erro="">{TEXTO_CANAIS_SEM_LEITURA}</span>
        </Aviso>
      ) : null}

      <div className={l.lgAgentesCab}>
        <p className={l.lgAgentesIntro}>
          <strong>Receptivo</strong> atende as ligações do número. <strong>Ativo</strong> faz as
          ligações que a equipe pede na conversa.
        </p>
        <Botao
          id={ID_NOVO}
          icone={<Plus size={16} strokeWidth={2} aria-hidden="true" />}
          onClick={() => setEditando({ tipo: "novo" })}
          disabled={!!ocupado || preparando}
        >
          Novo agente
        </Botao>
      </div>

      {agentes.length === 0 && preparando ? (
        <Carregando
          forma="cartao"
          quantos={1}
          rotulo="Trazendo o agente que já atende as ligações"
        />
      ) : agentes.length === 0 ? (
        <div className={l.lgVazioAgentes}>
          <NinaSimbolo estado="dormindo" tamanho={56} decorativo />
          <p className={l.lgVazioTexto}>
            {ativas ? VAZIO_AGENTES_ATIVAS : VAZIO_AGENTES_DESLIGADAS}
          </p>
        </div>
      ) : (
        <ul className={l.lgCartoes} aria-label="Agentes de voz">
          {agentes.map((a, i) => (
            <li
              key={a.id}
              className={l.lgCartao}
              data-atende={a.atende ? "" : undefined}
              data-agente={a.id}
              style={{ "--i": i } as CSSProperties}
            >
              <div className={l.lgCartaoCab}>
                <NinaSimbolo
                  estado={a.atende ? "fala" : "dormindo"}
                  tamanho={44}
                  decorativo
                  className={l.lgCartaoAvatar}
                />
                <div className={l.lgCartaoTitulo}>
                  <h3 id={idCartao(a.id)} tabIndex={-1} className={l.lgCartaoH}>
                    {a.nome}
                  </h3>
                  <div className={l.lgCartaoMeta}>
                    <SeloUso uso={a.uso} />
                  </div>
                </div>
              </div>
              <dl className={l.lgCartaoDl}>
                <dt>Objetivo</dt>
                <dd data-objetivo="">{TEXTO_OBJETIVO[a.objetivo]}</dd>
                <dt>Voz</dt>
                <dd>{textoVoz(a, vozPadrao)}</dd>
                <dt>Perfil</dt>
                <dd>{TEXTO_PERFIL[a.perfil].nome}</dd>
                <dt>Duração</dt>
                <dd>até {duracaoCurta(a.duracaoMaxS)}</dd>
              </dl>
              {a.erroSincronia ? (
                <p className={l.lgCartaoErro}>
                  Não deu para levar a última mudança: {a.erroSincronia}
                </p>
              ) : null}
              {canais?.lista?.find((x) => x.agenteId === a.id) ? (
                <CanaisDoAgente
                  agente={a}
                  canais={canais.lista.find((x) => x.agenteId === a.id)!}
                  ocupado={!!ocupado}
                  aoTentar={() => atender(a)}
                />
              ) : null}
              <div className={l.lgCartaoPe}>
                {a.atende ? (
                  <span className={l.lgAtende} data-selo-atende="">
                    <PhoneIncoming size={16} strokeWidth={2} aria-hidden="true" />
                    Atende as ligações
                  </span>
                ) : a.uso !== "receber" ? (
                  <span className={l.lgLiga} data-selo-liga="">
                    <PhoneOutgoing size={16} strokeWidth={2} aria-hidden="true" />
                    Liga pelo botão Ligar da conversa
                  </span>
                ) : (
                  <Botao
                    variante="contorno"
                    tamanho="compacto"
                    carregando={ocupado === `atender:${a.id}`}
                    disabled={!!ocupado}
                    onClick={() => atender(a)}
                    aria-label={`Atender as ligações com ${a.nome}`}
                  >
                    Atender as ligações
                  </Botao>
                )}
                <Botao
                  variante="discreto"
                  tamanho="compacto"
                  className={l.lgEmpurra}
                  onClick={() => setEditando({ tipo: "agente", id: a.id })}
                  aria-label={`Editar ${a.nome}`}
                >
                  Editar
                </Botao>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Gaveta
        aberta={editando !== null && (editando.tipo === "novo" || aberto !== null)}
        aoFechar={() => fechar(null)}
        largura={560}
        rotulo={editando?.tipo === "novo" ? "Novo agente" : `Editar ${aberto?.nome ?? "agente"}`}
        className={l.lgEditorGaveta}
      >
        {editando ? (
          <EditorAgente
            key={editando.tipo === "novo" ? "novo" : editando.id}
            agente={aberto}
            inicial={aberto ?? camposPadrao(vozPadrao, usoPadraoDoNovo(agentes))}
            primeiro={agentes.length === 0}
            notaTelefone={comTelefone}
            listarVozes={listarVozes}
            acoes={acoes}
            aoFechar={() => fechar(null)}
            aoTerminar={(texto, id) => {
              avisar(texto);
              fechar(id ? idCartao(id) : ID_NOVO);
            }}
          />
        ) : null}
      </Gaveta>
    </div>
  );
}
