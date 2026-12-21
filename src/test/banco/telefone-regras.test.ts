// @vitest-environment node
// O depois da ligação por telefone e as regras que já existiam (spec, seções 6 e
// 7): a decisão do texto depois (telefone_depois, com o prazo de 30 min desde o marco do fim), o pós
// numa transação só (telefone_pos_concluir, Y5), o destino preso da rodada (W9), o "não ligar"
// (telefone_oposicao_marcar e telefone_oposicao_liberar, com o número canônico do Brasil, Y2), as
// recriadas do envio 4 (ligacao_encerrar com o marco do fim, ligacao_avisar_falha,
// devolver_para_nina) e o inventário da bolha consumida (a rodada 'suprimida' não entra nas rodadas
// nem zera a contagem das tentativas). Pula sem os 4 envios da telefonia.
import { describe, it } from "vitest";

import { montarBase, TEMPO_TESTE, usarBanco, type Banco, type Linha } from "./montar";
import {
  cenario,
  contar,
  conversa,
  encerrar,
  entrada,
  leadEscreve,
  ligacao,
  modoTeste,
  saida,
  temTelefonia,
  type Cenario,
} from "./telefone-comum";

const base = await montarBase();

const CEL = "5548988446890";
const CEL2 = "5548977776666"; // outro celular do mesmo lead
const OUTRO = "5548911112222"; // outro lead
const FIXO = "554833334444";
const CEL_ANTIGO = "554888446890"; // o CEL sem o 9 (não é a forma canônica)
const FORA = "+14155550100"; // fora do Brasil, em E.164 (só a genérica o recebe)
const ALEMAO_WA = "49911123456"; // o alemão +49 911 123456, como o WhatsApp guarda (sem o "+")
const URL_MOTOR = "https://nina-telefone.exemplo.test";
const NENHUM = "00000000-0000-4000-8000-000000000000";

/** Como o servidor (service_role). */
const servidor = (t: Banco, texto: string, params: unknown[] = []) =>
  t.como("service_role", null, (q) => q(texto, params));

const depois = async (
  t: Banco,
  lig: string | null,
  sim: boolean | null,
  cx: string | null,
): Promise<string> =>
  (await servidor(t, "select public.telefone_depois($1, $2, $3) as r", [lig, sim, cx]))[0]
    .r as string;

/** O destino preso da rodada (W9), como o envio lê: sempre uma linha. */
const destino = async (t: Banco, rodada: string | null) =>
  (await servidor(t, "select * from public.telefone_destino_autorizado($1)", [rodada]))[0];

const SOLTA = {
  presa: false,
  conexao_id: null,
  numero: null,
  pode_receber: null,
  motivo: null,
  destino: null,
};

/** O responder prende o destino da rodada antes de gerar (W9). */
const prender = async (
  t: Banco,
  rodada: string | null,
  cx: string | null,
  numero: string | null,
): Promise<string> =>
  (
    await servidor(t, "select public.telefone_prender_destino($1, $2, $3) as r", [
      rodada,
      cx,
      numero,
    ])
  )[0].r as string;

interface Pos {
  ligacao_id: string | null;
  conversa_id: string | null;
  oposicao: string | null;
  decisao: string;
}

interface OpcoesPos {
  /** O uuid da reserva (a variável nina_ligacao); sem ele, só o id. */
  ligacao?: string | null;
  /** A linha do caminho (padrão: a do cenário). */
  linha?: string | null;
  status?: string | null;
  /** O fim informado, como expressão SQL (padrão: now()), ou null. */
  encerrada?: string | null;
  duracao?: number | null;
  naoLigar?: boolean | null;
  texto?: boolean | null;
  cx?: string | null;
}

/** O pós pela telefone_pos_concluir (como o servidor). */
async function posConcluir(
  t: Banco,
  c: Cenario,
  ext: string | null,
  op: OpcoesPos = {},
): Promise<Pos> {
  const [{ e }] = await t.sql(
    `select (${op.encerrada === undefined ? "now()" : (op.encerrada ?? "null")})::text as e`,
  );
  const [r] = await servidor(
    t,
    `select * from public.telefone_pos_concluir($1, $2, $3, $4::public.ligacao_status, $5::timestamptz,
                                                $6, 'fim', 'Pediu o orçamento', null, null, $7, $8, $9)`,
    [
      op.linha === undefined ? c.linha : op.linha,
      op.ligacao ?? null,
      ext,
      op.status === undefined ? "concluida" : op.status,
      e,
      op.duracao === undefined ? 95 : op.duracao,
      op.naoLigar ?? false,
      op.texto === undefined ? false : op.texto,
      op.cx ?? null,
    ],
  );
  return r as Pos;
}

const POS_ASSINATURA =
  "telefone_pos_concluir(uuid, uuid, text, public.ligacao_status, timestamptz, integer, text, text, jsonb, integer, boolean, boolean, uuid)";

const armar = (t: Banco, conv: string) =>
  t.sql("update public.conversas set responder_apos = now() - interval '1 second' where id = $1", [
    conv,
  ]);

/** As rodadas novas (pegar_rodadas, como o worker), a da conversa dada. */
async function pegar(t: Banco, conv: string): Promise<Linha | undefined> {
  const rs = await servidor(t, "select * from public.pegar_rodadas(10)");
  return rs.find((r: Linha) => r.conversa_id === conv);
}

const concluir = (t: Banco, rodada: string, textos: string[], passos = 1) =>
  servidor(t, "select public.concluir_rodada($1, $2::jsonb, '[]'::jsonb, $3)", [
    rodada,
    JSON.stringify(textos.map((texto) => ({ texto }))),
    passos,
  ]);

const falhar = (t: Banco, rodada: string) =>
  servidor(t, "select public.falhar_rodada($1, 'erro_provedor'::public.motivo_humano, true)", [
    rodada,
  ]);

/** A Nina responde o que está solto na conversa (a conversa fica sem nada pendente). */
async function responderTudo(t: Banco, conv: string): Promise<void> {
  await armar(t, conv);
  const r = await pegar(t, conv);
  if (!r) throw new Error("a rodada não saiu");
  await concluir(t, r.id as string, ["Oi! Em que posso ajudar?"]);
}

/** O lead liga pela linha e a ligação termina atendida (o pós já encerrou). */
async function ligou(
  t: Banco,
  c: Cenario,
  numero: string | null,
  op: { vinculavel?: boolean } = {},
): Promise<{ ligacao: string; conversa: string; ext: string }> {
  const e = await entrada(t, c, numero, op);
  if (!e.permitida) throw new Error(`entrada recusada: ${e.motivo}`);
  await encerrar(t, e.ext);
  return { ligacao: e.ligacao_id!, conversa: e.conversa_id!, ext: e.ext };
}

async function bolha(t: Banco, lig: string): Promise<Linha> {
  const [m] = await t.sql(
    `select m.*, r.status::text as rodada_status, r.passos as rodada_passos
       from public.ligacoes l join public.mensagens m on m.id = l.mensagem_id
       left join public.rodadas r on r.id = m.rodada_id
      where l.id = $1`,
    [lig],
  );
  return m;
}

describe.skipIf(!temTelefonia(base))("banco: telefone_depois", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);

  it("armada: a ligação já concluída, a bolha solta e a conversa armada agora; a decisão vale uma vez só", async () => {
    const c = await cenario(t);
    const w = await leadEscreve(t, c.cx, CEL);
    await responderTudo(t, w.conversa);
    const e = await ligou(t, c, CEL);
    t.igual(e.conversa, w.conversa);
    t.igual((await conversa(t, w.conversa)).responder_apos, null, "a ligação não arma");
    t.igual(await depois(t, e.ligacao, true, c.cx), "armada");
    const l = await ligacao(t, e.ligacao);
    t.igual([l.texto_depois, l.texto_conexao_id, l.texto_numero], [true, c.cx, CEL]);
    t.igual((await bolha(t, e.ligacao)).rodada_id, null, "a bolha solta");
    const [{ armada }] = await t.sql(
      "select responder_apos <= now() as armada from public.conversas where id = $1",
      [w.conversa],
    );
    t.igual(armada, true);
    t.igual(await depois(t, e.ligacao, false, null), "ja_decidida");
    t.igual(await depois(t, e.ligacao, true, c.cx), "ja_decidida");
    t.igual((await ligacao(t, e.ligacao)).texto_depois, true, "a primeira fica");
    // a rodada seguinte leva a bolha; o destino so fica preso quando o responder prende (W9)
    const r = await pegar(t, w.conversa);
    t.ok(r, "a rodada saiu");
    t.igual((await bolha(t, e.ligacao)).rodada_id, r!.id);
    t.igual(await destino(t, r!.id as string), SOLTA, "a rodada nasce sem destino preso");
    t.igual(await prender(t, r!.id as string, c.cx, CEL), "presa");
    t.igual(await destino(t, r!.id as string), {
      presa: true,
      conexao_id: c.cx,
      numero: CEL,
      pode_receber: true,
      motivo: null,
      destino: CEL,
    });
    const [{ fala }] = await t.sql("select public.rodada_tem_fala_do_lead($1) as fala", [r!.id]);
    t.igual(fala, true, "autorizada, a bolha é a fala da rodada");
  });

  it("gravada: o não, o número sem a forma de celular do Brasil (fixo, de fora, a genérica) e a conversa fora da Nina não armam", async () => {
    const c = await cenario(t);
    const w = await leadEscreve(t, c.cx, CEL);
    await responderTudo(t, w.conversa);
    const nao = await ligou(t, c, CEL);
    t.igual(await depois(t, nao.ligacao, false, null), "gravada");
    const l = await ligacao(t, nao.ligacao);
    t.igual([l.texto_depois, l.texto_conexao_id, l.texto_numero], [false, null, null]);
    t.igual((await bolha(t, nao.ligacao)).rodada_status, "suprimida", "a bolha fica consumida");
    t.igual((await conversa(t, w.conversa)).responder_apos, null);
    for (const [numero, vinculavel] of [
      [FIXO, true],
      [FORA, false],
      [CEL2, false],
    ] as const) {
      const x = await ligou(t, c, numero, { vinculavel });
      t.igual(await depois(t, x.ligacao, true, c.cx), "gravada", numero);
      const lx = await ligacao(t, x.ligacao);
      t.igual([lx.texto_depois, lx.texto_conexao_id, lx.texto_numero], [false, null, null], numero);
      t.igual((await conversa(t, x.conversa)).responder_apos, null, numero);
    }
    // a conversa com a equipe: grava o sim, sem soltar a bolha nem armar
    const h = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
    await t.sql(
      "update public.conversas set modo = 'humano', responder_apos = null where id = $1",
      [h.conversa],
    );
    const eh = await ligou(t, c, OUTRO);
    t.igual(await depois(t, eh.ligacao, true, c.cx), "gravada");
    t.igual((await ligacao(t, eh.ligacao)).texto_depois, true);
    t.igual((await bolha(t, eh.ligacao)).rodada_status, "suprimida");
    t.igual((await conversa(t, h.conversa)).responder_apos, null);
  });

  it("a rodada que leu a bolha: a concluída vazia solta; a que respondeu fica com ela", async () => {
    const c = await cenario(t);
    const w = await leadEscreve(t, c.cx, CEL);
    await responderTudo(t, w.conversa);
    const a = await ligou(t, c, CEL);
    const ba = await bolha(t, a.ligacao);
    await t.sql("update public.rodadas set status = 'concluida', passos = 0 where id = $1", [
      ba.rodada_id,
    ]);
    t.igual(await depois(t, a.ligacao, true, c.cx), "armada");
    await t.sql("update public.conversas set responder_apos = null where id = $1", [w.conversa]);
    const b = await ligou(t, c, CEL);
    const bb = await bolha(t, b.ligacao);
    await t.sql("update public.rodadas set status = 'concluida', passos = 2 where id = $1", [
      bb.rodada_id,
    ]);
    t.igual(await depois(t, b.ligacao, true, c.cx), "gravada");
    t.igual((await bolha(t, b.ligacao)).rodada_id, bb.rodada_id);
    t.igual((await conversa(t, w.conversa)).responder_apos, null);
  });

  it("nao_elegivel: em andamento, não completada, com a equipe, do WhatsApp, inexistente; argumento nulo é erro", async () => {
    const c = await cenario(t);
    const w = await leadEscreve(t, c.cx, CEL);
    const e = await entrada(t, c, CEL);
    t.igual(await depois(t, e.ligacao_id, true, c.cx), "nao_elegivel", "em andamento");
    await encerrar(t, e.ext, "nao_completada", null);
    t.igual(await depois(t, e.ligacao_id, true, c.cx), "nao_elegivel", "não completada");
    const p = await ligou(t, c, CEL);
    await t.sql("update public.ligacoes set passou_equipe = true where id = $1", [p.ligacao]);
    t.igual(await depois(t, p.ligacao, true, c.cx), "nao_elegivel", "passou para a equipe");
    const [{ id: wa }] = await t.sql(
      `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em, status)
       values ($1, $2, 'entrada', 'conv_wa_dep', now(), 'concluida') returning id`,
      [w.conversa, c.cx],
    );
    t.igual(await depois(t, wa, true, c.cx), "nao_elegivel", "do WhatsApp");
    t.igual(await depois(t, NENHUM, true, c.cx), "nao_elegivel");
    await t.erro(depois(t, null, true, c.cx), "ligacao_invalida");
    await t.erro(depois(t, p.ligacao, null, c.cx), "ligacao_invalida");
    t.igual(
      await contar(t, "select 1 from public.ligacoes where texto_depois is not null"),
      0,
      "nada gravado",
    );
  });

  it("conexao_invalida: o sim sem conexão ou com a conexão inativa não grava; o não grava", async () => {
    const c = await cenario(t);
    const w = await leadEscreve(t, c.cx, CEL);
    await responderTudo(t, w.conversa);
    const e = await ligou(t, c, CEL);
    t.igual(await depois(t, e.ligacao, true, null), "conexao_invalida");
    const [{ id: inativa }] = await t.sql(
      `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
       values ('zapi', 'Inativa', 'inst_inativa', false, 'desconectada') returning id`,
    );
    t.igual(await depois(t, e.ligacao, true, inativa), "conexao_invalida");
    t.igual(await depois(t, e.ligacao, true, NENHUM), "conexao_invalida");
    t.igual((await ligacao(t, e.ligacao)).texto_depois, null, "nada gravado");
    t.igual(await depois(t, e.ligacao, false, null), "gravada");
  });

  it("prazo_vencido (Y5): o sim depois de 30 min do marco do fim grava false e não arma; o não e o de dentro do prazo seguem", async () => {
    const c = await cenario(t);
    const w = await leadEscreve(t, c.cx, CEL);
    await responderTudo(t, w.conversa);
    const e = await ligou(t, c, CEL);
    // o marco do fim ficou há 31 min (o reenvio do pós não o move: só a primeira vez grava)
    await t.sql(
      "update public.ligacoes set marco_fim_em = now() - interval '31 minutes' where id = $1",
      [e.ligacao],
    );
    t.igual(await depois(t, e.ligacao, true, c.cx), "prazo_vencido");
    const l = await ligacao(t, e.ligacao);
    t.igual([l.texto_depois, l.texto_conexao_id, l.texto_numero], [false, null, null]);
    t.igual((await bolha(t, e.ligacao)).rodada_status, "suprimida", "a bolha fica no histórico");
    t.igual((await conversa(t, w.conversa)).responder_apos, null);
    t.igual(await depois(t, e.ligacao, true, c.cx), "ja_decidida");
    // há 29 min: ainda arma; o não, depois do prazo, só grava
    const d = await ligou(t, c, CEL);
    await t.sql(
      "update public.ligacoes set marco_fim_em = now() - interval '29 minutes' where id = $1",
      [d.ligacao],
    );
    t.igual(await depois(t, d.ligacao, true, c.cx), "armada");
    const n = await ligou(t, c, CEL);
    await t.sql(
      "update public.ligacoes set marco_fim_em = now() - interval '2 hours' where id = $1",
      [n.ligacao],
    );
    t.igual(await depois(t, n.ligacao, false, null), "gravada");
  });

  it("só o servidor executa a telefone_depois, a telefone_pos_concluir e as do destino preso", async () => {
    for (const f of [
      "telefone_depois(uuid, boolean, uuid)",
      POS_ASSINATURA,
      "telefone_prender_destino(uuid, uuid, text)",
      "telefone_destino_autorizado(uuid)",
    ]) {
      const [p] = await t.sql(
        `select has_function_privilege('service_role', p.oid, 'execute') as servico,
                has_function_privilege('authenticated', p.oid, 'execute') as membro,
                has_function_privilege('anon', p.oid, 'execute') as anonimo
           from pg_proc p where p.oid = to_regprocedure('public.' || $1)`,
        [f],
      );
      t.igual([p.servico, p.membro, p.anonimo], [true, false, false], f);
    }
  });
});

