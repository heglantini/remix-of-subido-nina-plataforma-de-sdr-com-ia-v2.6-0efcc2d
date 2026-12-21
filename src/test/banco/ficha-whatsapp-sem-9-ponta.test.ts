// @vitest-environment node
// A ficha do WhatsApp sem o 9 (envio nina_ficha_whatsapp_sem_9) de ponta a ponta nos 4 gateways,
// pelo caminho de produção (P2 da 10ª revisão do Sol no PR #75):
// - a mensagem do lead entra pelo webhook de verdade de cada gateway (processarWebhook: o token da URL
//   ou a assinatura do corpo, a tradução do adaptador, o bruto em eventos_webhook e o registrarEntrada
//   com os ids normalizados: a Z-API manda o LID com "@lid", e o webhook o grava sem);
// - o "lido" e a resposta saem pelo worker de verdade (rodarCiclo: a rodada pega a conversa, marca o
//   lido e o digitando pelo adaptador, a Nina responde e o envio sai pelo adaptador), com o gateway
//   como dublê (o fetch falso guarda cada pedido e responde como o gateway).
// Só ficam dublados os módulos que não decidem o destino: a conexão decifrada (carregarConexao e
// conexaoAtiva: o teste não tem a chave da cifra), a chave e o modelo da IA (a resposta é fixa) e o
// histórico que vai ao modelo (o PostgREST falso não tem o `or` da leitura dele). Até a 9ª revisão,
// estes testes gravavam a tradução direto e chamavam o envio e o lido com o destino passado à mão.
import { MockLanguageModelV4 } from "ai/test";
import { createHmac } from "node:crypto";
import { afterEach, describe, it, vi } from "vitest";

import { rodarCiclo } from "@/features/mensageria/nucleo/ciclo.server";
import type { ConexaoServidor } from "@/features/mensageria/nucleo/tipos";
import { processarWebhook } from "@/features/mensageria/nucleo/webhook.server";

import { montarBase, TEMPO_TESTE, usarBanco, type Banco, type Linha } from "./montar";
import { clienteFalso } from "./postgrest-falso";
import {
  cenario,
  contar,
  encerrar,
  entrada,
  ENVIO_FICHA_WHATSAPP,
  temFichaWhatsapp,
  temTelefonia,
  type Cenario,
} from "./telefone-comum";

const estado = vi.hoisted(() => ({
  admin: null as unknown,
  /** As conexões decifradas (o que o carregarConexao devolveria), pelo id. */
  conexoes: new Map<string, unknown>(),
  /** A conexão ativa (a última que o teste pôs no lugar). */
  ativa: null as string | null,
  modelo: null as unknown,
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return estado.admin;
  },
}));
vi.mock("@/features/mensageria/nucleo/conexoes.server", async (original) => ({
  ...(await original<typeof import("@/features/mensageria/nucleo/conexoes.server")>()),
  carregarConexao: async (id: string) => estado.conexoes.get(id) ?? null,
  conexaoAtiva: async () => (estado.ativa ? (estado.conexoes.get(estado.ativa) ?? null) : null),
  lerChaveIA: async () => ({
    id: CHAVE_IA,
    provedor: "anthropic",
    modelo: "claude-haiku-5-5",
    workspace_id: null,
    chave: "sk-de-teste",
  }),
}));
vi.mock("@/features/mensageria/ia/historico.server", async (original) => ({
  ...(await original<typeof import("@/features/mensageria/ia/historico.server")>()),
  carregarHistorico: async () => [],
}));
vi.mock("@/features/mensageria/ia/modelo.server", () => ({
  criarModelo: () => estado.modelo,
  opcoesDoProvedor: () => ({}),
}));

const CHAVE_IA = "00000000-0000-4000-8000-0000000000c1";
const base = await montarBase();
const TEM = temTelefonia(base) && temFichaWhatsapp(base);
const semFicha = TEM
  ? await montarBase({
      semExtra: true,
      filtroMigrations: (nome) => !nome.includes(ENVIO_FICHA_WHATSAPP),
    })
  : base;

