// @vitest-environment node
// As reservas da IA do "Não entendi" e do "Melhorar": o banco (spec,
// seção 6). Os 2 envios ao agente do Lovable, em ordem: nina_ia_reservas_tabela (a tabela
// nina_ia_reservas) e nina_ia_reservas_funcoes (os tetos, a reserva e o registro do custo). No molde
// da consultora (consultora.test.ts), sem mudar as funções dela.
// Os envios ficam fora do repositório até o agente do Lovable aplicar: os testes daqui pulam, com o
// motivo no título, salvo com os 2 arquivos em NINA_SQL_EXTRA (em ordem, separados por vírgula) ou
// já copiados para a base.
// Concorrência: o PGlite é um backend só, então duas reservas não se cruzam aqui. Este arquivo
// confere a trava pelo texto e cada ordem das chamadas; a virada do dia sai do relógio do PGlite, que
// segue o Date.now() do Node. As corridas de verdade ficam em ia-reservas-corrida.test.ts, num
// PostgreSQL de verdade.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { describe, it } from "vitest";

import {
  arquivosBase,
  arquivosExtra,
  arquivosMigrations,
  montarBase,
  temFuncao,
  TEMPO_TESTE,
  usarBanco,
  type Banco,
  type Consulta,
  type Linha,
} from "./montar";

const NOME = "nina_ia_reservas";
const base = await montarBase();
const todos = [...(await arquivosMigrations()), ...arquivosExtra()];
const acharArquivo = (parte: string) => todos.find((a) => basename(a).includes(parte));
const ARQ_TABELA = acharArquivo("nina_ia_reservas_tabela");
const ARQ_FUNCOES = acharArquivo("nina_ia_reservas_funcoes");

const temTabela = base.aplicados.some((a) => a.includes("nina_ia_reservas_tabela"));
const temFuncoes =
  temFuncao(base, "nina_ia_tetos") &&
  temFuncao(base, "nina_ia_reservar") &&
  temFuncao(base, "nina_ia_registrar");
const temArquivos = Boolean(ARQ_TABELA && ARQ_FUNCOES);

// O banco sem os 2 envios, para as travas: com a cópia já na base, corta pelo nome do 1º (ele e o que
// vem depois ficam fora); senão, a base inteira, sem NINA_SQL_EXTRA nem as migrations sem cópia.
const copiaNaBase =
  ARQ_TABELA && (await arquivosBase()).includes(ARQ_TABELA) ? basename(ARQ_TABELA) : null;
const baseSem = temArquivos
  ? await montarBase({
      semExtra: true,
      filtroMigrations: (nome) => (copiaNaBase ? nome < copiaNaBase : !nome.includes(NOME)),
    })
  : null;
// só a imitação do Supabase (sem a estrutura inicial): para as travas que conferem a base
const baseVazia = temArquivos ? await montarBase({ modo: "imitacao" }) : null;

const PULA =
  "pulado: os envios nina_ia_reservas_tabela e nina_ia_reservas_funcoes não estão na base nem em NINA_SQL_EXTRA";
const titulo = (texto: string, roda: boolean) => (roda ? texto : `${texto} (${PULA})`);

const TETO = 300;
const TETO_MEMBRO = 100;
const NOVAS = ["nina_ia_registrar(uuid,text,jsonb)", "nina_ia_reservar(uuid,text)", "nina_ia_tetos(text)"];

// ---------------------------------------------------------------------------
// ajudantes
// ---------------------------------------------------------------------------

type Uso = "conversa" | "melhorar";

/** Um comando como o servidor (service_role). */
function servidor(t: Banco, texto: string, params?: unknown[]) {
  return t.como("service_role", null, (q) => q(texto, params));
}

async function tetos(t: Banco, uso: string | null): Promise<Linha> {
  const [r] = await servidor(t, "select public.nina_ia_tetos($1) as r", [uso]);
  return r.r;
}

async function reservar(t: Banco, membro: string | null, uso: string | null): Promise<Linha> {
  const [r] = await servidor(t, "select public.nina_ia_reservar($1, $2) as r", [membro, uso]);
  return r.r;
}

async function registrar(
  t: Banco,
  reserva: string | null,
  resultado: string | null,
  chamadas: unknown,
): Promise<Linha> {
  const [r] = await servidor(t, "select public.nina_ia_registrar($1, $2, $3::jsonb) as r", [
    reserva,
    resultado,
    chamadas === null ? null : JSON.stringify(chamadas),
  ]);
  return r.r;
}

/** Uma chamada do jeito que o servidor monta (os campos de ia_chamadas que ele calcula). */
function chamada(passo: number, usd: number | null, extra: Record<string, unknown> = {}) {
  return {
    provedor: "anthropic",
    modelo: "claude-haiku-teste",
    passo,
    tokens_entrada: 1000 * passo,
    tokens_cache_leitura: 0,
    tokens_cache_escrita: 0,
    tokens_saida: 100 * passo,
    tokens_raciocinio: 0,
    custo_usd: usd,
    custo_origem: usd === null ? "sem_preco" : "tabela",
    preco_id: null,
    request_id: `req-${passo}`,
    uso_bruto: { input_tokens: 1000 * passo },
    ...extra,
  };
}

/** Admin (a 1ª conta), atendente e uma conta sem membro. */
async function equipe(t: Banco) {
  const uAdmin = await t.criarUsuario("admin@empresa.exemplo", "Admin");
  const uAtend = await t.criarUsuario("atendente@empresa.exemplo", "Atendente");
  const [{ id: mAdmin }] = await t.sql("select id from public.membros where user_id = $1", [uAdmin]);
  const [{ id: mAtend }] = await t.sql(
    `insert into public.membros (user_id, nome, email, papel)
     values ($1, 'Marina', 'atendente@empresa.exemplo', 'atendente') returning id`,
    [uAtend],
  );
  return { uAdmin, uAtend, mAdmin: mAdmin as string, mAtend: mAtend as string };
}

/** Um membro a mais, sem conta. */
async function membroExtra(t: Banco, n: number): Promise<string> {
  const [{ id }] = await t.sql(
    `insert into public.membros (nome, email, papel) values ($1, $2, 'atendente') returning id`,
    [`Extra ${n}`, `extra${n}@empresa.exemplo`],
  );
  return id as string;
}

/**
 * Reservas já gravadas (como superusuário), para encher o dia sem chamar a reserva. status
 * 'reservada' grava uma reserva vencida (sem registro, com o prazo passado).
 */
async function encher(
  t: Banco,
  n: number,
  o: { uso: Uso; membro?: string | null; dia?: "hoje" | "ontem" | string; status?: string },
) {
  const dia =
    o.dia === undefined || o.dia === "hoje"
      ? "(now() at time zone 'America/Sao_Paulo')::date"
      : o.dia === "ontem"
        ? "(now() at time zone 'America/Sao_Paulo')::date - 1"
        : `'${o.dia}'::date`;
  const status = o.status ?? "respondida";
  const fechada = status !== "reservada";
  await t.sql(
    `insert into public.nina_ia_reservas (membro_id, uso, dia, status, reservada_em, prazo_em, registrada_em, passos, tokens_entrada, tokens_saida)
     select $1::uuid, $2, ${dia}, $3, now() - interval '1 hour', now() - interval '59 minutes',
            ${fechada ? "now() - interval '58 minutes'" : "null"}, ${fechada ? "1, 10, 10" : "null, null, null"}
       from generate_series(1, $4::int)`,
    [o.membro ?? null, o.uso, status, n],
  );
}

async function contar(t: Banco, filtro = "true", params: unknown[] = []): Promise<number> {
  const [r] = await t.sql(`select count(*)::int as n from public.nina_ia_reservas where ${filtro}`, params);
  return r.n as number;
}