describe.skipIf(!temTelefonia(base))(
  "banco: o destino preso da rodada (W9)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    /** A conversa com tudo respondido, a ligação de CEL concluída e o texto depois armado. */
    async function armada(c: Cenario) {
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const e = await ligou(t, c, CEL);
      t.igual(await depois(t, e.ligacao, true, c.cx), "armada");
      return { ...w, ligacao: e.ligacao };
    }

    const rodadas = (conv: string) =>
      t.sql(
        `select telefone_conexao_id, telefone_numero from public.rodadas
          where conversa_id = $1 order by criado_em, id`,
        [conv],
      );

    it("grava uma vez: presa; o mesmo par, ja_presa; outro par, outro_destino, sem mudar nada", async () => {
      const c = await cenario(t);
      const w = await armada(c);
      const r = (await pegar(t, w.conversa))!.id as string;
      t.igual(await prender(t, r, c.cx, CEL), "presa");
      t.igual(await prender(t, r, c.cx, CEL), "ja_presa");
      t.igual(await prender(t, r, c.cx, CEL2), "outro_destino");
      const [{ id: cx2 }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('zapi', 'Outra', 'inst-outra', false, 'desconectada') returning id`,
      );
      t.igual(await prender(t, r, cx2, CEL), "outro_destino");
      t.igual(
        await destino(t, r),
        {
          presa: true,
          conexao_id: c.cx,
          numero: CEL,
          pode_receber: true,
          motivo: null,
          destino: CEL,
        },
        "a primeira fica",
      );
    });

    it("rodada_invalida: a rodada fora de 'rodando' (concluída, falhada), que não existe ou nula", async () => {
      const c = await cenario(t);
      const w = await armada(c);
      const r1 = (await pegar(t, w.conversa))!.id as string;
      await falhar(t, r1);
      t.igual(await prender(t, r1, c.cx, CEL), "rodada_invalida", "falhada");
      await armar(t, w.conversa);
      const r2 = (await pegar(t, w.conversa))!.id as string;
      await concluir(t, r2, ["Combinado!"]);
      t.igual(await prender(t, r2, c.cx, CEL), "rodada_invalida", "concluída");
      t.igual(await prender(t, NENHUM, c.cx, CEL), "rodada_invalida", "não existe");
      t.igual(await prender(t, null, c.cx, CEL), "rodada_invalida", "nula");
      t.ok(
        (await rodadas(w.conversa)).every(
          (x) => x.telefone_conexao_id === null && x.telefone_numero === null,
        ),
        "nada gravado",
      );
    });

    it("argumento_invalido: a conexão nula ou que não existe e o número fora da forma canônica do Brasil (Y2); o número chega pronto e não é convertido", async () => {
      const c = await cenario(t);
      const w = await armada(c);
      const r = (await pegar(t, w.conversa))!.id as string;
      t.igual(await prender(t, r, null, CEL), "argumento_invalido");
      t.igual(await prender(t, r, NENHUM, CEL), "argumento_invalido");
      for (const n of [
        null,
        "",
        "+5548988446890",
        "(48) 98844-6890",
        "0548988446890",
        "1234567",
        "1234567890123456",
        CEL_ANTIGO,
        "5548888446890",
        FORA,
        "14155550100",
        ALEMAO_WA,
      ]) {
        t.igual(await prender(t, r, c.cx, n), "argumento_invalido", String(n));
      }
      t.igual(await destino(t, r), SOLTA, "nada gravado");
      t.igual(await prender(t, r, c.cx, CEL), "presa");
      t.igual(await destino(t, r), {
        presa: true,
        conexao_id: c.cx,
        numero: CEL,
        pode_receber: true,
        motivo: null,
        destino: CEL,
      });
      // a conexão inativa existe: a função só confere que ela existe (o envio confere o resto)
      const [{ id: cx2 }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('zapi', 'Inativa', 'inst-inativa', false, 'desconectada') returning id`,
      );
      await armar(t, w.conversa);
      await falhar(t, r);
      await armar(t, w.conversa);
      const r2 = (await pegar(t, w.conversa))!.id as string;
      t.igual(await prender(t, r2, cx2, FIXO), "presa");
    });

    it("o identificador trocado entre a geração e o envio não muda o destino preso; a conexão apagada fica nula e o número fica", async () => {
      const c = await cenario(t);
      // uma rodada normal com o conteúdo da ligação de A: o lead escreveu por A depois da ligação
      const w = await armada(c);
      await leadEscreve(t, c.cx, CEL, { ha: "0 seconds" });
      await armar(t, w.conversa);
      const r = (await pegar(t, w.conversa))!.id as string;
      t.igual(await contar(t, "select 1 from public.mensagens where rodada_id = $1", [r]), 2);
      t.igual(await prender(t, r, c.cx, CEL), "presa");
      // a ficha troca o identificador de A por B entre a geração e o envio
      await t.sql(
        "delete from public.contato_identificadores where contato_id = $1 and tipo = 'telefone'",
        [w.contato],
      );
      await t.sql(
        "insert into public.contato_identificadores (contato_id, tipo, valor) values ($1, 'telefone', $2)",
        [w.contato, CEL2],
      );
      // o destino continua A; sem A na ficha por esta conexão, a prova da janela (P1-9, AB2) falha,
      // e não há identificador com a forma de A (AD2: destino nulo; B nunca recebe)
      t.igual(
        await destino(t, r),
        {
          presa: true,
          conexao_id: c.cx,
          numero: CEL,
          pode_receber: false,
          motivo: "janela_fechada",
          destino: null,
        },
        "o envio só sai para A",
      );
      // uma conexão presa e depois apagada: a conexão fica nula, o número fica
      const [{ id: cx2 }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('zapi', 'Apagada', 'inst-apagada', false, 'desconectada') returning id`,
      );
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await armar(t, o.conversa);
      const ro = (await pegar(t, o.conversa))!.id as string;
      t.igual(await prender(t, ro, cx2, OUTRO), "presa");
      await t.sql("delete from public.conexoes where id = $1", [cx2]);
      t.igual(await destino(t, ro), {
        presa: true,
        conexao_id: null,
        numero: OUTRO,
        pode_receber: true,
        motivo: null,
        destino: OUTRO,
      });
    });

    it("sem destino preso, o envio segue como hoje: a rodada sem conteúdo de ligação, a que não existe, a nula e a nova tentativa", async () => {
      const c = await cenario(t);
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await armar(t, o.conversa);
      const ro = (await pegar(t, o.conversa))!.id as string;
      t.igual(await destino(t, ro), SOLTA, "a rodada sem conteúdo de ligação");
      t.igual(await destino(t, NENHUM), SOLTA, "a rodada que não existe");
      t.igual(await destino(t, null), SOLTA, "a rodada nula");
      // a nova tentativa é uma rodada nova: nasce sem o destino da que falhou e prende o seu
      const w = await armada(c);
      const r1 = (await pegar(t, w.conversa))!.id as string;
      t.igual(await prender(t, r1, c.cx, CEL), "presa");
      await falhar(t, r1);
      await armar(t, w.conversa);
      const r2 = (await pegar(t, w.conversa))!;
      t.igual(r2.tentativa, 2);
      t.igual(await destino(t, r2.id as string), SOLTA);
      t.igual(
        await destino(t, r1),
        {
          presa: true,
          conexao_id: c.cx,
          numero: CEL,
          pode_receber: true,
          motivo: null,
          destino: CEL,
        },
        "a que falhou guarda o seu",
      );
    });

    it("as funções da base que criam rodada continuam criando com as duas nulas", async () => {
      const c = await cenario(t);
      const w = await armada(c);
      await pegar(t, w.conversa);
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await responderTudo(t, o.conversa);
      await saida(t, o.conversa, c.agente, OUTRO);
      const [{ n, presas }] = await t.sql(
        `select count(*)::int as n,
                count(*) filter (where telefone_conexao_id is not null or telefone_numero is not null)::int as presas
           from public.rodadas`,
      );
      t.ok(n >= 5, `${n} rodadas`);
      t.igual(presas, 0);
    });
  },
);

describe.skipIf(!temTelefonia(base))("banco: o não ligar", { timeout: TEMPO_TESTE }, () => {
  const t = usarBanco(base);
  const marcar = async (
    numero: string | null,
    origem: string | null,
    lig: string | null,
    membro: string | null,
  ): Promise<string> =>
    (
      await servidor(t, "select public.telefone_oposicao_marcar($1, $2, $3, $4) as r", [
        numero,
        origem,
        lig,
        membro,
      ])
    )[0].r as string;
  const liberar = async (numero: string | null, membro: string | null): Promise<string> =>
    (await servidor(t, "select public.telefone_oposicao_liberar($1, $2) as r", [numero, membro]))[0]
      .r as string;
  const oposicao = async (numero: string) =>
    (await t.sql("select * from public.telefone_oposicoes where numero = $1", [numero]))[0];

  it("pela voz: o número vem da ligação; a marca é idempotente; a liberação depois do começo vence o evento velho", async () => {
    const c = await cenario(t);
    const e = await ligou(t, c, CEL);
    t.igual(await marcar(null, "voz", e.ligacao, null), "marcada");
    const o = await oposicao(CEL);
    t.igual([o.situacao, o.origem, o.ligacao_id, o.marcado_por], ["ativa", "voz", e.ligacao, null]);
    t.igual(await marcar(null, "voz", e.ligacao, null), "ja_marcada");
    t.igual((await oposicao(CEL)).desde.getTime(), o.desde.getTime(), "nada muda");
    t.igual(await liberar(CEL, c.mAdmin), "liberada");
    const lib = await oposicao(CEL);
    t.igual([lib.situacao, lib.liberado_por], ["liberada", c.mAdmin]);
    t.igual(await marcar(null, "voz", e.ligacao, null), "ignorada_liberada_depois");
    t.igual((await oposicao(CEL)).situacao, "liberada");
    // uma ligação que começou depois da liberação marca de novo
    const e2 = await ligou(t, c, CEL);
    t.igual(await marcar(null, "voz", e2.ligacao, null), "marcada");
    t.igual((await oposicao(CEL)).ligacao_id, e2.ligacao);
  });

  it("pela voz: a ligação do WhatsApp ou inexistente; sem número (a genérica, de fora do Brasil)", async () => {
    const c = await cenario(t);
    const w = await leadEscreve(t, c.cx, CEL);
    const [{ id: wa }] = await t.sql(
      `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em, status)
       values ($1, $2, 'entrada', 'conv_wa_op', now(), 'concluida') returning id`,
      [w.conversa, c.cx],
    );
    t.igual(await marcar(null, "voz", wa, null), "ligacao_invalida");
    t.igual(await marcar(null, "voz", NENHUM, null), "ligacao_invalida");
    const g = await ligou(t, c, CEL2, { vinculavel: false });
    t.igual(await marcar(null, "voz", g.ligacao, null), "sem_numero");
    const f = await ligou(t, c, FORA, { vinculavel: false });
    t.igual((await ligacao(t, f.ligacao)).numero_externo, FORA, "o de fora só para mostrar");
    t.igual(await marcar(null, "voz", f.ligacao, null), "sem_numero");
    t.igual(await contar(t, "select 1 from public.telefone_oposicoes"), 0);
  });

  it("pela equipe: o membro ativo, o número canônico do Brasil (o servidor converte o digitado); vale também depois de uma liberação", async () => {
    const c = await cenario(t);
    t.igual(await marcar(CEL, "equipe", null, c.mAtend), "marcada");
    const o = await oposicao(CEL);
    t.igual([o.origem, o.marcado_por, o.ligacao_id], ["equipe", c.mAtend, null]);
    t.igual(await liberar(CEL, c.mAdmin), "liberada");
    t.igual(await marcar(CEL, "equipe", null, c.mAtend), "marcada");
    t.igual(await marcar(FIXO, "equipe", null, c.mAtend), "marcada", "o fixo");
    // Y2: nada é convertido aqui
    for (const n of [
      null,
      "",
      CEL_ANTIGO,
      "(48) 98844-6890",
      "+5548988446890",
      FORA,
      "14155550100",
      ALEMAO_WA,
      "123",
    ])
      t.igual(await marcar(n, "equipe", null, c.mAtend), "argumento_invalido", String(n));
    t.igual(
      await contar(t, "select 1 from public.telefone_oposicoes"),
      2,
      "nenhuma oposição de fora ou com outra forma",
    );
    await t.sql("update public.membros set ativo = false where id = $1", [c.mAtend]);
    t.igual(await marcar(OUTRO, "equipe", null, c.mAtend), "membro_invalido");
    t.igual(await marcar(OUTRO, "equipe", null, NENHUM), "membro_invalido");
  });

  it("liberar: só o admin ativo; sem oposição ativa; o número fora da forma canônica (Y2)", async () => {
    const c = await cenario(t);
    await marcar(CEL, "equipe", null, c.mAdmin);
    t.igual(await liberar(CEL, c.mAtend), "membro_invalido", "o atendente não libera");
    t.igual(await liberar(CEL, null), "membro_invalido");
    t.igual(await liberar(OUTRO, c.mAdmin), "sem_oposicao");
    for (const n of [null, FORA, CEL_ANTIGO, "(48) 98844-6890", ALEMAO_WA])
      t.igual(await liberar(n, c.mAdmin), "argumento_invalido", String(n));
    t.igual((await oposicao(CEL)).situacao, "ativa");
    t.igual(await liberar(CEL, c.mAdmin), "liberada");
    t.igual(await liberar(CEL, c.mAdmin), "sem_oposicao", "já liberada");
  });

  it("combinação inválida de argumentos é erro", async () => {
    const c = await cenario(t);
    const e = await ligou(t, c, CEL);
    const casos: [string | null, string | null, string | null, string | null][] = [
      [CEL, "voz", e.ligacao, null],
      [null, "voz", e.ligacao, c.mAdmin],
      [null, "voz", null, null],
      [CEL, "equipe", e.ligacao, c.mAdmin],
      [CEL, "equipe", null, null],
      [CEL, "outra", null, c.mAdmin],
      [CEL, null, null, c.mAdmin],
    ];
    for (const [numero, origem, lig, membro] of casos)
      await t.erro(marcar(numero, origem, lig, membro), "ligacao_invalida");
  });

  it("a oposição barra a reserva da saída, e a liberação a solta", async () => {
    const c = await cenario(t);
    const w = await leadEscreve(t, c.cx, CEL);
    await marcar(CEL, "equipe", null, c.mAdmin);
    t.igual((await saida(t, w.conversa, c.agente, CEL)).motivo, "nao_ligar");
    await liberar(CEL, c.mAdmin);
    t.igual((await saida(t, w.conversa, c.agente, CEL)).motivo, null);
  });
});

describe.skipIf(!temTelefonia(base))(
  "banco: as recriadas do envio 4 e a bolha consumida",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    it("ligacao_encerrar: o rótulo do telefone na bolha e na prévia; a saída atendida por telefone não abre a janela, a do WhatsApp abre", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL, { ha: "30 hours" });
      const antes = (await conversa(t, w.conversa)).ultima_do_lead_em as Date;
      const r = await saida(t, w.conversa, c.agente, CEL);
      t.igual(
        await servidor(
          t,
          "select public.telefone_saida_confirmar($1, $2, 'conv_enc_1', null) as ok",
          [r.ligacao_id, c.linha],
        ),
        [{ ok: true }],
      );
      await encerrar(t, "conv_enc_1", "concluida", 130);
      const [{ rotulo }] = await t.sql(
        "select public.rotulo_da_ligacao_telefone('concluida', 130) as rotulo",
      );
      t.ok(String(rotulo).startsWith("Ligação por telefone"), rotulo);
      const b = await bolha(t, r.ligacao_id!);
      t.igual(b.texto, rotulo);
      const cv = await conversa(t, w.conversa);
      t.igual(cv.ultima_mensagem_preview, rotulo);
      t.igual((cv.ultima_do_lead_em as Date).getTime(), antes.getTime(), "a janela não abre");
      // a do WhatsApp, atendida, abre (a regra de hoje)
      await t.sql(
        `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em)
         values ($1, $2, 'saida', 'conv_enc_wa', now() - interval '2 minutes')`,
        [w.conversa, c.cx],
      );
      await encerrar(t, "conv_enc_wa", "concluida", 90);
      const depoisWa = (await conversa(t, w.conversa)).ultima_do_lead_em as Date;
      t.ok(depoisWa.getTime() > antes.getTime(), "a do WhatsApp abre a janela");
    });

    it("ligacao_avisar_falha: a ligação por telefone não completada não avisa por texto; a do WhatsApp avisa", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL, { ha: "10 minutes" });
      const e = await entrada(t, c, CEL);
      await encerrar(t, e.ext, "nao_completada", null);
      const avisar = async (lig: string) =>
        (
          await servidor(t, "select public.ligacao_avisar_falha($1, 'Te ligo já já!') as id", [lig])
        )[0].id;
      t.igual(await avisar(e.ligacao_id!), null);
      t.igual(
        await contar(
          t,
          "select 1 from public.mensagens where direcao = 'saida' and conversa_id = $1",
          [w.conversa],
        ),
        0,
      );
      // noutra conversa (a ligação mais nova da conversa, a do telefone, já cala o aviso da antiga)
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro", ha: "10 minutes" });
      const [{ id: wa }] = await t.sql(
        `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em, status)
         values ($1, $2, 'entrada', 'conv_falha_wa', now() - interval '1 minute', 'nao_completada')
         returning id`,
        [o.conversa, c.cx],
      );
      t.ok(await avisar(wa), "a do WhatsApp avisa");
    });

    it("devolver_para_nina: a bolha do telefone não é a última entrada (a fala do WhatsApp sem resposta arma; só a bolha, não)", async () => {
      const c = await cenario(t);
      const devolver = async (conv: string) => {
        await t.como("authenticated", c.uAtend, (q) =>
          q("select public.assumir_conversa($1)", [conv]),
        );
        await t.como("authenticated", c.uAtend, (q) =>
          q("select public.devolver_para_nina($1)", [conv]),
        );
        return (await conversa(t, conv)).responder_apos as Date | null;
      };
      // o lead escreveu pelo WhatsApp, ficou sem resposta e depois ligou
      const w = await leadEscreve(t, c.cx, CEL);
      await t.sql("update public.conversas set responder_apos = null where id = $1", [w.conversa]);
      await ligou(t, c, CEL);
      t.ok(await devolver(w.conversa), "a fala do WhatsApp sem resposta arma");
      // o lead respondido pelo WhatsApp que depois ligou: nada a responder
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await responderTudo(t, o.conversa);
      await t.sql(
        "update public.mensagens set status = 'enviada' where conversa_id = $1 and direcao = 'saida'",
        [o.conversa],
      );
      await ligou(t, c, OUTRO);
      t.igual(await devolver(o.conversa), null, "a bolha sozinha não arma");
      // só ligou (nenhuma fala pelo WhatsApp)
      const s = await ligou(t, c, CEL2);
      t.igual(await devolver(s.conversa), null, "só a bolha");
    });

    it("a bolha consumida não arma, não entra na rodada seguinte e a rodada 'suprimida' não zera a contagem das tentativas", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await armar(t, w.conversa);
      const r1 = await pegar(t, w.conversa);
      t.igual(r1!.tentativa, 1);
      await falhar(t, r1!.id as string);
      await armar(t, w.conversa);
      const r2 = await pegar(t, w.conversa);
      t.igual(r2!.tentativa, 2);
      await falhar(t, r2!.id as string);
      await t.sql("update public.conversas set responder_apos = null where id = $1", [w.conversa]);
      const e = await ligou(t, c, CEL);
      t.igual((await conversa(t, w.conversa)).responder_apos, null, "a ligação não arma");
      await armar(t, w.conversa);
      const r3 = await pegar(t, w.conversa);
      t.igual(r3!.tentativa, 3, "a 3ª tentativa continua a 3ª depois da ligação");
      const b = await bolha(t, e.ligacao);
      t.igual(b.rodada_status, "suprimida", "a bolha fica na rodada dela");
      t.igual(
        await contar(
          t,
          "select 1 from public.mensagens where rodada_id = $1 and tipo = 'ligacao'",
          [r3!.id],
        ),
        0,
      );
      t.igual(
        await contar(
          t,
          "select 1 from public.rodadas where conversa_id = $1 and status = 'suprimida'",
          [w.conversa],
        ),
        1,
      );
    });
  },
);

describe.skipIf(!temTelefonia(base))(
  "banco: o pós numa transação só e o marco do fim (Y5)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    const pos = (c: Cenario, ext: string | null, op: OpcoesPos = {}) => posConcluir(t, c, ext, op);

    /** Os pedidos do pg_net (o toque no worker). */
    const toques = () => contar(t, "select 1 from net.http_request_queue");
    /** O motor com o endereço e sem toque recente. */
    async function motor() {
      t.igual(await servidor(t, "select public.motor_endereco($1) as r", [URL_MOTOR]), [
        { r: true },
      ]);
      await t.sql("update public.motor set tocado_em = null");
    }

    /** A ligação começou há `ha` (o relógio do teste não anda 30 min). */
    const comecou = (lig: string, ha: string) =>
      t.sql(`update public.ligacoes set iniciada_em = now() - interval '${ha}' where id = $1`, [
        lig,
      ]);

    const confere = async (lig: string, expr: string) =>
      (await t.sql(`select (${expr}) as ok from public.ligacoes l where l.id = $1`, [lig]))[0].ok;

    it("armada: a oposição, o encerrar, a decisão e o toque numa chamada; a repetição não arma nem toca de novo", async () => {
      const c = await cenario(t);
      await motor();
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const e = await entrada(t, c, CEL);
      t.igual(await toques(), 0);
      const r = await pos(c, e.ext, { naoLigar: true, texto: true, cx: c.cx });
      t.igual(r, {
        ligacao_id: e.ligacao_id,
        conversa_id: w.conversa,
        oposicao: "marcada",
        decisao: "armada",
      });
      const l = await ligacao(t, e.ligacao_id!);
      t.igual(
        [l.status_txt, l.duracao_s, l.resumo, l.texto_depois, l.texto_conexao_id, l.texto_numero],
        ["concluida", 95, "Pediu o orçamento", true, c.cx, CEL],
      );
      t.ok(l.marco_fim_em, "o marco do fim");
      t.igual((await bolha(t, e.ligacao_id!)).rodada_id, null, "a bolha solta");
      t.igual(
        (
          await t.sql("select responder_apos <= now() as a from public.conversas where id = $1", [
            w.conversa,
          ])
        )[0].a,
        true,
      );
      t.igual(await toques(), 1, "o worker tocado");
      const op = (
        await t.sql("select * from public.telefone_oposicoes where numero = $1", [CEL])
      )[0];
      t.igual([op.situacao, op.origem, op.ligacao_id], ["ativa", "voz", e.ligacao_id]);
      // a repetição (o reenvio do pós), com outro fim e o motor livre para tocar: nada muda
      const marco = l.marco_fim_em as Date;
      await t.sql("update public.motor set tocado_em = null");
      await t.sql("update public.conversas set responder_apos = null where id = $1", [w.conversa]);
      const r2 = await pos(c, e.ext, {
        naoLigar: true,
        texto: true,
        cx: c.cx,
        encerrada: "now() - interval '10 seconds'",
      });
      t.igual([r2.oposicao, r2.decisao], ["ja_marcada", "ja_decidida"]);
      t.igual(
        (await ligacao(t, e.ligacao_id!)).marco_fim_em.getTime(),
        marco.getTime(),
        "o marco fica",
      );
      t.igual((await conversa(t, w.conversa)).responder_apos, null, "não arma de novo");
      t.igual(await toques(), 1, "não toca de novo");
      t.igual(
        await contar(
          t,
          "select 1 from public.mensagens where conversa_id = $1 and direcao = 'saida'",
          [w.conversa],
        ),
        1,
        "nenhum WhatsApp sai daqui (só a resposta de antes)",
      );
    });

    it("o reenvio depois dos 30 min: a primeira chegada do pós grava false (prazo_vencido), a bolha fica no histórico e o worker não é tocado", async () => {
      const c = await cenario(t);
      await motor();
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const e = await entrada(t, c, CEL);
      await comecou(e.ligacao_id!, "40 minutes");
      // o pós que falhou (sem nada gravado) volta 35 min depois do fim
      const r = await pos(c, e.ext, {
        texto: true,
        cx: c.cx,
        encerrada: "now() - interval '35 minutes'",
      });
      t.igual([r.oposicao, r.decisao], [null, "prazo_vencido"]);
      const l = await ligacao(t, e.ligacao_id!);
      t.igual([l.status_txt, l.texto_depois, l.texto_numero], ["concluida", false, null]);
      t.ok(
        await confere(e.ligacao_id!, "l.marco_fim_em = l.encerrada_em"),
        "o marco é o fim informado",
      );
      t.igual((await bolha(t, e.ligacao_id!)).rodada_status, "suprimida");
      t.igual((await conversa(t, w.conversa)).responder_apos, null);
      t.igual(await toques(), 0);
      t.igual((await pos(c, e.ext, { texto: true, cx: c.cx })).decisao, "ja_decidida");
    });

    it("as presas fecham pela mesma função a ligação que ficou em andamento sem pós: antiga, prazo_vencido; recente, armada; não completada, nao_elegivel", async () => {
      const c = await cenario(t);
      await motor();
      // antiga: começou há 3 h, sem fim nem duração: o marco é o teto (início + 32 min)
      const a = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, a.conversa);
      const ea = await entrada(t, c, CEL);
      await comecou(ea.ligacao_id!, "3 hours");
      const ra = await pos(c, ea.ext, { texto: true, cx: c.cx, encerrada: null, duracao: null });
      t.igual(ra.decisao, "prazo_vencido");
      t.ok(
        await confere(ea.ligacao_id!, "l.marco_fim_em = l.iniciada_em + interval '32 minutes'"),
        "o marco no teto",
      );
      t.igual(await toques(), 0);
      // recente: começou há 5 min: o marco é agora, e arma
      const b = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await responderTudo(t, b.conversa);
      const eb = await entrada(t, c, OUTRO);
      await comecou(eb.ligacao_id!, "5 minutes");
      const rb = await pos(c, eb.ext, { texto: true, cx: c.cx, encerrada: null, duracao: null });
      t.igual(rb.decisao, "armada");
      t.ok(
        await confere(
          eb.ligacao_id!,
          "l.marco_fim_em > now() - interval '1 minute' and l.marco_fim_em <= now()",
        ),
        "o marco é agora",
      );
      t.igual(await toques(), 1);
      // não completada: nada a decidir
      const ec = await entrada(t, c, CEL2);
      const rc = await pos(c, ec.ext, {
        status: "nao_completada",
        texto: true,
        cx: c.cx,
        duracao: null,
      });
      t.igual(rc.decisao, "nao_elegivel");
      const lc = await ligacao(t, ec.ligacao_id!);
      t.igual([lc.status_txt, lc.texto_depois], ["nao_completada", null]);
      t.ok(lc.marco_fim_em, "o marco também na não completada");
      t.igual(await toques(), 1);
    });

    it("conexao_invalida grava false na mesma chamada; o não e o nulo gravam false; com a equipe, nao_elegivel", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const [{ id: inativa }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('zapi', 'Inativa', 'inst_pos_inativa', false, 'desconectada') returning id`,
      );
      for (const cx of [null, inativa, NENHUM]) {
        const e = await entrada(t, c, CEL);
        t.igual((await pos(c, e.ext, { texto: true, cx })).decisao, "conexao_invalida", String(cx));
        t.igual((await ligacao(t, e.ligacao_id!)).texto_depois, false, "nada fica pendente");
      }
      for (const texto of [false, null]) {
        const e = await entrada(t, c, CEL);
        t.igual((await pos(c, e.ext, { texto, cx: c.cx })).decisao, "gravada");
        t.igual((await ligacao(t, e.ligacao_id!)).texto_depois, false);
      }
      const q = await entrada(t, c, CEL);
      await t.sql("update public.ligacoes set passou_equipe = true where id = $1", [q.ligacao_id]);
      t.igual((await pos(c, q.ext, { texto: true, cx: c.cx })).decisao, "nao_elegivel");
      t.igual((await ligacao(t, q.ligacao_id!)).status_txt, "concluida");
      t.igual((await conversa(t, w.conversa)).responder_apos, null);
    });

    it("o de fora do Brasil (Y2): a oposição responde sem_numero e o sim grava false", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, FORA, { vinculavel: false });
      const r = await pos(c, e.ext, { naoLigar: true, texto: true, cx: c.cx });
      t.igual([r.oposicao, r.decisao], ["sem_numero", "gravada"]);
      t.igual((await ligacao(t, e.ligacao_id!)).texto_depois, false);
      t.igual(await contar(t, "select 1 from public.telefone_oposicoes"), 0);
    });

    it("nao_encontrada e ligacao_de_outro_canal: a do WhatsApp (pelo id e pelo uuid), a de outra linha e a que não existe não mudam nada; os argumentos inválidos são erro", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const [{ id: wa }] = await t.sql(
        `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em)
         values ($1, $2, 'entrada', 'conv_wa_pos', now()) returning id`,
        [w.conversa, c.cx],
      );
      const NADA = { ligacao_id: null, conversa_id: null, oposicao: null };
      t.igual(await pos(c, "conv_wa_pos", { naoLigar: true, texto: true, cx: c.cx }), {
        ...NADA,
        decisao: "ligacao_de_outro_canal",
      });
      t.igual((await pos(c, null, { ligacao: wa as string })).decisao, "ligacao_de_outro_canal");
      t.igual(
        (
          await t.sql(
            "select status::text as s, encerrada_em from public.ligacoes where id_externo = 'conv_wa_pos'",
          )
        )[0],
        { s: "em_andamento", encerrada_em: null },
      );
      t.igual((await pos(c, "conv_nao_existe")).decisao, "nao_encontrada");
      t.igual((await pos(c, null, { ligacao: NENHUM })).decisao, "nao_encontrada");
      const e = await entrada(t, c, CEL);
      // a linha do caminho é outra: a ligação é desta linha, nada muda
      t.igual(await pos(c, e.ext, { linha: NENHUM, naoLigar: true, texto: true, cx: c.cx }), {
        ...NADA,
        decisao: "ligacao_de_outro_canal",
      });
      t.igual(
        (await pos(c, null, { ligacao: e.ligacao_id, linha: NENHUM })).decisao,
        "ligacao_de_outro_canal",
      );
      // AA2: sem a linha, so a ligacao do legado (sem linha); esta tem linha
      t.igual(await pos(c, e.ext, { linha: null, naoLigar: true, texto: true, cx: c.cx }), {
        ...NADA,
        decisao: "ligacao_de_outro_canal",
      });
      await t.erro(pos(c, null), "ligacao_invalida");
      await t.erro(pos(c, "  "), "ligacao_invalida");
      await t.erro(pos(c, null, { linha: null }), "ligacao_invalida");
      await t.erro(pos(c, e.ext, { status: "em_andamento" }), "status_invalido");
      await t.erro(pos(c, e.ext, { status: null }), "status_invalido");
      t.igual((await ligacao(t, e.ligacao_id!)).status_txt, "em_andamento");
      t.igual(await contar(t, "select 1 from public.telefone_oposicoes"), 0);
    });

    it("pelo uuid da reserva (P1-4 e P1-10): o pós que chega antes da confirmação acha a reserva, fecha e grava o id; a confirmação depois só completa a chamada; o reenvio pelo id vê a decisão", async () => {
      const c = await cenario(t);
      await motor();
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const r = await saida(t, w.conversa, c.agente, CEL);
      t.igual(r.permitida, true);
      // o pós com o uuid (a variável nina_ligacao) e o id da conversa, antes da confirmação: grava
      // o id na reserva e na bolha (P1-10)
      const p1 = await pos(c, "conv_uuid_1", { ligacao: r.ligacao_id, texto: true, cx: c.cx });
      t.igual([p1.ligacao_id, p1.conversa_id, p1.decisao], [r.ligacao_id, w.conversa, "armada"]);
      let l = await ligacao(t, r.ligacao_id!);
      t.igual([l.status_txt, l.id_externo, l.texto_depois], ["concluida", "conv_uuid_1", true]);
      t.ok(l.marco_fim_em, "o marco do fim");
      t.igual((await bolha(t, r.ligacao_id!)).id_externo, "ligacao:conv_uuid_1", "a bolha");
      t.igual(await toques(), 1);
      // a confirmação que chega depois com o mesmo id: true, e só completa o id da chamada
      t.igual(
        await servidor(
          t,
          "select public.telefone_saida_confirmar($1, $2, 'conv_uuid_1', 'CA_uuid_1') as ok",
          [r.ligacao_id, c.linha],
        ),
        [{ ok: true }],
      );
      l = await ligacao(t, r.ligacao_id!);
      t.igual(
        [l.status_txt, l.id_externo, l.id_chamada],
        ["concluida", "conv_uuid_1", "CA_uuid_1"],
      );
      // o reenvio, pelo id e pelo uuid: a decisão fica
      t.igual((await pos(c, "conv_uuid_1", { texto: true, cx: c.cx })).decisao, "ja_decidida");
      t.igual(
        (await pos(c, "conv_uuid_1", { ligacao: r.ligacao_id, texto: true, cx: c.cx })).decisao,
        "ja_decidida",
      );
      t.igual(await toques(), 1);
      // as presas fecham pelo uuid a reserva nunca confirmada (sem o id da conversa)
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      const r2 = await saida(t, o.conversa, c.agente, OUTRO);
      const p2 = await pos(c, null, {
        ligacao: r2.ligacao_id,
        status: "nao_completada",
        duracao: null,
      });
      t.igual(p2.decisao, "nao_elegivel");
      t.igual((await ligacao(t, r2.ligacao_id!)).status_txt, "nao_completada");
      // e pelo id provisório, como antes
      const r3 = await saida(t, w.conversa, c.agente, CEL);
      t.igual(
        (await pos(c, r3.id_externo, { status: "nao_completada", duracao: null })).decisao,
        "nao_elegivel",
      );
    });

    it("a confirmação que nunca chega (P1-10): o evento seguinte só pelo id acha a reserva fechada pelo uuid; a confirmação tardia com o mesmo id é true, com outro é false", async () => {
      const c = await cenario(t);
      await motor();
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const r = await saida(t, w.conversa, c.agente, CEL);
      // o pedido de discagem teve resposta incerta (sem confirmação); o pós vem com o uuid e o id
      t.igual(
        (await pos(c, "conv_sem_conf", { ligacao: r.ligacao_id, naoLigar: true })).decisao,
        "gravada",
      );
      // as presas e o reenvio do pós só com o id acham a mesma ligação
      t.igual(await pos(c, "conv_sem_conf", { naoLigar: true }), {
        ligacao_id: r.ligacao_id,
        conversa_id: w.conversa,
        oposicao: "ja_marcada",
        decisao: "ja_decidida",
      });
      // o id provisório não acha mais nada
      t.igual((await pos(c, r.id_externo)).decisao, "nao_encontrada");
      // a confirmação tardia
      const confirmar = async (ext: string, cham: string | null) =>
        (
          await servidor(t, "select public.telefone_saida_confirmar($1, $2, $3, $4) as ok", [
            r.ligacao_id,
            c.linha,
            ext,
            cham,
          ])
        )[0].ok as boolean;
      t.igual(await confirmar("conv_sem_conf", "CA_sem_conf"), true, "o mesmo id");
      t.igual(await confirmar("conv_sem_conf", "CA_outra"), true, "de novo: a chamada fica");
      t.igual(await confirmar("conv_outro", null), false, "outro id");
      const l = await ligacao(t, r.ligacao_id!);
      t.igual(
        [l.status_txt, l.id_externo, l.id_chamada, l.texto_depois],
        ["concluida", "conv_sem_conf", "CA_sem_conf", false],
      );
      t.igual((await bolha(t, r.ligacao_id!)).id_externo, "ligacao:conv_sem_conf");
      t.igual(await toques(), 0);
    });

    it("duas identidades em conflito antes da primeira confirmação (P1-10): o id de outra ligação, ou outro provisório, é id_divergente e nada é gravado; o pós com o par certo fecha", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      const r1 = await saida(t, w.conversa, c.agente, CEL);
      const r2 = await saida(t, o.conversa, c.agente, OUTRO);
      // R1 fechada pelo uuid com o id X (gravado nela)
      t.igual((await pos(c, "conv_conf_x", { ligacao: r1.ligacao_id })).decisao, "gravada");
      // R2 ainda provisória, com o mesmo X: id_divergente, nada gravado (nem a marca da voz)
      const DIV = { ligacao_id: null, conversa_id: null, oposicao: null, decisao: "id_divergente" };
      t.igual(
        await pos(c, "conv_conf_x", {
          ligacao: r2.ligacao_id,
          naoLigar: true,
          texto: true,
          cx: c.cx,
        }),
        DIV,
      );
      // R2 com o provisório de R1, ou com um provisório qualquer: id_divergente
      t.igual(await pos(c, r1.id_externo, { ligacao: r2.ligacao_id }), DIV);
      t.igual(await pos(c, "saida-qualquer", { ligacao: r2.ligacao_id }), DIV);
      // R2 com o id de uma entrada por telefone (outra ligação): id_divergente
      const e = await entrada(t, c, CEL2, { nome: "Carla" });
      t.igual(await pos(c, e.ext, { ligacao: r2.ligacao_id }), DIV);
      let l2 = await ligacao(t, r2.ligacao_id!);
      t.igual(
        [l2.status_txt, l2.id_externo, l2.texto_depois],
        ["em_andamento", r2.id_externo, null],
      );
      t.igual((await bolha(t, r2.ligacao_id!)).id_externo, `ligacao:${r2.id_externo}`);
      t.igual(await contar(t, "select 1 from public.telefone_oposicoes"), 0);
      t.igual((await ligacao(t, r1.ligacao_id!)).id_externo, "conv_conf_x", "R1 fica com X");
      t.igual((await ligacao(t, e.ligacao_id!)).status_txt, "em_andamento", "a entrada fica");
      // o par certo fecha R2 e grava o id dela
      t.igual((await pos(c, "conv_conf_y", { ligacao: r2.ligacao_id })).decisao, "gravada");
      l2 = await ligacao(t, r2.ligacao_id!);
      t.igual([l2.status_txt, l2.id_externo], ["concluida", "conv_conf_y"]);
    });

    it("id_divergente: a reserva já confirmada com outro id não é fechada por um pós de outra conversa", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const r = await saida(t, w.conversa, c.agente, CEL);
      await servidor(t, "select public.telefone_saida_confirmar($1, $2, 'conv_div_1', null)", [
        r.ligacao_id,
        c.linha,
      ]);
      t.igual(
        await pos(c, "conv_div_2", {
          ligacao: r.ligacao_id,
          naoLigar: true,
          texto: true,
          cx: c.cx,
        }),
        { ligacao_id: null, conversa_id: null, oposicao: null, decisao: "id_divergente" },
      );
      const l = await ligacao(t, r.ligacao_id!);
      t.igual([l.status_txt, l.id_externo, l.texto_depois], ["em_andamento", "conv_div_1", null]);
      t.igual(await contar(t, "select 1 from public.telefone_oposicoes"), 0);
      // o id certo, com o uuid, fecha
      t.igual((await pos(c, "conv_div_1", { ligacao: r.ligacao_id })).decisao, "gravada");
    });

    it("P1-15: o fechamento sem prova manda o uuid e o id provisório esperado; com a reserva já confirmada (o id real gravado), id_divergente e nada encerrado; a que continua provisória fecha; só pelo id provisório, a confirmada não é achada", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const confirmar = async (lig: string, ext: string) =>
        servidor(t, "select public.telefone_saida_confirmar($1, $2, $3, 'CA_p115')", [
          lig,
          c.linha,
          ext,
        ]);
      // a confirmação ganhou: o provisório esperado já não é o da ligação
      const r1 = await saida(t, w.conversa, c.agente, CEL);
      await confirmar(r1.ligacao_id!, "conv_p115");
      const DIV = { ligacao_id: null, conversa_id: null, oposicao: null, decisao: "id_divergente" };
      t.igual(
        await pos(c, r1.id_externo, {
          ligacao: r1.ligacao_id,
          status: "nao_completada",
          duracao: null,
        }),
        DIV,
      );
      let l1 = await ligacao(t, r1.ligacao_id!);
      t.igual(
        [l1.status_txt, l1.id_externo, l1.encerrada_em, l1.marco_fim_em],
        ["em_andamento", "conv_p115", null, null],
      );
      // só pelo provisório, nada é achado (a busca não vê mais o provisório)
      t.igual(
        (await pos(c, r1.id_externo, { status: "nao_completada", duracao: null })).decisao,
        "nao_encontrada",
      );
      // o worker relê e consulta pelo id real: com ele, fecha
      t.igual((await pos(c, "conv_p115", { ligacao: r1.ligacao_id })).decisao, "gravada");
      l1 = await ligacao(t, r1.ligacao_id!);
      t.igual([l1.status_txt, l1.id_externo], ["concluida", "conv_p115"]);
      // a reserva que continua provisória: o mesmo fechamento fecha, e o id fica o provisório
      const r2 = await saida(t, w.conversa, c.agente, CEL);
      t.igual(
        (
          await pos(c, r2.id_externo, {
            ligacao: r2.ligacao_id,
            status: "nao_completada",
            duracao: null,
          })
        ).decisao,
        "nao_elegivel",
      );
      const l2 = await ligacao(t, r2.ligacao_id!);
      t.igual([l2.status_txt, l2.id_externo], ["nao_completada", r2.id_externo]);
      t.igual((await bolha(t, r2.ligacao_id!)).id_externo, `ligacao:${r2.id_externo}`);
      t.igual(await contar(t, "select 1 from public.telefone_oposicoes"), 0);
    });

    it("a queda no meio desfaz tudo: sem ligação encerrada sem decisão, e a nova chamada fecha", async () => {
      const c = await cenario(t);
      await motor();
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const e = await entrada(t, c, CEL);
      // a decisão falha depois da oposição e do encerrar
      await t.sql(`create function public.tg_teste_queda() returns trigger language plpgsql as $f$
                   begin raise exception 'queda_no_meio'; end $f$`);
      await t.sql(`create trigger teste_queda before update of texto_depois on public.ligacoes
                   for each row when (new.texto_depois is not null) execute function public.tg_teste_queda()`);
      try {
        await t.erro(pos(c, e.ext, { naoLigar: true, texto: true, cx: c.cx }), "queda_no_meio");
      } finally {
        await t.sql("drop trigger teste_queda on public.ligacoes");
        await t.sql("drop function public.tg_teste_queda()");
      }
      const l = await ligacao(t, e.ligacao_id!);
      t.igual(
        [l.status_txt, l.encerrada_em, l.marco_fim_em, l.texto_depois],
        ["em_andamento", null, null, null],
      );
      t.igual(await contar(t, "select 1 from public.telefone_oposicoes"), 0);
      t.igual(await toques(), 0);
      t.igual((await pos(c, e.ext, { naoLigar: true, texto: true, cx: c.cx })).decisao, "armada");
      t.igual(await toques(), 1);
    });

    it("a falha do toque não desfaz a decisão", async () => {
      const c = await cenario(t);
      await motor();
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const e = await entrada(t, c, CEL);
      await t.sql(`create function public.tg_teste_toque() returns trigger language plpgsql as $f$
                   begin raise exception 'toque_falhou'; end $f$`);
      await t.sql(`create trigger teste_toque before update on public.motor
                   for each row execute function public.tg_teste_toque()`);
      try {
        t.igual((await pos(c, e.ext, { texto: true, cx: c.cx })).decisao, "armada");
      } finally {
        await t.sql("drop trigger teste_toque on public.motor");
        await t.sql("drop function public.tg_teste_toque()");
      }
      t.igual((await ligacao(t, e.ligacao_id!)).texto_depois, true);
      t.igual((await bolha(t, e.ligacao_id!)).rodada_id, null);
      t.igual(await toques(), 0, "o pedido do toque desfeito com ele");
    });

    const desativar = async (linha: string) =>
      (await servidor(t, "select public.telefone_linha_desativar($1) as m", [linha]))[0]
        .m as string;
    const situacao = async () =>
      (await t.sql("select situacao::text as s from public.linhas_telefone"))[0].s as string;

    it("AA2: a ligação presa, sem webhook e sem WhatsApp, segura a desativação entre os 32 min e a manutenção da hora (ligacao_presa); a manutenção acorda o worker; as presas fecham pelo pós com a linha, e a linha desativa", async () => {
      const c = await cenario(t);
      await motor();
      const e = await entrada(t, c, CEL);
      await comecou(e.ligacao_id!, "15 minutes");
      t.igual(await desativar(c.linha), "em_andamento", "dentro do teto");
      await comecou(e.ligacao_id!, "40 minutes");
      t.igual(await desativar(c.linha), "ligacao_presa", "depois do teto");
      t.igual(await situacao(), "ativa", "nada muda");
      await t.sql("select public.manutencao_nina()");
      t.igual(await toques(), 1, "a manutenção da hora acorda o worker");
      // as presas, sem resposta da ElevenLabs: fecham sem texto depois, com a linha ainda existindo
      const r = await pos(c, e.ext, { encerrada: null, duracao: null });
      t.igual([r.ligacao_id, r.decisao], [e.ligacao_id, "gravada"]);
      const l = await ligacao(t, e.ligacao_id!);
      t.igual([l.status_txt, l.texto_depois, l.linha_id], ["concluida", false, c.linha]);
      t.igual(await desativar(c.linha), "desativando");
      t.igual(await situacao(), "desativando");
    });

    it("AA2: o legado (a ligação em andamento que perdeu a linha antes desta regra): o pós sem linha a fecha e a decisão é sempre false; com a linha do caminho, ligacao_de_outro_canal", async () => {
      const c = await cenario(t);
      await motor();
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const e = await entrada(t, c, CEL);
      // a linha apagada com a ligação em andamento (o que a desativação agora impede)
      await t.sql("delete from public.linhas_telefone where id = $1", [c.linha]);
      t.igual((await ligacao(t, e.ligacao_id!)).linha_id, null);
      t.igual(
        (await pos(c, e.ext, { texto: true, cx: c.cx })).decisao,
        "ligacao_de_outro_canal",
        "com a linha do caminho",
      );
      t.igual((await ligacao(t, e.ligacao_id!)).status_txt, "em_andamento");
      const r = await pos(c, e.ext, { linha: null, naoLigar: true, texto: true, cx: c.cx });
      t.igual(
        [r.ligacao_id, r.conversa_id, r.oposicao, r.decisao],
        [e.ligacao_id, w.conversa, "marcada", "gravada"],
      );
      const l = await ligacao(t, e.ligacao_id!);
      t.igual([l.status_txt, l.texto_depois, l.texto_conexao_id], ["concluida", false, null]);
      t.igual((await bolha(t, e.ligacao_id!)).rodada_status, "suprimida", "a bolha no histórico");
      t.igual((await conversa(t, w.conversa)).responder_apos, null, "não arma");
      t.igual(await toques(), 0);
      t.igual(
        (await pos(c, null, { ligacao: e.ligacao_id, linha: null, texto: true, cx: c.cx })).decisao,
        "ja_decidida",
      );
    });

    it("AA4: a manutenção da hora acorda o worker com o Atender pendente na linha; sem pendência, não", async () => {
      const c = await cenario(t);
      await motor();
      await t.sql("select public.manutencao_nina()");
      t.igual(await toques(), 0, "sem pendência");
      const [{ id: outro }] = await t.sql(
        "insert into public.ligacao_agentes (nome, id_externo, linha_id_externo) values ('Outro', 'agent_wa_aa4', 'agent_tel_aa4') returning id",
      );
      const [{ rev }] = await t.sql(
        "select parametros ->> 'atualizadaEm' as rev from public.linhas_telefone where id = $1",
        [c.linha],
      );
      t.igual(
        (await servidor(t, "select public.telefone_atender($1, $2) as m", [outro, rev]))[0].m,
        "ok",
      );
      await t.sql("select public.manutencao_nina()");
      t.igual(await toques(), 1, "o Atender pendente");
      // a reconciliação confirmou: sem pendência, o relógio não toca
      await t.sql(
        `update public.linhas_telefone set parametros = parametros || '{"atendePendente": false}'::jsonb`,
      );
      await t.sql("update public.motor set tocado_em = null");
      await t.sql("select public.manutencao_nina()");
      t.igual(await toques(), 1, "resolvido");
    });

    it("o marco do fim (ligacao_encerrar): na primeira vez; o fim informado, ou o início mais a duração, ou agora; nunca antes do início, depois de agora ou do teto; nulo no WhatsApp", async () => {
      const c = await cenario(t);
      const fechar = (ext: string, encerrada: string, duracao: number | null) =>
        servidor(
          t,
          `select * from public.ligacao_encerrar($1, 'concluida', ${encerrada}, $2, null, null, null, null)`,
          [ext, duracao],
        );
      const nova = async (ha: string) => {
        const e = await entrada(t, c, CEL);
        await comecou(e.ligacao_id!, ha);
        return e;
      };
      const a = await nova("10 minutes");
      await fechar(a.ext, "now() - interval '5 minutes'", 300);
      t.ok(
        await confere(
          a.ligacao_id!,
          "l.marco_fim_em = l.encerrada_em and l.marco_fim_em < now() - interval '4 minutes'",
        ),
        "o fim informado",
      );
      const marco = (await ligacao(t, a.ligacao_id!)).marco_fim_em as Date;
      await fechar(a.ext, "now()", 600);
      const la = await ligacao(t, a.ligacao_id!);
      t.igual(la.marco_fim_em.getTime(), marco.getTime(), "o reenvio não move o marco");
      t.ok(
        await confere(a.ligacao_id!, "l.encerrada_em > l.marco_fim_em and l.duracao_s = 600"),
        "o encerrada_em muda",
      );
      const b = await nova("10 minutes");
      await fechar(b.ext, "now() - interval '20 minutes'", null);
      t.ok(await confere(b.ligacao_id!, "l.marco_fim_em = l.iniciada_em"), "nunca antes do início");
      const d = await nova("10 minutes");
      await fechar(d.ext, "now() + interval '1 hour'", null);
      t.ok(await confere(d.ligacao_id!, "l.marco_fim_em <= now()"), "nunca depois de agora");
      const f = await nova("10 minutes");
      await fechar(f.ext, "null", 95);
      t.ok(
        await confere(f.ligacao_id!, "l.marco_fim_em = l.iniciada_em + interval '95 seconds'"),
        "o início mais a duração",
      );
      const g = await nova("2 hours");
      await fechar(g.ext, "null", null);
      t.ok(
        await confere(g.ligacao_id!, "l.marco_fim_em = l.iniciada_em + interval '32 minutes'"),
        "o teto",
      );
      const h = await nova("2 hours");
      await fechar(h.ext, "null", 7200);
      t.ok(
        await confere(h.ligacao_id!, "l.marco_fim_em = l.iniciada_em + interval '32 minutes'"),
        "a duração longa para no teto",
      );
      // a do WhatsApp não tem marco
      const w = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await t.sql(
        `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em)
         values ($1, $2, 'entrada', 'conv_wa_marco', now() - interval '1 minute')`,
        [w.conversa, c.cx],
      );
      await fechar("conv_wa_marco", "now()", 50);
      t.igual(
        (
          await t.sql("select marco_fim_em from public.ligacoes where id_externo = 'conv_wa_marco'")
        )[0].marco_fim_em,
        null,
      );
    });
  },
);

