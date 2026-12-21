import { numeroParaDiscar, telefoneCanonico } from "./numero";
import type { LinhaNaTela } from "./tipos";

// O aviso só vale durante a chamada. Sem um resumo final, o histórico conserva o pedido.
export const INICIO_PEDIDO_EQUIPE = "Pedido de atendimento por telefone. ";
export function pedidoDaLigacao(motivo: unknown): string {
  const texto = typeof motivo === "string" ? motivo.replace(/\s+/g, " ").trim() : "";
  // Evite exibir números ou links no aviso global. O detalhe fica na conversa.
  const seguro = texto && texto.length <= 140 && !/[0-9@]|https?:|www\./i.test(texto);
  return INICIO_PEDIDO_EQUIPE + (seguro ? texto : "A pessoa pediu para falar com a equipe.");
}

export const ERRO_DESTINO_EQUIPE =
  "Use um número brasileiro com DDD, diferente do número da linha.";

export function suportaTransferencia(linha: Pick<LinhaNaTela, "provedor" | "preset">): boolean {
  return linha.provedor === "twilio" || (linha.provedor === "sip" && linha.preset === "zadarma");
}

/** A mesma normalização da discagem, sem aceitar ramais, URLs SIP ou um desvio para a própria linha. */
export function destinoDaEquipe(entrada: string, numeroLinha: string): string | null {
  const d = numeroParaDiscar(entrada);
  const linha = telefoneCanonico(numeroLinha);
  if (!linha || !d.ok || linha === d.digitos) return null;
  return d.digitos;
}