async function hojeSp(t: Banco): Promise<string> {
  const [r] = await t.sql("select to_char((now() at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD') as d");
  return r.d as string;
}

async function viradaSp(t: Banco): Promise<number> {
  const [r] = await t.sql(
    "select (((now() at time zone 'America/Sao_Paulo')::date + 1)::timestamp at time zone 'America/Sao_Paulo') as v",
  );
  return (r.v as Date).getTime();
}

async function md5s(t: { sql: Consulta }): Promise<Record<string, string>> {
  const linhas = await t.sql(
    `select e.nome, md5(p.prosrc) as h
       from unnest($1::text[]) e(nome)
       join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)`,
    [NOVAS],
  );
  return Object.fromEntries(linhas.map((l) => [l.nome, l.h]));
}

/** O SELECT de conferência do cabeçalho de um envio (as linhas "--   " depois do aviso). */
function consultaDoCabecalho(texto: string): string {
  const linhas = texto.split("\n");
  const aviso = linhas.findIndex((l) => l.includes("conferir em producao"));
  const ini = linhas.findIndex((l, k) => k > aviso && l.startsWith("--   select"));
  const fim = linhas.findIndex((l, k) => k > ini && l.startsWith("-- Antes"));
  if (aviso < 0 || ini < 0 || fim < 0) throw new Error("o cabeçalho não tem o SELECT de conferência");
  const corpo = linhas.slice(ini, fim).map((l) => {
    if (!l.startsWith("--   ")) throw new Error(`linha fora do SELECT do cabeçalho: ${l}`);
    return l.slice(5);
  });
  const sql = corpo.join("\n");
  if (sql.includes(";")) throw new Error("o SELECT do cabeçalho tem de ser uma instrução só");
  return sql;
}

const ms = (v: unknown) => (typeof v === "string" ? Date.parse(v) : v instanceof Date ? v.getTime() : NaN);

/** Liga o relógio do PGlite (que segue o Date.now() do Node) num instante; devolve o desligar. */
function relogioEm(iso: string): (novo?: string) => void {
  const real = Date.now;
  let desl = Date.parse(iso) - real();
  Date.now = () => real() + desl;
  return (novo?: string) => {
    if (novo) desl = Date.parse(novo) - real();
    else Date.now = real;
  };
}

// ---------------------------------------------------------------------------
// os arquivos
// ---------------------------------------------------------------------------

