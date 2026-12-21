import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { Aviso, AreaTexto, Botao, Campo, CampoSenha, Selo, cx } from "@/components/subido";
import { s as lista } from "@/features/onboarding/lista";
import { IC } from "@/features/onboarding/lista/dados";
import { Preparo } from "@/features/onboarding/lista/AntesDosCampos";
import { VerOndeAchar } from "@/features/onboarding/lista/VerOndeAchar";
import { CLIPES_ONBOARDING, clipeDe, type IdClipe } from "@/features/onboarding/clipes";
import { CONFIRMAR_DESATIVAR, msgLinha } from "@/features/mensageria/telefone/mensagens";
import {
  CIFRAS_MIDIA,
  FAIXA_NOME_EMPRESA,
  PASSOS_ATIVACAO,
  TEXTOS_PASSOS,
  type CampoFormulario,
  type CifraMidia,
  type FalhaLinha,
  type ItemDiagnostico,
  type LinhaNaTela,
  type PendenciaLinha,
  type TransporteSip,
} from "@/features/mensageria/telefone/tipos";

import { AtalhoArea } from "../comum/AtalhoArea";
import { FecharGaveta, Gaveta } from "../comum/Gaveta";
import { dataCurta } from "../comum/tempo";
import { c } from "../configuracao/estilos";
import {
  AvisoCartao,
  DialogoConfirmar,
  ICX,
  Ic,
  LinhaEstado,
  type Tom,
} from "../configuracao/pecas";
import { useDados, useModoDados } from "../dados/ProvedorDados";
import {
  PENDENCIA_CRIACAO_INCERTA,
  atenderNoCanal,
  canaisSemAtender,
  criacaoIncertaDe,
  juntarSobras,
  sobrasDe,
  textoIndisponivel,
  useAcoesLinha,
  type EstadoLinhaTela,
  type LeituraLinha,
  type RecursoIncerto,
  type ResultadoAcaoLinha,
  type SobraPossivel,
} from "../dados/telefone";
import { EMPRESA_EXEMPLO } from "../exemplo/telefone";
import { nomeDaEmpresa } from "../texto";
import { l } from "./estilos";
import {
  aberturaEntrada,
  desvioZadarma,
  digitosDaLinha,
  montarFormulario,
  rascunhoVazio,
  semSegredos,
  textoSeguroDaFalha,
  type CaminhoLinha,
  type RascunhoLinha,
} from "./formularioLinha";
import { tf } from "./estilosTelefone";
import type { TomAvisoCurto } from "./pecas";
import {
  naoApontou,
  TEXTO_CANAL,
  TEXTO_GAVETA_LINHA as G,
  TEXTO_LINHA as T,
  TEXTO_PENDENCIA_LINHA,
  TEXTO_RECURSO_CRIADO,
} from "./textos-telefone";

// O cartão da linha de telefone (spec, seção 11.1), ao lado do cartão do WhatsApp
// no topo da área Ligações. Todos os estados ficam aqui, no topo:
// - sem linha: o texto, os requisitos com check e "Ativar linha", que abre a gaveta do formulário
//   (como o número chega: Zadarma, já escolhida num rascunho novo, Twilio ou outra operadora, AL1;
//   os campos de cada um; o nome da empresa com a prévia da abertura). Falta requisito: o atalho
//   para a Configuração;
// - ativando: a barra e os passos (na gaveta, quando a ativação saiu desta tela; no cartão, sempre);
// - ativa: o número, o provedor, "Hoje: 3 de 50 ligações de saída", quem atende, "Conferir linha" (a lista
//   da conferência abre no próprio cartão) e "Desativar linha", com a confirmação;
// - desativando, e com pendências (a lista e "Tentar de novo"; a eleven_manual com o texto do que
//   apagar e "Já apaguei"; a importacao_incerta com "Desistir da ativação" só depois de 15 minutos);
// - a edge desatualizada (U7 da revisão 3): só o aviso, nada liga.
// O atendente vê só a frase do estado. Sem o servidor da linha (indisponível), o cartão não aparece.
// A leitura que fica sem resposta não esconde o cartão: sem estado lido, ele diz "Sem leitura"; com
// estado, segue com ele e avisa, com "Ler de novo" (P3-11 da revisão do Sol no PR 3).
// Os segredos da gaveta (token e senhas) só ficam enquanto ela está aberta: fechar por qualquer
// caminho os apaga, e a falha que repete um deles aparece com o texto fixo do código (P3-12).

export { tf };

export const ID_TITULO_LINHA = "lg-h-linha";
const ID_TITULO_GAVETA_LINHA = "lg-h-gaveta-linha";

/**
 * No banco, enquanto a ativação desta tela corre, o cartão relê a linha neste intervalo: o passo da
 * barra é o que o servidor gravou (P3-5), e sem ele a barra gira sem passo marcado.
 */
const RELER_ATIVANDO_MS = 2500;
/** Na demo, o servidor responde na hora: os passos andam com este tempo cada. */
const PASSO_DEMO_MS = 700;

type AcaoLinha = "ativar" | "desativar" | "tentar" | "desistir" | "jaApaguei" | "conferir" | null;

/** O fim de um ciclo de linha nesta tela: a linha que saiu (null se não se sabe) e as sobras dele. */
type FimDoCiclo = { linhaId: string | null; sobras: SobraPossivel[] };

function esperar(ms: number): Promise<void> {
  return new Promise((ok) => setTimeout(ok, ms));
}

function focar(id: string) {
  setTimeout(() => document.getElementById(id)?.focus({ preventScroll: false }), 0);
}

/**
 * A conferência que abre (P3-23): a lista inteira rola para a área visível, acima do dock e da
 * consultora no celular (o scroll-padding da área), e o foco vai para o título dela sem rolar de novo.
 * P3-30: as ações do pé (Fechar a conferência, Desativar linha) entram junto. O pé rola com uma
 * margem de rolagem que cobre a lista acima dele: cabendo, lista e ações ficam à vista; sem caber,
 * o "nearest" mostra o começo da lista, e o Tab leva às ações.
 */
function mostrarConferencia() {
  setTimeout(() => {
    const titulo = document.getElementById("lg-linha-conferencia");
    const bloco = titulo?.parentElement;
    if (!titulo || !bloco) return;
    const reduzido = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const pe = bloco.nextElementSibling;
    const alvo = pe instanceof HTMLElement && pe.hasAttribute("data-lg-linha-pe") ? pe : null;
    if (alvo) {
      const acima = alvo.getBoundingClientRect().top - bloco.getBoundingClientRect().top;
      alvo.style.scrollMarginTop = `${Math.max(0, Math.round(acima))}px`;
    }
    (alvo ?? bloco).scrollIntoView?.({
      block: "nearest",
      behavior: reduzido ? "auto" : "smooth",
    });
    if (alvo) alvo.style.scrollMarginTop = "";
    titulo.focus({ preventScroll: true });
  }, 0);
}

/** O id do campo do formulário que um erro aponta (null = o erro fica no topo da gaveta). */
function idDoCampo(campo: CampoFormulario | undefined, r: RascunhoLinha): string | null {
  switch (campo) {
    case "numero":
      return "tf-numero";
    case "nomeEmpresa":
      return "tf-empresa";
    case "accountSid":
      return r.caminho === "twilio" ? "tf-sid" : null;
    case "authToken":
      return r.caminho === "twilio" ? "tf-token" : null;
    case "usuario":
      return r.caminho === "zadarma"
        ? "tf-ramal-usuario"
        : r.caminho === "generico"
          ? "tf-sip-usuario"
          : null;
    case "senha":
      return r.caminho === "zadarma"
        ? "tf-ramal-senha"
        : r.caminho === "generico"
          ? "tf-sip-senha"
          : null;
    case "endereco":
      return r.caminho === "generico" ? "tf-endereco" : null;
    case "transporte":
      return r.caminho === "generico" ? "tf-transporte" : null;
    case "cifraMidia":
      return r.caminho === "generico" ? "tf-cifra" : null;
    case "entrada":
      return r.caminho === "generico"
        ? r.entrada === "acl"
          ? "tf-acl"
          : "tf-digest-usuario"
        : null;
    default:
      return null;
  }
}

export interface ControleLinha {
  estado: EstadoLinhaTela | null;
  acao: AcaoLinha;
  /**
   * O passo da ativação que a gaveta e o cartão mostram (P3-22), a mesma fonte nos dois: no banco,
   * o que o servidor gravou; na demo, o tempo de mentira da ativação desta tela. -1 = nenhum passo
   * comprovado ainda (a barra gira sem marcar nenhum).
   */
  passo: number;
  erro: string | null;
  /**
   * A razão que uma ação devolveu e o cartão relido ainda não mostra (P3-21): a ligação presa, a
   * importação pendente. Fica até a leitura mostrar um próximo passo equivalente.
   */
  razao: string | null;
  falhaForm: FalhaLinha | null;
  rascunho: RascunhoLinha;
  setRascunho: (r: RascunhoLinha) => void;
  gaveta: boolean;
  abrirGaveta: () => void;
  fecharGaveta: () => void;
  dialogo: boolean;
  setDialogo: (v: boolean) => void;
  dialogoDesistir: boolean;
  setDialogoDesistir: (v: boolean) => void;
  /**
   * P3-40: as possíveis sobras que o Desativar devolveu ao apagar a linha. A linha apagada não as
   * guarda, então o cartão as mantém até a próxima ativação.
   */
  sobrasDoFim: SobraPossivel[];
  simular: boolean;
  setSimular: (v: boolean) => void;
  demo: boolean;
  diagnostico: ItemDiagnostico[] | null;
  fecharDiagnostico: () => void;
  ativar: () => void;
  desativar: () => void;
  tentarDeNovo: () => void;
  desistir: () => void;
  jaApaguei: () => void;
  conferir: () => void;
}

