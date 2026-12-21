// AG5 (spec, seção 12): toda chamada às pegadas que marcam o que pegam
// (pegar_envios, pegar_rodadas e pegar_rodadas_com_retornos) passa pela trava de ensaio. A varredura
// lê o código de produção (src/ e as entradas da edge em supabase/functions/, sem os pacotes gerados)
// e falha se:
// - alguma dessas RPCs é chamada, ou o nome dela aparece entre aspas, fora de nucleo/banco.server.ts;
// - em nucleo/banco.server.ts, o nome de uma delas aparece numa função que não passou antes pela
//   trava (pegarComTrava) com a etapa dela: "envios" para a pegar_envios, "rodadas" para as outras.
// Como o nome da RPC só existe dentro das funções com a trava, quem importa essas funções (o worker,
// o caminho com retornos e o recuo, a passada curta do site e o cron do site) passa por ela.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = resolve(__dirname, "../../../..");
const BANCO = "src/features/mensageria/nucleo/banco.server.ts";
const ETAPA_DA_RPC: Record<string, "envios" | "rodadas"> = {
  pegar_envios: "envios",
  pegar_rodadas: "rodadas",
  pegar_rodadas_com_retornos: "rodadas",
};
/**
 * O nome entre aspas, ou entre crases numa chamada (o texto entre crases num comentário não conta).
 * O índice de tipo (`Funcoes["pegar_envios"]`) não é chamada e fica de fora.
 */
const NOME_DA_RPC =
  /(?<!\[)["'](pegar_envios|pegar_rodadas|pegar_rodadas_com_retornos)["'](?!\])|\.rpc\(\s*`(pegar_envios|pegar_rodadas|pegar_rodadas_com_retornos)`/g;
/** O começo de cada declaração de topo (a função que envolve um trecho é a última antes dele). */
const DECLARACAO =
  /^(?:export\s+)?(?:async\s+)?function\s*\*?\s*\w+|^(?:export\s+)?(?:const|let|var)\s+\w+/gm;

function arquivos(dir: string): string[] {
  const lista: string[] = [];
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) {
      if (nome !== "node_modules") lista.push(...arquivos(caminho));
    } else if (/\.(m?[jt]sx?)$/.test(nome)) lista.push(caminho);
  }
  return lista;
}

/** O código de produção: sem testes, dublês, a pasta de testes, os tipos gerados e os pacotes. */
function deProducao(rel: string): boolean {
  return !(
    /\.test\.[jt]sx?$/.test(rel) ||
    rel.split("/").includes("__testes__") ||
    rel.startsWith("src/test/") ||
    rel === "src/integrations/supabase/types.ts" ||
    rel.endsWith("/pacote.js")
  );
}

/** As violações da trava num arquivo de produção (rel: relativo à raiz). */
function violacoes(rel: string, texto: string): string[] {
  const achadas: string[] = [];
  const nomes = [...texto.matchAll(NOME_DA_RPC)].map((m) => ({ index: m.index, 1: m[1] ?? m[2] }));
  if (rel !== BANCO) {
    for (const m of nomes) achadas.push(`${rel}: o nome da RPC ${m[1]} fora de banco.server.ts`);
    return achadas;
  }
  const inicios = [...texto.matchAll(DECLARACAO)].map((m) => m.index);
  for (const m of nomes) {
    const rpc = m[1]!;
    const inicio = Math.max(0, ...inicios.filter((i) => i < m.index));
    const antes = texto.slice(inicio, m.index);
    const trava = new RegExp(`pegarComTrava\\(\\s*["']${ETAPA_DA_RPC[rpc]}["']`);
    if (!trava.test(antes))
      achadas.push(`${rel}: ${rpc} sem a trava da etapa ${ETAPA_DA_RPC[rpc]}`);
  }
  return achadas;
}