describe.skipIf(!temArquivos)(titulo("banco: reservas da IA (os 2 envios)", temArquivos), { timeout: TEMPO_TESTE }, () => {
  it("cabeçalho, só ASCII (também nos comentários), sem BEGIN/COMMIT, sem cron, sem pedido HTTP; a trava vem antes de tudo", async () => {
    for (const [arq, nome] of [
      [ARQ_TABELA!, "nina_ia_reservas_tabela"],
      [ARQ_FUNCOES!, "nina_ia_reservas_funcoes"],
    ] as const) {
      const texto = await readFile(arq, "utf8");
      const fora = [...texto].filter((c) => c.charCodeAt(0) > 0x7e || (c.charCodeAt(0) < 0x20 && c !== "\n"));
      if (fora.length) throw new Error(`${nome}: fora do ASCII ${JSON.stringify([...new Set(fora)].slice(0, 5))}`);
      if (/\\[uUx]/.test(texto)) throw new Error(`${nome}: escape \\u ou \\x no texto`);
      if (!basename(arq).match(/^[0-9]{4}_/)) {
        // o arquivo do envio (antes de o Lovable gravar a migration): o cabeçalho com o nome e o documento
        const t0 = texto.split("\n")[0] ?? "";
        if (!t0.startsWith(`-- ${nome} `)) throw new Error(`${nome}: 1ª linha ${t0}`);
        if (!texto.includes("docs/spec-melhorar-e-nao-entendi.md")) throw new Error(`${nome}: sem o documento`);
      }
      const codigo = texto.replace(/--[^\n]*/g, "");
      for (const re of [/\bbegin\s*;/i, /\bcommit\s*;/i, /\bcron\./i, /\bnet\./i, /https?:\/\//i, /preparar_copia/i]) {
        if (re.test(codigo)) throw new Error(`${nome}: ${re} no SQL`);
      }
      const trava = codigo.search(/\bdo \$\$/);
      const primeiro = codigo.search(/\b(create|alter|revoke|grant|insert|update|delete|drop)\b/i);
      if (trava < 0 || primeiro < trava) throw new Error(`${nome}: a trava não vem antes de tudo`);
    }
  });

  it("só acrescenta: o 1º cria só a tabela e os índices dela; o 2º, só as 3 funções novas (nenhuma antiga muda)", async () => {
    const tab = (await readFile(ARQ_TABELA!, "utf8")).replace(/--[^\n]*/g, "");
    const fun = (await readFile(ARQ_FUNCOES!, "utf8")).replace(/--[^\n]*/g, "");
    const alvos = (texto: string, re: RegExp) => [...texto.matchAll(re)].map((m) => m[1]!.toLowerCase());
    const tudo = /\b(create(?:\s+or\s+replace)?\s+(?:table|function|index|view|trigger|type|policy)|alter\s+(?:table|function|type)|drop)\b/gi;
    t_igual(
      [...tab.matchAll(tudo)].map((m) => m[1]!.toLowerCase().replace(/\s+/g, " ")),
      ["create table", "create index", "create index", "create index", "alter table"],
      "o que o 1º envio cria ou altera",
    );
    t_igual(alvos(tab, /\b(?:create table if not exists|alter table|on)\s+public\.(\w+)/gi).every((n) => n === NOME), true);
    t_igual(
      [...fun.matchAll(tudo)].map((m) => m[1]!.toLowerCase().replace(/\s+/g, " ")),
      ["create or replace function", "create or replace function", "create or replace function"],
      "o que o 2º envio cria ou altera",
    );
    t_igual(alvos(fun, /\bcreate or replace function public\.(\w+)/gi), ["nina_ia_tetos", "nina_ia_reservar", "nina_ia_registrar"]);
    // os grants e revokes só nas 3 novas
    const grants = alvos(fun, /\b(?:grant|revoke)\s+execute\s+on\s+function\s+public\.(\w+)/gi);
    t_igual([...new Set(grants)].sort(), ["nina_ia_registrar", "nina_ia_reservar", "nina_ia_tetos"]);
  });

  it.skipIf(!temFuncoes)("os hashes do cabeçalho e da trava são os do texto deste envio", async () => {
    const texto = await readFile(ARQ_FUNCOES!, "utf8");
    const t = await abrir(base);
    try {
      const reais = await md5s(t);
      t_igual(Object.keys(reais).sort(), [...NOVAS].sort());
      for (const [nome, h] of Object.entries(reais)) {
        const vezes = (texto.match(new RegExp(`'${nome.replace(/[()]/g, "\\$&")}', '${h}'`, "g")) ?? []).length;
        if (vezes !== 2) throw new Error(`${nome}: o hash ${h} aparece ${vezes} vez(es) no cabeçalho e na trava`);
      }
    } finally {
      await t.fechar();
    }
  });

  it.skipIf(!temFuncoes)("o SELECT de conferência de cada cabeçalho dá o 'Antes' sem os envios e o 'Depois' com eles", async () => {
    const qTabela = consultaDoCabecalho(await readFile(ARQ_TABELA!, "utf8"));
    const qFuncoes = consultaDoCabecalho(await readFile(ARQ_FUNCOES!, "utf8"));
    const antes = await abrir(baseSem!);
    try {
      t_igual(await antes.sql(qTabela), [], "antes: nenhuma linha");
      t_igual((await antes.sql(qFuncoes)).map((l) => [l.nome, l.estado]), NOVAS.map((n) => [n, "ausente"]).sort());
    } finally {
      await antes.fechar();
    }
    const depois = await abrir(base);
    try {
      const [l, ...resto] = await depois.sql(qTabela);
      t_igual(resto, [], "uma linha");
      t_igual(
        [l.relname, l.rls, Number(l.policies), Number(l.colunas), l.checks, l.papeis_com_acesso],
        [
          "nina_ia_reservas",
          true,
          0,
          11,
          "nina_ia_reservas_consumo nina_ia_reservas_prazo nina_ia_reservas_registro nina_ia_reservas_status nina_ia_reservas_uso",
          null,
        ],
      );
      t_igual(
        (l.indices as string).split(" | "),
        [
          "nina_ia_reservas_dia_uso:CREATE INDEX nina_ia_reservas_dia_uso ON public.nina_ia_reservas USING btree (dia, uso)",
          "nina_ia_reservas_membro:CREATE INDEX nina_ia_reservas_membro ON public.nina_ia_reservas USING btree (membro_id, uso, dia)",
          "nina_ia_reservas_no_ar:CREATE INDEX nina_ia_reservas_no_ar ON public.nina_ia_reservas USING btree (membro_id, uso) WHERE (status = 'reservada'::text)",
        ],
      );
      t_igual(
        (await depois.sql(qFuncoes)).map((x) => [x.nome, x.estado, x.a, x.resultado, x.papeis, x.publico]),
        [
          ["nina_ia_registrar(uuid,text,jsonb)", "envio", 't v f u f 100 0 search_path=""', "jsonb", "service_role", false],
          ["nina_ia_reservar(uuid,text)", "envio", 't v f u f 100 0 search_path=""', "jsonb", "service_role", false],
          ["nina_ia_tetos(text)", "envio", 't i f u f 100 0 search_path=""', "jsonb", "service_role", false],
        ],
      );
    } finally {
      await depois.fechar();
    }
  });
});

// ---------------------------------------------------------------------------
// a estrutura e as permissões
// ---------------------------------------------------------------------------

describe.skipIf(!temTabela)(titulo("banco: reservas da IA (a tabela)", temTabela), { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("nina_ia_reservas: colunas, nulos, defaults, a chave do membro e os índices", async () => {
    const cols = await t.sql(
      `select column_name as c, data_type as tipo, is_nullable as nulo, column_default as def
         from information_schema.columns
        where table_schema = 'public' and table_name = 'nina_ia_reservas'
        order by ordinal_position`,
    );
    t.igual(
      cols.map((c) => [c.c, c.tipo, c.nulo]),
      [
        ["id", "uuid", "NO"],
        ["membro_id", "uuid", "YES"],
        ["uso", "text", "NO"],
        ["dia", "date", "NO"],
        ["status", "text", "NO"],
        ["reservada_em", "timestamp with time zone", "NO"],
        ["prazo_em", "timestamp with time zone", "NO"],
        ["registrada_em", "timestamp with time zone", "YES"],
        ["passos", "smallint", "YES"],
        ["tokens_entrada", "integer", "YES"],
        ["tokens_saida", "integer", "YES"],
      ],
    );
    const def = Object.fromEntries(cols.map((c) => [c.c, c.def]));
    t.igual(def["id"], "gen_random_uuid()");
    t.igual(def["status"], "'reservada'::text", "status nasce reservada");
    t.igual(def["reservada_em"], "now()");
    t.igual([def["dia"], def["uso"], def["prazo_em"]], [null, null, null], "o dia, o uso e o prazo vêm da reserva");
    const [pk] = await t.sql(
      `select pg_get_constraintdef(oid) as d from pg_catalog.pg_constraint
        where conrelid = 'public.nina_ia_reservas'::regclass and contype = 'p'`,
    );
    t.igual(pk.d, "PRIMARY KEY (id)");
    const [fk] = await t.sql(
      `select confdeltype as d, confrelid::regclass::text as alvo from pg_catalog.pg_constraint
        where conrelid = 'public.nina_ia_reservas'::regclass and contype = 'f'`,
    );
    t.igual([fk.alvo, fk.d], ["membros", "n"], "membro apagado vira nulo; a reserva continua contando na instalação");
    const idx = await t.sql(
      `select indexname as n, indexdef as d from pg_catalog.pg_indexes
        where schemaname = 'public' and tablename = 'nina_ia_reservas' order by 1`,
    );
    t.igual(
      idx.map((i) => i.d),
      [
        "CREATE INDEX nina_ia_reservas_dia_uso ON public.nina_ia_reservas USING btree (dia, uso)",
        "CREATE INDEX nina_ia_reservas_membro ON public.nina_ia_reservas USING btree (membro_id, uso, dia)",
        "CREATE INDEX nina_ia_reservas_no_ar ON public.nina_ia_reservas USING btree (membro_id, uso) WHERE (status = 'reservada'::text)",
        "CREATE UNIQUE INDEX nina_ia_reservas_pkey ON public.nina_ia_reservas USING btree (id)",
      ],
    );
  });

  it("nina_ia_reservas: os checks (uso, status, registro, consumo e prazo)", async () => {
    const { mAdmin } = await equipe(t);
    const inserir = (cols: string, vals: string, uso = "'melhorar'") =>
      t.sql(
        `insert into public.nina_ia_reservas (membro_id, uso, dia, prazo_em, ${cols})
         values ('${mAdmin}', ${uso}, current_date, now() + interval '1 minute', ${vals})`,
      );
    const fechada = "status, registrada_em, passos, tokens_entrada, tokens_saida";
    await t.erro(inserir("status", "'reservada'", "'outro'"), "nina_ia_reservas_uso");
    await t.erro(inserir("status", "'reservada'", "'Melhorar'"), "nina_ia_reservas_uso");
    await t.erro(inserir(fechada, "'outra', now(), 0, 0, 0"), "nina_ia_reservas_status");
    await t.erro(inserir("status, registrada_em", "'reservada', now()"), "nina_ia_reservas_registro");
    await t.erro(inserir("status, registrada_em", "'respondida', now()"), "nina_ia_reservas_consumo");
    await t.erro(inserir("passos", "1"), "nina_ia_reservas_consumo");
    await t.erro(inserir("tokens_entrada", "0"), "nina_ia_reservas_consumo");
    // fechada sem o uso: o nulo não passa
    await t.erro(inserir("status, registrada_em, tokens_entrada, tokens_saida", "'respondida', now(), 0, 0"), "nina_ia_reservas_consumo");
    await t.erro(inserir("status, registrada_em, passos, tokens_saida", "'falhou', now(), 0, 0"), "nina_ia_reservas_consumo");
    await t.erro(inserir("status, registrada_em, passos, tokens_entrada", "'falhou', now(), 0, 0"), "nina_ia_reservas_consumo");
    await t.erro(inserir(fechada, "'falhou', now(), 0, -1, 0"), "nina_ia_reservas_consumo");
    await t.erro(inserir(fechada, "'falhou', now(), 0, 0, -1"), "nina_ia_reservas_consumo");
    await t.erro(inserir(fechada, "'falhou', now(), 9, 0, 0"), "nina_ia_reservas_consumo");
    await t.erro(inserir(fechada, "'falhou', now(), -1, 0, 0"), "nina_ia_reservas_consumo");
    await t.erro(
      t.sql(`insert into public.nina_ia_reservas (uso, dia, reservada_em, prazo_em) values ('conversa', current_date, now(), now())`),
      "nina_ia_reservas_prazo",
    );
    await t.erro(
      t.sql(`insert into public.nina_ia_reservas (uso, dia, prazo_em) values ('conversa', current_date, null)`),
      "null value",
    );
    // os que passam
    await inserir("status", "'reservada'", "'conversa'");
    await inserir(fechada, "'falhou', now(), 0, 0, 0");
    await inserir(fechada, "'respondida', now(), 8, 2147483647, 2147483647");
    t.igual(await contar(t), 3);
  });

  it("permissões: RLS sem policy; ninguém do app lê nem grava a tabela (nem o servidor)", async () => {
    const [c] = await t.sql(
      `select c.relrowsecurity as rls,
              (select count(*) from pg_catalog.pg_policy p where p.polrelid = c.oid)::int as policies
         from pg_catalog.pg_class c where c.oid = 'public.nina_ia_reservas'::regclass`,
    );
    t.igual([c.rls, c.policies], [true, 0]);
    const privs = await t.sql(
      `select r.papel, p.priv
         from unnest(array['anon', 'authenticated', 'service_role', 'public']) r(papel)
         cross join unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p(priv)
        where has_table_privilege(r.papel, 'public.nina_ia_reservas', p.priv)`,
    );
    t.igual(privs, [], "nenhum privilégio");
    const [dono] = await t.sql(
      "select has_table_privilege('postgres', 'public.nina_ia_reservas', 'select,insert,update,delete') as ok",
    );
    t.igual(dono.ok, true, "o postgres (dono das funções) lê e grava");
    const { uAdmin, uAtend } = await equipe(t);
    for (const u of [uAdmin, uAtend]) {
      await t.erro(
        t.como("authenticated", u, (q) => q("select count(*) from public.nina_ia_reservas")),
        "permission denied",
      );
    }
    await t.erro(t.como("anon", null, (q) => q("select count(*) from public.nina_ia_reservas")), "permission denied");
    await t.erro(t.como("service_role", null, (q) => q("select count(*) from public.nina_ia_reservas")), "permission denied");
    await t.erro(
      t.como("service_role", null, (q) =>
        q(`insert into public.nina_ia_reservas (uso, dia, prazo_em) values ('melhorar', current_date, now() + interval '1 minute')`),
      ),
      "permission denied",
    );
  });
});

describe.skipIf(!temFuncoes)(titulo("banco: reservas da IA (as funções: permissões)", temFuncoes), { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("as 3 só para o service_role (nada para PUBLIC); security definer, search_path vazio; os tetos imutáveis", async () => {
    const linhas = await t.sql(
      `select e.nome, r.papel
         from unnest($1::text[]) e(nome)
         cross join unnest(array['anon', 'authenticated', 'service_role']) r(papel)
        where has_function_privilege(r.papel, to_regprocedure('public.' || e.nome), 'execute')
        order by 1, 2`,
      [NOVAS],
    );
    t.igual(
      linhas.map((l) => `${l.nome} ${l.papel}`),
      NOVAS.map((n) => `${n} service_role`).sort(),
    );
    const publico = await t.sql(
      `select e.nome
         from unnest($1::text[]) e(nome)
         join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
        where exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                       where a.grantee = 0 and a.privilege_type = 'EXECUTE')`,
      [NOVAS],
    );
    t.igual(publico, [], "PUBLIC sem execute");
    const attrs = await t.sql(
      `select e.nome, concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel,
                                p.proleakproof, p.procost, p.prorows, array_to_string(p.proconfig, ',')) as a,
              pg_catalog.pg_get_function_result(p.oid) as r
         from unnest($1::text[]) e(nome)
         join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || e.nome)
        order by 1`,
      [NOVAS],
    );
    t.igual(
      attrs.map((l) => `${l.nome}: ${l.a} -> ${l.r}`),
      [
        'nina_ia_registrar(uuid,text,jsonb): t v f u f 100 0 search_path="" -> jsonb',
        'nina_ia_reservar(uuid,text): t v f u f 100 0 search_path="" -> jsonb',
        'nina_ia_tetos(text): t i f u f 100 0 search_path="" -> jsonb',
      ],
    );

    // a tela (admin e atendente) e quem não entrou não chamam nenhuma das 3
    const { uAdmin, uAtend, mAdmin } = await equipe(t);
    const chamadas = [
      `select public.nina_ia_reservar('${mAdmin}', 'melhorar')`,
      `select public.nina_ia_registrar(gen_random_uuid(), 'falhou', '[]'::jsonb)`,
      "select public.nina_ia_tetos('melhorar')",
    ];
    for (const sql of chamadas) {
      for (const u of [uAdmin, uAtend]) {
        await t.erro(t.como("authenticated", u, (q) => q(sql)), "permission denied");
      }
      await t.erro(t.como("anon", null, (q) => q(sql)), "permission denied");
    }
    t.igual(await contar(t), 0, "nada gravado");
  });

  it("a trava da reserva é por uso e vem antes da 1ª leitura e da gravação; o relógio é lido depois dela; o registro trava a reserva", async () => {
    const [r] = await t.sql(
      "select p.prosrc from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.nina_ia_reservar(uuid,text)')",
    );
    const src = r.prosrc as string;
    const trava = src.indexOf("pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('public.nina_ia_reservas:' || p_uso, 0))");
    t.ok(trava > 0, "advisory lock da transação, com a chave do uso");
    t.ok(trava < src.indexOf("from public.nina_ia_reservas"), "antes da 1ª leitura");
    t.ok(trava < src.indexOf("insert into public.nina_ia_reservas"), "antes da gravação");
    t.ok(trava < src.indexOf("v_agora := pg_catalog.clock_timestamp()"), "o relógio depois da trava");
    t.ok(!/\bnow\(\)/.test(src.replace(/--[^\n]*/g, "")), "a reserva não usa o now() (fora dos comentários)");
    const [rr] = await t.sql(
      "select p.prosrc from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.nina_ia_registrar(uuid,text,jsonb)')",
    );
    t.ok(/where r\.id = p_reserva\s+for update;/.test(rr.prosrc as string), "o registro trava a reserva");
  });

  it("a preparar_copia() não muda nada aqui: a cópia nasce sem reservas, e o 1º admin já pode pedir", async () => {
    const [{ r }] = await t.como("service_role", null, (q) => q("select public.preparar_copia() as r", []));
    t.ok(["preparada", "pronta"].includes(r), `preparar_copia: ${r}`);
    t.igual(await contar(t), 0);
    const { mAdmin } = await equipe(t);
    t.igual((await reservar(t, mAdmin, "conversa")).ok, true);
  });
});

// ---------------------------------------------------------------------------
// os tetos e a reserva
// ---------------------------------------------------------------------------

describe.skipIf(!temFuncoes)(titulo("banco: reservas da IA (tetos e reserva)", temFuncoes), { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("tetos: conversa {300, sem teto por membro}; melhorar {300, 100}; uso nulo ou desconhecido dá parametro_invalido", async () => {
    t.igual(await tetos(t, "conversa"), { instalacao: TETO, membro: null });
    t.igual(await tetos(t, "melhorar"), { instalacao: TETO, membro: TETO_MEMBRO });
    for (const uso of [null, "", "outro", "Melhorar", "consultora"]) {
      const e = (await t.erro(tetos(t, uso), "parametro_invalido")) as Error & { detail?: string; code?: string };
      t.igual([e.code, e.detail], ["22023", "p_uso"], `uso ${String(uso)}`);
    }
  });

  it("reservar: grava a reserva do uso, no dia de São Paulo, com prazo de 1 min, e devolve {ok, reserva, prazo, restantes}", async () => {
    const { mAdmin, mAtend } = await equipe(t);
    const a = await reservar(t, mAdmin, "conversa");
    t.igual(Object.keys(a).sort(), ["ok", "prazo", "reserva", "restantes"]);
    t.igual([a.ok, a.restantes], [true, TETO - 1], "conversa: sem teto por membro, sobra o da instalação");
    const b = await reservar(t, mAdmin, "melhorar");
    t.igual([b.ok, b.restantes], [true, TETO_MEMBRO - 1], "melhorar: o menor entre 299 e 99");
    const c = await reservar(t, mAtend, "melhorar");
    t.igual([c.ok, c.restantes], [true, TETO_MEMBRO - 1], "o atendente tem o teto dele (298 e 99)");
    const linhas = await t.sql(
      `select id, membro_id, uso, to_char(dia, 'YYYY-MM-DD') as dia, status, registrada_em, passos,
              tokens_entrada, tokens_saida, extract(epoch from (prazo_em - reservada_em))::int as prazo_s,
              prazo_em
         from public.nina_ia_reservas order by reservada_em`,
    );
    const hoje = await hojeSp(t);
    t.igual(
      linhas.map((l) => [l.id, l.membro_id, l.uso, l.dia, l.status, l.registrada_em, l.passos, l.tokens_entrada, l.tokens_saida, l.prazo_s]),
      [
        [a.reserva, mAdmin, "conversa", hoje, "reservada", null, null, null, null, 60],
        [b.reserva, mAdmin, "melhorar", hoje, "reservada", null, null, null, null, 60],
        [c.reserva, mAtend, "melhorar", hoje, "reservada", null, null, null, null, 60],
      ],
    );
    t.igual(ms(a.prazo), (linhas[0].prazo_em as Date).getTime(), "o prazo devolvido é o gravado");
  });

  it("reservar: a hora, o dia e o prazo vêm do relógio de depois da trava, não do começo da transação", async () => {
    const { mAdmin } = await equipe(t);
    const l = await t.como("service_role", null, async (q) => {
      await q("begin");
      // a transação começa, espera 0,4 s (como quem espera a trava) e só então reserva
      const [{ inicio }] = await q("select now() as inicio");
      await q("select pg_sleep(0.4)");
      const [{ r }] = await q("select public.nina_ia_reservar($1, 'melhorar') as r", [mAdmin]);
      await q("commit");
      return { inicio: inicio as Date, r };
    });
    const [p] = await t.sql(
      `select reservada_em, extract(epoch from (prazo_em - reservada_em))::int as s,
              dia = (reservada_em at time zone 'America/Sao_Paulo')::date as dia_certo
         from public.nina_ia_reservas where id = $1`,
      [l.r.reserva],
    );
    t.ok((p.reservada_em as Date).getTime() - l.inicio.getTime() >= 350, "reservada_em depois da espera");
    t.igual([p.s, p.dia_certo], [60, true], "o prazo inteiro e o dia da hora gravada");
  });

  it("reservar: a virada do dia enquanto espera a trava (a transação começa às 23:59:59 e a reserva sai às 00:00 de São Paulo)", async () => {
    const { mAdmin } = await equipe(t);
    // o dia 10/03/2027 já está cheio na conversa (300)
    await encher(t, TETO, { uso: "conversa", dia: "2027-03-10" });
    const ajustar = relogioEm("2027-03-11T02:59:58.000Z"); // 23:59:58 de 10/03 em São Paulo
    try {
      const cheio = await reservar(t, mAdmin, "conversa");
      t.igual([cheio.ok, cheio.motivo, ms(cheio.voltaEm)], [false, "teto", Date.parse("2027-03-11T03:00:00Z")], "às 23:59:58, o teto, até 00:00");
      const l = await t.como("service_role", null, async (q) => {
        await q("begin");
        const [{ inicio }] = await q("select now() as inicio");
        // a espera pela trava atravessa a meia-noite de São Paulo
        ajustar("2027-03-11T03:00:00.500Z");
        const [{ r }] = await q("select public.nina_ia_reservar($1, 'conversa') as r", [mAdmin]);
        await q("commit");
        return { inicio: inicio as Date, r };
      });
      t.ok(l.inicio.getTime() < Date.parse("2027-03-11T03:00:00Z"), "a transação começou em 10/03");
      t.igual([l.r.ok, l.r.restantes], [true, TETO - 1], "conta no dia novo, que está vazio");
      const [p] = await t.sql(
        `select to_char(dia, 'YYYY-MM-DD') as dia, reservada_em, extract(epoch from (prazo_em - reservada_em))::int as s
           from public.nina_ia_reservas where id = $1`,
        [l.r.reserva],
      );
      t.igual([p.dia, p.s], ["2027-03-11", 60]);
      t.ok((p.reservada_em as Date).getTime() >= Date.parse("2027-03-11T03:00:00.500Z"), "reservada_em de depois da espera");
    } finally {
      ajustar();
    }
  });

  it("reservar: o dia é o de São Paulo, qualquer que seja o fuso da sessão", async () => {
    const { mAdmin } = await equipe(t);
    await t.sql("set timezone = 'Asia/Tokyo'");
    try {
      const a = await reservar(t, mAdmin, "melhorar");
      const [l] = await t.sql("select to_char(dia, 'YYYY-MM-DD') as dia from public.nina_ia_reservas where id = $1", [a.reserva]);
      t.igual(l.dia, await hojeSp(t));
    } finally {
      await t.sql("reset timezone");
    }
  });

  it("reservar: uso inválido dá parametro_invalido (antes do membro); membro nulo, inexistente ou inativo dá sem_acesso; nada é gravado", async () => {
    const { mAdmin, mAtend } = await equipe(t);
    for (const uso of [null, "", "outro", "Conversa"]) {
      const e = (await t.erro(reservar(t, mAdmin, uso), "parametro_invalido")) as Error & { detail?: string };
      t.igual(e.detail, "p_uso");
    }
    await t.erro(reservar(t, null, "outro"), "parametro_invalido");
    for (const uso of ["conversa", "melhorar"] as const) {
      await t.erro(reservar(t, null, uso), "sem_acesso");
      await t.erro(reservar(t, "00000000-0000-0000-0000-000000000000", uso), "sem_acesso");
    }
    await t.sql("update public.membros set ativo = false where id = $1", [mAtend]);
    await t.erro(reservar(t, mAtend, "melhorar"), "sem_acesso");
    t.igual(await contar(t), 0);
  });

  it("reservar: uma reserva no ar por membro e uso ('ocupada', com o prazo, sem gravar); o outro uso e o outro membro seguem", async () => {
    const { mAdmin, mAtend } = await equipe(t);
    const a = await reservar(t, mAdmin, "melhorar");
    const b = await reservar(t, mAdmin, "melhorar");
    t.igual(b, { ok: false, motivo: "ocupada", prazo: b.prazo });
    t.igual(ms(b.prazo), ms(a.prazo), "o prazo da que está no ar");
    t.igual((await reservar(t, mAdmin, "conversa")).ok, true, "o mesmo membro, no outro uso");
    t.igual((await reservar(t, mAtend, "melhorar")).ok, true, "o atendente não espera o admin");
    t.igual(await contar(t), 3, "a recusada não grava");
    t.igual((await reservar(t, mAdmin, "conversa")).motivo, "ocupada", "na conversa também");
    // registrada, libera
    await registrar(t, a.reserva, "respondida", [chamada(1, 0.01)]);
    t.igual((await reservar(t, mAdmin, "melhorar")).ok, true, "depois do registro");
  });

  it("reservar: a reserva vencida solta o membro e continua contando nos dois tetos (e não muda sozinha)", async () => {
    const { mAdmin } = await equipe(t);
    const a = await reservar(t, mAdmin, "melhorar");
    t.igual(a.restantes, TETO_MEMBRO - 1);
    await t.sql(
      `update public.nina_ia_reservas
          set reservada_em = now() - interval '3 minutes', prazo_em = now() - interval '1 second'
        where id = $1`,
      [a.reserva],
    );
    const b = await reservar(t, mAdmin, "melhorar");
    t.igual([b.ok, b.restantes], [true, TETO_MEMBRO - 2], "a vencida conta para o membro");
    const [l] = await t.sql("select status from public.nina_ia_reservas where id = $1", [a.reserva]);
    t.igual(l.status, "reservada", "a vencida não muda sozinha");
    // no teto da instalação também: 298 de outros + a vencida + a nova = 300
    await encher(t, TETO - 2, { uso: "melhorar" });
    const outro = await membroExtra(t, 1);
    t.igual((await reservar(t, outro, "melhorar")).motivo, "teto");
    // e a vencida ainda vale como "registrável": o custo que chegar depois entra
    t.igual((await registrar(t, a.reserva, "respondida", [chamada(1, 0.01)])).atrasada, true);
  });

  it("teto da instalação (conversa, 300): toda reserva do dia conta (respondida, falhou, vencida); a 301ª é recusada sem gravar, com a hora da virada", async () => {
    const { mAdmin, mAtend } = await equipe(t);
    await encher(t, 100, { uso: "conversa", status: "respondida" });
    await encher(t, 100, { uso: "conversa", status: "falhou" });
    await encher(t, TETO - 201, { uso: "conversa", status: "reservada", membro: mAtend });
    const ultima = await reservar(t, mAdmin, "conversa");
    t.igual([ultima.ok, ultima.restantes], [true, 0], "a 300ª");
    const r = await reservar(t, mAtend, "conversa");
    t.igual(r, { ok: false, motivo: "teto", voltaEm: r.voltaEm }, "a 301ª");
    t.igual(ms(r.voltaEm), await viradaSp(t), "volta às 00:00 de amanhã em São Paulo");
    t.igual((await reservar(t, mAdmin, "conversa")).motivo, "ocupada", "a 300ª ainda está no ar: ocupada vem antes do teto");
    await registrar(t, ultima.reserva, "falhou", []);
    t.igual((await reservar(t, mAdmin, "conversa")).motivo, "teto", "registrada, esbarra no teto");
    t.igual(await contar(t, "uso = 'conversa'"), TETO, "nenhuma a mais");
    t.igual((await reservar(t, mAdmin, "melhorar")).ok, true, "o melhorar tem o teto dele");
  });

  it("teto da instalação: só o dia de hoje e só o uso; as de ontem e as do outro uso não contam", async () => {
    const { mAdmin } = await equipe(t);
    await encher(t, TETO, { uso: "melhorar", dia: "ontem" });
    await encher(t, TETO, { uso: "conversa" });
    await encher(t, TETO - 1, { uso: "melhorar" });
    const r = await reservar(t, mAdmin, "melhorar");
    t.igual([r.ok, r.restantes], [true, 0]);
    t.igual((await reservar(t, await membroExtra(t, 1), "melhorar")).motivo, "teto", "outro membro, o mesmo teto");
  });

  it("teto do membro (melhorar, 100): conta as dele no dia (qualquer status); a 101ª dá teto_membro; o outro membro e a conversa seguem", async () => {
    const { mAdmin, mAtend } = await equipe(t);
    await encher(t, 50, { uso: "melhorar", membro: mAdmin, status: "respondida" });
    await encher(t, 30, { uso: "melhorar", membro: mAdmin, status: "falhou" });
    await encher(t, 19, { uso: "melhorar", membro: mAdmin, status: "reservada" });
    await encher(t, TETO_MEMBRO, { uso: "melhorar", membro: mAdmin, dia: "ontem" });
    const ultima = await reservar(t, mAdmin, "melhorar");
    t.igual([ultima.ok, ultima.restantes], [true, 0], "a 100ª dele");
    await registrar(t, ultima.reserva, "respondida", [chamada(1, 0.01)]);
    const r = await reservar(t, mAdmin, "melhorar");
    t.igual(r, { ok: false, motivo: "teto_membro", voltaEm: r.voltaEm });
    t.igual(ms(r.voltaEm), await viradaSp(t), "volta às 00:00 de amanhã em São Paulo");
    t.igual(await contar(t, "membro_id = $1 and uso = 'melhorar' and dia = (now() at time zone 'America/Sao_Paulo')::date", [mAdmin]), TETO_MEMBRO);
    const at = await reservar(t, mAtend, "melhorar");
    t.igual([at.ok, at.restantes], [true, TETO_MEMBRO - 1], "o atendente (199 de 300 e 0 de 100 antes)");
    t.igual((await reservar(t, mAdmin, "conversa")).ok, true, "a conversa não tem teto por membro");
  });

  it("teto da instalação vem antes do do membro; restantes é o menor dos dois", async () => {
    const { mAdmin, mAtend } = await equipe(t);
    // o admin com 10 e os outros com 250: restam 39 na instalação e 89 ao admin
    await encher(t, 10, { uso: "melhorar", membro: mAdmin });
    await encher(t, 250, { uso: "melhorar", membro: mAtend });
    const a = await reservar(t, mAdmin, "melhorar");
    t.igual(a.restantes, TETO - 261, "a instalação é o menor");
    await registrar(t, a.reserva, "falhou", []);
    // o admin com 95 de 100: o membro é o menor
    await t.sql("delete from public.nina_ia_reservas");
    await encher(t, 95, { uso: "melhorar", membro: mAdmin });
    await encher(t, 50, { uso: "melhorar", membro: mAtend });
    const b = await reservar(t, mAdmin, "melhorar");
    t.igual(b.restantes, TETO_MEMBRO - 96, "o membro é o menor");
    await registrar(t, b.reserva, "falhou", []);
    // os dois cheios: vem o da instalação
    await t.sql("delete from public.nina_ia_reservas");
    await encher(t, TETO_MEMBRO, { uso: "melhorar", membro: mAdmin });
    await encher(t, TETO - TETO_MEMBRO, { uso: "melhorar", membro: mAtend });
    t.igual((await reservar(t, mAdmin, "melhorar")).motivo, "teto");
  });

  it("membro apagado: a reserva fica sem membro e continua contando na instalação", async () => {
    const extra = await membroExtra(t, 7);
    const r = await reservar(t, extra, "melhorar");
    await registrar(t, r.reserva, "respondida", [chamada(1, 0.01)]);
    await t.sql("delete from public.membros where id = $1", [extra]);
    const [l] = await t.sql("select membro_id from public.nina_ia_reservas where id = $1", [r.reserva]);
    t.igual(l.membro_id, null);
    const { mAdmin } = await equipe(t);
    t.igual((await reservar(t, mAdmin, "melhorar")).restantes, TETO_MEMBRO - 1);
    await encher(t, TETO - 2, { uso: "melhorar" });
    t.igual((await reservar(t, await membroExtra(t, 8), "melhorar")).motivo, "teto", "a do apagado conta");
  });
});

// ---------------------------------------------------------------------------
// o registro do custo
// ---------------------------------------------------------------------------

describe.skipIf(!temFuncoes)(titulo("banco: reservas da IA (registro do custo)", temFuncoes), { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  for (const [uso, tipo] of [
    ["conversa", "onboarding"],
    ["melhorar", "consultora"],
  ] as const) {
    it(`registrar (${uso}): grava os passos numerados como '${tipo}', sem rodada nem conversa, e fecha a reserva com o uso`, async () => {
      const { mAdmin } = await equipe(t);
      const r = await reservar(t, mAdmin, uso);
      const v = await registrar(t, r.reserva, "respondida", [chamada(1, 0.0125), chamada(2, null), chamada(3, 0.001)]);
      t.igual(v, { ok: true, repetida: false, status: "respondida", chamadas: 3, atrasada: false });
      const ch = await t.sql(
        `select tipo::text, provedor::text, modelo, passo, tokens_entrada, tokens_saida, tokens_cache_leitura,
                custo_usd::text as usd, custo_origem::text, rodada_id, conversa_id, preco_id, request_id, uso_bruto,
                criado_em = (select registrada_em from public.nina_ia_reservas where id = $1) as agora
           from public.ia_chamadas order by id`,
        [r.reserva],
      );
      t.igual(
        ch.map((c) => [c.tipo, c.provedor, c.modelo, c.passo, c.tokens_entrada, c.tokens_saida, c.usd, c.custo_origem, c.rodada_id, c.conversa_id, c.request_id, c.agora]),
        [
          [tipo, "anthropic", "claude-haiku-teste", 1, 1000, 100, "0.012500", "tabela", null, null, "req-1", true],
          [tipo, "anthropic", "claude-haiku-teste", 2, 2000, 200, null, "sem_preco", null, null, "req-2", true],
          [tipo, "anthropic", "claude-haiku-teste", 3, 3000, 300, "0.001000", "tabela", null, null, "req-3", true],
        ],
      );
      t.igual(ch[0].uso_bruto, { input_tokens: 1000 });
      const [p] = await t.sql(
        "select status, registrada_em is not null as reg, passos, tokens_entrada, tokens_saida from public.nina_ia_reservas where id = $1",
        [r.reserva],
      );
      t.igual([p.status, p.reg, p.passos, p.tokens_entrada, p.tokens_saida], ["respondida", true, 3, 6000, 600]);
    });
  }

  it("registrar: o provedor e o modelo de cada passo são os que vieram (o modelo barato e o do cérebro depois da recusa)", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin, "melhorar");
    await registrar(t, r.reserva, "respondida", [
      chamada(1, null, { provedor: "openai", modelo: "barato" }),
      chamada(2, 0.03, { provedor: "openai", modelo: "do-cerebro" }),
    ]);
    const ch = await t.sql("select provedor::text, modelo, passo from public.ia_chamadas order by passo");
    t.igual(ch.map((c) => [c.provedor, c.modelo, c.passo]), [["openai", "barato", 1], ["openai", "do-cerebro", 2]]);
  });

  it("registrar: tokens nulos (o provedor não informou) ficam nulos em ia_chamadas e contam zero na soma da reserva", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin, "melhorar");
    const v = await registrar(t, r.reserva, "falhou", [
      chamada(1, 0.01),
      chamada(2, null, { tokens_entrada: null, tokens_saida: 50, tokens_cache_leitura: null, tokens_cache_escrita: null, tokens_raciocinio: null }),
      chamada(3, null, { tokens_entrada: null, tokens_saida: null, tokens_cache_leitura: null, tokens_cache_escrita: null, tokens_raciocinio: null, uso_bruto: null, request_id: null }),
      // sem as chaves de tokens no objeto: o mesmo que nulo
      { provedor: "anthropic", modelo: "claude-haiku-teste", passo: 4, custo_usd: null, custo_origem: "sem_preco" },
    ]);
    t.igual([v.ok, v.chamadas, v.status], [true, 4, "falhou"]);
    const ch = await t.sql(
      `select passo, tokens_entrada, tokens_saida, tokens_cache_leitura, tokens_raciocinio, custo_usd, custo_origem::text as o, uso_bruto, request_id
         from public.ia_chamadas order by passo`,
    );
    t.igual(
      ch.map((c) => [c.passo, c.tokens_entrada, c.tokens_saida, c.tokens_cache_leitura, c.tokens_raciocinio, c.custo_usd, c.o]),
      [
        [1, 1000, 100, 0, 0, "0.010000", "tabela"],
        [2, null, 50, null, null, null, "sem_preco"],
        [3, null, null, null, null, null, "sem_preco"],
        [4, null, null, null, null, null, "sem_preco"],
      ],
    );
    t.igual([ch[2].uso_bruto, ch[2].request_id], [null, null]);
    const [p] = await t.sql("select passos, tokens_entrada, tokens_saida from public.nina_ia_reservas where id = $1", [r.reserva]);
    t.igual([p.passos, p.tokens_entrada, p.tokens_saida], [4, 1000, 150]);
  });

  it("registrar: custo nulo se e só se sem_preco (o check de ia_chamadas); um passo errado desfaz tudo", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin, "conversa");
    await t.erro(
      registrar(t, r.reserva, "respondida", [chamada(1, 0.01), chamada(2, 0.01, { custo_origem: "sem_preco" })]),
      "ia_chamadas_sem_preco",
    );
    await t.erro(registrar(t, r.reserva, "respondida", [chamada(1, null, { custo_origem: "tabela" })]), "ia_chamadas_sem_preco");
    await t.erro(registrar(t, r.reserva, "respondida", [chamada(1, null, { custo_origem: "provedor" })]), "ia_chamadas_sem_preco");
    t.igual((await t.sql("select count(*)::int as n from public.ia_chamadas"))[0].n, 0, "nenhuma chamada gravada");
    t.igual((await t.sql("select status from public.nina_ia_reservas where id = $1", [r.reserva]))[0].status, "reservada");
    t.igual((await registrar(t, r.reserva, "respondida", [chamada(1, null), chamada(2, 0.5, { custo_origem: "provedor" })])).chamadas, 2);
  });

  it("registrar: os campos de fora (tipo, rodada, conversa, id, carimbo) que vierem no objeto são ignorados", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin, "melhorar");
    await registrar(t, r.reserva, "respondida", [
      chamada(1, 0.01, {
        tipo: "resposta",
        rodada_id: "00000000-0000-0000-0000-000000000001",
        conversa_id: "00000000-0000-0000-0000-000000000002",
        id: 999,
        criado_em: "2020-01-01T00:00:00Z",
        caracteres: 5,
        segundos_audio: 3,
      }),
    ]);
    const [c] = await t.sql(
      `select id, tipo::text, rodada_id, conversa_id, caracteres, segundos_audio,
              criado_em > now() - interval '1 minute' as agora from public.ia_chamadas`,
    );
    t.igual([c.tipo, c.rodada_id, c.conversa_id, c.caracteres, c.segundos_audio, c.agora], ["consultora", null, null, null, null, true]);
    t.ok(c.id !== 999, "o id é do banco");
  });

  it("registrar: a 2ª vez da mesma reserva não grava nada (repetida), nem com outro resultado", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin, "melhorar");
    await registrar(t, r.reserva, "respondida", [chamada(1, 0.01)]);
    const antes = await t.sql("select * from public.nina_ia_reservas");
    t.igual(await registrar(t, r.reserva, "falhou", [chamada(1, 0.01), chamada(2, 0.01)]), { ok: true, repetida: true, status: "respondida" });
    t.igual(await registrar(t, r.reserva, "respondida", [chamada(1, 0.01)]), { ok: true, repetida: true, status: "respondida" });
    t.igual((await t.sql("select count(*)::int as n from public.ia_chamadas"))[0].n, 1);
    t.igual(await t.sql("select * from public.nina_ia_reservas"), antes, "a reserva não muda");
  });

  it("registrar: 'falhou' sem chamada fecha a reserva com zero; ela continua contando no dia", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin, "melhorar");
    t.igual(await registrar(t, r.reserva, "falhou", []), { ok: true, repetida: false, status: "falhou", chamadas: 0, atrasada: false });
    const [p] = await t.sql("select status, passos, tokens_entrada, tokens_saida from public.nina_ia_reservas where id = $1", [r.reserva]);
    t.igual([p.status, p.passos, p.tokens_entrada, p.tokens_saida], ["falhou", 0, 0, 0]);
    t.igual((await reservar(t, mAdmin, "melhorar")).restantes, TETO_MEMBRO - 2, "conta no teto");
  });

  it("registrar: depois do prazo ainda grava o custo (o provedor cobrou) e avisa atrasada", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin, "conversa");
    await t.sql(
      `update public.nina_ia_reservas set reservada_em = now() - interval '5 minutes', prazo_em = now() - interval '3 minutes' where id = $1`,
      [r.reserva],
    );
    const v = await registrar(t, r.reserva, "respondida", [chamada(1, 0.02)]);
    t.igual([v.ok, v.repetida, v.atrasada, v.chamadas], [true, false, true, 1]);
    t.igual((await t.sql("select count(*)::int as n from public.ia_chamadas where tipo = 'onboarding'"))[0].n, 1);
  });

  it("registrar: parâmetros inválidos e reserva desconhecida lançam e não gravam nada", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin, "melhorar");
    for (const res of [null, "", "reservada", "ok", "Respondida"]) {
      const e = (await t.erro(registrar(t, r.reserva, res, []), "parametro_invalido")) as Error & { detail?: string; code?: string };
      t.igual([e.code, e.detail], ["22023", "p_resultado"]);
    }
    for (const ch of [null, {}, "x", 1, [1], [null], [chamada(1, 0.01), "x"], Array.from({ length: 9 }, (_, i) => chamada(i + 1, 0.01))]) {
      const e = (await t.erro(registrar(t, r.reserva, "falhou", ch), "parametro_invalido")) as Error & { detail?: string };
      t.igual(e.detail, "p_chamadas", JSON.stringify(ch)?.slice(0, 40));
    }
    await t.erro(registrar(t, r.reserva, "respondida", []), "p_chamadas");
    await t.erro(registrar(t, "00000000-0000-0000-0000-000000000000", "falhou", []), "nao_encontrada");
    await t.erro(registrar(t, null, "falhou", []), "nao_encontrada");
    // um erro no meio (provedor que não existe; modelo nulo) desfaz tudo
    await t.erro(registrar(t, r.reserva, "respondida", [chamada(1, 0.01), chamada(2, 0.01, { provedor: "outro" })]), "invalid input value");
    await t.erro(registrar(t, r.reserva, "respondida", [chamada(1, 0.01, { modelo: null })]), "null value");
    t.igual((await t.sql("select count(*)::int as n from public.ia_chamadas"))[0].n, 0, "nenhuma chamada gravada");
    t.igual((await t.sql("select status from public.nina_ia_reservas where id = $1", [r.reserva]))[0].status, "reservada", "a reserva continua aberta");
    // 8 passos é o limite, e passa
    t.igual((await registrar(t, r.reserva, "respondida", Array.from({ length: 8 }, (_, i) => chamada(i + 1, 0.001)))).chamadas, 8);
  });
});