describe.skipIf(!temTelefonia(base))(
  "banco: a prova da janela da Meta na decisão do texto depois (Y3, P1-1)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    /**
     * A última fala do lead pelo WhatsApp há `ha`: as entradas da conversa (a prova da janela por
     * conexão, P1-9) e a ultima_do_lead_em (a da conversa, como a base grava).
     */
    async function janela(conv: string, ha: string) {
      await t.sql(
        `update public.mensagens set momento = now() - interval '${ha}'
          where conversa_id = $1 and direcao = 'entrada'`,
        [conv],
      );
      await t.sql(
        `update public.conversas set ultima_do_lead_em = now() - interval '${ha}' where id = $1`,
        [conv],
      );
    }

    /** Liga uma conexão e desliga as outras (uma ativa por vez). */
    async function trocar(cx: string) {
      await t.sql(
        "update public.conexoes set ativa = false, status = 'desconectada' where id <> $1 and ativa",
        [cx],
      );
      await t.sql("update public.conexoes set ativa = true, status = 'conectada' where id = $1", [
        cx,
      ]);
    }

    /** Uma ligação pelo WhatsApp já encerrada na conversa, pela conexão dada (superusuário). */
    const ligacaoWa = (
      conv: string,
      cx: string,
      direcao: "entrada" | "saida",
      status: "concluida" | "nao_completada",
      ha: string,
    ) =>
      t.sql(
        `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em,
                                      status, encerrada_em)
         values ($1, $2, $3::public.ligacao_direcao, $4, now() - interval '${ha}',
                 $5::public.ligacao_status, now() - interval '${ha}' + interval '2 minutes')`,
        [conv, cx, direcao, `conv_wa_janela_${direcao}_${status}_${ha.replace(/ /g, "")}`, status],
      );

    /** Outro identificador de telefone na ficha (superusuário: a ficha que juntou dois números). */
    const identificador = (contato: string, valor: string, cx: string | null) =>
      t.sql(
        `insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id)
         values ($1, 'telefone', $2, $3)`,
        [contato, valor, cx],
      );

    /** O que a decisão sem a prova deixa: false gravado, a bolha no histórico, nada armado. */
    async function semJanela(lig: string, conv: string, msg: string) {
      const l = await ligacao(t, lig);
      t.igual([l.texto_depois, l.texto_conexao_id, l.texto_numero], [false, null, null], msg);
      t.igual((await bolha(t, lig)).rodada_status, "suprimida", `${msg}: a bolha fica consumida`);
      t.igual((await conversa(t, conv)).responder_apos, null, `${msg}: não arma`);
    }

    it("a janela fechada, ou nunca aberta (só ligou): sem_janela grava false; a repetição vê a decisão; o não continua gravada", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      await janela(w.conversa, "25 hours");
      const e = await ligou(t, c, CEL);
      t.igual(e.conversa, w.conversa);
      t.igual(await depois(t, e.ligacao, true, c.cx), "sem_janela");
      await semJanela(e.ligacao, w.conversa, "fechada");
      t.igual(await depois(t, e.ligacao, true, c.cx), "ja_decidida");
      // a ficha criada pela ligação (o número sem conexão e sem fala pelo WhatsApp)
      const s = await ligou(t, c, CEL2);
      t.igual(await depois(t, s.ligacao, true, c.cx), "sem_janela");
      await semJanela(s.ligacao, s.conversa, "só ligou");
      const n = await ligou(t, c, CEL);
      t.igual(await depois(t, n.ligacao, false, null), "gravada");
    });

    it("a janela aberta só por B (o outro número da ficha, também nesta conexão): sem_janela para a ligação de A", async () => {
      const c = await cenario(t);
      const b = await leadEscreve(t, c.cx, CEL2);
      await responderTudo(t, b.conversa);
      await identificador(b.contato, CEL, c.cx);
      const e = await ligou(t, c, CEL);
      t.igual(e.conversa, b.conversa, "a mesma ficha");
      t.igual(await depois(t, e.ligacao, true, c.cx), "sem_janela");
      await semJanela(e.ligacao, b.conversa, "dois na conexão");
    });

    it("o número de A fora desta conexão (sem conexão, ou de uma conexão antiga) e B nela: sem_janela", async () => {
      const c = await cenario(t);
      const b = await leadEscreve(t, c.cx, CEL2);
      await responderTudo(t, b.conversa);
      await identificador(b.contato, CEL, null);
      const e = await ligou(t, c, CEL);
      t.igual(e.conversa, b.conversa, "a mesma ficha");
      t.igual(await depois(t, e.ligacao, true, c.cx), "sem_janela");
      await semJanela(e.ligacao, b.conversa, "A sem conexão");
      // A gravado por uma conexão antiga (desativada), B na de agora
      const [{ id: antiga }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('zapi', 'Antiga', 'inst_tel_antiga', false, 'desconectada') returning id`,
      );
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await responderTudo(t, o.conversa);
      const OUTRO_CEL = "5548966665555";
      await identificador(o.contato, OUTRO_CEL, antiga);
      const eo = await ligou(t, c, OUTRO_CEL);
      t.igual(eo.conversa, o.conversa, "a mesma ficha");
      t.igual(await depois(t, eo.ligacao, true, c.cx), "sem_janela");
      await semJanela(eo.ligacao, o.conversa, "A noutra conexão");
    });

    it("o identificador único de A nesta conexão, com a janela aberta: armada; também na forma antiga (sem o 9) e com 23 h", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await responderTudo(t, w.conversa);
      const e = await ligou(t, c, OUTRO);
      t.igual(e.conversa, w.conversa);
      t.igual(await depois(t, e.ligacao, true, c.cx), "armada");
      const l = await ligacao(t, e.ligacao);
      t.igual([l.texto_depois, l.texto_conexao_id, l.texto_numero], [true, c.cx, OUTRO]);
      // o WhatsApp guardou o celular sem o 9; a ligação chega na forma canônica; a janela com 23 h
      const a = await leadEscreve(t, c.cx, CEL_ANTIGO);
      await responderTudo(t, a.conversa);
      await janela(a.conversa, "23 hours");
      const ea = await ligou(t, c, CEL);
      t.igual(ea.conversa, a.conversa, "a ficha pela forma canônica");
      t.igual(await depois(t, ea.ligacao, true, c.cx), "armada");
      t.igual((await ligacao(t, ea.ligacao)).texto_numero, CEL);
    });

    it("a troca e a volta da Meta (P1-9): a fala recente por outra conexão não prova a janela desta, mesmo com o único identificador nela; a fala por ela, sim", async () => {
      const c = await cenario(t);
      // o lead falou pela Meta X há 30 h (o identificador fica na X)
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      await janela(w.conversa, "30 hours");
      // a troca: a Z-API no lugar da X, e o lead escreve por ela agora (o identificador continua na X)
      const [{ id: z }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('zapi', 'Z-API', 'inst_tel_troca', false, 'desconectada') returning id`,
      );
      await trocar(z);
      const wz = await leadEscreve(t, z, CEL);
      t.igual(wz.conversa, w.conversa, "a mesma ficha");
      await responderTudo(t, w.conversa);
      // a volta da X: a janela da conversa está aberta (pela Z-API) e o único telefone na X é o CEL
      await trocar(c.cx);
      const [cv] = await t.sql(
        `select c.ultima_do_lead_em > now() - interval '2 hours' as aberta,
                (select count(*)::int from public.contato_identificadores ci
                  where ci.contato_id = c.contato_id and ci.tipo = 'telefone'
                    and ci.conexao_id = $2) as na_x
           from public.conversas c where c.id = $1`,
        [w.conversa, c.cx],
      );
      t.igual([cv.aberta, cv.na_x], [true, 1], "a janela agregada aberta, um telefone na X");
      const e = await ligou(t, c, CEL);
      t.igual(e.conversa, w.conversa);
      t.igual(await depois(t, e.ligacao, true, c.cx), "sem_janela");
      await semJanela(e.ligacao, w.conversa, "a janela aberta pela Z-API");
      // a resposta ao pedido de permissão pela X não é fala do lead
      await t.sql(
        `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status)
         values ($1, $2, 'entrada', 'lead', 'permissao_ligacao', 'Permitir', 'recebida')`,
        [w.conversa, c.cx],
      );
      const p = await ligou(t, c, CEL);
      t.igual(await depois(t, p.ligacao, true, c.cx), "sem_janela", "a resposta ao pedido");
      // o lead fala pela X de novo: a prova
      await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const e2 = await ligou(t, c, CEL);
      t.igual(await depois(t, e2.ligacao, true, c.cx), "armada");
      const l = await ligacao(t, e2.ligacao);
      t.igual([l.texto_depois, l.texto_conexao_id, l.texto_numero], [true, c.cx, CEL]);
    });

    it("a ligação pelo WhatsApp por esta conexão, pela regra da base (P1-9): a do lead abre, mesmo sem ser atendida; a da empresa, só atendida; por outra conexão ou há mais de 24 h, não", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      await janela(w.conversa, "30 hours");
      const decide = async (msg: string) => {
        const e = await ligou(t, c, CEL);
        t.igual(e.conversa, w.conversa);
        return [msg, await depois(t, e.ligacao, true, c.cx)];
      };
      // a da empresa não atendida, e a do lead há 25 h: não abrem
      await ligacaoWa(w.conversa, c.cx, "saida", "nao_completada", "1 hour");
      await ligacaoWa(w.conversa, c.cx, "entrada", "concluida", "25 hours");
      t.igual(await decide("nada"), ["nada", "sem_janela"]);
      // a do lead por outra conexão (uma Meta antiga, desligada): não abre a desta
      const [{ id: antiga }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('meta', 'Meta antiga', 'meta_tel_antiga', false, 'desconectada') returning id`,
      );
      await ligacaoWa(w.conversa, antiga, "entrada", "nao_completada", "1 hour");
      t.igual(await decide("outra conexão"), ["outra conexão", "sem_janela"]);
      // a da empresa atendida há 2 h por esta: abre
      await ligacaoWa(w.conversa, c.cx, "saida", "concluida", "2 hours");
      t.igual(await decide("a da empresa atendida"), ["a da empresa atendida", "armada"]);
      // só a do lead não atendida, há 3 h, por esta: abre
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await responderTudo(t, o.conversa);
      await janela(o.conversa, "30 hours");
      await ligacaoWa(o.conversa, c.cx, "entrada", "nao_completada", "3 hours");
      const eo = await ligou(t, c, OUTRO);
      t.igual(eo.conversa, o.conversa);
      t.igual(await depois(t, eo.ligacao, true, c.cx), "armada", "a do lead não atendida");
    });

    it("o gateway sem janela (Z-API): armada sem a prova; a Zernio, como hoje (a janela dela fica com o worker e o envio)", async () => {
      const c = await cenario(t);
      await t.sql(
        "update public.conexoes set ativa = false, status = 'desconectada' where id = $1",
        [c.cx],
      );
      const [{ id: z }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('zapi', 'Z-API', 'inst_tel_zapi', true, 'conectada') returning id`,
      );
      const w = await leadEscreve(t, z, CEL);
      await responderTudo(t, w.conversa);
      await janela(w.conversa, "3 days");
      await identificador(w.contato, CEL2, z);
      const e = await ligou(t, c, CEL);
      t.igual(await depois(t, e.ligacao, true, z), "armada");
      // a Zernio (oficial, sem a prova no banco): como hoje
      await t.sql(
        "update public.conexoes set ativa = false, status = 'desconectada' where id = $1",
        [z],
      );
      const [{ id: zr }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('zernio', 'Zernio', 'acc_tel_zernio', true, 'conectada') returning id`,
      );
      const o = await leadEscreve(t, zr, OUTRO, { nome: "Outro" });
      await responderTudo(t, o.conversa);
      await janela(o.conversa, "3 days");
      const eo = await ligou(t, c, OUTRO);
      t.igual(await depois(t, eo.ligacao, true, zr), "armada");
    });

    it("o pós devolve sem_janela, grava false e não toca o worker", async () => {
      const c = await cenario(t);
      t.igual(await servidor(t, "select public.motor_endereco($1) as r", [URL_MOTOR]), [
        { r: true },
      ]);
      await t.sql("update public.motor set tocado_em = null");
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      await janela(w.conversa, "25 hours");
      const e = await entrada(t, c, CEL);
      const r = await posConcluir(t, c, e.ext, { texto: true, cx: c.cx });
      t.igual(
        [r.ligacao_id, r.conversa_id, r.oposicao, r.decisao],
        [e.ligacao_id, w.conversa, null, "sem_janela"],
      );
      await semJanela(e.ligacao_id!, w.conversa, "pós");
      t.igual(await contar(t, "select 1 from net.http_request_queue"), 0);
      t.igual((await posConcluir(t, c, e.ext, { texto: true, cx: c.cx })).decisao, "ja_decidida");
    });
  },
);

describe.skipIf(!temTelefonia(base))(
  "banco: a janela da Meta no envio da rodada presa (AB2)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    /** A rodada pós-telefone pura com o destino preso na Meta da conversa (W9). */
    async function presa(c: Cenario, w: { conversa: string }) {
      await responderTudo(t, w.conversa);
      const e = await ligou(t, c, CEL);
      t.igual(e.conversa, w.conversa);
      t.igual(await depois(t, e.ligacao, true, c.cx), "armada");
      const r = (await pegar(t, w.conversa))!.id as string;
      t.igual(await prender(t, r, c.cx, CEL), "presa");
      return r;
    }

    /** As entradas da conversa ficam `quanto` mais velhas (o relógio que andou entre duas leituras). */
    const envelhecer = (conv: string, quanto: string) =>
      t.sql(
        `update public.mensagens set momento = momento - interval '${quanto}'
          where conversa_id = $1 and direcao = 'entrada'`,
        [conv],
      );

    const PODE = { presa: true, numero: CEL, pode_receber: true, motivo: null };
    const FECHADA = { presa: true, numero: CEL, pode_receber: false, motivo: "janela_fechada" };
    const ler = async (r: string) => {
      const d = await destino(t, r);
      return { presa: d.presa, numero: d.numero, pode_receber: d.pode_receber, motivo: d.motivo };
    };

    it("a janela perto de vencer: a decisão e a geração com 23 h 58 min de janela; o envio pode; vencida entre duas leituras, janela_fechada, sem cache; a fala nova do lead pela mesma conexão reabre", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL, { ha: "23 hours 58 minutes" });
      const r = await presa(c, w);
      t.igual(await ler(r), PODE, "perto de vencer");
      t.igual((await destino(t, r)).conexao_id, c.cx);
      // a leitura seguinte (outra tentativa do envio): a janela venceu no meio
      await envelhecer(w.conversa, "3 minutes");
      t.igual(await ler(r), FECHADA, "vencida entre duas leituras");
      t.igual(await ler(r), FECHADA, "de novo");
      // a ultima_do_lead_em da conversa não conta (a janela é a das mensagens por esta conexão)
      await t.sql("update public.conversas set ultima_do_lead_em = now() where id = $1", [
        w.conversa,
      ]);
      t.igual(await ler(r), FECHADA, "a ultima_do_lead_em agora");
      await leadEscreve(t, c.cx, CEL, { ha: "1 minute" });
      t.igual(await ler(r), PODE, "a fala nova reabre");
    });

    it("a conversa aberta por outra conexão: a fala recente pela Z-API não abre a janela da Meta presa (janela_fechada); com o modo teste ligado e o número fora da lista, fora_do_teste vem antes", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const r = await presa(c, w);
      t.igual(await ler(r), PODE, "a janela pela Meta");
      // a fala pela Meta fica velha; o lead escreve agora pela Z-API (a mesma ficha e conversa)
      await envelhecer(w.conversa, "30 hours");
      const [{ id: z }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('zapi', 'Z-API', 'inst_tel_ab2', false, 'desconectada') returning id`,
      );
      await t.sql(
        "update public.conexoes set ativa = false, status = 'desconectada' where id <> $1 and ativa",
        [z],
      );
      await t.sql("update public.conexoes set ativa = true, status = 'conectada' where id = $1", [
        z,
      ]);
      const wz = await leadEscreve(t, z, CEL, { ha: "1 minute" });
      t.igual(wz.conversa, w.conversa, "a mesma conversa");
      const [cv] = await t.sql(
        "select ultima_do_lead_em > now() - interval '1 hour' as aberta from public.conversas where id = $1",
        [w.conversa],
      );
      t.igual(cv.aberta, true, "a conversa aberta pela Z-API");
      t.igual(await ler(r), FECHADA, "a Meta presa sem janela");
      // o modo teste ligado, com o número preso fora da lista: o primeiro motivo
      await modoTeste(t, [{ numero: CEL2 }]);
      t.igual(await ler(r), { ...FECHADA, motivo: "fora_do_teste" }, "o modo teste antes");
      await t.sql("insert into public.numeros_teste (numero) values ($1)", [CEL]);
      t.igual(await ler(r), FECHADA, "na lista, a janela");
    });

    it("a conexão presa fora da Meta (Z-API) não confere a janela; a conexão presa apagada (nula) também não", async () => {
      const c = await cenario(t);
      const [{ id: z }] = await t.sql(
        `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
         values ('zapi', 'Z-API', 'inst_tel_ab2_z', false, 'desconectada') returning id`,
      );
      const w = await leadEscreve(t, c.cx, CEL);
      const r = await presa(c, w);
      await envelhecer(w.conversa, "30 hours");
      t.igual(await ler(r), FECHADA, "a Meta, vencida");
      // a mesma rodada presa na Z-API (superusuário: o par é gravado uma vez só pelo servidor)
      await t.sql("update public.rodadas set telefone_conexao_id = $2 where id = $1", [r, z]);
      t.igual(await ler(r), PODE, "fora da Meta");
      await t.sql("update public.rodadas set telefone_conexao_id = null where id = $1", [r]);
      t.igual(
        await destino(t, r),
        { ...PODE, conexao_id: null, destino: CEL },
        "a conexão apagada",
      );
    });
  },
);

