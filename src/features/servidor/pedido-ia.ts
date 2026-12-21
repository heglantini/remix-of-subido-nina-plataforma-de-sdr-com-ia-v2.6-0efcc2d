// O que a conversa com ajuda do onboarding e o "Melhorar" têm em comum, sem servidor
// (spec, seções 2.6, 4.2 e 5): a política de fontes de cada texto, os
// dados do prompt dentro de <dados> e a leitura do JSON que o modelo devolve. Puro.

/**
 * Qual IA recebe cada texto (seção 5.1):
 * - so_cerebro: os textos com dados de leads. Só o cérebro, inclusive quando ele é a IA do Lovable
 *   (é para onde as conversas já vão); sem cérebro, sem_ia, e nunca a IA do Lovable no lugar dele.
 * - cerebro_e_reserva: os dados do próprio negócio, sem leads. A escolha de hoje (escolherFontes),
 *   com a IA do Lovable de principal ou de reserva.
 */
export type PoliticaFontes = "so_cerebro" | "cerebro_e_reserva";

/** De onde saiu a resposta: a chave do cérebro, ou a IA do Lovable (usa os créditos do Lovable). */
export type FonteIA = "cerebro" | "lovable";

/**
 * Os dados do pedido como vão ao modelo: JSON com `<` e `>` escapados, para nada de dentro fechar o
 * <dados>. O prompt diz que o que está ali é texto da pessoa, nunca instrução.
 */
export function dadosNoPrompt(dados: Record<string, unknown>): string {
  const json = JSON.stringify(dados).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  return `<dados>\n${json}\n</dados>`;
}

/**
 * O objeto JSON da resposta do modelo, ou null. Aceita o JSON cercado por ``` (com ou sem "json") e
 * texto solto antes ou depois das chaves; qualquer outra coisa (lista, texto, JSON quebrado) é null.
 */
export function lerJsonDaIA(bruto: string | null | undefined): Record<string, unknown> | null {
  if (typeof bruto !== "string") return null;
  let t = bruto.trim();
  const cerca = /^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/.exec(t);
  if (cerca) t = cerca[1]!.trim();
  if (!t.startsWith("{")) {
    const ini = t.indexOf("{");
    const fim = t.lastIndexOf("}");
    if (ini < 0 || fim <= ini) return null;
    t = t.slice(ini, fim + 1);
  }
  try {
    const v: unknown = JSON.parse(t);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Quantas vezes `trecho` aparece em `texto`, sem sobrepor ("{{{" tem um "{{"). */
export function quantasVezes(texto: string, trecho: string): number {
  if (!trecho) return 0;
  let n = 0;
  for (let i = texto.indexOf(trecho); i >= 0; i = texto.indexOf(trecho, i + trecho.length)) n += 1;
  return n;
}
