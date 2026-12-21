// As funções de servidor da Nina de ajuda do onboarding (spec, seção 4).
// Uso no navegador:
//   await perguntarAjuda({ data: { pergunta, historico, contexto, geracao, conta } })
//     → { ok: true, texto, guias, conferida, fonte, restantes, geracao } | { ok: false, erro, geracao, ... }
//   await estadoAjuda({ data: {} }) → { ok: true, disponivel, fonte, motivo, restantes } | { ok: false, erro }
// Só o admin ativo. A lógica fica em ajuda.server.ts, que entra por import() dentro do handler para
// não ir ao navegador (ela carrega o supabaseAdmin, a chave e o modelo).
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { lerEntradaVazia } from "../dados/servidor.functions";
import { lerEntradaAjuda, type PedidoAjuda, type ServidorAjuda } from "./ajuda";

export const perguntarAjuda = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: PedidoAjuda) => lerEntradaAjuda(entrada))
  .handler(async ({ context, data }) => {
    const { perguntarAjudaLogica } = await import("./ajuda.server");
    return perguntarAjudaLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const estadoAjuda = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVazia(entrada))
  .handler(async ({ context }) => {
    const { estadoAjudaLogica } = await import("./ajuda.server");
    return estadoAjudaLogica({ supabase: context.supabase, userId: context.userId });
  });

/** As duas, no formato que a tela do onboarding recebe. */
export const servidorDaAjuda: ServidorAjuda = {
  perguntar: (entrada) => perguntarAjuda({ data: entrada }),
  estado: () => estadoAjuda({ data: {} }),
};
