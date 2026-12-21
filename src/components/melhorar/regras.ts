// As regras puras do "Melhorar" (spec, seções 3.5, 4.1 e 5.2): os textos
// que a pessoa lê, quando o botão vale, o filtro de segredo do navegador e a conferência do texto que
// volta do servidor antes de aparecer. Sem React e sem servidor.
import { filtrarSegredos } from "@/features/plataforma/consultora/segredos";

import { MAX_DICA, type ErroMelhorar, type FonteMelhorar, type SaidaMelhorar } from "./contrato";

export const ROTULO_MELHORAR = "Melhorar";
/** A dica do botão (no hover e no foco). */
export const DICA_MELHORAR = "Melhorar meu texto";
export const ROTULO_MANTER = "Manter";
export const ROTULO_VOLTAR = "Voltar ao meu texto";
export const ROTULO_EM_PROVA = "Melhorado pela Nina";
export const ROTULO_TRABALHANDO = "A Nina está melhorando seu texto…";
export const ROTULO_LOVABLE = "usou os créditos do Lovable";
export const PEDIDO_DE_ESCOLHA = "Escolha Manter ou Voltar ao meu texto";

export const AVISO_FALHA = "Não deu para melhorar agora. Seu texto ficou como estava.";
export const AVISO_TETO = "A Nina já melhorou muitos textos hoje. Amanhã tem mais.";
export const AVISO_SEGREDO = "Seu texto tem algo parecido com uma chave ou senha. Tire antes de melhorar.";
export const AVISO_MUDOU = "O texto mudou enquanto a Nina trabalhava. Seu texto ficou como está.";
export const AVISO_CANCELADO = "Cancelado. Seu texto ficou como estava.";
export const NOTA_SEM_MUDANCA = "Já está claro. Não mudei nada.";

/** O "Melhorar" vale a partir de 15 letras (até o limite do campo). */
export const MINIMO_PARA_MELHORAR = 15;

/** Os limites só do "Melhorar" nos campos sem limite próprio (tabela 4.1): as mensagens e as observações. */
export const MAX_MELHORAR_MENSAGEM = 4_000;
export const MAX_MELHORAR_OBSERVACAO = 2_000;

/** As letras como o banco conta (por ponto de código: um emoji vale 1). */
export function letras(texto: string): number {
  let n = 0;
  for (const _ of texto) n += 1;
  return n;
}

/** O texto tem tamanho para o "Melhorar": de 15 letras (sem os espaços das pontas) ao limite. */
export function cabeNoMelhorar(texto: string, limite: number): boolean {
  const n = letras(texto.trim());
  return n >= MINIMO_PARA_MELHORAR && letras(texto) <= limite;
}

/** O filtro de segredo mudaria o texto: ele tem algo parecido com uma chave ou senha. */
export function temSegredo(texto: string): boolean {
  return filtrarSegredos(texto) !== texto;
}

/** O que a pessoa lê quando o servidor recusa. */
export function textoDoErroMelhorar(erro: ErroMelhorar): string {
  if (erro === "teto" || erro === "teto_membro") return AVISO_TETO;
  if (erro === "segredo") return AVISO_SEGREDO;
  return AVISO_FALHA;
}

/** O texto melhorado que pode aparecer, já conferido. */
export type CandidatoConferido = { texto: string; dica: string | null; fonte: FonteMelhorar };

export type Conferencia =
  | { ok: true; candidato: CandidatoConferido }
  | { ok: false; erro: ErroMelhorar };

/**
 * A conferência da tela antes de mostrar o texto (seção 4.2, passo 3, e 5.2): o pedido certo, um texto
 * não vazio que cabe no limite (em unidades de UTF-16, o jeito mais estrito), a dica dentro do tamanho,
 * a fonte conhecida, nenhum segredo (se o filtro mudaria o texto ou a dica, a resposta é recusada como
 * `segredo`) e a validação do próprio campo. Qualquer falha deixa o texto da pessoa como estava.
 */
export function conferirSaida(
  r: SaidaMelhorar | null | undefined,
  {
    geracao,
    limite,
    origem,
    validar,
  }: {
    geracao: number;
    limite: number;
    origem: string;
    validar?: ((candidato: string, origem: string) => boolean) | undefined;
  },
): Conferencia {
  if (!r || typeof r !== "object") return { ok: false, erro: "falha" };
  if (r.geracao !== geracao) return { ok: false, erro: "falha" };
  if (!r.ok) return { ok: false, erro: r.erro };
  const { texto, dica, fonte } = r;
  if (typeof texto !== "string" || !texto.trim() || texto.length > limite) return { ok: false, erro: "falha" };
  if (dica !== null && (typeof dica !== "string" || letras(dica) > MAX_DICA)) return { ok: false, erro: "falha" };
  if (fonte !== "cerebro" && fonte !== "lovable") return { ok: false, erro: "falha" };
  if (temSegredo(texto) || (dica !== null && temSegredo(dica))) return { ok: false, erro: "segredo" };
  if (validar && !validar(texto, origem)) return { ok: false, erro: "falha" };
  const dicaLimpa = dica?.trim() ? dica.trim() : null;
  return { ok: true, candidato: { texto, dica: dicaLimpa, fonte } };
}

/**
 * O mesmo texto, sem contar os espaços das pontas e os repetidos dentro de uma linha. A quebra de
 * linha conta: juntar ou separar linhas e parágrafos é mudança. O espaço no fim de uma linha não
 * conta (não se vê), e o "\r\n" vale "\n".
 */
export function mesmoTexto(a: string, b: string): boolean {
  const n = (t: string) =>
    t
      .replace(/\r\n?/g, "\n")
      .replace(/[^\S\n]+/g, " ")
      .replace(/ \n/g, "\n")
      .trim();
  return n(a) === n(b);
}

// ---------- as marcas de cada tipo ----------

/**
 * O marcador do nome na saudação do agente: a mesma expressão de MARCADOR_NOME
 * (src/features/mensageria/ligacoes/contexto.ts), copiada aqui porque aquele arquivo vai para a edge e
 * não muda. Um teste confere que as duas contam igual.
 */
const MARCADOR_NOME = String.raw`\{\s*nome\s*\}`;

/** Quantos {nome} o texto tem (sem diferença de caixa). */
export function contarNome(texto: string): number {
  return texto.match(new RegExp(MARCADOR_NOME, "gi"))?.length ?? 0;
}

function contar(texto: string, pedaco: string): number {
  let n = 0;
  for (let i = texto.indexOf(pedaco); i >= 0; i = texto.indexOf(pedaco, i + pedaco.length)) n += 1;
  return n;
}

/** O texto novo não trouxe "{{" nem "}}" que a pessoa não tinha escrito (a Meta trata como variável). */
export function semChavesDuplasNovas(candidato: string, origem: string): boolean {
  return contar(candidato, "{{") <= contar(origem, "{{") && contar(candidato, "}}") <= contar(origem, "}}");
}

/** A dica como a pessoa lê: "Dica: …" (sem repetir o "Dica" que o servidor já tenha posto). */
export function textoDaDica(dica: string): string {
  return /^dica\s*:/i.test(dica) ? dica : `Dica: ${dica}`;
}
