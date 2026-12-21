import { carimbo } from "./gravada";
import type { PortasTelefone } from "./portas";
import { livre, RESERVA_MS, VALIDADE_MS } from "./ramal";
import type { LinhaGravada, LinhaLida, PresencaRamal } from "./tipos";

function semPresenca(l: LinhaLida) {
  const { presencaRamal: _p, atualizadaEm: _c, ...demais } = l.parametros;
  return JSON.stringify({ ...l, atualizadoEm: undefined, parametros: demais });
}

/** A revisão da linha também muda na renovação. Só a mesma aba livre com
 * a mesma reserva e configuração pode continuar a autorização em andamento. */
export function mesmaReserva(
  linha: LinhaLida,
  reserva: LinhaGravada,
  atual: LinhaLida,
  agora: number,
) {
  const pr = atual.parametros.presencaRamal;
  return (
    !!pr &&
    pr.aba === reserva.presencaRamal?.aba &&
    pr.estado === "livre" &&
    pr.ate > agora &&
    pr.reservadoAte > agora &&
    pr.reserva === reserva.atualizadaEm &&
    semPresenca(atual) === semPresenca(linha)
  );
}

/** A reserva da chamada e os sinais do navegador dividem a trava da linha.
 * Repete só se mudou a presença da mesma aba. Cada tentativa recalcula a
 * transição sobre o novo estado, sem restaurar uma reserva ou aba antiga. */
export async function atualizarPresenca(
  p: PortasTelefone,
  linha: LinhaLida,
  relogio: () => number,
  acao: "livre" | "ocupado" | "sair" | "reservar" | "liberar",
  aba: string,
  dados?: { pedido: NonNullable<PresencaRamal["pedido"]> } | { sequencia: number; toque?: string },
): Promise<LinhaGravada | null> {
  let g = linha.parametros;
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const anterior = g.presencaRamal;
    if (g.transferencia !== "navegador" || !anterior || anterior.aba !== aba) return null;
    const agora = relogio();
    const atualizadaEm = carimbo(g.atualizadaEm, agora);
    let presenca: PresencaRamal | undefined;
    if (acao === "reservar") {
      if (!livre(anterior, agora) || !dados || !("pedido" in dados)) return null;
      presenca = {
        aba,
        sequencia: anterior.sequencia,
        estado: "livre",
        ate: anterior.ate,
        reserva: atualizadaEm,
        reservadoAte: agora + RESERVA_MS,
        pedido: dados.pedido,
      };
    } else if (acao === "liberar") {
      // A decisão final recusou esta transferência. Não expire outro toque
      // e não anuncie a aba como livre se o aparelho já estiver ocupado.
      if (!anterior.reserva || anterior.reserva !== linha.parametros.presencaRamal?.reserva)
        return null;
      presenca = {
        aba,
        sequencia: anterior.sequencia,
        estado: anterior.estado,
        ate: anterior.ate,
        reservadoAte: 0,
      };
    } else if (acao !== "sair") {
      if (anterior.ate <= agora || !dados || !("sequencia" in dados)) return null;
      // A primeira requisição pode terminar depois da repetição e até do
      // próximo toque. Reconfira a ordem também ao reler após perder a trava.
      const { sequencia } = dados;
      if (sequencia < anterior.sequencia) return null;
      if (sequencia === anterior.sequencia) return anterior.estado === acao ? g : null;
      presenca = { ...anterior, sequencia, estado: acao, ate: agora + VALIDADE_MS };
      if (
        acao === "ocupado" &&
        anterior.estado === "livre" &&
        dados.toque &&
        anterior.reserva === linha.parametros.presencaRamal?.reserva &&
        anterior.reservadoAte > agora &&
        anterior.pedido
      )
        presenca.toque = dados.toque;
      if (anterior.estado === "ocupado" && acao === "livre")
        presenca = { aba, sequencia, estado: "livre", ate: agora + VALIDADE_MS, reservadoAte: 0 };
    }
    const novo = { ...g, atualizadaEm };
    if (presenca) novo.presencaRamal = presenca;
    else delete novo.presencaRamal;
    if (await p.banco.gravarLinha(linha.id, novo, g.atualizadaEm)) return novo;
    const atual = await p.banco.lerLinhaPorId(linha.id);
    if (
      !atual ||
      atual.parametros.atualizadaEm === g.atualizadaEm ||
      semPresenca(atual) !== semPresenca(linha)
    )
      return null;
    g = atual.parametros;
  }
  return null;
}
