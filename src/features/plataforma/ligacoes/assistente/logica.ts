// A lógica do assistente "Configurar ligações", sem tela: o que cada tipo de ligação pode agora e os
// passos do caminho.

import type { EstadoLigacoes } from "@/features/mensageria/ligacoes/tipos";
import type { EstadoLinha, LinhaNaTela } from "@/features/mensageria/telefone/tipos";

import type { PosicaoNaOrdem } from "../../dados/ligacoes";
import type { AvisoMudanca } from "../../dados/tempoReal";
import { atenderNoCanal } from "../../dados/telefone";
import type { Ligacao } from "../tipos";
import { faseDoCartao, itensDoCartao, limiteBaixoLegivel } from "../verificacao";

export type TipoLigacao = "whatsapp" | "telefone";

/** O que dá para fazer agora com as ligações pelo WhatsApp. */
export type SituacaoWhats =
  | { k: "lendo" }
  | { k: "ativo"; numero: string | null }
  /** Conexão oficial da Meta, e nada que impeça: dá para ligar agora. */
  | { k: "livre" }
  /** A Meta recusou na última verificação: o limite de 2.000 (com o de hoje, se lido) ou outra regra. */
  | { k: "meta_recusa"; limite: string | null; porLimite: boolean }
  /** O WhatsApp está em outra conexão (ou em nenhuma): ligação só na oficial (Meta ou Zernio). */
  | { k: "sem_meta"; conexao: string | null }
  /** Ativando por fora, ou com pendências: o cartão de sempre resolve. */
  | { k: "pendente" };

/** O que dá para fazer agora com a linha de telefone. */
export type SituacaoTelefone =
  | { k: "lendo" }
  /** Esta conta ainda não tem a linha de telefone (o servidor não a oferece). */
  | { k: "fora" }
  | { k: "ativo"; numero: string | null }
  | { k: "livre" }
  | { k: "pendente" };

const NOME_CONEXAO: Record<string, string> = {
  zernio: "Zernio",
  evolution: "Evolution",
  zapi: "Z-API",
  lovable: "conector do Lovable",
};

export function situacaoWhats(
  estado: EstadoLigacoes | null,
  conexao: { gateway: string; ativa: boolean } | null,
  /** A leitura do estado falhou: o cartão de sempre diz o erro e tem o "Ler de novo". */
  erroLeitura: string | null = null,
): SituacaoWhats {
  if (!estado) return erroLeitura ? { k: "pendente" } : { k: "lendo" };
  if (estado.situacao === "ativa") return { k: "ativo", numero: estado.numero };
  if (estado.situacao !== "pronta" && estado.situacao !== "indisponivel") return { k: "pendente" };
  if (!estado.requisitos.conexaoMeta)
    return {
      k: "sem_meta",
      // a Zernio sem os segredos completos também cai aqui: o texto genérico, sem "está na Zernio"
      conexao:
        conexao?.ativa && conexao.gateway !== "zernio"
          ? (NOME_CONEXAO[conexao.gateway] ?? null)
          : null,
    };
  if (faseDoCartao(estado) === "bloqueada_meta") {
    const limite = itensDoCartao(estado).find(
      (i) => i.id === "meta_limite" && i.estado === "falta",
    );
    return {
      k: "meta_recusa",
      limite: limite ? limiteBaixoLegivel(limite.valor) : null,
      porLimite: !!limite,
    };
  }
  return { k: "livre" };
}

/**
 * O telefone fora do caminho do assistente: a conta sem a telefonia (o servidor não a oferece) ou com
 * as funções do servidor de antes dela (`funcoes`). Nas funções velhas, a linha gravada continua no
 * cartão de sempre, com o aviso e o Desativar de emergência; o assistente só não oferece ligar.
 */
export function situacaoTelefone(leitura: {
  disponivel: boolean | null;
  estado: EstadoLinha | null;
  funcoes: unknown;
  semResposta: boolean;
  falha: unknown;
}): SituacaoTelefone {
  if (leitura.disponivel === false || leitura.funcoes) return { k: "fora" };
  const e = leitura.estado;
  if (!e) return leitura.semResposta || leitura.falha ? { k: "pendente" } : { k: "lendo" };
  if (e.situacao === "ativa") return { k: "ativo", numero: e.linha?.numero ?? null };
  if (e.situacao === "pronta" || e.situacao === "indisponivel") return { k: "livre" };
  return { k: "pendente" };
}

/** O que falta da voz: a chave da ElevenLabs e a voz escolhida valem para os dois tipos. */
export interface FaltaVoz {
  chave: boolean;
  voz: boolean;
  /** O nome da voz escolhida, quando há. */
  nome: string | null;
}

