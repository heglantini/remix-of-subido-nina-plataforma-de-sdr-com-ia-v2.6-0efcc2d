// Funções de servidor da linha de telefone (spec, seções 9 e 11, com a revisão 2
// do Sol). O servidor confere o papel em cada uma: a linha, os ajustes, a liberação e o diagnóstico
// só para admin; o estado do cartão, o "Ligar por telefone" e o "não ligar" para qualquer membro
// ativo. A lógica entra por import() dentro do handler. Uso no navegador:
//   await estadoLinhaTelefone({ data: {} })                        → { ok: true, estado }
//   await ativarLinhaTelefone({ data: { formulario } })            → { ok: true, estado }
//   await desativarLinhaTelefone({ data: { linhaId? } })           → { ok: true, estado }
//   await tentarDeNovoLinhaTelefone({ data: { linhaId?, ativa? } }) → { ok: true, estado }
//   await desistirAtivacaoLinhaTelefone({ data: {} })              → { ok: true, estado }
//   await jaApagueiLinhaTelefone({ data: {} })                     → { ok: true, estado }
//   await salvarAjustesLinhaTelefone({ data: { linhaId, campos } }) → { ok: true, estado }
//   await conferirLinhaTelefone({ data: {} })                      → { ok: true, itens }
//   await oposicoesTelefone({ data: {} })                          → { ok: true, oposicoes }
//   await liberarNumeroTelefone({ data: { numero } })              → { ok: true, resultado }
//   await agentesNosCanais({ data: {} })                           → { ok: true, agentes }
//   await estadoLigarTelefone({ data: { conversaId } })            → { ok: true, estado }
//   await ligarPorTelefone({ data: { conversaId, numero, agenteId?, objetivo? } })
//                                                                  → { ok: true, ligacaoId }
//   await marcarNaoLigarTelefone({ data: { conversaId, numero } }) → { ok: true, resultado }
// Falha: { ok: false, erro, mensagem, campo? }. Sem o adaptador real do banco (S5), todas devolvem
// { ok: false, disponivel: false } (telefoneIndisponivel em telefone/tipos.ts), e a tela não
// mostra o cartão nem o canal "Por telefone". Os tipos estão em telefone/tipos.ts.
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import {
  lerEntradaRamal,
  lerEntradaAjustesLinha,
  lerEntradaConversaTelefone,
  lerEntradaFormularioLinha,
  lerEntradaLigarTelefone,
  lerEntradaLinhaTelefone,
  lerEntradaMarcarNaoLigar,
  lerEntradaNumeroTelefone,
  lerEntradaTentarDeNovoTelefone,
  lerEntradaVaziaTelefone,
} from "./telefone/entradas";
import type { PedidoRamal } from "./telefone/ramal";
import type { FormularioLinha, PedidoAjustesLinha, PedidoLigarTelefone } from "./telefone/tipos";

// ---------------------------------------------------------------------------
// A linha (só admin, menos o estado)
// ---------------------------------------------------------------------------

export const estadoLinhaTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVaziaTelefone(entrada))
  .handler(async ({ context }) => {
    const { estadoLinhaLogica } = await import("./configuracao/linha.server");
    return estadoLinhaLogica({ supabase: context.supabase, userId: context.userId });
  });

export const ativarLinhaTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: { formulario: FormularioLinha }) => lerEntradaFormularioLinha(entrada))
  .handler(async ({ context, data }) => {
    const { ativarLinhaLogica } = await import("./configuracao/linha.server");
    return ativarLinhaLogica(
      { supabase: context.supabase, userId: context.userId },
      data.formulario,
    );
  });

// v2.3: com o id da linha que o cartão mostra, a ação não vale para outra linha
export const desativarLinhaTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: { linhaId?: string }) => lerEntradaLinhaTelefone(entrada))
  .handler(async ({ context, data }) => {
    const { desativarLinhaLogica } = await import("./configuracao/linha.server");
    return desativarLinhaLogica(
      { supabase: context.supabase, userId: context.userId },
      undefined,
      data.linhaId,
    );
  });

