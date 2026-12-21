// @vitest-environment node
// O número na telefonia (spec, seção 8.2, e a Y2): a telefone_numero_discavel (a
// borda) contra a tabela de casos da discagem (telefone-numeros-casos.ts), a mesma do
// numeroParaDiscar do servidor, e a telefone_canonico (o número guardado) contra a tabela dela.
import { describe, it } from "vitest";

import { montarBase, TEMPO_TESTE, usarBanco } from "./montar";
import { temTelefonia } from "./telefone-comum";
import { CASOS_CANONICO, CASOS_DISCAGEM } from "./telefone-numeros-casos";

const base = await montarBase();

describe("banco: a tabela de casos da discagem", () => {
  it("cada entrada aparece uma vez, e a forma canônica é só dígitos de um número do Brasil", () => {
    const vistos = new Set<string>();
    for (const c of CASOS_DISCAGEM) {
      if (vistos.has(c.entrada)) throw new Error(`caso repetido: ${JSON.stringify(c.entrada)}`);
      vistos.add(c.entrada);
      if (c.canonica !== null && !/^55[1-9]{2}(9[0-9]{8}|[2-5][0-9]{7})$/.test(c.canonica))
        throw new Error(`forma canônica fora do formato: ${JSON.stringify(c)}`);
    }
    for (const motivo of ["fora_do_brasil", "numero_invalido"])
      if (!CASOS_DISCAGEM.some((c) => c.canonica === null && c.motivo === motivo))
        throw new Error(`sem caso com o motivo ${motivo}`);
  });

  it("a tabela do número guardado: cada um uma vez, e a forma canônica é do Brasil", () => {
    const vistos = new Set<string>();
    for (const c of CASOS_CANONICO) {
      if (vistos.has(c.guardado)) throw new Error(`caso repetido: ${JSON.stringify(c.guardado)}`);
      vistos.add(c.guardado);
      if (c.canonica !== null && !/^55[1-9]{2}(9[0-9]{8}|[2-5][0-9]{7})$/.test(c.canonica))
        throw new Error(`forma canônica fora do formato: ${JSON.stringify(c)}`);
    }
  });
});

describe.skipIf(!temTelefonia(base))(
  "banco: telefone_numero_discavel",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    it("devolve a forma canônica de cada caso da tabela (nulo nas recusas)", async () => {
      const erros: string[] = [];
      for (const c of CASOS_DISCAGEM) {
        const [{ n }] = await t.sql("select public.telefone_numero_discavel($1) as n", [c.entrada]);
        if (n !== c.canonica)
          erros.push(
            `${JSON.stringify(c.entrada)}: esperado ${String(c.canonica)}, veio ${String(n)}`,
          );
      }
      if (erros.length) throw new Error(erros.join("\n"));
    });

    it("nulo dá nulo, e a forma canônica não muda se passar de novo", async () => {
      const [{ n }] = await t.sql("select public.telefone_numero_discavel(null) as n");
      t.igual(n, null);
      for (const c of CASOS_DISCAGEM) {
        if (c.canonica === null) continue;
        const [{ d }] = await t.sql("select public.telefone_numero_discavel($1) as d", [
          c.canonica,
        ]);
        t.igual(d, c.canonica, `de novo: ${c.canonica}`);
      }
    });

    it("só o servidor executa (service_role), e é imutável", async () => {
      const [p] = await t.sql(
        `select p.provolatile as vol,
              has_function_privilege('service_role', p.oid, 'execute') as servico,
              has_function_privilege('authenticated', p.oid, 'execute') as membro,
              has_function_privilege('anon', p.oid, 'execute') as anonimo
         from pg_proc p where p.oid = 'public.telefone_numero_discavel(text)'::regprocedure`,
      );
      t.igual([p.vol, p.servico, p.membro, p.anonimo], ["i", true, false, false]);
    });
  },
);

describe.skipIf(!temTelefonia(base))(
  "banco: telefone_canonico (o número guardado, Y2)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    it("devolve a forma canônica de cada caso da tabela (nulo no resto), e a forma canônica não muda se passar de novo", async () => {
      const erros: string[] = [];
      for (const c of CASOS_CANONICO) {
        const [{ n }] = await t.sql("select public.telefone_canonico($1) as n", [c.guardado]);
        if (n !== c.canonica)
          erros.push(
            `${JSON.stringify(c.guardado)}: esperado ${String(c.canonica)}, veio ${String(n)}`,
          );
        if (c.canonica !== null) {
          const [{ d }] = await t.sql("select public.telefone_canonico($1) as d", [c.canonica]);
          if (d !== c.canonica) erros.push(`de novo: ${c.canonica} veio ${String(d)}`);
        }
      }
      const [{ n }] = await t.sql("select public.telefone_canonico(null) as n");
      if (n !== null) erros.push(`nulo: veio ${String(n)}`);
      if (erros.length) throw new Error(erros.join("\n"));
    });

    it("nunca põe o 55: nenhum caso da discagem sem o 55 na frente tem forma canônica guardada", async () => {
      const erros: string[] = [];
      for (const c of CASOS_DISCAGEM) {
        if (c.entrada.startsWith("55")) continue;
        const [{ n }] = await t.sql("select public.telefone_canonico($1) as n", [c.entrada]);
        if (n !== null) erros.push(`${JSON.stringify(c.entrada)}: veio ${String(n)}`);
      }
      if (erros.length) throw new Error(erros.join("\n"));
    });

    it("interna (ninguém executa direto) e imutável", async () => {
      const [p] = await t.sql(
        `select p.provolatile as vol,
              has_function_privilege('service_role', p.oid, 'execute') as servico,
              has_function_privilege('authenticated', p.oid, 'execute') as membro,
              has_function_privilege('anon', p.oid, 'execute') as anonimo
         from pg_proc p where p.oid = 'public.telefone_canonico(text)'::regprocedure`,
      );
      t.igual([p.vol, p.servico, p.membro, p.anonimo], ["i", false, false, false]);
    });
  },
);
