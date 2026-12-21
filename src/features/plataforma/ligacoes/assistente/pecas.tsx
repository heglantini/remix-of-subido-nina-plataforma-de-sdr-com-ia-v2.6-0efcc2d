import { useRouter } from "@tanstack/react-router";
import { Check, CircleSlash, Minus, Phone, PhoneCall } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Aviso, Botao, Campo, CampoSenha, Giro, cx } from "@/components/subido";
import type { Classes } from "@/components/subido/cx";
import { SeletorVoz } from "@/features/onboarding/lista";
import { LOGO } from "@/features/onboarding/lista/dados";

import { textoFalhaAcao } from "../../configuracao/textos";
import { ID_TITULO_TOPO } from "../Ativacao";
import { DesvioZadarma, ID_TITULO_LINHA } from "../Linha";
import { TEXTO_LINHA } from "../textos-telefone";
import { passosAtivacao } from "../verificacao";
import estilos from "./Assistente.module.css";
import type { TipoLigacao } from "./logica";
import { T, TEL, TIPO } from "./textos";
import type { Assistente } from "./useAssistente";

// As peças do assistente "Configurar ligações": o que cada passo FAZ (a voz, a ativação do WhatsApp,
// o número de telefone e o resumo), dentro da tela cheia (TelaCheia.tsx) e do guia parado
// (GuiaParado.tsx). Nada aqui ativa por conta própria: o WhatsApp usa o controle de sempre
// (useControleLigacoes) e o telefone, a gaveta "Ativar linha" de sempre (useControleLinha).

export const s = estilos as Classes<
  | "bloco"
  | "texto"
  | "acoes"
  | "sucesso"
  | "sucessoDisco"
  | "andamento"
  | "andamentoCab"
  | "andamentoPassos"
  | "nota"
  | "tipoIcone"
  | "form"
  | "vozOk"
  | "vozOkLinha"
  | "subtitulo"
  | "resumo"
  | "resumoLinha"
  | "resumoTexto"
  | "resumoEstado"
  | "sr"
  | "convite"
  | "conviteArte"
  | "conviteDupla"
  | "conviteTexto"
  | "conviteAcoes"
  | "acrescentar"
  | "acrescentarTexto"
  | "espera"
>;

/** Vai para outra área sem recarregar (fora do roteador, a navegação comum). */
export function useIr(): (rota: "/app/configuracao" | "/app/ligacoes") => void {
  const router = useRouter({ warn: false }) as ReturnType<typeof useRouter> | undefined;
  return (rota) => {
    if (router) void router.navigate({ to: rota });
    else window.location.assign(rota);
  };
}

/**
 * Ao ligar um tipo, os controles de sempre levam o foco para o cartão dele, que aqui fica por baixo
 * do assistente (ou mais abaixo na página). `voltar` devolve o foco ao assistente logo depois.
 */
export function useAoLigar(a: Assistente, voltar: () => void) {
  const ligados = Number(a.ativos.whatsapp) + Number(a.ativos.telefone);
  const antes = useRef(ligados);
  const agora = useRef({ voltar, aberto: a.aberto });
  agora.current = { voltar, aberto: a.aberto };
  useEffect(() => {
    const anterior = antes.current;
    antes.current = ligados;
    if (ligados <= anterior || !agora.current.aberto) return;
    // depois do foco que o controle agenda (um setTimeout de 0 ms)
    const t = setTimeout(() => agora.current.voltar(), 90);
    return () => clearTimeout(t);
  }, [ligados]);
}

/**
 * Para onde o foco vai quando o assistente fecha: quem o reabre (o convite, o "Continuar de onde
 * parei", a faixa do telefone que falta, o "Acrescentar") ou, no fim, o título do primeiro cartão da
 * área. Nunca fica no body.
 */
