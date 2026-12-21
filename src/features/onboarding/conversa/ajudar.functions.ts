// A função de servidor da conversa com ajuda do onboarding (spec,
// seção 2.5). Uso no navegador:
//   await ajudarNaConversa({ data: { conta, indice, pedido, texto, ajuda, respostas, geracao } })
//     → { ok: true, tipo: "resposta", geracao }
//     | { ok: true, tipo: "duvida", fala, sugestao?, fonte, geracao }
//     | { ok: true, tipo: "sintese", fala, sugestao, fonte, geracao }
//     | { ok: true, tipo: "explicacao", fala, fonte, geracao }
//     | { ok: false, erro, voltaEm?, geracao }
// Só o admin ativo, com a conta conferida. O pedido inválido faz o validador lançar o erro, e o
// navegador trata a recusa da promessa como falha. A lógica fica em ajudar.server.ts, que entra por
// import() dentro do handler para não ir ao navegador (ela carrega o supabaseAdmin, a chave e o
// modelo).
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { lerEntradaConversa, type EntradaConversa, type ServidorConversa } from "./ajudar";

export const ajudarNaConversa = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: EntradaConversa) => lerEntradaConversa(entrada))
  .handler(async ({ context, data }) => {
    const { ajudarNaConversaLogica } = await import("./ajudar.server");
    return ajudarNaConversaLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

/** A função no formato que a tela da conversa recebe. */
export const servidorDaConversa: ServidorConversa = {
  ajudar: (entrada) => ajudarNaConversa({ data: entrada }),
};
