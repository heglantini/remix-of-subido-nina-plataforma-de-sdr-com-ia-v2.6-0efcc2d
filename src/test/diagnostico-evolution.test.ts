import { describe, expect, it } from "vitest";

import {
  diagnosticarEvolution,
  ipInterno,
  lerEndereco,
  MAX_CORPO,
  provedorPeloNome,
} from "@/features/servidor/diagnostico-evolution";
import type { Fetch } from "@/features/servidor/http";
import { linhaDoDiagnostico } from "@/features/onboarding/ajuda/diagnosticoNaTela";
import { lerContextoAjuda } from "@/features/plataforma/consultora/ajuda";
import { criarClienteFalso } from "@/features/plataforma/dados/testes/clienteFalso";
import { lerEntradaDiagnostico } from "@/features/servidor/diagnosticar-conexao.functions";
import { contaDoPedidoConfere } from "@/features/servidor/membro";

// Chave e token falsos, longos e únicos, para provar que nunca voltam no diagnóstico.
const CHAVE = "EVOdiagnosticoTESTE5566778899aabbccEVO";
const TOKEN_DE_OUTRA = "TOKENdaOUTRAinstanciaTESTE0011223344";

type Resposta = { status: number; corpo?: unknown } | "rede" | "pendurado";
type Rota = [RegExp, Resposta];
type Chamada = { url: string; apikey: string | null; redirect: string | undefined };

const RAIZ_EVOLUTION = {
  status: 200,
  message: "Welcome to the Evolution API, it is working!",
  version: "2.3.8",
  clientName: "evolution_exchange",
};

/** A recusa da chave como a Evolution responde (o filtro de erros do main.ts da 2.3.x). */
const EVO_401: Resposta = { status: 401, corpo: { status: 401, error: "Unauthorized", response: { message: "Unauthorized" } } };

/** O DNS sem IPv6: a consulta AAAA responde, sem endereço. */
const SEM_AAAA: Resposta = { status: 200, corpo: { Status: 0 } };

/**
 * Um fetch falso que responde pela URL; a primeira rota que casar vale. Sem rota: rede caída (a
 * consulta AAAA sem rota responde sem endereço, como a maioria dos nomes).
 */
function fetchPorRota(...rotas: Rota[]): { fetch: Fetch; chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  const fetch: Fetch = (url, init) => {
    const cab = (init?.headers ?? {}) as Record<string, string>;
    chamadas.push({ url, apikey: cab["apikey"] ?? null, redirect: init?.redirect });
    const rota = rotas.find(([padrao]) => padrao.test(url));
    const r = rota?.[1] ?? (/cloudflare-dns\.com\/dns-query\?.*&type=AAAA$/.test(url) ? SEM_AAAA : "rede");
    if (r === "rede") return Promise.reject(new Error(`rede ${url}`));
    if (r === "pendurado") {
      return new Promise<Response>((_ok, falhar) => {
        if (init?.signal?.aborted) return falhar(new Error("abortado"));
        init?.signal?.addEventListener("abort", () => falhar(new Error("abortado")));
      });
    }
    const texto = r.corpo === undefined ? "" : typeof r.corpo === "string" ? r.corpo : JSON.stringify(r.corpo);
    return Promise.resolve(new Response(texto, { status: r.status }));
  };
  return { fetch, chamadas };
}

/** O DNS de um nome: aponta para um IP público de documentação. */
function dns(nome: string, ip = "198.51.100.10"): Rota {
  const n = nome.replace(/\./g, "\\.");
  return [new RegExp(`cloudflare-dns\\.com/dns-query\\?name=${n}&type=A$`), { status: 200, corpo: { Status: 0, Answer: [{ type: 1, data: ip }] } }];
}

const DNS_EMPRESA = dns("evolution.empresa.com.br");

function semSegredo(valor: unknown) {
  const texto = JSON.stringify(valor);
  expect(texto).not.toContain(CHAVE);
  expect(texto).not.toContain(TOKEN_DE_OUTRA);
}

