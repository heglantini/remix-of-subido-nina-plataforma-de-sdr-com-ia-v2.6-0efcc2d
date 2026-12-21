// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { describe, it } from "vitest";

import { montarBase, TEMPO_TESTE, usarBanco } from "./montar";
import { cenario, entrada, ligacao } from "./telefone-comum";

const base = await montarBase();
const telefone = "554833334444";
const hash = (texto: string) => createHash("sha256").update(texto).digest("hex");

describe("Atender no navegador e assumir a mesma conversa", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("reserva o aceite pelo Chat à sessão autenticada", async () => {
    const [permissoes] = await t.sql(`
      select has_function_privilege('anon', oid, 'execute') as anonimo,
             has_function_privilege('authenticated', oid, 'execute') as membro,
             prosecdef as definer, array_to_string(proconfig, ',') as config
        from pg_proc where oid = 'public.telefone_assumir_ramal(uuid,uuid,uuid,text)'::regprocedure`);
    t.igual(permissoes, { anonimo: false, membro: true, definer: true, config: 'search_path=""' });
  });

  async function preparar() {
    const c = await cenario(t);
    const e = await entrada(t, c, telefone);
    const id = e.ligacao_id!;
    const conversa = (await ligacao(t, id)).conversa_id;
    const aba = randomUUID();
    const toque = randomUUID();
    const origem = hash(toque + ":" + telefone);
    await t.sql("select public.ligacao_passar_para_equipe($1)", [id]);
    await t.sql(
      `update public.linhas_telefone set provedor='sip',preset='zadarma',
        parametros = parametros || jsonb_build_object('transferencia','navegador',
        'presencaRamal',jsonb_build_object('estado','ocupado','aba',$2::text,'toque',$3::text,
        'ate',$4::bigint,'reservadoAte',$4::bigint,'pedido',jsonb_build_object(
        'membro',$5::uuid,'ligacao',$6::uuid,'desde',(select atualizado_em from public.ligacoes where id=$6))))
        where id=$1`,
      [c.linha, hash(aba), toque, Date.now() + 45_000, c.mAtend, id],
    );
    const assumir = async (user = c.uAtend, em = aba, chamada = toque, numero = origem) => {
      const [r] = await t.como("authenticated", user, (q) =>
        q("select public.telefone_assumir_ramal($1,$2,$3,$4) as ok", [
          c.linha,
          em,
          chamada,
          numero,
        ]),
      );
      return r.ok;
    };
    const situacao = async () =>
      (
        await t.sql(
          `select c.responsavel_id, c.aguardando_humano_desde is not null as esperando,
        (select count(*)::int from public.conversa_eventos e where e.conversa_id = c.id and tipo='assumiu') as eventos
        from public.conversas c where c.id=$1`,
          [conversa],
        )
      )[0];
    return { c, id, conversa, assumir, situacao, aba, toque };
  }

  it("preserva a espera após o pós da IA e grava uma única atribuição ao atender", async () => {
    const { c, id, assumir, situacao } = await preparar();
    await t.sql("update public.ligacoes set status='concluida' where id=$1", [id]);
    t.igual(await assumir(), true);
    t.igual(await assumir(), false);
    t.igual(await situacao(), { responsavel_id: c.mAtend, esperando: false, eventos: 1 });
  });

  it("recusa outro membro, aba, toque, origem com o mesmo final e uma reserva vencida", async () => {
    const { c, assumir, situacao, aba, toque } = await preparar();
    t.igual(await assumir(c.uAdmin), false);
    t.igual(await assumir(c.uAtend, randomUUID()), false);
    t.igual(await assumir(c.uAtend, aba, randomUUID()), false);
    t.igual(await assumir(c.uAtend, aba, toque, hash(toque + ":551133334444")), false);
    await t.sql(
      "update public.linhas_telefone set parametros=jsonb_set(parametros,'{presencaRamal,reservadoAte}','0') where id=$1",
      [c.linha],
    );
    t.igual(await assumir(), false);
    t.igual(await situacao(), { responsavel_id: null, esperando: true, eventos: 0 });
  });

  it("não tira a conversa de outro atendente nem aceita uma espera posterior", async () => {
    const { c, conversa, assumir, situacao } = await preparar();
    await t.sql(
      "update public.conversas set aguardando_humano_desde=aguardando_humano_desde+interval '1 microsecond' where id=$1",
      [conversa],
    );
    t.igual(await assumir(), false);
    await t.sql(
      "update public.conversas set aguardando_humano_desde=aguardando_humano_desde-interval '1 microsecond' where id=$1",
      [conversa],
    );
    await t.como("authenticated", c.uAdmin, (q) =>
      q("select public.assumir_conversa($1)", [conversa]),
    );
    t.igual(await assumir(), false);
    t.igual(await situacao(), { responsavel_id: c.mAdmin, esperando: false, eventos: 1 });
  });
});
