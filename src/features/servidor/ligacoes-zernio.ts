// As ligações pelo WhatsApp na conexão da Zernio (spec, seção 4): ler o
// número, o limite e a saúde (number-info), conferir que as chamadas estão desligadas e achar o id
// do número na Zernio (o calling da conta), ligar as chamadas encaminhando para a ElevenLabs por SIP
// e desligar. Lógica pura, com o fetch injetado; Authorization: Bearer <apiKey>, como o resto da
// conexão da Zernio.
//
// - O usuário e a senha digest do encaminhamento são gerados por quem chama. A senha fica só em
//   memória: vai no POST e no tronco da ElevenLabs, e nunca para o banco, o log ou o resultado. O
//   usuário vai para o estado: é a marca de que o encaminhamento é desta ativação (Z3, Z4). O pedir
//   apaga o eco da chave e da senha antes de ler o corpo.
// - O ligar só termina bem com a confirmação positiva (a configuração do número relida, com o
//   nosso destino e o nosso usuário), e o desligar só desliga o encaminhamento que é nosso (Z4).
// - Nenhum texto da Zernio vai para a tela: só as mensagens fixas de ligacoes/mensagens.ts. A recusa
//   que vem da Meta pela Zernio (platformError.code 138015, 138018, 138014) vira a mesma falha da
//   conexão direta da Meta.

import { msgLigacoes } from "@/features/mensageria/ligacoes/mensagens";
import {
  DURACAO_MAX_AGENTE_S,
  SIP_ELEVENLABS,
  type FalhaLigacoes,
} from "@/features/mensageria/ligacoes/tipos";
import { BASE_ZERNIO } from "@/features/mensageria/gateways/zernio/traduzir";

import {
  abrirPrazo,
  FalhaDeRede,
  ler,
  lerNumero,
  lerTexto,
  pedir,
  TempoEsgotado,
  type OpcoesValidacao,
  type RespostaHttp,
} from "./http";
import type { NumeroMeta } from "./ligacoes-meta";

/** Os ids da Zernio (a conta, o número): sem barra, sem espaço, sem nada que mude o caminho. */
const ID_ZERNIO = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * O teto de uma chamada encaminhada (Z10): os 30 min da faixa do agente mais 1 min. É a válvula da
 * Zernio contra a chamada que fica aberta sem ninguém; quem encerra a ligação é o agente.
 */
export const MAX_CHAMADA_ZERNIO_S = DURACAO_MAX_AGENTE_S + 60;

/** O destino SIP da ElevenLabs para o número (o mesmo +E.164 do tronco, byte a byte). */
export function destinoElevenLabs(numero: string): string {
  const digitos = numero.replace(/\D/g, "");
  return `sip:+${digitos}@${SIP_ELEVENLABS.hostname}:${SIP_ELEVENLABS.port};transport=tls`;
}

/** O corpo do POST que liga as chamadas encaminhando para a ElevenLabs (seção 4). */
export function corpoLigarChamadasZernio(d: {
  accountId: string;
  numero: string;
  usuario: string;
  senha: string;
}) {
  return {
    accountId: d.accountId,
    forwardTo: destinoElevenLabs(d.numero),
    sipAuthUsername: d.usuario,
    sipAuthPassword: d.senha,
    forwardCallerId: "caller",
    recordingEnabled: false,
    maxCallDurationSeconds: MAX_CHAMADA_ZERNIO_S,
  } as const;
}

/**
 * O destino gravado na Zernio, comparado campo a campo com o que a ativação manda (Z4): true = é o
 * nosso (sip ou sips, o usuário "+<dígitos>" do número, com o "+" opcional, o host da ElevenLabs,
 * a porta 5061 ou nenhuma, e nenhum parâmetro além do transport=tls; sem caixa no esquema, no host
 * e nos parâmetros); false = outro destino bem formado (outro host, outro número, outra porta, um
 * tel:); null = sem destino ou fora de qualquer formato conhecido (não prova nada). Com `comMais`
 * (a confirmação do ligar), o "+" é obrigatório: a Zernio disca a URI como está gravada, e o
 * número importado na ElevenLabs só casa com o "+E.164" (Sol, rodada 7). Sem ele, a leitura não
 * confirma (`false`). No desligar com dono o "+" segue opcional: lá ele só reconhece o que é nosso,
 * junto com o usuário digest.
 */
