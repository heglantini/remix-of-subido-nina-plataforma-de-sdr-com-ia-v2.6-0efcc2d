// @vitest-environment node
// A cópia sem linha de telefone funciona igual a hoje (spec, seção 13, "Um teste
// prova que a cópia sem linha funciona igual a hoje", e seção 15, PR 4). Os quatro envios vêm com a
// estrutura do banco no remix, sem nenhum dado da linha. Cada caso roda o mesmo roteiro em dois
// bancos: o de hoje (a base sem os quatro envios) e o da cópia nova (a base mais os quatro envios),
// os dois virados em cópia (copia-comum.ts) e preparados pela preparar_copia(), e compara passo a
// passo:
// - a preparar_copia(): as contagens do passo 5 do "Depois do remix" e nenhum dado da telefonia;
// - um atendimento comum pelo WhatsApp, pelas funções da fila que o worker chama (o gatilho da
//   entrada, a pegar_rodadas_com_retornos, a nina_marcar_retorno, a concluir_rodada, a pegar_envios
//   e a concluir_envio), com o retorno levado junto da fala do lead;
// - a equipe assume e devolve (devolver_para_nina);
// - o WhatsApp oficial (Meta) sem linha: a fala depois de mais de 24 h reabre a janela e tem resposta;
// - o relógio (o comando do job nina-relogio, a manutencao_nina), que sem linha não acorda o worker.
// No fim de cada roteiro, o banco inteiro (o retrato de copia-comum.ts, com os ids e os momentos
// trocados por marcas) tem de ser o mesmo nos dois, com as tabelas novas vazias e as colunas novas
// das tabelas de hoje com o valor de sem telefonia. Como o retrato apaga a diferença entre dois ids
// e entre dois momentos, os campos que governam os roteiros também são comparados pela linha lógica
// (revisão 1 do PR 4, P4-1): a última fala do lead e a última mensagem da conversa viram a mensagem a
// que apontam (o id_externo, ou o texto), e o retorno marcado vira a hora pedida no horário de
// Brasília e o prazo relativo, antes de o roteiro forçar o vencimento. Antes de comparar, os dois
// bancos têm de ter aplicado as mesmas migrations fora os quatro envios (P4-2). Pula sem os quatro
// envios (NINA_SQL_EXTRA), salvo as sentinelas do comparador e da montagem, que não usam banco.
import { describe, expect, it } from "vitest";

import { montarBase, TEMPO_TESTE, usarBanco, type Banco, type Linha } from "./montar";
import {
  comoDono,
  conferirIgual,
  etapas,
  jobsEsperados,
  precosEsperados,
  preparar,
  relogios,
  retratar,
  virarCopia,
  type Retrato,
} from "./copia-comum";
import {
  contar,
  ENVIO_FICHA_WHATSAPP,
  semTelefonia,
  temFichaWhatsapp,
  temTelefonia,
  TODOS_ENVIOS_TELEFONE,
} from "./telefone-comum";
import { daDistribuicao, ENVIO_DISTRIBUICAO } from "./distribuicao-comum";

const base = await montarBase();
const TEM = temTelefonia(base);
// O banco de comparação não tem telefonia nem os envios que dependem dela.
const baseHoje = TEM
  ? await montarBase({
      semExtra: true,
      filtroMigrations: semTelefonia,
    })
  : base;

/**
 * Os dois bancos aplicaram as mesmas migrations, na mesma ordem, fora os envios conhecidos da
 * telefonia, da ficha do WhatsApp e da distribuição? Devolve o erro de montagem,
 * ou null. Uma migration do Lovable ainda sem cópia na base entra só no banco com os envios (o
 * filtro do banco de hoje só lê a base): sem esta conferência, a diferença dela pareceria regressão
 * da telefonia.
 */
function diferencaDaMontagem(comEnvios: string[], deHoje: string[]): string | null {
  const comuns = comEnvios.filter(
    (a) =>
      !TODOS_ENVIOS_TELEFONE.some((p) => a.includes(p)) &&
      !a.includes(ENVIO_FICHA_WHATSAPP) &&
      !daDistribuicao(a),
  );
  if (JSON.stringify(comuns) === JSON.stringify(deHoje)) return null;
  const so = (a: string[], b: string[]) => a.filter((x) => !b.includes(x)).join(", ") || "nenhuma";
  return (
    "montagem: o banco com os envios e o de hoje não aplicaram as mesmas migrations fora da " +
    `telefonia (só no com os envios: ${so(comuns, deHoje)}; só no de hoje: ${so(deHoje, comuns)}` +
    `${so(comuns, deHoje) === "nenhuma" && so(deHoje, comuns) === "nenhuma" ? "; a ordem muda" : ""}). ` +
    "Uma migration do Lovable ainda sem cópia na base entra só no banco com os envios: copie-a " +
    "para src/test/banco/base/ com o próximo número. É erro de montagem, não regressão da telefonia."
  );
}

if (TEM) {
  const erro = diferencaDaMontagem(base.aplicados, baseHoje.aplicados);
  if (erro) throw new Error(erro);
}

/** As tabelas que os envios criam. Na cópia sem linha, vazias. */
const TABELAS_NOVAS = ["linhas_telefone", "telefone_oposicoes", "distribuicao_nina"];

/** O autor da fala (mensagens.numero_remetente): nulo, '' ou um número na forma canônica. */
const autorDaFala = (v: unknown) =>
  v === null || v === "" || (typeof v === "string" && /^55\d{10,11}$/.test(v));

/**
 * As colunas que os envios acrescentam às tabelas de hoje (seções 5.2, 5.3 e 5.6), com o valor de
 * uma linha sem telefonia: as da ligação (o canal do WhatsApp), as da linha em ligacao_agentes e o
 * destino preso da rodada. Com o envio da ficha do WhatsApp sem o 9 (v2.1), também o autor da fala
 * (mensagens.numero_remetente), que a fala do lead grava sem linha de telefone (uma função confere
 * o valor).
 */
