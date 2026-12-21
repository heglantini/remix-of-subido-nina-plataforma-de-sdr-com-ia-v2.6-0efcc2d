// O freio em memória das funções de servidor: quantos pedidos a mesma conta faz por minuto. Saiu de
// diagnosticar-conexao.functions.ts (que o reexporta) para os servidores da conversa com ajuda e do
// "Melhorar" usarem sem carregar outra função de servidor (spec,
// seções 2.5 e 4.2). Puro.

/**
 * O limite por conta, na memória do servidor. Cada instância do Worker tem a sua, então ele segura
 * o clique repetido e o laço de uma aba, não um ataque espalhado; a outra trava é a de admin ativo.
 */
export function criarLimite(porMinuto: number, agora: () => number = Date.now) {
  const vezes = new Map<string, number[]>();
  return (conta: string): boolean => {
    const t = agora();
    const recentes = (vezes.get(conta) ?? []).filter((v) => t - v < 60_000);
    if (recentes.length >= porMinuto) {
      vezes.set(conta, recentes);
      return false;
    }
    recentes.push(t);
    vezes.set(conta, recentes);
    if (vezes.size > 1_000) {
      for (const [k, v] of vezes) if (v.every((x) => t - x >= 60_000)) vezes.delete(k);
    }
    return true;
  };
}