export function alvoAoFechar(): HTMLElement | null {
  return (
    document.getElementById("la-abrir") ??
    document.getElementById("la-terminar-telefone") ??
    document.querySelector<HTMLElement>("[id^='la-abrir-']") ??
    document.getElementById(ID_TITULO_TOPO) ??
    document.getElementById(ID_TITULO_LINHA)
  );
}

/** A tela do celular e do tablet em pé (até 899 px): o menu vira o dock de baixo. */
export function useTelaEstreita(): boolean {
  const [estreita, setEstreita] = useState(false);
  useEffect(() => {
    const consulta = window.matchMedia?.("(max-width: 899px)");
    if (!consulta) return;
    const mudar = () => setEstreita(consulta.matches);
    mudar();
    consulta.addEventListener?.("change", mudar);
    return () => consulta.removeEventListener?.("change", mudar);
  }, []);
  return estreita;
}

/**
 * O progresso do caminho: só conta o passo feito de verdade. O passo pulado (o tipo que ficou para
 * depois, o teste que não foi feito) não enche a barra.
 */
export function progressoDe(a: Assistente): {
  indice: number;
  total: number;
  feitos: boolean[];
  valor: number;
  textoValor: string;
  /** "Passo 2 de 5" no caminho; no fim, "Tudo feito" só com tudo feito mesmo. */
  rotulo: string;
} {
  const total = a.passos.length;
  const fim = a.passo === "pronto";
  const indice = fim ? total : a.passos.indexOf(a.passo);
  const feitos = a.resultados.map((r) => r === "feito");
  const n = feitos.filter(Boolean).length;
  const pulados = a.resultados.filter((r) => r === "pulado").length;
  return {
    indice,
    total,
    feitos,
    valor: total ? (n / total) * 100 : 0,
    textoValor: T.feitos(n, total, pulados),
    rotulo: fim ? (a.tudoFeito ? T.tudoFeito : T.resumo) : T.passoDe(indice + 1, total),
  };
}

/** O ícone de um tipo de ligação: o glifo do WhatsApp ou um telefone, num ladrilho neutro. */
export function IconeTipo({
  tipo,
  tamanho = "m",
}: {
  tipo: TipoLigacao;
  tamanho?: "p" | "m" | "g";
}) {
  const px = tamanho === "g" ? 28 : tamanho === "p" ? 18 : 22;
  return (
    <span className={s.tipoIcone} data-tamanho={tamanho} aria-hidden="true">
      {tipo === "whatsapp" ? (
        <img src={LOGO.whatsapp} alt="" width={px} height={px} />
      ) : (
        <Phone size={px} strokeWidth={1.75} />
      )}
    </span>
  );
}

/** Uma ação de um passo, desenhada como botão. */
export interface AcaoPasso {
  id: string;
  rotulo: string;
  tom: "principal" | "contorno" | "discreto";
  aoClicar: () => void;
}

/** O rótulo de seguir sem um tipo: diz para onde a pessoa vai. */
function rotuloPular(a: Assistente, tipo: TipoLigacao): string {
  if (tipo === "whatsapp")
    return a.marcados.telefone || a.ativos.telefone ? "Seguir só com o telefone" : T.whatsapp.pular;
  return T.telefone.pular;
}