const COLUNAS_NOVAS: Record<string, Record<string, unknown>> = {
  ...(temFichaWhatsapp(base) ? { mensagens: { numero_remetente: autorDaFala } } : {}),
  ligacoes: {
    canal: "whatsapp",
    linha_id: null,
    numero_externo: null,
    id_chamada: null,
    texto_depois: null,
    texto_conexao_id: null,
    texto_numero: null,
    marco_fim_em: null,
  },
  ligacao_agentes: {
    linha_id_externo: null,
    linha_versao_config: 0,
    linha_sincronizado_em: null,
    linha_erro_sincronia: null,
  },
  rodadas: { telefone_conexao_id: null, telefone_numero: null },
};

/** O celular do lead. */
const CEL = "5548988446890";
const REF = "abcdefghij0123456789";

// ---------------------------------------------------------------------------
// ajudantes
// ---------------------------------------------------------------------------

/** Como o servidor (service_role). */
const servidor = (b: Banco, texto: string, params: unknown[] = []) =>
  b.como("service_role", null, (q) => q(texto, params));

const RE_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const RE_MOMENTO = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}(:\d{2})?|Z)$/;

/**
 * O valor sem o que muda de um banco para o outro: ids (uuid) viram "<id>" e momentos viram
 * "<momento>". A ordem e o resto ficam.
 */
function normalizar(v: unknown): unknown {
  if (v instanceof Date) return "<momento>";
  if (typeof v === "string") return RE_MOMENTO.test(v) ? "<momento>" : v.replace(RE_ID, "<id>");
  if (Array.isArray(v)) return v.map(normalizar);
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalizar(x)]));
  return v;
}

/** Uma mensagem da conversa pela linha lógica: a chave é o id_externo ou, sem ele, o texto. */
interface MensagemLogica {
  id: string;
  chave: string;
  direcao: string;
  /** O momento exato, em texto (o Postgres guarda microssegundos; o Date do JS, não). */
  momento: string;
  /** O momento em segundos, para pôr um ponteiro solto entre duas mensagens. */
  segundos: number;
}

/** Os ponteiros da conversa, como o banco os grava (momentos em texto exato). */
interface Ponteiros {
  ultima_do_lead_em: string | null;
  ultima_do_lead_s: number | null;
  ultima_mensagem_id: string | null;
  ultima_mensagem_em: string | null;
  ultima_mensagem_s: number | null;
}

/**
 * Os ponteiros pela mensagem a que apontam, sem id nem momento: o mesmo estado lógico dá o mesmo
 * valor em dois bancos (os ids e os relógios são outros), e dois estados diferentes (a primeira fala
 * ou a última; 25 h antes ou agora) dão valores diferentes. Um momento que não é o de nenhuma
 * mensagem diz entre quais ele fica: o ultima_mensagem_em guarda o momento da bolha da Nina quando
 * ela entrou na fila, e o envio muda o momento dela para a hora em que saiu.
 */
function projetarPonteiros(c: Ponteiros, msgs: MensagemLogica[]) {
  const chaves = (lista: MensagemLogica[]) =>
    lista
      .map((m) => m.chave)
      .sort()
      .join(" + ");
  const doMomento = (momento: string, segundos: number, lista: MensagemLogica[]) => {
    const iguais = lista.filter((m) => m.momento === momento);
    if (iguais.length > 0) return chaves(iguais);
    const antes = lista
      .filter((m) => m.segundos < segundos)
      .sort((a, b) => b.segundos - a.segundos);
    const depois = lista
      .filter((m) => m.segundos > segundos)
      .sort((a, b) => a.segundos - b.segundos);
    if (antes[0] && depois[0]) return `entre ${antes[0].chave} e ${depois[0].chave}`;
    if (antes[0]) return `depois de ${antes[0].chave}`;
    return depois[0] ? `antes de ${depois[0].chave}` : "sem mensagem";
  };
  return {
    ultima_fala:
      c.ultima_do_lead_em === null
        ? null
        : doMomento(
            c.ultima_do_lead_em,
            c.ultima_do_lead_s!,
            msgs.filter((m) => m.direcao === "entrada"),
          ),
    ultima_mensagem:
      c.ultima_mensagem_id === null
        ? null
        : (msgs.find((m) => m.id === c.ultima_mensagem_id)?.chave ?? "fora da conversa"),
    ultima_mensagem_em:
      c.ultima_mensagem_em === null
        ? null
        : doMomento(c.ultima_mensagem_em, c.ultima_mensagem_s!, msgs),
  };
}

/** A linha de uma tabela de hoje sem as colunas novas, que têm de estar com o valor sem telefonia. */
function semColunasNovas(b: Banco, tabela: string, linha: Linha, quando: string): Linha {
  const resto = { ...linha };
  for (const [coluna, vazio] of Object.entries(COLUNAS_NOVAS[tabela] ?? {})) {
    if (!(coluna in resto)) continue; // o banco de hoje
    if (typeof vazio === "function")
      b.ok((vazio as (v: unknown) => boolean)(resto[coluna]), `${quando}: ${tabela}.${coluna}`);
    else b.igual(resto[coluna], vazio, `${quando}: ${tabela}.${coluna}`);
    delete resto[coluna];
  }
  return resto;
}

/**
 * O retrato comparável entre os dois bancos: as tabelas novas (vazias) saem, as colunas novas (sem
 * telefonia) saem, e cada linha é normalizada e reordenada pelo texto (a ordem do retrato passa
 * pelos ids, que mudam de um banco para o outro).
 */
