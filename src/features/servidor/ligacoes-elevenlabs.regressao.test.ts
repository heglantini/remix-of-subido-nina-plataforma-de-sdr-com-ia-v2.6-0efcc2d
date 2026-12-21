// Regressão das ligações pelo WhatsApp (spec, R15 e T14): o que a Nina manda à
// ElevenLabs e à Meta no canal WhatsApp sai idêntico ao de antes da telefonia. Os snapshots foram
// gravados com o código de antes da primeira mudança da telefonia (a VERSAO_AGENTE continua 7); se
// um deles mudar, a mudança alcança todo cliente com ligações pelo WhatsApp e precisa subir a
// VERSAO_AGENTE de propósito, nunca regravando o snapshot sem olhar.
import { describe, expect, it } from "vitest";

import {
  AGENTE_PADRAO,
  LIMITES_PADRAO,
  VERSAO_AGENTE as VERSAO_DOS_TIPOS,
  type AgenteVozPronto,
} from "@/features/mensageria/ligacoes/tipos";

import type { Fetch } from "./http";
import {
  criarSegredo,
  criarWebhookPosChamada,
  ligarPeloTronco,
  montarConfigAgente,
  montarFerramentaEquipe,
  montarPromptLigacao,
  montarReenvioDoWebhook,
  montarSaidaDoTronco,
  montarTronco,
  promptDoAgente,
  VERSAO_AGENTE,
  type DadosAgente,
} from "./ligacoes-elevenlabs";
import {
  CORPO_DESLIGAR_SIP,
  CORPO_LIGAR_CALLBACK,
  CORPO_LIGAR_CHAMADAS,
  CORPO_LIGAR_SIP,
  corpoCriarModelo,
  corpoPedidoPermissao,
  corpoPedidoPorModelo,
} from "./ligacoes-meta";

const CONEXAO = "c0ffee00-0000-4000-8000-0000000000aa";
const AGENTE: AgenteVozPronto = { ...AGENTE_PADRAO, vozId: "voz123ABC" };
const DADOS: DadosAgente = {
  agente: AGENTE,
  limites: LIMITES_PADRAO,
  recursos: {
    conexaoId: CONEXAO,
    urlInicio: `https://ref.supabase.co/functions/v1/nina-ligacoes/${CONEXAO}/inicio`,
    segredoId: "seg_1",
    webhookId: "wh_1",
    ferramentaId: "tool_1",
  },
  contexto: "Empresa e oferta: Consultoria de IA",
};

function fetchQueGuarda(resposta: unknown) {
  const corpos: unknown[] = [];
  const fetch: Fetch = async (_url, init) => {
    corpos.push(init?.body === undefined ? null : JSON.parse(String(init.body)));
    return { status: 200, text: async () => JSON.stringify(resposta) } as unknown as Response;
  };
  return { fetch, corpos };
}

describe("regressão do WhatsApp (R15)", () => {
  it("a versão dos agentes do WhatsApp continua 7 (T14)", () => {
    expect(VERSAO_AGENTE).toBe(7);
    expect(VERSAO_DOS_TIPOS).toBe(7);
  });

  it("o prompt do agente", () => {
    expect(montarPromptLigacao(AGENTE)).toMatchSnapshot();
    expect(promptDoAgente(AGENTE, DADOS.contexto)).toMatchSnapshot();
    expect(
      promptDoAgente(
        { ...AGENTE, objetivo: "suporte", instrucoes: "Seja breve.", regrasEquipe: "Reembolso." },
        "",
      ),
    ).toMatchSnapshot();
  });

  it("a configuração completa do agente", () => {
    expect(montarConfigAgente(DADOS)).toMatchSnapshot();
    expect(
      montarConfigAgente({ ...DADOS, agente: { ...AGENTE, perfil: "caprichado" } }),
    ).toMatchSnapshot();
  });

  it("a ferramenta da equipe, o tronco, a saída e o reenvio", () => {
    expect(
      montarFerramentaEquipe({ urlEquipe: "https://ref/equipe", segredoId: "seg_1" }),
    ).toMatchSnapshot();
    expect(
      montarTronco({ conexaoId: CONEXAO, numero: "5548988446890", senha: "SENHA" }),
    ).toMatchSnapshot();
    expect(montarSaidaDoTronco({ numero: "5548988446890", senha: "SENHA" })).toMatchSnapshot();
    expect(montarReenvioDoWebhook(CONEXAO)).toMatchSnapshot();
  });

  it("os corpos do segredo, do webhook e da ligação de saída", async () => {
    const segredo = fetchQueGuarda({ secret_id: "seg_1" });
    await criarSegredo("chave", { conexaoId: CONEXAO, token: "TOKEN" }, { fetch: segredo.fetch });
    const webhook = fetchQueGuarda({ webhook_id: "wh_1", webhook_secret: "s" });
    await criarWebhookPosChamada(
      "chave",
      { conexaoId: CONEXAO, url: "https://ref/pos" },
      { fetch: webhook.fetch },
    );
    const saida = fetchQueGuarda({ success: true, conversation_id: "conv_1", sip_call_id: "x" });
    const r = await ligarPeloTronco(
      "chave",
      {
        agenteId: "agent_1",
        troncoId: "phnum_1",
        para: "5548988446890",
        variaveis: { nina_saudacao: "Oi", secret__nina_sessao: "S" },
      },
      { fetch: saida.fetch },
    );
    expect(segredo.corpos).toMatchSnapshot();
    expect(webhook.corpos).toMatchSnapshot();
    expect(saida.corpos).toMatchSnapshot();
    // o resultado do WhatsApp não ganha campo novo
    expect(r).toEqual({ ok: true, conversaEleven: "conv_1" });
  });

  it("os corpos da Meta", () => {
    expect({
      CORPO_LIGAR_SIP,
      CORPO_LIGAR_CHAMADAS,
      CORPO_DESLIGAR_SIP,
      CORPO_LIGAR_CALLBACK,
      pedido: corpoPedidoPermissao("5548988446890", "Posso te ligar?"),
      porModelo: corpoPedidoPorModelo("5548988446890", { nome: "pedido", idioma: "pt_BR" }),
      modelo: corpoCriarModelo("pedido_permissao_ligacao", "Posso te ligar?"),
    }).toMatchSnapshot();
  });
});
