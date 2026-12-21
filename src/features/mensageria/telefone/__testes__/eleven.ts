// Uma ElevenLabs em memória para os testes da linha: um fetch dublado que guarda os segredos, os
// webhooks, as ferramentas, os agentes e os números, responde como a API (os campos que o cliente
// servidor/telefone-elevenlabs.ts lê) e anota cada pedido. As falhas se programam por regra
// (método e trecho da URL), uma vez ou sempre. Só os testes importam daqui.
import type { Fetch } from "@/features/servidor/http";

export type NumeroFalso = {
  phone_number_id: string;
  phone_number: string;
  label: string | null;
  provider: string;
  agent_id: string | null;
};

export type Pedido = { metodo: string; url: string; corpo: unknown };

/** O que uma regra devolve: um status (com corpo opcional), "rede" (o fetch lança) ou "tempo". */
export type Resposta = { status: number; corpo?: unknown } | "rede";

type Regra = {
  metodo: string;
  trecho: string;
  resposta: Resposta | ((p: Pedido) => Resposta | null);
  vezes: number;
  /** Depois de responder com a falha, aplica o pedido mesmo assim (o "aceitou e caiu"). */
  aplicar?: boolean | undefined;
};

const BASE = "https://api.elevenlabs.io";

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** O mandado por cima do que a ElevenLabs acrescenta: objetos fundidos, o resto trocado. */
function fundir(base: unknown, mandado: unknown): unknown {
  if (!ehObjeto(base) || !ehObjeto(mandado)) return mandado === undefined ? base : mandado;
  const r: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(mandado)) r[k] = fundir(base[k], v);
  return r;
}

/**
 * v2.3: o GET de um agente no formato do GET real (conferido em 11/12/2026 com uma resposta da
 * ElevenLabs): a configuração guardada (o corpo da criação ou do último PATCH) por cima de um
 * esqueleto com campos que a ElevenLabs acrescenta e não foram mandados (valores sintéticos, nenhum
 * id ou dado real), `null` no que não está definido, e os extras que ela põe em cada campo da coleta
 * e no end_call. A Nina compara só o que mandou (compararGemeo).
 */
function agenteComoOGet(id: string, a: { name: string; config: unknown }): unknown {
  const esqueleto = {
    conversation_config: {
      asr: { quality: "high", provider: "elevenlabs", keywords: [] },
      turn: { turn_timeout: 7, initial_wait_time: null, mode: "turn" },
      tts: { model_id: "eleven_v4", speed: 1, pronunciation_dictionary_locators: [] },
      conversation: { text_only: false, client_events: ["audio", "interruption"] },
      agent: {
        language: "pt",
        dynamic_variables: { dynamic_variable_placeholders: {} },
        prompt: { reasoning_effort: null, knowledge_base: [], tools: [], mcp_server_ids: [] },
      },
      realtime_model: null,
    },
    platform_settings: {
      evaluation: { criteria: [] },
      privacy: { record_voice: true, retention_days: -1 },
      auth: { enable_auth: false, allowlist: [], shareable_token: null },
      call_limits: { agent_concurrency_limit: -1, bursting_enabled: true },
      archived: false,
    },
    metadata: { created_at_unix_secs: 1, updated_at_unix_secs: 1 },
    phone_numbers: [],
    tags: [],
    version_id: null,
    branch_id: null,
  };
  // uma cópia: o GET nunca muda a configuração guardada
  const guardada = JSON.parse(JSON.stringify(a.config ?? {})) as unknown;
  const r = fundir(esqueleto, guardada) as Record<string, unknown>;
  const ps = r["platform_settings"];
  const coleta = ehObjeto(ps) ? ps["data_collection"] : undefined;
  if (ehObjeto(coleta)) {
    for (const [k, v] of Object.entries(coleta)) {
      coleta[k] = fundir({ enum: null, is_system_provided: false, dynamic_variable: "" }, v);
    }
  }
  const cc = r["conversation_config"] as Record<string, Record<string, Record<string, unknown>>>;
  const ferramentas = cc["agent"]?.["prompt"]?.["built_in_tools"];
  if (ehObjeto(ferramentas) && ehObjeto(ferramentas["end_call"])) {
    ferramentas["end_call"] = fundir(
      { response_timeout_secs: 20, assignments: [], tool_call_sound: null },
      ferramentas["end_call"],
    );
  }
  return { ...r, agent_id: id, name: a.name };
}

