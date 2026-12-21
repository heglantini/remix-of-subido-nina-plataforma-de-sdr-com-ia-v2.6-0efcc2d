// @vitest-environment node
// A linha de telefone na área Ligações (spec, seções 9.1, 9.2 e 9.7, com as
// revisões 2 a 4 do Sol), sobre os dublês: o banco e a Nina em memória (telefone/__testes__/mundo.ts)
// e a ElevenLabs falsa (telefone/__testes__/eleven.ts). Nenhum pedido sai de verdade.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ORDEM_APAGAR_LINHA, rotuloDoNumero } from "@/features/servidor/telefone-elevenlabs";

import { elevenFalsa, type ElevenFalsa } from "../telefone/__testes__/eleven";
import {
  adicionarAgente,
  cenario,
  CTX,
  portasDoMundo,
  type Mundo,
} from "../telefone/__testes__/mundo";
import {
  DESISTIR_IMPORTACAO_MS,
  type FormularioLinha,
  type ResultadoLinha,
} from "../telefone/tipos";
import { PRAZO_PATCH_MS, VEZ_MS } from "../telefone/operacoes.server";
import {
  agentesNosCanaisLogica,
  ativarLinhaLogica,
  conferirLinhaLogica,
  desativarLinhaLogica,
  desistirAtivacaoLinhaLogica,
  estadoLinhaLogica,
  jaApagueiLinhaLogica,
  liberarNumeroLogica,
  listarOposicoesLogica,
  salvarAjustesLinhaLogica,
  tentarDeNovoLinhaLogica,
} from "./linha.server";

const SID = "AC0123456789abcdef0123456789abcdef";
const TOKEN_TWILIO = "f".repeat(32);
const SENHA_SIP = "senha-do-ramal-123";

const TWILIO: FormularioLinha = {
  numero: "+55 48 3333-4444",
  nomeEmpresa: "Loja Exemplo",
  provedor: "twilio",
  twilio: { accountSid: SID, authToken: TOKEN_TWILIO },
};
const ZADARMA: FormularioLinha = {
  numero: "+55 48 3333-4444",
  nomeEmpresa: "Loja Exemplo",
  provedor: "sip",
  preset: "zadarma",
  zadarma: { usuario: "100", senha: SENHA_SIP },
};
const NUMERO = "554833334444";

function ok(r: ResultadoLinha) {
  if (!r.ok) throw new Error(`esperava ok: ${JSON.stringify(r)}`);
  return r.estado;
}

function falha(r: ResultadoLinha) {
  if (r.ok) throw new Error(`esperava falha: ${JSON.stringify(r)}`);
  return r as { ok: false; erro?: string; mensagem?: string };
}

let logs: unknown[][];
beforeEach(() => {
  logs = [];
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => {
    logs.push(a);
  });
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => {
    logs.push(a);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** Nenhuma credencial do formulário em log, em pedido que não seja a importação, nem no resultado. */
function semCredencial(eleven: ElevenFalsa, resultado: unknown) {
  const segredos = [TOKEN_TWILIO, SENHA_SIP];
  const fora = JSON.stringify([logs, resultado, eleven.estado.agentes.size]);
  for (const s of segredos) expect(fora).not.toContain(s);
  for (const p of eleven.pedidos) {
    if (p.metodo === "POST" && p.url.endsWith("/v1/convai/phone-numbers")) continue;
    for (const s of segredos) expect(JSON.stringify(p)).not.toContain(s);
  }
}

function avancar(m: Mundo, ms: number) {
  m.agoraMs += ms;
}

describe("ativar", () => {
  it("Twilio: cria na ordem, importa só voz, aponta o número para o gêmeo de quem atende", async () => {
    const { mundo, eleven, portas } = cenario();
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    const e = ok(r);
    expect(e.situacao).toBe("ativa");
    const l = mundo.linha!;
    expect(l.situacao).toBe("ativa");
    expect(l.parametros.criados.map((c) => c.tipo)).toEqual([
      "segredo",
      "webhook",
      "ferramenta_equipe",
      "ferramenta_nao_ligar",
      // AI2: o gêmeo de quem atende vem da reconciliação do fim, depois do número
      "numero",
      "agente",
    ]);
    expect(l.parametros.importando).toBeNull();
    expect(l.parametros.atendePendente).toBe(false);
    expect(l.parametros.reconciliando).toBeNull();
    expect(l.parametros.ativadaEm).not.toBeNull();
    expect(l.parametros.reenvio).toBe("ligado");
    expect(l.parametros.conexao).toEqual({ provedor: "twilio", contaFinal4: "cdef" });
    expect(l.segredos.ligacaoHmac).toMatch(/^hmac-wh_/);
    // a importação: só SID e token, sem SMS, com o rótulo exato
    const [post] = eleven.pedidosDe("POST", "/v1/convai/phone-numbers");
    expect(post!.corpo).toEqual({
      provider: "twilio",
      phone_number: `+${NUMERO}`,
      label: rotuloDoNumero(l.id),
      sid: SID,
      token: TOKEN_TWILIO,
      enable_sms: false,
    });
    // o número aponta para o gêmeo do agente que atende, e o banco sabe
    const gemeo = mundo.agentes.find((a) => a.atende)!.linhaIdExterno!;
    expect(l.parametros.eleven.agenteId).toBe(gemeo);
    expect(eleven.estado.numeros.get(l.idExterno!)!.agent_id).toBe(gemeo);
    expect(e.linha!.atende).toEqual({ agenteId: mundo.agentes[0]!.id, nome: "Nina" });
    // a ativação da linha nunca grava id da Meta
    expect(mundo.agentes.every((a) => a.idExterno === null)).toBe(true);
    semCredencial(eleven, r);
  });

  it("SIP da Zadarma: ACL da Zadarma na entrada, credenciais só no corpo da importação", async () => {
    const { mundo, eleven, portas } = cenario();
    const r = await ativarLinhaLogica(CTX, ZADARMA, portas);
    expect(ok(r).situacao).toBe("ativa");
    const [post] = eleven.pedidosDe("POST", "/v1/convai/phone-numbers");
    expect(post!.corpo).toMatchSnapshot();
    expect(mundo.linha!.parametros.conexao).toMatchObject({
      provedor: "sip",
      entrada: { acl: expect.any(Array) },
    });
    expect(ok(r).linha!.desvioSip).toBe(`+${NUMERO}@sip.rtc.elevenlabs.io:5060;transport=tcp`);
    semCredencial(eleven, r);
  });

  it("todos os agentes ganham gêmeo; a falha num que não atende fica só nele", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true });
    const outro = adicionarAgente(mundo, { nome: "Vendas", uso: "ligar" });
    let n = 0;
    eleven.falhar("POST", "/agents/create", () => (++n === 2 ? { status: 500 } : null), {
      vezes: 5,
    });
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas)).situacao).toBe("ativa");
    expect(mundo.agentes.find((a) => a.id === outro.id)!.linhaErroSincronia).toBeTruthy();
    expect(mundo.agentes.find((a) => a.atende)!.linhaIdExterno).toBeTruthy();
  });

  it("número já na conta (com rótulo, sem rótulo, com agente): recusa com o rótulo, sem criar nada", async () => {
    for (const rotulo of ["Meu número", null]) {
      const { mundo, eleven, portas } = cenario();
      eleven.numeroNaConta({
        phone_number: `+${NUMERO}`,
        label: rotulo,
        provider: "twilio",
        agent_id: "agent_x",
      });
      const f = falha(await ativarLinhaLogica(CTX, TWILIO, portas));
      expect(f.erro).toBe("numero_ja_na_conta");
      if (rotulo) expect(f.mensagem).toContain(rotulo);
      expect(mundo.linha).toBeNull();
      expect(eleven.contagem()).toMatchObject({ segredos: 0, agentes: 0, numeros: 1 });
      expect(eleven.pedidos.filter((p) => p.metodo === "PATCH" || p.metodo === "DELETE")).toEqual(
        [],
      );
    }
  });

  it("número duplicado na conta: recusa, sem PATCH nem DELETE", async () => {
    const { mundo, eleven, portas } = cenario();
    for (let i = 0; i < 2; i += 1) {
      eleven.numeroNaConta({
        phone_number: `+${NUMERO}`,
        label: null,
        provider: "twilio",
        agent_id: null,
      });
    }
    expect(falha(await ativarLinhaLogica(CTX, TWILIO, portas)).erro).toBe(
      "numero_duplicado_na_conta",
    );
    expect(mundo.linha).toBeNull();
    expect(eleven.pedidos.filter((p) => p.metodo === "PATCH" || p.metodo === "DELETE")).toEqual([]);
  });

  it("requisitos, admin, formulário e a edge na hora (W6)", async () => {
    const { mundo, portas } = cenario();
    mundo.admin = null;
    expect(falha(await ativarLinhaLogica(CTX, TWILIO, portas)).erro).toBe("sem_acesso");
    mundo.admin = mundo.ativo;
    expect(falha(await ativarLinhaLogica(CTX, { ...TWILIO, numero: "123" }, portas)).erro).toBe(
      "numero_invalido",
    );
    mundo.chave = null;
    expect(falha(await ativarLinhaLogica(CTX, TWILIO, portas)).erro).toBe("sem_chave_voz");
    mundo.chave = "chave-voz";
    mundo.voz = null;
    expect(falha(await ativarLinhaLogica(CTX, TWILIO, portas)).erro).toBe("sem_voz");
    mundo.voz = "voz-1";
    // a guarda diz pronta, mas a leitura na hora vê a velha: recusa sem criar nada
    mundo.edgeNaHora = false;
    expect(await ativarLinhaLogica(CTX, TWILIO, portas)).toMatchObject({
      motivo: "funcoes_velhas",
    });
    expect(mundo.chamadas).toContain("edgePronta:naHora");
    expect(mundo.linha).toBeNull();
  });

  it("AF2: a versão muda entre o começo da ativação e a transição final: a ativação desfaz, como numa falha, e devolve funcoes_velhas", async () => {
    const { mundo, eleven, portas } = cenario();
    // a volta de versão rebaixa a nina-ligacoes enquanto a ativação aponta o número (uma vez)
    let rebaixou = false;
    eleven.falhar("PATCH", "/phone-numbers/", () => {
      if (!rebaixou) mundo.edgeNaHora = false;
      rebaixou = true;
      return null;
    });
    expect(await ativarLinhaLogica(CTX, TWILIO, portas)).toMatchObject({
      motivo: "funcoes_velhas",
    });
    // conferida no começo, na última guarda de cada pedido (AG2) e de novo logo antes de "ativa"
    expect(mundo.chamadas.filter((c) => c === "edgePronta:naHora").length).toBeGreaterThan(2);
    // nada ficou: a linha e tudo o que ela criou saíram, e o número não ficou na conta
    expect(mundo.linha).toBeNull();
    expect([...eleven.estado.numeros.values()].map((n) => n.phone_number)).not.toContain(
      `+${NUMERO}`,
    );
    expect(eleven.pedidosDe("DELETE", "/phone-numbers/")).toHaveLength(1);
    // com as funções em dia de novo, a ativação seguinte vai até o fim. AG2: as versões no começo,
    // na reserva da linha, na última guarda de cada mudança fora do app (o segredo, o webhook, o
    // reenvio, as duas ferramentas, a importação, o gêmeo e o PATCH) e logo antes de "ativa": 13
    mundo.edgeNaHora = null;
    mundo.chamadas.length = 0;
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas)).situacao).toBe("ativa");
    expect(mundo.chamadas.filter((c) => c === "edgePronta:naHora")).toHaveLength(13);
  });

  it("AF1 e AG1: com uma mudança em curso, a ativação aplica e confere, mas não vai a ativa: fica com a pendência de quem atende até a entrada vencer, e o Tentar de novo depois leva a ativa", async () => {
    const { mundo, eleven, portas } = cenario();
    // a ativação das ligações pelo WhatsApp marca a linha enquanto esta aponta o número (uma vez)
    let marcou = false;
    eleven.falhar("PATCH", "/phone-numbers/", () => {
      if (!marcou && mundo.linha) {
        const g = mundo.linha.parametros;
        const desde = new Date(Date.parse(g.atualizadaEm) + 1).toISOString();
        const venceEm = new Date(Date.parse(desde) + 10 * 60 * 1000).toISOString();
        mundo.linha.parametros = {
          ...g,
          atendePendente: true,
          mutacoesEmCurso: { op_meta: { recurso: "tronco_meta", desde, venceEm } },
          atualizadaEm: desde,
        };
      }
      marcou = true;
      return null;
    });
    const estado = ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    expect(estado.situacao).toBe("com_pendencias");
    expect(mundo.linha!.situacao).toBe("com_pendencias");
    expect(mundo.linha!.parametros).toMatchObject({
      atendePendente: true,
      reconciliando: null,
      pendencias: ["atende"],
    });
    expect(Object.keys(mundo.linha!.parametros.mutacoesEmCurso ?? {})).toEqual(["op_meta"]);
    // o número foi apontado e conferido; o canal da Meta (o do recurso em mudança) fica aplicando
    expect(mundo.linha!.parametros.canais.telefone).toMatchObject({ estado: "confirmado" });
    expect(mundo.linha!.parametros.canais.whatsapp).toMatchObject({
      estado: "erro",
      erro: "mudanca_em_curso",
      continua: true,
    });
    // antes de a entrada vencer, o Tentar de novo segue com a pendência
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas)).situacao).toBe("com_pendencias");
    // vencida, o Tentar de novo confere de novo e leva a ativa, com a baixa
    mundo.agoraMs += 10 * 60 * 1000 + 1000;
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas)).situacao).toBe("ativa");
    expect(mundo.linha!.parametros).toMatchObject({ atendePendente: false, pendencias: [] });
    expect(mundo.linha!.parametros.mutacoesEmCurso).toBeUndefined();
  });

  it("já existe uma linha: recusa", async () => {
    const { portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    expect(falha(await ativarLinhaLogica(CTX, TWILIO, portas)).erro).toBe("ja_existe");
  });

  it("falha no meio: desfaz o que criou, na ordem da D17, e a linha sai", async () => {
    const { mundo, eleven, portas } = cenario();
    // AI3: uma recusa clara (a chave recusada) tira a intenção; a falha incerta a deixaria
    eleven.falhar("POST", "/v1/convai/tools", (p) =>
      JSON.stringify(p.corpo).includes("nina_nao_ligar") ? { status: 401 } : null,
    );
    expect(falha(await ativarLinhaLogica(CTX, TWILIO, portas)).ok).toBe(false);
    expect(mundo.linha).toBeNull();
    expect(eleven.contagem()).toEqual({
      segredos: 0,
      webhooks: 0,
      ferramentas: 0,
      agentes: 0,
      numeros: 0,
    });
    const apagados = eleven.pedidos
      .filter((p) => p.metodo === "DELETE")
      .map((p) => p.url.split("/v1/")[1]!.split("/")[1]);
    expect(apagados).toEqual(["tools", "webhooks", "secrets"]);
  });

  it("falha no meio com um DELETE que não sai: com_pendencias, e o Tentar de novo apaga só o que ficou", async () => {
    const { mundo, eleven, portas } = cenario();
    eleven.falhar("POST", "/v1/convai/tools", (p) =>
      JSON.stringify(p.corpo).includes("nina_nao_ligar") ? { status: 401 } : null,
    );
    eleven.falhar("DELETE", "/v1/workspace/webhooks/", { status: 500 });
    falha(await ativarLinhaLogica(CTX, TWILIO, portas));
    expect(mundo.linha!.situacao).toBe("com_pendencias");
    expect(mundo.linha!.parametros.pendencias).toEqual(["webhook"]);
    expect(mundo.linha!.parametros.criados.map((c) => c.tipo)).toEqual(["webhook"]);
    const antes = eleven.pedidos.length;
    const e = ok(await tentarDeNovoLinhaLogica(CTX, portas));
    expect(e.situacao).toBe("pronta");
    expect(mundo.linha).toBeNull();
    expect(eleven.pedidos.slice(antes).filter((p) => p.metodo === "DELETE")).toHaveLength(1);
  });

  it("webhook sem o segredo HMAC: desfaz", async () => {
    const { mundo, eleven, portas } = cenario();
    eleven.falhar("POST", "/v1/workspace/webhooks", {
      status: 200,
      corpo: { webhook_id: "wh_9999" },
    });
    expect(falha(await ativarLinhaLogica(CTX, TWILIO, portas)).erro).toBe("provedor_fora");
    expect(mundo.linha).toBeNull();
    expect(eleven.pedidosDe("DELETE", "/webhooks/wh_9999")).toHaveLength(1);
  });

  it("reenvio que falha fica pendente e não derruba a ativação", async () => {
    const { mundo, eleven, portas } = cenario();
    eleven.falhar("PATCH", "/v1/workspace/webhooks/", { status: 500 });
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas)).situacao).toBe("ativa");
    expect(mundo.linha!.parametros.reenvio).toBe("pendente");
  });

  it("recusa clara da importação: o importando sai, e a ativação desfaz", async () => {
    const { mundo, eleven, portas } = cenario();
    eleven.falhar("POST", "/v1/convai/phone-numbers", {
      status: 400,
      corpo: { detail: TOKEN_TWILIO },
    });
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(falha(r).erro).toBe("twilio_recusou");
    expect(mundo.linha).toBeNull();
    expect(eleven.contagem().agentes).toBe(0);
    semCredencial(eleven, r);
  });
});