export function faltaDaVoz(
  chaves: readonly { finalidade: string; provedor: string; status: string }[] | undefined,
  configuracao: { voz_id?: string | null; voz_nome?: string | null } | undefined,
): FaltaVoz {
  const k = chaves?.find((x) => x.finalidade === "voz");
  const chaveOk = !!k && k.provedor === "elevenlabs" && k.status === "ativa";
  const vozId = configuracao?.voz_id ?? null;
  return {
    chave: !chaveOk,
    // sem a chave, a voz gravada não se confere: escolhe de novo com a chave nova
    voz: !chaveOk || !vozId,
    nome: chaveOk && vozId ? configuracao?.voz_nome || vozId : null,
  };
}

export type IdPasso =
  | "escolher"
  | "entender"
  | "voz"
  | "whatsapp"
  | "telefone"
  | "testar"
  /** O fim: o resumo do que ficou ligado (não conta como passo). */
  | "pronto";

export type Marcados = Record<TipoLigacao, boolean>;

/** O que vem marcado ao abrir: tudo o que dá para ligar agora. */
export function marcadosDeInicio(sw: SituacaoWhats, st: SituacaoTelefone): Marcados {
  return { whatsapp: sw.k === "livre", telefone: st.k === "livre" };
}

/** Os passos do caminho, na ordem (sem o "pronto", que é o fim). */
export function passosDoCaminho(marcados: Marcados, comVoz: boolean): IdPasso[] {
  return [
    "escolher",
    "entender",
    ...(comVoz ? (["voz"] as const) : []),
    ...(marcados.whatsapp ? (["whatsapp"] as const) : []),
    ...(marcados.telefone ? (["telefone"] as const) : []),
    "testar",
  ];
}

export const NOME_PASSO: Record<IdPasso, string> = {
  escolher: "Escolher",
  entender: "Entender",
  voz: "Voz",
  whatsapp: "WhatsApp",
  telefone: "Telefone",
  testar: "Testar",
  pronto: "Pronto",
};

/**
 * O que aconteceu com um passo, para o progresso: feito de verdade (escolheu, ativou, testou), pulado
 * (passou por ele sem ativar ou sem testar), o da vez, ou ainda por vir. Passar por um passo não o
 * faz "feito": quem segue sem o WhatsApp ou deixa o teste para depois vê isso no caminho e no resumo.
 */
export type ResultadoPasso = "feito" | "pulado" | "atual" | "depois";

export interface FeitoAteAqui {
  /** O que está ligado agora. */
  ativos: Marcados;
  /** A chave e a voz estão prontas. */
  vozPronta: boolean;
  /** A pessoa disse que testou. */
  testado: boolean;
}

export function resultadoDoPasso(
  id: IdPasso,
  passos: readonly IdPasso[],
  atual: IdPasso,
  feito: FeitoAteAqui,
): ResultadoPasso {
  const iAtual = atual === "pronto" ? passos.length : passos.indexOf(atual);
  const i = passos.indexOf(id);
  if (i === iAtual) return "atual";
  // o tipo que já está ligado conta como feito mesmo com a pessoa de volta a um passo de antes
  if (id === "whatsapp" && feito.ativos.whatsapp) return "feito";
  if (id === "telefone" && feito.ativos.telefone) return "feito";
  if (i > iAtual) return "depois";
  if (id === "whatsapp" || id === "telefone") return "pulado";
  if (id === "voz") return feito.vozPronta ? "feito" : "pulado";
  if (id === "testar") return feito.testado ? "feito" : "pulado";
  return "feito";
}

/** O passo seguinte; depois do último, o "pronto". */
export function passoSeguinte(passos: readonly IdPasso[], atual: IdPasso): IdPasso {
  const i = passos.indexOf(atual);
  return passos[i + 1] ?? "pronto";
}

/** O passo anterior; null no primeiro. */
export function passoAnterior(passos: readonly IdPasso[], atual: IdPasso): IdPasso | null {
  if (atual === "pronto") return passos[passos.length - 1] ?? null;
  const i = passos.indexOf(atual);
  return i > 0 ? (passos[i - 1] ?? null) : null;
}

/**
 * O agente no número da linha ligada (o Atender no canal do telefone, como o cartão da linha lê):
 * confirmado ("ok"), ainda sendo aplicado ("aplicando") ou com a falha que pede "Tentar de novo"
 * ("erro"). Só o canal do telefone conta: o WhatsApp pendente não segura o telefone. Sem nada
 * pendente no telefone, vale quem atende; a linha sem ninguém atendendo não atende os clientes.
 */
export type AtendeTelefone = "ok" | "aplicando" | "erro";

export function atendeNoTelefone(
  ln: Pick<LinhaNaTela, "atende" | "atendePendente" | "escolhido" | "canais">,
): AtendeTelefone {
  return atenderNoCanal(ln, "telefone") ?? (ln.atende ? "ok" : "erro");
}