function destinoExato(forwardTo: string | null, numero: string, comMais = false): boolean | null {
  const digitos = numero.replace(/\D/g, "");
  if (!forwardTo || !digitos) return null;
  const t = forwardTo.trim();
  if (/^tel:/i.test(t)) return false;
  const m = /^sips?:(\+?)([0-9]+)@([a-z0-9.-]+)(?::([0-9]+))?((?:;[^;?@\s]+)*)$/i.exec(t);
  if (!m) return null;
  const [, mais, usuario, host, porta, params] = m;
  if (usuario !== digitos) return false;
  if (comMais && mais !== "+") return false;
  if (host!.toLowerCase() !== SIP_ELEVENLABS.hostname) return false;
  if (porta !== undefined && Number(porta) !== SIP_ELEVENLABS.port) return false;
  return (params ?? "")
    .split(";")
    .filter(Boolean)
    .every((p) => p.toLowerCase() === "transport=tls");
}

/**
 * De quem é o encaminhamento ligado na Zernio (Z4): "nosso" = o destino exato e o usuário gravado
 * na ativação; "alheio" = outro usuário, ou outro destino sem usuário (outro sistema: a Nina não o
 * desliga); "incerto" = sem a prova (sem o usuário gravado, o nosso usuário com outro destino, o
 * destino fora do formato): só o admin confere, no painel.
 */
function donoDoEncaminhamento(
  config: ConfigNumeroZernio,
  numero: string,
  usuario: string | undefined,
): "nosso" | "alheio" | "incerto" {
  if (usuario === undefined) return "incerto";
  const destino = destinoExato(config.forwardTo, numero);
  if (config.usuario !== null) {
    if (config.usuario !== usuario) return "alheio";
    return destino === true ? "nosso" : "incerto";
  }
  return destino === false ? "alheio" : "incerto";
}

function urlDoNumero(numeroId: string, accountId?: string): string {
  const base = `${BASE_ZERNIO}/phone-numbers/${encodeURIComponent(numeroId)}/whatsapp/calling`;
  return accountId === undefined ? base : `${base}?accountId=${encodeURIComponent(accountId)}`;
}

/** O código da Meta que a Zernio repassa (platformError.code, ou platformError.error.code). */
function codigoDaMeta(corpo: unknown): number | undefined {
  return (
    lerNumero(corpo, "platformError", "code") ?? lerNumero(corpo, "platformError", "error", "code")
  );
}

/**
 * As falhas da Zernio (a tabela da seção 4); null = 2xx. `no` diz de que pedido é a resposta: o
 * 409 do ligar é o número num tronco SIP da Zernio; nos outros, a conta que pede reconexão.
 */
export function falhaZernio(r: RespostaHttp, no: "ler" | "ligar"): FalhaLigacoes | null {
  if (r.status >= 200 && r.status < 300) return null;
  const codigo = (lerTexto(r.corpo, "code") ?? "").trim();
  if (r.status === 401) return msgLigacoes.zernioChaveInvalida();
  if (r.status === 402) return msgLigacoes.zernioPlano();
  if (r.status === 403) {
    return codigo.toUpperCase() === "INBOX_REQUIRED"
      ? msgLigacoes.zernioPlano()
      : msgLigacoes.zernioChaveSemGrupo();
  }
  if (r.status === 404) return msgLigacoes.zernioReconectar();
  if (r.status === 409) {
    return no === "ligar" && codigo === "invalid_resource_state"
      ? msgLigacoes.zernioNoTronco()
      : msgLigacoes.zernioReconectar();
  }
  // 422 no ligar: a doc do POST cita a cobrança por uso, e o guia, também o limite do número
  if (r.status === 422) return msgLigacoes.zernioNaoElegivel();
  if (r.status === 429) return msgLigacoes.zernioMuitas();
  if (r.status === 400) {
    const meta = codigoDaMeta(r.corpo);
    if (meta === 138015) return msgLigacoes.metaLimite();
    if (meta === 138018) return msgLigacoes.metaRequisitoTecnico();
    if (meta === 138014) return msgLigacoes.metaPausada();
  }
  // o 400 sem código da Meta e o outro 4xx: no ligar, pode ter ligado (Z4), então o texto não
  // afirma que não ligou
  if (r.status >= 400 && r.status < 500) {
    return no === "ligar" ? msgLigacoes.zernioSemConfirmacao() : msgLigacoes.zernioFora();
  }
  return msgLigacoes.zernioFora();
}

