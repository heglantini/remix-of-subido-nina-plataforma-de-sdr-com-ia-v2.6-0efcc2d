import { describe, expect, it } from "vitest";

import type { DiagnosticoEvolution } from "@/features/servidor/diagnostico-evolution";

import { avisoDoEndereco, linhaDoDiagnostico } from "./diagnosticoNaTela";

function diag(extra: Partial<DiagnosticoEvolution> = {}): DiagnosticoEvolution {
  return {
    endereco: "ok",
    host: "evo.exemplo.com.br",
    ehIp: false,
    nomeDoIp: null,
    provedor: null,
    pista: null,
    servidor: "evolution",
    versao: "2.3.8",
    temHttps: true,
    chave: "abre_instancia",
    instancia: { nome: "nina", situacao: "conectada" },
    instanciaPadrao: true,
    outras: [],
    ...extra,
  };
}

describe("linhaDoDiagnostico", () => {
  it("IP (o caso da Hostinger pelo Docker): o https precisa de um domínio, e onde o servidor parece estar", () => {
    // como o diagnóstico devolve um IP: nunca chamado, servidor "nao_testado"
    for (const endereco of ["sem_https", "ok", "sem_protocolo"] as const) {
      const l = linhaDoDiagnostico(diag({ endereco, ehIp: true, provedor: "hostinger", servidor: "nao_testado", temHttps: false, chave: "nao_testada" }));
      expect(l?.campo, endereco).toBe("serverUrl");
      expect(l?.texto, endereco).toContain("(IP) não serve");
      expect(l?.texto, endereco).toContain("domínio");
      expect(l?.texto, endereco).toContain("Hostinger");
      // nunca diz que o servidor está fora do ar: ele não foi chamado
      expect(l?.texto, endereco).not.toContain("não respondeu");
    }
  });

  it("http digitado num nome: o mesmo nome em https responde (troca o começo) ou não abre em https", () => {
    expect(linhaDoDiagnostico(diag({ endereco: "sem_https", temHttps: true }))?.texto).toContain("Troque o começo");
    const semCadeado = linhaDoDiagnostico(diag({ endereco: "sem_https", servidor: "nao_alcancou", temHttps: false, provedor: "easypanel" }));
    expect(semCadeado?.texto).toContain("não abre em https://");
    expect(semCadeado?.texto).toContain("Easypanel");
  });

  it("https que não responde: fala do https, sem afirmar o http", () => {
    const t = linhaDoDiagnostico(diag({ servidor: "nao_alcancou", temHttps: false }))?.texto;
    expect(t).toContain("não respondeu em https://");
    expect(t).not.toContain("só em http://");
  });

  it("chave que abre outras: só afirma 'de outra instância' quando a instância existe", () => {
    expect(linhaDoDiagnostico(diag({ chave: "abre_outras", instancia: { nome: "vendas", situacao: "existe" }, outras: ["outra"] }))?.texto).toContain(
      "outra instância",
    );
    // a instância não existe: a chave pode ser a global, que lista todas
    expect(linhaDoDiagnostico(diag({ chave: "abre_outras", instancia: { nome: "vendas", situacao: "nao_existe" }, outras: ["outra"] }))).toBeNull();
  });

  it("cada trava tem a sua linha, na ordem endereço, servidor, chave", () => {
    expect(linhaDoDiagnostico(diag({ endereco: "rede_interna" }))?.texto).toContain("dentro da sua rede");
    expect(linhaDoDiagnostico(diag({ endereco: "com_senha" }))?.texto).toContain("usuário e senha");
    expect(linhaDoDiagnostico(diag({ servidor: "sem_dns" }))?.texto).toContain("não existe na internet");
    expect(linhaDoDiagnostico(diag({ servidor: "outro" }))?.texto).toContain("outro programa");
    expect(linhaDoDiagnostico(diag({ servidor: "demorou", temHttps: false }))?.texto).toContain("não respondeu");
    expect(linhaDoDiagnostico(diag({ chave: "recusada" }))).toMatchObject({ campo: "apiKey" });
  });

  it("nada a acrescentar: null", () => {
    expect(linhaDoDiagnostico(diag())).toBeNull();
    expect(linhaDoDiagnostico(diag({ endereco: "invalido" }))).toBeNull();
    expect(linhaDoDiagnostico(diag({ chave: "nao_sei", instancia: { nome: "nina", situacao: "nao_sei" } }))).toBeNull();
  });

  it("a linha da tela não leva o host, o nome do IP nem os nomes das instâncias", () => {
    const d = diag({ endereco: "sem_https", host: "203.0.113.9:32768", ehIp: true, nomeDoIp: "srv1.hstgr.cloud", temHttps: false, outras: ["cliente-x"] });
    const t = linhaDoDiagnostico(d)!.texto;
    for (const fora of ["203.0.113.9", "srv1.hstgr.cloud", "cliente-x"]) expect(t).not.toContain(fora);
  });

  it("sem travessão nos textos", () => {
    const casos: Partial<DiagnosticoEvolution>[] = [
      { endereco: "sem_https", temHttps: false, ehIp: true, provedor: "cloudfy" },
      { endereco: "sem_https", servidor: "nao_alcancou", temHttps: false, provedor: "coolify" },
      { servidor: "demorou", temHttps: false },
      { endereco: "rede_interna" },
      { servidor: "sem_dns" },
      { chave: "recusada" },
      { chave: "abre_outras", instancia: { nome: "x", situacao: "existe" } },
    ];
    for (const c of casos) expect(linhaDoDiagnostico(diag(c))?.texto).not.toMatch(/[—–]/);
  });
});

describe("avisoDoEndereco", () => {
  it("avisa o http:// antes do Conectar; o resto passa", () => {
    expect(avisoDoEndereco(" HTTP://1.2.3.4:32768/ ")).toContain("https://");
    expect(avisoDoEndereco("https://evo.exemplo.com.br")).toBeNull();
    expect(avisoDoEndereco("evo.exemplo.com.br")).toBeNull();
    expect(avisoDoEndereco("")).toBeNull();
  });
});