// v2.3 (5ª revisão do Sol no código): com `ativa`, o cartão mostrava a linha ativa
export const tentarDeNovoLinhaTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: { linhaId?: string; ativa?: boolean }) =>
    lerEntradaTentarDeNovoTelefone(entrada),
  )
  .handler(async ({ context, data }) => {
    const { tentarDeNovoLinhaLogica } = await import("./configuracao/linha.server");
    return tentarDeNovoLinhaLogica(
      { supabase: context.supabase, userId: context.userId },
      undefined,
      data.linhaId,
      data.ativa,
    );
  });

export const desistirAtivacaoLinhaTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVaziaTelefone(entrada))
  .handler(async ({ context }) => {
    const { desistirAtivacaoLinhaLogica } = await import("./configuracao/linha.server");
    return desistirAtivacaoLinhaLogica({ supabase: context.supabase, userId: context.userId });
  });

export const jaApagueiLinhaTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVaziaTelefone(entrada))
  .handler(async ({ context }) => {
    const { jaApagueiLinhaLogica } = await import("./configuracao/linha.server");
    return jaApagueiLinhaLogica({ supabase: context.supabase, userId: context.userId });
  });

async function origemRamal() {
  const { getRequest } = await import("@tanstack/react-start/server");
  return getRequest()?.headers.get("origin") ?? null;
}

export const sessaoRamal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: PedidoRamal) => lerEntradaRamal(entrada))
  .handler(async ({ context, data }) => {
    const { ramalLogica } = await import("./telefone/ramal.server");
    return ramalLogica(
      { supabase: context.supabase, userId: context.userId },
      data,
      await origemRamal(),
    );
  });

export const salvarAjustesLinhaTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: PedidoAjustesLinha) => lerEntradaAjustesLinha(entrada))
  .handler(async ({ context, data }) => {
    const { salvarAjustesLinhaLogica } = await import("./configuracao/linha.server");
    return salvarAjustesLinhaLogica(
      { supabase: context.supabase, userId: context.userId },
      data,
      undefined,
      data.campos.navegador ? await origemRamal() : null,
    );
  });

export const conferirLinhaTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVaziaTelefone(entrada))
  .handler(async ({ context }) => {
    const { conferirLinhaLogica } = await import("./configuracao/linha.server");
    return conferirLinhaLogica({ supabase: context.supabase, userId: context.userId });
  });

export const oposicoesTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVaziaTelefone(entrada))
  .handler(async ({ context }) => {
    const { listarOposicoesLogica } = await import("./configuracao/linha.server");
    return listarOposicoesLogica({ supabase: context.supabase, userId: context.userId });
  });

export const liberarNumeroTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: { numero: string }) => lerEntradaNumeroTelefone(entrada))
  .handler(async ({ context, data }) => {
    const { liberarNumeroLogica } = await import("./configuracao/linha.server");
    return liberarNumeroLogica({ supabase: context.supabase, userId: context.userId }, data.numero);
  });

export const agentesNosCanais = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada?: Record<string, never>) => lerEntradaVaziaTelefone(entrada))
  .handler(async ({ context }) => {
    const { agentesNosCanaisLogica } = await import("./configuracao/linha.server");
    return agentesNosCanaisLogica({ supabase: context.supabase, userId: context.userId });
  });

// ---------------------------------------------------------------------------
// Ligar por telefone e o "não ligar" (qualquer membro ativo)
// ---------------------------------------------------------------------------

export const estadoLigarTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: { conversaId: string }) => lerEntradaConversaTelefone(entrada))
  .handler(async ({ context, data }) => {
    const { estadoLigarTelefoneLogica } = await import("./configuracao/ligar-telefone.server");
    return estadoLigarTelefoneLogica(
      { supabase: context.supabase, userId: context.userId },
      data.conversaId,
    );
  });

export const ligarPorTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: PedidoLigarTelefone) => lerEntradaLigarTelefone(entrada))
  .handler(async ({ context, data }) => {
    const { ligarPorTelefoneLogica } = await import("./configuracao/ligar-telefone.server");
    return ligarPorTelefoneLogica({ supabase: context.supabase, userId: context.userId }, data);
  });

export const marcarNaoLigarTelefone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((entrada: { conversaId: string; numero: string }) => lerEntradaMarcarNaoLigar(entrada))
  .handler(async ({ context, data }) => {
    const { marcarNaoLigarLogica } = await import("./configuracao/ligar-telefone.server");
    return marcarNaoLigarLogica({ supabase: context.supabase, userId: context.userId }, data);
  });
