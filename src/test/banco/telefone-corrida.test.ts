// @vitest-environment node
// As corridas da telefonia (spec, seções 7.0 e 15): a ordem das travas entre
// a reserva da saída e a desativação da linha, a marca de "não ligar" e a reserva, o início da
// entrada repetido, dois pedidos para o último lugar do teto do canal, dois Atender com a mesma
// revisão, a decisão do texto depois no meio do pós-chamada, dois prender do destino na mesma
// rodada (W9), as duas primeiras ligações do mesmo número sem ficha (Y7), dois pós da mesma
// ligação ao mesmo tempo (Y5) e as da revisão 1 do PR 1: o reenvio do pós contra o worker (P1-2), a
// reconferência contra o fechamento e a confirmação (P1-3), o pós contra a confirmação (P1-4) e o
// prender contra a exclusão da conexão (P1-5); as da revisão 2: o pós (o reenvio e o inicial)
// contra a exclusão da conexão do texto (P1-11); as da AA2: a desativação da linha contra o
// fechamento da ligação presa pelas presas, e a desativação e o Atender contra o pós que já trava a
// linha e o agente pelas chaves estrangeiras da ligação (a segunda gravação dela na mesma transação
// as refaz); e as da revisão 3: o reenvio que grava o id real contra a exclusão da conexão do texto
// (P1-14), o pós contra a exclusão do agente, o fechamento sem prova contra a confirmação (P1-15) e
// o pós tardio contra a exclusão final da linha, nos dois sentidos (P1-13); e a da P2-15: a
// renovação da ativação contra a desativação com o carimbo esperado; e as do envio 5 (as RPCs do
// adaptador): a escrita do gêmeo contra a desmontagem (desvio 111) e contra as esperas em que a vez
// vence (desvio 120: as travas, o for key share no agente e o índice único), e a garantia de quem
// atende contra o Atender de outro pedido (P2-2 da revisão do adaptador). Quem chega no meio
// espera a trava do outro e depois
// vê o que ele gravou; só a prévia da janela do Ligar (P2-11) não espera ninguém. Um deadlock
// (40P01) ou uma chave estrangeira quebrada (23503) é falha.
// O PGlite tem uma sessão só e não as reproduz: este arquivo roda num PostgreSQL de verdade, só
// quando NINA_PG_URL aponta para um servidor descartável (como o modo-teste-corrida.test.ts). Sem
// ela, ou sem os 4 envios da telefonia (em NINA_SQL_EXTRA ou na base), pula.
//
//   docker run --rm -d --name nina-telefone-corrida -e POSTGRES_PASSWORD=x \
//     -p 127.0.0.1:55434:5432 postgres:17-alpine
//   NINA_PG_URL=postgres://postgres:x@127.0.0.1:55434/postgres \
//     NINA_SQL_EXTRA=<os 4 envios> npx vitest run src/test/banco/telefone-corrida.test.ts
//
// Cria um banco novo com a imitação do Supabase, a base, as migrations ainda sem cópia e
// NINA_SQL_EXTRA (como o montar.ts faz no PGlite), e o apaga no fim.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  ARQ_IMITACAO,
  arquivosExtra,
  arquivosMigrations,
  conferirPg17,
  limparSql,
  TEMPO_TESTE,
} from "./montar";

const URL_PG = process.env["NINA_PG_URL"] ?? "";
const NOME_BANCO = `nina_telefone_${process.pid}_${Date.now()}`;

/** A imitação com os papéis criados só se faltarem (eles valem para o servidor inteiro). */
function imitacaoIdempotente(texto: string): string {
  return texto.replace(
    /^create role ([a-z_]+) ([^;]*);/gm,
    (_m, nome: string, resto: string) =>
      `do $r$ begin if not exists (select 1 from pg_catalog.pg_roles where rolname = '${nome}') then create role ${nome} ${resto}; end if; end $r$;`,
  );
}

