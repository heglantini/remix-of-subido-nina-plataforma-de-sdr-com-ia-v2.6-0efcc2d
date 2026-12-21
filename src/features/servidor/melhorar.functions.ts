// A função de servidor do "Melhorar" (spec, seção 4.2). Uso no
// navegador:
//   await melhorarTexto({ data: { conta, tipo, texto, limite, campo?, geracao } })
//     → { ok: true, texto, dica, fonte, geracao } | { ok: false, erro, voltaEm?, geracao }
// Membro ativo, com a conta conferida; os tipos das telas só do admin exigem admin. O pedido inválido
// faz o validador lançar o erro, e o navegador trata a recusa da promessa como falha. A lógica fica
// em melhorar.server.ts, que entra por import() dentro do handler para não ir ao navegador (ela
// carrega o supabaseAdmin, a chave e o modelo).
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { lerEntradaMelhorar, type PedidoMelhorar, type ServidorMelhorar } from "./melhorar";

export const melhorarTexto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: PedidoMelhorar) => lerEntradaMelhorar(entrada))
  .handler(async ({ context, data }) => {
    const { melhorarTextoLogica } = await import("./melhorar.server");
    return melhorarTextoLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

/** A função no formato que a tela recebe. */
export const servidorDoMelhorar: ServidorMelhorar = {
  melhorar: (pedido) => melhorarTexto({ data: pedido }),
};