const CEL = "5548988446890"; // o celular na forma canônica (55 + DDD + 9 + 8 dígitos)
const CEL_ANTIGO = "554888446890"; // o mesmo celular sem o 9, como o WhatsApp o guarda
const OUTRO = "5548977776666"; // outra pessoa
const JID = `${CEL_ANTIGO}@s.whatsapp.net`;
const RESPOSTA = "Oi, Ana!";

afterEach(() => vi.unstubAllGlobals());

type Pedido = { url: string; corpo: Record<string, unknown> };
type Nome = "evolution" | "zapi" | "meta" | "zernio";

interface Gateway {
  servidor: (id: string) => ConexaoServidor;
  /** O começo da URL dos pedidos ao gateway (o resto vai ao dublê do motor). */
  host: string;
  /** O webhook da mensagem do lead (o número como o WhatsApp o guarda). */
  webhook: (numero: string, idMsg: string) => unknown;
  /** O pedido do webhook, com o token da URL ou a assinatura do corpo. */
  pedido: (cx: string, corpo: string) => Request;
  resposta: () => Response;
  /** O pedido ao gateway, lido: "o que é:o alvo" (o número, o JID, o wamid ou a conversa). */
  ler: (p: Pedido) => string;
}

const URL_SITE = "https://nina.exemplo.com.br/api/public/whatsapp";
const JSON_CT = { "content-type": "application/json" };
const hmac = (segredo: string, corpo: string) =>
  createHmac("sha256", segredo).update(corpo).digest("hex");

