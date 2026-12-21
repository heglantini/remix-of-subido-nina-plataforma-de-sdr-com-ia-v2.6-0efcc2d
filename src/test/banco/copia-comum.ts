// A cópia do remix nos testes do banco: preparar_copia() e o relógio, a cópia imitada (o que o remix
// de teste de 03/11/2026 trouxe: a estrutura, sem linhas, sem gatilho em auth.users, sem tempo real e
// sem agendamento) e o retrato do banco para comparar a cópia com o original. Usado pelo
// preparar-copia.test.ts e pelo telefone-copia-sem-linha.test.ts.
import type { Banco, Linha } from "./montar";

// A 0088 preserva as rotinas com nomes internos. Nas bases anteriores, as
// próprias funções públicas contêm a programação e os dados iniciais.
export const ROTINA_DE_PREPARO = `coalesce(to_regprocedure('public.nina_preparar_instalacao()'),
  to_regprocedure('public.preparar_copia()'))`;

const RELOGIO = {
  jobname: "nina-relogio",
  schedule: "17 * * * *",
  command: "select public.manutencao_nina()",
};
// O relógio dos retornos (spec, nina_retornos_relogio): o 2º job, que a
// preparar_copia instala junto do nina-relogio depois desse envio.
const RELOGIO_RETORNOS = {
  jobname: "nina-retornos",
  schedule: "* * * * *",
  command: "select public.relogio_retornos()",
};

// ---------------------------------------------------------------------------
// ajudantes
// ---------------------------------------------------------------------------

export async function preparar(t: Banco): Promise<string> {
  const [r] = await t.como("service_role", null, (q) =>
    q("select public.preparar_copia() as r", []),
  );
  return r.r as string;
}

/** Roda um SQL como o dono das funções do app (o "postgres" do real, como o cron roda). */
export async function comoDono(t: Banco, texto: string) {
  await t.sql("set role dono_app");
  try {
    return await t.sql(texto);
  } finally {
    await t.sql("reset role");
  }
}

export async function relogios(t: Banco) {
  return t.sql("select jobname, schedule, command, username, active from cron.job order by jobid");
}

/**
 * Os jobs que a preparar_copia em vigor instala, ativos e do dono: o nina-relogio e, com o
 * nina_retornos_relogio, também o nina-retornos. Decide pelo texto da função em vigor (e não pela
 * relogio_retornos, que chega no nina_retornos_funcoes): entre o nina_retornos_funcoes e o
 * nina_retornos_relogio, a preparar_copia ainda instala um job só, e o teste continua verde nos
 * dois estados.
 */
export async function jobsEsperados(t: Banco): Promise<Linha[]> {
  const [{ tem }] = await t.sql(
    `select position('nina-retornos' in p.prosrc) > 0 as tem
       from pg_catalog.pg_proc p where p.oid = ${ROTINA_DE_PREPARO}`,
  );
  return (tem ? [RELOGIO, RELOGIO_RETORNOS] : [RELOGIO]).map((j) => ({
    ...j,
    username: "dono_app",
    active: true,
  }));
}

/**
 * Quantos preços a preparar_copia em vigor semeia: 31 (0001, 0015 e 0026) e, com o
 * nina_ia_lovable_2 (spec), mais os 6 da IA do Lovable. Decide pelo texto da
 * função em vigor, como os jobsEsperados: o teste fica verde antes e depois desse envio.
 */
export async function precosEsperados(t: Banco): Promise<number> {
  const [{ tem }] = await t.sql(
    `select position('''lovable''' in p.prosrc) > 0 as tem
       from pg_catalog.pg_proc p where p.oid = ${ROTINA_DE_PREPARO}`,
  );
  return tem ? 37 : 31;
}

export async function linhaMotor(t: Banco) {
  return t.sql("select url, preparada_em, relogio_em from public.motor");
}

export async function etapas(t: Banco): Promise<string[]> {
  return (await t.sql("select chave from public.etapas order by ordem")).map(
    (l: Linha) => l.chave as string,
  );
}

export interface Retrato {
  /** As linhas de cada tabela de public, sem as colunas que o banco preenche sozinho. */
  linhas: Record<string, Linha[]>;
  gatilhosAuth: string[];
  tempoReal: string[];
  relogio: Linha[];
}

