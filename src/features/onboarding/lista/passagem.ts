/**
 * Passagem cérebro → WhatsApp (o irCerebro do F, na ordem nova de 04/12/2026): o check do cérebro
 * se desdobra no contêiner do WhatsApp. O cérebro marca antes de avançar; a conexão lê ao montar e
 * limpa depois de montada. Fica só em memória (não vai para o sessionStorage): recarregar a página
 * entra sem o desdobrar.
 */
let desdobrarNoCerebro = false;

export function pedirDesdobra(): void {
  desdobrarNoCerebro = true;
}

/** O cérebro pediu o desdobrar? (só lê: pode rodar mais de uma vez na mesma pintura) */
export function desdobraPedido(): boolean {
  return desdobrarNoCerebro;
}

/** Limpa o pedido (no efeito de montagem da conexão). */
export function consumirDesdobra(): void {
  desdobrarNoCerebro = false;
}
