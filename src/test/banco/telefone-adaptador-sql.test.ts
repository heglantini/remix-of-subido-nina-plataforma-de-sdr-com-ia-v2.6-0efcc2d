// @vitest-environment node
// O envio 5 da telefonia (nina_telefone_adaptador; spec, seção 15.1): o texto
// (o cabeçalho, só ASCII, a trava antes de tudo), a conferência do cabeçalho antes e depois (com o
// resultado e os argumentos), as travas (sem o envio 4 sobre os envios 1 a 3, outro papel, outro
// dono; a dependência direta e o marcador do envio 4 pelo dono, pelo catálogo, pelo texto e pelos
// argumentos), aplicar duas vezes
// e quem executa. O contrato das
// três funções pelo adaptador fica em telefone-adaptador.test.ts, e as corridas num PostgreSQL de
// verdade, em telefone-corrida.test.ts. Pula sem os 5 envios.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { uuid_ossp } from "@electric-sql/pglite/contrib/uuid_ossp";
import { describe, expect, it } from "vitest";

import { antesDaDistribuicao } from "./distribuicao-comum";
import { montarBase, TEMPO_TESTE, usarBanco, type Banco } from "./montar";
import {
  arquivosTelefone,
  ENVIO_FICHA_WHATSAPP,
  temAdaptadorTelefone,
  temFichaWhatsapp,
} from "./telefone-comum";

const base = await montarBase();
const TEM = temAdaptadorTelefone(base);
const ARQ = (await arquivosTelefone()).nina_telefone_adaptador ?? "";
// A ficha exige o adaptador e a 0088 exige a manutencao_nina do envio 4.
// As travas e reaplicações usam a base anterior a essas mudanças.
const semFicha = (nome: string) => !nome.includes(ENVIO_FICHA_WHATSAPP);
const semAdaptador = (nome: string) => semFicha(nome) && !nome.includes("nina_telefone_adaptador");
const sem5 = TEM ? await antesDaDistribuicao(semAdaptador) : base;
// o banco com este envio e sem o da ficha do WhatsApp sem o 9 (v2.1), que recria a
// telefone_janela_prova (o autor da fala): para a conferência do cabeçalho e para aplicar de novo
const comAdaptador =
  TEM && temFichaWhatsapp(base) ? await antesDaDistribuicao(semFicha) : base;
const sem4 = TEM
  ? await antesDaDistribuicao((nome) => semAdaptador(nome) && !nome.includes("nina_telefone_regras"))
  : base;

/** O marcador do envio 4 e a dependência direta (envio 3), as duas que a trava confere. */
const POS =
  "telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid)";
const CARIMBO = "telefone_carimbo(text)";
/** A versão de cada uma, como os envios 3 e 4 a deixaram: o md5 do texto e os argumentos. */
const MD5_POS = "cf1ca9dce7fcf0db045a77d2fb0b11d3";
const MD5_CARIMBO = "d687a5bed16b8dd930b1c56a381335a1";
const ARGS_POS =
  "p_linha p_ligacao p_id_externo p_status p_encerrada_em p_duracao_s p_motivo_fim p_resumo p_transcricao p_custo_creditos p_nao_ligar p_texto_depois p_conexao (padroes: 0)";
const ARGS_CARIMBO = "p_anterior (padroes: 0)";
const RESULTADO_POS = "TABLE(ligacao_id uuid, conversa_id uuid, oposicao text, decisao text)";

const FUNCOES = [
  "telefone_garantir_atende(uuid)",
  "telefone_gravar_gemeo(uuid, jsonb)",
  "telefone_janela_prova(uuid, uuid)",
];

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

async function existem(t: Banco): Promise<boolean[]> {
  const r: boolean[] = [];
  for (const f of FUNCOES) {
    const [x] = await t.sql("select to_regprocedure('public.' || $1) is not null as ok", [f]);
    r.push(x!.ok as boolean);
  }
  return r;
}

async function catalogo(t: Banco) {
  return t.sql(
    `select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl,
            pg_get_userbyid(p.proowner) as dono
       from pg_catalog.pg_proc p
      where p.oid = any (select to_regprocedure('public.' || x) from unnest($1::text[]) x)
      order by 1`,
    [FUNCOES],
  );
}