function falhaDoErroZernio(e: unknown): FalhaLigacoes {
  if (e instanceof TempoEsgotado) return msgLigacoes.zernioTempo();
  if (e instanceof FalhaDeRede) return msgLigacoes.zernioSemRede();
  return msgLigacoes.zernioFora();
}

async function chamar(
  apiKey: string,
  url: string,
  init: { method: "GET" | "POST" | "DELETE"; corpo?: unknown },
  opcoes: OpcoesValidacao | undefined,
  segredos: readonly string[] = [],
): Promise<RespostaHttp> {
  const prazo = abrirPrazo(opcoes?.prazoMs);
  try {
    const headers: Record<string, string> = { Authorization: `Bearer ${apiKey.trim()}` };
    if (init.corpo !== undefined) headers["Content-Type"] = "application/json";
    return await pedir(
      opcoes,
      prazo,
      url,
      {
        method: init.method,
        headers,
        ...(init.corpo !== undefined ? { body: JSON.stringify(init.corpo) } : {}),
      },
      [apiKey, ...segredos],
    );
  } finally {
    prazo.encerrar();
  }
}

/**
 * O número (só dígitos), o limite de mensagens e a saúde do número, lidos na hora da Meta pela
 * Zernio (GET /whatsapp/number-info). O mesmo formato do lerNumeroMeta (Z5).
 */
export async function lerNumeroZernio(
  apiKey: string,
  accountId: string,
  opcoes?: OpcoesValidacao,
): Promise<({ ok: true } & NumeroMeta) | FalhaLigacoes> {
  if (!ID_ZERNIO.test(accountId)) return msgLigacoes.zernioReconectar();
  try {
    const r = await chamar(
      apiKey,
      `${BASE_ZERNIO}/whatsapp/number-info?accountId=${encodeURIComponent(accountId)}`,
      { method: "GET" },
      opcoes,
    );
    // o 400 daqui é "o número não está nesta conta": reconectar
    if (r.status === 400) return msgLigacoes.zernioReconectar();
    const falha = falhaZernio(r, "ler");
    if (falha) return falha;
    const numero = (lerTexto(r.corpo, "phone", "display_phone_number") ?? "").replace(/\D/g, "");
    if (numero.length < 8 || numero.length > 15) return msgLigacoes.zernioSemNumero();
    const limite = lerTexto(r.corpo, "phone", "messaging_limit_tier")?.trim().toUpperCase();
    const saude = lerTexto(r.corpo, "phone", "health_status", "can_send_message")
      ?.trim()
      .toUpperCase();
    return {
      ok: true,
      numero,
      limite: limite && /^[A-Z0-9_]{1,40}$/.test(limite) ? limite : null,
      saude: saude && /^[A-Z_]{1,40}$/.test(saude) ? saude : null,
    };
  } catch (e) {
    return falhaDoErroZernio(e);
  }
}

/**
 * Z5: as chamadas do número na Zernio (GET /whatsapp/calling). Devolve o id do número na Zernio (o
 * {id} do ligar e do desligar). Chamadas já ligadas, para qualquer destino, ocupam o número
 * (como a D33): a falha "meta_sip_em_uso", com o texto da Zernio.
 */