/** O estado e as ações do cartão da linha (só o admin age). */
export function useControleLinha(
  leitura: LeituraLinha,
  aoAvisar: (t: string, tom?: TomAvisoCurto) => void,
): ControleLinha {
  const acoes = useAcoesLinha();
  const demo = useModoDados() === "exemplo";
  const estado = leitura.estado;
  const [acao, setAcao] = useState<AcaoLinha>(null);
  const [passo, setPasso] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const [razao, setRazao] = useState<{ texto: string; desde: EstadoLinhaTela | null } | null>(null);
  const [falhaForm, setFalhaForm] = useState<FalhaLinha | null>(null);
  const [gaveta, setGaveta] = useState(false);
  const [dialogo, setDialogo] = useState(false);
  // v2.3: a linha que o cartão mostrava quando a confirmação do Desativar abriu (o servidor não age
  // sobre outra, se no meio a linha foi apagada e outra ativada)
  const alvoDesativar = useRef<string | null>(null);
  const [dialogoDesistir, setDialogoDesistir] = useState(false);
  // P3-44 e P3-48: o fim local de um ciclo de linha (a linha que saiu, pelo id quando se sabe, e as
  // possíveis sobras que a resposta trouxe). Ele pertence a esse ciclo: some com a prova da próxima
  // linha, mesmo vinda só de uma leitura (outra sessão ativou)
  const [fimDoCiclo, setFimDoCiclo] = useState<FimDoCiclo | null>(null);
  const [simular, setSimular] = useState(false);
  const [diagnostico, setDiagnostico] = useState<ItemDiagnostico[] | null>(null);
  const [rascunho, setRascunho] = useState<RascunhoLinha>(() =>
    rascunhoVazio(demo ? EMPRESA_EXEMPLO : ""),
  );
  // v2.1, item 6: o nome da empresa chega preenchido com o do Contexto (o mesmo do menu, tirado da
  // 1ª resposta do onboarding), e continua editável. Ele entra ao abrir a gaveta e, se o Contexto
  // chegar depois, com a gaveta aberta (revisão do PR #76); sempre só no campo vazio em que a pessoa
  // ainda não mexeu (apagado por ela, o campo fica vazio)
  const empresaOferta = useDados().useContextoAtual().dados?.empresa_oferta;
  const empresaDoContexto = empresaOferta ? nomeDaEmpresa({ empresa_oferta: empresaOferta }) : null;
  const empresaMexida = useRef(false);
  const preencherEmpresa = (nome: string | null) => {
    if (!nome || empresaMexida.current) return;
    setRascunho((r) => (r.nomeEmpresa.trim() ? r : { ...r, nomeEmpresa: nome }));
  };
  useEffect(() => {
    // preencherEmpresa só lê a ref e o setter estável
    if (gaveta) preencherEmpresa(empresaDoContexto);
  }, [gaveta, empresaDoContexto]);
  const vivo = useRef(true);
  // o estado lido mais recente (a razão de uma ação guarda o de quando ela respondeu, P3-21)
  const estadoAgora = useRef(estado);
  estadoAgora.current = estado;
  // a próxima linha (outro id, ou qualquer uma quando o id da que saiu não se sabe) encerra o ciclo:
  // as sobras dele nunca aparecem nem se juntam no cartão dela. A releitura sem linha no mesmo
  // ciclo e as funções velhas não são prova, e a lista fica
  const proximaLinha = !!fimDoCiclo && !!estado?.linha && estado.linha.id !== fimDoCiclo.linhaId;
  if (proximaLinha) setFimDoCiclo(null);
  const sobrasDoFim = proximaLinha ? [] : (fimDoCiclo?.sobras ?? []);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  // P3-21 e P3-29: a razão da ação sai quando uma leitura nova (não as funções velhas, que não
  // mostram pendências) mostra o equivalente, ou traz evidência de que a situação mudou (outra
  // situação, outra linha). O estado novo da mesma linha na mesma situação não a apaga
  if (
    razao &&
    estado &&
    estado !== razao.desde &&
    !leitura.funcoes &&
    (explica(estado, razao.texto) || mudou(razao.desde, estado))
  )
    setRazao(null);

  // P3-17: a releitura que tira a gaveta do cartão (sem_adaptador, funções velhas, sem leitura)
  // fecha a gaveta e limpa os segredos na mesma renderização; quando a linha voltar, o formulário
  // volta sem token nem senha. P3-27: também com a ativação no ar; o pedido já saiu com o
  // formulário conferido, e o cartão acompanha a resposta (a recusa vira o erro do cartão)
  const semGaveta = useRef(false);
  if (gaveta && !gavetaCabe(leitura)) {
    if (acao === "ativar") semGaveta.current = true;
    setGaveta(false);
    setFalhaForm(null);
    setRascunho((r) => semSegredos(r));
  }

  // Na demo, os passos andam com o tempo de mentira; no banco, o cartão relê a linha e mostra o passo
  // que o servidor gravou (sem um passo comprovado, a barra gira sem marcar nenhum)
  const lerLinha = leitura.ler;
  useEffect(() => {
    if (acao !== "ativar") return;
    const t = demo
      ? setInterval(
          () => setPasso((p) => Math.min(p + 1, PASSOS_ATIVACAO.length - 1)),
          PASSO_DEMO_MS,
        )
      : setInterval(lerLinha, RELER_ATIVANDO_MS);
    return () => clearInterval(t);
  }, [acao, demo, lerLinha]);

  // a recusa e a indisponibilidade (com a frase do motivo, P3-1) são erro; nunca sucesso
  const falhou = (r: ResultadoAcaoLinha): string | null =>
    r.ok ? null : "erro" in r ? r.mensagem : textoIndisponivel(r);

  /**
   * As falhas que não são erro do cartão, e sim um estado que ele relê e mostra: a espera de
   * com_pendencias (a ligação presa, AA2; a importação pendente, U4) e a ação enviada sem releitura
   * (P2-12, resultado_incerto). O aviso é curto; o "Veja o cartão" só na desativação (P3-21), e as
   * outras ações dizem a razão que veio. null = é erro mesmo.
   */
  const avisoDaFalha = (qual: AcaoLinha, r: ResultadoAcaoLinha): string | null => {
    if (r.ok || !("erro" in r)) return null;
    if (r.erro === "com_pendencias") return qual === "desativar" ? T.naoDesativou : r.mensagem;
    if (r.erro === "resultado_incerto") return T.resultadoIncerto;
    return null;
  };

  const rodar = async (
    qual: Exclude<AcaoLinha, null | "ativar" | "conferir">,
    fn: () => Promise<ResultadoAcaoLinha>,
    sucesso?: (e: EstadoLinhaTela) => { texto: string; tom: TomAvisoCurto } | null,
  ) => {
    if (acao) return;
    setErro(null);
    setDiagnostico(null);
    setAcao(qual);
    // a linha em que a ação começou: é o ciclo que ela pode encerrar
    const linhaId = estadoAgora.current?.linha?.id ?? null;
    if (demo) await esperar(900);
    const r = await fn();
    if (!vivo.current) return;
    setAcao(null);
    // P3-44 e P3-48: o fim comprovado de uma desmontagem (a resposta com `linha: null`), por qualquer
    // ação que a termine (o Desativar, o Tentar de novo, o Já apaguei, o Desistir da ativação): as
    // possíveis sobras desse fim, e só elas (sem sobras, a lista fica vazia), ficam no cartão até a
    // próxima linha, porque a linha apagada não as guarda mais
    if (r.ok && r.estado && r.estado.linha === null)
      setFimDoCiclo({ linhaId, sobras: sobrasDe(r.estado) });
    const aviso = avisoDaFalha(qual, r);
    const e = aviso ? null : falhou(r);
    // a razão da espera fica no cartão até a leitura mostrar o equivalente (P3-21); a ação que
    // falhou por outro motivo não a apaga (P3-29), e a que deu certo, sim
    if (!r.ok && "erro" in r && r.erro === "com_pendencias")
      setRazao({ texto: r.mensagem, desde: estadoAgora.current });
    else if (r.ok) setRazao(null);
    if (aviso) aoAvisar(aviso, "info");
    else if (e) setErro(e);
    // o aviso só com o estado que o servidor devolveu (P3-5); sem ele, o cartão relê e mostra
    else if (r.ok && r.estado && sucesso) {
      const t = sucesso(r.estado);
      if (t) aoAvisar(t.texto, t.tom);
    }
    focar(ID_TITULO_LINHA);
  };

  // P3-22: o passo da gaveta e do cartão sai daqui
  const passoLido =
    estado?.situacao === "ativando" && estado.passo ? PASSOS_ATIVACAO.indexOf(estado.passo) : -1;
  const razaoVisivel = razao && !(estado && !leitura.funcoes && explica(estado, razao.texto));

  return {
    estado,
    acao,
    passo: acao === "ativar" && demo ? passo : passoLido,
    erro,
    razao: razaoVisivel ? razao.texto : null,
    falhaForm,
    rascunho,
    setRascunho: (r) => {
      if (r.nomeEmpresa !== rascunho.nomeEmpresa) empresaMexida.current = true;
      setRascunho(r);
      // o erro de um campo some quando o campo muda; o geral fica até o próximo envio
      if (falhaForm?.campo) setFalhaForm(null);
    },
    gaveta,
    abrirGaveta: () => {
      setErro(null);
      setFalhaForm(null);
      // já na abertura, sem esperar o efeito (o campo não pisca vazio)
      preencherEmpresa(empresaDoContexto);
      setGaveta(true);
    },
    fecharGaveta: () => {
      if (acao === "ativar") return;
      setGaveta(false);
      setFalhaForm(null);
      setRascunho((r) => semSegredos(r));
      // o foco volta para quem abriu a gaveta (o Ativar linha); sem ele, para o título do cartão
      focar(document.getElementById("lg-linha-ativar") ? "lg-linha-ativar" : ID_TITULO_LINHA);
    },
    dialogo,
    setDialogo: (v) => {
      if (v) alvoDesativar.current = estado?.linha?.id ?? leitura.funcoes?.linhaId ?? null;
      setDialogo(v);
    },
    dialogoDesistir,
    setDialogoDesistir,
    sobrasDoFim,
    simular,
    setSimular,
    demo,
    diagnostico,
    fecharDiagnostico: () => {
      setDiagnostico(null);
      focar("lg-linha-conferir");
    },
    ativar: () => {
      if (acao) return;
      const montado = montarFormulario(rascunho);
      if (!montado.ok) {
        setFalhaForm(montado);
        const id = idDoCampo(montado.campo, rascunho);
        focar(id ?? "tf-gaveta-erro");
        return;
      }
      setFalhaForm(null);
      setErro(null);
      setRazao(null);
      setFimDoCiclo(null);
      setPasso(0);
      setAcao("ativar");
      semGaveta.current = false;
      void (async () => {
        if (demo) await esperar(PASSO_DEMO_MS * PASSOS_ATIVACAO.length);
        const r = await acoes.ativar(montado.formulario);
        if (!vivo.current) return;
        setAcao(null);
        if (r.ok) {
          setGaveta(false);
          setRascunho(rascunhoVazio(montado.formulario.nomeEmpresa));
          // "Linha ativada" só com a linha ativa no estado devolvido (P3-5); com pendências, o aviso
          // manda ver o cartão; sem estado, o cartão relê
          if (r.estado?.situacao === "ativa") aoAvisar(T.ativada);
          else if (r.estado?.linha) aoAvisar(T.ativadaPendente, "info");
          focar(ID_TITULO_LINHA);
          return;
        }
        // P2-12: a ativação foi enviada e a releitura falhou: ela pode ter andado, então a gaveta
        // fecha (sem os segredos) e o cartão relido mostra como a linha ficou
        if ("erro" in r && r.erro === "resultado_incerto") {
          setGaveta(false);
          setRascunho((x) => semSegredos(x));
          aoAvisar(T.resultadoIncerto, "info");
          focar(ID_TITULO_LINHA);
          return;
        }
        if ("erro" in r) {
          const mensagem = textoSeguroDaFalha(r, rascunho);
          // a gaveta sumiu no meio do envio (P3-27): a recusa fica no cartão, e o formulário
          // reabre pelo Ativar linha sem os segredos
          if (semGaveta.current) {
            setErro(mensagem);
            focar(ID_TITULO_LINHA);
            return;
          }
          setFalhaForm({ ...r, mensagem });
          focar(idDoCampo(r.campo, rascunho) ?? "tf-gaveta-erro");
          return;
        }
        // a telefonia sumiu no meio (sem adaptador ou funções velhas): a gaveta fecha com os segredos,
        // e o aviso diz o motivo (P3-1); o cartão relido mostra o resto
        setGaveta(false);
        setRascunho((x) => semSegredos(x));
        aoAvisar(textoIndisponivel(r), "info");
        focar(ID_TITULO_LINHA);
      })();
    },
    desativar: () => {
      setDialogo(false);
      void rodar(
        "desativar",
        () => acoes.desativar({ falhar: demo && simular, linhaId: alvoDesativar.current }),
        // "Linha desativada" só com a linha fora do estado devolvido (P3-5); com possíveis sobras,
        // o aviso manda conferir, e a lista fica no cartão (o rodar a guarda, P3-40 e P3-44)
        (e) => {
          if (e.linha)
            return e.situacao === "com_pendencias"
              ? { texto: T.desativadaPendente, tom: "info" }
              : null;
          return {
            texto: sobrasDe(e).length ? T.desativadaComSobras : T.desativada,
            tom: "ok",
          };
        },
      ).then(() => setSimular(false));
    },
    tentarDeNovo: () =>
      void rodar("tentar", () =>
        acoes.tentarDeNovo(estado?.linha?.id ?? null, estado?.situacao === "ativa"),
      ),
    desistir: () => {
      setDialogoDesistir(false);
      void rodar("desistir", () => acoes.desistir());
    },
    jaApaguei: () => void rodar("jaApaguei", () => acoes.jaApaguei()),
    conferir: () => {
      if (acao) return;
      setErro(null);
      // a razão fica (P3-29): só a leitura que a mostra, ou a que mostra outra situação, a tira
      setAcao("conferir");
      void acoes.conferir().then((r) => {
        if (!vivo.current) return;
        setAcao(null);
        if (r.ok) {
          setDiagnostico(r.itens);
          mostrarConferencia();
        } else if ("erro" in r && r.erro === "resultado_incerto")
          aoAvisar(T.resultadoIncerto, "info");
        else setErro("erro" in r ? r.mensagem : textoIndisponivel(r));
      });
    },
  };
}

