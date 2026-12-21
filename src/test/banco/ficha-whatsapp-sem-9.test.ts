// @vitest-environment node
// A ficha do WhatsApp sem o 9 (v2.1, envio nina_ficha_whatsapp_sem_9, desenho (d) da 9ª revisão do
// Sol no PR #75): quem liga antes pela linha de telefone (a ficha nasce com o número de 13 dígitos, a
// forma canônica, sem conexão) e depois escreve pelo WhatsApp com o número sem o 9 (12 dígitos) fica
// numa ficha só. A mensagem sem nenhum identificador exato, com um número só no evento, adota a ficha
// única com a mesma forma canônica (telefone_canonico) quando ela é só da linha (só telefones desse
// número, nenhum com conexão), ganha o identificador exato do gateway com a conexão, e a resposta sai
// para ele. A gravação só acrescenta: nenhum identificador que já existe muda de conexão. O exato
// vence, como antes, e o resto fica como na main: as fichas já duplicadas, as que já têm a identidade
// do WhatsApp, a ficha mista, dois números no evento, fixo e celular de mesmos 8 dígitos e o número de
// fora do Brasil (os casos de paridade rodam também no banco de antes). A janela da Meta conta só a
// fala do próprio número (mensagens.numero_remetente) e a ligação da empresa atendida pelo número
// discado (10ª revisão). Os 4 gateways de ponta a ponta, pelo webhook e pelo worker, ficam em
// ficha-whatsapp-sem-9-ponta.test.ts; as corridas, em telefone-corrida.test.ts (PostgreSQL de
// verdade). O envio foi aplicado no oficial em 09/12/2026 (drizzle/migrations/0032, a cópia na
// base é a 0086): os testes rodam com a base. Sem ela (a cópia de antes), pulam.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { describe, expect, it, vi } from "vitest";

import { destinoDoContato } from "@/features/mensageria/nucleo/banco.server";
import { criarNinaTelefone } from "@/features/mensageria/telefone/nina.server";
import { provaDaJanelaMeta } from "@/features/mensageria/telefone/texto-depois.server";

import {
  arquivosExtra,
  arquivosMigrations,
  montarBase,
  TEMPO_TESTE,
  usarBanco,
  type Banco,
  type Linha,
} from "./montar";
import { clienteFalso } from "./postgrest-falso";
import {
  cenario,
  contar,
  conversa,
  encerrar,
  entrada,
  ENVIO_FICHA_WHATSAPP,
  fichaPreexistente,
  FUNCOES_FICHA_WHATSAPP,
  leadEscreve,
  ligacao,
  modoTeste,
  saida,
  temFichaWhatsapp,
  temTelefonia,
  type Cenario,
} from "./telefone-comum";

const estado = vi.hoisted(() => ({ admin: null as unknown }));
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return estado.admin;
  },
}));

const base = await montarBase();
const TEM = temTelefonia(base) && temFichaWhatsapp(base);
const ARQ =
  [...(await arquivosMigrations()), ...arquivosExtra()].find((a) =>
    basename(a).includes(ENVIO_FICHA_WHATSAPP),
  ) ?? "";
// o banco de antes deste envio (os envios da telefonia, sem ele): as travas e a comparação
const semFicha = TEM
  ? await montarBase({
      semExtra: true,
      filtroMigrations: (nome) => !nome.includes(ENVIO_FICHA_WHATSAPP),
    })
  : base;

const CEL = "5548988446890"; // o celular na forma canônica (55 + DDD + 9 + 8 dígitos)
const CEL_ANTIGO = "554888446890"; // o mesmo celular sem o 9, como o WhatsApp o guarda
const OUTRO = "5548977776666"; // outra pessoa
const OUTRO_ANTIGO = "554877776666"; // ela sem o 9
const FIXO = "554833334444"; // um fixo
const CEL_DO_FIXO = "5548933334444"; // um celular com a mesma numero_chave do fixo (outra pessoa)
// o alemão +49 911 123456: o WhatsApp guarda os dígitos sem o "+"; como celular do Brasil de DDD 49,
// 5549911123456 (outra pessoa)
const ALEMAO_WA = "49911123456";
const ALEMAO_COMO_BR = "5549911123456";

const NOVAS = FUNCOES_FICHA_WHATSAPP.novas;
const RECRIADAS = FUNCOES_FICHA_WHATSAPP.recriadas;
// ninguém executa direto: as novas e a telefone_janela_vale (como na base 0082)
const DO_SERVIDOR: readonly string[] = FUNCOES_FICHA_WHATSAPP.doServidor;
const INTERNAS: readonly string[] = [
  ...NOVAS.filter((f) => !DO_SERVIDOR.includes(f)),
  "telefone_janela_vale(uuid, uuid, text)",
];

let seq = 0;

/** O lead escreve pelo WhatsApp na conexão dada, com os ids dados (como o servidor). */
async function escreve(
  t: Banco,
  cx: string,
  ids: { tipo: string; valor: string }[],
  op: { apagada?: boolean; nome?: string; idExterno?: string } = {},
): Promise<{ mensagem_id: string | null; conversa_id: string | null; nova: boolean }> {
  seq += 1;
  const [r] = await t.como("service_role", null, (q) =>
    q("select * from public.registrar_entrada($1, $2::jsonb, $3, $4::jsonb)", [
      cx,
      JSON.stringify(ids),
      op.nome ?? "Ana Lima",
      JSON.stringify({
        id_externo: op.idExterno ?? `wamid.f9_${seq}`,
        tipo: "texto",
        texto: "Oi",
        momento: new Date().toISOString(),
        ...(op.apagada ? { apagada: true } : {}),
      }),
    ]),
  );
  return r as { mensagem_id: string | null; conversa_id: string | null; nova: boolean };
}

const tel = (valor: string) => [{ tipo: "telefone", valor }];

/** O contato da conversa. */
async function contatoDe(t: Banco, conv: string): Promise<string> {
  return (await conversa(t, conv)).contato_id as string;
}

/** Os identificadores da ficha: [valor, conexão], pelo valor. */
async function idsDe(t: Banco, contato: string): Promise<[string, string | null][]> {
  return (
    await t.sql(
      `select valor, conexao_id from public.contato_identificadores
        where contato_id = $1 order by valor`,
      [contato],
    )
  ).map((r: Linha) => [r.valor as string, (r.conexao_id as string | null) ?? null]);
}

/** Os pares [valor, conexão] na ordem de idsDe (pelo valor). */
const porValor = (xs: [string, string | null][]) =>
  [...xs].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));

/** Os telefones do destino da resposta pela conexão, na ordem do envio (o 1º é o que o gateway usa). */
async function destinoPor(t: Banco, conv: string, cx: string): Promise<string[]> {
  estado.admin = clienteFalso(t);
  return (await destinoDoContato(conv, cx))
    .filter((d) => d.tipo === "telefone")
    .map((d) => d.valor);
}

/** Troca a conexão ativa por uma da Evolution (uma ativa por vez). Devolve o id dela. */
async function trocarParaEvolution(t: Banco, c: Cenario): Promise<string> {
  await t.sql("update public.conexoes set ativa = false where id = $1", [c.cx]);
  const [{ id }] = await t.sql(
    `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
     values ('evolution', 'Evolution de teste', 'vendas-01', true, 'conectada') returning id`,
  );
  return id as string;
}

/** Troca a conexão ativa por uma nova do gateway dado (uma ativa por vez). Devolve o id dela. */
async function trocarPara(t: Banco, ativa: string, gateway: string, idExterno: string) {
  await t.sql("update public.conexoes set ativa = false where id = $1", [ativa]);
  const [{ id }] = await t.sql(
    `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
     values ($1, 'Conexão de teste', $2, true, 'conectada') returning id`,
    [gateway, idExterno],
  );
  return id as string;
}

/** Volta a ativa para a conexão dada. */
async function voltarPara(t: Banco, de: string, para: string): Promise<void> {
  await t.sql("update public.conexoes set ativa = false where id = $1", [de]);
  await t.sql("update public.conexoes set ativa = true where id = $1", [para]);
}

/** A saída da equipe pelo celular, com os ids dados (a registrar_saida_celular, como o servidor). */
async function saidaCelularIds(
  t: Banco,
  cx: string,
  ids: { tipo: string; valor: string }[],
  idExterno?: string,
  texto = "Oi, aqui é da empresa",
): Promise<string> {
  seq += 1;
  const [{ id }] = await t.como("service_role", null, (q) =>
    q("select public.registrar_saida_celular($1, $2::jsonb, $3::jsonb) as id", [
      cx,
      JSON.stringify(ids),
      JSON.stringify({
        id_externo: idExterno ?? `wamid.f9_cel_${seq}`,
        tipo: "texto",
        texto,
        momento: new Date().toISOString(),
      }),
    ]),
  );
  return id as string;
}

/** A ligação pelo WhatsApp com os ids dados (a ligacao_iniciar de 7 ou de 8 argumentos). */
async function ligacaoIds(
  t: Banco,
  cx: string,
  ids: { tipo: string; valor: string }[],
  agente: string,
  args: 7 | 8 = 8,
) {
  seq += 1;
  const [r] = await t.como("service_role", null, (q) =>
    q(
      `select * from public.ligacao_iniciar($1, $2::jsonb, 'Lead', $3, $4, 'entrada', now()${args === 8 ? ", true" : ""})`,
      [cx, JSON.stringify(ids), `conv_wa_f9_${seq}`, agente],
    ),
  );
  return r as {
    ligacao_id: string | null;
    conversa_id: string | null;
    permitida: boolean;
    motivo: string | null;
  };
}

/**
 * A prova da janela da Meta para o número, no banco e no servidor: [telefone_janela_vale,
 * provaDaJanelaMeta sobre a janelaDoContato, que lê a telefone_janela_prova como o servidor].
 */
async function provasDaJanelaEm(b: Banco, conv: string, cx: string, numero: string) {
  const [{ v }] = await b.sql("select public.telefone_janela_vale($1, $2, $3) as v", [
    conv,
    cx,
    numero,
  ]);
  estado.admin = clienteFalso(b);
  const janela = await criarNinaTelefone(null).janelaDoContato(conv, cx);
  return [v, provaDaJanelaMeta(janela, cx, numero, Date.now())];
}

/** O autor gravado nas falas da conversa pelo WhatsApp (numero_remetente), na ordem da gravação. */
async function autores(t: Banco, conv: string): Promise<(string | null)[]> {
  return (
    await t.sql(
      `select numero_remetente as a from public.mensagens
        where conversa_id = $1 and direcao = 'entrada' and conexao_id is not null
        order by criado_em, id`,
      [conv],
    )
  ).map((r: Linha) => (r.a as string | null) ?? null);
}

/** Uma saída por telefone gravada direto (as tentativas por número). */
async function saidaTel(t: Banco, c: Cenario, conv: string, numero: string): Promise<string> {
  const [{ id }] = await t.sql(
    `insert into public.ligacoes (conversa_id, direcao, id_externo, iniciada_em, status, canal, linha_id,
                                  numero_externo, agente_id)
     values ($1, 'saida', 'conv_tel_' || gen_random_uuid(), now() - interval '1 minute',
             'nao_completada', 'telefone', $2, $3, $4)
     returning id`,
    [conv, c.linha, numero, c.agente],
  );
  return id as string;
}

/** A ligação pelo WhatsApp (a ligacao_iniciar de 8 argumentos, como o servidor). */
async function ligacaoWhatsapp(t: Banco, cx: string, numero: string, agente: string) {
  seq += 1;
  const [r] = await t.como("service_role", null, (q) =>
    q(
      `select * from public.ligacao_iniciar($1, $2::jsonb, 'Lead', $3, $4, 'entrada', now(), true)`,
      [cx, JSON.stringify(tel(numero)), `conv_wa_f9_${seq}`, agente],
    ),
  );
  return r as {
    ligacao_id: string | null;
    conversa_id: string | null;
    permitida: boolean;
    motivo: string | null;
  };
}

