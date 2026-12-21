// A leitura usa a chave publicável e o mesmo endereço do cliente gerado, inclusive
// no proxy do Lovable. O navegador não escolhe o projeto nem o canal da consulta.
import { CANAL } from "@/canal";
import { refDoSite } from "@/features/mensageria/endereco-site.server";
import { refDaUrlDoProjeto } from "@/features/mensageria/nucleo/endereco-edge";
import { supabase } from "@/integrations/supabase/client";

import { projetoValido } from "./acesso";

const PROXY = /^https:\/\/c--([a-f0-9-]{36})-prod\.lovable\.cloud\/?$/;

function enderecoValido(url: string, ref: string) {
  if (refDaUrlDoProjeto(url) === ref) return true;
  const id = PROXY.exec(url)?.[1];
  return !!id && projetoValido(id);
}

export async function lerModoDoSite(sinal: AbortSignal): Promise<unknown> {
  const ref = refDoSite();
  if (!ref) return null;
  // O proxy não traz o ref no domínio. Onde o servidor fornecer também a
  // identificação do projeto ou a URL direta, elas precisam concordar com o build.
  const ambiente = typeof process !== "undefined" ? process.env : undefined;
  const id = ambiente?.["SUPABASE_PROJECT_ID"];
  if (id !== undefined && id !== ref) return null;
  const publico = import.meta.env["VITE_SUPABASE_URL"] as string | undefined;
  const servidor = ambiente?.["SUPABASE_URL"];
  if (!publico || !enderecoValido(publico, ref)) return null;
  if (servidor !== undefined && !enderecoValido(servidor, ref)) return null;
  // A URL direta já comprovou o ref. Um segundo proxy precisa ser o mesmo.
  if (servidor && PROXY.test(servidor) && PROXY.exec(servidor)?.[1] !== PROXY.exec(publico)?.[1]) {
    return null;
  }

  const { data, error } = await supabase
    .rpc("modo_distribuicao_nina", { p_ref: ref, p_canal: CANAL })
    .abortSignal(sinal);
  return error ? null : data;
}
