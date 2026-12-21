// As ligações pela Zernio (spec, seção 4), com dublês que seguem o
// contrato da documentação pública da Zernio (OpenAPI 1.20261210): nada chama a Zernio de verdade.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Fetch } from "./http";
import { montarTronco } from "./ligacoes-elevenlabs";
import {
  conferirChamadasZernio,
  corpoLigarChamadasZernio,
  desligarChamadasZernio,
  destinoElevenLabs,
  falhaZernio,
  lerNumeroZernio,
  ligarChamadasZernio,
  MAX_CHAMADA_ZERNIO_S,
} from "./ligacoes-zernio";

const CHAVE = "sk_zernio_CHAVE_LIGACOES_123456789";
const SENHA = "senha-digest-gerada-SENHA_445566";
const USUARIO = "nina-usuario-sip-9f8e7d";
const CONTA = "66b2e19d8c3f5a7e9d0b1c2d";
const NUMERO_ID = "66f6c3d4e5f6a7b8c9d0e1f3";
const BASE = "https://zernio.com/api/v1";

type Resposta = { status: number; corpo?: unknown; lancar?: Error };
type Chamada = { url: string; init: RequestInit };

function fetchFalso(...respostas: Resposta[]) {
  const chamadas: Chamada[] = [];
  let i = 0;
  const fetch: Fetch = async (url, init) => {
    chamadas.push({ url, init: init ?? {} });
    const r = respostas[Math.min(i, respostas.length - 1)];
    i += 1;
    if (!r) throw new Error("sem resposta configurada");
    if (r.lancar) throw r.lancar;
    const texto = r.corpo === undefined ? "" : JSON.stringify(r.corpo);
    return { status: r.status, text: async () => texto } as unknown as Response;
  };
  return { fetch, chamadas };
}

function semSegredos(valor: unknown) {
  const texto = JSON.stringify(valor);
  expect(texto).not.toContain(CHAVE);
  expect(texto).not.toContain(SENHA);
}

function cabecalho(c: Chamada, nome: string): string | undefined {
  return (c.init.headers as Record<string, string> | undefined)?.[nome];
}

let espioes: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => {
  espioes = [
    vi.spyOn(console, "log").mockImplementation(() => {}),
    vi.spyOn(console, "error").mockImplementation(() => {}),
  ];
});
afterEach(() => {
  // nada de chave ou senha em log
  for (const e of espioes) {
    for (const args of e.mock.calls) semSegredos(args);
    e.mockRestore();
  }
});

/** O corpo do number-info (getWhatsAppNumberInfo). */
const NUMBER_INFO = {
  phone: {
    display_phone_number: "+55 11 91234-5678",
    verified_name: "Sua empresa",
    quality_rating: "GREEN",
    messaging_limit_tier: "TIER_2K",
    status: "CONNECTED",
    platform_type: "CLOUD_API",
    health_status: { can_send_message: "AVAILABLE", entities: [] },
  },
  waba: { name: "Sua empresa", business_verification_status: "verified" },
};

/** O corpo do GET /v1/whatsapp/calling (getWhatsAppCallingConfig) com as chamadas desligadas. */
const CALLING_DESLIGADO = {
  phoneNumberDocId: NUMERO_ID,
  phoneNumber: "+5511912345678",
  callingEnabled: false,
  callDeepLink: null,
  forwardTo: null,
  recordingEnabled: false,
  sipAuthUsername: null,
  sipAuthPasswordConfigured: false,
  callerIdMode: "business",
  callerIdVerified: true,
  maxCallDurationSeconds: null,
  forwardCallerId: "business",
};