describe("a importação incerta (S3 e U4)", () => {
  it("visibilidade tardia: POST incerto, dois GET vazios, depois o número com o rótulo exato", async () => {
    const { mundo, eleven, portas } = cenario();
    eleven.falhar("POST", "/v1/convai/phone-numbers", { status: 502 });
    const e = ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    expect(e.situacao).toBe("com_pendencias");
    expect(e.pendencias).toEqual(["importacao_incerta"]);
    expect(mundo.linha!.parametros.importando).toEqual({ numero: NUMERO, em: expect.any(String) });
    for (let i = 0; i < 2; i += 1) {
      expect(falha(await tentarDeNovoLinhaLogica(CTX, portas)).erro).toBe(
        "numero_ainda_nao_aparece",
      );
    }
    // nada foi limpo nem importado de novo
    expect(eleven.pedidosDe("POST", "/v1/convai/phone-numbers")).toHaveLength(1);
    expect(eleven.pedidos.filter((p) => p.metodo === "DELETE")).toEqual([]);
    expect(falha(await desativarLinhaLogica(CTX, portas)).mensagem).toContain(
      "ainda não confirmou",
    );
    // o número aparece com o rótulo desta linha
    const id = eleven.numeroNaConta({
      phone_number: `+${NUMERO}`,
      label: rotuloDoNumero(mundo.linha!.id),
      provider: "twilio",
      agent_id: null,
    });
    const fim = ok(await tentarDeNovoLinhaLogica(CTX, portas));
    expect(fim.situacao).toBe("ativa");
    expect(mundo.linha!.idExterno).toBe(id);
    expect(mundo.linha!.parametros.criados.some((c) => c.tipo === "numero" && c.id === id)).toBe(
      true,
    );
    expect(mundo.linha!.parametros.importando).toBeNull();
    expect(eleven.estado.numeros.get(id)!.agent_id).toBe(mundo.linha!.parametros.eleven.agenteId);
  });

  it("queda depois do POST aceito: a abandonada vira importação incerta, e o Tentar de novo faz o GET primeiro", async () => {
    const { mundo, eleven, portas } = cenario();
    // o provedor aceita o POST, e o banco cai antes de gravar a resposta
    eleven.falhar("POST", "/v1/convai/phone-numbers", () => {
      mundo.falhas.add("gravarLinha");
      return null;
    });
    expect(falha(await ativarLinhaLogica(CTX, TWILIO, portas)).erro).toBe("erro_ao_gravar");
    mundo.falhas.delete("gravarLinha");
    expect(mundo.linha!.situacao).toBe("ativando");
    expect(mundo.linha!.parametros.importando).not.toBeNull();
    // (o relógio parado dos testes faz cada gravação andar 1 ms: a folga cobre)
    avancar(mundo, 3 * 60_000);
    const e = ok(await estadoLinhaLogica(CTX, portas));
    expect(e).toMatchObject({ situacao: "com_pendencias", abandonada: true });
    expect(e.pendencias[0]).toBe("importacao_incerta");
    expect(falha(await desativarLinhaLogica(CTX, portas)).erro).toBe("com_pendencias");
    const antes = eleven.pedidos.length;
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas)).situacao).toBe("ativa");
    const depois = eleven.pedidos.slice(antes);
    expect(depois[0]).toMatchObject({ metodo: "GET" });
    expect(depois.some((p) => p.metodo === "POST" && p.url.endsWith("/phone-numbers"))).toBe(false);
    expect(depois.some((p) => p.metodo === "DELETE")).toBe(false);
  });

  it("409 vira importacao_incerta; o rótulo alheio na retomada para sem PATCH nem DELETE", async () => {
    const { mundo, eleven, portas } = cenario();
    eleven.falhar("POST", "/v1/convai/phone-numbers", { status: 409 });
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas)).pendencias).toEqual([
      "importacao_incerta",
    ]);
    eleven.numeroNaConta({
      phone_number: `+${NUMERO}`,
      label: "Nina (telefone) outra",
      provider: "twilio",
      agent_id: "agent_a",
    });
    const antes = eleven.pedidos.length;
    const f = falha(await tentarDeNovoLinhaLogica(CTX, portas));
    expect(f.erro).toBe("numero_ja_na_conta");
    expect(f.mensagem).toContain("Nina (telefone) outra");
    expect(eleven.pedidos.slice(antes).filter((p) => p.metodo !== "GET")).toEqual([]);
    expect(mundo.linha!.parametros.importando).not.toBeNull();
    // e com dois iguais
    eleven.numeroNaConta({
      phone_number: `+${NUMERO}`,
      label: null,
      provider: "twilio",
      agent_id: null,
    });
    expect(falha(await tentarDeNovoLinhaLogica(CTX, portas)).erro).toBe(
      "numero_duplicado_na_conta",
    );
    expect(eleven.pedidos.slice(antes).filter((p) => p.metodo !== "GET")).toEqual([]);
  });

  it("P2-21: o número com o rótulo desta linha mas um id que o banco não aceita não é gravado", async () => {
    const { mundo, eleven, portas } = cenario();
    eleven.falhar("POST", "/v1/convai/phone-numbers", { status: 502 });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    eleven.numeroNaConta({
      phone_number_id: "PHONE-1",
      phone_number: `+${NUMERO}`,
      label: rotuloDoNumero(mundo.linha!.id),
      provider: "twilio",
      agent_id: null,
    });
    const antes = eleven.pedidos.length;
    expect(falha(await tentarDeNovoLinhaLogica(CTX, portas)).erro).toBe("erro_ao_ler");
    expect(eleven.pedidos.slice(antes).filter((p) => p.metodo !== "GET")).toEqual([]);
    expect(mundo.linha).toMatchObject({ situacao: "com_pendencias", idExterno: null });
    expect(mundo.linha!.parametros.importando).not.toBeNull();
  });

  it("Desistir só depois de 15 min, conferido no servidor; depois limpa e apaga a linha", async () => {
    const { mundo, eleven, portas } = cenario();
    eleven.falhar("POST", "/v1/convai/phone-numbers", { status: 504 });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const incerta = ok(await estadoLinhaLogica(CTX, portas));
    expect(incerta.podeDesistir).toBe(false);
    // P3-8: quando o Desistir passa a valer, para a tela reler sem recarregar
    expect(incerta.desistirEm).toBe(
      new Date(
        Date.parse(mundo.linha!.parametros.importando!.em) + DESISTIR_IMPORTACAO_MS,
      ).toISOString(),
    );
    expect(falha(await desistirAtivacaoLinhaLogica(CTX, portas)).erro).toBe("cedo_para_desistir");
    expect(falha(await jaApagueiLinhaLogica(CTX, portas)).erro).toBe("com_pendencias");
    avancar(mundo, DESISTIR_IMPORTACAO_MS);
    expect(ok(await estadoLinhaLogica(CTX, portas)).podeDesistir).toBe(true);
    const e = ok(await desistirAtivacaoLinhaLogica(CTX, portas));
    expect(e.situacao).toBe("pronta");
    expect(mundo.linha).toBeNull();
    expect(eleven.contagem()).toMatchObject({
      segredos: 0,
      webhooks: 0,
      ferramentas: 0,
      agentes: 0,
    });
  });

  it("duas cópias importando ao mesmo tempo: nenhuma faz PATCH nem DELETE do número da outra", async () => {
    const eleven = elevenFalsa();
    const a = cenario();
    const b = cenario();
    const portasB = portasDoMundo(b.mundo, eleven);
    let feito = false;
    // os dois GET vazios antes dos dois POST: a cópia B ativa inteira dentro do POST da A
    const fetchA: typeof eleven.fetch = async (url, init) => {
      if (!feito && init?.method === "POST" && url.endsWith("/v1/convai/phone-numbers")) {
        feito = true;
        await ativarLinhaLogica(CTX, TWILIO, portasB);
      }
      return eleven.fetch(url, init);
    };
    const portasA = { ...portasDoMundo(a.mundo, eleven), http: { fetch: fetchA, prazoMs: 1000 } };
    await ativarLinhaLogica(CTX, TWILIO, portasA);
    const idA = a.mundo.linha!.idExterno;
    const idB = b.mundo.linha!.idExterno;
    expect(idA).not.toBe(idB);
    for (const p of eleven.pedidos.filter(
      (x) => x.metodo === "PATCH" && x.url.includes("phone-numbers"),
    )) {
      const alvo = p.url.split("/").pop();
      expect([idA, idB]).toContain(alvo);
    }
    const patchesA = eleven.pedidosDe("PATCH", `/phone-numbers/${idA}`).length;
    const patchesB = eleven.pedidosDe("PATCH", `/phone-numbers/${idB}`).length;
    expect(patchesA).toBe(1);
    expect(patchesB).toBe(1);
    expect(eleven.pedidos.filter((p) => p.metodo === "DELETE")).toEqual([]);
  });
});

