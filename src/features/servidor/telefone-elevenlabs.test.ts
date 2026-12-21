// O cliente da ElevenLabs da linha de telefone (spec, seções 9.1, 9.4 e 10.3, com
// a revisão 2): os corpos da importação em snapshot, a importação incerta (S3), a saída Twilio e
// SIP com o incerto (T21), o gêmeo e as ferramentas. Tudo com fetch dublado e valores falsos.
import { describe, expect, it } from "vitest";

import {
  AGENTE_PADRAO,
  LIMITES_PADRAO,
  type AgenteVozPronto,
} from "@/features/mensageria/ligacoes/tipos";
import {
  FALA_EQUIPE_COMUM_NAO_CONFIRMADA,
  FALA_EQUIPE_CONFIRMADA,
  FALA_EQUIPE_CONTINUIDADE,
  FALA_PEDIR_DDD,
  LEAD_SEM_NUMERO_RETORNO,
  MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE,
  FALA_RETORNO_CONFIRMADO,
  FALA_RETORNO_NAO_CONFIRMADO,
  FALA_NAO_LIGAR_OBRIGADA,
} from "@/features/mensageria/telefone/falas";
import type { RecursoCriando } from "@/features/mensageria/telefone/tipos";

import type { Fetch } from "./http";
import { montarConfigAgente } from "./ligacoes-elevenlabs";
import {
  apagarRecursoLinha,
  atualizarGemeo,
  compararGemeo,
  conexaoZadarma,
  criarFerramentaLinha,
  criarGemeo,
  criarSegredoLinha,
  criarWebhookLinha,
  desvioZadarma,
  importarNumero,
  lerNumero,
  ligarPeloNumero,
  ligarReenvioLinha,
  listarNumeros,
  montarConfigGemeo,
  montarFerramentaEquipeLinha,
  montarFerramentaNaoLigar,
  montarImportacaoSip,
  montarImportacaoTwilio,
  montarPromptTelefone,
  nomeDaLinha,
  nomeDoGemeo,
  novaMarca,
  ORDEM_APAGAR_LINHA,
  PAGINAS_DA_BUSCA,
  procurarPelaMarca,
  promptDoGemeo,
  rotuloDoNumero,
  URL_LIGAR_TWILIO,
  type DadosGemeo,
} from "./telefone-elevenlabs";

const CHAVE = "sk_teste_linha_CHAVE_ELEVEN_1234567890";
const TOKEN = "token-da-linha-TOKEN_9876543210abc";
const SID = "AC0123456789abcdef0123456789abcdef";
const AUTH = "auth-token-twilio-AUTH_QWERTYUIOP";
const SENHA = "senha-do-ramal-SENHA_ZXCVBNM_123456";
const LINHA = "11111111-2222-4333-8444-555555555555";
const NUMERO = "554833334444";

type Resposta = { status: number; corpo?: unknown; lancar?: boolean };
type Chamada = { url: string; metodo: string; corpo: unknown; cabecalhos: Record<string, string> };

function fetchFalso(...respostas: Resposta[]) {
  const chamadas: Chamada[] = [];
  let i = 0;
  const fetch: Fetch = async (url, init) => {
    chamadas.push({
      url,
      metodo: String(init?.method),
      corpo: init?.body === undefined ? null : JSON.parse(String(init.body)),
      cabecalhos: (init?.headers ?? {}) as Record<string, string>,
    });
    const r = respostas[Math.min(i, respostas.length - 1)];
    i += 1;
    if (!r) throw new Error("sem resposta configurada");
    if (r.lancar) throw new Error("rede");
    const texto = r.corpo === undefined ? "" : JSON.stringify(r.corpo);
    return { status: r.status, text: async () => texto } as unknown as Response;
  };
  return { fetch, chamadas };
}

const AGENTE: AgenteVozPronto = { ...AGENTE_PADRAO, vozId: "voz123ABC" };
const GEMEO: DadosGemeo = {
  agente: AGENTE,
  limites: LIMITES_PADRAO,
  contexto: "Empresa e oferta: Consultoria de IA",
  nomeEmpresa: "Loja {{Exemplo}}",
  recursos: {
    linhaId: LINHA,
    urlInicio: `https://abcdefghijklmnopqrst.supabase.co/functions/v1/nina-ligacoes/linha/${LINHA}/inicio`,
    segredoId: "seg_l",
    webhookId: "wh_l",
    ferramentaEquipeId: "tool_eq",
    ferramentaNaoLigarId: "tool_nl",
  },
};

describe("nomes (alternativa B)", () => {
  it("o rótulo do número tem o id inteiro; os outros, os 8 primeiros", () => {
    expect(rotuloDoNumero(LINHA)).toBe(`Nina (telefone) ${LINHA}`);
    expect(nomeDaLinha(LINHA)).toBe("Nina (telefone) 11111111");
    expect(nomeDoGemeo(LINHA, "  Nina   vendas ")).toBe("Nina (telefone) 11111111 · Nina vendas");
    expect(desvioZadarma(NUMERO)).toBe("+554833334444@sip.rtc.elevenlabs.io:5060;transport=tcp");
  });
});

describe("os corpos da importação (seção 9.1)", () => {
  it("Twilio: só SID e token, sem SMS (T28 e S12)", () => {
    expect(
      montarImportacaoTwilio({ linhaId: LINHA, numero: NUMERO, sid: SID, token: AUTH }),
    ).toMatchSnapshot();
  });

  it("Zadarma com a ACL, genérico com ACL e com digest", () => {
    expect(
      montarImportacaoSip({
        linhaId: LINHA,
        numero: NUMERO,
        sip: conexaoZadarma("123-100", SENHA),
      }),
    ).toMatchSnapshot();
    expect(
      montarImportacaoSip({
        linhaId: LINHA,
        numero: NUMERO,
        sip: {
          endereco: "sip.operadora.com.br",
          transporte: "tls",
          cifraMidia: "required",
          usuario: "saida",
          senha: SENHA,
          dominioFrom: "empresa.com.br",
          entrada: { acl: ["200.1.2.0/24"] },
        },
      }),
    ).toMatchSnapshot();
    expect(
      montarImportacaoSip({
        linhaId: LINHA,
        numero: NUMERO,
        sip: {
          endereco: "sip.operadora.com.br",
          transporte: "tcp",
          cifraMidia: "disabled",
          entrada: { digest: { usuario: "entrada", senha: SENHA } },
        },
      }),
    ).toMatchSnapshot();
  });
});

describe("importarNumero (S3)", () => {
  const corpo = montarImportacaoTwilio({ linhaId: LINHA, numero: NUMERO, sid: SID, token: AUTH });

  it("o id do número", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { phone_number_id: "phnum_1" } });
    expect(await importarNumero(CHAVE, corpo, { fetch })).toEqual({ ok: true, id: "phnum_1" });
    expect(chamadas[0]).toMatchObject({ metodo: "POST", corpo: { enable_sms: false } });
    expect(chamadas[0]!.cabecalhos["xi-api-key"]).toBe(CHAVE);
  });

  it.each([
    ["5xx", { status: 502 }],
    ["409", { status: 409, corpo: { detail: { status: "phone_number_conflict" } } }],
    ["2xx sem id", { status: 200, corpo: {} }],
    ["rede", { status: 0, lancar: true }],
  ] as const)("incerto: %s", async (_nome, r) => {
    const { fetch } = fetchFalso(r);
    expect(await importarNumero(CHAVE, corpo, { fetch })).toEqual({ ok: false, incerto: true });
  });

  it("a recusa clara: Twilio, SIP, chave e permissão", async () => {
    expect(
      await importarNumero(CHAVE, corpo, { fetch: fetchFalso({ status: 400 }).fetch }),
    ).toMatchObject({
      ok: false,
      erro: "twilio_recusou",
    });
    const sip = montarImportacaoSip({
      linhaId: LINHA,
      numero: NUMERO,
      sip: conexaoZadarma("u", SENHA),
    });
    expect(
      await importarNumero(CHAVE, sip, { fetch: fetchFalso({ status: 422 }).fetch }),
    ).toMatchObject({
      ok: false,
      erro: "campos_invalidos",
    });
    expect(
      await importarNumero(CHAVE, corpo, { fetch: fetchFalso({ status: 401 }).fetch }),
    ).toMatchObject({
      ok: false,
      erro: "chave_invalida",
    });
    expect(
      await importarNumero(CHAVE, corpo, {
        fetch: fetchFalso({ status: 401, corpo: { detail: { status: "missing_permissions" } } })
          .fetch,
      }),
    ).toMatchObject({ ok: false, erro: "chave_sem_acesso_numeros" });
  });

  it("nenhuma credencial volta no resultado, nem quando a ElevenLabs ecoa", async () => {
    const eco = { detail: { message: `bad ${SID} ${AUTH} ${SENHA}` } };
    for (const status of [400, 401, 403, 409, 500, 200]) {
      const { fetch } = fetchFalso({ status, corpo: eco });
      const r = JSON.stringify(await importarNumero(CHAVE, corpo, { fetch }));
      expect(r).not.toContain(AUTH);
      expect(r).not.toContain(SID);
      expect(r).not.toContain(CHAVE);
    }
    const sip = montarImportacaoSip({
      linhaId: LINHA,
      numero: NUMERO,
      sip: conexaoZadarma("u", SENHA),
    });
    const { fetch } = fetchFalso({ status: 422, corpo: eco });
    expect(JSON.stringify(await importarNumero(CHAVE, sip, { fetch }))).not.toContain(SENHA);
  });
});

