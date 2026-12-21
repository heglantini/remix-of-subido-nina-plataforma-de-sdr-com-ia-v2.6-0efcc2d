// @vitest-environment node
// A estrutura dos 4 envios da telefonia (spec, seções 5 a 7): o texto de cada
// envio (cabeçalho, ASCII, travas e hashes), aplicar duas vezes, as travas sobre o banco de antes, os
// tipos, as tabelas, os checks, as permissões, as funções novas e as recriadas (a mesma assinatura,
// os mesmos atributos e grants), o horário de ligar e o rótulo. Pula sem os 4 envios.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { describe, it } from "vitest";

import { montarBase, TEMPO_TESTE, usarBanco, type Banco } from "./montar";
import {
  arquivosTelefone,
  cenario,
  encerrar,
  entrada,
  ENVIO_FICHA_WHATSAPP,
  ENVIOS_TELEFONE,
  FUNCOES_FICHA_WHATSAPP,
  leadEscreve,
  semTelefonia,
  temFichaWhatsapp,
  temTelefonia,
  type EnvioTelefone,
} from "./telefone-comum";
import { antesDaDistribuicao } from "./distribuicao-comum";

const base = await montarBase();
const baseHistorica = await antesDaDistribuicao();
const TEM = temTelefonia(base);
const ARQS = await arquivosTelefone();
// As travas e os hashes comparam os dois lados antes da 0088, que recria a manutencao_nina.
const baseAntes = TEM ? await antesDaDistribuicao(semTelefonia) : baseHistorica;
// Para reaplicar os 4 envios, retire também a ficha, que recria a telefone_janela_vale do envio 3.
const baseTelefonia =
  TEM && temFichaWhatsapp(base)
    ? await antesDaDistribuicao((nome) => !nome.includes(ENVIO_FICHA_WHATSAPP))
    : baseHistorica;

const arq = (e: EnvioTelefone) => ARQS[e]!;

/** As funções novas do envio 3: a assinatura, se é do servidor (service_role) e se é security definer. */
const NOVAS: [string, "servidor" | "interna", boolean][] = [
  ["telefone_numero_discavel(text)", "servidor", false],
  ["telefone_canonico(text)", "interna", false],
  ["telefone_no_horario(smallint, smallint, smallint, smallint, timestamptz)", "interna", false],
  ["rotulo_da_ligacao_telefone(public.ligacao_status, integer)", "servidor", false],
  ["contato_do_telefone_achar(text)", "interna", true],
  ["ligacao_teto_canal(public.ligacao_canal, timestamptz, uuid)", "interna", true],
  ["telefone_numero_no_teste(uuid, text)", "interna", true],
  ["telefone_janela_vale(uuid, uuid, text)", "interna", true],
  ["telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)", "servidor", true],
  ["telefone_iniciar_saida(uuid, uuid, text, text)", "servidor", true],
  ["telefone_pode_discar(uuid)", "servidor", true],
  ["telefone_saida_confirmar(uuid, uuid, text, text)", "servidor", true],
  ["telefone_depois(uuid, boolean, uuid)", "servidor", true],
  ["telefone_oposicao_marcar(text, text, uuid, uuid)", "servidor", true],
  ["telefone_oposicao_liberar(text, uuid)", "servidor", true],
  ["telefone_linha_desativar(uuid, text)", "servidor", true],
  ["ligacao_agente_soltar_canais(uuid)", "servidor", true],
  ["telefone_carimbo(text)", "interna", false],
  ["telefone_atender(uuid, text)", "servidor", true],
  ["telefone_prender_destino(uuid, uuid, text)", "servidor", true],
  ["telefone_destino_autorizado(uuid)", "servidor", true],
  ["telefone_saida_conferir(uuid, uuid, text, boolean)", "interna", true],
  ["telefone_saida_previa(uuid, text)", "servidor", true],
  ["telefone_horario_proximo_inicio(smallint, smallint, timestamptz)", "interna", false],
];

/** As quatro do envio 3 que escrevem a bolha: do servidor só depois do envio 4 (P1-8). */
const ESCREVEM_BOLHA = [
  "telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)",
  "telefone_iniciar_saida(uuid, uuid, text, text)",
  "telefone_saida_confirmar(uuid, uuid, text, text)",
  "telefone_depois(uuid, boolean, uuid)",
];

/** O pós numa transação só, a função nova do envio 4 (P1-4 e P1-8). */
const POS =
  "telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid)";

/** O corpo da ligacao_encerrar pela ligação já achada, com o id real (P1-14): interna, do envio 4. */
const ENCERRAR_UUID =
  "ligacao_encerrar_pelo_uuid(uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer)";

/** As duas novas do envio 4. */
const NOVAS_4 = [ENCERRAR_UUID, POS];

/** As novas dos dois envios (a assinatura, se é do servidor e se é security definer). */
const TODAS_NOVAS: [string, "servidor" | "interna", boolean][] = [
  ...NOVAS,
  [ENCERRAR_UUID, "interna", true],
  [POS, "servidor", true],
];

/** As recriadas do envio 4. */
const RECRIADAS = [
  "tg_mensagens_apos_inserir()",
  "ligacao_encerrar(text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer)",
  "ligacao_avisar_falha(uuid, text)",
  "devolver_para_nina(uuid)",
  "ligacao_teto(timestamptz, uuid)",
  "rodada_tem_fala_do_lead(uuid)",
  "pegar_rodadas_com_retornos(integer, integer)",
  "manutencao_nina()",
];

/** O catálogo de uma função (P1-12): atributos | resultado | quem executa (anon, authenticated, service_role). */
const CATALOGO = `concat_ws(' | ',
           concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
                     p.procost, p.prorows, array_to_string(p.proconfig, ',')),
           pg_get_function_result(p.oid),
           concat_ws(' ', has_function_privilege('anon', p.oid, 'execute'),
                     has_function_privilege('authenticated', p.oid, 'execute'),
                     has_function_privilege('service_role', p.oid, 'execute')))`;

const DADOS_FUNCAO = `select md5(p.prosrc) as h, ${CATALOGO} as catalogo,
         pg_get_function_identity_arguments(p.oid) as args,
         pg_get_function_result(p.oid) as resultado,
         concat_ws(' ', p.prosecdef, p.provolatile, p.proisstrict, p.proparallel, p.proleakproof,
                   p.procost, p.prorows, array_to_string(p.proconfig, ',')) as atributos,
         array_to_string(array(select x::text from unnest(p.proacl) x order by 1), ',') as acl
    from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.' || $1)`;

async function dadosFuncao(t: Pick<Banco, "sql">, assinatura: string) {
  const [r] = await t.sql(DADOS_FUNCAO, [assinatura]);
  return r ?? null;
}

async function md5s(t: Banco, assinaturas: string[]): Promise<Record<string, string | null>> {
  const r: Record<string, string | null> = {};
  for (const a of assinaturas) r[a] = ((await dadosFuncao(t, a))?.h as string | undefined) ?? null;
  return r;
}

/** O SELECT de conferência do cabeçalho de um envio (as linhas `--   ` de `select e.nome` a `order by 1`). */
async function selectDoCabecalho(e: EnvioTelefone): Promise<string> {
  const linhas = (await readFile(arq(e), "utf8")).split("\n");
  const ini = linhas.findIndex((l) => l.startsWith("--   select e.nome"));
  const fim = linhas.findIndex((l, i) => i > ini && l.trim() === "--   order by 1");
  if (ini < 0 || fim < 0) throw new Error(`${e}: sem o SELECT do cabeçalho`);
  return linhas
    .slice(ini, fim + 1)
    .map((l) => l.replace(/^-- {3}/, ""))
    .join("\n");
}

/** O estado de cada função pelo SELECT do cabeçalho do envio (nome: estado). */
async function conferencia(t: Pick<Banco, "sql">, e: EnvioTelefone) {
  const r: Record<string, string> = {};
  for (const l of await t.sql(await selectDoCabecalho(e))) r[l.nome as string] = l.estado as string;
  return r;
}

/** Aplica um envio como outro papel (P1-17), sem o "set role dono_app" do t.aplicar. */
async function aplicarComo(t: Banco, papel: string | null, arquivo: string): Promise<void> {
  await aplicarTextoComo(t, papel, await readFile(arquivo, "utf8"));
}

/** Aplica um texto SQL como o papel dado (ou o superusuário), desfazendo a transação no erro. */
async function aplicarTextoComo(t: Banco, papel: string | null, texto: string): Promise<void> {
  if (papel) await t.db.exec(`set role ${papel}`);
  try {
    await t.db.exec(texto);
  } catch (e) {
    try {
      await t.db.exec("rollback");
    } catch {
      /* sem transação */
    }
    throw e;
  } finally {
    if (papel) await t.db.exec("reset role");
  }
}

async function existe(t: Banco, assinatura: string): Promise<boolean> {
  const [r] = await t.sql("select to_regprocedure('public.' || $1) is not null as ok", [
    assinatura,
  ]);
  return r.ok as boolean;
}

