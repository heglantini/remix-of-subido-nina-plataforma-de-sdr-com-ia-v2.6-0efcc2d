// @vitest-environment node
// O envio 6 da telefonia (nina_telefone_pode_discar_2; spec, desvio
// 124, e o P2-1 da rodada 4 do Sol na integração): o texto (o cabeçalho, só ASCII, a trava antes de
// tudo), a conferência do cabeçalho antes e depois, as travas (outro papel, a dependência ausente,
// outro dono, e a telefone_pode_discar em outra versão pelo catálogo, pelo texto, pelo resultado e
// pelos argumentos), aplicar duas vezes, quem executa e o contrato: 'pode' onde a
// telefone_pode_discar devolve nulo e o mesmo motivo onde ela devolve motivo, nunca nulo. Pula sem
// os 6 envios.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { describe, expect, it } from "vitest";

import { montarBase, TEMPO_TESTE, usarBanco, type Banco } from "./montar";
import {
  arquivosTelefone,
  cenario,
  ENVIO_PODE_DISCAR_2,
  horario,
  leadEscreve,
  modoTeste,
  saida,
  temPodeDiscar2,
} from "./telefone-comum";

const base = await montarBase();
const TEM = temPodeDiscar2(base);
const ARQ = (await arquivosTelefone()).nina_telefone_pode_discar_2 ?? "";
// o banco com os envios 1 a 5 (o de antes deste envio)
const sem6 = TEM
  ? await montarBase({
      semExtra: true,
      filtroMigrations: (nome) => !nome.includes(ENVIO_PODE_DISCAR_2),
    })
  : base;

/** A dependência (envio 3) e a função deste envio. */
const ORIGINAL = "telefone_pode_discar(uuid)";
const NOVA = "telefone_pode_discar_2(uuid)";
/** A versão da original como o envio 3 a deixou (a que a trava confere). */
const MD5_ORIGINAL = "60a5ed14d56013987d9495c5db4b3e51";
const VERSAO_ORIGINAL = `${MD5_ORIGINAL} | t v f u f 100 0 search_path="" | text | p_ligacao (padroes: 0) | f f t`;

const CEL = "5548988446890";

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

