// O que o assistente "Configurar ligações" guarda no navegador: o caminho da pessoa (em que passo
// parou, o que marcou), o pedido de abrir que vem da Configuração e do Dashboard e o convite do
// Dashboard dispensado. O assistente é o da variação D, a escolhida pelo dono em 07/12/2026: o convite
// e os passos em tela cheia; parado no meio, o guia na área; e o passo do telefone pelo que a pessoa
// quer (o número de sempre ou um novo).
//
// Tudo é de um dono: o modo dos dados (o banco ou o exemplo) e a conta (o membro). Dois admins no
// mesmo navegador, ou a demonstração e o banco na mesma origem, não leem o caminho um do outro. O
// caminho guardado antes do dono (a chave da variação D do protótipo) não é lido: não dá para saber de
// quem ele era, e a conferência ou o teste de mentira da demonstração nunca vira fato no banco.

import { useDados, useModoDados } from "../../dados/ProvedorDados";

/** O dono do caminho guardado: o modo dos dados e o membro (`cfg.euId`). */
export function donoDoCaminho(modo: "banco" | "exemplo", euId: string): string {
  return `${modo}:${euId}`;
}

/** Onde fica o caminho de um dono, no navegador (localStorage). */
export function chaveDoCaminho(dono: string): string {
  return `nina:ligacoes:caminho:${dono}`;
}

/**
 * O dono do caminho fora da área Ligações (a Configuração e o Dashboard): o mesmo membro que a
 * Configuração usa (`useEu`, a conta que a rota /app já leu).
 */
export function useDonoDoCaminho(): string {
  const modo = useModoDados();
  const eu = useDados().useEu();
  return donoDoCaminho(modo, eu.membro.id);
}

/**
 * A pessoa parou no meio do assistente (o caminho começou e ainda não chegou ao fim)? É o que a
 * Configuração e o Dashboard leem para oferecer "Continuar de onde parei", mesmo com os dois tipos
 * já ligados (falta o teste e o resumo). O caminho fica no navegador (localStorage, useAssistente.ts).
 */
export function assistenteEmAndamento(dono: string | null): boolean {
  if (!dono) return false;
  try {
    const bruto =
      typeof localStorage === "undefined" ? null : localStorage.getItem(chaveDoCaminho(dono));
    if (!bruto) return false;
    const v = JSON.parse(bruto) as { passo?: unknown; comecou?: unknown } | null;
    if (!v || typeof v.passo !== "string" || v.passo === "pronto") return false;
    return v.comecou === true || v.passo !== "escolher";
  } catch {
    return false;
  }
}

/** Quem manda abrir o assistente ao chegar na área Ligações (a Configuração, o Dashboard). */
function chaveDoPedido(dono: string): string {
  return `nina:ligacoes:abrir:${dono}`;
}

export function pedirAssistente(dono: string | null): void {
  if (!dono) return;
  try {
    sessionStorage.setItem(chaveDoPedido(dono), "1");
  } catch {
    // sem a aba para guardar, a área abre com o convite
  }
}

/** Lê e apaga o pedido de abrir (vale uma vez). */
export function consumirPedidoAssistente(dono: string): boolean {
  try {
    if (sessionStorage.getItem(chaveDoPedido(dono)) !== "1") return false;
    sessionStorage.removeItem(chaveDoPedido(dono));
    return true;
  } catch {
    return false;
  }
}

/** O convite do Dashboard dispensado (nesta aba). */
function chaveDoConvite(dono: string): string {
  return `nina:ligacoes:convite:${dono}`;
}

export function conviteFechado(dono: string | null): boolean {
  if (!dono) return false;
  try {
    return sessionStorage.getItem(chaveDoConvite(dono)) === "fechado";
  } catch {
    return false;
  }
}

export function fecharConvite(dono: string | null): void {
  if (!dono) return;
  try {
    sessionStorage.setItem(chaveDoConvite(dono), "fechado");
  } catch {
    // sem a aba para guardar, o convite volta ao recarregar
  }
}