function comparavel(b: Banco, r: Retrato, quando: string): Retrato {
  const linhas: Record<string, Linha[]> = {};
  for (const [tabela, ls] of Object.entries(r.linhas)) {
    if (TABELAS_NOVAS.includes(tabela)) {
      b.igual(ls, [], `${quando}: ${tabela} vazia`);
      continue;
    }
    linhas[tabela] = ls
      .map((l) => normalizar(semColunasNovas(b, tabela, l, quando)))
      .sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
  }
  return { ...r, linhas };
}

/** O banco tem a telefonia (as tabelas novas)? */
async function temTabelasNovas(b: Banco): Promise<boolean> {
  const [{ tem }] = await b.sql(`select to_regclass('public.linhas_telefone') is not null as tem`);
  return tem as boolean;
}

/** Nenhum dado da telefonia: nem linha, nem oposição, nem coluna da linha preenchida. */
async function semDadoDeTelefonia(b: Banco, quando: string): Promise<void> {
  b.igual(
    [
      await contar(b, "select 1 from public.linhas_telefone"),
      await contar(b, "select 1 from public.telefone_oposicoes"),
      await contar(
        b,
        `select 1 from public.ligacao_agentes
          where linha_id_externo is not null or linha_versao_config <> 0
             or linha_sincronizado_em is not null or linha_erro_sincronia is not null`,
      ),
      await contar(
        b,
        "select 1 from public.ligacoes where canal <> 'whatsapp' or linha_id is not null",
      ),
      await contar(b, "select 1 from public.mensagens where conexao_id is null"),
      await contar(
        b,
        "select 1 from public.rodadas where telefone_conexao_id is not null or telefone_numero is not null",
      ),
    ],
    [0, 0, 0, 0, 0, 0],
    `${quando}: linhas, oposições, agentes com a linha, ligações por telefone, bolhas sem conexão, destinos presos`,
  );
}

interface Copia {
  uAdmin: string;
  cx: string;
}

/**
 * A cópia como o remix a entrega, preparada no 1º acesso; a 1ª conta (que vira admin), a conexão
 * do WhatsApp e o onboarding concluído há 1 dia.
 */
async function copiaEmUso(b: Banco, gateway: "evolution" | "meta" = "evolution"): Promise<Copia> {
  await virarCopia(b);
  b.igual(await preparar(b), "preparada", "o 1º acesso prepara a cópia");
  const uAdmin = await b.criarUsuario("admin@copia.teste", "Admin");
  b.igual(
    await b.sql("select user_id, papel::text as papel from public.membros"),
    [{ user_id: uAdmin, papel: "admin" }],
    "a 1ª conta vira admin",
  );
  const oficial = gateway === "meta";
  const [{ id: cx }] = await b.sql(
    `insert into public.conexoes (gateway, nome, id_externo, ativa, status, criado_em, parametros)
     values ($1, 'Conexão de teste', $2, true, 'conectada', now() - interval '1 day', $3::jsonb)
     returning id`,
    [
      gateway,
      oficial ? "106540352242777" : "inst-copia-1",
      JSON.stringify(oficial ? { ligacoes: { situacao: "ativa" } } : {}),
    ],
  );
  await b.sql(
    "update public.configuracao set onboarding_concluido_em = now() - interval '1 day' where id = 1",
  );
  return { uAdmin, cx: cx as string };
}

/**
 * O momento da próxima fala, pelo relógio do banco: o instante atual dele, e sempre depois da última
 * mensagem gravada (1 µs depois dela, se o relógio ainda não passou dela). Duas falas seguidas nunca
 * caem no mesmo instante, e a fala fica depois da bolha da Nina que saiu antes dela, sem esperar o
 * relógio andar e sem relógio simulado (revisão 2 do PR 4, P4-3).
 */
async function proximoMomento(b: Banco): Promise<string> {
  const [{ momento }] = await b.sql(
    `select greatest(clock_timestamp(),
                     coalesce((select max(m.momento) from public.mensagens m), '-infinity')
                       + interval '1 microsecond')::text as momento`,
  );
  return momento as string;
}

/**
 * O lead escreve pelo WhatsApp (registrar_entrada, como o webhook), no momento dado ou, sem ele, no
 * próximo momento do relógio do banco (proximoMomento).
 */
async function leadEscreve(
  b: Banco,
  cx: string,
  idExterno: string,
  texto: string,
  momento?: string,
) {
  const quando = momento ?? (await proximoMomento(b));
  const [r] = await servidor(
    b,
    "select * from public.registrar_entrada($1, $2::jsonb, 'Ana Lima', $3::jsonb)",
    [
      cx,
      JSON.stringify([{ tipo: "telefone", valor: CEL }]),
      JSON.stringify({
        id_externo: idExterno,
        tipo: "texto",
        texto,
        momento: quando,
      }),
    ],
  );
  return r as { mensagem_id: string; conversa_id: string; nova: boolean };
}

/**
 * O estado da conversa pela linha lógica: o que o gatilho da entrada deixou (a espera do lote, 8 s),
 * a janela de 24 h da última fala, e os ponteiros pela mensagem a que apontam (projetarPonteiros).
 */
async function estado(b: Banco, conversa: string): Promise<Linha> {
  const [c] = await b.sql(
    `select modo::text as modo, responder_apos is null as solta,
            responder_apos > now() + interval '7 seconds'
              and responder_apos <= now() + interval '8 seconds' as oito_s,
            responder_apos <= now() + interval '8 seconds' as ate_8_s,
            nao_lidas, ultima_mensagem_preview as previa,
            ultima_do_lead_em > now() - interval '24 hours' as janela_24h,
            ultima_da_nina_em is not null as nina_respondeu,
            ultima_do_lead_em::text as ultima_do_lead_em,
            extract(epoch from ultima_do_lead_em)::float8 as ultima_do_lead_s,
            ultima_mensagem_id, ultima_mensagem_em::text as ultima_mensagem_em,
            extract(epoch from ultima_mensagem_em)::float8 as ultima_mensagem_s
       from public.conversas where id = $1`,
    [conversa],
  );
  const msgs = (await b.sql(
    `select id, coalesce(id_externo, texto, '[' || tipo::text || ']') as chave,
            direcao::text as direcao, momento::text as momento,
            extract(epoch from momento)::float8 as segundos
       from public.mensagens where conversa_id = $1`,
    [conversa],
  )) as MensagemLogica[];
  const resto: Linha = { ...c };
  for (const k of [
    "ultima_do_lead_em",
    "ultima_do_lead_s",
    "ultima_mensagem_id",
    "ultima_mensagem_em",
    "ultima_mensagem_s",
  ])
    delete resto[k];
  return { ...resto, ...projetarPonteiros(c as Ponteiros, msgs) };
}