const GATEWAYS: Record<Nome, Gateway> = {
  evolution: {
    servidor: (id) => ({
      id,
      gateway: "evolution",
      id_externo: "vendas-01",
      parametros: { serverUrl: "https://evo.exemplo.com.br" },
      segredos: { apiKey: "chave-de-exemplo", tokenUrl: "tok-url-de-exemplo" },
      oficial: false,
    }),
    host: "https://evo.exemplo.com.br/",
    webhook: (numero, idMsg) => ({
      event: "messages.upsert",
      instance: "vendas-01",
      data: {
        key: { remoteJid: `${numero}@s.whatsapp.net`, fromMe: false, id: idMsg },
        pushName: "Ana",
        message: { conversation: "Oi, liguei agora há pouco" },
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
    }),
    pedido: (cx, corpo) =>
      new Request(`${URL_SITE}/evolution/${cx}?t=tok-url-de-exemplo`, {
        method: "POST",
        body: corpo,
        headers: JSON_CT,
      }),
    resposta: () => new Response(JSON.stringify({ key: { id: "ENVF9" } }), { status: 201 }),
    ler: (p) => {
      const lidas = p.corpo["readMessages"] as { remoteJid?: string }[] | undefined;
      const alvo = p.corpo["number"] ?? lidas?.[0]?.remoteJid;
      return `${p.url.split("/").slice(-2, -1)[0]}:${String(alvo)}`;
    },
  },
  zapi: {
    servidor: (id) => ({
      id,
      gateway: "zapi",
      id_externo: "INST123",
      parametros: {},
      segredos: {
        instanceToken: "tok-instancia-x",
        clientToken: "cli-token-y",
        tokenUrl: "url-token-z",
      },
      oficial: false,
    }),
    host: "https://api.z-api.io/",
    webhook: (numero, idMsg) => ({
      type: "ReceivedCallback",
      instanceId: "INST123",
      messageId: idMsg,
      phone: numero,
      senderLid: "81896604192873@lid",
      fromMe: false,
      momment: Date.now(),
      status: "RECEIVED",
      chatName: "Ana",
      senderName: "Ana",
      isGroup: false,
      isNewsletter: false,
      isEdit: false,
      waitingMessage: false,
      isStatusReply: false,
      broadcast: false,
      text: { message: "Oi, liguei agora há pouco" },
    }),
    pedido: (cx, corpo) =>
      new Request(`${URL_SITE}/zapi/${cx}?t=url-token-z`, {
        method: "POST",
        body: corpo,
        headers: JSON_CT,
      }),
    resposta: () =>
      new Response(JSON.stringify({ zaapId: "Z1", messageId: "M1", id: "M1" }), { status: 200 }),
    ler: (p) => `${p.url.split("?")[0]!.split("/").at(-1)}:${String(p.corpo["phone"])}`,
  },
  meta: {
    servidor: (id) => ({
      id,
      gateway: "meta",
      id_externo: "106540352242555",
      parametros: { phoneId: "106540352242555" },
      segredos: { token: "TOKEN_DE_TESTE", appSecret: "SEGREDO", verifyToken: "VERIFICA" },
      oficial: true,
    }),
    host: "https://graph.facebook.com/",
    webhook: (numero, idMsg) => ({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "WABA",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: {
                  display_phone_number: "554830000000",
                  phone_number_id: "106540352242555",
                },
                contacts: [{ profile: { name: "Ana" }, wa_id: numero, user_id: "BR.f9e2e0001" }],
                messages: [
                  {
                    from: numero,
                    from_user_id: "BR.f9e2e0001",
                    id: idMsg,
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: "text",
                    text: { body: "Oi, liguei agora há pouco" },
                  },
                ],
              },
            },
          ],
        },
      ],
    }),
    pedido: (cx, corpo) =>
      new Request(`${URL_SITE}/meta/${cx}`, {
        method: "POST",
        body: corpo,
        headers: { ...JSON_CT, "x-hub-signature-256": `sha256=${hmac("SEGREDO", corpo)}` },
      }),
    resposta: () =>
      new Response(JSON.stringify({ messages: [{ id: "wamid.ENVF9" }] }), { status: 200 }),
    ler: (p) =>
      p.corpo["status"] === "read"
        ? `lida:${String(p.corpo["message_id"])}`
        : `${String(p.corpo["type"])}:${String(p.corpo["to"] ?? p.corpo["recipient"])}`,
  },
  zernio: {
    servidor: (id) => ({
      id,
      gateway: "zernio",
      id_externo: "acc_f9",
      parametros: {},
      segredos: { apiKey: "sk_chave_de_teste_0000", webhookSecret: "segredo" },
      oficial: true,
    }),
    host: "https://zernio.com/",
    webhook: (numero, idMsg) => ({
      id: `evt-${idMsg}`,
      event: "message.received",
      timestamp: new Date().toISOString(),
      account: { accountId: "acc_f9", profileId: "prof_1" },
      conversation: { id: "conv_f9", participantId: numero, participantName: "Ana" },
      message: {
        id: idMsg,
        conversationId: "conv_f9",
        platform: "whatsapp",
        platformMessageId: idMsg,
        direction: "incoming",
        attachments: [],
        sender: { id: numero, phoneNumber: `+${numero}`, name: "Ana" },
        sentAt: new Date().toISOString(),
        text: "Oi, liguei agora há pouco",
      },
    }),
    pedido: (cx, corpo) =>
      new Request(`${URL_SITE}/zernio/${cx}`, {
        method: "POST",
        body: corpo,
        headers: { ...JSON_CT, "x-zernio-signature": hmac("segredo", corpo) },
      }),
    resposta: () =>
      new Response(JSON.stringify({ data: { messageId: "wamid.ENVF9" } }), { status: 200 }),
    ler: (p) => {
      const m = /\/conversations\/([^/]+)\/([^/?]+)/.exec(p.url);
      return m ? `${m[2]}:${m[1]}` : p.url;
    },
  },
};

