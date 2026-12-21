import { describe, expect, it } from "vitest";

import { CHAVE_APAGADA, filtrarSegredos } from "./segredos";

describe("filtrarSegredos", () => {
  it("apaga a chave global da Evolution colada na pergunta", () => {
    const t = filtrarSegredos("minha chave é T3sTeVoLuTi0nGl0b4lK3yF4k3xYz9Q e não conecta");
    expect(t).toBe(`minha chave é ${CHAVE_APAGADA} e não conecta`);
  });

  it("apaga o token de instância (UUID), com ou sem hífen", () => {
    expect(filtrarSegredos("token 0F1E2D3C-4B5A-4C6D-8E7F-0123456789AB")).toBe(`token ${CHAVE_APAGADA}`);
    expect(filtrarSegredos("token 0f1e2d3c4b5a4c6d8e7f0123456789ab.")).toBe(`token ${CHAVE_APAGADA}.`);
  });

  it("apaga as chaves com prefixo conhecido", () => {
    for (const chave of [
      "sk-proj-abcdEFGH1234ijklMNOP5678",
      "sk-ant-api03-abcdefghij",
      "sk_live_abcdefghijk",
      "EAAGabcdefghijklmnopqrstuvwxyz0123",
      "AIzaSyAbcdefghijklmnopqrstuvw",
    ]) {
      expect(filtrarSegredos(`a chave ${chave} ok`)).toBe(`a chave ${CHAVE_APAGADA} ok`);
    }
  });

  it("mantém o que não é chave: URL, IP, porta, palavra comprida, número comprido", () => {
    const texto =
      "Colei http://203.0.113.45:32768/ e https://evolution.empresa.com.br/manager; anticonstitucionalissimamente; CNPJ 12345678000190123456789";
    expect(filtrarSegredos(texto)).toBe(texto);
  });

  it("apaga o valor depois de um rótulo de segredo, mesmo curto e sem cara de chave", () => {
    expect(filtrarSegredos("apikey: nina2024 e não vai")).toBe(`apikey: ${CHAVE_APAGADA} e não vai`);
    expect(filtrarSegredos("AUTHENTICATION_API_KEY=minhasenha")).toBe(`AUTHENTICATION_API_KEY=${CHAVE_APAGADA}`);
    expect(filtrarSegredos('a senha = "abcd"')).toBe(`a senha = "${CHAVE_APAGADA}"`);
    expect(filtrarSegredos("Chave global: evolucao")).toBe(`Chave global: ${CHAVE_APAGADA}`);
    expect(filtrarSegredos("o token é minhaInst4ncia")).toBe(`o token é ${CHAVE_APAGADA}`);
  });

  it("com '=' ou entre aspas, qualquer tamanho sai", () => {
    expect(filtrarSegredos('Senha="abc"')).toBe(`Senha="${CHAVE_APAGADA}"`);
    expect(filtrarSegredos("senha=x e deu erro")).toBe(`senha=${CHAVE_APAGADA} e deu erro`);
    expect(filtrarSegredos("token: 'ab'")).toBe(`token: '${CHAVE_APAGADA}'`);
    // entre aspas, tudo o que está dentro, com espaço
    expect(filtrarSegredos('Senha="lua azul" e deu erro')).toBe(`Senha="${CHAVE_APAGADA}" e deu erro`);
    expect(filtrarSegredos("chave: 'minha chave secreta'")).toBe(`chave: '${CHAVE_APAGADA}'`);
    // com "=", até um valor só de símbolos
    expect(filtrarSegredos("senha=!!!")).toBe(`senha=${CHAVE_APAGADA}`);
    expect(filtrarSegredos("senha=#$%& e não foi")).toBe(`senha=${CHAVE_APAGADA} e não foi`);
    // a aspa que fecha é a mesma que abriu: o apóstrofo dentro não corta o valor
    expect(filtrarSegredos(`Senha="casa d'água" e deu erro`)).toBe(`Senha="${CHAVE_APAGADA}" e deu erro`);
    expect(filtrarSegredos("senha: 'casa d'água' e deu erro")).toBe(`senha: '${CHAVE_APAGADA}' e deu erro`);
    expect(filtrarSegredos("senha=`minha senha`")).toBe(`senha=\`${CHAVE_APAGADA}\``);
    // aspas tipográficas (o celular e o Word trocam as retas por elas)
    expect(filtrarSegredos("Senha: \u2018casa verde\u2019 ok")).toBe(`Senha: \u2018${CHAVE_APAGADA}\u2019 ok`);
    expect(filtrarSegredos("Senha: \u201ccasa verde\u201d ok")).toBe(`Senha: \u201c${CHAVE_APAGADA}\u201d ok`);
    expect(filtrarSegredos("senha=\u201eabc def\u201c")).toBe(`senha=\u201e${CHAVE_APAGADA}\u201c`);
    expect(filtrarSegredos("senha: \u00ababc def\u00bb")).toBe(`senha: \u00ab${CHAVE_APAGADA}\u00bb`);
    expect(filtrarSegredos("senha: \u2018casa d\u2019\u00e1gua\u2019 fim")).toBe(`senha: \u2018${CHAVE_APAGADA}\u2019 fim`);
    // o marcador com mais texto colado sai inteiro; o marcador sozinho fica
    expect(filtrarSegredos("senha=[chave apagada]verde")).toBe(`senha=${CHAVE_APAGADA}`);
    expect(filtrarSegredos("Chave: [chave apagada]x e mais")).toBe(`Chave: ${CHAVE_APAGADA} e mais`);
    expect(filtrarSegredos("o token é [chave apagada]123")).toBe(`o token é ${CHAVE_APAGADA}`);
    expect(filtrarSegredos("Chave: [chave apagada].")).toBe(`Chave: ${CHAVE_APAGADA}.`);
    // um valor que só começa como o marcador não passa por ele
    expect(filtrarSegredos('Senha="[chave verde]"')).toBe(`Senha="${CHAVE_APAGADA}"`);
    expect(filtrarSegredos("senha=[chaveVerde]")).toBe(`senha=${CHAVE_APAGADA}`);
    // a aspa aberta e não fechada não esconde o valor
    expect(filtrarSegredos('senha="abc deu erro')).toBe(`senha="${CHAVE_APAGADA} deu erro`);
    // com ':' e sem aspas, menos de 4 fica (seria pedaço da frase)
    expect(filtrarSegredos("Senha: sim.")).toBe("Senha: sim.");
  });

  it("rótulo com ':' seguido de pergunta: a pergunta fica", () => {
    for (const texto of [
      "Chave: onde encontro a global?",
      "Token: Qual é o certo?",
      "Senha: preciso trocar depois?",
      "API key: tem que ser a global mesmo?",
      "Chave: usar?",
      "Chave: qual?!",
      "Senha: trocar ?",
    ]) {
      expect(filtrarSegredos(texto), texto).toBe(texto);
    }
    // o valor que fecha a frase ou tem cara de segredo sai
    expect(filtrarSegredos("Senha: abcdef, e deu erro")).toBe(`Senha: ${CHAVE_APAGADA}, e deu erro`);
    expect(filtrarSegredos("token: MinhaInstancia deu erro")).toBe(`token: ${CHAVE_APAGADA} deu erro`);
    expect(filtrarSegredos("Senha: abcdef.")).toBe(`Senha: ${CHAVE_APAGADA}.`);
    // com cara de segredo, mesmo antes da interrogação (que fica)
    expect(filtrarSegredos("Senha: abc123?")).toBe(`Senha: ${CHAVE_APAGADA}?`);
  });

  it("rótulo com 'é' só apaga o que tem algarismo: a pergunta continua fazendo sentido", () => {
    const texto = "a chave é global ou da instância? o token é diferente?";
    expect(filtrarSegredos(texto)).toBe(texto);
    expect(filtrarSegredos("a senha é \u201cglobal\u201d?")).toBe("a senha é \u201cglobal\u201d?");
    // menos de 6, com aspas ou não, é pedaço da frase ("a versão é v2")
    expect(filtrarSegredos("o token é v2 ou v1?")).toBe("o token é v2 ou v1?");
    expect(filtrarSegredos('a chave é "v2"?')).toBe('a chave é "v2"?');
  });

  it("rótulo com 'é' e aspas (retas ou tipográficas): o valor inteiro sai, com espaço, se tiver algarismo", () => {
    expect(filtrarSegredos("senha é \u201ccasa verde7\u201d")).toBe(`senha é \u201c${CHAVE_APAGADA}\u201d`);
    expect(filtrarSegredos('a senha é "casa verde7" e deu erro')).toBe(`a senha é "${CHAVE_APAGADA}" e deu erro`);
    expect(filtrarSegredos("o token é 'abc 123x' e não foi")).toBe(`o token é '${CHAVE_APAGADA}' e não foi`);
    expect(filtrarSegredos("a chave é \u00abminha chave 2024\u00bb")).toBe(`a chave é \u00ab${CHAVE_APAGADA}\u00bb`);
    // o algarismo pode estar em qualquer palavra do valor
    expect(filtrarSegredos("senha é \u20187 casas verdes\u2019")).toBe(`senha é \u2018${CHAVE_APAGADA}\u2019`);
  });

  it("entre aspas, o valor sai inteiro, de qualquer tamanho (a pergunta vai até 500)", () => {
    const longo = Array.from({ length: 60 }, (_, i) => `parte${i}`).join(" ");
    expect(longo.length).toBeGreaterThan(200);
    expect(filtrarSegredos(`Senha="${longo}" e deu erro`)).toBe(`Senha="${CHAVE_APAGADA}" e deu erro`);
    expect(filtrarSegredos(`senha é \u201c${longo}\u201d`)).toBe(`senha é \u201c${CHAVE_APAGADA}\u201d`);
    expect(filtrarSegredos(`token: '${longo}'`)).toBe(`token: '${CHAVE_APAGADA}'`);
  });

  it("entre aspas, a quebra de linha e a aspa escapada com barra (JSON) não cortam o valor", () => {
    expect(filtrarSegredos("senha é \u201ccasa\nverde7\u201d fim")).toBe(`senha é \u201c${CHAVE_APAGADA}\u201d fim`);
    expect(filtrarSegredos('Senha: "casa\nverde" e deu erro')).toBe(`Senha: "${CHAVE_APAGADA}" e deu erro`);
    expect(filtrarSegredos("senha='lua\r\nazul'")).toBe(`senha='${CHAVE_APAGADA}'`);
    expect(filtrarSegredos('{"password":"casa \\"verde\\"7"}')).toBe(`{"password":"${CHAVE_APAGADA}"}`);
    expect(filtrarSegredos("{'token': 'lua \\'azul\\' 9'}")).toBe(`{'token': '${CHAVE_APAGADA}'}`);
    // a barra escapada antes da aspa não a escapa: a aspa fecha ali
    expect(filtrarSegredos('token: "a\\\\" e mais "b"')).toBe(`token: "${CHAVE_APAGADA}" e mais "b"`);
  });

  it("o rótulo entre aspas, como no JSON, também vale", () => {
    expect(filtrarSegredos('{"password": "casa verde"}')).toBe(`{"password": "${CHAVE_APAGADA}"}`);
    expect(filtrarSegredos('{"apiKey":"abc"}')).toBe(`{"apiKey":"${CHAVE_APAGADA}"}`);
    expect(filtrarSegredos("{'token': 'lua azul', 'url': 'x'}")).toBe(`{'token': '${CHAVE_APAGADA}', 'url': 'x'}`);
    expect(filtrarSegredos("\u201csenha\u201d: \u201ccasa verde\u201d")).toBe(`\u201csenha\u201d: \u201c${CHAVE_APAGADA}\u201d`);
    expect(filtrarSegredos('"AUTHENTICATION_API_KEY": "lua"')).toBe(`"AUTHENTICATION_API_KEY": "${CHAVE_APAGADA}"`);
  });

  it("filtrar duas vezes (a tela e o servidor) dá o mesmo texto", () => {
    for (const t of [
      "apikey: nina2024",
      "senha=abcd1234 e a chave é T3sTeVoLuTi0nGl0b4lK3yF4k3xYz9Q",
      "token 0f1e2d3c4b5a4c6d8e7f0123456789ab",
      'Senha="lua azul"',
      "senha=!!!",
      'o token é "abc123x"',
      `Senha="casa d'água"`,
      'Senha="[chave verde]"',
      "senha=[chaveVerde] e mais",
      "Senha: \u2018casa verde\u2019",
      "senha=[chave apagada]verde",
      "o token é [chave apagada]123",
      "senha é \u201ccasa verde7\u201d",
      '{"password": "casa verde"}',
      '{"password":"casa \\"verde\\"7"}',
      "senha é \u201ccasa\nverde7\u201d",
    ]) {
      const uma = filtrarSegredos(t);
      expect(filtrarSegredos(uma)).toBe(uma);
    }
  });
});