describe("P2-21: da importação sai só o id que dá para gravar", () => {
  /** A resposta com o texto exato (o fetchFalso reescreve o JSON e perderia os escapes). */
  const comTexto = (texto: string): Fetch =>
    (async () => ({ status: 200, text: async () => texto }) as unknown as Response) as Fetch;
  const sipCom = (usuario: string, senha: string) =>
    montarImportacaoSip({ linhaId: LINHA, numero: NUMERO, sip: conexaoZadarma(usuario, senha) });

  it.each(["123", "agent_1", "phnum_", "phnum_a-b", "phnum_1 ", "PHNUM_1"])(
    "o id fora do contrato do banco (%j) é incerto",
    async (id) => {
      const corpo = montarImportacaoTwilio({
        linhaId: LINHA,
        numero: NUMERO,
        sid: SID,
        token: AUTH,
      });
      const { fetch } = fetchFalso({ status: 200, corpo: { phone_number_id: id } });
      expect(await importarNumero(CHAVE, corpo, { fetch })).toEqual({ ok: false, incerto: true });
    },
  );

  it("o eco escondido num escape do JSON: o texto bruto não tem a senha, o id lido tem", async () => {
    const texto = '{"phone_number_id":"phnum_\\u0053enhaRamal99"}';
    expect(texto).not.toContain("SenhaRamal99");
    expect(
      await importarNumero(CHAVE, sipCom("ramal-100", "SenhaRamal99"), { fetch: comTexto(texto) }),
    ).toEqual({ ok: false, incerto: true });
  });

  it("a credencial curta (o SIP aceita de 1 a 128) como o id inteiro ou depois do phnum_", async () => {
    for (const id of ["phnum_ab1", "phnum_x9"]) {
      const { fetch } = fetchFalso({ status: 200, corpo: { phone_number_id: id } });
      expect(await importarNumero(CHAVE, sipCom("ab1", "x9"), { fetch })).toEqual({
        ok: false,
        incerto: true,
      });
    }
    // dentro de um id de verdade, um pedaço de 1 a 3 letras não prova eco
    const { fetch } = fetchFalso({
      status: 200,
      corpo: { phone_number_id: "phnum_01k8ab1x9q2w3e4r5t6y7u8i9o" },
    });
    expect(await importarNumero(CHAVE, sipCom("ab1", "x9"), { fetch })).toEqual({
      ok: true,
      id: "phnum_01k8ab1x9q2w3e4r5t6y7u8i9o",
    });
  });
});

describe("listar e ler números", () => {
  it("lê o id, os dígitos, o rótulo e o agente", async () => {
    const { fetch } = fetchFalso({
      status: 200,
      corpo: [
        {
          phone_number_id: "phnum_1",
          phone_number: "+554833334444",
          label: rotuloDoNumero(LINHA),
          provider: "twilio",
          assigned_agent: { agent_id: "agent_1", agent_name: "x" },
        },
        {
          phone_number_id: "phnum_2",
          phone_number: "+14155550100",
          label: null,
          provider: "sip_trunk",
        },
        // de outro país e com a pontuação de telefone: lido (P2-21 não exige o Brasil)
        { phone_number_id: "phnum_3", phone_number: "+44 (20) 7946-0958", provider: "sip_trunk" },
      ],
    });
    expect(await listarNumeros(CHAVE, { fetch })).toEqual({
      ok: true,
      numeros: [
        {
          id: "phnum_1",
          numero: NUMERO,
          rotulo: rotuloDoNumero(LINHA),
          provedor: "twilio",
          agenteId: "agent_1",
        },
        {
          id: "phnum_2",
          numero: "14155550100",
          rotulo: null,
          provedor: "sip_trunk",
          agenteId: null,
        },
        {
          id: "phnum_3",
          numero: "442079460958",
          rotulo: null,
          provedor: "sip_trunk",
          agenteId: null,
        },
      ],
    });
  });

  it("P2-13: um item ilegível torna a lista inteira ilegível (nunca um número a menos)", async () => {
    for (const estranho of [
      { lixo: true },
      { phone_number_id: "phnum_3" },
      { phone_number_id: "id com espaço", phone_number: "+554833334444" },
      // P2-21: o número que não é número nunca vira um número vazio ("não está na conta")
      { phone_number_id: "phnum_4", phone_number: "desconhecido" },
      { phone_number_id: "phnum_4", phone_number: "+" },
      { phone_number_id: "phnum_4", phone_number: "sip:554833334444@pbx.exemplo.com" },
      { phone_number_id: "phnum_4", phone_number: "+1234567890123456" },
    ]) {
      const { fetch } = fetchFalso({
        status: 200,
        corpo: [{ phone_number_id: "phnum_1", phone_number: "+554833334444" }, estranho],
      });
      expect(await listarNumeros(CHAVE, { fetch })).toMatchObject({
        ok: false,
        erro: "erro_ao_ler",
      });
    }
  });

  it("corpo fora do formato e 404", async () => {
    expect(
      await listarNumeros(CHAVE, { fetch: fetchFalso({ status: 200, corpo: {} }).fetch }),
    ).toMatchObject({
      ok: false,
    });
    expect(await lerNumero(CHAVE, "phnum_1", { fetch: fetchFalso({ status: 404 }).fetch })).toEqual(
      {
        ok: false,
        ausente: true,
      },
    );
  });
});

describe("ligarPeloNumero (seção 9.4 e T21)", () => {
  const base = {
    agenteId: "agent_1",
    numeroId: "phnum_1",
    para: "5548988446890",
    variaveis: { nina_saudacao: "Oi", secret__nina_sessao: "SESSAO-SECRETA-123" },
  };

  it("Twilio: o endereço, o telephony_call_config e o callSid", async () => {
    const { fetch, chamadas } = fetchFalso({
      status: 200,
      corpo: { success: true, conversation_id: "conv_1", callSid: "CA123" },
    });
    expect(await ligarPeloNumero(CHAVE, { ...base, provedor: "twilio" }, { fetch })).toEqual({
      ok: true,
      conversaEleven: "conv_1",
      idChamada: "CA123",
    });
    expect(chamadas[0]!.url).toBe(URL_LIGAR_TWILIO);
    expect(chamadas[0]!.corpo).toEqual({
      agent_id: "agent_1",
      agent_phone_number_id: "phnum_1",
      to_number: "+5548988446890",
      conversation_initiation_client_data: { dynamic_variables: base.variaveis },
      telephony_call_config: {
        ringing_timeout_secs: 30,
        twilio_machine_detection: false,
        twilio_call_recording_enabled: false,
      },
    });
  });

  it("SIP: o endereço do tronco e o sip_call_id", async () => {
    const { fetch, chamadas } = fetchFalso({
      status: 200,
      corpo: { success: true, conversation_id: "conv_2", sip_call_id: "sip-abc" },
    });
    expect(await ligarPeloNumero(CHAVE, { ...base, provedor: "sip" }, { fetch })).toEqual({
      ok: true,
      conversaEleven: "conv_2",
      idChamada: "sip-abc",
    });
    expect(chamadas[0]!.url).toMatch(/\/v1\/convai\/sip-trunk\/outbound-call$/);
    expect(chamadas[0]!.corpo).not.toHaveProperty("telephony_call_config");
  });

  it.each([
    ["success: false", { status: 200, corpo: { success: false, conversation_id: "conv_1" } }],
    ["sem id da conversa", { status: 200, corpo: { success: true } }],
    ["id fora do formato", { status: 200, corpo: { conversation_id: "a b" } }],
    ["5xx", { status: 503 }],
    ["rede", { status: 0, lancar: true }],
  ] as const)("incerto: %s", async (_nome, r) => {
    const { fetch } = fetchFalso(r);
    expect(await ligarPeloNumero(CHAVE, { ...base, provedor: "twilio" }, { fetch })).toMatchObject({
      ok: false,
      incerto: true,
    });
  });

  it("4xx é falha clara, e o id da chamada estranho vira nulo", async () => {
    expect(
      await ligarPeloNumero(
        CHAVE,
        { ...base, provedor: "sip" },
        { fetch: fetchFalso({ status: 400 }).fetch },
      ),
    ).toMatchObject({ ok: false, incerto: false });
    const { fetch } = fetchFalso({
      status: 200,
      corpo: { conversation_id: "conv_3", callSid: "a\nb" },
    });
    expect(await ligarPeloNumero(CHAVE, { ...base, provedor: "twilio" }, { fetch })).toMatchObject({
      ok: true,
      idChamada: null,
    });
  });

  it("não vai à rede com id ou número fora do formato", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200 });
    expect(
      await ligarPeloNumero(CHAVE, { ...base, provedor: "sip", para: "+55" }, { fetch }),
    ).toMatchObject({ ok: false, incerto: false });
    expect(chamadas).toHaveLength(0);
  });
});

