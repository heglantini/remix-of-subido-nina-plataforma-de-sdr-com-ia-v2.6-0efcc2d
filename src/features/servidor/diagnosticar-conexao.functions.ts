// Função de servidor: o diagnóstico de um servidor Evolution (spec,
// seção 5), chamado pela etapa do WhatsApp depois de um "Conectar" que falhou. Não grava nada.
// Uso no navegador: await diagnosticarConexao({ data: { serverUrl, apiKey, instanceName, conta } })
// (conta = o id do membro dono do formulário; o servidor recusa se não for o de quem pede).
// Resposta: { ok: true, diagnostico } (sem a chave, sem os tokens das instâncias), a recusa de quem
// não é admin ativo (só o admin conecta o WhatsApp: a função não vira um repassador aberto) ou
// "muitas_chamadas" quando a mesma conta pede demais (LIMITE_POR_MINUTO).
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { diagnosticarEvolution, type DiagnosticoEvolution } from "./diagnostico-evolution";
import { criarLimite } from "./limite";
import { contaDoPedidoConfere, MENSAGEM_SEM_MEMBRO, type SemAcessoServidor } from "./membro";

export type { DiagnosticoEvolution } from "./diagnostico-evolution";

/** Os campos da Evolution que o "Conectar" enviou. */
export type CamposDiagnostico = { serverUrl: string; apiKey: string; instanceName: string };

export type EntradaDiagnostico = CamposDiagnostico & {
  /** O membro dono do formulário (a tela): o servidor recusa se a sessão for de outra conta. */
  conta: string;
};

export type MuitasChamadas = { ok: false; erro: "muitas_chamadas" };

export type ResultadoDiagnostico = { ok: true; diagnostico: DiagnosticoEvolution } | SemAcessoServidor | MuitasChamadas;

/** Quantos diagnósticos a mesma conta pede por minuto. */
export const LIMITE_POR_MINUTO = 6;

/** Os três campos e a conta (obrigatória), como texto, com teto de tamanho. Erro genérico (sem eco do que veio). */
export function lerEntradaDiagnostico(entrada: unknown): EntradaDiagnostico {
  if (entrada === null || typeof entrada !== "object" || Array.isArray(entrada)) throw new Error("Pedido inválido.");
  const e = entrada as Record<string, unknown>;
  const texto = (nome: string, max: number) => {
    const v = e[nome] ?? "";
    if (typeof v !== "string" || v.length > max) throw new Error(`Pedido inválido: ${nome}.`);
    return v;
  };
  const conta = e["conta"];
  if (typeof conta !== "string" || !conta || conta.length > 100) throw new Error("Pedido inválido: conta.");
  return { serverUrl: texto("serverUrl", 500), apiKey: texto("apiKey", 500), instanceName: texto("instanceName", 100), conta };
}

export { criarLimite };

const podePedir = criarLimite(LIMITE_POR_MINUTO);

const SEM_ADMIN: SemAcessoServidor = { ok: false, erro: "sem_acesso", mensagem: MENSAGEM_SEM_MEMBRO };

export const diagnosticarConexao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaDiagnostico) => lerEntradaDiagnostico(entrada))
  .handler(async ({ data, context }): Promise<ResultadoDiagnostico> => {
    try {
      const { data: admin, error } = await context.supabase.rpc("eh_admin");
      if (error || admin !== true) return SEM_ADMIN;
    } catch {
      return SEM_ADMIN;
    }
    if (!(await contaDoPedidoConfere(context.supabase, context.userId, data.conta))) return SEM_ADMIN;
    if (!podePedir(context.userId)) return { ok: false, erro: "muitas_chamadas" };
    return {
      ok: true,
      diagnostico: await diagnosticarEvolution({ serverUrl: data.serverUrl, apiKey: data.apiKey, instanceName: data.instanceName }),
    };
  });