/** As ações do passo atual (sem o Voltar e o Continuar, que ficam no rodapé da tela). */
export function acoesDoPasso(a: Assistente, ir: ReturnType<typeof useIr>): AcaoPasso[] {
  const { controle, controleLinha, sw, st } = a;
  if (a.passo === "whatsapp") {
    if (controle.acao === "ativar" || sw.k === "ativo" || sw.k === "lendo") return [];
    const pular: AcaoPasso = {
      id: "la-pular-whatsapp",
      rotulo: rotuloPular(a, "whatsapp"),
      tom: "discreto",
      aoClicar: a.pular,
    };
    if (sw.k === "meta_recusa")
      return [
        { ...pular, tom: "principal" },
        {
          id: "la-liberar",
          rotulo: T.whatsapp.comoLiberar,
          tom: "contorno",
          aoClicar: a.abrirDetalhes,
        },
      ];
    if (sw.k === "sem_meta")
      return [
        { ...pular, tom: "principal" },
        {
          id: "la-abrir-configuracao",
          rotulo: T.whatsapp.abrirConfiguracao,
          tom: "contorno",
          aoClicar: () => ir("/app/configuracao"),
        },
      ];
    if (sw.k === "pendente")
      return [
        { id: "la-ver-cartao", rotulo: T.telefone.verCartao, tom: "principal", aoClicar: a.fechar },
      ];
    // livre: nunca tentou, ou a última tentativa parou em algo que não é da Meta
    const reprovada = !!controle.estado?.elegibilidade && !controle.estado.elegibilidade.elegivel;
    return [
      {
        id: "lg-ativar",
        rotulo: reprovada || controle.erro ? T.whatsapp.deNovo : T.whatsapp.botao,
        tom: "principal",
        aoClicar: controle.ativar,
      },
      ...(reprovada
        ? [
            {
              id: "la-detalhes",
              rotulo: T.whatsapp.verDetalhes,
              tom: "contorno" as const,
              aoClicar: a.abrirDetalhes,
            },
          ]
        : []),
      pular,
    ];
  }
  if (a.passo === "telefone") {
    const ativando = controleLinha.acao === "ativar" || a.linha.estado?.situacao === "ativando";
    if (ativando || st.k === "ativo" || st.k === "lendo") return [];
    if (st.k === "pendente")
      return [
        { id: "la-ver-cartao", rotulo: T.telefone.verCartao, tom: "principal", aoClicar: a.fechar },
      ];
    const pular: AcaoPasso = {
      id: "la-pular-telefone",
      rotulo: rotuloPular(a, "telefone"),
      tom: "discreto",
      aoClicar: a.pular,
    };
    // o telefone saiu desta conta no meio do caminho: o motivo fica na tela, e o caminho segue sem ele
    if (st.k === "fora") return [{ ...pular, tom: "principal" }];
    if (a.linha.estado?.situacao !== "pronta")
      return [
        {
          id: "la-abrir-configuracao",
          rotulo: T.whatsapp.abrirConfiguracao,
          tom: "contorno",
          aoClicar: () => ir("/app/configuracao"),
        },
        pular,
      ];
    return [
      // o id do "Ativar linha" do cartão: a gaveta devolve o foco para ele ao fechar
      {
        id: "lg-linha-ativar",
        rotulo: T.telefone.botao,
        tom: "principal",
        aoClicar: controleLinha.abrirGaveta,
      },
      pular,
    ];
  }
  // o teste: quem não testou sai por aqui, e o resumo diz que o teste ficou para depois
  if (a.passo === "testar")
    return [
      {
        id: "la-testar-depois",
        rotulo: T.testar.depois,
        tom: "contorno",
        aoClicar: a.testarDepois,
      },
    ];
  return [];
}

/** As ações como botões, a principal primeiro. */
export function BotoesDeAcao({
  acoes,
  tamanho = "padrao",
}: {
  acoes: readonly AcaoPasso[];
  tamanho?: "padrao" | "compacto" | "grande";
}) {
  if (!acoes.length) return null;
  return (
    <div className={s.acoes} data-la-acoes="">
      {acoes.map((x) => (
        <Botao key={x.id} id={x.id} variante={x.tom} tamanho={tamanho} onClick={x.aoClicar}>
          {x.rotulo}
        </Botao>
      ))}
    </div>
  );
}

/** "Ligado. A Nina atende no …": o estado nunca só pela cor (o disco traz o check, e o texto diz). */
export function Sucesso({ children }: { children: ReactNode }) {
  return (
    <p className={s.sucesso} role="status" data-la-sucesso="">
      <span className={s.sucessoDisco} aria-hidden="true">
        <Check size={16} strokeWidth={2.6} />
      </span>
      <span>{children}</span>
    </p>
  );
}

