import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { AcoesConfiguracao, DadosConfiguracao } from "../../dados/configuracao";
import type { LeituraLinha } from "../../dados/telefone";
import type { Leitura } from "../../dados/tipos";
import type { ControleLigacoes } from "../Ativacao";
import type { ControleLinha } from "../Linha";
import type { TomAvisoCurto } from "../pecas";
import type { Ligacao } from "../tipos";
import {
  atendeNoTelefone,
  faltaDaVoz,
  marcadosDeInicio,
  passoAnterior,
  passoSeguinte,
  passosDoCaminho,
  resultadoDoPasso,
  situacaoTelefone,
  situacaoWhats,
  type AtendeTelefone,
  type FaltaVoz,
  type IdPasso,
  type Marcados,
  type ResultadoPasso,
  type SituacaoTelefone,
  type SituacaoWhats,
  type TipoLigacao,
} from "./logica";
import { chaveDoCaminho, consumirPedidoAssistente, donoDoCaminho } from "./guardado";

// O estado do assistente "Configurar ligações": aberto ou não, em que passo, o que foi marcado.
// Fica no navegador (localStorage), por modo e por conta (guardado.ts): ir à Configuração e voltar,
// fechar a aba enquanto a Zadarma confere os documentos, nada disso recomeça o caminho. Quem entra de
// outro aparelho, ou outro admin no mesmo navegador, começa o caminho de novo, com o que já está
// ligado marcado como ligado. As ativações em si continuam nos controles de sempre
// (useControleLigacoes e useControleLinha); aqui só o caminho.

interface Guardado {
  aberto: boolean;
  passo: IdPasso;
  /**
   * A escolha da pessoa (null = ainda o que vem marcado de início: segue a leitura até a pessoa mexer
   * ou avançar). Ela fica guardada mesmo quando um tipo sai do caminho por agora: o tipo que voltar a
   * dar volta marcado.
   */
  marcados: Marcados | null;
  /**
   * Os tipos que o avanço incluiu de fato ao sair do Escolher, do Entender ou da Voz (null = ainda
   * não saiu deles). O tipo que estava bloqueado nessa hora não volta ao caminho enquanto continuar
   * bloqueado.
   */
  tipos: Marcados | null;
  /** null = ainda não decidido (o passo da voz entra se faltar a chave ou a voz ao começar). */
  comVoz: boolean | null;
  /** A pessoa disse que testou (o "Já testei" do último passo). */
  testado: boolean;
  /**
   * O caminho já começou (saiu do primeiro passo uma vez). Vale até o fim: quem volta ao primeiro
   * passo pelo "Rever" continua no caminho, mesmo com os dois tipos já ligados.
   */
  comecou: boolean;
  /** A tela da vez dentro do passo do telefone. */
  etapaTelefone: EtapaTelefone;
  /** As telas por onde a pessoa passou antes da da vez (o "Voltar" refaz o caminho). */
  trilhaTelefone: EtapaTelefone[];
  /** Onde os clientes vão ligar (null = ainda não escolheu). */
  ondeAtende: OndeAtende | null;
  /** O desvio do número de sempre (as escolhas e a conferência). */
  desvio: DesvioGuardado;
  /**
   * Linha da Zadarma (ligada pelo formulário): a hora em que a conferência viu a ligação chegar no
   * número da Nina (null = ainda não conferido). É a pessoa quem aponta o número para a Nina na
   * Zadarma, e só a ligação que chega prova que apontou.
   */
  apontadoAs: string | null;
  /**
   * A linha a que a configuração do telefone pertence (onde atende, as escolhas e as
   * conferências do desvio), pela identidade da ativação (o id e a hora em que ligou). null = ainda de
   * nenhuma: a configuração de uma ativação em andamento, que passa a ser da linha quando ela liga.
   * Vale enquanto essa linha estiver ligada, inclusive num caminho novo; a linha desligada (ou outra no
   * lugar) leva tudo junto.
   */
  linha: string | null;
}

export type Operadora = "tim" | "vivo" | "claro" | "outra";
export type QuandoDesvio = "sempre" | "naoAtende";

/**
 * O desvio do número de sempre para a Nina. O número do desvio e o código mudam com a
 * operadora e com o DDD; a conferência vale para as escolhas de quando foi feita (mudou uma, zera).
 */
export interface DesvioGuardado {
  operadora: Operadora | null;
  /** O celular é do mesmo DDD do número da Nina (null = ainda não respondeu). */
  mesmoDdd: boolean | null;
  quando: QuandoDesvio;
  /** A hora em que a conferência viu a ligação chegar na Nina (null = ainda não conferido). */
  conferidoAs: string | null;
}

