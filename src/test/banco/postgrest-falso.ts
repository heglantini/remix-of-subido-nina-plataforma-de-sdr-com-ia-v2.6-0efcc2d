// Um PostgREST de mentira sobre o PGlite (montar.ts), para rodar os adaptadores reais (o supabase-js
// de verdade, só com o fetch trocado) contra o banco local. Cobre só o que os adaptadores usam, e
// recusa com erro claro o resto (embutir tabela, or/and, upsert):
//   - GET/HEAD em /rest/v1/<tabela>: select (coluna, alias:coluna, coluna->>chave, *), os filtros
//     eq, neq, gt, gte, lt, lte, like, ilike, is, in e o not.<op>, order, limit, offset e o
//     count=exact (Content-Range); o HEAD monta e roda a mesma consulta do GET (a projeção, a ordem
//     e o limite inválidos falham igual) e só não devolve o corpo;
//   - `maxLinhas`: o teto de linhas por resposta do PostgREST (db-max-rows), que corta a lista sem
//     avisar; pequeno no teste, para a paginação do adaptador passar pela página seguinte;
//   - POST (insert, objeto ou lista), PATCH (update) e DELETE, com o return=representation;
//   - POST em /rest/v1/rpc/<função>, com os argumentos pelo nome (os que faltam usam o default);
//   - `semCorpo`: o pedido que roda no banco e volta 200 sem corpo (o supabase-js lê data null e
//     error null: a resposta sem representação do desvio 124 do PR 2).
// A resposta tem o formato do PostgREST: a tabela e a função setof/table viram lista; a função com
// parâmetros OUT sem setof vira objeto; a escalar vira o valor; o void vira 204 sem corpo; o
// Accept de objeto (.single()) devolve um objeto ou o 406 PGRST116; o erro do banco vira
// { code, message, details, hint } com status 4xx. O JSON sai do próprio banco (json_agg, to_json),
// como no PostgREST: os instantes vêm com os microssegundos.
//
// Cada pedido roda com o papel do cliente (service_role, ou authenticated com o usuário da sessão)
// e os claims do JWT, um de cada vez por banco (o PGlite tem uma conexão só, e o set role de um
// pedido não pode vazar para outro feito ao mesmo tempo). `antes` roda, dentro da vez, antes de
// cada pedido, como superusuário: é onde um teste de corrida muda o banco no meio.
import type { PGlite } from "@electric-sql/pglite";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Banco, Consulta, Linha, Papel } from "./montar";

export type PedidoFalso = {
  metodo: string;
  /** A tabela, ou "rpc/<função>". */
  alvo: string;
  /** Os parâmetros da URL (os filtros). */
  params: URLSearchParams;
  /** O corpo JSON (insert, update, argumentos da função). */
  corpo: unknown;
};

export type OpcoesPostgrestFalso = {
  papel?: Papel;
  userId?: string | null;
  antes?: (pedido: PedidoFalso) => Promise<void> | void;
  /** O teto de linhas de cada resposta de tabela (o db-max-rows do PostgREST). Sem ele, nenhum. */
  maxLinhas?: number;
  /**
   * O pedido que volta sem representação: roda no banco (a escrita vale) e responde 200 sem corpo,
   * que o supabase-js lê como data null e error null (desvio 124 do PR 2).
   */
  semCorpo?: (pedido: PedidoFalso) => boolean;
};

/**
 * O cliente falso: os pedidos que recebeu (para conferir quantas idas ao banco um método faz) e o
 * que ele não sabe imitar (o teste confere que ficou vazio: a resposta desse pedido é um erro com o
 * código FALSO, que o adaptador transforma num ErroBanco e pode esconder).
 */
export type ClienteFalso = SupabaseClient & { pedidos: PedidoFalso[]; naoSuportados: string[] };

const filas = new WeakMap<PGlite, Promise<unknown>>();

/** Um pedido por vez em cada banco. */
function naVez<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
  const anterior = filas.get(db) ?? Promise.resolve();
  const atual = anterior.then(fn, fn);
  filas.set(
    db,
    atual.catch(() => undefined),
  );
  return atual;
}

