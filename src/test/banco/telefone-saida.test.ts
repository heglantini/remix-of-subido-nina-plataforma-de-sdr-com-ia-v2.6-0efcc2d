// @vitest-environment node
// A ligação de saída pela linha de telefone e o que cuida da linha e do agente
// (spec, seções 5 e 7): a reserva (telefone_iniciar_saida, os motivos na ordem e
// as contas de cada limite), a reconferência antes do provedor (telefone_pode_discar), a troca do id
// provisório (telefone_saida_confirmar), o teto fixo de 32 min da ligação por telefone em andamento
// (ligacao_teto_canal e a ligacao_teto recriada no envio 4: o motor, os retornos e a saída pela
// Meta), a desativação da linha, o apagar do agente e o Atender com a linha. Pula sem os 4 envios
// da telefonia.
import { describe, it } from "vitest";

import { montarBase, TEMPO_TESTE, usarBanco, type Banco, type Linha } from "./montar";
import {
  cenario,
  contar,
  conversa,
  encerrar,
  entrada,
  horario,
  leadEscreve,
  ligacao,
  modoTeste,
  REVISAO_INICIAL,
  saida as reservar,
  temTelefonia,
  type Cenario,
} from "./telefone-comum";

const base = await montarBase();

const CEL = "5548988446890";
const CEL_ANTIGO = "554888446890"; // o mesmo celular, sem o 9 (não é a forma canônica)
// o alemão +49 911 123456: o identificador do WhatsApp são os dígitos sem o "+"; a conversão da
// borda os leria como o celular do Brasil 5549911123456 (Y2)
const ALEMAO_WA = "49911123456";
const ALEMAO_COMO_BR = "5549911123456";
const OUTRO = "5548911112222"; // outro lead

/** Como o servidor (service_role). */
const servidor = (t: Banco, texto: string, params: unknown[] = []) =>
  t.como("service_role", null, (q) => q(texto, params));

interface Previa {
  motivo: string | null;
  reavaliar_em: Date | null;
}

/** A prévia da janela do Ligar (telefone_saida_previa, P2-11), como o servidor. */
const previa = async (t: Banco, conv: string, numero: string | null): Promise<Previa> =>
  (
    await servidor(t, "select * from public.telefone_saida_previa($1, $2)", [conv, numero])
  )[0] as unknown as Previa;

/**
 * A reserva (telefone_iniciar_saida), sempre logo depois da prévia com os mesmos argumentos: em
 * todo caso deste arquivo, as duas dão o mesmo motivo (P2-11). A exceção é o agente_indisponivel,
 * que a prévia não confere (ela não recebe o agente).
 */
async function saida(
  t: Banco,
  conv: string,
  agente: string | null,
  numero: string | null,
  objetivo?: string | null,
) {
  const p = await previa(t, conv, numero);
  const r = await reservar(t, conv, agente, numero, objetivo);
  if (r.motivo !== "agente_indisponivel")
    t.igual(p.motivo, r.motivo, `a prévia e a reserva: ${String(numero)}`);
  return r;
}

/** Uma ligação pelo WhatsApp gravada direto (para os limites e o teto). */
async function ligacaoWa(
  t: Banco,
  c: Cenario,
  conv: string,
  op: { status?: string; ha?: string; agente?: string | null } = {},
): Promise<string> {
  const [{ id }] = await t.sql(
    `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, iniciada_em, status, agente_id)
     values ($1, $2, 'saida', 'conv_wa_' || gen_random_uuid(), now() - $3::interval,
             $4::public.ligacao_status, $5)
     returning id`,
    [conv, c.cx, op.ha ?? "1 minute", op.status ?? "em_andamento", op.agente ?? null],
  );
  return id as string;
}

/** Uma saída por telefone gravada direto (para o teto do canal e as tentativas). */
async function saidaTel(
  t: Banco,
  c: Cenario,
  conv: string,
  numero: string,
  op: { status?: string; ha?: string } = {},
): Promise<string> {
  const [{ id }] = await t.sql(
    `insert into public.ligacoes (conversa_id, direcao, id_externo, iniciada_em, status, canal, linha_id,
                                  numero_externo, agente_id)
     values ($1, 'saida', 'conv_tel_' || gen_random_uuid(), now() - $2::interval,
             $3::public.ligacao_status, 'telefone', $4, $5, $6)
     returning id`,
    [conv, op.ha ?? "1 minute", op.status ?? "nao_completada", c.linha, numero, c.agente],
  );
  return id as string;
}

/** Uma conversa cujo lead só respondeu ao pedido de permissão para ligar (um evento, não fala). */
async function soPermissao(t: Banco, c: Cenario, numero: string): Promise<string> {
  const [{ id: contato }] = await t.sql(
    "insert into public.contatos (nome, telefone) values ('Lia', $1) returning id",
    [numero],
  );
  await t.sql(
    "insert into public.contato_identificadores (contato_id, tipo, valor) values ($1, 'telefone', $2)",
    [contato, numero],
  );
  const [{ id: conv }] = await t.sql(
    "insert into public.conversas (contato_id, conexao_id) values ($1, $2) returning id",
    [contato, c.cx],
  );
  await t.sql(
    `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, id_externo, momento)
     values ($1, $2, 'entrada', 'lead', 'permissao_ligacao', 'Permitiu ligações por 7 dias', 'recebida', 'wamid.resposta_' || gen_random_uuid()::text, now() - interval '1 minute')`,
    [conv, c.cx],
  );
  return conv as string;
}

/** O teto da ligação (ligacao_teto), em segundos desde o começo. */
async function teto(t: Banco, lig: string): Promise<number> {
  const [r] = await t.sql(
    `select extract(epoch from public.ligacao_teto(l.iniciada_em, l.agente_id) - l.iniciada_em)::int as s
       from public.ligacoes l where l.id = $1`,
    [lig],
  );
  return r.s as number;
}

const podeDiscar = async (t: Banco, lig: string): Promise<string | null> =>
  (await servidor(t, "select public.telefone_pode_discar($1) as m", [lig]))[0].m as string | null;

const confirmar = async (
  t: Banco,
  lig: string,
  linha: string,
  ext: string | null,
  chamada: string | null = null,
): Promise<boolean> =>
  (
    await servidor(t, "select public.telefone_saida_confirmar($1, $2, $3, $4) as ok", [
      lig,
      linha,
      ext,
      chamada,
    ])
  )[0].ok as boolean;

