// O que os testes da telefonia no banco (spec) compartilham: onde estão os 6
// envios, se o banco montado tem os 4 do banco da telefonia (os testes deles), os 5 (o adaptador,
// envio 5) ou os 6 (a reconferência com a autorização positiva, envio 6) e o cenário de cada teste.
// Os envios ficam fora do repositório até o agente do Lovable aplicar: os testes deles pulam, salvo
// com os arquivos em NINA_SQL_EXTRA ou já copiados para a base. Os detectores ficam separados (P3-2
// da revisão 2 do adaptador): na base com os 4 envios e ainda sem o 5º (a conferência entre um envio
// e o seguinte), os testes dos 4 continuam rodando; o mesmo entre o 5º e o 6º.
import { basename } from "node:path";

import { daDistribuicao } from "./distribuicao-comum";
import { arquivosExtra, arquivosMigrations, type Banco, type Base, type Linha } from "./montar";

/** As partes dos 4 envios do banco da telefonia (as tabelas e as regras), na ordem. */
export const ENVIOS_TELEFONE = [
  "nina_telefone_tabelas",
  "nina_telefone_bolha",
  "nina_telefone_funcoes",
  "nina_telefone_regras",
] as const;

/** O 5º envio: as RPCs do adaptador real (seção 15.1). */
export const ENVIO_ADAPTADOR = "nina_telefone_adaptador";

/** O 6º envio: a reconferência com a autorização positiva (telefone_pode_discar_2, desvio 124). */
export const ENVIO_PODE_DISCAR_2 = "nina_telefone_pode_discar_2";

/** Os 5 envios do adaptador, na ordem (os 4 e o do adaptador). */
export const ENVIOS_ADAPTADOR = [...ENVIOS_TELEFONE, ENVIO_ADAPTADOR] as const;

const ENVIOS_RECONFERENCIA = [...ENVIOS_ADAPTADOR, ENVIO_PODE_DISCAR_2] as const;

/** O ramal só entra após os seis envios originais. */
export const TODOS_ENVIOS_TELEFONE = [
  ...ENVIOS_RECONFERENCIA,
  "nina_telefone_assumir_ramal",
] as const;

export type EnvioTelefone = (typeof TODOS_ENVIOS_TELEFONE)[number];

/** O arquivo de cada envio (na base, em drizzle/migrations ou em NINA_SQL_EXTRA), ou undefined. */
export async function arquivosTelefone(): Promise<Record<EnvioTelefone, string | undefined>> {
  const todos = [...(await arquivosMigrations()), ...arquivosExtra()];
  const achar = (parte: string) => todos.find((a) => basename(a).includes(parte));
  return {
    nina_telefone_tabelas: achar("nina_telefone_tabelas"),
    nina_telefone_bolha: achar("nina_telefone_bolha"),
    nina_telefone_funcoes: achar("nina_telefone_funcoes"),
    nina_telefone_regras: achar("nina_telefone_regras"),
    nina_telefone_adaptador: achar("nina_telefone_adaptador"),
    nina_telefone_pode_discar_2: achar("nina_telefone_pode_discar_2"),
    nina_telefone_assumir_ramal: achar("nina_telefone_assumir_ramal"),
  };
}

const aplicou = (base: Base, partes: readonly string[]) =>
  partes.every((p) => base.aplicados.some((a) => a.includes(p)));

/** Se o banco montado tem os 4 envios do banco da telefonia (com ou sem o 5º). */
export function temTelefonia(base: Base): boolean {
  return aplicou(base, ENVIOS_TELEFONE);
}

/** Se o banco montado tem os 5 envios (os 4 e o do adaptador; com ou sem o 6º). */
export function temAdaptadorTelefone(base: Base): boolean {
  return aplicou(base, ENVIOS_ADAPTADOR);
}

/** Se o banco montado tem os 6 envios (os 5 e o da reconferência com 'pode'). */
export function temPodeDiscar2(base: Base): boolean {
  return aplicou(base, ENVIOS_RECONFERENCIA);
}

/**
 * O envio da v2.1 que põe a mensagem do WhatsApp com o telefone sem o 9 na ficha de quem ligou
 * antes (ficha-whatsapp-sem-9.test.ts). Ele depende dos envios da telefonia (a trava dele para sem
 * eles): o banco "sem a telefonia" dos testes que comparam com o de hoje fica sem ele também.
 */
