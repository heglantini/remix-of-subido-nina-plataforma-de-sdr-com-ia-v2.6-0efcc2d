// @vitest-environment node
// As corridas das reservas da IA do "Não entendi" e do "Melhorar" (spec,
// seção 6), no molde de consultora-corrida.test.ts. Reservas ao mesmo tempo, em várias conexões e
// soltas no mesmo instante (largadaJunta), nunca passam do teto da instalação nem do teto do membro,
// nem dão duas reservas no ar ao mesmo membro no mesmo uso; a reserva espera quem segura a trava do
// uso (e só a do uso dela); a que esperou nasce com o relógio de depois da espera (o prazo inteiro e
// o dia da gravação, mesmo que a espera atravesse a meia-noite: a virada de verdade, com o relógio
// controlado, está em ia-reservas.test.ts); e dois registros da mesma reserva gravam o custo uma vez.
// O PGlite tem uma sessão só e não as reproduz: este arquivo roda num PostgreSQL de verdade, só
// quando NINA_PG_URL aponta para um servidor descartável. Sem ele, ou sem os 2 envios
// nina_ia_reservas_* (na base ou em NINA_SQL_EXTRA), pula, com o motivo no título.
//
//   docker run --rm -d --name nina-ia-reservas-corrida -e POSTGRES_PASSWORD=x \
//     -p 127.0.0.1:55441:5432 postgres:17-alpine
//   NINA_PG_URL=postgres://postgres:x@127.0.0.1:55441/postgres \
//     NINA_SQL_EXTRA=<.../nina_ia_reservas_tabela.sql>,<.../nina_ia_reservas_funcoes.sql> \
//     npx vitest run src/test/banco/ia-reservas-corrida.test.ts
//
// Cria um banco novo com a imitação do Supabase, a base, as migrations ainda sem cópia e
// NINA_SQL_EXTRA (como o montar.ts faz no PGlite), e o apaga no fim.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

import { ARQ_IMITACAO, arquivosExtra, arquivosMigrations, conferirPg17, limparSql, TEMPO_TESTE } from "./montar";

const URL_PG = process.env["NINA_PG_URL"] ?? "";
const NOME_BANCO = `nina_ia_reservas_${process.pid}_${Date.now()}`;
const TETO = 300;
const TETO_MEMBRO = 100;
const chaveTrava = (uso: string) => `public.nina_ia_reservas:${uso}`;

/** A imitação com os papéis criados só se faltarem (eles valem para o servidor inteiro). */
function imitacaoIdempotente(texto: string): string {
  return texto.replace(
    /^create role ([a-z_]+) ([^;]*);/gm,
    (_m, nome: string, resto: string) =>
      `do $r$ begin if not exists (select 1 from pg_catalog.pg_roles where rolname = '${nome}') then create role ${nome} ${resto}; end if; end $r$;`,
  );
}

async function montar(): Promise<{ url: string; temReservas: boolean } | null> {
  if (!URL_PG) return null;
  const admin = postgres(URL_PG, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`create database ${NOME_BANCO}`);
  } finally {
    await admin.end();
  }
  const url = new URL(URL_PG);
  url.pathname = `/${NOME_BANCO}`;
  const db = postgres(url.toString(), { max: 1, onnotice: () => {} });
  try {
    await db.unsafe(imitacaoIdempotente(await readFile(ARQ_IMITACAO, "utf8")));
    for (const arq of [...(await arquivosMigrations()), ...arquivosExtra()]) {
      const texto = limparSql(await readFile(arq, "utf8"));
      conferirPg17(texto);
      await db.unsafe("set role dono_app");
      try {
        await db.unsafe(texto);
      } catch (e) {
        throw new Error(`${basename(arq)}: ${(e as Error).message}`);
      } finally {
        await db.unsafe("reset role");
      }
    }
    const [r] = await db`
      select to_regprocedure('public.nina_ia_reservar(uuid,text)') is not null
         and to_regprocedure('public.nina_ia_registrar(uuid,text,jsonb)') is not null as tem`;
    return { url: url.toString(), temReservas: Boolean(r?.["tem"]) };
  } finally {
    await db.end();
  }
}

