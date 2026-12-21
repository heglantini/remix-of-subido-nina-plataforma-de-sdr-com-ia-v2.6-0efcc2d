// As tentativas de ligar por telefone de cada destino (a conversa e o número), guardadas fora da
// árvore do React (P3-15 da revisão do Sol no PR 3). No Chat, trocar para uma conversa que ainda
// carrega desmonta o botão do Ligar; a tentativa pendente, a incerta e a que acabou de sair têm de
// continuar travando o destino na volta. O número de cada abertura da janela também mora aqui, para
// a resposta de uma abertura nunca valer para outra, mesmo com o botão montado de novo.
// Só o navegador grava (o clique); no servidor, a lista fica vazia.
import { useSyncExternalStore } from "react";

/**
 * Uma tentativa de ligar por telefone, presa ao destino (a conversa e o número), e não à janela
 * (P3-3): ela sobrevive à troca de canal, a fechar e abrir a janela e à troca de conversa (P3-15).
 * - pendente: o pedido saiu e a resposta não chegou (nada mais liga para o destino);
 * - incerta: a ElevenLabs não confirmou a tempo e a ligação pode ter saído (talvez_tenha_saido;
 *   o servidor guarda a reserva). O destino fica travado até uma leitura feita depois (`desde`)
 *   mostrar o número livre, ou até o teto de uma ligação (32 min), com o texto do servidor;
 * - ligou: a ligação saiu. O destino espera uma leitura feita depois da resposta (`desde`), que
 *   mostra a ligação em andamento; a prévia lida antes dela não solta o destino (P3-15);
 * - falhou: a recusa, que só aparece na abertura em que o pedido saiu.
 */
export type TentativaTelefone =
  | { estado: "pendente"; abertura: number }
  | { estado: "incerta"; mensagem: string; desde: number; ate: number }
  | { estado: "ligou"; desde: number; ate: number }
  | { estado: "falhou"; mensagem: string; abertura: number };

type Tentativas = Readonly<Record<string, TentativaTelefone>>;

const VAZIO: Tentativas = {};
let tentativas: Tentativas = VAZIO;
let aberturas = 0;
const ouvintes = new Set<() => void>();

function assinar(ouvinte: () => void): () => void {
  ouvintes.add(ouvinte);
  return () => ouvintes.delete(ouvinte);
}

/** As tentativas de agora, que mudam junto com a lista (useSyncExternalStore). */
export function useTentativasTelefone(): Tentativas {
  return useSyncExternalStore(
    assinar,
    () => tentativas,
    () => VAZIO,
  );
}

/** Grava (ou apaga, com null) a tentativa de um destino. */
export function mudarTentativaTelefone(chave: string, t: TentativaTelefone | null): void {
  if (!t && !(chave in tentativas)) return;
  const novo = { ...tentativas };
  if (t) novo[chave] = t;
  else delete novo[chave];
  tentativas = novo;
  for (const o of ouvintes) o();
}

/** O número de uma nova abertura da janela do Ligar (único na página). */
export function proximaAberturaLigar(): number {
  aberturas += 1;
  return aberturas;
}

/** Só para os testes: começa do zero. */
export function limparTentativasTelefone(): void {
  tentativas = VAZIO;
  for (const o of ouvintes) o();
}
