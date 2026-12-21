import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { movimentoReduzido } from "@/components/nina/VooNina";
import type { FonteAjuda, ServidorAjuda } from "@/features/plataforma/consultora/ajuda";

import type { Etapa } from "../estado";
import { jaSeApresentou, marcarApresentada } from "./apresentacao";
import { linhaDoDiagnostico } from "./diagnosticoNaTela";
import { definirContaDosErros, erroDaConta, soltarContaDaTela, useErroDaEtapa, type ErroDaEtapa } from "./erroDaEtapa";
import { ofertaDo, PERGUNTA_DO_ERRO, sugestoesDa, type Oferta } from "./roteiro";
import { contaDosSegredos, esquecerSegredosDaTela, lembrarSegredosDaTela, SELETOR_SEGREDO, semSegredos } from "./segredosNaTela";
import { useConversaAjuda, type MensagemAjuda } from "./useConversaAjuda";
import { useVagasAjuda, type OndeVaga } from "./vagas";

export type FasePainel = "fechado" | "abrindo" | "aberto" | "fechando";

export const ID_GATILHO = "ajuda-gatilho";
export const ID_PAINEL = "ajuda-painel";
export const ID_CAMPO = "ajuda-campo";

/** Os tempos do painel (os do "Fale com a Nina" da plataforma). */
const ABRE_MS = 520;
const FECHA_MS = 360;

/** O que a etapa mostrou e a Nina viu: o erro, o valor do campo (nunca um segredo) e o diagnóstico. */
export interface Assunto {
  etapa: Etapa;
  tentativa: number;
  titulo: string;
  /** O que a pessoa digitou no campo recusado (a URL), quando o campo não é segredo. */
  valor: string | null;
  /** O que o diagnóstico da Evolution descobriu (a linha da tela), quando chegou. */
  linha: string | null;
}

export interface Ajuda {
  etapa: Etapa;
  /** As vagas que a etapa abriu (VagaAjuda), para a ajuda entrar nelas por portal. */
  vagas: Partial<Record<OndeVaga, HTMLElement>>;
  /** O erro que a etapa mostra agora (só o desta etapa). */
  erro: ErroDaEtapa | null;
  /** A oferta de ajuda para o erro da tela, enquanto a pessoa não abriu a conversa sobre ele. */
  oferta: Oferta | null;
  /** Há um erro que a Nina viu e a pessoa ainda não abriu (o ponto no símbolo). */
  pendente: boolean;
  /** A pessoa já viu a apresentação (uma vez por conta). */
  apresentou: boolean;
  entender: () => void;
  painel: FasePainel;
  telaCheia: boolean;
  assunto: Assunto | null;
  /** As mensagens que aparecem (a pergunta que a tela mandou sozinha fica de fora). */
  mensagens: readonly MensagemAjuda[];
  digitando: boolean;
  /** null enquanto não se sabe. */
  disponivel: boolean | null;
  motivo: "sem_ia" | "teto" | null;
  fonte: FonteAjuda | null;
  sugestoes: readonly string[];
  /** Abre o painel. `sobreErro`: já com a resposta para o erro da tela. */
  abrir: (opcoes?: { sobreErro?: boolean }) => void;
  minimizar: () => void;
  fechar: () => void;
  perguntar: (texto: string) => void;
}

/** Quanto a pergunta sobre o erro espera o diagnóstico (o dele tem 8 s de prazo no servidor). */
const ESPERA_DIAGNOSTICO_MS = 10_000;

function visivel(el: Element | null): el is HTMLElement {
  return el instanceof HTMLElement && el.isConnected && el.getClientRects().length > 0 && !el.closest("[inert]");
}

/**
 * Para onde o foco volta ao fechar o painel: quem abriu, se ainda está na tela; senão a ajuda da
 * mesma vaga (a oferta vira "Voltar à conversa"); senão o símbolo do canto; senão outra ajuda da etapa.
 */
function destinoDoFoco(quem: { el: HTMLElement; vaga: string | null } | null): HTMLElement | null {
  if (typeof document === "undefined") return null;
  if (quem && visivel(quem.el)) return quem.el;
  const daVaga = quem?.vaga ? document.querySelector(`[data-ajuda-vaga="${quem.vaga}"] [data-nina-gatilho]`) : null;
  if (visivel(daVaga)) return daVaga;
  const canto = document.getElementById(ID_GATILHO);
  if (visivel(canto)) return canto;
  const outra = Array.from(document.querySelectorAll("[data-ajuda-vaga] [data-nina-gatilho]")).find(visivel);
  return outra ?? null;
}

