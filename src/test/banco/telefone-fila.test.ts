// @vitest-environment node
// A saída com destino preso na fila do envio (spec, seção 9.5; AA7 e P2-22): o
// worker faz pegar_envios, lê telefone_destino_autorizado (a guarda) e, sem o par, falhar_envio com
// destino_da_ligacao_mudou. Aqui a mesma sequência, pela fila de verdade:
// - a fila que já cancelou (Desconectar) ou recusou (troca de conexão: conexao_inativa) a saída fica
//   com o terminal dela, sem envio, mesmo com uma guarda atrasada chamando falhar_envio depois;
// - a guarda que chegou a rodar e perdeu o par fecha com destino_da_ligacao_mudou, e a fila não troca
//   esse terminal depois. (A conexão presa apagada não acontece com saída nela: a chave de
//   mensagens.conexao_id é RESTRICT.)
// Pula sem os 4 envios da telefonia (NINA_SQL_EXTRA).
import { describe, it } from "vitest";

import { montarBase, TEMPO_TESTE, usarBanco, type Banco, type Linha } from "./montar";
import {
  cenario,
  encerrar,
  entrada,
  leadEscreve,
  temTelefonia,
  type Cenario,
} from "./telefone-comum";

const base = await montarBase();

const CEL = "5548988446890";
const MUDOU = "destino_da_ligacao_mudou";

/** Como o servidor (service_role). */
const servidor = (t: Banco, texto: string, params: unknown[] = []) =>
  t.como("service_role", null, (q) => q(texto, params));