describe.skipIf(!TEM)("banco: telefonia (o texto dos 4 envios)", { timeout: TEMPO_TESTE }, () => {
  it("cabeçalho com o nome, só ASCII, sem BEGIN/COMMIT, sem cron e sem pedido HTTP; a trava vem antes de tudo", async () => {
    for (const nome of ENVIOS_TELEFONE) {
      const texto = await readFile(arq(nome), "utf8");
      if (!/^[0-9]{4}_/.test(basename(arq(nome))) || basename(arq(nome)).includes(nome)) {
        const t0 = texto.split("\n")[0] ?? "";
        if (!t0.startsWith(`-- ${nome} `)) throw new Error(`${nome}: 1ª linha ${t0}`);
      }
      const fora = [...texto].find((ch) => ch.charCodeAt(0) > 0x7f);
      if (fora) throw new Error(`${nome}: caractere fora do ASCII: ${JSON.stringify(fora)}`);
      const codigo = texto.replace(/--[^\n]*/g, "");
      for (const re of [/\bbegin\s*;/i, /\bcommit\s*;/i, /\bcron\./i, /\bnet\./i, /https?:\/\//i])
        if (re.test(codigo)) throw new Error(`${nome}: ${re} no SQL`);
      const trava = codigo.search(/\bdo \$\$/);
      const primeiro = codigo.search(/\b(create|alter|revoke|grant|insert|update|delete|drop)\b/i);
      if (trava < 0 || primeiro < trava) throw new Error(`${nome}: a trava não vem antes de tudo`);
      // P1-17: nos envios que criam funções, a primeira trava é a do papel aplicador
      if (nome === "nina_telefone_funcoes" || nome === "nina_telefone_regras") {
        const fim = codigo.indexOf("$$;", trava);
        if (!codigo.slice(trava, fim).includes("papel_aplicador_diferente"))
          throw new Error(`${nome}: a primeira trava não é a do papel aplicador`);
      }
    }
  });

  it("os hashes do cabeçalho e da trava são os do texto aplicado; os de partida do envio 4, os da base; o envio 4 confere o envio 3 pelo texto", async () => {
    const t = usarBancoAvulso(baseTelefonia);
    const antes = usarBancoAvulso(baseAntes);
    try {
      const t3 = await readFile(arq("nina_telefone_funcoes"), "utf8");
      const t4 = await readFile(arq("nina_telefone_regras"), "utf8");
      for (const [a] of NOVAS) {
        const d = await dadosFuncao(t, a);
        const h = d?.h as string;
        const vezes = t3.split(`'${a}', '${h}'`).length - 1;
        if (vezes !== 2) throw new Error(`${a}: o hash ${h} aparece ${vezes} vez(es) no envio 3`);
        // a dependência do envio 4 pela versão (P1-8 e P1-12): o mesmo hash e o mesmo catálogo na
        // trava dele e no SELECT do envio 3 (com os 4 envios, as que escrevem a bolha são do servidor)
        const catalogo = String(d?.catalogo);
        const esperado = ESCREVEM_BOLHA.includes(a) ? catalogo.replace(/ t$/, " pos") : catalogo;
        if (ESCREVEM_BOLHA.includes(a) && esperado === catalogo)
          throw new Error(`${a}: não é do servidor depois do envio 4 (${catalogo})`);
        const no4 = t4.split(`('${a}', '${h}', '${esperado}')`).length - 1;
        if (no4 !== 1)
          throw new Error(
            `${a}: o hash ${h} com o catálogo ${esperado} aparece ${no4} vez(es) na trava do envio 4`,
          );
        const no3 = t3.split(`--   ('${a}', '${h}', '${esperado}')`).length - 1;
        if (no3 !== 1)
          throw new Error(
            `${a}: o catálogo ${esperado} aparece ${no3} vez(es) no SELECT do envio 3`,
          );
      }
      if (/function\s+public\.telefone_pos_concluir\(/i.test(t3))
        throw new Error("o pós é criado no envio 3");
      // o catálogo do SELECT do envio 4: atributos | quem executa, os mesmos antes e depois
      const semResultado = (c: unknown) =>
        String(c)
          .split(" | ")
          .filter((_, i) => i !== 1)
          .join(" | ");
      for (const a of RECRIADAS) {
        const d = await dadosFuncao(t, a);
        const da = await dadosFuncao(antes, a);
        const [he, hp] = [d?.h as string, da?.h as string];
        const vezes = t4.split(`'${a}', '${hp}', '${he}'`).length - 1;
        if (vezes !== 2)
          throw new Error(`${a}: partida ${hp} e envio ${he} aparecem ${vezes} vez(es) no envio 4`);
        const c = semResultado(d?.catalogo);
        if (c !== semResultado(da?.catalogo))
          throw new Error(`${a}: o catálogo muda (${semResultado(da?.catalogo)} para ${c})`);
        const noSelect = t4.split(`--   ('${a}', '${hp}', '${he}', '${c}')`).length - 1;
        if (noSelect !== 1)
          throw new Error(`${a}: o catálogo ${c} aparece ${noSelect} vez(es) no SELECT do envio 4`);
      }
      for (const a of NOVAS_4) {
        const d = await dadosFuncao(t, a);
        const h = d?.h as string;
        const vezes = t4.split(`'${a}', null, '${h}'`).length - 1;
        if (vezes !== 2) throw new Error(`${a}: o hash ${h} aparece ${vezes} vez(es) no envio 4`);
        if (t4.split(`--   ('${a}', null, '${h}', '${semResultado(d?.catalogo)}')`).length !== 2)
          throw new Error(`${a}: o catálogo não está no SELECT do envio 4`);
        if (await dadosFuncao(antes, a)) throw new Error(`${a} existe antes dos envios`);
      }
    } finally {
      await t.fechar();
      await antes.fechar();
    }
  });
});

describe.skipIf(!TEM)("banco: telefonia (aplicar de novo)", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(baseTelefonia);

  it("aplicar os 4 de novo, com ligações gravadas, não muda nada", async () => {
    const c = await cenario(t);
    await leadEscreve(t, c.cx, "5548988446890");
    const e = await entrada(t, c, "5548988446890");
    await encerrar(t, e.ext);
    // o cenário troca o horário de ligar por um de mentira; a trava do envio 3 o veria mudado
    const t3 = await readFile(arq("nina_telefone_funcoes"), "utf8");
    const ini = t3.indexOf("create or replace function public.telefone_no_horario(");
    await t.sql(t3.slice(ini, t3.indexOf("$$;", ini) + 3));
    const todas = [...TODAS_NOVAS.map(([a]) => a), ...RECRIADAS];
    const antes = await md5s(t, todas);
    const acl = async () => {
      const r: Record<string, unknown> = {};
      for (const a of todas) r[a] = (await dadosFuncao(t, a))?.acl;
      return r;
    };
    const grants = await acl();
    const fotos = async () => ({
      ligacoes: await t.sql("select * from public.ligacoes order by id"),
      mensagens: await t.sql("select * from public.mensagens order by id"),
      linhas: await t.sql("select * from public.linhas_telefone"),
      rodadas: await t.sql("select * from public.rodadas order by id"),
    });
    const dados = await fotos();
    for (const nome of ENVIOS_TELEFONE) await t.aplicar(arq(nome));
    t.igual(await md5s(t, todas), antes, "as funções");
    t.igual(await acl(), grants, "os grants");
    // só o envio 3 de novo, depois do 4 (o pós já existe): as que escrevem a bolha ficam do servidor
    await t.aplicar(arq("nina_telefone_funcoes"));
    t.igual(await acl(), grants, "os grants, com o envio 3 sozinho de novo");
    t.igual(await fotos(), dados, "os dados");
    const [k] = await t.sql(
      `select (select count(*)::int from pg_catalog.pg_constraint where conrelid = 'public.ligacoes'::regclass
                and conname like 'ligacoes_%') as checks,
              (select string_agg(enumlabel, ',' order by enumsortorder) from pg_catalog.pg_enum
                where enumtypid = 'public.ligacao_canal'::regtype) as canal`,
    );
    t.igual(k.canal, "whatsapp,telefone", "o tipo como estava");
  });
});

describe.skipIf(!TEM)(
  "banco: telefonia (travas, sobre o banco de antes)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(baseAntes);
    const nada = async () => {
      const [r] = await t.sql(
        `select to_regclass('public.linhas_telefone') as l, to_regclass('public.telefone_oposicoes') as o,
              to_regtype('public.ligacao_canal') as c`,
      );
      t.igual([r.l, r.o, r.c], [null, null, null], "nada do envio 1");
    };

    it("com o código de hoje: as ligações que existem nascem do WhatsApp, e as colunas do telefone ficam nulas", async () => {
      await t.criarUsuario("admin@antes.teste", "Admin");
      const [{ id: cx }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em)
       values ('zapi', 'Conexão de teste', 'inst-antes', true, 'conectada', now() - interval '1 day') returning id`,
      );
      const c = { cx };
      const w = await leadEscreve(t, c.cx, "5548988446890");
      const [{ id }] = await t.sql(
        `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em)
       values ($1, $2, 'entrada', 'conv_wa_antiga', now()) returning id`,
        [w.conversa, c.cx],
      );
      for (const nome of ENVIOS_TELEFONE) await t.aplicar(arq(nome));
      const [l] = await t.sql(
        `select canal::text as canal, linha_id, numero_externo, id_chamada, texto_depois, texto_conexao_id,
              texto_numero, conexao_id from public.ligacoes where id = $1`,
        [id],
      );
      t.igual(
        [
          l.canal,
          l.linha_id,
          l.numero_externo,
          l.id_chamada,
          l.texto_depois,
          l.texto_conexao_id,
          l.texto_numero,
        ],
        ["whatsapp", null, null, null, null, null, null],
      );
      t.igual(l.conexao_id, c.cx);
    });

    it("o envio 1 sem a base até a 0077 para (falta_a_base_0077) e não cria nada", async () => {
      await t.sql("drop table public.qr_pendentes cascade");
      await t.erro(t.aplicar(arq("nina_telefone_tabelas")), "falta_a_base_0077");
      await nada();
    });

    it("o envio 1 recusa um tipo novo já criado com outros valores (tipo_mudou_antes_da_telefonia)", async () => {
      await t.sql("create type public.linha_provedor as enum ('twilio')");
      await t.erro(t.aplicar(arq("nina_telefone_tabelas")), "tipo_mudou_antes_da_telefonia");
      await nada();
    });

    it("o envio 1 recusa uma tabela nova ou uma coluna nova já criada de outro jeito (tabela_mudou_antes_da_telefonia)", async () => {
      await t.sql("create table public.telefone_oposicoes (numero text primary key)");
      const e = await t.erro(
        t.aplicar(arq("nina_telefone_tabelas")),
        "tabela_mudou_antes_da_telefonia",
      );
      t.ok(
        String((e as { hint?: string }).hint).includes("telefone_oposicoes"),
        "a dica cita a tabela",
      );
      await t.sql("drop table public.telefone_oposicoes");
      await t.sql("alter table public.ligacoes add column linha_id text");
      const e2 = await t.erro(
        t.aplicar(arq("nina_telefone_tabelas")),
        "tabela_mudou_antes_da_telefonia",
      );
      t.ok(
        String((e2 as { hint?: string }).hint).includes("ligacoes.linha_id"),
        "a dica cita a coluna",
      );
      await t.sql("alter table public.ligacoes drop column linha_id");
      await t.sql("alter table public.rodadas add column telefone_numero jsonb");
      const e3 = await t.erro(
        t.aplicar(arq("nina_telefone_tabelas")),
        "tabela_mudou_antes_da_telefonia",
      );
      t.ok(
        String((e3 as { hint?: string }).hint).includes("rodadas.telefone_numero"),
        "a dica cita a coluna de rodadas",
      );
      await nada();
    });

    it("cada envio sem o anterior para (falta_nina_telefone_*) e não cria nada", async () => {
      await t.erro(t.aplicar(arq("nina_telefone_bolha")), "falta_nina_telefone_tabelas");
      await t.erro(t.aplicar(arq("nina_telefone_funcoes")), "falta_nina_telefone_tabelas");
      await t.erro(t.aplicar(arq("nina_telefone_regras")), "falta_nina_telefone_funcoes");
      await nada();
      await t.aplicar(arq("nina_telefone_tabelas"));
      await t.erro(t.aplicar(arq("nina_telefone_funcoes")), "falta_nina_telefone_bolha");
      await t.erro(t.aplicar(arq("nina_telefone_regras")), "falta_nina_telefone_funcoes");
      const [m] = await t.sql(
        "select attnotnull from pg_catalog.pg_attribute where attrelid = 'public.mensagens'::regclass and attname = 'conexao_id'",
      );
      t.igual(m.attnotnull, true, "a bolha não afrouxou");
      for (const [a] of NOVAS) t.igual(await existe(t, a), false, a);
    });

    it("P1-17: os envios 3 e 4 só entram pelo dono da instalação; outro papel com DDL (que herda o dono) e o superusuário recusam antes de criar qualquer coisa (papel_aplicador_diferente); pelo dono, a ligacao_encerrar do WhatsApp que já existia encerra pelo servidor", async () => {
      // uma ligação pelo WhatsApp em andamento, de antes dos envios
      const [{ id: cx }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em)
         values ('zapi', 'Conexão de teste', 'inst-p117', true, 'conectada', now() - interval '1 day') returning id`,
      );
      await leadEscreve(t, cx, "5548988446890");
      const [ini] = await t.como("service_role", null, (q) =>
        q(
          `select * from public.ligacao_iniciar($1, $2::jsonb, 'Lead', 'conv_wa_p117', null, 'entrada', now())`,
          [cx, JSON.stringify([{ tipo: "telefone", valor: "5548988446890" }])],
        ),
      );
      t.ok(ini, "a ligação pelo WhatsApp");
      const [{ dono }] = await t.sql(
        "select pg_get_userbyid(p.proowner) as dono from pg_catalog.pg_proc p where p.oid = 'public.acordar_motor(boolean)'::regprocedure",
      );
      // o papel alternativo: herda o dono e cria funções em public
      await t.sql(`do $r$ begin
                     if not exists (select 1 from pg_catalog.pg_roles where rolname = 'nina_aplicador') then
                       create role nina_aplicador nologin;
                     end if;
                   end $r$`);
      await t.sql(`grant ${String(dono)} to nina_aplicador`);
      await t.db.exec(
        "set role nina_aplicador; create function public.nina_ddl_teste() returns integer language sql as 'select 1'; reset role",
      );
      t.igual(await existe(t, "nina_ddl_teste()"), true, "o papel alternativo tem DDL");
      await t.sql("drop function public.nina_ddl_teste()");
      await t.aplicar(arq("nina_telefone_tabelas"));
      await t.aplicar(arq("nina_telefone_bolha"));
      /** Recusa com o papel atual e o esperado na dica. */
      const recusa = async (
        msg: string,
        papel: string | null,
        envio: EnvioTelefone,
        atual: string,
      ) => {
        const e = await t.erro(aplicarComo(t, papel, arq(envio)), "papel_aplicador_diferente");
        const dica = String((e as { hint?: string }).hint);
        t.ok(
          dica.includes(`Papel atual: ${atual}`) && dica.includes(`esperado: ${String(dono)}`),
          `${msg}: a dica (${dica})`,
        );
      };
      // o envio 3, na primeira aplicação: nada nasce
      await recusa(
        "envio 3 pelo papel alternativo",
        "nina_aplicador",
        "nina_telefone_funcoes",
        "nina_aplicador",
      );
      await recusa("envio 3 pelo superusuário", null, "nina_telefone_funcoes", "postgres");
      for (const [a] of NOVAS) t.igual(await existe(t, a), false, `${a}: não nasce`);
      await t.aplicar(arq("nina_telefone_funcoes"));
      // o envio 4, na primeira aplicação: as duas novas não nascem e nada é recriado
      const partida = await md5s(t, RECRIADAS);
      await recusa(
        "envio 4 pelo papel alternativo",
        "nina_aplicador",
        "nina_telefone_regras",
        "nina_aplicador",
      );
      await recusa("envio 4 pelo superusuário", null, "nina_telefone_regras", "postgres");
      for (const a of NOVAS_4) t.igual(await existe(t, a), false, `${a}: não nasce`);
      t.igual(await md5s(t, RECRIADAS), partida, "nada recriado");
      // pelo dono: todas do dono da instalação, e o encerrar do WhatsApp passa pela interna nova
      await t.aplicar(arq("nina_telefone_regras"));
      const donos = await t.sql(
        `select count(*)::int as n from pg_catalog.pg_proc p
          where p.oid = any ($1::regprocedure[]) and p.proowner <> (select r.proowner from pg_catalog.pg_proc r
                                where r.oid = 'public.acordar_motor(boolean)'::regprocedure)`,
        [[...TODAS_NOVAS.map(([a]) => a), ...RECRIADAS].map((a) => `public.${a}`)],
      );
      t.igual(donos[0]!.n, 0, "outro dono");
      const [fim] = await t.como("service_role", null, (q) =>
        q(
          `select * from public.ligacao_encerrar('conv_wa_p117', 'concluida', now(), 95, 'end_call', 'ok', '[]'::jsonb, 3)`,
        ),
      );
      t.igual(fim?.ligacao_id, ini.ligacao_id, "a ligação encerrada");
      const [l] = await t.sql(
        `select l.status::text as s, l.duracao_s, l.canal::text as canal, m.texto
           from public.ligacoes l left join public.mensagens m on m.id = l.mensagem_id where l.id = $1`,
        [ini.ligacao_id],
      );
      t.igual([l.s, l.duracao_s, l.canal], ["concluida", 95, "whatsapp"]);
      const [{ rotulo }] = await t.sql(
        "select public.rotulo_da_ligacao('concluida', 95) as rotulo",
      );
      t.ok(
        typeof rotulo === "string" && rotulo.trim().length > 0,
        "o rótulo do WhatsApp tem texto",
      );
      t.igual(l.texto, rotulo, "a bolha com o rótulo do WhatsApp");
    });

    it("o envio 3 recusa uma função nova que já existe com outro texto (funcao_mudou_antes_da_telefonia)", async () => {
      await t.aplicar(arq("nina_telefone_tabelas"));
      await t.aplicar(arq("nina_telefone_bolha"));
      await t.sql(
        "create function public.telefone_carimbo(p_anterior text) returns text language sql set search_path = '' as $$ select 'x' $$",
      );
      const e = await t.erro(
        t.aplicar(arq("nina_telefone_funcoes")),
        "funcao_mudou_antes_da_telefonia",
      );
      t.ok(
        String((e as { hint?: string }).hint).includes("telefone_carimbo"),
        "a dica cita a função",
      );
      t.igual(
        await existe(t, "telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)"),
        false,
      );
    });

    it("o estado entre o envio 3 e o 4 (P1-8): nada que escreve a bolha é do servidor, e o pós não existe; o envio 4 os libera", async () => {
      for (const nome of [
        "nina_telefone_tabelas",
        "nina_telefone_bolha",
        "nina_telefone_funcoes",
      ] as const)
        await t.aplicar(arq(nome));
      const servidor = async (a: string) =>
        (
          await t.sql(
            "select has_function_privilege('service_role', to_regprocedure('public.' || $1), 'execute') as ok",
            [a],
          )
        )[0].ok as boolean;
      for (const a of ESCREVEM_BOLHA) t.igual(await servidor(a), false, a);
      t.igual(await existe(t, POS), false, "o pós");
      // as outras do servidor já são dele (não escrevem a bolha)
      for (const [a, quem] of NOVAS)
        if (quem === "servidor" && !ESCREVEM_BOLHA.includes(a)) t.igual(await servidor(a), true, a);
      // nenhuma outra função do envio 3 escreve na tabela de mensagens
      const escrevem = await t.sql(
        `select p.oid::regprocedure::text as f from pg_catalog.pg_proc p
          where p.pronamespace = 'public'::regnamespace
            and p.oid = any ($1::regprocedure[])
            and p.prosrc ~* '(insert\\s+into|update)\\s+public\\.mensagens'
          order by 1`,
        [NOVAS.map(([a]) => `public.${a}`)],
      );
      t.igual(
        escrevem.map((x) => String(x.f).replace(/^public\./, "")),
        ESCREVEM_BOLHA.map((a) => a.replace(/ /g, "")).sort(),
        "as que escrevem a bolha",
      );
      // aplicar o envio 3 de novo não libera nada
      await t.aplicar(arq("nina_telefone_funcoes"));
      for (const a of ESCREVEM_BOLHA) t.igual(await servidor(a), false, `${a}, de novo`);
      await t.aplicar(arq("nina_telefone_regras"));
      for (const a of [...ESCREVEM_BOLHA, POS])
        t.igual(await servidor(a), true, `${a}, depois do 4`);
    });

    it("o envio 4 recusa o envio 3 com outro texto (falta_nina_telefone_funcoes) e o pós já criado com outro texto (funcao_mudou_antes_da_telefonia), sem mudar nada", async () => {
      for (const nome of [
        "nina_telefone_tabelas",
        "nina_telefone_bolha",
        "nina_telefone_funcoes",
      ] as const)
        await t.aplicar(arq(nome));
      const partida = await md5s(t, RECRIADAS);
      const [{ def }] = await t.sql(
        "select pg_get_functiondef('public.telefone_depois(uuid, boolean, uuid)'::regprocedure) as def",
      );
      await t.sql((def as string).replace("return 'gravada';", "return 'gravada' ;"));
      const e = await t.erro(t.aplicar(arq("nina_telefone_regras")), "falta_nina_telefone_funcoes");
      t.ok(
        String((e as { hint?: string }).hint).includes("telefone_depois"),
        "a dica cita a função",
      );
      t.igual(await existe(t, POS), false, "o pós não nasce");
      t.igual(await md5s(t, RECRIADAS), partida, "nada recriado");
      await t.sql(def as string);
      // o pós já criado por outra entrega, com outro texto
      await t.sql(
        `create function public.${POS.replace(/\(.*$/, "")}(p_linha uuid, p_ligacao uuid, p_id_externo text,
           p_status public.ligacao_status, p_encerrada_em timestamptz, p_duracao_s integer, p_motivo_fim text,
           p_resumo text, p_transcricao jsonb, p_custo_creditos integer, p_nao_ligar boolean,
           p_texto_depois boolean, p_conexao uuid)
         returns table (ligacao_id uuid, conversa_id uuid, oposicao text, decisao text)
         language sql security definer set search_path = '' as $f$ select null::uuid, null::uuid, null::text, 'x'::text $f$`,
      );
      const e2 = await t.erro(
        t.aplicar(arq("nina_telefone_regras")),
        "funcao_mudou_antes_da_telefonia",
      );
      t.ok(
        String((e2 as { hint?: string }).hint).includes("telefone_pos_concluir"),
        "a dica cita o pós",
      );
      t.igual(await md5s(t, RECRIADAS), partida, "nada recriado");
    });

    it("o envio 4 recusa uma recriada mudada por outra entrega (corpo ou atributos) e não muda nada", async () => {
      for (const nome of [
        "nina_telefone_tabelas",
        "nina_telefone_bolha",
        "nina_telefone_funcoes",
      ] as const)
        await t.aplicar(arq(nome));
      const partida = await md5s(t, RECRIADAS);
      const [{ def }] = await t.sql(
        "select pg_get_functiondef('public.devolver_para_nina(uuid)'::regprocedure) as def",
      );
      await t.sql(
        (def as string).replace(
          "devolvida_em = now()",
          "devolvida_em = now() + interval '0 seconds'",
        ),
      );
      const e = await t.erro(
        t.aplicar(arq("nina_telefone_regras")),
        "funcao_mudou_antes_da_telefonia",
      );
      t.ok(
        String((e as { hint?: string }).hint).includes("devolver_para_nina"),
        "a dica cita a função",
      );
      await t.sql(def as string);
      await t.sql("alter function public.devolver_para_nina(uuid) stable");
      await t.erro(t.aplicar(arq("nina_telefone_regras")), "funcao_mudou_antes_da_telefonia");
      t.igual(await md5s(t, RECRIADAS), partida, "nada recriado");
      await t.sql("alter function public.devolver_para_nina(uuid) volatile");
      await t.aplicar(arq("nina_telefone_regras"));
    });

    it("o envio 4 recusa o envio 3 com o texto certo e outro catálogo (P1-12: atributo, resultado, execute), sem mudar nada; aplicar o envio 3 de novo conserta, também depois do 4", async () => {
      for (const nome of [
        "nina_telefone_tabelas",
        "nina_telefone_bolha",
        "nina_telefone_funcoes",
      ] as const)
        await t.aplicar(arq(nome));
      const partida = await md5s(t, RECRIADAS);
      const corpos = await md5s(
        t,
        NOVAS.map(([a]) => a),
      );
      /** Aplica o envio 4, espera a deriva com a função citada, e o envio 3 de novo conserta. */
      const deriva = async (msg: string, funcao: string, trecho: string, antes?: string) => {
        const e = await t.erro(
          t.aplicar(arq("nina_telefone_regras")),
          "deriva_nina_telefone_funcoes",
        );
        const dica = String((e as { hint?: string }).hint);
        t.ok(dica.includes(funcao) && dica.includes(trecho), `${msg}: a dica (${dica})`);
        t.igual(await existe(t, POS), false, `${msg}: o pós não nasce`);
        t.igual(await md5s(t, RECRIADAS), partida, `${msg}: nada recriado`);
        if (antes) await t.sql(antes);
        await t.aplicar(arq("nina_telefone_funcoes"));
        t.igual(
          await md5s(
            t,
            NOVAS.map(([a]) => a),
          ),
          corpos,
          `${msg}: o envio 3 como era`,
        );
      };
      // os atributos: o security definer, a volatilidade, o search_path
      await t.sql(
        "alter function public.telefone_saida_conferir(uuid, uuid, text, boolean) security invoker",
      );
      await deriva("security invoker", "telefone_saida_conferir", "esperado: t v f u f 100 1000");
      await t.sql("alter function public.telefone_canonico(text) volatile");
      await deriva("volátil", "telefone_canonico", "(esperado: f i f u f 100 0");
      await t.sql("alter function public.telefone_carimbo(text) reset search_path");
      await deriva("sem search_path", "telefone_carimbo", 'search_path=""');
      // o resultado: a mesma função, com o mesmo corpo, recriada com outro tipo de volta
      const [{ def }] = await t.sql(
        "select pg_get_functiondef('public.telefone_carimbo(text)'::regprocedure) as def",
      );
      // (como o dono das funções, que é quem aplica os envios)
      await t.sql("drop function public.telefone_carimbo(text)");
      await t.sql("set role dono_app");
      try {
        await t.sql((def as string).replace(/RETURNS text/, "RETURNS character varying"));
      } finally {
        await t.sql("reset role");
      }
      // o envio 3 não troca o tipo de volta (a dica manda parar): o conserto apaga a função antes
      await deriva(
        "resultado",
        "telefone_carimbo",
        "character varying",
        "drop function public.telefone_carimbo(text)",
      );
      // quem executa: o cliente, o servidor numa interna, o servidor sem uma das dele, e uma das
      // que escrevem a bolha já do servidor antes do envio 4
      await t.sql(
        "grant execute on function public.telefone_saida_previa(uuid, text) to authenticated",
      );
      await deriva("authenticated", "telefone_saida_previa", "f t t");
      await t.sql("grant execute on function public.telefone_canonico(text) to service_role");
      await deriva("servidor numa interna", "telefone_canonico", "f f t (esperado");
      await t.sql(
        "revoke execute on function public.telefone_atender(uuid, text) from service_role",
      );
      await deriva("servidor sem a dele", "telefone_atender", "f f f (esperado");
      await t.sql(
        "grant execute on function public.telefone_depois(uuid, boolean, uuid) to service_role",
      );
      await deriva("a bolha antes do 4", "telefone_depois", "f f t (esperado");
      // consertado, o envio 4 entra
      await t.aplicar(arq("nina_telefone_regras"));
      t.igual(await existe(t, POS), true, "o pós");
      // depois do 4: a que escreve a bolha sem o servidor (a assinatura do pós não basta)
      await t.sql(
        "revoke execute on function public.telefone_saida_confirmar(uuid, uuid, text, text) from service_role",
      );
      const e = await t.erro(
        t.aplicar(arq("nina_telefone_regras")),
        "deriva_nina_telefone_funcoes",
      );
      t.ok(String((e as { hint?: string }).hint).includes("telefone_saida_confirmar"), "a dica");
      await t.aplicar(arq("nina_telefone_funcoes"));
      await t.aplicar(arq("nina_telefone_regras"));
      for (const a of [...ESCREVEM_BOLHA, POS])
        t.igual(
          (
            await t.sql(
              "select has_function_privilege('service_role', to_regprocedure('public.' || $1), 'execute') as ok",
              [a],
            )
          )[0].ok,
          true,
          `${a}, consertado`,
        );
    });

    it("o envio 4 recusa uma security definer com outro dono que o da instalação (P1-16: a troca de dono que mantém os grants), do envio 3, recriada ou nova, sem mudar nada", async () => {
      for (const nome of [
        "nina_telefone_tabelas",
        "nina_telefone_bolha",
        "nina_telefone_funcoes",
      ] as const)
        await t.aplicar(arq(nome));
      const partida = await md5s(t, RECRIADAS);
      // o dono da instalação, lido como a trava lê (o da acordar_motor)
      const [{ dono }] = await t.sql(
        "select pg_get_userbyid(p.proowner) as dono from pg_catalog.pg_proc p where p.oid = 'public.acordar_motor(boolean)'::regprocedure",
      );
      // outro papel sem nenhum acesso (numa interna, o service_role como dono passaria a executá-la)
      await t.sql(`do $r$ begin
                     if not exists (select 1 from pg_catalog.pg_roles where rolname = 'nina_outro_dono') then
                       create role nina_outro_dono nologin;
                     end if;
                   end $r$`);
      /** Troca o dono; o catálogo da P1-12 (atributos | resultado | execute) fica o mesmo. */
      const trocar = async (a: string, para: string) => {
        const antes = (await dadosFuncao(t, a))?.catalogo;
        await t.sql(`alter function public.${a} owner to ${para}`);
        t.igual((await dadosFuncao(t, a))?.catalogo, antes, `${a}: o mesmo catálogo`);
      };
      const recusa = async (msg: string, funcao: string, para: string) => {
        const e = await t.erro(t.aplicar(arq("nina_telefone_regras")), "dono_mudou_na_telefonia");
        const dica = String((e as { hint?: string }).hint);
        t.ok(
          dica.includes(`${funcao}: ${para}`) && dica.includes(`acordar_motor: ${String(dono)}`),
          `${msg}: a dica (${dica})`,
        );
      };
      const ENCERRAR =
        "ligacao_encerrar(text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer)";
      // do envio 3: o Atender (o servidor já o executava; com ele dono, continua)
      await trocar("telefone_atender(uuid, text)", "service_role");
      await recusa("do envio 3", "telefone_atender(uuid, text)", "service_role");
      t.igual(await existe(t, POS), false, "o pós não nasce");
      t.igual(await md5s(t, RECRIADAS), partida, "nada recriado");
      // a volta do dono leva o execute do servidor (o service_role era o dono); o envio 3 o devolve
      await t.sql(`alter function public.telefone_atender(uuid, text) owner to ${String(dono)}`);
      await t.aplicar(arq("nina_telefone_funcoes"));
      // uma recriada, antes do envio 4
      await trocar(ENCERRAR, "service_role");
      await recusa("recriada", ENCERRAR, "service_role");
      t.igual(await existe(t, POS), false, "o pós não nasce");
      t.igual(await md5s(t, RECRIADAS), partida, "nada recriado");
      await t.sql(`alter function public.${ENCERRAR} owner to ${String(dono)}`);
      await t.aplicar(arq("nina_telefone_regras"));
      // as novas, na reaplicação: o pós e a interna do encerrar
      for (const a of NOVAS_4) {
        const h = (await dadosFuncao(t, a))?.h;
        await trocar(a, "nina_outro_dono");
        await recusa(`${a} de novo`, a, "nina_outro_dono");
        t.igual((await dadosFuncao(t, a))?.h, h, `${a}: o mesmo texto`);
        await t.sql(`alter function public.${a} owner to ${String(dono)}`);
      }
      await t.aplicar(arq("nina_telefone_regras"));
      for (const a of [ENCERRAR, POS])
        t.igual(
          (
            await t.sql(
              "select has_function_privilege('service_role', to_regprocedure('public.' || $1), 'execute') as ok",
              [a],
            )
          )[0].ok,
          true,
          `${a}: do servidor de novo`,
        );
    });

    it("P1-18: o envio 4 recusa uma invoker interna do envio 3 com outro dono (a telefone_carimbo e a telefone_canonico: o dono da instalação perde o execute, com os mesmos grants medidos), sem mudar nada; os SELECTs dos cabeçalhos mostram o mesmo", async () => {
      for (const nome of [
        "nina_telefone_tabelas",
        "nina_telefone_bolha",
        "nina_telefone_funcoes",
      ] as const)
        await t.aplicar(arq(nome));
      const partida = await md5s(t, RECRIADAS);
      const [{ dono }] = await t.sql(
        "select pg_get_userbyid(p.proowner) as dono from pg_catalog.pg_proc p where p.oid = 'public.acordar_motor(boolean)'::regprocedure",
      );
      await t.sql(`do $r$ begin
                     if not exists (select 1 from pg_catalog.pg_roles where rolname = 'nina_outro_dono') then
                       create role nina_outro_dono nologin;
                     end if;
                   end $r$`);
      // os SELECTs antes do envio 4: o 3 todo 'envio'; o 4, as recriadas 'partida' e as novas 'ausente'
      const todas3 = Object.fromEntries(NOVAS.map(([a]) => [a, "envio"]));
      t.igual(await conferencia(t, "nina_telefone_funcoes"), todas3, "o SELECT do envio 3");
      t.igual(
        await conferencia(t, "nina_telefone_regras"),
        Object.fromEntries([
          ...RECRIADAS.map((a) => [a, "partida"]),
          ...NOVAS_4.map((a) => [a, "ausente"]),
        ]),
        "o SELECT do envio 4, antes",
      );
      const executa = async (a: string) =>
        (
          await t.sql(
            `select has_function_privilege($2, to_regprocedure('public.' || $1), 'execute') as ok`,
            [a, String(dono)],
          )
        )[0].ok as boolean;
      for (const a of ["telefone_carimbo(text)", "telefone_canonico(text)"]) {
        const antes = await dadosFuncao(t, a);
        t.igual(antes?.atributos?.toString().startsWith("f "), true, `${a}: invoker`);
        await t.sql(`alter function public.${a} owner to nina_outro_dono`);
        t.igual((await dadosFuncao(t, a))?.catalogo, antes?.catalogo, `${a}: o mesmo catálogo`);
        t.igual(await executa(a), false, `${a}: o dono da instalação perde o execute`);
        const e = await t.erro(t.aplicar(arq("nina_telefone_regras")), "dono_mudou_na_telefonia");
        const dica = String((e as { hint?: string }).hint);
        t.ok(
          dica.includes(`${a}: nina_outro_dono`) && dica.includes(`acordar_motor: ${String(dono)}`),
          `${a}: a dica (${dica})`,
        );
        t.igual(await existe(t, POS), false, `${a}: o pós não nasce`);
        t.igual(await md5s(t, RECRIADAS), partida, `${a}: nada recriado`);
        t.igual(
          await conferencia(t, "nina_telefone_funcoes"),
          { ...todas3, [a]: "dono" },
          `${a}: o SELECT do envio 3`,
        );
        // a volta do dono leva o execute do papel novo de volta; o envio 3 confere os grants
        await t.sql(`alter function public.${a} owner to ${String(dono)}`);
        await t.aplicar(arq("nina_telefone_funcoes"));
        t.igual(await executa(a), true, `${a}: o execute de volta`);
      }
      await t.aplicar(arq("nina_telefone_regras"));
      t.igual(await conferencia(t, "nina_telefone_funcoes"), todas3, "o SELECT do envio 3, depois");
      const todas4 = Object.fromEntries([...RECRIADAS, ...NOVAS_4].map((a) => [a, "envio"]));
      t.igual(await conferencia(t, "nina_telefone_regras"), todas4, "o SELECT do envio 4, depois");
      // depois do 4: o dono trocado de uma do envio 4 aparece no SELECT dele
      await t.sql(`alter function public.${ENCERRAR_UUID} owner to nina_outro_dono`);
      t.igual(
        await conferencia(t, "nina_telefone_regras"),
        { ...todas4, [ENCERRAR_UUID]: "deriva" },
        "o SELECT do envio 4 com o dono trocado",
      );
      await t.sql(`alter function public.${ENCERRAR_UUID} owner to ${String(dono)}`);
    });

    it("o envio 4 recusa o dono da instalação sem o execute de uma função da lista (o dono tirou o próprio execute da telefone_carimbo), sem mudar nada; o envio 3 de novo também para, na trava dele (P1-21); os SELECTs dos cabeçalhos mostram o mesmo", async () => {
      for (const nome of [
        "nina_telefone_tabelas",
        "nina_telefone_bolha",
        "nina_telefone_funcoes",
      ] as const)
        await t.aplicar(arq(nome));
      const partida = await md5s(t, RECRIADAS);
      const [{ dono }] = await t.sql(
        "select pg_get_userbyid(p.proowner) as dono from pg_catalog.pg_proc p where p.oid = 'public.acordar_motor(boolean)'::regprocedure",
      );
      const CARIMBO = "telefone_carimbo(text)";
      const executa = async (a: string) =>
        (
          await t.sql(
            `select has_function_privilege($2, to_regprocedure('public.' || $1), 'execute') as ok`,
            [a, String(dono)],
          )
        )[0].ok as boolean;
      /** Como o dono, que é quem aplica os envios. */
      const comoDono = (sql: string) => t.db.exec(`set role ${String(dono)}; ${sql}; reset role`);
      const todas3 = Object.fromEntries(NOVAS.map(([a]) => [a, "envio"]));
      const antes = await dadosFuncao(t, CARIMBO);
      await comoDono(`revoke execute on function public.${CARIMBO} from ${String(dono)}`);
      t.igual(await executa(CARIMBO), false, "o dono sem o execute");
      t.igual((await dadosFuncao(t, CARIMBO))?.catalogo, antes?.catalogo, "o mesmo catálogo");
      t.igual(
        await conferencia(t, "nina_telefone_funcoes"),
        { ...todas3, [CARIMBO]: "dono" },
        "o SELECT do envio 3",
      );
      const recusa = async (msg: string) => {
        const e = await t.erro(t.aplicar(arq("nina_telefone_regras")), "dono_mudou_na_telefonia");
        const dica = String((e as { hint?: string }).hint);
        t.ok(dica.includes(`${CARIMBO}: ${String(dono)} sem execute`), `${msg}: a dica (${dica})`);
        t.igual(await existe(t, POS), false, `${msg}: o pós não nasce`);
        t.igual(await md5s(t, RECRIADAS), partida, `${msg}: nada recriado`);
      };
      await recusa("sem o execute");
      // o envio 3 de novo também para, na trava dele, antes de recriar (P1-21; sem ela, o Postgres
      // pararia com 42501 ao validar o corpo), e nada muda; o execute não volta
      const corpos = await md5s(
        t,
        NOVAS.map(([a]) => a),
      );
      const e3 = await t.erro(t.aplicar(arq("nina_telefone_funcoes")), "dono_mudou_na_telefonia");
      const dica3 = String((e3 as { hint?: string }).hint);
      t.ok(
        dica3.includes(`${CARIMBO}: ${String(dono)} sem execute`) &&
          dica3.includes(`acordar_motor: ${String(dono)}`),
        `o envio 3: a dica (${dica3})`,
      );
      t.igual(
        await md5s(
          t,
          NOVAS.map(([a]) => a),
        ),
        corpos,
        "o envio 3 como era",
      );
      t.igual(await executa(CARIMBO), false, "o envio 3 não devolve");
      await recusa("depois do envio 3 de novo");
      // devolvido o execute, o envio 4 entra
      await comoDono(`grant execute on function public.${CARIMBO} to ${String(dono)}`);
      await t.aplicar(arq("nina_telefone_regras"));
      t.igual(await existe(t, POS), true, "o pós");
      const todas4 = Object.fromEntries([...RECRIADAS, ...NOVAS_4].map((a) => [a, "envio"]));
      t.igual(await conferencia(t, "nina_telefone_regras"), todas4, "o SELECT do envio 4");
      // depois do 4: o dono sem o execute de uma do envio 4 aparece no SELECT dele
      await comoDono(`revoke execute on function public.${ENCERRAR_UUID} from ${String(dono)}`);
      t.igual(
        await conferencia(t, "nina_telefone_regras"),
        { ...todas4, [ENCERRAR_UUID]: "deriva" },
        "o SELECT do envio 4 sem o execute",
      );
      await comoDono(`grant execute on function public.${ENCERRAR_UUID} to ${String(dono)}`);
    });

    it("P1-21: o envio 3 de novo recusa uma função dele com o texto certo e outro dono (o Atender do servidor), na trava, antes de qualquer DDL; no envio 4, o dono vem antes da deriva do catálogo", async () => {
      for (const nome of [
        "nina_telefone_tabelas",
        "nina_telefone_bolha",
        "nina_telefone_funcoes",
      ] as const)
        await t.aplicar(arq(nome));
      const [{ dono }] = await t.sql(
        "select pg_get_userbyid(p.proowner) as dono from pg_catalog.pg_proc p where p.oid = 'public.acordar_motor(boolean)'::regprocedure",
      );
      await t.sql(`do $r$ begin
                     if not exists (select 1 from pg_catalog.pg_roles where rolname = 'nina_outro_dono') then
                       create role nina_outro_dono nologin;
                     end if;
                   end $r$`);
      // o aplicador consegue recriar uma função do outro papel (como o superusuário, ou um membro
      // dele): sem a trava, o create or replace do envio 3 passaria e manteria o dono errado
      await t.sql(`grant nina_outro_dono to ${String(dono)}`);
      const ATENDER = "telefone_atender(uuid, text)";
      const PREVIA = "telefone_saida_previa(uuid, text)";
      const donoDe = async (a: string) =>
        (
          await t.sql(
            "select pg_get_userbyid(p.proowner) as d from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.' || $1)",
            [a],
          )
        )[0].d as string;
      const antes = await dadosFuncao(t, ATENDER);
      await t.sql(`alter function public.${ATENDER} owner to nina_outro_dono`);
      t.igual(
        (await dadosFuncao(t, ATENDER))?.catalogo,
        antes?.catalogo,
        "o mesmo catálogo: o servidor continua executando",
      );
      const todas3 = Object.fromEntries(NOVAS.map(([a]) => [a, "envio"]));
      t.igual(
        await conferencia(t, "nina_telefone_funcoes"),
        { ...todas3, [ATENDER]: "dono" },
        "o SELECT do envio 3",
      );
      const corpos = await md5s(
        t,
        NOVAS.map(([a]) => a),
      );
      const recusa3 = async (msg: string, envio: Promise<void>) => {
        const e = await t.erro(envio, "dono_mudou_na_telefonia");
        const dica = String((e as { hint?: string }).hint);
        t.ok(
          dica.includes(`${ATENDER}: nina_outro_dono`) &&
            dica.includes(`acordar_motor: ${String(dono)}`) &&
            dica.includes("Nada foi aplicado"),
          `${msg}: a dica (${dica})`,
        );
        t.igual(await donoDe(ATENDER), "nina_outro_dono", `${msg}: o dono como estava`);
        t.igual(
          await md5s(
            t,
            NOVAS.map(([a]) => a),
          ),
          corpos,
          `${msg}: nada recriado`,
        );
      };
      // o envio 3 inteiro, pelo dono: sem a trava, terminaria com sucesso, com o dono errado
      await recusa3("o envio 3", t.aplicar(arq("nina_telefone_funcoes")));
      // só as travas (o texto antes do primeiro create): a recusa vem delas, antes de qualquer DDL
      const texto = await readFile(arq("nina_telefone_funcoes"), "utf8");
      const travas = texto.slice(0, texto.indexOf("\ncreate or replace function "));
      t.igual((travas.match(/^do \$\$$/gm) ?? []).length, 2, "as duas travas, e só elas");
      await recusa3("só as travas", aplicarTextoComo(t, String(dono), travas));
      // o envio 4 com o dono trocado e uma deriva do catálogo (o servidor sem a prévia): o dono
      // prevalece (reaplicar o envio 3 não conserta, porque ele também para pelo dono)
      await t.sql(`revoke execute on function public.${PREVIA} from service_role`);
      const partida = await md5s(t, RECRIADAS);
      const e4 = await t.erro(t.aplicar(arq("nina_telefone_regras")), "dono_mudou_na_telefonia");
      t.ok(
        String((e4 as { hint?: string }).hint).includes(`${ATENDER}: nina_outro_dono`),
        "o envio 4: a dica do dono",
      );
      t.igual(await existe(t, POS), false, "o pós não nasce");
      t.igual(await md5s(t, RECRIADAS), partida, "nada recriado");
      // o dono de volta: sobra a deriva, que o envio 3 de novo conserta
      await t.sql(`alter function public.${ATENDER} owner to ${String(dono)}`);
      const e5 = await t.erro(
        t.aplicar(arq("nina_telefone_regras")),
        "deriva_nina_telefone_funcoes",
      );
      t.ok(String((e5 as { hint?: string }).hint).includes(PREVIA), "a deriva, depois do dono");
      await t.aplicar(arq("nina_telefone_funcoes"));
      t.igual(
        await conferencia(t, "nina_telefone_funcoes"),
        todas3,
        "o SELECT do envio 3, consertado",
      );
      await t.aplicar(arq("nina_telefone_regras"));
      t.igual(await existe(t, POS), true, "o pós");
    });

    it("P1-22: o padrão do p_atualizada_em trocado (o mesmo texto, os mesmos tipos, o mesmo resultado, o mesmo dono e os mesmos grants) sai como deriva no SELECT do envio 3; o envio 4 recusa e o envio 3 de novo conserta", async () => {
      for (const nome of [
        "nina_telefone_tabelas",
        "nina_telefone_bolha",
        "nina_telefone_funcoes",
      ] as const)
        await t.aplicar(arq(nome));
      const [{ dono }] = await t.sql(
        "select pg_get_userbyid(p.proowner) as dono from pg_catalog.pg_proc p where p.oid = 'public.acordar_motor(boolean)'::regprocedure",
      );
      const DESATIVAR = "telefone_linha_desativar(uuid, text)";
      const argumentos = async () =>
        (
          await t.sql("select pg_get_function_arguments(to_regprocedure('public.' || $1)) as a", [
            DESATIVAR,
          ])
        )[0].a as string;
      t.igual(await argumentos(), "p_linha uuid, p_atualizada_em text DEFAULT NULL::text");
      const antes = await dadosFuncao(t, DESATIVAR);
      // o dono recria a função com o mesmo corpo e só o padrão trocado
      const texto = await readFile(arq("nina_telefone_funcoes"), "utf8");
      const ini = texto.indexOf("create or replace function public.telefone_linha_desativar(");
      const fim = texto.indexOf("$$;", texto.indexOf("as $$", ini)) + 3;
      const recriar = texto
        .slice(ini, fim)
        .replace("p_atualizada_em text default null", "p_atualizada_em text default 'x'");
      t.ok(recriar.includes("default 'x'"), "o padrão trocado");
      await aplicarTextoComo(t, String(dono), recriar);
      t.igual(await argumentos(), "p_linha uuid, p_atualizada_em text DEFAULT 'x'::text");
      t.igual(await dadosFuncao(t, DESATIVAR), antes, "o texto, o catálogo e os grants iguais");
      const todas3 = Object.fromEntries(NOVAS.map(([a]) => [a, "envio"]));
      t.igual(
        await conferencia(t, "nina_telefone_funcoes"),
        { ...todas3, [DESATIVAR]: "deriva" },
        "o SELECT do envio 3",
      );
      const partida = await md5s(t, RECRIADAS);
      const e = await t.erro(
        t.aplicar(arq("nina_telefone_regras")),
        "deriva_nina_telefone_funcoes",
      );
      const dica = String((e as { hint?: string }).hint);
      t.ok(
        dica.includes(`${DESATIVAR}:`) &&
          dica.includes("DEFAULT 'x'::text") &&
          dica.includes("(esperado: p_linha uuid, p_atualizada_em text DEFAULT NULL::text)"),
        `a dica (${dica})`,
      );
      t.igual(await existe(t, POS), false, "o pós não nasce");
      t.igual(await md5s(t, RECRIADAS), partida, "nada recriado");
      // o envio 3 de novo devolve o padrão nulo
      await t.aplicar(arq("nina_telefone_funcoes"));
      t.igual(await argumentos(), "p_linha uuid, p_atualizada_em text DEFAULT NULL::text");
      t.igual(
        await conferencia(t, "nina_telefone_funcoes"),
        todas3,
        "o SELECT do envio 3, consertado",
      );
      await t.aplicar(arq("nina_telefone_regras"));
      t.igual(await existe(t, POS), true, "o pós");
    });
  },
);