export function elevenFalsa() {
  let seq = 0;
  const novoId = (prefixo: string) => `${prefixo}_${(++seq).toString().padStart(4, "0")}`;
  const estado = {
    segredos: new Map<string, { name: string }>(),
    webhooks: new Map<string, { name: string; url: string; retry: boolean }>(),
    ferramentas: new Map<
      string,
      { config?: Record<string, unknown>; name: string; url: string; marca: string | null }
    >(),
    /** O tamanho da página das listas paginadas (as ferramentas, os agentes e os segredos). */
    porPagina: 100,
    agentes: new Map<string, { name: string; config: unknown }>(),
    numeros: new Map<string, NumeroFalso>(),
    ligacoes: [] as { agente: string; numero: string; para: string; provedor: string }[],
    /** As conversas das saídas (o GET da conversa devolve as variáveis mandadas ao ligar). */
    conversas: new Map<string, Record<string, unknown>>(),
  };
  const pedidos: Pedido[] = [];
  const regras: Regra[] = [];

  function json(status: number, corpo?: unknown): Response {
    return new Response(corpo === undefined ? "" : JSON.stringify(corpo), { status });
  }

  function aplicar(p: Pedido): Response {
    const u = new URL(p.url);
    const caminho = u.pathname;
    const corpo = (p.corpo ?? {}) as Record<string, unknown>;
    const ultimo = decodeURIComponent(caminho.split("/").pop() ?? "");

    // as listas (AH2 e AI3: a busca pela marca), com as páginas pelo cursor (o índice do próximo)
    const pagina = <T>(todos: T[]) => {
      const de = Number(u.searchParams.get("cursor") ?? "0") || 0;
      const ate = de + estado.porPagina;
      return { itens: todos.slice(de, ate), mais: ate < todos.length, cursor: String(ate) };
    };
    if (caminho === "/v1/convai/secrets" && p.metodo === "GET") {
      const pg = pagina([...estado.segredos]);
      return json(200, {
        secrets: pg.itens.map(([id, s]) => ({ secret_id: id, name: s.name, type: "stored" })),
        ...(pg.mais ? { next_cursor: pg.cursor } : {}),
      });
    }
    if (caminho === "/v1/workspace/webhooks" && p.metodo === "GET") {
      return json(200, {
        webhooks: [...estado.webhooks].map(([id, w]) => ({
          webhook_id: id,
          name: w.name,
          webhook_url: w.url,
        })),
      });
    }
    if (caminho === "/v1/convai/tools" && p.metodo === "GET") {
      const pg = pagina([...estado.ferramentas]);
      return json(200, {
        tools: pg.itens.map(([id, t]) => ({
          id,
          tool_config: {
            name: t.name,
            type: "webhook",
            api_schema: {
              url: t.url,
              request_headers: t.marca ? { "X-Nina-Marca": t.marca } : {},
            },
          },
        })),
        has_more: pg.mais,
        next_cursor: pg.mais ? pg.cursor : null,
      });
    }
    if (caminho === "/v1/convai/secrets" && p.metodo === "POST") {
      const id = novoId("sec");
      estado.segredos.set(id, { name: String(corpo["name"]) });
      return json(200, { secret_id: id });
    }
    if (caminho === "/v1/workspace/webhooks" && p.metodo === "POST") {
      const id = novoId("wh");
      const s = (corpo["settings"] ?? {}) as Record<string, unknown>;
      estado.webhooks.set(id, {
        name: String(s["name"]),
        url: String(s["webhook_url"]),
        retry: false,
      });
      return json(200, { webhook_id: id, webhook_secret: `hmac-${id}` });
    }
    if (caminho.startsWith("/v1/workspace/webhooks/") && p.metodo === "PATCH") {
      const w = estado.webhooks.get(ultimo);
      if (!w) return json(404);
      w.retry = corpo["retry_enabled"] === true;
      if (typeof corpo["name"] === "string") w.name = corpo["name"];
      return json(200, {});
    }
    if (caminho === "/v1/convai/tools" && p.metodo === "POST") {
      const id = novoId("tool");
      const t = (corpo["tool_config"] ?? {}) as Record<string, unknown>;
      const api = (t["api_schema"] ?? {}) as Record<string, unknown>;
      const cabecalhos = (api["request_headers"] ?? {}) as Record<string, unknown>;
      const marca = cabecalhos["X-Nina-Marca"];
      estado.ferramentas.set(id, {
        config: t,
        name: String(t["name"]),
        url: String(api["url"]),
        marca: typeof marca === "string" ? marca : null,
      });
      return json(200, { id });
    }
    if (caminho.startsWith("/v1/convai/tools/") && p.metodo === "PATCH") {
      const t = estado.ferramentas.get(ultimo);
      if (!t) return json(404);
      t.config = corpo["tool_config"] as Record<string, unknown>;
      return json(200, { id: ultimo, tool_config: t.config });
    }
    if (caminho.startsWith("/v1/convai/tools/") && p.metodo === "GET") {
      const t = estado.ferramentas.get(ultimo);
      return t ? json(200, { id: ultimo, tool_config: t.config ?? { name: t.name } }) : json(404);
    }
    if (caminho === "/v1/convai/agents/create" && p.metodo === "POST") {
      const id = novoId("agent");
      estado.agentes.set(id, { name: String(corpo["name"]), config: p.corpo });
      return json(200, { agent_id: id });
    }
    if (caminho === "/v1/convai/agents" && p.metodo === "GET") {
      const pg = pagina([...estado.agentes]);
      return json(200, {
        agents: pg.itens.map(([id, a]) => ({ agent_id: id, name: a.name, tags: [] })),
        has_more: pg.mais,
        next_cursor: pg.mais ? pg.cursor : null,
      });
    }
    if (caminho.startsWith("/v1/convai/agents/")) {
      const a = estado.agentes.get(ultimo);
      if (p.metodo === "GET") return a ? json(200, agenteComoOGet(ultimo, a)) : json(404);
      if (p.metodo === "PATCH") {
        if (!a) return json(404);
        a.config = p.corpo;
        if (typeof corpo["name"] === "string") a.name = corpo["name"];
        return json(200, {});
      }
    }
    if (caminho === "/v1/convai/phone-numbers" && p.metodo === "GET") {
      return json(
        200,
        [...estado.numeros.values()].map((n) => ({
          phone_number_id: n.phone_number_id,
          phone_number: n.phone_number,
          label: n.label,
          provider: n.provider,
          assigned_agent: n.agent_id ? { agent_id: n.agent_id } : null,
        })),
      );
    }
    if (caminho === "/v1/convai/phone-numbers" && p.metodo === "POST") {
      const id = novoId("phnum");
      estado.numeros.set(id, {
        phone_number_id: id,
        phone_number: String(corpo["phone_number"]),
        label: typeof corpo["label"] === "string" ? corpo["label"] : null,
        provider: String(corpo["provider"]),
        agent_id: null,
      });
      return json(200, { phone_number_id: id });
    }
    if (caminho.startsWith("/v1/convai/phone-numbers/")) {
      const n = estado.numeros.get(ultimo);
      if (p.metodo === "GET") {
        return n
          ? json(200, {
              phone_number_id: n.phone_number_id,
              phone_number: n.phone_number,
              label: n.label,
              provider: n.provider,
              assigned_agent: n.agent_id ? { agent_id: n.agent_id } : null,
            })
          : json(404);
      }
      if (p.metodo === "PATCH") {
        if (!n) return json(404);
        n.agent_id = typeof corpo["agent_id"] === "string" ? corpo["agent_id"] : null;
        return json(200, {});
      }
    }
    if (
      (caminho === "/v1/convai/twilio/outbound-call" ||
        caminho === "/v1/convai/sip-trunk/outbound-call") &&
      p.metodo === "POST"
    ) {
      const twilio = caminho.includes("twilio");
      estado.ligacoes.push({
        agente: String(corpo["agent_id"]),
        numero: String(corpo["agent_phone_number_id"]),
        para: String(corpo["to_number"]),
        provedor: twilio ? "twilio" : "sip",
      });
      const conversa = novoId("conv");
      estado.conversas.set(conversa, {
        conversation_id: conversa,
        conversation_initiation_client_data: corpo["conversation_initiation_client_data"] ?? {},
      });
      return json(
        200,
        twilio
          ? { success: true, conversation_id: conversa, callSid: `CA${seq}` }
          : { success: true, conversation_id: conversa, sip_call_id: `sip-${seq}` },
      );
    }
    if (caminho.startsWith("/v1/convai/conversations/") && p.metodo === "GET") {
      const c = estado.conversas.get(ultimo);
      return c ? json(200, c) : json(404);
    }
    if (p.metodo === "DELETE") {
      const mapas: Record<string, Map<string, unknown>> = {
        "/v1/convai/phone-numbers/": estado.numeros,
        "/v1/convai/agents/": estado.agentes,
        "/v1/convai/tools/": estado.ferramentas,
        "/v1/workspace/webhooks/": estado.webhooks,
        "/v1/convai/secrets/": estado.segredos,
      };
      for (const [prefixo, mapa] of Object.entries(mapas)) {
        if (caminho.startsWith(prefixo)) return mapa.delete(ultimo) ? json(200, {}) : json(404);
      }
    }
    return json(404);
  }

  const fetch: Fetch = async (input, init) => {
    const metodo = (init?.method ?? "GET").toUpperCase();
    let corpo: unknown = undefined;
    if (typeof init?.body === "string") {
      try {
        corpo = JSON.parse(init.body);
      } catch {
        corpo = init.body;
      }
    }
    const p: Pedido = { metodo, url: input, corpo };
    pedidos.push(p);
    for (const r of regras) {
      if (r.vezes === 0) continue;
      if (r.metodo !== metodo || !input.includes(r.trecho)) continue;
      const resposta = typeof r.resposta === "function" ? r.resposta(p) : r.resposta;
      if (resposta === null) continue;
      r.vezes -= 1;
      if (r.aplicar) aplicar(p);
      if (resposta === "rede") throw new TypeError("fetch failed");
      return json(resposta.status, resposta.corpo);
    }
    return aplicar(p);
  };

  return {
    fetch,
    estado,
    pedidos,
    /** Programa uma falha: método, trecho da URL, resposta e quantas vezes (padrão: uma). */
    falhar(
      metodo: string,
      trecho: string,
      resposta: Regra["resposta"],
      opcoes: { vezes?: number; aplicar?: boolean } = {},
    ) {
      regras.push({ metodo, trecho, resposta, vezes: opcoes.vezes ?? 1, aplicar: opcoes.aplicar });
    },
    /** Põe um número na conta (o que já estava lá antes da ativação). */
    numeroNaConta(n: Omit<NumeroFalso, "phone_number_id"> & { phone_number_id?: string }) {
      const id = n.phone_number_id ?? novoId("phnum");
      estado.numeros.set(id, { ...n, phone_number_id: id });
      return id;
    },
    /** Quantos recursos a conta tem de cada tipo. */
    contagem() {
      return {
        segredos: estado.segredos.size,
        webhooks: estado.webhooks.size,
        ferramentas: estado.ferramentas.size,
        agentes: estado.agentes.size,
        numeros: estado.numeros.size,
      };
    },
    pedidosDe(metodo: string, trecho: string) {
      return pedidos.filter((p) => p.metodo === metodo && p.url.includes(trecho));
    },
    base: BASE,
  };
}

export type ElevenFalsa = ReturnType<typeof elevenFalsa>;