/** Aplica o texto como o papel dado (ou o superusuário), desfazendo a transação no erro. */
async function aplicarComo(t: Banco, papel: string | null, texto: string): Promise<void> {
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

async function existe(t: Banco): Promise<boolean> {
  const [x] = await t.sql("select to_regprocedure('public.' || $1) is not null as ok", [NOVA]);
  return x!.ok as boolean;
}

async function catalogo(t: Banco) {
  return t.sql(
    `select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl,
            pg_get_userbyid(p.proowner) as dono
       from pg_catalog.pg_proc p
      where p.oid = any (select to_regprocedure('public.' || x) from unnest($1::text[]) x)
      order by 1`,
    [[ORIGINAL, NOVA]],
  );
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

/** A definição inteira da função (o create or replace), como o banco a tem. */
async function definicao(t: Banco, f: string): Promise<string> {
  const [{ d }] = await t.sql("select pg_get_functiondef(to_regprocedure('public.' || $1)) as d", [
    f,
  ]);
  return d as string;
}

const dica = (e: unknown) => String((e as { hint?: string }).hint);

describe.skipIf(!TEM)("banco: telefonia, o envio 6 (nina_telefone_pode_discar_2)", () => {
  describe("o texto e a conferência do cabeçalho", () => {
    it("cabeçalho com o nome, só ASCII, sem BEGIN/COMMIT, sem cron e sem pedido HTTP; a trava do papel vem antes de tudo; o corpo é o invólucro da original", async () => {
      expect(basename(ARQ)).toBe("0085_nina_telefone_pode_discar_2.sql");
      const texto = await readFile(ARQ, "utf8");
      expect(texto.split("\n")[0]).toMatch(
        /^-- nina_telefone_pode_discar_2 \(envio 6 da telefonia/,
      );
      expect([...texto].find((ch) => ch.charCodeAt(0) > 0x7f)).toBeUndefined();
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
      // nenhuma outra função criada ou recriada: só a deste envio
      expect(codigo.match(/create or replace function [^(]+/gi)).toEqual([
        "create or replace function public.telefone_pode_discar_2",
      ]);
      expect(codigo).toContain("return coalesce(public.telefone_pode_discar(p_ligacao), 'pode');");
      expect(texto).toContain(
        `revoke execute on function public.${NOVA} from public, anon, authenticated;`,
      );
      expect(texto).toContain(`grant execute on function public.${NOVA} to service_role;`);
    });

    it(
      "a conferência do cabeçalho: antes, a original 'envio' e a nova 'ausente'; depois, as duas 'envio' (o hash é o do texto aplicado)",
      async () => {
        const sql = selectDoCabecalho(await readFile(ARQ, "utf8"));
        const ler = async (b: { dump: Blob }) => {
          const db = new PGlite({ extensions: { pgcrypto, uuid_ossp }, loadDataDir: b.dump });
          try {
            return (await db.query(sql)).rows;
          } finally {
            await db.close();
          }
        };
        expect(await ler(sem6)).toEqual([
          { nome: ORIGINAL, estado: "envio" },
          { nome: NOVA, estado: "ausente" },
        ]);
        expect(await ler(base)).toEqual([
          { nome: ORIGINAL, estado: "envio" },
          { nome: NOVA, estado: "envio" },
        ]);
      },
      TEMPO_TESTE,
    );
  });

  describe("as travas, sobre o banco de antes (os envios 1 a 5)", () => {
    const t = usarBanco(sem6);

    it("outro papel (o superusuário): para (papel_aplicador_diferente) e nada nasce", async () => {
      const e = await t.erro(
        aplicarComo(t, null, await readFile(ARQ, "utf8")),
        "papel_aplicador_diferente",
      );
      expect(dica(e)).toContain("Papel atual: postgres");
      expect(await existe(t)).toBe(false);
      await t.aplicar(ARQ);
      expect(await existe(t)).toBe(true);
    });

    it("sem a telefone_pode_discar: para (falta_nina_telefone_funcoes) e nada nasce", async () => {
      const antes = await definicao(t, ORIGINAL);
      await t.sql(`drop function public.${ORIGINAL}`);
      const e = await t.erro(t.aplicar(ARQ), "falta_nina_telefone_funcoes");
      expect(dica(e)).toContain(`Falta: public.${ORIGINAL}. Nada foi aplicado.`);
      expect(await existe(t)).toBe(false);
      // de volta como o envio 3 deixou: aplica
      await comoDono(
        t,
        `${antes};
         revoke execute on function public.${ORIGINAL} from public, anon, authenticated;
         grant execute on function public.${ORIGINAL} to service_role;`,
      );
      await t.aplicar(ARQ);
      expect(await existe(t)).toBe(true);
    });

    it("a original de outro dono, ou o dono sem o execute dela: para (dono_mudou_na_telefonia), e nada nasce", async () => {
      await t.sql(`alter function public.${ORIGINAL} owner to service_role`);
      let e = await t.erro(t.aplicar(ARQ), "dono_mudou_na_telefonia");
      expect(dica(e)).toContain(`${ORIGINAL}: service_role`);
      expect(await existe(t)).toBe(false);
      // a troca de dono junta o grant do service_role ao do dono, e a volta o leva junto
      await t.sql(`alter function public.${ORIGINAL} owner to dono_app`);
      await t.sql(`grant execute on function public.${ORIGINAL} to service_role`);
      await t.sql(`revoke execute on function public.${ORIGINAL} from dono_app`);
      e = await t.erro(t.aplicar(ARQ), "dono_mudou_na_telefonia");
      expect(dica(e)).toContain(`${ORIGINAL}: dono_app sem execute`);
      expect(await existe(t)).toBe(false);
      // de volta como o envio 3 deixou: aplica
      await t.sql(`grant execute on function public.${ORIGINAL} to dono_app`);
      await t.aplicar(ARQ);
      expect(await existe(t)).toBe(true);
    });

    it("a nova já criada, de outro dono: para (dono_mudou_na_telefonia)", async () => {
      await t.aplicar(ARQ);
      await t.sql(`alter function public.${NOVA} owner to service_role`);
      const e = await t.erro(t.aplicar(ARQ), "dono_mudou_na_telefonia");
      expect(dica(e)).toContain(`${NOVA}: service_role`);
    });

    it("a original pelo catálogo (os atributos, o execute de anon, authenticated e service_role): com outro, para (deriva_nina_telefone_funcoes), e nada nasce", async () => {
      const mudancas: [string, string, string][] = [
        [
          `grant execute on function public.${ORIGINAL} to anon`,
          `revoke execute on function public.${ORIGINAL} from anon`,
          `${ORIGINAL}: ${MD5_ORIGINAL} | t v f u f 100 0 search_path="" | text | p_ligacao (padroes: 0) | t f t (esperado: ${VERSAO_ORIGINAL})`,
        ],
        [
          `grant execute on function public.${ORIGINAL} to authenticated`,
          `revoke execute on function public.${ORIGINAL} from authenticated`,
          `${ORIGINAL}: ${MD5_ORIGINAL} | t v f u f 100 0 search_path="" | text | p_ligacao (padroes: 0) | f t t`,
        ],
        [
          `revoke execute on function public.${ORIGINAL} from service_role`,
          `grant execute on function public.${ORIGINAL} to service_role`,
          `${ORIGINAL}: ${MD5_ORIGINAL} | t v f u f 100 0 search_path="" | text | p_ligacao (padroes: 0) | f f f`,
        ],
        [
          `alter function public.${ORIGINAL} security invoker`,
          `alter function public.${ORIGINAL} security definer`,
          `${ORIGINAL}: ${MD5_ORIGINAL} | f v f u f 100 0 search_path=""`,
        ],
        [
          `alter function public.${ORIGINAL} stable`,
          `alter function public.${ORIGINAL} volatile`,
          `${ORIGINAL}: ${MD5_ORIGINAL} | t s f u f 100 0 search_path=""`,
        ],
        [
          `alter function public.${ORIGINAL} reset search_path`,
          `alter function public.${ORIGINAL} set search_path = ''`,
          `${ORIGINAL}: ${MD5_ORIGINAL} | t v f u f 100 0 | text`,
        ],
      ];
      for (const [mudar, voltar, esperado] of mudancas) {
        await t.sql(mudar);
        const e = await t.erro(t.aplicar(ARQ), "deriva_nina_telefone_funcoes");
        expect(dica(e)).toContain(esperado);
        expect(await existe(t)).toBe(false);
        await t.sql(voltar);
      }
      await t.aplicar(ARQ);
      expect(await existe(t)).toBe(true);
    });

    it("a original pelo texto (o md5), com o mesmo catálogo: com outro corpo, para (deriva_nina_telefone_funcoes), e nada nasce", async () => {
      const antes = await definicao(t, ORIGINAL);
      await comoDono(t, `${antes.replace("AS $function$", "AS $function$\n-- outro corpo")};`);
      const [{ h }] = await t.sql(
        "select md5(prosrc) as h from pg_catalog.pg_proc where oid = to_regprocedure('public.' || $1)",
        [ORIGINAL],
      );
      expect(h).not.toBe(MD5_ORIGINAL);
      const e = await t.erro(t.aplicar(ARQ), "deriva_nina_telefone_funcoes");
      // só o texto difere do esperado
      expect(dica(e)).toContain(
        `${ORIGINAL}: ${VERSAO_ORIGINAL.replace(MD5_ORIGINAL, h as string)} (esperado: ${VERSAO_ORIGINAL})`,
      );
      expect(await existe(t)).toBe(false);
      await comoDono(t, `${antes};`);
      await t.aplicar(ARQ);
      expect(await existe(t)).toBe(true);
    });

    it("a original pelo resultado e pelos argumentos, com o mesmo texto: devolvendo varchar, com um padrão a mais ou com o argumento renomeado, para (deriva_nina_telefone_funcoes), e nada nasce", async () => {
      const antes = await definicao(t, ORIGINAL);
      const GRANTS = `revoke execute on function public.${ORIGINAL} from public, anon, authenticated;
         grant execute on function public.${ORIGINAL} to service_role;`;
      const recriar = async (def: string) => {
        await t.sql(`drop function public.${ORIGINAL}`);
        await comoDono(t, `${def};\n${GRANTS}`);
      };
      const casos: [string, string][] = [
        [
          antes.replace("RETURNS text", "RETURNS character varying"),
          VERSAO_ORIGINAL.replace("| text |", "| character varying |"),
        ],
        [
          antes.replace("(p_ligacao uuid)", "(p_ligacao uuid DEFAULT NULL::uuid)"),
          VERSAO_ORIGINAL.replace("(padroes: 0)", "(padroes: 1)"),
        ],
        [
          antes.replace("(p_ligacao uuid)", "(p_ligacao_id uuid)"),
          VERSAO_ORIGINAL.replace("p_ligacao (", "p_ligacao_id ("),
        ],
      ];
      for (const [def, achado] of casos) {
        expect(def).not.toBe(antes);
        await recriar(def);
        const e = await t.erro(t.aplicar(ARQ), "deriva_nina_telefone_funcoes");
        expect(dica(e)).toContain(`${ORIGINAL}: ${achado} (esperado: ${VERSAO_ORIGINAL})`);
        expect(await existe(t)).toBe(false);
      }
      // de volta como o envio 3 deixou: aplica
      await recriar(antes);
      await t.aplicar(ARQ);
      expect(await existe(t)).toBe(true);
    });
  });

  describe("aplicar de novo e quem executa", () => {
    const t = usarBanco(base);

    it(
      "aplicar duas vezes não muda nada: o texto, o dono e os grants das duas",
      async () => {
        const antes = await catalogo(t);
        expect(antes.map((r) => r["f"])).toEqual([ORIGINAL, NOVA]);
        expect(antes.map((r) => r["dono"])).toEqual(["dono_app", "dono_app"]);
        await t.aplicar(ARQ);
        await t.aplicar(ARQ);
        expect(await catalogo(t)).toEqual(antes);
      },
      TEMPO_TESTE,
    );

    it("a conferência do cabeçalho confere o texto, o resultado e os argumentos com os nomes: outro corpo sai 'outro'; outro nome de argumento sai 'deriva'", async () => {
      const sql = selectDoCabecalho(await readFile(ARQ, "utf8"));
      const antes = await definicao(t, NOVA);
      await comoDono(t, `${antes.replace("AS $function$", "AS $function$\n-- outro corpo")};`);
      expect(await t.sql(sql)).toEqual([
        { nome: ORIGINAL, estado: "envio" },
        { nome: NOVA, estado: "outro" },
      ]);
      await comoDono(t, `${antes};`);
      await t.sql(`drop function public.${NOVA}`);
      await comoDono(
        t,
        `${antes.replace("(p_ligacao uuid)", "(p_outro uuid)")};
         revoke execute on function public.${NOVA} from public, anon, authenticated;
         grant execute on function public.${NOVA} to service_role;`,
      );
      expect(await t.sql(sql)).toEqual([
        { nome: ORIGINAL, estado: "envio" },
        { nome: NOVA, estado: "deriva" },
      ]);
    });

    it("só o service_role executa a nova; anon e authenticated recebem 42501; o id que não existe e o nulo são ligacao_invalida", async () => {
      const sem = "00000000-0000-4000-8000-0000000000ff";
      for (const papel of ["anon", "authenticated"] as const) {
        await t.erro(
          t.como(papel, null, (q) => q("select public.telefone_pode_discar_2($1) as r", [sem])),
          "permission denied",
        );
      }
      for (const id of [sem, null]) {
        const [r] = await t.como("service_role", null, (q) =>
          q("select public.telefone_pode_discar_2($1) as r", [id]),
        );
        expect(r!["r"]).toBe("ligacao_invalida");
      }
    });
  });

  describe("o contrato: 'pode' onde a original dá nulo, o mesmo motivo onde ela dá motivo", () => {
    const t = usarBanco(base);

    /** As duas, como o servidor, na mesma situação: [a original, a nova]. */
    const as2 = async (lig: string | null): Promise<[unknown, unknown]> => {
      const [r] = await t.como("service_role", null, (q) =>
        q(
          "select public.telefone_pode_discar($1) as original, public.telefone_pode_discar_2($1) as nova",
          [lig],
        ),
      );
      return [r!["original"], r!["nova"]];
    };

    /** Confere o par: a nova nunca é nula, é 'pode' com a original nula e o motivo dela fora disso. */
    const confere = async (lig: string | null, motivo: string | null, msg: string) => {
      const [original, nova] = await as2(lig);
      t.igual(original, motivo, `${msg}: a original`);
      t.igual(nova, motivo ?? "pode", `${msg}: a nova`);
    };

    it("cada situação entre a reserva e a discagem, nas duas", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const r = await saida(t, w.conversa, c.agente, CEL);
      t.igual([r.permitida, r.motivo], [true, null]);
      const lig = r.ligacao_id!;
      await confere(lig, null, "a reserva válida");
      await t.sql("update public.linhas_telefone set situacao = 'desativando'");
      await confere(lig, "sem_linha", "a linha desativando");
      await t.sql("update public.linhas_telefone set situacao = 'ativa', saida_ligada = false");
      await confere(lig, "saida_desligada", "a saída desligada");
      await t.sql("update public.linhas_telefone set saida_ligada = true");
      await t.sql("insert into public.telefone_oposicoes (numero, origem) values ($1, 'voz')", [
        CEL,
      ]);
      await confere(lig, "nao_ligar", "o não ligar");
      await t.sql(
        "update public.telefone_oposicoes set situacao = 'liberada', liberado_em = now() where numero = $1",
        [CEL],
      );
      await modoTeste(t, [{ contato: w.contato }]);
      await confere(lig, "fora_do_teste", "o número discado fora do teste");
      await t.sql("insert into public.numeros_teste (numero) values ($1)", [CEL]);
      await confere(lig, null, "o número no teste");
      await horario(t, false);
      await confere(lig, "fora_do_horario", "fora do horário");
      await horario(t, "agora");
      await confere(lig, null, "de volta ao horário");
      await t.sql(
        "update public.ligacoes set status = 'nao_completada', encerrada_em = now() where id = $1",
        [lig],
      );
      await confere(lig, "reserva_fechada", "a reserva fechada");
    });

    it("ligacao_invalida nas duas: não existe, é nula, ou já tem o id da ElevenLabs", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await confere("00000000-0000-4000-8000-000000000000", "ligacao_invalida", "não existe");
      await confere(null, "ligacao_invalida", "nula");
      const r = await saida(t, w.conversa, c.agente, CEL);
      const [x] = await t.como("service_role", null, (q) =>
        q("select public.telefone_saida_confirmar($1, $2, $3, null) as ok", [
          r.ligacao_id,
          c.linha,
          "conv_eleven_envio6",
        ]),
      );
      t.igual(x!["ok"], true);
      await confere(r.ligacao_id!, "ligacao_invalida", "confirmada: o provedor já foi chamado");
    });
  });
});