const fora = (c: Chamada) => !c.url.startsWith("https://cloudflare-dns.com/");
// a raiz da Evolution em qualquer endereço da empresa
const RAIZ_EM_TODO_LUGAR: Rota = [/^https:\/\/[a-z0-9.-]*empresa\.com\.br\//, { status: 200, corpo: RAIZ_EVOLUTION }];

describe("provedorPeloNome", () => {
  it("reconhece os provedores pelo nome do servidor", () => {
    expect(provedorPeloNome("srv1234567.hstgr.cloud")).toBe("hostinger");
    expect(provedorPeloNome("n8n-abc.srv123.hstgr.cloud:443")).toBe("hostinger");
    expect(provedorPeloNome("evolution-api.k3j2.easypanel.host")).toBe("easypanel");
    expect(provedorPeloNome("evo.203-0-113-7.sslip.io")).toBe("coolify");
    expect(provedorPeloNome("app.cloudfy.space")).toBe("cloudfy");
    expect(provedorPeloNome("evolution.empresa.com.br")).toBeNull();
  });
});

describe("lerEndereco e ipInterno", () => {
  it("as recusas valem com e sem protocolo", () => {
    for (const [texto, esperado] of [
      ["localhost:8080", "rede_interna"],
      ["192.168.0.10:8080", "rede_interna"],
      ["evolution.local", "rede_interna"],
      ["evolution", "rede_interna"],
      ["http://0x7f.1:8080", "rede_interna"],
      ["http://2130706433/", "rede_interna"],
      ["http://[::1]:8080", "rede_interna"],
      ["http://[::ffff:127.0.0.1]/", "rede_interna"],
      ["usuario:senha@evolution.empresa.com.br", "com_senha"],
      ["ftp://evolution.empresa.com.br", "invalido"],
      ["evolution.empresa.com.br:8080", "sem_protocolo"],
      ["http://203.0.113.45:32768/", "sem_https"],
      ["https://evolution.empresa.com.br/evo/", "ok"],
    ] as const) {
      expect(lerEndereco(texto).situacao, texto).toBe(esperado);
    }
  });

  it("separa IP público de interno, v4 e v6", () => {
    for (const ip of ["10.0.0.1", "127.0.0.1", "100.64.0.1", "169.254.169.254", "172.16.0.1", "192.168.1.1", "0.0.0.0", "224.0.0.1", "::1", "fd00::1", "fe80::1", "::ffff:7f00:1", "64:ff9b::a00:1", "nome"]) {
      expect(ipInterno(ip), ip).toBe(true);
    }
    for (const ip of ["203.0.113.45", "8.8.8.8", "2606:4700::6810:84e5"]) expect(ipInterno(ip), ip).toBe(false);
  });
});

describe("diagnosticarEvolution: o endereço", () => {
  it("vazio não faz nenhum pedido", async () => {
    const { fetch, chamadas } = fetchPorRota();
    const d = await diagnosticarEvolution({ serverUrl: "  ", apiKey: CHAVE }, { fetch });
    expect(d.endereco).toBe("vazio");
    expect(d.chave).toBe("nao_testada");
    expect(chamadas).toHaveLength(0);
  });

  it("sem o https:// no começo: lê a raiz em https, sem a chave (o Conectar recusa esse endereço)", async () => {
    const { fetch, chamadas } = fetchPorRota(
      DNS_EMPRESA,
      [/^https:\/\/evolution\.empresa\.com\.br\/evo\/$/, { status: 200, corpo: RAIZ_EVOLUTION }],
      [/connectionState\/nina$/, { status: 200, corpo: { instance: { instanceName: "nina", state: "open" } } }],
    );
    const d = await diagnosticarEvolution({ serverUrl: "evolution.empresa.com.br/evo", apiKey: CHAVE }, { fetch });
    expect(d.endereco).toBe("sem_protocolo");
    expect(d.temHttps).toBe(true);
    expect(d.chave).toBe("nao_testada");
    expect(chamadas.filter(fora).map((c) => c.url)).toEqual(["https://evolution.empresa.com.br/evo/"]);
    expect(chamadas.every((c) => c.apikey === null)).toBe(true);
    expect(linhaDoDiagnostico(d)).toEqual({ texto: "Seu servidor responde em https://. Coloque https:// no começo do endereço.", campo: "serverUrl" });
  });

  it("rede interna e usuário na URL param antes de qualquer pedido, com ou sem protocolo", async () => {
    for (const [serverUrl, esperado] of [
      ["http://localhost:8080", "rede_interna"],
      ["192.168.0.10:8080", "rede_interna"],
      ["https://usuario:senha@evolution.empresa.com.br", "com_senha"],
      ["usuario:senha@evolution.empresa.com.br", "com_senha"],
    ] as const) {
      const { fetch, chamadas } = fetchPorRota();
      const d = await diagnosticarEvolution({ serverUrl, apiKey: CHAVE }, { fetch });
      expect(d.endereco, serverUrl).toBe(esperado);
      expect(chamadas).toHaveLength(0);
      semSegredo(d);
    }
  });

  it("nome que aponta para rede interna: só o DNS é consultado", async () => {
    const { fetch, chamadas } = fetchPorRota(dns("evolution.empresa.com.br", "10.0.0.5"));
    const d = await diagnosticarEvolution({ serverUrl: "https://evolution.empresa.com.br", apiKey: CHAVE }, { fetch });
    expect(d.endereco).toBe("rede_interna");
    expect(chamadas.filter(fora)).toHaveLength(0);
  });

  it("nome sem DNS: diz que o nome não aponta para nada", async () => {
    const { fetch, chamadas } = fetchPorRota([/cloudflare-dns/, { status: 200, corpo: { Status: 3 } }]);
    const d = await diagnosticarEvolution({ serverUrl: "https://evolution.empresa.com.br", apiKey: CHAVE }, { fetch });
    expect(d.servidor).toBe("sem_dns");
    expect(chamadas.filter(fora)).toHaveLength(0);
  });

  it("DNS fora do ar: não chama o nome (sem prova de que ele é público)", async () => {
    const { fetch, chamadas } = fetchPorRota();
    const d = await diagnosticarEvolution({ serverUrl: "https://evolution.empresa.com.br", apiKey: CHAVE }, { fetch });
    expect(d.servidor).toBe("nao_testado");
    expect(chamadas.filter(fora)).toHaveLength(0);
  });

  it("só uma das consultas do DNS responde: não chama o nome (o AAAA pode ser interno)", async () => {
    const { fetch, chamadas } = fetchPorRota([/type=AAAA$/, "rede"], DNS_EMPRESA, [/evolution\.empresa/, { status: 200, corpo: RAIZ_EVOLUTION }]);
    const d = await diagnosticarEvolution({ serverUrl: "https://evolution.empresa.com.br", apiKey: CHAVE }, { fetch });
    expect(d.servidor).toBe("nao_testado");
    expect(chamadas.filter(fora)).toHaveLength(0);
  });

  it("o DNS responde 200 com falha dentro (SERVFAIL) ou sem o código: não chama o nome", async () => {
    for (const corpo of [{ Status: 2 }, { Status: 5, Answer: [{ type: 28, data: "2606:4700::6810:84e5" }] }, { Answer: [] }]) {
      const { fetch, chamadas } = fetchPorRota([/type=AAAA$/, { status: 200, corpo }], DNS_EMPRESA, [/evolution\.empresa/, { status: 200, corpo: RAIZ_EVOLUTION }]);
      const d = await diagnosticarEvolution({ serverUrl: "https://evolution.empresa.com.br", apiKey: CHAVE }, { fetch });
      expect(d.servidor, JSON.stringify(corpo)).toBe("nao_testado");
      expect(chamadas.filter(fora), JSON.stringify(corpo)).toHaveLength(0);
    }
  });

  it("AAAA interno junto de um A público: rede interna, sem chamar o nome", async () => {
    const { fetch, chamadas } = fetchPorRota(
      [/type=AAAA$/, { status: 200, corpo: { Status: 0, Answer: [{ type: 28, data: "fd00::5" }] } }],
      DNS_EMPRESA,
    );
    const d = await diagnosticarEvolution({ serverUrl: "https://evolution.empresa.com.br", apiKey: CHAVE }, { fetch });
    expect(d.endereco).toBe("rede_interna");
    expect(chamadas.filter(fora)).toHaveLength(0);
  });

  it("texto que não é endereço", async () => {
    const { fetch } = fetchPorRota();
    const d = await diagnosticarEvolution({ serverUrl: "minha evolution", apiKey: CHAVE }, { fetch });
    expect(d.endereco).toBe("invalido");
  });
});

describe("diagnosticarEvolution: IP e http (o caso da Hostinger por IP)", () => {
  it("IP: acha a Hostinger pelo nome do IP e nunca chama o IP (o Worker só chama nome)", async () => {
    const { fetch, chamadas } = fetchPorRota(
      [/cloudflare-dns\.com.*45\.113\.0\.203\.in-addr\.arpa/, { status: 200, corpo: { Answer: [{ data: "srv1234567.hstgr.cloud." }] } }],
      [/203\.0\.113\.45/, { status: 200, corpo: RAIZ_EVOLUTION }],
    );
    const d = await diagnosticarEvolution(
      { serverUrl: "http://203.0.113.45:32768/manager/painel", apiKey: CHAVE, instanceName: "" },
      { fetch },
    );
    expect(d).toMatchObject({
      endereco: "sem_https",
      host: "203.0.113.45:32768",
      ehIp: true,
      nomeDoIp: "srv1234567.hstgr.cloud",
      provedor: "hostinger",
      pista: "nome_do_ip",
      servidor: "nao_testado",
      versao: null,
      temHttps: false,
      chave: "nao_testada",
      instancia: { nome: "nina", situacao: "nao_sei" },
    });
    // só a consulta do nome do IP, no DNS; nenhum pedido ao IP, em http ou https
    expect(chamadas.filter(fora)).toHaveLength(0);
    expect(chamadas.every((c) => c.apikey === null)).toBe(true);
    semSegredo(d);
    expect(linhaDoDiagnostico(d)).toMatchObject({ campo: "serverUrl" });
    expect(linhaDoDiagnostico(d)?.texto).toContain("domínio");
  });

  it("IP digitado com https, ou sem protocolo: também não chama o IP", async () => {
    for (const serverUrl of ["https://203.0.113.45:32768", "203.0.113.45:32768"]) {
      const { fetch, chamadas } = fetchPorRota([/cloudflare-dns/, { status: 200, corpo: { Status: 3 } }], [/203\.0\.113\.45/, { status: 200, corpo: RAIZ_EVOLUTION }]);
      const d = await diagnosticarEvolution({ serverUrl, apiKey: CHAVE }, { fetch });
      expect(d, serverUrl).toMatchObject({ ehIp: true, provedor: "vps", pista: null, servidor: "nao_testado", chave: "nao_testada" });
      expect(chamadas.filter(fora), serverUrl).toHaveLength(0);
      expect(linhaDoDiagnostico(d)?.texto, serverUrl).toContain("(IP) não serve");
    }
  });

  it("IP com o DNS fora do ar: o diagnóstico volta, sem afirmar que o servidor não respondeu", async () => {
    const { fetch } = fetchPorRota();
    const d = await diagnosticarEvolution({ serverUrl: "http://203.0.113.7:8080", apiKey: CHAVE }, { fetch });
    expect(d).toMatchObject({ endereco: "sem_https", ehIp: true, nomeDoIp: null, provedor: "vps", servidor: "nao_testado" });
  });

  it("http num nome: só a origem em https é chamada, nunca o http, e a chave não vai", async () => {
    const { fetch, chamadas } = fetchPorRota(
      DNS_EMPRESA,
      [/^http:\/\//, { status: 200, corpo: RAIZ_EVOLUTION }],
      [/^https:\/\/evolution\.empresa\.com\.br\/$/, { status: 200, corpo: RAIZ_EVOLUTION }],
    );
    const d = await diagnosticarEvolution({ serverUrl: "http://evolution.empresa.com.br/evo", apiKey: CHAVE }, { fetch });
    expect(d).toMatchObject({ endereco: "sem_https", servidor: "evolution", temHttps: true, chave: "nao_testada" });
    expect(chamadas.filter(fora).map((c) => c.url)).toEqual(["https://evolution.empresa.com.br/"]);
    expect(chamadas.every((c) => c.apikey === null)).toBe(true);
    expect(linhaDoDiagnostico(d)?.texto).toContain("Troque o começo");
  });

  it("http num nome com porta: o https vai na mesma porta; a porta 80 some", async () => {
    const comPorta = fetchPorRota(DNS_EMPRESA);
    await diagnosticarEvolution({ serverUrl: "http://evolution.empresa.com.br:8080", apiKey: CHAVE }, { fetch: comPorta.fetch });
    expect(comPorta.chamadas.filter(fora).map((c) => c.url)).toEqual(["https://evolution.empresa.com.br:8080/"]);

    const porta80 = fetchPorRota(DNS_EMPRESA);
    await diagnosticarEvolution({ serverUrl: "http://evolution.empresa.com.br:80", apiKey: CHAVE }, { fetch: porta80.fetch });
    expect(porta80.chamadas.filter(fora).map((c) => c.url)).toEqual(["https://evolution.empresa.com.br/"]);
  });

  it("http num nome que não abre em https: não alcançou, e a tela pede o cadeado", async () => {
    const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, [/^http:\/\//, { status: 200, corpo: RAIZ_EVOLUTION }]);
    const d = await diagnosticarEvolution({ serverUrl: "http://evolution.empresa.com.br", apiKey: CHAVE }, { fetch });
    expect(d).toMatchObject({ endereco: "sem_https", servidor: "nao_alcancou", temHttps: false });
    expect(chamadas.some((c) => c.url.startsWith("http://"))).toBe(false);
    expect(linhaDoDiagnostico(d)?.texto).toContain("não abre em https://");
  });

  it("https num nome que não responde: não alcançou, sem tentar http", async () => {
    const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, [/^http:\/\//, { status: 200, corpo: RAIZ_EVOLUTION }]);
    const d = await diagnosticarEvolution({ serverUrl: "https://evolution.empresa.com.br", apiKey: CHAVE }, { fetch });
    expect(d).toMatchObject({ endereco: "ok", servidor: "nao_alcancou", temHttps: false, chave: "nao_testada" });
    expect(chamadas.filter(fora).map((c) => c.url)).toEqual(["https://evolution.empresa.com.br/"]);
    expect(linhaDoDiagnostico(d)?.texto).toContain("não respondeu em https://");
  });
});

describe("diagnosticarEvolution: a chave colada no próprio endereço", () => {
  it("no caminho, no nome ou codificada: nada é pedido (nem o DNS), e o resultado não a repete", async () => {
    for (const serverUrl of [
      "evolution.empresa.com.br/MinhaChave123",
      "https://evolution.empresa.com.br/evo/MinhaChave123/",
      "https://minhachave123.empresa.com.br",
      "https://evolution.empresa.com.br/%4Dinha%43have123",
      "https://evolution.empresa.com.br/?k=MinhaChave123",
      "https://evolution.empresa.com.br/?k=%4Dinha%43have123",
    ]) {
      const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, RAIZ_EM_TODO_LUGAR);
      const d = await diagnosticarEvolution({ serverUrl, apiKey: "MinhaChave123" }, { fetch });
      expect(chamadas, serverUrl).toHaveLength(0);
      expect(d, serverUrl).toMatchObject({ servidor: "nao_testado", chave: "nao_testada" });
      expect(JSON.stringify(d).toLowerCase(), serverUrl).not.toContain("minhachave123");
    }
  });

  it("no nome com acento (o endereço lido vira punycode): o que foi digitado também conta", async () => {
    const { fetch, chamadas } = fetchPorRota(RAIZ_EM_TODO_LUGAR);
    const d = await diagnosticarEvolution({ serverUrl: "https://coração9.empresa.com.br", apiKey: "Coração9" }, { fetch });
    expect(chamadas).toHaveLength(0);
    expect(d.host).toBeNull();
  });

  it("codificação quebrada em outra parte do endereço: conta como se levasse a chave", async () => {
    for (const serverUrl of ["https://evolution.empresa.com.br/%E0/%4Dinha%43have123", "https://evolution.empresa.com.br/%ZZ?a=1"]) {
      const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, RAIZ_EM_TODO_LUGAR);
      const d = await diagnosticarEvolution({ serverUrl, apiKey: "MinhaChave123" }, { fetch });
      expect(chamadas, serverUrl).toHaveLength(0);
      expect(d, serverUrl).toMatchObject({ host: null, servidor: "nao_testado", chave: "nao_testada" });
    }
  });

  it("a chave que não está no endereço segue o caminho normal", async () => {
    const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, RAIZ_EM_TODO_LUGAR);
    const d = await diagnosticarEvolution({ serverUrl: "evolution.empresa.com.br", apiKey: "MinhaChave123" }, { fetch });
    expect(d.servidor).toBe("evolution");
    expect(chamadas.length).toBeGreaterThan(0);
  });
});

describe("diagnosticarEvolution: a chave (só por https, só na Evolution)", () => {
  const RAIZ: Rota = [/^https:\/\/evolution\.empresa\.com\.br\/$/, { status: 200, corpo: RAIZ_EVOLUTION }];
  const URL_OK = "https://evolution.empresa.com.br/";
  const NAO_EXISTE: Rota = [
    /connectionState\/nina$/,
    { status: 404, corpo: { status: 404, error: "Not Found", response: { message: ['The "nina" instance does not exist'] } } },
  ];

  it("nenhum texto do resultado repete a chave colada no nome da instância ou no endereço, nem nos retornos antecipados", async () => {
    // recusado antes de qualquer pedido (rede interna), com a chave no endereço (que vem em minúsculas) e no nome
    const cedo = await diagnosticarEvolution({ serverUrl: "https://minhachave123.local", apiKey: "MinhaChave123", instanceName: "MinhaChave123" });
    expect(cedo.endereco).toBe("rede_interna");
    expect(cedo).toMatchObject({ host: null, instancia: { nome: "" } });
    expect(JSON.stringify(cedo).toLowerCase()).not.toContain("minhachave123");
    // o caminho inteiro: a chave como nome da instância (ela iria no caminho do pedido: fica sem testar)
    const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState/, EVO_401], [/fetchInstances$/, EVO_401]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE, instanceName: CHAVE }, { fetch });
    expect(d).toMatchObject({ servidor: "evolution", chave: "nao_testada", instancia: { nome: "", situacao: "nao_sei" }, host: "evolution.empresa.com.br" });
    expect(JSON.stringify(d)).not.toContain(CHAVE);
    expect(chamadas.some((c) => c.url.includes("/instance/"))).toBe(false);
  });

  it("a chave dentro do nome da instância, em outra caixa: nenhum pedido leva o nome", async () => {
    const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState/, EVO_401], [/fetchInstances$/, EVO_401]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE, instanceName: `vendas-${CHAVE.toUpperCase()}` }, { fetch });
    expect(d.chave).toBe("nao_testada");
    expect(chamadas.map((c) => c.url).join(" ").toLowerCase()).not.toContain(CHAVE.toLowerCase());
  });

  it("abre a instância pedida e diz se ela está conectada", async () => {
    const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, RAIZ, [
      /connectionState\/vendas$/,
      { status: 200, corpo: { instance: { instanceName: "vendas", state: "close" } } },
    ]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE, instanceName: "vendas" }, { fetch });
    expect(d.chave).toBe("abre_instancia");
    expect(d.instancia).toEqual({ nome: "vendas", situacao: "desconectada" });
    expect(chamadas.find((c) => c.url.includes("connectionState"))?.apikey).toBe(CHAVE);
  });

  it("só os estados que a Evolution dá contam: open, close, connecting e refused", async () => {
    for (const [state, situacao] of [
      ["open", "conectada"],
      ["close", "desconectada"],
      ["connecting", "desconectada"],
      ["refused", "desconectada"],
    ] as const) {
      const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState\/nina$/, { status: 200, corpo: { instance: { instanceName: "nina", state } } }]);
      const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
      expect(d, state).toMatchObject({ chave: "abre_instancia", instancia: { situacao } });
    }
    for (const state of ["ready", "OPEN", "", "conectado"]) {
      const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState\/nina$/, { status: 200, corpo: { instance: { instanceName: "nina", state } } }]);
      const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
      expect(d, state).toMatchObject({ chave: "nao_sei", instancia: { situacao: "nao_sei" } });
    }
  });

  it("2xx sem o estado: não afirma nada", async () => {
    const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState\/nina$/, { status: 200, corpo: "<html>ok</html>" }]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d.chave).toBe("nao_sei");
  });

  it("404 vem com qualquer chave: a instância não existe, e a lista vazia prova a chave global", async () => {
    const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, NAO_EXISTE, [/fetchInstances$/, { status: 200, corpo: [] }]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d.chave).toBe("global_sem_instancia");
    expect(d.instancia).toEqual({ nome: "nina", situacao: "nao_existe" });
  });

  it("404 e a chave abre outras instâncias: diz quais, sem afirmar se é a global", async () => {
    const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, NAO_EXISTE, [
      /fetchInstances$/,
      { status: 200, corpo: [{ name: "atendimento", token: TOKEN_DE_OUTRA, ownerJid: "5511999999999@s.whatsapp.net" }] },
    ]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d.chave).toBe("abre_outras");
    expect(d.instancia.situacao).toBe("nao_existe");
    expect(d.outras).toEqual(["atendimento"]);
    semSegredo(d);
    expect(JSON.stringify(d)).not.toContain("5511999999999");
  });

  it("404 e a lista recusa: a chave não é a global nem de nenhuma instância", async () => {
    const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, NAO_EXISTE, [/fetchInstances$/, EVO_401]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d.chave).toBe("recusada");
    expect(d.instancia.situacao).toBe("nao_existe");
  });

  it("404 sem o texto da Evolution: não conclui", async () => {
    const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState\/nina$/, { status: 404, corpo: "Not Found" }]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d.chave).toBe("nao_sei");
    expect(d.instancia.situacao).toBe("nao_sei");
  });

  it("401 na instância e a lista abre outra: é o token de outra instância", async () => {
    const { fetch } = fetchPorRota(
      DNS_EMPRESA,
      RAIZ,
      [/connectionState\/nina$/, EVO_401],
      [/fetchInstances$/, { status: 200, corpo: [{ name: "atendimento", token: TOKEN_DE_OUTRA }] }],
    );
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d.chave).toBe("abre_outras");
    expect(d.instancia.situacao).toBe("existe");
    expect(d.outras).toEqual(["atendimento"]);
    semSegredo(d);
  });

  it("recusada: nem a instância nem a lista abrem", async () => {
    const { fetch } = fetchPorRota(
      DNS_EMPRESA,
      RAIZ,
      [/connectionState/, EVO_401],
      [/fetchInstances$/, EVO_401],
    );
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d.chave).toBe("recusada");
    expect(d.instancia.situacao).toBe("existe");
    semSegredo(d);
  });

  it("um 401 ou 404 com o error certo e outra mensagem é de proxy: não conclui nada", async () => {
    const PROXY_401: Resposta = { status: 401, corpo: { status: 401, error: "Unauthorized", response: { message: "Missing authorization header" } } };
    const ROTA_404: Resposta = { status: 404, corpo: { status: 404, error: "Not Found", response: { message: ["Route does not exist"] } } };
    // a Evolution recusa a instância (401 dela) e o proxy recusa a lista: não manda trocar a chave
    const lista = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState/, EVO_401], [/fetchInstances$/, PROXY_401]);
    const d1 = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch: lista.fetch });
    expect(d1).toMatchObject({ chave: "nao_sei", instancia: { situacao: "existe" } });
    expect(linhaDoDiagnostico(d1)).toBeNull();
    // na instância
    for (const estado of [PROXY_401, ROTA_404]) {
      const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState/, estado], [/fetchInstances$/, { status: 200, corpo: [] }]);
      const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
      expect(d, JSON.stringify(estado)).toMatchObject({ chave: "nao_sei", instancia: { situacao: "nao_sei" } });
    }
  });

  it("raiz com versão e nome de cliente, sem a frase da Evolution: não é ela, e a chave não vai", async () => {
    const PAINEL = { status: 200, version: "1.0.0", clientName: "painel_generico", message: "ok" };
    const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, [/^https:\/\/evolution\.empresa\.com\.br\/$/, { status: 200, corpo: PAINEL }]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d).toMatchObject({ servidor: "outro", chave: "nao_testada" });
    expect(chamadas.every((c) => c.apikey === null)).toBe(true);
    expect(chamadas.filter(fora)).toHaveLength(1);
  });

  it("a raiz se reconhece pelo formato inteiro da Evolution (1.8 e 2.3); qualquer variação é outro, e a chave não vai", async () => {
    const RAIZ_18 = {
      status: 200,
      message: "Welcome to the Evolution API, it is working!",
      version: "1.8.2",
      swagger: "https://evolution.empresa.com.br/docs",
      documentation: "https://doc.evolution-api.com",
    };
    const { fetch } = fetchPorRota(DNS_EMPRESA, [/^https:\/\/evolution\.empresa\.com\.br\/$/, { status: 200, corpo: RAIZ_18 }]);
    expect(await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: "" }, { fetch })).toMatchObject({ servidor: "evolution", versao: "1.8.2" });
    // uma versão comprida demais não vai ao modelo, mas a Evolution está lá
    const longa = fetchPorRota(DNS_EMPRESA, [/^https:\/\/evolution\.empresa\.com\.br\/$/, { status: 200, corpo: { ...RAIZ_18, version: "1".repeat(21) } }]);
    expect(await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: "" }, { fetch: longa.fetch })).toMatchObject({ servidor: "evolution", versao: null });

    const quase: Resposta[] = [
      // outra frase que começa igual
      { status: 200, corpo: { ...RAIZ_EVOLUTION, message: "Welcome to the Evolution API documentation" } },
      { status: 200, corpo: { ...RAIZ_EVOLUTION, message: "Welcome to the Evolution API, it is working! (cache)" } },
      { status: 200, corpo: { ...RAIZ_EVOLUTION, message: "welcome to the evolution api, it is working!" } },
      // o HTTP, o status do corpo ou a versão fora do formato
      { status: 201, corpo: RAIZ_EVOLUTION },
      { status: 200, corpo: { ...RAIZ_EVOLUTION, status: "200" } },
      { status: 200, corpo: { message: RAIZ_EVOLUTION.message, version: "2.3.8" } },
      { status: 200, corpo: { ...RAIZ_EVOLUTION, version: 238 } },
      { status: 200, corpo: { status: 200, message: RAIZ_EVOLUTION.message } },
      { status: 200, corpo: [RAIZ_EVOLUTION] },
    ];
    for (const raiz of quase) {
      const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, [/^https:\/\/evolution\.empresa\.com\.br\/$/, raiz]);
      const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
      expect(d, JSON.stringify(raiz)).toMatchObject({ servidor: "outro", versao: null, chave: "nao_testada" });
      expect(chamadas.every((c) => c.apikey === null)).toBe(true);
      expect(chamadas.filter(fora)).toHaveLength(1);
    }
  });

  it("a recusa de um proxy em JSON parecido com o da Evolution também não conclui nada", async () => {
    const PROXY_JSON_403: Resposta = { status: 403, corpo: { status: 403, error: "Forbidden", response: { reason: "Policy denied" } } };
    const PROXY_JSON_401: Resposta = { status: 401, corpo: { status: 401, error: "Unauthorized", response: {} } };
    const EVO_403: Resposta = { status: 403, corpo: { status: 403, error: "Forbidden", response: { message: ["x"] } } };
    // a Evolution recusa a instância (401 dela) e o proxy barra a lista: não diz que a chave foi recusada
    for (const lista of [PROXY_JSON_403, PROXY_JSON_401, EVO_403]) {
      const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState/, EVO_401], [/fetchInstances$/, lista]);
      const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
      expect(d, JSON.stringify(lista)).toMatchObject({ chave: "nao_sei", instancia: { situacao: "existe" } });
      expect(linhaDoDiagnostico(d), JSON.stringify(lista)).toBeNull();
    }
    // na instância, um 403 (nem o da Evolution) ou um 401 sem a mensagem não dizem que ela existe
    for (const estado of [PROXY_JSON_403, PROXY_JSON_401, EVO_403]) {
      const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState/, estado], [/fetchInstances$/, { status: 200, corpo: [{ name: "atendimento" }] }]);
      const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
      expect(d, JSON.stringify(estado)).toMatchObject({ chave: "nao_sei", instancia: { situacao: "nao_sei" } });
    }
    // um 404 com o texto, mas fora do formato da Evolution
    const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState/, { status: 404, corpo: { message: "instance does not exist" } }]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d).toMatchObject({ chave: "nao_sei", instancia: { situacao: "nao_sei" } });
  });

  it("a recusa de um proxy (401/403 sem o erro da Evolution) não conclui nada da chave", async () => {
    const PROXY_403: Resposta = { status: 403, corpo: "<html><h1>403 Forbidden</h1>nginx</html>" };
    for (const recusa of [PROXY_403, { status: 401, corpo: { message: "Unauthorized" } }, { status: 401 }] as const) {
      // o proxy barra a instância: não diz que a instância existe nem que a chave é de outra
      const naInstancia = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState/, recusa], [/fetchInstances$/, { status: 200, corpo: [{ name: "atendimento" }] }]);
      const d1 = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch: naInstancia.fetch });
      expect(d1, JSON.stringify(recusa)).toMatchObject({ chave: "nao_sei", instancia: { situacao: "nao_sei" }, outras: [] });
      expect(naInstancia.chamadas.some((c) => c.url.endsWith("fetchInstances")), JSON.stringify(recusa)).toBe(false);
      // o proxy barra a lista: não diz que a chave foi recusada
      const naLista = fetchPorRota(DNS_EMPRESA, RAIZ, NAO_EXISTE, [/fetchInstances$/, recusa]);
      const d2 = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch: naLista.fetch });
      expect(d2, JSON.stringify(recusa)).toMatchObject({ chave: "nao_sei", instancia: { situacao: "nao_existe" } });
      expect(linhaDoDiagnostico(d1), JSON.stringify(recusa)).toBeNull();
      expect(linhaDoDiagnostico(d2), JSON.stringify(recusa)).toBeNull();
    }
  });

  it("lista que não é lista, erro 5xx ou queda: não conclui", async () => {
    for (const lista of [{ status: 200, corpo: { erro: "x" } }, { status: 500, corpo: "" }, "rede"] as const) {
      const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState/, EVO_401], [/fetchInstances$/, lista]);
      const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
      expect(d.chave).toBe("nao_sei");
    }
  });

  it("limita os nomes a 10 e tira o nome pedido", async () => {
    const muitas = Array.from({ length: 15 }, (_, i) => ({ name: `inst${i}` }));
    const { fetch } = fetchPorRota(
      DNS_EMPRESA,
      RAIZ,
      [/connectionState/, EVO_401],
      [/fetchInstances$/, { status: 200, corpo: [{ name: "nina" }, ...muitas] }],
    );
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d.outras).toHaveLength(10);
    expect(d.outras).not.toContain("nina");
  });

  it("a resposta é lida como veio: uma chave igual a um valor (\"open\") não muda o estado", async () => {
    const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState\/nina$/, { status: 200, corpo: { instance: { instanceName: "nina", state: "open" } } }]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: "open" }, { fetch });
    expect(d.chave).toBe("abre_instancia");
    expect(d.instancia.situacao).toBe("conectada");
  });

  it("um nome de instância que contém a chave não volta", async () => {
    const { fetch } = fetchPorRota(
      DNS_EMPRESA,
      RAIZ,
      [/connectionState/, EVO_401],
      [/fetchInstances$/, { status: 200, corpo: [{ name: `copia-${CHAVE}` }, { name: "atendimento" }] }],
    );
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d.outras).toEqual(["atendimento"]);
    semSegredo(d);
  });

  it("um nome que repete a chave em outra caixa também sai, e sem outro nome não há abre_outras vazio", async () => {
    const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, NAO_EXISTE, [/fetchInstances$/, { status: 200, corpo: [{ name: CHAVE.toUpperCase() }] }]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d).toMatchObject({ chave: "nao_sei", outras: [] });
    expect(JSON.stringify(d).toLowerCase()).not.toContain(CHAVE.toLowerCase());
  });

  it("a chave colada no nome da instância: o nome sai do resultado, mas o fato de não ser o padrão fica", async () => {
    const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState/, EVO_401], [/fetchInstances$/, EVO_401]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: "VENDAS", instanceName: "VENDAS" }, { fetch });
    expect(d).toMatchObject({ chave: "nao_testada", instancia: { nome: "", situacao: "nao_sei" }, instanciaPadrao: false });
    expect(lerContextoAjuda({ etapa: "conexao", gateway: "evolution", diagnostico: d })!.diagnostico).toMatchObject({ instancia_padrao: false });
    // o nome padrão, digitado ou vazio
    for (const instanceName of ["", "nina", undefined]) {
      const entrada = { serverUrl: "", apiKey: "x", ...(instanceName === undefined ? {} : { instanceName }) };
      expect((await diagnosticarEvolution(entrada)).instanciaPadrao).toBe(true);
    }
  });

  it("servidor que não é Evolution (ou que redireciona): não manda a chave", async () => {
    for (const raiz of [{ status: 200, corpo: "<html>site</html>" }, { status: 301, corpo: "" }] as const) {
      const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, [/^https:\/\/evolution\.empresa\.com\.br\/$/, raiz]);
      const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
      expect(d.servidor).toBe("outro");
      expect(d.chave).toBe("nao_testada");
      expect(chamadas.every((c) => c.apikey === null)).toBe(true);
    }
  });

  it("corpo maior que o teto: não lê e não confirma a Evolution", async () => {
    const enorme = { ...RAIZ_EVOLUTION, sobra: "x".repeat(MAX_CORPO + 10) };
    const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, [/^https:\/\/evolution\.empresa\.com\.br\/$/, { status: 200, corpo: enorme }]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d.servidor).toBe("outro");
    expect(chamadas.every((c) => c.apikey === null)).toBe(true);
  });

  // o portão da licença da 2.4 (src/licensing/runtime.ts): a raiz passa, as outras rotas recebem isto
  const LICENCA = {
    status: 503,
    corpo: { error: "service not activated", code: "LICENSE_REQUIRED", register_url: "https://evolution.empresa.com.br/manager/login", instance_id: "i", docs_url: "d", message: "m" },
  } as const;

  it("licença pendente: a raiz responde, a rota da chave dá o portão da licença, e a chave não é julgada", async () => {
    const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState\/nina$/, LICENCA]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d).toMatchObject({ servidor: "licenca", temHttps: true, chave: "nao_sei", instancia: { situacao: "nao_sei" } });
    expect(chamadas.some((c) => c.url.includes("fetchInstances"))).toBe(false);
  });

  it("licença pendente na raiz (proxy que reescreve o caminho): a chave não vai", async () => {
    const { fetch, chamadas } = fetchPorRota(DNS_EMPRESA, [/^https:\/\/evolution\.empresa\.com\.br\/$/, LICENCA]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d).toMatchObject({ servidor: "licenca", chave: "nao_testada" });
    expect(chamadas.every((c) => c.apikey === null)).toBe(true);
  });

  it("LICENSE_REQUIRED fora do formato do portão não é licença", async () => {
    const quase = [
      { status: 403, corpo: { error: "LICENSE_REQUIRED" } },
      { status: 503, corpo: { error: "service not activated", code: "OUTRO" } },
      { status: 503, corpo: { error: "x", code: "LICENSE_REQUIRED" } },
      { status: 200, corpo: { ...RAIZ_EVOLUTION, aviso: "LICENSE_REQUIRED" } },
      { status: 503, corpo: "LICENSE_REQUIRED service not activated" },
      { status: 200, corpo: { error: "service not activated", code: "LICENSE_REQUIRED" } },
    ];
    for (const raiz of quase) {
      const { fetch } = fetchPorRota(DNS_EMPRESA, [/^https:\/\/evolution\.empresa\.com\.br\/$/, raiz], [/connectionState\/nina$/, EVO_401], [/fetchInstances$/, EVO_401]);
      const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
      expect(d.servidor, JSON.stringify(raiz)).not.toBe("licenca");
    }
    // na rota da chave, o mesmo: 503 de outro formato não diz nada
    const { fetch } = fetchPorRota(DNS_EMPRESA, RAIZ, [/connectionState\/nina$/, { status: 503, corpo: { error: "LICENSE_REQUIRED" } }]);
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch });
    expect(d).toMatchObject({ servidor: "evolution", chave: "nao_sei" });
  });

  it("servidor pendurado: o prazo corta e o diagnóstico volta mesmo assim", async () => {
    const { fetch } = fetchPorRota(DNS_EMPRESA, [/type=AAAA$/, SEM_AAAA], [/./, "pendurado"]);
    const inicio = Date.now();
    const d = await diagnosticarEvolution({ serverUrl: URL_OK, apiKey: CHAVE }, { fetch, prazoMs: 60 });
    expect(Date.now() - inicio).toBeLessThan(1_000);
    expect(d.servidor).toBe("demorou");
    expect(d.chave).toBe("nao_testada");
  });
});