describe("desativar", () => {
  it("apaga só o que criou, na ordem da D17, e avisa da Twilio", async () => {
    const { mundo, eleven, portas } = cenario();
    // um recurso de fora da linha, na mesma conta: fica
    eleven.estado.agentes.set("agent_de_fora", { name: "outro", config: {} });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const antes = eleven.pedidos.length;
    const e = ok(await desativarLinhaLogica(CTX, portas));
    expect(e).toMatchObject({ situacao: "pronta", avisoTwilio: true });
    expect(mundo.linha).toBeNull();
    const ordem = eleven.pedidos
      .slice(antes)
      .filter((p) => p.metodo === "DELETE")
      .map((p) => p.url.split("/v1/")[1]!.split("/").slice(0, 2).join("/"));
    expect(ordem).toEqual([
      "convai/phone-numbers",
      "convai/agents",
      "convai/tools",
      "convai/tools",
      "workspace/webhooks",
      "convai/secrets",
    ]);
    expect(ORDEM_APAGAR_LINHA[0]).toBe("numero");
    expect(eleven.estado.agentes.has("agent_de_fora")).toBe(true);
    expect(mundo.agentes.every((a) => a.linhaIdExterno === null)).toBe(true);
  });

  it("recusa com ligação em andamento (o teto fixo de 32 min) e libera depois", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    mundo.ligacoes.push({
      id: "eeeeeeee-0000-4000-8000-000000000099",
      canal: "telefone",
      linhaId: mundo.linha!.id,
      direcao: "entrada",
      idExterno: "conv_1",
      conversaId: "c",
      agenteId: null,
      numeroExterno: null,
      status: "em_andamento",
      passouEquipe: false,
      textoDepois: null,
      iniciadaEm: new Date(mundo.agoraMs).toISOString(),
      encerradaEm: null,
      atualizadoEm: new Date(mundo.agoraMs).toISOString(),
      resumo: null,
      idChamada: null,
      textoConexaoId: null,
      textoNumero: null,
      motivoFim: null,
      marcoFimEm: null,
    });
    expect(falha(await desativarLinhaLogica(CTX, portas)).erro).toBe("em_andamento");
    expect(mundo.linha!.situacao).toBe("ativa");
    // AA2: passado o teto, ela é presa: as presas da linha a fecham (a ElevenLabs não a acha mais,
    // passada a sessão) e a linha desativa
    avancar(mundo, 36 * 60_000);
    expect(ok(await desativarLinhaLogica(CTX, portas)).situacao).toBe("pronta");
    expect(mundo.ligacoes[0]).toMatchObject({
      status: "nao_completada",
      motivoFim: "nao_encontrada",
    });
  });

  it("401 vira eleven_manual, com o texto do que apagar; o Já apaguei confirma e a linha sai", async () => {
    const { mundo, eleven, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, ZADARMA, portas));
    eleven.falhar("DELETE", "/v1/", { status: 401 }, { vezes: 99 });
    const e = ok(await desativarLinhaLogica(CTX, portas));
    expect(e.situacao).toBe("com_pendencias");
    expect(e.pendencias).toEqual(["eleven_manual"]);
    expect(e.textoManual).toContain(`Nina (telefone) ${mundo.linha!.id.slice(0, 8)}`);
    expect(ok(await jaApagueiLinhaLogica(CTX, portas)).situacao).toBe("pronta");
    expect(mundo.linha).toBeNull();
  });

  it("só admin", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    mundo.admin = null;
    expect(falha(await desativarLinhaLogica(CTX, portas)).erro).toBe("sem_acesso");
  });
});

describe("quem atende na ativação (U5, W3)", () => {
  it("Atender no meio da ativação: o fim aponta para o agente do banco", async () => {
    const { mundo, eleven, portas } = cenario();
    const a = adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const b = adicionarAgente(mundo, { nome: "Bia" });
    // logo antes da importação, alguém escolhe a Bia
    eleven.falhar("POST", "/v1/convai/phone-numbers", () => {
      void mundo.banco.atender(b.id, mundo.linha!.parametros.atualizadaEm);
      return null;
    });
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, portas)).situacao).toBe("ativa");
    expect(mundo.agentes.find((x) => x.atende)!.id).toBe(b.id);
    const gemeoB = mundo.agentes.find((x) => x.id === b.id)!.linhaIdExterno!;
    expect(eleven.estado.numeros.get(mundo.linha!.idExterno!)!.agent_id).toBe(gemeoB);
    expect(mundo.linha!.parametros.eleven.agenteId).toBe(gemeoB);
    expect(mundo.linha!.parametros.atendePendente).toBe(false);
    expect(a.id).not.toBe(b.id);
  });

  it("P2-6: a coluna do gêmeo de quem atende ocupada no meio: a ativação não vai a ativa, e o gêmeo criado fica em `criados`, para a limpeza", async () => {
    const { mundo, eleven, portas } = cenario();
    const ana = adicionarAgente(mundo, { atende: true, nome: "Ana" });
    mundo.ganchos["gravarGemeo"] = () => {
      mundo.agentes.find((x) => x.id === ana.id)!.linhaIdExterno = "agent_alheio";
    };
    const e = ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    // AI2: o gêmeo vem da reconciliação do fim, que não confirma: com_pendencias com "atende"
    expect(e.situacao).toBe("com_pendencias");
    expect(mundo.linha!.parametros.pendencias).toEqual(["atende"]);
    expect(mundo.agentes.find((x) => x.id === ana.id)!.linhaIdExterno).toBe("agent_alheio");
    // o gêmeo que esta ativação criou está registrado na linha (a limpeza o alcança), e o número
    // não aponta para o gêmeo alheio
    const criados = eleven.pedidosDe("POST", "/agents/create");
    expect(criados).toHaveLength(1);
    const [gemeo] = [...eleven.estado.agentes.keys()];
    expect(mundo.linha!.parametros.criados).toContainEqual({ tipo: "agente", id: gemeo });
    expect(eleven.estado.numeros.get(mundo.linha!.idExterno!)!.agent_id).not.toBe("agent_alheio");
    expect(mundo.linha!.parametros.criando).toBeUndefined();
  });

  it("o PATCH do número sem resposta: com_pendencias com atende, a vez fica até vencer, e o Tentar de novo retoma", async () => {
    const { mundo, eleven, portas } = cenario();
    eleven.falhar("PATCH", "/v1/convai/phone-numbers/", "rede");
    const e = ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    expect(e.situacao).toBe("com_pendencias");
    expect(e.pendencias).toEqual(["atende"]);
    expect(mundo.linha!.parametros.reconciliando).not.toBeNull();
    // a vez não é limpa na falha: até vencer, ainda é dela
    const cedo = ok(await tentarDeNovoLinhaLogica(CTX, portas));
    expect(cedo.situacao).toBe("com_pendencias");
    avancar(mundo, PRAZO_PATCH_MS);
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas)).situacao).toBe("com_pendencias");
    avancar(mundo, VEZ_MS);
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas)).situacao).toBe("ativa");
    expect(mundo.linha!.parametros.atendePendente).toBe(false);
  });
});