describe.skipIf(!temTelefonia(base))(
  "banco: telefone_iniciar_saida",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    it("a reserva: o id provisório, a ligação de telefone, a bolha consumida e a conversa como estava", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await t.sql(
        "update public.conversas set responder_apos = null, nao_lidas = 0 where id = $1",
        [w.conversa],
      );
      const antes = await conversa(t, w.conversa);
      const r = await saida(t, w.conversa, c.agente, CEL);
      t.igual([r.permitida, r.motivo], [true, null]);
      t.igual(r.id_externo, `saida-${r.ligacao_id}`);
      const l = await ligacao(t, r.ligacao_id!);
      t.igual(
        [l.canal_txt, l.direcao, l.status_txt, l.linha_id, l.numero_externo, l.conexao_id],
        ["telefone", "saida", "em_andamento", c.linha, CEL, null],
      );
      t.igual([l.objetivo, l.agente_id, l.texto_depois], ["Retomar o orçamento", c.agente, null]);
      const [m] = await t.sql(
        `select m.*, r.status::text as rodada from public.mensagens m
           join public.rodadas r on r.id = m.rodada_id where m.id = $1`,
        [l.mensagem_id],
      );
      t.igual(
        [m.conexao_id, m.direcao, m.origem, m.tipo, m.id_externo, m.rodada],
        [null, "entrada", "lead", "ligacao", `ligacao:${r.id_externo}`, "suprimida"],
      );
      const depois = await conversa(t, w.conversa);
      t.igual(
        [depois.nao_lidas, depois.ultima_do_lead_em, depois.responder_apos, depois.modo],
        [antes.nao_lidas, antes.ultima_do_lead_em, null, antes.modo],
        "a ligação feita pela empresa não é fala do lead e não arma a Nina",
      );
    });

    it("os motivos na ordem da função", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const motivo = async (conv = w.conversa, numero: string | null = CEL, agente = c.agente) =>
        (await saida(t, conv, agente, numero)).motivo;
      await t.sql(
        "update public.linhas_telefone set situacao = 'desativando', saida_ligada = false",
      );
      // o número chega canônico (Y2): a função confere e não converte
      for (const n of ["+5548988446890", CEL_ANTIGO, null, "", "48988446890", "+14155550100"])
        t.igual(await motivo(w.conversa, n), "argumento_invalido", String(n));
      t.igual(await motivo(w.conversa, ALEMAO_WA), "argumento_invalido");
      t.igual(await motivo(), "sem_linha");
      await t.sql("update public.linhas_telefone set situacao = 'ativa'");
      t.igual(await motivo(), "saida_desligada");
      await t.sql("update public.linhas_telefone set saida_ligada = true");
      t.igual(await motivo("00000000-0000-4000-8000-000000000000"), "conversa_nao_encontrada");
      const p = await soPermissao(t, c, "5548977776666");
      t.igual(await motivo(p, OUTRO), "sem_contato_anterior");
      t.igual(await motivo(w.conversa, OUTRO), "numero_nao_e_do_contato");
      await t.sql(
        "insert into public.telefone_oposicoes (numero, origem) values ($1, 'equipe'), ($2, 'equipe')",
        [CEL, OUTRO],
      );
      await modoTeste(t, []);
      await horario(t, false);
      t.igual(await motivo(), "nao_ligar");
      await t.sql(
        "update public.telefone_oposicoes set situacao = 'liberada', liberado_em = now() where numero = $1",
        [CEL],
      );
      t.igual(await motivo(), "fora_do_teste");
      await t.sql("insert into public.numeros_teste (contato_id) values ($1)", [w.contato]);
      t.igual(await motivo(), "fora_do_teste", "a conversa na lista, o número discado não");
      await t.sql("insert into public.numeros_teste (numero) values ($1)", [CEL]);
      t.igual(await motivo(), "fora_do_horario");
      await horario(t, "agora");
      const [{ id: semGemeo }] = await t.sql(
        "insert into public.ligacao_agentes (nome, id_externo) values ('Só WhatsApp', 'agent_wa_9') returning id",
      );
      t.igual(await motivo(w.conversa, CEL, semGemeo), "agente_indisponivel", "sem o gêmeo");
      t.igual(
        await motivo(w.conversa, CEL, "00000000-0000-4000-8000-000000000000"),
        "agente_indisponivel",
      );
      const wa = await ligacaoWa(t, c, w.conversa, { agente: c.agente });
      t.igual(await motivo(), "ligacao_em_andamento", "a do WhatsApp também conta");
      await t.sql(
        "update public.ligacoes set status = 'concluida', encerrada_em = now() where id = $1",
        [wa],
      );
      t.igual(await motivo(), null);
      t.igual(
        await contar(t, "select 1 from public.ligacoes where canal = 'telefone'"),
        1,
        "só a última gravou",
      );
    });

    it("o objetivo longo e a conversa nula são erro", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await t.erro(saida(t, w.conversa, c.agente, CEL, "x".repeat(501)), "objetivo_invalido");
      await t.erro(
        servidor(t, "select * from public.telefone_iniciar_saida(null, $1, 'x', $2)", [
          c.agente,
          CEL,
        ]),
        "ligacao_invalida",
      );
      t.igual(
        (await saida(t, w.conversa, c.agente, CEL, "  ")).permitida,
        true,
        "objetivo vazio = nulo",
      );
    });

    it("sem_contato_anterior: a resposta à permissão não é fala; a entrada concluída é, a não completada não", async () => {
      const c = await cenario(t);
      const p = await soPermissao(t, c, CEL);
      t.igual((await saida(t, p, c.agente, CEL)).motivo, "sem_contato_anterior");
      // a ligação de saída anterior (a bolha dela é entrada do lead) também não conta
      await saidaTel(t, c, p, CEL, { status: "concluida", ha: "2 days" });
      await t.sql(
        `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, id_externo, momento)
         values ($1, null, 'entrada', 'lead', 'ligacao', 'Ligação por telefone · 2 min', 'recebida',
                 'ligacao:conv_antiga_' || gen_random_uuid()::text, now() - interval '2 days')`,
        [p],
      );
      t.igual((await saida(t, p, c.agente, CEL)).motivo, "sem_contato_anterior");
      // o lead ligou pela linha e não foi atendido: não conta; atendido: conta
      const e1 = await entrada(t, c, OUTRO);
      await encerrar(t, e1.ext, "nao_completada", null);
      t.igual((await saida(t, e1.conversa_id!, c.agente, OUTRO)).motivo, "sem_contato_anterior");
      const e2 = await entrada(t, c, OUTRO);
      t.igual(e2.conversa_id, e1.conversa_id);
      await encerrar(t, e2.ext);
      t.igual((await saida(t, e1.conversa_id!, c.agente, OUTRO)).motivo, null);
      // e a fala de texto do lead libera a conversa da permissão
      await t.sql(
        `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, id_externo, momento)
         values ($1, $2, 'entrada', 'lead', 'texto', 'Oi', 'recebida', 'wamid.fala_' || gen_random_uuid()::text, now())`,
        [p, c.cx],
      );
      t.igual((await saida(t, p, c.agente, CEL)).motivo, null);
    });

    it("o contato anterior é a lista fechada dos tipos de fala: os 7 contam; a bolha da ligação pelo WhatsApp não", async () => {
      const c = await cenario(t);
      const tipos = ["texto", "imagem", "audio", "video", "documento", "figurinha", "outro"];
      for (const [i, tipo] of tipos.entries()) {
        const numero = `55489700000${String(i).padStart(2, "0")}`;
        const p = await soPermissao(t, c, numero);
        await t.sql(
          `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, id_externo, momento)
           values ($1, $2, 'entrada', 'lead', $3::public.mensagem_tipo, 'Oi', 'recebida',
                   'wamid.fala_' || gen_random_uuid()::text, now() - interval '1 minute')`,
          [p, c.cx, tipo],
        );
        t.igual((await saida(t, p, c.agente, numero)).motivo, null, tipo);
      }
      // a bolha de uma ligação pelo WhatsApp (com conexão), sem a ligação concluída, não é fala
      const p = await soPermissao(t, c, OUTRO);
      await t.sql(
        `insert into public.mensagens (conversa_id, conexao_id, direcao, origem, tipo, texto, status, id_externo, momento)
         values ($1, $2, 'entrada', 'lead', 'ligacao', 'Ligação de voz · 2 min', 'recebida',
                 'ligacao:conv_wa_' || gen_random_uuid()::text, now() - interval '1 minute')`,
        [p, c.cx],
      );
      t.igual((await saida(t, p, c.agente, OUTRO)).motivo, "sem_contato_anterior");
    });

    it("o número do contato: o identificador ou a ficha, pela forma canônica exata (nunca o de fora do Brasil guardado sem o '+')", async () => {
      const c = await cenario(t);
      // o lead escreveu pelo celular antigo (sem o 9): a forma canônica dele é o CEL
      const w = await leadEscreve(t, c.cx, CEL_ANTIGO);
      t.igual((await saida(t, w.conversa, c.agente, CEL)).motivo, null);
      // o alemão do WhatsApp não tem forma canônica: o celular do Brasil com os mesmos dígitos não
      // é dele, nem pelo identificador nem pelo telefone da ficha
      const de = await leadEscreve(t, c.cx, ALEMAO_WA, { nome: "Hans" });
      t.igual(
        (await t.sql("select telefone from public.contatos where id = $1", [de.contato]))[0]
          .telefone,
        ALEMAO_WA,
      );
      t.igual(
        (await saida(t, de.conversa, c.agente, ALEMAO_COMO_BR)).motivo,
        "numero_nao_e_do_contato",
      );
      // a ficha com um fixo da mesma numero_chave de outro celular não libera o celular
      const v = await leadEscreve(t, c.cx, "554833334444", { nome: "Fixo" });
      t.igual(
        (await saida(t, v.conversa, c.agente, "5548933334444")).motivo,
        "numero_nao_e_do_contato",
      );
      t.igual((await saida(t, v.conversa, c.agente, "554833334444")).motivo, null, "o fixo é dele");
      // o alemão na lista do modo teste não libera o celular do Brasil com os mesmos dígitos (Y2)
      const br = await leadEscreve(t, c.cx, ALEMAO_COMO_BR, { nome: "Bia" });
      await modoTeste(t, [{ numero: ALEMAO_WA }, { contato: br.contato }]);
      t.igual((await saida(t, br.conversa, c.agente, ALEMAO_COMO_BR)).motivo, "fora_do_teste");
    });

    it("Y10: o contatos.telefone que não é cópia do gateway passa pela regra do digitado (Brasil por padrão); o copiado do gateway, igual a um identificador da ficha, segue a estrita", async () => {
      // Hoje só a contato_por_ids grava o contatos.telefone (a cópia de um identificador da ficha):
      // a equipe não tem grant na coluna, e o check da base 0000 só aceita dígitos. O digitado é
      // gravado aqui pelo superusuário, só com dígitos, como uma edição futura gravaria
      const c = await cenario(t);
      // o modo teste ligado e a lista vazia: o número que é do contato para em fora_do_teste (o
      // passo seguinte), sem reservar; o que não é para antes, em numero_nao_e_do_contato
      await modoTeste(t, []);
      const w = await leadEscreve(t, c.cx, "5548922223333", { nome: "Duda" });
      const motivo = async (numero: string, conv = w.conversa) =>
        (await saida(t, conv, c.agente, numero)).motivo;
      const digitar = (telefone: string, contato = w.contato) =>
        t.sql("update public.contatos set telefone = $1 where id = $2", [telefone, contato]);
      // sem o 55 (com o 9, com o zero, o antigo sem o 9) e com o 55: é o CEL
      for (const digitado of ["48988446890", "048988446890", "4888446890", CEL_ANTIGO, CEL]) {
        await digitar(digitado);
        t.igual(await motivo(CEL), "fora_do_teste", digitado);
      }
      t.igual(await motivo("5548922223333"), "fora_do_teste", "o identificador continua dele");
      t.igual(await motivo(OUTRO), "numero_nao_e_do_contato");
      // com o + de outro país: a regra do digitado o lê como de fora do Brasil (nulo), mas o check
      // da base não deixa gravar o '+' no contatos.telefone
      const [{ d }] = await t.sql("select public.telefone_numero_discavel($1) as d", [
        "+49 911 123456",
      ]);
      t.igual(d, null);
      await t.erro(digitar("+49 911 123456"), "contatos_telefone_check");
      t.igual(await motivo(ALEMAO_WA), "argumento_invalido");
      // o residual aceito da Y10: o de fora digitado sem o + é lido como do Brasil
      await digitar(ALEMAO_WA);
      t.igual(await motivo(ALEMAO_COMO_BR), "fora_do_teste");
      // o alemão do WhatsApp: a contato_por_ids copia o identificador (sem o +) no
      // contatos.telefone. Igual a um identificador da própria ficha, ele é do gateway e segue a
      // regra estrita (o X2): o celular do Brasil com os mesmos dígitos não é dele
      const de = await leadEscreve(t, c.cx, ALEMAO_WA, { nome: "Hans" });
      t.igual(
        (await t.sql("select telefone from public.contatos where id = $1", [de.contato]))[0]
          .telefone,
        ALEMAO_WA,
      );
      t.igual(await motivo(ALEMAO_COMO_BR, de.conversa), "numero_nao_e_do_contato");
      t.igual(await motivo(ALEMAO_WA, de.conversa), "argumento_invalido");
      // a entrada vinculável do mesmo identificador continua recusada (só o canônico)
      t.igual((await entrada(t, c, ALEMAO_WA, { vinculavel: true })).motivo, "argumento_invalido");
    });

    it("Y10 no modo teste: o número digitado da ficha, posto na lista pelo Incluir no teste, libera a reserva e a reconferência; o contato na lista sem o número não libera", async () => {
      const c = await cenario(t);
      // um lead só com o BSUID (sem identificador de telefone) e o celular digitado na ficha, sem
      // o 55 (gravado pelo superusuário: a equipe ainda não edita o telefone)
      const [r] = await t.sql(
        `select * from public.registrar_entrada($1, $2::jsonb, 'Eva', $3::jsonb)`,
        [
          c.cx,
          JSON.stringify([{ tipo: "bsuid", valor: "BR.Y10Eva1" }]),
          JSON.stringify({
            id_externo: "wamid.y10eva1",
            tipo: "texto",
            texto: "Oi",
            momento: new Date(Date.now() - 3_600_000).toISOString(),
          }),
        ],
      );
      const conv = r.conversa_id as string;
      const [{ contato_id: contato }] = await t.sql(
        "select contato_id from public.conversas where id = $1",
        [conv],
      );
      await t.sql("update public.contatos set telefone = '48988446890' where id = $1", [contato]);
      // o modo teste com o contato só pelo id: a Nina atende a conversa, mas o número não está
      // na lista
      await modoTeste(t, [{ contato }]);
      t.igual((await saida(t, conv, c.agente, CEL)).motivo, "fora_do_teste");
      // o Incluir no teste da conversa (base 0064) lê o contatos.telefone como número com o país
      // ('+' || telefone: 48988446890 seria da Polônia) e guarda os dígitos como vieram
      await t.sql("delete from public.numeros_teste");
      await t.como("authenticated", c.uAdmin, (q) =>
        q("select public.numero_teste_incluir_contato($1, null)", [contato]),
      );
      t.igual((await t.sql("select numero, contato_id from public.numeros_teste"))[0], {
        numero: "48988446890",
        contato_id: null,
      });
      // a reserva para o número digitado, convertido, passa no modo teste
      const s = await saida(t, conv, c.agente, CEL);
      t.igual([s.permitida, s.motivo], [true, null]);
      t.igual(await podeDiscar(t, s.ligacao_id!), null, "a reconferência também");
      // fora da lista, a reconferência recusa
      await t.sql("delete from public.numeros_teste");
      t.igual(await podeDiscar(t, s.ligacao_id!), "fora_do_teste");
    });

    it("os limites: simultâneas, por dia e por contato (os dois canais), o teto do canal e as tentativas", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      const motivo = async () => (await saida(t, w.conversa, c.agente, CEL)).motivo;
      // simultâneas: a do WhatsApp em andamento em outra conversa
      await t.sql("update public.configuracao set ligacoes_simultaneas = 1");
      const emOutra = await ligacaoWa(t, c, o.conversa);
      t.igual(await motivo(), "limite_simultaneas");
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '33 minutes' where id = $1",
        [emOutra],
      );
      t.igual(await motivo(), null, "a presa há mais de 32 min não conta; reservou");
      await t.sql(
        "update public.ligacoes set status = 'nao_completada' where canal = 'telefone' or id = $1",
        [emOutra],
      );
      // por dia: só as que não são 'nao_completada', desde a meia-noite de São Paulo
      await t.sql("update public.configuracao set ligacoes_simultaneas = 10, ligacoes_por_dia = 2");
      await ligacaoWa(t, c, o.conversa, { status: "concluida" });
      t.igual(await motivo(), null, "1 de hoje (as não completadas não contam)");
      await t.sql("update public.ligacoes set status = 'concluida' where canal = 'telefone'");
      t.igual(await motivo(), "limite_por_dia");
      // por contato: 24 h, os dois canais
      await t.sql(
        "update public.configuracao set ligacoes_por_dia = 100, ligacoes_por_contato = 1",
      );
      t.igual(await motivo(), "limite_por_contato");
      // o teto diário do canal: toda saída por telefone de hoje, também a não completada
      await t.sql(
        "update public.configuracao set ligacoes_por_contato = 100; update public.ligacoes set status = 'nao_completada' where canal = 'telefone'",
      );
      await t.sql("update public.linhas_telefone set teto_diario = 2, tentativas_por_contato = 5");
      t.igual(await motivo(), "limite_da_linha", "as 2 de hoje, não completadas");
      // as tentativas: 24 h, pelo contato ou pelo número discado
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '25 hours' where canal = 'telefone'",
      );
      await t.sql(
        "update public.linhas_telefone set teto_diario = 100, tentativas_por_contato = 2",
      );
      await saidaTel(t, c, o.conversa, CEL);
      await saidaTel(t, c, w.conversa, "5548955554444");
      t.igual(await motivo(), "limite_tentativas_contato", "uma pelo número, outra pelo contato");
      await t.sql("update public.linhas_telefone set tentativas_por_contato = 3");
      t.igual(await motivo(), null);
    });

    it("a ligação por telefone em andamento conta 32 min, mesmo com a duração do agente reduzida; a do WhatsApp segue a duração (W7)", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const r = await saida(t, w.conversa, c.agente, CEL);
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '15 minutes' where id = $1",
        [r.ligacao_id],
      );
      await t.sql("update public.ligacao_agentes set duracao_max_s = 180 where id = $1", [
        c.agente,
      ]);
      t.igual((await saida(t, w.conversa, c.agente, CEL)).motivo, "ligacao_em_andamento");
      t.igual(await teto(t, r.ligacao_id!), 32 * 60);
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '33 minutes' where id = $1",
        [r.ligacao_id],
      );
      t.igual((await saida(t, w.conversa, c.agente, CEL)).motivo, null, "passado o teto fixo");
      // a do WhatsApp com a duração reduzida: 5 min
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      const wa = await ligacaoWa(t, c, o.conversa, { agente: c.agente, ha: "15 minutes" });
      t.igual(await teto(t, wa), 5 * 60);
      t.igual((await saida(t, o.conversa, c.agente, OUTRO)).motivo, null);
    });

    it("a Nina de texto fica parada durante a ligação por telefone, mesmo com a duração do agente reduzida (W7)", async () => {
      const c = await cenario(t);
      const pegar = async () =>
        (await servidor(t, "select conversa_id from public.pegar_rodadas(10)")).map(
          (x: Linha) => x.conversa_id as string,
        );
      const pegarIrma = async () =>
        (await servidor(t, "select conversa_id from public.pegar_rodadas_com_retornos(10, 3)")).map(
          (x: Linha) => x.conversa_id as string,
        );
      const armar = (conv: string) =>
        t.sql(
          "update public.conversas set responder_apos = now() - interval '1 second' where id = $1",
          [conv],
        );
      // o lead escreveu pelo WhatsApp e ligou pela linha há 15 min; o agente foi reduzido a 3 min
      const w = await leadEscreve(t, c.cx, CEL);
      const e = await entrada(t, c, CEL);
      t.igual(e.conversa_id, w.conversa);
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '15 minutes' where id = $1",
        [e.ligacao_id],
      );
      await t.sql("update public.ligacao_agentes set duracao_max_s = 180 where id = $1", [
        c.agente,
      ]);
      // e uma do WhatsApp do mesmo agente, há 15 min, noutra conversa
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await ligacaoWa(t, c, o.conversa, { agente: c.agente, ha: "15 minutes" });
      await armar(w.conversa);
      await armar(o.conversa);
      t.igual(
        await pegar(),
        [o.conversa],
        "a do WhatsApp passou do teto do agente; a do telefone não",
      );
      await armar(w.conversa);
      t.igual(await pegarIrma(), [], "a irmã também espera");
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '33 minutes' where id = $1",
        [e.ligacao_id],
      );
      t.igual(await pegarIrma(), [w.conversa], "passado o teto fixo");
    });

    it("ligacao_teto_canal: 32 min fixos no telefone; no WhatsApp, a ligacao_teto (a duração do agente)", async () => {
      const c = await cenario(t);
      await t.sql("update public.ligacao_agentes set duracao_max_s = 180 where id = $1", [
        c.agente,
      ]);
      const [r] = await t.sql(
        `select extract(epoch from public.ligacao_teto_canal('telefone', now(), $1) - now())::int as tel,
                extract(epoch from public.ligacao_teto_canal('telefone', now(), null) - now())::int as tel_sem,
                extract(epoch from public.ligacao_teto_canal('whatsapp', now(), $1) - now())::int as wa,
                extract(epoch from public.ligacao_teto_canal('whatsapp', now(), null) - now())::int as wa_sem,
                public.ligacao_teto_canal('whatsapp', now() - interval '1 hour', $1)
                  = public.ligacao_teto(now() - interval '1 hour', $1) as igual`,
        [c.agente],
      );
      t.igual(
        [r.tel, r.tel_sem, r.wa, r.wa_sem, r.igual],
        [32 * 60, 32 * 60, 5 * 60, 32 * 60, true],
      );
    });

    it("o residual aceito (P1-7, desvio 4): a do WhatsApp do mesmo agente que começou no mesmo microssegundo de uma por telefone conta pelo teto maior, também com a do telefone já encerrada; fora da coincidência, a duração do agente", async () => {
      const c = await cenario(t);
      await t.sql("update public.ligacao_agentes set duracao_max_s = 180 where id = $1", [
        c.agente,
      ]);
      const livre = async (conv: string) =>
        (await t.sql("select public.retorno_conversa_livre($1) as l", [conv]))[0].l as boolean;
      const w = await leadEscreve(t, c.cx, CEL);
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await t.sql("update public.conversas set responder_apos = null where id = $1", [o.conversa]);
      // a do WhatsApp, há 6 min, do agente de 3 min: passou do teto dela (5 min)
      const wa = await ligacaoWa(t, c, o.conversa, { agente: c.agente, ha: "6 minutes" });
      t.igual(await teto(t, wa), 5 * 60, "sem coincidência: a duração do agente");
      t.igual(await livre(o.conversa), true);
      // uma por telefone do mesmo agente, já encerrada, um microssegundo depois: não coincide
      const tel = await saidaTel(t, c, w.conversa, CEL, { status: "concluida" });
      const iniciar = (delta: string) =>
        t.sql(
          `update public.ligacoes set iniciada_em = (select iniciada_em + interval '${delta}'
                                                       from public.ligacoes where id = $1)
            where id = $2`,
          [wa, tel],
        );
      await iniciar("1 microsecond");
      t.igual(await teto(t, wa), 5 * 60, "um microssegundo depois: a duração do agente");
      t.igual(await livre(o.conversa), true);
      // no mesmo microssegundo (dois now() de transações diferentes que caem iguais): o teto fixo
      await iniciar("0 seconds");
      t.igual(await teto(t, wa), 32 * 60, "a coincidência: o teto maior, o lado seguro");
      t.igual(await livre(o.conversa), false, "a conversa da do WhatsApp espera até o teto maior");
      // o teto maior também acaba: passados os 32 min, a conversa volta
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '33 minutes' where id in ($1, $2)",
        [wa, tel],
      );
      t.igual(await teto(t, wa), 32 * 60);
      t.igual(await livre(o.conversa), true, "passado o teto maior");
    });

    it("com a ligação por telefone aberta e a duração do agente reduzida, o motor, os retornos e a saída pela Meta esperam; a do WhatsApp segue a duração (W7)", async () => {
      const c = await cenario(t);
      const pendencias = async () =>
        (await servidor(t, "select * from public.motor_pendencias()"))[0] as Linha;
      const livre = async (conv: string) =>
        (await t.sql("select public.retorno_conversa_livre($1) as l", [conv]))[0].l as boolean;
      const meta = async (conv: string, antiga = false) =>
        (
          await servidor(
            t,
            antiga
              ? "select * from public.ligacao_iniciar_saida($1, null, now())"
              : "select * from public.ligacao_iniciar_saida($1, null, now(), null)",
            [conv],
          )
        )[0].motivo as string | null;
      // o lead escreveu pelo WhatsApp e ligou pela linha há 15 min; o agente foi reduzido a 3 min
      const w = await leadEscreve(t, c.cx, CEL);
      const e = await entrada(t, c, CEL);
      t.igual(e.conversa_id, w.conversa);
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '15 minutes' where id = $1",
        [e.ligacao_id],
      );
      await t.sql("update public.ligacao_agentes set duracao_max_s = 180 where id = $1", [
        c.agente,
      ]);
      await t.sql(
        "update public.conversas set responder_apos = now() - interval '1 second' where id = $1",
        [w.conversa],
      );
      const p1 = await pendencias();
      t.igual(p1.vencido_desde, null, "a conversa armada não está pronta durante a ligação");
      t.ok(p1.proximo_em !== null, "o motor volta no próximo marco das presas");
      await t.sql("update public.conversas set responder_apos = null where id = $1", [w.conversa]);
      t.igual(await livre(w.conversa), false, "nenhum retorno sai durante a ligação");
      t.igual(await meta(w.conversa), "ligacao_em_andamento", "a saída pela Meta");
      t.igual(await meta(w.conversa, true), "ligacao_em_andamento", "a saída pela Meta, a antiga");
      // a do WhatsApp, do mesmo agente e há 15 min, noutra conversa: passou dos 5 min do agente
      const o = await leadEscreve(t, c.cx, OUTRO, { nome: "Outro" });
      await ligacaoWa(t, c, o.conversa, { agente: c.agente, ha: "15 minutes" });
      await t.sql("update public.conversas set responder_apos = null where id = $1", [o.conversa]);
      t.igual(await livre(o.conversa), true, "a do WhatsApp segue a duração do agente");
      t.ok(
        (await meta(o.conversa)) !== "ligacao_em_andamento",
        "a saída pela Meta na outra conversa",
      );
      // passado o teto fixo, a conversa da ligação por telefone volta
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '33 minutes' where id = $1",
        [e.ligacao_id],
      );
      t.igual(await livre(w.conversa), true, "passado o teto fixo");
      await t.sql(
        "update public.conversas set responder_apos = now() - interval '1 second' where id = $1",
        [w.conversa],
      );
      t.ok(
        (await pendencias()).vencido_desde !== null,
        "passado o teto fixo, a conversa fica pronta",
      );
      t.ok(
        (await meta(w.conversa)) !== "ligacao_em_andamento",
        "a saída pela Meta, passado o teto",
      );
    });

    it("só o servidor executa", async () => {
      for (const f of [
        "telefone_iniciar_saida(uuid, uuid, text, text)",
        "telefone_pode_discar(uuid)",
        "telefone_saida_confirmar(uuid, uuid, text, text)",
        "telefone_linha_desativar(uuid, text)",
        "ligacao_agente_soltar_canais(uuid)",
        "telefone_atender(uuid, text)",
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
  },
);

describe.skipIf(!temTelefonia(base))(
  "banco: telefone_saida_previa (P2-11)",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    it("só lê: roda numa transação só de leitura, sem trava consultiva e sem gravar; a reserva no mesmo caso pega as travas", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const contagem = async () =>
        t.sql(
          `select (select count(*) from public.ligacoes)::int as l,
                  (select count(*) from public.mensagens)::int as m,
                  (select count(*) from public.rodadas)::int as r,
                  (select count(*) from public.conversas)::int as c`,
        );
      const antes = await contagem();
      const travas = `select count(*)::int as n from pg_locks
                       where locktype = 'advisory' and pid = pg_backend_pid()`;
      const [p, n] = await t.como("service_role", null, async (q) => {
        await q("begin read only");
        const [r] = await q("select * from public.telefone_saida_previa($1, $2)", [
          w.conversa,
          CEL,
        ]);
        const [{ n }] = await q(travas);
        await q("rollback");
        return [r, n];
      });
      t.igual([p.motivo, p.reavaliar_em, n], [null, null, 0], "pode ligar, sem trava");
      t.igual(await contagem(), antes, "nada gravado");
      // a reserva, no mesmo caso, pega as travas consultivas (o modo teste, o número, o contato e
      // a conta) e grava; aqui desfeita
      const [r, nr] = await t.como("service_role", null, async (q) => {
        await q("begin");
        const [x] = await q("select * from public.telefone_iniciar_saida($1, $2, 'x', $3)", [
          w.conversa,
          c.agente,
          CEL,
        ]);
        const [{ n }] = await q(travas);
        await q("rollback");
        return [x, n];
      });
      t.igual([r.permitida, nr], [true, 4]);
      t.igual(await contagem(), antes);
      // a conversa nula é erro, como na reserva
      await t.erro(
        servidor(t, "select * from public.telefone_saida_previa(null, $1)", [CEL]),
        "ligacao_invalida",
      );
    });

    it("reavaliar_em: fora do horário, o próximo início dele; com ligação em andamento, o fim do maior teto; nos outros bloqueios, nulo", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      // fora do horário: o próximo início pelas horas da linha, no mesmo instante da prévia
      await horario(t, false);
      const [h] = await t.sql(
        `select p.motivo, p.reavaliar_em,
                public.telefone_horario_proximo_inicio(lt.semana_inicio, lt.sabado_inicio, now()) as esperado
           from public.telefone_saida_previa($1, $2) p, public.linhas_telefone lt`,
        [w.conversa, CEL],
      );
      t.igual([h.motivo, h.reavaliar_em], ["fora_do_horario", h.esperado]);
      t.ok((h.reavaliar_em as Date).getTime() > Date.now() - 60_000, "no futuro");
      await horario(t, "agora");
      // com ligação em andamento: o fim do maior teto (a do telefone, 32 min fixos; a do WhatsApp,
      // pela duração do agente)
      const tel = await saidaTel(t, c, w.conversa, CEL, {
        status: "em_andamento",
        ha: "5 minutes",
      });
      const wa = await ligacaoWa(t, c, w.conversa, { agente: c.agente });
      const teto = async () =>
        (
          await t.sql(
            `select max(public.ligacao_teto_canal(l.canal, l.iniciada_em, l.agente_id)) as m
               from public.ligacoes l where l.id = any($1::uuid[])`,
            [[tel, wa]],
          )
        )[0].m as Date;
      const p = await previa(t, w.conversa, CEL);
      t.igual([p.motivo, p.reavaliar_em], ["ligacao_em_andamento", await teto()]);
      const [{ fim }] = await t.sql(
        "select iniciada_em + interval '32 minutes' as fim from public.ligacoes where id = $1",
        [tel],
      );
      t.igual(await teto(), fim, "aqui, o do telefone é o maior");
      t.igual((await saida(t, w.conversa, c.agente, CEL)).motivo, "ligacao_em_andamento");
      // nos outros bloqueios, nulo
      await t.sql("update public.ligacoes set status = 'concluida', encerrada_em = now()");
      await t.sql("insert into public.telefone_oposicoes (numero, origem) values ($1, 'equipe')", [
        CEL,
      ]);
      t.igual(await previa(t, w.conversa, CEL), { motivo: "nao_ligar", reavaliar_em: null });
      t.igual(await previa(t, w.conversa, OUTRO), {
        motivo: "numero_nao_e_do_contato",
        reavaliar_em: null,
      });
    });

    it("sem o agente: a prévia não confere o agente_indisponivel, e a reserva confere", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await t.sql("update public.ligacao_agentes set linha_id_externo = null");
      t.igual((await previa(t, w.conversa, CEL)).motivo, null);
      t.igual((await reservar(t, w.conversa, c.agente, CEL)).motivo, "agente_indisponivel");
    });
  },
);