describe("destino e corpo do ligar (Z3, Z10)", () => {
  it("o forwardTo é o SIP da ElevenLabs com o número em +E.164, igual ao do tronco", () => {
    expect(destinoElevenLabs("55 11 91234-5678")).toBe(
      "sip:+5511912345678@sip.rtc.elevenlabs.io:5061;transport=tls",
    );
    const tronco = montarTronco({
      conexaoId: "c1",
      numero: "5511912345678",
      senha: SENHA,
      zernio: { usuario: USUARIO },
    });
    expect(destinoElevenLabs("5511912345678")).toContain(`sip:${tronco.phone_number}@`);
  });

  it("o corpo leva as credenciais, o caller, sem gravação e com o teto de 31 min", () => {
    expect(
      corpoLigarChamadasZernio({
        accountId: CONTA,
        numero: "5511912345678",
        usuario: USUARIO,
        senha: SENHA,
      }),
    ).toEqual({
      accountId: CONTA,
      forwardTo: "sip:+5511912345678@sip.rtc.elevenlabs.io:5061;transport=tls",
      sipAuthUsername: USUARIO,
      sipAuthPassword: SENHA,
      forwardCallerId: "caller",
      recordingEnabled: false,
      maxCallDurationSeconds: 1860,
    });
    expect(MAX_CHAMADA_ZERNIO_S).toBeGreaterThanOrEqual(30);
    expect(MAX_CHAMADA_ZERNIO_S).toBeLessThanOrEqual(14_400);
  });
});

describe("o tronco da ElevenLabs para a Zernio (Z3)", () => {
  it("usuário gerado, sem domínio remoto, mídia cifrada, só entrada", () => {
    const t = montarTronco({
      conexaoId: "c1",
      numero: "5511912345678",
      senha: SENHA,
      zernio: { usuario: USUARIO },
    });
    expect(t.phone_number).toBe("+5511912345678");
    expect(t.supports_inbound).toBe(true);
    expect(t.supports_outbound).toBe(false);
    expect(t.outbound_trunk_config).toBeNull();
    expect(t.inbound_trunk_config).toEqual({
      media_encryption: "required",
      credentials: { username: USUARIO, password: SENHA },
      attributes_to_headers: {},
    });
  });

  it("o da Meta não muda", () => {
    const t = montarTronco({ conexaoId: "c1", numero: "5511912345678", senha: SENHA });
    expect(t.inbound_trunk_config).toEqual({
      media_encryption: "required",
      credentials: { username: "5511912345678", password: SENHA },
      remote_domains: ["wa.meta.vc"],
      attributes_to_headers: {},
    });
  });
});

describe("lerNumeroZernio", () => {
  it("lê o número, o tier e a saúde pelo number-info, com a chave no Bearer", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: NUMBER_INFO });
    const r = await lerNumeroZernio(CHAVE, CONTA, { fetch });
    expect(r).toEqual({ ok: true, numero: "5511912345678", limite: "TIER_2K", saude: "AVAILABLE" });
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]!.url).toBe(`${BASE}/whatsapp/number-info?accountId=${CONTA}`);
    expect(chamadas[0]!.init.method).toBe("GET");
    expect(cabecalho(chamadas[0]!, "Authorization")).toBe(`Bearer ${CHAVE}`);
    expect(chamadas[0]!.init.redirect).toBe("manual");
  });

  it("tier e saúde ausentes viram null; tier baixo passa como veio", async () => {
    const { fetch } = fetchFalso({
      status: 200,
      corpo: {
        phone: { display_phone_number: "+55 11 91234-5678", messaging_limit_tier: "tier_250" },
      },
    });
    const r = await lerNumeroZernio(CHAVE, CONTA, { fetch });
    expect(r).toEqual({ ok: true, numero: "5511912345678", limite: "TIER_250", saude: null });
  });

  it("sem número válido: falha passageira", async () => {
    const { fetch } = fetchFalso({ status: 200, corpo: { phone: {} } });
    const r = await lerNumeroZernio(CHAVE, CONTA, { fetch });
    expect(r).toMatchObject({ ok: false, erro: "provedor_fora" });
  });

  it("id da conta fora do formato: nada é chamado", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: NUMBER_INFO });
    const r = await lerNumeroZernio(CHAVE, "../contas", { fetch });
    expect(r).toMatchObject({ ok: false, erro: "zernio_reconectar" });
    expect(chamadas).toHaveLength(0);
  });

  it("o 400 do number-info é o número fora da conta: reconectar", async () => {
    const { fetch } = fetchFalso({ status: 400, corpo: { error: "Phone number ID not found" } });
    expect(await lerNumeroZernio(CHAVE, CONTA, { fetch })).toMatchObject({
      ok: false,
      erro: "zernio_reconectar",
    });
  });

  it("o eco da chave no corpo não chega ao resultado", async () => {
    const { fetch } = fetchFalso({
      status: 401,
      corpo: { error: `invalid key ${CHAVE}`, code: "invalid_credentials" },
    });
    const r = await lerNumeroZernio(CHAVE, CONTA, { fetch });
    expect(r).toMatchObject({ ok: false, erro: "zernio_chave_invalida" });
    semSegredos(r);
  });

  it("rede e tempo viram as falhas passageiras", async () => {
    const rede = fetchFalso({ status: 0, lancar: new TypeError("fetch failed") });
    expect(await lerNumeroZernio(CHAVE, CONTA, { fetch: rede.fetch })).toMatchObject({
      ok: false,
      erro: "provedor_fora",
    });
    const lento: Fetch = (_url, init) =>
      new Promise((_r, rejeitar) =>
        init?.signal?.addEventListener("abort", () => rejeitar(new Error("abortado"))),
      );
    expect(await lerNumeroZernio(CHAVE, CONTA, { fetch: lento, prazoMs: 5 })).toMatchObject({
      ok: false,
      erro: "tempo_esgotado",
    });
  });
});

