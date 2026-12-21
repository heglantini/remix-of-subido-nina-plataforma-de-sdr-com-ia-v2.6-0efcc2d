// Os segredos que a pessoa colou nos campos da etapa (a chave de IA, a chave da Evolution, o token):
// quem trava na chave costuma colar a chave na pergunta. Antes de a pergunta aparecer no chat, entrar
// no histórico ou ir ao servidor, o valor exato de cada campo de segredo vira "[chave apagada]", além
// do filtro do que parece chave (o servidor filtra de novo). Os valores ficam só na memória da aba,
// para valer também depois que a etapa apaga o campo (o cérebro apaga a chave recusada).
import { CHAVE_APAGADA, filtrarSegredos } from "@/features/plataforma/consultora/segredos";

/** Os campos de segredo: senha (oculta) ou marcados (o "Mostrar" troca o tipo para texto). */
export const SELETOR_SEGREDO = "input[type=password], input[data-segredo]";
// a chave global da Evolution pode ser curta ("nina", "1234"): qualquer tamanho vale, sempre como
// palavra inteira (nas pontas que são letra ou algarismo), para não apagar pedaço de outra palavra
const MINIMO = 1;
const MAX_LEMBRADOS = 12;
const lembrados: string[] = [];

/** Guarda os valores que estão agora nos campos de segredo da tela. */
export function lembrarSegredosDaTela(): void {
  if (typeof document === "undefined") return;
  for (const el of document.querySelectorAll<HTMLInputElement>(SELETOR_SEGREDO)) {
    const valor = el.value.trim();
    if (valor.length < MINIMO || lembrados.includes(valor)) continue;
    lembrados.push(valor);
    if (lembrados.length > MAX_LEMBRADOS) lembrados.shift();
  }
}

// a conta dona dos valores guardados (null: ainda não se sabe)
let dono: string | null = null;

/**
 * A conta que está na tela. Sair (a conta some) ou outra conta na mesma aba esquece os valores da
 * anterior; a conta que chega depois (o membro em cache, de null para a conta) não apaga nada.
 */
export function contaDosSegredos(conta: string | null): void {
  if (dono !== null && dono !== conta) lembrados.length = 0;
  dono = conta;
}

/** Esquece os valores guardados (a ajuda desmontada, o Sair, os testes). */
export function esquecerSegredosDaTela(): void {
  lembrados.length = 0;
  dono = null;
}

function escapar(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** O texto sem os segredos: o valor exato de cada campo de segredo e o que parece chave. */
export function semSegredos(texto: string): string {
  lembrarSegredosDaTela();
  let t = texto;
  // os mais longos antes: um segredo pode conter outro
  for (const valor of [...lembrados].sort((a, b) => b.length - a.length)) {
    // a borda de palavra só onde o valor começa ou termina com letra ou algarismo ("lua+" apaga
    // também em "lua+deu")
    const antes = /^[\p{L}\p{N}]/u.test(valor) ? "(?<![\\p{L}\\p{N}])" : "";
    const depois = /[\p{L}\p{N}]$/u.test(valor) ? "(?![\\p{L}\\p{N}])" : "";
    t = t.replace(new RegExp(`${antes}${escapar(valor)}${depois}`, "gu"), CHAVE_APAGADA);
  }
  return filtrarSegredos(t);
}

/** Quantos caracteres do começo de `a` são iguais aos de `b`. */
function comecoIgual(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/** Quantos caracteres do fim de `a` são iguais aos do fim de `b`. */
function fimIgual(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/**
 * A colagem no campo da pergunta, sem segredo: o rascunho que resulta (`texto`) e onde fica o cursor,
 * ou null quando nada muda (fica a colagem comum do navegador). O texto inteiro, como fica com a
 * colagem, é lido primeiro: pega a chave que só se completa com o que já estava escrito ("casa "
 * digitado e "verde" colado) e a que o pedaço colado sozinho esconderia ("casa " e "sk-..."). Depois,
 * o meio (o colado e o que foi apagado em volta dele) é lido sozinho: colado no meio de uma palavra,
 * o valor exato só se vê nele. As pontas são o que veio antes e depois da seleção, como estavam ou
 * filtradas sozinhas (vale a que for mais longe): uma chave que já estava no rascunho vira o marcador
 * no texto inteiro, e o texto vizinho dela não entra no meio; e a ponta filtrada sozinha, sem o
 * resto da frase, pode ver chave onde não há ("senha=circulo" de "desenha=circulo"), então a ponta
 * como estava também vale. O teto, como o maxLength faz na colagem comum, corta o fim do meio, já filtrado:
 * nenhum pedaço de chave sobra e o campo não passa do teto. Só quando os marcadores das pontas
 * sozinhos passam do teto o fim do rascunho é cortado (como no envio).
 */
export function colarSemSegredos(
  rascunho: string,
  ini: number,
  fim: number,
  colado: string,
  max: number,
): { texto: string; cursor: number } | null {
  const antes = rascunho.slice(0, ini);
  const depois = rascunho.slice(fim);
  const bruto = antes + colado + depois;
  const inteiro = semSegredos(bruto);
  // as pontas que ficaram iguais ao que já estava (como estava ou filtrado sozinho): a colagem não
  // tocou nelas. Tudo o que fica é do texto inteiro já filtrado; a ponta só decide o que o teto não corta
  const pre = Math.max(comecoIgual(inteiro, antes), comecoIgual(inteiro, semSegredos(antes)));
  const resto = inteiro.slice(pre);
  const suf = Math.max(fimIgual(resto, depois), fimIgual(resto, semSegredos(depois)));
  const meio = semSegredos(inteiro.slice(pre, inteiro.length - suf));
  const cabe = Math.max(0, max - pre - suf);
  let texto = inteiro.slice(0, pre) + meio.slice(0, cabe) + inteiro.slice(inteiro.length - suf);
  let cursor = pre + Math.min(meio.length, cabe);
  // o corte junta as pontas: o que elas formarem juntas também sai
  const deNovo = semSegredos(texto);
  if (deNovo !== texto || texto.length > max) {
    texto = deNovo.slice(0, max);
    cursor = Math.min(cursor, texto.length);
  }
  return texto === bruto ? null : { texto, cursor };
}
