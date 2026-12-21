import { getNormalizedURL } from "@tanstack/react-router/ssr/server";
import { consultarModo, type Leitura } from "./acesso";
import { paginaDoModelo, paginaIndisponivel } from "./pagina.server";

// A decisão de modo e o início do prazo seguem o mesmo caminho usado pelo roteador.
export function caminhoDoSite(pedido: Request): string {
  return getNormalizedURL(pedido.url).url.pathname;
}

type Entrada = { resposta: Response; preparar: false } | { resposta: null; preparar: boolean };

// A distribuição nunca executa o app. Nem uma chamada com Accept de navegador pode
// transformar uma API em navegação. GET e HEAD de uma página funcionam também sem JS.
export async function antesDoPreparo(pedido: Request, ler: Leitura): Promise<Entrada> {
  const estado = await consultarModo(ler);
  // Uma visita à prévia de um banco novo não agenda tarefas. O pedido de cadastro
  // continua passando pelo preparo obrigatório antes da primeira conta.
  const caminho = caminhoDoSite(pedido);
  // O cron legado também poderia iniciar o preparo por dentro do handler.
  // Em uma cópia vazia, só o fluxo de cadastro precisa da função do servidor.
  if (estado.modo === "nova" && /^\/+api(?:\/|$)/i.test(caminho)) {
    return {
      resposta: new Response(null, {
        status: 503,
        headers: { "Cache-Control": "private, no-store", "Retry-After": "5" },
      }),
      preparar: false,
    };
  }
  if (estado.modo === "normal" || estado.modo === "nova") {
    return { resposta: null, preparar: estado.modo === "normal" };
  }
  const pagina =
    ["GET", "HEAD"].includes(pedido.method) &&
    !/^\/(?:api|_serverFn)(?:\/|$)/i.test(caminho) &&
    !pedido.headers.has("x-tsr-serverfn");
  const indisponivel = estado.modo === "indisponivel";
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  });
  if (indisponivel) headers.set("Retry-After", "5");
  if (!pagina) {
    return {
      resposta: new Response(null, { status: indisponivel ? 503 : 403, headers }),
      preparar: false,
    };
  }
  headers.set("Content-Type", "text/html; charset=utf-8");
  // Só muda a apresentação. Se o proxy omitir o destino, preserve o guia da
  // prévia e o atalho direto. A origem da cópia continua vindo apenas do banco.
  const aberturaDireta = pedido.headers.get("Sec-Fetch-Dest") === "document";
  const resposta = new Response(
    pedido.method === "HEAD"
      ? null
      : indisponivel
        ? paginaIndisponivel()
        : paginaDoModelo(estado.projeto, aberturaDireta ? "direta" : "previa"),
    { status: indisponivel ? 503 : 200, headers },
  );
  return { resposta, preparar: false };
}