describe("conferirChamadasZernio (Z5)", () => {
  it("chamadas desligadas: devolve o id do número", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: CALLING_DESLIGADO });
    const r = await conferirChamadasZernio(CHAVE, CONTA, { fetch });
    expect(r).toEqual({ ok: true, numeroId: NUMERO_ID });
    expect(chamadas[0]!.url).toBe(`${BASE}/whatsapp/calling?accountId=${CONTA}`);
    expect(chamadas[0]!.init.method).toBe("GET");
  });

  it("chamadas ligadas, para qualquer destino: o número está ocupado", async () => {
    for (const forwardTo of ["tel:+13105559876", destinoElevenLabs("5511912345678")]) {
      const { fetch } = fetchFalso({
        status: 200,
        corpo: { ...CALLING_DESLIGADO, callingEnabled: true, forwardTo },
      });
      const r = await conferirChamadasZernio(CHAVE, CONTA, { fetch });
      expect(r).toMatchObject({ ok: false, erro: "meta_sip_em_uso" });
      expect((r as { mensagem: string }).mensagem).toContain("Zernio");
    }
  });

  it("desligadas com um destino antigo guardado: livre (o POST troca o destino)", async () => {
    const { fetch } = fetchFalso({
      status: 200,
      corpo: {
        ...CALLING_DESLIGADO,
        forwardTo: "tel:+13105559876",
        sipAuthPasswordConfigured: true,
      },
    });
    expect(await conferirChamadasZernio(CHAVE, CONTA, { fetch })).toEqual({
      ok: true,
      numeroId: NUMERO_ID,
    });
  });

  it("sem o callingEnabled false explícito: falha de leitura, nunca o número livre", async () => {
    for (const corpo of [
      { phoneNumberDocId: NUMERO_ID },
      { ...CALLING_DESLIGADO, callingEnabled: null },
      { ...CALLING_DESLIGADO, callingEnabled: "false" },
    ]) {
      const { fetch } = fetchFalso({ status: 200, corpo });
      expect(await conferirChamadasZernio(CHAVE, CONTA, { fetch })).toMatchObject({
        ok: false,
        erro: "provedor_fora",
      });
    }
  });

  it("sem o id do número: falha passageira", async () => {
    const { fetch } = fetchFalso({
      status: 200,
      corpo: { ...CALLING_DESLIGADO, phoneNumberDocId: "a/b" },
    });
    expect(await conferirChamadasZernio(CHAVE, CONTA, { fetch })).toMatchObject({
      ok: false,
      erro: "provedor_fora",
    });
  });

  it("402, 403 do Inbox, 403 de grupo, 404 e 409", async () => {
    const casos: [Resposta, string][] = [
      [{ status: 402, corpo: { code: "PAYMENT_REQUIRED" } }, "zernio_plano"],
      [{ status: 403, corpo: { code: "INBOX_REQUIRED" } }, "zernio_plano"],
      [
        { status: 403, corpo: { code: "insufficient_permissions", required_group: "accounts" } },
        "zernio_chave_sem_grupo",
      ],
      [{ status: 404, corpo: { error: "not found" } }, "zernio_reconectar"],
      [{ status: 409, corpo: { code: "ads_connection_required" } }, "zernio_reconectar"],
      [{ status: 429, corpo: {} }, "provedor_fora"],
      [{ status: 503, corpo: {} }, "provedor_fora"],
    ];
    for (const [resposta, erro] of casos) {
      const { fetch } = fetchFalso(resposta);
      expect(await conferirChamadasZernio(CHAVE, CONTA, { fetch })).toMatchObject({
        ok: false,
        erro,
      });
    }
  });
});