export async function conferirChamadasZernio(
  apiKey: string,
  accountId: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; numeroId: string } | FalhaLigacoes> {
  if (!ID_ZERNIO.test(accountId)) return msgLigacoes.zernioReconectar();
  try {
    const r = await chamar(
      apiKey,
      `${BASE_ZERNIO}/whatsapp/calling?accountId=${encodeURIComponent(accountId)}`,
      { method: "GET" },
      opcoes,
    );
    const falha = falhaZernio(r, "ler");
    if (falha) return falha;
    const ligadas = ler(r.corpo, "callingEnabled");
    if (ligadas === true) return msgLigacoes.zernioEmUso();
    // só o "false" explícito prova o número livre: a resposta sem o campo é falha de leitura
    if (ligadas !== false) return msgLigacoes.zernioFora();
    const numeroId = (lerTexto(r.corpo, "phoneNumberDocId") ?? "").trim();
    if (!ID_ZERNIO.test(numeroId)) return msgLigacoes.zernioFora();
    return { ok: true, numeroId };
  } catch (e) {
    return falhaDoErroZernio(e);
  }
}

/** A configuração de chamadas de um número na Zernio, como ela guarda (a senha nunca volta). */
type ConfigNumeroZernio = {
  ligadas: boolean;
  forwardTo: string | null;
  usuario: string | null;
  /** `sipAuthPasswordConfigured`: true = há senha digest guardada lá; ausente ou outro valor = null */
  senhaGuardada: boolean | null;
};

/**
 * Lê a configuração de chamadas do número (GET /phone-numbers/{id}/whatsapp/calling, grupo
 * telephony). Lança TempoEsgotado ou FalhaDeRede; a resposta que não é 2xx volta como status, e o
 * 2xx sem o callingEnabled booleano volta com o status 0 (fora do formato: não prova nada).
 */
async function lerConfigNumero(
  apiKey: string,
  numeroId: string,
  opcoes: OpcoesValidacao | undefined,
): Promise<{ ok: true; config: ConfigNumeroZernio } | { ok: false; status: number }> {
  const r = await chamar(apiKey, urlDoNumero(numeroId), { method: "GET" }, opcoes);
  if (r.status < 200 || r.status >= 300) return { ok: false, status: r.status };
  const ligadas = ler(r.corpo, "callingEnabled");
  if (typeof ligadas !== "boolean") return { ok: false, status: 0 };
  const usuario = lerTexto(r.corpo, "sipAuthUsername");
  const senha = ler(r.corpo, "sipAuthPasswordConfigured");
  return {
    ok: true,
    config: {
      ligadas,
      forwardTo: lerTexto(r.corpo, "forwardTo") ?? null,
      usuario: usuario === undefined ? null : usuario,
      senhaGuardada: typeof senha === "boolean" ? senha : null,
    },
  };
}

/**
 * As recusas que a Zernio dá antes de escrever qualquer coisa (as travas de chave, plano, número,
 * tronco e limite de pedidos): só com elas a ativação sabe que nada foi ligado (Z4).
 */
const RECUSA_ANTES_DE_ESCREVER = new Set([401, 402, 403, 404, 409, 422, 429]);

/** A falha do ligar, com `aplicado` (Z4). */
export type FalhaLigarZernio = FalhaLigacoes & { aplicado: "nao" | "talvez" };

/**
 * Liga as chamadas do número encaminhando para a ElevenLabs (Z4, o último passo da ativação) e
 * confirma relendo a configuração do número: ligada, com o nosso destino (com o "+"), o nosso
 * usuário e a senha digest guardada. Na falha, a regra única da Z4: `aplicado: "nao"` só nas
 * recusas antes de escrever; "talvez" no 400 (a Meta pode ter sido chamada), no outro 4xx, no 5xx,
 * no 2xx sem a confirmação, no tempo esgotado e na rede (sem resposta, a escrita pode chegar
 * depois: a desmontagem deixa a pendência manual, Z4).
 */