export const ENVIO_FICHA_WHATSAPP = "nina_ficha_whatsapp_sem_9";

/** Se o banco montado tem o envio da ficha do WhatsApp sem o 9. */
export function temFichaWhatsapp(base: Base): boolean {
  return aplicou(base, [ENVIO_FICHA_WHATSAPP]);
}

/** Sem a telefonia também ficam fora a ficha do WhatsApp e a distribuição, que dependem dela. */
export function semTelefonia(nome: string): boolean {
  return (
    !nome.includes("nina_telefone") && !nome.includes(ENVIO_FICHA_WHATSAPP) && !daDistribuicao(nome)
  );
}

/**
 * As funções que o envio da ficha do WhatsApp cria e as que ele recria (a mesma assinatura). Das
 * novas, só a ligacao_saida_numero (o número discado na bolha da saída, 10ª revisão do Sol no PR
 * #75) é do servidor (o service_role executa); as outras são internas.
 */
export const FUNCOES_FICHA_WHATSAPP = {
  novas: [
    "contato_travar_ids(uuid, jsonb)",
    "numero_unico_dos_ids(jsonb)",
    "contato_do_whatsapp_achar(jsonb)",
    "contato_do_whatsapp_ficha(jsonb)",
    "contato_do_whatsapp(uuid, jsonb, text, uuid)",
    "registrar_entrada_na_ficha(uuid, jsonb, text, jsonb, uuid, boolean)",
    "ligacao_saida_numero(uuid, text)",
  ],
  doServidor: ["ligacao_saida_numero(uuid, text)"],
  recriadas: [
    "registrar_entrada(uuid, jsonb, text, jsonb)",
    "registrar_saida_celular(uuid, jsonb, jsonb)",
    "ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz, boolean)",
    "ligacao_iniciar(uuid, jsonb, text, text, uuid, public.ligacao_direcao, timestamptz)",
    "telefone_janela_vale(uuid, uuid, text)",
    "telefone_janela_prova(uuid, uuid)",
    "nina_mover_etapa(uuid, uuid)",
    "nina_atualizar_contato(uuid, jsonb)",
  ],
} as const;

// ---------------------------------------------------------------------------
// O cenário
// ---------------------------------------------------------------------------

/** O número da linha da empresa (fixo de Florianópolis). */
export const NUMERO_LINHA = "554830000000";
/** A revisão da linha quando o cenário nasce (parametros.atualizadaEm). */
export const REVISAO_INICIAL = "2026-12-01T12:00:00.000Z";

export interface Cenario {
  /** A conexão do WhatsApp (Meta, ativa). */
  cx: string;
  /** A linha de telefone. */
  linha: string;
  /** O agente Receptivo que atende, com o gêmeo do WhatsApp e o do telefone. */
  agente: string;
  uAdmin: string;
  mAdmin: string;
  uAtend: string;
  mAtend: string;
}

export interface OpcoesCenario {
  situacao?: "ativando" | "ativa" | "desativando" | "com_pendencias";
  /** parametros.ativadaEm, como expressão SQL (padrão: há 1 dia); null = sem a chave. */
  ativadaEm?: string | null;
  saidaLigada?: boolean;
  tetoDiario?: number;
  tentativas?: number;
}

let seqDom = 0;

/**
 * Admin (1ª conta), um atendente, a conexão da Meta ativa e o onboarding concluído há 1 dia, os
 * limites da conta folgados, a linha e o agente que atende. O horário de ligar fica "sempre"
 * (horario(t, "agora")); os testes do horário trocam.
 */