describe("transferência na ligação de telefone", () => {
  const alvo = "agent_teste";
  const inicial = { nodes: { start_node: { type: "start", edge_order: [] } }, edges: {} };
  const sem = montarConfigGemeo(GEMEO);
  const com = montarConfigGemeo({ ...GEMEO, transferencia: "zadarma" });
  const lido = () => structuredClone({ ...com, agent_id: alvo });

  it.each([
    ["zadarma", "sip_refer"],
    ["twilio", "conference"],
  ] as const)(
    "%s só disca após o destino autorizado, com um aviso antes de transferir",
    (transferencia, tipo) => {
      const g = montarConfigGemeo({ ...GEMEO, transferencia });
      const { prompt, dynamic_variables } = g.conversation_config.agent;
      expect(prompt.built_in_tools).not.toHaveProperty("transfer_to_number");
      expect(prompt.prompt).not.toContain("transfer_to_number");
      expect(prompt.enable_parallel_tool_calls).toBe(false);
      expect(dynamic_variables.dynamic_variable_placeholders).toMatchObject({
        nina_destino_equipe: "",
      });
      expect(g.workflow).toMatchObject({
        nodes: {
          start_node: { type: "start", edge_order: ["iniciar"] },
          nina: { type: "override_agent", edge_order: ["autorizado"] },
          aviso: {
            type: "say",
            message: {
              type: "literal",
              text: "Vou tentar te passar para alguém da equipe agora. Só um instante.",
            },
            wait_for_speech_completion: true,
            edge_order: ["passar"],
          },
          equipe: {
            type: "phone_number",
            transfer_destination: {
              type: "phone_dynamic_variable",
              phone_number: "nina_destino_equipe",
            },
            transfer_type: tipo,
          },
        },
        edges: {
          iniciar: { source: "start_node", target: "nina" },
          autorizado: {
            source: "nina",
            target: "aviso",
            forward_condition: {
              type: "expression",
              expression: {
                type: "neq_operator",
                left: { type: "dynamic_variable", name: "nina_destino_equipe" },
                right: { type: "string_literal", value: "" },
              },
            },
          },
          passar: { source: "aviso", target: "equipe" },
        },
      });
    },
  );

  it("limpa o fluxo e a ferramenta antiga em cada PATCH e permite reativar", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: {} });
    expect(sem).not.toHaveProperty("workflow");
    for (const config of [com, sem, com]) {
      const r = await atualizarGemeo(CHAVE, alvo, config, { fetch });
      expect(r.falha).toBeNull();
      expect(chamadas.at(-1)?.corpo).toMatchObject({
        workflow: config === sem ? inicial : com.workflow,
        conversation_config: {
          agent: { prompt: { built_in_tools: { transfer_to_number: null } } },
        },
      });
    }
    const antes = { ...sem, agent_id: alvo };
    expect(compararGemeo(sem, antes, alvo)).toBe("igual");
    expect(compararGemeo(sem, { ...antes, workflow: inicial }, alvo)).toBe("igual");
    expect(compararGemeo(sem, { ...antes, workflow: com.workflow }, alvo)).toBe("diferente");
    expect(compararGemeo(com, { ...lido(), workflow: inicial }, alvo)).toBe("diferente");
  });

  it("aceita os padrões do GET da ElevenLabs e detecta mudanças funcionais", () => {
    const a = lido();
    const f = a.workflow!;
    Object.assign(f.nodes.nina, {
      position: { x: 20, y: 11 },
      additional_tool_ids: [],
      conversation_config: {},
    });
    Object.assign(f.nodes.equipe, {
      custom_sip_headers: [],
      provider_configs: [],
      post_dial_digits: null,
      edge_order: [],
    });
    Object.assign(f.edges.autorizado, { backward_condition: null, reroutes: [{ x: 40, y: 100 }] });
    Object.assign(f.edges.autorizado.forward_condition, {
      exit_slot: { type: "any" },
      label: null,
    });
    expect(compararGemeo(com, a, alvo)).toBe("igual");
    for (const mudar of [
      () => Object.assign(f.nodes, { outra: f.nodes.equipe }),
      () => Object.assign(f.edges, { mais: f.edges.passar }),
      () => Object.assign(f.nodes.equipe, { provider_configs: [{}] }),
      () => Object.assign(f.nodes.nina, { additional_tool_ids: ["outra"] }),
      () => Object.assign(f.nodes.equipe, { transfer_type: "conference" }),
      () => Object.assign(f.nodes.equipe.transfer_destination, { phone_number: "outra" }),
      () => Object.assign(f.edges.passar, { backward_condition: { type: "unconditional" } }),
      () => Object.assign(f.nodes.nina, { entry_behavior: "generate_immediately" }),
      () => Object.assign(f.edges.autorizado, { target: "equipe" }),
      () => Object.assign(f.edges.autorizado.forward_condition, { type: "unconditional" }),
      () => Object.assign(f.nodes.nina, { edge_order: ["passar"] }),
    ]) {
      const antes = structuredClone(f);
      mudar();
      expect(compararGemeo(com, a, alvo)).toBe("diferente");
      Object.assign(f, antes);
    }
  });
});

