// @vitest-environment node
// Ensaio da distribuição da Nina (base 0088). Nenhum acesso externo.
// O PGlite usa uma conexão. Os bloqueios entre sessões são testados no PostgreSQL 17.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  comoDono,
  conferirIgual,
  jobsEsperados,
  preparar,
  relogios,
  retratar,
  virarCopia,
} from "./copia-comum";
import { ENVIO_DISTRIBUICAO } from "./distribuicao-comum";
import { montarBase, PASTA_BASE, TEMPO_TESTE, usarBanco, type Banco } from "./montar";

const base = await montarBase();
const envioDistribuicao = join(PASTA_BASE, ENVIO_DISTRIBUICAO);
const PROJETO = "d94679c7-2b26-4518-901e-9fc120cb4aa8";
const REF = "abcdefghij0123456789";
const OUTRA = "0123456789abcdefghij";
const PEDIDO = "61880053-c02a-4494-9c55-d11c0dc117a9";
const NULO = "00000000-0000-0000-0000-000000000000";
const alvo = [PROJETO, REF, "via", 32, PEDIDO, 1];
const assinatura = "(uuid,text,text,integer,uuid,integer)";
const ativar = "select public.ativar_distribuicao_nina($1,$2,$3,$4,$5,$6) as ok";
const conferir = "select public.conferir_distribuicao_nina($1,$2,$3,$4,$5,$6) as ok";
const estado = "select public.nina_estado_distribuicao() as ok";
const modo = "select public.modo_distribuicao_nina($1,$2) as dados";
const semAcessoCron = `
  revoke all on table cron.job from dono_app;
  revoke all on all functions in schema cron, cron_imitacao from dono_app;
  revoke usage on schema cron, cron_imitacao from dono_app`;

async function dono(t: Banco, sql: string, args: unknown[] = alvo) {
  await t.sql("set role dono_app");
  try {
    return (await t.sql(sql, args))[0].ok;
  } finally {
    await t.sql("reset role");
  }
}

async function registrarMotor(t: Banco, ref: string) {
  expect(
    await t.como("service_role", null, (q) =>
      q("select public.motor_endereco_edge($1) as ok", [ref]),
    ),
  ).toEqual([{ ok: true }]);
}

async function lerModo(
  t: Banco,
  ref: string,
  canal: string,
  esperado: "nova" | "normal" | "modelo",
) {
  for (const papel of ["anon", "authenticated", "service_role"] as const) {
    for (const origem of [canal, null]) {
      const resposta = await t.como(papel, null, (q) => q(modo, [ref, origem]));
      const dados =
        esperado === "modelo" && origem !== null
          ? { modo: "modelo", projeto: PROJETO }
          : { modo: esperado };
      expect(resposta, `${papel}, canal ${origem}`).toStrictEqual([{ dados }]);
    }
  }
}

// Para comparar a mesma instalação, incluímos também as colunas variáveis que
// retratar() ignora entre cópias. Só o resumo de cada tabela sai do banco.
async function integridade(t: Banco) {
  const consultas = await t.sql(`
    select format('select %L as tabela, count(*) as total,
      md5(jsonb_agg(jsonb_build_array(x.xmin::text, x) order by to_jsonb(x))::text) as dados
      from %I.%I x', schemaname || '.' || tablename, schemaname, tablename) as sql
    from pg_tables where schemaname in ('public', 'auth', 'storage', 'cron', 'net')`);
  return {
    tabelas: await t.sql(consultas.map(({ sql }) => sql).join(" union all ") + " order by tabela"),
    gatilhos: await t.sql(`select pg_get_triggerdef(oid) as definicao, tgenabled from pg_trigger
      where tgrelid = 'auth.users'::regclass and not tgisinternal order by tgname`),
    tempoReal: await t.sql(`select * from pg_publication_tables
      where pubname = 'supabase_realtime' order by schemaname, tablename`),
  };
}