describe("estado, ajustes, conferir e o resto", () => {
  it("sem linha: pronta ou indisponível pelos requisitos; com a edge velha, o número da linha", async () => {
    const { mundo, portas } = cenario();
    expect(ok(await estadoLinhaLogica(CTX, portas)).situacao).toBe("pronta");
    mundo.voz = null;
    expect(ok(await estadoLinhaLogica(CTX, portas))).toMatchObject({
      situacao: "indisponivel",
      requisitos: { chaveVoz: true, vozEscolhida: false },
    });
    mundo.voz = "voz-1";
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    mundo.edgePronta = false;
    expect(await estadoLinhaLogica(CTX, portas)).toMatchObject({
      motivo: "funcoes_velhas",
      numero: "+55 48 3333-4444",
    });
    expect(await estadoLinhaLogica(CTX, null)).toMatchObject({ motivo: "sem_adaptador" });
  });

  it("ajustes: faixas conferidas; o nome novo sincroniza os gêmeos", async () => {
    const { mundo, eleven, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const linhaId = mundo.linha!.id;
    const base = {
      nomeEmpresa: "Loja Nova",
      saidaLigada: false,
      tetoDiario: 20,
      tentativasPorContato: 2,
      horario: { semana: { inicio: 9, fim: 18 }, sabado: null },
    };
    const salvar = (campos: Partial<typeof base>) =>
      salvarAjustesLinhaLogica(CTX, { linhaId, campos }, portas);
    expect(falha(await salvar({ ...base, tetoDiario: 0 })).erro).toBe("campos_invalidos");
    expect(
      falha(await salvar({ ...base, horario: { semana: { inicio: 7, fim: 18 }, sabado: null } }))
        .erro,
    ).toBe("campos_invalidos");
    const antes = eleven.pedidosDe("PATCH", "/v1/convai/agents/").length;
    const e = ok(await salvar(base));
    expect(e.linha).toMatchObject({
      nomeEmpresa: "Loja Nova",
      saidaLigada: false,
      tentativasPorContato: 2,
    });
    expect(eleven.pedidosDe("PATCH", "/v1/convai/agents/").length).toBe(antes + 1);
    expect(mundo.linha!.horario.sabado).toBeNull();
  });

  it("P3-1: com as funções velhas, a situação da linha e o desativar de emergência só para o admin", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    mundo.edgePronta = false;
    expect(await estadoLinhaLogica(CTX, portas)).toMatchObject({
      motivo: "funcoes_velhas",
      numero: "+55 48 3333-4444",
      situacao: "ativa",
      podeDesativar: true,
    });
    mundo.admin = null;
    expect(await estadoLinhaLogica(CTX, portas)).toMatchObject({ podeDesativar: false });
    // P2-11: com a importação incerta, nem o admin (a desativação recusaria)
    mundo.admin = mundo.ativo;
    const sem = mundo.linha!.parametros;
    mundo.linha!.parametros = {
      ...sem,
      importando: { numero: "+554833334444", em: new Date(mundo.agoraMs).toISOString() },
    };
    expect(await estadoLinhaLogica(CTX, portas)).toMatchObject({ podeDesativar: false });
    mundo.linha!.parametros = sem;
    // a saída de emergência não confere a edge
    expect(ok(await desativarLinhaLogica(CTX, portas)).situacao).not.toBe("ativa");
  });

  it("P3-6: o escolhido e o confirmado no cartão; o Conferir devolve o estado depois de reconciliar", async () => {
    const { mundo, portas } = cenario();
    const ana = adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const bia = adicionarAgente(mundo, { nome: "Bia" });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    expect(await mundo.banco.atender(bia.id, mundo.linha!.parametros.atualizadaEm)).toBe("ok");
    const antes = ok(await estadoLinhaLogica(CTX, portas)).linha!;
    expect(antes).toMatchObject({
      atende: { agenteId: ana.id },
      escolhido: { agenteId: bia.id },
      atendePendente: true,
    });
    const r = await conferirLinhaLogica(CTX, portas);
    if (!r.ok || !("itens" in r)) throw new Error(JSON.stringify(r));
    expect(r.estado?.linha).toMatchObject({
      atende: { agenteId: bia.id },
      escolhido: { agenteId: bia.id },
      atendePendente: false,
    });
  });

  it("P3-11: com a linha ativa, a leitura que falha dá erro_ao_ler, nunca a indisponibilidade confirmada", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const casos: [string, () => Promise<unknown>][] = [
      ["lerLinha", () => estadoLinhaLogica(CTX, portas)],
      ["membroAtivo", () => estadoLinhaLogica(CTX, portas)],
      ["contarSaidasHoje", () => estadoLinhaLogica(CTX, portas)],
      ["listarGemeos", () => agentesNosCanaisLogica(CTX, portas)],
      ["listarAgentes", () => agentesNosCanaisLogica(CTX, portas)],
      ["listarOposicoes", () => listarOposicoesLogica(CTX, portas)],
      ["membroAdmin", () => listarOposicoesLogica(CTX, portas)],
    ];
    for (const [passo, chamar] of casos) {
      mundo.falhas.add(passo);
      const r = await chamar();
      expect(r, passo).toEqual(expect.objectContaining({ ok: false, erro: "erro_ao_ler" }));
      expect(r, passo).not.toHaveProperty("disponivel");
      mundo.falhas.delete(passo);
    }
    // de volta, a mesma linha (nada foi gravado pela falha)
    expect(ok(await estadoLinhaLogica(CTX, portas)).situacao).toBe("ativa");
  });

  it("P3-4: o Salvar de uma sessão não desfaz o desligar das saídas da outra", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const linhaId = mundo.linha!.id;
    expect(mundo.linha!.saidaLigada).toBe(true);
    // B desliga as saídas; A, que abriu antes, muda só o nome
    ok(await salvarAjustesLinhaLogica(CTX, { linhaId, campos: { saidaLigada: false } }, portas));
    const e = ok(
      await salvarAjustesLinhaLogica(CTX, { linhaId, campos: { nomeEmpresa: "Loja A" } }, portas),
    );
    expect(e.linha).toMatchObject({ nomeEmpresa: "Loja A", saidaLigada: false });
    // no mesmo campo, vale o último Salvar
    ok(await salvarAjustesLinhaLogica(CTX, { linhaId, campos: { tetoDiario: 10 } }, portas));
    ok(await salvarAjustesLinhaLogica(CTX, { linhaId, campos: { tetoDiario: 30 } }, portas));
    expect(mundo.linha!.tetoDiario).toBe(30);
  });

  it("P3-4: a linha trocada entre abrir e salvar dá linha_mudou, sem gravar nada", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const antes = structuredClone(mundo.linha!);
    const r = await salvarAjustesLinhaLogica(
      CTX,
      { linhaId: "ffffffff-0000-4000-8000-000000000001", campos: { saidaLigada: true } },
      portas,
    );
    expect(falha(r)).toMatchObject({ erro: "linha_mudou" });
    expect(mundo.linha).toEqual(antes);
  });

  it("P2-11: o número que não dá para ler, o que sumiu e o que é outro; o atende só com o número lido", async () => {
    const { mundo, eleven, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const itens = async () => {
      const r = await conferirLinhaLogica(CTX, portas);
      if (!r.ok) throw new Error("esperava ok");
      return Object.fromEntries(r.itens.map((i) => [i.id, i]));
    };
    eleven.falhar("GET", "/v1/convai/phone-numbers/", { status: 503, corpo: { detail: "x_raro" } });
    const fora = await itens();
    expect(fora["numero"]).toMatchObject({ estado: "nao_verificado" });
    expect(fora["numero"]!.texto).not.toContain("x_raro");
    expect(fora["atende"]).toMatchObject({ estado: "nao_verificado" });
    // o número é outro (o mesmo id, outro telefone)
    eleven.estado.numeros.get(mundo.linha!.idExterno!)!.phone_number = "+554899990000";
    expect((await itens())["numero"]).toMatchObject({ estado: "atencao" });
    // o número sumiu
    eleven.estado.numeros.delete(mundo.linha!.idExterno!);
    const sumiu = await itens();
    expect(sumiu["numero"]).toMatchObject({ estado: "erro" });
    expect(sumiu["atende"]!.estado).not.toBe("ok");
    // o que a ElevenLabs não deixa ler daqui não passa por conferido
    expect(sumiu["webhook"]!.estado).not.toBe("ok");
  });

  it("P2-11: o número comparado com o agente do banco, não com o espelho; os gêmeos de todos lidos", async () => {
    const { mundo, eleven, portas } = cenario();
    const ana = adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const bia = adicionarAgente(mundo, { nome: "Bia" });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const gemeoBia = mundo.agentes.find((a) => a.id === bia.id)!.linhaIdExterno!;
    expect(gemeoBia).toBeTruthy();
    // o banco manda a Bia, sem a pendência ligada (o espelho e o número ainda na Ana)
    mundo.agentes.find((a) => a.id === ana.id)!.atende = false;
    mundo.agentes.find((a) => a.id === bia.id)!.atende = true;
    const r = await conferirLinhaLogica(CTX, portas);
    if (!r.ok) throw new Error("esperava ok");
    expect(r.itens.find((i) => i.id === "numero")!.estado).toBe("atencao");
    expect(eleven.estado.numeros.get(mundo.linha!.idExterno!)!.agent_id).toBe(gemeoBia);
    // o gêmeo de quem não atende sumiu na ElevenLabs: atenção, não ok
    const gemeoAna = mundo.agentes.find((a) => a.id === ana.id)!.linhaIdExterno!;
    eleven.estado.agentes.delete(gemeoAna);
    const g = await conferirLinhaLogica(CTX, portas);
    if (!g.ok) throw new Error("esperava ok");
    expect(g.itens.find((i) => i.id === "gemeos")).toMatchObject({ estado: "atencao" });
  });

  it("P2-12: a releitura que falha depois da reconciliação é incerta, sem a foto velha", async () => {
    const { mundo, eleven, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    eleven.estado.numeros.get(mundo.linha!.idExterno!)!.agent_id = "agent_outro";
    const ler = mundo.banco.lerLinhaPorId.bind(mundo.banco);
    const gravar = mundo.banco.gravarLinha.bind(mundo.banco);
    let quebrar = false;
    mundo.banco.lerLinhaPorId = async (id) => {
      if (quebrar) throw new Error("banco_fora");
      return ler(id);
    };
    // a reconciliação termina ao soltar a vez: daí em diante, o banco não lê
    mundo.banco.gravarLinha = async (id, g, se) => {
      const r = await gravar(id, g, se);
      if (r && g.reconciliando === null && !g.atendePendente) quebrar = true;
      return r;
    };
    const r = await conferirLinhaLogica(CTX, portas);
    if (!r.ok) throw new Error("esperava ok");
    expect(r.itens.find((i) => i.id === "atende")).toMatchObject({ estado: "nao_verificado" });
    expect(r.estado).toBeUndefined();
  });

  it("conferir: os itens, e a reconciliação quando o número aponta para outro", async () => {
    const { mundo, eleven, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    eleven.estado.numeros.get(mundo.linha!.idExterno!)!.agent_id = "agent_outro";
    const r = await conferirLinhaLogica(CTX, portas);
    if (!r.ok) throw new Error("esperava ok");
    expect(r.itens.map((i) => i.id)).toEqual([
      "funcoes",
      "numero",
      "atende",
      "entrada_sip",
      "gemeos",
      "ferramentas",
      "webhook",
      "hoje",
      "ultima",
      "chave",
    ]);
    expect(r.itens.find((i) => i.id === "numero")!.estado).toBe("atencao");
    expect(r.itens.find((i) => i.id === "atende")!.estado).toBe("ok");
    expect(eleven.estado.numeros.get(mundo.linha!.idExterno!)!.agent_id).toBe(
      mundo.linha!.parametros.eleven.agenteId,
    );
    expect(r.itens.filter((i) => i.estado === "erro")).toEqual([]);
  });

  it("agentes nos canais e as oposições", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const r = await agentesNosCanaisLogica(CTX, portas);
    if (!r.ok) throw new Error("esperava ok");
    expect(r.agentes[0]).toMatchObject({ whatsapp: null, telefone: "em_dia" });
    mundo.oposicoes.set(NUMERO, {
      numero: NUMERO,
      situacao: "ativa",
      desde: "2026-12-01T10:00:00.000Z",
      origem: "voz",
      ligacaoId: null,
      liberadoEm: null,
    });
    const lista = await listarOposicoesLogica(CTX, portas);
    expect(lista).toMatchObject({
      ok: true,
      oposicoes: [{ numero: NUMERO, formatado: "+55 48 3333-4444" }],
    });
    expect(await liberarNumeroLogica(CTX, NUMERO, portas)).toEqual({
      ok: true,
      resultado: "liberada",
    });
    expect(await liberarNumeroLogica(CTX, NUMERO, portas)).toEqual({
      ok: true,
      resultado: "sem_oposicao",
    });
    mundo.admin = null;
    expect(await liberarNumeroLogica(CTX, NUMERO, portas)).toMatchObject({ erro: "sem_acesso" });
  });

  it("P3-34: o canal do telefone diz se o gêmeo existe, sem expor o id: a criação que falhou (sem id) não, a atualização que falhou (com id) sim", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const quem = mundo.agentes.find((a) => a.atende)!;
    const outro = adicionarAgente(mundo, { nome: "Bia" });
    // a criação do gêmeo da Bia falhou: o erro na coluna, sem o id
    outro.linhaErroSincronia = "A ElevenLabs recusou.";
    // a atualização do gêmeo de quem atende falhou: o erro na coluna, com o id
    quem.linhaErroSincronia = "A ElevenLabs não respondeu.";
    const r = await agentesNosCanaisLogica(CTX, portas);
    if (!r.ok) throw new Error("esperava ok");
    const de = (id: string) => r.agentes.find((a) => a.agenteId === id)!;
    expect(de(quem.id)).toMatchObject({ telefone: "erro", gemeoExiste: true });
    expect(de(outro.id)).toMatchObject({ telefone: "erro", gemeoExiste: false });
    // o id remoto não sai na resposta
    expect(JSON.stringify(r)).not.toContain(quem.linhaIdExterno!);
    // sem o erro, o gêmeo em dia também existe; e sem a linha ativa, nenhum canal do telefone
    quem.linhaErroSincronia = null;
    const r2 = await agentesNosCanaisLogica(CTX, portas);
    if (!r2.ok) throw new Error("esperava ok");
    expect(r2.agentes.find((a) => a.agenteId === quem.id)).toMatchObject({
      telefone: "em_dia",
      gemeoExiste: true,
    });
    mundo.linha!.situacao = "com_pendencias";
    const r3 = await agentesNosCanaisLogica(CTX, portas);
    if (!r3.ok) throw new Error("esperava ok");
    expect(r3.agentes.every((a) => a.telefone === null && a.gemeoExiste === false)).toBe(true);
  });

  it("sem adaptador: tudo indisponível, sem ler nada", async () => {
    for (const r of [
      await estadoLinhaLogica(CTX, null),
      await ativarLinhaLogica(CTX, TWILIO, null),
      await desativarLinhaLogica(CTX, null),
      await tentarDeNovoLinhaLogica(CTX, null),
      await desistirAtivacaoLinhaLogica(CTX, null),
      await jaApagueiLinhaLogica(CTX, null),
      await conferirLinhaLogica(CTX, null),
      await listarOposicoesLogica(CTX, null),
      await liberarNumeroLogica(CTX, NUMERO, null),
      await agentesNosCanaisLogica(CTX, null),
    ]) {
      expect(r).toMatchObject({ ok: false, disponivel: false, motivo: "sem_adaptador" });
    }
  });
});

// ---------- P2-1: a importação com o POST no ar, a retomada e a desistência ----------