function telaCheiaAgora(): boolean {
  try {
    return typeof window !== "undefined" && !!window.matchMedia?.("(max-width: 899px)").matches;
  } catch {
    return false;
  }
}

const CAMPOS_SEGREDO = new Set(["apiKey", "token", "instanceToken", "clientToken", "accessToken", "appSecret"]);

const CAMPOS_DE_ENDERECO = new Set(["serverUrl", "baseUrl", "url"]);

/**
 * O endereço como a pessoa digitou, só o protocolo (se ela digitou), o nome e a porta: usuário e
 * senha, caminho, parâmetros (?apikey=...) e âncora saem, porque podem levar credencial. Só http e
 * https; o resto não aparece.
 */
export function enderecoParaMostrar(bruto: string): string | null {
  const t = bruto.trim();
  if (!t) return null;
  const comProtocolo = /^[a-z][a-z0-9+.-]*:\/\//i.test(t);
  let u: URL;
  try {
    u = new URL(comProtocolo ? t : `https://${t}`);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  return semSegredos(`${comProtocolo ? `${u.protocol}//` : ""}${u.host}`).slice(0, 80);
}

/** O valor do campo recusado, lido da tela (o campo não é controlado). Segredo nunca. */
function valorDoCampo(erro: ErroDaEtapa): string | null {
  if (!erro.gateway || !erro.campo || CAMPOS_SEGREDO.has(erro.campo)) return null;
  if (typeof document === "undefined") return null;
  const el = document.getElementById(`f-${erro.gateway}-${erro.campo}`);
  if (!(el instanceof HTMLInputElement) || el.matches(SELETOR_SEGREDO)) return null;
  const valor = el.value.trim();
  if (!valor) return null;
  return CAMPOS_DE_ENDERECO.has(erro.campo) ? enderecoParaMostrar(valor) : semSegredos(valor).slice(0, 80);
}

/**
 * O estado da Nina de ajuda no onboarding: a apresentação (uma vez por conta), a oferta quando a
 * etapa mostra um erro, o painel e a conversa com o servidor (useConversaAjuda).
 */
export function useAjuda({ etapa, servidor, conta }: { etapa: Etapa; servidor: ServidorAjuda; conta: string | null }): Ajuda {
  const { vagas } = useVagasAjuda();
  const erroGeral = useErroDaEtapa();
  // só o erro desta etapa e desta conta (o de outra conta sai do guardado no efeito abaixo; até lá,
  // ele já não aparece). O de antes de se saber a conta é desta
  const daConta = erroDaConta(erroGeral, conta);
  const erro = daConta && daConta.etapa === etapa ? daConta : null;
  const conversa = useConversaAjuda({ servidor, conta, etapa, gateway: erro?.gateway ?? null });
  const [apresentou, setApresentou] = useState(() => jaSeApresentou(conta));
  const [vista, setVista] = useState<number | null>(null);
  const [painel, setPainel] = useState<FasePainel>("fechado");
  const [telaCheia, setTelaCheia] = useState(telaCheiaAgora);
  const [assunto, setAssunto] = useState<Assunto | null>(null);
  // a conta e a etapa em que o assunto nasceu: noutra, ele não aparece nem no render da troca (o
  // efeito que o limpa vem depois)
  const contextoDoAssunto = useRef<string | null>(null);

  // a pergunta sobre o erro esperando o diagnóstico desta tentativa (a tentativa), ou null
  const [aguardando, setAguardando] = useState<number | null>(null);

  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const focarAoFechar = useRef(false);
  // quem abriu o painel (a chamada, o "Travou?", a oferta, o canto): o foco volta para ele
  const abridor = useRef<{ el: HTMLElement; vaga: string | null } | null>(null);
  const painelRef = useRef(painel);
  painelRef.current = painel;

  // a conta chegou depois (o membro em cache): a marca da apresentação é a dela. Outra conta na mesma
  // aba: vale a marca da nova (a apresentação que a anterior viu não conta para ela)
  const contaDaApresentacao = useRef(conta);
  useEffect(() => {
    const antes = contaDaApresentacao.current;
    contaDaApresentacao.current = conta;
    if (jaSeApresentou(conta)) setApresentou(true);
    else if (antes !== null && antes !== conta) setApresentou(false);
  }, [conta]);

  // outra conta na mesma aba: os segredos que a anterior digitou não ficam guardados para ela, e o
  // erro que a etapa mostrou para ela sai
  useEffect(() => contaDosSegredos(conta), [conta]);
  // na desmontagem, só a conta sai (o erro fica: a desmontagem de mentira do StrictMode não o perde, e
  // a ajuda que volta com outra conta o descarta aqui)
  useEffect(() => {
    definirContaDosErros(conta);
    return soltarContaDaTela;
  }, [conta]);

  // a chave é guardada quando a pessoa a usa (o clique no Conectar, o Enter que envia), antes de a
  // etapa agir: no sucesso, a etapa limpa o campo, e nem o erro nem a pergunta veriam o valor. Na
  // fase de captura do documento, que vem antes do clique chegar ao botão. A ajuda desmontada (a
  // pessoa saiu do onboarding) esquece tudo
  useEffect(() => {
    const guardar = () => lembrarSegredosDaTela();
    const tecla = (ev: KeyboardEvent) => {
      if (ev.key === "Enter") guardar();
    };
    document.addEventListener("click", guardar, true);
    document.addEventListener("submit", guardar, true);
    document.addEventListener("keydown", tecla, true);
    return () => {
      document.removeEventListener("click", guardar, true);
      document.removeEventListener("submit", guardar, true);
      document.removeEventListener("keydown", tecla, true);
      esquecerSegredosDaTela();
    };
  }, []);

  const depois = useCallback((fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.current.delete(t);
      fn();
    }, ms);
    timers.current.add(t);
  }, []);

  useEffect(() => {
    const lista = timers.current;
    return () => {
      for (const t of lista) clearTimeout(t);
      lista.clear();
    };
  }, []);

  useEffect(() => {
    const aoMudar = () => setTelaCheia(telaCheiaAgora());
    window.addEventListener("resize", aoMudar);
    return () => window.removeEventListener("resize", aoMudar);
  }, []);

  // o valor do campo se lê quando o erro chega: no palco do erro o formulário ainda está montado
  const valorVisto = useRef<{ tentativa: number; valor: string | null }>({ tentativa: 0, valor: null });
  if (erro && valorVisto.current.tentativa !== erro.tentativa) {
    valorVisto.current = { tentativa: erro.tentativa, valor: valorDoCampo(erro) };
  }

  // o diagnóstico chega depois do erro: o assunto do painel ganha a linha dele
  const linhaDoErro = erro?.diagnostico ? (linhaDoDiagnostico(erro.diagnostico)?.texto ?? null) : null;
  useEffect(() => {
    setAssunto((a) => (a && erro && a.tentativa === erro.tentativa && a.linha !== linhaDoErro ? { ...a, linha: linhaDoErro } : a));
  }, [erro, linhaDoErro]);

  const entender = useCallback(() => {
    setApresentou(true);
    marcarApresentada(conta);
  }, [conta]);

  const { perguntar: perguntarAoServidor, limpar, conferir } = conversa;

  // trocou de etapa ou de conta com a ajuda na tela: a conversa, o assunto e a pergunta que esperava
  // o diagnóstico eram da outra (a resposta que ainda vem é descartada pela geração nova)
  const contexto = `${conta ?? ""}|${etapa}`;
  const assuntoAtual = assunto && contextoDoAssunto.current === contexto ? assunto : null;
  const contextoVisto = useRef(contexto);
  useEffect(() => {
    if (contextoVisto.current === contexto) return;
    contextoVisto.current = contexto;
    limpar();
    setAssunto(null);
    setAguardando(null);
    setVista(null);
  }, [contexto, limpar]);

  // a pergunta sobre o erro sai quando o diagnóstico desta tentativa chega (ou o prazo dele acaba):
  // uma resposta só, já sabendo do diagnóstico. O erro saiu da tela antes: não pergunta mais
  useEffect(() => {
    if (aguardando === null) return;
    if (!erro || erro.tentativa !== aguardando) {
      setAguardando(null);
      return;
    }
    const enviar = () => {
      setAguardando(null);
      perguntarAoServidor(PERGUNTA_DO_ERRO, { sobreOErro: true, oculta: true });
    };
    if (!erro.diagnosticando) {
      enviar();
      return;
    }
    const t = setTimeout(enviar, ESPERA_DIAGNOSTICO_MS);
    return () => clearTimeout(t);
  }, [aguardando, erro, perguntarAoServidor]);

  const abrir = useCallback<Ajuda["abrir"]>(
    (opcoes = {}) => {
      if (painelRef.current === "abrindo" || painelRef.current === "aberto") return;
      const ativo = typeof document !== "undefined" ? document.activeElement : null;
      abridor.current =
        ativo instanceof HTMLElement && ativo !== document.body
          ? { el: ativo, vaga: ativo.closest("[data-ajuda-vaga]")?.getAttribute("data-ajuda-vaga") ?? null }
          : null;
      entender();
      setTelaCheia(telaCheiaAgora());
      conferir();
      if (opcoes.sobreErro && erro) {
        setVista(erro.tentativa);
        if (assuntoAtual?.tentativa !== erro.tentativa) {
          // um erro novo é uma conversa nova, com o que ela viu no topo
          limpar();
          contextoDoAssunto.current = contexto;
          setAssunto({
            etapa: erro.etapa,
            tentativa: erro.tentativa,
            titulo: erro.titulo,
            valor: valorVisto.current.tentativa === erro.tentativa ? valorVisto.current.valor : null,
            linha: erro.diagnostico ? (linhaDoDiagnostico(erro.diagnostico)?.texto ?? null) : null,
          });
          if (erro.diagnosticando) setAguardando(erro.tentativa);
          else perguntarAoServidor(PERGUNTA_DO_ERRO, { sobreOErro: true, oculta: true });
        }
      }
      setPainel("abrindo");
      depois(
        () => {
          setPainel("aberto");
          // no computador, o foco vai ao campo da pergunta; na tela cheia (celular), ao painel, para o
          // teclado não cobrir a resposta que está chegando
          // (o campo desligado, sem IA, não recebe foco: vai o painel)
          const campo = document.getElementById(ID_CAMPO) as HTMLInputElement | HTMLTextAreaElement | null;
          const alvo = telaCheiaAgora() || !campo || campo.disabled ? document.getElementById(ID_PAINEL) : campo;
          alvo?.focus({ preventScroll: true });
        },
        movimentoReduzido() ? 1 : ABRE_MS,
      );
    },
    [assuntoAtual, conferir, contexto, depois, entender, erro, limpar, perguntarAoServidor],
  );

  const fecharE = useCallback(
    (limpa: boolean) => {
      if (painelRef.current === "fechado" || painelRef.current === "fechando") return;
      // fechar o chat desiste da pergunta que esperava o diagnóstico já, e não no fim da animação: o
      // diagnóstico que chega no meio dela não a manda (minimizar mantém: a resposta fica na conversa)
      if (limpa) setAguardando(null);
      setPainel("fechando");
      depois(
        () => {
          setPainel("fechado");
          if (limpa) {
            limpar();
            setAssunto(null);
            setAguardando(null);
          }
          // quem abriu (ou o símbolo do canto) só volta à tela depois deste render: o foco vai no efeito
          focarAoFechar.current = true;
        },
        movimentoReduzido() ? 1 : FECHA_MS,
      );
    },
    [depois, limpar],
  );

  useEffect(() => {
    if (painel !== "fechado" || !focarAoFechar.current) return;
    focarAoFechar.current = false;
    const quem = abridor.current;
    abridor.current = null;
    destinoDoFoco(quem)?.focus({ preventScroll: true });
  }, [painel]);

  const minimizar = useCallback(() => fecharE(false), [fecharE]);
  const fechar = useCallback(() => fecharE(true), [fecharE]);
  const perguntar = useCallback((texto: string) => perguntarAoServidor(texto), [perguntarAoServidor]);

  const fechado = painel === "fechado";
  const pendente = !!erro && vista !== erro.tentativa;
  const oferta = erro && fechado && pendente ? ofertaDo(erro) : null;
  const sugestoes = useMemo(() => (assuntoAtual ? [] : sugestoesDa(etapa)), [assuntoAtual, etapa]);
  const mensagens = useMemo(() => conversa.mensagens.filter((m) => !m.oculta), [conversa.mensagens]);

  return {
    etapa,
    vagas,
    erro,
    oferta,
    pendente,
    apresentou,
    entender,
    painel,
    telaCheia,
    assunto: assuntoAtual,
    mensagens,
    digitando: conversa.digitando || aguardando !== null,
    disponivel: conversa.disponivel,
    motivo: conversa.motivo,
    fonte: conversa.fonte,
    sugestoes,
    abrir,
    minimizar,
    fechar,
    perguntar,
  };
}