describe.skipIf(!temTelefonia(base))(
  "banco: o destino do pedido na mesma leitura da autorização (AD2, a regra do P2-20)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    /** A rodada pós-telefone pura da conversa, presa em (cx, CEL) (W9). */
    async function presa(c: Cenario, conv: string, cx: string) {
      await responderTudo(t, conv);
      const e = await ligou(t, c, CEL);
      t.igual(e.conversa, conv, "a ligação de CEL na mesma ficha");
      t.igual(await depois(t, e.ligacao, true, c.cx), "armada");
      const r = (await pegar(t, conv))!.id as string;
      t.igual(await prender(t, r, cx, CEL), "presa");
      return r;
    }

    /** Uma conexão da Z-API (fora da Meta: sem janela a provar). */
    const zapi = async (id: string) =>
      (
        await t.sql(
          `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
           values ('zapi', 'Z-API', $1, false, 'desconectada') returning id`,
          [id],
        )
      )[0].id as string;

    /** Um identificador 'telefone' da ficha, com a conexão e a data dadas (superusuário). */
    const identificador = (contato: string, valor: string, cx: string | null, criado: string) =>
      t.sql(
        `insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id, criado_em)
         values ($1, 'telefone', $2, $3, ${criado})`,
        [contato, valor, cx],
      );

    /** Muda a conexão e a data de um identificador da ficha (superusuário). */
    const mudar = (valor: string, cx: string | null, criado: string) =>
      t.sql(
        `update public.contato_identificadores set conexao_id = $2, criado_em = ${criado}
          where tipo = 'telefone' and valor = $1`,
        [valor, cx],
      );

    const ler = async (r: string) => {
      const d = await destino(t, r);
      return { pode_receber: d.pode_receber, motivo: d.motivo, destino: d.destino };
    };

    /** O identificador que prova a janela da Meta: o único 'telefone' da ficha na conexão. */
    const daJanela = async (contato: string, cx: string) =>
      (
        await t.sql(
          `select valor from public.contato_identificadores
            where contato_id = $1 and tipo = 'telefone' and conexao_id = $2`,
          [contato, cx],
        )
      ).map((x: Linha) => x.valor);

    it("na Meta, o identificador único que prova a janela, com o valor guardado (12 dígitos sai com 12), mesmo com uma variante mais recente em outra conexão ou sem conexão (P1-24); nas duas ordens; sem a prova, janela_fechada", async () => {
      const c = await cenario(t);
      // o WhatsApp guardou o celular antigo, de 12 dígitos, pela Meta
      const w = await leadEscreve(t, c.cx, CEL_ANTIGO);
      const r = await presa(c, w.conversa, c.cx);
      t.igual(
        await ler(r),
        { pode_receber: true, motivo: null, destino: CEL_ANTIGO },
        "o guardado",
      );
      // a forma de 13 dígitos, mais recente, por outra conexão: a da conexão presa vale
      const z = await zapi("inst_ad2_a");
      await mudar(CEL_ANTIGO, c.cx, "now() - interval '1 day'");
      await identificador(w.contato, CEL, z, "now()");
      const d = await destino(t, r);
      t.igual(
        d,
        {
          presa: true,
          conexao_id: c.cx,
          numero: CEL,
          pode_receber: true,
          motivo: null,
          destino: CEL_ANTIGO,
        },
        "a da conexão presa, não a mais recente",
      );
      t.igual(await daJanela(w.contato, c.cx), [d.destino], "o mesmo identificador da janela");
      // P1-24: a de 13, mais recente, sem conexão (a conexão dela apagada: on delete set null);
      // a comparação nula não vem na frente, e a da conexão presa continua
      const z2 = await zapi("inst_ad2_a2");
      await mudar(CEL, z2, "now()");
      await t.sql("delete from public.conexoes where id = $1", [z2]);
      const [{ cx: semConexao }] = await t.sql(
        "select conexao_id as cx from public.contato_identificadores where tipo = 'telefone' and valor = $1",
        [CEL],
      );
      t.igual(semConexao, null, "a de 13 sem conexão");
      t.igual(
        await ler(r),
        { pode_receber: true, motivo: null, destino: CEL_ANTIGO },
        "a da conexão presa, não a mais recente sem conexão",
      );
      // a outra ordem: a de 13 na conexão presa (a mais antiga) e a de 12 na outra (a mais recente)
      await mudar(CEL_ANTIGO, z, "now()");
      await mudar(CEL, c.cx, "now() - interval '1 day'");
      t.igual(await ler(r), { pode_receber: true, motivo: null, destino: CEL }, "a outra ordem");
      t.igual(await daJanela(w.contato, c.cx), [CEL], "o mesmo identificador da janela");
      // as duas na conexão presa: a prova da Meta pede uma só; o envio não sai (o destino é o
      // da regra, a mais recente, mas o servidor só envia com pode_receber true)
      await mudar(CEL_ANTIGO, c.cx, "now()");
      t.igual(
        await ler(r),
        { pode_receber: false, motivo: "janela_fechada", destino: CEL_ANTIGO },
        "sem a prova",
      );
    });

    it("fora da Meta, duas variantes: a da conexão presa vale sobre a mais recente, também sem conexão (P1-24); na mesma conexão, a mais recente (e o maior id no empate exato, com ids fixos); nenhuma com a forma: nulo", async () => {
      const c = await cenario(t);
      const z = await zapi("inst_ad2_b");
      const w = await leadEscreve(t, c.cx, CEL);
      const r = await presa(c, w.conversa, z);
      // a de 13 pela Meta (a conexão da conversa), a de 12 pela Z-API presa, mais antiga
      await identificador(w.contato, CEL_ANTIGO, z, "now() - interval '1 day'");
      await mudar(CEL, c.cx, "now()");
      t.igual(
        await ler(r),
        { pode_receber: true, motivo: null, destino: CEL_ANTIGO },
        "a da conexão presa",
      );
      // P1-24: a de 13, mais recente, sem conexão: a da conexão presa continua
      await mudar(CEL, null, "now()");
      t.igual(
        await ler(r),
        { pode_receber: true, motivo: null, destino: CEL_ANTIGO },
        "a da conexão presa, não a mais recente sem conexão",
      );
      // as duas na conexão presa: a mais recente
      await mudar(CEL, z, "now() - interval '2 hours'");
      await mudar(CEL_ANTIGO, z, "now() - interval '1 hour'");
      t.igual((await ler(r)).destino, CEL_ANTIGO, "a mais recente (12)");
      await mudar(CEL, z, "now()");
      t.igual((await ler(r)).destino, CEL, "a mais recente (13)");
      // o empate exato (a mesma conexão e a mesma data): o maior id, com ids fixos, nos dois sentidos
      const empate = async (idCel: string, idAntigo: string) => {
        await t.sql(
          "delete from public.contato_identificadores where contato_id = $1 and tipo = 'telefone'",
          [w.contato],
        );
        await t.sql(
          `insert into public.contato_identificadores (id, contato_id, tipo, valor, conexao_id, criado_em)
           values ($1, $3, 'telefone', $4, $6, '2026-12-01 12:00:00+00'),
                  ($2, $3, 'telefone', $5, $6, '2026-12-01 12:00:00+00')`,
          [idCel, idAntigo, w.contato, CEL, CEL_ANTIGO, z],
        );
      };
      const ID_MENOR = "00000000-0000-4000-8000-0000000000a1";
      const ID_MAIOR = "00000000-0000-4000-8000-0000000000a2";
      await empate(ID_MAIOR, ID_MENOR);
      t.igual((await ler(r)).destino, CEL, "o empate: a de 13 com o maior id");
      await empate(ID_MENOR, ID_MAIOR);
      t.igual((await ler(r)).destino, CEL_ANTIGO, "o empate: a de 12 com o maior id");
      // as duas fora da conexão presa (na Meta): a mais recente; nenhuma com a forma: nulo
      await mudar(CEL, c.cx, "now() - interval '1 hour'");
      await mudar(CEL_ANTIGO, c.cx, "now()");
      t.igual((await ler(r)).destino, CEL_ANTIGO, "fora da conexão presa, a mais recente");
      await t.sql(
        "delete from public.contato_identificadores where contato_id = $1 and tipo = 'telefone'",
        [w.contato],
      );
      await identificador(w.contato, CEL2, z, "now()");
      t.igual(
        await ler(r),
        { pode_receber: true, motivo: null, destino: null },
        "sem a forma: o servidor falha com destino_da_ligacao_mudou",
      );
    });

    it("a troca de 12 para 13 dígitos (e de volta) entre duas leituras: cada leitura devolve o valor guardado vigente, com a prova da Meta pelo mesmo identificador", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL_ANTIGO);
      const r = await presa(c, w.conversa, c.cx);
      t.igual(
        await ler(r),
        { pode_receber: true, motivo: null, destino: CEL_ANTIGO },
        "a 1a leitura",
      );
      // o gateway passa a mandar a forma de 13: a ficha troca o identificador entre as leituras
      await t.sql(
        "delete from public.contato_identificadores where contato_id = $1 and tipo = 'telefone'",
        [w.contato],
      );
      await identificador(w.contato, CEL, c.cx, "now()");
      t.igual(await ler(r), { pode_receber: true, motivo: null, destino: CEL }, "a 2a leitura");
      await t.sql(
        "delete from public.contato_identificadores where contato_id = $1 and tipo = 'telefone'",
        [w.contato],
      );
      await identificador(w.contato, CEL_ANTIGO, c.cx, "now()");
      t.igual(
        await ler(r),
        { pode_receber: true, motivo: null, destino: CEL_ANTIGO },
        "a 3a leitura",
      );
    });
  },
);

