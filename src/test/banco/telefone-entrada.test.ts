// @vitest-environment node
// A ligação que chega pela linha de telefone (spec, seções 4 e 7): a
// telefone_iniciar_entrada (vinculável e genérica, só o início, a idempotência, a ficha pela forma
// canônica do Brasil, o número de fora do Brasil (Y2), o modo teste, os limites e a ordem das travas
// da vinculável (Y7)), a bolha que nasce consumida e o que os gatilhos recriados fazem com ela. Pula
// sem os 4 envios da telefonia.
import { describe, it } from "vitest";

import { montarBase, TEMPO_TESTE, usarBanco } from "./montar";
import {
  cenario,
  contar,
  conversa,
  entrada,
  fichaPreexistente,
  leadEscreve,
  ligacao,
  modoTeste,
  temTelefonia,
} from "./telefone-comum";

const base = await montarBase();

const CEL = "5548988446890";
const CEL_ANTIGO = "554888446890"; // o mesmo celular, sem o 9 (a mesma forma canônica)
const FIXO = "554833334444"; // um fixo
const CEL_DO_FIXO = "5548933334444"; // um celular com a mesma numero_chave do fixo (outra pessoa)
// o alemão +49 911 123456: o WhatsApp guarda os dígitos sem o "+", que a conversão da borda leria
// como um celular do Brasil de DDD 49 (5549911123456)
const ALEMAO_WA = "49911123456";
const ALEMAO_E164 = "+49911123456";
const ALEMAO_COMO_BR = "5549911123456";