export async function cenario(t: Banco, op: OpcoesCenario = {}): Promise<Cenario> {
  seqDom += 1;
  const dom = `tel${seqDom}.teste`;
  const uAdmin = await t.criarUsuario(`admin@${dom}`, "Admin");
  const [{ id: mAdmin }] = await t.sql("select id from public.membros where user_id = $1", [
    uAdmin,
  ]);
  const uAtend = await t.criarUsuario(`atendente@${dom}`, "Atendente");
  const [{ id: mAtend }] = await t.sql(
    `insert into public.membros (user_id, nome, email, papel)
     values ($1, 'Atendente', $2, 'atendente') returning id`,
    [uAtend, `atendente@${dom}`],
  );
  const [{ id: cx }] = await t.sql(
    `insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em, parametros)
     values ('meta', 'Conexão de teste', '106540352242555', true, 'conectada', now() - interval '1 day',
             '{"ligacoes": {"situacao": "ativa"}}'::jsonb)
     returning id`,
  );
  await t.sql(
    `update public.configuracao
        set onboarding_concluido_em = now() - interval '1 day',
            ligacoes_simultaneas = 100, ligacoes_por_dia = 5000, ligacoes_por_contato = 100
      where id = 1`,
  );
  const ativada =
    op.ativadaEm === null
      ? "null"
      : `to_jsonb(to_char((${op.ativadaEm ?? "now() - interval '1 day'"}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`;
  const [{ id: linha }] = await t.sql(
    `insert into public.linhas_telefone (provedor, numero, id_externo, situacao, nome_empresa,
                                         saida_ligada, teto_diario, tentativas_por_contato, parametros)
     values ('twilio', $1, 'phnum_teste1', $2, 'Empresa Teste', $3, $4, $5,
             jsonb_strip_nulls(jsonb_build_object('versao', 1, 'atualizadaEm', $6::text,
                                                  'ativadaEm', ${ativada},
                                                  'eleven', jsonb_build_object('agenteId', 'agent_tel_1'))))
     returning id`,
    [
      NUMERO_LINHA,
      op.situacao ?? "ativa",
      op.saidaLigada ?? true,
      op.tetoDiario ?? 500,
      op.tentativas ?? 5,
      REVISAO_INICIAL,
    ],
  );
  const [{ id: agente }] = await t.sql(
    `insert into public.ligacao_agentes (nome, atende, id_externo, linha_id_externo)
     values ('Nina', true, 'agent_wa_1', 'agent_tel_1') returning id`,
  );
  await horario(t, "agora");
  return { cx, linha, agente, uAdmin, mAdmin, uAtend, mAtend };
}

/**
 * O horário de ligar de mentira (a função de verdade depende da hora em que o teste roda; os testes
 * dela passam o instante): "agora" = sim, só quando o instante é o now() da transação (prova que a
 * saída e a reconferência perguntam com o relógio do banco); true/false = sempre isso.
 */
export async function horario(t: Banco, valor: "agora" | boolean): Promise<void> {
  const corpo = valor === "agora" ? "select p_instante = now()" : `select ${valor}`;
  await t.sql(
    `create or replace function public.telefone_no_horario(
       p_semana_inicio smallint, p_semana_fim smallint, p_sabado_inicio smallint,
       p_sabado_fim smallint, p_instante timestamptz)
     returns boolean language sql stable set search_path = '' as $f$ ${corpo} $f$`,
  );
}

let seqMsg = 0;

/** O lead escreve pelo WhatsApp (registrar_entrada): a conversa e o contato, com a fala dele. */
export async function leadEscreve(
  t: Banco,
  cx: string,
  telefone: string,
  { nome = "Ana Lima", ha = "1 hour" }: { nome?: string; ha?: string } = {},
): Promise<{ conversa: string; contato: string; mensagem: string }> {
  seqMsg += 1;
  const [{ momento }] = await t.sql(`select (now() - interval '${ha}')::text as momento`);
  const [r] = await t.sql(`select * from public.registrar_entrada($1, $2::jsonb, $3, $4::jsonb)`, [
    cx,
    JSON.stringify([{ tipo: "telefone", valor: telefone }]),
    nome,
    JSON.stringify({ id_externo: `wamid.tel${seqMsg}`, tipo: "texto", texto: "Oi", momento }),
  ]);
  const [{ contato_id }] = await t.sql("select contato_id from public.conversas where id = $1", [
    r.conversa_id,
  ]);
  return { conversa: r.conversa_id, contato: contato_id, mensagem: r.mensagem_id };
}

/**
 * A ficha que já existia com este telefone antes do envio da ficha do WhatsApp sem o 9 (o estado de
 * quem recebeu a v2, com as duas fichas da mesma pessoa): o contato e o identificador gravados
 * direto, sem passar pela entrada (que, com o envio, acharia a outra ficha pela forma canônica), e
 * depois a fala do lead pela registrar_entrada, que acha este identificador exato.
 */