class ErroFalso extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function naoSuportado(assunto: string): never {
  throw new ErroFalso(400, "FALSO", `postgrest-falso: não suportado: ${assunto}`);
}

const ident = (nome: string): string => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(nome)) naoSuportado(`nome ${nome}`);
  return `"${nome}"`;
};
const literal = (s: string): string => `'${s.replace(/'/g, "''")}'`;

// ---------------------------------------------------------------------------
// O catálogo (por banco: os testes recriam funções)
// ---------------------------------------------------------------------------

type Coluna = { nome: string; tipo: string; array: boolean };
type Funcao = {
  entradas: { nome: string; tipo: string; array: boolean }[];
  comDefault: number;
  setof: boolean;
  /** composto (OUT, table, tipo de linha), escalar ou void */
  forma: "composto" | "escalar" | "void";
};

const catalogos = new WeakMap<
  PGlite,
  { colunas: Map<string, Map<string, Coluna>>; funcoes: Map<string, Funcao[]> }
>();

function catalogo(db: PGlite) {
  let c = catalogos.get(db);
  if (!c) {
    c = { colunas: new Map(), funcoes: new Map() };
    catalogos.set(db, c);
  }
  return c;
}

async function colunasDe(db: PGlite, q: Consulta, tabela: string): Promise<Map<string, Coluna>> {
  const cat = catalogo(db);
  const ja = cat.colunas.get(tabela);
  if (ja) return ja;
  const linhas = await q(
    `select a.attname as nome, format_type(a.atttypid, a.atttypmod) as tipo,
            t.typcategory = 'A' as array
       from pg_attribute a
       join pg_type t on t.oid = a.atttypid
      where a.attrelid = to_regclass($1) and a.attnum > 0 and not a.attisdropped`,
    [`public.${ident(tabela)}`],
  );
  if (linhas.length === 0)
    throw new ErroFalso(404, "42P01", `relation "public.${tabela}" does not exist`);
  const mapa = new Map<string, Coluna>(linhas.map((l: Linha) => [l.nome, l as Coluna]));
  cat.colunas.set(tabela, mapa);
  return mapa;
}

async function funcoesDe(db: PGlite, q: Consulta, nome: string): Promise<Funcao[]> {
  const cat = catalogo(db);
  const ja = cat.funcoes.get(nome);
  if (ja) return ja;
  const linhas = await q(
    `select p.proretset as setof, p.pronargdefaults as com_default,
            coalesce(p.proargnames, '{}') as nomes, coalesce(p.proargmodes::text[], '{}') as modos,
            coalesce(p.proallargtypes::oid[], p.proargtypes::oid[]) as tipos,
            rt.typname as ret_nome, rt.typtype as ret_tipo
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       join pg_type rt on rt.oid = p.prorettype
      where n.nspname = 'public' and p.proname = $1`,
    [nome],
  );
  const funcoes: Funcao[] = [];
  for (const l of linhas as Linha[]) {
    const tipos: number[] = l.tipos;
    const entradas: Funcao["entradas"] = [];
    for (let i = 0; i < tipos.length; i++) {
      const modo = (l.modos as string[])[i] ?? "i";
      if (modo !== "i" && modo !== "b" && modo !== "v") continue;
      const nomeArg = (l.nomes as string[])[i];
      if (!nomeArg) naoSuportado(`argumento sem nome em ${nome}`);
      const [info] = await q(
        `select format_type($1::oid, null) as tipo, typcategory = 'A' as array from pg_type where oid = $1::oid`,
        [tipos[i]],
      );
      entradas.push({ nome: nomeArg, tipo: info.tipo, array: info.array });
    }
    const forma: Funcao["forma"] =
      l.ret_nome === "void"
        ? "void"
        : l.ret_tipo === "c" || l.ret_nome === "record"
          ? "composto"
          : "escalar";
    funcoes.push({ entradas, comDefault: l.com_default, setof: l.setof, forma });
  }
  cat.funcoes.set(nome, funcoes);
  return funcoes;
}

// ---------------------------------------------------------------------------
// select, filtros e ordem
// ---------------------------------------------------------------------------