/* ---------- a voz (a chave da ElevenLabs e a voz escolhida) ---------- */

/**
 * O que falta da voz, resolvido aqui mesmo: a chave (o mesmo `salvarChave` do cartão Voz da
 * Configuração) e a voz (a mesma lista de vozes). Com as duas prontas, só confirma.
 */
export function BlocoVoz({ a }: { a: Assistente }) {
  const [chave, setChave] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState<string | null>(null);
  const [erroVoz, setErroVoz] = useState<string | null>(null);
  const vivo = useRef(true);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);
  const ir = useIr();

  const conectar = async () => {
    const valor = chave.trim();
    if (!valor) {
      setErro(T.voz.chaveVazia);
      document.getElementById("la-chave")?.focus();
      return;
    }
    setErro(null);
    setEnviando(true);
    const r = await a.acoes.salvarChave("voz", "elevenlabs", "", valor);
    if (!vivo.current) return;
    setEnviando(false);
    if (!r.ok) {
      setErro(r.mensagem?.trim() || T.voz.chaveRecusada);
      return;
    }
    setChave("");
  };

  const escolher = async (id: string) => {
    if (salvando) return;
    setErroVoz(null);
    setSalvando(id);
    const r = await a.acoes.escolherVoz(id);
    if (!vivo.current) return;
    setSalvando(null);
    if (!r.ok) setErroVoz(textoFalhaAcao(r.erro, r.mensagem) || T.voz.vozRecusada);
  };

  if (a.voz.chave)
    return (
      <form
        className={cx(s.bloco, s.form)}
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          void conectar();
        }}
      >
        <CampoSenha
          id="la-chave"
          rotulo={T.voz.chave}
          rotuloMostrar="Mostrar chave"
          dica={T.voz.chaveDica}
          erro={erro ?? undefined}
          value={chave}
          autoComplete="off"
          spellCheck={false}
          disabled={enviando}
          onChange={(ev) => {
            setChave(ev.target.value);
            if (erro) setErro(null);
          }}
        />
        <div className={s.acoes}>
          <Botao type="submit" carregando={enviando}>
            {enviando ? T.voz.conectando : T.voz.conectar}
          </Botao>
        </div>
      </form>
    );

  if (a.voz.voz)
    return (
      <div className={s.bloco}>
        <Sucesso>{T.voz.chaveOk}</Sucesso>
        <p className={s.subtitulo} id="la-voz-rotulo">
          {T.voz.escolha}
        </p>
        {erroVoz ? (
          <Aviso tom="erro" compacto>
            {erroVoz}
          </Aviso>
        ) : null}
        <SeletorVoz
          carregar={a.acoes.listarVozes}
          valor={salvando}
          aoMudar={(id) => void escolher(id)}
          ocupada={salvando}
          rotulo="Vozes da sua conta da ElevenLabs"
          idBase="la-voz"
        />
      </div>
    );

  return (
    <div className={cx(s.bloco, s.vozOk)}>
      <Sucesso>{T.voz.chaveOk}</Sucesso>
      <div className={s.vozOkLinha}>
        <Sucesso>{T.voz.vozOk(a.voz.nome ?? "a escolhida")}</Sucesso>
        <Botao variante="discreto" tamanho="compacto" onClick={() => ir("/app/configuracao")}>
          {T.voz.naConfiguracao}
        </Botao>
      </div>
    </div>
  );
}

/* ---------- a ativação em andamento ---------- */