const DESVIO_INICIO: DesvioGuardado = {
  operadora: null,
  mesmoDdd: null,
  quando: "sempre",
  conferidoAs: null,
};

/**
 * A configuração do telefone de nenhuma linha (a da linha desligada some com ela): o passo do
 * telefone recomeça na primeira tela, a de onde os clientes vão ligar.
 */
const CONFIG_VAZIA = {
  ondeAtende: null,
  desvio: DESVIO_INICIO,
  apontadoAs: null,
  linha: null,
  etapaTelefone: "onde",
  trilhaTelefone: [],
} satisfies Partial<Guardado>;

function lerDesvio(v: unknown): DesvioGuardado {
  if (!v || typeof v !== "object") return DESVIO_INICIO;
  const d = v as Partial<DesvioGuardado>;
  return {
    operadora:
      d.operadora === "tim" ||
      d.operadora === "vivo" ||
      d.operadora === "claro" ||
      d.operadora === "outra"
        ? d.operadora
        : null,
    mesmoDdd: typeof d.mesmoDdd === "boolean" ? d.mesmoDdd : null,
    quando: d.quando === "naoAtende" ? "naoAtende" : "sempre",
    conferidoAs: typeof d.conferidoAs === "string" ? d.conferidoAs : null,
  };
}

/**
 * As telas do passo do telefone: onde os clientes vão ligar (no número de sempre ou num novo), se a
 * pessoa já tem conta na Zadarma, a compra do número, com os vídeos, e, à parte, a central telefônica
 * própria (Twilio ou outra operadora). Quem já tem conta (ou já comprou o número) preenche a gaveta
 * "Ativar linha" de sempre, por cima da tela.
 */
export type EtapaTelefone = "onde" | "conta" | "comprar" | "central";

const ETAPAS_TELEFONE: readonly EtapaTelefone[] = ["onde", "conta", "comprar", "central"];

/**
 * Onde os clientes ligam: no número que a pessoa já usa (desviado para a Nina), num número novo, ou no
 * número da central telefônica própria da empresa (Twilio ou outra operadora, sem desvio).
 */
export type OndeAtende = "meu" | "novo" | "central";

/**
 * O que ainda falta para a linha ligada atender os clientes. "atende" = o número ainda não confirmou
 * o agente que atende (aplicando, ou a falha que pede "Tentar de novo"); "apontar" = o número na
 * Zadarma (a linha da Zadarma, que a pessoa aponta para a Nina); "desvio" = o desvio do número de
 * sempre; "ambos" = os dois (o número de sempre numa linha da Zadarma).
 */
export type FaltaTelefone = "atende" | "apontar" | "desvio" | "ambos";

const INICIO: Guardado = {
  aberto: false,
  passo: "escolher",
  marcados: null,
  tipos: null,
  comVoz: null,
  testado: false,
  comecou: false,
  etapaTelefone: "onde",
  trilhaTelefone: [],
  ondeAtende: null,
  desvio: DESVIO_INICIO,
  apontadoAs: null,
  linha: null,
};