/** Uma referência a coluna da URL: coluna, ou o caminho no JSON (coluna->a->b, coluna->a->>b). */
function referencia(
  texto: string,
  alias: string,
  colunas: Map<string, Coluna>,
): { sql: string; tipo: string; array: boolean; nome: string } {
  const m = /^([a-z_][a-z0-9_]*)((?:->[A-Za-z0-9_]+)*)(?:->>([A-Za-z0-9_]+))?$/i.exec(texto);
  if (!m) naoSuportado(`coluna ${texto}`);
  const [, nome, setas, final] = m;
  const col = colunas.get(nome!);
  if (!col) throw new ErroFalso(400, "42703", `column ${alias}.${nome} does not exist`);
  const chaves = (setas ?? "").split("->").filter(Boolean);
  let sql = `${alias}.${ident(nome!)}`;
  for (const k of chaves) sql += `->${literal(k)}`;
  if (final !== undefined) {
    return { sql: `${sql}->>${literal(final)}`, tipo: "text", array: false, nome: final };
  }
  if (chaves.length === 0) return { sql, tipo: col.tipo, array: col.array, nome: nome! };
  return { sql, tipo: "jsonb", array: false, nome: chaves[chaves.length - 1]! };
}

function listaDoSelect(select: string | null, alias: string, colunas: Map<string, Coluna>): string {
  const itens = (select ?? "*").split(",").filter(Boolean);
  const partes: string[] = [];
  for (const item of itens) {
    if (item.includes("(")) naoSuportado(`embutir no select: ${item}`);
    if (item === "*") {
      partes.push(...[...colunas.keys()].map((c) => `${alias}.${ident(c)} as ${ident(c)}`));
      continue;
    }
    const [rotulo, expr] = item.includes(":") ? item.split(":", 2) : [null, item];
    const r = referencia(expr!, alias, colunas);
    partes.push(`${r.sql} as ${ident(rotulo ?? r.nome)}`);
  }
  return partes.join(", ");
}

/** Os valores de in.(a,"b,c"). */
function valoresDoIn(texto: string): string[] {
  if (!texto.startsWith("(") || !texto.endsWith(")")) naoSuportado(`in ${texto}`);
  const corpo = texto.slice(1, -1);
  if (corpo === "") return [];
  const valores: string[] = [];
  let atual = "";
  let aspas = false;
  for (let i = 0; i < corpo.length; i++) {
    const c = corpo[i]!;
    if (aspas) {
      if (c === "\\" && i + 1 < corpo.length) atual += corpo[++i];
      else if (c === '"') aspas = false;
      else atual += c;
    } else if (c === '"') aspas = true;
    else if (c === ",") {
      valores.push(atual);
      atual = "";
    } else atual += c;
  }
  valores.push(atual);
  return valores;
}

const OPERADORES: Record<string, string> = {
  eq: "=",
  neq: "<>",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  like: "like",
  ilike: "ilike",
};

const RESERVADOS = new Set(["select", "order", "limit", "offset", "columns", "on_conflict"]);

function filtros(
  params: URLSearchParams,
  alias: string,
  colunas: Map<string, Coluna>,
  valores: unknown[],
): string {
  const condicoes: string[] = [];
  const param = (v: unknown, tipo: string): string => {
    valores.push(v);
    return `$${valores.length}::${tipo}`;
  };
  for (const [chave, bruto] of params) {
    if (RESERVADOS.has(chave)) continue;
    if (chave === "or" || chave === "and" || chave === "not.or" || chave === "not.and") {
      naoSuportado(`filtro ${chave}`);
    }
    const r = referencia(chave, alias, colunas);
    let resto = bruto;
    let negar = false;
    if (resto.startsWith("not.")) {
      negar = true;
      resto = resto.slice(4);
    }
    const ponto = resto.indexOf(".");
    if (ponto < 0) naoSuportado(`filtro ${chave}=${bruto}`);
    const op = resto.slice(0, ponto);
    const valor = resto.slice(ponto + 1);
    let cond: string;
    if (op in OPERADORES) {
      const v = op === "like" || op === "ilike" ? valor.replace(/\*/g, "%") : valor;
      const tipo = op === "like" || op === "ilike" ? "text" : r.tipo;
      cond = `${op === "like" || op === "ilike" ? `${r.sql}::text` : r.sql} ${OPERADORES[op]} ${param(v, tipo)}`;
    } else if (op === "is") {
      const v = valor.toLowerCase();
      if (!["null", "true", "false", "unknown"].includes(v)) naoSuportado(`is.${valor}`);
      cond = `${r.sql} is ${v}`;
    } else if (op === "in") {
      const lista = valoresDoIn(valor);
      cond =
        lista.length === 0
          ? "false"
          : `${r.sql} in (${lista.map((v) => param(v, r.tipo)).join(", ")})`;
    } else {
      naoSuportado(`operador ${op}`);
    }
    condicoes.push(negar ? `not (${cond})` : cond);
  }
  return condicoes.length ? `where ${condicoes.join(" and ")}` : "";
}