describe.skipIf(!temTelefonia(base))(
  "banco: a saída presa na fila do envio (AA7)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    const armar = (conv: string) =>
      t.sql(
        "update public.conversas set responder_apos = now() - interval '1 second' where id = $1",
        [conv],
      );

    async function pegarRodada(conv: string): Promise<string> {
      const rs = await servidor(t, "select * from public.pegar_rodadas(10)");
      const r = rs.find((x: Linha) => x.conversa_id === conv);
      if (!r) throw new Error("a rodada não saiu");
      return r.id as string;
    }

    const concluir = (rodada: string, texto: string) =>
      servidor(t, "select public.concluir_rodada($1, $2::jsonb, '[]'::jsonb, 1)", [
        rodada,
        JSON.stringify([{ texto }]),
      ]);

    /** O que o worker tira da fila (como o ciclo: pegar_envios). Os ids. */
    const pegarEnvios = async (): Promise<string[]> =>
      (await servidor(t, "select id from public.pegar_envios(10)")).map((x: Linha) => x.id);

    /** A guarda do envio: a leitura da rodada, como o servidor faz antes de cada pedido. */
    const guarda = async (rodada: string) =>
      (await servidor(t, "select * from public.telefone_destino_autorizado($1)", [rodada]))[0];

    const falharEnvio = (msg: string, erro: string) =>
      servidor(t, "select public.falhar_envio($1, $2, true)", [msg, erro]);

    const mensagem = async (id: string) =>
      (
        await t.sql(
          "select status::text as status, erro, conexao_id from public.mensagens where id = $1",
          [id],
        )
      )[0];

    /** O Desconectar (desativarConexao), como o servidor grava. */
    const desativar = async (cx: string) =>
      t.igual(
        (
          await servidor(
            t,
            `update public.conexoes set ativa = false, status = 'desconectada', atualizado_em = now()
              where id = $1 and ativa returning id`,
            [cx],
          )
        ).length,
        1,
      );

    /** A conexão nova da troca, ativa (a instalação só tem uma). */
    const conectarOutra = async (): Promise<string> =>
      (
        await servidor(
          t,
          `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
           values ('zapi', 'Outra', 'zapi-troca', true, 'conectada') returning id`,
        )
      )[0].id as string;

    /** cancelarBolhasDaNinaNaFila, como o servidor grava. Os ids cancelados. */
    const cancelarDaNina = async (cx: string): Promise<string[]> =>
      (
        await servidor(
          t,
          `update public.mensagens set status = 'cancelada', status_em = now()
            where conexao_id = $1 and direcao = 'saida' and origem = 'nina' and status = 'na_fila'
          returning id`,
          [cx],
        )
      ).map((x: Linha) => x.id);

    /**
     * O lead escreveu, a Nina respondeu (já enviada), o lead ligou e disse sim ao texto depois: a
     * rodada pós-telefone pura prende (cx, CEL). Antes do concluir, o que o teste quiser (a troca).
     * Devolve a rodada e a saída dela na fila.
     */
    async function saidaPresa(
      c: Cenario,
      antesDeConcluir?: () => Promise<void>,
    ): Promise<{ rodada: string; msg: string; conversa: string }> {
      const w = await leadEscreve(t, c.cx, CEL);
      await armar(w.conversa);
      await concluir(await pegarRodada(w.conversa), "Oi! Em que posso ajudar?");
      await t.sql(
        `update public.mensagens set status = 'enviada', id_externo = 'wamid.ja-' || id::text
          where conversa_id = $1 and direcao = 'saida' and status = 'na_fila'`,
        [w.conversa],
      );
      const e = await entrada(t, c, CEL);
      if (!e.permitida) throw new Error(`entrada recusada: ${e.motivo}`);
      await encerrar(t, e.ext);
      t.igual(
        (
          await servidor(t, "select public.telefone_depois($1, true, $2) as r", [
            e.ligacao_id,
            c.cx,
          ])
        )[0].r,
        "armada",
      );
      const rodada = await pegarRodada(w.conversa);
      t.igual(
        (
          await servidor(t, "select public.telefone_prender_destino($1, $2, $3) as r", [
            rodada,
            c.cx,
            CEL,
          ])
        )[0].r,
        "presa",
      );
      if (antesDeConcluir) await antesDeConcluir();
      await concluir(rodada, "Como combinamos na ligação, segue o orçamento.");
      const ms = await t.sql(
        `select id, status::text as status from public.mensagens
          where rodada_id = $1 and direcao = 'saida'`,
        [rodada],
      );
      t.igual(ms.length, 1, "uma saída da rodada");
      t.igual(ms[0].status, "na_fila");
      // a fila pode escalonar a bolha: aqui ela já está liberada
      await t.sql(
        "update public.mensagens set enviar_apos = now() - interval '1 second' where id = $1",
        [ms[0].id],
      );
      return { rodada, msg: ms[0].id as string, conversa: w.conversa };
    }

    it("o Desconectar cancela a saída presa na fila: o worker não a tira, e a guarda atrasada não troca o terminal", async () => {
      const c = await cenario(t);
      const s = await saidaPresa(c);
      t.igual((await guarda(s.rodada)).presa, true, "o destino preso");
      await desativar(c.cx);
      t.igual(await cancelarDaNina(c.cx), [s.msg], "a saída presa cancelada");
      t.igual((await pegarEnvios()).includes(s.msg), false, "o worker não a tira");
      t.igual(await mensagem(s.msg), { status: "cancelada", erro: null, conexao_id: c.cx });
      // uma guarda atrasada (o worker que leu antes do cancelamento) não muda o terminal da fila
      await falharEnvio(s.msg, MUDOU);
      t.igual((await mensagem(s.msg)).status, "cancelada", "vale o terminal da fila");
      t.igual((await pegarEnvios()).includes(s.msg), false);
    });

    it("o terminal órfão: sem o cancelamento, a saída presa fica na fila sem sair; a troca de conexão a fecha com conexao_inativa, e a guarda atrasada não troca o terminal", async () => {
      const c = await cenario(t);
      const s = await saidaPresa(c);
      await desativar(c.cx); // o pararFila falhou: nada cancelado
      t.igual((await pegarEnvios()).includes(s.msg), false, "sem conexão ativa, não sai");
      t.igual((await mensagem(s.msg)).status, "na_fila", "e segue na fila");
      await conectarOutra();
      t.igual((await pegarEnvios()).includes(s.msg), false, "com a conexão nova, também não sai");
      t.igual(await mensagem(s.msg), {
        status: "falhou",
        erro: "conexao_inativa",
        conexao_id: c.cx,
      });
      await falharEnvio(s.msg, MUDOU);
      t.igual((await mensagem(s.msg)).erro, "conexao_inativa", "vale o terminal da fila");
    });

    it("a guarda que rodou e perdeu o par: a troca de conexão entre a geração e o envio põe a saída na conexão nova; o worker a tira e fecha com destino_da_ligacao_mudou, sem a fila trocar depois", async () => {
      const c = await cenario(t);
      let nova = "";
      const s = await saidaPresa(c, async () => {
        await desativar(c.cx);
        nova = await conectarOutra();
      });
      t.igual((await mensagem(s.msg)).conexao_id, nova, "a saída vai pela conexão ativa");
      t.igual((await pegarEnvios()).includes(s.msg), true, "o worker a tira");
      t.igual((await mensagem(s.msg)).status, "enviando");
      const g = await guarda(s.rodada);
      t.igual([g.presa, g.conexao_id], [true, c.cx], "o par preso é o da conexão antiga");
      t.ok(g.conexao_id !== nova, "a guarda perde o par: a conexão da saída não é a presa");
      await falharEnvio(s.msg, MUDOU);
      t.igual(await mensagem(s.msg), { status: "falhou", erro: MUDOU, conexao_id: nova });
      t.igual((await pegarEnvios()).includes(s.msg), false);
      t.igual((await mensagem(s.msg)).erro, MUDOU, "a fila não troca o terminal da guarda");
    });
  },
);