describe("P2-1: a resposta tardia do POST, a retomada e a desistência", () => {
  /** As portas com o POST da importação aceito na ElevenLabs e a resposta presa até `soltar`. */
  function comPostPreso() {
    const c = cenario();
    adicionarAgente(c.mundo, { atende: true, nome: "Ana" });
    let soltar: () => void = () => {};
    let chegou: () => void = () => {};
    const noAr = new Promise<void>((r) => (chegou = r));
    const preso = new Promise<void>((r) => (soltar = r));
    const fetch: typeof c.eleven.fetch = async (url, init) => {
      const resposta = await c.eleven.fetch(url, init);
      if (init?.method === "POST" && String(url).endsWith("/v1/convai/phone-numbers")) {
        chegou();
        await preso;
      }
      return resposta;
    };
    const portas = { ...c.portas, http: { ...c.portas.http, fetch } };
    const numeros = () => [...c.eleven.estado.numeros.keys()];
    return { ...c, portas, noAr, soltar: () => soltar(), numeros };
  }

  it("enquanto a ativação está viva, o Tentar de novo não adota nem limpa", async () => {
    const { mundo, portas, noAr, soltar } = comPostPreso();
    const ativando = ativarLinhaLogica(CTX, TWILIO, portas);
    await noAr;
    expect(mundo.linha!.parametros.importando).not.toBeNull();
    const r = ok(await tentarDeNovoLinhaLogica(CTX, portas));
    expect(r.situacao).toBe("ativando");
    expect(mundo.linha!.parametros.importando).not.toBeNull();
    soltar();
    expect(ok(await ativando).situacao).toBe("ativa");
  });

  it("a retomada adota e depois chega a resposta tardia: sucesso idempotente, nada apagado", async () => {
    const { mundo, eleven, portas, noAr, soltar, numeros } = comPostPreso();
    const ativando = ativarLinhaLogica(CTX, TWILIO, portas);
    await noAr;
    const [numero] = numeros();
    mundo.agoraMs += 3 * 60 * 1000;
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas)).situacao).toBe("ativa");
    soltar();
    expect(ok(await ativando).situacao).toBe("ativa");
    expect(mundo.linha).toMatchObject({ situacao: "ativa", idExterno: numero });
    expect(numeros()).toEqual([numero]);
    const gemeo = mundo.agentes[0]!.linhaIdExterno!;
    expect(eleven.estado.agentes.has(gemeo)).toBe(true);
    expect(eleven.estado.numeros.get(numero!)?.agent_id).toBe(gemeo);
  });

  it("a resposta chega no meio da retomada: a retomada vê o mesmo id e não desfaz nada", async () => {
    const { mundo, portas, noAr, soltar, numeros } = comPostPreso();
    const ativando = ativarLinhaLogica(CTX, TWILIO, portas);
    await noAr;
    const [numero] = numeros();
    mundo.agoraMs += 3 * 60 * 1000;
    // a retomada leu o importando; antes de gravar a adoção, a ativação original termina
    mundo.ganchos["gravarLinha"] = async () => {
      soltar();
      await ativando;
    };
    const r = await tentarDeNovoLinhaLogica(CTX, portas);
    expect(r.ok).toBe(true);
    expect(mundo.linha).toMatchObject({ situacao: "ativa", idExterno: numero });
    expect(numeros()).toEqual([numero]);
  });

  it("a desistência leva a desativando antes de limpar; a resposta tardia não ressuscita a linha", async () => {
    const { mundo, portas, noAr, soltar, numeros } = comPostPreso();
    const ativando = ativarLinhaLogica(CTX, TWILIO, portas);
    await noAr;
    mundo.agoraMs += DESISTIR_IMPORTACAO_MS + 60 * 1000;
    const situacoes: string[] = [];
    mundo.ganchos["apagarLinha"] = () => {
      situacoes.push(mundo.linha?.situacao ?? "sem_linha");
    };
    await desistirAtivacaoLinhaLogica(CTX, portas);
    // uma retomada concorrente não acha mais o importando
    await tentarDeNovoLinhaLogica(CTX, portas);
    soltar();
    await ativando;
    expect(mundo.linha?.situacao ?? "sem_linha").not.toBe("ativa");
    // AH2: a resposta tardia chegou depois do limite absoluto da ativação: ela não grava nem
    // compensa, e o número fica órfão na conta (seção 9.1.1, passo 8: a próxima ativação recebe
    // numero_ja_na_conta, com o rótulo, para o admin apagar à mão)
    expect(numeros()).toHaveLength(1);
  });
});

describe("P2-12: as releituras depois das ações e a edge velha", () => {
  it("a releitura que falha depois de salvar ou desativar é resultado incerto, nunca a foto de antes", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const linhaId = mundo.linha!.id;
    mundo.ganchos["gravarAjustes"] = () => {
      mundo.falhas.add("lerLinhaPorId");
    };
    const salvo = await salvarAjustesLinhaLogica(
      CTX,
      { linhaId, campos: { tetoDiario: 12 } },
      portas,
    );
    expect(falha(salvo)).toMatchObject({ erro: "resultado_incerto" });
    expect(mundo.linha!.tetoDiario).toBe(12);
    mundo.falhas.delete("lerLinhaPorId");
    mundo.ganchos["desativarLinha"] = () => {
      mundo.falhas.add("lerLinhaPorId");
    };
    expect(falha(await desativarLinhaLogica(CTX, portas))).toMatchObject({
      erro: "resultado_incerto",
    });
    expect(mundo.linha!.situacao).toBe("desativando");
  });

  it("com a edge velha: o Tentar de novo retoma a desmontagem, mas não a ativação (nem a importação incerta)", async () => {
    // a importação incerta é retomada da ativação: pede as funções novas
    const a = cenario();
    a.eleven.falhar("POST", "/v1/convai/phone-numbers", { status: 502 });
    expect(ok(await ativarLinhaLogica(CTX, TWILIO, a.portas)).pendencias).toEqual([
      "importacao_incerta",
    ]);
    a.mundo.edgePronta = false;
    expect(await tentarDeNovoLinhaLogica(CTX, a.portas)).toMatchObject({
      motivo: "funcoes_velhas",
    });
    expect(a.mundo.linha!.parametros.importando).not.toBeNull();
    // a desmontagem parada no meio termina mesmo com a edge velha
    const b = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, b.portas));
    b.eleven.falhar("DELETE", "/v1/convai/agents/", { status: 503 });
    await desativarLinhaLogica(CTX, b.portas);
    expect(b.mundo.linha!.situacao).not.toBe("ativa");
    b.mundo.edgePronta = false;
    const f = ok(await tentarDeNovoLinhaLogica(CTX, b.portas));
    expect(f.situacao).toBe("pronta");
    expect(b.mundo.linha).toBeNull();
    // a linha ativa (reconciliar quem atende) também pede as funções novas
    const c = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, c.portas));
    c.mundo.edgePronta = false;
    expect(await tentarDeNovoLinhaLogica(CTX, c.portas)).toMatchObject({
      motivo: "funcoes_velhas",
    });
  });
});

describe("P2-3: a vez da desmontagem e a trava da ativação", () => {
  /** A linha ativa com três Receptivos, cada um com gêmeo. */
  async function comTresGemeos() {
    const c = cenario();
    adicionarAgente(c.mundo, { atende: true, nome: "Ana" });
    adicionarAgente(c.mundo, { nome: "Bia" });
    adicionarAgente(c.mundo, { nome: "Caio" });
    ok(await ativarLinhaLogica(CTX, TWILIO, c.portas));
    expect(c.eleven.contagem().agentes).toBe(3);
    return c;
  }

  it("a vez vence no meio da limpeza de vários gêmeos: o resto não é pedido, e o Tentar de novo termina", async () => {
    const { mundo, eleven, portas } = await comTresGemeos();
    const antes = eleven.pedidos.length;
    let uma = true;
    eleven.falhar("DELETE", "/v1/convai/agents/", () => {
      if (uma) avancar(mundo, VEZ_MS);
      uma = false;
      return null;
    });
    const r = await desativarLinhaLogica(CTX, portas);
    expect(r.ok).toBe(true);
    const deletes = () =>
      eleven.pedidos
        .slice(antes)
        .filter((p) => p.metodo === "DELETE" && p.url.includes("/agents/"));
    // o número e o primeiro gêmeo saíram; nada mais foi pedido depois que a vez venceu
    expect(deletes()).toHaveLength(1);
    expect(eleven.contagem().agentes).toBe(2);
    expect(eleven.contagem().ferramentas).toBe(2);
    expect(mundo.linha!.situacao).toBe("desativando");
    // o gêmeo que saiu deixou o agente; os outros ainda apontam para os deles
    expect(mundo.agentes.filter((a) => a.linhaIdExterno !== null)).toHaveLength(2);
    const f = ok(await tentarDeNovoLinhaLogica(CTX, portas));
    expect(f.situacao).toBe("pronta");
    expect(mundo.linha).toBeNull();
    expect(eleven.contagem()).toMatchObject({ agentes: 0, ferramentas: 0, webhooks: 0 });
  });

  it("duas desmontagens com prazos sobrepostos: a primeira para quando a segunda toma a vez e não grava por cima", async () => {
    const { mundo, eleven, portas } = await comTresGemeos();
    let segunda: ResultadoLinha | null = null;
    let depoisDaSegunda = 0;
    let uma = true;
    eleven.falhar("DELETE", "/v1/convai/agents/", () => {
      if (!uma) return null;
      uma = false;
      // a vez da primeira vence, e uma segunda desmontagem roda inteira antes do próximo pedido
      avancar(mundo, VEZ_MS);
      mundo.ganchos["lerLinhaPorId"] = async () => {
        segunda = await tentarDeNovoLinhaLogica(CTX, portas);
        depoisDaSegunda = eleven.pedidos.length;
      };
      return null;
    });
    const primeira = await desativarLinhaLogica(CTX, portas);
    expect(primeira.ok).toBe(true);
    expect(segunda).toMatchObject({ ok: true, estado: { situacao: "pronta" } });
    // a primeira não pediu mais nada depois da segunda, e a linha que a segunda apagou não voltou
    expect(eleven.pedidos.length).toBe(depoisDaSegunda);
    expect(mundo.linha).toBeNull();
    expect(eleven.contagem()).toMatchObject({ agentes: 0, ferramentas: 0, numeros: 0 });
    expect(mundo.agentes.every((a) => a.linhaIdExterno === null)).toBe(true);
  });

  it("AH2 e AI2: o preparo lento do gêmeo passa do prazo: a última guarda, com o relógio de depois, não deixa o POST sair, e a linha fica em ativando", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    // a leitura do contexto para o gêmeo (depois da intenção gravada) leva 100 s
    mundo.ganchos["contexto"] = () => avancar(mundo, 100_000);
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    expect(eleven.pedidosDe("POST", "/agents/create")).toHaveLength(0);
    // nao_enviado: a intenção saiu sem busca; a linha segue o abandono
    expect(mundo.linha!.situacao).toBe("ativando");
    expect(mundo.linha!.parametros.criando).toBeUndefined();
    // sem busca pela marca (a lista dos agentes)
    expect(eleven.pedidosDe("GET", "/v1/convai/agents?page_size=100")).toHaveLength(0);
  });

  it("a ativação tomada como abandonada durante as leituras: nenhum POST começa, e nada fica na conta", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    let outra: ResultadoLinha | null = null;
    mundo.ganchos["contexto"] = async () => {
      avancar(mundo, 3 * 60 * 1000);
      outra = await tentarDeNovoLinhaLogica(CTX, portas);
    };
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(r.ok).toBe(false);
    expect(outra).toMatchObject({ ok: true, estado: { situacao: "pronta" } });
    expect(eleven.pedidosDe("POST", "/agents/create")).toHaveLength(0);
    expect(mundo.linha).toBeNull();
    expect(eleven.contagem()).toMatchObject({
      segredos: 0,
      webhooks: 0,
      ferramentas: 0,
      agentes: 0,
      numeros: 0,
    });
  });
});