// ---------------------------------------------------------------------------
// aplicar de novo e as travas
// ---------------------------------------------------------------------------

describe.skipIf(!temFuncoes || !temArquivos)(titulo("banco: reservas da IA (de novo)", temFuncoes && temArquivos), { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("aplicar os 2 de novo não muda nada (nem com reservas gravadas)", async () => {
    const { mAdmin } = await equipe(t);
    const r = await reservar(t, mAdmin, "melhorar");
    await registrar(t, r.reserva, "respondida", [chamada(1, 0.01)]);
    await reservar(t, mAdmin, "conversa");
    const antes = await md5s(t);
    const linhas = await t.sql("select * from public.nina_ia_reservas order by id");
    const [acl] = await t.sql("select relacl::text as a from pg_catalog.pg_class where oid = 'public.nina_ia_reservas'::regclass");
    for (const arq of [ARQ_TABELA!, ARQ_FUNCOES!]) await t.aplicar(arq);
    t.igual(await md5s(t), antes, "as funções");
    t.igual(await t.sql("select * from public.nina_ia_reservas order by id"), linhas, "as reservas");
    t.igual((await t.sql("select relacl::text as a from pg_catalog.pg_class where oid = 'public.nina_ia_reservas'::regclass"))[0].a, acl.a, "os grants");
    t.igual((await reservar(t, mAdmin, "melhorar")).ok, true, "segue funcionando");
  });
});