describe.skipIf(!temTelefonia(base))(
  "banco: o modo teste no texto depois e no envio da rodada presa (AA1)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    /** O modo teste ligado ou desligado, sem mexer na lista (superusuário). */
    const modo = (ligado: boolean) =>
      t.sql(
        `update public.configuracao
            set modo_teste = $1, modo_teste_desde = case when $1 then now() end where id = 1`,
        [ligado],
      );

    /**
     * B (CEL2) na mesma ficha de A (CEL), sem conexão (superusuário): a prova da janela da Meta
     * segue pelo único identificador de A nesta conexão (Y3).
     */
    const fichaComB = (contato: string) =>
      t.sql(
        `insert into public.contato_identificadores (contato_id, tipo, valor)
         values ($1, 'telefone', $2)`,
        [contato, CEL2],
      );

    /** O lead de A (com B na ficha) já respondido. */
    async function lead(c: Cenario) {
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      await fichaComB(w.contato);
      return w;
    }

    const podeReceber = async (rodada: string) => (await destino(t, rodada)).pode_receber;

    it("fora_do_teste: o modo ligado entre o início e a decisão, com o número que ligou fora da lista (B da mesma ficha, ou a ficha, na lista não vale), grava false e não arma; o não segue gravada; A na lista arma", async () => {
      const c = await cenario(t);
      const w = await lead(c);
      const a = await ligou(t, c, CEL);
      await modoTeste(t, [{ numero: CEL2 }]);
      t.igual(await depois(t, a.ligacao, true, c.cx), "fora_do_teste");
      const l = await ligacao(t, a.ligacao);
      t.igual([l.texto_depois, l.texto_conexao_id, l.texto_numero], [false, null, null]);
      t.igual((await bolha(t, a.ligacao)).rodada_status, "suprimida", "a bolha no histórico");
      t.igual((await conversa(t, w.conversa)).responder_apos, null, "não arma");
      t.igual(await depois(t, a.ligacao, true, c.cx), "ja_decidida");
      // a ficha na lista (pelo contato) tambem nao libera o numero que ligou
      await t.sql("insert into public.numeros_teste (contato_id) values ($1)", [w.contato]);
      await modo(false);
      const f = await ligou(t, c, CEL);
      await modo(true);
      t.igual(await depois(t, f.ligacao, true, c.cx), "fora_do_teste", "a ficha na lista");
      const n = await entrada(t, c, CEL);
      t.igual([n.permitida, n.motivo], [false, "fora_do_teste"], "a entrada de A fora da lista");
      await modo(false);
      const g = await ligou(t, c, CEL);
      await modo(true);
      t.igual(await depois(t, g.ligacao, false, null), "gravada", "o não");
      // A na lista: a entrada passa e o sim arma
      await t.sql("insert into public.numeros_teste (numero) values ($1)", [CEL]);
      const d = await ligou(t, c, CEL);
      t.igual(await depois(t, d.ligacao, true, c.cx), "armada");
      t.igual((await ligacao(t, d.ligacao)).texto_numero, CEL);
    });

    it("o pós devolve fora_do_teste, grava false e não toca o worker", async () => {
      const c = await cenario(t);
      t.igual(await servidor(t, "select public.motor_endereco($1) as r", [URL_MOTOR]), [
        { r: true },
      ]);
      await t.sql("update public.motor set tocado_em = null");
      const w = await lead(c);
      const e = await entrada(t, c, CEL);
      await modoTeste(t, [{ numero: CEL2 }]);
      const r = await posConcluir(t, c, e.ext, { texto: true, cx: c.cx });
      t.igual(
        [r.ligacao_id, r.conversa_id, r.oposicao, r.decisao],
        [e.ligacao_id, w.conversa, null, "fora_do_teste"],
      );
      const l = await ligacao(t, e.ligacao_id!);
      t.igual([l.status_txt, l.texto_depois], ["concluida", false]);
      t.igual(await contar(t, "select 1 from net.http_request_queue"), 0);
      t.igual((await posConcluir(t, c, e.ext, { texto: true, cx: c.cx })).decisao, "ja_decidida");
    });

    it("o modo ligado entre a decisão e a geração: a rodada (a ficha na lista por B) prende A, e o envio vê pode_receber false", async () => {
      const c = await cenario(t);
      const w = await lead(c);
      const a = await ligou(t, c, CEL);
      t.igual(await depois(t, a.ligacao, true, c.cx), "armada");
      await modoTeste(t, [{ numero: CEL2 }]);
      const r = await pegar(t, w.conversa);
      t.ok(r, "a ficha na lista por B: a rodada sai, como o modo teste de hoje");
      t.igual(await prender(t, r!.id as string, c.cx, CEL), "presa");
      t.igual(await destino(t, r!.id as string), {
        presa: true,
        conexao_id: c.cx,
        numero: CEL,
        pode_receber: false,
        motivo: "fora_do_teste",
        destino: CEL,
      });
    });

    it("o modo ligado entre a geração e o envio, A tirado da lista com B ainda nela e a nova tentativa: o envio confere a cada chamada; o contatos.telefone digitado na lista (Y10) vale, como na saída", async () => {
      const c = await cenario(t);
      const w = await lead(c);
      const a = await ligou(t, c, CEL);
      t.igual(await depois(t, a.ligacao, true, c.cx), "armada");
      const r1 = (await pegar(t, w.conversa))!.id as string;
      t.igual(await prender(t, r1, c.cx, CEL), "presa");
      t.igual(await podeReceber(r1), true, "o modo desligado");
      await modoTeste(t, [{ numero: CEL2 }]);
      t.igual(await podeReceber(r1), false, "o modo ligado depois da geração");
      await t.sql("insert into public.numeros_teste (numero) values ($1)", [CEL]);
      t.igual(await podeReceber(r1), true, "A na lista");
      await t.sql("delete from public.numeros_teste where numero = $1", [CEL]);
      t.igual(await podeReceber(r1), false, "A tirado, B ainda na lista");
      // o servidor falha a rodada (fora_do_teste); a nova tentativa prende de novo e confere de novo
      await falhar(t, r1);
      await armar(t, w.conversa);
      const r2 = (await pegar(t, w.conversa))!;
      t.igual(r2.tentativa, 2);
      t.igual(await prender(t, r2.id as string, c.cx, CEL), "presa");
      t.igual(await podeReceber(r2.id as string), false, "a nova tentativa");
      // Y10: o telefone digitado da ficha (sem o 55, nao e copia de um identificador), com os
      // digitos dele na lista, como o Incluir no teste grava
      await t.sql("update public.contatos set telefone = '48988446890' where id = $1", [w.contato]);
      await t.sql("insert into public.numeros_teste (numero) values ('48988446890')");
      t.igual(await podeReceber(r2.id as string), true, "o digitado na lista");
      await t.sql("delete from public.numeros_teste where numero = '48988446890'");
      t.igual(await podeReceber(r2.id as string), false);
      await modo(false);
      t.igual(await podeReceber(r2.id as string), true, "o modo desligado de novo");
      t.igual(await podeReceber(r1), true, "a que falhou também");
    });
  },
);