/**
 * O retorno pela linha lógica: se a hora é a pedida (data e hora no horário de Brasília), o prazo
 * relativo a ela, se é a hora que a nina_marcar_retorno devolveu e se foi marcado agora.
 */
async function retornoLogico(
  b: Banco,
  retorno: string,
  devolvido: unknown,
  pedido: { data: string; hora: string },
): Promise<Linha> {
  const [r] = await b.sql(
    `select tipo::text as tipo, status::text as status, motivo,
            to_char(vence_em at time zone 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') = $3
              as na_hora_pedida,
            (expira_em - vence_em)::text as prazo_depois_da_hora,
            vence_em = $2::timestamptz as igual_ao_devolvido,
            marcado_em > now() - interval '1 minute' and marcado_em <= now() as marcado_agora
       from public.retornos where id = $1`,
    [retorno, devolvido, `${pedido.data} ${pedido.hora}`],
  );
  return r;
}

const vencer = (b: Banco, conversa: string) =>
  b.sql("update public.conversas set responder_apos = now() - interval '1 second' where id = $1", [
    conversa,
  ]);

/** A pegada do laço do worker (pegar_rodadas_com_retornos, uma vaga), sem as colunas novas. */
async function pegar(b: Banco): Promise<Linha[]> {
  return (await servidor(b, "select * from public.pegar_rodadas_com_retornos(1, 1)")).map(
    (r: Linha) => semColunasNovas(b, "rodadas", r, "pegar_rodadas_com_retornos"),
  );
}

async function entradasDa(b: Banco, rodada: string): Promise<string[]> {
  return (
    await b.sql(
      `select texto from public.mensagens where rodada_id = $1 and direcao = 'entrada'
        order by criado_em, texto`,
      [rodada],
    )
  ).map((m: Linha) => m.texto as string);
}

const concluir = (b: Banco, rodada: string, texto: string) =>
  servidor(b, "select public.concluir_rodada($1, $2::jsonb, '[]'::jsonb, 1)", [
    rodada,
    JSON.stringify([{ texto }]),
  ]);

/** O worker envia o que está na fila (pegar_envios e concluir_envio). Devolve o que pegou. */
async function enviarTudo(b: Banco, prefixo: string): Promise<Linha[]> {
  const pegos: Linha[] = [];
  for (let i = 0; i < 20; i++) {
    await b.sql(
      `update public.mensagens set enviar_apos = now() - interval '1 second'
        where direcao = 'saida' and status = 'na_fila'`,
    );
    const env = await servidor(b, "select * from public.pegar_envios(10)");
    if (env.length === 0) return pegos;
    for (const e of env) {
      pegos.push(semColunasNovas(b, "mensagens", e, "pegar_envios"));
      await servidor(b, "select public.concluir_envio($1, $2, null)", [
        e.id,
        `${prefixo}-${pegos.length}`,
      ]);
    }
  }
  throw new Error("enviarTudo: a fila não esvaziou");
}

/**
 * Confere no próprio banco a mensagem da última fala do lead, a da última mensagem da conversa e o
 * momento guardado com ela (o da mensagem; numa bolha da Nina já enviada, o de quando entrou na
 * fila, entre a mensagem anterior e o envio).
 */
async function ponteiros(
  b: Banco,
  conversa: string,
  ultimaFala: string,
  ultimaMensagem: string,
  quando: string,
  ultimaMensagemEm = ultimaMensagem,
): Promise<void> {
  const e = await estado(b, conversa);
  b.igual(
    [e.ultima_fala, e.ultima_mensagem, e.ultima_mensagem_em],
    [ultimaFala, ultimaMensagem, ultimaMensagemEm],
    `${quando}: a última fala, a última mensagem e o momento dela`,
  );
}

type Passos = [string, unknown][];

/**
 * Roda o roteiro nos dois bancos e compara: cada passo anotado, o retrato do fim (o banco inteiro)
 * e, na cópia nova, nenhum dado da telefonia.
 */
async function igualAHoje(
  t: Banco,
  hoje: Banco,
  roteiro: (b: Banco, anota: (nome: string, valor: unknown) => void) => Promise<void>,
): Promise<Passos> {
  const rodar = async (b: Banco, nome: string) => {
    const passos: Passos = [];
    await roteiro(b, (passo, valor) => passos.push([passo, normalizar(valor)]));
    const retrato = comparavel(b, await retratar(b), `${nome}, no fim`);
    return { passos, retrato };
  };
  b0(await temTabelasNovas(hoje), false, "o banco de hoje não tem a telefonia");
  b0(await temTabelasNovas(t), true, "a cópia nova tem a telefonia");
  const antes = await rodar(hoje, "hoje");
  const depois = await rodar(t, "com os envios");
  t.igual(
    depois.passos.map(([p]) => p),
    antes.passos.map(([p]) => p),
    "os mesmos passos",
  );
  for (let i = 0; i < antes.passos.length; i++)
    t.igual(depois.passos[i]![1], antes.passos[i]![1], `passo "${antes.passos[i]![0]}"`);
  conferirIgual(t, depois.retrato, antes.retrato, "o banco no fim");
  await semDadoDeTelefonia(t, "no fim");
  return depois.passos;
}