describe.skipIf(!temTelefonia(base))(
  "banco: telefone_pode_discar e telefone_saida_confirmar",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);

    it("pode discar: nulo; depois, cada mudança entre a reserva e a discagem", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const r = await saida(t, w.conversa, c.agente, CEL);
      const lig = r.ligacao_id!;
      t.igual(await podeDiscar(t, lig), null);
      await t.sql("update public.linhas_telefone set situacao = 'desativando'");
      t.igual(await podeDiscar(t, lig), "sem_linha");
      await t.sql("update public.linhas_telefone set situacao = 'ativa', saida_ligada = false");
      t.igual(await podeDiscar(t, lig), "saida_desligada");
      await t.sql("update public.linhas_telefone set saida_ligada = true");
      await t.sql("insert into public.telefone_oposicoes (numero, origem) values ($1, 'voz')", [
        CEL,
      ]);
      t.igual(await podeDiscar(t, lig), "nao_ligar");
      await t.sql(
        "update public.telefone_oposicoes set situacao = 'liberada', liberado_em = now() where numero = $1",
        [CEL],
      );
      await modoTeste(t, [{ contato: w.contato }]);
      t.igual(
        await podeDiscar(t, lig),
        "fora_do_teste",
        "a conversa na lista, o número discado não",
      );
      await t.sql("insert into public.numeros_teste (numero) values ($1)", ["554888446890"]);
      t.igual(await podeDiscar(t, lig), null, "o celular antigo da lista, pela forma canônica");
      await horario(t, false);
      t.igual(await podeDiscar(t, lig), "fora_do_horario");
      await horario(t, "agora");
      t.igual(await podeDiscar(t, lig), null, "com o relógio do banco");
      t.igual(
        await contar(t, "select 1 from public.ligacoes where id = $1 and status = 'em_andamento'", [
          lig,
        ]),
        1,
      );
    });

    it("ligacao_invalida: não existe, é do WhatsApp ou já tem o id da ElevenLabs; reserva_fechada: fechada com o id provisório", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      t.igual(await podeDiscar(t, "00000000-0000-4000-8000-000000000000"), "ligacao_invalida");
      const wa = await ligacaoWa(t, c, w.conversa);
      t.igual(await podeDiscar(t, wa), "ligacao_invalida");
      await t.sql("update public.ligacoes set status = 'concluida' where id = $1", [wa]);
      const r = await saida(t, w.conversa, c.agente, CEL);
      await t.sql(
        "update public.ligacoes set status = 'nao_completada', encerrada_em = now() where id = $1",
        [r.ligacao_id],
      );
      t.igual(await podeDiscar(t, r.ligacao_id!), "reserva_fechada");
      const r2 = await saida(t, w.conversa, c.agente, CEL);
      t.igual(await confirmar(t, r2.ligacao_id!, c.linha, "conv_eleven_1"), true);
      t.igual(
        await podeDiscar(t, r2.ligacao_id!),
        "ligacao_invalida",
        "confirmada: o provedor já foi chamado",
      );
    });

    it("confirmar: troca o id da ligação e da bolha uma vez; o repetido devolve true; outro id, outra linha ou o WhatsApp, false", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      const r = await saida(t, w.conversa, c.agente, CEL);
      const lig = r.ligacao_id!;
      t.igual(await confirmar(t, lig, c.linha, "conv_eleven_2"), true);
      let l = await ligacao(t, lig);
      t.igual([l.id_externo, l.id_chamada], ["conv_eleven_2", null]);
      const [m] = await t.sql("select id_externo from public.mensagens where id = $1", [
        l.mensagem_id,
      ]);
      t.igual(m.id_externo, "ligacao:conv_eleven_2");
      t.igual(
        await confirmar(t, lig, c.linha, "conv_eleven_2", "CA123"),
        true,
        "o repetido completa a chamada",
      );
      l = await ligacao(t, lig);
      t.igual(l.id_chamada, "CA123");
      t.igual(await confirmar(t, lig, c.linha, "conv_eleven_2", "CA999"), true);
      t.igual((await ligacao(t, lig)).id_chamada, "CA123", "a chamada que já está fica");
      t.igual(await confirmar(t, lig, c.linha, "conv_eleven_3"), false, "outro id");
      await t.sql(
        "update public.ligacoes set status = 'concluida', encerrada_em = now() where id = $1",
        [lig],
      );
      const r2 = await saida(t, w.conversa, c.agente, CEL);
      t.igual(
        await confirmar(t, r2.ligacao_id!, "00000000-0000-4000-8000-000000000000", "conv_eleven_4"),
        false,
        "outra linha",
      );
      const wa = await ligacaoWa(t, c, w.conversa, { status: "concluida" });
      t.igual(await confirmar(t, wa, c.linha, "conv_eleven_5"), false, "do WhatsApp");
      for (const [ext, cham] of [
        [null, null],
        ["  ", null],
        ["saida-x", null],
        ["conv_ok", "x".repeat(201)],
      ])
        await t.erro(
          servidor(t, "select public.telefone_saida_confirmar($1, $2, $3, $4)", [
            r2.ligacao_id,
            c.linha,
            ext,
            cham,
          ]),
          "ligacao_invalida",
        );
    });
  },
);