describe("o gêmeo (seção 10.3, T14)", () => {
  it("a configuração do WhatsApp com o telefone por cima", () => {
    const g = montarConfigGemeo(GEMEO);
    const w = montarConfigAgente({
      agente: AGENTE,
      limites: LIMITES_PADRAO,
      contexto: GEMEO.contexto,
      recursos: {
        conexaoId: LINHA,
        urlInicio: GEMEO.recursos.urlInicio,
        segredoId: "seg_l",
        webhookId: "wh_l",
        ferramentaId: "tool_eq",
      },
    });
    expect(g.name).toBe("Nina (telefone) 11111111 · Nina");
    expect(g.conversation_config.agent.prompt.tool_ids).toEqual(["tool_eq", "tool_nl"]);
    const desligar = g.conversation_config.agent.prompt.built_in_tools.end_call;
    const original = w.conversation_config.agent.prompt.built_in_tools.end_call;
    expect(desligar).toEqual({
      ...original,
      description: expect.stringContaining("no mesmo turno da despedida"),
    });
    expect(original.description).not.toContain("no mesmo turno da despedida");
    expect(desligar.description).toContain(
      "Se ela cobrar o desligamento, use de novo imediatamente",
    );
    expect(g.conversation_config.agent.max_conversation_duration_message).toBe(
      "Estamos chegando ao fim desta ligação. Obrigada pela conversa!",
    );
    expect(
      g.conversation_config.agent.dynamic_variables.dynamic_variable_placeholders.nina_saudacao,
    ).toBe(
      "Oi! Aqui é a Nina, assistente virtual com inteligência artificial da Loja Exemplo. Esta conversa é transcrita para o atendimento. Como posso te ajudar?",
    );
    expect(g.platform_settings.data_collection).toEqual({
      nao_ligar: {
        type: "boolean",
        description: "true só se a pessoa pediu com clareza para a empresa não ligar mais para ela",
      },
    });
    // o resto é o mesmo do WhatsApp: voz, limites, privacidade, início, segredo e webhook
    expect(g.conversation_config.tts).toEqual(w.conversation_config.tts);
    expect(g.conversation_config.turn).toEqual(w.conversation_config.turn);
    expect(g.platform_settings.call_limits).toEqual(w.platform_settings.call_limits);
    expect(g.platform_settings.privacy).toEqual(w.platform_settings.privacy);
    expect(g.platform_settings.workspace_overrides).toEqual(
      w.platform_settings.workspace_overrides,
    );
  });

  it("o prompt do telefone não fala do WhatsApp como canal da ligação", () => {
    const p = promptDoGemeo(AGENTE, GEMEO.contexto);
    expect(p).toContain("numa ligação de telefone com um lead");
    expect(p).toContain("Anotei: não vamos mais ligar para este número por esta linha.");
    // P1 da 3ª revisão do Sol no PR #78 (aprovado pelo Alexandre em 08/12/2026): sem o "Vou passar"
    expect(p).not.toContain("Vou passar o seu pedido para a equipe.");
    expect(p).toContain(`diga só "${FALA_NAO_LIGAR_OBRIGADA}" e use end_call`);
    expect(p).toContain("o número de quem liga pode não ser dessa pessoa");
    // A pergunta do cliente cita o canal. As falas da Nina só o usam para o envio posterior.
    const semPerguntaDoCliente = p.replace('"Vocês vão me chamar no WhatsApp?"', "");
    const usos = semPerguntaDoCliente.match(/[^.\n]*WhatsApp[^.\n]*/g) ?? [];
    for (const u of usos) expect(u).toMatch(/WhatsApp deste número/);
    expect(p).not.toMatch(/neste WhatsApp|aqui no WhatsApp|pelo WhatsApp/);
    expect(montarPromptTelefone(AGENTE)).toMatchSnapshot();
  });

  it('o "me liga depois" vai à equipe, sem horário nem "não consigo ligar" (v2.1, item 4)', () => {
    // com e sem as regras próprias da equipe
    for (const agente of [AGENTE, { ...AGENTE, regrasEquipe: "Passe quando pedirem desconto." }]) {
      const p = montarPromptTelefone(agente);
      const equipe = p.slice(p.indexOf("Passar para a equipe"), p.indexOf("\n\nNão ligar mais\n"));
      expect(equipe).toContain(
        'Se a pessoa pedir para ligarem para ela depois ("me liga mais tarde", "me liga daqui a pouco", "me retorna depois")',
      );
      expect(equipe).toContain(
        "use a ferramenta nina_passar_para_equipe na hora, sem falar antes.",
      );
      // sem horário: desde a 3ª revisão do PR #78, a fala fixa, sem nada sobre quando
      expect(equipe).toContain(
        `Com ok, diga só "${FALA_RETORNO_CONFIRMADO}" e pare: nada sobre quando`,
      );
      expect(equipe).toContain("Nunca diga que não consegue ligar.");
      expect(equipe).toContain(
        "Se ela não quiser receber algo por mensagem no WhatsApp deste número, não ofereça de novo.",
      );
    }
  });

  it('o "me liga depois": a promessa só com número para retorno e a ferramenta ok (revisão do PR #76)', () => {
    for (const agente of [AGENTE, { ...AGENTE, regrasEquipe: "Passe quando pedirem desconto." }]) {
      const p = montarPromptTelefone(agente);
      const equipe = p.slice(p.indexOf("Passar para a equipe"), p.indexOf("\n\nNão ligar mais\n"));
      // o número para retorno: o desta ligação, sem a linha "Número para retorno" no lead; com ela
      // (LEAD_SEM_NUMERO_RETORNO, a entrada genérica), a Nina pede um e a pessoa confirma
      expect(LEAD_SEM_NUMERO_RETORNO.startsWith("Número para retorno:")).toBe(true);
      expect(equipe).toContain(
        'sem a linha "Número para retorno" no que você sabe sobre a pessoa, o número para retorno é o desta ligação, e ele chegou',
      );
      expect(equipe).toContain(
        'se essa linha disser que esta ligação não trouxe um número, pergunte só "Qual é o seu número com DDD?", sem dizer para quê (nada de "para a equipe te retornar").',
      );
      expect(equipe).not.toContain("e repita o número devagar para ela confirmar");
      // sem número confirmado: nada de pedido nem promessa; ela pode ligar de novo, sem insistir
      expect(equipe).toContain(
        "Se ela não quiser dar o número, não disser o DDD ou não confirmar, não passe o pedido nem prometa retorno: diga que ela pode ligar de novo quando quiser, sem insistir no número.",
      );
      // com o número: a promessa só com a ferramenta respondendo ok
      expect(equipe).toContain(
        `Com o número confirmado (o desta ligação, ou o que ela deu, inteiro e com o DDD), use a ferramenta nina_passar_para_equipe na hora, sem falar antes. Com ok, diga só "${FALA_RETORNO_CONFIRMADO}"`,
      );
      // e o aviso geral da equipe também só vem com a ferramenta respondendo ok (v2.3: a fala fixa)
      expect(equipe).toContain(
        `- Depois de usar a ferramenta, se ela responder ok ao pedido para falar com alguém da equipe (ou a um caso de passar para a equipe), diga só "${FALA_EQUIPE_CONFIRMADA}"`,
      );
      expect(equipe).not.toContain("- Depois de usar a ferramenta, avise");
      // nada que muda a cada fala ou a cada ligação no prompt (o cache)
      expect(montarPromptTelefone(agente)).toBe(p);
      expect(equipe).not.toMatch(/\{\{/);
    }
  });

  it("a equipe no telefone: nada de sim nem promessa antes da ferramenta, e sem o ok a fala fixa, sem motivo (v2.2)", () => {
    for (const agente of [AGENTE, { ...AGENTE, regrasEquipe: "Passe quando pedirem desconto." }]) {
      const p = montarPromptTelefone(agente);
      const equipe = p.slice(p.indexOf("Passar para a equipe"), p.indexOf("\n\nNão ligar mais\n"));
      // 1. o sim antes da ferramenta (teste real de 08/12/2026: "Posso pedir... sim!", "Dá sim!")
      expect(equipe).toContain(
        'Quando a pessoa pedir para falar com alguém da equipe ou para ligarem para ela, não responda que sim nem prometa nada antes da resposta da ferramenta: nada de "sim", "claro", "dá", "posso pedir", "vou pedir", "vou passar" nem "a equipe vai te ligar".',
      );
      expect(equipe).toContain(
        "sua resposta ao pedido é só conferir o número para retorno, sem dizer que sim e sem prometer nada:",
      );
      // 3ª revisão do Sol no PR #78: a pergunta exata, sem nada depois (na simulação, 1 de 6
      // emendou "que podemos te retornar")
      expect(equipe).toContain(
        'pergunte exatamente "É neste número de onde você está ligando?", sem nenhuma palavra a mais (a frase acaba no ponto de interrogação, sem dizer para quê);',
      );
      // 2. a promessa depois da recusa: no retorno, a fala fixa; se a pessoa insistir, outras
      // palavras (a frase repetida virou um laço na simulação), sem prometer
      const retorno = equipe.slice(
        equipe.indexOf("- Se a pessoa pedir para ligarem para ela depois"),
      );
      // 4ª revisão do Sol no PR #78 (texto aprovado pelo Alexandre em 08/12/2026): o retorno sem o ok
      // (nao_confirmado, erro ou sem resposta) tem uma fala só, sem "anotei". Na 3ª, o "anotei"
      // ficava no nao_confirmado
      expect(retorno).toContain(
        `- Se a ferramenta não responder ok ("nao_confirmado", erro ou sem resposta), diga "${FALA_RETORNO_NAO_CONFIRMADO}", a frase inteira e exata, sem dizer que anotou. Diga essa frase assim na primeira resposta de cada novo pedido de retorno, logo depois da resposta da ferramenta, mesmo que antes, nesta ligação, você já tenha dito uma frase parecida (como a da equipe sem o ok): isso não conta como repetir. Se a pessoa insistir no mesmo pedido, perguntando se vão ligar ou se alguém vai falar com ela depois (por ligação ou por mensagem), isso não é um pedido novo: não use a ferramenta de novo e não repita a frase; diga com outras palavras só que agora você não consegue garantir e que ela pode ligar de novo quando quiser, e pare ali: sem sugerir mensagem, sem nenhuma pergunta, nem "tudo bem?" ou "tá bom?" no fim, e sem oferecer ajuda com outra coisa ou outro assunto. Espere a pessoa falar. Não diga que o pedido ficou anotado, que a equipe sabe ou já foi avisada, nem que alguém vai continuar o atendimento, nem por quê. Isso vale mesmo que antes, nesta ligação, a equipe tenha respondido ok a outro pedido e você tenha dito que ela continuaria com a pessoa: aquilo não vale mais, e você não repete nem confirma.`,
      );
      expect(FALA_RETORNO_NAO_CONFIRMADO).toBe(
        "Agora não consigo chamar alguém da equipe. Você pode tentar ligar de novo mais tarde?",
      );
      expect(FALA_RETORNO_NAO_CONFIRMADO).not.toMatch(/anot|registr|vai ligar|—/i);
      expect(equipe).not.toMatch(/Anotei o seu pedido|não consigo registrar/);
      // 4ª revisão do Sol no PR #78: só a resposta ao pedido de agora vale. Com um ok antes na mesma
      // ligação, a voz insistida prometeu que "a equipe continua o seu atendimento por mensagem"
      // depois de um nao_confirmado (1 de 6)
      expect(equipe).toContain(
        "- Só a resposta da ferramenta ao pedido de agora decide o que você diz sobre a equipe. Um ok de antes nesta ligação, ou a linha de que a conversa está com a equipe, não vale para um pedido novo: a cada novo pedido, use a ferramenta de novo e siga só a resposta dela.",
      );
      expect(equipe).toContain(
        "- Enquanto a ferramenta não responder ok ao pedido de agora, não diga que alguém da equipe vai ligar, mandar mensagem, entrar em contato ou continuar o atendimento (por ligação ou por mensagem), que vai pedir, que avisou nem que passou o pedido.",
      );
      expect(equipe).not.toContain("Isso vale também quando a equipe já foi avisada antes");
      // 2ª revisão do Sol no PR #78: a fala do retorno só no retorno. O "não ligar mais" segue a
      // parte dele, e a passagem comum tem a fala dela, sem anotar nada
      expect(equipe.split(FALA_RETORNO_NAO_CONFIRMADO)).toHaveLength(2);
      expect(equipe.indexOf(FALA_RETORNO_NAO_CONFIRMADO)).toBeGreaterThan(
        equipe.indexOf("- Se a pessoa pedir para ligarem para ela depois"),
      );
      expect(equipe).toContain(
        '- Se a ferramenta não responder ok, o que você diz depende do pedido:\n  - no pedido para ligarem para ela depois, siga a regra do retorno, logo abaixo;\n  - no pedido para não ligar mais, siga a parte "Não ligar mais";',
      );
      expect(equipe).toContain(
        `nos outros casos (ela pediu para falar com alguém da equipe, ou é um caso de passar para a equipe), diga "${FALA_EQUIPE_COMUM_NAO_CONFIRMADA}", sem dizer que anotou nada.`,
      );
      const naoLigar = p.slice(p.indexOf("\n\nNão ligar mais\n"), p.indexOf("\n\nEncerrar\n"));
      expect(naoLigar).not.toContain(FALA_RETORNO_NAO_CONFIRMADO);
      // P1 da 3ª revisão do Sol no PR #78 (texto aprovado pelo Alexandre em 08/12/2026): sem o
      // registro, a ferramenta da equipe em silêncio e "Obrigada por avisar.", qualquer que seja a
      // resposta dela. Antes, "Vou passar o seu pedido para a equipe." vinha antes da ferramenta
      expect(naoLigar).toContain(
        `- Se ela responder "nao_registrado", der erro ou não responder, use a ferramenta nina_passar_para_equipe na hora, sem falar antes. Depois, qualquer que seja a resposta dela, diga só "${FALA_NAO_LIGAR_OBRIGADA}" e use end_call: nada sobre a equipe, sobre o pedido nem sobre novas ligações.`,
      );
      expect(naoLigar).not.toMatch(/vou passar|passei|anotei o seu pedido/i);
      expect(FALA_NAO_LIGAR_OBRIGADA).toBe("Obrigada por avisar.");
      // a resposta nao_confirmado não sabe de que pedido veio: não confirma nada e devolve à regra
      expect(MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE).not.toContain(FALA_RETORNO_NAO_CONFIRMADO);
      expect(MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE).not.toMatch(/anot|registr/i);
      expect(MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE).toContain("conforme o pedido da pessoa");
      // 4ª revisão: o ok de antes não vale para este pedido, nem por mensagem
      expect(MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE).toContain(
        "Um ok de antes nesta ligação não vale para este pedido, e o que foi dito depois dele sobre a equipe continuar com a pessoa não vale mais.",
      );
      expect(MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE).toContain(
        "vai ligar, mandar mensagem, entrar em contato ou continuar o atendimento",
      );
      // a conferência do número vem antes mesmo num caso de passar na hora (as regras do admin): na
      // simulação, "passe na hora em caso de reembolso" passou antes de conferir (2 de 6)
      const lembrete =
        "</regras_para_passar_para_a_equipe>\n- Essas regras dizem quando passar para a equipe, e não como: no pedido para ligarem para a pessoa, mesmo que a regra mande passar na hora, confira o número antes de usar a ferramenta.";
      if (agente.regrasEquipe) expect(equipe).toContain(lembrete);
      else expect(equipe).not.toContain("Essas regras dizem");
      expect(retorno).toContain(
        "- No pedido de retorno, a conferência do número vem sempre antes da ferramenta, mesmo quando o assunto é um caso de passar para a equipe na hora (pelo contexto da empresa ou pelas regras para passar para a equipe).",
      );
      // com ok, a fala fixa, sem prazo (3ª revisão: com a regra que só proibia o prazo, a voz
      // repetiu o "mais tarde" da pessoa em 1 de 12) e sem pergunta depois (4ª revisão: 1 de 18
      // emendou "Posso te ajudar com mais alguma coisa agora?")
      expect(retorno).toContain(
        `Com ok, diga só "${FALA_RETORNO_CONFIRMADO}" e pare: nada sobre quando, nem com as palavras que a pessoa usou, e nenhuma pergunta depois. Espere a pessoa falar.`,
      );
      expect(FALA_RETORNO_CONFIRMADO).not.toMatch(
        /daqui a pouco|mais tarde|hoje|em breve|logo|amanhã|—/i,
      );
      // 3. o motivo inventado ("o sistema está instável")
      expect(equipe).toContain(
        "Nunca explique por que a ferramenta não respondeu ok e nunca invente um motivo (sistema, instabilidade, erro, transferência).",
      );
      // 4. o número que "não aparece", com o número desta ligação
      expect(equipe).toContain(
        "Nunca diga que o número de quem liga não aparece ou não chegou para você.",
      );
      // a regra antiga, que prometia anotar antes de dizer que não passou, saiu
      expect(equipe).not.toContain("diga que vai anotar o pedido");
      // a fala fixa: curta, sem promessa, sem motivo e sem travessão
      for (const fala of [FALA_RETORNO_NAO_CONFIRMADO, FALA_EQUIPE_COMUM_NAO_CONFIRMADA]) {
        expect(fala).not.toMatch(/vai ligar|vou pedir|passei|avisei|sistema|—/i);
      }
      expect(FALA_EQUIPE_COMUM_NAO_CONFIRMADA).not.toMatch(/anot/i);
      expect(MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE).not.toMatch(/—/);
    }
  });

  describe("v2.3: os defeitos do teste real de 09/12/2026", () => {
    const AGENTES = [AGENTE, { ...AGENTE, regrasEquipe: "Passe quando pedirem desconto." }];
    const daEquipe = (p: string) =>
      p.slice(p.indexOf("Passar para a equipe"), p.indexOf("\n\nNão ligar mais\n"));
    /** As frases do prompt (pelo ponto, pela quebra de linha e pelo dois-pontos que abre a regra). */
    const frases = (p: string) => p.split(/(?<=[.?!])\s+|\n/).filter(Boolean);

    it("não lembra o envio ao encerrar uma ligação bloqueada ou após um pedido de não ligar", () => {
      for (const agente of AGENTES) {
        const p = montarPromptTelefone(agente);
        const excecoes = p.split("\nEncerrar\n")[1]?.split("\n")[0];
        expect(excecoes).toContain("esta ligação não continua");
        expect(excecoes).toContain('siga apenas a parte "Não ligar mais".');
        expect(excecoes).toContain(
          "Nos dois casos, não lembre envios nem faça ofertas ou perguntas.",
        );
        expect(excecoes).toContain("repita só end_call, sem repetir as outras ferramentas.");
        expect(p).toContain("Na despedida comum, se você combinou mandar algo por escrito");
      }
    });

    it.each(["vendas", "suporte", "outro"] as const)(
      "conduz a despedida no telefone com objetivo de %s e com regras próprias ou padrão",
      (objetivo) => {
        for (const a of AGENTES) {
          const instrucoes = a.regrasEquipe ? "Sempre ofereça agendar uma avaliação." : "";
          const agente = { ...a, objetivo, instrucoes };
          const p = montarConfigGemeo({ ...GEMEO, agente }).conversation_config.agent.prompt.prompt;
          if (instrucoes) expect(p).toContain(instrucoes);
          expect(p).toContain(
            "Só confirme o envio se for possível e se a equipe ainda não tiver assumido.",
          );
          expect(p).toContain(
            'só aceitou o envio por escrito, diga "Combinado. Precisa de mais alguma coisa?" e espere.',
          );
          expect(p).toContain(
            "Não emende convite, agendamento ou nova oferta, mesmo que as instruções da empresa peçam isso.",
          );
          expect(p).toContain(
            "Quando a pessoa pede ou aceita o envio por escrito, o envio é o próximo passo, mesmo que o objetivo seja agendar.",
          );
          expect(p).toContain(
            'Se a pessoa pedir diretamente algo por escrito ("quero o valor por texto"), confirme o que vai enviar.',
          );
          expect(p).toContain(
            'Dizer o que quer receber depois de "pode mandar" ainda é um pedido de envio.',
          );
          expect(p).toContain(
            "Se a conversa já estiver com a equipe, siga a regra da equipe sem sugerir que ela possa enviar algo.",
          );
          expect(p).toContain(
            "Se o número não permitir envio, diga o essencial devagar e ofereça apenas repetir.",
          );
          expect(p).toContain("Mesmo depois de dizer o preço, não convide para uma avaliação.");
          expect(p).toContain("use apenas o lembrete da despedida para confirmar.");
          expect(p).toContain(
            "não leia o preço em voz alta nem ofereça o próximo passo da empresa",
          );
          expect(p).toContain(
            'Para "pode mandar, também quero o preço por texto", diga só "Assim que a ligação terminar, te mando o valor por mensagem no WhatsApp deste número. Precisa de mais alguma coisa?" e espere.',
          );
          expect(p).toContain(
            "Se junto do aceite ou do pedido de envio vier outro pedido, atenda esse pedido sem perguntar se precisa de mais alguma coisa.",
          );
          expect(p).toContain(
            "confirme o envio se couber, responda à dúvida e pare ali, sem fazer pergunta.",
          );
          expect(p).toContain(
            "Use as duas respostas abaixo só quando puder confirmar o envio e não houver outro pedido, dúvida ou despedida na mesma fala:",
          );
          expect(p).toContain(
            'Use a frase exata "Você vai receber a mensagem no WhatsApp deste número."',
          );
          expect(p).toContain(
            'em "pode mandar e quero falar com a equipe", consulte a equipe em silêncio.',
          );
          expect(p).toContain('Se ela disser "pode mandar, era só isso", encerre direto.');
          expect(p).toContain(
            'Depois de "Posso encerrar por aqui?", "sim" encerra e "não" mantém a conversa.',
          );
          expect(p).toContain('Depois de "Precisa de mais alguma coisa?", "não" encerra.');
          expect(p).toContain(
            "Uma dúvida ou um pedido novo na mesma fala tem prioridade sobre a despedida.",
          );
          expect(p).toContain(
            "Se a pessoa já pediu para encerrar junto com a passagem, diga só a primeira frase, agradeça e use end_call sem perguntar de novo.",
          );
          expect(p).toContain(
            'Se ouvir só "não" nessa resposta, diga "Claro, pode falar." e espere. Se já veio uma dúvida, responda direto.',
          );
          expect(p).toContain("Despeça-se brevemente e use end_call junto com o tchau.");
          expect(p).toContain("no mesmo turno da despedida, antes de esperar outra fala");
          expect(p).toContain('cobrar o desligamento ("não vai desligar?")');
          expect(p).toContain(
            "Só durante uma conversa em andamento, sem confirmação do fim da ligação",
          );
          expect(p).toContain('Comece direto com "Assim que a ligação terminar".');
          expect(p).toContain(
            "Não acrescente introdução nem justificativa sobre o início ou a duração da ligação.",
          );
          expect(p).toContain(
            "vier silêncio ou fala vazia, use end_call de novo imediatamente, sem falar.",
          );
          expect(p).not.toMatch(/pode desligar aí/i);
          expect(p).toContain(
            "Se a pessoa interromper a despedida com outro assunto, escute e responda.",
          );
          expect(p).toContain("use end_call de novo na hora, mesmo que já tenha tentado.");
          expect(p).toContain(
            "Não repita o aviso, o pedido à equipe nem o registro de bloqueio só para desligar.",
          );
          expect(p).toContain("Não desligue por causa do silêncio");
        }
      },
    );

    it("só informa a duração do serviço quando consta no contexto, mesmo depois de uma passagem", () => {
      const semTempo = "A avaliação é gratuita.";
      const comTempo = "A avaliação é gratuita e dura vinte e cinco minutos.";
      for (const agente of AGENTES) {
        const base = montarPromptTelefone(agente);
        expect(base).toContain("exceto quando faltar a duração de um serviço.");
        expect(base).toContain(
          "só informe a duração indicada no contexto da empresa para esse serviço.",
        );
        expect(base).toContain(
          "Se faltar, diga que você não tem essa informação. Não estime, nem diga que é rápido ou demorado.",
        );
        expect(base).toContain(
          "Não prometa confirmar depois, não ofereça retorno nem chame a equipe só por essa dúvida.",
        );
        expect(base).toContain(
          "Respeite os pedidos da pessoa e as regras de passagem para a equipe.",
        );
        expect(base).toContain(
          "Essa orientação não se aplica a uma simples pergunta sobre a duração de um serviço.",
        );
        const sem = promptDoGemeo(agente, semTempo);
        const com = promptDoGemeo(agente, comTempo);
        expect(sem).toContain("<contexto_da_empresa>\n" + semTempo + "\n</contexto_da_empresa>");
        expect(sem).not.toMatch(/trinta minutos|vinte e cinco minutos|meia hora/i);
        expect(com).toContain("<contexto_da_empresa>\n" + comTempo + "\n</contexto_da_empresa>");
        expect(com.replace(comTempo, semTempo)).toBe(sem);
      }
    });

    it("distingue um novo pedido de uma pergunta sobre a passagem já confirmada", () => {
      for (const agente of AGENTES) {
        const equipe = daEquipe(montarPromptTelefone(agente));
        const pedido = equipe
          .split("\n")
          .find((linha) => linha.includes("Quero falar com alguém da equipe de novo"));
        expect(pedido).toContain("Se depois de um ok");
        expect(pedido).toContain(
          "use nina_passar_para_equipe de novo em silêncio e espere a resposta antes de falar",
        );
        expect(pedido).toContain(
          'repetir as mesmas palavras ou perguntar "Pode me passar para alguém de novo?"',
        );
        expect(pedido).toContain("Só confirme de novo se esta nova consulta responder ok.");
        expect(equipe.indexOf("Só a resposta da ferramenta ao pedido de agora")).toBeLessThan(
          equipe.indexOf(pedido!),
        );
        expect(equipe.indexOf(pedido!)).toBeLessThan(equipe.indexOf(FALA_EQUIPE_CONTINUIDADE));
      }
    });

    it("1. o ok da equipe: a fala fixa inteira, sem canal nem prazo, também nas perguntas seguintes", () => {
      expect(FALA_EQUIPE_CONFIRMADA).toBe(
        "Pronto, alguém da equipe continua com você depois da ligação. Posso encerrar por aqui?",
      );
      expect(FALA_EQUIPE_CONFIRMADA).not.toMatch(/mensagem|whatsapp|assim que|logo|—/i);
      for (const agente of AGENTES) {
        const p = montarPromptTelefone(agente);
        const equipe = daEquipe(p);
        expect(equipe).toContain(
          `se ela responder ok ao pedido para falar com alguém da equipe (ou a um caso de passar para a equipe), diga só "${FALA_EQUIPE_CONFIRMADA}". Espere a resposta. Não acrescente canal nem prazo.`,
        );
        // Na ligação de 11/12, depois de “Por onde?” e “Quando?”, a voz disse só “Estou aqui”.
        expect(FALA_EQUIPE_CONTINUIDADE).toBe(
          "Alguém da equipe continua com você depois da ligação.",
        );
        const continuidade = equipe
          .split("\n")
          .find((linha) => linha.includes(FALA_EQUIPE_CONTINUIDADE));
        expect(continuidade).toContain(
          `Só depois desse ok de passagem para a equipe, se a pessoa perguntar pelo andamento da mesma passagem, diga apenas "${FALA_EQUIPE_CONTINUIDADE}"`,
        );
        expect(continuidade).toContain(
          'perguntas curtas como "Por onde?", "Quando?" e "Tem alguém aí?"',
        );
        expect(continuidade).toContain(
          "Mesmo que já tenha respondido, repita a frase inteira, sem acrescentar nada e sem chamar a ferramenta de novo.",
        );
        expect(continuidade).toContain("exceção à regra de evitar repetições");
        expect(continuidade).toContain("Vale só até a pessoa fazer outro pedido.");
        expect(continuidade).toContain(
          "Ao responder sobre outro assunto, não acrescente essa frase.",
        );
        expect(continuidade).toContain(
          "Silêncio, despedida e pedido de retorno seguem suas próprias regras.",
        );
        expect(equipe.indexOf(FALA_EQUIPE_CONTINUIDADE)).toBeGreaterThan(
          equipe.indexOf(FALA_EQUIPE_CONFIRMADA),
        );
        // o retorno e o "não ligar mais" seguem as regras deles, como antes
        expect(equipe).toContain(
          'No pedido para ligarem para ela depois, siga a regra do retorno, logo abaixo; no pedido para não ligar mais, siga a parte "Não ligar mais".',
        );
        // a proibição sem contradizer a fala aprovada (5ª revisão do plano)
        expect(equipe).toContain(
          '- Mesmo com o ok, não acrescente canal nem prazo além do que a fala aprovada já diz (a da equipe diz "depois da ligação"; a do retorno, "vai te ligar"): nada de mensagem, de "assim que a gente terminar" nem de "logo depois".',
        );
        // o molde da frase errada saiu, e nenhuma frase fora das negações junta a equipe que
        // continua com mensagem
        expect(p).not.toMatch(/continuar por mensagem/);
        const promessas = frases(p).filter(
          (x) =>
            /equipe/.test(x) &&
            /continu/.test(x) &&
            /mensagem/.test(x) &&
            !/\bn(ão|ada|em|unca)\b|Enquanto|sem /.test(x),
        );
        expect(promessas).toEqual([]);
        // a fala aprovada do retorno, a do "não ligar mais" e o que vai por escrito continuam
        expect(equipe).toContain(`Com ok, diga só "${FALA_RETORNO_CONFIRMADO}" e pare`);
        expect(p).toContain(`diga só "${FALA_NAO_LIGAR_OBRIGADA}" e use end_call`);
        expect(p).toContain(
          "Se der e você ainda não usou a ferramenta nina_passar_para_equipe nesta ligação, diga numa frase que manda por mensagem no WhatsApp deste número assim que a ligação terminar.",
        );
        expect(p).toContain(
          "lembre numa frase que vai chegar por mensagem no WhatsApp deste número",
        );
        // 1ª e 2ª revisões do Sol no código: depois do ok, a conversa é da equipe e o pós-chamada não
        // manda nada por escrito (passouEquipe): nem promessa nem lembrete, também na despedida
        expect(equipe).toContain(
          "Depois de um ok da ferramenta nina_passar_para_equipe nesta ligação (ao pedido da equipe ou ao retorno), não prometa nem lembre nada por escrito: quem continua é a equipe.",
        );
        expect(equipe.indexOf("não prometa nem lembre nada por escrito")).toBeGreaterThan(
          equipe.indexOf(`diga só "${FALA_EQUIPE_CONFIRMADA}"`),
        );
        expect(p).toContain(
          "Na despedida comum, se você combinou mandar algo por escrito e você não usou a ferramenta nina_passar_para_equipe nesta ligação, lembre numa frase que vai chegar por mensagem no WhatsApp deste número.",
        );
      }
    });

    it("2. o número local exige o DDD antes da leitura, inclusive depois de tirar o país", () => {
      expect(FALA_PEDIR_DDD).toBe("Qual é o DDD?");
      const lead = LEAD_SEM_NUMERO_RETORNO;
      expect(lead).toContain(
        'retire uma única vez o "+55" ou "mais cinquenta e cinco", mesmo se depois vier só o número local.',
      );
      expect(lead).toContain("Sem o sinal de mais, retire o 55 inicial só de 12 ou 13 dígitos.");
      expect(lead).toContain(
        `8 ou 9 dígitos, mesmo começando por nove, falta o DDD. Pergunte só "${FALA_PEDIR_DDD}"`,
      );
      expect(lead).toContain("Não repita o número local nem peça confirmação dele.");
      // Só o DDD no segundo turno completa o ditado. A regra de outro tamanho vale para número novo.
      const complemento = lead.indexOf(
        "Se acabou de perguntar o DDD e ouviu apenas dois dígitos, coloque-os na frente do número local que a pessoa já deu e vá direto ao passo 3.",
      );
      expect(complemento).toBeGreaterThan(-1);
      expect(lead.indexOf("Para um número novo")).toBeGreaterThan(complemento);
      expect(lead).toContain(
        "10 ou 11 dígitos, os dois primeiros são o DDD, inclusive se forem 55.",
      );
      expect(lead).toContain(
        "Com qualquer outro tamanho, peça o número com DDD de novo, sem pedir confirmação.",
      );
    });

    it('2. "isso" depois de outra pergunta não confirma o número para retorno', () => {
      const lead = LEAD_SEM_NUMERO_RETORNO;
      expect(lead).toContain(
        "Só com os 10 ou 11 dígitos, leia devagar o DDD e o número inteiro juntos e espere a confirmação da pessoa.",
      );
      expect(lead).toContain(
        'Um "isso" ou "sim" em resposta a outra pergunta não confirma o número.',
      );
      expect(lead).toContain(
        "Se houver correção, interrupção ou dúvida, leia de novo o número completo com DDD e espere nova confirmação.",
      );
      for (const agente of [
        ...AGENTES,
        { ...AGENTE, regrasEquipe: "Passe para a equipe na hora." },
      ]) {
        const equipe = daEquipe(montarPromptTelefone(agente));
        expect(equipe).toContain(
          'Confira o DDD antes de repetir qualquer dígito. Siga os passos de "Número para retorno".',
        );
        expect(equipe).toContain(
          "Não use nenhuma ferramenta para o retorno até a pessoa confirmar, na resposta imediatamente após sua leitura do número inteiro com DDD.",
        );
        expect(equipe).toContain(
          "Com o número confirmado (o desta ligação, ou o que ela deu, inteiro e com o DDD), use a ferramenta nina_passar_para_equipe na hora",
        );
        // o DDD só no número dito: a pergunta do número desta ligação não muda
        expect(equipe).toContain(
          'pergunte exatamente "É neste número de onde você está ligando?", sem nenhuma palavra a mais',
        );
        expect(equipe).toContain(
          "antes da ferramenta, mesmo quando o assunto é um caso de passar para a equipe na hora",
        );
        expect(equipe).not.toContain(FALA_PEDIR_DDD);
      }
    });

    it.each([false, true])(
      "depois de tentar a equipe, bloqueia promessa, confirmação e lembrete mesmo sem resposta (transferência %s)",
      (transferencia) => {
        for (const agente of AGENTES) {
          const prompt = montarPromptTelefone(agente, transferencia);
          expect(prompt).toContain(
            "Se der e você ainda não usou a ferramenta nina_passar_para_equipe nesta ligação",
          );
          expect(prompt).not.toContain(
            "ainda não respondeu ok nesta ligação, diga numa frase que manda",
          );
          const encerrar = prompt.slice(prompt.indexOf("\nEncerrar\n"));
          const regra = encerrar.indexOf(
            "Se você já usou nina_passar_para_equipe nesta ligação, mesmo sem confirmação",
          );
          expect(regra).toBeGreaterThan(0);
          expect(regra).toBeLessThan(encerrar.indexOf("Só confirme o envio"));
          expect(encerrar).toContain("não prometa, não confirme e não lembre o envio");
          expect(encerrar).toContain("Se também pedir um conteúdo, responda aos dois pedidos");
          expect(encerrar).toContain(
            "e você não usou a ferramenta nina_passar_para_equipe nesta ligação, lembre",
          );
          expect(encerrar).not.toContain("não respondeu ok nesta ligação, lembre");
          const completo = promptDoGemeo(agente, "Clínica Teste", transferencia);
          const ultimaRegra = completo.indexOf("Antes de responder sobre o envio por escrito");
          expect(ultimaRegra).toBeGreaterThan(completo.indexOf("</contexto_da_empresa>"));
          const depoisDaTentativa = completo.slice(ultimaRegra);
          expect(depoisDaTentativa).toContain(
            'Se você já disse "Agora não consigo chamar alguém da equipe"',
          );
          expect(depoisDaTentativa).toContain("Agora não consigo garantir o envio por mensagem.");
          expect(depoisDaTentativa).toContain(
            "até sobre algo combinado antes. Não prometa, não confirme e não lembre o envio.",
          );
          expect(depoisDaTentativa).toContain(
            "Agora não consigo garantir o contato da equipe nem o envio por mensagem.",
          );
          expect(depoisDaTentativa).toContain("Só vale a resposta ao pedido mais recente.");
          expect(depoisDaTentativa).toContain(
            "Uma confirmação antiga não vale depois de uma recusa.",
          );
          expect(depoisDaTentativa).not.toContain("Se você já confirmou a passagem para a equipe");
        }
      },
    );

    it.each([false, true])(
      "distingue a insistência sobre o contato por WhatsApp de um pedido de conteúdo (transferência %s)",
      (transferencia) => {
        for (const agente of AGENTES) {
          const prompt = montarPromptTelefone(agente, transferencia);
          const encerrar = prompt.slice(prompt.indexOf("\nEncerrar\n"));
          const duvida = encerrar.indexOf("Vocês vão me chamar no WhatsApp?");
          expect(duvida).toBeGreaterThan(0);
          expect(duvida).toBeLessThan(encerrar.indexOf("Se o número não permitir envio"));
          const regra = encerrar.slice(duvida).split("\n")[0];
          expect(regra).toContain("mesmo se ela já insistiu antes");
          expect(regra).toContain("não consegue garantir");
          expect(regra).toContain("pode ligar de novo quando quiser");
          expect(regra).toContain("sem pergunta, sem oferecer repetir e sem usar ferramenta");
          expect(regra).toContain("se ela pedir um conteúdo, como o preço por escrito");
        }
      },
    );

    it('4. r1: a fala do retorno sem o ok inteira a cada pedido novo; a insistência sem ferramenta, sem mensagem e sem "tá bom?"', () => {
      for (const agente of AGENTES) {
        const equipe = daEquipe(montarPromptTelefone(agente));
        expect(equipe).toContain(
          `diga "${FALA_RETORNO_NAO_CONFIRMADO}", a frase inteira e exata, sem dizer que anotou. Diga essa frase assim na primeira resposta de cada novo pedido de retorno, logo depois da resposta da ferramenta, mesmo que antes, nesta ligação, você já tenha dito uma frase parecida (como a da equipe sem o ok): isso não conta como repetir.`,
        );
        expect(equipe).toContain(
          "Se a pessoa insistir no mesmo pedido, perguntando se vão ligar ou se alguém vai falar com ela depois (por ligação ou por mensagem), isso não é um pedido novo: não use a ferramenta de novo e não repita a frase;",
        );
        expect(equipe).toContain(
          'e pare ali: sem sugerir mensagem, sem nenhuma pergunta, nem "tudo bem?" ou "tá bom?" no fim,',
        );
        // os textos aprovados não mudam
        expect(FALA_RETORNO_NAO_CONFIRMADO).toBe(
          "Agora não consigo chamar alguém da equipe. Você pode tentar ligar de novo mais tarde?",
        );
        expect(FALA_EQUIPE_COMUM_NAO_CONFIRMADA).toBe(
          "Agora não consigo chamar alguém da equipe. Posso te ajudar com mais alguma coisa?",
        );
      }
    });
  });

  it("criarGemeo manda a configuração e lê o agent_id", async () => {
    const { fetch, chamadas } = fetchFalso({ status: 200, corpo: { agent_id: "agent_g" } });
    expect(await criarGemeo(CHAVE, GEMEO, { fetch })).toEqual({ ok: true, agenteId: "agent_g" });
    expect(chamadas[0]!.corpo).toEqual(JSON.parse(JSON.stringify(montarConfigGemeo(GEMEO))));
  });
});

describe("segredo, webhook e ferramentas", () => {
  it("os nomes da linha, o token escondido e o HMAC", async () => {
    const s = fetchFalso({ status: 200, corpo: { secret_id: "seg_l", eco: TOKEN } });
    const r = await criarSegredoLinha(CHAVE, { linhaId: LINHA, token: TOKEN }, { fetch: s.fetch });
    expect(r).toEqual({ ok: true, segredoId: "seg_l" });
    expect(s.chamadas[0]!.corpo).toEqual({
      type: "new",
      name: "Nina (telefone) 11111111 token",
      value: `Bearer ${TOKEN}`,
    });
    const w = fetchFalso({ status: 200, corpo: { webhook_id: "wh_l", webhook_secret: "hmac" } });
    expect(
      await criarWebhookLinha(CHAVE, { linhaId: LINHA, url: "https://x/pos" }, { fetch: w.fetch }),
    ).toEqual({ ok: true, webhookId: "wh_l", hmac: "hmac" });
    expect(w.chamadas[0]!.corpo).toMatchObject({
      settings: { auth_type: "hmac", name: "Nina (telefone) 11111111 pós-chamada" },
    });
    const re = fetchFalso({ status: 200 });
    expect(
      await ligarReenvioLinha(CHAVE, { linhaId: LINHA, webhookId: "wh_l" }, { fetch: re.fetch }),
    ).toBeNull();
    expect(re.chamadas[0]!.corpo).toEqual({
      name: "Nina (telefone) 11111111 pós-chamada",
      is_disabled: false,
      retry_enabled: true,
    });
  });

  it("as duas ferramentas levam o Bearer e a sessão", async () => {
    const eq = montarFerramentaEquipeLinha({ urlEquipe: "https://x/equipe", segredoId: "seg_l" });
    const nl = montarFerramentaNaoLigar({ urlNaoLigar: "https://x/nao-ligar", segredoId: "seg_l" });
    expect(eq.tool_config.name).toBe("nina_passar_para_equipe");
    expect(nl.tool_config.name).toBe("nina_nao_ligar");
    for (const f of [eq, nl]) {
      expect(f.tool_config.api_schema.request_headers).toEqual({
        Authorization: { secret_id: "seg_l" },
        "X-Nina-Sessao": { variable_name: "secret__nina_sessao" },
      });
      expect(f.tool_config.description).not.toContain("WhatsApp");
    }
    const { fetch } = fetchFalso({ status: 200, corpo: { id: "tool_nl" } });
    expect(await criarFerramentaLinha(CHAVE, nl, { fetch })).toEqual({
      ok: true,
      ferramentaId: "tool_nl",
    });
  });
});

describe("apagar (seção 9.2)", () => {
  it("a ordem e os endereços", async () => {
    expect(ORDEM_APAGAR_LINHA).toEqual([
      "numero",
      "agente",
      "ferramenta_equipe",
      "ferramenta_nao_ligar",
      "webhook",
      "segredo",
    ]);
    const { fetch, chamadas } = fetchFalso({ status: 204 });
    expect(await apagarRecursoLinha(CHAVE, "numero", "phnum_1", { fetch })).toBe("saiu");
    expect(await apagarRecursoLinha(CHAVE, "ferramenta_nao_ligar", "tool_nl", { fetch })).toBe(
      "saiu",
    );
    expect(chamadas.map((c) => c.url)).toEqual([
      "https://api.elevenlabs.io/v1/convai/phone-numbers/phnum_1",
      "https://api.elevenlabs.io/v1/convai/tools/tool_nl?force=true",
    ]);
  });
});

describe("AI3: a marca de cada criação e a busca por ela", () => {
  const MARCA = "abc123def456";

  it("a marca vai no fim do nome do segredo, do webhook e do gêmeo, e no cabeçalho da ferramenta", async () => {
    expect(novaMarca()).toMatch(/^[a-z0-9]{12}$/);
    expect(novaMarca()).not.toBe(novaMarca());
    const s = fetchFalso({ status: 200, corpo: { secret_id: "seg_l" } });
    await criarSegredoLinha(CHAVE, { linhaId: LINHA, token: TOKEN, marca: MARCA }, s);
    expect(s.chamadas[0]!.corpo).toMatchObject({ name: `Nina (telefone) 11111111 token ${MARCA}` });
    const w = fetchFalso({ status: 200, corpo: { webhook_id: "wh_l", webhook_secret: "hmac" } });
    await criarWebhookLinha(CHAVE, { linhaId: LINHA, url: "https://x/pos", marca: MARCA }, w);
    expect(w.chamadas[0]!.corpo).toMatchObject({
      settings: { name: `Nina (telefone) 11111111 pós-chamada ${MARCA}` },
    });
    // o reenvio do webhook criado com a marca mantém o nome dele
    const re = fetchFalso({ status: 200 });
    await ligarReenvioLinha(CHAVE, { linhaId: LINHA, webhookId: "wh_l", marca: MARCA }, re);
    expect(re.chamadas[0]!.corpo).toMatchObject({
      name: `Nina (telefone) 11111111 pós-chamada ${MARCA}`,
    });
    expect(montarConfigGemeo({ ...GEMEO, marca: MARCA }).name).toBe(
      `${nomeDoGemeo(LINHA, AGENTE.nome)} ${MARCA}`,
    );
    // a ferramenta: o nome que a voz chama não muda; a marca vai num cabeçalho da ação
    const f = montarFerramentaNaoLigar({
      urlNaoLigar: "https://x/nao-ligar",
      segredoId: "seg_l",
      marca: MARCA,
    });
    expect(f.tool_config.name).toBe("nina_nao_ligar");
    expect(f.tool_config.api_schema.request_headers).toMatchObject({ "X-Nina-Marca": MARCA });
  });

  it("o gêmeo: lê as páginas pelo cursor; a marca na 2ª página é achada, e só no fim do nome", async () => {
    const { fetch, chamadas } = fetchFalso(
      {
        status: 200,
        corpo: {
          agents: [
            { agent_id: "agent_a", name: `Nina ${MARCA} outro` },
            { agent_id: "agent_b", name: `Nina x${MARCA}` },
          ],
          has_more: true,
          next_cursor: "c2",
        },
      },
      {
        status: 200,
        corpo: { agents: [{ agent_id: "agent_c", name: `Nina ${MARCA}` }], has_more: false },
      },
    );
    expect(await procurarPelaMarca(CHAVE, "agente", MARCA, { fetch })).toEqual({
      ok: true,
      ids: ["agent_c"],
      completa: true,
    });
    expect(chamadas.map((c) => [c.metodo, c.url])).toEqual([
      ["GET", "https://api.elevenlabs.io/v1/convai/agents?page_size=100"],
      ["GET", "https://api.elevenlabs.io/v1/convai/agents?page_size=100&cursor=c2"],
    ]);
  });

  it("o segredo segue o next_cursor sem has_more; o webhook não pagina; a ferramenta, pelo cabeçalho", async () => {
    const seg = fetchFalso(
      { status: 200, corpo: { secrets: [{ secret_id: "s1", name: "x" }], next_cursor: "k" } },
      { status: 200, corpo: { secrets: [{ secret_id: "s2", name: `t ${MARCA}` }] } },
    );
    expect(await procurarPelaMarca(CHAVE, "segredo", MARCA, seg)).toEqual({
      ok: true,
      ids: ["s2"],
      completa: true,
    });
    expect(seg.chamadas.map((c) => c.url)).toEqual([
      "https://api.elevenlabs.io/v1/convai/secrets?include_dependencies=false",
      "https://api.elevenlabs.io/v1/convai/secrets?include_dependencies=false&cursor=k",
    ]);
    const wh = fetchFalso({
      status: 200,
      corpo: { webhooks: [{ webhook_id: "w1", name: `p ${MARCA}` }], next_cursor: "nunca" },
    });
    expect(await procurarPelaMarca(CHAVE, "webhook", MARCA, wh)).toEqual({
      ok: true,
      ids: ["w1"],
      completa: true,
    });
    expect(wh.chamadas).toHaveLength(1);
    const ferr = (id: string, marca?: string) => ({
      id,
      tool_config: {
        name: "nina_passar_para_equipe",
        api_schema: { request_headers: marca ? { "X-Nina-Marca": marca } : {} },
      },
    });
    const t = fetchFalso({
      status: 200,
      corpo: {
        tools: [ferr("t1"), ferr("t2", MARCA), ferr("t3", "outra12345678")],
        has_more: false,
      },
    });
    expect(await procurarPelaMarca(CHAVE, "ferramenta_equipe", MARCA, t)).toEqual({
      ok: true,
      ids: ["t2"],
      completa: true,
    });
    expect(t.chamadas[0]!.url).toBe(
      "https://api.elevenlabs.io/v1/convai/tools?page_size=100&types=webhook",
    );
  });

  it("inconclusivo: erro numa página, rede fora, item fora do formato, marca inválida, e páginas demais", async () => {
    const pag1 = {
      status: 200,
      corpo: {
        agents: [{ agent_id: "agent_a", name: `N ${MARCA}` }],
        has_more: true,
        next_cursor: "c",
      },
    };
    for (const depois of [
      { status: 500 },
      { status: 200, lancar: true },
      { status: 200, corpo: { agents: [{ name: "sem id" }], has_more: false } },
      { status: 200, corpo: { outra: [] } },
    ] as Resposta[]) {
      const { fetch } = fetchFalso(pag1, depois);
      expect(await procurarPelaMarca(CHAVE, "agente", MARCA, { fetch })).toEqual({ ok: false });
    }
    const nada = fetchFalso({ status: 200, corpo: { agents: [], has_more: false } });
    expect(await procurarPelaMarca(CHAVE, "agente", "", nada)).toEqual({ ok: false });
    expect(nada.chamadas).toHaveLength(0);
    // sempre com mais páginas: para no limite, com o que achou e a lista incompleta
    const sempre = fetchFalso(pag1);
    expect(await procurarPelaMarca(CHAVE, "agente", MARCA, sempre)).toEqual({
      ok: true,
      ids: ["agent_a"],
      completa: false,
    });
    expect(sempre.chamadas).toHaveLength(PAGINAS_DA_BUSCA);
  });

  it("P2-29: o fim contraditório (has_more falso com o cursor da continuação) é inconclusivo, e nenhuma página seguinte é pedida", async () => {
    for (const [tipo, corpo] of [
      ["agente", { agents: [], has_more: false, next_cursor: "pagina2" }],
      ["ferramenta_equipe", { tools: [], has_more: false, next_cursor: "pagina2" }],
      ["ferramenta_nao_ligar", { tools: [], has_more: false, next_cursor: "pagina2" }],
      ["segredo", { secrets: [], has_more: false, next_cursor: "pagina2" }],
    ] as [RecursoCriando, unknown][]) {
      const f = fetchFalso({ status: 200, corpo });
      expect([tipo, await procurarPelaMarca(CHAVE, tipo, MARCA, f)]).toEqual([tipo, { ok: false }]);
      expect(f.chamadas).toHaveLength(1);
    }
    // o webhook não pagina: o cursor que vier não muda nada
    const wh = fetchFalso({ status: 200, corpo: { webhooks: [], next_cursor: "x" } });
    expect(await procurarPelaMarca(CHAVE, "webhook", MARCA, wh)).toEqual({
      ok: true,
      ids: [],
      completa: true,
    });
  });

  it("P2-30: o prazo de quem chama é conferido antes de cada página; parar por ele é inconclusivo", async () => {
    const pag1: Resposta = {
      status: 200,
      corpo: { agents: [], has_more: true, next_cursor: "c2" },
    };
    // antes da primeira: nenhum GET
    const nenhum = fetchFalso(pag1);
    expect(await procurarPelaMarca(CHAVE, "agente", MARCA, nenhum, () => false)).toEqual({
      ok: false,
    });
    expect(nenhum.chamadas).toHaveLength(0);
    // a primeira consumiu o prazo: a segunda não sai
    const uma = fetchFalso(pag1, { status: 200, corpo: { agents: [], has_more: false } });
    let paginas = 0;
    expect(await procurarPelaMarca(CHAVE, "agente", MARCA, uma, () => paginas++ < 1)).toEqual({
      ok: false,
    });
    expect(uma.chamadas).toHaveLength(1);
  });

  it("P2-26: o fim malformado e o item sem o campo da marca são inconclusivos, nunca a lista completa", async () => {
    const falhas: [RecursoCriando, unknown][] = [
      // has_more verdadeiro sem cursor, com o cursor de tipo errado ou vazio
      ["agente", { agents: [], has_more: true }],
      ["agente", { agents: [], has_more: true, next_cursor: 42 }],
      ["agente", { agents: [], has_more: true, next_cursor: "" }],
      // o has_more ausente (obrigatório no gêmeo e na ferramenta) ou de tipo errado
      ["agente", { agents: [] }],
      ["ferramenta_equipe", { tools: [], has_more: "nao" }],
      ["segredo", { secrets: [], next_cursor: 7 }],
      ["segredo", { secrets: [], has_more: true }],
      // o item legível pelo id, sem o campo onde a marca estaria
      ["agente", { agents: [{ agent_id: "agent_b" }], has_more: false }],
      ["segredo", { secrets: [{ secret_id: "sec_b", name: 5 }] }],
      ["webhook", { webhooks: [{ webhook_id: "wh_b" }] }],
      ["ferramenta_equipe", { tools: [{ id: "t1", tool_config: { name: "x" } }], has_more: false }],
      [
        "ferramenta_nao_ligar",
        {
          tools: [{ id: "t1", tool_config: { api_schema: { request_headers: "x" } } }],
          has_more: false,
        },
      ],
      [
        "ferramenta_equipe",
        {
          tools: [
            { id: "t1", tool_config: { api_schema: { request_headers: { "X-Nina-Marca": 1 } } } },
          ],
          has_more: false,
        },
      ],
    ];
    for (const [tipo, corpo] of falhas) {
      const f = fetchFalso({ status: 200, corpo });
      expect([tipo, corpo, await procurarPelaMarca(CHAVE, tipo, MARCA, f)]).toEqual([
        tipo,
        corpo,
        { ok: false },
      ]);
    }
    // legíveis sem a marca: a ação sem cabeçalhos e o segredo sem cursor (também com has_more
    // falso e o cursor nulo ou ausente)
    for (const [tipo, corpo] of [
      ["agente", { agents: [], has_more: false, next_cursor: null }],
      ["ferramenta_equipe", { tools: [], has_more: false }],
      ["segredo", { secrets: [], has_more: false, next_cursor: null }],
    ] as [RecursoCriando, unknown][]) {
      const f = fetchFalso({ status: 200, corpo });
      expect(await procurarPelaMarca(CHAVE, tipo, MARCA, f)).toEqual({
        ok: true,
        ids: [],
        completa: true,
      });
    }
    for (const [tipo, corpo] of [
      [
        "ferramenta_equipe",
        { tools: [{ id: "t1", tool_config: { api_schema: {} } }], has_more: false },
      ],
      ["segredo", { secrets: [{ secret_id: "sec_b", name: "outro" }], next_cursor: null }],
    ] as [RecursoCriando, unknown][]) {
      const f = fetchFalso({ status: 200, corpo });
      expect(await procurarPelaMarca(CHAVE, tipo, MARCA, f)).toEqual({
        ok: true,
        ids: [],
        completa: true,
      });
    }
  });
});
