// A conversa com ajuda do onboarding, do lado da tela, sem React (spec,
// seção 2): os textos fixos, os estados da pergunta da vez (2.2), a conversa de ajuda de cada pergunta
// guardada na memória da aba, por conta (2.3), e a leitura do que o servidor devolve antes de aparecer
// (2.5 e 5.2). O servidor é `ajudarNaConversa` (ajudar.functions.ts); as partes puras dele, em ajudar.ts.
//
// Regras que valem aqui: nada vira resposta sem a pessoa (em qualquer falha, a decisão volta para ela,
// com um botão); a ajuda não tem exemplo de empresa (o exemplo acabaria copiado para o Contexto).
import { semSegredos } from "../ajuda/segredosNaTela";
import { ROTEIRO, type CampoContexto } from "../roteiro";
import {
  MAX_AJUDA_EU,
  MAX_AJUDA_NINA,
  MAX_FALA,
  MAX_ITENS_AJUDA,
  MAX_RESPOSTA_ANTERIOR,
  MAX_SUGESTAO,
  TROCAS_ATE_SEGUIR,
  cortarUtf16,
  type ErroConversa,
  type FonteIA,
  type MensagemDeAjuda,
  type ResultadoConversa,
  type TipoPedidoConversa,
} from "./ajudar";

/* ---------- os textos ---------- */

export const ROTULO_NAO_ENTENDI = "Não entendi";
export const ROTULO_AINDA_NAO_ENTENDI = "Ainda não entendi";
/** A dica da Nina ao lado dela, no hover ou no foco da pílula; e a curta, quando só ela cabe (o celular). */
export const DICA_DA_NINA = "Não entendeu? Clica aqui que eu explico.";
export const DICA_DA_NINA_CURTA = "Clica que eu explico.";
export const TITULO_AJUDA = "Ajuda da Nina";
export const SELO_NAO_CONTA = "não conta como resposta";

export const ACAO_JA_E_RESPOSTA = "Isso já é a minha resposta";
export const ACAO_USAR_SUGESTAO = "Usar esta resposta";
export const ACAO_EDITAR_ANTES = "Editar antes";
export const ACAO_TENTAR_DE_NOVO = "Tentar de novo";
export const ACAO_USAR_COMO_RESPOSTA = "Usar como resposta";
export const ACAO_DESFAZER = "Desfazer";

/** A mensagem que ficou sem a leitura da Nina (a falha): a pessoa decide. */
export const FALA_PENDENTE = "Não consegui ler agora.";
/** A mensagem que não passa pela Nina (depois da 6ª troca ou com a ajuda desligada): a pessoa decide. */
export const FALA_PENDENTE_SEM_IA = "É a sua resposta?";
/** Uma ação que confirmaria uma resposta ou mexeria na caixa, com outro texto nela. */
export const AVISO_TEXTO_NA_CAIXA = "Você tem um texto na caixa. Envie ou apague antes.";
export const PLACEHOLDER_PENSANDO = "A Nina está pensando…";

/**
 * O navegador corta o histórico e as respostas de cada pedido aqui, em unidades UTF-16, a mesma unidade
 * do tamanho bruto que o servidor confere (ele recusa o bruto acima de 2× o limite). Contar em pontos
 * de código deixaria uma resposta longa com emoji passar do bruto, e todo pedido seguinte seria recusado.
 */
const MAX_HISTORICO_NINA = 2 * MAX_AJUDA_NINA;
const MAX_HISTORICO_EU = 2 * MAX_AJUDA_EU;
const MAX_RESPOSTA_PEDIDO = 2 * MAX_RESPOSTA_ANTERIOR;

/* ---------- os estados da pergunta da vez (seção 2.2) ---------- */

/**
 * O estado da pergunta da vez. `p` é o pedido (cada ida ao servidor tem um); `m`, a mensagem enviada.
 * `respondida` não aparece: a resposta confirmada passa a pergunta adiante, e a seguinte começa `aberta`.
 */
export type Vez =
  | { fase: "aberta" }
  | { fase: "pensando"; p: number; m: string }
  | { fase: "explicando"; p: number }
  /** O balão `idFala` da Nina tem as ações; `m` é a mensagem que ele respondeu (null na explicação). */
  | { fase: "ajuda"; p: number; m: string | null; idFala: number | null }
  | { fase: "sintese"; p: number; m: string; idFala: number; sugestao: string }
  /** `podeTentar`: o "Tentar de novo" (falha comum, antes da 6ª troca). */
  | { fase: "pendente"; p: number; m: string; podeTentar: boolean };

export const ABERTA: Vez = { fase: "aberta" };

/** O texto de recuperação do rascunho (2.3): o de `m` em pensando e pendente, ou a sugestão na síntese. */
export function textoDeRecuperacao(v: Vez): string | null {
  if (v.fase === "pensando" || v.fase === "pendente") return v.m;
  if (v.fase === "sintese") return v.sugestao;
  return null;
}