/** A barra da ativação, igual à da Meta: enche até a metade do passo atual. */
function BarraLinha({ atual }: { atual: number }) {
  const n = PASSOS_ATIVACAO.length;
  const conhecido = atual >= 0;
  return (
    <div
      className={l.lgProgresso}
      role="progressbar"
      aria-label="Progresso da ativação da linha"
      aria-valuemin={0}
      aria-valuemax={n}
      aria-valuenow={conhecido ? atual : undefined}
      aria-valuetext={conhecido ? `Passo ${atual + 1} de ${n}` : "Ativando"}
      data-indeterminado={conhecido ? undefined : ""}
      style={{ "--lg-progresso": conhecido ? (atual + 0.5) / n : 0.35 } as CSSProperties}
    >
      <span />
    </div>
  );
}

function PassosLinha({ atual }: { atual: number }) {
  return (
    <ol className={c.cfReqs} aria-label="Passos da ativação da linha" aria-live="polite">
      {PASSOS_ATIVACAO.map((p, i) => {
        // sem um passo comprovado (atual < 0), nenhum aparece como feito nem em curso
        const est = atual < 0 ? "depois" : i < atual ? "ok" : i === atual ? "agora" : "depois";
        return (
          <li
            key={p}
            className={cx(c.cfReq, l.lgPasso)}
            data-estado={est}
            aria-current={est === "agora" ? "step" : undefined}
          >
            {est === "agora" ? (
              <span className={c.cfGiro} aria-hidden="true" />
            ) : (
              <Ic d={est === "ok" ? IC.ok : IC.pendente} tamanho="p" />
            )}
            <span>{TEXTOS_PASSOS[p]}</span>
            {est === "ok" && <span className={c.cfSr}> (feito)</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** Os clipes de quem ainda não tem o número na Zadarma, na ordem em que se faz. */
const CLIPES_PREPARO_ZADARMA: readonly IdClipe[] = [
  "zadarma-conta",
  "zadarma-recarga",
  "zadarma-numero",
  "zadarma-documentos",
];

/** Os clipes do desvio: o ramal que passa para a Nina e o número que chama o ramal. */
const CLIPES_DESVIO_ZADARMA: readonly IdClipe[] = ["zadarma-desvio", "zadarma-entrada"];

/** O endereço do desvio da Zadarma com o "Copiar" e, embaixo, os clipes de como desviar. */
export function DesvioZadarma({
  endereco,
  aoAvisar,
  semCopiar = false,
}: {
  endereco: string | null;
  aoAvisar: (t: string) => void;
  /** Sem o botão de copiar (o endereço de mentira do modo exemplo, no assistente). */
  semCopiar?: boolean;
}) {
  const copiar = async () => {
    if (!endereco) return;
    try {
      await navigator.clipboard.writeText(endereco);
      aoAvisar(G.copiado);
    } catch {
      aoAvisar(G.naoCopiou);
    }
  };
  return (
    <div className={tf.tfDesvio} data-tf-desvio="">
      <p>{G.desvio}</p>
      {endereco ? (
        <div className={tf.tfDesvioLinha}>
          <code>{endereco}</code>
          {semCopiar ? null : (
            <Botao variante="contorno" tamanho="compacto" onClick={() => void copiar()}>
              {G.copiar}
            </Botao>
          )}
        </div>
      ) : (
        <p>{G.desvioSemNumero}</p>
      )}
      {CLIPES_DESVIO_ZADARMA.some((id) => clipeDe(id, CLIPES_ONBOARDING)) ? (
        <div className={tf.tfDesvioClipes}>
          {CLIPES_DESVIO_ZADARMA.map((id) => (
            <VerOndeAchar key={id} id={id} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * O passo do CallerID no ramal da Zadarma, que só a pessoa faz no painel de lá: sem o número
 * escolhido, a Zadarma recusa as ligações de saída da Nina. Vai na gaveta, junto do ramal, e no
 * cartão da Zadarma do assistente. Não há como conferir daqui: é só o aviso.
 */
export function CallerIdZadarma() {
  return (
    <div className={l.lgGrupo} data-tf-callerid="">
      <h3 className={l.lgGrupoH}>{G.callerId}</h3>
      <p className={tf.tfNota}>{G.callerIdTexto}</p>
    </div>
  );
}

function nomeDoProvedor(e: EstadoLinhaTela): string {
  const ln = e.linha;
  if (!ln) return "";
  if (ln.provedor === "twilio") return "Twilio";
  return ln.preset === "zadarma" ? "Zadarma" : "Tronco SIP";
}

interface PropsCartao {
  leitura: LeituraLinha;
  controle: ControleLinha;
  aoAvisar: (t: string) => void;
}

/** O cabeçalho comum dos dois papéis. */
function Cabecalho({
  titulo,
  estado,
  numero,
}: {
  titulo: ReactNode;
  estado: ReactNode;
  numero?: boolean;
}) {
  return (
    <header className={c.cfBlkCab}>
      <span className={lista.linhaIcone} aria-hidden="true">
        <Ic d={ICX.telefone} tamanho="g" />
      </span>
      <div className={c.cfBlkTitulo}>
        <p className={c.cfMeta} id="lg-m-linha">
          {T.meta}
        </p>
        <h2 id={ID_TITULO_LINHA} tabIndex={-1} className={cx(c.cfBlkH, numero && tf.tfNumero)}>
          {titulo}
        </h2>
      </div>
      {estado}
    </header>
  );
}

/**
 * U5 e P3-6: o Atender mudou e o número ainda não confirmou o agente. O cartão mostra quem está
 * confirmado no número e, ao lado, o escolhido sendo aplicado ("aplicando Vendas no número"); com o
 * mesmo agente nos dois (ou sem escolhido), só "aplicando no número". null = nada pendente.
 */
export function aplicandoNoNumero(ln: LinhaNaTela): string | null {
  if (ln.atendePendente !== true) return null;
  const escolhido = ln.escolhido;
  if (escolhido && escolhido.agenteId !== ln.atende?.agenteId)
    return T.aplicandoAgente(escolhido.nome);
  return T.aplicando;
}

/** O ícone de cada item da conferência (o não verificado é neutro, P2-11). */
const ICONE_DIAGNOSTICO: Partial<Record<string, string>> = {
  ok: IC.ok,
  erro: IC.alerta,
  atencao: IC.triangulo,
  nao_verificado: IC.pendente,
};

/**
 * As pendências que são recursos para listar. A vez ocupada e a ligação presa (AA2) são motivos de
 * espera, e vão no texto.
 */
const fora = (p: PendenciaLinha) => p !== "vez_ocupada" && p !== "ligacao_presa";

/**
 * O estado lido já mostra a razão que a ação devolveu (P3-21): a ligação presa, a importação
 * pendente, ou outra espera de com_pendencias no cartão de pendências.
 */
function explica(e: EstadoLinhaTela, razao: string): boolean {
  if (razao === msgLinha.ligacaoPresa().mensagem) return e.pendencias.includes("ligacao_presa");
  if (razao === msgLinha.importacaoPendente().mensagem)
    return e.pendencias.includes("importacao_incerta");
  return e.situacao === "com_pendencias";
}

/**
 * A leitura traz evidência de que a razão já não vale (P3-29): outra situação ou outra linha que a
 * do estado de quando a ação respondeu. Sem esse estado, qualquer leitura nova vale.
 */
function mudou(antes: EstadoLinhaTela | null, agora: EstadoLinhaTela): boolean {
  if (!antes) return true;
  return (
    antes.situacao !== agora.situacao || (antes.linha?.id ?? null) !== (agora.linha?.id ?? null)
  );
}

/** O nome de uma pendência; a que a tela não conhece (de um servidor mais novo) tem o nome geral. */
function nomeDaPendencia(p: PendenciaLinha): string {
  return (TEXTO_PENDENCIA_LINHA as Partial<Record<string, string>>)[p] ?? T.pendenciaOutra;
}

/**
 * A razão que a última ação devolveu e o cartão relido ainda não mostra (P3-21): uma espera, e não
 * um erro, por isso o tom neutro, com o relógio.
 */
function AvisoRazao({ razao }: { razao: string | null }) {
  return razao ? (
    <div data-lg-linha-razao="">
      <AvisoCartao tom="info" icone={ICX.relogio} papel="status">
        <span>{razao}</span>
      </AvisoCartao>
    </div>
  ) : null;
}

/**
 * AI3 e AJ3: um recurso que talvez exista na ElevenLabs, pelo tipo e, quando vêm no dado, o nome
 * do pedido, a marca e o id. A tela não diz onde a marca está (o `campo` do contrato é só
 * informativo): mostra só o que veio, sem presumir onde procurar. P3-45: a marca que já está
 * inteira no nome não se repete; o nome vai como veio.
 */
function detalhesDoRecurso(r: RecursoIncerto): [string, string][] {
  const detalhes: [string, string][] = [];
  if (r.nome) detalhes.push([T.detalheNome, r.nome]);
  if (r.marca && !r.nome?.includes(r.marca)) detalhes.push([T.detalheMarca, r.marca]);
  if (r.id) detalhes.push([T.detalheId, r.id]);
  return detalhes;
}

function RecursoIncertoNaTela({ r, outro }: { r: RecursoIncerto; outro: string }) {
  return (
    <>
      {r.tipo ? TEXTO_RECURSO_CRIADO[r.tipo] : outro}
      {detalhesDoRecurso(r).map(([rotulo, valor]) => (
        <Fragment key={rotulo}>
          {" · "}
          {rotulo} <span className={c.cfMono}>{valor}</span>
        </Fragment>
      ))}
    </>
  );
}

/**
 * P3-40: o mesmo recurso numa frase (o diálogo do Desistir), com os mesmos campos do cartão:
 * "o aviso de fim da ligação (marca nina-7f3a91)".
 */
function textoDoRecurso(r: RecursoIncerto, outro: string): string {
  const base = r.tipo ? TEXTO_RECURSO_CRIADO[r.tipo] : outro;
  const detalhes = detalhesDoRecurso(r)
    .map(([rotulo, valor]) => `${rotulo} ${valor}`)
    .join(", ");
  return `${base.charAt(0).toLowerCase()}${base.slice(1)}${detalhes ? ` (${detalhes})` : ""}`;
}

/**
 * AI3: o que talvez tenha sobrado na ElevenLabs depois de desistir de uma criação incerta, e o que
 * o Desativar devolveu ao apagar a linha (P3-40).
 */
function AvisoSobras({ sobras }: { sobras: SobraPossivel[] }) {
  if (sobras.length === 0) return null;
  return (
    <div data-lg-sobras="">
      <AvisoCartao tom="atencao" icone={IC.triangulo} titulo={T.sobrasTitulo}>
        {sobras.map((x, i) => (
          <span key={`${i}-${x.marca ?? x.nome ?? x.id ?? ""}`} data-lg-sobra={x.tipo ?? ""}>
            <RecursoIncertoNaTela r={x} outro={T.sobraOutra} />
          </span>
        ))}
        <span className={c.cfAvisoMeta}>{T.sobrasDica}</span>
      </AvisoCartao>
    </div>
  );
}

/** O aviso final da Twilio (o número saiu da ElevenLabs), em todo estado que o traz. */
function AvisoTwilio({ estado }: { estado: EstadoLinhaTela }) {
  return estado.avisoTwilio ? (
    <AvisoCartao tom="info" icone={ICX.info}>
      <span data-lg-aviso-twilio="">{T.avisoTwilio}</span>
    </AvisoCartao>
  ) : null;
}

/**
 * O cartão do atendente: só a frase do estado, sem botão de admin. A leitura que falhou não vira
 * "não está ativa": sem estado lido, ele diz que não deu para ler; com estado, segue com ele. Nos
 * dois casos, "Ler de novo" (P3-11).
 */
export function CartaoLinhaAtendente({ leitura }: { leitura: LeituraLinha }) {
  const e = leitura.estado;
  const semLeitura = !e && !leitura.funcoes && (!!leitura.falha || leitura.semResposta);
  if (leitura.disponivel === false) return null;
  if (!e && !leitura.funcoes && !semLeitura) return null;
  const ativa = !leitura.funcoes && e?.situacao === "ativa" && !!e.linha;
  const frase = leitura.funcoes
    ? T.edgeAtendente
    : semLeitura
      ? T.semLeitura
      : ativa
        ? T.atendenteAtiva(e!.linha!.numero)
        : T.atendenteSem;
  const reler = semLeitura || (!!e && leitura.semResposta);
  return (
    <section
      id="lg-linha"
      className={cx(c.cfCartao, c.cfBlk)}
      aria-labelledby={`lg-m-linha ${ID_TITULO_LINHA}`}
      data-situacao={e?.situacao}
      data-papel="atendente"
    >
      <Cabecalho
        titulo={T.titulo}
        estado={
          leitura.funcoes || semLeitura ? null : (
            <LinhaEstado tom={ativa ? "ok" : undefined} icone={ativa ? IC.ok : IC.pendente}>
              {ativa ? T.ativa : T.desligada}
            </LinhaEstado>
          )
        }
      />
      <p className={c.cfApoio}>{frase}</p>
      {reler ? <AvisoReler semEstado={semLeitura} lendo={leitura.lendo} ler={leitura.ler} /> : null}
    </section>
  );
}

/** A leitura falhou: o aviso e o "Ler de novo" (sem estado lido, ou com o último estado lido). */
function AvisoReler({
  semEstado,
  lendo,
  ler,
}: {
  semEstado: boolean;
  lendo: boolean;
  ler: () => void;
}) {
  return (
    <div className={cx(c.cfBlkPe, tf.tfPe)} data-lg-linha-reler="">
      {semEstado ? null : <p className={tf.tfNota}>{T.semAtualizar}</p>}
      <div className={cx(c.cfDir, tf.tfAcoes)}>
        <Botao variante="contorno" carregando={lendo} onClick={ler}>
          {T.lerDeNovo}
        </Botao>
      </div>
    </div>
  );
}

/**
 * O cartão mostra a gaveta do "Ativar linha" só no ramo com o estado lido: sem a telefonia, com as
 * funções velhas ou sem leitura, ela não existe (P3-17). Os retornos do CartaoLinha seguem isto.
 */
function gavetaCabe(
  l: Pick<LeituraLinha, "disponivel" | "semResposta" | "funcoes" | "estado">,
): boolean {
  if (l.disponivel === false) return false;
  if (l.disponivel === null && !l.semResposta) return false;
  return !l.funcoes && !!l.estado;
}

/** O cartão do admin, com todos os estados (o atendente usa CartaoLinhaAtendente). */
export function CartaoLinha({ leitura, controle, aoAvisar }: PropsCartao) {
  const { estado, acao, passo, erro, demo, simular, setSimular, diagnostico, dialogo, setDialogo } =
    controle;
  // sem a telefonia (sem_adaptador), ou lendo pela primeira vez: nada; sem resposta, o "Sem leitura"
  if (leitura.disponivel === false) return null;
  if (leitura.disponivel === null && !leitura.semResposta) return null;

  // T31 e U7: com as funções do servidor velhas, o cartão inteiro vira o aviso, sem botões; com a
  // linha gravada, o título é o número dela
  // P3-1: com a linha gravada, o admin ainda tem a saída de emergência (o Desativar não confere a
  // edge), com a confirmação e o erro à vista; nada mais
  if (leitura.funcoes) {
    const f = leitura.funcoes;
    const [tituloDlg, textoDlg] = CONFIRMAR_DESATIVAR.split("? ");
    return (
      <section
        id="lg-linha"
        className={cx(c.cfCartao, c.cfBlk)}
        aria-labelledby={`lg-m-linha ${ID_TITULO_LINHA}`}
        aria-busy={acao === "desativar" || undefined}
        data-funcoes="velhas"
        data-situacao={f.situacao ?? undefined}
      >
        <Cabecalho
          titulo={acao === "desativar" ? T.desativando : (f.numero ?? T.titulo)}
          numero={!!f.numero && acao !== "desativar"}
          estado={
            acao === "desativar" ? (
              <LinhaEstado icone="" girando>
                Desativando
              </LinhaEstado>
            ) : (
              <LinhaEstado tom="atencao" icone={IC.triangulo}>
                Indisponível
              </LinhaEstado>
            )
          }
        />
        {erro && (
          <AvisoCartao tom="erro" icone={IC.alerta} papel="alert">
            <span>{erro}</span>
          </AvisoCartao>
        )}
        <AvisoRazao razao={controle.razao} />
        <AvisoCartao tom="atencao" icone={IC.triangulo}>
          <span>{f.mensagem}</span>
        </AvisoCartao>
        {/* P3-44: o Desativar de emergência que apagou a linha deixa as possíveis sobras à vista */}
        <AvisoSobras sobras={controle.sobrasDoFim} />
        {f.podeDesativar && f.numero ? (
          <>
            <p className={c.cfApoio}>{T.emergencia}</p>
            <div className={cx(c.cfBlkPe, tf.tfPe)}>
              <div className={cx(c.cfDir, tf.tfAcoes)}>
                <Botao
                  id="lg-linha-desativar"
                  variante="perigo"
                  className={cx(c.cfBtnC, c.cfPerigoLeve)}
                  carregando={acao === "desativar"}
                  disabled={acao !== null}
                  onClick={() => setDialogo(true)}
                >
                  {T.desativar}
                </Botao>
              </div>
            </div>
          </>
        ) : null}
        {dialogo && (
          <DialogoConfirmar
            titulo={`${tituloDlg}?`}
            texto={textoDlg ?? ""}
            acao={T.desativar}
            aoCancelar={() => {
              setDialogo(false);
              focar("lg-linha-desativar");
            }}
            aoConfirmar={controle.desativar}
          />
        )}
      </section>
    );
  }

  if (!estado) {
    if (!leitura.falha && !leitura.semResposta) return null;
    return (
      <section
        id="lg-linha"
        className={cx(c.cfCartao, c.cfBlk)}
        aria-labelledby={`lg-m-linha ${ID_TITULO_LINHA}`}
      >
        <Cabecalho
          titulo={T.titulo}
          estado={
            <LinhaEstado tom="atencao" icone={IC.triangulo}>
              Sem leitura
            </LinhaEstado>
          }
        />
        <AvisoCartao tom="atencao" icone={IC.triangulo}>
          <span>{leitura.falha?.mensagem || T.semLeitura}</span>
        </AvisoCartao>
        <div className={cx(c.cfBlkPe, tf.tfPe)}>
          <div className={cx(c.cfDir, tf.tfAcoes)}>
            <Botao variante="contorno" carregando={leitura.lendo} onClick={leitura.ler}>
              {T.lerDeNovo}
            </Botao>
          </div>
        </div>
      </section>
    );
  }

  const situacao = estado.situacao;
  const ativando = acao === "ativar" || situacao === "ativando";
  // o passo comprovado pelo servidor (P3-5), o mesmo da gaveta (P3-22)
  const passoAtual = passo;
  const desativando = acao === "desativar" || situacao === "desativando";
  const ocupado = acao !== null;
  const antes = situacao === "indisponivel" || situacao === "pronta";
  const ln = estado.linha;

  let titulo: ReactNode = T.titulo;
  let linhaEst: { texto: string; tom?: Tom; icone: string; girando?: boolean } = {
    texto: "Desligada",
    icone: IC.pendente,
  };
  if (ativando) {
    titulo = T.ativando;
    linhaEst = { texto: "Ativando", icone: "", girando: true };
  } else if (desativando) {
    titulo = T.desativando;
    linhaEst = { texto: "Desativando", icone: "", girando: true };
  } else if (situacao === "ativa" && ln) {
    titulo = ln.numero;
    linhaEst = { texto: T.ativa, tom: "ok", icone: IC.ok };
  } else if (situacao === "com_pendencias") {
    // a ativação que não terminou (abandonada, a importação incerta, quem atende sem confirmar ou a
    // linha que nunca ficou ativa) ou a desativação que deixou sobras
    const daAtivacao =
      !estado.pendencias.includes("ligacao_presa") &&
      (!!estado.abandonada ||
        estado.pendencias.includes("importacao_incerta") ||
        estado.pendencias.includes("atende") ||
        estado.pendencias.includes("funcoes_velhas") ||
        !ln?.ativadaEm);
    // AI3: a criação incerta de uma linha que já estava ativa (a sincronia dos gêmeos) não é uma
    // desativação
    titulo = daAtivacao
      ? T.ativacaoIncompleta
      : criacaoIncertaDe(estado) && !estado.pendencias.includes("ligacao_presa")
        ? T.criacaoSemResposta
        : T.desativacaoIncompleta;
    linhaEst = { texto: "Com pendências", tom: "atencao", icone: IC.triangulo };
  } else if (situacao === "pronta") {
    linhaEst = { texto: "Pronta para ativar", icone: IC.pendente };
  }

  const pendencias = situacao === "com_pendencias" ? estado.pendencias : [];
  const elevenManual = pendencias.includes("eleven_manual");
  const incerta = pendencias.includes("importacao_incerta");
  // AI3 e P3-38: a criação sem desfecho, em qualquer situação da linha (na ativa, a sincronia dos
  // gêmeos a deixa sem tirar a linha de ativa), com o Tentar de novo e o Desistir (que deixa o
  // recurso como possível sobra). A importação incerta vem antes: o Desistir dela é o da ativação
  const criacao =
    ativando || desativando || incerta || (situacao !== "ativa" && situacao !== "com_pendencias")
      ? null
      : criacaoIncertaDe(estado);
  // a criação só se desiste com o `podeDesistir` verdadeiro do contrato (passou o prazo do pedido e
  // a ativação não está viva); sem ele, só o Tentar de novo
  const desisteCriacao = criacao?.podeDesistir === true;
  const podeDesistir = (incerta && !!estado.podeDesistir) || (desisteCriacao && !incerta);
  const funcoesVelhas = pendencias.includes("funcoes_velhas");
  // a desmontagem achou a vez com a troca de quem atende (W3): nada saiu, e o Tentar de novo espera
  const vezOcupada = pendencias.includes("vez_ocupada");
  // a desativação parou numa ligação presa (AA2): nada saiu, e o Tentar de novo desativa de novo
  const presa = pendencias.includes("ligacao_presa");
  // a criação incerta vinda só pelo campo também entra na lista (P3-38)
  const recursos: PendenciaLinha[] = [
    ...(criacao && !pendencias.includes(PENDENCIA_CRIACAO_INCERTA)
      ? [PENDENCIA_CRIACAO_INCERTA]
      : []),
    ...pendencias.filter(fora),
  ];
  // o Atender que falhou de vez no telefone (P2-2): "Telefone: não apontou para Vendas" e o Tentar
  // de novo; o erro que continua (AB1, P3-32) fica "aplicando". O cartão é só do canal do telefone:
  // o WhatsApp que falhou fica na aba Agentes (spec, 11.1; P3-37)
  const semAtender =
    situacao === "ativa" && ln ? canaisSemAtender(ln).filter((k) => k === "telefone") : [];
  // o "aplicando no número" é o canal do telefone (P3-32): o WhatsApp pendente não o mostra
  const aplicando =
    situacao === "ativa" && ln && atenderNoCanal(ln, "telefone") === "aplicando"
      ? aplicandoNoNumero(ln)
      : null;
  // o Tentar de novo da linha ativa: com o canal que falhou, ou quando a conferência manda usar
  const tentarAtende =
    semAtender.length > 0 ||
    !!diagnostico?.some((i) => i.id === "atende" && i.estado === "atencao");
  const [tituloDlg, textoDlg] = CONFIRMAR_DESATIVAR.split("? ");

  return (
    <section
      id="lg-linha"
      className={cx(c.cfCartao, c.cfBlk)}
      data-situacao={ativando ? "ativando" : desativando ? "desativando" : situacao}
      aria-labelledby={`lg-m-linha ${ID_TITULO_LINHA}`}
      aria-busy={ocupado || undefined}
    >
      <Cabecalho
        titulo={titulo}
        numero={situacao === "ativa" && !ativando && !desativando}
        estado={
          <LinhaEstado tom={linhaEst.tom} icone={linhaEst.icone} girando={linhaEst.girando}>
            {linhaEst.texto}
          </LinhaEstado>
        }
      />

      {erro && (
        <AvisoCartao tom="erro" icone={IC.alerta} papel="alert">
          <span>{erro}</span>
        </AvisoCartao>
      )}
      <AvisoRazao razao={controle.razao} />

      {leitura.semResposta ? (
        <AvisoCartao tom="atencao" icone={IC.triangulo}>
          <span>{T.semAtualizar}</span>
          <Botao
            variante="discreto"
            tamanho="compacto"
            carregando={leitura.lendo}
            data-lg-linha-reler=""
            onClick={leitura.ler}
          >
            {T.lerDeNovo}
          </Botao>
        </AvisoCartao>
      ) : null}
      <AvisoSobras sobras={juntarSobras(sobrasDe(estado), controle.sobrasDoFim)} />

      {ativando ? (
        <>
          <BarraLinha atual={passoAtual} />
          <PassosLinha atual={passoAtual} />
        </>
      ) : desativando ? (
        <p className={c.cfApoio}>
          Apagando o número, os agentes e as ferramentas da linha na ElevenLabs.
        </p>
      ) : antes ? (
        <>
          <p className={c.cfApoio}>{T.semLinha}</p>
          <AvisoTwilio estado={estado} />
          <ul className={c.cfReqs} aria-label="O que a linha precisa">
            <li className={c.cfReq} data-estado={estado.requisitos.chaveVoz ? "ok" : "falta"}>
              <Ic d={estado.requisitos.chaveVoz ? IC.ok : IC.pendente} tamanho="p" />
              <span>{T.requisitoChave}</span>
              <span className={c.cfSr}>
                {estado.requisitos.chaveVoz ? " (pronto)" : " (falta)"}
              </span>
            </li>
            <li className={c.cfReq} data-estado={estado.requisitos.vozEscolhida ? "ok" : "falta"}>
              <Ic d={estado.requisitos.vozEscolhida ? IC.ok : IC.pendente} tamanho="p" />
              <span>{T.requisitoVoz}</span>
              <span className={c.cfSr}>
                {estado.requisitos.vozEscolhida ? " (pronto)" : " (falta)"}
              </span>
            </li>
          </ul>
          <div className={cx(c.cfBlkPe, tf.tfPe)}>
            <div className={cx(c.cfDir, tf.tfAcoes)}>
              {situacao === "pronta" ? (
                <Botao id="lg-linha-ativar" disabled={ocupado} onClick={controle.abrirGaveta}>
                  {T.ativar}
                </Botao>
              ) : (
                <AtalhoArea para="/app/configuracao" variante="discreto" tamanho="compacto">
                  Abrir a Configuração
                </AtalhoArea>
              )}
            </div>
          </div>
        </>
      ) : situacao === "ativa" && ln ? (
        <>
          <ul className={tf.tfDados} aria-label="A linha hoje">
            <li>{nomeDoProvedor(estado)}</li>
            <li>{T.hoje(ln.hoje.feitas, ln.hoje.teto)}</li>
            <li>
              {T.atende(ln.atende?.nome ?? null)}
              {aplicando ? (
                <span data-lg-aplicando="">
                  {" · "}
                  {aplicando}
                </span>
              ) : null}
              {semAtender.map((k) => (
                <span key={k} data-lg-sem-atender={k}>
                  {" · "}
                  {TEXTO_CANAL[k]}: {naoApontou(ln.escolhido?.nome ?? "")}
                </span>
              ))}
            </li>
            {ln.ativadaEm ? <li>{T.desde(dataCurta(ln.ativadaEm, true))}</li> : null}
          </ul>
          {ln.desvioSip ? <DesvioZadarma endereco={ln.desvioSip} aoAvisar={aoAvisar} /> : null}
          {criacao ? (
            <div data-lg-criacao-incerta="">
              <AvisoCartao tom="atencao" icone={IC.triangulo} titulo={T.criacaoSemResposta}>
                <span>{T.criacaoIncerta}</span>
                <span data-lg-criacao-recurso="">
                  <RecursoIncertoNaTela r={criacao} outro={T.criandoOutro} />
                </span>
                <span className={c.cfTrocaPendente}>
                  <Botao
                    id="lg-linha-tentar"
                    variante="contorno"
                    carregando={acao === "tentar"}
                    disabled={ocupado}
                    onClick={controle.tentarDeNovo}
                  >
                    {T.tentarDeNovo}
                  </Botao>
                  {desisteCriacao ? (
                    <Botao
                      id="lg-linha-desistir"
                      variante="perigo"
                      className={cx(c.cfBtnC, c.cfPerigoLeve)}
                      carregando={acao === "desistir"}
                      disabled={ocupado}
                      onClick={() => controle.setDialogoDesistir(true)}
                    >
                      {T.desistirCriacao}
                    </Botao>
                  ) : null}
                </span>
              </AvisoCartao>
            </div>
          ) : null}
          {diagnostico ? (
            <div className={tf.tfHorario}>
              <h3 id="lg-linha-conferencia" tabIndex={-1} className={tf.tfSubH}>
                {T.conferida}
              </h3>
              <ul className={c.cfReqs} aria-labelledby="lg-linha-conferencia">
                {diagnostico.map((i) => (
                  <li
                    key={i.id}
                    className={c.cfReq}
                    data-estado={
                      i.estado === "ok" ? "ok" : i.estado === "nao_verificado" ? "depois" : "falta"
                    }
                    data-diagnostico={i.estado}
                  >
                    <Ic d={ICONE_DIAGNOSTICO[i.estado] ?? IC.triangulo} tamanho="p" />
                    <span>{i.texto}</span>
                    {i.estado === "nao_verificado" ? (
                      <span className={c.cfSr}> ({T.naoVerificado})</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className={cx(c.cfBlkPe, tf.tfPe)} data-lg-linha-pe="">
            {demo ? (
              <label className={c.cfSim} htmlFor="lg-linha-sim">
                <input
                  id="lg-linha-sim"
                  type="checkbox"
                  checked={simular}
                  disabled={ocupado}
                  onChange={(ev) => setSimular(ev.target.checked)}
                />
                <span>{T.simularFalha}</span>
              </label>
            ) : null}
            <div className={cx(c.cfDir, tf.tfAcoes)}>
              {tentarAtende && !criacao ? (
                <Botao
                  id="lg-linha-tentar"
                  variante="contorno"
                  carregando={acao === "tentar"}
                  disabled={ocupado}
                  onClick={controle.tentarDeNovo}
                >
                  {T.tentarDeNovo}
                </Botao>
              ) : null}
              {diagnostico ? (
                <Botao variante="discreto" onClick={controle.fecharDiagnostico}>
                  Fechar a conferência
                </Botao>
              ) : (
                <Botao
                  id="lg-linha-conferir"
                  variante="contorno"
                  carregando={acao === "conferir"}
                  disabled={ocupado}
                  onClick={controle.conferir}
                >
                  {acao === "conferir" ? "Conferindo…" : T.conferir}
                </Botao>
              )}
              <Botao
                id="lg-linha-desativar"
                variante="perigo"
                className={cx(c.cfBtnC, c.cfPerigoLeve)}
                disabled={ocupado}
                onClick={() => setDialogo(true)}
              >
                {T.desativar}
              </Botao>
            </div>
          </div>
        </>
      ) : situacao === "com_pendencias" ? (
        <>
          <p
            className={c.cfApoio}
            data-lg-vez-ocupada={vezOcupada && !presa ? "" : undefined}
            data-lg-ligacao-presa={presa ? "" : undefined}
          >
            {presa
              ? `${msgLinha.ligacaoPresa().mensagem} ${T.presaEnquanto}`
              : vezOcupada
                ? msgLinha.atendeEmAndamento().mensagem
                : incerta
                  ? T.importacaoIncerta
                  : funcoesVelhas
                    ? T.pendenciasFuncoesVelhas
                    : criacao
                      ? T.criacaoIncerta
                      : recursos.length === 1 && recursos[0] === "atende"
                        ? T.pendenciaAtende
                        : estado.abandonada
                          ? T.pendenciasAbandonada
                          : T.pendenciasDesativacao}
          </p>
          {recursos.length > 0 && (
            <ul className={c.cfReqs} aria-label="O que ficou para trás">
              {recursos.map((p) => (
                <li key={p} className={c.cfReq} data-estado="falta">
                  <Ic d={IC.triangulo} tamanho="p" />
                  <span>
                    {p === PENDENCIA_CRIACAO_INCERTA && criacao ? (
                      <RecursoIncertoNaTela r={criacao} outro={T.criandoOutro} />
                    ) : (
                      nomeDaPendencia(p)
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <AvisoTwilio estado={estado} />
          {elevenManual && estado.textoManual ? (
            <AvisoCartao tom="atencao" icone={IC.triangulo}>
              <span>{estado.textoManual}</span>
            </AvisoCartao>
          ) : null}
          {incerta && !estado.podeDesistir ? <p className={c.cfApoio}>{T.desistirDepois}</p> : null}
          <div className={cx(c.cfBlkPe, tf.tfPe)}>
            <div className={cx(c.cfDir, tf.tfAcoes)}>
              {podeDesistir ? (
                <Botao
                  id="lg-linha-desistir"
                  variante="perigo"
                  className={cx(c.cfBtnC, c.cfPerigoLeve)}
                  carregando={acao === "desistir"}
                  disabled={ocupado}
                  onClick={() => controle.setDialogoDesistir(true)}
                >
                  {incerta ? T.desistir : T.desistirCriacao}
                </Botao>
              ) : null}
              {/* P3-39: o Já apaguei é da limpeza à mão; a criação incerta continua com o Tentar de
                  novo, que procura de novo, mesmo junto da eleven_manual */}
              {elevenManual ? (
                <Botao
                  variante="contorno"
                  carregando={acao === "jaApaguei"}
                  disabled={ocupado}
                  onClick={controle.jaApaguei}
                >
                  {T.jaApaguei}
                </Botao>
              ) : null}
              {!elevenManual || criacao ? (
                <Botao
                  id="lg-linha-tentar"
                  variante="contorno"
                  carregando={acao === "tentar"}
                  disabled={ocupado}
                  onClick={controle.tentarDeNovo}
                >
                  {T.tentarDeNovo}
                </Botao>
              ) : null}
            </div>
          </div>
        </>
      ) : null}

      <GavetaLinha controle={controle} aoAvisar={aoAvisar} />

      {controle.dialogoDesistir && (
        <DialogoConfirmar
          titulo={T.desistirTitulo}
          texto={
            criacao && !incerta
              ? T.desistirCriacaoTexto(textoDoRecurso(criacao, T.criandoOutro))
              : T.desistirTexto
          }
          acao={criacao && !incerta ? T.desistirCriacao : T.desistir}
          aoCancelar={() => {
            controle.setDialogoDesistir(false);
            focar("lg-linha-desistir");
          }}
          aoConfirmar={controle.desistir}
        />
      )}

      {dialogo && (
        <DialogoConfirmar
          titulo={`${tituloDlg}?`}
          texto={textoDlg ?? ""}
          acao={T.desativar}
          aoCancelar={() => {
            setDialogo(false);
            focar("lg-linha-desativar");
          }}
          aoConfirmar={controle.desativar}
        />
      )}
    </section>
  );
}

/* ---------- a gaveta do "Ativar linha" ---------- */

// A ordem é a da AL1 (spec, seção 1, item 4): o tronco SIP, com a Zadarma, primeiro
// e já escolhido num rascunho novo (CAMINHO_PADRAO); a Twilio depois; a outra operadora, dentro do
// SIP, por último. Ao retomar um rascunho, a escolha de antes fica, e só os segredos saem (desvio 22).
const CAMINHOS: readonly { id: CaminhoLinha; nome: string; dica: string }[] = [
  { id: "zadarma", nome: G.sip, dica: G.sipDica },
  { id: "twilio", nome: G.twilio, dica: G.twilioDica },
];

function erroDe(f: FalhaLinha | null, campo: CampoFormulario): string | undefined {
  return f?.campo === campo ? f.mensagem : undefined;
}

/**
 * A gaveta "Ativar linha": o formulário do número e, enviando, os passos da ativação. O cartão a
 * mostra; o assistente "Configurar ligações" (assistente/) abre a mesma, sem o cartão por baixo.
 */
export function GavetaLinha({
  controle,
  aoAvisar,
}: {
  controle: ControleLinha;
  aoAvisar: (t: string) => void;
}) {
  const { rascunho: r, setRascunho, falhaForm, acao, passo, gaveta } = controle;
  const base = useId();
  const ativando = acao === "ativar";
  const mudar = <K extends keyof RascunhoLinha>(k: K, v: RascunhoLinha[K]) =>
    setRascunho({ ...r, [k]: v });
  const sip = r.caminho === "zadarma" || r.caminho === "generico";
  // o erro que não é de um campo visível fica no topo da gaveta
  const geral = falhaForm && !idDoCampo(falhaForm.campo, r) ? falhaForm.mensagem : null;
  const digitos = digitosDaLinha(r.numero);

  return (
    <Gaveta
      aberta={gaveta}
      aoFechar={controle.fecharGaveta}
      largura={560}
      rotulo={G.rotulo}
      className={l.lgEditorGaveta}
    >
      <div className={l.lgEditor} data-lg-gaveta="linha" aria-busy={ativando || undefined}>
        <div className={l.lgEditorCab}>
          <h2 id={ID_TITULO_GAVETA_LINHA} className={l.lgEditorH} tabIndex={-1}>
            {ativando ? T.ativando : G.titulo}
          </h2>
          {/* durante a ativação, nada fecha a gaveta (nem o Esc): o X sai junto (P3-10) */}
          {ativando ? null : <FecharGaveta aoFechar={controle.fecharGaveta} />}
        </div>
        <div className={l.lgEditorCorpo}>
          {ativando ? (
            <>
              <BarraLinha atual={passo} />
              <PassosLinha atual={passo} />
            </>
          ) : (
            <>
              {geral ? (
                <div id="tf-gaveta-erro" tabIndex={-1}>
                  <Aviso tom="erro" compacto>
                    {geral}
                  </Aviso>
                </div>
              ) : null}

              <fieldset className={l.lgGrupo} data-tf-caminho="">
                <legend className={l.lgGrupoH}>{G.passo1}</legend>
                <div className={l.lgOpcoes} data-colunas="">
                  {CAMINHOS.map((o, i) => (
                    <label key={o.id} className={l.lgOpcao}>
                      <input
                        type="radio"
                        name={`${base}-caminho`}
                        value={o.id}
                        data-autofocus={i === 0 ? "" : undefined}
                        checked={o.id === "twilio" ? r.caminho === "twilio" : sip}
                        onChange={() =>
                          mudar(
                            "caminho",
                            o.id === "twilio"
                              ? "twilio"
                              : r.caminho === "generico"
                                ? "generico"
                                : "zadarma",
                          )
                        }
                      />
                      <span className={l.lgOpcaoTexto}>
                        <span className={l.lgOpcaoNome}>{o.nome}</span>
                        <span className={l.lgOpcaoLinha}>{o.dica}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {sip ? (
                <fieldset className={l.lgGrupo} data-tf-operadora="">
                  <legend className={l.lgGrupoH}>Operadora</legend>
                  <div className={l.lgOpcoes} data-colunas="">
                    {(["zadarma", "generico"] as const).map((o) => (
                      <label key={o} className={l.lgOpcao}>
                        <input
                          type="radio"
                          name={`${base}-operadora`}
                          value={o}
                          checked={r.caminho === o}
                          onChange={() => mudar("caminho", o)}
                        />
                        <span className={l.lgOpcaoTexto}>
                          <span className={l.lgOpcaoNome}>
                            {o === "zadarma" ? G.zadarma : G.generico}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : null}

              {r.caminho ? (
                <>
                  {r.caminho === "zadarma" ? (
                    <Preparo pergunta={G.preparoZadarma} clipes={CLIPES_PREPARO_ZADARMA} />
                  ) : null}
                  <Campo
                    id="tf-numero"
                    rotulo={G.numero}
                    inputMode="tel"
                    autoComplete="off"
                    placeholder="+55 11 90000-0000"
                    value={r.numero}
                    erro={erroDe(falhaForm, "numero")}
                    dica={
                      r.caminho === "twilio" ? `${G.numeroDica} ${G.ajudaTwilio}` : G.numeroDica
                    }
                    onChange={(ev) => mudar("numero", ev.target.value)}
                  />

                  {r.caminho === "twilio" ? (
                    <>
                      <Campo
                        id="tf-sid"
                        rotulo={G.sid}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="AC…"
                        value={r.accountSid}
                        erro={erroDe(falhaForm, "accountSid")}
                        onChange={(ev) => mudar("accountSid", ev.target.value)}
                      />
                      <CampoSenha
                        id="tf-token"
                        rotulo={G.token}
                        autoComplete="off"
                        rotuloMostrar="Mostrar o token"
                        value={r.authToken}
                        erro={erroDe(falhaForm, "authToken")}
                        dica={G.ajudaCredencial}
                        onChange={(ev) => mudar("authToken", ev.target.value)}
                      />
                    </>
                  ) : null}

                  {r.caminho === "zadarma" ? (
                    <>
                      <Campo
                        id="tf-ramal-usuario"
                        rotulo={G.ramalUsuario}
                        acaoRotulo={<VerOndeAchar id="zadarma-ramal" />}
                        autoComplete="off"
                        spellCheck={false}
                        value={r.ramalUsuario}
                        erro={erroDe(falhaForm, "usuario")}
                        onChange={(ev) => mudar("ramalUsuario", ev.target.value)}
                      />
                      <CampoSenha
                        id="tf-ramal-senha"
                        rotulo={G.ramalSenha}
                        acaoRotulo={<VerOndeAchar id="zadarma-ramal" />}
                        autoComplete="off"
                        value={r.ramalSenha}
                        erro={erroDe(falhaForm, "senha")}
                        dica={G.ajudaCredencial}
                        onChange={(ev) => mudar("ramalSenha", ev.target.value)}
                      />
                      <CallerIdZadarma />
                      <div className={l.lgGrupo}>
                        <h3 className={l.lgGrupoH}>{G.quemChama}</h3>
                        <p className={tf.tfNota}>{G.quemChamaZadarma}</p>
                      </div>
                      <DesvioZadarma
                        endereco={digitos ? desvioZadarma(digitos) : null}
                        aoAvisar={aoAvisar}
                      />
                    </>
                  ) : null}

                  {r.caminho === "generico" ? (
                    <CamposGenerico r={r} mudar={mudar} falha={falhaForm} base={base} />
                  ) : null}

                  <Campo
                    id="tf-empresa"
                    rotulo={G.empresa}
                    autoComplete="organization"
                    maxLength={FAIXA_NOME_EMPRESA.max}
                    value={r.nomeEmpresa}
                    erro={erroDe(falhaForm, "nomeEmpresa")}
                    onChange={(ev) => mudar("nomeEmpresa", ev.target.value)}
                  />
                  <div className={tf.tfPrevia}>
                    <p id={`${base}-previa`}>{G.previa}</p>
                    <blockquote aria-labelledby={`${base}-previa`}>
                      {aberturaEntrada(r.nomeEmpresa)}
                    </blockquote>
                  </div>
                </>
              ) : null}
            </>
          )}
        </div>
        {!ativando ? (
          <div className={l.lgEditorPe}>
            <Botao variante="discreto" className={l.lgEmpurra} onClick={controle.fecharGaveta}>
              {G.cancelar}
            </Botao>
            <Botao id="lg-linha-enviar" disabled={!r.caminho} onClick={controle.ativar}>
              {T.ativar}
            </Botao>
          </div>
        ) : null}
      </div>
    </Gaveta>
  );
}

const TEXTO_TRANSPORTE: Record<TransporteSip, string> = { tls: "TLS", tcp: "TCP" };

function CamposGenerico({
  r,
  mudar,
  falha,
  base,
}: {
  r: RascunhoLinha;
  mudar: <K extends keyof RascunhoLinha>(k: K, v: RascunhoLinha[K]) => void;
  falha: FalhaLinha | null;
  base: string;
}) {
  const erroEntrada = erroDe(falha, "entrada");
  return (
    <>
      <div className={l.lgGrupo}>
        <h3 className={l.lgGrupoH}>{G.saida}</h3>
        <Campo
          id="tf-endereco"
          rotulo={G.endereco}
          autoComplete="off"
          spellCheck={false}
          placeholder={G.enderecoDica}
          value={r.endereco}
          erro={erroDe(falha, "endereco")}
          onChange={(ev) => mudar("endereco", ev.target.value)}
        />
        <div className={tf.tfLinhaCampos}>
          <div>
            <label className={tf.tfRotulo} htmlFor="tf-transporte">
              {G.transporte}
            </label>
            <select
              id="tf-transporte"
              className={cx("via-input", tf.tfSelect)}
              value={r.transporte}
              onChange={(ev) => mudar("transporte", ev.target.value as TransporteSip)}
            >
              {(["tls", "tcp"] as const).map((t) => (
                <option key={t} value={t}>
                  {TEXTO_TRANSPORTE[t]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={tf.tfRotulo} htmlFor="tf-cifra">
              {G.cifra}
            </label>
            <select
              id="tf-cifra"
              className={cx("via-input", tf.tfSelect)}
              value={r.cifraMidia}
              onChange={(ev) => mudar("cifraMidia", ev.target.value as CifraMidia)}
            >
              {[...CIFRAS_MIDIA].reverse().map((cf) => (
                <option key={cf} value={cf}>
                  {G.cifraOpcoes[cf]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <Campo
          id="tf-sip-usuario"
          rotulo={G.sipUsuario}
          autoComplete="off"
          spellCheck={false}
          value={r.sipUsuario}
          erro={erroDe(falha, "usuario")}
          onChange={(ev) => mudar("sipUsuario", ev.target.value)}
        />
        <CampoSenha
          id="tf-sip-senha"
          rotulo={G.sipSenha}
          autoComplete="off"
          value={r.sipSenha}
          erro={erroDe(falha, "senha")}
          dica={G.ajudaCredencial}
          onChange={(ev) => mudar("sipSenha", ev.target.value)}
        />
      </div>

      <fieldset
        className={l.lgGrupo}
        data-tf-entrada=""
        aria-describedby={erroEntrada ? "tf-entrada-erro" : undefined}
      >
        <legend className={l.lgGrupoH}>{G.identificacao}</legend>
        <div className={l.lgOpcoes}>
          {(["acl", "digest"] as const).map((o) => (
            <label key={o} className={l.lgOpcao}>
              <input
                type="radio"
                name={`${base}-entrada`}
                value={o}
                checked={r.entrada === o}
                onChange={() => mudar("entrada", o)}
              />
              <span className={l.lgOpcaoTexto}>
                <span className={l.lgOpcaoNome}>{o === "acl" ? G.porEnderecos : G.porSenha}</span>
              </span>
            </label>
          ))}
        </div>
        {r.entrada === "acl" ? (
          <AreaTexto
            id="tf-acl"
            rotulo={G.acl}
            linhas={3}
            spellCheck={false}
            placeholder={"203.0.113.10\n203.0.113.0/24"}
            value={r.acl}
            erro={erroEntrada}
            dica={G.aclDica}
            onChange={(ev) => mudar("acl", ev.target.value)}
          />
        ) : (
          <>
            <Campo
              id="tf-digest-usuario"
              rotulo={G.digestUsuario}
              autoComplete="off"
              spellCheck={false}
              value={r.digestUsuario}
              erro={erroEntrada}
              onChange={(ev) => mudar("digestUsuario", ev.target.value)}
            />
            <CampoSenha
              id="tf-digest-senha"
              rotulo={G.digestSenha}
              autoComplete="off"
              value={r.digestSenha}
              dica={G.ajudaCredencial}
              onChange={(ev) => mudar("digestSenha", ev.target.value)}
            />
          </>
        )}
      </fieldset>
    </>
  );
}