// Coluna cujo padrão muda de um banco para o outro (id sorteado, chave sorteada, hora de agora,
// sequência): fica fora da comparação.
const RE_PADRAO_VARIAVEL =
  /now\(\)|gen_random_uuid|gen_random_bytes|uuid_generate|nextval|clock_timestamp|random\(\)/i;
// Os momentos da linha do motor (gravados por preparar_copia, sem padrão) também ficam fora; o
// teste confere que existem.
const MOMENTOS_DO_MOTOR = ["url_em", "tocado_em", "preparada_em", "relogio_em"];

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;
const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;

export async function retratar(t: Banco): Promise<Retrato> {
  const tabelas = (
    await t.sql(
      `select tablename as nome from pg_catalog.pg_tables where schemaname = 'public' order by 1`,
    )
  ).map((l: Linha) => l.nome as string);
  const colunas = await t.sql(
    `select table_name as tabela, column_name as coluna, column_default as padrao
       from information_schema.columns where table_schema = 'public'`,
  );
  const linhas: Record<string, Linha[]> = {};
  for (const tabela of tabelas) {
    const fora = colunas
      .filter(
        (c: Linha) =>
          c.tabela === tabela &&
          ((c.padrao && RE_PADRAO_VARIAVEL.test(c.padrao)) ||
            (tabela === "motor" && MOMENTOS_DO_MOTOR.includes(c.coluna))),
      )
      .map((c: Linha) => literal(c.coluna as string));
    const [r] = await t.sql(
      `select coalesce(jsonb_agg(x order by x::text), '[]'::jsonb) as linhas
         from (select to_jsonb(t) - array[${fora.join(", ")}]::text[] as x
                 from public.${ident(tabela)} t) s`,
    );
    linhas[tabela] = r.linhas;
  }
  const gatilhosAuth = (
    await t.sql(
      `select tgname as nome from pg_catalog.pg_trigger
        where tgrelid = 'auth.users'::regclass and not tgisinternal order by 1`,
    )
  ).map((l: Linha) => l.nome as string);
  const tempoReal = (
    await t.sql(
      `select schemaname || '.' || tablename as nome from pg_catalog.pg_publication_tables
        where pubname = 'supabase_realtime' order by 1`,
    )
  ).map((l: Linha) => l.nome as string);
  return { linhas, gatilhosAuth, tempoReal, relogio: await relogios(t) };
}

// O que o remix de teste trouxe: a estrutura, sem as linhas, sem os gatilhos em auth.users, sem as
// tabelas do tempo real e sem agendamento.
export async function virarCopia(t: Banco): Promise<void> {
  await t.sql(`
    do $$
    declare
      r record;
    begin
      for r in select tablename from pg_catalog.pg_tables where schemaname = 'public' loop
        execute format('truncate table public.%I cascade', r.tablename);
      end loop;
      for r in select tgname from pg_catalog.pg_trigger
                where tgrelid = 'auth.users'::regclass and not tgisinternal loop
        execute format('drop trigger %I on auth.users', r.tgname);
      end loop;
      for r in select schemaname, tablename from pg_catalog.pg_publication_tables
                where pubname = 'supabase_realtime' loop
        execute format('alter publication supabase_realtime drop table %I.%I', r.schemaname, r.tablename);
      end loop;
      delete from cron.job;
    end;
    $$;
  `);
}

export function conferirIgual(t: Banco, copia: Retrato, original: Retrato, quando: string): void {
  t.igual(Object.keys(copia.linhas), Object.keys(original.linhas), `${quando}: tabelas`);
  for (const tabela of Object.keys(original.linhas)) {
    t.igual(copia.linhas[tabela], original.linhas[tabela], `${quando}: linhas de ${tabela}`);
  }
  t.igual(copia.gatilhosAuth, original.gatilhosAuth, `${quando}: gatilhos em auth.users`);
  t.igual(copia.tempoReal, original.tempoReal, `${quando}: tabelas no tempo real`);
  t.igual(copia.relogio, original.relogio, `${quando}: relógio`);
}