export async function ligarChamadasZernio(
  apiKey: string,
  d: { accountId: string; numeroId: string; numero: string; usuario: string; senha: string },
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true } | FalhaLigarZernio> {
  if (!ID_ZERNIO.test(d.accountId) || !ID_ZERNIO.test(d.numeroId)) {
    return { ...msgLigacoes.zernioReconectar(), aplicado: "nao" };
  }
  try {
    const r = await chamar(
      apiKey,
      urlDoNumero(d.numeroId),
      { method: "POST", corpo: corpoLigarChamadasZernio(d) },
      opcoes,
      [d.senha],
    );
    const falha = falhaZernio(r, "ligar");
    if (falha)
      return { ...falha, aplicado: RECUSA_ANTES_DE_ESCREVER.has(r.status) ? "nao" : "talvez" };
  } catch (e) {
    return { ...falhaDoErroZernio(e), aplicado: "talvez" };
  }
  // a confirmação positiva: o 2xx sozinho (vazio, ilegível, ou com success) não basta
  try {
    const lida = await lerConfigNumero(apiKey, d.numeroId, opcoes);
    if (
      lida.ok &&
      lida.config.ligadas &&
      destinoExato(lida.config.forwardTo, d.numero, true) === true &&
      lida.config.usuario === d.usuario &&
      // a senha digest guardada lá (https://docs.zernio.com/whatsapp/get-whatsapp-calling): sem
      // ela, a Zernio não responde ao desafio do tronco, e a chamada não chega ao agente (Sol,
      // rodada 7)
      lida.config.senhaGuardada === true
    ) {
      return { ok: true };
    }
    return { ...msgLigacoes.zernioSemConfirmacao(), aplicado: "talvez" };
  } catch (e) {
    return { ...falhaDoErroZernio(e), aplicado: "talvez" };
  }
}

/**
 * O fim do desligar (Z7): "saiu" (as chamadas já desligadas lá, ou o encaminhamento é de outro
 * sistema e fica como está: nada foi escrito), "desligou" (o DELETE saiu agora, com 2xx: uma
 * escrita que a Meta pode aplicar depois), "manual" (sem DELETE: na leitura, 404, a Zernio não
 * acha mais o número ou a conta, ou 401 e 403, a chave não alcança mais; ou o encaminhamento sem
 * prova de dono; só o admin confere no painel), "tentou" (a leitura achou o nosso encaminhamento
 * ligado e o DELETE saiu, mas voltou 401, 403 ou 404: só o admin confere, e o clique que leu as
 * chamadas ligadas nunca vale como confirmação; Sol, rodada 8) ou "ficou" (outra falha: tentar de
 * novo).
 */
export type FimDesligarZernio = "saiu" | "desligou" | "manual" | "tentou" | "ficou";

/**
 * O desligar com dono (Z4): lê a configuração do número e só manda o DELETE se as chamadas estão
 * ligadas para o nosso destino exato, com o usuário gravado na ativação. O encaminhamento de outro
 * sistema nunca é desligado ("saiu"); sem a prova de quem é (sem o usuário gravado, o destino fora
 * do formato), "manual". Nunca lança.
 */
export async function desligarChamadasZernio(
  apiKey: string,
  d: { accountId: string; numeroId: string; numero: string; usuario?: string },
  opcoes?: OpcoesValidacao,
): Promise<FimDesligarZernio> {
  if (!apiKey.trim()) return "ficou";
  // ids fora do formato nunca chegam a um pedido: só o admin, no painel
  if (!ID_ZERNIO.test(d.accountId) || !ID_ZERNIO.test(d.numeroId)) return "manual";
  try {
    const lida = await lerConfigNumero(apiKey, d.numeroId, opcoes);
    // 404: a Zernio não acha o número; 401 e 403: a chave não alcança mais (só o admin, no painel)
    if (!lida.ok) return [401, 403, 404].includes(lida.status) ? "manual" : "ficou";
    if (!lida.config.ligadas) return "saiu";
    const dono = donoDoEncaminhamento(lida.config, d.numero, d.usuario);
    if (dono === "alheio") {
      console.log("ligacoes_zernio_alheia");
      return "saiu";
    }
    // sem a prova de que é o nosso, nada de DELETE: só o admin, no painel
    if (dono === "incerto") {
      console.log("ligacoes_zernio_incerta");
      return "manual";
    }
    const r = await chamar(
      apiKey,
      urlDoNumero(d.numeroId, d.accountId),
      { method: "DELETE" },
      opcoes,
    );
    if (r.status >= 200 && r.status < 300) return "desligou";
    return [401, 403, 404].includes(r.status) ? "tentou" : "ficou";
  } catch {
    return "ficou";
  }
}