async function montar(): Promise<{
  url: string;
  temTelefonia: boolean;
  temAdaptador: boolean;
  temFichaWhatsapp: boolean;
} | null> {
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
      select to_regprocedure('public.telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)') is not null
         and to_regprocedure('public.devolver_para_nina(uuid)') is not null
         and coalesce((select p.prosrc like '%canal = ''telefone''%' from pg_catalog.pg_proc p
                        where p.oid = to_regprocedure('public.ligacao_teto(timestamptz, uuid)')), false)
           as tem,
             to_regprocedure('public.telefone_gravar_gemeo(uuid, jsonb)') is not null as adaptador,
             to_regprocedure('public.contato_do_whatsapp_ficha(jsonb)') is not null as ficha`;
    return {
      url: url.toString(),
      temTelefonia: Boolean(r?.["tem"]),
      temAdaptador: Boolean(r?.["adaptador"]),
      temFichaWhatsapp: Boolean(r?.["ficha"]),
    };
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

describe.skipIf(!banco?.temTelefonia)(
  "banco de verdade: as corridas da telefonia",
  { timeout: TEMPO_TESTE },
  () => {
    let seq = 0;
    const abertas: postgres.Sql[] = [];
    let su: postgres.Sql;
    let cx: string;
    let linha: string;
    let agente: string;
    let mAdmin: string;

    /** Uma conexão nova: como service_role, ou, sem papel, como o superusuário. */
    function conectar(comoServidor = true) {
      const sql = postgres(banco!.url, {
        max: 1,
        onnotice: () => {},
        ...(comoServidor ? { connection: { options: "-c role=service_role" } } : {}),
      });
      abertas.push(sql);
      return sql;
    }

    beforeAll(async () => {
      su = conectar(false);
      const email = `admin-${randomUUID()}@empresa.exemplo`;
      const [u] = await su`
        insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
        values (${email}, '{"nome": "Admin"}'::jsonb, now()) returning id`;
      const [m] = await su`
        insert into public.membros (user_id, nome, email, papel)
        values (${u!["id"]}, 'Admin', ${email}, 'admin')
        on conflict (user_id) do update set papel = 'admin', ativo = true
        returning id`;
      mAdmin = m!["id"] as string;
      const [c] = await su`
        insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em, parametros)
        values ('meta', 'Corrida', ${`corrida-${randomUUID()}`}, true, 'conectada',
                now() - interval '1 day', '{"ligacoes": {"situacao": "ativa"}}'::jsonb)
        returning id`;
      cx = c!["id"] as string;
      await su`update public.configuracao
                  set onboarding_concluido_em = now() - interval '1 day',
                      ligacoes_simultaneas = 200, ligacoes_por_dia = 10000, ligacoes_por_contato = 100
                where id = 1`;
      const [l] = await su`
        insert into public.linhas_telefone (provedor, numero, id_externo, situacao, nome_empresa,
                                            saida_ligada, teto_diario, tentativas_por_contato, parametros)
        values ('twilio', '554830000000', 'phnum_corrida', 'ativa', 'Empresa', true, 500, 5,
                '{"versao": 1, "atualizadaEm": "2026-12-01T12:00:00.000Z"}'::jsonb)
        returning id`;
      linha = l!["id"] as string;
      const [a] = await su`
        insert into public.ligacao_agentes (nome, atende, id_externo, linha_id_externo)
        values ('Nina', true, 'agent_wa_c', 'agent_tel_c') returning id`;
      agente = a!["id"] as string;
      // o horário de ligar sempre aberto (a função de verdade depende da hora em que roda)
      await su.unsafe(`create or replace function public.telefone_no_horario(
                         p_semana_inicio smallint, p_semana_fim smallint, p_sabado_inicio smallint,
                         p_sabado_fim smallint, p_instante timestamptz)
                       returns boolean language sql stable set search_path = '' as $f$ select true $f$`);
    });

    // cada caso fecha as conexões dele, menos a do superusuário (com todas abertas até o fim do
    // arquivo, as corridas em paralelo passavam do max_connections do servidor)
    afterEach(async () => {
      const doCaso = abertas.splice(0).filter((s) => s !== su);
      abertas.push(su);
      await Promise.all(doCaso.map((s) => s.end({ timeout: 1 })));
    });

    afterAll(async () => {
      await Promise.all(abertas.map((s) => s.end({ timeout: 1 })));
    });

    /** Um celular novo, na forma discável (55 + 48 + 9 + 8 dígitos). */
    const fone = () => {
      seq += 1;
      return `55489${String(10000000 + seq * 7919 + Math.floor(Math.random() * 1000)).slice(-8)}`;
    };

    /** O lead escreve pelo WhatsApp (a conversa com fala anterior, para a reserva da saída). */
    async function leadWa(sv: postgres.Sql | postgres.TransactionSql, tel: string) {
      seq += 1;
      const [r] = await sv`
        select * from public.registrar_entrada(${cx}, ${sv.json([{ tipo: "telefone", valor: tel }])},
                                               'Lead', ${sv.json({
                                                 id_externo: `w-tel-${seq}-${randomUUID()}`,
                                                 tipo: "texto",
                                                 texto: "oi",
                                                 momento: new Date().toISOString(),
                                               })})`;
      return r!["conversa_id"] as string;
    }

    const reservar = (sql: postgres.Sql | postgres.TransactionSql, conversa: string, tel: string) =>
      sql`select * from public.telefone_iniciar_saida(${conversa}, ${agente}, 'Retomar', ${tel})`;

    const entrar = (sql: postgres.Sql | postgres.TransactionSql, tel: string, ext: string) =>
      sql`select * from public.telefone_iniciar_entrada(${linha}, ${tel}, 'Lead', ${ext}, ${agente}, null, true)`;

    async function pidDe(sql: postgres.Sql) {
      const [r] = await sql`select pg_backend_pid() as pid`;
      return Number(r!["pid"]);
    }

    /** A outra conexão para numa trava ("esperando:<evento>") ou termina sem parar ("terminou"). */
    async function esperouOuTerminou(pid: number, chamada: Promise<unknown>) {
      let fim = false;
      void chamada.then(
        () => (fim = true),
        () => (fim = true),
      );
      for (let i = 0; i < 150; i++) {
        if (fim) return "terminou";
        const [r] =
          await su`select wait_event_type, wait_event from pg_stat_activity where pid = ${pid}`;
        if (r?.["wait_event_type"] === "Lock") return `esperando:${String(r["wait_event"])}`;
        await new Promise((ok) => setTimeout(ok, 20));
      }
      return "nada";
    }

    /** Uma transação que fica aberta até liberar(): devolve a promessa do fim e o liberar. */
    function segurar<T>(sql: postgres.Sql, fn: (tx: postgres.TransactionSql) => Promise<T>) {
      let liberar!: () => void;
      const solta = new Promise<void>((ok) => (liberar = ok));
      let pronto!: () => void;
      const dentro = new Promise<void>((ok) => (pronto = ok));
      const fim = sql.begin(async (tx) => {
        const r = await fn(tx);
        pronto();
        await solta;
        return r;
      });
      void fim.catch(() => pronto());
      return { fim, liberar, dentro };
    }

    /** O deadlock (40P01) e a chave estrangeira quebrada (23503) são falhas da corrida, com nome. */
    async function semFalhaDeTrava<T>(p: Promise<T>): Promise<T> {
      try {
        return await p;
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === "40P01" || code === "23503")
          throw new Error(
            `a corrida falhou com ${code} (${code === "40P01" ? "deadlock" : "chave estrangeira"}): ${(e as Error).message}`,
          );
        throw e;
      }
    }

    /**
     * Como a segurar, com um segundo passo na mesma transação depois de liberar() (o worker que já
     * travou a conversa e então pega as rodadas). Devolve os dois resultados.
     */
    function segurarEDepois<T, U>(
      sql: postgres.Sql,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
      depois: (tx: postgres.TransactionSql) => Promise<U>,
    ) {
      let liberar!: () => void;
      const solta = new Promise<void>((ok) => (liberar = ok));
      let pronto!: () => void;
      const dentro = new Promise<void>((ok) => (pronto = ok));
      const fim = sql.begin(async (tx) => {
        const r = await fn(tx);
        pronto();
        await solta;
        return [r, await depois(tx)] as [T, U];
      });
      void fim.catch(() => pronto());
      return { fim, liberar, dentro };
    }

    /** A outra chamada começa com a primeira travada no meio; devolve o estado e os dois fins. */
    async function corrida<A, B>(
      primeira: { fim: Promise<A>; liberar: () => void; dentro: Promise<void> },
      outra: postgres.Sql,
      chamar: (sql: postgres.Sql) => Promise<B>,
    ): Promise<{ estado: string; a: A; b: B }> {
      await primeira.dentro;
      const pid = await pidDe(outra);
      const p = chamar(outra);
      const estado = await esperouOuTerminou(pid, p);
      // a trava que a outra esperou, na saída do teste (a prova de que a corrida aconteceu)
      console.info(`a outra chamada: ${estado}`);
      primeira.liberar();
      const [a, b] = await semFalhaDeTrava(Promise.all([primeira.fim, p]));
      return { estado, a: a as A, b };
    }

    it("o aceite pelo ramal espera o Assumir do Chat e respeita o outro atendente", async () => {
      const tel = fone();
      const ext = `conv_ramal_${randomUUID()}`;
      const [e] = await entrar(su, tel, ext);
      const lig = e!["ligacao_id"] as string;
      const cid = e!["conversa_id"] as string;
      const [responsavel] = await su`select user_id from public.membros where id=${mAdmin}`;
      const email = `ramal-${randomUUID()}@empresa.exemplo`;
      const [u] = await su`insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
           values (${email}, '{"nome":"Equipe"}'::jsonb,now()) returning id`;
      const [m] = await su`insert into public.membros(user_id,nome,email,papel)
          values(${u!["id"]},'Equipe',${email},'atendente') on conflict(user_id) do update set ativo=true returning id`;
      const aba = randomUUID(),
        toque = randomUUID();
      const hash = (s: string) => createHash("sha256").update(s).digest("hex");
      await su`select public.ligacao_passar_para_equipe(${lig})`;
      const [antes] = await su`select parametros from public.linhas_telefone where id=${linha}`;
      try {
        await su`update public.linhas_telefone set provedor='sip',preset='zadarma',
             parametros=parametros||jsonb_build_object('transferencia','navegador',
             'presencaRamal',jsonb_build_object('estado','ocupado','aba',${hash(aba)}::text,'toque',${toque}::uuid,
             'ate',${Date.now() + 45000}::bigint,'reservadoAte',${Date.now() + 45000}::bigint,'pedido',jsonb_build_object(
             'membro',${mAdmin}::uuid,'ligacao',${lig}::uuid,'desde',(select atualizado_em from public.ligacoes where id=${lig}))))
             where id=${linha}`;
        // A saída da IA não encerra a espera nem deixa a ligação ativa para outra prova.
        await su`select * from public.ligacao_encerrar(${ext}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
        const usuario = async (tx: postgres.TransactionSql, uid: string) => {
          await tx`set local role authenticated`;
          await tx`select set_config('request.jwt.claim.sub',${uid},true),
            set_config('request.jwt.claims',${JSON.stringify({ sub: uid, role: "authenticated" })},true)`;
        };
        const r = await corrida(
          segurar(conectar(false), async (tx) => {
            await usuario(tx, u!["id"] as string);
            return tx`select public.assumir_conversa(${cid})`;
          }),
          conectar(false),
          (sql) =>
            sql.begin(async (tx) => {
              await usuario(tx, responsavel!["user_id"] as string);
              const [x] =
                await tx`select public.telefone_assumir_ramal(${linha},${aba},${toque},${hash(toque + ":" + tel)}) as ok`;
              return x!["ok"];
            }),
        );
        expect(r.estado).toMatch(/^esperando:/);
        expect(r.b).toBe(false);
        const [atual] = await su`select responsavel_id from public.conversas where id=${cid}`;
        expect(atual!["responsavel_id"]).toBe(m!["id"]);
      } finally {
        await su`update public.linhas_telefone set provedor='twilio',preset=null,parametros=${antes!["parametros"]} where id=${linha}`;
      }
    });

    it("reserva × desativação: a desativação espera a reserva e a vê (em_andamento); a reserva que chega depois vê a linha desativando", async () => {
      const a = conectar();
      const b = conectar();
      const tel = fone();
      const conversa = await leadWa(a, tel);
      const r1 = await corrida(
        segurar(a, (tx) => reservar(tx, conversa, tel)),
        b,
        (sql) => sql`select public.telefone_linha_desativar(${linha}) as m`,
      );
      expect(r1.estado).toMatch(/^esperando:/);
      expect(r1.a[0]!["permitida"]).toBe(true);
      expect(r1.b[0]!["m"]).toBe("em_andamento");
      await su`update public.ligacoes set status = 'nao_completada', encerrada_em = now()
                where id = ${r1.a[0]!["ligacao_id"]}`;
      // ao contrário: a desativação no meio, a reserva espera e recusa
      const r2 = await corrida(
        segurar(a, (tx) => tx`select public.telefone_linha_desativar(${linha}) as m`),
        b,
        (sql) => reservar(sql, conversa, tel),
      );
      expect(r2.estado).toMatch(/^esperando:/);
      expect(r2.a[0]!["m"]).toBe("desativando");
      expect([r2.b[0]!["permitida"], r2.b[0]!["motivo"]]).toEqual([false, "sem_linha"]);
      await su`update public.linhas_telefone set situacao = 'ativa' where id = ${linha}`;
    });

    it("marca × reserva: a reserva espera a marca e recusa (nao_ligar); a marca que chega no meio da reserva espera, e a reconferência a vê", async () => {
      const a = conectar();
      const b = conectar();
      const tel = fone();
      const conversa = await leadWa(a, tel);
      const r1 = await corrida(
        segurar(
          a,
          (tx) =>
            tx`select public.telefone_oposicao_marcar(${tel}, 'equipe', null, ${mAdmin}) as r`,
        ),
        b,
        (sql) => reservar(sql, conversa, tel),
      );
      expect(r1.estado).toBe("esperando:advisory");
      expect(r1.a[0]!["r"]).toBe("marcada");
      expect(r1.b[0]!["motivo"]).toBe("nao_ligar");
      await su`select public.telefone_oposicao_liberar(${tel}, ${mAdmin})`;
      const r2 = await corrida(
        segurar(a, (tx) => reservar(tx, conversa, tel)),
        b,
        (sql) =>
          sql`select public.telefone_oposicao_marcar(${tel}, 'equipe', null, ${mAdmin}) as r`,
      );
      expect(r2.estado).toBe("esperando:advisory");
      expect(r2.a[0]!["permitida"]).toBe(true);
      expect(r2.b[0]!["r"]).toBe("marcada");
      const [p] = await b`select public.telefone_pode_discar(${r2.a[0]!["ligacao_id"]}) as m`;
      expect(p!["m"]).toBe("nao_ligar");
      await su`update public.ligacoes set status = 'nao_completada', encerrada_em = now()
                where id = ${r2.a[0]!["ligacao_id"]}`;
    });

    it("a entrada repetida ao mesmo tempo: a segunda espera e devolve a mesma ligação; uma ficha, uma bolha", async () => {
      const a = conectar();
      const b = conectar();
      const tel = fone();
      const ext = `conv_rep_${randomUUID()}`;
      const r = await corrida(
        segurar(a, (tx) => entrar(tx, tel, ext)),
        b,
        (sql) => entrar(sql, tel, ext),
      );
      expect(r.estado).toBe("esperando:advisory");
      expect(r.a[0]!["permitida"]).toBe(true);
      expect([r.b[0]!["ligacao_id"], r.b[0]!["conversa_id"], r.b[0]!["permitida"]]).toEqual([
        r.a[0]!["ligacao_id"],
        r.a[0]!["conversa_id"],
        true,
      ]);
      const [n] = await su`
        select (select count(*)::int from public.ligacoes where id_externo = ${ext}) as ligacoes,
               (select count(*)::int from public.mensagens where id_externo = ${`ligacao:${ext}`}) as bolhas,
               (select count(*)::int from public.contato_identificadores where valor = ${tel}) as fichas`;
      expect([n!["ligacoes"], n!["bolhas"], n!["fichas"]]).toEqual([1, 1, 1]);
      await su`select * from public.ligacao_encerrar(${ext}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
    });

    it("dois pedidos para o último lugar do teto do canal: um reserva, o outro espera e recusa (limite_da_linha)", async () => {
      const a = conectar();
      const b = conectar();
      const t1 = fone();
      const t2 = fone();
      const c1 = await leadWa(a, t1);
      const c2 = await leadWa(a, t2);
      await su`update public.linhas_telefone
                  set teto_diario = (select count(*) + 1 from public.ligacoes l
                                      where l.canal = 'telefone' and l.direcao = 'saida'
                                        and l.iniciada_em >= ((now() at time zone 'America/Sao_Paulo')::date)::timestamp
                                                             at time zone 'America/Sao_Paulo')
                where id = ${linha}`;
      const antes =
        await su`select count(*)::int as n from public.ligacoes where canal = 'telefone'`;
      const r = await corrida(
        segurar(a, (tx) => reservar(tx, c1, t1)),
        b,
        (sql) => reservar(sql, c2, t2),
      );
      expect(r.estado).toBe("esperando:advisory");
      expect(r.a[0]!["permitida"]).toBe(true);
      expect([r.b[0]!["permitida"], r.b[0]!["motivo"]]).toEqual([false, "limite_da_linha"]);
      const depois =
        await su`select count(*)::int as n from public.ligacoes where canal = 'telefone'`;
      expect(depois[0]!["n"]).toBe((antes[0]!["n"] as number) + 1);
      await su`update public.ligacoes set status = 'nao_completada', encerrada_em = now()
                where id = ${r.a[0]!["ligacao_id"]}`;
      await su`update public.linhas_telefone set teto_diario = 500 where id = ${linha}`;
    });

    it("dois Atender com a mesma revisão: o segundo espera a linha e recusa (revisao_mudou); um só atende", async () => {
      const a = conectar();
      const b = conectar();
      const [x] = await su`
        insert into public.ligacao_agentes (nome, id_externo, linha_id_externo)
        values ('Ana', ${`agent_wa_${randomUUID()}`}, ${`agent_tel_${randomUUID()}`}) returning id`;
      const [y] = await su`
        insert into public.ligacao_agentes (nome, id_externo, linha_id_externo)
        values ('Bia', ${`agent_wa_${randomUUID()}`}, ${`agent_tel_${randomUUID()}`}) returning id`;
      const [lt] =
        await su`select parametros ->> 'atualizadaEm' as rev from public.linhas_telefone where id = ${linha}`;
      const rev = lt!["rev"] as string;
      const r = await corrida(
        segurar(a, (tx) => tx`select public.telefone_atender(${x!["id"]}, ${rev}) as m`),
        b,
        (sql) => sql`select public.telefone_atender(${y!["id"]}, ${rev}) as m`,
      );
      expect(r.estado).toMatch(/^esperando:/);
      expect([r.a[0]!["m"], r.b[0]!["m"]]).toEqual(["ok", "revisao_mudou"]);
      const atendem = await su`select id from public.ligacao_agentes where atende`;
      expect(atendem.map((z) => z["id"])).toEqual([x!["id"]]);
      const [lt2] = await su`select parametros from public.linhas_telefone where id = ${linha}`;
      expect((lt2!["parametros"] as Record<string, unknown>)["atendePendente"]).toBe(true);
    });

    it("telefone_depois × ligacao_encerrar: a decisão no meio do pós espera a ligação e a vê concluída (armada); ao contrário, o pós repetido espera e nada se cruza", async () => {
      const a = conectar();
      const b = conectar();
      const tel = fone();
      // o lead escreveu pela Meta (a prova da janela, P1-1)
      await leadWa(a, tel);
      const ext = `conv_dep_${randomUUID()}`;
      const [e] = await entrar(a, tel, ext);
      expect(e!["permitida"]).toBe(true);
      const r1 = await corrida(
        segurar(
          a,
          (tx) =>
            tx`select * from public.ligacao_encerrar(${ext}, 'concluida', now(), 95, null, null, '[]'::jsonb, null)`,
        ),
        b,
        (sql) => sql`select public.telefone_depois(${e!["ligacao_id"]}, true, ${cx}) as r`,
      );
      expect(r1.estado).toMatch(/^esperando:/);
      expect(r1.b[0]!["r"]).toBe("armada");
      // a decisão no meio, o pós repetido (o reenvio do webhook) espera; a decisão fica
      const tel2 = fone();
      await leadWa(a, tel2);
      const ext2 = `conv_dep_${randomUUID()}`;
      const [e2] = await entrar(a, tel2, ext2);
      await a`select * from public.ligacao_encerrar(${ext2}, 'concluida', now(), 95, null, null, '[]'::jsonb, null)`;
      const r2 = await corrida(
        segurar(
          a,
          (tx) => tx`select public.telefone_depois(${e2!["ligacao_id"]}, true, ${cx}) as r`,
        ),
        b,
        (sql) =>
          sql`select * from public.ligacao_encerrar(${ext2}, 'concluida', now(), 100, null, null, '[]'::jsonb, null)`,
      );
      expect(r2.estado).toMatch(/^esperando:/);
      expect(r2.a[0]!["r"]).toBe("armada");
      const [l] =
        await su`select texto_depois, duracao_s, status::text as status from public.ligacoes
                            where id = ${e2!["ligacao_id"]}`;
      expect([l!["texto_depois"], l!["duracao_s"], l!["status"]]).toEqual([true, 100, "concluida"]);
    });

    it("dois prender na mesma rodada: o segundo espera e vê o primeiro (outro_destino); a mensagem nova da rodada não espera o prender", async () => {
      const a = conectar();
      const b = conectar();
      const tel = fone();
      const conversa = await leadWa(a, tel);
      const [r] =
        await su`insert into public.rodadas (conversa_id, status) values (${conversa}, 'rodando') returning id`;
      const rod = r!["id"] as string;
      const r1 = await corrida(
        segurar(a, (tx) => tx`select public.telefone_prender_destino(${rod}, ${cx}, ${tel}) as r`),
        b,
        (sql) => sql`select public.telefone_prender_destino(${rod}, ${cx}, ${fone()}) as r`,
      );
      expect(r1.estado).toMatch(/^esperando:/);
      expect([r1.a[0]!["r"], r1.b[0]!["r"]]).toEqual(["presa", "outro_destino"]);
      const [p] =
        await su`select telefone_conexao_id, telefone_numero from public.rodadas where id = ${rod}`;
      expect([p!["telefone_conexao_id"], p!["telefone_numero"]]).toEqual([cx, tel]);
      // o prender trava a rodada sem travar a chave: a mensagem que aponta para ela entra na hora
      const tel2 = fone();
      const conversa2 = await leadWa(a, tel2);
      const [r2] =
        await su`insert into public.rodadas (conversa_id, status) values (${conversa2}, 'rodando') returning id`;
      const rod2 = r2!["id"] as string;
      const c = conectar(false);
      const r3 = await corrida(
        segurar(
          a,
          (tx) => tx`select public.telefone_prender_destino(${rod2}, ${cx}, ${tel2}) as r`,
        ),
        c,
        (sql) =>
          sql`insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status,
                                            id_externo, momento, rodada_id)
              values (${conversa2}, ${cx}, 'entrada', 'lead', 'texto', 'oi de novo', 'recebida',
                      ${`w-rod-${randomUUID()}`}, now(), ${rod2})
              returning id`,
      );
      expect(r3.estado).toBe("terminou");
      expect(r3.a[0]!["r"]).toBe("presa");
    });

    it("Y7: duas primeiras ligações do mesmo número, ainda sem ficha, com limite por contato 1: a segunda espera a trava do número, acha a ficha da primeira e recusa sem gravar nada", async () => {
      const a = conectar();
      const b = conectar();
      const tel = fone();
      await su`update public.configuracao set ligacoes_por_contato = 1 where id = 1`;
      try {
        const ext1 = `conv_y7_${randomUUID()}`;
        const ext2 = `conv_y7_${randomUUID()}`;
        const r = await corrida(
          segurar(a, (tx) => entrar(tx, tel, ext1)),
          b,
          (sql) => entrar(sql, tel, ext2),
        );
        expect(r.estado).toBe("esperando:advisory");
        expect([r.a[0]!["permitida"], r.a[0]!["motivo"]]).toEqual([true, null]);
        expect([r.b[0]!["permitida"], r.b[0]!["motivo"], r.b[0]!["ligacao_id"]]).toEqual([
          false,
          "limite_por_contato",
          null,
        ]);
        const [n] = await su`
          select (select count(*)::int from public.ligacoes where id_externo in (${ext1}, ${ext2})) as ligacoes,
                 (select count(*)::int from public.mensagens
                   where id_externo in (${`ligacao:${ext1}`}, ${`ligacao:${ext2}`})) as bolhas,
                 (select count(*)::int from public.contato_identificadores where valor = ${tel}) as fichas,
                 (select count(*)::int from public.ligacoes l join public.conversas c on c.id = l.conversa_id
                   join public.contato_identificadores ci on ci.contato_id = c.contato_id
                  where ci.valor = ${tel}) as do_contato`;
        expect([n!["ligacoes"], n!["bolhas"], n!["fichas"], n!["do_contato"]]).toEqual([
          1, 1, 1, 1,
        ]);
        await su`select * from public.ligacao_encerrar(${ext1}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
      } finally {
        await su`update public.configuracao set ligacoes_por_contato = 100 where id = 1`;
      }
    });

    // A ficha do WhatsApp sem o 9 (envio nina_ficha_whatsapp_sem_9, ficha-whatsapp-sem-9.test.ts):
    // as primeiras entradas do mesmo número, ainda sem ficha, pela linha de telefone (13 dígitos) e
    // pelo WhatsApp sem o 9 (12 dígitos), quase juntas. A entrada do WhatsApp sem identificador exato
    // pega a trava do número; quem chega depois espera e acha a ficha de quem chegou antes.
    /** Um celular novo cujos 8 dígitos começam com 8 (o de 12 dígitos dele tem forma canônica). */
    const celular = () => {
      seq += 1;
      return `554898${String(1000000 + seq * 7919 + Math.floor(Math.random() * 1000)).slice(-7)}`;
    };

    /** O mesmo celular sem o 9 (12 dígitos), como o WhatsApp o guarda. */
    const sem9 = (tel: string) => `${tel.slice(0, 4)}${tel.slice(5)}`;

    /** Os contatos que têm um identificador com um dos números. */
    async function fichasDe(...nums: string[]) {
      return (
        await su`select distinct contato_id from public.contato_identificadores
                  where tipo = 'telefone' and valor in ${su(nums)}`
      ).map((r) => r["contato_id"] as string);
    }

    /** A ligação pelo WhatsApp (a ligacao_iniciar de 8 argumentos, como o servidor). */
    const ligarWa = (sql: postgres.Sql | postgres.TransactionSql, tel: string, ext: string) =>
      sql`select * from public.ligacao_iniciar(${cx}, ${sql.json([{ tipo: "telefone", valor: tel }])},
                                               'Lead', ${ext}, ${agente}, 'entrada', now(), true)`;

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9: a entrada por telefone no meio, a mensagem do WhatsApp sem o 9 do mesmo número espera a trava do número e entra na ficha da ligação; ao contrário, a ligação espera a mensagem e acha a ficha dela",
      async () => {
        const a = conectar();
        const b = conectar();
        // 1. a ligação no meio, a mensagem espera
        const tel1 = celular();
        const ext1 = `conv_f9_${randomUUID()}`;
        const r1 = await corrida(
          segurar(a, (tx) => entrar(tx, tel1, ext1)),
          b,
          (sql) => leadWa(sql, sem9(tel1)),
        );
        expect(r1.estado).toBe("esperando:advisory");
        expect(r1.a[0]!["permitida"]).toBe(true);
        expect(r1.b).toBe(r1.a[0]!["conversa_id"]);
        expect(await fichasDe(tel1, sem9(tel1))).toHaveLength(1);
        await su`select * from public.ligacao_encerrar(${ext1}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
        // 2. a mensagem no meio, a ligação espera
        const tel2 = celular();
        const ext2 = `conv_f9_${randomUUID()}`;
        const r2 = await corrida(
          segurar(a, (tx) => leadWa(tx, sem9(tel2))),
          b,
          (sql) => entrar(sql, tel2, ext2),
        );
        expect(r2.estado).toBe("esperando:advisory");
        expect([r2.b[0]!["permitida"], r2.b[0]!["conversa_id"]]).toEqual([true, r2.a]);
        expect(await fichasDe(tel2, sem9(tel2))).toHaveLength(1);
        await su`select * from public.ligacao_encerrar(${ext2}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9: duas mensagens do WhatsApp do mesmo número novo, uma sem o 9 e outra com: a segunda espera a trava do número e, como antes deste envio, fica numa ficha nova (a ficha que já tem a identidade do WhatsApp não é adotada, 9ª revisão do Sol no PR #75)",
      async () => {
        const a = conectar();
        const b = conectar();
        const tel = celular();
        const r = await corrida(
          segurar(a, (tx) => leadWa(tx, sem9(tel))),
          b,
          (sql) => leadWa(sql, tel),
        );
        expect(r.estado).toBe("esperando:advisory");
        expect(r.b).not.toBe(r.a);
        expect(await fichasDe(tel, sem9(tel))).toHaveLength(2);
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9: a ligação pelo WhatsApp sem o 9 contra a entrada por telefone do mesmo número, nos dois sentidos: quem chega depois espera a trava do número e fica na mesma ficha; sem deadlock",
      async () => {
        const a = conectar();
        const b = conectar();
        // 1. a entrada por telefone no meio, a ligação pelo WhatsApp espera
        const tel1 = celular();
        const ext1 = `conv_f9_${randomUUID()}`;
        const wa1 = `conv_wa_f9_${randomUUID()}`;
        const r1 = await corrida(
          segurar(a, (tx) => entrar(tx, tel1, ext1)),
          b,
          (sql) => ligarWa(sql, sem9(tel1), wa1),
        );
        expect(r1.estado).toBe("esperando:advisory");
        expect([r1.b[0]!["permitida"], r1.b[0]!["conversa_id"]]).toEqual([
          true,
          r1.a[0]!["conversa_id"],
        ]);
        expect(await fichasDe(tel1, sem9(tel1))).toHaveLength(1);
        for (const ext of [ext1, wa1])
          await su`select * from public.ligacao_encerrar(${ext}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
        // 2. a ligação pelo WhatsApp no meio, a entrada por telefone espera
        const tel2 = celular();
        const ext2 = `conv_f9_${randomUUID()}`;
        const wa2 = `conv_wa_f9_${randomUUID()}`;
        const r2 = await corrida(
          segurar(a, (tx) => ligarWa(tx, sem9(tel2), wa2)),
          b,
          (sql) => entrar(sql, tel2, ext2),
        );
        expect(r2.estado).toBe("esperando:advisory");
        expect([r2.b[0]!["permitida"], r2.b[0]!["conversa_id"]]).toEqual([
          true,
          r2.a[0]!["conversa_id"],
        ]);
        expect(await fichasDe(tel2, sem9(tel2))).toHaveLength(1);
        for (const ext of [ext2, wa2])
          await su`select * from public.ligacao_encerrar(${ext}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
      },
    );

    /** O lead escreve pelo WhatsApp com os ids dados. Devolve a conversa. */
    async function escreverIds(
      sv: postgres.Sql | postgres.TransactionSql,
      ids: { tipo: string; valor: string }[],
    ) {
      seq += 1;
      const [r] = await sv`
        select * from public.registrar_entrada(${cx}, ${sv.json(ids)}, 'Lead', ${sv.json({
          id_externo: `w-ids-${seq}-${randomUUID()}`,
          tipo: "texto",
          texto: "oi",
          momento: new Date().toISOString(),
        })})`;
      return r!["conversa_id"] as string;
    }

    /** O contato que tem o identificador (tipo, valor). */
    async function donoDe(tipo: string, valor: string) {
      const [r] = await su`select contato_id from public.contato_identificadores
                            where tipo::text = ${tipo} and valor = ${valor}`;
      return (r?.["contato_id"] as string | undefined) ?? null;
    }

    async function contatoDaConversa(conversa: string) {
      const [r] = await su`select contato_id from public.conversas where id = ${conversa}`;
      return r!["contato_id"] as string;
    }

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P1 do Sol no PR #75): a mensagem com o telefone sem o 9 e o LID acha a ficha da ligação; outra só com o LID, ao mesmo tempo, espera a trava do LID e entra na mesma ficha; nenhum identificador fica em outra ficha",
      async () => {
        const a = conectar();
        const m1 = conectar();
        const m2 = conectar();
        const segura = conectar(false);
        const telefone = celular();
        const lid = `${randomUUID()}@lid`;
        const ext = `conv_f9_${randomUUID()}`;
        // a ficha da ligação, com o número de 13 dígitos
        const [e] = await entrar(a, telefone, ext);
        const k = await contatoDaConversa(e!["conversa_id"] as string);
        // outra transação grava o número sem o 9 e segura, sem confirmar (ela desfaz no fim): a
        // mensagem com o telefone e o LID decide a ficha e para na gravação do telefone
        const [o] =
          await su`insert into public.contatos (nome_whatsapp) values ('Segura') returning id`;
        const outro = o!["id"] as string;
        let soltar!: () => void;
        const solta = new Promise<void>((ok) => (soltar = ok));
        let pronto!: () => void;
        const dentro = new Promise<void>((ok) => (pronto = ok));
        const fimSegura = segura
          .begin(async (tx) => {
            await tx`insert into public.contato_identificadores (contato_id, tipo, valor)
                     values (${outro}, 'telefone', ${sem9(telefone)})`;
            pronto();
            await solta;
            throw new Error("desfeita");
          })
          .catch((err: Error) => err.message);
        await dentro;
        const pid1 = await pidDe(m1);
        const p1 = escreverIds(m1, [
          { tipo: "telefone", valor: sem9(telefone) },
          { tipo: "lid", valor: lid },
        ]);
        expect(await esperouOuTerminou(pid1, p1)).toBe("esperando:transactionid");
        // a mensagem só com o LID, enquanto a primeira está no meio
        const pid2 = await pidDe(m2);
        const p2 = escreverIds(m2, [{ tipo: "lid", valor: lid }]);
        const estado2 = await esperouOuTerminou(pid2, p2);
        console.info(`a mensagem só com o LID: ${estado2}`);
        soltar();
        expect(await fimSegura).toBe("desfeita");
        const [c1, c2] = await semFalhaDeTrava(Promise.all([p1, p2]));
        // tudo na ficha da ligação: o telefone, o LID e as duas mensagens
        expect({
          telefone: await donoDe("telefone", sem9(telefone)),
          lid: await donoDe("lid", lid),
          m1: await contatoDaConversa(c1),
          m2: await contatoDaConversa(c2),
        }).toEqual({ telefone: k, lid: k, m1: k, m2: k });
        expect(estado2).toBe("esperando:advisory");
        await su`delete from public.contatos where id = ${outro}`;
        await su`select * from public.ligacao_encerrar(${ext}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
      },
    );

    /** A ligação pelo WhatsApp gravada no pós-chamada (a ligacao_iniciar de 7 argumentos). */
    const ligarWa7 = (sql: postgres.Sql | postgres.TransactionSql, tel: string, ext: string) =>
      sql`select * from public.ligacao_iniciar(${cx}, ${sql.json([{ tipo: "telefone", valor: tel }])},
                                               'Lead', ${ext}, ${agente}, 'entrada', now())`;

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9: as duas ligacao_iniciar (o início, com 8 argumentos, e o pós-chamada, com 7) pegam a trava do número antes da do contato, na ordem da entrada por telefone; sem deadlock",
      async () => {
        const a = conectar();
        const b = conectar();
        for (const [rotulo, ligar] of [
          ["8 argumentos", ligarWa],
          ["7 argumentos", ligarWa7],
        ] as const) {
          const telefone = celular();
          // a ficha do WhatsApp, achada pelo identificador exato
          const conv = await leadWa(a, sem9(telefone));
          const k = await contatoDaConversa(conv);
          const wa = `conv_wa_f9_${randomUUID()}`;
          // a ordem da entrada por telefone: a trava do número, depois a do contato
          const r = await corrida(
            segurarEDepois(
              a,
              (tx) =>
                tx`select pg_advisory_xact_lock(hashtextextended(${`nina_telefone_numero:${telefone}`}, 0))`,
              (tx) =>
                tx`select pg_advisory_xact_lock(hashtextextended(${`nina_ligacao_contato:${k}`}, 0))`,
            ),
            b,
            (sql) => ligar(sql, sem9(telefone), wa),
          );
          expect({ rotulo, estado: r.estado }).toEqual({ rotulo, estado: "esperando:advisory" });
          expect([r.b[0]!["permitida"], r.b[0]!["conversa_id"]]).toEqual([true, conv]);
          await su`select * from public.ligacao_encerrar(${wa}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
        }
      },
    );

    /** Os telefones da ficha, cada um com a conexão dele (o valor -> a conexão ou nulo). */
    async function telefonesDe(contato: string) {
      return Object.fromEntries(
        (
          await su`select valor, conexao_id from public.contato_identificadores
                    where contato_id = ${contato} and tipo = 'telefone'`
        ).map((r) => [r["valor"] as string, (r["conexao_id"] as string | null) ?? null]),
      );
    }

    /** Uma mensagem pelo WhatsApp (de texto), com o id externo dado. */
    const mensagemWa = (idExterno: string) => ({
      id_externo: idExterno,
      tipo: "texto",
      texto: "oi",
      momento: new Date().toISOString(),
    });

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P1 da 2ª revisão do Sol no PR #75): a ficha antiga com as duas formas do número presas a uma conexão; a mensagem por ela no meio (parada no contato) e a exclusão da conexão: a mudança de estado da conexão não espera, a exclusão espera a mensagem, que travou a conexão antes de gravar, e a chave restrita das mensagens a recusa depois; nenhum identificador muda (a gravação só acrescenta, 9ª revisão); ao contrário, a mensagem espera a exclusão antes de gravar e falha na chave, como antes do envio; sem deadlock",
      async () => {
        const e = conectar();
        const d = conectar(false);
        const h = conectar(false);
        const telefone = celular();
        const [x] = await su`
          insert into public.conexoes (gateway, nome, id_externo, ativa, status)
          values ('zapi', 'Apagar', ${`apagar-${randomUUID()}`}, false, 'desconectada') returning id`;
        const z = x!["id"] as string;
        // a ficha de antes do envio: as duas formas do número na mesma conexão, sem mensagem nela
        const [k] = await su`
          insert into public.contatos (nome_whatsapp, telefone) values ('Lead', ${telefone}) returning id`;
        const contato = k!["id"] as string;
        await su`insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id)
                 values (${contato}, 'telefone', ${telefone}, ${z}),
                        (${contato}, 'telefone', ${sem9(telefone)}, ${z})`;
        // o contato travado por outro: a mensagem passa pelos identificadores e para nele
        const seg = segurar(
          h,
          (tx) => tx`select 1 from public.contatos where id = ${contato} for update`,
        );
        await seg.dentro;
        const pidE = await pidDe(e);
        const entrada = e`
          select * from public.registrar_entrada(
            ${z}, ${e.json([{ tipo: "telefone", valor: sem9(telefone) }])}, 'Lead',
            ${e.json(mensagemWa(`w-apagar-${randomUUID()}`))})`;
        expect(await esperouOuTerminou(pidE, entrada)).toMatch(/^esperando:/);
        // a mudança de estado da conexão (sem mudar a chave) não espera a mensagem
        const pidD = await pidDe(d);
        expect(
          await esperouOuTerminou(
            pidD,
            d`update public.conexoes set status = 'conectada' where id = ${z}`,
          ),
        ).toBe("terminou");
        // a exclusão da conexão, com a mensagem no meio
        const apagar = d`delete from public.conexoes where id = ${z} returning id`.then(
          () => "apagou",
          (err: { code?: string }) => String(err.code),
        );
        expect(await esperouOuTerminou(pidD, apagar)).toMatch(/^esperando:/);
        seg.liberar();
        await seg.fim;
        const [r] = await semFalhaDeTrava(entrada);
        expect(r!["nova"]).toBe(true);
        // a mensagem gravada na conexão: a chave restrita recusa a exclusão (23503 na exclusão, não
        // na mensagem), e a conexão continua
        expect(await apagar).toBe("23503");
        const [m] =
          await su`select conexao_id from public.mensagens where id = ${r!["mensagem_id"]}`;
        expect(m!["conexao_id"]).toBe(z);
        expect(await telefonesDe(contato)).toEqual({ [sem9(telefone)]: z, [telefone]: z });

        // 2. ao contrário: a exclusão no meio, sem confirmar; a mensagem espera a conexão antes de
        // mexer nos identificadores e, com a conexão apagada, falha na chave (como antes do envio)
        const tel2 = celular();
        const [x2] = await su`
          insert into public.conexoes (gateway, nome, id_externo, ativa, status)
          values ('zapi', 'Apagar', ${`apagar-${randomUUID()}`}, false, 'desconectada') returning id`;
        const z2 = x2!["id"] as string;
        const [k2] = await su`
          insert into public.contatos (nome_whatsapp, telefone) values ('Lead', ${tel2}) returning id`;
        const contato2 = k2!["id"] as string;
        await su`insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id)
                 values (${contato2}, 'telefone', ${tel2}, ${z2}),
                        (${contato2}, 'telefone', ${sem9(tel2)}, ${z2})`;
        const segD = segurar(d, (tx) => tx`delete from public.conexoes where id = ${z2}`);
        await segD.dentro;
        const entrada2 = e`
          select * from public.registrar_entrada(
            ${z2}, ${e.json([{ tipo: "telefone", valor: sem9(tel2) }])}, 'Lead',
            ${e.json(mensagemWa(`w-apagar-${randomUUID()}`))})`.then(
          () => "gravou",
          (err: { code?: string }) => String(err.code),
        );
        expect(await esperouOuTerminou(pidE, entrada2)).toMatch(/^esperando:/);
        segD.liberar();
        await segD.fim;
        expect(await entrada2).toBe("23503");
        expect(await telefonesDe(contato2)).toEqual({ [tel2]: null, [sem9(tel2)]: null });
        await su`delete from public.contatos where id = ${contato2}`;
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P2 da 2ª revisão do Sol no PR #75): a mensagem A (sem o 9) no meio, a B (com o 9) e a reentrega de A esperam, nessa ordem; a reentrega acha A gravada depois das travas e não mexe nos identificadores. Desde a 9ª revisão, a gravação só acrescenta: a ficha fica com o que A gravou (o sem o 9 na conexão), e a B, que acha o de 13 pelo exato, não muda nada; pela registrar_entrada e pela registrar_saida_celular",
      async () => {
        const a = conectar();
        const b = conectar();
        const a2 = conectar();
        const entrada = (sql: postgres.Sql | postgres.TransactionSql, tel: string, ext: string) =>
          sql`select r.mensagem_id as id, r.nova from public.registrar_entrada(
                ${cx}, ${sql.json([{ tipo: "telefone", valor: tel }])}, 'Lead',
                ${sql.json(mensagemWa(ext))}) r`;
        const saida = (sql: postgres.Sql | postgres.TransactionSql, tel: string, ext: string) =>
          sql`select public.registrar_saida_celular(
                ${cx}, ${sql.json([{ tipo: "telefone", valor: tel }])}, ${sql.json(mensagemWa(ext))}) as id`;
        for (const [rotulo, registrar] of [
          ["registrar_entrada", entrada],
          ["registrar_saida_celular", saida],
        ] as const) {
          const telefone = celular();
          const ext = `conv_f9_${randomUUID()}`;
          // quem ligou pela linha: a ficha com o número de 13 dígitos, sem conexão
          const [en] = await entrar(a, telefone, ext);
          const k = await contatoDaConversa(en!["conversa_id"] as string);
          const idA = `w-a-${randomUUID()}`;
          // A no meio, com as travas do número e dos ids
          const segA = segurar(a, (tx) => registrar(tx, sem9(telefone), idA));
          await segA.dentro;
          // B, com o 9, espera a trava do número
          const pidB = await pidDe(b);
          const pB = entrada(b, telefone, `w-b-${randomUUID()}`);
          expect({ rotulo, b: await esperouOuTerminou(pidB, pB) }).toEqual({
            rotulo,
            b: "esperando:advisory",
          });
          // a reentrega de A não vê A (ainda não confirmada) e espera atrás da B
          const pidA2 = await pidDe(a2);
          const pA2 = registrar(a2, sem9(telefone), idA);
          expect({ rotulo, a2: await esperouOuTerminou(pidA2, pA2) }).toEqual({
            rotulo,
            a2: "esperando:advisory",
          });
          segA.liberar();
          const [ra] = await segA.fim;
          const [[rb], [ra2]] = await semFalhaDeTrava(Promise.all([pB, pA2]));
          expect(rb!["nova"]).toBe(true);
          // a reentrega devolve a mesma mensagem de A
          expect({ rotulo, id: ra2!["id"] }).toEqual({ rotulo, id: ra!["id"] });
          if (rotulo === "registrar_entrada") expect(ra2!["nova"]).toBe(false);
          // a ficha fica com o que A gravou; a B não muda nada
          expect({ rotulo, telefones: await telefonesDe(k) }).toEqual({
            rotulo,
            telefones: { [telefone]: null, [sem9(telefone)]: cx },
          });
          await su`select * from public.ligacao_encerrar(${ext}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
        }
      },
    );
    /**
     * As quatro funções do envio que mexem nos identificadores, com a mensagem (ou a ligação) pelo
     * número `tel` na conexão dada: a mensagem do lead, a da equipe pelo celular e as duas
     * ligacao_iniciar. Devolvem a conversa (nula se a mensagem já sumiu) e o id da ligação.
     */
    type Entrada = (
      sql: postgres.Sql,
      conexao: string,
      tel: string,
    ) => Promise<{ conversa: string | null; ext: string | null }>;
    const ENTRADAS_DO_ENVIO: [string, Entrada][] = [
      [
        "registrar_entrada",
        async (sql, conexao, tel) => {
          const [r] = await sql`
            select r.conversa_id from public.registrar_entrada(
              ${conexao}, ${sql.json([{ tipo: "telefone", valor: tel }])}, 'Lead',
              ${sql.json(mensagemWa(`w-r3-${randomUUID()}`))}) r`;
          return { conversa: (r?.["conversa_id"] as string | undefined) ?? null, ext: null };
        },
      ],
      [
        "registrar_saida_celular",
        async (sql, conexao, tel) => {
          const [r] = await sql`
            select public.registrar_saida_celular(
              ${conexao}, ${sql.json([{ tipo: "telefone", valor: tel }])},
              ${sql.json(mensagemWa(`w-r3-${randomUUID()}`))}) as id`;
          const [m] =
            await su`select conversa_id from public.mensagens where id = ${r!["id"] as string}`;
          return { conversa: (m?.["conversa_id"] as string | undefined) ?? null, ext: null };
        },
      ],
      [
        "ligacao_iniciar (8)",
        async (sql, conexao, tel) => {
          const ext = `conv_r3_${randomUUID()}`;
          const [r] = await sql`
            select * from public.ligacao_iniciar(
              ${conexao}, ${sql.json([{ tipo: "telefone", valor: tel }])}, 'Lead', ${ext}, ${agente},
              'entrada', now(), true)`;
          expect(r!["permitida"]).toBe(true);
          return { conversa: r!["conversa_id"] as string, ext };
        },
      ],
      [
        "ligacao_iniciar (7)",
        async (sql, conexao, tel) => {
          const ext = `conv_r3_${randomUUID()}`;
          const [r] = await sql`
            select * from public.ligacao_iniciar(
              ${conexao}, ${sql.json([{ tipo: "telefone", valor: tel }])}, 'Lead', ${ext}, ${agente},
              'entrada', now())`;
          expect(r!["permitida"]).toBe(true);
          return { conversa: r!["conversa_id"] as string, ext };
        },
      ],
    ];

    /** A ficha antiga com as duas formas do número: a de 13 dígitos e a de 12, cada uma com a conexão dada. */
    async function fichaComAsDuasFormas(tel: string, conexao13: string | null, conexao12: string) {
      const [k] = await su`
        insert into public.contatos (nome_whatsapp, telefone) values ('Lead', ${tel}) returning id`;
      const contato = k!["id"] as string;
      await su`insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id)
               values (${contato}, 'telefone', ${tel}, ${conexao13}),
                      (${contato}, 'telefone', ${sem9(tel)}, ${conexao12})`;
      return contato;
    }

    /** Uma conexão que se pode apagar (sem mensagens). */
    async function conexaoApagavel() {
      const [x] = await su`
        insert into public.conexoes (gateway, nome, id_externo, ativa, status)
        values ('zapi', 'Apagar', ${`apagar-${randomUUID()}`}, false, 'desconectada') returning id`;
      return x!["id"] as string;
    }

    /** Fecha as ligações que os testes abriram (a que sumiu com a ficha não conta). */
    async function fecharLigacoes(exts: (string | null)[]) {
      for (const ext of exts)
        if (ext)
          await su`select * from public.ligacao_encerrar(${ext}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`.catch(
            () => null,
          );
    }

    const codigoDe = (err: { code?: string }) => String(err.code);

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P1 da 3ª revisão do Sol no PR #75): a exclusão do contato pela tela contra as quatro funções do envio, nos dois sentidos. Com a entrada no meio (parada na conversa, com a ficha já travada pela chave; desde a 9ª revisão, nenhuma troca de conexão), a exclusão espera e apaga tudo depois; com a exclusão no meio (parada na conversa), a entrada espera o contato, vê a ficha apagada, decide de novo e grava na ficha nova, sem erro; sem deadlock",
      async () => {
        const e = conectar();
        const d = conectar();
        const h = conectar(false);
        const exts: (string | null)[] = [];
        for (const [rotulo, entrada] of ENTRADAS_DO_ENVIO) {
          // 1. a entrada no meio: ela trava a ficha pela chave e para na conversa, que outro segura;
          // a exclusão do contato chega depois
          const tel = celular();
          const k = await fichaComAsDuasFormas(tel, null, cx);
          const [cv1] = await su`
            insert into public.conversas (contato_id, conexao_id) values (${k}, ${cx}) returning id`;
          const seg = segurar(
            h,
            (tx) =>
              tx`select 1 from public.conversas where id = ${cv1!["id"] as string} for update`,
          );
          await seg.dentro;
          const pidE = await pidDe(e);
          const pE = entrada(e, cx, tel);
          expect({ rotulo, entrada: await esperouOuTerminou(pidE, pE) }).toEqual({
            rotulo,
            entrada: expect.stringMatching(/^esperando:/),
          });
          const pidD = await pidDe(d);
          const apagar = d`delete from public.contatos where id = ${k} returning id`.then(
            () => "apagou",
            codigoDe,
          );
          expect({ rotulo, exclusao: await esperouOuTerminou(pidD, apagar) }).toEqual({
            rotulo,
            exclusao: expect.stringMatching(/^esperando:/),
          });
          seg.liberar();
          await seg.fim;
          const r1 = await semFalhaDeTrava(pE);
          exts.push(r1.ext);
          expect({ rotulo, exclusao: await apagar }).toEqual({ rotulo, exclusao: "apagou" });
          expect({ rotulo, fichas: await fichasDe(tel, sem9(tel)) }).toEqual({
            rotulo,
            fichas: [],
          });

          // 2. a exclusão no meio: ela já apagou os identificadores e espera a conversa, que outro
          // segura; a entrada chega depois, espera o contato, e grava numa ficha nova
          const tel2 = celular();
          const k2 = await fichaComAsDuasFormas(tel2, null, cx);
          const [cv] = await su`
            insert into public.conversas (contato_id, conexao_id) values (${k2}, ${cx}) returning id`;
          const conversa = cv!["id"] as string;
          const seg2 = segurar(
            h,
            (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`,
          );
          await seg2.dentro;
          const apagar2 = d`delete from public.contatos where id = ${k2} returning id`.then(
            () => "apagou",
            codigoDe,
          );
          expect({ rotulo, exclusao: await esperouOuTerminou(pidD, apagar2) }).toEqual({
            rotulo,
            exclusao: expect.stringMatching(/^esperando:/),
          });
          const pE2 = entrada(e, cx, tel2);
          expect({ rotulo, entrada: await esperouOuTerminou(pidE, pE2) }).toEqual({
            rotulo,
            entrada: expect.stringMatching(/^esperando:/),
          });
          seg2.liberar();
          await seg2.fim;
          expect({ rotulo, exclusao: await apagar2 }).toEqual({ rotulo, exclusao: "apagou" });
          const r2 = await semFalhaDeTrava(pE2);
          exts.push(r2.ext);
          expect({ rotulo, nova: r2.conversa !== null && r2.conversa !== conversa }).toEqual({
            rotulo,
            nova: true,
          });
          const novo = await contatoDaConversa(r2.conversa!);
          expect({ rotulo, telefones: await telefonesDe(novo) }).toEqual({
            rotulo,
            telefones: { [tel2]: cx },
          });
        }
        await fecharLigacoes(exts);
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (3ª revisão do Sol no PR #75): a exclusão do contato no meio e a mensagem sem o 9 que acharia a ficha pela forma canônica: a mensagem espera o contato achado, vê a ficha apagada e vai para uma ficha nova, sem erro",
      async () => {
        const e = conectar();
        const d = conectar();
        const h = conectar(false);
        const tel = celular();
        // a ficha de quem ligou: só o número de 13 dígitos, sem conexão, e a conversa
        const [k] = await su`
          insert into public.contatos (nome_whatsapp, telefone) values ('Lead', ${tel}) returning id`;
        const contato = k!["id"] as string;
        await su`insert into public.contato_identificadores (contato_id, tipo, valor)
                 values (${contato}, 'telefone', ${tel})`;
        const [cv] = await su`
          insert into public.conversas (contato_id, conexao_id) values (${contato}, ${cx}) returning id`;
        const conversa = cv!["id"] as string;
        const seg = segurar(
          h,
          (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`,
        );
        await seg.dentro;
        const pidD = await pidDe(d);
        const apagar = d`delete from public.contatos where id = ${contato} returning id`.then(
          () => "apagou",
          codigoDe,
        );
        expect(await esperouOuTerminou(pidD, apagar)).toMatch(/^esperando:/);
        const pidE = await pidDe(e);
        const [, entrada] = ENTRADAS_DO_ENVIO[0]!;
        const pE = entrada(e, cx, sem9(tel));
        expect(await esperouOuTerminou(pidE, pE)).toMatch(/^esperando:/);
        seg.liberar();
        await seg.fim;
        expect(await apagar).toBe("apagou");
        const r = await semFalhaDeTrava(pE);
        expect(r.conversa).not.toBe(conversa);
        const novo = await contatoDaConversa(r.conversa!);
        expect(novo).not.toBe(contato);
        expect(await telefonesDe(novo)).toEqual({ [sem9(tel)]: cx });
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (levantamento da 3ª revisão do Sol no PR #75): a exclusão da conexão contra as quatro funções do envio, nos dois sentidos. Com a entrada no meio (parada na conversa, com a conexão já travada pela chave; desde a 9ª revisão, nenhuma troca de conexão), a exclusão espera e a chave restrita das mensagens a recusa; com a exclusão no meio (parada num identificador), a entrada espera a conexão e falha na chave, como antes do envio; sem deadlock",
      async () => {
        const e = conectar();
        const d = conectar(false);
        const h = conectar(false);
        const exts: (string | null)[] = [];
        for (const [rotulo, entrada] of ENTRADAS_DO_ENVIO) {
          // 1. a entrada no meio: as duas formas na conexão, a mensagem sem o 9 trava a conexão pela
          // chave e para na conversa, que outro segura
          const z = await conexaoApagavel();
          const tel = celular();
          const k = await fichaComAsDuasFormas(tel, z, z);
          // a conversa pela conexão principal: a exclusão de z não a toca
          const [cv1] = await su`
            insert into public.conversas (contato_id, conexao_id) values (${k}, ${cx}) returning id`;
          const seg = segurar(
            h,
            (tx) =>
              tx`select 1 from public.conversas where id = ${cv1!["id"] as string} for update`,
          );
          await seg.dentro;
          const pidE = await pidDe(e);
          const pE = entrada(e, z, sem9(tel));
          expect({ rotulo, entrada: await esperouOuTerminou(pidE, pE) }).toEqual({
            rotulo,
            entrada: expect.stringMatching(/^esperando:/),
          });
          const pidD = await pidDe(d);
          const apagar = d`delete from public.conexoes where id = ${z} returning id`.then(
            () => "apagou",
            codigoDe,
          );
          expect({ rotulo, exclusao: await esperouOuTerminou(pidD, apagar) }).toEqual({
            rotulo,
            exclusao: expect.stringMatching(/^esperando:/),
          });
          seg.liberar();
          await seg.fim;
          const r1 = await semFalhaDeTrava(pE);
          exts.push(r1.ext);
          expect({ rotulo, exclusao: await apagar }).toEqual({ rotulo, exclusao: "23503" });
          expect({ rotulo, telefones: await telefonesDe(k) }).toEqual({
            rotulo,
            telefones: { [tel]: z, [sem9(tel)]: z },
          });

          // 2. a exclusão no meio: ela trava a conexão, tira a conexão do sem o 9 e espera o de 13,
          // que outro segura
          const z2 = await conexaoApagavel();
          const tel2 = celular();
          const k2 = await fichaComAsDuasFormas(tel2, z2, z2);
          const seg2 = segurar(
            h,
            (tx) => tx`select 1 from public.contato_identificadores
                        where tipo = 'telefone' and valor = ${tel2} for update`,
          );
          await seg2.dentro;
          const apagar2 = d`delete from public.conexoes where id = ${z2} returning id`.then(
            () => "apagou",
            codigoDe,
          );
          expect({ rotulo, exclusao: await esperouOuTerminou(pidD, apagar2) }).toEqual({
            rotulo,
            exclusao: expect.stringMatching(/^esperando:/),
          });
          const pE2 = entrada(e, z2, sem9(tel2)).then(() => "gravou", codigoDe);
          expect({ rotulo, entrada: await esperouOuTerminou(pidE, pE2) }).toEqual({
            rotulo,
            entrada: expect.stringMatching(/^esperando:/),
          });
          seg2.liberar();
          await seg2.fim;
          expect({ rotulo, exclusao: await apagar2 }).toEqual({ rotulo, exclusao: "apagou" });
          expect({ rotulo, entrada: await pE2 }).toEqual({ rotulo, entrada: "23503" });
          expect({ rotulo, telefones: await telefonesDe(k2) }).toEqual({
            rotulo,
            telefones: { [tel2]: null, [sem9(tel2)]: null },
          });
          await su`delete from public.contatos where id = ${k2}`;
        }
        await fecharLigacoes(exts);
      },
    );

    /**
     * Uma ficha com o número exato na conexão principal (ou na dada; nula: a ficha de quem ligou
     * pela linha), a conversa dela e uma rodada rodando. O telefone da ficha (contatos.telefone) é o
     * número, ou o dado (nulo: a entrada o preenche).
     */
    async function fichaComRodada(
      tel: string,
      telefoneDaFicha: string | null = tel,
      conexaoDoNumero: string | null = cx,
    ) {
      const [k] = await su`
        insert into public.contatos (nome_whatsapp, telefone)
        values ('Lead', ${telefoneDaFicha}) returning id`;
      const contato = k!["id"] as string;
      await su`insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id)
               values (${contato}, 'telefone', ${tel}, ${conexaoDoNumero})`;
      const [cv] = await su`
        insert into public.conversas (contato_id, conexao_id) values (${contato}, ${cx}) returning id`;
      const conversa = cv!["id"] as string;
      const [rd] =
        await su`insert into public.rodadas (conversa_id) values (${conversa}) returning id`;
      return { contato, conversa, rodada: rd!["id"] as string };
    }

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P1 da 4ª revisão do Sol no PR #75): as quatro funções do envio contra as ferramentas da Nina que mudam a ficha (nina_mover_etapa e nina_atualizar_contato: a rodada, depois o contato). Com a entrada no meio (parada na conversa, já com a ficha travada), a ferramenta trava o contato sem bloquear a chave: termina antes, ou espera a entrada que travou o contato por no key update; a mensagem pelo celular cancela a rodada depois; sem deadlock",
      async () => {
        const e = conectar();
        const t = conectar();
        const h = conectar(false);
        const [et] = await su`
          select id from public.etapas
           where nina_pode_mover and not arquivada and tipo = 'aberta'
           order by ordem limit 1`;
        const etapa = et!["id"] as string;
        const ferramentas: [string, (rodada: string) => Promise<unknown>][] = [
          ["nina_mover_etapa", (rodada) => t`select public.nina_mover_etapa(${rodada}, ${etapa})`],
          [
            "nina_atualizar_contato",
            (rodada) =>
              t`select public.nina_atualizar_contato(${rodada}, ${t.json({ nome: "Lead da Nina" })})`,
          ],
        ];
        const exts: (string | null)[] = [];
        for (const [rotuloF, ferramenta] of ferramentas) {
          for (const [rotuloE, entrada] of ENTRADAS_DO_ENVIO) {
            const rotulo = `${rotuloE} × ${rotuloF}`;
            const tel = celular();
            const f = await fichaComRodada(tel);
            const seg = segurar(
              h,
              (tx) => tx`select 1 from public.conversas where id = ${f.conversa} for update`,
            );
            await seg.dentro;
            const pidE = await pidDe(e);
            const pE = entrada(e, cx, tel);
            expect({ rotulo, entrada: await esperouOuTerminou(pidE, pE) }).toEqual({
              rotulo,
              entrada: expect.stringMatching(/^esperando:/),
            });
            const pidT = await pidDe(t);
            const pT = ferramenta(f.rodada);
            const estadoT = await esperouOuTerminou(pidT, pT);
            seg.liberar();
            await seg.fim;
            const [rE] = await Promise.all([semFalhaDeTrava(pE), semFalhaDeTrava(pT)]);
            exts.push(rE.ext);
            // a mensagem pelo celular so tem a ficha pela chave: a ferramenta terminou antes; a
            // entrada do lead travou o contato por no key update: a ferramenta esperou
            expect({ rotulo, ferramenta: estadoT }).toEqual({
              rotulo,
              ferramenta:
                rotuloE === "registrar_saida_celular"
                  ? "terminou"
                  : expect.stringMatching(/^esperando:/),
            });
            const [r] = await su`
              select r.status, c.etapa_id, c.nome
                from public.rodadas r
                join public.conversas cv on cv.id = r.conversa_id
                join public.contatos c on c.id = cv.contato_id
               where r.id = ${f.rodada}`;
            expect({
              rotulo,
              rodada: r!["status"],
              mudou:
                rotuloF === "nina_mover_etapa"
                  ? r!["etapa_id"] === etapa
                  : r!["nome"] === "Lead da Nina",
              conversa: rE.conversa,
            }).toEqual({
              rotulo,
              rodada: rotuloE === "registrar_saida_celular" ? "cancelada" : "rodando",
              mudou: true,
              conversa: f.conversa,
            });
          }
        }
        await fecharLigacoes(exts);
      },
    );

    /** A etapa para onde a Nina pode mover (a primeira aberta; a ficha nova nasce em outra). */
    async function etapaDaNina() {
      const [et] = await su`
        select id from public.etapas
         where nina_pode_mover and not arquivada and tipo = 'aberta'
         order by ordem limit 1`;
      return et!["id"] as string;
    }

    /** As ferramentas da Nina que mudam a ficha, pela conexão dada. */
    function ferramentasDaNina(
      t: postgres.Sql,
      etapa: string,
    ): [string, (rodada: string) => Promise<unknown>][] {
      return [
        ["nina_mover_etapa", (rodada) => t`select public.nina_mover_etapa(${rodada}, ${etapa})`],
        [
          "nina_atualizar_contato",
          (rodada) =>
            t`select public.nina_atualizar_contato(${rodada}, ${t.json({ nome: "Lead da Nina" })})`,
        ],
      ];
    }

    /** O fim de uma chamada: "ok" ou a mensagem do erro (o deadlock e a chave quebrada, com nome). */
    const resultadoDe = (p: Promise<unknown>) =>
      semFalhaDeTrava(p).then(
        () => "ok",
        (err: Error) => err.message,
      );

    /** A rodada, a etapa, o nome e o telefone da ficha dela. */
    async function fichaDaRodada(rodada: string) {
      const [r] = await su`
        select r.status, c.etapa_id, c.nome, c.telefone
          from public.rodadas r
          join public.conversas cv on cv.id = r.conversa_id
          join public.contatos c on c.id = cv.contato_id
         where r.id = ${rodada}`;
      return r;
    }

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P1 da 5ª revisão do Sol no PR #75): a ficha com o identificador de telefone e o telefone da ficha vazio, contra as ferramentas da Nina. A entrada preenche o telefone da ficha (o contato por no key update) e para na conversa; a ferramenta trava o contato antes da rodada e espera; a mensagem pelo celular cancela a rodada e a ferramenta devolve rodada_nao_rodando, sem mudar nada; nas outras entradas, a ferramenta muda a ficha depois. Pelo número exato e pelo sem o 9 (este na ficha de quem ligou pela linha, sem conexão: desde a 9ª revisão, só ela é adotada); sem deadlock",
      async () => {
        const e = conectar();
        const t = conectar();
        const h = conectar(false);
        const etapa = await etapaDaNina();
        const exts: (string | null)[] = [];
        for (const [rotuloF, ferramenta] of ferramentasDaNina(t, etapa)) {
          for (const [rotuloE, entrada] of ENTRADAS_DO_ENVIO) {
            for (const forma of ["exato", "sem o 9"] as const) {
              const rotulo = `${rotuloE} × ${rotuloF} (${forma})`;
              const tel = celular();
              const recebido = forma === "exato" ? tel : sem9(tel);
              const f = await fichaComRodada(tel, null, forma === "exato" ? cx : null);
              const seg = segurar(
                h,
                (tx) => tx`select 1 from public.conversas where id = ${f.conversa} for update`,
              );
              await seg.dentro;
              const pidE = await pidDe(e);
              const pE = entrada(e, cx, recebido);
              expect({ rotulo, entrada: await esperouOuTerminou(pidE, pE) }).toEqual({
                rotulo,
                entrada: expect.stringMatching(/^esperando:/),
              });
              const pidT = await pidDe(t);
              const rT = resultadoDe(ferramenta(f.rodada));
              const estadoT = await esperouOuTerminou(pidT, rT);
              seg.liberar();
              await seg.fim;
              const rE = await semFalhaDeTrava(pE);
              exts.push(rE.ext);
              const resultado = await rT;
              const doCelular = rotuloE === "registrar_saida_celular";
              const r = await fichaDaRodada(f.rodada);
              expect({
                rotulo,
                ferramenta: estadoT,
                resultado,
                rodada: r!["status"],
                mudou:
                  rotuloF === "nina_mover_etapa"
                    ? r!["etapa_id"] === etapa
                    : r!["nome"] === "Lead da Nina",
                telefone: r!["telefone"],
                conversa: rE.conversa,
              }).toEqual({
                rotulo,
                ferramenta: expect.stringMatching(/^esperando:/),
                resultado: doCelular ? "rodada_nao_rodando" : "ok",
                rodada: doCelular ? "cancelada" : "rodando",
                mudou: !doCelular,
                telefone: recebido,
                conversa: f.conversa,
              });
            }
          }
        }
        await fecharLigacoes(exts);
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P2 da 5ª revisão do Sol no PR #75): a exclusão do contato pela tela contra as ferramentas da Nina. Com a exclusão no meio (parada na conversa, já com o contato), a ferramenta espera o contato antes de pegar a rodada; a exclusão apaga a rodada e a ferramenta devolve rodada_nao_rodando; sem deadlock",
      async () => {
        const d = conectar();
        const t = conectar();
        const h = conectar(false);
        const etapa = await etapaDaNina();
        for (const [rotulo, ferramenta] of ferramentasDaNina(t, etapa)) {
          const f = await fichaComRodada(celular());
          const seg = segurar(
            h,
            (tx) => tx`select 1 from public.conversas where id = ${f.conversa} for update`,
          );
          await seg.dentro;
          const pidD = await pidDe(d);
          const apagar = d`delete from public.contatos where id = ${f.contato} returning id`.then(
            () => "apagou",
            codigoDe,
          );
          expect({ rotulo, exclusao: await esperouOuTerminou(pidD, apagar) }).toEqual({
            rotulo,
            exclusao: expect.stringMatching(/^esperando:/),
          });
          const pidT = await pidDe(t);
          const rT = resultadoDe(ferramenta(f.rodada));
          const estadoT = await esperouOuTerminou(pidT, rT);
          seg.liberar();
          await seg.fim;
          expect({
            rotulo,
            ferramenta: estadoT,
            exclusao: await apagar,
            resultado: await rT,
          }).toEqual({
            rotulo,
            ferramenta: expect.stringMatching(/^esperando:/),
            exclusao: "apagou",
            resultado: "rodada_nao_rodando",
          });
        }
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P1 da 5ª revisão do Sol no PR #75): a ligação pelo WhatsApp confere o limite na ficha que já travou pela chave e grava nela. Com a ligação parada na trava do contato da ligação, a exclusão dessa ficha espera a ligação inteira: a ligação fica na ficha conferida (e sai com ela), sem ficha nova; pelas duas ligacao_iniciar",
      async () => {
        const e = conectar();
        const d = conectar();
        const h = conectar(false);
        const exts: (string | null)[] = [];
        for (const [rotulo, entrada] of ENTRADAS_DO_ENVIO.filter(([r]) =>
          r.startsWith("ligacao_iniciar"),
        )) {
          const tel = celular();
          const f = await fichaComRodada(tel);
          const seg = segurar(
            h,
            (tx) =>
              tx`select pg_advisory_xact_lock(hashtextextended(${`nina_ligacao_contato:${f.contato}`}, 0))`,
          );
          await seg.dentro;
          const pidE = await pidDe(e);
          const pE = entrada(e, cx, tel);
          expect({ rotulo, entrada: await esperouOuTerminou(pidE, pE) }).toEqual({
            rotulo,
            entrada: "esperando:advisory",
          });
          const pidD = await pidDe(d);
          const apagar = d`delete from public.contatos where id = ${f.contato} returning id`.then(
            () => "apagou",
            codigoDe,
          );
          const estadoD = await esperouOuTerminou(pidD, apagar);
          seg.liberar();
          await seg.fim;
          const rE = await semFalhaDeTrava(pE);
          exts.push(rE.ext);
          expect({
            rotulo,
            exclusao: estadoD,
            apagou: await apagar,
            fichas: await fichasDe(tel),
          }).toEqual({
            rotulo,
            exclusao: expect.stringMatching(/^esperando:/),
            apagou: "apagou",
            fichas: [],
          });
        }
        await fecharLigacoes(exts);
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P1 da 6ª revisão do Sol no PR #75; desde a 9ª, a adoção só com um número): a ligação pelo WhatsApp com dois telefones sem o exato, cada um com a sua ficha pela forma canônica, e o limite por contato 1 (uma delas já no limite). Com dois números, a decisão é a ficha nova sem olhar as fichas da forma canônica, e nenhuma fica travada: com a ligação parada na trava da conta, a exclusão da outra termina na hora, e a ligação grava na ficha nova (a mesma decisão do limite), nunca na que já estava no limite. E a decisão duas vezes na mesma transação devolve nulo nas duas, sem travar nada",
      async () => {
        const e = conectar();
        const d = conectar();
        const h = conectar(false);
        // 1. de ponta a ponta, pela ligacao_iniciar de 8 argumentos (a que confere a conta)
        const telX = celular();
        const x = await fichaComRodada(telX);
        const telY = celular();
        const y = await fichaComRodada(telY);
        const ext0 = `conv_r6_${randomUUID()}`;
        const [l0] = await su`
          select * from public.ligacao_iniciar(
            ${cx}, ${su.json([{ tipo: "telefone", valor: telX }])}, 'Lead', ${ext0}, ${agente},
            'entrada', now(), true)`;
        expect([l0!["permitida"], l0!["conversa_id"]]).toEqual([true, x.conversa]);
        await su`select * from public.ligacao_encerrar(${ext0}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
        await su`update public.configuracao set ligacoes_por_contato = 1 where id = 1`;
        const exts: (string | null)[] = [];
        try {
          const seg = segurar(
            h,
            (tx) => tx`select pg_advisory_xact_lock(hashtextextended('nina_ligacao_conta', 0))`,
          );
          await seg.dentro;
          const ids = [
            { tipo: "telefone", valor: sem9(telX) },
            { tipo: "telefone", valor: sem9(telY) },
          ];
          const ext = `conv_r6_${randomUUID()}`;
          exts.push(ext);
          const pidE = await pidDe(e);
          const pE = semFalhaDeTrava(
            e`select * from public.ligacao_iniciar(
                ${cx}, ${e.json(ids)}, 'Lead', ${ext}, ${agente}, 'entrada', now(), true)`,
          );
          const estadoE = await esperouOuTerminou(pidE, pE);
          const pidD = await pidDe(d);
          const apagar = d`delete from public.contatos where id = ${y.contato} returning id`.then(
            () => "apagou",
            codigoDe,
          );
          const estadoD = await esperouOuTerminou(pidD, apagar);
          seg.liberar();
          await seg.fim;
          const [r] = await pE;
          const apagou = await apagar;
          const [k] = await su`
            select c.contato_id from public.conversas c where c.id = ${r!["conversa_id"] as string}`;
          const [n] = await su`
            select count(*)::int as n from public.ligacoes l
              join public.conversas c on c.id = l.conversa_id
             where c.contato_id = ${x.contato}`;
          expect({
            ligacao: estadoE,
            exclusao: estadoD,
            permitida: r!["permitida"],
            fichaNova: k!["contato_id"] !== x.contato && k!["contato_id"] !== y.contato,
            ligacoesDaFichaNoLimite: n!["n"],
            apagou,
          }).toEqual({
            ligacao: "esperando:advisory",
            exclusao: "terminou",
            permitida: true,
            fichaNova: true,
            ligacoesDaFichaNoLimite: 1,
            apagou: "apagou",
          });
        } finally {
          await fecharLigacoes(exts);
          await su`update public.configuracao set ligacoes_por_contato = 100 where id = 1`;
        }
        // 2. a escolha duas vezes na mesma transação (a de 7 argumentos não para entre as duas: a
        // mesma função, sem a trava da conta no meio)
        const telA = celular();
        const telB = celular();
        await fichaComRodada(telA);
        const b = await fichaComRodada(telB);
        const ids2 = [
          { tipo: "telefone", valor: sem9(telA) },
          { tipo: "telefone", valor: sem9(telB) },
        ];
        const ficha = async (tx: postgres.TransactionSql) =>
          (await tx`select public.contato_do_whatsapp_ficha(${tx.json(ids2)}) as k`)[0]!["k"];
        const seg2 = segurarEDepois(
          h,
          async (tx) => {
            await tx`select public.contato_travar_ids(${cx}, ${tx.json(ids2)})`;
            return ficha(tx);
          },
          ficha,
        );
        await seg2.dentro;
        const pidD2 = await pidDe(d);
        const apagar2 = d`delete from public.contatos where id = ${b.contato} returning id`.then(
          () => "apagou",
          codigoDe,
        );
        const estadoD2 = await esperouOuTerminou(pidD2, apagar2);
        seg2.liberar();
        const [primeira, segunda] = await seg2.fim;
        expect({ exclusao: estadoD2, primeira, segunda, apagou: await apagar2 }).toEqual({
          exclusao: "terminou",
          primeira: null,
          segunda: null,
          apagou: "apagou",
        });
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P2 da 6ª revisão do Sol no PR #75): a edição e o apagamento que chegam à registrar_entrada com o id de uma mensagem de saída (uma bolha da Nina), contra a atualizar_status da mesma bolha. A atualizar_status trava a bolha e depois, pelo gatilho, a conversa; a registrar_entrada também trava a bolha antes da conversa (a ordem da base 0071, de volta): as duas se enfileiram na bolha, sem deadlock. A 5ª revisão travava a conversa antes e dava 40P01",
      async () => {
        const e = conectar();
        const s = conectar();
        const h = conectar(false);
        for (const marca of ["editada", "apagada"] as const) {
          const tel = celular();
          const f = await fichaComRodada(tel);
          // o lead escreveu (a janela aberta) e a Nina respondeu: a bolha ainda no envio
          await su`select * from public.registrar_entrada(
                     ${cx}, ${su.json([{ tipo: "telefone", valor: tel }])}, 'Lead',
                     ${su.json(mensagemWa(`w-r6-lead-${randomUUID()}`))})`;
          const ext = `w-r6-bolha-${randomUUID()}`;
          const [b] = await su`
            insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status,
                                          status_em, rodada_id, id_externo)
            values (${f.conversa}, ${cx}, 'saida', 'nina', 'texto', 'Resposta da Nina', 'enviando',
                    now(), ${f.rodada}, ${ext})
            returning id`;
          const bolha = b!["id"] as string;
          // a bolha travada por outra transação: a atualizar_status chega primeiro e fica na frente
          const seg = segurar(
            h,
            (tx) => tx`select 1 from public.mensagens where id = ${bolha} for update`,
          );
          await seg.dentro;
          const pidS = await pidDe(s);
          const pS = s`select public.atualizar_status(${cx}, ${ext}, 'enviada', now()) as n`.then(
            (r) => Number(r[0]!["n"]),
            codigoDe,
          );
          const estadoS = await esperouOuTerminou(pidS, pS);
          const pidE = await pidDe(e);
          const pE = e`select * from public.registrar_entrada(
                         ${cx}, ${e.json([{ tipo: "telefone", valor: tel }])}, 'Lead',
                         ${e.json({ ...mensagemWa(ext), texto: "Resposta editada", [marca]: true })})`.then(
            () => "ok",
            codigoDe,
          );
          const estadoE = await esperouOuTerminou(pidE, pE);
          seg.liberar();
          await seg.fim;
          const [rS, rE] = [await pS, await pE];
          const [m] = await su`
            select status, editada, apagada_em is not null as apagada
              from public.mensagens where id = ${bolha}`;
          expect({
            marca,
            atualizar: estadoS,
            reentrega: estadoE,
            rS,
            rE,
            status: m!["status"],
            marcou: marca === "editada" ? m!["editada"] : m!["apagada"],
          }).toEqual({
            marca,
            atualizar: expect.stringMatching(/^esperando:/),
            reentrega: expect.stringMatching(/^esperando:/),
            rS: 1,
            rE: "ok",
            status: "enviada",
            marcou: true,
          });
        }
      },
    );

    /** Os telefones da ficha: { valor: conexão }. */
    async function telefonesDaFicha(contato: string) {
      return Object.fromEntries(
        (
          await su`select valor, conexao_id from public.contato_identificadores
                    where contato_id = ${contato} and tipo = 'telefone'`
        ).map((r) => [r["valor"] as string, (r["conexao_id"] as string | null) ?? null]),
      );
    }

    /** A ficha com os telefones dados ({ valor: conexão }), com o nome Lead e o primeiro no cadastro. */
    async function fichaComTelefones(telefones: [string, string | null][]) {
      const [k] = await su`
        insert into public.contatos (nome_whatsapp, telefone)
        values ('Lead', ${telefones[0]![0]}) returning id`;
      const contato = k!["id"] as string;
      for (const [valor, conexao] of telefones)
        await su`insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id)
                 values (${contato}, 'telefone', ${valor}, ${conexao})`;
      return contato;
    }

    /** A conversa da ficha, pela conexão principal (a entrada a acha e trava). */
    async function conversaDaFicha(contato: string) {
      const [cv] = await su`
        insert into public.conversas (contato_id, conexao_id) values (${contato}, ${cx}) returning id`;
      return cv!["id"] as string;
    }

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P1 da 7ª revisão do Sol no PR #75; desde a 8ª, a ficha mista não muda de conexão): a ficha com A e C na conexão e B sem conexão; a entrada de A (as quatro funções do envio) e a mensagem de B, com outro nome. Com C travado por outra transação (o caso que dava deadlock na 6ª revisão), a entrada de A não toca C e termina. Com a conversa travada, A para nela já com o contato (for no key update), e B espera A no contato (desde a 9ª revisão, sem a consultiva da ficha: a gravação só acrescenta e não muda conexão). Nos dois, sem 40P01: cada uma termina, B muda o nome, e nenhuma conexão muda",
      async () => {
        for (const [rotulo, entrada] of ENTRADAS_DO_ENVIO) {
          for (const trava of ["C", "conversa"] as const) {
            const a = conectar();
            const b = conectar();
            const h = conectar(false);
            const [telA, telB, telC] = [celular(), celular(), celular()];
            const ficha = await fichaComTelefones([
              [telA, cx],
              [telC, cx],
              [telB, null],
            ]);
            const conversa = await conversaDaFicha(ficha);
            const seg = segurar(h, (tx) =>
              trava === "C"
                ? tx`select 1 from public.contato_identificadores
                      where tipo = 'telefone' and valor = ${telC} for update`
                : tx`select 1 from public.conversas where id = ${conversa} for update`,
            );
            await seg.dentro;
            const pidA = await pidDe(a);
            const pA = semFalhaDeTrava(entrada(a, cx, telA));
            const estadoA = await esperouOuTerminou(pidA, pA);
            const pidB = await pidDe(b);
            const pB = semFalhaDeTrava(b`
              select r.conversa_id from public.registrar_entrada(
                ${cx}, ${b.json([{ tipo: "telefone", valor: telB }])}, 'Outro nome',
                ${b.json(mensagemWa(`w-r8-b-${randomUUID()}`))}) r`);
            const estadoB = await esperouOuTerminou(pidB, pB);
            seg.liberar();
            await seg.fim;
            const [rA, rB] = await Promise.all([pA, pB]);
            const [k] = await su`select nome_whatsapp from public.contatos where id = ${ficha}`;
            expect({
              rotulo,
              trava,
              a: estadoA,
              b: estadoB,
              conversas: [rA.conversa, rB[0]!["conversa_id"]],
              nome: k!["nome_whatsapp"],
              telefones: await telefonesDaFicha(ficha),
            }).toEqual({
              rotulo,
              trava,
              a: trava === "C" ? "terminou" : expect.stringMatching(/^esperando:/),
              b: trava === "C" ? "terminou" : expect.stringMatching(/^esperando:/),
              conversas: [conversa, conversa],
              nome: "Outro nome",
              telefones: { [telA]: cx, [telB]: null, [telC]: cx },
            });
            await fecharLigacoes([rA.ext]);
          }
        }
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P2 da 7ª revisão do Sol no PR #75; desde a 8ª, a ficha mista não muda de conexão): a ficha antiga com A e B na mesma conexão; a mensagem de A e a entrada de B (as quatro funções do envio) ao mesmo tempo. Com os identificadores A e B travados por outra transação, nenhuma das duas os toca, e as duas terminam. Com a conversa travada, A para nela, e B espera A (no contato ou na conversa; desde a 9ª revisão, sem a consultiva da ficha). Nos dois, sem 40P01, e os dois continuam na conexão (o destino de antes deste envio)",
      async () => {
        const mensagemDoLead = ENTRADAS_DO_ENVIO[0]![1];
        for (const [rotulo, entrada] of ENTRADAS_DO_ENVIO) {
          for (const trava of ["identificadores", "conversa"] as const) {
            const a = conectar();
            const b = conectar();
            const h = conectar(false);
            const [telA, telB] = [celular(), celular()];
            const ficha = await fichaComTelefones([
              [telA, cx],
              [telB, cx],
            ]);
            const conversa = await conversaDaFicha(ficha);
            const seg = segurar(h, (tx) =>
              trava === "identificadores"
                ? tx`select 1 from public.contato_identificadores
                      where tipo = 'telefone' and valor in ${tx([telA, telB])} for update`
                : tx`select 1 from public.conversas where id = ${conversa} for update`,
            );
            await seg.dentro;
            const pidA = await pidDe(a);
            const pA = semFalhaDeTrava(mensagemDoLead(a, cx, telA));
            const estadoA = await esperouOuTerminou(pidA, pA);
            const pidB = await pidDe(b);
            const pB = semFalhaDeTrava(entrada(b, cx, telB));
            const estadoB = await esperouOuTerminou(pidB, pB);
            seg.liberar();
            await seg.fim;
            const [rA, rB] = await Promise.all([pA, pB]);
            expect({
              rotulo,
              trava,
              a: estadoA,
              b: estadoB,
              conversas: [rA.conversa, rB.conversa],
              telefones: await telefonesDaFicha(ficha),
            }).toEqual({
              rotulo,
              trava,
              a: trava === "identificadores" ? "terminou" : expect.stringMatching(/^esperando:/),
              b: trava === "identificadores" ? "terminou" : expect.stringMatching(/^esperando:/),
              conversas: [conversa, conversa],
              telefones: { [telA]: cx, [telB]: cx },
            });
            await fecharLigacoes([rB.ext]);
          }
        }
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (P2 do Sol sobre a proposta (c) da 8ª revisão; desde a 9ª, a ficha com a identidade do WhatsApp não é adotada): a escolha da ficha fica a mesma entre o limite e a gravação. A ficha de A (só o número com o 9, sem conexão) é a única da forma canônica; a ligação pelo WhatsApp de A sem o 9 decide por ela, confere o limite e para na trava da conta. A mensagem de A com um LID, que tiraria a ficha da adoção (a identidade do WhatsApp), espera a trava do número: a ligação grava na ficha que conferiu (a mesma decisão, sem buscar de novo), e a mensagem entra depois, na mesma ficha",
      async () => {
        const l = conectar();
        const b = conectar();
        const h = conectar(false);
        const telA = celular();
        const lid = `lid-r8-${randomUUID()}`;
        const ficha = await fichaComTelefones([[telA, null]]);
        const seg = segurar(
          h,
          (tx) => tx`select pg_advisory_xact_lock(hashtextextended('nina_ligacao_conta', 0))`,
        );
        await seg.dentro;
        const ext = `conv_r8_${randomUUID()}`;
        const pidL = await pidDe(l);
        const pL = semFalhaDeTrava(ligarWa(l, sem9(telA), ext));
        const estadoL = await esperouOuTerminou(pidL, pL);
        const pidB = await pidDe(b);
        const pB = semFalhaDeTrava(b`
          select r.conversa_id from public.registrar_entrada(
            ${cx}, ${b.json([
              { tipo: "telefone", valor: sem9(telA) },
              { tipo: "lid", valor: lid },
            ])}, 'Lead', ${b.json(mensagemWa(`w-r8-l-${randomUUID()}`))}) r`);
        const estadoB = await esperouOuTerminou(pidB, pB);
        seg.liberar();
        await seg.fim;
        const [[rl], [rb]] = await Promise.all([pL, pB]);
        const [cv] =
          await su`select contato_id from public.conversas where id = ${rl!["conversa_id"] as string}`;
        const [n] = await su`
          select count(*)::int as n from public.contato_identificadores where contato_id = ${ficha}`;
        expect({
          ligacao: estadoL,
          b: estadoB,
          permitida: rl!["permitida"],
          fichaDaLigacao: cv!["contato_id"],
          mesmaConversa: rb!["conversa_id"] === rl!["conversa_id"],
          telefones: await telefonesDaFicha(ficha),
          identificadores: n!["n"],
        }).toEqual({
          ligacao: "esperando:advisory",
          b: "esperando:advisory",
          permitida: true,
          fichaDaLigacao: ficha,
          mesmaConversa: true,
          telefones: { [telA]: null, [sem9(telA)]: cx },
          identificadores: 3,
        });
        await fecharLigacoes([ext]);
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (9ª revisão do Sol no PR #75): a gravação usa a decisão do limite também quando ela é a ficha nova. A ficha F de A (o número com o 9 na conexão C1) já está no limite por contato e não é adotada (tem a identidade do WhatsApp). A ligação pelo WhatsApp de A sem o 9, pela conexão principal, decide a ficha nova, pula o limite e para na trava da conta. A exclusão de C1 termina no meio e tira a conexão de F, que passaria a ser adotável: a ligação grava na ficha nova (sem buscar de novo), e F continua com a ligação de antes",
      async () => {
        const l = conectar();
        const d = conectar();
        const h = conectar(false);
        const c1 = await conexaoApagavel();
        const telA = celular();
        const ficha = await fichaComTelefones([[telA, c1]]);
        // F liga pela linha (a forma canônica acha F): uma ligação, no limite de 1
        const extTel = `conv_c1_${randomUUID()}`;
        const [en] = await entrar(su, telA, extTel);
        expect(await contatoDaConversa(en!["conversa_id"] as string)).toBe(ficha);
        await su`select * from public.ligacao_encerrar(${extTel}, 'concluida', now(), 30, null, null, '[]'::jsonb, null)`;
        await su`update public.configuracao set ligacoes_por_contato = 1 where id = 1`;
        const ext = `conv_c1_${randomUUID()}`;
        try {
          const seg = segurar(
            h,
            (tx) => tx`select pg_advisory_xact_lock(hashtextextended('nina_ligacao_conta', 0))`,
          );
          await seg.dentro;
          const pidL = await pidDe(l);
          const pL = semFalhaDeTrava(ligarWa(l, sem9(telA), ext));
          const estadoL = await esperouOuTerminou(pidL, pL);
          const pidD = await pidDe(d);
          const apagar = d`delete from public.conexoes where id = ${c1} returning id`.then(
            () => "apagou",
            codigoDe,
          );
          const estadoD = await esperouOuTerminou(pidD, apagar);
          // com a exclusão já confirmada, F ficou sem conexão (adotável) antes da gravação
          const telefonesNoMeio = estadoD === "terminou" ? await telefonesDaFicha(ficha) : null;
          seg.liberar();
          await seg.fim;
          const apagou = await apagar;
          const [rl] = await pL;
          const [cv] = rl!["conversa_id"]
            ? await su`
                select contato_id from public.conversas where id = ${rl!["conversa_id"] as string}`
            : [];
          const [n] = await su`
            select count(*)::int as n from public.ligacoes g
              join public.conversas c on c.id = g.conversa_id
             where c.contato_id = ${ficha}`;
          expect({
            ligacao: estadoL,
            exclusao: estadoD,
            apagou,
            telefonesNoMeio,
            permitida: [rl!["permitida"], rl!["motivo"]],
            fichaNova: cv ? cv["contato_id"] !== ficha : null,
            ligacoesDeF: n!["n"],
            telefonesDeF: await telefonesDaFicha(ficha),
          }).toEqual({
            ligacao: "esperando:advisory",
            exclusao: "terminou",
            apagou: "apagou",
            telefonesNoMeio: { [telA]: null },
            permitida: [true, null],
            fichaNova: true,
            ligacoesDeF: 1,
            telefonesDeF: { [telA]: null },
          });
        } finally {
          await fecharLigacoes([ext]);
          await su`update public.configuracao set ligacoes_por_contato = 100 where id = 1`;
        }
      },
    );

    it.skipIf(!banco?.temFichaWhatsapp)(
      "ficha sem o 9 (5ª revisão do Sol no PR #75): o eco pelo celular de uma bolha da Nina que ainda está sendo concluída. O eco trava a bolha antes da conversa (a ordem da família do envio, mantida de propósito) e a concluir_envio trava a bolha e depois a conversa: os dois se enfileiram na bolha, sem deadlock",
      async () => {
        const w = conectar();
        const c = conectar();
        const h = conectar(false);
        const tel = celular();
        const f = await fichaComRodada(tel);
        // o lead escreveu (a janela aberta) e a Nina respondeu: a bolha ainda no envio
        await su`select * from public.registrar_entrada(
                   ${cx}, ${su.json([{ tipo: "telefone", valor: tel }])}, 'Lead',
                   ${su.json(mensagemWa(`w-r5-lead-${randomUUID()}`))})`;
        const [b] = await su`
          insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, status_em, rodada_id)
          values (${f.conversa}, ${cx}, 'saida', 'nina', 'texto', 'Resposta da Nina', 'enviando', now(), ${f.rodada})
          returning id`;
        const bolha = b!["id"] as string;
        const seg = segurar(
          h,
          (tx) => tx`select 1 from public.mensagens where id = ${bolha} for update`,
        );
        await seg.dentro;
        const pidW = await pidDe(w);
        const pW = semFalhaDeTrava(
          w`select public.concluir_envio(${bolha}, ${`w-r5-env-${randomUUID()}`}, null)`,
        );
        const estadoW = await esperouOuTerminou(pidW, pW);
        const pidC = await pidDe(c);
        const pC = semFalhaDeTrava(c`
          select public.registrar_saida_celular(
            ${cx}, ${c.json([{ tipo: "telefone", valor: tel }])},
            ${c.json({ ...mensagemWa(`w-r5-eco-${randomUUID()}`), texto: "Resposta da Nina" })}) as id`);
        const estadoC = await esperouOuTerminou(pidC, pC);
        seg.liberar();
        await seg.fim;
        await Promise.all([pW, pC]);
        const [m] =
          await su`select status::text as status from public.mensagens where id = ${bolha}`;
        expect({ concluir: estadoW, eco: estadoC, bolha: m!["status"] }).toEqual({
          concluir: expect.stringMatching(/^esperando:/),
          eco: expect.stringMatching(/^esperando:/),
          bolha: "enviada",
        });
      },
    );

    it("Y5: dois pós da mesma ligação ao mesmo tempo (o pós e as presas): o segundo espera, vê a decisão (ja_decidida) e não toca o worker de novo", async () => {
      const a = conectar();
      const b = conectar();
      const tel = fone();
      const conversa = await leadWa(a, tel);
      // a conversa respondida (a bolha armada é a única pendência) e o motor com endereço
      await su`update public.mensagens set rodada_id = null where conversa_id = ${conversa}`;
      await su`update public.conversas set responder_apos = null where id = ${conversa}`;
      await su`insert into public.motor (id) values (true) on conflict (id) do nothing`;
      await su`update public.motor set url = 'https://nina-corrida-tel.exemplo.test', tocado_em = null`;
      await su`update public.configuracao set worker_visto_em = null where id = 1`;
      const ext = `conv_pos_${randomUUID()}`;
      const [e] = await entrar(a, tel, ext);
      expect(e!["permitida"]).toBe(true);
      const [q0] = await su`select count(*)::int as n from net.http_request_queue`;
      const pos = (sql: postgres.Sql | postgres.TransactionSql) =>
        sql`select * from public.telefone_pos_concluir(${linha}, null, ${ext}, 'concluida', now(), 95, null,
                                                       'Resumo', '[]'::jsonb, null, true, true, ${cx})`;
      const r = await corrida(
        segurar(a, (tx) => pos(tx)),
        b,
        (sql) => pos(sql),
      );
      expect(r.estado).toBe("esperando:advisory");
      expect([r.a[0]!["oposicao"], r.a[0]!["decisao"]]).toEqual(["marcada", "armada"]);
      expect([r.b[0]!["oposicao"], r.b[0]!["decisao"]]).toEqual(["ja_marcada", "ja_decidida"]);
      const [q1] = await su`select count(*)::int as n from net.http_request_queue`;
      expect((q1!["n"] as number) - (q0!["n"] as number)).toBe(1);
      const [l] = await su`select status::text as s, texto_depois, texto_numero from public.ligacoes
                            where id_externo = ${ext}`;
      expect([l!["s"], l!["texto_depois"], l!["texto_numero"]]).toEqual(["concluida", true, tel]);
    });

    /** O pós (telefone_pos_concluir) pela linha da corrida. */
    const posConcluir = (
      sql: postgres.Sql | postgres.TransactionSql,
      op: {
        ligacao?: string | null;
        ext?: string | null;
        status?: string;
        duracao?: number | null;
        texto?: boolean;
        /** A conexão do texto (padrão: a da corrida). */
        cx?: string;
      },
    ) =>
      sql`select * from public.telefone_pos_concluir(${linha}, ${op.ligacao ?? null}, ${op.ext ?? null},
                                                     ${op.status ?? "concluida"}::public.ligacao_status,
                                                     now(), ${op.duracao === undefined ? 95 : op.duracao},
                                                     null, 'Resumo', '[]'::jsonb, null, false,
                                                     ${op.texto ?? false}, ${op.texto ? (op.cx ?? cx) : null})`;

    it("P1-2: o reenvio do pós que muda a duração contra o worker que já travou a conversa: o pós espera a conversa antes de tocar a bolha; o worker pega a rodada; sem deadlock", async () => {
      const w = conectar();
      const p = conectar();
      const tel = fone();
      const conversa = await leadWa(w, tel);
      const ext = `conv_p12_${randomUUID()}`;
      const [e] = await entrar(w, tel, ext);
      expect(e!["permitida"]).toBe(true);
      // a primeira entrega do pós solta a bolha e arma a conversa
      const [p1] = await posConcluir(w, { ext, duracao: 10, texto: true });
      expect(p1!["decisao"]).toBe("armada");
      const [b0] = await su`select m.texto from public.ligacoes l
                              join public.mensagens m on m.id = l.mensagem_id
                             where l.id = ${e!["ligacao_id"]}`;
      const antes = b0!["texto"] as string;
      // o worker trava a conversa (o pegar_rodadas começa por ela); o reenvio chega no meio, com
      // outra duração (o rótulo da bolha e a prévia mudam); depois o worker pega as rodadas
      const r = await corrida(
        segurarEDepois(
          w,
          (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`,
          (tx) => tx`select id, conversa_id from public.pegar_rodadas(10)`,
        ),
        p,
        (sql) => posConcluir(sql, { ext, duracao: 15, texto: true }),
      );
      expect(r.estado).toMatch(/^esperando:/);
      const rodadas = r.a[1].filter((x) => x["conversa_id"] === conversa);
      expect(rodadas.length).toBe(1);
      expect(r.b[0]!["decisao"]).toBe("ja_decidida");
      const [l] =
        await su`select l.duracao_s, m.texto, m.rodada_id, c.ultima_mensagem_preview as previa
                             from public.ligacoes l
                             join public.mensagens m on m.id = l.mensagem_id
                             join public.conversas c on c.id = l.conversa_id
                            where l.id = ${e!["ligacao_id"]}`;
      expect(l!["duracao_s"]).toBe(15);
      expect(l!["texto"]).not.toBe(antes);
      expect(l!["previa"]).toBe(l!["texto"]);
      expect(l!["rodada_id"]).toBe(rodadas[0]!["id"]);
    });

    /** A trava do número segurada (como a marca e a liberação do "não ligar" fazem). */
    const travarNumero = (tel: string) =>
      segurar(
        conectar(false),
        (tx) =>
          tx`select pg_advisory_xact_lock(hashtextextended(${`nina_telefone_numero:${tel}`}, 0))`,
      );

    it("P1-3: a reserva fechada pelas presas enquanto a reconferência esperava a trava do número: reserva_fechada", async () => {
      const a = conectar();
      const p = conectar();
      const c = conectar();
      const tel = fone();
      const conversa = await leadWa(a, tel);
      const [res] = await reservar(a, conversa, tel);
      expect(res!["permitida"]).toBe(true);
      const lig = res!["ligacao_id"] as string;
      const h = travarNumero(tel);
      await h.dentro;
      const pid = await pidDe(p);
      const reconf = semFalhaDeTrava(p`select public.telefone_pode_discar(${lig}) as m`);
      expect(await esperouOuTerminou(pid, reconf)).toBe("esperando:advisory");
      // as presas fecham a reserva nunca confirmada pelo uuid e pelo id provisório esperado (P1-15;
      // não esperam a reconferência)
      const [f] = await semFalhaDeTrava(
        posConcluir(c, {
          ligacao: lig,
          ext: res!["id_externo"] as string,
          status: "nao_completada",
          duracao: null,
        }),
      );
      expect(f!["decisao"]).toBe("nao_elegivel");
      h.liberar();
      await h.fim;
      const [m] = await reconf;
      expect(m!["m"]).toBe("reserva_fechada");
    });

    it("P1-3: a reserva confirmada (o id da ElevenLabs gravado) enquanto a reconferência esperava a trava do número: ligacao_invalida", async () => {
      const a = conectar();
      const p = conectar();
      const c = conectar();
      const tel = fone();
      const conversa = await leadWa(a, tel);
      const [res] = await reservar(a, conversa, tel);
      expect(res!["permitida"]).toBe(true);
      const lig = res!["ligacao_id"] as string;
      const h = travarNumero(tel);
      await h.dentro;
      const pid = await pidDe(p);
      const reconf = semFalhaDeTrava(p`select public.telefone_pode_discar(${lig}) as m`);
      expect(await esperouOuTerminou(pid, reconf)).toBe("esperando:advisory");
      const ext = `conv_p13_${randomUUID()}`;
      const [ok] = await semFalhaDeTrava(
        c`select public.telefone_saida_confirmar(${lig}, ${linha}, ${ext}, null) as ok`,
      );
      expect(ok!["ok"]).toBe(true);
      h.liberar();
      await h.fim;
      const [m] = await reconf;
      expect(m!["m"]).toBe("ligacao_invalida");
      await su`update public.ligacoes set status = 'nao_completada', encerrada_em = now() where id = ${lig}`;
    });

    it("P1-4: o pós pelo id da ElevenLabs durante a confirmação ainda sem commit: espera a trava do id, acha a reserva confirmada e fecha", async () => {
      const a = conectar();
      const b = conectar();
      const tel = fone();
      const conversa = await leadWa(a, tel);
      const [res] = await reservar(a, conversa, tel);
      expect(res!["permitida"]).toBe(true);
      const lig = res!["ligacao_id"] as string;
      const ext = `conv_p14_${randomUUID()}`;
      const r = await corrida(
        segurar(
          a,
          (tx) => tx`select public.telefone_saida_confirmar(${lig}, ${linha}, ${ext}, null) as ok`,
        ),
        b,
        (sql) => posConcluir(sql, { ext, texto: true }),
      );
      expect(r.estado).toBe("esperando:advisory");
      expect(r.a[0]!["ok"]).toBe(true);
      expect([r.b[0]!["ligacao_id"], r.b[0]!["decisao"]]).toEqual([lig, "armada"]);
      const [l] =
        await su`select status::text as s, id_externo, texto_depois from public.ligacoes where id = ${lig}`;
      expect([l!["s"], l!["id_externo"], l!["texto_depois"]]).toEqual(["concluida", ext, true]);
    });

    it("P1-5: a conexão apagada enquanto o prender esperava a trava dela: argumento_invalido, sem 23503 e sem gravar", async () => {
      const a = conectar(false);
      const b = conectar();
      const tel = fone();
      const conversa = await leadWa(b, tel);
      const [x] = await su`
        insert into public.conexoes (gateway, nome, id_externo, ativa, status)
        values ('zapi', 'Apagar', ${`apagar-${randomUUID()}`}, false, 'desconectada') returning id`;
      const cx2 = x!["id"] as string;
      const [rr] =
        await su`insert into public.rodadas (conversa_id, status) values (${conversa}, 'rodando') returning id`;
      const rod = rr!["id"] as string;
      const r = await corrida(
        segurar(a, (tx) => tx`delete from public.conexoes where id = ${cx2}`),
        b,
        (sql) => sql`select public.telefone_prender_destino(${rod}, ${cx2}, ${tel}) as r`,
      );
      expect(r.estado).toMatch(/^esperando:/);
      expect(r.b[0]!["r"]).toBe("argumento_invalido");
      const [p] =
        await su`select telefone_conexao_id, telefone_numero from public.rodadas where id = ${rod}`;
      expect([p!["telefone_conexao_id"], p!["telefone_numero"]]).toEqual([null, null]);
      await su`update public.rodadas set status = 'falhou' where id = ${rod}`;
    });

    it("P1-5: com o prender esperando a rodada, a exclusão da conexão espera o prender; o par fica gravado e a exclusão deixa a conexão nula e o número", async () => {
      const h = conectar(false);
      const b = conectar();
      const c = conectar(false);
      const tel = fone();
      const conversa = await leadWa(b, tel);
      const [x] = await su`
        insert into public.conexoes (gateway, nome, id_externo, ativa, status)
        values ('zapi', 'Apagar', ${`apagar-${randomUUID()}`}, false, 'desconectada') returning id`;
      const cx2 = x!["id"] as string;
      const [rr] =
        await su`insert into public.rodadas (conversa_id, status) values (${conversa}, 'rodando') returning id`;
      const rod = rr!["id"] as string;
      // a rodada travada por outro (o fim da rodada, por exemplo)
      const seg = segurar(h, (tx) => tx`select 1 from public.rodadas where id = ${rod} for update`);
      await seg.dentro;
      const pidB = await pidDe(b);
      const prender = semFalhaDeTrava(
        b`select public.telefone_prender_destino(${rod}, ${cx2}, ${tel}) as r`,
      );
      expect(await esperouOuTerminou(pidB, prender)).toMatch(/^esperando:/);
      // a exclusão da conexão espera a trava da chave que o prender já tem
      const pidC = await pidDe(c);
      const apagar = semFalhaDeTrava(c`delete from public.conexoes where id = ${cx2} returning id`);
      expect(await esperouOuTerminou(pidC, apagar)).toMatch(/^esperando:/);
      seg.liberar();
      await seg.fim;
      const [pr] = await prender;
      expect(pr!["r"]).toBe("presa");
      const apagadas = await apagar;
      expect(apagadas.length).toBe(1);
      const [p] =
        await su`select telefone_conexao_id, telefone_numero from public.rodadas where id = ${rod}`;
      expect([p!["telefone_conexao_id"], p!["telefone_numero"]]).toEqual([null, tel]);
      await su`update public.rodadas set status = 'falhou' where id = ${rod}`;
    });

    /**
     * Uma Z-API sem mensagens (a conexão que se pode apagar: mensagens.conexao_id é restrict) no
     * lugar da conexão da corrida; voltar() religa a da corrida.
     */
    async function zapiNoLugar() {
      const [x] = await su`
        insert into public.conexoes (gateway, nome, id_externo, ativa, status)
        values ('zapi', 'Texto', ${`texto-${randomUUID()}`}, false, 'desconectada') returning id`;
      const z = x!["id"] as string;
      await su`update public.conexoes set ativa = false, status = 'desconectada' where id = ${cx}`;
      await su`update public.conexoes set ativa = true, status = 'conectada' where id = ${z}`;
      const voltar = async () => {
        await su`update public.conexoes set ativa = false, status = 'desconectada'
                  where id <> ${cx} and ativa`;
        await su`update public.conexoes set ativa = true, status = 'conectada' where id = ${cx}`;
      };
      return { z, voltar };
    }

    /** O texto depois gravado na ligação. */
    async function textoDepois(lig: string) {
      const [l] = await su`select texto_depois, texto_conexao_id, texto_numero
                             from public.ligacoes where id = ${lig}`;
      return [l!["texto_depois"], l!["texto_conexao_id"], l!["texto_numero"]];
    }

    it("P1-11: o reenvio do pós (já decidido, a ligação aponta para a conexão do texto) contra a exclusão dela: o pós não trava a conexão; a exclusão espera a ligação e a deixa nula; ao contrário, o pós espera; sem deadlock", async () => {
      const p = conectar();
      const d = conectar(false);
      const tel = fone();
      const conversa = await leadWa(p, tel);
      const { z, voltar } = await zapiNoLugar();
      try {
        const ext = `conv_p111_${randomUUID()}`;
        const [e] = await entrar(p, tel, ext);
        expect(e!["permitida"]).toBe(true);
        const lig = e!["ligacao_id"] as string;
        expect(e!["conversa_id"]).toBe(conversa);
        // o pós inicial autoriza o texto pela Z-API: a ligação passa a apontar para ela
        const [p1] = await posConcluir(p, { ext, texto: true, cx: z });
        expect(["armada", "gravada"]).toContain(p1!["decisao"]);
        expect(await textoDepois(lig)).toEqual([true, z, tel]);
        // o reenvio já travou a ligação (o primeiro passo dele); a exclusão da conexão chega e
        // espera a ligação (a chave estrangeira do texto); então o reenvio segue sem travar a conexão
        const r = await corrida(
          segurarEDepois(
            p,
            (tx) => tx`select 1 from public.ligacoes where id = ${lig} for update`,
            (tx) => posConcluir(tx, { ext, texto: true, cx: z }),
          ),
          d,
          (sql) => sql`delete from public.conexoes where id = ${z} returning id`,
        );
        expect(r.estado).toMatch(/^esperando:/);
        expect(r.a[1][0]!["decisao"]).toBe("ja_decidida");
        expect(r.b.length).toBe(1);
        expect(await textoDepois(lig)).toEqual([true, null, tel]);
      } finally {
        await voltar();
      }
      // ao contrário: a exclusão no meio (a ligação já com a conexão nula, sem commit); o reenvio
      // espera a ligação e vê a decisão
      const tel2 = fone();
      await leadWa(p, tel2);
      const outra = await zapiNoLugar();
      try {
        const ext2 = `conv_p111b_${randomUUID()}`;
        const [e2] = await entrar(p, tel2, ext2);
        const lig2 = e2!["ligacao_id"] as string;
        await posConcluir(p, { ext: ext2, texto: true, cx: outra.z });
        expect(await textoDepois(lig2)).toEqual([true, outra.z, tel2]);
        const r2 = await corrida(
          segurar(d, (tx) => tx`delete from public.conexoes where id = ${outra.z} returning id`),
          p,
          (sql) => posConcluir(sql, { ext: ext2, texto: true, cx: outra.z }),
        );
        expect(r2.estado).toMatch(/^esperando:/);
        expect(r2.a.length).toBe(1);
        expect(r2.b[0]!["decisao"]).toBe("ja_decidida");
        expect(await textoDepois(lig2)).toEqual([true, null, tel2]);
      } finally {
        await outra.voltar();
      }
    });

    it("P1-11: o pós inicial contra a exclusão da conexão do texto: com a exclusão no meio, o pós espera a conexão e grava false (conexao_invalida); com o pós no meio, a exclusão espera e deixa a conexão nula; sem 23503 e sem deadlock", async () => {
      const p = conectar();
      const d = conectar(false);
      // a exclusão no meio: nenhuma ligação aponta para a conexão, e ela termina sem esperar
      const tel = fone();
      await leadWa(p, tel);
      const um = await zapiNoLugar();
      try {
        const ext = `conv_p111c_${randomUUID()}`;
        const [e] = await entrar(p, tel, ext);
        const lig = e!["ligacao_id"] as string;
        const r = await corrida(
          segurar(d, (tx) => tx`delete from public.conexoes where id = ${um.z} returning id`),
          p,
          (sql) => posConcluir(sql, { ext, texto: true, cx: um.z }),
        );
        expect(r.estado).toMatch(/^esperando:/);
        expect(r.a.length).toBe(1);
        expect(r.b[0]!["decisao"]).toBe("conexao_invalida");
        expect(await textoDepois(lig)).toEqual([false, null, null]);
        const [l] = await su`select status::text as s from public.ligacoes where id = ${lig}`;
        expect(l!["s"]).toBe("concluida");
      } finally {
        await um.voltar();
      }
      // o pós no meio (a conexão travada para leitura e a ligação já apontando para ela, sem
      // commit): a exclusão espera; depois, a ligação fica com a conexão nula e o número
      const tel2 = fone();
      await leadWa(p, tel2);
      const dois = await zapiNoLugar();
      try {
        const ext2 = `conv_p111d_${randomUUID()}`;
        const [e2] = await entrar(p, tel2, ext2);
        const lig2 = e2!["ligacao_id"] as string;
        const r2 = await corrida(
          segurar(p, (tx) => posConcluir(tx, { ext: ext2, texto: true, cx: dois.z })),
          d,
          (sql) => sql`delete from public.conexoes where id = ${dois.z} returning id`,
        );
        expect(r2.estado).toMatch(/^esperando:/);
        expect(["armada", "gravada"]).toContain(r2.a[0]!["decisao"]);
        expect(r2.b.length).toBe(1);
        expect(await textoDepois(lig2)).toEqual([true, null, tel2]);
      } finally {
        await dois.voltar();
      }
    });

    it("P2-11: a prévia não espera a reserva aberta (a linha, o número, o agente, o contato, a conta e a conversa travados): responde na hora, sem ver a reserva sem commit; depois do commit, vê a ligação em andamento", async () => {
      const a = conectar();
      const b = conectar();
      const tel = fone();
      const conversa = await leadWa(a, tel);
      const r = await corrida(
        segurar(a, (tx) => reservar(tx, conversa, tel)),
        b,
        (sql) => sql`select * from public.telefone_saida_previa(${conversa}, ${tel})`,
      );
      expect(r.estado).toBe("terminou");
      expect(r.a[0]!["permitida"]).toBe(true);
      expect(r.b[0]!["motivo"]).toBeNull();
      const [d] = await b`select * from public.telefone_saida_previa(${conversa}, ${tel})`;
      expect(d!["motivo"]).toBe("ligacao_em_andamento");
      expect(d!["reavaliar_em"]).not.toBeNull();
      await su`update public.ligacoes set status = 'nao_completada', encerrada_em = now()
                where id = ${r.a[0]!["ligacao_id"]}`;
    });

    it("AA2: a desativação contra o fechamento da ligação presa pelas presas: com o pós no meio, a desativação espera a ligação e a vê fechada (desativando); com a desativação no meio (ligacao_presa), o pós espera, fecha com a linha, e a próxima desativa; sem deadlock", async () => {
      const a = conectar();
      const b = conectar();
      // a linha sem outra ligação em andamento (as das corridas de antes)
      await su`update public.ligacoes set status = 'nao_completada', encerrada_em = now()
                where linha_id = ${linha} and status = 'em_andamento'`;
      const desativar = (sql: postgres.Sql | postgres.TransactionSql) =>
        sql`select public.telefone_linha_desativar(${linha}) as m`;
      /** Uma entrada presa: em andamento há 40 min, sem pós (o id da conversa). */
      async function presa() {
        const ext = `conv_aa2_${randomUUID()}`;
        const [e] = await entrar(a, fone(), ext);
        expect(e!["permitida"]).toBe(true);
        await su`update public.ligacoes set iniciada_em = now() - interval '40 minutes'
                  where id = ${e!["ligacao_id"]}`;
        return ext;
      }
      // o pós (as presas) no meio: a desativação espera a ligação e a vê fechada
      const ext1 = await presa();
      expect((await desativar(b))[0]!["m"]).toBe("ligacao_presa");
      const r1 = await corrida(
        segurar(a, (tx) => posConcluir(tx, { ext: ext1, duracao: null })),
        b,
        desativar,
      );
      expect(r1.estado).toMatch(/^esperando:/);
      expect(r1.a[0]!["decisao"]).toBe("gravada");
      expect(r1.b[0]!["m"]).toBe("desativando");
      await su`update public.linhas_telefone set situacao = 'ativa' where id = ${linha}`;
      // a desativação no meio, com a ligação presa travada: o pós espera e fecha com a linha
      const ext2 = await presa();
      const r2 = await corrida(
        segurar(b, (tx) => desativar(tx)),
        a,
        (sql) => posConcluir(sql, { ext: ext2, duracao: null }),
      );
      expect(r2.estado).toMatch(/^esperando:/);
      expect(r2.a[0]!["m"]).toBe("ligacao_presa");
      expect(r2.b[0]!["decisao"]).toBe("gravada");
      const [l] = await su`select status::text as s, linha_id from public.ligacoes
                            where id_externo = ${ext2}`;
      expect([l!["s"], l!["linha_id"]]).toEqual(["concluida", linha]);
      expect((await desativar(b))[0]!["m"]).toBe("desativando");
      await su`update public.linhas_telefone set situacao = 'ativa' where id = ${linha}`;
    });

    it("AA2: o pós parado entre a primeira e a segunda gravação da ligação presa (a segunda trava a linha por for key share, pela chave estrangeira) contra a desativação: a desativação trava a linha sem bloquear a chave, espera a ligação e a vê fechada; sem deadlock", async () => {
      const a = conectar();
      const b = conectar();
      await su`update public.ligacoes set status = 'nao_completada', encerrada_em = now()
                where linha_id = ${linha} and status = 'em_andamento'`;
      const ext = `conv_aa2fk_${randomUUID()}`;
      const [e] = await entrar(a, fone(), ext);
      expect(e!["permitida"]).toBe(true);
      await su`update public.ligacoes set iniciada_em = now() - interval '40 minutes'
                where id = ${e!["ligacao_id"]}`;
      const r = await corrida(
        segurarEDepois(
          a,
          // a primeira gravação da ligação (a ligação travada; a linha ainda não)
          (tx) =>
            tx`update public.ligacoes set duracao_s = null where id_externo = ${ext} returning id`,
          (tx) => posConcluir(tx, { ext, duracao: null }),
        ),
        b,
        (sql) => sql`select public.telefone_linha_desativar(${linha}) as m`,
      );
      expect(r.estado).toMatch(/^esperando:/);
      expect(r.a[1][0]!["decisao"]).toBe("gravada");
      expect(r.b[0]!["m"]).toBe("desativando");
      await su`update public.linhas_telefone set situacao = 'ativa' where id = ${linha}`;
    });

    it("o Atender contra o pós de uma ligação do mesmo agente, com a chave estrangeira do agente já travada e a da linha ainda não: o Atender trava a linha sem bloquear a chave e espera o agente; sem deadlock", async () => {
      const a = conectar();
      const b = conectar();
      const ext = `conv_atender_${randomUUID()}`;
      const [e] = await entrar(a, fone(), ext);
      expect(e!["permitida"]).toBe(true);
      const [lt] = await su`select parametros ->> 'atualizadaEm' as rev from public.linhas_telefone
                             where id = ${linha}`;
      const r = await corrida(
        segurarEDepois(
          a,
          // a chave estrangeira da ligação para o agente, que a segunda gravação refaz antes da linha
          (tx) => tx`select 1 from public.ligacao_agentes where id = ${agente} for key share`,
          (tx) => posConcluir(tx, { ext }),
        ),
        b,
        (sql) => sql`select public.telefone_atender(${agente}, ${lt!["rev"] as string}) as m`,
      );
      expect(r.estado).toMatch(/^esperando:/);
      expect(r.a[1][0]!["decisao"]).toBe("gravada");
      expect(r.b[0]!["m"]).toBe("ok");
    });

    /**
     * Três ao mesmo tempo (as da revisão 3 do PR 1): uma terceira conexão segura a conversa; o pós
     * chega e para nela, já com a ligação travada; a exclusão chega e para (na linha, no agente ou na
     * conexão que o pós já travou, ou na ligação); a conversa solta, e os dois terminam. Com o pós
     * que trava a ligação antes do que ela aponta, a segunda gravação da ligação pedia a chave da
     * linha apagada e fechava o ciclo (40P01).
     */
    async function tresTempos<B, C>(
      conversa: string,
      pos: { sql: postgres.Sql; chamar: (sql: postgres.Sql) => Promise<B> },
      exclusao: { sql: postgres.Sql; chamar: (sql: postgres.Sql) => Promise<C> },
    ) {
      const x = segurar(
        conectar(false),
        (tx) => tx`select 1 from public.conversas where id = ${conversa} for update`,
      );
      await x.dentro;
      const pidPos = await pidDe(pos.sql);
      const p = pos.chamar(pos.sql);
      const estadoPos = await esperouOuTerminou(pidPos, p);
      const pidExc = await pidDe(exclusao.sql);
      const d = exclusao.chamar(exclusao.sql);
      const estadoExclusao = await esperouOuTerminou(pidExc, d);
      console.info(`o pós: ${estadoPos}; a exclusão: ${estadoExclusao}`);
      x.liberar();
      const [, b, c] = await semFalhaDeTrava(Promise.all([x.fim, p, d]));
      return { estadoPos, estadoExclusao, pos: b, exclusao: c };
    }

    it("P1-14: o reenvio pelo uuid com o id real (a reserva já decidida pelo uuid, ainda provisória, apontando para a conexão do texto) contra a exclusão dela: o id e o encerramento numa gravação só, sem refazer a chave estrangeira da conexão; a primeira decisão fica; sem deadlock", async () => {
      const p = conectar();
      const d = conectar(false);
      const tel = fone();
      const conversa = await leadWa(p, tel);
      const [res] = await reservar(p, conversa, tel);
      expect(res!["permitida"]).toBe(true);
      const lig = res!["ligacao_id"] as string;
      const { z, voltar } = await zapiNoLugar();
      try {
        // o pós pelo uuid, sem o id: concluída, o texto pela Z-API; a reserva continua provisória
        const [p1] = await posConcluir(p, { ligacao: lig, texto: true, cx: z });
        expect(["armada", "gravada"]).toContain(p1!["decisao"]);
        expect(await textoDepois(lig)).toEqual([true, z, tel]);
        const real = `conv_p114_${randomUUID()}`;
        const r = await tresTempos(
          conversa,
          {
            sql: p,
            chamar: (sql) =>
              posConcluir(sql, { ligacao: lig, ext: real, duracao: 120, texto: true, cx: z }),
          },
          {
            sql: d,
            chamar: (sql) => sql`delete from public.conexoes where id = ${z} returning id`,
          },
        );
        expect(r.estadoPos).toMatch(/^esperando:/);
        expect(r.estadoExclusao).toMatch(/^esperando:/);
        expect(r.pos[0]!["decisao"]).toBe("ja_decidida");
        expect(r.exclusao.length).toBe(1);
        const [l] =
          await su`select l.id_externo, l.duracao_s, l.status::text as s, m.id_externo as bolha
                               from public.ligacoes l join public.mensagens m on m.id = l.mensagem_id
                              where l.id = ${lig}`;
        expect([l!["id_externo"], l!["duracao_s"], l!["s"], l!["bolha"]]).toEqual([
          real,
          120,
          "concluida",
          `ligacao:${real}`,
        ]);
        expect(await textoDepois(lig)).toEqual([true, null, tel]);
      } finally {
        await voltar();
      }
    });

    it("o pós da ligação presa contra a exclusão do agente dela (o caso da P1-13 pelo agente): o pós trava o agente (for key share) antes da ligação; a exclusão espera o pós e deixa o agente nulo; sem deadlock", async () => {
      const p = conectar();
      const d = conectar(false);
      const [a2] = await su`
        insert into public.ligacao_agentes (nome, atende, id_externo, linha_id_externo)
        values ('Outro', false, ${`agent_wa_${randomUUID()}`}, ${`agent_tel_${randomUUID()}`})
        returning id`;
      const ag = a2!["id"] as string;
      const ext = `conv_agente_${randomUUID()}`;
      const [e] = await p`select * from public.telefone_iniciar_entrada(${linha}, ${fone()}, 'Lead',
                                                                           ${ext}, ${ag}, null, true)`;
      expect(e!["permitida"]).toBe(true);
      const lig = e!["ligacao_id"] as string;
      await su`update public.ligacoes set iniciada_em = now() - interval '40 minutes' where id = ${lig}`;
      // o apagar do agente: a presa não segura os canais; depois, a linha dele
      const [s] = await p`select * from public.ligacao_agente_soltar_canais(${ag})`;
      expect(s!["motivo"]).toBe(null);
      const r = await tresTempos(
        e!["conversa_id"] as string,
        { sql: p, chamar: (sql) => posConcluir(sql, { ext, duracao: null }) },
        {
          sql: d,
          chamar: (sql) => sql`delete from public.ligacao_agentes where id = ${ag} returning id`,
        },
      );
      expect(r.estadoPos).toMatch(/^esperando:/);
      expect(r.estadoExclusao).toMatch(/^esperando:/);
      expect(r.pos[0]!["decisao"]).toBe("gravada");
      expect(r.exclusao.length).toBe(1);
      const [l] =
        await su`select status::text as s, agente_id from public.ligacoes where id = ${lig}`;
      expect([l!["s"], l!["agente_id"]]).toEqual(["concluida", null]);
    });

    it("P1-15: o fechamento sem prova (o uuid e o id provisório esperado) contra a confirmação que grava o id real: o pós espera a ligação e, com o id real, devolve id_divergente sem encerrar; só pelo id provisório, o mesmo; a reserva que continua provisória fecha", async () => {
      const a = conectar();
      const b = conectar();
      const tel = fone();
      const conversa = await leadWa(a, tel);
      /** A reserva e a confirmação dela segurada no meio; o fechamento sem prova chega. */
      async function confirmadaNoMeio(
        fechar: (sql: postgres.Sql, lig: string, prov: string) => Promise<postgres.Row[]>,
      ) {
        const [res] = await reservar(a, conversa, tel);
        expect(res!["permitida"]).toBe(true);
        const lig = res!["ligacao_id"] as string;
        const prov = res!["id_externo"] as string;
        const real = `conv_p115_${randomUUID()}`;
        const r = await corrida(
          segurar(
            a,
            (tx) =>
              tx`select public.telefone_saida_confirmar(${lig}, ${linha}, ${real}, null) as ok`,
          ),
          b,
          (sql) => fechar(sql, lig, prov),
        );
        expect(r.estado).toMatch(/^esperando:/);
        expect(r.a[0]!["ok"]).toBe(true);
        expect(r.b[0]!["decisao"]).toBe("id_divergente");
        const [l] = await su`select status::text as s, id_externo, encerrada_em from public.ligacoes
                              where id = ${lig}`;
        expect([l!["s"], l!["id_externo"], l!["encerrada_em"]]).toEqual([
          "em_andamento",
          real,
          null,
        ]);
        // o worker relê e consulta pelo id real: o pós com ele fecha
        const [f] = await posConcluir(b, { ligacao: lig, ext: real, duracao: 30 });
        expect(f!["decisao"]).toBe("gravada");
      }
      await confirmadaNoMeio((sql, lig, prov) =>
        posConcluir(sql, { ligacao: lig, ext: prov, status: "nao_completada", duracao: null }),
      );
      await confirmadaNoMeio((sql, _lig, prov) =>
        posConcluir(sql, { ext: prov, status: "nao_completada", duracao: null }),
      );
      // a reserva que continua provisória: o mesmo fechamento fecha
      const [res] = await reservar(a, conversa, tel);
      const lig = res!["ligacao_id"] as string;
      const [f] = await posConcluir(b, {
        ligacao: lig,
        ext: res!["id_externo"] as string,
        status: "nao_completada",
        duracao: null,
      });
      expect(f!["decisao"]).toBe("nao_elegivel");
      const [l] =
        await su`select status::text as s, id_externo from public.ligacoes where id = ${lig}`;
      expect([l!["s"], l!["id_externo"]]).toEqual(["nao_completada", res!["id_externo"]]);
    });

    it("P1-13: o pós tardio que grava o id real contra a exclusão final da linha: o pós trava a linha (for key share) antes da ligação; com o pós no meio, a exclusão espera e deixa a linha nula; com a exclusão no meio, o pós espera e vê a ligação sem linha (ligacao_de_outro_canal, nada gravado); sem deadlock", async () => {
      const p = conectar();
      const d = conectar(false);
      // a linha sem outra ligação em andamento (as das corridas de antes)
      await su`update public.ligacoes set status = 'nao_completada', encerrada_em = now()
                where linha_id = ${linha} and status = 'em_andamento'`;
      const [lt] = await su`select * from public.linhas_telefone where id = ${linha}`;
      const voltarLinha = () =>
        su`insert into public.linhas_telefone (id, provedor, numero, id_externo, situacao, nome_empresa,
                                               saida_ligada, teto_diario, tentativas_por_contato,
                                               parametros)
           values (${linha}, ${lt!["provedor"] as string}, ${lt!["numero"] as string},
                   ${lt!["id_externo"] as string}, 'ativa', ${lt!["nome_empresa"] as string}, true, 500, 5,
                   ${su.json(lt!["parametros"] as postgres.JSONValue)})`;
      const desativar = async () =>
        (await p`select public.telefone_linha_desativar(${linha}) as m`)[0]!["m"];
      /** A saída incerta fechada pelo uuid e pelo id provisório (nao_completada). */
      async function incerta() {
        const tel = fone();
        const conversa = await leadWa(p, tel);
        const [res] = await reservar(p, conversa, tel);
        expect(res!["permitida"]).toBe(true);
        const lig = res!["ligacao_id"] as string;
        const [f] = await posConcluir(p, {
          ligacao: lig,
          ext: res!["id_externo"] as string,
          status: "nao_completada",
          duracao: null,
        });
        expect(f!["decisao"]).toBe("nao_elegivel");
        return { lig, conversa, prov: res!["id_externo"] as string };
      }
      // o pós no meio (a linha e a ligação travadas, esperando a conversa): a exclusão espera
      const um = await incerta();
      expect(await desativar()).toBe("desativando");
      const real1 = `conv_p113a_${randomUUID()}`;
      const r1 = await tresTempos(
        um.conversa,
        { sql: p, chamar: (sql) => posConcluir(sql, { ligacao: um.lig, ext: real1, duracao: 40 }) },
        {
          sql: d,
          chamar: (sql) => sql`delete from public.linhas_telefone where id = ${linha} returning id`,
        },
      );
      expect(r1.estadoPos).toMatch(/^esperando:/);
      expect(r1.estadoExclusao).toMatch(/^esperando:/);
      expect(r1.pos[0]!["decisao"]).toBe("gravada");
      expect(r1.exclusao.length).toBe(1);
      const [l1] = await su`select id_externo, status::text as s, linha_id from public.ligacoes
                             where id = ${um.lig}`;
      expect([l1!["id_externo"], l1!["s"], l1!["linha_id"]]).toEqual([real1, "concluida", null]);
      await voltarLinha();
      // ao contrário: a exclusão no meio (a linha apagada e as ligações dela sem linha, sem commit);
      // o pós espera a linha e vê a ligação sem linha
      const dois = await incerta();
      expect(await desativar()).toBe("desativando");
      const real2 = `conv_p113b_${randomUUID()}`;
      const r2 = await corrida(
        segurar(d, (tx) => tx`delete from public.linhas_telefone where id = ${linha} returning id`),
        p,
        (sql) => posConcluir(sql, { ligacao: dois.lig, ext: real2, duracao: 40 }),
      );
      expect(r2.estado).toMatch(/^esperando:/);
      expect(r2.a.length).toBe(1);
      expect(r2.b[0]!["decisao"]).toBe("ligacao_de_outro_canal");
      const [l2] = await su`select id_externo, status::text as s, linha_id from public.ligacoes
                             where id = ${dois.lig}`;
      expect([l2!["id_externo"], l2!["s"], l2!["linha_id"]]).toEqual([
        dois.prov,
        "nao_completada",
        null,
      ]);
      await voltarLinha();
    });

    it("P2-15: a renovação da ativação (a gravação pelo mesmo carimbo) comitada entre a leitura do servidor e a desativação com o carimbo lido: a desativação espera a linha e devolve linha_mudou; ao contrário, a renovação espera e não grava (a desativação trocou o carimbo)", async () => {
      const p = conectar();
      const d = conectar(false);
      // a linha sem ligação em andamento (as das corridas de antes)
      await su`update public.ligacoes set status = 'nao_completada', encerrada_em = now()
                where linha_id = ${linha} and status = 'em_andamento'`;
      await su`update public.linhas_telefone set situacao = 'ativa' where id = ${linha}`;
      const carimbo = async () =>
        (
          await su`select parametros ->> 'atualizadaEm' as c, situacao::text as s
                    from public.linhas_telefone where id = ${linha}`
        )[0]!;
      /** A renovação do servidor: troca o carimbo só se ele ainda é o lido. */
      const renovar = (sql: postgres.Sql | postgres.TransactionSql, lido: string, novo: string) =>
        sql`update public.linhas_telefone
               set parametros = jsonb_set(parametros, '{atualizadaEm}', to_jsonb(${novo}::text))
             where id = ${linha} and parametros ->> 'atualizadaEm' = ${lido}
             returning id`;
      const desativar = (sql: postgres.Sql | postgres.TransactionSql, lido: string) =>
        sql`select public.telefone_linha_desativar(${linha}, ${lido}) as m`;
      // o servidor lê o carimbo e decide abandonar a ativação; a renovação comita no meio
      const c0 = String((await carimbo())["c"]);
      const c1 = `2026-12-03T10:00:00.${String(Date.now() % 1000).padStart(3, "0")}Z`;
      const r1 = await corrida(
        segurar(d, (tx) => renovar(tx, c0, c1)),
        p,
        (sql) => desativar(sql, c0),
      );
      expect(r1.estado).toMatch(/^esperando:/);
      expect(r1.a.length).toBe(1);
      expect(r1.b[0]!["m"]).toBe("linha_mudou");
      expect(await carimbo()).toEqual({ c: c1, s: "ativa" });
      // ao contrário: a desativação com o carimbo de agora no meio; a renovação pelo mesmo carimbo
      // espera a linha e, com o carimbo trocado pela desativação, não grava
      const c2 = "2026-12-03T11:00:00.000Z";
      const r2 = await corrida(
        segurar(p, (tx) => desativar(tx, c1)),
        d,
        (sql) => renovar(sql, c1, c2),
      );
      expect(r2.estado).toMatch(/^esperando:/);
      expect(r2.a[0]!["m"]).toBe("desativando");
      expect(r2.b.length).toBe(0);
      const fim = await carimbo();
      expect(fim["s"]).toBe("desativando");
      expect([c1, c2]).not.toContain(fim["c"]);
      await su`update public.linhas_telefone set situacao = 'ativa' where id = ${linha}`;
    });

    // ---- o envio 5 (nina_telefone_adaptador) ----

    it.skipIf(!banco?.temAdaptador)(
      "desvio 111: a escrita do gêmeo contra a desmontagem que toma a vez, zera a coluna e apaga a linha: a escrita espera a linha e não grava; com a escrita no meio, a desmontagem espera e zera depois",
      async () => {
        const e = conectar();
        const d = conectar(false);
        const gemeo = `agent_tel_${randomUUID()}`;
        const [x] = await su`
          insert into public.ligacao_agentes (nome, id_externo)
          values ('Gêmeo', ${`agent_wa_${randomUUID()}`}) returning id`;
        const agenteX = x!["id"] as string;
        const comVez = async () =>
          su`update public.linhas_telefone
                set situacao = 'ativa',
                    parametros = parametros || ${su.json({
                      criados: [{ tipo: "agente", id: gemeo }],
                      reconciliando: {
                        dono: "dono-1",
                        ate: new Date(Date.now() + 120_000).toISOString(),
                      },
                    })}::jsonb
              where id = ${linha}`;
        const gravar = (sql: postgres.Sql | postgres.TransactionSql) =>
          sql`select public.telefone_gravar_gemeo(${agenteX}, ${sql.json({
            linhaIdExterno: gemeo,
            seLinhaIdExterno: null,
            seDaLinha: linha,
            seVez: { dono: "dono-1", situacoes: ["ativando", "ativa", "com_pendencias"] },
          })}) as ok`;
        const coluna = async () =>
          (
            await su`select linha_id_externo as c from public.ligacao_agentes where id = ${agenteX}`
          )[0]!["c"];
        /** A desmontagem: toma a vez, zera os gêmeos da linha e (com apagar) apaga a linha. */
        const desmontar = async (tx: postgres.TransactionSql, apagar: boolean) => {
          await tx`update public.linhas_telefone
                      set situacao = 'desativando',
                          parametros = jsonb_set(parametros, '{reconciliando}',
                                                 ${tx.json({ dono: "desmontagem", ate: new Date(Date.now() + 120_000).toISOString() })}::jsonb)
                    where id = ${linha}`;
          await tx`update public.ligacao_agentes set linha_id_externo = null
                    where linha_id_externo = ${gemeo}`;
          if (apagar) await tx`delete from public.linhas_telefone where id = ${linha}`;
        };
        // 1. a desmontagem que toma a vez no meio: a escrita espera a linha e, relida, não grava
        await comVez();
        const r1 = await corrida(
          segurar(d, (tx) => desmontar(tx, false)),
          e,
          (sql) => gravar(sql),
        );
        expect(r1.estado).toMatch(/^esperando:/);
        expect(r1.b[0]!["ok"]).toBe(false);
        expect(await coluna()).toBeNull();
        // 2. com a escrita no meio, a desmontagem espera a linha; o id gravado sai no zerar dela
        await comVez();
        const r2 = await corrida(
          segurar(e, (tx) => gravar(tx)),
          d,
          (sql) => sql.begin((tx) => desmontar(tx, false)),
        );
        expect(r2.estado).toMatch(/^esperando:/);
        expect(r2.a[0]!["ok"]).toBe(true);
        expect(await coluna()).toBeNull();
        // 3. a desmontagem inteira no meio (a linha apagada): a escrita espera e não grava nada
        await comVez();
        const [copia] =
          await su`select to_jsonb(lt) as j from public.linhas_telefone lt where id = ${linha}`;
        const r3 = await corrida(
          segurar(d, (tx) => desmontar(tx, true)),
          e,
          (sql) => gravar(sql),
        );
        expect(r3.estado).toMatch(/^esperando:/);
        expect(r3.b[0]!["ok"]).toBe(false);
        expect(await coluna()).toBeNull();
        // a linha volta, com o mesmo id, para as corridas seguintes
        await su`insert into public.linhas_telefone
                  select * from jsonb_populate_record(null::public.linhas_telefone, ${su.json(copia!["j"] as never)})`;
        await su`update public.linhas_telefone set situacao = 'ativa', parametros = parametros - 'reconciliando' - 'criados'
                  where id = ${linha}`;
        await su`delete from public.ligacao_agentes where id = ${agenteX}`;
      },
    );

    /** Um agente novo, sem gêmeo do telefone. */
    async function agenteSemGemeo(nome: string): Promise<string> {
      const [x] = await su`
        insert into public.ligacao_agentes (nome, id_externo)
        values (${nome}, ${`agent_wa_${randomUUID()}`}) returning id`;
      return x!["id"] as string;
    }

    /** A vez de dono-1, com o gêmeo em criados, vencendo em `ms` pelo relógio do banco. */
    async function vezDoGemeo(gemeo: string, ms: number): Promise<string> {
      const [r] = await su`
        update public.linhas_telefone
           set situacao = 'ativa',
               parametros = parametros || jsonb_build_object(
                 'criados', jsonb_build_array(jsonb_build_object('tipo', 'agente', 'id', ${gemeo}::text)),
                 'reconciliando', jsonb_build_object('dono', 'dono-1', 'ate',
                   to_char((clock_timestamp() + ${`${ms} milliseconds`}::interval) at time zone 'UTC',
                           'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
         where id = ${linha}
     returning parametros -> 'reconciliando' ->> 'ate' as ate`;
      return String(r!["ate"]);
    }

    /** A escrita do gêmeo pela RPC do envio 5, com as condições da reconciliação. */
    function gravarGemeo(sql: postgres.Sql, agente: string, gemeo: string) {
      return sql`select public.telefone_gravar_gemeo(${agente}, ${sql.json({
        linhaIdExterno: gemeo,
        seLinhaIdExterno: null,
        seDaLinha: linha,
        seVez: { dono: "dono-1", situacoes: ["ativando", "ativa", "com_pendencias"] },
      })}) as ok`;
    }

    async function colunaDoGemeo(agente: string): Promise<unknown> {
      return (
        await su`select linha_id_externo as c from public.ligacao_agentes where id = ${agente}`
      )[0]!["c"];
    }

    /** Espera o relógio do banco passar de `ate`. */
    async function esperarVencer(ate: string): Promise<void> {
      for (;;) {
        const [r] = await su`select clock_timestamp() > ${ate}::timestamptz as venceu`;
        if (r!["venceu"]) return;
        await new Promise((ok) => setTimeout(ok, 50));
      }
    }

    it.skipIf(!banco?.temAdaptador)(
      "P2-1 da revisão 2 do adaptador: a vez que vence enquanto a escrita do gêmeo espera a trava da linha, ou a do agente (sem ninguém mudar nada): a escrita não grava, e a coluna fica nula; solta antes do prazo, grava",
      async () => {
        const e = conectar();
        const d = conectar(false);
        const gemeo = `agent_tel_${randomUUID()}`;
        const agenteX = await agenteSemGemeo("Gêmeo");
        const vezPor = (ms: number) => vezDoGemeo(gemeo, ms);
        const gravar = (sql: postgres.Sql) => gravarGemeo(sql, agenteX, gemeo);
        const coluna = () => colunaDoGemeo(agenteX);
        /** A outra transação segura a trava (só a trava: nada muda na linha nem no agente). */
        const segurarTrava = (trava: "linha" | "agente") =>
          segurar(d, (tx) =>
            trava === "linha"
              ? tx`select 1 from public.linhas_telefone where id = ${linha} for no key update`
              : tx`select 1 from public.ligacao_agentes where id = ${agenteX} for no key update`,
          );
        for (const trava of ["linha", "agente"] as const) {
          // a escrita começa com a vez valendo e para na trava; a vez vence durante a espera
          const ate = await vezPor(1500);
          const s = segurarTrava(trava);
          await s.dentro;
          const pid = await pidDe(e);
          const p = gravar(e);
          const estado = await esperouOuTerminou(pid, p);
          console.info(`a escrita do gêmeo, com a trava ${trava}: ${estado}`);
          expect(estado).toMatch(/^esperando:/);
          await esperarVencer(ate);
          s.liberar();
          const [r] = await semFalhaDeTrava(Promise.all([p, s.fim]));
          expect({ trava, ok: r[0]!["ok"] }).toEqual({ trava, ok: false });
          expect(await coluna()).toBeNull();
        }
        // a trava solta dentro do prazo: a escrita espera e grava
        for (const trava of ["linha", "agente"] as const) {
          await su`update public.ligacao_agentes set linha_id_externo = null where id = ${agenteX}`;
          await vezPor(120_000);
          const r = await corrida(segurarTrava(trava), e, gravar);
          expect(r.estado).toMatch(/^esperando:/);
          expect({ trava, ok: r.b[0]!["ok"] }).toEqual({ trava, ok: true });
          expect(await coluna()).toBe(gemeo);
        }
        await su`update public.linhas_telefone set parametros = parametros - 'reconciliando' - 'criados'
                  where id = ${linha}`;
        await su`delete from public.ligacao_agentes where id = ${agenteX}`;
      },
    );

    it.skipIf(!banco?.temAdaptador)(
      "P2-1 da revisão 3 do adaptador: a escrita do gêmeo muda a coluna única; contra o for key share no agente (o do pós e o da chave estrangeira de ligacoes.agente_id) e contra outra transação com o mesmo id no índice único, a vez que vence na espera não grava e a coluna fica nula; soltos dentro do prazo, grava",
      async () => {
        const e = conectar();
        const d = conectar(false);
        const gemeo = `agent_tel_${randomUUID()}`;
        const agenteX = await agenteSemGemeo("Gêmeo");
        const agenteY = await agenteSemGemeo("Outro");
        const gravar = (sql: postgres.Sql) => gravarGemeo(sql, agenteX, gemeo);
        const desfazer = new Error("desfazer");
        /**
         * Quem segura: o for key share no agente (só a trava, como o pós e a chave estrangeira de
         * ligacoes.agente_id: compatível com o for no key update, não com a trava de quem muda a coluna
         * única), ou o mesmo id gravado no agente Y e ainda sem commit (o índice único faz a escrita
         * esperar essa transação), desfeito ao soltar.
         */
        const segurarCaso = (caso: "key share" | "indice unico") => {
          if (caso === "key share") {
            return segurar(
              d,
              (tx) => tx`select 1 from public.ligacao_agentes where id = ${agenteX} for key share`,
            );
          }
          let liberar!: () => void;
          const solta = new Promise<void>((ok) => (liberar = ok));
          let pronto!: () => void;
          const dentro = new Promise<void>((ok) => (pronto = ok));
          const fim = d
            .begin(async (tx) => {
              await tx`update public.ligacao_agentes set linha_id_externo = ${gemeo} where id = ${agenteY}`;
              pronto();
              await solta;
              throw desfazer;
            })
            .catch((err: unknown) => {
              pronto();
              if (err !== desfazer) throw err;
              return null;
            });
          return { fim, liberar, dentro };
        };
        for (const caso of ["key share", "indice unico"] as const) {
          // a escrita começa com a vez valendo e espera; a vez vence durante a espera
          const ate = await vezDoGemeo(gemeo, 1500);
          const s = segurarCaso(caso);
          await s.dentro;
          const pid = await pidDe(e);
          const p = gravar(e);
          const estado = await esperouOuTerminou(pid, p);
          console.info(`a escrita do gêmeo, com ${caso}: ${estado}`);
          expect(estado).toMatch(/^esperando:/);
          await esperarVencer(ate);
          s.liberar();
          const [r] = await semFalhaDeTrava(Promise.all([p, s.fim]));
          expect({ caso, ok: r[0]!["ok"] }).toEqual({ caso, ok: false });
          expect(await colunaDoGemeo(agenteX)).toBeNull();
          expect(await colunaDoGemeo(agenteY)).toBeNull();
        }
        // soltos dentro do prazo: a escrita espera e grava
        for (const caso of ["key share", "indice unico"] as const) {
          await su`update public.ligacao_agentes set linha_id_externo = null where id = ${agenteX}`;
          await vezDoGemeo(gemeo, 120_000);
          const r = await corrida(segurarCaso(caso), e, gravar);
          expect(r.estado).toMatch(/^esperando:/);
          expect({ caso, ok: r.b[0]!["ok"] }).toEqual({ caso, ok: true });
          expect(await colunaDoGemeo(agenteX)).toBe(gemeo);
          expect(await colunaDoGemeo(agenteY)).toBeNull();
        }
        await su`update public.linhas_telefone set parametros = parametros - 'reconciliando' - 'criados'
                  where id = ${linha}`;
        await su`delete from public.ligacao_agentes where id in (${agenteX}, ${agenteY})`;
      },
    );

    it.skipIf(!banco?.temAdaptador)(
      "P2-2: a garantia de quem atende contra a escolha de outro pedido no meio (o Atender do WhatsApp e o da linha): a garantia espera e não desfaz a escolha; o escolhido continua atendendo",
      async () => {
        const g = conectar();
        const o = conectar();
        const antes = (await su`select id from public.ligacao_agentes where atende`)[0]![
          "id"
        ] as string;
        const novo = async (nome: string) =>
          (
            await su`insert into public.ligacao_agentes (nome, id_externo)
                     values (${nome}, ${`agent_wa_${randomUUID()}`}) returning id`
          )[0]!["id"] as string;
        const a = await novo("A");
        const b = await novo("B");
        const garantir = (sql: postgres.Sql) =>
          sql`select public.telefone_garantir_atende(${a}) as quem`;
        const atendem = async () =>
          (await su`select id from public.ligacao_agentes where atende`).map((z) => z["id"]);
        // 1. o Atender do WhatsApp (sem a linha) escolhe B no meio: a garantia de A espera o índice
        // único e devolve B
        await su`update public.ligacao_agentes set atende = false where atende`;
        const r1 = await corrida(
          segurar(o, (tx) => tx`select public.ligacao_agente_atender(${b})`),
          g,
          garantir,
        );
        expect(r1.estado).toMatch(/^esperando:/);
        expect(r1.b[0]!["quem"]).toBe(b);
        expect(await atendem()).toEqual([b]);
        // 2. o Atender da linha escolhe B no meio: a garantia espera a linha e devolve B
        await su`update public.ligacao_agentes set atende = false where atende`;
        const rev = (
          await su`select parametros ->> 'atualizadaEm' as rev from public.linhas_telefone where id = ${linha}`
        )[0]!["rev"] as string;
        const r2 = await corrida(
          segurar(o, (tx) => tx`select public.telefone_atender(${b}, ${rev}) as m`),
          g,
          garantir,
        );
        expect(r2.estado).toMatch(/^esperando:/);
        expect(r2.a[0]!["m"]).toBe("ok");
        expect(r2.b[0]!["quem"]).toBe(b);
        expect(await atendem()).toEqual([b]);
        // 3. sem ninguém: a garantia marca A e liga o atendePendente da linha com a revisão nova
        await su`update public.ligacao_agentes set atende = false where atende`;
        await su`update public.linhas_telefone set parametros = parametros - 'atendePendente' where id = ${linha}`;
        expect((await garantir(g))[0]!["quem"]).toBe(a);
        const [lt] = await su`select parametros from public.linhas_telefone where id = ${linha}`;
        const par = lt!["parametros"] as Record<string, unknown>;
        expect(par["atendePendente"]).toBe(true);
        expect(par["atualizadaEm"]).not.toBe(rev);
        // o de antes volta a atender, para as corridas seguintes
        await su`update public.ligacao_agentes set atende = false where atende`;
        await su`update public.ligacao_agentes set atende = true where id = ${antes}`;
        await su`delete from public.ligacao_agentes where id in (${a}, ${b})`;
      },
    );
  },
);