/** O navegador onde o caminho fica guardado (null sem acesso: o caminho recomeça ao recarregar). */
function guarda(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

const PASSOS: readonly IdPasso[] = [
  "escolher",
  "entender",
  "voz",
  "whatsapp",
  "telefone",
  "testar",
  "pronto",
];

function lerGuardado(chave: string): Guardado {
  try {
    const bruto = guarda()?.getItem(chave);
    if (!bruto) return INICIO;
    const v = JSON.parse(bruto) as Partial<Guardado> | null;
    if (!v || typeof v !== "object" || !PASSOS.includes(v.passo as IdPasso)) return INICIO;
    const m = v.marcados;
    const t = v.tipos;
    const ondeAtende =
      v.ondeAtende === "meu" || v.ondeAtende === "novo" || v.ondeAtende === "central"
        ? v.ondeAtende
        : null;
    // sem onde os clientes vão ligar, as telas de depois não valem (um estado salvo por uma versão
    // anterior): o passo do telefone recomeça na primeira, sem histórico para o Voltar
    const comOnde = ondeAtende !== null;
    return {
      aberto: v.aberto === true,
      passo: v.passo as IdPasso,
      marcados:
        m && typeof m === "object" ? { whatsapp: !!m.whatsapp, telefone: !!m.telefone } : null,
      tipos: t && typeof t === "object" ? { whatsapp: !!t.whatsapp, telefone: !!t.telefone } : null,
      comVoz: typeof v.comVoz === "boolean" ? v.comVoz : null,
      testado: v.testado === true,
      comecou: v.comecou === true || (v.passo !== "escolher" && v.passo !== "pronto"),
      etapaTelefone: comOnde && ehEtapa(v.etapaTelefone) ? v.etapaTelefone : "onde",
      trilhaTelefone:
        comOnde && Array.isArray(v.trilhaTelefone) ? v.trilhaTelefone.filter(ehEtapa) : [],
      ondeAtende,
      desvio: lerDesvio(v.desvio),
      apontadoAs: typeof v.apontadoAs === "string" ? v.apontadoAs : null,
      linha: typeof v.linha === "string" ? v.linha : null,
    };
  } catch {
    return INICIO;
  }
}

function ehEtapa(v: unknown): v is EtapaTelefone {
  return ETAPAS_TELEFONE.includes(v as EtapaTelefone);
}

export interface Assistente {
  /** O modo exemplo: as conferências e o teste são de mentira. */
  demo: boolean;
  sw: SituacaoWhats;
  st: SituacaoTelefone;
  voz: FaltaVoz;
  controle: ControleLigacoes;
  linha: LeituraLinha;
  controleLinha: ControleLinha;
  /**
   * As ligações que a área já lê (o Histórico, com o tempo real da tabela `ligacoes`): a conferência
   * do telefone olha as de entrada que chegam depois do toque. undefined = ainda não lidas.
   */
  ligacoes: readonly Ligacao[] | undefined;
  /** A primeira leitura do Histórico falhou (sem lista): a conferência espera ler de novo. */
  historicoFalhou: boolean;
  lerHistoricoDeNovo: () => void;
  acoes: AcoesConfiguracao;
  avisar: (texto: string, tom?: TomAvisoCurto) => void;

  aberto: boolean;
  /** Já saiu do primeiro passo: o convite vira "Continuar de onde parei". */
  emAndamento: boolean;
  passo: IdPasso;
  passos: IdPasso[];
  /** O que aconteceu com cada passo do caminho: feito, pulado, o da vez ou por vir. */
  resultados: ResultadoPasso[];
  /** Todos os passos feitos de verdade (nada pulado, e o teste feito). */
  tudoFeito: boolean;
  /** A pessoa disse que testou. */
  testado: boolean;
  marcados: Marcados;
  /** O que já está ligado agora. */
  ativos: Marcados;
  algoLigado: boolean;
  /** Ainda dá para ligar algum tipo (com os dois ligados, o assistente só abre para continuar). */
  temOQueLigar: boolean;
  podeAvancar: boolean;
  /**
   * Antes dos passos dos tipos (o Entender e a Voz), a leitura de um tipo escolhido ainda não chegou:
   * até ela chegar, não se sabe se ele segue no caminho, e não dá para avançar nem configurar a voz.
   */
  esperandoTipo: boolean;

  abrir: () => void;
  /** Abre o caminho com o telefone marcado (a linha ligada que ainda não atende). */
  abrirTelefone: () => void;
  /** "Continuar depois": fecha e guarda o passo. */
  fechar: () => void;
  marcar: (tipo: TipoLigacao, sim: boolean) => void;
  avancar: () => void;
  voltar: () => void;
  irPara: (passo: IdPasso) => void;
  /**
   * Segue sem ligar o tipo (o WhatsApp que a Meta não liberou, o número que fica para depois). O passo
   * continua no caminho, como pulado: dá para voltar a ele.
   */
  pular: () => void;
  /** Sai do teste sem testar: vai para o resumo, com o teste "para depois". */
  testarDepois: () => void;
  /** Fecha e esquece o caminho (o fim). */
  concluir: () => void;
  /** A tela da vez dentro do passo do telefone. */
  etapaTelefone: EtapaTelefone;
  /** Vai para outra tela do passo do telefone (o "Voltar" dela volta para a de agora). */
  irEtapa: (e: EtapaTelefone) => void;
  /** Volta para a tela de antes no passo do telefone (na primeira, para o passo anterior). */
  voltarEtapa: () => void;
  /** Onde os clientes vão ligar. */
  ondeAtende: OndeAtende | null;
  setOndeAtende: (o: OndeAtende) => void;
  /** O desvio do número de sempre. */
  desvio: DesvioGuardado;
  /** Muda uma escolha do desvio (a conferência que já tinha sido feita deixa de valer). */
  escolherDesvio: (escolha: Partial<Omit<DesvioGuardado, "conferidoAs">>) => void;
  /**
   * A conferência viu a ligação chegar (a hora) ou recomeça (null). Com a hora, vale só para a linha
   * em que a conferência começou (`linha`, a chave de `linhaConferida`): outra linha no lugar, nada.
   */
  conferirDesvio: (hora: string | null, linha?: string) => void;
  /** Linha da Zadarma: a hora em que a ligação chegou no número da Nina (ou null). */
  apontadoAs: string | null;
  /** A conferência do número apontado viu a ligação chegar (a hora) ou recomeça (null). */
  conferirApontamento: (hora: string | null, linha?: string) => void;
  /**
   * A linha ligada que a conferência olha: o id (o das ligações do Histórico) e a chave da ativação (o
   * id e a hora em que ligou). null = nenhuma linha ligada.
   */
  linhaConferida: { id: string; chave: string } | null;
  /** O agente no número da linha ligada (null = nenhuma linha ligada). */
  atendeTelefone: AtendeTelefone | null;
  /**
   * O telefone terminou de verdade: a linha ligada, apontada para a Nina na Zadarma e, no número de
   * sempre, com o desvio conferido. Sem a conferência, o passo fica "para depois" no caminho e no
   * resumo.
   */
  telefonePronto: boolean;
  /** O que falta para a linha ligada atender (null = nada, ou a linha ainda não está ligada). */
  faltaTelefone: FaltaTelefone | null;

  /** A gaveta "Ver como liberar" (a da verificação), aberta a pedido. */
  detalhes: boolean;
  abrirDetalhes: () => void;
  fecharDetalhes: () => void;
}

interface Opcoes {
  cfg: DadosConfiguracao;
  controle: ControleLigacoes;
  linha: LeituraLinha;
  controleLinha: ControleLinha;
  /** O Histórico das ligações (para a conferência do telefone). */
  historico: Leitura<Ligacao[]>;
  avisar: (texto: string, tom?: TomAvisoCurto) => void;
}

/** O assistente da área Ligações (o admin). */
export function useAssistente({
  cfg,
  controle,
  linha,
  controleLinha,
  historico,
  avisar,
}: Opcoes): Assistente {
  // o caminho é do modo e da conta: outro admin (ou o outro modo) lê o dele, nunca este
  const dono = donoDoCaminho(cfg.modo, cfg.euId);
  const chave = chaveDoCaminho(dono);
  const [guardado, setGuardado] = useState(() => ({ chave, g: lerGuardado(chave) }));
  // trocou a conta sem desmontar a área: o caminho é o da conta nova
  const g = guardado.chave === chave ? guardado.g : lerGuardado(chave);
  if (guardado.chave !== chave) setGuardado({ chave, g });
  // as ações leem a conta do render mais novo (elas não mudam de identidade)
  const chaveAgora = useRef(chave);
  chaveAgora.current = chave;
  const setG = useCallback(
    (muda: (x: Guardado) => Guardado) =>
      setGuardado((atual) => {
        const k = chaveAgora.current;
        return { chave: k, g: muda(atual.chave === k ? atual.g : lerGuardado(k)) };
      }),
    [],
  );
  const [detalhes, setDetalhes] = useState(false);

  // guarda no navegador a cada mudança
  useEffect(() => {
    if (guardado.chave !== chave) return;
    try {
      guarda()?.setItem(guardado.chave, JSON.stringify(guardado.g));
    } catch {
      // sem onde guardar, o caminho recomeça ao recarregar
    }
  }, [guardado, chave]);
  const ligacoes = historico.dados;

  const conexao = cfg.conexao.dados?.conexao ?? null;
  const sw = useMemo(
    () =>
      situacaoWhats(
        controle.estado,
        conexao ? { gateway: conexao.gateway, ativa: conexao.ativa } : null,
        controle.erroLeitura,
      ),
    [controle.estado, conexao, controle.erroLeitura],
  );
  const st = useMemo(() => situacaoTelefone(linha), [linha]);
  const voz = useMemo(
    () => faltaDaVoz(cfg.chaves.dados, cfg.configuracao.dados),
    [cfg.chaves.dados, cfg.configuracao.dados],
  );

  const ativos: Marcados = { whatsapp: sw.k === "ativo", telefone: st.k === "ativo" };
  const algoLigado = ativos.whatsapp || ativos.telefone;

  // a linha ligada ainda não atende os clientes enquanto o número não confirmou o agente que atende,
  // falta apontar o número na Zadarma ou, no número de sempre, o desvio conferido. A ligação que chega
  // pelo desvio passa pela Zadarma: conferido o desvio, o número também está apontado. As
  // conferências valem para a linha em que foram feitas, também num caminho novo.
  const linhaAtiva = st.k === "ativo" ? (linha.estado?.linha ?? null) : null;
  const linhaId = linhaAtiva ? `${linhaAtiva.id}|${linhaAtiva.ativadaEm ?? ""}` : null;
  const daLinha = linhaId !== null && g.linha === linhaId;
  const desvioConferidoAs = daLinha ? g.desvio.conferidoAs : null;
  const apontadoAs = daLinha ? g.apontadoAs : null;
  // o agente no número: a linha criada ainda não atende enquanto ele não confirmou (o cartão da linha
  // diz o mesmo, com o "aplicando no número" e o "Tentar de novo")
  const atendeTelefone = linhaAtiva ? atendeNoTelefone(linhaAtiva) : null;
  // a linha da Zadarma (a que tem o endereço do desvio): é a pessoa quem aponta o número para a Nina
  const precisaApontar = ativos.telefone && !!linha.estado?.linha?.desvioSip;
  const faltaTelefone: FaltaTelefone | null = !ativos.telefone
    ? null
    : atendeTelefone !== "ok"
      ? "atende"
      : g.ondeAtende === "meu"
        ? desvioConferidoAs !== null
          ? null
          : precisaApontar
            ? "ambos"
            : "desvio"
        : precisaApontar && apontadoAs === null
          ? "apontar"
          : null;
  const telefonePronto = ativos.telefone && faltaTelefone === null;

  // a linha ligada que ainda não atende também é algo a configurar: o caminho a oferece marcada
  const temOQueLigar =
    !ativos.whatsapp || (!ativos.telefone && st.k !== "fora") || faltaTelefone !== null;
  const inicio = marcadosDeInicio(sw, st);
  const escolhidos =
    g.marcados ?? (faltaTelefone !== null ? { ...inicio, telefone: true } : inicio);
  // as escolhas guardadas valem só para o que dá para ver agora. No primeiro passo, só o tipo que está
  // na tela para marcar (ou já ligado) conta: o que ficou indisponível depois de guardado não liga o
  // Continuar nem entra no caminho. Antes dos passos dos tipos (o Entender e a Voz), o tipo que ficou
  // bloqueado (o telefone que saiu desta conta, o WhatsApp que a Meta recusou ou sem a conexão da
  // Meta) sai do caminho; sem nenhum tipo escolhido para seguir, o caminho volta ao Escolher na hora
  // (sem esperar a leitura do tipo que não foi escolhido), e o Escolher diz o motivo de cada um (o
  // tipo que voltar a dar aparece de novo marcado). O tipo escolhido ainda sendo lido fica no caminho,
  // mas segura o avançar e a voz até a leitura chegar. Nos passos dos tipos, o WhatsApp bloqueado só
  // fica se o avanço o incluiu ou se a pessoa está ou já passou pelo passo dele (a Meta recusou lá, e
  // o passo mostra o motivo e a saída); o que saiu antes não volta enquanto continuar bloqueado. O
  // telefone que saiu desta conta sai do caminho, a não ser que a pessoa esteja nele (aí a tela diz o
  // motivo e tem o "Fazer depois"). A escolha guardada não muda: o tipo que voltar a dar volta ao
  // caminho.
  const lido = sw.k !== "lendo" && st.k !== "lendo";
  const noEscolher = (e: Marcados): Marcados => ({
    whatsapp: e.whatsapp && (sw.k === "livre" || sw.k === "ativo"),
    telefone: e.telefone && (st.k === "livre" || st.k === "ativo"),
  });
  const antesDosTipos = g.passo === "entender" || g.passo === "voz";
  const whatsBloqueado = sw.k === "meta_recusa" || sw.k === "sem_meta";
  const noCaminho: Marcados =
    g.passo === "escolher"
      ? noEscolher(escolhidos)
      : antesDosTipos
        ? {
            whatsapp: escolhidos.whatsapp && !whatsBloqueado,
            telefone: escolhidos.telefone && st.k !== "fora",
          }
        : {
            whatsapp:
              escolhidos.whatsapp &&
              (!whatsBloqueado || g.passo === "whatsapp" || g.tipos?.whatsapp === true),
            telefone: escolhidos.telefone && (st.k !== "fora" || g.passo === "telefone"),
          };
  // o caminho perdeu todos os tipos antes de chegar neles: de volta ao Escolher (sem o Entender
  // vazio e sem pedir a voz sem canal). O tipo escolhido ainda sendo lido conta como no caminho.
  const semTipo = antesDosTipos && !noCaminho.whatsapp && !noCaminho.telefone;
  const esperandoTipo =
    antesDosTipos &&
    !semTipo &&
    ((escolhidos.whatsapp && sw.k === "lendo") || (escolhidos.telefone && st.k === "lendo"));
  const marcados: Marcados = semTipo ? noEscolher(escolhidos) : noCaminho;
  useEffect(() => {
    if (semTipo)
      setG((x) => (x.passo === "entender" || x.passo === "voz" ? { ...x, passo: "escolher" } : x));
  }, [semTipo, setG]);
  const comVoz = g.comVoz ?? (voz.chave || voz.voz);
  const passos = useMemo(
    () => passosDoCaminho(marcados, comVoz),
    // os dois campos de `marcados`, e não o objeto (que é novo a cada render)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [marcados.whatsapp, marcados.telefone, comVoz],
  );
  // o passo guardado que saiu do caminho (o tipo desmarcado, a voz que já estava pronta)
  const passo: IdPasso = semTipo
    ? "escolher"
    : g.passo === "pronto" || passos.includes(g.passo)
      ? g.passo
      : "escolher";

  const podeAvancar =
    passo === "escolher"
      ? marcados.whatsapp || marcados.telefone
      : passo === "entender"
        ? !esperandoTipo
        : passo === "voz"
          ? !esperandoTipo && !voz.chave && !voz.voz
          : passo === "whatsapp"
            ? ativos.whatsapp
            : passo === "telefone"
              ? telefonePronto
              : true;

  // o pedido de abrir que veio da Configuração ou do Dashboard (vale uma vez, depois da 1ª leitura)
  const pedido = useRef<boolean | null>(null);
  if (pedido.current === null) pedido.current = consumirPedidoAssistente(dono);
  useEffect(() => {
    if (!pedido.current || !lido) return;
    pedido.current = false;
    // com os dois ligados, só abre para continuar o caminho que ficou pela metade
    if (temOQueLigar || g.comecou) setG((x) => ({ ...x, aberto: true }));
  }, [lido, temOQueLigar, g.comecou, setG]);

  // o que as ações leem do render mais novo
  const comecou = g.comecou;
  const trilha = g.trilhaTelefone.length;
  // a linha ligada que ainda não atende: o caminho não acaba no resumo
  const desvioPendente = faltaTelefone !== null;
  const agora = useRef({
    passos,
    passo,
    marcados,
    comVoz,
    algoLigado,
    temOQueLigar,
    comecou,
    trilha,
    desvioPendente,
    linhaId,
    podeAvancar,
  });
  agora.current = {
    passos,
    passo,
    marcados,
    comVoz,
    algoLigado,
    temOQueLigar,
    comecou,
    trilha,
    desvioPendente,
    linhaId,
    podeAvancar,
  };

  // a configuração do telefone é da linha: a que liga leva a configuração da ativação em andamento;
  // outra linha no lugar, ou a linha desligada (confirmado pelo servidor, ou a da demo, que some ao
  // recarregar), leva tudo junto, e a próxima ativação começa do zero. Sem leitura (lendo, sem
  // resposta, falha) ou com as funções velhas do servidor (a linha pode continuar gravada), nada muda.
  const e = linha.estado;
  const semLinha =
    linha.disponivel === false ||
    (!!e && (e.situacao === "pronta" || e.situacao === "indisponivel"));
  useEffect(() => {
    if (linhaId)
      setG((x) =>
        x.linha === linhaId
          ? x
          : x.linha === null
            ? // a configuração da ativação passa a ser desta linha (conferência de antes não vale)
              {
                ...x,
                linha: linhaId,
                apontadoAs: null,
                desvio: { ...x.desvio, conferidoAs: null },
              }
            : { ...x, ...CONFIG_VAZIA, linha: linhaId },
      );
    else if (semLinha) setG((x) => (x.linha === null ? x : { ...x, ...CONFIG_VAZIA }));
  }, [linhaId, semLinha, setG]);

  /**
   * Um caminho novo. Com a linha ligada, o que foi configurado nela fica (onde atende, as escolhas e
   * as conferências do desvio): é da linha, não do caminho.
   */
  const reiniciar = (x: Guardado): Guardado =>
    agora.current.linhaId
      ? {
          ...INICIO,
          ondeAtende: x.ondeAtende,
          desvio: x.desvio,
          apontadoAs: x.apontadoAs,
          linha: x.linha,
        }
      : INICIO;

  /**
   * Ao sair do resumo: o caminho acaba, a não ser que falte terminar o telefone (apontar na Zadarma,
   * o desvio) e o telefone seja deste caminho. Aí ele fica guardado no passo do telefone, fechado, e a
   * Configuração, o Dashboard e o guia oferecem continuar de onde parou. Fora do caminho, a pendência
   * volta marcada no próximo.
   */
  const aoSairDoFim = (x: Guardado): Guardado =>
    agora.current.desvioPendente && agora.current.passos.includes("telefone")
      ? { ...x, aberto: false, passo: "telefone" }
      : reiniciar(x);

  const abrir = useCallback(() => {
    // com os dois tipos ligados não há o que configurar, a não ser terminar o caminho já começado
    if (!agora.current.temOQueLigar && !agora.current.comecou) return;
    setG((x) =>
      x.passo === "pronto" ? { ...reiniciar(x), aberto: true } : { ...x, aberto: true },
    );
  }, [setG]);
  // a faixa "Falta um passo no telefone": abre com o telefone marcado, mesmo se ele foi desmarcado antes
  const abrirTelefone = useCallback(() => {
    setG((x) => {
      const base = x.passo === "pronto" ? reiniciar(x) : x;
      return {
        ...base,
        aberto: true,
        marcados: { ...(base.marcados ?? agora.current.marcados), telefone: true },
      };
    });
  }, [setG]);
  const fechar = useCallback(() => {
    setDetalhes(false);
    setG((x) => (x.passo === "pronto" ? aoSairDoFim(x) : { ...x, aberto: false }));
  }, [setG]);
  const concluir = useCallback(() => {
    setDetalhes(false);
    setG(aoSairDoFim);
  }, [setG]);
  const marcar = useCallback(
    (tipo: TipoLigacao, sim: boolean) => {
      setG((x) => ({ ...x, marcados: { ...agora.current.marcados, [tipo]: sim } }));
    },
    [setG],
  );
  const irPara = useCallback((p: IdPasso) => setG((x) => ({ ...x, passo: p })), [setG]);
  const voltar = useCallback(() => {
    const a = agora.current;
    const antes = passoAnterior(a.passos, a.passo);
    if (antes) setG((x) => ({ ...x, passo: antes }));
  }, [setG]);
  /**
   * Os tipos que seguem ao sair de um passo: ao sair do Escolher, do Entender ou da Voz, os do caminho
   * de agora; ao sair do passo de um tipo, ele também (a pessoa passou por ele, e o bloqueio que ela
   * viu lá não o tira do caminho).
   */
  const tiposAoSair = (x: Guardado, a: { passo: IdPasso; marcados: Marcados }): Marcados | null =>
    a.passo === "escolher" || a.passo === "entender" || a.passo === "voz"
      ? a.marcados
      : a.passo === "whatsapp" || a.passo === "telefone"
        ? { ...(x.tipos ?? a.marcados), [a.passo]: true }
        : x.tipos;
  /** Depois do último tipo, o teste só existe com algo ligado. */
  const destino = (seguinte: IdPasso, ligado: boolean): IdPasso =>
    seguinte === "testar" && !ligado ? "pronto" : seguinte;
  const avancar = useCallback(() => {
    const a = agora.current;
    if (a.passo === "pronto") {
      setDetalhes(false);
      setG(aoSairDoFim);
      return;
    }
    // no começo, no Entender e na Voz, o botão some ou fica desligado sem o que é preciso para seguir
    // (nada marcado, a leitura de um tipo escolhido ainda vindo): o avançar também não segue
    if ((a.passo === "escolher" || a.passo === "entender" || a.passo === "voz") && !a.podeAvancar)
      return;
    const seguinte = destino(passoSeguinte(a.passos, a.passo), a.algoLigado);
    // ao sair do começo, o que foi marcado e a voz no caminho ficam decididos (depois, a escolha
    // guardada fica: o tipo que ficou de fora por agora volta se voltar a dar); ao sair do Escolher, do
    // Entender ou da Voz, os tipos que seguem são os do caminho de agora; quem segue do teste pelo
    // "Já testei" testou
    setG((x) => ({
      ...x,
      passo: seguinte,
      marcados: a.passo === "escolher" ? a.marcados : (x.marcados ?? a.marcados),
      tipos: tiposAoSair(x, a),
      comVoz: a.comVoz,
      comecou: true,
      testado: a.passo === "testar" ? true : x.testado,
    }));
  }, [setG]);
  const pular = useCallback(() => {
    const a = agora.current;
    const seguinte = destino(passoSeguinte(a.passos, a.passo), a.algoLigado);
    setDetalhes(false);
    // o tipo continua marcado: o passo dele fica no caminho como pulado (e não some como se não
    // tivesse sido escolhido); a escolha guardada fica, e os tipos que seguem são os do caminho de agora
    setG((x) => ({
      ...x,
      passo: seguinte,
      marcados: x.marcados ?? a.marcados,
      tipos: tiposAoSair(x, a),
      comVoz: a.comVoz,
      comecou: true,
    }));
  }, [setG]);
  const irEtapa = useCallback(
    (e: EtapaTelefone) =>
      setG((x) =>
        x.etapaTelefone === e
          ? x
          : { ...x, etapaTelefone: e, trilhaTelefone: [...x.trilhaTelefone, x.etapaTelefone] },
      ),
    [setG],
  );
  const voltarEtapa = useCallback(() => {
    // na primeira tela do telefone, o "Voltar" é o do assistente (o passo anterior)
    if (agora.current.trilha === 0) {
      voltar();
      return;
    }
    setG((x) => {
      const antes = x.trilhaTelefone[x.trilhaTelefone.length - 1];
      if (!antes) return x;
      return { ...x, etapaTelefone: antes, trilhaTelefone: x.trilhaTelefone.slice(0, -1) };
    });
  }, [voltar, setG]);
  const setOndeAtende = useCallback(
    (o: OndeAtende) => setG((x) => ({ ...x, ondeAtende: o })),
    [setG],
  );
  const escolherDesvio = useCallback(
    (escolha: Partial<Omit<DesvioGuardado, "conferidoAs">>) =>
      setG((x) => ({ ...x, desvio: { ...x.desvio, ...escolha, conferidoAs: null } })),
    [setG],
  );
  // a conferência fica presa à linha de agora (a outra conferência, de outra linha, deixa de valer)
  const daLinhaDeAgora = (x: Guardado, hora: string | null): Partial<Guardado> => {
    const id = agora.current.linhaId;
    if (hora === null || id === x.linha) return {};
    return { linha: id, apontadoAs: null, desvio: { ...x.desvio, conferidoAs: null } };
  };
  // a ligação conferida numa linha que já não é a ligada (outra no lugar, ou desligada) não vale
  const deOutraLinha = (hora: string | null, de: string | undefined) =>
    hora !== null && de !== undefined && de !== agora.current.linhaId;
  const conferirDesvio = useCallback(
    (hora: string | null, de?: string) => {
      if (deOutraLinha(hora, de)) return;
      setG((x) => {
        const base = { ...x, ...daLinhaDeAgora(x, hora) };
        return { ...base, desvio: { ...base.desvio, conferidoAs: hora } };
      });
    },
    [setG],
  );
  const conferirApontamento = useCallback(
    (hora: string | null, de?: string) => {
      if (deOutraLinha(hora, de)) return;
      setG((x) => ({ ...x, ...daLinhaDeAgora(x, hora), apontadoAs: hora }));
    },
    [setG],
  );
  const testarDepois = useCallback(() => {
    setG((x) => ({ ...x, passo: "pronto", testado: false }));
  }, [setG]);

  const feito = {
    ativos: { ...ativos, telefone: telefonePronto },
    vozPronta: !voz.chave && !voz.voz,
    testado: g.testado,
  };
  const resultados = passos.map((id) => resultadoDoPasso(id, passos, passo, feito));
  return {
    demo: cfg.modo === "exemplo",
    sw,
    st,
    voz,
    controle,
    linha,
    controleLinha,
    ligacoes,
    historicoFalhou: !ligacoes && !!historico.erro,
    lerHistoricoDeNovo: historico.tentarDeNovo,
    acoes: cfg.acoes,
    avisar,
    // no meio do caminho ele continua aberto mesmo com tudo ligado (falta o teste e o resumo)
    aberto: g.aberto && (temOQueLigar || g.comecou),
    emAndamento: g.comecou,
    passo,
    passos,
    resultados,
    tudoFeito: resultados.every((r) => r === "feito"),
    testado: g.testado,
    marcados,
    ativos,
    algoLigado,
    temOQueLigar,
    podeAvancar,
    esperandoTipo,
    abrir,
    abrirTelefone,
    fechar,
    marcar,
    avancar,
    voltar,
    irPara,
    pular,
    testarDepois,
    concluir,
    etapaTelefone: g.etapaTelefone,
    irEtapa,
    voltarEtapa,
    ondeAtende: g.ondeAtende,
    // as conferências de outra linha não valem para esta
    desvio: { ...g.desvio, conferidoAs: desvioConferidoAs },
    escolherDesvio,
    conferirDesvio,
    apontadoAs,
    conferirApontamento,
    linhaConferida: linhaAtiva && linhaId ? { id: linhaAtiva.id, chave: linhaId } : null,
    atendeTelefone,
    telefonePronto,
    faltaTelefone,
    setOndeAtende,
    detalhes,
    abrirDetalhes: () => {
      controle.setGaveta(true);
      setDetalhes(true);
    },
    fecharDetalhes: () => setDetalhes(false),
  };
}
