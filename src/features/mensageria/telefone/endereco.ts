// Os endereços que a ElevenLabs chama na linha de telefone (T5): só na edge, na função
// nina-ligacoes, com o caminho /linha/<linha>/<ação> (urlLinhaEdge, em nucleo/endereco-edge.ts).
// A leitura do caminho do lado da edge (o despachante) é do PR 4.
import { urlLinhaEdge } from "../nucleo/endereco-edge";
import type { AcaoLinha } from "./tipos";

/** As quatro URLs da linha; null = o ref ou o id fora do formato (a ativação para antes de criar). */
export function urlsDaLinha(ref: string | null, linhaId: string): Record<AcaoLinha, string> | null {
  if (!ref) return null;
  try {
    return {
      inicio: urlLinhaEdge(ref, linhaId, "inicio"),
      equipe: urlLinhaEdge(ref, linhaId, "equipe"),
      "nao-ligar": urlLinhaEdge(ref, linhaId, "nao-ligar"),
      "pos-chamada": urlLinhaEdge(ref, linhaId, "pos-chamada"),
    };
  } catch {
    return null;
  }
}