function ordem(params: URLSearchParams, alias: string, colunas: Map<string, Coluna>): string {
  const texto = params.get("order");
  if (!texto) return "";
  const partes = texto.split(",").map((p) => {
    const pedacos = p.split(".");
    const modificadores = new Set(["asc", "desc", "nullsfirst", "nullslast"]);
    let fim = pedacos.length;
    while (fim > 1 && modificadores.has(pedacos[fim - 1]!)) fim--;
    const r = referencia(pedacos.slice(0, fim).join("."), alias, colunas);
    const mods = pedacos.slice(fim);
    const dir = mods.includes("desc") ? " desc" : mods.includes("asc") ? " asc" : "";
    const nulos = mods.includes("nullsfirst")
      ? " nulls first"
      : mods.includes("nullslast")
        ? " nulls last"
        : "";
    return `${r.sql}${dir}${nulos}`;
  });
  return `order by ${partes.join(", ")}`;
}

function limite(params: URLSearchParams, maxLinhas?: number): string {
  const partes: string[] = [];
  const pedido = params.get("limit");
  const o = params.get("offset");
  // o db-max-rows: o menor entre o pedido e o teto
  const l =
    maxLinhas === undefined
      ? pedido
      : String(pedido === null ? maxLinhas : Math.min(maxLinhas, Number.parseInt(pedido, 10)));
  if (l !== null) partes.push(`limit ${Number.parseInt(l, 10)}`);
  if (o !== null) partes.push(`offset ${Number.parseInt(o, 10)}`);
  return partes.join(" ");
}

// ---------------------------------------------------------------------------
// As respostas
// ---------------------------------------------------------------------------

type Resposta = { status: number; corpo: string; headers?: Record<string, string> };

function json(status: number, corpo: string, headers: Record<string, string> = {}): Resposta {
  return { status, corpo, headers: { "content-type": "application/json", ...headers } };
}

/** O Accept de objeto (.single()): exatamente uma linha, ou o 406 do PostgREST. */
function comoObjeto(lista: string): Resposta {
  const linhas = JSON.parse(lista) as unknown[];
  if (linhas.length !== 1) {
    return json(
      406,
      JSON.stringify({
        code: "PGRST116",
        details: `The result contains ${linhas.length} rows`,
        hint: null,
        message: "JSON object requested, multiple (or no) rows returned",
      }),
    );
  }
  return json(200, JSON.stringify(linhas[0]));
}

function statusDoErro(code: string | undefined): number {
  if (!code) return 500;
  if (code === "42501") return 403;
  if (code === "42P01" || code === "42883") return 404;
  if (code.startsWith("23")) return code === "23502" ? 400 : 409;
  return 400;
}

// ---------------------------------------------------------------------------
// Os pedidos
// ---------------------------------------------------------------------------