describe.skipIf(!TEM)("banco: telefonia (estrutura e permissões)", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("os tipos novos e as colunas novas, com os padrões do WhatsApp", async () => {
    const [r] = await t.sql(
      `select (select string_agg(enumlabel, ',' order by enumsortorder) from pg_catalog.pg_enum
                where enumtypid = 'public.linha_provedor'::regtype) as provedor,
              (select string_agg(enumlabel, ',' order by enumsortorder) from pg_catalog.pg_enum
                where enumtypid = 'public.ligacao_canal'::regtype) as canal`,
    );
    t.igual([r.provedor, r.canal], ["twilio,sip", "whatsapp,telefone"]);
    const cols = await t.sql(
      `select table_name || '.' || column_name as c, data_type as tipo, is_nullable as nulo, column_default as padrao
         from information_schema.columns
        where table_schema = 'public'
          and ((table_name = 'ligacoes' and column_name in ('canal', 'linha_id', 'numero_externo', 'id_chamada',
                                                              'texto_depois', 'texto_conexao_id', 'texto_numero',
                                                              'marco_fim_em'))
               or (table_name = 'ligacao_agentes' and column_name like 'linha\\_%')
               or (table_name = 'rodadas' and column_name like 'telefone\\_%')
               or (table_name = 'mensagens' and column_name = 'conexao_id'))
        order by 1`,
    );
    t.igual(
      cols.map((x) => [x.c, x.tipo, x.nulo, x.padrao]),
      [
        ["ligacao_agentes.linha_erro_sincronia", "text", "YES", null],
        ["ligacao_agentes.linha_id_externo", "text", "YES", null],
        ["ligacao_agentes.linha_sincronizado_em", "timestamp with time zone", "YES", null],
        ["ligacao_agentes.linha_versao_config", "integer", "NO", "0"],
        ["ligacoes.canal", "USER-DEFINED", "NO", "'whatsapp'::ligacao_canal"],
        ["ligacoes.id_chamada", "text", "YES", null],
        ["ligacoes.linha_id", "uuid", "YES", null],
        ["ligacoes.marco_fim_em", "timestamp with time zone", "YES", null],
        ["ligacoes.numero_externo", "text", "YES", null],
        ["ligacoes.texto_conexao_id", "uuid", "YES", null],
        ["ligacoes.texto_depois", "boolean", "YES", null],
        ["ligacoes.texto_numero", "text", "YES", null],
        ["mensagens.conexao_id", "uuid", "YES", null],
        ["rodadas.telefone_conexao_id", "uuid", "YES", null],
        ["rodadas.telefone_numero", "text", "YES", null],
      ],
    );
  });

  it("linhas_telefone: uma por instalação e os checks (número, provedor do preset, horário, segredos)", async () => {
    const c = await cenario(t);
    await t.erro(
      t.sql(
        "insert into public.linhas_telefone (provedor, numero, situacao, nome_empresa) values ('sip', '554830000009', 'ativando', 'Outra')",
      ),
      "linhas_telefone_uma",
    );
    const ruim = async (set: string, codigo: string) =>
      t.erro(t.sql(`update public.linhas_telefone set ${set} where id = $1`, [c.linha]), codigo);
    await ruim("numero = '+554830000000'", "linhas_telefone_numero");
    await ruim("preset = 'zadarma'", "linhas_telefone_preset");
    await ruim("situacao = 'ligada'", "linhas_telefone_situacao");
    await ruim("semana_inicio = 7", "linhas_telefone_semana");
    await ruim("semana_fim = 22", "linhas_telefone_semana");
    await ruim("sabado_inicio = null", "linhas_telefone_sabado");
    await ruim("teto_diario = 501", "linhas_telefone_teto");
    await ruim("tentativas_por_contato = 6", "linhas_telefone_tentativas");
    await ruim("id_externo = 'num_1'", "linhas_telefone_id_externo");
    await ruim("nome_empresa = '  '", "linhas_telefone_empresa");
    await ruim(`segredos = '{"token": "texto puro"}'`, "segredo_fora_do_formato");
    await t.sql(
      "update public.linhas_telefone set provedor = 'sip', preset = 'zadarma', sabado_inicio = null, sabado_fim = null where id = $1",
      [c.linha],
    );
    await t.sql(
      `update public.linhas_telefone set segredos = '{"tokenWebhook": "v1:QUJD:REVG"}' where id = $1`,
      [c.linha],
    );
  });

  it("ligacoes: o telefone nunca aponta para conexão, e as colunas do telefone ficam nulas no WhatsApp", async () => {
    const c = await cenario(t);
    const w = await leadEscreve(t, c.cx, "5548988446890");
    const ins = (cols: string, vals: string) =>
      t.sql(
        `insert into public.ligacoes (conversa_id, direcao, id_externo, iniciada_em, ${cols})
         values ($1, 'entrada', 'conv_${Math.random().toString(36).slice(2)}', now(), ${vals})`,
        [w.conversa],
      );
    await t.erro(ins("canal, conexao_id", `'telefone', '${c.cx}'`), "ligacoes_canal_conexao");
    await t.erro(
      ins("canal, conexao_id, linha_id", `'whatsapp', '${c.cx}', '${c.linha}'`),
      "ligacoes_canal_telefone",
    );
    await t.erro(
      ins("canal, numero_externo", `'whatsapp', '5548988446890'`),
      "ligacoes_canal_telefone",
    );
    await t.erro(ins("canal, id_chamada", `'whatsapp', 'CA1'`), "ligacoes_canal_telefone");
    await t.erro(ins("canal, marco_fim_em", `'whatsapp', now()`), "ligacoes_canal_telefone");
    await t.erro(ins("canal, texto_depois", `'whatsapp', false`), "ligacoes_texto_depois_canal");
    await t.erro(
      ins("canal, texto_depois, texto_conexao_id", `'telefone', false, '${c.cx}'`),
      "ligacoes_texto_autorizado",
    );
    await t.erro(
      ins("canal, texto_numero", `'telefone', '5548988446890'`),
      "ligacoes_texto_autorizado",
    );
    await t.erro(
      ins("canal, texto_depois, texto_numero", `'telefone', true, '554833334444'`),
      "ligacoes_texto_numero",
    );
    // o número da ligação (Y2): o canônico do Brasil, ou o de fora do Brasil com o "+" (só para
    // mostrar); nunca o do Brasil com o "+", o celular antigo de 12 dígitos, os dígitos sem o país
    for (const n of [
      "+5548988446890",
      "554888446890",
      "5548888446890",
      "14155550100",
      "49911123456",
      "+0911123456",
      "+4991112",
      "",
    ])
      await t.erro(ins("canal, numero_externo", `'telefone', '${n}'`), "ligacoes_numero_externo");
    for (const n of [
      "5548988446890",
      "554833334444",
      "5549911123456",
      "+49911123456",
      "+14155550100",
    ])
      await ins("canal, numero_externo", `'telefone', '${n}'`);
    await t.erro(ins("canal, id_chamada", `'telefone', '   '`), "ligacoes_id_chamada");
    // com true, a conexão pode ficar nula depois (apagada)
    await ins("canal, texto_depois, texto_numero", `'telefone', true, '5548988446890'`);
  });

  it("mensagens: só a entrada do tipo 'ligacao' fica sem conexão, e a bolha sem conexão não repete o id", async () => {
    const c = await cenario(t);
    const w = await leadEscreve(t, c.cx, "5548988446890");
    await t.erro(
      t.sql(
        `insert into public.mensagens (conversa_id, direcao, origem, tipo, texto, status)
         values ($1, 'entrada', 'lead', 'texto', 'oi', 'recebida')`,
        [w.conversa],
      ),
      "mensagens_sem_conexao_so_ligacao",
    );
    // a saída sem conexão continua ganhando a conexão ativa (o gatilho mensagens_antes_inserir)
    const [m] = await t.sql(
      `insert into public.mensagens (conversa_id, direcao, origem, tipo, texto, status)
       values ($1, 'saida', 'humano_celular', 'texto', 'oi', 'enviada') returning conexao_id`,
      [w.conversa],
    );
    t.igual(m.conexao_id, c.cx);
    const bolha = () =>
      t.sql(
        `insert into public.mensagens (conversa_id, direcao, origem, tipo, texto, status, id_externo)
         values ($1, 'entrada', 'lead', 'ligacao', 'x', 'recebida', 'ligacao:conv_repetida') returning conexao_id`,
        [w.conversa],
      );
    t.igual((await bolha())[0].conexao_id, null, "a bolha do telefone fica sem conexão");
    await t.erro(bolha(), "mensagens_id_externo_sem_conexao");
  });

  it("o membro lê a linha sem os segredos e as oposições; ninguém de fora lê; só o servidor grava a linha; as oposições, nem o servidor", async () => {
    const c = await cenario(t);
    await t.sql(
      `update public.linhas_telefone set segredos = '{"tokenWebhook": "v1:QUJD:REVG"}' where id = $1`,
      [c.linha],
    );
    await t.sql(
      "insert into public.telefone_oposicoes (numero, origem) values ('5548988446890', 'equipe')",
    );
    const uSem = await t.criarUsuario("sem-convite@tel.teste", "Sem convite");
    for (const uid of [c.uAdmin, c.uAtend]) {
      const l = await t.como("authenticated", uid, (q) =>
        q("select id, numero, parametros from public.linhas_telefone"),
      );
      t.igual(l.length, 1, "o membro lê a linha");
      await t.erro(
        t.como("authenticated", uid, (q) => q("select segredos from public.linhas_telefone")),
        "permission denied",
      );
      const o = await t.como("authenticated", uid, (q) =>
        q("select numero from public.telefone_oposicoes"),
      );
      t.igual(o.length, 1, "o membro lê as oposições");
      await t.erro(
        t.como("authenticated", uid, (q) =>
          q("update public.linhas_telefone set nome_empresa = 'X' where id = $1", [c.linha]),
        ),
        "permission denied",
      );
      await t.erro(
        t.como("authenticated", uid, (q) =>
          q(
            "insert into public.telefone_oposicoes (numero, origem) values ('5548911112222', 'equipe')",
          ),
        ),
        "permission denied",
      );
    }
    t.igual(
      (await t.como("authenticated", uSem, (q) => q("select id from public.linhas_telefone")))
        .length,
      0,
      "quem não é membro não vê a linha",
    );
    t.igual(
      (
        await t.como("authenticated", uSem, (q) =>
          q("select numero from public.telefone_oposicoes"),
        )
      ).length,
      0,
      "nem as oposições",
    );
    for (const sql of [
      "select id from public.linhas_telefone",
      "select numero from public.telefone_oposicoes",
    ])
      await t.erro(
        t.como("anon", null, (q) => q(sql)),
        "permission denied",
      );
    // o servidor: a linha toda, as oposições só para ler
    const [s] = await t.como("service_role", null, (q) =>
      q("select segredos from public.linhas_telefone"),
    );
    t.igual(s.segredos, { tokenWebhook: "v1:QUJD:REVG" });
    await t.como("service_role", null, (q) =>
      q("update public.linhas_telefone set nome_empresa = 'Empresa' where id = $1", [c.linha]),
    );
    t.igual(
      (await t.como("service_role", null, (q) => q("select numero from public.telefone_oposicoes")))
        .length,
      1,
    );
    for (const sql of [
      "insert into public.telefone_oposicoes (numero, origem) values ('5548911112222', 'equipe')",
      "update public.telefone_oposicoes set situacao = 'liberada', liberado_em = now()",
      "delete from public.telefone_oposicoes",
    ])
      await t.erro(
        t.como("service_role", null, (q) => q(sql)),
        "permission denied",
      );
  });

  it("o número e a transcrição da ligação por telefone: só o membro ativo lê; anon não tem a tabela; a conta sem convite e o membro desativado veem 0", async () => {
    const c = await cenario(t);
    await leadEscreve(t, c.cx, "5548988446890");
    const e = await entrada(t, c, "5548988446890");
    await encerrar(t, e.ext);
    await t.sql(
      `update public.ligacoes set transcricao = '[{"papel": "lead", "texto": "Meu endereço é a rua A"}]'::jsonb
        where id = $1`,
      [e.ligacao_id],
    );
    const SQL_LE =
      "select numero_externo, transcricao from public.ligacoes where canal = 'telefone'";
    await t.erro(
      t.como("anon", null, (q) => q(SQL_LE)),
      "permission denied",
    );
    const uSem = await t.criarUsuario("sem-convite-rls@tel.teste", "Sem convite");
    t.igual((await t.como("authenticated", uSem, (q) => q(SQL_LE))).length, 0, "sem convite");
    const [l] = await t.como("authenticated", c.uAtend, (q) => q(SQL_LE));
    t.igual(l?.numero_externo, "5548988446890", "o membro ativo lê o número");
    t.igual((l?.transcricao as unknown[]).length, 1, "e a transcrição");
    await t.sql("update public.membros set ativo = false where id = $1", [c.mAtend]);
    t.igual((await t.como("authenticated", c.uAtend, (q) => q(SQL_LE))).length, 0, "desativado");
    t.igual((await t.como("authenticated", c.uAdmin, (q) => q(SQL_LE))).length, 1, "o admin ativo");
  });

  it("telefone_oposicoes: o número na forma canônica e a liberação com a hora", async () => {
    for (const n of [
      "554888446890",
      "+5548988446890",
      "14155550100",
      "5548088446890",
      "49911123456",
    ])
      await t.erro(
        t.sql("insert into public.telefone_oposicoes (numero, origem) values ($1, 'equipe')", [n]),
        "telefone_oposicoes_numero",
      );
    await t.erro(
      t.sql(
        "insert into public.telefone_oposicoes (numero, origem) values ('5548988446890', 'robo')",
      ),
      "telefone_oposicoes_origem",
    );
    await t.erro(
      t.sql(
        "insert into public.telefone_oposicoes (numero, origem, situacao) values ('5548988446890', 'equipe', 'liberada')",
      ),
      "telefone_oposicoes_liberada",
    );
    await t.sql(
      "insert into public.telefone_oposicoes (numero, origem) values ('554833334444', 'equipe')",
    );
  });

  it("ligacao_agentes: o id do gêmeo do telefone é único e não vazio", async () => {
    await t.sql(
      "insert into public.ligacao_agentes (nome, linha_id_externo) values ('A', 'agent_x')",
    );
    await t.erro(
      t.sql("insert into public.ligacao_agentes (nome, linha_id_externo) values ('B', 'agent_x')"),
      "ligacao_agentes_linha_id_externo_key",
    );
    await t.erro(
      t.sql("insert into public.ligacao_agentes (nome, linha_id_externo) values ('C', '')"),
      "ligacao_agentes_linha_id_externo",
    );
  });

  it("rodadas: o número preso no formato canônico do Brasil, a conexão só com o número, e a conexão apagada fica nula com o número (W9 e Y2)", async () => {
    await t.criarUsuario("admin@rodadas.teste", "Admin");
    const [{ id: cx }] = await t.sql(
      `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
       values ('zapi', 'Presa', 'inst-presa', false, 'desconectada') returning id`,
    );
    const [{ id: contato }] = await t.sql(
      "insert into public.contatos (nome) values ('Rodada') returning id",
    );
    const [{ id: conv }] = await t.sql(
      "insert into public.conversas (contato_id, conexao_id) values ($1, $2) returning id",
      [contato, cx],
    );
    const rodada = async (conexao: string | null, numero: string | null) =>
      t.sql(
        `insert into public.rodadas (conversa_id, status, telefone_conexao_id, telefone_numero)
         values ($1, 'concluida', $2, $3) returning id`,
        [conv, conexao, numero],
      );
    // só o canônico do Brasil (Y2): nem o de fora (com ou sem o "+"), nem o celular antigo de 12
    // dígitos, nem o de 13 sem o 9
    for (const n of [
      "+5548988446890",
      "048988446890",
      "1234567",
      "1234567890123456",
      "",
      "14155550100",
      "+14155550100",
      "49911123456",
      "554888446890",
      "5548888446890",
    ]) {
      await t.erro(rodada(cx, n), "rodadas_telefone_numero");
    }
    await t.erro(rodada(cx, null), "rodadas_telefone_destino");
    await rodada(null, null);
    await rodada(null, "554833334444");
    const [{ id }] = await rodada(cx, "5548988446890");
    await t.sql("delete from public.conexoes where id = $1", [cx]);
    const [r] = await t.sql(
      "select telefone_conexao_id, telefone_numero from public.rodadas where id = $1",
      [id],
    );
    t.igual([r.telefone_conexao_id, r.telefone_numero], [null, "5548988446890"]);
  });

  it("os índices novos, nenhuma tabela no tempo real e a preparar_copia() como estava", async () => {
    const idx = await t.sql(
      `select indexname from pg_catalog.pg_indexes
        where schemaname = 'public'
          and indexname in ('linhas_telefone_uma', 'ligacoes_telefone_saida', 'ligacoes_telefone_numero',
                            'ligacoes_linha', 'ligacoes_texto_conexao', 'telefone_oposicoes_ligacao',
                            'contato_identificadores_chave_telefone', 'mensagens_id_externo_sem_conexao',
                            'ligacoes_telefone_agente', 'rodadas_telefone_conexao')
        order by 1`,
    );
    t.igual(idx.length, 10, JSON.stringify(idx));
    // Y5: sem decisão pendente, sem o índice das concluídas sem decisão (era da W4)
    t.igual(
      await t.sql(
        "select indexname from pg_catalog.pg_indexes where indexname = 'ligacoes_telefone_sem_decisao'",
      ),
      [],
    );
    const [rt] = await t.sql(
      `select count(*)::int as n from pg_catalog.pg_publication_tables
        where pubname = 'supabase_realtime' and tablename in ('linhas_telefone', 'telefone_oposicoes')`,
    );
    t.igual(rt.n, 0);
    const antes = usarBancoAvulso(baseAntes);
    const historico = usarBancoAvulso(baseHistorica);
    try {
      t.igual(
        (await dadosFuncao(historico, "preparar_copia()"))?.h,
        (await dadosFuncao(antes, "preparar_copia()"))?.h,
        "a preparar_copia() não muda",
      );
    } finally {
      await historico.fechar();
      await antes.fechar();
    }
  });

  it("as funções novas: só o servidor executa as do servidor; as internas, ninguém; security definer com search_path vazio; o dono é o da instalação (P1-16)", async () => {
    const erros: string[] = [];
    for (const [a, quem, definer] of TODAS_NOVAS) {
      const [p] = await t.sql(
        `select p.prosecdef as definer, array_to_string(p.proconfig, ',') as cfg,
                has_function_privilege('service_role', p.oid, 'execute') as servico,
                has_function_privilege('authenticated', p.oid, 'execute') as membro,
                has_function_privilege('anon', p.oid, 'execute') as anonimo,
                p.proowner = (select r.proowner from pg_catalog.pg_proc r
                               where r.oid = 'public.acordar_motor(boolean)'::regprocedure) as dono
           from pg_catalog.pg_proc p where p.oid = to_regprocedure('public.' || $1)`,
        [a],
      );
      const esperado = [definer, 'search_path=""', quem === "servidor", false, false, true];
      const veio = [p?.definer, p?.cfg, p?.servico, p?.membro, p?.anonimo, p?.dono];
      if (JSON.stringify(veio) !== JSON.stringify(esperado))
        erros.push(`${a}: veio ${JSON.stringify(veio)}, esperava ${JSON.stringify(esperado)}`);
    }
    if (erros.length) throw new Error(erros.join("\n"));
  });

  it("nenhuma outra função de public muda (as do WhatsApp, a pegar_rodadas, a ligacao_agente_atender...)", async () => {
    const antes = usarBancoAvulso(baseAntes);
    const historico = usarBancoAvulso(baseHistorica);
    const LISTA = `select p.oid::regprocedure::text as f, md5(p.prosrc) as h
                     from pg_catalog.pg_proc p
                    where p.pronamespace = 'public'::regnamespace
                      and p.oid <> all (select to_regprocedure('public.' || x) from unnest($1::text[]) x
                                         where to_regprocedure('public.' || x) is not null)
                    order by 1`;
    try {
      // e as três do envio 5 (nina_telefone_adaptador, telefone-adaptador-sql.test.ts), a do
      // envio 6 (nina_telefone_pode_discar_2, telefone-pode-discar-2-sql.test.ts) e as do envio da
      // ficha do WhatsApp sem o 9 (ficha-whatsapp-sem-9.test.ts, que confere as recriadas)
      const fora = [
        ...TODAS_NOVAS.map(([a]) => a),
        ...RECRIADAS,
        "telefone_garantir_atende(uuid)",
        "telefone_gravar_gemeo(uuid, jsonb)",
        "telefone_janela_prova(uuid, uuid)",
        "telefone_pode_discar_2(uuid)",
        "telefone_assumir_ramal(uuid, uuid, uuid, text)",
        ...FUNCOES_FICHA_WHATSAPP.novas,
        ...FUNCOES_FICHA_WHATSAPP.recriadas,
      ];
      const agora = await historico.sql(LISTA, [fora]);
      const velhas = await antes.sql(LISTA, [fora]);
      t.ok(velhas.length > 100, `${velhas.length} funções`);
      t.igual(agora, velhas);
    } finally {
      await historico.fechar();
      await antes.fechar();
    }
  });

  it("as 8 recriadas mantêm a assinatura, o resultado, os atributos e os grants da base", async () => {
    const antes = usarBancoAvulso(baseAntes);
    try {
      for (const a of RECRIADAS) {
        const agora = await dadosFuncao(t, a);
        const velha = await dadosFuncao(antes, a);
        t.igual(
          [agora?.args, agora?.resultado, agora?.atributos, agora?.acl],
          [velha?.args, velha?.resultado, velha?.atributos, velha?.acl],
          a,
        );
        t.ok(agora?.h !== velha?.h, `${a}: o texto mudou`);
      }
    } finally {
      await antes.fechar();
    }
  });
});