describe.skipIf(!baseSem)(titulo("banco: reservas da IA (travas, sobre o banco de antes)", Boolean(baseSem)), { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(baseSem ?? base);

  async function semNovas() {
    const l = await t.sql(
      `select e.nome from unnest($1::text[]) e(nome) where to_regprocedure('public.' || e.nome) is not null`,
      [NOVAS],
    );
    t.igual(l, [], "nenhuma função nova");
  }

  it("o banco de antes não tem a tabela nem as funções", async () => {
    const [r] = await t.sql("select to_regclass('public.nina_ia_reservas') as c");
    t.igual(r.c, null);
    await semNovas();
  });

  it("o envio 2 sem o 1 para (falta_nina_ia_reservas_tabela) e não cria nada; com o 1 antes, passa", async () => {
    await t.erro(t.aplicar(ARQ_FUNCOES!), "falta_nina_ia_reservas_tabela");
    await semNovas();
    await t.aplicar(ARQ_TABELA!);
    await t.aplicar(ARQ_FUNCOES!);
    const [r] = await t.sql("select to_regprocedure('public.nina_ia_reservar(uuid,text)') is not null as ok");
    t.igual(r.ok, true);
  });

  it("o envio 2 com a tabela incompleta (sem uma coluna) também para", async () => {
    await t.aplicar(ARQ_TABELA!);
    await t.sql("alter table public.nina_ia_reservas drop column tokens_saida");
    await t.erro(t.aplicar(ARQ_FUNCOES!), "falta_nina_ia_reservas_tabela");
    await semNovas();
  });

  it("o envio 2 recusa uma função nova que já existe com outro texto ou outros atributos, e não deixa nada", async () => {
    await t.aplicar(ARQ_TABELA!);
    await t.sql(
      `create function public.nina_ia_tetos(p_uso text) returns jsonb language sql immutable security definer set search_path = '' as $$ select '{}'::jsonb $$`,
    );
    const e = await t.erro(t.aplicar(ARQ_FUNCOES!), "funcao_mudou_antes_do_nina_ia_reservas");
    t.ok(JSON.stringify(e).includes("nina_ia_tetos") || String((e as Error & { hint?: string }).hint).includes("nina_ia_tetos"), "o aviso diz qual");
    const [r] = await t.sql("select to_regprocedure('public.nina_ia_reservar(uuid,text)') is null as ok");
    t.igual(r.ok, true, "nada criado");
    // o texto deste envio, com outro atributo: também recusa; com o atributo de volta, passa
    await t.sql("drop function public.nina_ia_tetos(text)");
    await t.aplicar(ARQ_FUNCOES!);
    await t.sql("alter function public.nina_ia_tetos(text) stable");
    await t.erro(t.aplicar(ARQ_FUNCOES!), "funcao_mudou_antes_do_nina_ia_reservas");
    await t.sql("alter function public.nina_ia_tetos(text) immutable");
    await t.aplicar(ARQ_FUNCOES!);
  });
});