function b0(veio: unknown, esperado: unknown, msg: string): void {
  if (veio !== esperado)
    throw new Error(`${msg}: veio ${String(veio)}, esperava ${String(esperado)}`);
}

// ---------------------------------------------------------------------------

describe.skipIf(!TEM)(
  "banco: a cópia sem linha de telefone, igual a hoje",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);
    const hoje = usarBanco(baseHoje);

    it("só entram as tabelas da telefonia e da distribuição e as colunas previstas nas tabelas anteriores", async () => {
      const colunas = async (b: Banco) =>
        (
          await b.sql(
            `select table_name as tabela, column_name as coluna from information_schema.columns
            where table_schema = 'public' order by 1, 2`,
          )
        ).map((l: Linha) => `${l.tabela}.${l.coluna}`);
      const de = await colunas(hoje);
      const novas = (await colunas(t)).filter((c) => !de.includes(c));
      const tabelasDeHoje = new Set(de.map((c) => c.split(".")[0]));
      t.igual(
        [
          ...new Set(novas.map((c) => c.split(".")[0]).filter((x) => !tabelasDeHoje.has(x!))),
        ].sort(),
        [...TABELAS_NOVAS].sort(),
        "as tabelas novas",
      );
      t.igual(
        novas.filter((c) => tabelasDeHoje.has(c.split(".")[0]!)).sort(),
        Object.entries(COLUNAS_NOVAS)
          .flatMap(([tabela, cols]) => Object.keys(cols).map((c) => `${tabela}.${c}`))
          .sort(),
        "as colunas novas das tabelas de hoje",
      );
      t.igual(
        (await colunas(t)).filter((c) => de.includes(c)).length,
        de.length,
        "nenhuma coluna de hoje sai",
      );
    });

    it("preparar_copia: a cópia nasce com as contagens do passo 5, igual à de hoje, e sem nenhum dado da telefonia; a 2ª chamada dá pronta", async () => {
      await igualAHoje(t, hoje, async (b, anota) => {
        await virarCopia(b);
        const vazia = await retratar(b);
        b.igual(
          Object.entries(vazia.linhas)
            .filter(([, ls]) => ls.length > 0)
            .map(([tabela]) => tabela),
          [],
          "a cópia sem linhas",
        );
        b.igual(
          [vazia.gatilhosAuth, vazia.tempoReal, vazia.relogio],
          [[], [], []],
          "e sem o resto",
        );
        anota("1ª chamada", await preparar(b));
        anota("etapas", await etapas(b));
        anota("configuracao", await contar(b, "select 1 from public.configuracao"));
        anota("ia_precos", await contar(b, "select 1 from public.ia_precos"));
        const r = await retratar(b);
        anota("gatilhos em auth.users", r.gatilhosAuth);
        anota("tempo real", r.tempoReal);
        anota("jobs", await relogios(b));
        // as contagens do passo 5 do "Depois do remix" (regras do projeto), nos dois bancos
        b.igual(
          await etapas(b),
          ["novo", "em_qualificacao", "qualificado", "em_negociacao", "ganho", "perdido"],
          "6 etapas",
        );
        b.igual(await contar(b, "select 1 from public.configuracao"), 1, "1 linha em configuracao");
        b.igual(
          await contar(b, "select 1 from public.ia_precos"),
          await precosEsperados(b),
          "os preços",
        );
        b.igual(r.gatilhosAuth, ["membros_primeira_conta"], "o gatilho da 1ª conta");
        b.igual(r.tempoReal.length, 9, "9 tabelas no tempo real");
        b.ok(
          !r.tempoReal.some((x) => TABELAS_NOVAS.some((n) => x === `public.${n}`)),
          "nenhuma tabela da telefonia ou da distribuição no tempo real",
        );
        b.igual(await relogios(b), await jobsEsperados(b), "os jobs nina-relogio e nina-retornos");
        anota("2ª chamada", await preparar(b));
        const u = await b.criarUsuario("primeira@copia.teste", "Primeira");
        anota(
          "a 1ª conta",
          (await b.sql("select user_id, papel::text as papel from public.membros")).map(
            (m: Linha) => [m.user_id === u, m.papel],
          ),
        );
      });
      t.igual(await preparar(t), "pronta", "a 3ª chamada, na cópia nova");
      t.igual(await precosEsperados(t), 37, "os 37 preços do passo 5");
    });

    it("atendimento comum pelo WhatsApp: o lote, a rodada, o retorno marcado pela Nina, a resposta e o envio, e o retorno levado junto da fala do lead, como hoje", async () => {
      const passos = await igualAHoje(t, hoje, async (b, anota) => {
        const c = await copiaEmUso(b);
        // o lote: a 1ª fala arma 8 s, a 2ª renova
        const e1 = await leadEscreve(b, c.cx, "wamid.copia-1", "Oi");
        const conv = e1.conversa_id;
        anota("a 1ª entrada", [e1.nova, await estado(b, conv)]);
        await ponteiros(b, conv, "wamid.copia-1", "wamid.copia-1", "a 1ª entrada");
        const e2 = await leadEscreve(b, c.cx, "wamid.copia-2", "Quero um orçamento");
        anota("a 2ª entrada", [e2.nova, e2.conversa_id === conv, await estado(b, conv)]);
        await ponteiros(b, conv, "wamid.copia-2", "wamid.copia-2", "a 2ª entrada renova");
        anota("antes dos 8 s", await pegar(b));
        await vencer(b, conv);
        const rs = await pegar(b);
        anota("a rodada", rs);
        b.igual(rs.length, 1, "uma rodada");
        const rodada = rs[0]!.id as string;
        b.igual(rs[0]!.conversa_id, conv, "da conversa do lead");
        anota("as entradas da rodada", await entradasDa(b, rodada));
        b.igual(await entradasDa(b, rodada), ["Oi", "Quero um orçamento"], "as duas entradas");
        // a Nina marca um retorno para amanhã às 10h (a nina_marcar_retorno pergunta à
        // rodada_tem_fala_do_lead) e responde
        const [{ data }] = await b.sql(
          "select to_char((now() at time zone 'America/Sao_Paulo')::date + 1, 'YYYY-MM-DD') as data",
        );
        const [m] = await servidor(
          b,
          "select public.nina_marcar_retorno($1, $2::date, $3::time, $4) as r",
          [rodada, data, "10:00", "Retomar o orçamento"],
        );
        anota("marcar o retorno", m.r);
        b.igual(m.r.ok, true, "o retorno marcado");
        const retorno = m.r.retorno_id as string;
        // a hora pedida e o prazo, antes de o roteiro forçar o vencimento
        const marcado = await retornoLogico(b, retorno, m.r.vence_em, { data, hora: "10:00" });
        anota("o retorno marcado", marcado);
        b.igual(
          [marcado.tipo, marcado.status, marcado.motivo, marcado.na_hora_pedida],
          ["retorno", "pendente", "Retomar o orçamento", true],
          "amanhã às 10h, no horário de Brasília",
        );
        b.igual(
          [marcado.prazo_depois_da_hora, marcado.igual_ao_devolvido, marcado.marcado_agora],
          ["03:00:00", true, true],
          "o prazo de 3 h depois da hora, a hora devolvida e marcado agora",
        );
        await concluir(b, rodada, "Oi, Ana! Te mando o orçamento amanhã às 10h.");
        anota("a fila do envio", await enviarTudo(b, "wamid.saida-a"));
        anota("depois da resposta", await estado(b, conv));
        await ponteiros(
          b,
          conv,
          "wamid.copia-2",
          "wamid.saida-a-1",
          "depois da resposta",
          "entre wamid.copia-2 e wamid.saida-a-1",
        );
        // o retorno vence (marcado há 1 dia); o lead escreve bem na hora: uma rodada só, com a fala
        // e o retorno levado junto
        await b.sql(
          `update public.retornos set vence_em = now() - interval '1 minute',
                expira_em = now() + interval '1 hour', marcado_em = now() - interval '1 day'
          where id = $1`,
          [retorno],
        );
        const e3 = await leadEscreve(b, c.cx, "wamid.copia-3", "Oi, voltei");
        anota("a 3ª entrada", [e3.conversa_id === conv, await estado(b, conv)]);
        await ponteiros(b, conv, "wamid.copia-3", "wamid.copia-3", "a 3ª entrada renova");
        anota("o retorno espera o lote", await pegar(b));
        await vencer(b, conv);
        const rs2 = await pegar(b);
        anota("a rodada mista", rs2);
        b.igual(rs2.length, 1, "uma rodada");
        b.igual(rs2[0]!.retorno_id, retorno, "leva o retorno junto");
        anota("as entradas da mista", await entradasDa(b, rs2[0]!.id as string));
        await concluir(b, rs2[0]!.id as string, "Segue o orçamento, Ana.");
        anota("a fila do envio da mista", await enviarTudo(b, "wamid.saida-b"));
        anota("depois da mista", await estado(b, conv));
        await ponteiros(
          b,
          conv,
          "wamid.copia-3",
          "wamid.saida-b-1",
          "depois da mista",
          "entre wamid.copia-3 e wamid.saida-b-1",
        );
        anota(
          "o retorno no fim",
          await b.sql(
            "select status::text as status, tentativas from public.retornos where id = $1",
            [retorno],
          ),
        );
        anota(
          "as mensagens no fim",
          await b.sql(
            `select direcao::text as direcao, origem::text as origem, tipo::text as tipo, status::text as status,
                  texto, rodada_id is not null as na_rodada
             from public.mensagens where conversa_id = $1 order by criado_em, direcao, texto`,
            [conv],
          ),
        );
      });
      const nomes = passos.map(([p]) => p);
      t.ok(nomes.includes("a rodada mista"), "o roteiro chegou ao fim");
    });

    it("a equipe assume e devolve: a fala do lead sem resposta arma a Nina e entra na rodada, como hoje", async () => {
      await igualAHoje(t, hoje, async (b, anota) => {
        const c = await copiaEmUso(b);
        const e1 = await leadEscreve(b, c.cx, "wamid.copia-d1", "Oi");
        const conv = e1.conversa_id;
        await b.como("authenticated", c.uAdmin, (q) =>
          q("select public.assumir_conversa($1)", [conv]),
        );
        anota("assumida", await estado(b, conv));
        await leadEscreve(b, c.cx, "wamid.copia-d2", "Tem alguém aí?");
        anota("com a equipe, a entrada não arma", await estado(b, conv));
        await ponteiros(b, conv, "wamid.copia-d2", "wamid.copia-d2", "com a equipe");
        b.igual((await estado(b, conv)).solta, true, "não arma com a equipe");
        await b.como("authenticated", c.uAdmin, (q) =>
          q("select public.devolver_para_nina($1)", [conv]),
        );
        const depois = await estado(b, conv);
        anota("devolvida", depois);
        b.igual([depois.modo, depois.solta, depois.ate_8_s], ["nina", false, true], "arma a Nina");
        await vencer(b, conv);
        const rs = await pegar(b);
        anota("a rodada", rs);
        b.igual(rs.length, 1, "uma rodada");
        anota("as entradas da rodada", await entradasDa(b, rs[0]!.id as string));
        await concluir(b, rs[0]!.id as string, "Oi, Ana! Estou aqui.");
        anota("a fila do envio", await enviarTudo(b, "wamid.saida-d"));
        anota("no fim", await estado(b, conv));
        await ponteiros(
          b,
          conv,
          "wamid.copia-d2",
          "wamid.saida-d-1",
          "no fim",
          "entre wamid.copia-d2 e wamid.saida-d-1",
        );
      });
    });

    it("WhatsApp oficial (Meta) sem linha: a fala depois de mais de 24 h é a última fala, reabre a janela, move a última mensagem e tem resposta, como hoje", async () => {
      await igualAHoje(t, hoje, async (b, anota) => {
        const c = await copiaEmUso(b, "meta");
        // a fala de ontem, há 25 h pelo relógio do banco: a janela da oficial está fechada
        const [{ ontem }] = await b.sql("select (now() - interval '25 hours')::text as ontem");
        const e1 = await leadEscreve(b, c.cx, "wamid.meta-1", "Oi", ontem as string);
        const conv = e1.conversa_id;
        const fechada = await estado(b, conv);
        anota("a fala de ontem", fechada);
        b.igual(fechada.janela_24h, false, "a janela fechada");
        await ponteiros(b, conv, "wamid.meta-1", "wamid.meta-1", "a fala de ontem");
        await vencer(b, conv);
        const fora = await pegar(b);
        anota("com a janela fechada", fora);
        b.igual(fora, [], "fora da janela, a Nina não responde");
        // a fala nova, agora: é a última fala, a janela reabre e a última mensagem é ela
        const e2 = await leadEscreve(b, c.cx, "wamid.meta-2", "Voltei, ainda tem horário?");
        b.igual(e2.conversa_id, conv, "a mesma conversa");
        const aberta = await estado(b, conv);
        anota("a fala nova", aberta);
        b.igual(aberta.janela_24h, true, "a janela reaberta");
        await ponteiros(b, conv, "wamid.meta-2", "wamid.meta-2", "a fala nova");
        await vencer(b, conv);
        const rs = await pegar(b);
        anota("a rodada", rs);
        b.igual(rs.length, 1, "a rodada sai");
        const rodada = rs[0]!.id as string;
        const entradas = await entradasDa(b, rodada);
        anota("as entradas da rodada", entradas);
        b.ok(entradas.includes("Voltei, ainda tem horário?"), "com a fala nova");
        // a Nina marca um retorno para daqui a 2 h: na oficial, o limite vem da última fala
        // (ultima_do_lead_em + 23 h 50), e a fala de ontem o recusaria
        const [q] = await b.sql(
          `select to_char(x at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') as data,
                  to_char(x at time zone 'America/Sao_Paulo', 'HH24:MI') as hora
             from (select now() + interval '2 hours' as x) s`,
        );
        const [m] = await servidor(
          b,
          "select public.nina_marcar_retorno($1, $2::date, $3::time, $4) as r",
          [rodada, q.data, q.hora, "Confirmar o horário"],
        );
        anota("marcar o retorno", m.r);
        b.igual(m.r.ok, true, "dentro das 24 h da fala nova");
        const marcado = await retornoLogico(b, m.r.retorno_id as string, m.r.vence_em, q);
        anota("o retorno marcado", marcado);
        b.igual(
          [marcado.na_hora_pedida, marcado.prazo_depois_da_hora, marcado.igual_ao_devolvido],
          [true, "03:00:00", true],
          "a hora pedida e o prazo de 3 h",
        );
        await concluir(b, rodada, "Tem sim, Ana! Te confirmo daqui a pouco.");
        const env = await enviarTudo(b, "wamid.saida-m");
        anota("a fila do envio", env);
        b.igual(env.length, 1, "a resposta sai");
        const fim = await estado(b, conv);
        anota("no fim", fim);
        b.igual([fim.janela_24h, fim.nina_respondeu], [true, true], "a janela e a resposta");
        await ponteiros(
          b,
          conv,
          "wamid.meta-2",
          "wamid.saida-m-1",
          "no fim",
          "entre wamid.meta-2 e wamid.saida-m-1",
        );
        anota(
          "as mensagens no fim",
          await b.sql(
            `select direcao::text as direcao, status::text as status, texto,
                    rodada_id is not null as na_rodada
               from public.mensagens where conversa_id = $1 order by criado_em, direcao, texto`,
            [conv],
          ),
        );
      });
    });

    it("o relógio: sem linha, o nina-relogio (manutencao_nina) não acorda o worker, nem com as ligações pelo WhatsApp; a ligação presa acorda, como hoje", async () => {
      await igualAHoje(t, hoje, async (b, anota) => {
        const c = await copiaEmUso(b, "meta");
        b.igual(
          await servidor(b, "select public.motor_endereco_edge($1) as r", [REF]),
          [{ r: true }],
          "o endereço do motor",
        );
        await b.sql("update public.motor set tocado_em = null");
        const toques = () => contar(b, "select 1 from net.http_request_queue");
        const [job] = (await relogios(b)).filter((j: Linha) => j.jobname === "nina-relogio");
        b.igual(job?.command, "select public.manutencao_nina()", "o comando do nina-relogio");
        const relogio = () => comoDono(b, job!.command as string);
        await relogio();
        anota("a cópia parada", await toques());
        b.igual(await toques(), 0, "a cópia parada não acorda o worker");
        // as ligações pelo WhatsApp em uso: o agente que atende, uma ligação concluída e o lead
        const [{ id: agente }] = await b.sql(
          "insert into public.ligacao_agentes (nome, atende, id_externo, duracao_max_s) values ('Nina', true, 'agent_wa_copia', 600) returning id",
        );
        const ligar = async (ext: string, ha: string) => {
          const [{ momento }] = await b.sql(`select (now() - interval '${ha}')::text as momento`);
          const [r] = await servidor(
            b,
            "select * from public.ligacao_iniciar($1, $2::jsonb, 'Ana Lima', $3, $4, 'entrada', $5, true)",
            [c.cx, JSON.stringify([{ tipo: "telefone", valor: CEL }]), ext, agente, momento],
          );
          b.igual(r.permitida, true, `a ligação ${ext}`);
          return r.ligacao_id as string;
        };
        await ligar("conv_copia_1", "10 minutes");
        await servidor(
          b,
          "select * from public.ligacao_encerrar('conv_copia_1', 'concluida', now(), 120, 'end_call', 'ok', '[]'::jsonb, 5)",
        );
        await leadEscreve(b, c.cx, "wamid.copia-r1", "Obrigada pela ligação");
        await relogio();
        anota("com as ligações pelo WhatsApp", await toques());
        b.igual(await toques(), 0, "sem ligação presa, não acorda");
        // a ligação presa (em andamento há mais de 2 min): o relógio acorda o worker, como hoje
        await ligar("conv_copia_2", "5 minutes");
        await relogio();
        anota("com a ligação presa", await toques());
        b.igual(await toques(), 1, "a ligação presa acorda");
        anota(
          "as ligações",
          (await b.sql("select * from public.ligacoes order by iniciada_em")).map((l: Linha) =>
            semColunasNovas(b, "ligacoes", l, "ligações"),
          ),
        );
        b.igual(
          (await b.sql("select url from net.http_request_queue")).map((r: Linha) => r.url),
          [`https://${REF}.supabase.co/functions/v1/nina-worker`],
          "um toque, na nina-worker",
        );
      });
    });
  },
);

