import { describe, expect, it } from "vitest";

import { recusaNumeroSemAtivar } from "./ativacao-meta";
import type { Fetch } from "./http";

const CAMPOS = { phoneId: "106540352242922", token: "EAAG-token-meta-ZXCVBN987654" };

function fetchFalso(status: number, corpo: unknown) {
  const chamadas: { url: string; init: RequestInit }[] = [];
  const fetch: Fetch = async (url, init) => {
    chamadas.push({ url, init: init ?? {} });
    return new Response(JSON.stringify(corpo), { status });
  };
  return { fetch, chamadas };
}

describe("O número da Meta ainda não ativado na API", () => {
  it.each(["PENDING", "DISCONNECTED", "UNVERIFIED"])(
    "fora de toda plataforma e %s: recusa no Phone Number ID, dizendo onde ativar",
    async (status) => {
      const { fetch, chamadas } = fetchFalso(200, {
        platform_type: "NOT_APPLICABLE",
        status,
        id: CAMPOS.phoneId,
      });
      const r = await recusaNumeroSemAtivar(CAMPOS, { fetch });
      expect(r).toMatchObject({ ok: false, erro: "nao_encontrado", campo: "phoneId" });
      expect(r && !r.ok && r.mensagem).toMatch(/ainda não foi ativado.*Gerar token de acesso/);
      // só lê, com o token no cabeçalho e nunca no endereço
      expect(chamadas).toHaveLength(1);
      expect(chamadas[0]!.url).toBe(
        `https://graph.facebook.com/v26.0/${CAMPOS.phoneId}?fields=platform_type,status`,
      );
      expect(chamadas[0]!.init).toMatchObject({
        method: "GET",
        headers: { Authorization: `Bearer ${CAMPOS.token}` },
      });
      expect(JSON.stringify(r)).not.toContain(CAMPOS.token);
    },
  );

  it.each([
    ["ativo na API", 200, { platform_type: "CLOUD_API", status: "CONNECTED" }],
    [
      "sem plataforma, mas conectado",
      200,
      { platform_type: "NOT_APPLICABLE", status: "CONNECTED" },
    ],
    ["sem plataforma e sem status", 200, { platform_type: "NOT_APPLICABLE" }],
    [
      "sem plataforma e status desconhecido",
      200,
      { platform_type: "NOT_APPLICABLE", status: "UNKNOWN" },
    ],
    ["sem o campo na resposta", 200, { id: CAMPOS.phoneId }],
    ["com a resposta torta", 200, ["x"]],
    [
      "o campo não existe mais na Meta",
      400,
      { error: { message: "nonexisting field", code: 100 } },
    ],
    ["o token não lê o campo", 403, { error: { message: "x", code: 10 } }],
    ["a Meta fora", 500, {}],
  ])("%s: não barra", async (_nome, status, corpo) => {
    expect(
      await recusaNumeroSemAtivar(CAMPOS, { fetch: fetchFalso(status, corpo).fetch }),
    ).toBeNull();
  });

  it("a rede caindo e a Meta demorando: não barram", async () => {
    const cai: Fetch = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await recusaNumeroSemAtivar(CAMPOS, { fetch: cai })).toBeNull();
    const pendura: Fetch = (_url, init) =>
      new Promise((_ok, falhar) =>
        init?.signal?.addEventListener("abort", () => falhar(new Error("abortado"))),
      );
    expect(await recusaNumeroSemAtivar(CAMPOS, { fetch: pendura, prazoMs: 20 })).toBeNull();
  });
});
