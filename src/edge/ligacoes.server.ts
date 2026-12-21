// A função nina-ligacoes do Supabase da cópia (spec, §2): os callbacks que a
// ElevenLabs chama durante uma ligação, em POST /nina-ligacoes/<conexão>/<ação> (início, equipe e
// pós-chamada), e os da linha de telefone em POST /nina-ligacoes/linha/<linha>/<ação>
// (telefone/rotas.server.ts, processarLinha; spec, seção 12). O handler das
// ligações pelo WhatsApp é o mesmo da rota do site (ligacoes/rotas.server.ts, processarLigacao),
// com o Request original (o Bearer, a assinatura e o corpo chegam como vieram) e o ambiente da
// edge, que decide o toque do motor. Antes de consultar o modo, ação fora da lista, id fora do
// formato, segmento a mais ou a menos dão 404, sem ir ao banco; outro método, 405.
import type { Ambiente } from "@/features/mensageria/nucleo/ambiente";
import { FUNCAO_LIGACOES } from "@/features/mensageria/nucleo/endereco-edge";
import { processarLigacao } from "@/features/mensageria/ligacoes/rotas.server";
import { ACOES_LIGACAO, TETO_INICIO_MS } from "@/features/mensageria/ligacoes/tipos";
import { processarLinha } from "@/features/mensageria/telefone/rotas.server";
import { ACOES_LINHA, type AcaoLinha } from "@/features/mensageria/telefone/tipos";

import {
  atender,
  comInstalacaoNormal,
  ehIdDeConexao,
  ehVersao,
  respostaDaVersao,
  segmentosDaFuncao,
} from "./comum.server";

/** As respostas de recusa, no formato das do handler (JSON, sem cache). */
function json(status: number, corpo: unknown): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
const naoEncontrado = () => json(404, { erro: "nao_encontrado" });
const naoPermitido = () => json(405, { erro: "metodo_nao_permitido" });

export function tratar(request: Request): Promise<Response> {
  // O teto de 4 s para o início inclui a consulta do modo nos dois tipos de ligação.
  const fimDoInicio = Date.now() + TETO_INICIO_MS;
  const opcoes = (ambiente: Ambiente, acao: string | undefined) =>
    acao === "inicio"
      ? { ambiente, tetoInicioMs: Math.max(0, fimDoInicio - Date.now()) }
      : { ambiente };
  return atender(FUNCAO_LIGACOES, async () => {
    const segmentos = segmentosDaFuncao(request.url, FUNCAO_LIGACOES);
    if (segmentos === null) return naoEncontrado();
    if (ehVersao(segmentos)) {
      return request.method === "GET" ? respostaDaVersao(FUNCAO_LIGACOES) : naoPermitido();
    }
    if (segmentos[0] === "linha") {
      // a linha de telefone (spec, seção 12): ["linha", <linha>, <ação>]
      const [, linha, acaoLinha] = segmentos;
      if (
        segmentos.length !== 3 ||
        !ehIdDeConexao(linha) ||
        !(ACOES_LINHA as readonly (string | undefined)[]).includes(acaoLinha)
      ) {
        return naoEncontrado();
      }
      if (request.method !== "POST") return naoPermitido();
      return comInstalacaoNormal((ambiente) =>
        processarLinha(request, linha, acaoLinha as AcaoLinha, opcoes(ambiente, acaoLinha)),
      );
    }
    const [conexao, acao] = segmentos;
    if (
      segmentos.length !== 2 ||
      !ehIdDeConexao(conexao) ||
      !(ACOES_LIGACAO as readonly (string | undefined)[]).includes(acao)
    ) {
      return naoEncontrado();
    }
    if (request.method !== "POST") return naoPermitido();
    return comInstalacaoNormal((ambiente) =>
      processarLigacao(request, conexao, acao!, opcoes(ambiente, acao)),
    );
  });
}
