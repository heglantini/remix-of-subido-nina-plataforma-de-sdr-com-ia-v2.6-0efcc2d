// Os corpos que a ElevenLabs manda à linha de telefone, no formato de fatos-elevenlabs-telefone.md
// (o início, o post_call_transcription e o call_initiation_failure), sem nenhum dado real: os
// números são de exemplo e os ids são inventados. Só os testes importam daqui.
import { assinarPosChamada } from "../../ligacoes/assinatura";
import { CABECALHO_SESSAO, FERRAMENTA_EQUIPE, VARIAVEL_LIGACAO } from "../../ligacoes/tipos";
import { CAMPO_NAO_LIGAR } from "../tipos";

export const BASE_LINHA =
  "https://abcdefghijklmnopqrst.supabase.co/functions/v1/nina-ligacoes/linha";

/** O corpo do webhook de início (Twilio ou SIP). */
export function corpoInicio(o: {
  agente: string;
  conversa: string;
  quemLiga?: string | null;
  chamado?: string | null;
  callSid?: string;
  sipHeaders?: Record<string, string>;
}): Record<string, unknown> {
  return {
    agent_id: o.agente,
    conversation_id: o.conversa,
    ...(o.quemLiga !== null ? { caller_id: o.quemLiga ?? "+5548988446890" } : {}),
    ...(o.chamado !== null ? { called_number: o.chamado ?? "+554833334444" } : {}),
    call_sid: o.callSid ?? "CA0000000000000000000000000000000a",
    ...(o.sipHeaders ? { sip_headers: o.sipHeaders } : {}),
  };
}

export type OpcoesPos = {
  conversa: string;
  numeroId: string;
  /** "inbound", "outbound" ou null (sem o campo). */
  direcao?: "inbound" | "outbound" | null;
  /** A nina_ligacao que o servidor mandou ao ligar. */
  ninaLigacao?: string;
  duracaoS?: number;
  status?: "done" | "failed";
  /** A ferramenta da equipe foi chamada. */
  equipe?: boolean;
  /** analysis.data_collection_results.nao_ligar.value */
  naoLigar?: boolean;
  resumo?: string;
  /** Os cabeçalhos da Meta (a ligação pelo WhatsApp). */
  doWhatsApp?: boolean;
  /** Sem o phone_number_id. */
  semNumero?: boolean;
};

function dadosDoPos(o: OpcoesPos, agoraMs: number): Record<string, unknown> {
  const comeco = Math.floor(agoraMs / 1000) - (o.duracaoS ?? 180);
  const vars: Record<string, unknown> = { system__caller_id: "+5548988446890" };
  if (o.ninaLigacao) vars[VARIAVEL_LIGACAO] = o.ninaLigacao;
  return {
    agent_id: "agent_x",
    conversation_id: o.conversa,
    status: o.status ?? "done",
    transcript: [
      { role: "agent", message: "Oi! Aqui é a Nina.", time_in_call_secs: 0 },
      {
        role: "user",
        message: "Quero saber o preço.",
        time_in_call_secs: 4,
        ...(o.equipe ? { tool_calls: [{ tool_name: FERRAMENTA_EQUIPE }] } : {}),
      },
    ],
    metadata: {
      start_time_unix_secs: comeco,
      call_duration_secs: o.duracaoS ?? 180,
      termination_reason: "end_call tool was called.",
      cost: 120,
      phone_call: {
        ...(o.direcao !== null ? { direction: o.direcao ?? "inbound" } : {}),
        ...(o.semNumero ? {} : { phone_number_id: o.numeroId }),
        agent_number: "+554833334444",
        external_number: "+5548988446890",
        type: "twilio",
        call_sid: "CA0000000000000000000000000000000b",
        ...(o.doWhatsApp
          ? {
              type: "sip_trunking",
              sip_header_dynamic_variables: {
                sip_wa_meta_phone_number_id: "123",
                sip_wa_meta_user_id: "BR.abc",
              },
            }
          : {}),
      },
    },
    analysis: {
      transcript_summary: o.resumo ?? "A pessoa pediu o preço.",
      ...(o.naoLigar !== undefined
        ? { data_collection_results: { [CAMPO_NAO_LIGAR]: { value: o.naoLigar } } }
        : {}),
    },
    conversation_initiation_client_data: { dynamic_variables: vars },
  };
}

export function corpoPos(o: OpcoesPos, agoraMs: number): Record<string, unknown> {
  return {
    type: "post_call_transcription",
    event_timestamp: Math.floor(agoraMs / 1000),
    data: dadosDoPos(o, agoraMs),
  };
}

/**
 * O call_initiation_failure, montado à parte do pós (P2-7): só o id da conversa, o agente, o motivo
 * e, se pedidos, a direção, o número e a nina_ligacao. Sem transcrição, análise nem o resto do
 * metadata.phone_call (o formato real fica para a captura da etapa 0, seção 16.1, item 3).
 */
export type OpcoesFalha = {
  conversa: string;
  /** O phone_number_id; ausente = o evento não o traz. */
  numeroId?: string;
  direcao?: "inbound" | "outbound";
  ninaLigacao?: string;
};

export function corpoFalha(o: OpcoesFalha, agoraMs: number): Record<string, unknown> {
  const tel: Record<string, unknown> = {
    ...(o.direcao ? { direction: o.direcao } : {}),
    ...(o.numeroId ? { phone_number_id: o.numeroId } : {}),
  };
  return {
    type: "call_initiation_failure",
    event_timestamp: Math.floor(agoraMs / 1000),
    data: {
      agent_id: "agent_x",
      conversation_id: o.conversa,
      failure_reason: "busy",
      ...(Object.keys(tel).length > 0 ? { metadata: { phone_call: tel } } : {}),
      ...(o.ninaLigacao
        ? {
            conversation_initiation_client_data: {
              dynamic_variables: { [VARIAVEL_LIGACAO]: o.ninaLigacao },
            },
          }
        : {}),
    },
  };
}

/** O pedido de uma ação da linha, com o Bearer e a sessão. */
export function pedidoDaLinha(
  linhaId: string,
  acao: string,
  corpo: unknown,
  cabecalhos: Record<string, string> = {},
): Request {
  return new Request(`${BASE_LINHA}/${linhaId}/${acao}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...cabecalhos },
    body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
  });
}

export function comBearer(token: string, sessao?: string): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    ...(sessao !== undefined ? { [CABECALHO_SESSAO]: sessao } : {}),
  };
}

/** O pós assinado como a ElevenLabs assina (ElevenLabs-Signature). */
export async function pedidoDoPos(
  linhaId: string,
  corpo: unknown,
  hmac: string,
  agoraMs: number,
): Promise<Request> {
  const cru = JSON.stringify(corpo);
  const assinatura = await assinarPosChamada(hmac, cru, Math.floor(agoraMs / 1000));
  return pedidoDaLinha(linhaId, "pos-chamada", cru, { "elevenlabs-signature": assinatura });
}