describe.skipIf(!TEM)("banco: telefone_no_horario e o rótulo", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);
  const horario = async (
    instante: string | null,
    semana = [9, 20],
    sabado: (number | null)[] = [10, 16],
  ) => {
    const [r] = await t.sql(
      `select public.telefone_no_horario($1::smallint, $2::smallint, $3::smallint, $4::smallint, $5::timestamptz) as ok`,
      [semana[0], semana[1], sabado[0], sabado[1], instante],
    );
    return r.ok as boolean;
  };

  it("de segunda a sexta, da hora de início até antes da de fim, no relógio de São Paulo", async () => {
    // segunda, 07/12/2026 (São Paulo = UTC-3)
    t.igual(await horario("2026-12-07T12:00:00Z"), true, "9h00");
    t.igual(await horario("2026-12-07T11:59:59Z"), false, "8h59");
    t.igual(await horario("2026-12-07T22:30:00Z"), true, "19h30");
    t.igual(await horario("2026-12-07T22:59:59Z"), true, "19h59");
    t.igual(await horario("2026-12-07T23:00:00Z"), false, "20h00 (o fim não entra)");
    // sexta, 04/12/2026, 23h em São Paulo = sábado em UTC
    t.igual(await horario("2026-12-05T02:00:00Z"), false, "sexta 23h");
    t.igual(await horario("2026-12-07T15:00:00Z", [8, 21]), true, "outras horas");
    t.igual(await horario(null), false, "sem instante");
  });

  it("no sábado, as horas do sábado (as duas nulas = não liga); no domingo, nunca", async () => {
    t.igual(
      await horario("2026-12-05T23:30:00Z", [9, 20], [10, 21]),
      true,
      "sábado 20h30, até as 21h",
    );
    t.igual(
      await horario("2026-12-05T23:30:00Z", [9, 20], [10, 16]),
      false,
      "sábado 20h30, até as 16h",
    );
    t.igual(
      await horario("2026-12-05T15:00:00Z", [9, 20], [null, null]),
      false,
      "sábado sem horas",
    );
    t.igual(await horario("2026-12-06T01:00:00Z", [9, 20], [10, 21]), false, "sábado 22h");
    t.igual(await horario("2026-12-06T15:00:00Z", [8, 21], [8, 21]), false, "domingo 12h");
    t.igual(
      await horario("2026-12-07T02:00:00Z", [8, 21], [8, 21]),
      false,
      "domingo 23h (segunda em UTC)",
    );
  });

  it("o próximo início do horário (o reavaliar_em da prévia): a hora cheia de início do próximo dia que liga, e o horário abre nele", async () => {
    const proximo = async (instante: string | null, sabado: number | null = 10) => {
      const [r] = await t.sql(
        `select public.telefone_horario_proximo_inicio(9::smallint, $1::smallint, $2::timestamptz) as p`,
        [sabado, instante],
      );
      return r.p === null ? null : (r.p as Date).toISOString();
    };
    // quinta, 03/12/2026 (São Paulo = UTC-3); semana das 9h às 20h, sábado a partir das 10h
    const casos: [string, number | null, string, string][] = [
      ["2026-12-03T10:00:00Z", 10, "2026-12-03T12:00:00.000Z", "quinta 7h: às 9h"],
      ["2026-12-03T23:30:00Z", 10, "2026-12-04T12:00:00.000Z", "quinta 20h30: sexta 9h"],
      ["2026-12-05T00:30:00Z", 10, "2026-12-05T13:00:00.000Z", "sexta 21h30: sábado 10h"],
      ["2026-12-05T18:00:00Z", 10, "2026-12-07T12:00:00.000Z", "sábado 15h: segunda 9h"],
      ["2026-12-06T15:00:00Z", 10, "2026-12-07T12:00:00.000Z", "domingo 12h: segunda 9h"],
      ["2026-12-05T00:30:00Z", null, "2026-12-07T12:00:00.000Z", "sexta 21h30, sem sábado"],
      ["2026-12-03T12:00:00Z", 10, "2026-12-04T12:00:00.000Z", "dentro (quinta 9h): a seguinte"],
    ];
    for (const [instante, sabado, esperado, rotulo] of casos) {
      t.igual(await proximo(instante, sabado), esperado, rotulo);
      // o horário de verdade abre nele e estava fechado no segundo antes (fora da janela)
      const [r] = await t.sql(
        `select public.telefone_no_horario(9::smallint, 20::smallint, $1::smallint, $2::smallint, $3::timestamptz) as abre,
                public.telefone_no_horario(9::smallint, 20::smallint, $1::smallint, $2::smallint,
                                           $3::timestamptz - interval '1 second') as antes`,
        [sabado, sabado === null ? null : 14, esperado],
      );
      t.igual([r.abre, r.antes], [true, false], rotulo);
    }
    t.igual(await proximo(null), null, "sem instante");
    await t.sql("set timezone = 'Asia/Tokyo'");
    try {
      t.igual(
        await proximo("2026-12-05T18:00:00Z"),
        "2026-12-07T12:00:00.000Z",
        "o fuso da sessão",
      );
    } finally {
      await t.sql("reset timezone");
    }
  });

  it("o fuso da sessão não muda nada", async () => {
    await t.sql("set timezone = 'Asia/Tokyo'");
    try {
      t.igual(await horario("2026-12-07T22:30:00Z"), true);
      t.igual(await horario("2026-12-07T23:00:00Z"), false);
    } finally {
      await t.sql("reset timezone");
    }
  });

  it("o rótulo da bolha", async () => {
    const casos: [string, number | null, string][] = [
      ["em_andamento", null, "Ligação por telefone em andamento"],
      ["nao_completada", 30, "Ligação por telefone não completada"],
      ["concluida", 95, "Ligação por telefone · 1 min 35 s"],
      ["concluida", 120, "Ligação por telefone · 2 min"],
      ["concluida", 45, "Ligação por telefone · 45 s"],
      ["concluida", 0, "Ligação por telefone · 0 s"],
      ["concluida", null, "Ligação por telefone"],
    ];
    for (const [st, d, texto] of casos) {
      const [r] = await t.sql(
        "select public.rotulo_da_ligacao_telefone($1::public.ligacao_status, $2) as r",
        [st, d],
      );
      t.igual(r.r, texto, `${st} ${d}`);
    }
  });
});

// ---------------------------------------------------------------------------
// um banco avulso (para comparar com o banco de antes no mesmo teste)
// ---------------------------------------------------------------------------

function usarBancoAvulso(b: { dump: Blob }) {
  const db = new PGlite({ extensions: { pgcrypto, uuid_ossp }, loadDataDir: b.dump });
  return {
    sql: async (texto: string, params?: unknown[]) =>
      (await db.query<Record<string, unknown>>(texto, params ?? [])).rows,
    fechar: () => db.close(),
  };
}
