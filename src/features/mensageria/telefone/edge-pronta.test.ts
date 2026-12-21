// U7 da revisão 3: a linha só aparece quando a nina-worker e a nina-ligacoes publicadas declaram a
// telefonia no GET .../versao, com a conferência guardada por alguns minutos.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Fetch } from "@/features/servidor/http";

import {
  declaraTelefonia,
  edgeProntaParaLinha,
  esquecerConferenciaDaEdge,
  GUARDA_PRONTA_MS,
  GUARDA_VELHA_MS,
  RECURSO_TELEFONIA,
} from "./edge-pronta";
import { abrirTelefone } from "./padrao.server";
import type { PortasTelefone } from "./portas";
import { FUNCOES_VELHAS, MENSAGEM_FUNCOES_VELHAS, TELEFONE_INDISPONIVEL } from "./tipos";

// a fábrica da linha de telefone sem o adaptador real (o caminho destes testes), qualquer que seja o
// valor da constante: o commit de integração só a liga (spec, seção 15.1)
vi.mock("./adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: false }));

const REF = "abcdefghijklmnopqrst";

type Respostas = Record<string, { status: number; corpo: unknown } | "rede">;

function fetchDe(respostas: Respostas) {
  const pedidos: string[] = [];
  const f: Fetch = async (url, init) => {
    pedidos.push(`${init?.method ?? "GET"} ${url}`);
    const funcao = Object.keys(respostas).find((nome) => url.endsWith(`/${nome}/versao`));
    const r = funcao ? respostas[funcao] : { status: 404, corpo: "nao" };
    if (r === "rede" || r === undefined) throw new TypeError("fetch failed");
    return new Response(typeof r.corpo === "string" ? r.corpo : JSON.stringify(r.corpo), {
      status: r.status,
    });
  };
  return { f, pedidos };
}

const nova = (funcao: string) => ({
  status: 200,
  corpo: { funcao, versao: "x", recursos: [RECURSO_TELEFONIA] },
});
const velha = (funcao: string) => ({ status: 200, corpo: { funcao, versao: "x" } });

afterEach(() => esquecerConferenciaDaEdge());

describe("declaraTelefonia", () => {
  it("só com o recurso e o nome da própria função", () => {
    expect(
      declaraTelefonia({ funcao: "nina-worker", recursos: ["telefonia"] }, "nina-worker"),
    ).toBe(true);
    expect(declaraTelefonia({ funcao: "nina-worker", versao: "x" }, "nina-worker")).toBe(false);
    expect(
      declaraTelefonia({ funcao: "nina-ligacoes", recursos: ["telefonia"] }, "nina-worker"),
    ).toBe(false);
    expect(declaraTelefonia({ funcao: "nina-worker", recursos: "telefonia" }, "nina-worker")).toBe(
      false,
    );
    expect(declaraTelefonia(null, "nina-worker")).toBe(false);
    expect(declaraTelefonia([], "nina-worker")).toBe(false);
  });
});

describe("edgeProntaParaLinha", () => {
  it("as duas novas: pronta, com um GET sem credencial em cada função", async () => {
    const { f, pedidos } = fetchDe({
      "nina-worker": nova("nina-worker"),
      "nina-ligacoes": nova("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: f }, 1000)).toBe(true);
    expect(pedidos.sort()).toEqual([
      `GET https://${REF}.supabase.co/functions/v1/nina-ligacoes/versao`,
      `GET https://${REF}.supabase.co/functions/v1/nina-worker/versao`,
    ]);
  });

  it("a implantação parcial (uma nova e outra velha) não está pronta, nos dois sentidos", async () => {
    const a = fetchDe({
      "nina-worker": nova("nina-worker"),
      "nina-ligacoes": velha("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: a.f }, 1000)).toBe(false);
    esquecerConferenciaDaEdge();
    const b = fetchDe({
      "nina-worker": velha("nina-worker"),
      "nina-ligacoes": nova("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: b.f }, 1000)).toBe(false);
  });

  it("a de hoje ({ funcao, versao }) não está pronta", async () => {
    const { f } = fetchDe({
      "nina-worker": velha("nina-worker"),
      "nina-ligacoes": velha("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: f }, 1000)).toBe(false);
  });

  it("status diferente de 200, rede e ref inválido contam como não, sem lançar", async () => {
    const erro = fetchDe({
      "nina-worker": { status: 500, corpo: nova("nina-worker").corpo },
      "nina-ligacoes": nova("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: erro.f }, 1000)).toBe(false);
    esquecerConferenciaDaEdge();
    const rede = fetchDe({ "nina-worker": "rede", "nina-ligacoes": nova("nina-ligacoes") });
    expect(await edgeProntaParaLinha(REF, { fetch: rede.f }, 1000)).toBe(false);
    const nenhum = fetchDe({});
    expect(await edgeProntaParaLinha(null, { fetch: nenhum.f }, 1000)).toBe(false);
    expect(await edgeProntaParaLinha("ref inválido", { fetch: nenhum.f }, 1000)).toBe(false);
    expect(nenhum.pedidos).toEqual([]);
  });

  it("guarda a pronta por GUARDA_PRONTA_MS e a velha por GUARDA_VELHA_MS", async () => {
    const novas = fetchDe({
      "nina-worker": nova("nina-worker"),
      "nina-ligacoes": nova("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: novas.f }, 1000)).toBe(true);
    expect(await edgeProntaParaLinha(REF, { fetch: novas.f }, 1000 + GUARDA_PRONTA_MS - 1)).toBe(
      true,
    );
    expect(novas.pedidos).toHaveLength(2);
    expect(await edgeProntaParaLinha(REF, { fetch: novas.f }, 1000 + GUARDA_PRONTA_MS)).toBe(true);
    expect(novas.pedidos).toHaveLength(4);

    esquecerConferenciaDaEdge();
    const velhas = fetchDe({
      "nina-worker": velha("nina-worker"),
      "nina-ligacoes": velha("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: velhas.f }, 1000)).toBe(false);
    expect(await edgeProntaParaLinha(REF, { fetch: novas.f }, 1000 + GUARDA_VELHA_MS - 1)).toBe(
      false,
    );
    expect(await edgeProntaParaLinha(REF, { fetch: novas.f }, 1000 + GUARDA_VELHA_MS)).toBe(true);
  });

  it("a falha de rede não fica guardada", async () => {
    const rede = fetchDe({ "nina-worker": "rede", "nina-ligacoes": "rede" });
    expect(await edgeProntaParaLinha(REF, { fetch: rede.f }, 1000)).toBe(false);
    const novas = fetchDe({
      "nina-worker": nova("nina-worker"),
      "nina-ligacoes": nova("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: novas.f }, 1001)).toBe(true);
  });

  it("na nina-ligacoes, só a nina-worker (a própria ela conhece)", async () => {
    const { f, pedidos } = fetchDe({
      "nina-worker": nova("nina-worker"),
      "nina-ligacoes": velha("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: f }, 1000, ["nina-worker"])).toBe(true);
    expect(pedidos).toEqual([`GET https://${REF}.supabase.co/functions/v1/nina-worker/versao`]);
    // a guarda das duas é outra: a ligações velha conta
    expect(await edgeProntaParaLinha(REF, { fetch: f }, 1001)).toBe(false);
  });

  it("W6: naHora lê sem a guarda e recusa na falha; a leitura do cartão segue guardada", async () => {
    const novas = fetchDe({
      "nina-worker": nova("nina-worker"),
      "nina-ligacoes": nova("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: novas.f }, 1000)).toBe(true);
    // uma função voltou para a velha depois da conferência guardada
    const voltou = fetchDe({
      "nina-worker": velha("nina-worker"),
      "nina-ligacoes": nova("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: voltou.f }, 1001)).toBe(true);
    expect(voltou.pedidos).toEqual([]);
    expect(await edgeProntaParaLinha(REF, { fetch: voltou.f }, 1002, undefined, true)).toBe(false);
    expect(voltou.pedidos).toHaveLength(2);
    // sem resposta, na hora: recusa (falha fechada)
    const rede = fetchDe({ "nina-worker": "rede", "nina-ligacoes": nova("nina-ligacoes") });
    expect(await edgeProntaParaLinha(REF, { fetch: rede.f }, 1003, undefined, true)).toBe(false);
  });

  it("P2-13: a leitura na hora que falha apaga a pronta guardada; o cartão relê", async () => {
    const novas = fetchDe({
      "nina-worker": nova("nina-worker"),
      "nina-ligacoes": nova("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: novas.f }, 1000)).toBe(true);
    const rede = fetchDe({ "nina-worker": "rede", "nina-ligacoes": "rede" });
    expect(await edgeProntaParaLinha(REF, { fetch: rede.f }, 1001, undefined, true)).toBe(false);
    // o cartão, dentro dos 5 min, não usa mais a pronta: lê de novo (e, sem resposta, não)
    expect(await edgeProntaParaLinha(REF, { fetch: rede.f }, 1002)).toBe(false);
    expect(rede.pedidos).toHaveLength(4);
  });

  it("a guarda é por ref", async () => {
    const novas = fetchDe({
      "nina-worker": nova("nina-worker"),
      "nina-ligacoes": nova("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha(REF, { fetch: novas.f }, 1000)).toBe(true);
    const velhas = fetchDe({
      "nina-worker": velha("nina-worker"),
      "nina-ligacoes": velha("nina-ligacoes"),
    });
    expect(await edgeProntaParaLinha("zyxwvutsrqponmlkjihg", { fetch: velhas.f }, 1001)).toBe(
      false,
    );
  });
});

describe("abrirTelefone", () => {
  const comEdge = (pronta: boolean | "lanca") =>
    ({
      edgePronta: async () => {
        if (pronta === "lanca") throw new Error("x");
        return pronta;
      },
    }) as unknown as PortasTelefone;

  it("sem portas: indisponível, sem motivo (a tela não mostra o telefone)", async () => {
    expect(await abrirTelefone(null)).toEqual(TELEFONE_INDISPONIVEL);
    expect(await abrirTelefone()).toEqual(TELEFONE_INDISPONIVEL);
  });

  it("com a edge velha ou sem resposta: funções desatualizadas, com o texto do cartão", async () => {
    expect(await abrirTelefone(comEdge(false))).toEqual(FUNCOES_VELHAS);
    expect(await abrirTelefone(comEdge("lanca"))).toEqual(FUNCOES_VELHAS);
    expect(FUNCOES_VELHAS).toMatchObject({
      ok: false,
      disponivel: false,
      motivo: "funcoes_velhas",
      mensagem: MENSAGEM_FUNCOES_VELHAS,
    });
    expect(MENSAGEM_FUNCOES_VELHAS).toBe("Atualize as funções do servidor para usar a linha.");
  });

  it("W6: naHora chega à porta; sem ele, a leitura guardada", async () => {
    const pedidos: unknown[] = [];
    const p = {
      edgePronta: async (o?: { naHora?: boolean }) => {
        pedidos.push(o);
        return !o?.naHora;
      },
    } as unknown as PortasTelefone;
    expect((await abrirTelefone(p)).ok).toBe(true);
    expect(await abrirTelefone(p, { naHora: true })).toEqual(FUNCOES_VELHAS);
    expect(pedidos).toEqual([undefined, { naHora: true }]);
  });

  it("com a edge pronta: as portas", async () => {
    const p = comEdge(true);
    expect(await abrirTelefone(p)).toEqual({ ok: true, portas: p });
  });
});

it("a ativação da transferência exige os dois pacotes novos mesmo com a telefonia em cache", async () => {
  const worker = nova("nina-worker");
  const chamadas = nova("nina-ligacoes");
  worker.corpo.recursos.push("transferencia_telefone");
  chamadas.corpo.recursos.push("transferencia_telefone");
  const { f } = fetchDe({ "nina-worker": worker, "nina-ligacoes": chamadas });
  expect(await edgeProntaParaLinha(REF, { fetch: f })).toBe(true);
  expect(await edgeProntaParaLinha(REF, { fetch: f }, Date.now(), undefined, false, true)).toBe(
    false,
  );
  worker.corpo.recursos.push("transferencia_telefone_v2");
  expect(await edgeProntaParaLinha(REF, { fetch: f }, Date.now(), undefined, true, true)).toBe(
    false,
  );
  chamadas.corpo.recursos.push("transferencia_telefone_v2");
  expect(await edgeProntaParaLinha(REF, { fetch: f }, Date.now(), undefined, true, true)).toBe(
    true,
  );
});