describe.skipIf(!temTelefonia(base))(
  "banco: a desativação da linha, o apagar do agente e o Atender",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);
    const desativar = async (linha: string) =>
      (await servidor(t, "select public.telefone_linha_desativar($1) as m", [linha]))[0]
        .m as string;
    const revisao = async () =>
      (await t.sql("select parametros ->> 'atualizadaEm' as r from public.linhas_telefone"))[0]
        .r as string;

    it("desativar: em_andamento pelo teto fixo de 32 min (a duração do agente reduzida não solta), ligacao_presa depois dele (AA2); a do WhatsApp não segura", async () => {
      const c = await cenario(t);
      const w = await leadEscreve(t, c.cx, CEL);
      await ligacaoWa(t, c, w.conversa, { agente: c.agente });
      const e = await entrada(t, c, OUTRO);
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '15 minutes' where id = $1",
        [e.ligacao_id],
      );
      await t.sql("update public.ligacao_agentes set duracao_max_s = 180 where id = $1", [
        c.agente,
      ]);
      t.igual(await desativar(c.linha), "em_andamento");
      t.igual(await revisao(), REVISAO_INICIAL, "nada muda");
      // AA2: a de 33 min ainda segura (ligacao_presa); fechada, a linha desativa
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '33 minutes' where id = $1",
        [e.ligacao_id],
      );
      t.igual(await desativar(c.linha), "ligacao_presa");
      t.igual(await revisao(), REVISAO_INICIAL, "nada muda");
      await encerrar(t, e.ext);
      t.igual(await desativar(c.linha), "desativando");
      const [lt] = await t.sql("select situacao, parametros from public.linhas_telefone");
      t.igual(lt.situacao, "desativando");
      t.ok(lt.parametros.atualizadaEm !== REVISAO_INICIAL, "a revisão nova");
      t.igual(lt.parametros.eleven, { agenteId: "agent_tel_1" }, "o resto dos parâmetros fica");
    });

    it("desativar: importacao_pendente com parametros.importando; sem_linha", async () => {
      const c = await cenario(t);
      await t.sql(
        `update public.linhas_telefone set parametros = parametros || '{"importando": {"desde": "2026-12-01T12:00:00.000Z"}}'::jsonb`,
      );
      t.igual(await desativar(c.linha), "importacao_pendente");
      t.igual(await revisao(), REVISAO_INICIAL);
      await t.sql(
        `update public.linhas_telefone set parametros = parametros || '{"importando": null}'::jsonb`,
      );
      t.igual(await desativar(c.linha), "desativando", "o nulo não é pendência");
      t.igual(await desativar("00000000-0000-4000-8000-000000000000"), "sem_linha");
    });

    it("desativar com o carimbo esperado (P2-15): o carimbo igual desativa; o diferente devolve linha_mudou sem mudar nada; o nulo, como antes", async () => {
      const c = await cenario(t);
      const comCarimbo = async (carimbo: string | null) =>
        (
          await servidor(t, "select public.telefone_linha_desativar($1, $2) as m", [
            c.linha,
            carimbo,
          ])
        )[0].m as string;
      const foto = async () =>
        (await t.sql("select situacao::text as s, parametros from public.linhas_telefone"))[0];
      const antes = await foto();
      // a ativação renovou o carimbo depois da leitura do servidor
      t.igual(await comCarimbo("2026-11-30T09:00:00.000Z"), "linha_mudou");
      t.igual(await foto(), antes, "nada muda");
      // a linha sem carimbo, com um esperado: também mudou
      await t.sql("update public.linhas_telefone set parametros = parametros - 'atualizadaEm'");
      t.igual(await comCarimbo(REVISAO_INICIAL), "linha_mudou", "sem carimbo na linha");
      await t.sql(
        "update public.linhas_telefone set parametros = jsonb_set(parametros, '{atualizadaEm}', to_jsonb($1::text))",
        [REVISAO_INICIAL],
      );
      // o carimbo esperado vem antes das outras recusas (a importação pendente)
      await t.sql(
        `update public.linhas_telefone set parametros = parametros || '{"importando": {"desde": "2026-12-01T12:00:00.000Z"}}'::jsonb`,
      );
      t.igual(await comCarimbo("outro"), "linha_mudou", "antes da importação pendente");
      t.igual(await comCarimbo(REVISAO_INICIAL), "importacao_pendente", "o carimbo igual segue");
      await t.sql("update public.linhas_telefone set parametros = parametros - 'importando'");
      // o carimbo igual desativa e troca o carimbo; o antigo, de novo, já não vale
      t.igual(await comCarimbo(REVISAO_INICIAL), "desativando");
      const depois = await foto();
      t.igual(depois.s, "desativando");
      t.ok(depois.parametros.atualizadaEm !== REVISAO_INICIAL, "o carimbo novo");
      t.igual(await comCarimbo(REVISAO_INICIAL), "linha_mudou", "o carimbo antigo");
      // o nulo, como antes (sem a conferência): desativa de novo e troca o carimbo
      t.igual(await comCarimbo(null), "desativando", "o nulo");
      t.ok(
        (await foto()).parametros.atualizadaEm !== depois.parametros.atualizadaEm,
        "outro carimbo",
      );
      t.igual(await desativar(c.linha), "desativando", "sem o argumento");
      t.igual(
        (
          await servidor(t, "select public.telefone_linha_desativar($1, $2) as m", [
            "00000000-0000-4000-8000-000000000000",
            REVISAO_INICIAL,
          ])
        )[0].m,
        "sem_linha",
      );
    });

    /** Roda fn com o relógio do banco parado em ms (o PGlite lê o relógio pelo Date.now). */
    async function comRelogio<T>(ms: number, fn: () => Promise<T>): Promise<T> {
      const real = Date.now;
      Date.now = () => ms;
      try {
        return await fn();
      } finally {
        Date.now = real;
      }
    }

    /** A regra do carimbo do servidor (gravada.ts, carimbo(anterior, agoraMs)), para comparar. */
    const carimboServidor = (anterior: string | null, agoraMs: number): string => {
      const antes = anterior ? Date.parse(anterior) : NaN;
      const ms = Number.isFinite(antes) && agoraMs <= antes ? antes + 1 : agoraMs;
      return new Date(ms).toISOString();
    };

    it("telefone_carimbo (P1-20): o maior entre o relógio, cortado no milissegundo, e a anterior válida mais 1 ms; a anterior ausente ou inválida usa só o relógio; a mesma regra do servidor", async () => {
      const agora = Date.parse("2030-05-05T10:00:00.123Z");
      const carimbo = (anterior: string | null) =>
        comRelogio(agora, async () => {
          const [r] = await t.sql(
            "select clock_timestamp() as c, public.telefone_carimbo($1) as v",
            [anterior],
          );
          t.igual(new Date(r.c as string).getTime(), agora, "o relógio parado");
          return r.v as string;
        });
      const RELOGIO = "2030-05-05T10:00:00.123Z";
      // ausente ou inválida: só o relógio
      for (const anterior of [
        null,
        "",
        "x",
        "2030-13-01T00:00:00.000Z", // mês que não existe
        "2031-02-30T00:00:00.000Z", // dia que não existe
        "2031-01-01T00:00:00.000", // sem fuso
        "2031-01-01", // só a data
        "2031-01-01 00:00:00Z", // sem o T
        " 2031-01-01T00:00:00.000Z", // com espaço
      ]) {
        t.igual(await carimbo(anterior), RELOGIO, `inválida: ${JSON.stringify(anterior)}`);
      }
      // válida: o maior entre o relógio e a anterior mais 1 ms
      const casos: [string, string][] = [
        ["2030-05-05T10:00:00.122Z", RELOGIO], // no passado
        ["2026-12-01T12:00:00.000Z", RELOGIO],
        ["2030-05-05T10:00:00.123Z", "2030-05-05T10:00:00.124Z"], // igual ao relógio
        ["2030-05-05T10:00:05.000Z", "2030-05-05T10:00:05.001Z"], // no futuro (o servidor à frente)
        ["2030-05-05T07:00:05.000-03:00", "2030-05-05T10:00:05.001Z"], // com o fuso
        ["2030-05-05T10:00:05.000999Z", "2030-05-05T10:00:05.001Z"], // além do milissegundo
        ["2030-05-05T10:00:05Z", "2030-05-05T10:00:05.001Z"], // sem os milissegundos
      ];
      for (const [anterior, esperado] of casos) {
        t.igual(await carimbo(anterior), esperado, anterior);
        t.igual(carimboServidor(anterior, agora), esperado, `${anterior}: o servidor`);
      }
      t.igual(carimboServidor(null, agora), RELOGIO, "o servidor, sem a anterior");
      // a sequência: cada escrita depois da anterior, com o relógio parado
      let rev = "2030-05-05T10:00:00.123Z";
      for (let i = 0; i < 3; i++) {
        const novo = await carimbo(rev);
        t.ok(Date.parse(novo) > Date.parse(rev), `${novo} depois de ${rev}`);
        rev = novo;
      }
      t.igual(rev, "2030-05-05T10:00:00.126Z");
    });

    it("P1-20: A, a renovação para B (o relógio do servidor à frente), o Atender com o relógio do banco em A e a desativação com A: linha_mudou; o carimbo nunca volta a A", async () => {
      const c = await cenario(t, { situacao: "ativando" });
      const A = REVISAO_INICIAL;
      const B = "2026-12-01T12:00:05.000Z";
      const desativarCom = async (carimbo: string | null) =>
        (
          await servidor(t, "select public.telefone_linha_desativar($1, $2) as m", [
            c.linha,
            carimbo,
          ])
        )[0].m as string;
      // o servidor leu A para desativar; a ativação renova o carimbo por comparação com A
      const renovada = await t.sql(
        `update public.linhas_telefone set parametros = jsonb_set(parametros, '{atualizadaEm}', to_jsonb($2::text))
          where id = $1 and parametros ->> 'atualizadaEm' = $3 returning id`,
        [c.linha, B, A],
      );
      t.igual(renovada.length, 1, "a renovação para B");
      // o Atender (uma escrita do banco) com o relógio do banco exatamente em A
      const [{ m }] = await comRelogio(Date.parse(A), () =>
        servidor(t, "select public.telefone_atender($1, $2) as m", [c.agente, B]),
      );
      t.igual(m, "ok");
      t.igual(await revisao(), "2026-12-01T12:00:05.001Z", "B mais 1 ms, nunca A de novo");
      // a desativação com o carimbo A, lido antes da renovação: perde
      t.igual(await desativarCom(A), "linha_mudou");
      const [lt] = await t.sql(
        "select situacao::text as s, parametros from public.linhas_telefone",
      );
      t.igual(lt.s, "ativando", "nada muda");
      t.igual(lt.parametros.atendePendente, true, "o Atender fica");
      // a desativação com o carimbo vigente passa, e a escrita dela também avança
      const [{ m: d }] = await comRelogio(Date.parse(A), () =>
        servidor(t, "select public.telefone_linha_desativar($1, $2) as m", [
          c.linha,
          "2026-12-01T12:00:05.001Z",
        ]),
      );
      t.igual(d, "desativando");
      t.igual(await revisao(), "2026-12-01T12:00:05.002Z", "a desativação também avança");
    });

    it("soltar os canais do agente: nao_encontrado, atende, em_ligacao (32 min); depois, os dois ids", async () => {
      const c = await cenario(t);
      const soltar = async (a: string) =>
        (await servidor(t, "select * from public.ligacao_agente_soltar_canais($1)", [a]))[0];
      t.igual((await soltar("00000000-0000-4000-8000-000000000000")).motivo, "nao_encontrado");
      t.igual((await soltar(c.agente)).motivo, "atende");
      const [{ id: ativo }] = await t.sql(
        `insert into public.ligacao_agentes (nome, uso, id_externo, linha_id_externo, duracao_max_s)
         values ('Ativo', 'ligar', 'agent_wa_2', 'agent_tel_2', 180) returning id`,
      );
      const w = await leadEscreve(t, c.cx, CEL);
      const r = await saida(t, w.conversa, ativo, CEL);
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '15 minutes' where id = $1",
        [r.ligacao_id],
      );
      t.igual((await soltar(ativo)).motivo, "em_ligacao");
      await t.sql(
        "update public.ligacoes set iniciada_em = now() - interval '33 minutes' where id = $1",
        [r.ligacao_id],
      );
      const s = await soltar(ativo);
      t.igual([s.motivo, s.id_externo, s.linha_id_externo], [null, "agent_wa_2", "agent_tel_2"]);
      const [a] = await t.sql(
        "select id_externo, linha_id_externo, sincronizado_em, linha_sincronizado_em from public.ligacao_agentes where id = $1",
        [ativo],
      );
      t.igual(Object.values(a), [null, null, null, null]);
    });

    it("Atender: troca quem atende, liga o atendePendente e a revisão nova, sem o espelho; em qualquer situação da linha", async () => {
      const c = await cenario(t, { situacao: "com_pendencias" });
      const [{ id: outro }] = await t.sql(
        "insert into public.ligacao_agentes (nome, id_externo, linha_id_externo) values ('Outro', 'agent_wa_3', 'agent_tel_3') returning id",
      );
      const atender = async (a: string, rev: string | null) =>
        (await servidor(t, "select public.telefone_atender($1, $2) as m", [a, rev]))[0].m as string;
      t.igual(await atender(outro, REVISAO_INICIAL), "ok");
      const [lt] = await t.sql("select situacao, parametros from public.linhas_telefone");
      t.igual(lt.situacao, "com_pendencias");
      t.igual(lt.parametros.atendePendente, true);
      t.ok(lt.parametros.atualizadaEm !== REVISAO_INICIAL, "a revisão nova");
      t.igual(
        lt.parametros.eleven,
        { agenteId: "agent_tel_1" },
        "o espelho fica para a reconciliação",
      );
      const atendem = await t.sql("select id from public.ligacao_agentes where atende");
      t.igual(
        atendem.map((x: Linha) => x.id),
        [outro],
      );
      // a revisão velha: nada muda, em qualquer situação
      for (const situacao of ["ativando", "ativa", "desativando", "com_pendencias"]) {
        await t.sql("update public.linhas_telefone set situacao = $1", [situacao]);
        t.igual(await atender(c.agente, REVISAO_INICIAL), "revisao_mudou", situacao);
        t.igual(await atender(c.agente, null), "revisao_mudou", `${situacao}, sem revisão`);
      }
      t.igual(
        (await t.sql("select id from public.ligacao_agentes where atende")).map((x: Linha) => x.id),
        [outro],
      );
      const rev = lt.parametros.atualizadaEm as string;
      t.igual(await atender(c.agente, rev), "ok", "com a revisão certa");
      t.igual(await atender(c.agente, rev), "revisao_mudou", "a mesma revisão não vale duas vezes");
      t.igual(
        await atender(c.agente, await revisao()),
        "ok",
        "o mesmo agente de novo: só a revisão",
      );
    });

    it("Atender: agente_nao_encontrado, ativo_nao_atende, sem_linha; o agente nulo é erro", async () => {
      const c = await cenario(t);
      const atender = async (a: string | null, rev: string | null = REVISAO_INICIAL) =>
        (await servidor(t, "select public.telefone_atender($1, $2) as m", [a, rev]))[0].m as string;
      t.igual(await atender("00000000-0000-4000-8000-000000000000"), "agente_nao_encontrado");
      const [{ id: ativo }] = await t.sql(
        "insert into public.ligacao_agentes (nome, uso) values ('Ativo', 'ligar') returning id",
      );
      t.igual(await atender(ativo), "ativo_nao_atende");
      t.igual(await revisao(), REVISAO_INICIAL, "nada muda");
      await t.erro(atender(null), "ligacao_invalida");
      await t.sql("delete from public.linhas_telefone");
      t.igual(await atender(c.agente), "sem_linha");
    });
  },
);
