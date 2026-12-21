// A conferência de membro das funções de servidor da onda 1 (validarConexao, validarChaveIA e
// listarModelos; spec de ligar as telas ao banco, C8). Elas não gravam nada, mas falam com o
// gateway e com o provedor de IA: só quem é membro ativo da empresa pode usar, para a função não
// virar um repassador aberto para qualquer conta logada. A pergunta é a eh_membro() do banco, com
// o cliente do usuário (o do requireSupabaseAuth), sob as regras do banco.

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";

/** A recusa de quem não é membro ativo, no formato das outras recusas destas funções. */
export type SemAcessoServidor = { ok: false; erro: "sem_acesso"; mensagem: string };

export const MENSAGEM_SEM_MEMBRO = "Sua conta não tem acesso. Peça um convite ao admin.";

const SEM_MEMBRO: SemAcessoServidor = { ok: false, erro: "sem_acesso", mensagem: MENSAGEM_SEM_MEMBRO };

/**
 * O pedido diz para qual conta (o id do membro que a tela mostra) ele foi feito: confere com a
 * sessão que o autenticou. Numa troca de conta em outra aba, a tela pode ainda mostrar a anterior
 * enquanto o pedido já sai com a sessão nova; aí ele é recusado. Sem a conta, ou com falha ao ler,
 * também recusa.
 */
export async function contaDoPedidoConfere(
  cliente: Pick<SupabaseClient<Database>, "from">,
  userId: string,
  conta: string | null | undefined,
): Promise<boolean> {
  if (!conta) return false;
  try {
    const { data, error } = await cliente.from("membros").select("id").eq("user_id", userId).maybeSingle();
    return !error && !!data && data.id === conta;
  } catch {
    return false;
  }
}

/**
 * null quando a conta é membro ativo; senão, a recusa. Falha ao perguntar (rede, erro do banco)
 * também recusa: sem a confirmação, a função não fala com o provedor.
 */
export async function exigirMembro(cliente: Pick<SupabaseClient<Database>, "rpc">): Promise<SemAcessoServidor | null> {
  try {
    const { data, error } = await cliente.rpc("eh_membro");
    if (error || data !== true) return SEM_MEMBRO;
    return null;
  } catch {
    return SEM_MEMBRO;
  }
}
