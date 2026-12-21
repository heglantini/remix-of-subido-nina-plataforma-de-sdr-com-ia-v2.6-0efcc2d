// Chaves de IA para a rodada e a transcrição. A chave decifrada só passa por aqui e pelo
// modelo; o status ("ativa", "invalida"...) vem de uma leitura à parte, porque lerChaveIA
// devolve só a chave.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";

import { lerChaveIA, type ChaveIA } from "../nucleo/conexoes.server";
import { colecao } from "../nucleo/erro-banco";

type Finalidade = Database["public"]["Enums"]["ia_finalidade"];
type StatusChave = Database["public"]["Enums"]["chave_status"];

export type ChaveLida =
  /** `versao`: o atualizada_em da linha na leitura (o gatilho o troca a cada UPDATE). */
  | { ok: true; chave: ChaveIA; status: StatusChave; versao?: string | null }
  | { ok: false; motivo: "sem_chave" | "chave_fora_de_uso" | "cifra_invalida"; id?: string };

/**
 * Chave da finalidade, se existir, estiver em uso (não removida nem inválida) e abrir. O status vem
 * da lista (no máximo uma por finalidade): a resposta sem representação (data nulo, desvio 124 do
 * PR 2) lança como o erro, e só a lista vazia é `sem_chave` (a rodada falharia como
 * chave_invalida, definitiva; rodada 4 do Sol na integração).
 */
export async function lerChaveUtilizavel(finalidade: Finalidade): Promise<ChaveLida> {
  const { data: linhas, error } = await supabaseAdmin
    .from("ia_chaves")
    .select("id, status, atualizada_em")
    .eq("finalidade", finalidade)
    .limit(2);
  if (error) throw new Error("banco_ler_chave");
  const [data] = colecao("banco_ler_chave", linhas, 1);
  if (!data) return { ok: false, motivo: "sem_chave" };
  if (data.status === "removida" || data.status === "invalida") {
    return { ok: false, motivo: "chave_fora_de_uso", id: data.id };
  }
  let chave: ChaveIA | null;
  try {
    chave = await lerChaveIA(finalidade);
  } catch (erro) {
    // cifra_indisponivel (falta a variável) é do servidor, não da chave: sobe
    if ((erro as Error)?.message === "cifra_invalida") {
      return { ok: false, motivo: "cifra_invalida", id: data.id };
    }
    throw erro;
  }
  if (!chave || chave.chave.trim() === "") return { ok: false, motivo: "sem_chave", id: data.id };
  return { ok: true, chave, status: data.status, versao: data.atualizada_em ?? null };
}

/** Marca a chave como inválida ou sem crédito. Melhor esforço: nunca lança erro. */
export async function marcarStatusChave(
  id: string,
  status: Extract<StatusChave, "invalida" | "sem_credito">,
  codigo: string,
): Promise<void> {
  try {
    await supabaseAdmin
      .from("ia_chaves")
      .update({
        status,
        ultimo_erro: codigo.slice(0, 60),
        atualizada_em: new Date().toISOString(),
      })
      .eq("id", id)
      .select("id");
  } catch {
    // o aviso da tela é secundário; a rodada já foi para humano
  }
}

/**
 * Marca a chave da voz parada pela voz da biblioteca no plano grátis (o 402 paid_plan_required).
 * O UPDATE só pega a linha como a fala a leu (`versao`, o atualizada_em da leitura, e os 4 últimos):
 * o que outro pedido gravou no meio (a falta de crédito de verdade, a chave trocada, a liberação da
 * troca de voz) fica, e a próxima fala com a mesma voz marca de novo. Devolve a versão que a marca
 * gravou (o gatilho do banco põe o now()), para o desfazer pegar só esta marca; null = não marcou.
 * Melhor esforço: nunca lança.
 */
export async function marcarVozPlanoPago(
  id: string,
  chave: string,
  versao: string | null,
): Promise<string | null> {
  try {
    let q = supabaseAdmin
      .from("ia_chaves")
      .update({
        status: "sem_credito",
        ultimo_erro: "voz_plano_pago",
        atualizada_em: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("ultimos4", chave.trim().slice(-4));
    q = versao === null ? q.is("atualizada_em", null) : q.eq("atualizada_em", versao);
    const { data, error } = await q.select("id, atualizada_em");
    if (error || !data || data.length !== 1) return null;
    return data[0]?.atualizada_em ?? null;
  } catch {
    // o aviso da tela é secundário
    return null;
  }
}

/**
 * Desfaz a marca voz_plano_pago que `marcarVozPlanoPago` gravou (a mesma `versao`): a marca de
 * outra fala, ou um erro mais novo (falta de crédito de verdade, chave recusada), fica. Melhor
 * esforço: nunca lança.
 */
export async function desfazerVozPlanoPago(id: string, versao: string): Promise<void> {
  try {
    await supabaseAdmin
      .from("ia_chaves")
      .update({ status: "ativa", ultimo_erro: null, atualizada_em: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "sem_credito")
      .eq("ultimo_erro", "voz_plano_pago")
      .eq("atualizada_em", versao)
      .select("id");
  } catch {
    // o aviso da tela é secundário
  }
}

/**
 * Volta para "ativa" a chave que estava "sem_credito" depois de uma chamada que deu certo (o
 * admin recarregou o saldo). Só troca se ainda estiver sem_credito. Melhor esforço.
 * `manter`: o ultimo_erro que esta chamada não resolve. A transcrição que deu certo com a chave
 * da voz não prova que a voz da biblioteca passou a falar: a chave marcada com voz_plano_pago fica.
 */
export async function reativarChave(id: string, manter?: string): Promise<void> {
  try {
    let q = supabaseAdmin
      .from("ia_chaves")
      .update({ status: "ativa", ultimo_erro: null, atualizada_em: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "sem_credito");
    if (manter) q = q.or(`ultimo_erro.is.null,ultimo_erro.neq.${manter}`);
    await q.select("id");
  } catch {
    // o aviso da tela é secundário
  }
}