describe("ligarChamadasZernio (Z4)", () => {
  const dados = {
    accountId: CONTA,
    numeroId: NUMERO_ID,
    numero: "5511912345678",
    usuario: USUARIO,
    senha: SENHA,
  };
  /** A configuração do número relida depois do POST (getWhatsAppCalling por número). */
  const CONFIRMADA = {
    phoneNumber: "+5511912345678",
    callingEnabled: true,
    forwardTo: destinoElevenLabs("5511912345678"),
    sipAuthUsername: USUARIO,
    sipAuthPasswordConfigured: true,
    recordingEnabled: false,
    maxCallDurationSeconds: MAX_CHAMADA_ZERNIO_S,
    forwardCallerId: "caller",
  };
  const POST_OK = {
    status: 200,
    corpo: {
      success: true,
      callingEnabled: true,
      sipHostname: "sip.telnyx.com",
      forwardTo: destinoElevenLabs("5511912345678"),
      callerIdMode: "business",
    },
  };

  it("POST no número com o corpo da seção 4 e a confirmação positiva lendo o número", async () => {
    const { fetch, chamadas } = fetchFalso(POST_OK, { status: 200, corpo: CONFIRMADA });
    const r = await ligarChamadasZernio(CHAVE, dados, { fetch });
    expect(r).toEqual({ ok: true });
    expect(chamadas).toHaveLength(2);
    expect(chamadas[0]!.url).toBe(`${BASE}/phone-numbers/${NUMERO_ID}/whatsapp/calling`);
    expect(chamadas[0]!.init.method).toBe("POST");
    expect(cabecalho(chamadas[0]!, "Content-Type")).toBe("application/json");
    expect(JSON.parse(chamadas[0]!.init.body as string)).toEqual(corpoLigarChamadasZernio(dados));
    expect(chamadas[1]!.url).toBe(`${BASE}/phone-numbers/${NUMERO_ID}/whatsapp/calling`);
    expect(chamadas[1]!.init.method).toBe("GET");
    expect(cabecalho(chamadas[1]!, "Authorization")).toBe(`Bearer ${CHAVE}`);
  });

  it("o destino é comparado campo a campo, sem depender da porta padrão, do transporte nem da caixa", async () => {
    const { fetch } = fetchFalso(POST_OK, {
      status: 200,
      corpo: { ...CONFIRMADA, forwardTo: "SIP:+5511912345678@SIP.RTC.ELEVENLABS.IO" },
    });
    expect(await ligarChamadasZernio(CHAVE, dados, { fetch })).toEqual({ ok: true });
    // um trecho igual dentro de outro destino não confirma
    for (const forwardTo of [
      "sip:+5511912345678@sip.rtc.elevenlabs.io.outro.com",
      "sip:+55119123456789@sip.rtc.elevenlabs.io",
      "sip:+5511912345678@sip.rtc.elevenlabs.io:5060",
      "sip:+5511912345678@sip.rtc.elevenlabs.io;transport=udp",
      // sem o "+": a Zernio disca a URI como está, e o número importado na ElevenLabs não casa
      // (https://docs.zernio.com/platforms/voice/integrations/elevenlabs; Sol, rodada 7)
      "sip:5511912345678@sip.rtc.elevenlabs.io:5061;transport=tls",
    ]) {
      const outro = fetchFalso(POST_OK, { status: 200, corpo: { ...CONFIRMADA, forwardTo } });
      expect(await ligarChamadasZernio(CHAVE, dados, { fetch: outro.fetch })).toMatchObject({
        ok: false,
        erro: "zernio_sem_confirmacao",
      });
    }
  });

  it("2xx sem a confirmação positiva: falha, pode ter aplicado", async () => {
    const relidas: Resposta[] = [
      // desligadas, outro destino, outro usuário, sem usuário
      { status: 200, corpo: { ...CONFIRMADA, callingEnabled: false } },
      { status: 200, corpo: { ...CONFIRMADA, forwardTo: "sip:+5511912345678@outro.exemplo.com" } },
      { status: 200, corpo: { ...CONFIRMADA, sipAuthUsername: "outro-usuario" } },
      { status: 200, corpo: { ...CONFIRMADA, sipAuthUsername: null } },
      // sem a senha digest guardada lá, ou sem dizer (Sol, rodada 7)
      { status: 200, corpo: { ...CONFIRMADA, sipAuthPasswordConfigured: false } },
      { status: 200, corpo: { ...CONFIRMADA, sipAuthPasswordConfigured: undefined } },
      { status: 200, corpo: { ...CONFIRMADA, sipAuthPasswordConfigured: "true" } },
      // vazio, ilegível, erro na leitura
      { status: 200 },
      { status: 200, corpo: "<html>" },
      { status: 500, corpo: {} },
    ];
    for (const relida of relidas) {
      const { fetch } = fetchFalso(POST_OK, relida);
      const r = await ligarChamadasZernio(CHAVE, dados, { fetch });
      expect(r).toMatchObject({ ok: false, erro: "zernio_sem_confirmacao", aplicado: "talvez" });
      // o texto não afirma que a Zernio não ligou (Sol, rodada 3 do plano)
      expect((r as { mensagem: string }).mensagem).toContain("Não deu para confirmar");
    }
    // o POST com 2xx vazio, ilegível ou dizendo que não deu certo também passa pela confirmação
    for (const corpo of [undefined, "ok", { success: false, callingEnabled: false }]) {
      const { fetch } = fetchFalso(
        { status: 200, corpo },
        { status: 200, corpo: { callingEnabled: false } },
      );
      expect(await ligarChamadasZernio(CHAVE, dados, { fetch })).toMatchObject({
        ok: false,
        aplicado: "talvez",
      });
    }
    // a leitura da confirmação sem resposta
    const { fetch } = fetchFalso(POST_OK, { status: 0, lancar: new TypeError("fetch failed") });
    expect(await ligarChamadasZernio(CHAVE, dados, { fetch })).toMatchObject({
      ok: false,
      aplicado: "talvez",
    });
  });

  it("a recusa da Meta pela Zernio vira a falha da Meta; o 400 pode ter aplicado", async () => {
    const casos: [number, string][] = [
      [138015, "meta_limite"],
      [138018, "meta_requisito_tecnico"],
      [138014, "meta_pausada"],
    ];
    for (const [codigo, erro] of casos) {
      const { fetch, chamadas } = fetchFalso({
        status: 400,
        corpo: {
          error: "Meta refused",
          type: "platform_error",
          code: "platform_api_error",
          platform: "meta",
          platformError: { code: codigo },
        },
      });
      const r = await ligarChamadasZernio(CHAVE, dados, { fetch });
      expect(r).toMatchObject({ ok: false, erro, aplicado: "talvez" });
      // sem a confirmação: a resposta já é a falha
      expect(chamadas).toHaveLength(1);
    }
    // a Meta inteira dentro do platformError também vale
    const { fetch } = fetchFalso({
      status: 400,
      corpo: { code: "platform_api_error", platformError: { error: { code: 138015 } } },
    });
    expect(await ligarChamadasZernio(CHAVE, dados, { fetch })).toMatchObject({
      erro: "meta_limite",
    });
  });

  it("as recusas antes de escrever: nada foi ligado", async () => {
    const casos: [Resposta, string][] = [
      [{ status: 401, corpo: { code: "invalid_credentials" } }, "zernio_chave_invalida"],
      [{ status: 422, corpo: { error: "Not eligible" } }, "zernio_recusou"],
      [{ status: 402, corpo: { code: "insufficient_balance" } }, "zernio_plano"],
      [{ status: 403, corpo: { code: "INBOX_REQUIRED" } }, "zernio_plano"],
      [{ status: 404, corpo: { code: "account_not_found" } }, "zernio_reconectar"],
      [{ status: 409, corpo: { code: "invalid_resource_state" } }, "meta_sip_em_uso"],
      [{ status: 409, corpo: { code: "account_parked" } }, "zernio_reconectar"],
      [
        { status: 403, corpo: { code: "insufficient_permissions", required_group: "telephony" } },
        "zernio_chave_sem_grupo",
      ],
      [{ status: 429, corpo: {} }, "provedor_fora"],
    ];
    for (const [resposta, erro] of casos) {
      const { fetch } = fetchFalso(resposta);
      expect(await ligarChamadasZernio(CHAVE, dados, { fetch })).toMatchObject({
        ok: false,
        erro,
        aplicado: "nao",
      });
    }
  });

  it("o 422 tem o texto das duas causas; o 400 sem código da Meta não afirma nada e lembra a coexistência", async () => {
    const um = fetchFalso({ status: 422, corpo: {} });
    const r422 = await ligarChamadasZernio(CHAVE, dados, { fetch: um.fetch });
    expect((r422 as { mensagem: string }).mensagem).toContain("cobrança por uso");
    expect((r422 as { mensagem: string }).mensagem).toContain("2.000");
    const dois = fetchFalso({ status: 400, corpo: { error: "forwardTo is the number itself" } });
    const r400 = await ligarChamadasZernio(CHAVE, dados, { fetch: dois.fetch });
    expect(r400).toMatchObject({ ok: false, erro: "zernio_sem_confirmacao", aplicado: "talvez" });
    expect((r400 as { mensagem: string }).mensagem).toContain("WhatsApp Business");
  });

  it("outro 4xx, 5xx, rede e tempo: pode ter aplicado", async () => {
    for (const status of [418, 502]) {
      const { fetch } = fetchFalso({ status, corpo: {} });
      expect(await ligarChamadasZernio(CHAVE, dados, { fetch })).toMatchObject({
        ok: false,
        aplicado: "talvez",
      });
    }
    const rede = fetchFalso({ status: 0, lancar: new TypeError("fetch failed") });
    expect(await ligarChamadasZernio(CHAVE, dados, { fetch: rede.fetch })).toMatchObject({
      erro: "provedor_fora",
      aplicado: "talvez",
    });
    const lento: Fetch = (_url, init) =>
      new Promise((_r, rejeitar) =>
        init?.signal?.addEventListener("abort", () => rejeitar(new Error("abortado"))),
      );
    expect(await ligarChamadasZernio(CHAVE, dados, { fetch: lento, prazoMs: 5 })).toMatchObject({
      erro: "tempo_esgotado",
      aplicado: "talvez",
    });
  });

  it("o eco da senha e da chave nunca chega ao resultado", async () => {
    const { fetch } = fetchFalso({
      status: 400,
      corpo: { error: `bad sipAuthPassword ${SENHA} for key ${CHAVE}` },
    });
    const r = await ligarChamadasZernio(CHAVE, dados, { fetch });
    semSegredos(r);
  });

  it("ids fora do formato: nada é chamado", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: {} });
    const r = await ligarChamadasZernio(CHAVE, { ...dados, numeroId: "x/../y" }, { fetch });
    expect(r).toMatchObject({ ok: false, aplicado: "nao" });
    expect(chamadas).toHaveLength(0);
  });
});