/** A conexão do gateway, ativa: a Meta do cenário ou uma nova no lugar da ativa. */
async function conexaoDo(b: Banco, c: Cenario, nome: Nome): Promise<string> {
  let id = c.cx;
  if (nome !== "meta") {
    await b.sql("update public.conexoes set ativa = false where ativa");
    const [nova] = await b.sql(
      `insert into public.conexoes (gateway, nome, id_externo, ativa, status)
       values ($1, 'Conexão de teste', $2, true, 'conectada') returning id`,
      [nome, GATEWAYS[nome].servidor("").id_externo],
    );
    id = nova.id as string;
  }
  estado.conexoes.set(id, GATEWAYS[nome].servidor(id));
  estado.ativa = id;
  return id;
}

/** A ativa passa a ser a conexão dada (uma ativa por vez). */
async function ativar(b: Banco, cx: string): Promise<void> {
  await b.sql("update public.conexoes set ativa = false where ativa and id <> $1", [cx]);
  await b.sql("update public.conexoes set ativa = true where id = $1", [cx]);
  estado.ativa = cx;
}

/**
 * Quem ligou pela linha (a ficha com o número de 13 dígitos, sem conexão) e a ligação encerrada; a
 * chave da IA cadastrada (a do teste) e o modelo que responde RESPOSTA.
 */
async function ligouPelaLinha(b: Banco): Promise<{ c: Cenario; conversa: string }> {
  estado.admin = clienteFalso(b);
  estado.conexoes.clear();
  const c = await cenario(b);
  estado.conexoes.set(c.cx, GATEWAYS.meta.servidor(c.cx));
  estado.ativa = c.cx;
  const e = await entrada(b, c, CEL);
  await encerrar(b, e.ext);
  await b.sql(
    `insert into public.ia_chaves (id, finalidade, provedor, modelo, chave_cifrada, ultimos4, status)
     values ($1, 'resposta', 'anthropic', 'claude-haiku-5-5', 'v1:AAAA:AAAA', 'aaaa', 'ativa')`,
    [CHAVE_IA],
  );
  estado.modelo = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: RESPOSTA }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 5, text: 5, reasoning: 0 },
      },
      warnings: [],
    }),
  });
  return { c, conversa: e.conversa_id! };
}

/** O webhook de verdade, com o corpo dado (ou o do gateway). Devolve a conversa da mensagem. */
async function chega(
  b: Banco,
  nome: Nome,
  cx: string,
  numero: string,
  idMsg: string,
  corpo?: unknown,
): Promise<string> {
  const g = GATEWAYS[nome];
  estado.admin = clienteFalso(b);
  // o toque no motor depois de gravar o evento (o único pedido de rede do webhook)
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("ok", { status: 200 })),
  );
  try {
    const r = await processarWebhook(
      g.pedido(cx, JSON.stringify(corpo ?? g.webhook(numero, idMsg))),
      nome,
      cx,
    );
    b.igual([r.status, await r.text()], [200, "ok"], `${nome}: o webhook`);
  } finally {
    vi.unstubAllGlobals();
  }
  const [m] = await b.sql(
    "select conversa_id from public.mensagens where conexao_id = $1 and id_externo = $2",
    [cx, idMsg],
  );
  b.ok(m !== undefined, `${nome}: a mensagem gravada pelo webhook`);
  const [ev] = await b.sql(
    `select processado_em is not null as ok, erro from public.eventos_webhook
      where conexao_id = $1 order by id desc limit 1`,
    [cx],
  );
  b.igual([ev.ok, ev.erro ?? null], [true, null], `${nome}: o evento processado`);
  return m.conversa_id as string;
}

/**
 * O worker de verdade (rodarCiclo) com a conversa pronta para a rodada: os pedidos que ele fez ao
 * gateway (o lido, o digitando e o envio), lidos pelo gateway, em ordem.
 */