/** O que a conferência do telefone olha de cada ligação (as do Histórico da área). */
export type LigacaoConferida = Pick<
  Ligacao,
  "id" | "direcao" | "canal" | "iniciadaEm" | "linhaId" | "numeroExterno"
>;

/** O prazo de uma conferência, contado do toque: passado, ela para e pede "Conferir de novo". */
export const PRAZO_CONFERENCIA_MS = 10 * 60_000;

/**
 * Até quanto antes do toque a tela pode ter visto a ligação de teste: a tela orienta a pedir a
 * ligação e depois tocar, mas a que ela viu bem antes do toque (com a tela aberta há horas) é outra.
 */
export const JANELA_ANTES_DO_TOQUE_MS = PRAZO_CONFERENCIA_MS;

/** Um instante no aparelho, nos dois relógios dele. */
export interface InstanteLocal {
  /** O relógio que só anda (`performance.now()`). */
  perf: number;
  /** O relógio da parede (`Date.now()`). */
  data: number;
}

export function instanteLocal(): InstanteLocal {
  return { perf: performance.now(), data: Date.now() };
}

/**
 * O tempo que passou no aparelho de um instante a outro: o mais longo dos dois relógios dele. O
 * `performance.now()` só anda, mas para com o aparelho dormindo em alguns sistemas; o `Date.now()`
 * anda no sono, mas volta se alguém atrasar o relógio. Os dois são do mesmo aparelho: nada aqui
 * compara com o relógio de outra máquina.
 */
export function tempoEntre(de: InstanteLocal, ate: InstanteLocal): number {
  return Math.max(ate.perf - de.perf, ate.data - de.data);
}

/** A hora gravada pelo banco, em milissegundos e no resto de microssegundos (null = sem data). */
function instanteDoBanco(t: string): [number, number] | null {
  const ms = Date.parse(t);
  if (!Number.isFinite(ms)) return null;
  const fracao = /\.(\d+)/.exec(t)?.[1] ?? "";
  return [ms, Number(`${fracao}000000`.slice(3, 6))];
}

/**
 * `a` vem depois de `b` na ordem do Histórico (é mais nova: `iniciada_em` maior ou, no empate, o
 * `id` maior)? As duas horas são do banco: nada aqui compara com o relógio do aparelho. Sem data,
 * não.
 */
export function maisNovaQue(a: PosicaoNaOrdem, b: PosicaoNaOrdem): boolean {
  const x = instanteDoBanco(a.iniciadaEm);
  const y = instanteDoBanco(b.iniciadaEm);
  if (!x || !y) return false;
  if (x[0] !== y[0]) return x[0] > y[0];
  if (x[1] !== y[1]) return x[1] > y[1];
  return a.id > b.id;
}

/** O que a conferência olha. */
export interface TentativaConferencia {
  /** A linha de telefone olhada (`linhas_telefone.id`): a ligação de outra linha não conta. */
  linhaId: string;
  /**
   * A linha de base: as ligações que já estavam no banco quando a tela orientou a pedir a ligação
   * (lidas do banco depois de a orientação estar na tela). Nenhuma delas é a de teste.
   */
  base: ReadonlySet<string>;
  /**
   * A fronteira da linha de base (a página veio cheia): a posição da mais antiga dela. A ligação que
   * não passa dela na ordem do banco já estava gravada e só não coube na página. null = a página
   * não encheu, e a base tem todas.
   */
  fronteira: PosicaoNaOrdem | null;
  /**
   * As ligações que não contam: as que a pessoa disse que não eram o teste (o Não da confirmação do
   * desvio) e as das conferências encerradas.
   */
  antes: ReadonlySet<string>;
  /** Quando a tela viu cada ligação pela primeira vez (no aparelho). */
  vistas: ReadonlyMap<string, InstanteLocal>;
  /** O toque em "Já pedi, conferir" (no aparelho). */
  toque: InstanteLocal;
}

/** A conferência passou do prazo (`ate` e `agora` no relógio do aparelho: o prazo é da tela). */
export function conferenciaVencida(t: { ate: number }, agora: number): boolean {
  return agora >= t.ate;
}