async function tabela(
  db: PGlite,
  q: Consulta,
  metodo: string,
  nome: string,
  params: URLSearchParams,
  corpo: unknown,
  headers: Headers,
  maxLinhas?: number,
): Promise<Resposta> {
  const colunas = await colunasDe(db, q, nome);
  const prefer = headers.get("prefer") ?? "";
  const objeto = (headers.get("accept") ?? "").includes("vnd.pgrst.object");
  const representacao = prefer.includes("return=representation");
  const contar = /count=exact/.test(prefer);
  if (/resolution=|missing=default/.test(prefer) || params.has("on_conflict")) {
    naoSuportado(`Prefer ${prefer}`);
  }
  const tab = `public.${ident(nome)}`;
  const valores: unknown[] = [];

  if (metodo === "GET" || metodo === "HEAD") {
    const onde = filtros(params, "t", colunas, valores);
    let total: number | null = null;
    if (contar) {
      const [{ n }] = await q(`select count(*)::int as n from ${tab} t ${onde}`, valores);
      total = n as number;
    }
    const intervalo = total === null ? {} : { "content-range": `*/${total}` };
    // P3-2: o HEAD planeja e roda a mesma consulta do GET (a projeção, a ordem e o limite)
    const [{ j }] = await q(
      `select coalesce(json_agg(_r), '[]'::json)::text as j
         from (select ${listaDoSelect(params.get("select"), "t", colunas)}
                 from ${tab} t ${onde} ${ordem(params, "t", colunas)} ${limite(params, maxLinhas)}) _r`,
      valores,
    );
    if (metodo === "HEAD") return { status: 200, corpo: "", headers: intervalo };
    return objeto ? comoObjeto(j) : json(200, j, intervalo);
  }

  let cte: string;
  if (metodo === "POST") {
    const lista = Array.isArray(corpo) ? corpo : [corpo];
    const nomes = params.get("columns")
      ? params
          .get("columns")!
          .split(",")
          .map((c) => c.replace(/"/g, ""))
      : [...new Set(lista.flatMap((o) => Object.keys(o as object)))];
    for (const c of nomes) if (!colunas.has(c)) throw new ErroFalso(400, "PGRST204", `coluna ${c}`);
    valores.push(JSON.stringify(lista));
    const cols = nomes.map(ident).join(", ");
    cte = `insert into ${tab} as u (${cols})
             select ${cols} from json_populate_recordset(null::${tab}, $1::json)
           returning u.*`;
  } else if (metodo === "PATCH") {
    const campos = Object.keys(corpo as object);
    if (campos.length === 0) naoSuportado("update sem colunas");
    for (const c of campos)
      if (!colunas.has(c)) throw new ErroFalso(400, "PGRST204", `coluna ${c}`);
    valores.push(JSON.stringify(corpo));
    const onde = filtros(params, "u", colunas, valores);
    cte = `update ${tab} as u set ${campos.map((c) => `${ident(c)} = _v.${ident(c)}`).join(", ")}
             from json_populate_record(null::${tab}, $1::json) _v
           ${onde}
           returning u.*`;
  } else if (metodo === "DELETE") {
    const onde = filtros(params, "u", colunas, valores);
    cte = `delete from ${tab} as u ${onde} returning u.*`;
  } else {
    naoSuportado(`método ${metodo}`);
  }
  const [{ j }] = await q(
    `with t as (${cte})
     select coalesce(json_agg(_r), '[]'::json)::text as j
       from (select ${listaDoSelect(params.get("select"), "t", colunas)} from t) _r`,
    valores,
  );
  if (!representacao) return { status: metodo === "POST" ? 201 : 204, corpo: "" };
  return objeto ? comoObjeto(j) : json(metodo === "POST" ? 201 : 200, j);
}

async function rpc(
  db: PGlite,
  q: Consulta,
  nome: string,
  corpo: unknown,
  headers: Headers,
): Promise<Resposta> {
  const args = (corpo ?? {}) as Record<string, unknown>;
  const dados = Object.keys(args);
  const candidatas = (await funcoesDe(db, q, nome)).filter((f) => {
    const nomes = f.entradas.map((e) => e.nome);
    const obrigatorios = nomes.slice(0, nomes.length - f.comDefault);
    return dados.every((d) => nomes.includes(d)) && obrigatorios.every((o) => dados.includes(o));
  });
  if (candidatas.length !== 1) {
    return json(
      404,
      JSON.stringify({
        code: "PGRST202",
        details: null,
        hint: null,
        message: `Could not find the function public.${nome}(${dados.join(", ")}) (${candidatas.length} candidatas)`,
      }),
    );
  }
  const f = candidatas[0]!;
  const valores: unknown[] = [];
  const chamada = `public.${ident(nome)}(${f.entradas
    .filter((e) => e.nome in args)
    .map((e) => {
      const v = args[e.nome];
      if (v === null) return `${ident(e.nome)} => null::${e.tipo}`;
      if (e.array) {
        valores.push(JSON.stringify(v));
        return `${ident(e.nome)} => array(select json_array_elements_text($${valores.length}::json))::${e.tipo}`;
      }
      valores.push(
        e.tipo === "json" || e.tipo === "jsonb" || typeof v === "object"
          ? JSON.stringify(v)
          : String(v),
      );
      return `${ident(e.nome)} => $${valores.length}::${e.tipo}`;
    })
    .join(", ")})`;
  const objeto = (headers.get("accept") ?? "").includes("vnd.pgrst.object");
  if (f.forma === "void") {
    await q(`select ${chamada}`, valores);
    return { status: 204, corpo: "" };
  }
  if (f.setof) {
    const [{ j }] = await q(
      `select coalesce(json_agg(_r), '[]'::json)::text as j from ${chamada} _r`,
      valores,
    );
    return objeto ? comoObjeto(j) : json(200, j);
  }
  if (f.forma === "composto") {
    const [{ j }] = await q(`select to_json(_r)::text as j from ${chamada} _r`, valores);
    return json(200, j);
  }
  const [{ j }] = await q(`select to_json(${chamada})::text as j`, valores);
  return json(200, j ?? "null");
}

/** O fetch do PostgREST falso, ligado ao banco do teste atual. */
function fetchFalso(
  t: Banco,
  opcoes: OpcoesPostgrestFalso,
  pedidos: PedidoFalso[],
  naoSuportados: string[],
): typeof fetch {
  const papel = opcoes.papel ?? "service_role";
  const userId = opcoes.userId ?? null;
  return async (entrada, init) => {
    const url = new URL(typeof entrada === "string" ? entrada : entrada.toString());
    const metodo = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const caminho = url.pathname.replace(/^\/rest\/v1\//, "");
    const corpo =
      typeof init?.body === "string" && init.body !== ""
        ? (JSON.parse(init.body) as unknown)
        : undefined;
    const pedido: PedidoFalso = { metodo, alvo: caminho, params: url.searchParams, corpo };
    pedidos.push(pedido);
    const db = t.db;
    let r: Resposta;
    try {
      r = await naVez(db, async () => {
        if (opcoes.antes) await opcoes.antes(pedido);
        return t.como(papel, userId, (q) =>
          caminho.startsWith("rpc/")
            ? metodo === "POST"
              ? rpc(db, q, caminho.slice(4), corpo, headers)
              : naoSuportado(`rpc por ${metodo}`)
            : tabela(db, q, metodo, caminho, url.searchParams, corpo, headers, opcoes.maxLinhas),
        );
      });
    } catch (e) {
      const x = e as {
        status?: number;
        code?: string;
        message?: string;
        detail?: string;
        hint?: string;
      };
      if (x.code === "FALSO") naoSuportados.push(x.message ?? "");
      r = json(
        x.status ?? statusDoErro(x.code),
        JSON.stringify({
          code: x.code ?? null,
          details: x.detail ?? null,
          hint: x.hint ?? null,
          message: x.message ?? String(e),
        }),
      );
    }
    if (r.status < 300 && opcoes.semCorpo?.(pedido)) return new Response(null, { status: 200 });
    return new Response(r.corpo === "" ? null : r.corpo, {
      status: r.status,
      headers: r.headers ?? {},
    });
  };
}

/**
 * Um cliente do supabase-js de verdade sobre o banco do teste: service_role (o supabaseAdmin) por
 * padrão; authenticated com o userId para o cliente da sessão (ctx.supabase, com a RLS).
 */
export function clienteFalso(t: Banco, opcoes: OpcoesPostgrestFalso = {}): ClienteFalso {
  const pedidos: PedidoFalso[] = [];
  const naoSuportados: string[] = [];
  const cliente = createClient("http://banco.falso", "chave-de-teste", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fetchFalso(t, opcoes, pedidos, naoSuportados) },
  });
  return Object.assign(cliente, { pedidos, naoSuportados });
}