describe.skipIf(!temTelefonia(base))(
  "banco: a bolha do telefone como fala do lead (S9, P1-6)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    const fala = async (rodada: string) =>
      (await t.sql("select public.rodada_tem_fala_do_lead($1) as f", [rodada]))[0].f as boolean;

    /** Os retornos ligados (o relógio na versão 1; no banco real, a preparar_copia o grava). */
    const ligarRetornos = () => t.sql("update public.motor set relogio_versao = 1");

    /** A pegar_rodadas_com_retornos (como o worker), as rodadas da conversa dada. */
    const pegarComRetornos = async (conv: string, puras = 0) =>
      (
        await servidor(t, "select * from public.pegar_rodadas_com_retornos(10, $1)", [puras])
      ).filter((r: Linha) => r.conversa_id === conv);

    /** Um retorno combinado pendente que venceu há 1 min (superusuário), marcado há 1 dia. */
    const retornoVencido = async (conv: string) =>
      (
        await t.sql(
          `insert into public.retornos (conversa_id, tipo, vence_em, expira_em, marcado_em, motivo)
           values ($1, 'retorno', now() - interval '1 minute', now() + interval '1 hour',
                   now() - interval '1 day', 'Retomar a proposta') returning id`,
          [conv],
        )
      )[0].id as string;

    const estadoRetorno = async (id: string) =>
      (
        await t.sql("select status::text as s, rodada_id from public.retornos where id = $1", [id])
      )[0];

    const prontos = async () =>
      (await t.sql("select retorno_id from public.retornos_prontos()")).map(
        (r: Linha) => r.retorno_id as string,
      );

    /**
     * O lead escreve, a Nina pergunta (o responder com espera_resposta 'sim' arma o lembrete) e a
     * pergunta saiu há mais que as horas do lembrete; o lembrete venceu há 1 min (superusuário).
     */
    async function perguntou(c: Cenario, numero: string) {
      const w = await leadEscreve(t, c.cx, numero);
      await armar(t, w.conversa);
      const r = await pegar(t, w.conversa);
      await servidor(t, "select public.concluir_rodada($1, $2::jsonb, $3::jsonb, 1)", [
        r!.id,
        JSON.stringify([{ texto: "Quer que eu mande a proposta?" }]),
        JSON.stringify([
          {
            passo: 1,
            ferramenta: "responder",
            entrada: { mensagens: ["Quer que eu mande a proposta?"], espera_resposta: "sim" },
            resultado: { ok: true },
          },
        ]),
      ]);
      const [lb] = await t.sql(
        "select id from public.retornos where conversa_id = $1 and tipo = 'lembrete' and status = 'pendente'",
        [w.conversa],
      );
      t.ok(lb, "o lembrete armado pela pergunta");
      await t.sql(
        `update public.mensagens set status = 'enviada', momento = now() - interval '3 hours 2 minutes'
          where rodada_id = $1 and direcao = 'saida'`,
        [r!.id],
      );
      await t.sql(
        `update public.retornos set vence_em = now() - interval '1 minute', expira_em = now() + interval '1 hour'
          where id = $1`,
        [lb.id],
      );
      return { conversa: w.conversa, lembrete: lb.id as string };
    }

    it("a fala na rodada original e na autorizada: a 'suprimida' sem decisão ou recusada não tem; a que leu a bolha autorizada tem; a do WhatsApp, como hoje", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const a = await ligou(t, c, CEL);
      const ra = (await bolha(t, a.ligacao)).rodada_id as string;
      t.igual(await fala(ra), false, "sem decisão");
      t.igual(await depois(t, a.ligacao, false, null), "gravada");
      t.igual(await fala(ra), false, "recusada");
      const b = await ligou(t, c, CEL);
      const rb = (await bolha(t, b.ligacao)).rodada_id as string;
      t.igual(await fala(rb), false, "a original, antes da decisão");
      t.igual(await depois(t, b.ligacao, true, c.cx), "armada");
      t.igual(await fala(rb), false, "a original, sem a bolha");
      const r = await pegar(t, w.conversa);
      t.igual((await bolha(t, b.ligacao)).rodada_id, r!.id, "a rodada seguinte leu a bolha");
      t.igual(await fala(r!.id as string), true, "a autorizada");
      // a recusada que estivesse numa rodada comum (só por superusuário) também não seria fala
      await t.sql("update public.mensagens set rodada_id = $1 where id = $2", [
        r!.id,
        (await bolha(t, a.ligacao)).id,
      ]);
      await t.sql("update public.mensagens set rodada_id = null where id = $1", [
        (await bolha(t, b.ligacao)).id,
      ]);
      t.igual(await fala(r!.id as string), false, "a recusada numa rodada comum");
      // a do WhatsApp, concluída: fala do lead, como hoje
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await responderTudo(t, o.conversa);
      const [wa] = await servidor(
        t,
        "select * from public.ligacao_iniciar($1, $2::jsonb, 'Outro', 'conv_fala_wa', $3, 'entrada', now(), false)",
        [c.cx, JSON.stringify([{ tipo: "telefone", valor: OUTRO }]), c.agente],
      );
      t.igual(wa.permitida, true, `a do WhatsApp: ${wa.motivo}`);
      await encerrar(t, "conv_fala_wa", "concluida", 90);
      await armar(t, o.conversa);
      const ro = await pegar(t, o.conversa);
      t.igual(
        await contar(
          t,
          "select 1 from public.mensagens where rodada_id = $1 and tipo = 'ligacao'",
          [ro!.id],
        ),
        1,
      );
      t.igual(await fala(ro!.id as string), true, "a do WhatsApp");
    });

    it("o retorno pendente: a rodada só com a bolha não autorizada não leva o retorno junto; a da bolha autorizada leva", async () => {
      const c = await cenario(t);
      await ligarRetornos();
      // a recusada, solta à força (superusuário: nenhum caminho do app a solta) e a conversa armada
      const w = await leadEscreve(t, c.cx, CEL);
      await responderTudo(t, w.conversa);
      const rw = await retornoVencido(w.conversa);
      const a = await ligou(t, c, CEL);
      t.igual(await depois(t, a.ligacao, false, null), "gravada");
      await t.sql("update public.mensagens set rodada_id = null where id = $1", [
        (await bolha(t, a.ligacao)).id,
      ]);
      await armar(t, w.conversa);
      const [ra] = await pegarComRetornos(w.conversa);
      t.ok(ra, "a rodada da faixa 0");
      t.igual((await bolha(t, a.ligacao)).rodada_id, ra.id, "ela leu só a bolha");
      t.igual(await fala(ra.id as string), false);
      t.igual(ra.retorno_id, null, "não leva o retorno junto");
      t.igual(await estadoRetorno(rw), { s: "pendente", rodada_id: null });
      // a autorizada
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await responderTudo(t, o.conversa);
      const ro = await retornoVencido(o.conversa);
      const b = await ligou(t, c, OUTRO);
      t.igual(await depois(t, b.ligacao, true, c.cx), "armada");
      const [rb] = await pegarComRetornos(o.conversa);
      t.ok(rb, "a rodada da faixa 0");
      t.igual((await bolha(t, b.ligacao)).rodada_id, rb.id);
      t.igual(rb.retorno_id, ro, "leva o retorno junto");
      t.igual(await estadoRetorno(ro), { s: "em_rodada", rodada_id: rb.id });
    });

    it("o lembrete depois da pergunta: a ligação não autorizada não acaba o silêncio (o lembrete sai pela faixa 2, sem a bolha)", async () => {
      const c = await cenario(t);
      await ligarRetornos();
      const p = await perguntou(c, CEL);
      t.ok((await prontos()).includes(p.lembrete), "pronto antes da ligação");
      const a = await ligou(t, c, CEL);
      t.igual(await depois(t, a.ligacao, false, null), "gravada");
      t.ok((await prontos()).includes(p.lembrete), "pronto depois da ligação recusada");
      const rs = await pegarComRetornos(p.conversa, 10);
      t.igual(rs.length, 1);
      t.igual(rs[0].retorno_id, p.lembrete, "a faixa 2 leva o lembrete");
      t.igual(
        await contar(
          t,
          "select 1 from public.mensagens where rodada_id = $1 and tipo = 'ligacao'",
          [rs[0].id],
        ),
        0,
        "sem a bolha",
      );
    });

    it("o lembrete depois da pergunta: a ligação autorizada acaba o silêncio (a rodada da bolha sai sem o lembrete, e a resposta o apaga)", async () => {
      const c = await cenario(t);
      await ligarRetornos();
      const p = await perguntou(c, CEL);
      const b = await ligou(t, c, CEL);
      t.igual(await depois(t, b.ligacao, true, c.cx), "armada");
      t.ok(!(await prontos()).includes(p.lembrete), "a conversa armada pela bolha: não sai");
      const [r] = await pegarComRetornos(p.conversa, 10);
      t.ok(r, "a rodada da bolha");
      t.igual(r.retorno_id, null, "sem o lembrete");
      t.igual((await bolha(t, b.ligacao)).rodada_id, r.id);
      await concluir(t, r.id as string, ["Vi que você ligou! Te mando a proposta por aqui."]);
      t.igual(
        await contar(t, "select 1 from public.retornos where id = $1", [p.lembrete]),
        0,
        "a fala do lead apaga o lembrete",
      );
    });
  },
);