describe("P2-15: o abandono e a retomada decididos sob a mesma trava", () => {
  /** A ativação "renova" o progresso: a mesma gravação vazia da aindaMinha, com carimbo novo. */
  function renovar(m: Mundo) {
    m.linha!.parametros = {
      ...m.linha!.parametros,
      atualizadaEm: new Date(m.agoraMs).toISOString(),
    };
  }

  it("Desativar × renovação: a ativação renova entre a leitura e a RPC; linha_mudou, relida viva, nada sai", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    let outra: ResultadoLinha | null = null;
    let carimbo: string | null | undefined;
    mundo.ganchos["contexto"] = async () => {
      avancar(mundo, 3 * 60 * 1000);
      const espia = vi.spyOn(portas.banco, "desativarLinha");
      // a renovação chega depois da leitura do Desativar e antes da trava da RPC
      mundo.ganchos["desativarLinha"] = () => renovar(mundo);
      outra = await desativarLinhaLogica(CTX, portas);
      carimbo = espia.mock.calls[0]?.[1];
      espia.mockRestore();
    };
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    // o Desativar mandou o carimbo que leu, a RPC recusou, e a releitura viu a ativação viva
    expect(typeof carimbo).toBe("string");
    expect(outra).toMatchObject({ ok: true });
    expect(eleven.pedidosDe("DELETE", "/")).toHaveLength(0);
    // AH2: a ativação passou do prazo dela: não termina, e a linha fica em ativando (o abandono)
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    expect(mundo.linha!.situacao).toBe("ativando");
  });

  it("Desativar primeiro: a RPC leva a desativando, e a renovação da ativação perde pela situação", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    let outra: ResultadoLinha | null = null;
    mundo.ganchos["contexto"] = async () => {
      avancar(mundo, 3 * 60 * 1000);
      outra = await desativarLinhaLogica(CTX, portas);
    };
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(outra).toMatchObject({ ok: true, estado: { situacao: "pronta" } });
    expect(r.ok).toBe(false);
    expect(eleven.pedidosDe("POST", "/agents/create")).toHaveLength(0);
    expect(mundo.linha).toBeNull();
    expect(eleven.contagem()).toMatchObject({ agentes: 0, ferramentas: 0, numeros: 0 });
  });

  it("Tentar de novo × renovação: a tomada da vez relê a linha viva e não desmonta", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    let outra: ResultadoLinha | null = null;
    mundo.ganchos["contexto"] = async () => {
      avancar(mundo, 3 * 60 * 1000);
      // a renovação chega entre a leitura do Tentar de novo e a gravação da vez dele
      mundo.ganchos["gravarLinha"] = () => renovar(mundo);
      outra = await tentarDeNovoLinhaLogica(CTX, portas);
    };
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(outra).toMatchObject({ ok: true });
    expect(eleven.pedidosDe("DELETE", "/")).toHaveLength(0);
    // AH2: a ativação passou do prazo dela: não termina, e a linha fica em ativando (o abandono)
    expect(r).toMatchObject({ ok: false, erro: "tempo_esgotado" });
    expect(mundo.linha!.situacao).toBe("ativando");
  });

  it("Tentar de novo primeiro: a vez da desmontagem leva a ativação abandonada a desativando na mesma gravação", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    const situacoes: string[] = [];
    eleven.falhar(
      "DELETE",
      "/",
      () => {
        situacoes.push(mundo.linha!.situacao);
        return null;
      },
      { vezes: 50 },
    );
    let outra: ResultadoLinha | null = null;
    mundo.ganchos["contexto"] = async () => {
      avancar(mundo, 3 * 60 * 1000);
      outra = await tentarDeNovoLinhaLogica(CTX, portas);
    };
    const r = await ativarLinhaLogica(CTX, TWILIO, portas);
    expect(situacoes.length).toBeGreaterThan(0);
    expect(new Set(situacoes)).toEqual(new Set(["desativando"]));
    expect(outra).toMatchObject({ ok: true, estado: { situacao: "pronta" } });
    expect(r.ok).toBe(false);
    expect(mundo.linha).toBeNull();
  });

  it("a RPC dublada: o carimbo diferente sob a trava devolve linha_mudou sem mudar nada; nulo não confere", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const antes = structuredClone(mundo.linha);
    expect(await portas.banco.desativarLinha(mundo.linha!.id, "2000-01-01T00:00:00.000Z")).toBe(
      "linha_mudou",
    );
    expect(mundo.linha).toEqual(antes);
    expect(await portas.banco.desativarLinha(mundo.linha!.id, null)).toBe("desativando");
  });
});

describe("AA2: a ligação presa é fechada antes de apagar a linha", () => {
  /** A linha ativa com uma ligação de entrada em andamento há `minutos`, sem webhook nem WhatsApp. */
  async function comPresa(minutos: number, o: { saida?: boolean } = {}) {
    const c = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, c.portas));
    const inicio = c.mundo.agoraMs;
    avancar(c.mundo, minutos * 60_000);
    const id = "eeeeeeee-0000-4000-8000-0000000000a1";
    c.mundo.ligacoes.push({
      id,
      canal: "telefone",
      linhaId: c.mundo.linha!.id,
      direcao: o.saida ? "saida" : "entrada",
      idExterno: o.saida ? `saida-${id}` : "conv_presa",
      conversaId: "c",
      agenteId: null,
      numeroExterno: null,
      status: "em_andamento",
      passouEquipe: false,
      textoDepois: null,
      iniciadaEm: new Date(inicio).toISOString(),
      encerradaEm: null,
      atualizadoEm: new Date(inicio).toISOString(),
      resumo: null,
      idChamada: null,
      textoConexaoId: null,
      textoNumero: null,
      motivoFim: null,
      marcoFimEm: null,
    });
    const espia = vi.spyOn(c.portas.banco, "posConcluir");
    return { ...c, lig: c.mundo.ligacoes.at(-1)!, espia, inicio };
  }

  /** A conversa como a ElevenLabs a guarda depois de uma ligação que durou e terminou. */
  function conversaFeita(eleven: ElevenFalsa, id: string, inicioMs: number) {
    eleven.estado.conversas.set(id, {
      conversation_id: id,
      status: "done",
      metadata: {
        call_duration_secs: 120,
        termination_reason: "end_call",
        start_time_unix_secs: Math.floor(inicioMs / 1000),
      },
      analysis: { transcript_summary: "Pediu o preço." },
      transcript: [{ role: "user", message: "Oi.", time_in_call_secs: 1 }],
    });
  }

  it("sem webhook e sem WhatsApp, entre os 32 min e a manutenção da hora: fecha pela conversa e desativa", async () => {
    const { mundo, eleven, portas, lig, espia, inicio } = await comPresa(33);
    conversaFeita(eleven, "conv_presa", inicio);
    const linhaId = mundo.linha!.id;
    expect(ok(await desativarLinhaLogica(CTX, portas)).situacao).toBe("pronta");
    // fechou com a linha ainda existindo, pelo id (entrada), antes de apagar
    expect(espia.mock.calls[0]![0]).toMatchObject({
      linhaId,
      ligacaoId: null,
      idExterno: "conv_presa",
    });
    expect(lig.status).toBe("concluida");
    const ordem = mundo.chamadas.filter((x) =>
      ["desativarLinha", "ligacoesEmAndamentoDaLinha", "posConcluir", "apagarLinha"].includes(x),
    );
    expect(ordem).toEqual([
      "desativarLinha",
      "ligacoesEmAndamentoDaLinha",
      "posConcluir",
      "desativarLinha",
      "apagarLinha",
    ]);
  });

  it("a saída nunca confirmada fecha pelo uuid e pelo provisório juntos (P1-15), como saida_nao_confirmada, e a linha desativa", async () => {
    const { mundo, portas, lig, espia } = await comPresa(33, { saida: true });
    expect(ok(await desativarLinhaLogica(CTX, portas)).situacao).toBe("pronta");
    expect(espia.mock.calls[0]![0]).toMatchObject({
      ligacaoId: lig.id,
      idExterno: `saida-${lig.id}`,
    });
    expect(lig).toMatchObject({ status: "nao_completada", motivoFim: "saida_nao_confirmada" });
    expect(mundo.linha).toBeNull();
  });

  it("P1-15: a confirmação do id real chega antes da trava; id_divergente, relida e fechada pela conversa do id real", async () => {
    const { mundo, eleven, portas, lig, espia, inicio } = await comPresa(33, { saida: true });
    conversaFeita(eleven, "conv_real", inicio);
    // a confirmação grava o id real entre a leitura das presas e a trava da RPC
    mundo.ganchos["posConcluir"] = () => {
      lig.idExterno = "conv_real";
    };
    expect(ok(await desativarLinhaLogica(CTX, portas)).situacao).toBe("pronta");
    expect(espia.mock.calls.map((c) => [c[0].ligacaoId, c[0].idExterno])).toEqual([
      [lig.id, `saida-${lig.id}`],
      [lig.id, "conv_real"],
    ]);
    await expect(espia.mock.results[0]!.value).resolves.toBe("id_divergente");
    // fechou pela conversa lida com o id real, sem texto depois (AB4)
    expect(lig).toMatchObject({ status: "concluida", idExterno: "conv_real", textoDepois: false });
    expect(eleven.pedidosDe("GET", "/conversations/conv_real")).toHaveLength(1);
    expect(mundo.linha).toBeNull();
  });

  it("P1-15: relida com a ligação ainda viva no id real, a presa fica aberta e a linha para em ligacao_presa", async () => {
    const { mundo, eleven, portas, lig, espia } = await comPresa(33, { saida: true });
    eleven.estado.conversas.set("conv_real", {
      conversation_id: "conv_real",
      status: "processing",
    });
    mundo.ganchos["posConcluir"] = () => {
      lig.idExterno = "conv_real";
    };
    parouNaPresa(await desativarLinhaLogica(CTX, portas), mundo);
    expect(espia).toHaveBeenCalledTimes(1);
    expect(lig).toMatchObject({ status: "em_andamento", idExterno: "conv_real" });
  });

  it("P1-15: a confirmação e o fechamento chegam antes da trava; a relida já fechou e não há o que fechar", async () => {
    const { mundo, portas, lig, espia } = await comPresa(33, { saida: true });
    mundo.ganchos["posConcluir"] = () => {
      Object.assign(lig, { idExterno: "conv_real", status: "concluida" });
    };
    expect(ok(await desativarLinhaLogica(CTX, portas)).situacao).toBe("pronta");
    expect(espia).toHaveBeenCalledTimes(1);
    expect(mundo.linha).toBeNull();
  });

  const TEXTO_PRESA =
    "Uma ligação desta linha ficou aberta e ainda não fechou. Tente de novo em alguns minutos.";

  /** A desativação (ou o Tentar de novo) parou na presa: o texto, a pendência e nada apagado. */
  function parouNaPresa(
    r: ResultadoLinha,
    mundo: { linha: { situacao: string; parametros: { pendencias: readonly string[] } } | null },
  ) {
    expect(falha(r)).toMatchObject({ erro: "com_pendencias", mensagem: TEXTO_PRESA });
    expect(mundo.linha!.situacao).toBe("com_pendencias");
    expect(mundo.linha!.parametros.pendencias).toEqual(["ligacao_presa"]);
  }

  it("sem conseguir fechar (a ElevenLabs fora): com_pendencias com ligacao_presa, nada apagado; o Tentar de novo fecha e desativa", async () => {
    const { mundo, eleven, portas, lig, inicio } = await comPresa(33);
    const recursos = eleven.contagem();
    eleven.falhar("GET", "/v1/convai/conversations/", { status: 503 });
    parouNaPresa(await desativarLinhaLogica(CTX, portas), mundo);
    expect(lig.status).toBe("em_andamento");
    expect(eleven.contagem()).toEqual(recursos);
    expect(eleven.pedidos.filter((x) => x.metodo === "DELETE")).toEqual([]);
    // o Tentar de novo com a presa ainda aberta não limpa direto
    eleven.falhar("GET", "/v1/convai/conversations/", { status: 503 });
    parouNaPresa(await tentarDeNovoLinhaLogica(CTX, portas), mundo);
    expect(eleven.pedidos.filter((x) => x.metodo === "DELETE")).toEqual([]);
    // a ElevenLabs de volta: fecha, desativa e limpa
    conversaFeita(eleven, "conv_presa", inicio);
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas)).situacao).toBe("pronta");
    expect(lig.status).toBe("concluida");
    expect(mundo.linha).toBeNull();
  });

  it("a conversa ainda viva na ElevenLabs (in-progress antes da sessão vencer): fica presa, nada apagado", async () => {
    const { mundo, eleven, portas, lig } = await comPresa(33);
    eleven.estado.conversas.set("conv_presa", {
      conversation_id: "conv_presa",
      status: "in-progress",
    });
    parouNaPresa(await desativarLinhaLogica(CTX, portas), mundo);
    expect(lig.status).toBe("em_andamento");
    expect(mundo.linha).not.toBeNull();
  });

  it.each([
    [
      "tempo esgotado",
      (() => {
        let vez = 0;
        return () => {
          if (vez++ === 0) throw new DOMException("The operation timed out.", "TimeoutError");
          return null;
        };
      })(),
    ],
    ["rede", "rede"],
    ["401", { status: 401 }],
    ["500", { status: 500 }],
  ] as const)(
    "AB4: falha passageira (%s) não fecha; a linha fica com a presa, e a recuperação fecha e desativa",
    async (_n, resposta) => {
      const { mundo, eleven, portas, lig, espia, inicio } = await comPresa(40);
      conversaFeita(eleven, "conv_presa", inicio);
      eleven.falhar(
        "GET",
        "/v1/convai/conversations/",
        resposta as Parameters<ElevenFalsa["falhar"]>[2],
      );
      parouNaPresa(await desativarLinhaLogica(CTX, portas), mundo);
      expect(espia).not.toHaveBeenCalled();
      expect(lig.status).toBe("em_andamento");
      expect(eleven.pedidos.filter((x) => x.metodo === "DELETE")).toEqual([]);
      // a ElevenLabs de volta: o Tentar de novo fecha pela conversa e desativa
      expect(ok(await tentarDeNovoLinhaLogica(CTX, portas)).situacao).toBe("pronta");
      expect(lig).toMatchObject({ status: "concluida", textoDepois: false });
      expect(mundo.linha).toBeNull();
    },
  );

  it("AB4: o worker antigo (ou novo) não importa: a desativação fecha a presa sem texto depois, sem ler a versão", async () => {
    const { mundo, eleven, portas, lig, espia, inicio } = await comPresa(33);
    // uma ficha que receberia o texto pelo pós ou pelas presas do worker
    mundo.conexao = {
      id: "c0000000-0000-4000-8000-000000000001",
      gateway: "zapi",
      id_externo: "x",
      parametros: {},
      segredos: {},
      oficial: false,
    };
    mundo.conversas.set("c", {
      id: "c",
      contatoId: "dddddddd-0000-4000-8000-0000000000aa",
      nome: "Ana Souza",
      numeros: ["5548988446890"],
      modo: "nina",
      ultimaDoLeadEm: new Date(mundo.agoraMs - 60_000).toISOString(),
      destino: [{ tipo: "telefone", valor: "5548988446890" }],
    });
    lig.numeroExterno = "5548988446890";
    conversaFeita(eleven, "conv_presa", inicio);
    const edge = vi.spyOn(portas, "edgePronta");
    for (const pronta of [true, false]) {
      mundo.edgePronta = pronta;
      expect(ok(await desativarLinhaLogica(CTX, portas)).situacao).toBe("pronta");
      expect(espia.mock.calls.at(-1)![0]).toMatchObject({ textoDepois: false, conexaoId: null });
      expect(lig).toMatchObject({ status: "concluida", textoDepois: false });
      expect(edge).not.toHaveBeenCalled();
      // de novo, com a outra versão
      mundo.edgePronta = true;
      ok(await ativarLinhaLogica(CTX, TWILIO, portas));
      edge.mockClear();
      Object.assign(lig, {
        status: "em_andamento",
        textoDepois: null,
        encerradaEm: null,
        linhaId: mundo.linha!.id,
      });
    }
  });

  it("corrida: as presas do worker fecham a ligação entre o ligacao_presa e a leitura da desativação", async () => {
    const { mundo, eleven, portas, lig, inicio, espia } = await comPresa(33);
    conversaFeita(eleven, "conv_presa", inicio);
    mundo.ganchos["ligacoesEmAndamentoDaLinha"] = () => {
      lig.status = "concluida";
      lig.textoDepois = false;
    };
    expect(ok(await desativarLinhaLogica(CTX, portas)).situacao).toBe("pronta");
    expect(espia).not.toHaveBeenCalled();
  });

  it("corrida: o worker fecha a mesma presa entre a leitura e o pós da desativação; a decisão fica a primeira", async () => {
    const { mundo, eleven, portas, lig, inicio } = await comPresa(33);
    conversaFeita(eleven, "conv_presa", inicio);
    mundo.ganchos["posConcluir"] = () => {
      lig.status = "nao_completada";
      lig.motivoFim = "nao_encontrada";
      lig.textoDepois = false;
    };
    expect(ok(await desativarLinhaLogica(CTX, portas)).situacao).toBe("pronta");
    expect(lig).toMatchObject({ status: "nao_completada", textoDepois: false });
  });
});