const banco = await montar();

afterAll(async () => {
  if (!banco) return;
  const admin = postgres(URL_PG, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`drop database if exists ${NOME_BANCO} with (force)`);
  } finally {
    await admin.end();
  }
});

const motivoPula = !URL_PG
  ? "pulado: sem NINA_PG_URL, o endereço de um PostgreSQL descartável"
  : !banco?.temReservas
    ? "pulado: sem os envios nina_ia_reservas_* na base nem em NINA_SQL_EXTRA"
    : null;

describe.skipIf(Boolean(motivoPula))(
  `banco de verdade: as reservas da IA com chamadas ao mesmo tempo${motivoPula ? ` (${motivoPula})` : ""}`,
  { timeout: TEMPO_TESTE },
  () => {
    /** Conexões do servidor (service_role), em paralelo de verdade. */
    function servidor(max: number) {
      return postgres(banco!.url, { max, onnotice: () => {}, connection: { options: "-c role=service_role" } });
    }
    /** O superusuário (o cenário e a limpeza). */
    function dono() {
      return postgres(banco!.url, { max: 1, onnotice: () => {} });
    }

    async function limpar(sql: postgres.Sql) {
      await sql`delete from public.ia_chamadas where tipo::text in ('onboarding', 'consultora')`;
      await sql`delete from public.nina_ia_reservas`;
      await sql`delete from public.membros where email like 'corrida%'`;
    }

    async function membros(sql: postgres.Sql, n: number): Promise<string[]> {
      const linhas = await sql`
        insert into public.membros (nome, email, papel)
        select 'Corrida ' || i, 'corrida' || i || '@empresa.exemplo', 'atendente'
          from generate_series(1, ${n}::int) i
        returning id`;
      return linhas.map((l) => l["id"] as string);
    }

    /** Reservas já fechadas hoje (São Paulo), para gastar vagas sem chamar a reserva. */
    async function gastar(sql: postgres.Sql, n: number, uso: string, membro: string | null = null) {
      await sql`
        insert into public.nina_ia_reservas (membro_id, uso, dia, status, reservada_em, prazo_em, registrada_em, passos, tokens_entrada, tokens_saida)
        select ${membro}::uuid, ${uso}, (now() at time zone 'America/Sao_Paulo')::date, 'respondida',
               now() - interval '1 hour', now() - interval '59 minutes', now() - interval '58 minutes', 1, 1, 1
          from generate_series(1, ${n}::int)`;
    }

    async function reservar(srv: postgres.Sql, membro: string, uso: string) {
      return (await srv`select public.nina_ia_reservar(${membro}, ${uso}) as r`)[0]!["r"];
    }

    /** Espera até uma conexão parar numa trava consultiva (advisory); devolve o pid dela. */
    async function esperarTrava(su: postgres.Sql): Promise<number> {
      for (let i = 0; i < 150; i++) {
        const linhas = await su`
          select pid from pg_stat_activity
           where wait_event_type = 'Lock' and wait_event = 'advisory' and datname = current_database()`;
        if (linhas.length) return Number(linhas[0]!["pid"]);
        await new Promise((ok) => setTimeout(ok, 20));
      }
      throw new Error("ninguém parou na trava");
    }

    /**
     * A largada junta: segura a tabela em modo exclusive (as leituras passam, as gravações e o
     * "for update" esperam), dispara as chamadas, espera as n pararem numa trava (a da tabela ou a do
     * uso) e só então solta. Sem a trava do uso, todas leriam a mesma contagem antes de gravar; com
     * ela, cada uma lê o que a anterior gravou. O pool de quem dispara precisa de n conexões.
     */
    async function largadaJunta<T>(n: number, disparar: () => Promise<T>[]): Promise<T[]> {
      const segura = postgres(banco!.url, { max: 1, onnotice: () => {} });
      const olha = dono();
      let pendentes: Promise<T>[] = [];
      try {
        await segura.begin(async (tx) => {
          await tx`lock table public.nina_ia_reservas in exclusive mode`;
          pendentes = disparar();
          for (let i = 0; ; i++) {
            const [r] = await olha`
              select count(*)::int as n from pg_stat_activity
               where wait_event_type = 'Lock' and datname = current_database()`;
            if (r!["n"] >= n) break;
            if (i > 250) throw new Error(`só ${r!["n"]} de ${n} pararam numa trava`);
            await new Promise((ok) => setTimeout(ok, 20));
          }
        });
        return await Promise.all(pendentes);
      } finally {
        await Promise.allSettled(pendentes);
        await segura.end();
        await olha.end();
      }
    }

    it("a última vaga da instalação (conversa): 60 membros ao mesmo tempo com 30 vagas no dia; 30 entram, 30 esbarram no teto", async () => {
      const su = dono();
      const srv = servidor(60);
      try {
        await limpar(su);
        await gastar(su, TETO - 30, "conversa");
        const ids = await membros(su, 60);
        const rs = await largadaJunta(60, () => ids.map((id) => reservar(srv, id, "conversa")));
        const ok = rs.filter((r) => r.ok);
        expect(ok.length).toBe(30);
        expect(rs.filter((r) => !r.ok).every((r) => r.motivo === "teto")).toBe(true);
        // cada reserva aceita viu uma contagem diferente: restantes 29..0
        expect(ok.map((r) => r.restantes).sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, i) => i));
        const [n] = await su`
          select count(*)::int as n from public.nina_ia_reservas
           where uso = 'conversa' and dia = (now() at time zone 'America/Sao_Paulo')::date`;
        expect(n!["n"]).toBe(TETO);
      } finally {
        await limpar(su);
        await srv.end();
        await su.end();
      }
    });

    it("a última vaga da instalação (melhorar): 20 membros ao mesmo tempo com 1 vaga; 1 entra, 19 esbarram no teto", async () => {
      const su = dono();
      const srv = servidor(20);
      try {
        await limpar(su);
        await gastar(su, TETO - 1, "melhorar");
        const ids = await membros(su, 20);
        const rs = await largadaJunta(20, () => ids.map((id) => reservar(srv, id, "melhorar")));
        expect(rs.filter((r) => r.ok).map((r) => r.restantes)).toEqual([0]);
        expect(rs.filter((r) => !r.ok).map((r) => r.motivo)).toEqual(Array(19).fill("teto"));
        const [n] = await su`select count(*)::int as n from public.nina_ia_reservas where uso = 'melhorar'`;
        expect(n!["n"]).toBe(TETO);
      } finally {
        await limpar(su);
        await srv.end();
        await su.end();
      }
    });

    it("a última vaga do membro (melhorar): 10 reservas dele ao mesmo tempo com 1 vaga dele; 1 entra, 9 'ocupada'; registrada, vem teto_membro; nunca passa de 100", async () => {
      const su = dono();
      const srv = servidor(15);
      try {
        await limpar(su);
        const [eu, ...outros] = await membros(su, 6);
        await gastar(su, TETO_MEMBRO - 1, "melhorar", eu!);
        // os outros membros disputam ao mesmo tempo e não esbarram no teto dele
        const rs = await largadaJunta(15, () => [
          ...Array.from({ length: 10 }, () => reservar(srv, eu!, "melhorar")),
          ...outros.map((id) => reservar(srv, id, "melhorar")),
        ]);
        const meus = rs.slice(0, 10);
        expect(meus.filter((r) => r.ok).map((r) => r.restantes)).toEqual([0]);
        expect(meus.filter((r) => !r.ok).map((r) => r.motivo)).toEqual(Array(9).fill("ocupada"));
        expect(rs.slice(10).every((r) => r.ok)).toBe(true);
        const reserva = meus.find((r) => r.ok)!.reserva as string;
        await srv`select public.nina_ia_registrar(${reserva}, 'falhou', '[]'::jsonb)`;
        const depois = await Promise.all(Array.from({ length: 5 }, () => reservar(srv, eu!, "melhorar")));
        expect(depois.map((r) => r.motivo)).toEqual(Array(5).fill("teto_membro"));
        const [n] = await su`
          select count(*)::int as n from public.nina_ia_reservas where membro_id = ${eu!} and uso = 'melhorar'`;
        expect(n!["n"]).toBe(TETO_MEMBRO);
      } finally {
        await limpar(su);
        await srv.end();
        await su.end();
      }
    });

    it("o membro ocupado: 10 reservas do mesmo membro no mesmo uso ao mesmo tempo; uma entra, 9 dão 'ocupada'; no outro uso, ele segue", async () => {
      const su = dono();
      const srv = servidor(12);
      try {
        await limpar(su);
        const [id] = await membros(su, 1);
        const rs = await largadaJunta(11, () => [
          ...Array.from({ length: 10 }, () => reservar(srv, id!, "conversa")),
          reservar(srv, id!, "melhorar"),
        ]);
        const conversa = rs.slice(0, 10);
        expect(conversa.filter((r) => r.ok).length).toBe(1);
        expect(conversa.filter((r) => !r.ok).map((r) => r.motivo)).toEqual(Array(9).fill("ocupada"));
        // as recusadas trazem o prazo da que está no ar
        const prazo = conversa.find((r) => r.ok)!.prazo as string;
        expect(new Set(conversa.filter((r) => !r.ok).map((r) => Date.parse(r.prazo)))).toEqual(new Set([Date.parse(prazo)]));
        expect(rs[10]!.ok).toBe(true);
        const [n] = await su`select uso, count(*)::int as n from public.nina_ia_reservas group by uso order by uso`;
        expect(n!["uso"]).toBe("conversa");
        expect(n!["n"]).toBe(1);
      } finally {
        await limpar(su);
        await srv.end();
        await su.end();
      }
    });

    it("a reserva espera quem segura a trava do uso e, depois, lê o que ele gravou; a do outro uso não espera", async () => {
      const su = dono();
      const srv = servidor(2);
      const segura = postgres(banco!.url, { max: 1, onnotice: () => {} });
      try {
        await limpar(su);
        const [a, b] = await membros(su, 2);
        // 299 gastas: sobra uma vaga na conversa
        await gastar(su, TETO - 1, "conversa");
        let pidEspera = 0;
        let espera: postgres.PendingQuery<postgres.Row[]> | null = null;
        await segura.begin(async (tx) => {
          await tx`select pg_advisory_xact_lock(hashtextextended(${chaveTrava("conversa")}, 0))`;
          // quem segura a trava grava a última vaga (como uma reserva em andamento)
          await tx`
            insert into public.nina_ia_reservas (membro_id, uso, dia, reservada_em, prazo_em)
            values (${a!}, 'conversa', (now() at time zone 'America/Sao_Paulo')::date, now(), now() + interval '1 minute')`;
          espera = srv`select pg_backend_pid() as pid, public.nina_ia_reservar(${b!}, 'conversa') as r`.execute();
          pidEspera = await esperarTrava(su);
          // o melhorar tem outra trava: passa enquanto a da conversa está presa
          const outro = postgres(banco!.url, {
            max: 1,
            onnotice: () => {},
            connection: { options: "-c role=service_role" },
          });
          try {
            const r = await reservar(outro, b!, "melhorar");
            expect(r.ok).toBe(true);
          } finally {
            await outro.end();
          }
        });
        // o commit solta a trava: a reserva segue e lê a vaga gravada
        const [r] = await espera!;
        expect(Number(r!["pid"])).toBe(pidEspera);
        expect(r!["r"]).toMatchObject({ ok: false, motivo: "teto" });
      } finally {
        await limpar(su);
        await segura.end();
        await srv.end();
        await su.end();
      }
    });

    it("a virada do dia enquanto espera a trava: a reserva que esperou nasce com o relógio, o dia e o prazo de depois da espera", async () => {
      const su = dono();
      const srv = servidor(1);
      const segura = postgres(banco!.url, { max: 1, onnotice: () => {} });
      try {
        await limpar(su);
        const [id] = await membros(su, 1);
        let espera: postgres.PendingQuery<postgres.Row[]> | null = null;
        let solta = 0;
        await segura.begin(async (tx) => {
          await tx`select pg_advisory_xact_lock(hashtextextended(${chaveTrava("melhorar")}, 0))`;
          // now() é o começo da transação de quem espera: o instante de antes da espera
          espera = srv`select now() as inicio, public.nina_ia_reservar(${id!}, 'melhorar') as r`.execute();
          await esperarTrava(su);
          // a espera dura 1,5 s: com o now(), a reserva nasceria 1,5 s velha e, perto da meia-noite,
          // no dia de antes
          await tx`select pg_sleep(1.5)`;
          const [c] = await tx`select clock_timestamp() as c`;
          solta = (c!["c"] as Date).getTime();
        });
        const [r] = await espera!;
        const inicio = (r!["inicio"] as Date).getTime();
        const reserva = r!["r"].reserva as string;
        const [l] = await su`
          select reservada_em, prazo_em, extract(epoch from (prazo_em - reservada_em))::int as s,
                 dia::text as dia, ((reservada_em at time zone 'America/Sao_Paulo')::date)::text as dia_sp
            from public.nina_ia_reservas where id = ${reserva}`;
        expect((l!["reservada_em"] as Date).getTime()).toBeGreaterThanOrEqual(solta);
        expect((l!["reservada_em"] as Date).getTime() - inicio).toBeGreaterThanOrEqual(1400);
        expect(l!["s"]).toBe(60);
        expect(l!["dia"]).toBe(l!["dia_sp"]);
        expect(Math.abs(Date.parse(r!["r"].prazo) - (l!["prazo_em"] as Date).getTime())).toBeLessThan(2);
      } finally {
        await limpar(su);
        await segura.end();
        await srv.end();
        await su.end();
      }
    });

    it("dois registros da mesma reserva ao mesmo tempo: um grava, o outro é repetida; o custo entra uma vez", async () => {
      const su = dono();
      const srv = servidor(4);
      try {
        await limpar(su);
        const [id] = await membros(su, 1);
        for (const [uso, tipo] of [
          ["conversa", "onboarding"],
          ["melhorar", "consultora"],
        ] as const) {
          const { reserva } = await reservar(srv, id!, uso);
          const chamadas = [1, 2].map((passo) => ({
            provedor: "anthropic",
            modelo: "claude-haiku-teste",
            passo,
            tokens_entrada: 100,
            tokens_saida: null,
            custo_usd: null,
            custo_origem: "sem_preco",
          }));
          const vs = await largadaJunta(3, () =>
            [0, 1, 2].map(
              async () =>
                (await srv`select public.nina_ia_registrar(${reserva}, 'respondida', ${srv.json(chamadas)}) as v`)[0]!["v"],
            ),
          );
          expect(vs.map((v) => v.repetida).sort()).toEqual([false, true, true]);
          const [n] = await su`select count(*)::int as n from public.ia_chamadas where tipo::text = ${tipo}`;
          expect(n!["n"]).toBe(2);
          const [p] = await su`select status, passos, tokens_entrada, tokens_saida from public.nina_ia_reservas where id = ${reserva}`;
          expect([p!["status"], p!["passos"], p!["tokens_entrada"], p!["tokens_saida"]]).toEqual(["respondida", 2, 200, 0]);
        }
      } finally {
        await limpar(su);
        await srv.end();
        await su.end();
      }
    });
  },
);