/** A definição da função, como o banco a tem (o md5 do texto, o dono e os grants). */
async function catalogo(t: Banco, fs: readonly string[]) {
  return t.sql(
    `select x as f, md5(p.prosrc) as h, pg_get_userbyid(p.proowner) as dono,
            array_to_string(array(select a::text from unnest(p.proacl) a order by 1), ',') as acl,
            concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
                      p.procost, p.prorows, array_to_string(p.proconfig, ',')) as atributos,
            pg_get_function_result(p.oid) as resultado,
            pg_get_function_identity_arguments(p.oid) as args
       from unnest($1::text[]) x
       left join pg_catalog.pg_proc p on p.oid = to_regprocedure('public.' || x)
      order by 1`,
    [fs],
  );
}

/** O texto da função sem comentários e com os espaços juntos (para comparar a troca). */
async function corpo(t: Banco, f: string): Promise<string> {
  const [{ s }] = await t.sql(
    "select p.prosrc as s from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.' || $1)",
    [f],
  );
  return String(s)
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Uma conexão PGlite só para ler o dump (o banco de antes e o de depois, no mesmo teste). */
async function lerDump<T>(b: { dump: Blob }, fn: (db: PGlite) => Promise<T>): Promise<T> {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp }, loadDataDir: b.dump });
  try {
    return await fn(db);
  } finally {
    await db.close();
  }
}

/** O SELECT de conferência do cabeçalho: as linhas "--   " depois de "conferir em producao". */
function selectDoCabecalho(texto: string): string {
  const linhas = texto.split("\n");
  const de = linhas.findIndex((l) => l.includes("conferir em producao"));
  const ate = linhas.findIndex((l, i) => i > de && l.startsWith("-- Antes:"));
  const sql = linhas
    .slice(de + 1, ate)
    .filter((l) => l.startsWith("--   "))
    .map((l) => l.slice(5))
    .join("\n");
  if (!/^select /.test(sql) || sql.includes(";")) throw new Error(`o SELECT do cabeçalho: ${sql}`);
  return sql;
}

/** Roda como o dono da instalação (o create or replace mantém o dono e os grants). */
async function comoDono(t: Banco, sql: string): Promise<void> {
  await t.db.exec("set role dono_app");
  try {
    await t.db.exec(sql);
  } finally {
    await t.db.exec("reset role");
  }
}

const dica = (e: unknown) => String((e as { hint?: string }).hint);