describe.skipIf(!TEM)("banco: telefonia, o envio 5 (nina_telefone_adaptador)", () => {
  describe("o texto e a conferência do cabeçalho", () => {
    it("cabeçalho com o nome, só ASCII, sem BEGIN/COMMIT, sem cron e sem pedido HTTP; a trava do papel vem antes de tudo", async () => {
      expect(basename(ARQ)).toBe("0084_nina_telefone_adaptador.sql");
      const texto = await readFile(ARQ, "utf8");
      expect(texto.split("\n")[0]).toMatch(/^-- nina_telefone_adaptador \(envio 5 da telefonia/);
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
      // as três, com o mesmo grant das funções do servidor do envio 3
      for (const f of FUNCOES) {
        expect(texto).toContain(
          `revoke execute on function public.${f} from public, anon, authenticated;`,
        );
        expect(texto).toContain(`grant execute on function public.${f} to service_role;`);
      }
    });

    it(
      "a conferência do cabeçalho: antes, as três 'ausente'; depois, as três 'envio' (o hash é o do texto aplicado)",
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
        expect(await ler(sem5)).toEqual(FUNCOES.map((nome) => ({ nome, estado: "ausente" })));
        expect(await ler(comAdaptador)).toEqual(FUNCOES.map((nome) => ({ nome, estado: "envio" })));
      },
      TEMPO_TESTE,
    );
  });

  describe("as travas, sobre o banco de antes", () => {
    const t = usarBanco(sem5);

    it("outro papel (o superusuário): para (papel_aplicador_diferente) e nada nasce", async () => {
      const e = await t.erro(
        aplicarComo(t, null, await readFile(ARQ, "utf8")),
        "papel_aplicador_diferente",
      );
      expect(String((e as { hint?: string }).hint)).toContain("Papel atual: postgres");
      expect(await existem(t)).toEqual([false, false, false]);
      await t.aplicar(ARQ);
      expect(await existem(t)).toEqual([true, true, true]);
    });

    it("com uma das três já de outro dono: para (dono_mudou_na_telefonia)", async () => {
      await t.aplicar(ARQ);
      await t.sql("alter function public.telefone_janela_prova(uuid, uuid) owner to service_role");
      const e = await t.erro(t.aplicar(ARQ), "dono_mudou_na_telefonia");
      expect(String((e as { hint?: string }).hint)).toContain(
        "telefone_janela_prova(uuid, uuid): service_role",
      );
    });
  });

  describe("as travas, sobre os envios 1 a 3 (sem o 4)", () => {
    const t = usarBanco(sem4);

    it("sem o envio 4: para (falta_nina_telefone_regras), com só a telefone_pos_concluir na dica, e nada nasce", async () => {
      // os envios 1 a 3 estão aplicados: a telefone_carimbo e as colunas existem
      const [r] = await t.sql(
        `select to_regprocedure('public.' || $1) is not null as carimbo,
                to_regprocedure('public.' || $2) is null as sem_pos,
                to_regclass('public.linhas_telefone') is not null as linhas`,
        [CARIMBO, POS],
      );
      expect(r).toEqual({ carimbo: true, sem_pos: true, linhas: true });
      const e = await t.erro(t.aplicar(ARQ), "falta_nina_telefone_regras");
      const dica = String((e as { hint?: string }).hint);
      expect(dica).toContain(`Falta: public.${POS}. Nada foi aplicado.`);
      expect(dica).not.toContain("telefone_carimbo");
      expect(await existem(t)).toEqual([false, false, false]);
    });
  });

  describe("as travas das dependências (P3-1 da revisão 2), sobre o banco de antes", () => {
    const t = usarBanco(sem5);
    const dica = (e: unknown) => String((e as { hint?: string }).hint);

    it("a dependência direta e o marcador do envio 4 pelo dono: de outro dono, ou o dono sem o execute dela, para (dono_mudou_na_telefonia), e nada nasce", async () => {
      await t.sql(`alter function public.${CARIMBO} owner to service_role`);
      let e = await t.erro(t.aplicar(ARQ), "dono_mudou_na_telefonia");
      expect(dica(e)).toContain(`${CARIMBO}: service_role`);
      expect(await existem(t)).toEqual([false, false, false]);
      await t.sql(`alter function public.${CARIMBO} owner to dono_app`);
      await t.sql(`revoke execute on function public.${POS} from dono_app`);
      e = await t.erro(t.aplicar(ARQ), "dono_mudou_na_telefonia");
      expect(dica(e)).toContain(`${POS}: dono_app sem execute`);
      expect(await existem(t)).toEqual([false, false, false]);
      // de volta como o envio 4 deixou: aplica
      await t.sql(`grant execute on function public.${POS} to dono_app`);
      await t.aplicar(ARQ);
      expect(await existem(t)).toEqual([true, true, true]);
    });

    it("a dependência direta e o marcador do envio 4 pelo catálogo (os atributos, o execute de anon, authenticated e service_role): com outro, para (deriva_nina_telefone_regras), e nada nasce", async () => {
      const mudancas: [string, string, string][] = [
        [
          `grant execute on function public.${CARIMBO} to anon`,
          `revoke execute on function public.${CARIMBO} from anon`,
          `${CARIMBO}: ${MD5_CARIMBO} | f v f u f 100 0 search_path="" | text | ${ARGS_CARIMBO} | t f f (esperado: ${MD5_CARIMBO} | f v f u f 100 0 search_path="" | text | ${ARGS_CARIMBO} | f f f)`,
        ],
        [
          `alter function public.${CARIMBO} security definer`,
          `alter function public.${CARIMBO} security invoker`,
          `${CARIMBO}: ${MD5_CARIMBO} | t v f u f 100 0 search_path=""`,
        ],
        [
          `revoke execute on function public.${POS} from service_role`,
          `grant execute on function public.${POS} to service_role`,
          `${POS}: ${MD5_POS} | t v f u f 100 1000 search_path="" | ${RESULTADO_POS} | ${ARGS_POS} | f f f`,
        ],
      ];
      for (const [mudar, voltar, esperado] of mudancas) {
        await t.sql(mudar);
        const e = await t.erro(t.aplicar(ARQ), "deriva_nina_telefone_regras");
        expect(dica(e)).toContain(esperado);
        expect(await existem(t)).toEqual([false, false, false]);
        await t.sql(voltar);
      }
      await t.aplicar(ARQ);
      expect(await existem(t)).toEqual([true, true, true]);
    });

    it("a dependência direta pelo resultado: a telefone_carimbo recriada pelo dono, com os mesmos atributos e grants, mas devolvendo varchar, para (deriva_nina_telefone_regras)", async () => {
      const [{ corpo }] = await t.sql(
        `select prosrc as corpo from pg_catalog.pg_proc where oid = to_regprocedure('public.' || $1)`,
        [CARIMBO],
      );
      await t.sql(`drop function public.${CARIMBO}`);
      await t.db.exec("set role dono_app");
      try {
        await t.db.exec(
          `create function public.telefone_carimbo(p_anterior text) returns varchar
             language sql volatile set search_path = '' as $c$${corpo as string}$c$;
           revoke execute on function public.${CARIMBO} from public, anon, authenticated, service_role;`,
        );
      } finally {
        await t.db.exec("reset role");
      }
      const e = await t.erro(t.aplicar(ARQ), "deriva_nina_telefone_regras");
      expect(dica(e)).toContain(
        `${CARIMBO}: ${MD5_CARIMBO} | f v f u f 100 0 search_path="" | character varying | ${ARGS_CARIMBO} | f f f`,
      );
      expect(await existem(t)).toEqual([false, false, false]);
    });

    /** A definição inteira da função (o create or replace), como o banco a tem. */
    async function definicao(f: string): Promise<string> {
      const [{ d }] = await t.sql(
        "select pg_get_functiondef(to_regprocedure('public.' || $1)) as d",
        [f],
      );
      return d as string;
    }

    /** Roda como o dono da instalação (o create or replace mantém o dono e os grants). */
    async function comoDono(sql: string): Promise<void> {
      await t.db.exec("set role dono_app");
      try {
        await t.db.exec(sql);
      } finally {
        await t.db.exec("reset role");
      }
    }

    it("P3-1 da revisão 3: a dependência direta e o marcador do envio 4 pelo texto (o md5), com o mesmo catálogo: com outro corpo, para (deriva_nina_telefone_regras), e nada nasce", async () => {
      for (const [f, md5] of [
        [CARIMBO, MD5_CARIMBO],
        [POS, MD5_POS],
      ] as const) {
        const antes = await definicao(f);
        // o mesmo cabeçalho (atributos, resultado, argumentos), pelo dono: o dono e os grants ficam
        await comoDono(`${antes.replace("AS $function$", "AS $function$\n-- outro corpo")};`);
        const [{ h }] = await t.sql(
          "select md5(prosrc) as h from pg_catalog.pg_proc where oid = to_regprocedure('public.' || $1)",
          [f],
        );
        expect(h).not.toBe(md5);
        const e = await t.erro(t.aplicar(ARQ), "deriva_nina_telefone_regras");
        expect(dica(e)).toContain(`${f}: ${h as string} | `);
        expect(dica(e)).toContain(`(esperado: ${md5} | `);
        // só o texto difere do esperado
        const [achado, esperado] = dica(e)
          .split(`${f}: `)[1]!
          .split(". Mudanca direta")[0]!
          .split(" (esperado: ");
        expect(achado!.replace(h as string, md5)).toBe(esperado!.replace(/\)$/, ""));
        expect(await existem(t)).toEqual([false, false, false]);
        await comoDono(`${antes};`);
      }
      await t.aplicar(ARQ);
      expect(await existem(t)).toEqual([true, true, true]);
    });

    it("P3-1 da revisão 3: o marcador do envio 4 pelos nomes e pelos padrões dos argumentos, com o mesmo texto: com um padrão a mais, ou com um argumento renomeado, para (deriva_nina_telefone_regras), e nada nasce", async () => {
      const antes = await definicao(POS);
      expect(antes).toContain("p_conexao uuid)");
      // um padrão a mais (o create or replace aceita acrescentar)
      await comoDono(`${antes.replace("p_conexao uuid)", "p_conexao uuid DEFAULT NULL::uuid)")};`);
      let e = await t.erro(t.aplicar(ARQ), "deriva_nina_telefone_regras");
      expect(dica(e)).toContain(
        `${POS}: ${MD5_POS} | t v f u f 100 1000 search_path="" | ${RESULTADO_POS} | ${ARGS_POS.replace("(padroes: 0)", "(padroes: 1)")} | f f t`,
      );
      expect(await existem(t)).toEqual([false, false, false]);
      // um argumento renomeado (só recriando): o mesmo texto, o dono e os grants do envio 4
      await t.sql(`drop function public.${POS}`);
      await comoDono(
        `${antes.replace("(p_linha uuid,", "(p_linha_id uuid,")};
         revoke execute on function public.${POS} from public, anon, authenticated;
         grant execute on function public.${POS} to service_role;`,
      );
      e = await t.erro(t.aplicar(ARQ), "deriva_nina_telefone_regras");
      expect(dica(e)).toContain(
        `${POS}: ${MD5_POS} | t v f u f 100 1000 search_path="" | ${RESULTADO_POS} | ${ARGS_POS.replace("p_linha ", "p_linha_id ")} | f f t`,
      );
      expect(await existem(t)).toEqual([false, false, false]);
      // de volta como o envio 4 deixou: aplica
      await t.sql(`drop function public.${POS}`);
      await comoDono(
        `${antes};
         revoke execute on function public.${POS} from public, anon, authenticated;
         grant execute on function public.${POS} to service_role;`,
      );
      await t.aplicar(ARQ);
      expect(await existem(t)).toEqual([true, true, true]);
    });
  });

  describe("aplicar de novo e quem executa", () => {
    const t = usarBanco(comAdaptador);

    it(
      "aplicar duas vezes não muda nada: o texto, o dono e os grants",
      async () => {
        const antes = await catalogo(t);
        expect(antes.length).toBe(3);
        await t.aplicar(ARQ);
        await t.aplicar(ARQ);
        expect(await catalogo(t)).toEqual(antes);
      },
      TEMPO_TESTE,
    );

    it("a conferência do cabeçalho confere o resultado e os argumentos com os nomes: a função com o mesmo texto e os mesmos atributos e grants, mas com outro nome de argumento, sai 'deriva'", async () => {
      const sql = selectDoCabecalho(await readFile(ARQ, "utf8"));
      const [{ corpo }] = await t.sql(
        "select prosrc as corpo from pg_catalog.pg_proc where oid = 'public.telefone_gravar_gemeo(uuid, jsonb)'::regprocedure",
      );
      await t.sql("drop function public.telefone_gravar_gemeo(uuid, jsonb)");
      await t.db.exec("set role dono_app");
      try {
        await t.db.exec(
          `create function public.telefone_gravar_gemeo(p_outro uuid, p_sincronia jsonb) returns boolean
             language plpgsql security definer set search_path = '' as $c$${corpo as string}$c$;
           revoke execute on function public.telefone_gravar_gemeo(uuid, jsonb) from public, anon, authenticated;
           grant execute on function public.telefone_gravar_gemeo(uuid, jsonb) to service_role;`,
        );
      } finally {
        await t.db.exec("reset role");
      }
      expect(await t.sql(sql)).toEqual([
        { nome: "telefone_garantir_atende(uuid)", estado: "envio" },
        { nome: "telefone_gravar_gemeo(uuid, jsonb)", estado: "deriva" },
        { nome: "telefone_janela_prova(uuid, uuid)", estado: "envio" },
      ]);
    });

    it("só o service_role executa as três; anon e authenticated recebem 42501", async () => {
      const sem = "00000000-0000-4000-8000-0000000000ff";
      const chamadas = [
        ["select public.telefone_garantir_atende($1) as r", [sem]],
        ["select public.telefone_gravar_gemeo($1, '{}'::jsonb) as r", [sem]],
        ["select public.telefone_janela_prova($1, $1) as r", [sem]],
      ] as const;
      for (const [sql, args] of chamadas) {
        for (const papel of ["anon", "authenticated"] as const) {
          await t.erro(
            t.como(papel, null, (q) => q(sql, [...args])),
            "permission denied",
          );
        }
        await t.como("service_role", null, (q) => q(sql, [...args]));
      }
      const [r] = await t.como("service_role", null, (q) =>
        q("select public.telefone_janela_prova($1, $1) as r", [sem]),
      );
      expect(r!.r).toEqual({ telefones: [], ultimaFalaEm: null });
      await t.erro(
        t.como("service_role", null, (q) =>
          q("select public.telefone_gravar_gemeo(null, '{}'::jsonb)"),
        ),
        "argumento_invalido",
      );
    });
  });
});