describe.skipIf(!baseVazia)(titulo("banco: reservas da IA (travas, sem a estrutura inicial)", Boolean(baseVazia)), { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(baseVazia ?? base);

  it("sem a tabela membros, o envio 1 para (falta_a_estrutura_inicial); sem os tipos de custo, o envio 2 para (falta_o_tipo_de_custo)", async () => {
    await t.erro(t.aplicar(ARQ_TABELA!), "falta_a_estrutura_inicial");
    await t.erro(t.aplicar(ARQ_FUNCOES!), "falta_o_tipo_de_custo");
    const [r] = await t.sql(
      "select to_regclass('public.nina_ia_reservas') as c, to_regprocedure('public.nina_ia_tetos(text)') as f",
    );
    t.igual([r.c, r.f], [null, null]);
  });
});

// ---------------------------------------------------------------------------
// um banco avulso (para olhar o banco de antes e o de depois no mesmo teste)
// ---------------------------------------------------------------------------

async function abrir(b: { dump: Blob }) {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp }, loadDataDir: b.dump });
  await db.waitReady;
  const sql: Consulta = async (texto, params) =>
    params === undefined
      ? (((await db.exec(texto)).at(-1)?.rows ?? []) as Linha[])
      : (await db.query<Linha>(texto, params)).rows;
  return { sql, fechar: () => db.close() };
}

function t_igual(a: unknown, b: unknown, msg?: string) {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja !== jb) throw new Error(`${msg ? msg + ": " : ""}veio ${ja}, esperava ${jb}`);
}