/** A Nina está com um pedido no ar: a caixa fica só leitura e as ações esperam. */
export function vezOcupada(v: Vez): boolean {
  return v.fase === "pensando" || v.fase === "explicando";
}

/* ---------- a conversa de ajuda de cada pergunta (na memória da aba, por conta) ---------- */

/**
 * Uma fala da conversa de ajuda. A da pessoa é uma mensagem que não virou resposta. A da Nina traz o
 * pedido (`p`) e a geração (`g`) de que ela veio: os botões dela só valem enquanto os dois são os
 * atuais. `idM`: a fala da pessoa que este balão respondeu (o "Isso já é a minha resposta").
 */
export type FalaAjuda =
  | { id: number; de: "eu"; texto: string }
  | {
      id: number;
      de: "nina";
      tipo: "duvida" | "sintese" | "explicacao" | "fixa" | "seguir" | "recusa";
      texto: string;
      sugestao?: string;
      p?: number;
      g?: number;
      idM?: number;
      fonte?: FonteIA;
    };

/** Por que a ajuda ficou sem IA nesta aba (2.2, `sem_acesso`; e o teto e a falta de IA). */
export type AjudaDesligada = { motivo: "sem_acesso" | "sem_ia" | "teto"; ate: number | null };

export interface LojaConversa {
  falas: Partial<Record<CampoContexto, FalaAjuda[]>>;
  /** As trocas com a IA de cada pergunta (dúvida, síntese, explicação; falha não conta). */
  trocas: Partial<Record<CampoContexto, number>>;
  /** A pessoa já usou o "Não entendi" nesta pergunta: a pílula diz "Ainda não entendi". */
  usou: Partial<Record<CampoContexto, true>>;
  desligada: AjudaDesligada | null;
  seq: number;
}

const VAZIA: LojaConversa = { falas: {}, trocas: {}, usou: {}, desligada: null, seq: 0 };
const lojas = new Map<string, LojaConversa>();
// sobe a cada esquecimento (o Sair): a resposta de um pedido feito antes não recria a conversa apagada
let epoca = 0;

/** A época das conversas: um pedido só vale se ela não mudou enquanto ele estava no ar. */
export function epocaDasConversas(): number {
  return epoca;
}

/** A conversa de ajuda da conta (vazia, se não há). */
export function lerLoja(conta: string | null): LojaConversa {
  return lojas.get(conta ?? "") ?? VAZIA;
}

export function gravarLoja(conta: string | null, loja: LojaConversa): void {
  lojas.set(conta ?? "", loja);
}

/** O Sair (e os testes): a conversa de ajuda e o contador de trocas saem com a conta. */
export function esquecerConversasComAjuda(): void {
  lojas.clear();
  epoca += 1;
}

/** A ajuda está sem IA agora (o teto vence no `ate`). */
export function ajudaDesligadaAgora(loja: LojaConversa, agora = Date.now()): boolean {
  const d = loja.desligada;
  return !!d && (d.ate === null || agora < d.ate);
}

/** Uma fala ainda sem id. */
export type FalaNova = FalaAjuda extends infer F ? (F extends FalaAjuda ? Omit<F, "id"> : never) : never;

/** Acrescenta falas à pergunta, com ids novos. Devolve a loja nova e os ids, na ordem. */
export function acrescentar(
  loja: LojaConversa,
  campo: CampoContexto,
  novas: readonly FalaNova[],
): { loja: LojaConversa; ids: number[] } {
  let seq = loja.seq;
  const ids: number[] = [];
  const comId = novas.map((f) => {
    seq += 1;
    ids.push(seq);
    return { ...f, id: seq } as FalaAjuda;
  });
  return {
    loja: { ...loja, seq, falas: { ...loja.falas, [campo]: [...(loja.falas[campo] ?? []), ...comId] } },
    ids,
  };
}

/** Tira uma fala da pergunta (a mensagem que virou a resposta). */
export function tirarFala(loja: LojaConversa, campo: CampoContexto, id: number): LojaConversa {
  const lista = loja.falas[campo];
  if (!lista) return loja;
  return { ...loja, falas: { ...loja.falas, [campo]: lista.filter((f) => f.id !== id) } };
}

/**
 * O histórico da pergunta que vai no pedido: as falas da pessoa e as explicações da Nina (sem a frase
 * de seguir e sem as recusas), as 8 mais novas, cada uma de novo pelos filtros (5.2) e com o corte bruto
 * que o servidor aceita.
 */