describe("desligarChamadasZernio (Z4, Z7): o desligar com dono", () => {
  const dados = {
    accountId: CONTA,
    numeroId: NUMERO_ID,
    numero: "5511912345678",
    usuario: USUARIO,
  };
  const NOSSA = {
    callingEnabled: true,
    forwardTo: destinoElevenLabs("5511912345678"),
    sipAuthUsername: USUARIO,
  };

  it("o nosso encaminhamento ligado: lê o número e manda o DELETE com o accountId; o 2xx é uma escrita agora", async () => {
    for (const status of [200, 204]) {
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo: NOSSA }, { status, corpo: {} });
      expect(await desligarChamadasZernio(CHAVE, dados, { fetch })).toBe("desligou");
      expect(chamadas[0]!.url).toBe(`${BASE}/phone-numbers/${NUMERO_ID}/whatsapp/calling`);
      expect(chamadas[0]!.init.method).toBe("GET");
      expect(chamadas[1]!.url).toBe(
        `${BASE}/phone-numbers/${NUMERO_ID}/whatsapp/calling?accountId=${CONTA}`,
      );
      expect(chamadas[1]!.init.method).toBe("DELETE");
    }
  });

  it("já desligadas lá: saiu, sem DELETE", async () => {
    const { fetch, chamadas } = fetchFalso({
      status: 200,
      corpo: { ...NOSSA, callingEnabled: false },
    });
    expect(await desligarChamadasZernio(CHAVE, dados, { fetch })).toBe("saiu");
    expect(chamadas).toHaveLength(1);
  });

  it("o encaminhamento de outro sistema (outro usuário, ou outro destino sem usuário) nunca é desligado", async () => {
    for (const corpo of [
      { ...NOSSA, sipAuthUsername: "usuario-de-outra-ativacao" },
      { ...NOSSA, forwardTo: "sip:+5511912345678@pbx.outra-empresa.com", sipAuthUsername: null },
      { ...NOSSA, forwardTo: "tel:+5511900000000", sipAuthUsername: null },
      // o mesmo número num subdomínio parecido não é a ElevenLabs
      {
        ...NOSSA,
        forwardTo: "sip:+5511912345678@sip.rtc.elevenlabs.io.outro.com",
        sipAuthUsername: null,
      },
      {
        ...NOSSA,
        forwardTo: "sip:+5511912345678@sip.rtc.elevenlabs.io:5062",
        sipAuthUsername: null,
      },
    ]) {
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo });
      expect(await desligarChamadasZernio(CHAVE, dados, { fetch })).toBe("saiu");
      expect(chamadas.map((c) => c.init.method)).toEqual(["GET"]);
    }
  });

  it("sem a prova de que é o nosso: nada de DELETE, só o admin (manual)", async () => {
    const { usuario: _u, ...semUsuario } = dados;
    const casos: [typeof dados | typeof semUsuario, Record<string, unknown>][] = [
      // sem o usuário gravado, nem o destino exato prova
      [semUsuario, NOSSA],
      // o nosso usuário com outro destino, ou com o destino fora do formato
      [dados, { ...NOSSA, forwardTo: "sip:+5511912345678@pbx.outra-empresa.com" }],
      [dados, { ...NOSSA, forwardTo: "tel:+5511912345678" }],
      [dados, { ...NOSSA, forwardTo: "qualquer coisa 5511912345678@sip.rtc.elevenlabs.io" }],
      [dados, { ...NOSSA, forwardTo: null }],
      // a Zernio não devolveu o usuário, e o destino é o nosso
      [dados, { ...NOSSA, sipAuthUsername: null }],
    ];
    for (const [d, corpo] of casos) {
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo }, { status: 200 });
      expect(await desligarChamadasZernio(CHAVE, d, { fetch })).toBe("manual");
      expect(chamadas.map((c) => c.init.method)).toEqual(["GET"]);
    }
  });

  it("o destino exato com as variações que a Zernio pode guardar: caixa, sem o +, sem a porta, sem o transporte", async () => {
    for (const forwardTo of [
      "SIP:+5511912345678@SIP.RTC.ELEVENLABS.IO:5061;TRANSPORT=TLS",
      "sip:5511912345678@sip.rtc.elevenlabs.io:5061;transport=tls",
      "sip:+5511912345678@sip.rtc.elevenlabs.io",
      "sips:+5511912345678@sip.rtc.elevenlabs.io:5061",
    ]) {
      const { fetch, chamadas } = fetchFalso(
        { status: 200, corpo: { ...NOSSA, forwardTo } },
        { status: 204 },
      );
      expect(await desligarChamadasZernio(CHAVE, dados, { fetch })).toBe("desligou");
      expect(chamadas.map((c) => c.init.method)).toEqual(["GET", "DELETE"]);
    }
  });

  it("a resposta 2xx sem o callingEnabled booleano não prova nada: tentar de novo, sem DELETE", async () => {
    for (const corpo of [
      {},
      { ...NOSSA, callingEnabled: undefined },
      { ...NOSSA, callingEnabled: "false" },
    ]) {
      const { fetch, chamadas } = fetchFalso({ status: 200, corpo });
      expect(await desligarChamadasZernio(CHAVE, dados, { fetch })).toBe("ficou");
      expect(chamadas).toHaveLength(1);
    }
  });

  it("404 na leitura ou no DELETE não prova que a Meta desligou: fica para o admin conferir", async () => {
    const naLeitura = fetchFalso({ status: 404, corpo: { code: "account_not_found" } });
    expect(await desligarChamadasZernio(CHAVE, dados, { fetch: naLeitura.fetch })).toBe("manual");
    // o DELETE saiu depois de a leitura achar o nosso ligado: "tentou" (Sol, rodada 8)
    const noDelete = fetchFalso({ status: 200, corpo: NOSSA }, { status: 404 });
    expect(await desligarChamadasZernio(CHAVE, dados, { fetch: noDelete.fetch })).toBe("tentou");
  });

  it("401 e 403, na leitura ou no DELETE: a chave não alcança mais, só o admin", async () => {
    for (const status of [401, 403]) {
      const naLeitura = fetchFalso({ status });
      expect(await desligarChamadasZernio(CHAVE, dados, { fetch: naLeitura.fetch })).toBe("manual");
      const noDelete = fetchFalso({ status: 200, corpo: NOSSA }, { status });
      expect(await desligarChamadasZernio(CHAVE, dados, { fetch: noDelete.fetch })).toBe("tentou");
    }
  });

  it("409, 5xx e rede, na leitura ou no DELETE: ficou ligado", async () => {
    for (const r of [
      { status: 409 },
      { status: 500 },
      { status: 0, lancar: new TypeError("fetch failed") },
    ] as Resposta[]) {
      const naLeitura = fetchFalso(r);
      expect(await desligarChamadasZernio(CHAVE, dados, { fetch: naLeitura.fetch })).toBe("ficou");
      const noDelete = fetchFalso({ status: 200, corpo: NOSSA }, r);
      expect(await desligarChamadasZernio(CHAVE, dados, { fetch: noDelete.fetch })).toBe("ficou");
    }
  });

  it("sem chave: fica; ids fora do formato: só o admin; nenhum dos dois chama", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200 });
    expect(await desligarChamadasZernio("", dados, { fetch })).toBe("ficou");
    expect(await desligarChamadasZernio(CHAVE, { ...dados, numeroId: "" }, { fetch })).toBe(
      "manual",
    );
    expect(await desligarChamadasZernio(CHAVE, { ...dados, accountId: "a/b" }, { fetch })).toBe(
      "manual",
    );
    expect(chamadas).toHaveLength(0);
  });
});

describe("falhaZernio", () => {
  it("2xx é null", () => {
    expect(falhaZernio({ status: 204, corpo: null }, "ler")).toBeNull();
  });
  it("nenhum texto da Zernio vai na mensagem", () => {
    const f = falhaZernio({ status: 400, corpo: { error: "Texto da Zernio em inglês" } }, "ligar");
    expect(f?.mensagem).not.toContain("inglês");
  });
});