async function worker(b: Banco, nome: Nome, conversa: string): Promise<string[]> {
  const g = GATEWAYS[nome];
  estado.admin = clienteFalso(b);
  await b.sql(
    "update public.conversas set responder_apos = now() - interval '1 second' where id = $1",
    [conversa],
  );
  const pedidos: Pedido[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
      const url = typeof u === "string" ? u : u instanceof URL ? u.href : u.url;
      if (!url.startsWith(g.host)) return new Response("ok", { status: 200 });
      let corpo: Record<string, unknown> = {};
      try {
        corpo = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      } catch {
        corpo = {};
      }
      pedidos.push({ url, corpo });
      return g.resposta();
    }),
  );
  let resumo: Awaited<ReturnType<typeof rodarCiclo>>;
  try {
    resumo = await rodarCiclo({ fimEm: Date.now() + 60_000 });
  } finally {
    vi.unstubAllGlobals();
  }
  b.igual(
    [resumo.rodadas, resumo.envios.enviados, resumo.erros],
    [{ respondidas: 1, falhas: 0 }, 1, { eventos: [], midias: [], rodadas: [], envios: [] }],
    `${nome}: o worker respondeu e enviou`,
  );
  const [s] = await b.sql(
    `select status, texto, conexao_id from public.mensagens
      where conversa_id = $1 and direcao = 'saida' order by criado_em desc limit 1`,
    [conversa],
  );
  b.igual([s.status, s.texto], ["enviada", RESPOSTA], `${nome}: a resposta enviada`);
  return pedidos.map(g.ler);
}

/** Os identificadores da ficha da conversa: [valor, gateway da conexão ou null], pelo valor. */
async function idsDaFicha(b: Banco, conversa: string): Promise<[string, string | null][]> {
  return (
    await b.sql(
      `select ci.valor, cx.gateway::text as g
         from public.contato_identificadores ci
         left join public.conexoes cx on cx.id = ci.conexao_id
        where ci.contato_id = (select contato_id from public.conversas where id = $1)
        order by ci.valor`,
      [conversa],
    )
  ).map((r: Linha) => [r.valor as string, (r.g as string | null) ?? null]);
}