function producao(): { rel: string; texto: string }[] {
  const pastas = [join(RAIZ, "src"), join(RAIZ, "supabase/functions")].filter((d) => existsSync(d));
  return pastas
    .flatMap((d) => arquivos(d))
    .map((caminho) => relative(RAIZ, caminho).split("\\").join("/"))
    .filter(deProducao)
    .map((rel) => ({ rel, texto: readFileSync(join(RAIZ, rel), "utf8") }));
}

describe("AG5: as pegadas só pela trava de ensaio", () => {
  it("nenhuma chamada às pegadas escapa da trava", () => {
    const todas = producao().flatMap(({ rel, texto }) => violacoes(rel, texto));
    expect(todas).toEqual([]);
  });

  it("as três RPCs são chamadas uma vez cada, em banco.server.ts, e o ciclo usa as funções dele", () => {
    const arqs = producao();
    const banco = arqs.find((a) => a.rel === BANCO)!.texto;
    for (const rpc of Object.keys(ETAPA_DA_RPC)) {
      expect(banco.split(`.rpc("${rpc}"`).length - 1).toBe(1);
    }
    expect(banco).toMatch(/import \{ pegarComTrava \} from "\.\/ensaio"/);
    // o ciclo (o worker, o cron do site e a passada curta do site) importa as pegadas de banco.server
    const ciclo = arqs.find((a) => a.rel === "src/features/mensageria/nucleo/ciclo.server.ts")!;
    expect(ciclo.texto).toMatch(/pegarRodadasComRetornos,[\s\S]*?\} from "\.\/banco\.server"/);
    expect(arqs.length).toBeGreaterThan(100);
  });

  it("a varredura acha cada fuga quando ela existe (o teste não passa vazio)", () => {
    const fora = "src/features/mensageria/outro/modulo.server.ts";
    const comTrava = (etapa: string, rpc: string) =>
      `export async function pegar(l: number) {\n  return pegarComTrava("${etapa}", async () => {\n    const { data } = await supabaseAdmin.rpc("${rpc}", { p_limite: l });\n    return data;\n  });\n}\n`;
    const semTrava = (rpc: string) =>
      `export async function pegar(l: number) {\n  const { data } = await supabaseAdmin.rpc("${rpc}", { p_limite: l });\n  return data;\n}\n`;
    const casos: [string, string, number][] = [
      [fora, 'await supabaseAdmin.rpc("pegar_envios", { p_limite: 1 });', 1],
      [fora, "const nome = 'pegar_rodadas'; await supabaseAdmin.rpc(nome);", 1],
      [fora, comTrava("envios", "pegar_envios"), 1],
      [BANCO, semTrava("pegar_envios"), 1],
      [BANCO, semTrava("pegar_rodadas_com_retornos"), 1],
      [BANCO, comTrava("envios", "pegar_rodadas"), 1],
      [BANCO, comTrava("rodadas", "pegar_envios"), 1],
      // a trava numa função anterior não cobre a seguinte
      [BANCO, comTrava("rodadas", "pegar_rodadas") + semTrava("pegar_rodadas"), 1],
      [BANCO, `const x = pegarComTrava("envios", f);\n${semTrava("pegar_envios")}`, 1],
      // o que pode
      [BANCO, comTrava("envios", "pegar_envios"), 0],
      [BANCO, comTrava("rodadas", "pegar_rodadas_com_retornos"), 0],
      [fora, "// a pegar_envios conta a tentativa ao pegar", 0],
      [fora, "// a `pegar_rodadas` devolve vazio", 0],
      [fora, "await supabaseAdmin.rpc(`pegar_rodadas`, { p_limite: 1 });", 1],
      [fora, 'import { pegarEnvios } from "../nucleo/banco.server";', 0],
      [BANCO, 'export type MensagemFila = Funcoes["pegar_envios"]["Returns"][number];', 0],
    ];
    for (const [rel, texto, n] of casos) {
      expect([texto, violacoes(rel, texto).length]).toEqual([texto, n]);
    }
  });
});
