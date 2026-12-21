// A linha só aparece com a edge certa no ar (U7 da revisão 3). A fábrica de produção só oferece a
// linha (ativar, ligar, rotas) quando as funções publicadas nina-worker e nina-ligacoes declaram a
// telefonia no GET .../versao. Com uma delas velha (a implantação parcial), as funções de tela
// devolvem o "Atualize as funções do servidor para usar a linha" e as rotas /linha/... dão 404.
//
// O formato que a edge declara (seção 12): { funcao, versao, recursos: [..., "telefonia"] }, com a
// lista de src/edge/comum.server.ts (recursosDaEdge), que só traz a telefonia no pacote com o
// adaptador real (Y4).
//
// No site, a fábrica confere as duas; na nina-ligacoes, só a nina-worker (a própria ela conhece).
// Ativar, ligar e retomar a ativação passam naHora (W6 da revisão 4): sem a guarda, e a falha
// recusa.
// A conferência fica guardada (por ref e pelas funções): GUARDA_PRONTA_MS quando todas declaram,
// GUARDA_VELHA_MS quando uma não declara, para a tela voltar logo depois do deploy. Uma leitura que
// falha (rede, prazo de 2 s) conta como velha e não fica guardada; P2-13: ela também apaga o
// resultado guardado (um Ativar ou Ligar recusado na hora não deixa o cartão dizer "pronta" por mais
// 5 min).
import { abrirPrazo, pedir, type OpcoesValidacao } from "@/features/servidor/http";

import { baseDasFuncoes, FUNCAO_LIGACOES, FUNCAO_WORKER } from "../nucleo/endereco-edge";
import { RECURSO_TELEFONIA, RECURSO_TRANSFERENCIA, RECURSO_RAMAL } from "./tipos";

export { RECURSO_TELEFONIA };

/** As funções que precisam declarar a telefonia (a nina-whatsapp não muda com a linha). */
export const FUNCOES_DA_LINHA = [FUNCAO_WORKER, FUNCAO_LIGACOES] as const;

export const GUARDA_PRONTA_MS = 5 * 60 * 1000;
export const GUARDA_VELHA_MS = 60 * 1000;
/** O prazo das leituras juntas (seção 12). */
export const PRAZO_VERSAO_MS = 2000;

/** O corpo do GET .../versao desta função declara a telefonia? */
export function declaraTelefonia(
  corpo: unknown,
  funcao: string,
  transferencia = false,
  navegador = false,
): boolean {
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return false;
  const o = corpo as Record<string, unknown>;
  const recursos = o["recursos"];
  return (
    o["funcao"] === funcao &&
    Array.isArray(recursos) &&
    recursos.includes(RECURSO_TELEFONIA) &&
    (!transferencia || recursos.includes(RECURSO_TRANSFERENCIA)) &&
    (!navegador || recursos.includes(RECURSO_RAMAL))
  );
}

type Guardada = { chave: string; pronta: boolean; ateMs: number };
let guardada: Guardada | null = null;

/**
 * As duas funções publicadas declaram a telefonia? Nunca lança: ref fora do formato, rede, tempo
 * esgotado ou resposta fora do formato contam como "não".
 */
export async function edgeProntaParaLinha(
  ref: string | null,
  opcoes?: OpcoesValidacao,
  agoraMs: number = Date.now(),
  funcoes: readonly string[] = FUNCOES_DA_LINHA,
  naHora = false,
  transferencia = false,
  navegador = false,
): Promise<boolean> {
  if (!ref || funcoes.length === 0) return false;
  const chave = `${ref}|${transferencia}|${navegador}|${funcoes.join(",")}`;
  // W6 da revisão 4: ativar e ligar leem na hora; a guarda é só para mostrar o cartão
  if (!naHora && guardada && guardada.chave === chave && guardada.ateMs > agoraMs) {
    return guardada.pronta;
  }
  let base: string;
  try {
    base = baseDasFuncoes(ref);
  } catch {
    return false;
  }
  const prazo = abrirPrazo(opcoes?.prazoMs ?? PRAZO_VERSAO_MS);
  try {
    const declaram = await Promise.all(
      funcoes.map(async (funcao) => {
        const r = await pedir(opcoes, prazo, `${base}/${funcao}/versao`, { method: "GET" });
        return r.status === 200 && declaraTelefonia(r.corpo, funcao, transferencia, navegador);
      }),
    );
    const pronta = declaram.every(Boolean);
    guardada = { chave, pronta, ateMs: agoraMs + (pronta ? GUARDA_PRONTA_MS : GUARDA_VELHA_MS) };
    return pronta;
  } catch {
    if (guardada?.chave === chave) guardada = null;
    return false;
  } finally {
    prazo.encerrar();
  }
}

/** Só para os testes: esquece a conferência guardada. */
export function esquecerConferenciaDaEdge(): void {
  guardada = null;
}