export async function fichaPreexistente(
  t: Banco,
  cx: string,
  telefone: string,
  op: { nome?: string; ha?: string } = {},
): Promise<{ conversa: string; contato: string; mensagem: string }> {
  const [{ id }] = await t.sql(
    "insert into public.contatos (nome_whatsapp, telefone) values ($1, $2) returning id",
    [op.nome ?? "Ana Lima", telefone],
  );
  await t.sql(
    "insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id) values ($1, 'telefone', $2, $3)",
    [id, telefone, cx],
  );
  const w = await leadEscreve(t, cx, telefone, op);
  if (w.contato !== id) throw new Error("a fala do lead não achou a ficha preexistente");
  return w;
}

export interface Entrada {
  ligacao_id: string | null;
  conversa_id: string | null;
  permitida: boolean;
  motivo: string | null;
}

let seqLig = 0;

/** Um id de conversa da ElevenLabs novo. */
export function novoIdConversa(): string {
  seqLig += 1;
  return `conv_tel_${seqLig}_${Date.now()}`;
}

/** A entrada pela telefone_iniciar_entrada (como o servidor, service_role). */
export async function entrada(
  t: Banco,
  c: Cenario,
  numero: string | null,
  op: {
    ext?: string;
    nome?: string | null;
    vinculavel?: boolean;
    chamada?: string | null;
    linha?: string;
  } = {},
): Promise<Entrada & { ext: string }> {
  const ext = op.ext ?? novoIdConversa();
  const [r] = await t.como("service_role", null, (q) =>
    q("select * from public.telefone_iniciar_entrada($1, $2, $3, $4, $5, $6, $7)", [
      op.linha ?? c.linha,
      numero,
      op.nome === undefined ? "Bruno Souza" : op.nome,
      ext,
      c.agente,
      op.chamada ?? null,
      op.vinculavel ?? true,
    ]),
  );
  return { ...(r as Entrada), ext };
}

export interface Saida {
  ligacao_id: string | null;
  id_externo: string | null;
  permitida: boolean;
  motivo: string | null;
}

/** A reserva da saída pela telefone_iniciar_saida (como o servidor, service_role). */
export async function saida(
  t: Banco,
  conversa: string,
  agente: string | null,
  numero: string | null,
  objetivo: string | null = "Retomar o orçamento",
): Promise<Saida> {
  const [r] = await t.como("service_role", null, (q) =>
    q("select * from public.telefone_iniciar_saida($1, $2, $3, $4)", [
      conversa,
      agente,
      objetivo,
      numero,
    ]),
  );
  return r as Saida;
}

/** O pós-chamada pela ligacao_encerrar (como o servidor): concluída, com a duração dada. */
export async function encerrar(
  t: Banco,
  ext: string,
  status: "concluida" | "nao_completada" = "concluida",
  duracao: number | null = 95,
): Promise<Linha> {
  const [r] = await t.como("service_role", null, (q) =>
    q(
      `select * from public.ligacao_encerrar($1, $2::public.ligacao_status, now(), $3, null, null, null, null)`,
      [ext, status, duracao],
    ),
  );
  return r;
}

/** A ligação (as colunas que os testes conferem). */
export async function ligacao(t: Banco, id: string): Promise<Linha> {
  const [l] = await t.sql(
    `select l.*, l.canal::text as canal_txt, l.status::text as status_txt from public.ligacoes l where l.id = $1`,
    [id],
  );
  return l;
}

/** A conversa. */
export async function conversa(t: Banco, id: string): Promise<Linha> {
  const [c] = await t.sql("select * from public.conversas where id = $1", [id]);
  return c;
}

/** Liga o modo teste com a lista dada (números e contatos), como superusuário. */
export async function modoTeste(
  t: Banco,
  lista: { numero?: string; contato?: string }[],
): Promise<void> {
  await t.sql(
    "update public.configuracao set modo_teste = true, modo_teste_desde = now() where id = 1",
  );
  for (const i of lista)
    await t.sql("insert into public.numeros_teste (numero, contato_id) values ($1, $2)", [
      i.numero ?? null,
      i.contato ?? null,
    ]);
}

/** Uma consulta que conta. */
export async function contar(t: Banco, texto: string, params: unknown[] = []): Promise<number> {
  const [{ n }] = await t.sql(`select count(*)::int as n from (${texto}) x`, params);
  return n as number;
}