describe.skipIf(!TEM)("banco: a ficha do WhatsApp sem o 9, o texto do envio", () => {
  it("cabeçalho com o nome, tudo em ASCII, sem BEGIN/COMMIT, cron nem pedido HTTP; as travas antes de tudo; só as funções do envio", async () => {
    const texto = await readFile(ARQ, "utf8");
    expect(texto.split("\n")[0]).toMatch(/^-- nina_ficha_whatsapp_sem_9 \(v2\.1 da Nina/);
    expect([...texto].find((ch) => ch.charCodeAt(0) > 0x7e && ch !== "\n")).toBeUndefined();
    expect(/\\u|\\x|\\U/.test(texto)).toBe(false);
    const codigo = texto.replace(/--[^\n]*/g, "");
    for (const re of [/\bbegin\s*;/i, /\bcommit\s*;/i, /\bcron\./i, /\bnet\./i, /https?:\/\//i])
      expect(re.test(codigo), String(re)).toBe(false);
    const trava = codigo.search(/\bdo \$\$/);
    const primeiro = codigo.search(/\b(create|alter|revoke|grant|insert|update|delete|drop)\b/i);
    expect(trava).toBeGreaterThanOrEqual(0);
    expect(primeiro).toBeGreaterThan(trava);
    expect(codigo.slice(trava, codigo.indexOf("$$;", trava))).toContain(
      "papel_aplicador_diferente",
    );
    expect(codigo.match(/create or replace function public\.[a-z_]+/gi)).toEqual([
      "create or replace function public.contato_travar_ids",
      "create or replace function public.numero_unico_dos_ids",
      "create or replace function public.contato_do_whatsapp_achar",
      "create or replace function public.contato_do_whatsapp_ficha",
      "create or replace function public.contato_do_whatsapp",
      "create or replace function public.registrar_entrada_na_ficha",
      "create or replace function public.registrar_entrada",
      "create or replace function public.registrar_saida_celular",
      "create or replace function public.ligacao_iniciar",
      "create or replace function public.ligacao_iniciar",
      "create or replace function public.telefone_janela_vale",
      "create or replace function public.telefone_janela_prova",
      "create or replace function public.ligacao_saida_numero",
      "create or replace function public.nina_mover_etapa",
      "create or replace function public.nina_atualizar_contato",
    ]);
    // uma coluna nova, nula e sem padrão (o autor da fala, 9ª revisão do Sol no PR #75), antes das
    // funções; nenhuma tabela, outra coluna, índice, política, gatilho, publicação nem dado
    expect(codigo.match(/\balter\s+\w+[^;]*;/gi)).toEqual([
      "alter table public.mensagens add column if not exists numero_remetente text;",
    ]);
    expect(codigo.indexOf("alter table")).toBeLessThan(
      codigo.indexOf("create or replace function"),
    );
    for (const re of [
      /\bcreate\s+(table|index|unique|policy|trigger|view|type)\b/i,
      /\balter\s+(publication|type)\b/i,
      /\bdrop\b/i,
      /\bdefault\b/i,
    ])
      expect(re.test(codigo), String(re)).toBe(false);
    // as novas e a telefone_janela_vale, internas; as outras recriadas, com os grants de antes; a
    // nova do servidor (a ligacao_saida_numero), só o service_role
    for (const f of INTERNAS)
      expect(texto).toContain(
        `revoke execute on function public.${f} from public, anon, authenticated, service_role;`,
      );
    for (const f of [...RECRIADAS.filter((x) => !INTERNAS.includes(x)), ...DO_SERVIDOR]) {
      expect(texto).toContain(
        `revoke execute on function public.${f} from public, anon, authenticated;`,
      );
      expect(texto).toContain(`grant execute on function public.${f} to service_role;`);
    }
    expect(texto.match(/\bgrant execute\b/g)).toHaveLength(8);
  });

  it(
    "a conferência do cabeçalho: antes, as recriadas 'partida' e as novas 'ausente'; depois, as quinze 'envio'",
    async () => {
      const sql = selectDoCabecalho(await readFile(ARQ, "utf8"));
      const ler = (b: { dump: Blob }) => lerDump(b, async (db) => (await db.query(sql)).rows);
      const nomes = [...RECRIADAS, ...NOVAS].sort();
      const esperado = (estado: (f: string) => string) =>
        nomes.map((nome) => ({ nome, estado: estado(nome) }));
      expect(await ler(semFicha)).toEqual(
        esperado((f) => ((NOVAS as readonly string[]).includes(f) ? "ausente" : "partida")),
      );
      expect(await ler(base)).toEqual(esperado(() => "envio"));
    },
    TEMPO_TESTE,
  );
});

describe.skipIf(!TEM)(
  "banco: a ficha do WhatsApp sem o 9, a estrutura",
  { timeout: TEMPO_TESTE },
  () => {
    describe("sobre o banco de antes (os envios da telefonia)", () => {
      const t = usarBanco(semFicha);

      it("as recriadas mudam só a troca marcada; a mesma assinatura, o mesmo dono, os mesmos atributos e grants; as novas, internas e do dono da instalação", async () => {
        const antes = await catalogo(t, [...RECRIADAS, ...NOVAS]);
        const corposAntes = Object.fromEntries(
          await Promise.all(RECRIADAS.map(async (f) => [f, await corpo(t, f)] as const)),
        );
        await t.aplicar(ARQ);
        const depois = await catalogo(t, [...RECRIADAS, ...NOVAS]);
        const [{ dono }] = await t.sql(
          "select pg_get_userbyid(p.proowner) as dono from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.acordar_motor(boolean)')",
        );
        for (const f of RECRIADAS) {
          const a = antes.find((x: Linha) => x.f === f)!;
          const d = depois.find((x: Linha) => x.f === f)!;
          t.ok(a.h !== d.h, `${f}: o texto muda`);
          t.igual(
            [d.dono, d.acl, d.atributos, d.resultado, d.args],
            [a.dono, a.acl, a.atributos, a.resultado, a.args],
            f,
          );
        }
        for (const f of NOVAS) {
          t.igual(antes.find((x: Linha) => x.f === f)!.h, null, `${f}: não existia`);
          const d = depois.find((x: Linha) => x.f === f)!;
          t.igual(d.dono, dono, `${f}: o dono`);
          t.ok(String(d.atributos).startsWith("t "), `${f}: security definer`);
          t.ok(String(d.atributos).includes('search_path=""'), `${f}: search_path vazio`);
          const [p] = await t.sql(
            `select has_function_privilege('anon', to_regprocedure('public.' || $1), 'execute') as anon,
                    has_function_privilege('authenticated', to_regprocedure('public.' || $1), 'execute') as auth,
                    has_function_privilege('service_role', to_regprocedure('public.' || $1), 'execute') as srv`,
            [f],
          );
          t.igual(
            [p.anon, p.auth, p.srv],
            [false, false, DO_SERVIDOR.includes(f)],
            DO_SERVIDOR.includes(f) ? `${f}: só o service_role` : `${f}: ninguém executa direto`,
          );
        }
        // o corpo: só a troca marcada "novo (ficha sem o 9)"; os comentários não contam. A conexão e as
        // travas dos ids, com a mensagem conferida de novo, antes da decisão (P2 da 2ª revisão do Sol
        // no PR #75); a decisão uma só e a gravação que só acrescenta (9ª revisão)
        const TRAVA_MSG =
          " perform public.contato_travar_ids(p_conexao, p_ids); select m.id, m.conversa_id into v_msg, v_conv from public.mensagens m where m.conexao_id = p_conexao and m.id_externo = v_id_ext; end if; if v_msg is null then";
        const DECISAO =
          "perform public.contato_travar_ids(p_conexao, p_ids); v_contato := public.contato_do_whatsapp_ficha(coalesce(p_ids, '[]'::jsonb));";
        // o modo teste na ficha decidida: a regra da nina_atende_ids com o dono = a ficha decidida
        const MODO_TESTE =
          "if coalesce((select cf.modo_teste from public.configuracao cf where cf.id = 1), false) and public.numero_teste_do_contato(v_contato) is null and not exists ( select 1 from jsonb_to_recordset(public.ids_normalizados(p_ids)) as i(tipo text, valor text, prio int) join public.numeros_teste nt on nt.chave = public.numero_chave(i.valor) where i.tipo = 'telefone' and not exists (select 1 from public.contato_identificadores ci where ci.tipo = 'telefone' and ci.valor = i.valor and ci.contato_id is distinct from v_contato)) then return query select null::uuid, null::uuid, false, 'fora_do_teste'::text; return; end if;";
        const BUSCA_DA_BASE =
          "select ci.contato_id into v_contato from public.contato_identificadores ci join jsonb_array_elements(coalesce(p_ids, '[]'::jsonb)) e on ci.tipo::text = e ->> 'tipo' and ci.valor = e ->> 'valor' limit 1;";
        const ATENDE_DA_BASE =
          "if not public.nina_atende_ids(p_ids) then return query select null::uuid, null::uuid, false, 'fora_do_teste'::text; return; end if;";
        const troca = (f: string, s: string) => {
          if (f.startsWith("registrar_entrada_na_ficha"))
            // a edição e o apagamento ficam como na base (6ª revisão do Sol no PR #75: a conversa
            // antes da mensagem, da 5ª, criava um deadlock com a atualizar_status)
            return s
              .replace(TRAVA_MSG, "")
              .replace(
                " if not coalesce(p_decidida, false) then v_contato := public.contato_do_whatsapp_ficha(p_ids); else v_contato := p_ficha; end if; v_contato := public.contato_do_whatsapp(p_conexao, p_ids, p_nome_whatsapp, v_contato);",
                " v_contato := public.contato_por_ids(p_conexao, p_ids, p_nome_whatsapp);",
              )
              .replace(", responde_a_id, numero_remetente)", ", responde_a_id)")
              .replace(" v_resp, public.numero_unico_dos_ids(p_ids))", " v_resp)");
          if (f.startsWith("registrar_saida_celular"))
            return s
              .replace(
                " perform public.contato_travar_ids(p_conexao, p_ids); select m.id into v_msg from public.mensagens m where m.conexao_id = p_conexao and m.id_externo = v_id_ext; if v_msg is not null then return v_msg; end if;",
                "",
              )
              .replace(
                "public.contato_do_whatsapp(p_conexao, p_ids, null, public.contato_do_whatsapp_ficha(p_ids))",
                "public.contato_por_ids(p_conexao, p_ids, null)",
              )
              .replace(
                "where m.conversa_id = v_conv and m.conexao_id = p_conexao and m.direcao = 'saida'",
                "where m.conversa_id = v_conv and m.direcao = 'saida'",
              );
          // as duas ferramentas da Nina que mudam a ficha: o contato por no key update antes da rodada
          // (P1 da 4ª e P1 e P2 da 5ª revisão do Sol no PR #75)
          const contatoAntes =
            " perform 1 from public.contatos ct where ct.id = (select cv.contato_id from public.rodadas r join public.conversas cv on cv.id = r.conversa_id where r.id = p_rodada) for no key update; v_r := public.rodada_rodando(p_rodada);";
          if (f.startsWith("nina_mover_etapa"))
            return s
              .replace(
                "declare v_r public.rodadas;",
                "declare v_r public.rodadas := public.rodada_rodando(p_rodada);",
              )
              .replace(contatoAntes, "")
              .replace("for no key update of ct;", "for update of ct;");
          if (f.startsWith("nina_atualizar_contato"))
            return s
              .replace(
                "declare v_r public.rodadas;",
                "declare v_r public.rodadas := public.rodada_rodando(p_rodada);",
              )
              .replace(contatoAntes, "");
          // a janela: só a fala do próprio número e a ligação atendida por ele (a bolha com o autor
          // ou com o número discado; o nulo, de antes do envio, conta como antes)
          if (f.startsWith("telefone_janela_vale"))
            return s
              .replace(" and coalesce(m.numero_remetente, p_numero) = p_numero", "")
              .replace(
                " and coalesce((select b.numero_remetente from public.mensagens b where b.id = w.mensagem_id), p_numero) = p_numero",
                "",
              );
          // as duas ligacao_iniciar: as travas dos ids e a decisão uma só, antes do modo teste (a de 8
          // argumentos), do limite e da gravação, que usa a decisão; a de 7 também ganha a trava do
          // modo teste no começo
          const ligacao = s
            .replace(`${DECISAO} ${MODO_TESTE}`, `${ATENDE_DA_BASE} ${BUSCA_DA_BASE}`)
            .replace(DECISAO, BUSCA_DA_BASE)
            .replace(" 'momento', p_momento), v_contato, true) r;", " 'momento', p_momento)) r;")
            .replace("public.registrar_entrada_na_ficha(", "public.registrar_entrada(");
          return f.endsWith("boolean)")
            ? ligacao
            : ligacao.replace(
                " perform pg_advisory_xact_lock_shared(hashtextextended('nina_modo_teste', 0));",
                "",
              );
        };
        for (const f of RECRIADAS) {
          const novo = await corpo(t, f);
          if (f.startsWith("registrar_entrada(")) {
            // o corpo passa para a registrar_entrada_na_ficha, que decide com as travas
            t.igual(
              novo,
              "begin return query select r.mensagem_id, r.conversa_id, r.nova from public.registrar_entrada_na_ficha(p_conexao, p_ids, p_nome_whatsapp, p_msg, null, false) r; end;",
              f,
            );
            const interna = await corpo(
              t,
              "registrar_entrada_na_ficha(uuid, jsonb, text, jsonb, uuid, boolean)",
            );
            t.ok(troca("registrar_entrada_na_ficha", interna) !== interna, "a troca está lá");
            t.igual(
              troca("registrar_entrada_na_ficha", interna),
              corposAntes[f],
              `${f}: só a troca`,
            );
            continue;
          }
          // a telefone_janela_prova é reescrita (as chaves novas por autor): as chaves da base saem
          // iguais às da base, comparadas pelo comportamento ("a telefone_janela_prova de antes ...")
          if (f.startsWith("telefone_janela_prova")) continue;
          t.ok(troca(f, novo) !== novo, `${f}: a troca está lá`);
          t.igual(troca(f, novo), corposAntes[f], `${f}: só a troca`);
        }
      });

      it("nenhuma outra função, tabela, coluna, índice, política ou gatilho muda; só nasce a coluna do autor da fala (nula, sem padrão)", async () => {
        const fora = [...NOVAS, ...RECRIADAS];
        const LISTAS = `
          select 'f' as k, p.oid::regprocedure::text as nome, md5(p.prosrc) || ' ' || coalesce(p.proacl::text, '') as v
            from pg_catalog.pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.oid <> all (select to_regprocedure('public.' || x) from unnest($1::text[]) x
                                where to_regprocedure('public.' || x) is not null)
          union all
          select 'c', table_name || '.' || column_name, data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '')
            from information_schema.columns where table_schema = 'public'
          union all
          select 'i', indexname, md5(indexdef) from pg_indexes where schemaname = 'public'
          union all
          select 'p', tablename || '.' || policyname, md5(coalesce(qual, '') || coalesce(with_check, '')) from pg_policies
          union all
          select 't', tgrelid::regclass::text || '.' || tgname, tgfoid::regprocedure::text
            from pg_trigger where not tgisinternal
          order by 1, 2`;
        const antes = await t.sql(LISTAS, [fora]);
        await t.aplicar(ARQ);
        const depois = await t.sql(LISTAS, [fora]);
        t.ok(antes.length > 300, `${antes.length} itens`);
        const ehNova = (x: Linha) => x.k === "c" && x.nome === "mensagens.numero_remetente";
        t.igual(antes.filter(ehNova), []);
        t.igual(depois.filter(ehNova), [
          { k: "c", nome: "mensagens.numero_remetente", v: "text YES " },
        ]);
        t.igual(
          depois.filter((x: Linha) => !ehNova(x)),
          antes,
        );
      });

      it("outro papel (o superusuário): para (papel_aplicador_diferente) e nada nasce", async () => {
        const texto = await readFile(ARQ, "utf8");
        let erro: unknown;
        try {
          await t.db.exec(texto);
        } catch (e) {
          erro = e;
          try {
            await t.db.exec("rollback");
          } catch {
            /* sem transação */
          }
        }
        expect(String((erro as Error)?.message)).toContain("papel_aplicador_diferente");
        expect(dica(erro)).toContain("Papel atual: postgres");
        t.igual(
          (await catalogo(t, NOVAS)).map((x: Linha) => x.h),
          NOVAS.map(() => null),
        );
      });

      it("sem o índice da numero_chave (a telefonia incompleta): para (falta_nina_telefone) e nada nasce", async () => {
        await t.sql("drop index public.contato_identificadores_chave_telefone");
        const e = await t.erro(t.aplicar(ARQ), "falta_nina_telefone");
        expect(dica(e)).toContain("contato_identificadores_chave_telefone");
        t.igual(
          (await catalogo(t, NOVAS)).map((x: Linha) => x.h),
          NOVAS.map(() => null),
        );
      });

      // P3 da 6ª revisão do Sol no PR #75: o plpgsql só procura a função chamada na hora de rodar
      it("toda função que os corpos chamam está na trava das dependências e na conferência do cabeçalho (todas 'true' aqui); sem a rodada_rodando, para (falta_nina_telefone) e nada nasce", async () => {
        const texto = await readFile(ARQ, "utf8");
        const codigo = texto.replace(/--[^\n]*/g, "");
        const de = codigo.indexOf("into v_falta");
        const falta = [
          ...codigo
            .slice(de, codigo.indexOf("where to_regprocedure", de))
            .matchAll(/\('([^']+)'\)/g),
        ].map((m) => m[1]!);
        const dono = codigo.slice(
          codigo.indexOf("into v_dono"),
          codigo.indexOf("where p.proowner is distinct from v_ref"),
        );
        const corpos = codigo.slice(codigo.indexOf("create or replace function"));
        const criadas = new Set([...NOVAS, ...RECRIADAS].map((f) => f.split("(")[0]));
        const chamadas = [
          ...new Set([...corpos.matchAll(/public\.([a-z_]+)\(/g)].map((m) => m[1]!)),
        ]
          .filter((f) => !criadas.has(f))
          .sort();
        t.ok(chamadas.length >= 10, chamadas.join(", "));
        for (const f of chamadas) {
          t.ok(
            falta.some((x) => x.startsWith(`${f}(`)),
            `${f}: na lista do falta`,
          );
          t.ok(dono.includes(`('${f}(`), `${f}: na lista do dono`);
        }
        // a conferência das dependências do cabeçalho: as usadas, a acordar_motor e o índice
        const linhas = texto.split("\n");
        const ini = linhas.findIndex((l) => l.startsWith("-- E as dependencias"));
        const fim = linhas.findIndex((l, i) => i > ini && l.startsWith("-- Todas 'true'"));
        const sel = linhas
          .slice(ini + 1, fim)
          .map((l) => l.slice(5))
          .join("\n");
        expect(sel.startsWith("select ") && !sel.includes(";"), sel).toBe(true);
        const deps = await t.sql(sel);
        t.igual(
          deps.map((r: Linha) => r.nome as string).sort(),
          [
            "acordar_motor(boolean)",
            "contato_identificadores_chave_telefone",
            ...falta.filter((f) => !(RECRIADAS as readonly string[]).includes(f)),
          ].sort(),
        );
        t.igual(
          deps.filter((r: Linha) => r.existe !== true).map((r: Linha) => r.nome),
          [],
        );
        await t.sql("drop function public.rodada_rodando(uuid)");
        const e = await t.erro(t.aplicar(ARQ), "falta_nina_telefone");
        expect(dica(e)).toContain("rodada_rodando(uuid)");
        t.igual(
          (await catalogo(t, NOVAS)).map((x: Linha) => x.h),
          NOVAS.map(() => null),
        );
      });

      it("uma recriada em outra versão (funcao_mudou_antes_da_ficha_whatsapp) ou de outro dono (dono_mudou_antes_da_ficha_whatsapp): para e nada muda", async () => {
        const f = "registrar_entrada(uuid, jsonb, text, jsonb)";
        const [{ def }] = await t.sql(
          "select pg_get_functiondef(to_regprocedure('public.' || $1)) as def",
          [f],
        );
        await comoDono(
          t,
          (def as string).replace(
            "return query select v_msg, v_conv, false;",
            "return query select v_msg, v_conv, false ;",
          ),
        );
        const antes = await catalogo(t, [...RECRIADAS, ...NOVAS]);
        const e = await t.erro(t.aplicar(ARQ), "funcao_mudou_antes_da_ficha_whatsapp");
        expect(dica(e)).toContain("registrar_entrada");
        t.igual(await catalogo(t, [...RECRIADAS, ...NOVAS]), antes, "nada recriado");
        // de volta ao texto de partida, mas de outro dono
        await comoDono(t, def as string);
        await t.sql(`alter function public.${f} owner to postgres`);
        const e2 = await t.erro(t.aplicar(ARQ), "dono_mudou_antes_da_ficha_whatsapp");
        expect(dica(e2)).toContain("registrar_entrada");
        await t.sql(`alter function public.${f} owner to dono_app`);
        await t.aplicar(ARQ);
        t.igual(
          (await catalogo(t, NOVAS)).every((x: Linha) => x.h !== null),
          true,
          "aplicou",
        );
      });
    });

    describe("sobre o banco com o envio", () => {
      const t = usarBanco(base);

      it("aplicar de novo não muda nada", async () => {
        const antes = await catalogo(t, [...RECRIADAS, ...NOVAS]);
        await t.aplicar(ARQ);
        t.igual(await catalogo(t, [...RECRIADAS, ...NOVAS]), antes);
      });
    });
  },
);

describe.skipIf(!TEM)(
  "banco: a ficha do WhatsApp sem o 9, o comportamento",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    it("ligou antes pelo telefone; a mensagem do WhatsApp com 12 dígitos entra na mesma ficha e na mesma conversa, com o valor exato do gateway e a conexão", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      t.igual(e.permitida, true);
      const k = await contatoDe(t, e.conversa_id!);
      const w = await escreve(t, c.cx, tel(CEL_ANTIGO));
      t.igual(w.conversa_id, e.conversa_id, "a conversa da ligação");
      t.igual(await contar(t, "select 1 from public.contatos"), 1, "uma ficha");
      t.igual(
        await idsDe(t, k),
        [
          [CEL_ANTIGO, c.cx],
          [CEL, null],
        ],
        "o de 12 com a conexão; o de 13 da ligação como estava",
      );
      t.igual((await conversa(t, w.conversa_id!)).conexao_id, c.cx, "a conversa ganha a conexão");
      t.igual(
        (await ligacao(t, e.ligacao_id!)).conversa_id,
        w.conversa_id,
        "a ligação na conversa",
      );
      // a próxima mensagem acha o exato; a de 13 dígitos (outro gateway) também
      t.igual((await escreve(t, c.cx, tel(CEL_ANTIGO))).conversa_id, e.conversa_id);
      t.igual((await escreve(t, c.cx, tel(CEL))).conversa_id, e.conversa_id);
      t.igual(await contar(t, "select 1 from public.contato_identificadores"), 2);
    });

    it("o WhatsApp primeiro e a ligação depois: como antes (a ligação acha a ficha pela forma canônica, sem gravar a variante)", async () => {
      const c = await cenario(t);
      const w = await escreve(t, c.cx, tel(CEL_ANTIGO));
      const e = await entrada(t, c, CEL);
      t.igual(e.conversa_id, w.conversa_id);
      t.igual(await idsDe(t, await contatoDe(t, w.conversa_id!)), [[CEL_ANTIGO, c.cx]]);
      t.igual(await contar(t, "select 1 from public.contatos"), 1);
    });

    it("a mensagem da equipe pelo celular para quem só ligou entra na ficha da ligação; a resposta do lead também", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      seq += 1;
      const [{ id }] = await t.como("service_role", null, (q) =>
        q("select public.registrar_saida_celular($1, $2::jsonb, $3::jsonb) as id", [
          c.cx,
          JSON.stringify(tel(CEL_ANTIGO)),
          JSON.stringify({
            id_externo: `wamid.f9_cel_${seq}`,
            tipo: "texto",
            texto: "Oi, aqui é da empresa",
            momento: new Date().toISOString(),
          }),
        ]),
      );
      const [m] = await t.sql("select conversa_id, origem from public.mensagens where id = $1", [
        id,
      ]);
      t.igual([m.conversa_id, m.origem], [e.conversa_id, "humano_celular"]);
      t.igual((await escreve(t, c.cx, tel(CEL_ANTIGO))).conversa_id, e.conversa_id);
      t.igual(await contar(t, "select 1 from public.contatos"), 1);
    });

    it("duas fichas candidatas (dois telefones da mensagem, cada um com a sua ficha): a ficha nova, como antes; nenhuma das duas muda", async () => {
      const c = await cenario(t);
      const a = await entrada(t, c, CEL);
      const b = await entrada(t, c, OUTRO, { nome: "Outra" });
      const ka = await contatoDe(t, a.conversa_id!);
      const kb = await contatoDe(t, b.conversa_id!);
      const w = await escreve(t, c.cx, [
        { tipo: "telefone", valor: CEL_ANTIGO },
        { tipo: "telefone", valor: OUTRO_ANTIGO },
      ]);
      const kw = await contatoDe(t, w.conversa_id!);
      t.ok(kw !== ka && kw !== kb, "outra ficha");
      t.igual(await idsDe(t, ka), [[CEL, null]]);
      t.igual(await idsDe(t, kb), [[OUTRO, null]]);
      t.igual(await idsDe(t, kw), [
        [OUTRO_ANTIGO, c.cx],
        [CEL_ANTIGO, c.cx],
      ]);
    });

    it("dois telefones exatos da mensagem, cada um na sua ficha (a mesma prioridade): sempre a ficha de menor id, em qualquer ordem dos ids, e nenhum identificador muda (a gravação só acrescenta, 9ª revisão do Sol no PR #75)", async () => {
      const c = await cenario(t);
      const menor = "00000000-0000-4000-8000-000000000001";
      const maior = "00000000-0000-4000-8000-000000000002";
      // a ficha de menor id tem o telefone de maior valor: pela ordem dos ids (o valor), o primeiro
      // é o da outra ficha
      await t.sql(
        `insert into public.contatos (id, nome_whatsapp, telefone) values ($1, 'Menor', $2), ($3, 'Maior', $4)`,
        [menor, CEL, maior, OUTRO],
      );
      await t.sql(
        `insert into public.contato_identificadores (contato_id, tipo, valor)
         values ($1, 'telefone', $2), ($3, 'telefone', $4)`,
        [menor, CEL, maior, OUTRO],
      );
      for (const ids of [
        [CEL, OUTRO],
        [OUTRO, CEL],
      ]) {
        const w = await escreve(
          t,
          c.cx,
          ids.map((valor) => ({ tipo: "telefone", valor })),
        );
        t.igual(
          await contatoDe(t, w.conversa_id!),
          menor,
          `a ficha de menor id (${ids.join(", ")})`,
        );
      }
      t.igual(await idsDe(t, menor), [[CEL, null]], "a conexão não muda");
      t.igual(await idsDe(t, maior), [[OUTRO, null]]);
      t.igual(await contar(t, "select 1 from public.contatos"), 2, "nenhuma ficha nova");
    });

    it("a ligação pelo WhatsApp com dois telefones exatos, cada um na sua ficha: o limite por contato é o da ficha de menor id, a mesma que recebe a ligação, nas duas ligacao_iniciar e em qualquer ordem dos ids (P1 da 5ª revisão do Sol no PR #75)", async () => {
      const c = await cenario(t);
      const menor = "00000000-0000-4000-8000-000000000001";
      const maior = "00000000-0000-4000-8000-000000000002";
      await t.sql(
        `insert into public.contatos (id, nome_whatsapp, telefone) values ($1, 'Menor', $2), ($3, 'Maior', $4)`,
        [menor, CEL, maior, OUTRO],
      );
      // o identificador da ficha de maior id gravado antes: a leitura sem ordem o acha primeiro
      await t.sql(
        `insert into public.contato_identificadores (contato_id, tipo, valor)
         values ($1, 'telefone', $2), ($3, 'telefone', $4)`,
        [maior, OUTRO, menor, CEL],
      );
      // a ficha de menor id já ligou (pela linha de telefone): com o limite em 1, ela não liga mais
      const e = await entrada(t, c, CEL);
      t.igual(
        await contatoDe(t, e.conversa_id!),
        menor,
        "a ligação por telefone na ficha de menor id",
      );
      await encerrar(t, e.ext);
      await t.sql("update public.configuracao set ligacoes_por_contato = 1");
      const ligar = async (ids: string[], args: 7 | 8) => {
        seq += 1;
        const [r] = await t.como("service_role", null, (q) =>
          q(
            `select * from public.ligacao_iniciar($1, $2::jsonb, 'Lead', $3, $4, 'entrada', now()${args === 8 ? ", true" : ""})`,
            [
              c.cx,
              JSON.stringify(ids.map((valor) => ({ tipo: "telefone", valor }))),
              `conv_wa_lim_${seq}`,
              c.agente,
            ],
          ),
        );
        return r as { permitida: boolean; motivo: string | null; conversa_id: string | null };
      };
      for (const args of [8, 7] as const)
        for (const ids of [
          [CEL, OUTRO],
          [OUTRO, CEL],
        ]) {
          const r = await ligar(ids, args);
          t.igual(
            [r.permitida, r.motivo],
            [false, "limite_por_contato"],
            `o limite da ficha de menor id (${args} argumentos; ${ids.join(", ")})`,
          );
        }
      t.igual(await idsDe(t, maior), [[OUTRO, null]], "a outra ficha não muda");
      t.igual(await contar(t, "select 1 from public.ligacoes"), 1, "nenhuma ligação nova");
      await t.sql("update public.configuracao set ligacoes_por_contato = 2");
      const r = await ligar([OUTRO, CEL], 7);
      t.igual(r.permitida, true);
      t.igual(await contatoDe(t, r.conversa_id!), menor, "a ligação na ficha conferida");
      t.igual(await contar(t, "select 1 from public.contatos"), 2, "nenhuma ficha nova");
    });

    it("ligou do fixo; o WhatsApp do celular de mesmos 8 dígitos (a mesma numero_chave) não entra na ficha do fixo", async () => {
      const c = await cenario(t);
      const f = await entrada(t, c, FIXO, { nome: "Fixo" });
      const w = await escreve(t, c.cx, tel(CEL_DO_FIXO), { nome: "Celular" });
      t.ok(w.conversa_id !== f.conversa_id, "outra ficha");
      t.igual(await idsDe(t, await contatoDe(t, f.conversa_id!)), [[FIXO, null]]);
      t.igual(await idsDe(t, await contatoDe(t, w.conversa_id!)), [[CEL_DO_FIXO, c.cx]]);
    });

    it("ligou do celular; o WhatsApp do fixo de mesmos 8 dígitos (12 dígitos, a forma canônica dele é ele mesmo) não entra na ficha do celular", async () => {
      const c = await cenario(t);
      const cel = await entrada(t, c, CEL_DO_FIXO, { nome: "Celular" });
      const w = await escreve(t, c.cx, tel(FIXO), { nome: "Fixo" });
      t.ok(w.conversa_id !== cel.conversa_id, "outra ficha");
      t.igual(await idsDe(t, await contatoDe(t, cel.conversa_id!)), [[CEL_DO_FIXO, null]]);
      t.igual(await idsDe(t, await contatoDe(t, w.conversa_id!)), [[FIXO, c.cx]]);
    });

    it("o número de fora do Brasil (sem forma canônica) fica intacto: não acha a ficha do celular do Brasil de mesmos dígitos, nem trava nada", async () => {
      const c = await cenario(t);
      const br = await entrada(t, c, ALEMAO_COMO_BR, { nome: "Brasil" });
      const w = await escreve(t, c.cx, tel(ALEMAO_WA), { nome: "Alemão" });
      t.ok(w.conversa_id !== br.conversa_id, "outra ficha");
      t.igual(await idsDe(t, await contatoDe(t, w.conversa_id!)), [[ALEMAO_WA, c.cx]]);
      t.igual(await idsDe(t, await contatoDe(t, br.conversa_id!)), [[ALEMAO_COMO_BR, null]]);
      const [{ n }] = await t.sql(`select public.telefone_canonico($1) is null as n`, [ALEMAO_WA]);
      t.igual(n, true);
    });

    it("o apagamento de uma mensagem nunca gravada continua sem criar nada, nem identificador na ficha da ligação", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      const r = await escreve(t, c.cx, tel(CEL_ANTIGO), { apagada: true });
      t.igual([r.mensagem_id, r.conversa_id], [null, null]);
      t.igual(await idsDe(t, await contatoDe(t, e.conversa_id!)), [[CEL, null]]);
    });

    it("a oposição marcada na ligação continua valendo na ficha que recebeu o WhatsApp sem o 9", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      await encerrar(t, e.ext);
      const w = await escreve(t, c.cx, tel(CEL_ANTIGO));
      t.igual(w.conversa_id, e.conversa_id);
      t.igual((await saida(t, w.conversa_id!, c.agente, CEL)).motivo, null, "antes, reserva");
      await t.sql(
        "update public.ligacoes set status = 'nao_completada', encerrada_em = now() where canal = 'telefone' and direcao = 'saida'",
      );
      const [{ m }] = await t.como("service_role", null, (q) =>
        q("select public.telefone_oposicao_marcar(null, 'voz', $1, null) as m", [e.ligacao_id]),
      );
      t.igual(m, "marcada");
      const s = await saida(t, w.conversa_id!, c.agente, CEL);
      t.igual([s.permitida, s.motivo], [false, "nao_ligar"]);
      // o número sem o 9 não é a forma canônica: a saída não liga para ele
      t.igual((await saida(t, w.conversa_id!, c.agente, CEL_ANTIGO)).motivo, "argumento_invalido");
    });

    it("o limite de tentativas por número e por contato continua valendo (as de antes da mensagem contam)", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      await encerrar(t, e.ext);
      await t.sql(
        "update public.linhas_telefone set teto_diario = 100, tentativas_por_contato = 1",
      );
      await saidaTel(t, c, e.conversa_id!, CEL);
      const w = await escreve(t, c.cx, tel(CEL_ANTIGO));
      t.igual(w.conversa_id, e.conversa_id);
      t.igual((await saida(t, w.conversa_id!, c.agente, CEL)).motivo, "limite_tentativas_contato");
      await t.sql("update public.linhas_telefone set tentativas_por_contato = 2");
      t.igual((await saida(t, w.conversa_id!, c.agente, CEL)).motivo, null);
    });

    it("a ligação pelo WhatsApp sem o 9 depois da ligação por telefone: a mesma ficha, e o limite por contato conta as duas", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      await encerrar(t, e.ext);
      await t.sql("update public.configuracao set ligacoes_por_contato = 1");
      const r1 = await ligacaoWhatsapp(t, c.cx, CEL_ANTIGO, c.agente);
      t.igual([r1.permitida, r1.motivo, r1.ligacao_id], [false, "limite_por_contato", null]);
      t.igual(await contar(t, "select 1 from public.contatos"), 1, "nada gravado");
      t.igual(await idsDe(t, await contatoDe(t, e.conversa_id!)), [[CEL, null]]);
      await t.sql("update public.configuracao set ligacoes_por_contato = 2");
      const r2 = await ligacaoWhatsapp(t, c.cx, CEL_ANTIGO, c.agente);
      t.igual([r2.permitida, r2.conversa_id], [true, e.conversa_id]);
      t.igual(await idsDe(t, await contatoDe(t, e.conversa_id!)), [
        [CEL_ANTIGO, c.cx],
        [CEL, null],
      ]);
    });

    // 9ª revisão do Sol no PR #75: a gravação só acrescenta. O identificador que já existe fica com
    // a conexão que tinha, e o destino desta conexão é primeiro a forma que ela recebeu
    it("ligou pelo telefone (13 dígitos, sem conexão); a conexão recebe o número sem o 9 e depois com o 9: o de 12 dígitos fica com a conexão, o de 13 continua sem, e a resposta sai para o de 12", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      const conv = e.conversa_id!;
      const k = await contatoDe(t, conv);
      await escreve(t, c.cx, tel(CEL_ANTIGO));
      const esperado: [string, string | null][] = [
        [CEL_ANTIGO, c.cx],
        [CEL, null],
      ];
      t.igual(await idsDe(t, k), esperado);
      t.igual(await destinoPor(t, conv, c.cx), [CEL_ANTIGO, CEL]);
      t.igual((await escreve(t, c.cx, tel(CEL))).conversa_id, conv);
      t.igual(await idsDe(t, k), esperado, "o de 13 não ganha a conexão");
      t.igual(await destinoPor(t, conv, c.cx), [CEL_ANTIGO, CEL]);
      // a ligação pelo WhatsApp com o número de 13 dígitos também não muda nada
      const r = await ligacaoWhatsapp(t, c.cx, CEL, c.agente);
      t.igual([r.permitida, r.conversa_id], [true, conv]);
      t.igual(await idsDe(t, k), esperado);
      t.igual(await destinoPor(t, conv, c.cx), [CEL_ANTIGO, CEL]);
    });

    // 9ª revisão do Sol no PR #75: a troca de gateway nos dois sentidos. O identificador fica com a
    // conexão que o gravou, e o destino de cada conexão é a forma que ela recebeu ou, sem ela, a
    // ordem de antes deste envio (a forma de outra conexão não passa na frente)
    it("a troca de gateway, da Evolution (sem o 9) para a Meta (com o 9, o da ligação, sem conexão): a Meta não pega o de 13 e responde pela ordem de antes; a Evolution, pelo que gravou", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      const conv = e.conversa_id!;
      const k = await contatoDe(t, conv);
      const evo = await trocarParaEvolution(t, c);
      t.igual((await escreve(t, evo, tel(CEL_ANTIGO))).conversa_id, conv, "a Evolution adota");
      await voltarPara(t, evo, c.cx);
      t.igual((await escreve(t, c.cx, tel(CEL))).conversa_id, conv, "a Meta pelo exato");
      t.igual((await escreve(t, c.cx, tel(CEL_ANTIGO))).conversa_id, conv);
      t.igual(await idsDe(t, k), [
        [CEL_ANTIGO, evo],
        [CEL, null],
      ]);
      t.igual(await destinoPor(t, conv, evo), [CEL_ANTIGO, CEL], "a Evolution: o que ela gravou");
      t.igual(await destinoPor(t, conv, c.cx), [CEL, CEL_ANTIGO], "a Meta: a ordem de antes");
      t.igual(await contar(t, "select 1 from public.contatos"), 1);
    });

    it("a troca de gateway, da Meta (sem o 9) para a Evolution (o mesmo número, sem o 9 e com o 9): nada muda na ficha; a Meta responde pelo que gravou, e a Evolution, sem forma dela, pela ordem de antes", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      const conv = e.conversa_id!;
      const k = await contatoDe(t, conv);
      t.igual((await escreve(t, c.cx, tel(CEL_ANTIGO))).conversa_id, conv, "a Meta adota");
      const evo = await trocarParaEvolution(t, c);
      t.igual((await escreve(t, evo, tel(CEL_ANTIGO))).conversa_id, conv, "a Evolution pelo exato");
      t.igual((await escreve(t, evo, tel(CEL))).conversa_id, conv);
      t.igual(await idsDe(t, k), [
        [CEL_ANTIGO, c.cx],
        [CEL, null],
      ]);
      t.igual(await destinoPor(t, conv, c.cx), [CEL_ANTIGO, CEL], "a Meta: o que ela gravou");
      t.igual(await destinoPor(t, conv, evo), [CEL, CEL_ANTIGO], "a Evolution: a ordem de antes");
    });

    /** A prova da janela da Meta para o número, no banco e no servidor (como o servidor a lê). */
    const provasDaJanela = (conv: string, cx: string, numero: string) =>
      provasDaJanelaEm(t, conv, cx, numero);

    /** A saída da equipe pelo celular para o número (a registrar_saida_celular, como o servidor). */
    const saidaCelular = (cx: string, numero: string, idExterno?: string) =>
      saidaCelularIds(t, cx, tel(numero), idExterno);

    // P1 da 7ª revisão do Sol no PR #75: a fala do lead não diz qual número a mandou. Desde a 8ª, a
    // conexão não muda na ficha mista: quem ligou pela linha (A, sem conexão) e tem B nesta conexão
    // escreve, e a regra só da conexão (a da 6ª revisão) provaria B com a fala de A
    it("a janela da Meta não passa de um número a outro da mesma ficha: A ligou pela linha (sem conexão), B está nesta conexão, só A escreveu, e nem B nem A provam a janela; a saída da equipe para B não muda nada", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      const conv = e.conversa_id!;
      const k = await contatoDe(t, conv);
      // B na ficha e nesta conexão (de uma conversa de mais de 24 h, por exemplo)
      await t.sql(
        "insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id) values ($1, 'telefone', $2, $3)",
        [k, OUTRO, c.cx],
      );
      t.igual((await escreve(t, c.cx, tel(CEL))).conversa_id, conv, "A escreve");
      t.igual(
        await idsDe(t, k),
        porValor([
          [CEL, null],
          [OUTRO, c.cx],
        ]),
        "a ficha mista: nenhuma conexão muda",
      );
      t.igual(await provasDaJanela(conv, c.cx, OUTRO), [false, false], "B, com a fala de A");
      t.igual(await provasDaJanela(conv, c.cx, CEL), [false, false], "A, fora da conexão");
      // a equipe manda para B pelo celular: a mesma ficha, e nada muda
      const id = await saidaCelular(c.cx, OUTRO);
      const [m] = await t.sql("select conversa_id from public.mensagens where id = $1", [id]);
      t.igual(m.conversa_id, conv);
      t.igual(
        await idsDe(t, k),
        porValor([
          [CEL, null],
          [OUTRO, c.cx],
        ]),
        "depois da saída para B",
      );
      t.igual(await provasDaJanela(conv, c.cx, OUTRO), [false, false], "B, depois da saída");
      t.igual(await provasDaJanela(conv, c.cx, CEL), [false, false], "A, depois da saída");
    });

    // 9ª revisão do Sol no PR #75: a janela conta só a fala do próprio número. A saída pelo celular
    // adota a ficha da linha de A e grava A sem o 9 e o BSUID de A; B escreve (e liga) com esse BSUID
    // e com o telefone dele, que já é de outra ficha. A fala e a ligação de B entram na ficha de A
    // (o BSUID vence, como antes), mas com o autor B: não abrem a janela de A. Até a 8ª revisão, a
    // fala de B provava a janela de A (a lacuna da autoria)
    it("a janela só com a fala do próprio número: B escreve e liga pelo BSUID da ficha de A com o telefone dele (de outra ficha), e a janela de A continua fechada; a fala de A abre", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      const conv = e.conversa_id!;
      const k = await contatoDe(t, conv);
      const BSUID = "BR.f9ab1";
      const provas = () => provasDaJanelaEm(t, conv, c.cx, CEL);
      // a equipe manda para A pelo celular: a saída adota a ficha da linha
      await saidaCelularIds(t, c.cx, [
        { tipo: "telefone", valor: CEL_ANTIGO },
        { tipo: "bsuid", valor: BSUID },
      ]);
      t.igual(
        await idsDe(t, k),
        porValor([
          [CEL_ANTIGO, c.cx],
          [CEL, null],
          [BSUID, c.cx],
        ]),
      );
      t.igual(await provas(), [false, false], "sem fala");
      // B já tem a ficha dele (ligou pela linha)
      const kb = await contatoDe(t, (await entrada(t, c, OUTRO, { nome: "Outra" })).conversa_id!);
      const deB = [
        { tipo: "bsuid", valor: BSUID },
        { tipo: "telefone", valor: OUTRO },
      ];
      t.igual((await escreve(t, c.cx, deB)).conversa_id, conv, "o BSUID vence: a ficha de A");
      t.igual(await idsDe(t, kb), [[OUTRO, null]], "o telefone de B fica na ficha dele");
      t.igual(await provas(), [false, false], "a fala de B não abre a de A");
      const lb = await ligacaoIds(t, c.cx, deB, c.agente);
      t.igual([lb.permitida, lb.conversa_id], [true, conv]);
      t.igual(await provas(), [false, false], "a ligação de B não abre a de A");
      t.igual(await autores(t, conv), [OUTRO, OUTRO], "o autor de B na fala e na bolha da ligação");
      // A escreve: a janela abre
      await escreve(t, c.cx, [
        { tipo: "bsuid", valor: BSUID },
        { tipo: "telefone", valor: CEL_ANTIGO },
      ]);
      t.igual(await provas(), [true, true], "a fala de A");
      t.igual(await autores(t, conv), [OUTRO, OUTRO, CEL]);
    });

    /**
     * O Ligar da tela pelo WhatsApp, como o servidor: a reserva (ligacao_iniciar_saida), o número
     * discado na bolha (ligacao_saida_numero; null = o servidor de antes deste envio, sem gravar) e a
     * resposta (a ligação concluída). Devolve a ligação.
     */
    async function ligarPara(t: Banco, c: Cenario, conv: string, discado: string | null) {
      const [r] = await t.como("service_role", null, (q) =>
        q("select * from public.ligacao_iniciar_saida($1, $2, now(), null)", [conv, c.agente]),
      );
      t.igual([r.permitida, r.motivo], [true, null], "a reserva");
      if (discado !== null) {
        const [{ ok }] = await t.como("service_role", null, (q) =>
          q("select public.ligacao_saida_numero($1, $2) as ok", [r.ligacao_id, discado]),
        );
        t.igual(ok, true, "o número discado na bolha");
      }
      await encerrar(t, r.id_externo as string, "concluida", 30);
      return r.ligacao_id as string;
    }

    /** O número gravado na bolha da ligação (mensagens.numero_remetente). */
    async function numeroDaBolha(t: Banco, ligacaoId: string): Promise<string | null> {
      const [{ n }] = await t.sql(
        "select numero_remetente as n from public.mensagens where id = (select mensagem_id from public.ligacoes where id = $1)",
        [ligacaoId],
      );
      return (n as string | null) ?? null;
    }

    // 10ª revisão do Sol no PR #75: a ligação da empresa atendida prova só o número discado. A ligou
    // pela linha; a equipe escreve para A pela Meta (a saída adota a ficha da linha e grava A sem o 9
    // nesta conexão); B entra na mesma ficha por outra conexão, e o Ligar disca para B (o telefone
    // mais novo da ficha). Até a 9ª, a resposta de B abria a janela de A (no banco e no servidor), e
    // o telefone_depois autorizava o texto para A
    it("a ligação de saída atendida só abre a janela do número discado: o Ligar disca para B (na ficha de A, por outra conexão), B atende, e a janela de A continua fechada; a ligação discada para A abre a de A", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      await encerrar(t, e.ext);
      const conv = e.conversa_id!;
      const k = await contatoDe(t, conv);
      const provas = (n: string) => provasDaJanelaEm(t, conv, c.cx, n);
      // a equipe escreve para A pela Meta: A sem o 9 nesta conexão
      await saidaCelularIds(t, c.cx, tel(CEL_ANTIGO));
      // B na ficha de A, por outra conexão (a Evolution de antes), e o telefone mais novo dela
      const [{ id: outra }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('evolution', 'Evolution de antes', 'vendas-02', false, 'conectada') returning id`,
      );
      await t.sql(
        "insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id) values ($1, 'telefone', $2, $3)",
        [k, OUTRO_ANTIGO, outra],
      );
      t.igual(
        await idsDe(t, k),
        porValor([
          [CEL, null],
          [CEL_ANTIGO, c.cx],
          [OUTRO_ANTIGO, outra],
        ]),
      );
      t.igual(await provas(CEL), [false, false], "sem fala nem ligação");
      // o Ligar disca para B, e B atende
      const lb = await ligarPara(t, c, conv, OUTRO_ANTIGO);
      t.igual(await numeroDaBolha(t, lb), OUTRO, "a forma canônica do número discado");
      t.igual(await provas(CEL), [false, false], "a resposta de B não abre a janela de A");
      // a ligação discada para A abre a de A
      const la = await ligarPara(t, c, conv, CEL_ANTIGO);
      t.igual(await numeroDaBolha(t, la), CEL);
      t.igual(await provas(CEL), [true, true], "a resposta de A");
    });

    it("a ligação de saída sem o número discado (a reserva do servidor de antes deste envio) conta como antes: a resposta abre a janela do telefone da ficha nesta conexão", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      await encerrar(t, e.ext);
      const conv = e.conversa_id!;
      await saidaCelularIds(t, c.cx, tel(CEL_ANTIGO));
      t.igual(await provasDaJanelaEm(t, conv, c.cx, CEL), [false, false]);
      const l = await ligarPara(t, c, conv, null);
      t.igual(await numeroDaBolha(t, l), null);
      t.igual(await provasDaJanelaEm(t, conv, c.cx, CEL), [true, true]);
    });

    it("a ligacao_saida_numero: só a saída pelo WhatsApp em andamento e com a bolha sem número; o mesmo número de novo, true; outro número, a terminada, a de entrada, a que não existe e sem dígitos, false, sem mudar nada; o número sem forma canônica grava vazio, que não prova nenhum; só o service_role executa", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      await encerrar(t, e.ext);
      const conv = e.conversa_id!;
      // A sem o 9 nesta conexão (a equipe escreveu pela Meta)
      await saidaCelularIds(t, c.cx, tel(CEL_ANTIGO));
      const numero = async (lig: string | null, tel: string | null) => {
        const [{ ok }] = await t.como("service_role", null, (q) =>
          q("select public.ligacao_saida_numero($1, $2) as ok", [lig, tel]),
        );
        return ok as boolean;
      };
      const reservar = async () => {
        const [r] = await t.como("service_role", null, (q) =>
          q("select * from public.ligacao_iniciar_saida($1, $2, now(), null)", [conv, c.agente]),
        );
        t.igual([r.permitida, r.motivo], [true, null], "a reserva");
        return { lig: r.ligacao_id as string, ext: r.id_externo as string };
      };
      // o número sem forma canônica (de fora do Brasil): vazio, que não prova nenhum
      const fora = await reservar();
      t.igual(await numero(fora.lig, ALEMAO_WA), true);
      t.igual(await numeroDaBolha(t, fora.lig), "");
      await encerrar(t, fora.ext, "concluida", 30);
      t.igual(await provasDaJanelaEm(t, conv, c.cx, CEL), [false, false], "o vazio não prova");
      // a saída em andamento
      const r = await reservar();
      t.igual(await numero(r.lig, ""), false, "sem dígitos");
      t.igual(await numero(r.lig, null), false, "nulo");
      t.igual(await numeroDaBolha(t, r.lig), null);
      t.igual(await numero(r.lig, `+${CEL_ANTIGO}`), true, "com o +: só os dígitos");
      t.igual(await numero(r.lig, CEL), true, "a outra forma do mesmo número: o mesmo canônico");
      t.igual(await numero(r.lig, OUTRO), false, "outro número");
      t.igual(await numeroDaBolha(t, r.lig), CEL);
      await encerrar(t, r.ext, "concluida", 30);
      t.igual(await numero(r.lig, CEL), false, "a terminada");
      t.igual(await numero("00000000-0000-4000-8000-000000000000", CEL), false, "a que não existe");
      const le = await ligacaoIds(t, c.cx, tel(CEL), c.agente);
      t.igual(await numero(le.ligacao_id, CEL), false, "a de entrada");
      // quem executa: só o service_role
      for (const papel of ["anon", "authenticated"] as const)
        await t.erro(
          t.como(papel, null, (q) => q("select public.ligacao_saida_numero($1, $2)", [r.lig, CEL])),
          "permission denied",
        );
    });

    it("o autor da fala (mensagens.numero_remetente): a forma canônica do número único da mensagem; vazio sem telefone, com dois números ou com o número sem forma canônica; a bolha da ligação também", async () => {
      const c = await cenario(t);
      const conv = (await entrada(t, c, CEL)).conversa_id!;
      const mais = async (ids: { tipo: string; valor: string }[]) => {
        const w = await escreve(t, c.cx, ids);
        t.igual(w.conversa_id, conv);
      };
      await mais(tel(CEL_ANTIGO));
      await mais(tel(CEL));
      await mais([
        { tipo: "lid", valor: "11122233344456" },
        { tipo: "telefone", valor: CEL_ANTIGO },
      ]);
      await mais([{ tipo: "lid", valor: "11122233344456" }]);
      await mais([
        { tipo: "lid", valor: "11122233344456" },
        { tipo: "telefone", valor: CEL },
        { tipo: "telefone", valor: OUTRO_ANTIGO },
      ]);
      await mais([
        { tipo: "lid", valor: "11122233344456" },
        { tipo: "telefone", valor: ALEMAO_WA },
      ]);
      const l = await ligacaoIds(t, c.cx, tel(CEL), c.agente);
      t.igual(l.conversa_id, conv);
      t.igual(await autores(t, conv), [CEL, CEL, CEL, "", "", "", CEL]);
      const [{ m }] = await t.sql(
        "select numero_remetente as m from public.mensagens where id = (select mensagem_id from public.ligacoes where id = $1)",
        [l.ligacao_id],
      );
      t.igual(m, CEL, "a bolha da ligação");
      // a saída não tem autor
      await saidaCelularIds(t, c.cx, tel(CEL));
      t.igual(
        await contar(
          t,
          "select 1 from public.mensagens where direcao = 'saida' and numero_remetente is not null",
        ),
        0,
      );
    });

    // 9ª revisão do Sol no PR #75: o eco do nosso envio só casa a bolha da conexão dele
    it("o eco de outra conexão não casa a bolha da Evolution: a equipe manda o mesmo texto pelo celular da Meta, e a bolha da Evolution continua esperando o eco dela", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      const conv = e.conversa_id!;
      const evo = await trocarParaEvolution(t, c);
      t.igual((await escreve(t, evo, tel(CEL_ANTIGO))).conversa_id, conv);
      // a resposta da tela, na fila da Evolution (a conexão ativa), ainda sem o eco
      const [{ id: bolha, conexao_id }] = await t.sql(
        `insert into public.mensagens (conversa_id, direcao, origem, tipo, texto, status, status_em,
                                       autor_membro_id)
         values ($1, 'saida', 'humano_tela', 'texto', 'Oi, Ana!', 'enviando', now(), $2)
         returning id, conexao_id`,
        [conv, c.mAdmin],
      );
      t.igual(conexao_id, evo);
      await voltarPara(t, evo, c.cx);
      const id = await saidaCelularIds(t, c.cx, tel(CEL), "wamid.f9_eco_meta", "Oi, Ana!");
      t.ok(id !== bolha, "uma bolha nova, da Meta");
      const [m] = await t.sql(
        "select conversa_id, conexao_id, origem from public.mensagens where id = $1",
        [id],
      );
      t.igual([m.conversa_id, m.conexao_id, m.origem], [conv, c.cx, "humano_celular"]);
      const [b] = await t.sql("select id_externo, conexao_id from public.mensagens where id = $1", [
        bolha,
      ]);
      t.igual([b.id_externo, b.conexao_id], [null, evo], "a bolha da Evolution como estava");
      // o eco dela, pela Evolution, casa
      t.igual(await saidaCelularIds(t, evo, tel(CEL_ANTIGO), "3EBF9ECO", "Oi, Ana!"), bolha);
    });

    it("o eco tardio (a saída pelo celular para a outra forma, reentregue depois da fala do lead) não muda os identificadores nem o destino", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      const conv = e.conversa_id!;
      const k = await contatoDe(t, conv);
      await escreve(t, c.cx, tel(CEL_ANTIGO));
      const esperado: [string, string | null][] = [
        [CEL_ANTIGO, c.cx],
        [CEL, null],
      ];
      const bolha = await saidaCelularIds(t, c.cx, tel(CEL), "wamid.f9_tardio");
      t.igual(await idsDe(t, k), esperado, "a saída para o de 13 não muda nada");
      await escreve(t, c.cx, tel(CEL_ANTIGO));
      t.igual(await saidaCelularIds(t, c.cx, tel(CEL), "wamid.f9_tardio"), bolha, "a mesma bolha");
      t.igual(await idsDe(t, k), esperado);
      t.igual(await destinoPor(t, conv, c.cx), [CEL_ANTIGO, CEL]);
      t.igual(await contar(t, "select 1 from public.mensagens where origem = 'humano_celular'"), 1);
    });

    it("a ligação pelo WhatsApp sem o 9 que adota a ficha da linha: o limite por contato é o da ficha adotada, nas duas ligacao_iniciar, e a ligação permitida entra nela", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      await encerrar(t, e.ext);
      await t.sql("update public.configuracao set ligacoes_por_contato = 1");
      for (const args of [8, 7] as const) {
        const r = await ligacaoIds(t, c.cx, tel(CEL_ANTIGO), c.agente, args);
        t.igual([r.permitida, r.motivo], [false, "limite_por_contato"], `${args} argumentos`);
      }
      t.igual(await contar(t, "select 1 from public.contatos"), 1, "nada gravado");
      t.igual(await idsDe(t, await contatoDe(t, e.conversa_id!)), [[CEL, null]]);
      await t.sql("update public.configuracao set ligacoes_por_contato = 2");
      const r = await ligacaoIds(t, c.cx, tel(CEL_ANTIGO), c.agente, 7);
      t.igual([r.permitida, r.conversa_id], [true, e.conversa_id]);
    });

    // 9ª revisão do Sol no PR #75: o modo teste usa a mesma decisão da gravação
    it("o modo teste na ligação pelo WhatsApp usa a ficha que recebe a ligação: a adotada (na lista pelo contato) é atendida; com dois exatos, a de menor id decide, com a lista nela ou na outra", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      const p = await contatoDe(t, e.conversa_id!);
      await modoTeste(t, [{ contato: p }]);
      const r = await ligacaoIds(t, c.cx, tel(CEL_ANTIGO), c.agente);
      t.igual([r.permitida, r.conversa_id], [true, e.conversa_id], "a ficha adotada, na lista");
      // dois exatos, cada um na sua ficha: a de menor id recebe a ligação
      await t.sql("delete from public.numeros_teste");
      const menor = "00000000-0000-4000-8000-000000000001";
      const maior = "00000000-0000-4000-8000-000000000002";
      await t.sql(
        `insert into public.contatos (id, nome_whatsapp, telefone) values ($1, 'Menor', $2), ($3, 'Maior', $4)`,
        [menor, OUTRO, maior, CEL_DO_FIXO],
      );
      // o identificador da ficha de maior id gravado antes: a leitura sem ordem o acha primeiro
      await t.sql(
        `insert into public.contato_identificadores (contato_id, tipo, valor)
         values ($1, 'telefone', $2), ($3, 'telefone', $4)`,
        [maior, CEL_DO_FIXO, menor, OUTRO],
      );
      const dois = [
        { tipo: "telefone", valor: OUTRO },
        { tipo: "telefone", valor: CEL_DO_FIXO },
      ];
      await t.sql("insert into public.numeros_teste (numero) values ($1)", [OUTRO]);
      const dentro = await ligacaoIds(t, c.cx, dois, c.agente);
      t.igual(dentro.permitida, true, "a lista na de menor id: atende");
      t.igual(await contatoDe(t, dentro.conversa_id!), menor);
      await t.sql("delete from public.numeros_teste");
      await t.sql("insert into public.numeros_teste (numero) values ($1)", [CEL_DO_FIXO]);
      const fora = await ligacaoIds(t, c.cx, dois, c.agente);
      t.igual([fora.permitida, fora.motivo], [false, "fora_do_teste"], "a lista na outra: fora");
    });
  },
);

// Paridade com a main (8ª e 9ª revisões do Sol no PR #75): este envio cuida só da ficha da linha que
// recebe o mesmo número sem o 9. O resto fica como antes dele, e cada cenário roda no banco deste
// envio e no de antes, com o mesmo resultado: a ficha mista (dois números canônicos, aqui pelo mesmo
// LID, pela contato_por_ids da base 0002), em que a adoção não entra, nenhuma conexão muda e o destino
// é o de antes (a prioridade do tipo e, entre os telefones, a ordem em que o banco os devolve); a
// ficha que já tem a identidade do WhatsApp (12 e 13 dígitos por dois gateways ou pela mesma
// conexão); dois números no evento; as fichas já duplicadas; a prova da janela nas fichas de antes; e
// as chaves de antes da telefone_janela_prova. Os três primeiros são os desvios que o Sol reproduziu
// na 8ª revisão.
describe.skipIf(!TEM)(
  "banco: a ficha do WhatsApp sem o 9, a ficha mista e os casos de antes: como antes deste envio",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);
    const antes = usarBanco(semFicha);
    const LID = "11122233344455";
    const comLid = (valor: string) => [
      { tipo: "telefone", valor },
      { tipo: "lid", valor: LID },
    ];

    /** As fichas, cada uma com os identificadores (a conexão pelo nome) e o destino de cada conversa por cada conexão. */
    async function retrato(b: Banco, cxs: Record<string, string>) {
      const nome = (id: string | null) =>
        id === null ? null : (Object.entries(cxs).find(([, v]) => v === id)?.[0] ?? "outra");
      const fichas: { ids: [string, string | null][]; destino: Record<string, string[]> }[] = [];
      for (const v of await b.sql("select id, contato_id from public.conversas")) {
        const ids = (await idsDe(b, v.contato_id as string)).map(
          ([valor, cx]) => [valor, nome(cx)] as [string, string | null],
        );
        const destino: Record<string, string[]> = {};
        for (const [n, id] of Object.entries(cxs))
          destino[n] = await destinoPor(b, v.id as string, id);
        fichas.push({ ids, destino });
      }
      return fichas.sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1));
    }

    /** A saída da equipe pelo celular para o número, com o id_externo dado. */
    async function saidaCelular(b: Banco, cx: string, numero: string, idExterno: string) {
      const [{ id }] = await b.como("service_role", null, (q) =>
        q("select public.registrar_saida_celular($1, $2::jsonb, $3::jsonb) as id", [
          cx,
          JSON.stringify(tel(numero)),
          JSON.stringify({
            id_externo: idExterno,
            tipo: "texto",
            texto: "Oi, aqui é da empresa",
            momento: new Date().toISOString(),
          }),
        ]),
      );
      return id as string;
    }

    /** O mesmo cenário nos dois bancos: o deste envio e o de antes dele. */
    async function nosDois<T>(fn: (b: Banco) => Promise<T>): Promise<T> {
      const depois = await fn(t);
      t.igual(depois, await fn(antes), "o mesmo resultado de antes deste envio");
      return depois;
    }

    // 1º achado da 8ª revisão: a rodada leu só a mensagem de A, B escreveu na mesma ficha, e a
    // resposta de A saía para B (o worker resolve o número na hora do envio)
    it("B escreve depois de A na mesma ficha (o mesmo LID): o destino não muda", async () => {
      const r = await nosDois(async (b) => {
        const c = await cenario(b);
        const conv = (await escreve(b, c.cx, comLid(CEL))).conversa_id!;
        const soA = await destinoPor(b, conv, c.cx);
        const mesma = (await escreve(b, c.cx, comLid(OUTRO))).conversa_id === conv;
        const depoisDeB = await destinoPor(b, conv, c.cx);
        await escreve(b, c.cx, tel(OUTRO));
        const bDeNovo = await destinoPor(b, conv, c.cx);
        return { soA, mesma, depoisDeB, bDeNovo, retrato: await retrato(b, { cx: c.cx }) };
      });
      t.igual(r.soA, [CEL]);
      t.igual(r.mesma, true, "a mesma conversa");
      t.igual(r.depoisDeB, [CEL, OUTRO], "A continua o primeiro");
      t.igual(r.bDeNovo, [CEL, OUTRO], "B de novo, só o telefone");
      t.igual(r.retrato, [
        {
          ids: porValor([
            [LID, "cx"],
            [CEL, "cx"],
            [OUTRO, "cx"],
          ]),
          destino: { cx: [CEL, OUTRO] },
        },
      ]);
    });

    // 2º achado da 8ª revisão: o eco atrasado de um envio anterior para A recolocava A como destino
    // antes de reconhecer a bolha que já existia. A reentrega da mensagem de A, o mesmo
    it("o eco atrasado da saída da equipe para A e a reentrega da mensagem de A (o mesmo id_externo) não mudam os identificadores nem o destino", async () => {
      const r = await nosDois(async (b) => {
        const c = await cenario(b);
        const a = await escreve(b, c.cx, comLid(CEL), { idExterno: "wamid.f9_reentrega_a" });
        const conv = a.conversa_id!;
        await escreve(b, c.cx, comLid(OUTRO));
        const bolha = await saidaCelular(b, c.cx, CEL, "wamid.f9_eco_1");
        await escreve(b, c.cx, tel(OUTRO));
        const antesDoEco = JSON.stringify(await retrato(b, { cx: c.cx }));
        const eco = await saidaCelular(b, c.cx, CEL, "wamid.f9_eco_1");
        const depoisDoEco = JSON.stringify(await retrato(b, { cx: c.cx }));
        const reentrega = await escreve(b, c.cx, comLid(CEL), {
          idExterno: "wamid.f9_reentrega_a",
        });
        return {
          mesmaBolha: eco === bolha,
          mesmaMensagem: [reentrega.mensagem_id === a.mensagem_id, reentrega.nova],
          bolhas: await contar(b, "select 1 from public.mensagens where origem = 'humano_celular'"),
          mudou: [
            depoisDoEco !== antesDoEco,
            JSON.stringify(await retrato(b, { cx: c.cx })) !== antesDoEco,
          ],
          destino: await destinoPor(b, conv, c.cx),
        };
      });
      t.igual(r, {
        mesmaBolha: true,
        mesmaMensagem: [true, false],
        bolhas: 1,
        mudou: [false, false],
        destino: [CEL, OUTRO],
      });
    });

    // 3º achado da 8ª revisão: A escreve pela conexão ativa, o identificador dele continua da
    // conexão anterior, e B, que está na ativa, passava na frente
    it("A escreve pela conexão ativa com o identificador da conexão anterior; B está na ativa: a conexão de B não o põe na frente", async () => {
      const r = await nosDois(async (b) => {
        const c = await cenario(b);
        const evo = await trocarParaEvolution(b, c);
        const conv = (await escreve(b, evo, comLid(CEL))).conversa_id!;
        await b.sql("update public.conexoes set ativa = false where id = $1", [evo]);
        await b.sql("update public.conexoes set ativa = true where id = $1", [c.cx]);
        await escreve(b, c.cx, comLid(OUTRO));
        await escreve(b, c.cx, tel(CEL));
        return {
          destino: await destinoPor(b, conv, c.cx),
          retrato: await retrato(b, { cx: c.cx, evo }),
        };
      });
      t.igual(r.destino, [CEL, OUTRO]);
      t.igual(r.retrato, [
        {
          ids: porValor([
            [LID, "evo"],
            [CEL, "evo"],
            [OUTRO, "cx"],
          ]),
          destino: { cx: [CEL, OUTRO], evo: [CEL, OUTRO] },
        },
      ]);
    });

    // P1 do Sol sobre a proposta (c): B é o número mais antigo de uma ficha que também tem A. A sem
    // o 9 chega sem id exato em comum. Se a busca pela forma canônica reaproveitasse a ficha mista,
    // a resposta sairia para B (o primeiro telefone que o banco devolve)
    it("A sem o 9 chega sem id exato, e a única ficha da forma canônica de A também tem B (o mais antigo): a ficha nova, como antes, e a resposta sai para A", async () => {
      const r = await nosDois(async (b) => {
        const c = await cenario(b);
        const convB = (await escreve(b, c.cx, comLid(OUTRO))).conversa_id!;
        t.igual(
          (await escreve(b, c.cx, comLid(CEL))).conversa_id,
          convB,
          "A pelo LID: a ficha mista",
        );
        const conv = (await escreve(b, c.cx, tel(CEL_ANTIGO))).conversa_id!;
        return {
          nova: conv !== convB,
          fichas: await contar(b, "select 1 from public.contatos"),
          destino: await destinoPor(b, conv, c.cx),
          retrato: await retrato(b, { cx: c.cx }),
        };
      });
      t.igual([r.nova, r.fichas, r.destino], [true, 2, [CEL_ANTIGO]]);
    });

    it("a ligação pelo WhatsApp de A sem o 9, com a única ficha da forma canônica mista: a ficha nova, como antes; a mensagem seguinte de A também vai para ela", async () => {
      const r = await nosDois(async (b) => {
        const c = await cenario(b);
        const convB = (await escreve(b, c.cx, comLid(OUTRO))).conversa_id!;
        await escreve(b, c.cx, comLid(CEL));
        const l = await ligacaoWhatsapp(b, c.cx, CEL_ANTIGO, c.agente);
        const w = await escreve(b, c.cx, tel(CEL_ANTIGO));
        return {
          permitida: l.permitida,
          nova: l.conversa_id !== convB,
          mesma: w.conversa_id === l.conversa_id,
          fichas: await contar(b, "select 1 from public.contatos"),
          retrato: await retrato(b, { cx: c.cx }),
        };
      });
      t.igual([r.permitida, r.nova, r.mesma, r.fichas], [true, true, true, 2]);
    });

    // Os casos que a 9ª revisão do Sol no PR #75 deixou para depois ficam como antes deste envio: a
    // junção das fichas que já têm a identidade do WhatsApp, a janela do exato de 13 dígitos (que
    // continua sem conexão) e as fichas antigas com as duas formas
    it("a mensagem de 12 dígitos por um gateway e a de 13 por outro, sem ligação antes: duas fichas, como antes (a ficha que já tem a identidade do WhatsApp não é adotada)", async () => {
      const r = await nosDois(async (b) => {
        const c = await cenario(b);
        const evo = await trocarParaEvolution(b, c);
        const a = await escreve(b, evo, tel(CEL_ANTIGO));
        await voltarPara(b, evo, c.cx);
        const m = await escreve(b, c.cx, tel(CEL));
        return {
          mesma: m.conversa_id === a.conversa_id,
          retrato: await retrato(b, { cx: c.cx, evo }),
        };
      });
      t.igual(r.mesma, false);
      t.igual(r.retrato.length, 2);
    });

    it("a mesma conexão recebe o número sem o 9 e depois com o 9 (ou o contrário), sem ligação antes: duas fichas, como antes; cada resposta sai para o seu", async () => {
      const r = await nosDois(async (b) => {
        const c = await cenario(b);
        const res = [];
        for (const [primeiro, segundo] of [
          [CEL_ANTIGO, CEL],
          [OUTRO, OUTRO_ANTIGO],
        ] as const) {
          const a = await escreve(b, c.cx, tel(primeiro), { nome: primeiro });
          const s = await escreve(b, c.cx, tel(segundo));
          res.push(a.conversa_id === s.conversa_id);
        }
        return { mesma: res, retrato: await retrato(b, { cx: c.cx }) };
      });
      t.igual(r.mesma, [false, false]);
      t.igual(r.retrato.length, 4);
    });

    it("dois números na mensagem (o de quem ligou, sem o 9, e outro sem ficha): a ficha nova, como antes (a adoção só com um número); a ficha da ligação não muda", async () => {
      const r = await nosDois(async (b) => {
        const c = await cenario(b);
        const e = await entrada(b, c, CEL);
        const w = await escreve(b, c.cx, [
          { tipo: "telefone", valor: CEL_ANTIGO },
          { tipo: "telefone", valor: "5548966665555" },
          { tipo: "lid", valor: LID },
        ]);
        return { nova: w.conversa_id !== e.conversa_id, retrato: await retrato(b, { cx: c.cx }) };
      });
      t.igual(r.nova, true);
      t.igual(r.retrato.length, 2);
      t.ok(
        r.retrato.some((f) => isDeepStrictEqual(f.ids, [[CEL, null]])),
        "a ficha da ligação como estava",
      );
    });

    it("as fichas já duplicadas (de antes deste envio) continuam como estão: o exato vence, nada se junta e nenhuma conexão muda", async () => {
      const r = await nosDois(async (b) => {
        const c = await cenario(b);
        const e = await entrada(b, c, CEL);
        const ka = await contatoDe(b, e.conversa_id!);
        const d = await fichaPreexistente(b, c.cx, CEL_ANTIGO, { nome: "Duplicada" });
        return {
          duas: d.contato !== ka,
          doDoze: (await escreve(b, c.cx, tel(CEL_ANTIGO))).conversa_id === d.conversa,
          doTreze: (await escreve(b, c.cx, tel(CEL))).conversa_id === e.conversa_id,
          ligacao: (await entrada(b, c, CEL)).conversa_id === e.conversa_id,
          retrato: await retrato(b, { cx: c.cx }),
        };
      });
      t.igual([r.duas, r.doDoze, r.doTreze, r.ligacao], [true, true, true, true]);
      t.igual(
        r.retrato.map((f) => f.ids),
        [[[CEL_ANTIGO, "cx"]], [[CEL, null]]],
      );
    });

    it("a prova da janela da Meta nas fichas de antes: uma forma na conexão prova; as duas formas na conexão (a ficha antiga) não; um número distinto nesta conexão recusa, e em outra conexão ou sem conexão não muda a prova (a fala é do número)", async () => {
      const r = await nosDois(async (b) => {
        const c = await cenario(b);
        const w = await escreve(b, c.cx, tel(CEL_ANTIGO));
        const conv = w.conversa_id!;
        const k = await contatoDe(b, conv);
        const provas = () => provasDaJanelaEm(b, conv, c.cx, CEL);
        const res: Record<string, unknown> = { umaForma: await provas() };
        const [{ id: outraCx }] = await b.sql(
          `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
           values ('evolution', 'Evolution parada', 'vendas-02', false, 'conectada') returning id`,
        );
        for (const intruso of [OUTRO, ALEMAO_WA, "0800"])
          for (const [nome, onde] of [
            ["cx", c.cx],
            ["outra", outraCx as string],
            ["nenhuma", null],
          ] as const) {
            await b.sql(
              "insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id) values ($1, 'telefone', $2, $3)",
              [k, intruso, onde],
            );
            res[`${intruso} em ${nome}`] = await provas();
            await b.sql("delete from public.contato_identificadores where valor = $1", [intruso]);
          }
        // as duas formas na conexão (a ficha gravada antes deste envio)
        await b.sql(
          "insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id) values ($1, 'telefone', $2, $3)",
          [k, CEL, c.cx],
        );
        res["duasFormas"] = await provas();
        await b.sql(
          "update public.contato_identificadores set conexao_id = null where valor = $1",
          [CEL],
        );
        res["outraFormaSemConexao"] = await provas();
        return res;
      });
      const sim = [true, true];
      const nao = [false, false];
      t.igual(r, {
        umaForma: sim,
        ...Object.fromEntries(
          [OUTRO, ALEMAO_WA, "0800"].flatMap((i) => [
            [`${i} em cx`, nao],
            [`${i} em outra`, sim],
            [`${i} em nenhuma`, sim],
          ]),
        ),
        duasFormas: nao,
        outraFormaSemConexao: sim,
      });
    });

    it("a telefone_janela_prova devolve as chaves de antes (telefones e ultimaFalaEm) iguais às da base 0084, para o servidor de antes deste envio; as novas separam a fala por autor", async () => {
      const texto = await readFile(
        new URL("./base/0084_nina_telefone_adaptador.sql", import.meta.url),
        "utf8",
      );
      const def =
        /create or replace function public\.telefone_janela_prova\(p_conversa uuid, p_conexao uuid\)[\s\S]*?\n\$\$;/.exec(
          texto,
        )?.[0];
      if (!def) throw new Error("a telefone_janela_prova da base 0084");
      await t.db.exec(
        def.replace("public.telefone_janela_prova(", "public.telefone_janela_prova_0084("),
      );
      const c = await cenario(t);
      const e = await entrada(t, c, CEL);
      const conv = e.conversa_id!;
      const BSUID = "BR.f9prova1";
      await escreve(t, c.cx, [
        { tipo: "bsuid", valor: BSUID },
        { tipo: "telefone", valor: CEL_ANTIGO },
      ]);
      await ligacaoIds(t, c.cx, [{ tipo: "bsuid", valor: BSUID }], c.agente);
      await escreve(t, c.cx, [
        { tipo: "bsuid", valor: BSUID },
        { tipo: "telefone", valor: OUTRO },
      ]);
      await t.sql(
        "update public.mensagens set numero_remetente = null where conversa_id = $1 and numero_remetente = $2",
        [conv, OUTRO],
      );
      await t.sql(
        `insert into public.ligacoes (conversa_id, direcao, id_externo, iniciada_em, encerrada_em, status,
                                      canal, conexao_id, agente_id)
         values ($1, 'saida', 'conv_wa_f9_saida', now() - interval '3 hours', now() - interval '2 hours',
                 'concluida', 'whatsapp', $2, $3)`,
        [conv, c.cx, c.agente],
      );
      const evo = await trocarParaEvolution(t, c);
      await escreve(t, evo, tel(CEL));
      const SEM = "00000000-0000-4000-8000-0000000000ff";
      for (const [v, x] of [
        [conv, c.cx],
        [conv, evo],
        [SEM, c.cx],
      ]) {
        const [{ novo, velho }] = await t.sql(
          `select public.telefone_janela_prova($1, $2) - 'falas' - 'ultimaSemAutorEm' as novo,
                  public.telefone_janela_prova_0084($1, $2) as velho`,
          [v, x],
        );
        t.igual(
          novo,
          velho,
          `${v === SEM ? "sem a conversa" : "a conversa"} por ${x === evo ? "outra conexão" : "esta conexão"}`,
        );
      }
      const [{ p }] = await t.sql("select public.telefone_janela_prova($1, $2) as p", [conv, c.cx]);
      const prova = p as { falas: Record<string, string>; ultimaSemAutorEm: string | null };
      t.igual(
        Object.keys(prova.falas),
        [CEL],
        "a fala e a ligação de A; a sem telefone não tem autor",
      );
      // a fala sem autor (a de antes deste envio) e a ligação da empresa atendida, por esta conexão
      const [{ semAutor }] = await t.sql(
        `select greatest(
           (select max(momento) from public.mensagens
             where conversa_id = $1 and conexao_id = $2 and origem = 'lead' and numero_remetente is null),
           (select max(iniciada_em) from public.ligacoes
             where conversa_id = $1 and conexao_id = $2 and direcao = 'saida')) as "semAutor"`,
        [conv, c.cx],
      );
      t.igual(Date.parse(prova.ultimaSemAutorEm!), new Date(semAutor as string).getTime());
    });
  },
);