async function contasEMarca(t: Banco) {
  return (
    await t.sql(`select (select count(*) from auth.users) as contas,
    (select count(*) from public.distribuicao_nina) as marcas,
    (select count(*) from pg_trigger where tgrelid='auth.users'::regclass
      and tgname='nina_recusar_conta_modelo') as gatilhos`)
  )[0];
}

async function recusarSemAlterar(t: Banco, casos: string[]) {
  for (const sql of casos) {
    await t.sql("begin");
    try {
      await t.sql(sql);
      const antes = await integridade(t);
      await t.sql("savepoint antes; set local role dono_app");
      await t.erro(t.sql(ativar, alvo), "distribuicao_estado_invalido");
      await t.sql("rollback to antes");
      expect(await integridade(t)).toEqual(antes);
      expect(await contasEMarca(t)).toMatchObject({ marcas: 0, gatilhos: 0 });
    } catch (erro) {
      throw new Error("Caso: " + sql, { cause: erro });
    } finally {
      await t.sql("rollback");
    }
  }
}

describe("banco: distribuição da Nina", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("a migration é aditiva, reaplicável e recusa outra base", async () => {
    const posicao = base.aplicados.indexOf(ENVIO_DISTRIBUICAO);
    expect(base.aplicados[posicao - 1]).toBe("0087_nina_telefone_assumir_ramal.sql");
    const antes = await integridade(t);
    await t.aplicar(envioDistribuicao);
    await lerModo(t, REF, "via", "normal");
    await t.erro(dono(t, ativar), "distribuicao_estado_invalido");
    expect(await integridade(t)).toEqual(antes);
    expect(await contasEMarca(t)).toEqual({ contas: 0, marcas: 0, gatilhos: 0 });
    expect(await dono(t, conferir)).toBe(false);
    expect(
      await t.sql(
        "select relrowsecurity as rls from pg_class where oid='public.distribuicao_nina'::regclass",
      ),
    ).toEqual([{ rls: true }]);
    await comoDono(
      t,
      `create or replace function public.preparar_copia() returns text
      language plpgsql security definer set search_path='' as $$ begin return 'outra'; end; $$`,
    );
    await t.erro(t.aplicar(envioDistribuicao), "base_divergente_distribuicao");
    expect(await preparar(t)).toBe("outra");
  });

  it("as travas históricas recusam sobrescrever as guardas novas", async () => {
    await t.erro(
      t.aplicar(join(PASTA_BASE, "0058_nina_edge_motor.sql")),
      "funcao_mudou_antes_do_motor_edge",
    );
    await t.erro(
      t.aplicar(join(PASTA_BASE, "0075_nina_ia_lovable_2.sql")),
      "funcao_mudou_antes_da_ia_lovable",
    );
    await t.erro(
      t.aplicar(join(PASTA_BASE, "..", "nina_retornos_desfazer.sql")),
      "funcao_mudou_depois_dos_retornos",
    );
    await virarCopia(t);
    expect(await dono(t, ativar)).toBe(true);
  });

  it("a RPC só aceita ref e canal válidos, mesmo sem marca", async () => {
    for (const args of [
      [null, null],
      ["", "via"],
      [REF.toUpperCase(), "via"],
      [REF + "0", null],
      [REF.slice(1), null],
      [REF, ""],
      [REF, "VIA"],
      [REF, "outro"],
    ]) {
      await t.erro(
        t.como("anon", null, (q) => q(modo, args)),
        "distribuicao_parametros_invalidos",
      );
    }
    await t.sql("alter table public.motor rename to motor_ausente");
    await t.erro(
      t.como("anon", null, (q) => q(modo, [REF, "via"])),
      "does not exist",
    );
    await t.sql("alter table public.motor_ausente rename to motor");
    await t.sql("alter table public.distribuicao_nina rename to marca_ausente");
    await t.erro(
      t.como("anon", null, (q) => q(modo, [REF, null])),
      "does not exist",
    );
  });

  it("sem marca, só a existência da linha do motor diferencia nova de normal", async () => {
    await virarCopia(t);
    await t.sql("insert into public.configuracao(id) values (1)");
    await lerModo(t, REF, "via", "nova");
    await t.sql("delete from public.configuracao; insert into public.motor default values");
    await lerModo(t, REF, "via", "normal");
  });

  it("aceita o padrão gerenciado do Cloud e recusa privilégios extras ou herdados pela aplicação", async () => {
    await virarCopia(t);
    await t.sql("create role gerenciado_teste nologin");
    await comoDono(
      t,
      "grant select, insert on public.motor, public.distribuicao_nina to gerenciado_teste",
    );
    await t.erro(dono(t, ativar), "distribuicao_estado_invalido");
    await comoDono(
      t,
      "alter default privileges in schema public grant select, insert on tables to gerenciado_teste",
    );
    // A conferência completa pressupõe o gatilho instalado pela ativação.
    expect(await dono(t, ativar)).toBe(true);
    expect(await dono(t, conferir)).toBe(true);
    await comoDono(t, "grant update on public.motor to gerenciado_teste");
    expect(await dono(t, estado, [])).toBe(false);
    await comoDono(t, "revoke update on public.motor from gerenciado_teste");
    await t.sql("grant gerenciado_teste to authenticated");
    expect(await dono(t, estado, [])).toBe(false);
    await t.sql("revoke gerenciado_teste from authenticated");
    expect(await dono(t, ativar)).toBe(true);
    expect(await dono(t, conferir)).toBe(true);
    await lerModo(t, REF, "via", "modelo");
  });

  it("os papéis da aplicação não têm acesso à marca, às guardas privadas, à ativação ou à prova", async () => {
    expect(
      await t.sql(`select pronargs from pg_proc where pronamespace='public'::regnamespace
      and proname='nina_estado_distribuicao'`),
    ).toEqual([{ pronargs: 0 }]);
    for (const papel of ["anon", "authenticated", "service_role"] as const) {
      for (const consulta of [ativar, conferir]) {
        await t.erro(
          t.como(papel, null, (q) => q(consulta, alvo)),
          "permission denied",
        );
      }
      for (const consulta of [
        "select * from public.distribuicao_nina",
        "insert into public.distribuicao_nina default values",
        "update public.distribuicao_nina set contrato=1",
        "delete from public.distribuicao_nina",
        "truncate public.distribuicao_nina",
        "select public.nina_modelo_sob_trava()",
        "select public.nina_preparar_instalacao()",
        "select public.nina_acordar_instalacao(false)",
        "select public.tg_nina_recusar_conta_modelo()",
        "select public.manutencao_nina()",
        "select public.relogio_retornos()",
        estado,
      ])
        await t.erro(
          t.como(papel, null, (q) => q(consulta)),
          "permission denied",
        );
    }
  });

  for (const canal of ["via", "subido"]) {
    const args = [PROJETO, REF, canal, 32, PEDIDO, 1];

    it(`${canal}, a prévia deixa a cópia vazia e a ativação cria só a marca e o bloqueio`, async () => {
      await virarCopia(t);
      const vazia = await integridade(t);
      await lerModo(t, REF, canal, "nova");
      expect(await dono(t, conferir, args)).toBe(false);
      expect(await integridade(t)).toEqual(vazia);
      expect(await dono(t, ativar, args)).toBe(true);
      expect(await dono(t, conferir, args)).toBe(true);
      const antes = await t.sql("select xmin::text, * from public.distribuicao_nina");
      expect(antes).toStrictEqual([
        {
          xmin: expect.any(String),
          id: true,
          contrato: 1,
          projeto: PROJETO,
          ref: REF,
          canal,
          versao: 32,
          pedido: PEDIDO,
          vez: 1,
        },
      ]);
      expect(await dono(t, ativar, args)).toBe(true);
      expect(await t.sql("select xmin::text, * from public.distribuicao_nina")).toEqual(antes);
      expect(await dono(t, estado, [])).toBe(true);
      await lerModo(t, REF, canal, "modelo");
      await t.erro(
        t.sql(modo, [REF, canal === "via" ? "subido" : "via"]),
        "distribuicao_divergente",
      );
      await t.erro(t.sql(modo, [OUTRA, canal]), "distribuicao_divergente");
      await t.erro(t.sql(modo, [OUTRA, null]), "distribuicao_divergente");
      await t.erro(t.criarUsuario("primeira@local.invalid"), "distribuicao_cadastro_bloqueado");
      await t.erro(
        t.como("service_role", null, (q) => q("insert into auth.users default values")),
        "distribuicao_cadastro_bloqueado",
      );
      expect(await contasEMarca(t)).toEqual({ contas: 0, marcas: 1, gatilhos: 1 });
      await t.erro(
        t.sql("insert into public.distribuicao_nina select * from public.distribuicao_nina"),
        "23505",
      );
      await t.erro(t.sql("update public.distribuicao_nina set contrato=2"), "23514");
      expect(await preparar(t)).toBe("modelo");
      expect(
        await t.como("service_role", null, (q) =>
          q(
            `select
          public.motor_endereco_edge($1) a, public.motor_endereco('https://local.invalid') b,
          public.acordar_motor(true) c, public.acordar_motor(false) d`,
            [REF],
          ),
        ),
      ).toEqual([{ a: false, b: false, c: "modelo", d: "modelo" }]);
      await comoDono(t, "select public.manutencao_nina(); select public.relogio_retornos();");
      expect(await relogios(t)).toEqual([]);
      expect(await t.sql("select count(*) as n from net.http_request_queue")).toEqual([{ n: 0 }]);
      expect(await dono(t, conferir, args)).toBe(true);
      const modelo = await integridade(t);
      expect(modelo.tabelas).toEqual(
        vazia.tabelas.map((tabela) =>
          tabela.tabela === "public.distribuicao_nina"
            ? { ...tabela, total: 1, dados: expect.any(String) }
            : tabela,
        ),
      );
      expect(modelo.tempoReal).toEqual(vazia.tempoReal);
      expect(modelo.gatilhos).toHaveLength(1);
    });

    it(`${canal}, recusa o preparo parcial ou completo e preserva os dois agendamentos`, async () => {
      await virarCopia(t);
      await registrarMotor(t, REF);
      expect(await t.sql("select preparada_em from public.motor")).toEqual([
        { preparada_em: null },
      ]);
      await lerModo(t, REF, canal, "normal");
      const parcial = await integridade(t);
      await t.erro(dono(t, ativar, args), "distribuicao_estado_invalido");
      expect(await integridade(t)).toEqual(parcial);
      expect(await preparar(t)).toBe("preparada");
      expect(await relogios(t)).toHaveLength(2);
      expect(await relogios(t)).toEqual(await jobsEsperados(t));
      const pronta = await integridade(t);
      await t.erro(dono(t, ativar, args), "distribuicao_estado_invalido");
      expect(await dono(t, conferir, args)).toBe(false);
      expect(await contasEMarca(t)).toEqual({ contas: 0, marcas: 0, gatilhos: 0 });
      await lerModo(t, REF, canal, "normal");
      expect(await preparar(t)).toBe("pronta");
      expect(await integridade(t)).toEqual(pronta);
    });
  }

  it("parâmetros nulos, vazios e inválidos não criam marca nem gatilho", async () => {
    await virarCopia(t);
    const invalidos = [
      [null, NULO],
      [null, "", "outra"],
      [null, "VIA", ""],
      [null, 0, -1],
      [null, NULO, PROJETO],
      [null, 0, -1],
    ];
    for (const [i, opcoes] of invalidos.entries()) {
      for (const valor of opcoes) {
        const args: unknown[] = [...alvo];
        args[i] = valor;
        await t.erro(dono(t, ativar, args), "distribuicao_alvo_invalido");
      }
    }
    expect(await contasEMarca(t)).toEqual({ contas: 0, marcas: 0, gatilhos: 0 });
  });

  it("vínculo indivisível por projeto, ref, canal, versão, pedido, tentativa e contrato", async () => {
    await virarCopia(t);
    expect(await dono(t, ativar)).toBe(true);
    const outro = "269e7897-3cc5-4d5a-bb0d-c99fc604befc";
    for (const [i, valor] of [outro, OUTRA, "subido", 33, outro, 2].entries()) {
      const args = [...alvo];
      args[i] = valor;
      expect(await dono(t, conferir, args)).toBe(false);
      await t.erro(dono(t, ativar, args), "distribuicao_nao_confirmada");
      expect(await dono(t, conferir)).toBe(true);
    }
    await t.sql(
      "alter table public.distribuicao_nina drop constraint distribuicao_nina_contrato_check; update public.distribuicao_nina set contrato=2",
    );
    expect(await dono(t, conferir)).toBe(false);
    await t.erro(t.sql(modo, [REF, null]), "distribuicao_divergente");
    await t.erro(dono(t, ativar), "distribuicao_nao_confirmada");
  });

  it("recusa cada sinal de uso, preparo ou desvio de estrutura mesmo sem os demais", async () => {
    await virarCopia(t);
    await recusarSemAlterar(t, [
      "insert into auth.users default values",
      "insert into storage.objects(name) values ('teste')",
      "insert into public.configuracao(id) values (1)",
      "insert into public.auditoria(acao,alvo) values ('ritmo_alterado','configuracao')",
      "insert into public.etapas(chave,nome,ordem) values ('novo','Novo',10)",
      "insert into public.ia_precos(provedor,modelo,vigente_desde,fonte) values ('lovable','teste',current_date,'teste')",
      "insert into public.motor default values",
      "select public.motor_endereco_edge('" + REF + "')",
      "select public.preparar_copia()",
      "create trigger membros_primeira_conta after insert on auth.users for each row execute function public.tg_auth_primeira_conta()",
      "alter publication supabase_realtime add table public.ligacoes",
      "drop publication supabase_realtime",
      "create table public.extra(id int)",
      "alter table public.distribuicao_nina disable row level security",
      "grant select on public.distribuicao_nina to service_role",
      "grant select (ref) on public.distribuicao_nina to authenticated",
      "grant execute on function public.ativar_distribuicao_nina" + assinatura + " to public",
      "grant execute on function public.conferir_distribuicao_nina" +
        assinatura +
        " to service_role",
      "revoke execute on function public.modo_distribuicao_nina(text,text) from anon",
      "grant execute on function public.nina_estado_distribuicao() to anon",
      "grant select (chave) on public.motor to service_role",
    ]);
    expect(await dono(t, ativar)).toBe(true);
  });

  it("uma cópia já preparada continua intacta mesmo com dados, padrões ou jobs alterados", async () => {
    await virarCopia(t);
    expect(await preparar(t)).toBe("preparada");
    await registrarMotor(t, REF);
    await recusarSemAlterar(t, [
      semAcessoCron,
      "insert into auth.users default values",
      "insert into public.contatos(nome) values ('Teste')",
      "insert into storage.objects(name) values ('teste')",
      "drop trigger membros_primeira_conta on auth.users",
      "alter table auth.users disable trigger membros_primeira_conta",
      "alter publication supabase_realtime drop table public.ligacoes",
      "delete from public.configuracao",
      "update public.configuracao set modo_teste=true, modo_teste_desde=now()",
      "update public.configuracao set worker_visto_em=now()",
      "update public.configuracao set espera_lote_s=9",
      "delete from public.etapas where chave='novo'",
      "update public.etapas set nome='Outro' where chave='novo'",
      "delete from public.ia_precos where provedor='lovable'",
      "update public.ia_precos set entrada=0.22 where provedor='lovable'",
      "delete from public.motor",
      "update public.motor set tocado_em=now()",
      "update public.motor set relogio_versao=0",
      "update public.motor set relogio_em=null",
      "update public.motor set preparada_em=null",
      "update public.motor set url='https://local.invalid'",
      "update public.motor set url_edge=null, url_em=null",
      "update public.motor set url_em=null",
      "update public.motor set url_edge=replace(url_edge,'" + REF + "','" + OUTRA + "')",
      "delete from cron.job where jobname='nina-relogio'",
      "delete from cron.job",
      "insert into cron.job(schedule,command) values ('* * * * *','select 1')",
      "update cron.job set username='outra' where jobname='nina-retornos'",
      "update cron.job set database='outra' where jobname='nina-retornos'",
      "update cron.job set jobname='outra' where jobname='nina-retornos'",
      "update cron.job set active=false where jobname='nina-relogio'",
      "update cron.job set command=command || ' ' where jobname='nina-retornos'",
      "update cron.job set schedule='* * * * *' where jobname='nina-relogio'",
    ]);
    expect(await relogios(t)).toEqual(await jobsEsperados(t));
    expect(await preparar(t)).toBe("pronta");
    expect(await dono(t, conferir)).toBe(false);
  });

  it("com o catálogo do Auth do Cloud, uma identidade também impede ativação e confirmação", async () => {
    await virarCopia(t);
    await t.sql(`create table auth.identities(id integer primary key);
      grant select on auth.identities to dono_app;
      insert into auth.identities values (1)`);
    const antes = await integridade(t);
    await t.erro(dono(t, ativar), "distribuicao_estado_invalido");
    expect(await contasEMarca(t)).toEqual({ contas: 0, marcas: 0, gatilhos: 0 });
    expect(await integridade(t)).toEqual(antes);
    await t.sql("delete from auth.identities");
    expect(await dono(t, ativar)).toBe(true);
    await t.sql("insert into auth.identities values (2)");
    expect(await dono(t, conferir)).toBe(false);
    await t.erro(dono(t, ativar), "distribuicao_nao_confirmada");
  });

  it("a ativação e a prova funcionam sem acesso ao cron", async () => {
    await virarCopia(t);
    await t.sql(semAcessoCron);
    await t.erro(comoDono(t, "select * from cron.job"), "permission denied");
    expect(await dono(t, ativar)).toBe(true);
    expect(await dono(t, estado, [])).toBe(true);
    expect(await dono(t, conferir)).toBe(true);
    expect(await dono(t, ativar)).toBe(true);
    expect(await preparar(t)).toBe("modelo");
  });

  it("a marca bloqueia as rotinas mesmo se surgirem dados depois da ativação", async () => {
    await virarCopia(t);
    expect(await dono(t, ativar)).toBe(true);
    await t.sql(`
      insert into public.motor(url) values ('https://local.invalid');
      insert into public.eventos_webhook(gateway,payload,recebido_em)
        values ('meta','{}',now() - interval '31 days');
      insert into public.etapas(chave,nome,ordem) values ('novo','Novo',10);
      insert into public.contatos(nome) values ('Teste');
      insert into public.conversas(contato_id, modo) select id, 'humano' from public.contatos;
      insert into public.retornos(conversa_id, tipo, vence_em, expira_em, motivo)
        select id,'retorno',now() - interval '1 minute',now() + interval '1 hour','Teste' from public.conversas`);
    const antes = await integridade(t);
    expect(await dono(t, conferir)).toBe(false);
    await lerModo(t, REF, "via", "modelo");
    expect(await preparar(t)).toBe("modelo");
    expect(await comoDono(t, "select public.motor_confere(chave) as ok from public.motor")).toEqual(
      [{ ok: false }],
    );
    await comoDono(t, "select public.manutencao_nina(); select public.relogio_retornos()");
    expect(await integridade(t)).toEqual(antes);
  });

  it("a confirmação detecta danos posteriores e a repetição não os repara", async () => {
    await virarCopia(t);
    expect(await dono(t, ativar)).toBe(true);
    for (const sql of [
      "alter table auth.users disable trigger nina_recusar_conta_modelo",
      "alter table auth.users enable replica trigger nina_recusar_conta_modelo",
      "drop trigger nina_recusar_conta_modelo on auth.users",
      "alter table auth.users disable trigger nina_recusar_conta_modelo; insert into auth.users default values; alter table auth.users enable trigger nina_recusar_conta_modelo",
      "create or replace trigger nina_recusar_conta_modelo before insert on auth.users for each row when (false) execute function public.tg_nina_recusar_conta_modelo()",
      "create or replace trigger nina_recusar_conta_modelo after insert on auth.users for each row execute function public.tg_nina_recusar_conta_modelo()",
      "create or replace trigger nina_recusar_conta_modelo before insert on auth.users for each row execute function public.tg_auth_primeira_conta()",
      "create or replace function public.tg_nina_recusar_conta_modelo() returns trigger language plpgsql security definer set search_path='' as $$begin return new; end;$$",
      "alter function public.tg_nina_recusar_conta_modelo() stable",
      "grant update on public.distribuicao_nina to service_role",
      "grant execute on function public.nina_modelo_sob_trava() to public",
      "insert into public.etapas(chave,nome,ordem) values ('novo','Novo',10); insert into public.contatos(nome) values ('Teste')",
      "insert into public.motor(tocado_em) values (now())",
    ]) {
      await t.sql("begin");
      try {
        await t.sql(sql);
        await t.sql("set local role dono_app");
        expect(await t.sql(estado), sql).toEqual([{ ok: false }]);
        expect(await t.sql(conferir, alvo), sql).toEqual([{ ok: false }]);
        await t.erro(t.sql(ativar, alvo), "distribuicao_nao_confirmada");
      } finally {
        await t.sql("rollback");
      }
    }
    expect(await dono(t, conferir)).toBe(true);
  });

  for (const canal of ["via", "subido"]) {
    for (const herda of [true, false]) {
      it(`${canal}, instalação do aluno com bloqueio herdado = ${herda}, primeiro admin e dois jobs`, async () => {
        const args = [PROJETO, REF, canal, 32, PEDIDO, 1];
        await preparar(t);
        const original = await retratar(t);
        await virarCopia(t);
        expect(await dono(t, ativar, args)).toBe(true);
        await virarCopia(t);
        if (herda)
          await comoDono(
            t,
            `create trigger nina_recusar_conta_modelo
        before insert on auth.users for each row execute function public.tg_nina_recusar_conta_modelo()`,
          );
        const vazia = await integridade(t);
        await lerModo(t, OUTRA, canal, "nova");
        expect(await integridade(t)).toEqual(vazia);
        expect(await contasEMarca(t)).toEqual({ contas: 0, marcas: 0, gatilhos: herda ? 1 : 0 });
        expect(await preparar(t)).toBe("preparada");
        const copia = await retratar(t);
        if (herda) original.gatilhosAuth.push("nina_recusar_conta_modelo");
        conferirIgual(t, copia, original, "instalação do aluno");
        await lerModo(t, OUTRA, canal, "normal");
        await registrarMotor(t, OUTRA);
        expect(
          await t.sql("select url_edge, url_em is not null as registrado from public.motor"),
        ).toEqual([
          { url_edge: `https://${OUTRA}.supabase.co/functions/v1/nina-worker`, registrado: true },
        ]);
        expect(
          await comoDono(t, "select public.motor_confere(chave) as ok from public.motor"),
        ).toEqual([{ ok: true }]);
        const id = await t.criarUsuario("primeiro@local.invalid");
        await t.criarUsuario("segundo@local.invalid");
        expect(await t.sql("select count(*) as n from public.membros where papel='admin'")).toEqual(
          [{ n: 1 }],
        );
        expect(await t.sql("select papel from public.membros where user_id=$1", [id])).toEqual([
          { papel: "admin" },
        ]);
        expect(await relogios(t)).toHaveLength(2);
        expect(await relogios(t)).toEqual(await jobsEsperados(t));
        await comoDono(t, "select public.manutencao_nina(); select public.relogio_retornos()");
        expect(await preparar(t)).toBe("pronta");
        expect(await dono(t, conferir, args)).toBe(false);
      });
    }
  }
});
