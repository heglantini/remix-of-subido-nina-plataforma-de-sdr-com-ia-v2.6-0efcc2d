import { expect, it, vi } from "vitest";
import { abrirTelefoneWeb, conferirRamal, ramalSemDesvio } from "./ramal-zadarma";

const conta = { chave: "chave-teste", segredo: "segredo-teste" };
const nina = "123456-100";
const login = "123456-102";
const dominio = "app.example.com";
const pbx = { pbx_id: 123456, numbers: [100, "102"] };
const desvio = { pbx_id: "123456", pbx_name: "102", current_status: "off" };
const web = { is_exists: true, domains: [dominio] };

function simular(...respostas: object[]) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
    const resposta = respostas.shift();
    if (!resposta) throw new Error();
    return resposta instanceof Response
      ? resposta
      : Response.json({ status: "success", ...resposta });
  });
  return { fetch };
}

it("assina o caminho sem query e consulta só o destino para desvio", async () => {
  const op = simular(pbx, desvio, web);
  expect(await conferirRamal(conta, nina, "102", dominio, op)).toBe("ok");
  expect(op.fetch.mock.calls.map(([url]) => url)).toEqual([
    "https://api.zadarma.com/v1/pbx/internal/",
    "https://api.zadarma.com/v1/pbx/redirection/?pbx_number=102",
    "https://api.zadarma.com/v1/webrtc/",
  ]);
  // Vetores gerados separadamente com hashlib, hmac e base64 do Python.
  expect(op.fetch.mock.calls[0]![1]?.headers).toEqual({
    Authorization: "chave-teste:MTFmYjU3MDJmM2NhYWI2MDk4ZjUwMWJhMDNkMWNkMDI1MDlhYWQ2MA==",
  });
  for (const [, init] of op.fetch.mock.calls) {
    expect(init).toMatchObject({ method: "GET", redirect: "manual", cache: "no-store" });
    expect(init?.signal).toBe(op.fetch.mock.calls[0]![1]?.signal);
  }
});

it("assina sip com o login completo e entrega só a chave temporária", async () => {
  const op = simular({ key: "temporaria" });
  expect(await abrirTelefoneWeb(conta, login, op)).toBe("temporaria");
  expect(op.fetch.mock.calls[0]![0]).toBe(
    "https://api.zadarma.com/v1/webrtc/get_key/?sip=123456-102",
  );
  expect(op.fetch.mock.calls[0]![1]?.headers).toEqual({
    Authorization: "chave-teste:NzU0ZDk2NzViODcxY2JjYjM1NjQzMTdlNmY1MWMyMzQ4MDYzYjk0ZQ==",
  });
});

it("exige dois ramais distintos e presentes na mesma central", async () => {
  for (const ramal of ["100", nina, "987654-102", "102&sip=100"]) {
    const op = simular();
    expect(await conferirRamal(conta, nina, ramal, dominio, op)).toBe("ramal");
    expect(op.fetch).not.toHaveBeenCalled();
  }
  for (const numbers of [[100], [102], [[100], 102]]) {
    expect(await conferirRamal(conta, nina, login, dominio, simular({ ...pbx, numbers }))).toBe(
      "ramal",
    );
  }
  expect(await conferirRamal(conta, nina, login, dominio, simular({ ...pbx, pbx_id: 9 }))).toBe(
    "conta",
  );
});

it("exige integração ativa e domínio exato", async () => {
  for (const dados of [
    { ...web, is_exists: false },
    { ...web, domains: ["*.example.com", dominio + ".org", "example.com"] },
  ]) {
    expect(await conferirRamal(conta, nina, login, dominio, simular(pbx, desvio, dados))).toBe(
      "dominio",
    );
  }
});

it("o telefone web recebe por push e só consulta o desvio do ramal da equipe", async () => {
  const op = simular(desvio);
  expect(await ramalSemDesvio(conta, login, op)).toBe(true);
  expect(op.fetch.mock.calls.map(([url]) => url)).toEqual([
    "https://api.zadarma.com/v1/pbx/redirection/?pbx_number=102",
  ]);
  expect(await ramalSemDesvio(conta, "102", op)).toBe(false);
  expect(await ramalSemDesvio(conta, login, simular({ ...desvio, pbx_id: 42 }))).toBe(false);
});

it("bloqueia desvio ativo, desconhecido ou de outro ramal", async () => {
  for (const dados of [{ current_status: "on" }, { current_status: false }, { pbx_name: "100" }]) {
    expect(await ramalSemDesvio(conta, login, simular({ ...desvio, ...dados }))).toBe(false);
  }
  expect(
    await conferirRamal(
      conta,
      nina,
      login,
      dominio,
      simular(pbx, { ...desvio, current_status: "on" }),
    ),
  ).toBe("ramal");
});

it("falha sem expor erros, respostas inválidas ou credenciais", async () => {
  for (const key of ["", " ", 1, conta.chave, conta.segredo]) {
    expect(await abrirTelefoneWeb(conta, login, simular({ key }))).toBeNull();
  }
  for (const status of [302, 401, 403, 429, 500]) {
    const op = simular(new Response(conta.segredo, { status }));
    expect(await conferirRamal(conta, nina, login, dominio, op)).toBe(
      [401, 403].includes(status) ? "conta" : "indisponivel",
    );
  }
  expect(await abrirTelefoneWeb(conta, login, simular({ status: "error", key: "eco" }))).toBeNull();
  expect(await ramalSemDesvio(conta, login, simular(new Response("invalido")))).toBe(false);
  expect(
    await abrirTelefoneWeb(conta, login, {
      fetch: async () => {
        throw new Error(conta.segredo);
      },
    }),
  ).toBeNull();
});

it("aborta quando o prazo termina", async () => {
  expect(
    await ramalSemDesvio(conta, login, {
      prazoMs: 5,
      fetch: (_, init) =>
        new Promise((_, rejeitar) => init?.signal?.addEventListener("abort", () => rejeitar())),
    }),
  ).toBe(false);
});