describe("v2.3: a desativação parada (o teste real de 09/12/2026)", () => {
  /** O Desativar cuja resposta se perde logo depois da RPC (a rede que caiu no teste). */
  async function desativarSemResposta(mundo: Mundo, portas: ReturnType<typeof cenario>["portas"]) {
    mundo.ganchos["desativarLinha"] = () => {
      mundo.falhas.add("lerLinhaPorId");
    };
    const r = await desativarLinhaLogica(CTX, portas, mundo.linha!.id);
    mundo.falhas.delete("lerLinhaPorId");
    expect(falha(r)).toMatchObject({ erro: "resultado_incerto" });
    expect(mundo.linha!.situacao).toBe("desativando");
  }

  it("parada há mais de 2 min, sem a vez: com_pendencias com o que ficou, e o Tentar de novo termina", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const linhaId = mundo.linha!.id;
    await desativarSemResposta(mundo, portas);
    // nada saiu da ElevenLabs: a RPC gravou desativando, e ninguém tomou a vez nem apagou
    expect(eleven.pedidosDe("DELETE", "/")).toHaveLength(0);
    expect(mundo.linha!.parametros.reconciliando ?? null).toBeNull();
    // antes dos 2 min, segue desativando (o cartão sem botão, relendo a cada 5 s)
    avancar(mundo, 60_000);
    expect(ok(await estadoLinhaLogica(CTX, portas)).situacao).toBe("desativando");
    avancar(mundo, 60_000);
    expect(ok(await estadoLinhaLogica(CTX, portas)).situacao).toBe("desativando");
    // passados os 2 min: com_pendencias, com os recursos que ficaram, sem o sinal da ativação
    avancar(mundo, 1_000);
    const e = ok(await estadoLinhaLogica(CTX, portas));
    expect(e.situacao).toBe("com_pendencias");
    expect(e.pendencias).toEqual(expect.arrayContaining(["numero", "agente"]));
    expect(e.abandonada).toBeUndefined();
    // a leitura não grava nada: a linha no banco continua desativando
    expect(mundo.linha!.situacao).toBe("desativando");
    // o Tentar de novo (com o id da linha do cartão) retoma a limpeza com a vez, e a linha sai
    const f = ok(await tentarDeNovoLinhaLogica(CTX, portas, linhaId));
    expect(f.situacao).toBe("pronta");
    expect(mundo.linha).toBeNull();
    expect(eleven.contagem()).toMatchObject({
      agentes: 0,
      ferramentas: 0,
      webhooks: 0,
      numeros: 0,
      segredos: 0,
    });
    expect(mundo.agentes.every((a) => a.linhaIdExterno === null)).toBe(true);
  });

  it("com a vez de uma desmontagem viva, segue desativando mesmo depois dos 2 min", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    await desativarSemResposta(mundo, portas);
    // uma desmontagem em curso tem a vez até daqui a 5 min
    mundo.linha!.parametros = {
      ...mundo.linha!.parametros,
      reconciliando: { ate: new Date(mundo.agoraMs + 5 * 60_000).toISOString(), dono: "outra" },
    };
    avancar(mundo, 3 * 60_000);
    expect(ok(await estadoLinhaLogica(CTX, portas)).situacao).toBe("desativando");
    // a vez venceu: agora sim, parada
    avancar(mundo, 2 * 60_000 + 1_000);
    expect(ok(await estadoLinhaLogica(CTX, portas)).situacao).toBe("com_pendencias");
  });

  it("a vez vence no meio da limpeza: 2 min depois, com_pendencias, e o Tentar de novo termina", async () => {
    const c = cenario();
    adicionarAgente(c.mundo, { atende: true, nome: "Ana" });
    adicionarAgente(c.mundo, { nome: "Bia" });
    adicionarAgente(c.mundo, { nome: "Caio" });
    ok(await ativarLinhaLogica(CTX, TWILIO, c.portas));
    const { mundo, eleven, portas } = c;
    let uma = true;
    eleven.falhar("DELETE", "/v1/convai/agents/", () => {
      if (uma) avancar(mundo, VEZ_MS);
      uma = false;
      return null;
    });
    expect((await desativarLinhaLogica(CTX, portas, mundo.linha!.id)).ok).toBe(true);
    expect(mundo.linha!.situacao).toBe("desativando");
    expect(eleven.contagem().agentes).toBe(2);
    // logo depois, ainda desativando; passados os 2 min sem gravação, com_pendencias
    expect(ok(await estadoLinhaLogica(CTX, portas)).situacao).toBe("desativando");
    avancar(mundo, 2 * 60_000 + 1_000);
    const e = ok(await estadoLinhaLogica(CTX, portas));
    expect(e.situacao).toBe("com_pendencias");
    expect(e.pendencias).toContain("agente");
    const f = ok(await tentarDeNovoLinhaLogica(CTX, portas, e.linha!.id));
    expect(f.situacao).toBe("pronta");
    expect(eleven.contagem()).toMatchObject({ agentes: 0, ferramentas: 0, webhooks: 0 });
  });

  it("com as funções velhas: o Desativar de emergência na parada, não na viva, com o id da linha", async () => {
    const { mundo, eleven, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const linhaId = mundo.linha!.id;
    await desativarSemResposta(mundo, portas);
    mundo.edgePronta = false;
    // viva (menos de 2 min): sem o botão
    expect(await estadoLinhaLogica(CTX, portas)).toMatchObject({
      motivo: "funcoes_velhas",
      situacao: "desativando",
      linhaId,
      podeDesativar: false,
    });
    avancar(mundo, 2 * 60_000 + 1_000);
    // parada: o botão volta, só para o admin
    expect(await estadoLinhaLogica(CTX, portas)).toMatchObject({
      motivo: "funcoes_velhas",
      situacao: "desativando",
      linhaId,
      podeDesativar: true,
    });
    const admin = mundo.admin;
    mundo.admin = null;
    expect(await estadoLinhaLogica(CTX, portas)).toMatchObject({ podeDesativar: false });
    mundo.admin = admin;
    // a vez viva de uma desmontagem também tira o botão
    const sem = mundo.linha!.parametros;
    mundo.linha!.parametros = {
      ...sem,
      reconciliando: { ate: new Date(mundo.agoraMs + 60_000).toISOString(), dono: "outra" },
    };
    expect(await estadoLinhaLogica(CTX, portas)).toMatchObject({ podeDesativar: false });
    mundo.linha!.parametros = sem;
    // o clique (a RPC aceita desativar de novo a desativando) limpa, sem conferir a edge
    expect(ok(await desativarLinhaLogica(CTX, portas, linhaId)).situacao).toBe("pronta");
    expect(mundo.linha).toBeNull();
    expect(eleven.contagem()).toMatchObject({ agentes: 0, ferramentas: 0, numeros: 0 });
  });

  it("a linha A trocada pela B entre a exibição e o clique: nada age sobre a B; com o id certo, age; sem o id, como antes", async () => {
    const { mundo, eleven, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const a = mundo.linha!.id;
    // outra pessoa desativa a A e ativa a B
    ok(await desativarLinhaLogica(CTX, portas));
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const b = mundo.linha!.id;
    expect(b).not.toBe(a);
    const antes = eleven.pedidos.length;
    // o Desativar com a confirmação aberta na A
    const r1 = falha(await desativarLinhaLogica(CTX, portas, a));
    expect(r1).toMatchObject({
      erro: "linha_mudou",
      mensagem: "A linha mudou desde que você abriu o cartão. Nada foi feito.",
    });
    // o Tentar de novo do cartão da A
    expect(falha(await tentarDeNovoLinhaLogica(CTX, portas, a))).toMatchObject({
      erro: "linha_mudou",
    });
    // o de emergência das funções velhas, com o id da A
    mundo.edgePronta = false;
    expect(falha(await desativarLinhaLogica(CTX, portas, a))).toMatchObject({
      erro: "linha_mudou",
    });
    mundo.edgePronta = true;
    // nada saiu nem mudou na B
    expect(eleven.pedidos.slice(antes).filter((p) => p.metodo !== "GET")).toHaveLength(0);
    expect(mundo.linha).toMatchObject({ id: b, situacao: "ativa" });
    // a troca entre as voltas do Desativar: a RPC recusa o carimbo (a linha mudou sob a trava), e a
    // releitura da volta seguinte já é outra linha: nada é feito nela
    const outra = "bbbbbbbb-0000-4000-8000-00000000000b";
    mundo.ganchos["desativarLinha"] = () => {
      mundo.linha!.parametros = {
        ...mundo.linha!.parametros,
        atualizadaEm: new Date(mundo.agoraMs + 1).toISOString(),
      };
      mundo.ganchos["lerLinha"] = () => {
        mundo.linha!.id = outra;
      };
    };
    expect(falha(await desativarLinhaLogica(CTX, portas, b))).toMatchObject({
      erro: "linha_mudou",
    });
    expect(mundo.linha).toMatchObject({ id: outra, situacao: "ativa" });
    mundo.linha!.id = b;
    // com o id certo, age como antes
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas, b)).situacao).toBe("ativa");
    expect(ok(await desativarLinhaLogica(CTX, portas, b)).situacao).toBe("pronta");
    // sem o id (o cliente de antes), como hoje
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    expect(ok(await desativarLinhaLogica(CTX, portas)).situacao).toBe("pronta");
  });

  // 1ª revisão do Sol no código: a decisão com a linha lida antes dos awaits do estado
  it("outra desmontagem toma a vez enquanto o cartão lê a voz (ou o admin): segue desativando, sem o botão", async () => {
    const { mundo, portas } = cenario();
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    await desativarSemResposta(mundo, portas);
    /** Logo antes do limite dos 2 min, a leitura do cartão; no meio dela, outra desmontagem. */
    const outraTomaAVez = () => {
      avancar(mundo, 2);
      mundo.linha!.parametros = {
        ...mundo.linha!.parametros,
        reconciliando: { ate: new Date(mundo.agoraMs + VEZ_MS).toISOString(), dono: "outra" },
        atualizadaEm: new Date(mundo.agoraMs).toISOString(),
      };
    };
    const sem = mundo.linha!.parametros;
    avancar(mundo, 2 * 60_000 - 1);
    mundo.ganchos["vozPadrao"] = outraTomaAVez;
    expect(ok(await estadoLinhaLogica(CTX, portas)).situacao).toBe("desativando");
    // 2ª revisão do Sol no código: já parada, e outra desmontagem toma a vez durante as leituras
    // auxiliares do estado (a contagem de hoje): a releitura vem depois delas
    mundo.linha!.parametros = sem;
    mundo.agoraMs = Date.parse(sem.atualizadaEm) + 2 * 60_000 + 1;
    mundo.ganchos["contarSaidasHoje"] = outraTomaAVez;
    expect(ok(await estadoLinhaLogica(CTX, portas)).situacao).toBe("desativando");
    // com as funções velhas, a mesma coisa no membroAdmin: sem o Desativar de emergência
    mundo.linha!.parametros = sem;
    mundo.edgePronta = false;
    mundo.agoraMs = Date.parse(sem.atualizadaEm) + 2 * 60_000 - 1;
    mundo.ganchos["membroAdmin"] = outraTomaAVez;
    expect(await estadoLinhaLogica(CTX, portas)).toMatchObject({
      motivo: "funcoes_velhas",
      situacao: "desativando",
      podeDesativar: false,
    });
    // sem ninguém no meio, a mesma leitura passados os 2 min: parada, com a saída
    mundo.linha!.parametros = sem;
    expect(await estadoLinhaLogica(CTX, portas)).toMatchObject({ podeDesativar: true });
    mundo.edgePronta = true;
    expect(ok(await estadoLinhaLogica(CTX, portas)).situacao).toBe("com_pendencias");
  });

  it("o Tentar de novo da linha ativa A, com a B ativada no meio: nada é aplicado na B", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const a = mundo.linha!.id;
    let antes = 0;
    // depois da leitura e da conferência do id, outra pessoa desativa a A e ativa a B
    mundo.ganchos["chaveDaVoz"] = async () => {
      ok(await desativarLinhaLogica(CTX, portas));
      ok(await ativarLinhaLogica(CTX, TWILIO, portas));
      antes = eleven.pedidos.length;
    };
    expect(falha(await tentarDeNovoLinhaLogica(CTX, portas, a))).toMatchObject({
      erro: "linha_mudou",
      mensagem: "A linha mudou desde que você abriu o cartão. Nada foi feito.",
    });
    expect(mundo.linha!.id).not.toBe(a);
    expect(eleven.pedidos.slice(antes).filter((p) => p.metodo !== "GET")).toHaveLength(0);
    expect(mundo.linha!.parametros.reconciliando ?? null).toBeNull();
  });

  // 3ª revisão do Sol no código
  it("a ativação que grava progresso durante as leituras do cartão, a 1 ms do limite: segue ativando, não abandonada", async () => {
    const { mundo, eleven, portas } = cenario();
    eleven.falhar("POST", "/v1/convai/phone-numbers", () => {
      mundo.falhas.add("gravarLinha");
      return null;
    });
    expect(falha(await ativarLinhaLogica(CTX, TWILIO, portas)).erro).toBe("erro_ao_gravar");
    mundo.falhas.delete("gravarLinha");
    expect(mundo.linha!.situacao).toBe("ativando");
    mundo.agoraMs = Date.parse(mundo.linha!.parametros.atualizadaEm) + 2 * 60_000 - 1;
    mundo.ganchos["contarSaidasHoje"] = () => {
      avancar(mundo, 2);
      mundo.linha!.parametros = {
        ...mundo.linha!.parametros,
        atualizadaEm: new Date(mundo.agoraMs).toISOString(),
      };
    };
    const e = ok(await estadoLinhaLogica(CTX, portas));
    expect(e.situacao).toBe("ativando");
    expect(e.abandonada).toBeUndefined();
  });

  it("parada, com outra desmontagem que tirou um recurso durante a leitura do cartão: as pendências saem da linha relida", async () => {
    const { mundo, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    await desativarSemResposta(mundo, portas);
    avancar(mundo, 3 * 60_000);
    expect(ok(await estadoLinhaLogica(CTX, portas)).pendencias).toEqual(
      expect.arrayContaining(["numero", "agente"]),
    );
    // durante a contagem de hoje, outra desmontagem apaga o número e para; 2 min depois, a releitura
    mundo.ganchos["contarSaidasHoje"] = () => {
      mundo.linha!.parametros = {
        ...mundo.linha!.parametros,
        criados: mundo.linha!.parametros.criados.filter((c) => c.tipo !== "numero"),
        atualizadaEm: new Date(mundo.agoraMs).toISOString(),
      };
      avancar(mundo, 2 * 60_000 + 1);
    };
    const e = ok(await estadoLinhaLogica(CTX, portas));
    expect(e.situacao).toBe("com_pendencias");
    expect(e.pendencias).toContain("agente");
    expect(e.pendencias).not.toContain("numero");
  });

  it("o Tentar de novo da linha ativa A, com a A em desativando e a vez já da desmontagem: a mensagem de linha que mudou", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const a = mundo.linha!.id;
    mundo.ganchos["chaveDaVoz"] = () => {
      mundo.linha!.situacao = "desativando";
      mundo.linha!.parametros = {
        ...mundo.linha!.parametros,
        reconciliando: { ate: new Date(mundo.agoraMs + VEZ_MS).toISOString(), dono: "outra" },
        atualizadaEm: new Date(mundo.agoraMs).toISOString(),
      };
    };
    const antes = eleven.pedidos.length;
    expect(falha(await tentarDeNovoLinhaLogica(CTX, portas, a))).toMatchObject({
      erro: "linha_mudou",
      mensagem: "A linha mudou desde que você abriu o cartão. Nada foi feito.",
    });
    expect(eleven.pedidos.slice(antes).filter((p) => p.metodo !== "GET")).toHaveLength(0);
    expect(mundo.linha!.parametros.reconciliando?.dono).toBe("outra");
  });

  // 4ª revisão do Sol no código
  // 5ª revisão do Sol no código: a intenção vem do cartão; a recusa não depende da idade da gravação
  it("o Tentar de novo com a A em desativando recente: o cartão que a mostrava ativa recebe a linha que mudou, também depois dos 2 min; o de pendências limpa, como na v2.2", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const a = mundo.linha!.id;
    const recente = () => {
      mundo.linha!.parametros = {
        ...mundo.linha!.parametros,
        atualizadaEm: new Date(mundo.agoraMs).toISOString(),
      };
    };
    // outra pessoa clicou em Desativar agora: a RPC gravou desativando, e a vez ainda não foi tomada
    mundo.linha!.situacao = "desativando";
    recente();
    const antes = eleven.pedidos.length;
    const semEscrita = () =>
      expect(eleven.pedidos.slice(antes).filter((p) => p.metodo !== "GET")).toHaveLength(0);
    expect(falha(await tentarDeNovoLinhaLogica(CTX, portas, a, true))).toMatchObject({
      erro: "linha_mudou",
    });
    semEscrita();
    expect(mundo.linha).toMatchObject({ id: a, situacao: "desativando" });
    // passados os 2 min (parada), o cartão que a mostrava ativa continua sem limpar
    avancar(mundo, 2 * 60_000 + 1);
    expect(falha(await tentarDeNovoLinhaLogica(CTX, portas, a, true))).toMatchObject({
      erro: "linha_mudou",
    });
    semEscrita();
    expect(mundo.linha).toMatchObject({ id: a, situacao: "desativando" });
    // o cartão de pendências (sem a intenção da linha ativa), mesmo com uma gravação recente na
    // linha (a 2ª desativação que parou logo depois da RPC): a limpeza segue
    recente();
    expect(ok(await tentarDeNovoLinhaLogica(CTX, portas, a)).situacao).toBe("pronta");
    expect(mundo.linha).toBeNull();
  });

  it("o Tentar de novo da linha ativa A, com a A em desativando e a vez da desmontagem tomada na 1ª CAS: a mensagem de linha que mudou", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const a = mundo.linha!.id;
    // logo antes da 1ª CAS da reconciliação, a desmontagem grava desativando com a vez
    mundo.ganchos["gravarLinha"] = () => {
      mundo.linha!.situacao = "desativando";
      mundo.linha!.parametros = {
        ...mundo.linha!.parametros,
        reconciliando: { ate: new Date(mundo.agoraMs + VEZ_MS).toISOString(), dono: "outra" },
        atualizadaEm: new Date(mundo.agoraMs + 1).toISOString(),
      };
    };
    const antes = eleven.pedidos.length;
    expect(falha(await tentarDeNovoLinhaLogica(CTX, portas, a, true))).toMatchObject({
      erro: "linha_mudou",
    });
    expect(eleven.pedidos.slice(antes).filter((p) => p.metodo !== "GET")).toHaveLength(0);
    expect(mundo.linha!.parametros.reconciliando?.dono).toBe("outra");
  });

  it("o Tentar de novo da linha ativa A, com a A entrando em desativando no meio: nada é aplicado, e a vez fica livre", async () => {
    const { mundo, eleven, portas } = cenario();
    adicionarAgente(mundo, { atende: true, nome: "Ana" });
    ok(await ativarLinhaLogica(CTX, TWILIO, portas));
    const a = mundo.linha!.id;
    // depois da leitura e da conferência do id, o Desativar de outra pessoa grava desativando na A
    mundo.ganchos["chaveDaVoz"] = () => {
      mundo.linha!.situacao = "desativando";
      mundo.linha!.parametros = {
        ...mundo.linha!.parametros,
        atualizadaEm: new Date(mundo.agoraMs).toISOString(),
      };
    };
    const antes = eleven.pedidos.length;
    expect(falha(await tentarDeNovoLinhaLogica(CTX, portas, a, true))).toMatchObject({
      erro: "linha_mudou",
    });
    expect(eleven.pedidos.slice(antes).filter((p) => p.metodo !== "GET")).toHaveLength(0);
    expect(mundo.linha).toMatchObject({ id: a, situacao: "desativando" });
    expect(mundo.linha!.parametros.reconciliando ?? null).toBeNull();
    expect(mundo.linha!.parametros.atendePendente).toBeFalsy();
  });
});