/** Os passos de uma ativação andando: o feito leva o check, o de agora gira. */
export function Andamento({
  titulo,
  passos,
  atual,
}: {
  titulo: string;
  passos?: readonly string[];
  /** -1 = não se sabe em que passo está. */
  atual?: number;
}) {
  return (
    <div className={s.andamento} role="status" aria-live="polite">
      <p className={s.andamentoCab}>
        <Giro tamanho={18} />
        <span>{titulo}</span>
      </p>
      {passos && atual !== undefined && atual >= 0 ? (
        <ol className={s.andamentoPassos}>
          {passos.map((p, i) => {
            const est = i < atual ? "ok" : i === atual ? "agora" : "depois";
            return (
              <li key={p} data-estado={est} aria-current={est === "agora" ? "step" : undefined}>
                <span aria-hidden="true">
                  {est === "ok" ? <Check size={13} strokeWidth={2.6} /> : null}
                </span>
                <span>{p}</span>
                {est === "ok" ? <span className={s.sr}> (feito)</span> : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}

/* ---------- o WhatsApp ---------- */

/** O texto do passo do WhatsApp agora. */
export function falaDoWhats(a: Assistente): string {
  const { sw } = a;
  if (sw.k === "ativo") return T.whatsapp.ok(sw.numero);
  if (sw.k === "meta_recusa")
    return sw.porLimite ? T.whatsapp.recusaLimite(sw.limite) : T.whatsapp.recusaOutra;
  if (sw.k === "sem_meta") return T.whatsapp.semMeta(sw.conexao);
  if (sw.k === "pendente") return T.whatsapp.pendente;
  return T.whatsapp.texto;
}

/**
 * O passo do WhatsApp: ligar (o mesmo "verificar e ativar" do cartão), o andamento ali mesmo, e o
 * que fazer quando a Meta não libera.
 */
export function BlocoWhatsApp({
  a,
  tamanho = "padrao",
}: {
  a: Assistente;
  tamanho?: "padrao" | "grande";
}) {
  const ir = useIr();
  const { controle, sw } = a;
  const ativando = controle.acao === "ativar";
  const lista = acoesDoPasso(a, ir);
  if (ativando)
    return (
      <div className={s.bloco}>
        <Andamento
          titulo={T.whatsapp.ligando}
          passos={passosAtivacao(controle.provedor)}
          atual={controle.passo}
        />
      </div>
    );
  if (sw.k === "ativo")
    return (
      <div className={s.bloco}>
        <Sucesso>{T.whatsapp.ok(sw.numero)}</Sucesso>
      </div>
    );
  return (
    <div className={s.bloco}>
      {controle.erro ? (
        <Aviso tom="erro" compacto>
          {controle.erro}
        </Aviso>
      ) : null}
      {sw.k === "livre" ? null : <p className={s.nota}>{falaDoWhats(a)}</p>}
      <BotoesDeAcao acoes={lista} tamanho={tamanho} />
    </div>
  );
}

/* ---------- o telefone ---------- */

/** O texto do passo do telefone agora. */
export function falaDoTelefone(a: Assistente): string {
  const { st } = a;
  if (st.k === "fora") return TEXTO_LINHA.edgeAtendente;
  if (st.k === "ativo") return T.telefone.ok(st.numero);
  if (st.k === "pendente") return T.telefone.pendente;
  if (a.linha.estado && a.linha.estado.situacao !== "pronta") return TEXTO_LINHA.faltaRequisito;
  return T.telefone.texto;
}

/**
 * O passo do telefone: o botão abre a gaveta "Ativar linha" de sempre (o formulário do número e os
 * passos da ativação); pronta, mostra o número e, na Zadarma, para onde apontar o número.
 */
export function BlocoTelefone({
  a,
  tamanho = "padrao",
}: {
  a: Assistente;
  tamanho?: "padrao" | "grande";
}) {
  const ir = useIr();
  const { controleLinha, st, linha } = a;
  const ativando = controleLinha.acao === "ativar" || linha.estado?.situacao === "ativando";
  const lista = acoesDoPasso(a, ir);
  if (ativando)
    return (
      <div className={s.bloco}>
        <Andamento titulo={T.telefone.ligando} />
      </div>
    );
  if (st.k === "ativo") {
    const desvio = linha.estado?.linha?.desvioSip ?? null;
    return (
      <div className={s.bloco}>
        <Sucesso>{T.telefone.ok(st.numero)}</Sucesso>
        {desvio ? <DesvioZadarma endereco={desvio} aoAvisar={a.avisar} /> : null}
      </div>
    );
  }
  const fala = falaDoTelefone(a);
  return (
    <div className={s.bloco}>
      {controleLinha.erro ? (
        <Aviso tom="erro" compacto>
          {controleLinha.erro}
        </Aviso>
      ) : null}
      {fala === T.telefone.texto ? null : <p className={s.nota}>{fala}</p>}
      <BotoesDeAcao acoes={lista} tamanho={tamanho} />
    </div>
  );
}

/* ---------- o resumo ---------- */

type EstadoResumo = "feito" | "depois" | "indisponivel";

/** O que dizer de um tipo no resumo: ligado, deixado para depois ou indisponível, com o porquê. */
export function resumoDoTipo(
  a: Assistente,
  tipo: TipoLigacao,
): { estado: EstadoResumo; texto: string } {
  if (tipo === "whatsapp") {
    const { sw } = a;
    if (sw.k === "ativo") return { estado: "feito", texto: T.pronto.ligado(sw.numero) };
    if (sw.k === "meta_recusa")
      return {
        estado: "indisponivel",
        texto: sw.porLimite ? T.pronto.semLimite : T.pronto.semLiberacao,
      };
    if (sw.k === "sem_meta") return { estado: "indisponivel", texto: T.pronto.semMeta };
    if (sw.k === "pendente") return { estado: "depois", texto: T.pronto.pendente };
    return { estado: "depois", texto: T.pronto.depois };
  }
  const { st } = a;
  // a linha ligada só atende os clientes depois de apontada na Zadarma e, no número de sempre, com o
  // desvio conferido
  if (st.k === "ativo" && a.faltaTelefone)
    return { estado: "depois", texto: TEL.falta[a.faltaTelefone] };
  if (st.k === "ativo") return { estado: "feito", texto: T.pronto.ligado(st.numero) };
  if (st.k === "pendente") return { estado: "depois", texto: T.pronto.pendente };
  return { estado: "depois", texto: T.pronto.depois };
}

/**
 * O resumo, linha por linha: o que foi ligado, o que ficou para depois, o que não dá agora (com o
 * motivo) e se o teste foi feito. O texto diz o estado; o ícone só acompanha.
 */
export function BlocoPronto({ a }: { a: Assistente }) {
  const tipos: TipoLigacao[] = a.st.k === "fora" ? ["whatsapp"] : ["whatsapp", "telefone"];
  const linhas: { id: string; nome: string; estado: EstadoResumo; texto: string }[] = [
    ...tipos.map((tipo) => ({ id: tipo, nome: TIPO[tipo].nome, ...resumoDoTipo(a, tipo) })),
    {
      id: "teste",
      nome: T.pronto.teste,
      estado: a.testado ? ("feito" as const) : ("depois" as const),
      texto: a.testado
        ? T.pronto.testeFeito
        : a.algoLigado
          ? T.pronto.depois
          : T.pronto.testeSemNada,
    },
  ];
  return (
    <ul className={s.resumo} aria-label="Resumo das ligações">
      {linhas.map((x) => (
        <li key={x.id} className={s.resumoLinha} data-estado={x.estado} data-la-resumo={x.id}>
          {x.id === "teste" ? (
            <span className={s.tipoIcone} aria-hidden="true">
              <PhoneCall size={22} strokeWidth={1.75} />
            </span>
          ) : (
            <IconeTipo tipo={x.id as TipoLigacao} />
          )}
          <span className={s.resumoTexto}>
            <b>{x.nome}</b>
            <span>{x.texto}</span>
          </span>
          <span className={s.resumoEstado} aria-hidden="true">
            {x.estado === "feito" ? (
              <Check size={15} strokeWidth={2.6} />
            ) : x.estado === "indisponivel" ? (
              <CircleSlash size={16} strokeWidth={2.2} />
            ) : (
              <Minus size={15} strokeWidth={2.4} />
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/* ---------- o escolher ---------- */

/** Um tipo no "Escolher": dá para marcar, já está ligado, ou não dá agora (com o motivo e a saída). */
export interface OpcaoTipo {
  tipo: TipoLigacao;
  estado: "livre" | "ligado" | "bloqueado";
  marcado: boolean;
  /** Ligado: o número. */
  numero: string | null;
  /** Bloqueado: o porquê, numa frase. Livre (a linha ligada que ainda não atende): o que falta. */
  motivo: string | null;
  /** Bloqueado: o que dá para fazer ("Ver como liberar", "Abrir a Configuração"). */
  acao: AcaoPasso | null;
}

export function opcoesDeTipo(a: Assistente, ir: ReturnType<typeof useIr>): OpcaoTipo[] {
  const { sw, st } = a;
  const whats: OpcaoTipo =
    sw.k === "ativo"
      ? {
          tipo: "whatsapp",
          estado: "ligado",
          marcado: false,
          numero: sw.numero,
          motivo: null,
          acao: null,
        }
      : sw.k === "livre"
        ? {
            tipo: "whatsapp",
            estado: "livre",
            marcado: a.marcados.whatsapp,
            numero: null,
            motivo: null,
            acao: null,
          }
        : {
            tipo: "whatsapp",
            estado: "bloqueado",
            marcado: false,
            numero: null,
            motivo: sw.k === "lendo" ? null : falaDoWhats(a),
            acao:
              sw.k === "meta_recusa"
                ? {
                    id: "la-liberar",
                    rotulo: T.whatsapp.comoLiberar,
                    tom: "contorno",
                    aoClicar: a.abrirDetalhes,
                  }
                : sw.k === "sem_meta"
                  ? {
                      id: "la-abrir-configuracao",
                      rotulo: T.whatsapp.abrirConfiguracao,
                      tom: "contorno",
                      aoClicar: () => ir("/app/configuracao"),
                    }
                  : null,
          };
  if (st.k === "fora") return [whats];
  const tel: OpcaoTipo =
    // a linha ligada que ainda não atende volta marcável, com o que falta
    st.k === "ativo" && a.faltaTelefone
      ? {
          tipo: "telefone",
          estado: "livre",
          marcado: a.marcados.telefone,
          numero: st.numero,
          motivo: TEL.falta[a.faltaTelefone],
          acao: null,
        }
      : st.k === "ativo"
        ? {
            tipo: "telefone",
            estado: "ligado",
            marcado: false,
            numero: st.numero,
            motivo: null,
            acao: null,
          }
        : st.k === "livre"
          ? {
              tipo: "telefone",
              estado: "livre",
              marcado: a.marcados.telefone,
              numero: null,
              motivo: null,
              acao: null,
            }
          : {
              tipo: "telefone",
              estado: "bloqueado",
              marcado: false,
              numero: null,
              motivo: st.k === "pendente" ? T.telefone.pendente : null,
              acao: null,
            };
  return [whats, tel];
}

/** O rótulo do botão de seguir em cada passo. */
export function rotuloAvancar(a: Assistente): string {
  if (a.passo === "entender") return T.entender.avancar;
  if (a.passo === "testar") return T.testar.avancar;
  if (a.passo === "pronto") return a.algoLigado ? T.pronto.botao : T.fechar;
  return T.continuar;
}

/**
 * O "Continuar" aparece? Nos passos de ligar um tipo, só depois de ligado: antes, a ação principal é
 * a do próprio passo ("Ligar agora", "Informar o número").
 */
export function mostraAvancar(a: Assistente): boolean {
  if (a.passo === "whatsapp" || a.passo === "telefone" || a.passo === "voz") return a.podeAvancar;
  return true;
}
