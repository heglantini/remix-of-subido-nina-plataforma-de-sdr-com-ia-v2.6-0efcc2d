// A comparação entre o texto da pessoa e o da Nina, palavra por palavra: a animação usa para redigitar
// só o que mudou e para marcar as palavras novas enquanto o texto está em prova.

const semAcento = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** A palavra sem caixa, sem acento e sem a pontuação das pontas: "Manhã." e "manha" são a mesma. */
function miolo(palavra: string): string {
  return semAcento(palavra.toLowerCase()).replace(/^[^a-z0-9$%]+|[^a-z0-9$%]+$/g, "");
}

/** Um pedaço da comparação: a palavra ficou, saiu ou é nova. As quebras de linha entram como "\n". */
export type Parte =
  | { tipo: "igual"; antes: string; depois: string; ia: number; id: number }
  | { tipo: "saiu"; antes: string; ia: number }
  | { tipo: "novo"; depois: string; id: number };

/** As palavras (e as quebras de linha) de um texto. */
export function palavras(texto: string): string[] {
  return texto.match(/\n|[^\s]+/g) ?? [];
}

/** O texto de volta a partir das palavras: um espaço entre elas, nenhum em volta de uma quebra. */
export function espacoAntes(lista: readonly string[], i: number): string {
  if (i === 0) return "";
  return lista[i] === "\n" || lista[i - 1] === "\n" ? "" : " ";
}

/**
 * Compara os dois textos pela maior sequência de palavras em comum. A ordem da saída é a do texto
 * novo, com as que saíram logo antes das novas que entraram no lugar delas.
 */
export function comparar(antes: string, depois: string): Parte[] {
  const a = palavras(antes);
  const d = palavras(depois);
  const ka = a.map((p) => (p === "\n" ? p : miolo(p)));
  const kd = d.map((p) => (p === "\n" ? p : miolo(p)));
  const n = a.length;
  const m = d.length;
  // t[i][j] = o tamanho da maior sequência comum entre a[i..] e d[j..]
  const t: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      t[i]![j] = ka[i] === kd[j] && ka[i] !== "" ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
    }
  }
  const partes: Parte[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && ka[i] === kd[j] && ka[i] !== "") {
      partes.push({ tipo: "igual", antes: a[i]!, depois: d[j]!, ia: i, id: j });
      i++;
      j++;
    } else if (i < n && (j >= m || t[i + 1]![j]! >= t[i]![j + 1]!)) {
      partes.push({ tipo: "saiu", antes: a[i]!, ia: i });
      i++;
    } else {
      partes.push({ tipo: "novo", depois: d[j]!, id: j });
      j++;
    }
  }
  return partes;
}

/** A palavra do texto novo que a pessoa não tinha escrito assim (nova, ou a mesma com outro acento ou caixa). */
export function mudou(p: Parte): boolean {
  return p.tipo === "novo" || (p.tipo === "igual" && p.antes !== p.depois);
}

/** Quantos trechos mudaram (palavras seguidas contam como um). */
export function contarMudancas(partes: readonly Parte[]): number {
  let total = 0;
  let dentro = false;
  for (const p of partes) {
    const m = p.tipo !== "igual" || p.antes !== p.depois;
    if (m && !dentro) total++;
    dentro = m;
  }
  return total;
}