export function historicoDoPedido(falas: readonly FalaAjuda[]): MensagemDeAjuda[] {
  return falas
    .filter((f) => f.de === "eu" || (f.tipo !== "seguir" && f.tipo !== "recusa"))
    .map((f): MensagemDeAjuda => {
      if (f.de === "eu") return { de: "eu", texto: cortarUtf16(semSegredos(f.texto), MAX_HISTORICO_EU) };
      const texto = f.sugestao ? `${f.texto}\n${f.sugestao}` : f.texto;
      return { de: "nina", texto: cortarUtf16(semSegredos(texto), MAX_HISTORICO_NINA) };
    })
    .filter((m) => m.texto.trim())
    .slice(-MAX_ITENS_AJUDA);
}

/** As respostas já confirmadas que vão no pedido: só as do Contexto, pelos filtros e no corte bruto. */
export function respostasDoPedido(respostas: Partial<Record<CampoContexto, string>>): Partial<Record<CampoContexto, string>> {
  const r: Partial<Record<CampoContexto, string>> = {};
  for (const p of ROTEIRO) {
    const valor = respostas[p.campo];
    if (valor?.trim()) r[p.campo] = cortarUtf16(semSegredos(valor), MAX_RESPOSTA_PEDIDO);
  }
  return r;
}

/* ---------- o que o servidor devolveu, conferido na tela ---------- */

export type LidoNaTela =
  | { ok: true; tipo: "resposta" }
  | { ok: true; tipo: "duvida"; fala: string; sugestao: string | null; fonte: FonteIA }
  | { ok: true; tipo: "sintese"; fala: string; sugestao: string; fonte: FonteIA }
  | { ok: true; tipo: "explicacao"; fala: string; fonte: FonteIA }
  | { ok: false; erro: ErroConversa; voltaEm: string | null };

const ERROS: readonly string[] = ["sem_acesso", "teto", "ocupada", "demorou", "ia_indisponivel", "sem_ia", "falha"];

function letras(t: string): number {
  return Array.from(t).length;
}

/** O texto da IA pelos filtros do navegador (a troca fica à vista, com "[chave apagada]"). */
function textoNaTela(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = semSegredos(v).trim();
  return t && letras(t) <= max ? t : null;
}

/**
 * A resposta do servidor, conferida antes de aparecer: a geração do pedido, a variante do pedido
 * (o explicar só aceita a explicação; o enviar, a resposta, a dúvida e a síntese), a fala não vazia e
 * dentro do limite, a sugestão obrigatória na síntese, a fonte conhecida, tudo pelos filtros. O que não
 * passa conta como `falha` (a decisão volta para a pessoa).
 */
export function lerNaTela(r: unknown, pedido: TipoPedidoConversa, geracao: number): LidoNaTela {
  const falha: LidoNaTela = { ok: false, erro: "falha", voltaEm: null };
  if (!r || typeof r !== "object") return falha;
  const o = r as Record<string, unknown>;
  if (o["geracao"] !== geracao) return falha;
  if (o["ok"] === false) {
    const erro = o["erro"];
    if (typeof erro !== "string" || !ERROS.includes(erro)) return falha;
    const volta = o["voltaEm"];
    return { ok: false, erro: erro as ErroConversa, voltaEm: typeof volta === "string" ? volta : null };
  }
  if (o["ok"] !== true) return falha;
  const tipo = o["tipo"];
  if (pedido === "explicar" ? tipo !== "explicacao" : tipo !== "resposta" && tipo !== "duvida" && tipo !== "sintese")
    return falha;
  if (tipo === "resposta") return { ok: true, tipo };
  const fonte = o["fonte"];
  if (fonte !== "cerebro" && fonte !== "lovable") return falha;
  const fala = textoNaTela(o["fala"], MAX_FALA);
  if (!fala) return falha;
  if (tipo === "explicacao") return { ok: true, tipo, fala, fonte };
  const bruta = o["sugestao"];
  const sugestao = bruta === undefined || bruta === null ? null : textoNaTela(bruta, MAX_SUGESTAO);
  if (bruta !== undefined && bruta !== null && sugestao === null) return falha;
  if (tipo === "sintese") return sugestao ? { ok: true, tipo, fala, sugestao, fonte } : falha;
  return { ok: true, tipo: "duvida", fala, sugestao, fonte };
}

/** A data do fim do teto, em milissegundos (null quando não veio ou não se lê). */
export function fimDoTeto(voltaEm: string | null): number | null {
  if (!voltaEm) return null;
  const t = Date.parse(voltaEm);
  return Number.isFinite(t) ? t : null;
}

/** Chega a 6ª troca: depois do balão dela, a Nina diz a frase fixa (2.3). */
export function chegouNaSexta(trocasDepois: number): boolean {
  return trocasDepois === TROCAS_ATE_SEGUIR;
}

/** As trocas acabaram nesta pergunta: daí em diante, nada passa pela IA. */
export function semTrocas(loja: LojaConversa, campo: CampoContexto): boolean {
  return (loja.trocas[campo] ?? 0) >= TROCAS_ATE_SEGUIR;
}

export type { ResultadoConversa };