describe.skipIf(!TEM)(
  "banco: a ficha do WhatsApp sem o 9, de ponta a ponta nos 4 gateways, pelo webhook e pelo worker",
  { timeout: TEMPO_TESTE },
  () => {
    const t = usarBanco(base);
    const antes = usarBanco(semFicha);

    const esperado: Record<Nome, { ids: [string, string | null][]; pedidos: string[] }> = {
      // o lido pelo JID de 12 dígitos, o digitando e o envio pelo número de 12
      evolution: {
        ids: [
          [CEL_ANTIGO, "evolution"],
          [CEL, null],
        ],
        pedidos: [
          `markMessageAsRead:${JID}`,
          `sendPresence:${CEL_ANTIGO}`,
          `sendText:${CEL_ANTIGO}`,
        ],
      },
      // o LID gravado sem o "@lid" (o webhook o tira); o lido e o envio pelo número de 12
      zapi: {
        ids: [
          [CEL_ANTIGO, "zapi"],
          [CEL, null],
          ["81896604192873", "zapi"],
        ],
        pedidos: [`read-message:${CEL_ANTIGO}`, `send-text:${CEL_ANTIGO}`],
      },
      // o lido pelo wamid; o envio para o número de 12 (o wa_id que a Meta entregou)
      meta: {
        ids: [
          [CEL_ANTIGO, "meta"],
          [CEL, null],
          ["BR.f9e2e0001", "meta"],
        ],
        pedidos: ["lida:wamid.F9E2E", `text:+${CEL_ANTIGO}`],
      },
      // a Zernio responde e mostra o digitando pela conversa dela
      zernio: {
        ids: [
          [CEL_ANTIGO, "zernio"],
          [CEL, null],
          ["conv_f9", "zernio"],
        ],
        pedidos: ["typing:conv_f9", "messages:conv_f9"],
      },
    };

    for (const nome of ["evolution", "zapi", "meta", "zernio"] as const) {
      it(`${nome}: ligou pela linha e escreve sem o 9 pelo webhook; a mensagem entra na ficha da ligação, e o worker marca o lido e responde no identificador que o gateway entregou`, async () => {
        const { c, conversa } = await ligouPelaLinha(t);
        const cx = await conexaoDo(t, c, nome);
        t.igual(
          await chega(t, nome, cx, CEL_ANTIGO, "wamid.F9E2E"),
          conversa,
          "a conversa da ligação",
        );
        t.igual(await contar(t, "select 1 from public.contatos"), 1);
        t.igual(
          { ids: await idsDaFicha(t, conversa), pedidos: await worker(t, nome, conversa) },
          esperado[nome],
        );
      });
    }

    // a regressão do nível do meio (9ª revisão do Sol no PR #75): C1 gravou A sem o 9; C2 recebe A
    // com o 9, que já existe sem conexão. O destino de C2 é a ordem de antes (A com o 9 primeiro), e
    // o de C1 é A sem o 9, com o "lido" da Evolution. Tudo pelo webhook e pelo worker
    it("a Evolution (C1) grava A sem o 9; a Meta (C2) recebe A com o 9, o da ligação: o worker responde pela Meta para o de 13 (a ordem de antes) e, de volta à Evolution, marca o lido e responde no de 12", async () => {
      const { c, conversa } = await ligouPelaLinha(t);
      const evo = await conexaoDo(t, c, "evolution");
      t.igual(await chega(t, "evolution", evo, CEL_ANTIGO, "3EBF9C1"), conversa);
      t.igual(
        await worker(t, "evolution", conversa),
        [`markMessageAsRead:${JID}`, `sendPresence:${CEL_ANTIGO}`, `sendText:${CEL_ANTIGO}`],
        "a Evolution: o de 12",
      );
      await ativar(t, c.cx);
      t.igual(await chega(t, "meta", c.cx, CEL, "wamid.F9C2"), conversa);
      t.igual(await idsDaFicha(t, conversa), [
        [CEL_ANTIGO, "evolution"],
        [CEL, null],
        ["BR.f9e2e0001", "meta"],
      ]);
      t.igual(
        await worker(t, "meta", conversa),
        ["lida:wamid.F9C2", `text:+${CEL}`],
        "a Meta: o de 13, pela ordem de antes",
      );
      await ativar(t, evo);
      t.igual(await chega(t, "evolution", evo, CEL_ANTIGO, "3EBF9C3"), conversa);
      t.igual(
        await worker(t, "evolution", conversa),
        [`markMessageAsRead:${JID}`, `sendPresence:${CEL_ANTIGO}`, `sendText:${CEL_ANTIGO}`],
        "a Evolution de volta: o de 12, no lido e no envio",
      );
    });

    // 9ª revisão do Sol no PR #75: a adoção só quando todos os telefones do evento têm a mesma forma
    // canônica (a Zernio traz o telefone do remetente e o id dele, traduzir.ts:125). Pelo webhook
    it("a Zernio com dois números no evento (o telefone do remetente sem o 9 e o id dele de outro número), pelo webhook: a ficha nova, como antes deste envio; a ficha da ligação não muda", async () => {
      const rodar = async (b: Banco) => {
        const { c, conversa } = await ligouPelaLinha(b);
        const cx = await conexaoDo(b, c, "zernio");
        const corpo = GATEWAYS.zernio.webhook(OUTRO, "wamid.F9Z2") as {
          message: { sender: { phoneNumber: string } };
        };
        corpo.message.sender.phoneNumber = `+${CEL_ANTIGO}`;
        const nova = await chega(b, "zernio", cx, OUTRO, "wamid.F9Z2", corpo);
        return {
          ids: await idsDaFicha(b, nova),
          nova: nova !== conversa,
          daLigacao: await idsDaFicha(b, conversa),
          fichas: await contar(b, "select 1 from public.contatos"),
        };
      };
      const depois = await rodar(t);
      t.igual(depois, await rodar(antes), "o mesmo resultado de antes deste envio");
      t.igual(depois, {
        ids: [
          [CEL_ANTIGO, "zernio"],
          [OUTRO, "zernio"],
          ["conv_f9", "zernio"],
        ],
        nova: true,
        daLigacao: [[CEL, null]],
        fichas: 2,
      });
    });
  },
);