// ---------------------------------------------------------------------------
// sentinelas (sem banco): o comparador não pode voltar a apagar a diferença entre dois horários ou
// dois ponteiros, e a montagem diferente é erro de montagem

describe("banco: a cópia sem linha, as sentinelas do comparador e da montagem", () => {
  const msg = (id: string, chave: string, momento: string, segundos: number): MensagemLogica => ({
    id,
    chave,
    direcao: "entrada",
    momento,
    segundos,
  });
  const conversa = (fala: MensagemLogica, ultima: MensagemLogica): Ponteiros => ({
    ultima_do_lead_em: fala.momento,
    ultima_do_lead_s: fala.segundos,
    ultima_mensagem_id: ultima.id,
    ultima_mensagem_em: ultima.momento,
    ultima_mensagem_s: ultima.segundos,
  });

  it("o comparador: a última fala de 25 h antes e o ponteiro na primeira mensagem não dão igual; o mesmo estado com outros ids e outro relógio dá igual", () => {
    // um banco: a fala de ontem e a de agora, 25 h depois
    const a1 = msg(
      "11111111-1111-4111-8111-111111111111",
      "wamid.1",
      "2026-12-02 08:00:00.123456+00",
      1_000,
    );
    const a2 = msg(
      "22222222-2222-4222-8222-222222222222",
      "wamid.2",
      "2026-12-03 09:00:00.654321+00",
      91_000,
    );
    const certa = normalizar(projetarPonteiros(conversa(a2, a2), [a1, a2]));
    expect(certa).toEqual({
      ultima_fala: "wamid.2",
      ultima_mensagem: "wamid.2",
      ultima_mensagem_em: "wamid.2",
    });
    // o gatilho que não renova a última fala, ou não move o ponteiro: diferente
    expect(normalizar(projetarPonteiros(conversa(a1, a2), [a1, a2]))).not.toEqual(certa);
    expect(normalizar(projetarPonteiros(conversa(a2, a1), [a1, a2]))).not.toEqual(certa);
    // o horário que não é o de nenhuma fala (1 microssegundo depois, ou 25 h antes): diferente, e
    // os dois diferentes entre si
    const solta = (momento: string, segundos: number) =>
      normalizar(
        projetarPonteiros(
          { ...conversa(a2, a2), ultima_do_lead_em: momento, ultima_do_lead_s: segundos },
          [a1, a2],
        ),
      );
    const quase = solta("2026-12-03 09:00:00.654322+00", 91_000.000001);
    const longe = solta("2026-12-01 07:00:00+00", -89_000);
    const meio = solta("2026-12-02 20:00:00+00", 44_200);
    expect([quase, meio, longe].map((x) => (x as { ultima_fala: string }).ultima_fala)).toEqual([
      "depois de wamid.2",
      "entre wamid.1 e wamid.2",
      "antes de wamid.1",
    ]);
    expect(quase).not.toEqual(certa);
    expect(meio).not.toEqual(certa);
    expect(longe).not.toEqual(certa);
    // o mesmo estado lógico no outro banco: outros ids e outro relógio
    const b1 = msg(
      "33333333-3333-4333-8333-333333333333",
      "wamid.1",
      "2026-12-02 08:00:01.5+00",
      1_001.5,
    );
    const b2 = msg(
      "44444444-4444-4444-8444-444444444444",
      "wamid.2",
      "2026-12-03 09:00:01.7+00",
      91_001.7,
    );
    expect(normalizar(projetarPonteiros(conversa(b2, b2), [b1, b2]))).toEqual(certa);
  });

  it("a montagem recusa uma migration comum ausente ou fora de ordem e aceita os envios da telefonia e seus dependentes", () => {
    const hojeArqs = ["0076_nina_x.sql", "0077_nina_y.sql"];
    const envios = [...TODOS_ENVIOS_TELEFONE, ENVIO_FICHA_WHATSAPP].map(
      (e, i) => `${80 + i}_${e}.sql`,
    );
    envios.push(ENVIO_DISTRIBUICAO);
    expect(diferencaDaMontagem([...hojeArqs, ...envios], hojeArqs)).toBeNull();
    expect(diferencaDaMontagem([...hojeArqs, "0000_nina_z.sql", ...envios], hojeArqs)).toMatch(
      /só no com os envios: 0000_nina_z\.sql; só no de hoje: nenhuma\).*erro de montagem, não regressão da telefonia/,
    );
    expect(diferencaDaMontagem([...envios, ...hojeArqs].reverse(), hojeArqs)).toMatch(
      /a ordem muda/,
    );
  });
});
