// O que as três funções da Nina na edge têm em comum (nina-whatsapp, nina-worker e nina-ligacoes;
// spec, §2 e §6). Cada uma é um pacote gerado de src/edge/<nome>.server.ts
// por scripts/edge/gerar.mjs, servido por Deno.serve(tratar) no Supabase da própria cópia.
// - O caminho: o runtime entrega /<função>/... (sem /functions/v1, provado em 26/11/2026); o
//   público literal /functions/v1/<função>/... também vale. Nada além: segmento vazio (barra
//   dobrada ou no fim), outro prefixo ou outra função dão 404.
// - O ambiente: o ref sai do SUPABASE_URL da função (refDaUrlDoProjeto), nunca do pedido (Host,
//   Origin, Referer) nem de um ref do modelo. Fora do formato: 500, sem outro endereço. A fábrica da
//   linha de telefone o lê daqui (usarRefDaEdge).
// - O modo: cada pedido de trabalho consulta o banco da própria função (base 0088). Só o modo
//   normal libera o handler. A consulta não recebe o pedido nem depende do canal do site.
// - O trabalho depois da resposta: cada pedido roda com o seu { waitUntil } do EdgeRuntime
//   (lib/segundo-plano.ts). Sem EdgeRuntime, ou com o waitUntil que lança, a promessa só corre.
// - GET .../versao: o nome, a versão do pacote (versao.ts) e o que o pacote faz (recursos), sem
//   banco e sem ambiente.
import { consultarModo, type Leitura } from "@/features/distribuicao/acesso";
import type { Ambiente } from "@/features/mensageria/nucleo/ambiente";
import { refDaUrlDoProjeto } from "@/features/mensageria/nucleo/endereco-edge";
import { temAdaptadorTelefone, usarRefDaEdge } from "@/features/mensageria/telefone/padrao.server";
import {
  RECURSO_TELEFONIA,
  RECURSO_TRANSFERENCIA,
  RECURSO_RAMAL,
} from "@/features/mensageria/telefone/tipos";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { comContextoDeExecucao } from "@/lib/segundo-plano";

import { VERSAO_DO_PACOTE } from "./versao";

/** O id de uma conexão, como o app gera (crypto.randomUUID, em minúsculas). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** O segmento é o id canônico de uma conexão (minúsculo: a forma maiúscula seria um apelido). */
export function ehIdDeConexao(segmento: string | undefined): segmento is string {
  return typeof segmento === "string" && UUID.test(segmento);
}

/**
 * Os segmentos do caminho depois do nome da função: /<função>/a/b ou /functions/v1/<função>/a/b
 * dão ["a", "b"]; /<função> dá []. null = outro caminho, ou um segmento vazio. Os segmentos vêm
 * como estão na URL, sem decodificar (um %2F nunca vira barra).
 */
export function segmentosDaFuncao(url: string, funcao: string): string[] | null {
  let caminho: string;
  try {
    caminho = new URL(url).pathname;
  } catch {
    return null;
  }
  const partes = caminho.split("/");
  if (partes[0] !== "") return null;
  let resto: string[];
  if (partes[1] === funcao) resto = partes.slice(2);
  else if (partes[1] === "functions" && partes[2] === "v1" && partes[3] === funcao) {
    resto = partes.slice(4);
  } else return null;
  return resto.includes("") ? null : resto;
}

/** O pedido é o GET .../versao da função? */
export function ehVersao(segmentos: readonly string[]): boolean {
  return segmentos.length === 1 && segmentos[0] === "versao";
}

/**
 * O ambiente da edge: o ref do SUPABASE_URL desta função. null = ausente ou fora do formato (vai
 * para o log só um código; quem chama responde 500).
 */
function ambienteDaEdge(): Extract<Ambiente, { via: "edge" }> | null {
  const ref = refDaUrlDoProjeto(process.env["SUPABASE_URL"]);
  if (ref === null) {
    console.error("edge_ambiente", "ref_invalido");
    return null;
  }
  return { via: "edge", ref };
}

