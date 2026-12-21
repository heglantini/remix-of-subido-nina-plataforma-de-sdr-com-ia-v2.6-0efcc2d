import "./lib/error-capture";

import type { RequestOptions } from "@tanstack/react-start/server";

import { antesDoPreparo, caminhoDoSite } from "./features/distribuicao/entrada.server";
import { lerModoDoSite } from "./features/distribuicao/leitura.server";
import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { comContextoDeExecucao } from "./lib/segundo-plano";

declare module "@tanstack/react-start" {
  interface Register {
    server: { requestContext: { inicioEm?: number } };
  }
}

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// Uma instalação com motor mantém o preparo (spec, decisão 1) e registra o endereço
// do motor na edge (spec, §3): cada instância pede os dois juntos
// (garantirMotorDoSite: prepararCopia() e motor_endereco_edge com o ref do .env) até darem certo, no
// máximo uma tentativa a cada 30 s (o que falha ou lança é pedido de novo numa requisição seguinte;
// depois do sucesso dos dois, nunca mais). Em uma instalação vazia, só o cadastro
// pede o primeiro preparo. Assim, abrir a prévia não altera o banco da futura distribuição.
// - Página: espera o preparo no máximo 2 s, sem quebrar a resposta. Passado o teto, ele segue sem
//   ninguém esperar (protegido pelo ctx.waitUntil, na Cloudflare).
// - /api/public/*: não espera. O toque do motor chega numa instância fria e conta o orçamento de
//   45 s (a rota do worker pede a própria preparação), e o webhook responde à Zernio em 5 s.
const TETO_PREPARO_MS = 2_000;
/** O intervalo mínimo entre duas tentativas de preparo na mesma instância. */
const REPREPARAR_APOS_MS = 30_000;

let preparoOk = false;
let tentouEm: number | null = null;

/**
 * O preparo e o registro desta requisição, ou null quando não é a vez (já deram certo, ou tentou há
 * pouco).
 */
function pedirPreparo(ctx: unknown): Promise<void> | null {
  const agora = Date.now();
  if (preparoOk || (tentouEm !== null && agora - tentouEm < REPREPARAR_APOS_MS)) return null;
  tentouEm = agora;
  // o import entra no teto: numa partida a frio ele também leva tempo
  const preparo = import("./features/mensageria/motor-site.server")
    .then(({ garantirMotorDoSite }) => garantirMotorDoSite())
    .then(
      (ok) => {
        // só o sucesso dos dois (o preparo e o registro do endereço) fica lembrado
        if (ok) preparoOk = true;
      },
      () => undefined,
    );
  try {
    (ctx as { waitUntil?: (p: Promise<unknown>) => void } | null | undefined)?.waitUntil?.(preparo);
  } catch {
    // sem waitUntil que funcione, o preparo só deixa de ser protegido depois da resposta
  }
  return preparo;
}

/** O preparo, ou o teto de 2 s; nunca rejeita. */
async function comTetoDoPreparo(preparo: Promise<void>): Promise<void> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const teto = new Promise<void>((resolver) => {
    relogio = setTimeout(resolver, TETO_PREPARO_MS);
  });
  await Promise.race([preparo, teto]);
  clearTimeout(relogio);
}

/** O contexto de execução que o nitro da Cloudflare pendura na requisição (augmentReq). */
function contextoDaRequisicao(request: Request): unknown {
  const r = request as Request & {
    waitUntil?: (p: Promise<unknown>) => void;
    runtime?: { cloudflare?: { context?: unknown } };
  };
  const ctx = r.runtime?.cloudflare?.context;
  if (ctx && typeof (ctx as { waitUntil?: unknown }).waitUntil === "function") return ctx;
  return typeof r.waitUntil === "function" ? { waitUntil: r.waitUntil } : undefined;
}

function ehApiPublica(request: Request): boolean {
  try {
    // O roteador também aceita maiúsculas nos segmentos fixos.
    return /^\/api\/public\//i.test(caminhoDoSite(request));
  } catch {
    return false;
  }
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: RequestOptions<unknown> | undefined, ctx: unknown) {
    const inicioEm = Date.now();
    try {
      // Decidir a cada requisição, antes de importar o app ou agendar trabalho.
      const { resposta, preparar } = await antesDoPreparo(request, lerModoDoSite);
      if (resposta) return resposta;

      // a preparação corre junto com o import da entrada, sem somar ao tempo dela; a API não espera
      // o nitro da Cloudflare chama esta entrada só com a requisição (ctx vem vazio): o waitUntil de
      // verdade está na própria requisição (request.waitUntil e request.runtime.cloudflare.context).
      // Sem isso, o preparo e o trabalho depois da resposta eram cortados assim que a resposta saía
      // (medido na Nina vitrine em 13/11/2026).
      const execucao = ctx ?? contextoDaRequisicao(request);
      const preparo = preparar ? pedirPreparo(execucao) : null;
      const apiPublica = ehApiPublica(request);
      const esperar = preparo && !apiPublica ? comTetoDoPreparo(preparo) : undefined;
      const [handler] = await Promise.all([getServerEntry(), esperar]);
      // O contexto do TanStack leva a chegada às rotas, incluindo a consulta do modo e os imports.
      const opcoes = apiPublica ? { ...env, context: { ...env?.context, inicioEm } } : env;
      // o ctx fica à mão para o trabalho que segue depois da resposta (lib/segundo-plano.ts)
      const response = await comContextoDeExecucao(execucao, () =>
        handler.fetch(request, opcoes, ctx),
      );
      const final = await normalizeCatastrophicSsrResponse(response);
      // A primeira prévia pode preceder a ativação da marca pelo robô.
      // Não deixe o login de uma cópia vazia sobreviver em cache.
      if (!preparar && final.headers.get("content-type")?.includes("text/html")) {
        const headers = new Headers(final.headers);
        headers.set("Cache-Control", "private, no-store");
        return new Response(final.body, {
          status: final.status,
          statusText: final.statusText,
          headers,
        });
      }
      return final;
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