describe.skipIf(!temTelefonia(base))(
  "banco: telefone_iniciar_entrada",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    it("vinculável, número novo: a ficha com o número, a conversa sem conexão, a bolha e a ligação de telefone", async () => {
      const c = await cenario(t);
      const e = await entrada(t, c, CEL, { chamada: "CA0001" });
      t.igual([e.permitida, e.motivo], [true, null]);
      const l = await ligacao(t, e.ligacao_id!);
      t.igual(
        [l.canal_txt, l.direcao, l.status_txt, l.linha_id, l.numero_externo, l.conexao_id],
        ["telefone", "entrada", "em_andamento", c.linha, CEL, null],
      );
      t.igual(
        [l.id_externo, l.id_chamada, l.agente_id, l.texto_depois],
        [e.ext, "CA0001", c.agente, null],
      );
      const [m] = await t.sql("select * from public.mensagens where id = $1", [l.mensagem_id]);
      t.igual(
        [m.conexao_id, m.direcao, m.origem, m.tipo, m.status, m.id_externo],
        [null, "entrada", "lead", "ligacao", "recebida", `ligacao:${e.ext}`],
      );
      t.igual(m.texto, "Ligação por telefone em andamento");
      t.igual(m.momento.getTime(), l.iniciada_em.getTime(), "o momento da bolha é o da ligação");
      const [{ agora }] = await t.sql("select now() as agora");
      t.ok(
        l.iniciada_em.getTime() <= agora.getTime() &&
          l.iniciada_em.getTime() > agora.getTime() - 60_000,
        "o relógio do banco",
      );
      // a bolha nasce consumida, numa rodada 'suprimida' só dela (sem IA, sem passos, terminada)
      const [r] = await t.sql(
        `select r.*, r.status::text as st,
                (select count(*)::int from public.mensagens x where x.rodada_id = r.id) as msgs
           from public.rodadas r where r.id = $1`,
        [m.rodada_id],
      );
      t.igual(
        [
          r.st,
          r.conversa_id,
          r.contexto_versao_id,
          r.provedor,
          r.modelo,
          r.passos,
          r.tentativa,
          r.msgs,
        ],
        ["suprimida", e.conversa_id, null, null, null, 0, 1, 1],
      );
      t.ok(r.terminada_em && r.iniciada_em, "iniciada e terminada");
      const cv = await conversa(t, e.conversa_id!);
      t.igual(
        [cv.conexao_id, cv.nao_lidas, cv.responder_apos, cv.ultima_do_lead_em],
        [null, 1, null, null],
      );
      const [ct] = await t.sql(
        `select ct.primeira_mensagem_em, array_agg(ci.valor) as ids
           from public.contatos ct join public.contato_identificadores ci on ci.contato_id = ct.id
          where ct.id = $1 group by ct.id`,
        [cv.contato_id],
      );
      t.igual(ct.ids, [CEL]);
      t.igual(ct.primeira_mensagem_em.getTime(), l.iniciada_em.getTime());
    });

    it("vinculável, lead que já escreveu: a mesma conversa, sem trocar a conexão, sem abrir a janela e sem armar a Nina", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await t.sql(
        "update public.conversas set responder_apos = null, nao_lidas = 0 where id = $1",
        [w.conversa],
      );
      const antes = await conversa(t, w.conversa);
      const e = await entrada(t, c, CEL);
      t.igual([e.permitida, e.conversa_id], [true, w.conversa]);
      const cv = await conversa(t, w.conversa);
      t.igual([cv.conexao_id, cv.responder_apos, cv.nao_lidas], [c.cx, null, 1]);
      t.igual(
        cv.ultima_do_lead_em.getTime(),
        antes.ultima_do_lead_em.getTime(),
        "a janela não mexe",
      );
      t.igual(await contar(t, "select 1 from public.contatos"), 1, "nenhum contato novo");
    });

    it("vinculável, a variante antiga do celular: a mesma forma canônica acha a ficha, sem ganhar a variante como identificador", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL_ANTIGO);
      const e = await entrada(t, c, CEL);
      t.igual(e.conversa_id, w.conversa);
      t.igual(
        (
          await t.sql("select valor from public.contato_identificadores where contato_id = $1", [
            w.contato,
          ])
        ).map((r) => r.valor),
        [CEL_ANTIGO],
      );
      t.igual(
        (await ligacao(t, e.ligacao_id!)).numero_externo,
        CEL,
        "a ligação guarda o número de quem ligou",
      );
    });

    it("vinculável: o identificador exato vence a chave tolerante", async () => {
      const c = await cenario(t);
      const a = await leadEscreve(t, c.cx, CEL);
      // as duas fichas da mesma pessoa, gravadas direto: com o envio da ficha do WhatsApp sem o 9,
      // a fala do CEL_ANTIGO iria para a ficha do CEL
      const b = await fichaPreexistente(t, c.cx, CEL_ANTIGO, { nome: "Outra" });
      t.ok(a.contato !== b.contato, "duas fichas");
      t.igual((await entrada(t, c, CEL)).conversa_id, a.conversa);
      // o número chega canônico (Y2): o de 12 dígitos não chega, e a ficha dele só é achada quando
      // é a única com a forma canônica
      t.igual((await entrada(t, c, CEL_ANTIGO)).motivo, "argumento_invalido");
    });

    it("fixo e celular da mesma numero_chave coexistentes: cada número na sua ficha", async () => {
      const c = await cenario(t);
      const fixo = await leadEscreve(t, c.cx, FIXO, { nome: "Fixo" });
      const cel = await leadEscreve(t, c.cx, CEL_DO_FIXO, { nome: "Celular" });
      const [{ k1, k2 }] = await t.sql(
        "select public.numero_chave($1) as k1, public.numero_chave($2) as k2",
        [FIXO, CEL_DO_FIXO],
      );
      t.igual(k1, k2, "a chave tolerante iguala os dois");
      t.igual((await entrada(t, c, FIXO)).conversa_id, fixo.conversa);
      t.igual((await entrada(t, c, CEL_DO_FIXO)).conversa_id, cel.conversa);
      t.igual(await contar(t, "select 1 from public.contatos"), 2, "nenhum contato novo");
    });

    it("só a ficha da mesma chave e de outra forma canônica existe: um contato novo com o número exato, nunca junta", async () => {
      const c = await cenario(t);
      const fixo = await leadEscreve(t, c.cx, FIXO);
      const e = await entrada(t, c, CEL_DO_FIXO, { nome: "Carla" });
      t.ok(e.conversa_id !== fixo.conversa, "não é a conversa do fixo");
      const cv = await conversa(t, e.conversa_id!);
      t.ok(cv.contato_id !== fixo.contato, "outro contato");
      const ids = await t.sql(
        "select contato_id, valor from public.contato_identificadores order by valor",
      );
      t.igual(
        ids.map((r) => [r.contato_id, r.valor]),
        [
          [fixo.contato, FIXO],
          [cv.contato_id, CEL_DO_FIXO],
        ],
      );
    });

    it("só a ficha do celular existe, e o fixo da mesma chave liga: um contato novo com o fixo", async () => {
      const c = await cenario(t);
      const cel = await leadEscreve(t, c.cx, CEL_DO_FIXO);
      const r = await entrada(t, c, FIXO);
      const cv = await conversa(t, r.conversa_id!);
      t.ok(cv.contato_id !== cel.contato, "não é a ficha do celular");
      t.igual(
        (
          await t.sql("select valor from public.contato_identificadores where contato_id = $1", [
            cv.contato_id,
          ])
        ).map((x) => x.valor),
        [FIXO],
      );
      t.igual((await ligacao(t, r.ligacao_id!)).numero_externo, FIXO);
    });

    it("genérica: um contato novo e isolado, sem identificador e sem o número, mesmo com a ficha do número existindo", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const e = await entrada(t, c, CEL, { vinculavel: false });
      t.igual(e.permitida, true);
      t.ok(e.conversa_id !== w.conversa, "não é a conversa da ficha");
      const cv = await conversa(t, e.conversa_id!);
      const [ct] = await t.sql("select nome, telefone from public.contatos where id = $1", [
        cv.contato_id,
      ]);
      t.igual([ct.nome, ct.telefone], ["Número não confirmado", null]);
      t.igual(
        await contar(t, "select 1 from public.contato_identificadores where contato_id = $1", [
          cv.contato_id,
        ]),
        0,
      );
      t.igual((await ligacao(t, e.ligacao_id!)).numero_externo, null);
      // oculto: "Número oculto" na genérica; a vinculável sem número recusa (Y2), sem gravar
      const o = await entrada(t, c, null, { vinculavel: false });
      const [n] = await t.sql(
        "select ct.nome from public.conversas cv join public.contatos ct on ct.id = cv.contato_id where cv.id = $1",
        [o.conversa_id],
      );
      t.igual(n.nome, "Número oculto");
      t.igual((await ligacao(t, o.ligacao_id!)).numero_externo, null);
      const v = await entrada(t, c, null, { vinculavel: true });
      t.igual([v.permitida, v.motivo, v.ligacao_id], [false, "argumento_invalido", null]);
      t.igual(
        await contar(t, "select 1 from public.conversas"),
        3,
        "cada ligação genérica, uma conversa",
      );
    });

    it("a mesma ligação de novo (o início repetido, a genérica) devolve a que existe", async () => {
      const c = await cenario(t);
      const e1 = await entrada(t, c, CEL);
      const e2 = await entrada(t, c, CEL, { ext: e1.ext });
      t.igual([e2.ligacao_id, e2.conversa_id, e2.permitida], [e1.ligacao_id, e1.conversa_id, true]);
      const g1 = await entrada(t, c, null, { vinculavel: false });
      const g2 = await entrada(t, c, null, { vinculavel: false, ext: g1.ext });
      t.igual([g2.ligacao_id, g2.conversa_id], [g1.ligacao_id, g1.conversa_id]);
      t.igual(await contar(t, "select 1 from public.ligacoes"), 2);
      t.igual(await contar(t, "select 1 from public.mensagens where tipo = 'ligacao'"), 2);
      t.igual(await contar(t, "select 1 from public.rodadas"), 2, "uma rodada suprimida por bolha");
      t.igual(await contar(t, "select 1 from public.contatos"), 2);
    });

    it("ligacao_de_outro_canal: o id já é de uma ligação do WhatsApp, ou de outra linha", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await t.sql(
        `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em)
         values ($1, $2, 'entrada', 'conv_whatsapp_1', now())`,
        [w.conversa, c.cx],
      );
      const e = await entrada(t, c, CEL, { ext: "conv_whatsapp_1" });
      t.igual([e.permitida, e.motivo, e.ligacao_id], [false, "ligacao_de_outro_canal", null]);
      // a linha apagada e criada de novo: a ligação antiga fica sem linha e não é desta
      const tel = await entrada(t, c, CEL);
      await t.sql("delete from public.linhas_telefone");
      const [{ id: nova }] = await t.sql(
        `insert into public.linhas_telefone (provedor, numero, id_externo, situacao, nome_empresa, parametros)
         values ('sip', '554830000001', 'phnum_teste2', 'ativa', 'Empresa Teste', '{"versao": 1}'::jsonb)
         returning id`,
      );
      const r = await entrada(t, c, CEL, { ext: tel.ext, linha: nova });
      t.igual([r.permitida, r.motivo], [false, "ligacao_de_outro_canal"]);
      t.igual(await contar(t, "select 1 from public.ligacoes"), 2, "nada gravado");
    });

    it("sem_linha: a linha não existe ou, no início, não está ativa; nada é gravado", async () => {
      const c = await cenario(t);
      const r = await entrada(t, c, CEL, { linha: "00000000-0000-4000-8000-000000000000" });
      t.igual([r.permitida, r.motivo], [false, "sem_linha"]);
      for (const situacao of ["ativando", "desativando", "com_pendencias"]) {
        await t.sql("update public.linhas_telefone set situacao = $1", [situacao]);
        const s = await entrada(t, c, CEL);
        t.igual([s.permitida, s.motivo], [false, "sem_linha"], situacao);
      }
      t.igual(await contar(t, "select 1 from public.mensagens"), 0);
      t.igual(await contar(t, "select 1 from public.contatos"), 0);
      t.igual(await contar(t, "select 1 from public.rodadas"), 0);
    });

    it("ligacao_invalida: sem id, sem linha, sem a classe, id da chamada longo", async () => {
      const c = await cenario(t);
      const chamar = (args: unknown[]) =>
        t.como("service_role", null, (q) =>
          q("select * from public.telefone_iniciar_entrada($1, $2, 'X', $3, null, $4, $5)", args),
        );
      const ok: unknown[] = [c.linha, CEL, "conv_ok", null, true];
      await chamar(ok);
      const ruins: [number, unknown][] = [
        [2, null],
        [2, "  "],
        [0, null],
        [4, null],
        [3, "x".repeat(201)],
      ];
      for (const [i, v] of ruins) {
        const args = [...ok];
        args[i] = v;
        if (i !== 2) args[2] = `conv_ruim_${i}`;
        await t.erro(chamar(args), "ligacao_invalida");
      }
      t.igual(await contar(t, "select 1 from public.ligacoes"), 1);
    });

    it("argumento_invalido (Y2): o número chega pronto e não é convertido; a vinculável só com o canônico do Brasil, a genérica também com o de fora com o '+'; nada gravado", async () => {
      const c = await cenario(t);
      const antes = await t.sql("select count(*)::int as n from public.contatos");
      const ruins: [string | null, boolean][] = [
        [null, true],
        ["", true],
        ["", false],
        [" 5548988446890", true],
        ["+5548988446890", true],
        ["+5548988446890", false],
        ["048988446890", true],
        ["48988446890", true],
        ["48 98844-6890", false],
        ["1234567", false],
        [CEL_ANTIGO, true],
        [CEL_ANTIGO, false],
        ["5548888446890", true],
        ["14155550100", false],
        ["+14155550100", true],
        [ALEMAO_WA, true],
        [ALEMAO_WA, false],
        [ALEMAO_E164, true],
        ["+0911123456", false],
        ["+4991112", false],
      ];
      for (const [numero, vinculavel] of ruins) {
        const r = await entrada(t, c, numero, { vinculavel });
        t.igual(
          [r.permitida, r.motivo, r.ligacao_id, r.conversa_id],
          [false, "argumento_invalido", null, null],
          `${JSON.stringify(numero)} ${vinculavel}`,
        );
      }
      t.igual(await t.sql("select count(*)::int as n from public.contatos"), antes);
      t.igual(await contar(t, "select 1 from public.ligacoes"), 0);
      t.igual(await contar(t, "select 1 from public.mensagens"), 0);
      t.igual(await contar(t, "select 1 from public.rodadas"), 0);
    });

    it("de fora do Brasil (Y2): o alemão +49 911 123456 entra só como genérica, com o número em E.164 para mostrar, e nunca vira 5549911123456 nem acha a ficha do WhatsApp dele", async () => {
      const c = await cenario(t);
      // o lead alemão escreveu pelo WhatsApp: o identificador são os dígitos, sem o "+"
      const de = await leadEscreve(t, c.cx, ALEMAO_WA, { nome: "Hans" });
      // a armadilha: a conversão da borda lê os dígitos dele como um celular do Brasil
      const [{ borda, canonico }] = await t.sql(
        "select public.telefone_numero_discavel($1) as borda, public.telefone_canonico($1) as canonico",
        [ALEMAO_WA],
      );
      t.igual([borda, canonico], [ALEMAO_COMO_BR, null]);
      // a genérica de fora: um contato novo, isolado, com o número de fora só na ligação
      const g = await entrada(t, c, ALEMAO_E164, { vinculavel: false });
      t.igual([g.permitida, g.motivo], [true, null]);
      t.ok(g.conversa_id !== de.conversa, "não é a conversa do WhatsApp dele");
      t.igual((await ligacao(t, g.ligacao_id!)).numero_externo, ALEMAO_E164);
      const [ct] = await t.sql(
        `select ct.id, ct.nome, ct.telefone from public.contatos ct
           join public.conversas cv on cv.contato_id = ct.id where cv.id = $1`,
        [g.conversa_id],
      );
      t.igual([ct.nome, ct.telefone], ["Número não confirmado", null]);
      t.igual(
        await contar(t, "select 1 from public.contato_identificadores where contato_id = $1", [
          ct.id,
        ]),
        0,
      );
      // o celular do Brasil de DDD 49 com os mesmos dígitos é outra pessoa: um contato novo
      const br = await entrada(t, c, ALEMAO_COMO_BR);
      t.igual(br.permitida, true);
      t.ok(br.conversa_id !== de.conversa, "não acha a ficha do alemão");
      t.igual(
        (
          await t.sql("select valor from public.contato_identificadores where contato_id = $1", [
            de.contato,
          ])
        ).map((x) => x.valor),
        [ALEMAO_WA],
        "a ficha do alemão não muda",
      );
      t.igual((await ligacao(t, br.ligacao_id!)).numero_externo, ALEMAO_COMO_BR);
    });

    it("Y7: duas primeiras ligações do mesmo número, ainda sem ficha, com limite por contato 1 e espaço na conta: a primeira entra e cria a ficha, a segunda recusa sem gravar nada", async () => {
      const c = await cenario(t);
      await t.sql("update public.configuracao set ligacoes_por_contato = 1");
      const a = await entrada(t, c, CEL, { nome: "Primeira" });
      t.igual([a.permitida, a.motivo], [true, null]);
      const foto = async () => {
        const f: Record<string, unknown> = {};
        for (const tab of [
          "contatos",
          "contato_identificadores",
          "conversas",
          "rodadas",
          "mensagens",
          "ligacoes",
        ])
          f[tab] = await t.sql(`select * from public.${tab} order by id`);
        return f;
      };
      const antes = await foto();
      const b = await entrada(t, c, CEL, { nome: "Segunda" });
      t.ok(b.ext !== a.ext, "outra chamada");
      t.igual([b.permitida, b.motivo, b.ligacao_id], [false, "limite_por_contato", null]);
      t.igual(await foto(), antes, "nada mudou");
      t.igual(await contar(t, "select 1 from public.contatos"), 1);
    });

    it("modo teste: só o número de quem ligou na lista, pela forma canônica do Brasil (nem o contato, nem outro número dele, nem a chave, nem o de fora)", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, "5548977776666");
      await modoTeste(t, [
        { numero: CEL_ANTIGO },
        { contato: w.contato },
        { numero: "554833334444" },
        { numero: "14155550100" },
        { numero: ALEMAO_WA },
      ]);
      const pode = async (numero: string | null, vinculavel = true) =>
        (await entrada(t, c, numero, { vinculavel })).motivo;
      t.igual(
        await pode(CEL),
        null,
        "o celular antigo da lista é o mesmo número na forma canônica",
      );
      t.igual(await pode(CEL, false), null, "a genérica também confere o número de quem ligou");
      t.igual(await pode("+14155550100", false), "fora_do_teste", "o de fora não passa (Y2)");
      t.igual(await pode(ALEMAO_E164, false), "fora_do_teste");
      t.igual(
        await pode(ALEMAO_COMO_BR),
        "fora_do_teste",
        "o alemão da lista não vira o 5549911123456",
      );
      t.igual(await pode("5548911112222"), "fora_do_teste");
      t.igual(await pode(null, false), "fora_do_teste", "o oculto não passa");
      // o contato está na lista, mas por este número não
      await t.sql(
        "insert into public.contato_identificadores (contato_id, tipo, valor) values ($1, 'telefone', '5548922223333')",
        [w.contato],
      );
      t.igual(await pode("5548922223333"), "fora_do_teste");
      // o fixo na lista não libera o celular da mesma chave
      t.igual(await pode("5548933334444"), "fora_do_teste");
      t.igual(await contar(t, "select 1 from public.ligacoes"), 2);
    });

    it("os limites: por contato (só a vinculável de quem já é contato), simultâneas e por dia (só no início), os dois canais juntos", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await t.sql(
        "update public.configuracao set ligacoes_por_contato = 2, ligacoes_simultaneas = 2, ligacoes_por_dia = 4",
      );
      const wa = (
        conv: string,
        ext: string,
        status: string,
        iniciada = "now() - interval '1 minute'",
      ) =>
        t.sql(
          `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em, status)
           values ($1, $2, 'saida', $3, ${iniciada}, $4::public.ligacao_status)`,
          [conv, c.cx, ext, status],
        );
      await wa(w.conversa, "conv_wa_1", "concluida");
      await wa(w.conversa, "conv_wa_2", "nao_completada");
      await wa(w.conversa, "conv_wa_3", "concluida", "now() - interval '25 hours'");
      t.igual(
        (await entrada(t, c, CEL)).motivo,
        null,
        "1 das 2 (a não completada e a de ontem não contam)",
      );
      t.igual((await entrada(t, c, CEL)).motivo, "limite_por_contato");
      t.igual(
        (await entrada(t, c, CEL, { vinculavel: false })).motivo,
        null,
        "a genérica é um contato novo",
      );
      // simultâneas: as duas em andamento (a do telefone e a da genérica)
      t.igual((await entrada(t, c, "5548911112222")).motivo, "limite_simultaneas");
      await t.sql("update public.configuracao set ligacoes_simultaneas = 10");
      // por dia: a concluída do WhatsApp e as 2 do telefone contam (a não completada e a de ontem não)
      t.igual((await entrada(t, c, "5548911112222")).motivo, null);
      t.igual((await entrada(t, c, "5548911113333")).motivo, "limite_por_dia");
    });

    it("recusa no início não grava nada: vinculável e genérica com número novo, no limite, e o início repetido (W2)", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await t.sql(
        `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em)
         values ($1, $2, 'entrada', 'conv_wa_ocupa', now() - interval '1 minute')`,
        [w.conversa, c.cx],
      );
      const foto = async () => {
        const f: Record<string, unknown> = {};
        for (const tab of [
          "contatos",
          "contato_identificadores",
          "conversas",
          "rodadas",
          "mensagens",
          "ligacoes",
        ])
          f[tab] = await t.sql(`select * from public.${tab} order by id`);
        return f;
      };
      const tentar = async (limite: string) => {
        const antes = await foto();
        for (const [numero, vinculavel] of [
          ["5548977776666", true],
          ["5548977775555", false],
          [null, false],
        ] as const) {
          const ext = `conv_recusa_${limite}_${String(numero)}_${vinculavel}`;
          for (let vez = 1; vez <= 2; vez++) {
            const r = await entrada(t, c, numero, { vinculavel, ext });
            t.igual(
              [r.permitida, r.motivo, r.ligacao_id, r.conversa_id],
              [false, limite, null, null],
              `${String(numero)} ${vinculavel} (${vez}ª)`,
            );
          }
        }
        t.igual(await foto(), antes, `nada mudou (${limite})`);
      };
      await t.sql("update public.configuracao set ligacoes_simultaneas = 1");
      await tentar("limite_simultaneas");
      await t.sql("update public.configuracao set ligacoes_simultaneas = 10, ligacoes_por_dia = 1");
      await tentar("limite_por_dia");
      // o contato que já existe: o limite dele, sem tocar na ficha nem nos identificadores
      await t.sql(
        "update public.configuracao set ligacoes_por_dia = 100, ligacoes_por_contato = 1",
      );
      const antes = await foto();
      const r = await entrada(t, c, CEL, { nome: "Outro Nome" });
      t.igual([r.permitida, r.motivo], [false, "limite_por_contato"]);
      t.igual(await foto(), antes, "nada mudou (limite_por_contato)");
    });

    it('a bolha sem conexão: soma as não lidas, põe a conversa humana sem dono em "Precisam de você" e não arma a Nina', async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await t.sql(
        `update public.conversas set modo = 'humano', responsavel_id = null, aguardando_humano_desde = null,
                nao_lidas = 0, responder_apos = null where id = $1`,
        [w.conversa],
      );
      await entrada(t, c, CEL);
      const h = await conversa(t, w.conversa);
      t.ok(h.aguardando_humano_desde, "em Precisam de você");
      t.igual([h.nao_lidas, h.responder_apos], [1, null]);
      t.igual(h.ultima_mensagem_preview, "Ligação por telefone em andamento");
    });

    it("a ligação no meio do lote do WhatsApp não reinicia o teto de 60 s (a rodada suprimida não conta no corte)", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL, { ha: "55 seconds" });
      // o lote do WhatsApp começou há 55 s e está armado
      const [{ primeira }] = await t.sql(
        `update public.mensagens set criado_em = now() - interval '55 seconds' where id = $1
         returning criado_em as primeira`,
        [w.mensagem],
      );
      await t.sql(
        "update public.conversas set responder_apos = now() + interval '3 seconds' where id = $1",
        [w.conversa],
      );
      const e = await entrada(t, c, CEL);
      t.igual(e.conversa_id, w.conversa);
      await leadEscreve(t, c.cx, CEL, { ha: "0 seconds" });
      const cv = await conversa(t, w.conversa);
      t.igual(
        cv.responder_apos.getTime(),
        primeira.getTime() + 60_000,
        "o teto continua 60 s da 1ª do lote",
      );
    });

    it("só o servidor executa", async () => {
      const [p] = await t.sql(
        `select has_function_privilege('service_role', p.oid, 'execute') as servico,
                has_function_privilege('authenticated', p.oid, 'execute') as membro,
                has_function_privilege('anon', p.oid, 'execute') as anonimo
           from pg_proc p
          where p.oid = 'public.telefone_iniciar_entrada(uuid, text, text, text, uuid, text, boolean)'::regprocedure`,
      );
      t.igual([p.servico, p.membro, p.anonimo], [true, false, false]);
    });
  },
);