/**
 * A conferência do telefone: a primeira ligação por telefone que chegou na linha olhada, não estava
 * na linha de base e, com a página dela cheia, passa da fronteira (null = nenhuma; com várias, a
 * mais antiga na ordem do banco). As ligações vêm de uma leitura do banco que começou depois do toque
 * e da linha de base (lerAteABase; nunca só do cache do Histórico). A ordem é a da tela: ela orienta
 * a pedir a ligação e depois tocar em "Já pedi, conferir"; a ligação de teste que entrou no Histórico
 * antes do toque conta, se a tela a viu no máximo JANELA_ANTES_DO_TOQUE_MS antes do toque. Não conta a de outra linha (ou sem
 * linha), a que já estava no banco na orientação (mesmo que só apareça no Histórico depois, com o
 * tempo real atrasado), a que a tela viu muito antes do toque nem as de `antes`. Nenhum relógio de
 * outra máquina entra: a base é do próprio banco, e o tempo antes do toque é do aparelho.
 * Vale para o número apontado na Zadarma (alguém liga no número da Nina) e para o desvio (alguém liga
 * no número de sempre): as duas chegam na linha como ligação de entrada pelo telefone. No desvio, a
 * ligação só prova que a Nina atendeu uma ligação: a operadora não diz para qual número ela foi
 * discada, e a pessoa confirma que foi a de teste. Sem o canal na leitura (antes do adaptador da
 * telefonia, HISTORICO_LE_CANAL), nenhuma ligação é do telefone, e nada conta.
 */
export function ligacaoQueChegou(
  ligacoes: readonly LigacaoConferida[] | undefined,
  t: TentativaConferencia,
): LigacaoConferida | null {
  if (!ligacoes) return null;
  let primeira: LigacaoConferida | null = null;
  for (const l of ligacoes) {
    if (l.canal !== "telefone" || l.direcao !== "entrada") continue;
    if (t.base.has(l.id) || t.antes.has(l.id)) continue;
    if (t.fronteira && !maisNovaQue({ iniciadaEm: l.iniciadaEm, id: l.id }, t.fronteira)) continue;
    if (!l.linhaId || l.linhaId !== t.linhaId) continue;
    const vista = t.vistas.get(l.id);
    if (!vista || tempoEntre(vista, t.toque) > JANELA_ANTES_DO_TOQUE_MS) continue;
    if (!Number.isFinite(Date.parse(l.iniciadaEm))) continue;
    if (!primeira || maisNovaQue(primeira, l)) primeira = l;
  }
  return primeira;
}

/** Quantas páginas, no máximo, cada leitura da conferência lê (de PAGINA_ENTRADAS_CONFERIDAS). */
export const PAGINAS_POR_LEITURA = 10;

/**
 * Uma leitura da conferência: as entradas da linha, página a página (da mais nova, `tamanho` por
 * página, com o cursor na última de cada uma), até a primeira que já estava no banco na orientação
 * (na linha de base ou, com a página dela cheia, sem passar da fronteira), até a última página ou até
 * PAGINAS_POR_LEITURA páginas. Devolve as que vieram antes dessa: dali para trás, nada conta. É
 * conservador: o registro novo com a posição atrás de uma ligação da linha de base (o commit tardio
 * de uma ligação discada antes, desvio 125) fica fora. Quem lê a página cancela a leitura lançando.
 */
export async function lerAteABase<T extends LigacaoConferida>(
  lerPagina: (depois: PosicaoNaOrdem | null) => Promise<readonly T[]>,
  t: Pick<TentativaConferencia, "base" | "fronteira">,
  tamanho: number,
): Promise<T[]> {
  const novas: T[] = [];
  let depois: PosicaoNaOrdem | null = null;
  for (let p = 0; p < PAGINAS_POR_LEITURA; p++) {
    const pagina = await lerPagina(depois);
    for (const l of pagina) {
      if (t.base.has(l.id)) return novas;
      if (t.fronteira && !maisNovaQue({ iniciadaEm: l.iniciadaEm, id: l.id }, t.fronteira))
        return novas;
      novas.push(l);
    }
    const ultima = pagina[pagina.length - 1];
    if (!ultima || pagina.length < tamanho) return novas;
    depois = { iniciadaEm: ultima.iniciadaEm, id: ultima.id };
  }
  return novas;
}

/**
 * O aviso do tempo real pode trazer a ligação de teste desta linha (uma ligação inserida ou mudada,
 * de entrada pelo telefone na linha)? Sem o dado no aviso, pode. O apagado, não: ele não traz
 * ligação nova.
 */
export function avisoDaLinha(aviso: AvisoMudanca, linhaId: string): boolean {
  if (aviso.table !== "ligacoes" || aviso.eventType === "DELETE") return false;
  const nova = aviso.new ?? {};
  const pode = (coluna: string, valor: string) =>
    nova[coluna] === undefined || nova[coluna] === valor;
  return pode("linha_id", linhaId) && pode("canal", "telefone") && pode("direcao", "entrada");
}

/** Os 4 últimos dígitos do número que ligou (null = número oculto ou que não é número). */
export function finalDoNumero(numero: string | null | undefined): string | null {
  const d = (numero ?? "").replace(/\D/g, "");
  return d.length >= 4 ? d.slice(-4) : null;
}