describe("a conta do pedido de diagnóstico", () => {
  const CAMPOS = { serverUrl: "https://evo.exemplo.com", apiKey: "k", instanceName: "nina" };

  it("a conta é obrigatória na entrada, como texto curto", () => {
    expect(lerEntradaDiagnostico({ ...CAMPOS, conta: "m1" })).toEqual({ ...CAMPOS, conta: "m1" });
    expect(() => lerEntradaDiagnostico(CAMPOS)).toThrow(/conta/);
    expect(() => lerEntradaDiagnostico({ ...CAMPOS, conta: null })).toThrow(/conta/);
    expect(() => lerEntradaDiagnostico({ ...CAMPOS, conta: "" })).toThrow(/conta/);
    expect(() => lerEntradaDiagnostico({ ...CAMPOS, conta: 1 })).toThrow(/conta/);
    expect(() => lerEntradaDiagnostico({ ...CAMPOS, conta: "m".repeat(101) })).toThrow(/conta/);
  });

  it("a sessão é de outra conta: recusa; a mesma passa; sem conta no pedido ou com falha ao ler, recusa", async () => {
    const membro = (id: string | null, erro = false) =>
      criarClienteFalso({
        consulta: (c) =>
          c.tabela === "membros" ? (erro ? { data: null, error: { message: "x" } } : { data: id ? { id } : null, error: null }) : undefined,
      });
    expect(await contaDoPedidoConfere(membro("m1").cliente as never, "u1", "m1")).toBe(true);
    expect(await contaDoPedidoConfere(membro("m2").cliente as never, "u1", "m1")).toBe(false);
    expect(await contaDoPedidoConfere(membro(null).cliente as never, "u1", "m1")).toBe(false);
    expect(await contaDoPedidoConfere(membro("m1", true).cliente as never, "u1", "m1")).toBe(false);
    const semLer = membro("m1");
    expect(await contaDoPedidoConfere(semLer.cliente as never, "u1", null)).toBe(false);
    expect(await contaDoPedidoConfere(semLer.cliente as never, "u1", "")).toBe(false);
    expect(semLer.consultas).toHaveLength(0);
  });
});
