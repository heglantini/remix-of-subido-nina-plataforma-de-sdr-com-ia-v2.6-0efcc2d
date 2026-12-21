// @vitest-environment node
// As rotas da linha de telefone (spec, seção 12): sem o adaptador, toda rota
// responde 404, igual a um caminho desconhecido, sem ler nem gravar nada. Com ele, as rotas não
// conferem a versão das funções (o início tem só 4 s; os callbacks estão em callbacks.test.ts).
import { describe, expect, it, vi } from "vitest";

import { cenario } from "./__testes__/mundo";
import { processarLinha } from "./rotas.server";
import { ACOES_LINHA, type AcaoLinha } from "./tipos";

// a fábrica da linha de telefone sem o adaptador real (o caminho destes testes), qualquer que seja o
// valor da constante: o commit de integração só a liga (spec, seção 15.1)
vi.mock("./adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: false }));

const LINHA = "c0ffee00-abcd-4ef0-8123-0000000000bb";
const AMBIENTE = { via: "edge", ref: "abcdefghij0123456789" } as const;
const pedido = (metodo = "POST") =>
  new Request(`https://x.supabase.co/functions/v1/nina-ligacoes/linha/${LINHA}/inicio`, {
    method: metodo,
    ...(metodo === "POST" ? { body: "{}" } : {}),
  });

describe("processarLinha indisponível", () => {
  it.each(ACOES_LINHA)("%s sem o adaptador (a fábrica de produção hoje): 404", async (acao) => {
    const r = await processarLinha(pedido(), LINHA, acao, { ambiente: AMBIENTE, portas: null });
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ erro: "nao_encontrado" });
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("sem portas passadas, usa a fábrica de produção (sem adaptador): 404", async () => {
    const r = await processarLinha(pedido(), LINHA, "inicio", { ambiente: AMBIENTE });
    expect(r.status).toBe(404);
  });

  it("com as portas e a linha que não existe: 404, sem conferir a versão nem gravar nada", async () => {
    const { mundo, portas } = cenario();
    mundo.edgePronta = false;
    for (const acao of ACOES_LINHA) {
      const r = await processarLinha(pedido(), LINHA, acao, { ambiente: AMBIENTE, portas });
      expect(r.status).toBe(404);
    }
    // só a leitura da linha do caminho: nenhuma conferência da edge nem gravação
    expect(new Set(mundo.chamadas)).toEqual(new Set(["lerLinhaPorId", "lerSegredosLinha"]));
  });

  it("id ou ação fora do formato: 404; outro método: 405", async () => {
    const { portas } = cenario();
    const fora = await processarLinha(pedido(), LINHA.toUpperCase(), "inicio", { portas });
    expect(fora.status).toBe(404);
    const acao = await processarLinha(pedido(), LINHA, "outra" as AcaoLinha, { portas });
    expect(acao.status).toBe(404);
    const get = await processarLinha(pedido("GET"), LINHA, "inicio", { portas });
    expect(get.status).toBe(405);
  });
});
