// O número da Meta que existe, mas ainda não foi ativado na API do WhatsApp (o "register" da Cloud API).
//
// Adicionar o número no painel da Meta não ativa: quem ativa é o botão "Gerar token de acesso" da
// Configuração da API (ou o "Registrar" ao lado do número, no painel mais novo). Sem isso, os dois IDs e o
// token conferem, a conexão salva, e nenhuma mensagem entra nem sai. A Nina não ativa sozinha: no
// nosso teste, a Meta recusou o pedido com o token do usuário do sistema, que é o que ela usa (erro 10, 12/11/2026).
//
// Fica fora de conexao.ts, que entra nos pacotes da edge: só o "Conectar" do site usa.
import { falha, META_GRAPH, type ResultadoConexao } from "./conexao";
import { abrirPrazo, lerTexto, pedir, type OpcoesValidacao } from "./http";

/** Quanto o "Conectar" espera por esta conferência, que é só um aviso a mais. */
const PRAZO_ATIVACAO_MS = 4_000;

const semAtivar = () =>
  falha(
    "nao_encontrado",
    "Esse número está na sua conta da Meta, mas ainda não foi ativado na API do WhatsApp. No painel do app, em Casos de uso → Personalizar (o do WhatsApp) → Configuração da API, clique em Gerar token de acesso (ou em Registrar, se aparecer ao lado do número) e confirme. Depois, conecte de novo com o mesmo token de antes: o que aparece lá dura pouco.",
    "phoneId",
  );

/** Os `status` de um número que ainda não entrou na API. Sem status, ou com outro, não é prova. */
const SEM_ATIVAR = new Set(["PENDING", "DISCONNECTED", "UNVERIFIED"]);

/**
 * A recusa do número ainda não ativado, ou null. Só recusa com a prova dupla: a Meta diz que ele não está em
 * nenhuma plataforma (`platform_type` NOT_APPLICABLE) e o status é o de quem não ativou. A consulta que falha,
 * demora ou responde outra coisa não barra ninguém: o resto da conexão já conferiu.
 */
export async function recusaNumeroSemAtivar(
  campos: Record<string, string>,
  opcoes?: OpcoesValidacao,
): Promise<ResultadoConexao | null> {
  const token = (campos["token"] ?? "").trim();
  const phoneId = (campos["phoneId"] ?? "").trim();
  const prazo = abrirPrazo(opcoes?.prazoMs ?? PRAZO_ATIVACAO_MS);
  try {
    const r = await pedir(
      opcoes,
      prazo,
      `${META_GRAPH}/${encodeURIComponent(phoneId)}?fields=platform_type,status`,
      { method: "GET", headers: { Authorization: `Bearer ${token}` } },
      [token],
    );
    if (r.status < 200 || r.status >= 300) return null;
    const parado = lerTexto(r.corpo, "platform_type") === "NOT_APPLICABLE";
    return parado && SEM_ATIVAR.has(lerTexto(r.corpo, "status") ?? "") ? semAtivar() : null;
  } catch {
    return null;
  } finally {
    prazo.encerrar();
  }
}