/** Depois de validar caminho e método, antes de ler o corpo, autenticar ou começar o trabalho. */
export async function comInstalacaoNormal(
  executar: (ambiente: Ambiente) => Promise<Response>,
): Promise<Response> {
  const ambiente = ambienteDaEdge();
  if (!ambiente) return semAmbiente();

  const ler: Leitura = async (sinal) => {
    // A base 0088 exige null na Edge para omitir o destino do remix. O tipo gerado
    // representa o parâmetro text só como string, apesar de a RPC aceitar null.
    const { data, error } = await supabaseAdmin
      .rpc("modo_distribuicao_nina", { p_ref: ambiente.ref, p_canal: null as unknown as string })
      .abortSignal(sinal);
    return error === null ? data : null;
  };
  const estado = await consultarModo(ler);
  // Inclusive o modelo sem projeto, a instalação nova e a leitura inconclusiva.
  if (estado.modo !== "normal") {
    return new Response(null, { status: 503, headers: { "cache-control": "no-store" } });
  }
  return executar(ambiente);
}

// A fábrica da linha de telefone monta os endereços e confere as funções com o ref desta função
// (spec, seção 15.1): ela o lê por aqui, o único lugar onde ele nasce.
usarRefDaEdge(() => ambienteDaEdge()?.ref ?? null);

type EdgeRuntime = { waitUntil?: (p: Promise<unknown>) => void };

/**
 * O contexto de execução deste pedido na edge: { waitUntil } do EdgeRuntime, um objeto novo por
 * pedido. undefined = sem EdgeRuntime (fora do Supabase): a promessa só corre.
 */
export function contextoDaEdge(): { waitUntil: (p: Promise<unknown>) => void } | undefined {
  const runtime = (globalThis as { EdgeRuntime?: EdgeRuntime }).EdgeRuntime;
  if (typeof runtime?.waitUntil !== "function") return undefined;
  return { waitUntil: (p) => runtime.waitUntil!(p) };
}

/** Código curto e seguro para o log: nunca a mensagem inteira, que pode trazer dado. */
function codigo(erro: unknown): string {
  const msg = erro instanceof Error ? erro.message : "";
  return /^[a-z0-9_]{1,40}(:[a-z0-9_]{1,60})?$/i.test(msg) ? msg : "erro_interno";
}

/**
 * Atende um pedido na edge: com o contexto de execução dele (contextoDaEdge) e o que escapar
 * vira 500 com só um código no log.
 */
export function atender(funcao: string, fn: () => Promise<Response>): Promise<Response> {
  return comContextoDeExecucao(contextoDaEdge(), async () => {
    try {
      return await fn();
    } catch (erro) {
      console.error(`${funcao}_erro`, codigo(erro));
      return new Response("erro", {
        status: 500,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
  });
}

/**
 * O que o pacote faz, declarado no GET .../versao (spec, seção 12, U7 e Y4). A
 * `versao` é o hash do pacote e não diz o que ele faz; o site e a nina-ligacoes só oferecem a linha
 * de telefone quando a nina-worker e a nina-ligacoes publicadas trazem "telefonia". Só o pacote com
 * o adaptador real do banco declara (temAdaptadorTelefone): sem ele, para a tela e para a volta de
 * versão, o pacote é uma versão sem telefonia, e a resposta é a de antes, sem `recursos`.
 */
export function recursosDaEdge(comAdaptador: boolean = temAdaptadorTelefone()): readonly string[] {
  return comAdaptador ? [RECURSO_TELEFONIA, RECURSO_TRANSFERENCIA, RECURSO_RAMAL] : [];
}

/** A resposta do GET .../versao: o nome da função, a versão do pacote e, se há, os recursos. */
export function respostaDaVersao(
  funcao: string,
  comAdaptador: boolean = temAdaptadorTelefone(),
): Response {
  const recursos = recursosDaEdge(comAdaptador);
  const corpo =
    recursos.length > 0
      ? { funcao, versao: VERSAO_DO_PACOTE, recursos }
      : { funcao, versao: VERSAO_DO_PACOTE };
  return new Response(JSON.stringify(corpo), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/** 500 do ambiente fora do formato (ambienteDaEdge = null). */
function semAmbiente(): Response {
  return new Response("erro", {
    status: 500,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
