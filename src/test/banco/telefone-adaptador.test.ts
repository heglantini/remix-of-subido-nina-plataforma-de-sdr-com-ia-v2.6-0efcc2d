// @vitest-environment node
// Os testes de contrato do adaptador real da telefonia (spec, seção 15.1): o
// banco.server.ts e o nina.server.ts de telefone/, com o supabase-js de verdade sobre um PostgREST
// de mentira (postgrest-falso.ts), contra o banco local com os 5 envios. Cada método da porta é
// conferido contra o contrato (portas.ts) e, onde o estado se monta igual nos dois, contra o dublê
// (telefone/__testes__/mundo.ts), na mesma sequência. As barreiras (o gancho `antes` do PostgREST
// falso) mudam o banco entre a decisão do servidor e a instrução; as corridas de verdade, com as
// travas, ficam em telefone-corrida.test.ts. Pula sem os 5 envios da telefonia.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ContextoUsuario } from "@/features/mensageria/configuracao.server";
import { aadChave, aadLinha, cifrar, decifrar } from "@/features/mensageria/nucleo/cifra";
import { elevenFalsa } from "@/features/mensageria/telefone/__testes__/eleven";
import { criarMundo, adicionarAgente } from "@/features/mensageria/telefone/__testes__/mundo";
import {
  comBearer,
  corpoInicio,
  corpoPos,
  pedidoDaLinha,
  pedidoDoPos,
} from "@/features/mensageria/telefone/__testes__/payloads";
import {
  criarBancoTelefone,
  inicioDoDiaSP,
  PAGINA_TELEFONE,
} from "@/features/mensageria/telefone/banco.server";
import { carimbo, novaGravada } from "@/features/mensageria/telefone/gravada";
import { criarNinaTelefone } from "@/features/mensageria/telefone/nina.server";
import {
  dadosDoGemeo,
  hashDaConfig,
  resolverAntesDeCriar,
} from "@/features/mensageria/telefone/operacoes.server";
import type {
  FimTelefone,
  PortaBancoTelefone,
  PortasTelefone,
  SincroniaGemeo,
} from "@/features/mensageria/telefone/portas";
import { concluirPos } from "@/features/mensageria/telefone/pos.server";
import { processarLinha } from "@/features/mensageria/telefone/rotas.server";
import {
  alcanceOuErro,
  provaDaJanelaMeta,
  textoDepoisAlcanca,
} from "@/features/mensageria/telefone/texto-depois.server";
import {
  HORARIO_PADRAO,
  VERSAO_AGENTE_TELEFONE,
  type LinhaGravada,
  type LinhaLida,
} from "@/features/mensageria/telefone/tipos";

import { montarBase, TEMPO_TESTE, usarBanco, type Banco } from "./montar";
import { clienteFalso, type ClienteFalso, type PedidoFalso } from "./postgrest-falso";
import {
  cenario,
  entrada,
  horario,
  leadEscreve,
  NUMERO_LINHA,
  REVISAO_INICIAL,
  temAdaptadorTelefone,
  temPodeDiscar2,
  type Cenario,
} from "./telefone-comum";

const estado = vi.hoisted(() => ({ admin: null as unknown }));
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return estado.admin;
  },
}));

const base = await montarBase();

const CEL = "5548988446890";
const OUTRO = "5548911112222";
const SEM_ID = "00000000-0000-4000-8000-0000000000ff";
const CONEXAO = { provedor: "twilio", contaFinal4: "cdef" } as const;
const ATIVADA_EM = new Date(Date.now() - 86_400_000).toISOString();

const FIM: FimTelefone = {
  status: "concluida",
  encerradaEm: null,
  duracaoS: 95,
  motivoFim: null,
  resumo: "Falou do orçamento",
  transcricao: [{ papel: "agente", texto: "Oi, aqui é a Nina", segundos: 0 }],
  custoCreditos: 120,
};

/** A linha gravada inteira do cenário (o telefone-comum só grava as chaves que o SQL lê). */
function gravadaDoCenario(extra: Partial<LinhaGravada> = {}): LinhaGravada {
  const g = novaGravada(CONEXAO, Date.parse(REVISAO_INICIAL));
  return {
    ...g,
    ativadaEm: ATIVADA_EM,
    eleven: { ...g.eleven, agenteId: "agent_tel_1" },
    criados: [{ tipo: "agente", id: "agent_tel_1" }],
    ...extra,
  };
}

async function gravarParametros(t: Banco, linha: string, g: LinhaGravada): Promise<void> {
  await t.sql("update public.linhas_telefone set parametros = $1::jsonb where id = $2", [
    JSON.stringify(g),
    linha,
  ]);
}

const semAdaptador = !temAdaptadorTelefone(base);

describe.skipIf(semAdaptador)("o adaptador real da telefonia contra o banco local", () => {
  const t = usarBanco(base);
  let admin: ClienteFalso;
  let banco: PortaBancoTelefone;
  let chaveAntes: string | undefined;
  /** O gancho de corrida da vez: roda antes de cada pedido do supabaseAdmin. */
  let antes: ((p: PedidoFalso) => Promise<void> | void) | null = null;

  beforeAll(() => {
    chaveAntes = process.env["SUPABASE_SERVICE_ROLE_KEY"];
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "chave-so-dos-testes-do-adaptador";
  });
  afterAll(() => {
    if (chaveAntes === undefined) delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
    else process.env["SUPABASE_SERVICE_ROLE_KEY"] = chaveAntes;
  });
  beforeEach(() => {
    antes = null;
    admin = clienteFalso(t, { antes: (p) => antes?.(p) });
    estado.admin = admin;
    banco = criarBancoTelefone();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    // o que o PostgREST falso não imita não pode ter passado escondido num ErroBanco
    expect(admin.naoSuportados).toEqual([]);
  });

  /** O cenário do telefone-comum, com o parametros inteiro da linha. */
  async function montar(extra: Partial<LinhaGravada> = {}): Promise<Cenario & { g: LinhaGravada }> {
    const c = await cenario(t);
    const g = gravadaDoCenario(extra);
    await gravarParametros(t, c.linha, g);
    return { ...c, g };
  }

  /** O cliente da sessão (ctx.supabase), com a RLS do usuário. */
  function sessao(userId: string): ContextoUsuario {
    return {
      supabase: clienteFalso(t, { papel: "authenticated", userId }),
      userId,
    } as unknown as ContextoUsuario;
  }

  // -------------------------------------------------------------------------
  // A linha
  // -------------------------------------------------------------------------

  it(
    "confere as quatro revisões da transferência e recusa registro ausente",
    async () => {
      const c = await montar();
      const e = await entrada(t, c, CEL);
      const lig = (await banco.lerLigacao(e.ligacao_id!))!;
      const ler = () => banco.revisaoTransferencia(c.linha, lig.id, lig.conversaId);
      let anterior = await ler();
      expect(await ler()).toBe(anterior);
      for (const [tabela, id] of [
        ["configuracao", 1],
        ["conversas", lig.conversaId],
        ["ligacoes", lig.id],
        ["linhas_telefone", c.linha],
      ] as const) {
        await t.sql("update public." + tabela + " set atualizado_em=atualizado_em where id=$1", [
          id,
        ]);
        const revisao = await ler();
        expect(revisao).not.toBe(anterior);
        anterior = revisao;
      }
      await expect(banco.revisaoTransferencia(c.linha, lig.id, c.linha)).rejects.toMatchObject({
        codigo: "fora_do_formato",
      });
    },
    TEMPO_TESTE,
  );

  describe("a linha", () => {
    it(
      "cifra a configuração do ramal e não expõe as chaves nos callbacks da linha",
      async () => {
        const { linha: id, g } = await montar();
        const ramalWeb = {
          membroId: "bbbbbbbb-0000-4000-8000-000000000001",
          ramal: "102",
          loginDaNina: "100123-100",
          chave: "chave-ramal-exemplo",
          segredo: "segredo-ramal-exemplo",
          dominio: "nina.exemplo.test",
        };
        const dados: LinhaGravada = {
          ...g,
          transferencia: "navegador",
          atualizadaEm: "2026-12-14T13:00:00.000Z",
          presencaRamal: {
            aba: "f".repeat(64),
            sequencia: 1,
            ate: 500000,
            estado: "livre",
            reservadoAte: 0,
          },
        };
        expect(
          await banco.gravarLinha(id, dados, g.atualizadaEm, {
            ramalWeb,
            ajustes: { transferencia: null },
          }),
        ).toBe(true);
        const [bruto] = await t.sql(
          "select parametros,segredos from public.linhas_telefone where id=$1",
          [id],
        );
        expect(bruto!.segredos.ramalWeb).toMatch(/^v1:/);
        expect((await banco.lerLinhaPorId(id))?.parametros.presencaRamal).toEqual(
          dados.presencaRamal,
        );
        const callbacks = await banco.lerSegredosLinha(id);
        for (const v of [
          ramalWeb.chave,
          ramalWeb.segredo,
          ramalWeb.loginDaNina,
          ramalWeb.dominio,
        ]) {
          expect(JSON.stringify(bruto)).not.toContain(v);
          expect(JSON.stringify(callbacks)).not.toContain(v);
        }
        expect(await banco.lerRamalWeb(id)).toEqual(ramalWeb);
        expect(await banco.gravarLinha(id, g, g.atualizadaEm, { ramalWeb: null })).toBe(false);
        expect(await banco.gravarLinha(id, g, dados.atualizadaEm, { ramalWeb: null })).toBe(true);
        expect(await banco.lerRamalWeb(id)).toBeNull();
        expect(await banco.lerSegredosLinha(id)).toEqual(callbacks);
      },
      TEMPO_TESTE,
    );
    it(
      "protege o telefone da equipe no banco, troca sob a revisão da linha e apaga só o destino",
      async () => {
        const { linha: id, g } = await montar();
        const numero = "5511900000002";
        const ligado: LinhaGravada = {
          ...g,
          transferencia: "twilio",
          atualizadaEm: "2026-12-12T11:00:00.000Z",
        };
        const ler = async () =>
          (
            await t.sql("select parametros, segredos from public.linhas_telefone where id=$1", [id])
          )[0]!;
        const inicio = await ler();
        expect(
          await banco.gravarLinha(id, ligado, g.atualizadaEm, {
            ajustes: { transferencia: numero },
          }),
        ).toBe(true);
        const gravada = await ler();
        expect(JSON.stringify(gravada)).not.toContain(numero);
        expect(gravada.segredos.destinoEquipe).toMatch(/^v1:/);
        expect((await banco.lerLinhaPorId(id))?.parametros.transferencia).toBe("twilio");
        expect((await banco.lerSegredosLinha(id)).destinoEquipe).toBe(numero);
        const fim = { ...g, atualizadaEm: "2026-12-12T11:01:00.000Z" };
        expect(
          await banco.gravarLinha(id, fim, g.atualizadaEm, { ajustes: { transferencia: null } }),
        ).toBe(false);
        expect((await banco.lerSegredosLinha(id)).destinoEquipe).toBe(numero);
        expect(
          await banco.gravarLinha(id, fim, ligado.atualizadaEm, {
            ajustes: { transferencia: null },
          }),
        ).toBe(true);
        expect((await ler()).segredos).toEqual(inicio.segredos);
        expect((await banco.lerSegredosLinha(id)).destinoEquipe).toBeUndefined();
      },
      TEMPO_TESTE,
    );
    /** A mesma sequência no dublê e no real; o que sai é comparável (sem ids nem instantes). */
    async function ciclo(b: PortaBancoTelefone, criadoPor: string) {
      const g0 = novaGravada(CONEXAO, Date.parse("2026-12-07T12:00:00.000Z"));
      const nova = {
        provedor: "twilio" as const,
        preset: null,
        numero: NUMERO_LINHA,
        nomeEmpresa: "Loja Exemplo",
        parametros: g0,
        criadoPor,
      };
      const criada = await b.criarLinha(nova, "token-do-teste-1");
      const id = criada!.id;
      const repetida = await b.criarLinha(nova, "token-do-teste-2");
      const sem = (l: LinhaLida | null) => l && { ...l, id: "-", criadoEm: "-", atualizadoEm: "-" };
      const lida = sem(await b.lerLinha());
      const porId = sem(await b.lerLinhaPorId(id));
      const outra = await b.lerLinhaPorId(SEM_ID);
      const segredos0 = await b.lerSegredosLinha(id);
      const segredosOutra = await b.lerSegredosLinha(SEM_ID);
      const g1 = { ...g0, atualizadaEm: carimbo(g0.atualizadaEm, Date.parse(g0.atualizadaEm) + 5) };
      const velha = await b.gravarLinha(id, g1, "2026-01-01T00:00:00.000Z", {
        situacao: "ativa",
        ligacaoHmac: "hmac-que-nao-entra",
      });
      const segredosDepoisDaVelha = await b.lerSegredosLinha(id);
      const gravou = await b.gravarLinha(id, g1, g0.atualizadaEm, {
        situacao: "ativa",
        idExterno: "phnum_abc123",
        ligacaoHmac: "hmac-do-teste",
      });
      const segredos1 = await b.lerSegredosLinha(id);
      const repetiuTrava = await b.gravarLinha(id, g1, g0.atualizadaEm);
      const g2 = { ...g1, atualizadaEm: carimbo(g1.atualizadaEm, Date.parse(g1.atualizadaEm) + 5) };
      const limpou = await b.gravarLinha(id, g2, g1.atualizadaEm, { idExterno: null });
      const ajustes = await b.gravarAjustes(id, {
        tetoDiario: 10,
        horario: { semana: { inicio: 8, fim: 21 }, sabado: null },
      });
      const nada = await b.gravarAjustes(id, {});
      const soNome = await b.gravarAjustes(id, { nomeEmpresa: "Loja Nova" });
      const depois = sem(await b.lerLinha());
      const ajustesOutra = await b.gravarAjustes(SEM_ID, { tetoDiario: 20 });
      const apagouVelha = await b.apagarLinha(id, g1.atualizadaEm);
      const apagou = await b.apagarLinha(id, g2.atualizadaEm);
      const fim = await b.lerLinha();
      const ajustesApagada = await b.gravarAjustes(id, {});
      return {
        repetida,
        lida,
        porId,
        outra,
        segredos0,
        segredosOutra,
        velha,
        segredosDepoisDaVelha,
        gravou,
        segredos1,
        repetiuTrava,
        limpou,
        ajustes,
        nada,
        soNome,
        depois,
        ajustesOutra,
        apagouVelha,
        apagou,
        fim,
        ajustesApagada,
      };
    }

    it(
      "criar, ler, gravar com trava, os Ajustes e apagar: o mesmo do dublê, com os padrões do banco",
      async () => {
        const uAdmin = await t.criarUsuario("admin@linha.teste", "Admin");
        const [{ id: membro }] = await t.sql("select id from public.membros where user_id = $1", [
          uAdmin,
        ]);
        const real = await ciclo(banco, membro);
        const dubl = await ciclo(criarMundo().banco, membro);
        expect(real).toEqual(dubl);
        // os padrões vêm do banco (o dublê os copia de tipos.ts)
        expect(real.lida).toMatchObject({
          situacao: "ativando",
          saidaLigada: true,
          tetoDiario: 50,
          tentativasPorContato: 3,
          horario: HORARIO_PADRAO,
          idExterno: null,
          criadoPor: membro,
        });
        expect(real.depois).toMatchObject({
          situacao: "ativa",
          idExterno: null,
          nomeEmpresa: "Loja Nova",
          tetoDiario: 10,
          horario: { semana: { inicio: 8, fim: 21 }, sabado: null },
        });
        expect(real.segredos1).toEqual({
          ligacaoToken: "token-do-teste-1",
          ligacaoHmac: "hmac-do-teste",
        });
        expect(real.fim).toBeNull();
      },
      TEMPO_TESTE,
    );

    it(
      "os segredos ficam cifrados com o AAD da linha e do nome: trocar de lugar não abre",
      async () => {
        const uAdmin = await t.criarUsuario("admin@cifra.teste", "Admin");
        const [{ id: membro }] = await t.sql("select id from public.membros where user_id = $1", [
          uAdmin,
        ]);
        const g = novaGravada(CONEXAO, Date.now());
        const { id } = (await banco.criarLinha(
          {
            provedor: "twilio",
            preset: null,
            numero: NUMERO_LINHA,
            nomeEmpresa: "Loja",
            parametros: g,
            criadoPor: membro,
          },
          "token-secreto-123",
        ))!;
        await banco.gravarLinha(id, g, g.atualizadaEm, { ligacaoHmac: "hmac-secreto-456" });
        const [{ segredos }] = await t.sql(
          "select segredos from public.linhas_telefone where id = $1",
          [id],
        );
        expect(Object.keys(segredos).sort()).toEqual(["ligacaoHmac", "ligacaoToken"]);
        expect(JSON.stringify(segredos)).not.toContain("secreto");
        expect(segredos.ligacaoToken).toMatch(/^v1:/);
        expect(await decifrar(segredos.ligacaoToken, aadLinha(id, "ligacaoToken"))).toBe(
          "token-secreto-123",
        );
        await expect(
          decifrar(segredos.ligacaoToken, aadLinha(SEM_ID, "ligacaoToken")),
        ).rejects.toThrow("cifra_invalida");
        // o token no lugar do HMAC (o AAD leva o nome): a leitura falha, sem o valor no erro
        await t.sql(
          `update public.linhas_telefone
              set segredos = jsonb_set(segredos, '{ligacaoHmac}', segredos->'ligacaoToken') where id = $1`,
          [id],
        );
        const erro = await banco.lerSegredosLinha(id).catch((e: Error) => e);
        expect(erro).toBeInstanceOf(Error);
        expect(String((erro as Error).message)).not.toContain("secreto");
      },
      TEMPO_TESTE,
    );

    it(
      "o parametros fora do formato é erro ao ler; o erro do banco vira ErroBanco com o código",
      async () => {
        const c = await cenario(t); // a linha do telefone-comum: sem criados nem pendencias
        await expect(banco.lerLinha()).rejects.toMatchObject({ codigo: "fora_do_formato" });
        await expect(banco.lerLinhaPorId(c.linha)).rejects.toMatchObject({
          codigo: "fora_do_formato",
        });
        // o check do teto (1 a 500): o banco recusa, nada muda
        await expect(banco.gravarAjustes(c.linha, { tetoDiario: 0 })).rejects.toMatchObject({
          codigo: "23514",
        });
      },
      TEMPO_TESTE,
    );

    it(
      "apagar a linha solta as ligações dela (linha_id nulo), como o dublê",
      async () => {
        const c = await montar();
        await leadEscreve(t, c.cx, CEL);
        const e = await entrada(t, c, CEL);
        expect(e.permitida).toBe(true);
        expect(await banco.apagarLinha(c.linha, c.g.atualizadaEm)).toBe(true);
        const [{ linha_id }] = await t.sql("select linha_id from public.ligacoes where id = $1", [
          e.ligacao_id,
        ]);
        expect(linha_id).toBeNull();
        expect(await banco.lerLigacao(e.ligacao_id!)).toMatchObject({ linhaId: null });
      },
      TEMPO_TESTE,
    );
  });

  // -------------------------------------------------------------------------
  // A desativação, o teto e a última ligação
  // -------------------------------------------------------------------------

  describe("a desativação, o teto e a última ligação", () => {
    it(
      "telefone_linha_desativar: cada motivo, na ordem do contrato",
      async () => {
        const c = await montar();
        expect(await banco.desativarLinha(SEM_ID, null)).toBe("sem_linha");
        expect(await banco.desativarLinha(c.linha, "2026-01-01T00:00:00.000Z")).toBe("linha_mudou");
        await gravarParametros(t, c.linha, {
          ...c.g,
          importando: { numero: NUMERO_LINHA, em: REVISAO_INICIAL },
        });
        expect(await banco.desativarLinha(c.linha, c.g.atualizadaEm)).toBe("importacao_pendente");
        await gravarParametros(t, c.linha, c.g);
        await leadEscreve(t, c.cx, CEL);
        const e = await entrada(t, c, CEL);
        expect(await banco.desativarLinha(c.linha, c.g.atualizadaEm)).toBe("em_andamento");
        await t.sql(
          "update public.ligacoes set iniciada_em = now() - interval '40 minutes' where id = $1",
          [e.ligacao_id],
        );
        expect(await banco.desativarLinha(c.linha, c.g.atualizadaEm)).toBe("ligacao_presa");
        await t.sql("update public.ligacoes set status = 'concluida' where id = $1", [
          e.ligacao_id,
        ]);
        expect(await banco.desativarLinha(c.linha, c.g.atualizadaEm)).toBe("desativando");
        const l = (await banco.lerLinha())!;
        expect(l.situacao).toBe("desativando");
        // o carimbo novo, sempre depois do anterior
        expect(Date.parse(l.parametros.atualizadaEm)).toBeGreaterThan(Date.parse(c.g.atualizadaEm));
        // sem o carimbo (null), não confere a revisão
        expect(await banco.desativarLinha(c.linha, null)).toBe("desativando");
      },
      TEMPO_TESTE,
    );

    it(
      "contarSaidasHoje conta as saídas por telefone desde a meia-noite de São Paulo; ultimaLigacao é a mais recente",
      async () => {
        const c = await montar();
        expect(await banco.contarSaidasHoje(c.linha)).toBe(0);
        expect(await banco.ultimaLigacao(c.linha)).toBeNull();
        const w = await leadEscreve(t, c.cx, CEL);
        const r1 = await banco.iniciarSaida({
          conversaId: w.conversa,
          agenteId: c.agente,
          objetivo: "Retomar",
          numero: CEL,
        });
        expect(r1.permitida).toBe(true);
        expect(await banco.contarSaidasHoje(c.linha)).toBe(1);
        // a de ontem não conta (o teto é do dia de São Paulo)
        await t.sql(
          "update public.ligacoes set iniciada_em = $2::timestamptz - interval '1 hour', status = 'concluida' where id = $1",
          [r1.ligacaoId, inicioDoDiaSP(Date.now())],
        );
        expect(await banco.contarSaidasHoje(c.linha)).toBe(0);
        const e = await entrada(t, c, CEL);
        const u = await banco.ultimaLigacao(c.linha);
        expect(u).toMatchObject({ status: "em_andamento", motivoFim: null });
        const [{ iniciada_em }] = await t.sql(
          "select iniciada_em from public.ligacoes where id = $1",
          [e.ligacao_id],
        );
        expect(Date.parse(u!.iniciadaEm)).toBe((iniciada_em as Date).getTime());
      },
      TEMPO_TESTE,
    );

    it("inicioDoDiaSP: a meia-noite de São Paulo (UTC-3) do instante dado", () => {
      expect(inicioDoDiaSP(Date.parse("2026-12-07T02:59:59.000Z"))).toBe(
        "2026-12-06T03:00:00.000Z",
      );
      expect(inicioDoDiaSP(Date.parse("2026-12-07T03:00:00.000Z"))).toBe(
        "2026-12-07T03:00:00.000Z",
      );
      expect(inicioDoDiaSP(Date.parse("2026-12-07T23:00:00.000Z"))).toBe(
        "2026-12-07T03:00:00.000Z",
      );
    });
  });

  // -------------------------------------------------------------------------
  // Os gêmeos
  // -------------------------------------------------------------------------

  describe("os gêmeos (ligacao_agentes.linha_*)", () => {
    it(
      "listar, gravar com a trava do atualizado_em, zerar, apagar sem canais e soltar",
      async () => {
        const c = await montar();
        const [g] = await banco.listarGemeos();
        expect(g).toMatchObject({
          agenteId: c.agente,
          linhaIdExterno: "agent_tel_1",
          linhaVersaoConfig: 0,
          linhaSincronizadoEm: null,
          linhaErroSincronia: null,
        });
        expect(
          await banco.gravarGemeo(c.agente, {
            linhaVersaoConfig: 7,
            seAtualizadoEm: g!.atualizadoEm,
          }),
        ).toBe(true);
        // a trava antiga não grava mais (o gatilho trocou o atualizado_em)
        expect(
          await banco.gravarGemeo(c.agente, {
            linhaVersaoConfig: 8,
            seAtualizadoEm: g!.atualizadoEm,
          }),
        ).toBe(false);
        expect(
          await banco.gravarGemeo(c.agente, { linhaErroSincronia: "x", seLinhaIdExterno: null }),
        ).toBe(false);
        expect(
          await banco.gravarGemeo(c.agente, {
            linhaSincronizadoEm: "2026-12-07T12:00:00.000Z",
            seLinhaIdExterno: "agent_tel_1",
          }),
        ).toBe(true);
        // sem coluna, só renova a trava
        const [g2] = await banco.listarGemeos();
        expect(await banco.gravarGemeo(c.agente, {})).toBe(true);
        const [g3] = await banco.listarGemeos();
        expect(g3!.atualizadoEm).not.toBe(g2!.atualizadoEm);
        expect(g3).toMatchObject({ linhaVersaoConfig: 7 });
        expect(await banco.gravarGemeo(SEM_ID, { linhaVersaoConfig: 1 })).toBe(false);

        // zerar: só os destes ids; lista vazia não vai ao banco
        const n = admin.pedidos.length;
        await banco.zerarGemeos([]);
        expect(admin.pedidos.length).toBe(n);
        await banco.zerarGemeos(["agent_tel_1"]);
        expect((await banco.listarGemeos())[0]).toMatchObject({
          linhaIdExterno: null,
          linhaSincronizadoEm: null,
          linhaErroSincronia: null,
        });

        // apagar sem canais: o que atende não sai; o que tem um canal não sai
        expect(await banco.apagarAgenteSemCanais(c.agente)).toBe(false);
        const [{ id: ativo }] = await t.sql(
          "insert into public.ligacao_agentes (nome, uso, atende, linha_id_externo) values ('Ativo', 'ligar', false, 'agent_tel_2') returning id",
        );
        expect(await banco.apagarAgenteSemCanais(ativo)).toBe(false);
        // soltar: devolve os ids e os limpa; o que atende não solta
        expect(await banco.soltarCanais(c.agente)).toEqual({
          motivo: "atende",
          idExterno: null,
          linhaIdExterno: null,
        });
        expect(await banco.soltarCanais(ativo)).toEqual({
          motivo: null,
          idExterno: null,
          linhaIdExterno: "agent_tel_2",
        });
        expect(await banco.apagarAgenteSemCanais(ativo)).toBe(true);
        expect(await banco.soltarCanais(SEM_ID)).toMatchObject({ motivo: "nao_encontrado" });
      },
      TEMPO_TESTE,
    );

    type Caso = {
      nome: string;
      criados: boolean;
      situacao: LinhaLida["situacao"];
      vez: "minha" | "outra" | "vencida" | null;
      s: SincroniaGemeo;
    };
    const VEZ = { dono: "dono-1", situacoes: ["ativando", "ativa", "com_pendencias"] as const };
    const casos: Caso[] = [
      {
        nome: "sem condição",
        criados: false,
        situacao: "ativa",
        vez: null,
        s: { linhaIdExterno: "agent_tel_9" },
      },
      {
        nome: "da linha, com o gêmeo em criados",
        criados: true,
        situacao: "ativa",
        vez: null,
        s: { linhaIdExterno: "agent_tel_9", seDaLinha: "LINHA" },
      },
      {
        nome: "da linha, sem o gêmeo em criados",
        criados: false,
        situacao: "ativa",
        vez: null,
        s: { linhaIdExterno: "agent_tel_9", seDaLinha: "LINHA" },
      },
      {
        nome: "de outra linha",
        criados: true,
        situacao: "ativa",
        vez: null,
        s: { linhaIdExterno: "agent_tel_9", seDaLinha: SEM_ID },
      },
      {
        nome: "com a vez",
        criados: true,
        situacao: "ativa",
        vez: "minha",
        s: { linhaIdExterno: "agent_tel_9", seDaLinha: "LINHA", seVez: VEZ },
      },
      {
        nome: "a vez de outro",
        criados: true,
        situacao: "ativa",
        vez: "outra",
        s: { linhaIdExterno: "agent_tel_9", seDaLinha: "LINHA", seVez: VEZ },
      },
      {
        nome: "a vez vencida",
        criados: true,
        situacao: "ativa",
        vez: "vencida",
        s: { linhaIdExterno: "agent_tel_9", seDaLinha: "LINHA", seVez: VEZ },
      },
      {
        nome: "a vez, desativando",
        criados: true,
        situacao: "desativando",
        vez: "minha",
        s: { linhaIdExterno: "agent_tel_9", seDaLinha: "LINHA", seVez: VEZ },
      },
      {
        nome: "sem vez gravada",
        criados: true,
        situacao: "ativa",
        vez: null,
        s: { linhaIdExterno: "agent_tel_9", seDaLinha: "LINHA", seVez: VEZ },
      },
    ];

    it(
      "seDaLinha e seVez (P2-25 e P2-28): o mesmo resultado do dublê em cada caso",
      async () => {
        const c = await montar();
        const agora = Date.now();
        for (const caso of casos) {
          const reconciliando =
            caso.vez === null
              ? null
              : {
                  dono: caso.vez === "outra" ? "dono-2" : "dono-1",
                  ate: new Date(agora + (caso.vez === "vencida" ? -1000 : 120_000)).toISOString(),
                };
          const g = gravadaDoCenario({
            criados: caso.criados ? [{ tipo: "agente", id: "agent_tel_9" }] : [],
            reconciliando,
          });
          const s = { ...caso.s, ...(caso.s.seDaLinha === "LINHA" ? { seDaLinha: c.linha } : {}) };
          // o real
          await gravarParametros(t, c.linha, g);
          await t.sql("update public.linhas_telefone set situacao = $2 where id = $1", [
            c.linha,
            caso.situacao,
          ]);
          await t.sql("update public.ligacao_agentes set linha_id_externo = null where id = $1", [
            c.agente,
          ]);
          const real = await criarBancoTelefone({ agoraMs: () => agora }).gravarGemeo(c.agente, s);
          const [{ linha_id_externo }] = await t.sql(
            "select linha_id_externo from public.ligacao_agentes where id = $1",
            [c.agente],
          );
          // o dublê, com o mesmo estado
          const m = criarMundo();
          m.agoraMs = agora;
          const l = (await banco.lerLinha())!;
          m.linha = { ...l, segredos: { ligacaoToken: null, ligacaoHmac: null } };
          const a = adicionarAgente(m, { id: c.agente, atende: true, linhaIdExterno: null });
          const dubl = await m.banco.gravarGemeo(c.agente, s);
          expect({ caso: caso.nome, real, coluna: linha_id_externo }).toEqual({
            caso: caso.nome,
            real: dubl,
            coluna: a.linhaIdExterno,
          });
        }
      },
      TEMPO_TESTE,
    );

    it(
      "P3-1: a trava do atualizado_em com os seis dígitos: a leitura devolve o instante inteiro, sem passar por Date; o mesmo instante cortado em milissegundos não grava",
      async () => {
        const c = await montar();
        const [{ id }] = await t.sql(
          `insert into public.ligacao_agentes (nome, id_externo, atualizado_em, criado_em)
           values ('Micro', 'agent_wa_micro', '2026-12-07 12:00:00.123456+00', now() + interval '1 hour')
           returning id`,
        );
        const lido = (await banco.listarGemeos()).find((x) => x.agenteId === id)!;
        // a string do banco, sem conversão: as seis casas chegam ao servidor (no fuso da sessão)
        expect(lido.atualizadoEm).toMatch(/^2026-12-07T\d\d:00:00\.123456[+-]\d\d:\d\d$/);
        expect(Date.parse(lido.atualizadoEm)).toBe(Date.parse("2026-12-07T12:00:00.123Z"));
        const cortado = lido.atualizadoEm.replace(".123456", ".123");
        expect(await banco.gravarGemeo(id, { linhaVersaoConfig: 3, seAtualizadoEm: cortado })).toBe(
          false,
        );
        expect(
          await banco.gravarGemeo(id, { linhaVersaoConfig: 3, seAtualizadoEm: lido.atualizadoEm }),
        ).toBe(true);
        const [{ v }] = await t.sql(
          "select linha_versao_config as v from public.ligacao_agentes where id = $1",
          [id],
        );
        expect(v).toBe(3);
        void c;
      },
      TEMPO_TESTE,
    );

    it(
      "a gravação do gêmeo é uma instrução só (a telefone_gravar_gemeo do envio 5): as condições da linha e os dois CAS no mesmo pedido",
      async () => {
        const c = await montar();
        await t.sql("update public.ligacao_agentes set linha_id_externo = null where id = $1", [
          c.agente,
        ]);
        await gravarParametros(
          t,
          c.linha,
          gravadaDoCenario({
            criados: [{ tipo: "agente", id: "agent_tel_9" }],
            reconciliando: { dono: "dono-1", ate: new Date(Date.now() + 120_000).toISOString() },
          }),
        );
        admin.pedidos.length = 0;
        expect(
          await banco.gravarGemeo(c.agente, {
            linhaIdExterno: "agent_tel_9",
            linhaVersaoConfig: 2,
            linhaSincronizadoEm: null,
            linhaErroSincronia: null,
            seLinhaIdExterno: null,
            seDaLinha: c.linha,
            seVez: { dono: "dono-1", situacoes: ["ativa"] },
          }),
        ).toBe(true);
        expect(admin.pedidos.map((p) => `${p.metodo} ${p.alvo}`)).toEqual([
          "POST rpc/telefone_gravar_gemeo",
        ]);
        // a chave ausente não vai (não muda a coluna); a com null vai como null
        expect(admin.pedidos[0]!.corpo).toEqual({
          p_agente: c.agente,
          p_sincronia: {
            linhaIdExterno: "agent_tel_9",
            linhaVersaoConfig: 2,
            linhaSincronizadoEm: null,
            linhaErroSincronia: null,
            seLinhaIdExterno: null,
            seDaLinha: c.linha,
            seVez: { dono: "dono-1", situacoes: ["ativa"] },
          },
        });
      },
      TEMPO_TESTE,
    );

    it(
      "barreiras do 106 e do 111: a desmontagem entre a decisão e a escrita (a linha apagada, ou a vez tomada e a coluna zerada): nada gravado",
      async () => {
        const c = await montar();
        const prepara = async () => {
          await t.sql("update public.ligacao_agentes set linha_id_externo = null where id = $1", [
            c.agente,
          ]);
          await gravarParametros(
            t,
            c.linha,
            gravadaDoCenario({
              criados: [{ tipo: "agente", id: "agent_tel_9" }],
              reconciliando: { dono: "dono-1", ate: new Date(Date.now() + 120_000).toISOString() },
            }),
          );
        };
        const s: SincroniaGemeo = {
          linhaIdExterno: "agent_tel_9",
          seLinhaIdExterno: null,
          seDaLinha: c.linha,
          seVez: { dono: "dono-1", situacoes: ["ativando", "ativa", "com_pendencias"] },
        };
        const coluna = async () =>
          (
            await t.sql("select linha_id_externo from public.ligacao_agentes where id = $1", [
              c.agente,
            ])
          )[0]!.linha_id_externo;
        /** A desmontagem, no gancho da escrita: toma a vez, zera os gêmeos e (com apagar) apaga. */
        const desmontagem = (apagar: boolean) => async (p: PedidoFalso) => {
          if (p.alvo !== "rpc/telefone_gravar_gemeo") return;
          antes = null;
          await t.sql(
            `update public.linhas_telefone
                set situacao = 'desativando',
                    parametros = jsonb_set(parametros, '{reconciliando}',
                                           jsonb_build_object('dono', 'desmontagem', 'ate', (now() + interval '2 minutes')::text))
              where id = $1`,
            [c.linha],
          );
          await t.sql(
            "update public.ligacao_agentes set linha_id_externo = null where linha_id_externo = 'agent_tel_9'",
          );
          if (apagar) await t.sql("delete from public.linhas_telefone where id = $1", [c.linha]);
        };
        // a vez tomada (a linha ainda existe, desativando)
        await prepara();
        antes = desmontagem(false);
        expect(await banco.gravarGemeo(c.agente, s)).toBe(false);
        expect(await coluna()).toBeNull();
        // só a vez de outro dono, com a situação permitida: também nada
        await prepara();
        antes = async (p) => {
          if (p.alvo !== "rpc/telefone_gravar_gemeo") return;
          antes = null;
          await t.sql(
            `update public.linhas_telefone
                set parametros = jsonb_set(parametros, '{reconciliando,dono}', '"dono-2"')
              where id = $1`,
            [c.linha],
          );
        };
        expect(await banco.gravarGemeo(c.agente, s)).toBe(false);
        expect(await coluna()).toBeNull();
        // o id fora dos criados (a linha recriada por outra ativação): nada (desvio 106)
        await prepara();
        antes = async (p) => {
          if (p.alvo !== "rpc/telefone_gravar_gemeo") return;
          antes = null;
          await t.sql(
            `update public.linhas_telefone set parametros = jsonb_set(parametros, '{criados}', '[]')
              where id = $1`,
            [c.linha],
          );
        };
        expect(await banco.gravarGemeo(c.agente, s)).toBe(false);
        expect(await coluna()).toBeNull();
        // a desmontagem inteira (a linha apagada): nada
        await prepara();
        antes = desmontagem(true);
        expect(await banco.gravarGemeo(c.agente, s)).toBe(false);
        expect(await coluna()).toBeNull();
        expect(await t.sql("select id from public.linhas_telefone")).toEqual([]);
      },
      TEMPO_TESTE,
    );
  });

  // -------------------------------------------------------------------------
  // As ligações
  // -------------------------------------------------------------------------

  describe("as ligações por telefone", () => {
    it(
      "a entrada vinculável e a genérica, lidas pelo uuid e pelo id_externo",
      async () => {
        const c = await montar();
        const w = await leadEscreve(t, c.cx, CEL);
        const e = await banco.iniciarEntrada({
          linhaId: c.linha,
          numero: CEL,
          vinculavel: true,
          nome: "Ana Lima",
          idExterno: "conv_entrada_1",
          agenteId: c.agente,
          idChamada: "CA0001",
        });
        expect(e).toEqual({
          ligacaoId: expect.any(String),
          conversaId: w.conversa,
          permitida: true,
          motivo: null,
        });
        const lida = await banco.lerLigacao(e.ligacaoId!);
        expect(lida).toEqual({
          id: e.ligacaoId,
          canal: "telefone",
          linhaId: c.linha,
          direcao: "entrada",
          idExterno: "conv_entrada_1",
          conversaId: w.conversa,
          agenteId: c.agente,
          numeroExterno: CEL,
          status: "em_andamento",
          passouEquipe: false,
          textoDepois: null,
          iniciadaEm: expect.any(String),
        });
        expect(await banco.lerLigacaoPorIdExterno("conv_entrada_1")).toEqual(lida);
        expect(await banco.lerLigacao(SEM_ID)).toBeNull();
        expect(await banco.lerLigacaoPorIdExterno("conv_nao_existe")).toBeNull();

        const oculto = await banco.iniciarEntrada({
          linhaId: c.linha,
          numero: null,
          vinculavel: false,
          nome: "Número oculto",
          idExterno: "conv_entrada_2",
          agenteId: c.agente,
          idChamada: null,
        });
        expect(oculto.permitida).toBe(true);
        expect(oculto.conversaId).not.toBe(w.conversa);
        const emAndamento = await banco.ligacoesEmAndamentoDaLinha(c.linha);
        expect(emAndamento.map((g) => g.idExterno)).toEqual(["conv_entrada_1", "conv_entrada_2"]);

        const semLinha = await banco.iniciarEntrada({
          linhaId: SEM_ID,
          numero: CEL,
          vinculavel: true,
          nome: "Ana",
          idExterno: "conv_entrada_3",
          agenteId: c.agente,
          idChamada: null,
        });
        expect(semLinha).toMatchObject({ permitida: false, motivo: "sem_linha", ligacaoId: null });
      },
      TEMPO_TESTE,
    );

    // a reconferência é a telefone_pode_discar_2 (o envio 6): sem ele, o teste espera
    it.skipIf(!temPodeDiscar2(base))(
      "a saída: a prévia, a reserva, a reconferência e a confirmação do id",
      async () => {
        const c = await montar();
        const w = await leadEscreve(t, c.cx, CEL);
        expect(await banco.saidaPrevia(w.conversa, CEL)).toEqual({
          motivo: null,
          reavaliarEm: null,
        });
        await horario(t, false);
        const fora = await banco.saidaPrevia(w.conversa, CEL);
        expect(fora.motivo).toBe("fora_do_horario");
        expect(typeof fora.reavaliarEm).toBe("string");
        await horario(t, "agora");
        const r = await banco.iniciarSaida({
          conversaId: w.conversa,
          agenteId: c.agente,
          objetivo: null,
          numero: CEL,
        });
        expect(r).toEqual({
          ligacaoId: expect.any(String),
          idExterno: `saida-${r.ligacaoId}`,
          permitida: true,
          motivo: null,
        });
        // a segunda, com a primeira em andamento
        const r2 = await banco.iniciarSaida({
          conversaId: w.conversa,
          agenteId: c.agente,
          objetivo: null,
          numero: CEL,
        });
        expect(r2).toMatchObject({ permitida: false, ligacaoId: null });
        expect(r2.motivo).toEqual(expect.any(String));
        expect(await banco.podeDiscar(r.ligacaoId!)).toBeNull();
        expect(await banco.podeDiscar(SEM_ID)).toBe("ligacao_invalida");
        expect(await banco.confirmarSaida(r.ligacaoId!, SEM_ID, "conv_saida_1", "CA9")).toBe(false);
        expect(await banco.confirmarSaida(r.ligacaoId!, c.linha, "conv_saida_1", "CA9")).toBe(true);
        expect(await banco.lerLigacao(r.ligacaoId!)).toMatchObject({
          idExterno: "conv_saida_1",
          direcao: "saida",
          numeroExterno: CEL,
        });
        // confirmada, não é mais uma reserva
        expect(await banco.podeDiscar(r.ligacaoId!)).toBe("ligacao_invalida");
      },
      TEMPO_TESTE,
    );

    it(
      "o pós numa transação só: a oposição da voz, o encerrar e a decisão; os casos que não gravam; o erro",
      async () => {
        const c = await montar();
        const w = await leadEscreve(t, c.cx, CEL);
        const e = await entrada(t, c, CEL);
        const p = {
          linhaId: c.linha,
          ligacaoId: e.ligacao_id,
          idExterno: e.ext,
          fim: FIM,
          naoLigar: true,
          textoDepois: true,
          conexaoId: c.cx,
        };
        const r = await banco.posConcluir(p);
        expect(r).toEqual({
          ligacaoId: e.ligacao_id,
          conversaId: w.conversa,
          oposicao: "marcada",
          decisao: "armada",
        });
        expect(await banco.posConcluir(p)).toEqual({
          ligacaoId: e.ligacao_id,
          conversaId: w.conversa,
          oposicao: "ja_marcada",
          decisao: "ja_decidida",
        });
        expect(await banco.lerLigacao(e.ligacao_id!)).toMatchObject({
          status: "concluida",
          textoDepois: true,
        });
        expect(await banco.posConcluir({ ...p, ligacaoId: SEM_ID, idExterno: null })).toBe(
          "nao_encontrada",
        );
        expect(await banco.posConcluir({ ...p, linhaId: SEM_ID })).toBe("ligacao_de_outro_canal");
        await expect(
          banco.posConcluir({ ...p, ligacaoId: null, idExterno: null }),
        ).rejects.toMatchObject({ codigo: "ligacao_invalida" });

        // a rodada lê o canal, o marco e o par autorizado
        const naRodada = await banco.ligacoesNaRodada([e.ext, "conv_nao_existe", e.ext]);
        expect([...naRodada.keys()]).toEqual([e.ext]);
        expect(naRodada.get(e.ext)).toEqual({
          id: e.ligacao_id,
          canal: "telefone",
          linhaId: c.linha,
          status: "concluida",
          passouEquipe: false,
          marcoFimEm: expect.any(String),
          textoDepois: true,
          textoConexaoId: c.cx,
          textoNumero: CEL,
        });
        const n = admin.pedidos.length;
        expect((await banco.ligacoesNaRodada([])).size).toBe(0);
        expect(admin.pedidos.length).toBe(n);
      },
      TEMPO_TESTE,
    );

    it(
      "prender o destino da rodada e ler a autorização (W9, AA1, AB2, AD2)",
      async () => {
        const c = await montar();
        const w = await leadEscreve(t, c.cx, CEL);
        const [{ id: rodada }] = await t.sql(
          "insert into public.rodadas (conversa_id, status) values ($1, 'rodando') returning id",
          [w.conversa],
        );
        expect(await banco.destinoAutorizadoDaRodada(rodada)).toEqual({
          presa: false,
          conexaoId: null,
          numero: null,
          podeReceber: null,
          motivo: null,
          destino: null,
        });
        // P2-1 da revisão da integração: a leitura simples da rodada dá o mesmo `presa` da RPC,
        // pela tabela (a rodada que não existe não está presa)
        expect(await banco.rodadaTemDestinoPreso(rodada)).toBe(false);
        expect(await banco.rodadaTemDestinoPreso(SEM_ID)).toBe(false);
        expect(await banco.prenderDestinoDaRodada(rodada, null, CEL)).toBe("argumento_invalido");
        expect(await banco.prenderDestinoDaRodada(SEM_ID, c.cx, CEL)).toBe("rodada_invalida");
        expect(await banco.prenderDestinoDaRodada(rodada, c.cx, CEL)).toBe("presa");
        expect(await banco.prenderDestinoDaRodada(rodada, c.cx, CEL)).toBe("ja_presa");
        expect(await banco.prenderDestinoDaRodada(rodada, c.cx, OUTRO)).toBe("outro_destino");
        expect(await banco.destinoAutorizadoDaRodada(rodada)).toEqual({
          presa: true,
          conexaoId: c.cx,
          numero: CEL,
          podeReceber: true,
          motivo: null,
          destino: CEL,
        });
        expect(await banco.rodadaTemDestinoPreso(rodada)).toBe(true);
        // a fala do lead fora das 24 h: a janela fechou
        await t.sql(
          "update public.mensagens set momento = now() - interval '25 hours' where conversa_id = $1",
          [w.conversa],
        );
        expect(await banco.destinoAutorizadoDaRodada(rodada)).toMatchObject({
          presa: true,
          podeReceber: false,
          motivo: "janela_fechada",
        });
      },
      TEMPO_TESTE,
    );
  });

  // -------------------------------------------------------------------------
  // Quem atende e o "não ligar"
  // -------------------------------------------------------------------------

  describe("quem atende e o não ligar", () => {
    it(
      "telefone_atender: o mesmo do dublê em cada caso",
      async () => {
        const c = await montar();
        const [{ id: ativo }] = await t.sql(
          "insert into public.ligacao_agentes (nome, uso, atende) values ('Ativo', 'ligar', false) returning id",
        );
        const [{ id: outro }] = await t.sql(
          "insert into public.ligacao_agentes (nome, atende) values ('Outra', false) returning id",
        );
        const m = criarMundo();
        m.linha = {
          ...(await banco.lerLinha())!,
          segredos: { ligacaoToken: null, ligacaoHmac: null },
        };
        adicionarAgente(m, { id: c.agente, atende: true });
        adicionarAgente(m, { id: ativo, uso: "ligar" });
        adicionarAgente(m, { id: outro });
        const passos: [string, string][] = [
          [outro, "2026-01-01T00:00:00.000Z"],
          [SEM_ID, REVISAO_INICIAL],
          [ativo, REVISAO_INICIAL],
          [outro, REVISAO_INICIAL],
        ];
        for (const [agente, revisao] of passos) {
          expect(await banco.atender(agente, revisao)).toBe(await m.banco.atender(agente, revisao));
        }
        const l = (await banco.lerLinha())!;
        expect(l.parametros.atendePendente).toBe(true);
        expect(l.parametros.atualizadaEm).not.toBe(REVISAO_INICIAL);
        const atende = await t.sql("select id from public.ligacao_agentes where atende");
        expect(atende).toEqual([{ id: outro }]);
        await t.sql("delete from public.linhas_telefone");
        expect(await banco.atender(c.agente, REVISAO_INICIAL)).toBe("sem_linha");
      },
      TEMPO_TESTE,
    );

    it(
      "as oposições: marcar pela equipe e pela voz, listar, ler por número e liberar",
      async () => {
        const c = await montar();
        expect(
          await banco.marcarOposicao({ origem: "equipe", numero: CEL, membroId: c.mAtend }),
        ).toBe("marcada");
        expect(
          await banco.marcarOposicao({ origem: "equipe", numero: CEL, membroId: c.mAdmin }),
        ).toBe("ja_marcada");
        expect(
          await banco.marcarOposicao({ origem: "equipe", numero: "123", membroId: c.mAdmin }),
        ).toBe("argumento_invalido");
        expect(await banco.marcarOposicao({ origem: "voz", ligacaoId: SEM_ID })).toBe(
          "ligacao_invalida",
        );
        await leadEscreve(t, c.cx, OUTRO, { nome: "Bruno" });
        const e = await entrada(t, c, OUTRO);
        expect(await banco.marcarOposicao({ origem: "voz", ligacaoId: e.ligacao_id! })).toBe(
          "marcada",
        );
        const lista = await banco.listarOposicoes();
        expect(lista.map((o) => [o.numero, o.origem, o.situacao])).toEqual(
          expect.arrayContaining([
            [CEL, "equipe", "ativa"],
            [OUTRO, "voz", "ativa"],
          ]),
        );
        expect(lista).toHaveLength(2);
        expect(lista.find((o) => o.numero === OUTRO)).toMatchObject({
          ligacaoId: e.ligacao_id,
          liberadoEm: null,
        });
        const de = await banco.oposicoesDe([CEL, "5548900000000", CEL]);
        expect([...de.keys()]).toEqual([CEL]);
        expect(await banco.liberarOposicao(CEL, c.mAtend)).toBe("membro_invalido");
        expect(await banco.liberarOposicao("123", c.mAdmin)).toBe("argumento_invalido");
        expect(await banco.liberarOposicao(CEL, c.mAdmin)).toBe("liberada");
        expect(await banco.liberarOposicao(CEL, c.mAdmin)).toBe("sem_oposicao");
        expect((await banco.listarOposicoes()).map((o) => o.numero)).toEqual([OUTRO]);
        expect((await banco.oposicoesDe([CEL])).size).toBe(0);
      },
      TEMPO_TESTE,
    );
  });

  // -------------------------------------------------------------------------
  // PortaNina
  // -------------------------------------------------------------------------

  describe("PortaNina sobre as funções de hoje", () => {
    it(
      "o membro da sessão e os números do contato, com a RLS do cliente da sessão (P2-4)",
      async () => {
        const c = await montar();
        const nina = criarNinaTelefone(null);
        const w = await leadEscreve(t, c.cx, CEL);
        const sAdmin = sessao(c.uAdmin);
        const sAtend = sessao(c.uAtend);
        const uFora = await t.criarUsuario("fora@sessao.teste", "Fora");
        const sFora = sessao(uFora);
        expect(await nina.membroAdmin(sAdmin)).toBe(c.mAdmin);
        expect(await nina.membroAdmin(sAtend)).toBeNull();
        expect(await nina.membroAtivo(sAtend)).toBe(c.mAtend);
        expect(await nina.membroAtivo(sFora)).toBeNull();
        expect(await nina.numerosDoContato(sAdmin, w.conversa)).toEqual({
          contatoId: w.contato,
          nome: "Ana Lima",
          // Y10, variante B: as duas origens separadas, mesmo com o mesmo número (o registrar_entrada
          // grava o contatos.telefone); quem chama aplica a regra de cada uma
          valores: [
            { valor: CEL, origem: "identificador" },
            { valor: CEL, origem: "contato" },
          ],
        });
        await t.sql("update public.contatos set telefone = '5548999990000' where id = $1", [
          w.contato,
        ]);
        expect((await nina.numerosDoContato(sAdmin, w.conversa))!.valores).toEqual([
          { valor: CEL, origem: "identificador" },
          { valor: "5548999990000", origem: "contato" },
        ]);
        // quem não é membro não vê a conversa: para ele, ela não existe
        expect(await nina.numerosDoContato(sFora, w.conversa)).toBeNull();
        expect(await nina.numerosDoContato(sAdmin, SEM_ID)).toBeNull();
      },
      TEMPO_TESTE,
    );

    it(
      "a janela do contato dá a mesma prova da telefone_janela_vale (P1-9)",
      async () => {
        const c = await montar();
        const nina = criarNinaTelefone(null);
        const w = await leadEscreve(t, c.cx, CEL);
        const confere = async (rotulo: string) => {
          const janela = await nina.janelaDoContato(w.conversa, c.cx);
          const [{ vale }] = await t.sql("select public.telefone_janela_vale($1, $2, $3) as vale", [
            w.conversa,
            c.cx,
            CEL,
          ]);
          expect({ rotulo, prova: provaDaJanelaMeta(janela, c.cx, CEL, Date.now()) }).toEqual({
            rotulo,
            prova: vale,
          });
          return janela;
        };
        const j = await confere("a fala de 1 h atrás");
        expect(j.telefones).toEqual([{ valor: CEL, conexaoId: c.cx }]);
        expect(j.ultimaSemAutorEm ?? Object.values(j.falas)[0]).toEqual(expect.any(String));
        await t.sql(
          "update public.mensagens set momento = now() - interval '25 hours' where conversa_id = $1",
          [w.conversa],
        );
        const j25 = await confere("a fala de 25 h atrás");
        expect(j25.ultimaSemAutorEm ?? Object.values(j25.falas)[0]).toEqual(expect.any(String));
        // a ligação pelo WhatsApp do lead, pela conexão, abre a janela
        await t.sql(
          `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, status, iniciada_em)
           values ($1, $2, 'entrada', 'wacid.janela1', 'nao_completada', now() - interval '2 hours')`,
          [w.conversa, c.cx],
        );
        await confere("a ligação do lead pelo WhatsApp");
        // um segundo identificador da mesma conexão: a prova não vale
        await t.sql(
          "insert into public.contato_identificadores (contato_id, tipo, valor, conexao_id) values ($1, 'telefone', $2, $3)",
          [w.contato, OUTRO, c.cx],
        );
        await confere("dois identificadores na conexão");
        expect(await nina.janelaDoContato(SEM_ID, c.cx)).toEqual({
          telefones: [],
          falas: {},
          ultimaSemAutorEm: null,
        });
      },
      TEMPO_TESTE,
    );

    it(
      "os agentes: listar e garantir o que atende (o Receptivo, nunca o Ativo; o padrão quando não há)",
      async () => {
        const c = await montar();
        const nina = criarNinaTelefone(null);
        expect((await nina.listarAgentes()).map((a) => [a.id, a.atende])).toEqual([
          [c.agente, true],
        ]);
        expect((await nina.garantirAgenteQueAtende(c.mAdmin)).id).toBe(c.agente);
        await t.sql("update public.ligacao_agentes set atende = false");
        const [{ id: ativo }] = await t.sql(
          "insert into public.ligacao_agentes (nome, uso, atende, criado_em) values ('Ativo', 'ligar', false, now() - interval '1 day') returning id",
        );
        const g = await nina.garantirAgenteQueAtende(c.mAdmin);
        expect(g.id).toBe(c.agente);
        expect(g.id).not.toBe(ativo);
        expect(await t.sql("select id from public.ligacao_agentes where atende")).toEqual([
          { id: c.agente },
        ]);
        await t.sql("delete from public.ligacao_agentes where id = $1", [c.agente]);
        const novo = await nina.garantirAgenteQueAtende(c.mAdmin);
        expect(novo).toMatchObject({ atende: true, uso: "receber" });
        expect(await t.sql("select id from public.ligacao_agentes where atende")).toEqual([
          { id: novo.id },
        ]);
      },
      TEMPO_TESTE,
    );

    it(
      "P2-3: a prova da janela é uma leitura só (a telefone_janela_prova): com a troca da prova no meio (a ligação pelo WhatsApp sai e a fala entra, numa transação), ela bate com uma das duas fotos inteiras",
      async () => {
        const c = await montar();
        const nina = criarNinaTelefone(null);
        const w = await leadEscreve(t, c.cx, CEL);
        // a foto 1: a fala do lead velha (30 h) e a ligação pelo WhatsApp do lead recente (1 h)
        await t.sql(
          "update public.mensagens set momento = now() - interval '30 hours' where conversa_id = $1",
          [w.conversa],
        );
        await t.sql(
          `insert into public.ligacoes (conversa_id, conexao_id, direcao, id_externo, status, iniciada_em)
           values ($1, $2, 'entrada', 'wacid.foto1', 'nao_completada', now() - interval '1 hour')`,
          [w.conversa, c.cx],
        );
        const foto = async () => {
          const [{ j }] = await t.sql("select public.telefone_janela_prova($1, $2) as j", [
            w.conversa,
            c.cx,
          ]);
          return j as { telefones: unknown[]; ultimaFalaEm: string | null } & Record<
            string,
            unknown
          >;
        };
        /**
         * A foto como o servidor a devolve: desde a v2.1, a fala por autor (falas) e as que contam
         * para qualquer número (ultimaSemAutorEm). O banco de antes do envio da ficha do WhatsApp
         * sem o 9 só tem a ultimaFalaEm, que conta para qualquer número.
         */
        const comoServidor = (j: Awaited<ReturnType<typeof foto>>) =>
          Object.hasOwn(j, "falas")
            ? { telefones: j.telefones, falas: j["falas"], ultimaSemAutorEm: j["ultimaSemAutorEm"] }
            : { telefones: j.telefones, falas: {}, ultimaSemAutorEm: j.ultimaFalaEm };
        const foto1 = await foto();
        expect(foto1.ultimaFalaEm).not.toBeNull();
        /** A troca numa transação: a ligação sai e uma fala recente entra (a foto 2). */
        const trocar = async () => {
          await t.db.transaction(async (tx) => {
            await tx.query("delete from public.ligacoes where id_externo = 'wacid.foto1'");
            await tx.query(
              "update public.mensagens set momento = now() - interval '2 hours' where conversa_id = $1",
              [w.conversa],
            );
          });
        };
        // sem a troca: a foto 1, num pedido só
        admin.pedidos.length = 0;
        const j1 = await nina.janelaDoContato(w.conversa, c.cx);
        expect(admin.pedidos.map((p) => p.alvo)).toEqual(["rpc/telefone_janela_prova"]);
        expect(j1).toEqual(comoServidor(foto1));
        // a troca na barreira, antes da leitura: a foto 2 inteira (nunca a mistura sem fala)
        antes = async (p) => {
          if (p.alvo !== "rpc/telefone_janela_prova") return;
          antes = null;
          await trocar();
        };
        const j2 = await nina.janelaDoContato(w.conversa, c.cx);
        const foto2 = await foto();
        expect(foto2.ultimaFalaEm).not.toBeNull();
        expect(foto2.ultimaFalaEm).not.toBe(foto1.ultimaFalaEm);
        expect(j2).toEqual(comoServidor(foto2));
        expect([comoServidor(foto1), comoServidor(foto2)]).toContainEqual(j2);
      },
      TEMPO_TESTE,
    );

    it(
      "P2-2: a garantia de quem atende não desfaz a escolha de outro pedido (B escolhido depois da listagem e antes da garantia de A): B continua atendendo",
      async () => {
        const c = await montar();
        const nina = criarNinaTelefone(null);
        await t.sql("update public.ligacao_agentes set atende = false");
        const [{ id: b }] = await t.sql(
          "insert into public.ligacao_agentes (nome, atende) values ('Bia', false) returning id",
        );
        // A (o agente do cenário) é o Receptivo mais antigo: a garantia o escolheria
        antes = async (p) => {
          if (p.alvo !== "rpc/telefone_garantir_atende") return;
          antes = null;
          await t.sql("select public.ligacao_agente_atender($1)", [b]);
        };
        const g = await nina.garantirAgenteQueAtende(c.mAdmin);
        expect(g.id).toBe(b);
        expect(await t.sql("select id from public.ligacao_agentes where atende")).toEqual([
          { id: b },
        ]);
        // a linha não foi marcada: a garantia não escolheu ninguém
        expect((await banco.lerLinha())!.parametros.atendePendente).toBeFalsy();
        // sem disputa: A passa a atender e a linha liga o atendePendente, com a revisão nova
        await t.sql("update public.ligacao_agentes set atende = false");
        await t.sql("delete from public.ligacao_agentes where id = $1", [b]);
        const g2 = await nina.garantirAgenteQueAtende(c.mAdmin);
        expect(g2.id).toBe(c.agente);
        const l = (await banco.lerLinha())!;
        expect(l.parametros.atendePendente).toBe(true);
        expect(l.parametros.atualizadaEm).not.toBe(REVISAO_INICIAL);
      },
      TEMPO_TESTE,
    );

    it(
      "P2-1: o toque sem destino vai pela edge do ref da fábrica: com o endereço ainda não registrado, registra e toca, nessa ordem; recusado, ref inválido ou sem ref, não toca; o destino explícito vale",
      async () => {
        await montar();
        const TOQUE = new Set([
          "rpc/motor_endereco_edge",
          "rpc/acordar_motor",
          "rpc/motor_endereco",
        ]);
        const rpcs = () => admin.pedidos.filter((p) => TOQUE.has(p.alvo)).map((p) => p.alvo);
        const urlEdge = async () =>
          (await t.sql("select url_edge from public.motor where id"))[0]?.url_edge ?? null;
        await t.sql("update public.motor set url_edge = null where id");
        // sem ref: nada (nunca o site legado)
        await criarNinaTelefone(null).acordar(null);
        expect(rpcs()).toEqual([]);
        // o ref fora do formato: nem vai ao banco
        await criarNinaTelefone("REF-INVALIDO").acordar(null);
        expect(rpcs()).toEqual([]);
        // o ref da fábrica, com o endereço ainda não registrado: registra, depois toca
        const ref1 = `adaptador${String(Date.now()).slice(-11)}`;
        await criarNinaTelefone(ref1).acordar(null);
        expect(rpcs()).toEqual(["rpc/motor_endereco_edge", "rpc/acordar_motor"]);
        expect(await urlEdge()).toBe(`https://${ref1}.supabase.co/functions/v1/nina-worker`);
        // recusado (outro ref já registrado): só o registro, sem toque
        admin.pedidos.length = 0;
        const ref2 = `outroref${String(Date.now()).slice(-12)}`;
        await criarNinaTelefone(ref2).acordar(null);
        expect(rpcs()).toEqual(["rpc/motor_endereco_edge"]);
        expect(await urlEdge()).toBe(`https://${ref1}.supabase.co/functions/v1/nina-worker`);
        // o destino explícito (o do callback) vale, mesmo com o ref da fábrica
        admin.pedidos.length = 0;
        await criarNinaTelefone(ref2).acordar({ via: "site", origem: null });
        expect(rpcs()).toEqual(["rpc/acordar_motor"]);
      },
      TEMPO_TESTE,
    );

    it(
      "P3-3: os requisitos da ativação presentes: a chave da voz cifrada com o AAD dela (cadastrada e ativa, ou cadastrada e não ativa), a voz escolhida e o nome da empresa",
      async () => {
        await montar();
        const nina = criarNinaTelefone(null);
        const id = "6f1c2b8e-0d3a-4c5e-9f7a-1b2c3d4e5f60";
        // uma chave fictícia, nunca impressa: a comparação é por igualdade
        const chave = `sk_ficticia_${String(Date.now())}`;
        await t.sql(
          `insert into public.ia_chaves (id, finalidade, provedor, modelo, chave_cifrada, ultimos4, status)
           values ($1, 'voz', 'elevenlabs', 'eleven_v4', $2, right($3, 4), 'ativa')`,
          [id, await cifrar(chave, aadChave(id)), chave],
        );
        expect((await nina.chaveDaVoz()) === chave).toBe(true);
        expect(await nina.chaveDaVozAtiva()).toBe(true);
        // cadastrada, mas não ativa: a chave continua legível, e a ativa diz que não
        await t.sql("update public.ia_chaves set status = 'invalida' where id = $1", [id]);
        expect((await nina.chaveDaVoz()) === chave).toBe(true);
        expect(await nina.chaveDaVozAtiva()).toBe(false);
        // ativa, mas sem a chave guardada: nenhuma das duas
        await t.sql(
          "update public.ia_chaves set status = 'ativa', chave_cifrada = null where id = $1",
          [id],
        );
        expect(await nina.chaveDaVoz()).toBeNull();
        expect(await nina.chaveDaVozAtiva()).toBe(false);
        // a voz escolhida e o nome da empresa (a versão mais recente do Contexto)
        await t.sql(
          "update public.configuracao set voz_id = 'voz_bia_1', voz_nome = 'Bia' where id = 1",
        );
        expect(await nina.vozPadrao()).toBe("voz_bia_1");
        await t.sql("insert into public.contexto_versoes (empresa_oferta) values ('Antiga Ltda')");
        await t.sql(
          "insert into public.contexto_versoes (empresa_oferta) values ('Somos a Padaria Pão Bom. Vendemos pães.')",
        );
        expect(await nina.nomeDaEmpresa()).toBe("Padaria Pão Bom");
      },
      TEMPO_TESTE,
    );

    it(
      "o resto da porta, pelas funções de hoje: conta, conversa, ligação, conexão e o tronco da Meta",
      async () => {
        const c = await montar();
        const nina = criarNinaTelefone(null);
        const w = await leadEscreve(t, c.cx, CEL);
        expect(await nina.chaveDaVoz()).toBeNull();
        expect(await nina.chaveDaVozAtiva()).toBe(false);
        expect(await nina.vozPadrao()).toBeNull();
        expect(await nina.limites()).toEqual({ simultaneas: 100, porDia: 5000, porContato: 100 });
        expect(await nina.contexto()).toEqual({ texto: expect.any(String), criadoEm: null });
        expect(await nina.nomeDaEmpresa()).toBeNull();
        expect(await nina.ligacoesAtivas()).toBe(true);
        expect(await nina.modoTeste()).toBe(false);
        expect(await nina.modoDaConversa(w.conversa)).toBe("nina");
        expect(await nina.primeiroNome(w.conversa)).toBe("Ana Lima");
        expect(await nina.primeiroNome(SEM_ID)).toBeNull();
        expect((await nina.lead(w.conversa)).nome).toBe("Ana Lima");
        expect((await nina.conexaoAtiva())?.id).toBe(c.cx);
        expect(await nina.destinoDoContato(w.conversa, c.cx)).toEqual([
          expect.objectContaining({ tipo: "telefone", valor: CEL }),
        ]);

        const e = await entrada(t, c, CEL);
        expect(await nina.passarParaEquipe(e.ligacao_id!)).toBe(true);
        expect(await nina.encerrar(e.ext, FIM)).toEqual({
          ligacaoId: e.ligacao_id,
          conversaId: w.conversa,
        });

        // o tronco da Meta (P2-2, AE1)
        expect(await nina.canalMeta()).toBeNull();
        await t.sql(
          `update public.conexoes
              set parametros = jsonb_set(parametros, '{ligacoes}', parametros->'ligacoes' ||
                  '{"eleven": {"troncoId": "tronco_1"}, "atualizadaEm": "2026-12-01T00:00:00.000Z"}'::jsonb)
            where id = $1`,
          [c.cx],
        );
        expect(await nina.canalMeta()).toEqual({ conexaoId: c.cx, troncoId: "tronco_1" });
        expect(await nina.espelharMeta(c.cx, "tronco_2", "agent_tel_1")).toBe(false);
        expect(await nina.espelharMeta(c.cx, "tronco_1", "agent_tel_1")).toBe(true);
        const [{ agente }] = await t.sql(
          "select parametros->'ligacoes'->'eleven'->>'agenteId' as agente from public.conexoes where id = $1",
          [c.cx],
        );
        expect(agente).toBe("agent_tel_1");
      },
      TEMPO_TESTE,
    );
  });

  // -------------------------------------------------------------------------
  // P2-4 e P3-2: as listas inteiras com o teto do PostgREST, e o HEAD
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // Desvio 124 do PR 2: a resposta sem representação
  // -------------------------------------------------------------------------

  // O supabase-js de verdade lê a resposta 2xx sem corpo como data null e error null. Só a lista
  // que o PostgREST devolveu prova a ausência: a sem representação lança fora_do_formato (classes
  // 1 e 3 da tabela do desvio 124), e a lista vazia continua valendo o que valia
  describe("desvio 124 do PR 2: a resposta sem representação", () => {
    const FORA = { name: "ErroBanco", codigo: "fora_do_formato" };

    /** O adaptador sobre o cliente cujo pedido que casa volta 200 sem corpo. */
    function semCorpo(casa: (p: PedidoFalso) => boolean, maxLinhas?: number): PortaBancoTelefone {
      admin = clienteFalso(t, { semCorpo: casa, ...(maxLinhas ? { maxLinhas } : {}) });
      estado.admin = admin;
      return criarBancoTelefone();
    }

    it(
      "as leituras de uma linha (a linha, os segredos, a ligação, a última, o gêmeo, o destino preso): a lista vazia é 'não existe'; a sem representação lança",
      async () => {
        const c = await montar();
        await leadEscreve(t, c.cx, CEL);
        const e = await entrada(t, c, CEL);
        const leituras = (b: PortaBancoTelefone) =>
          [
            ["lerLinha", () => b.lerLinha()],
            ["lerLinhaPorId", () => b.lerLinhaPorId(c.linha)],
            ["lerSegredosLinha", () => b.lerSegredosLinha(c.linha)],
            ["lerLigacao", () => b.lerLigacao(e.ligacao_id!)],
            ["lerLigacaoPorIdExterno", () => b.lerLigacaoPorIdExterno(e.ext)],
            ["ultimaLigacao", () => b.ultimaLigacao(c.linha)],
            ["gemeoRegistrado", () => b.gemeoRegistrado("agent_tel_1")],
            ["rodadaTemDestinoPreso", () => b.rodadaTemDestinoPreso(SEM_ID)],
          ] as const;
        // com a lista: o que existe e o que não existe, como antes
        expect(await banco.lerLinhaPorId(c.linha)).toMatchObject({ id: c.linha });
        expect(await banco.lerLinhaPorId(SEM_ID)).toBeNull();
        expect(await banco.lerLigacao(e.ligacao_id!)).toMatchObject({ idExterno: e.ext });
        expect(await banco.lerLigacao(SEM_ID)).toBeNull();
        expect(await banco.lerLigacaoPorIdExterno("conv_que_nao_existe")).toBeNull();
        expect(await banco.ultimaLigacao(c.linha)).toMatchObject({ status: "em_andamento" });
        expect(await banco.ultimaLigacao(SEM_ID)).toBeNull();
        expect(await banco.gemeoRegistrado("agent_tel_1")).toBe(true);
        expect(await banco.gemeoRegistrado("agent_que_nao_existe")).toBe(false);
        expect(await banco.rodadaTemDestinoPreso(SEM_ID)).toBe(false);
        await expect(banco.lerSegredosLinha(SEM_ID)).resolves.toBeDefined();
        // sem representação: nenhuma vira "não existe"
        const b = semCorpo((p) => p.metodo === "GET");
        for (const [nome, ler] of leituras(b)) {
          await expect(ler(), nome).rejects.toMatchObject(FORA);
        }
      },
      TEMPO_TESTE,
    );

    it(
      "a página seguinte sem representação não encerra a lista com o que já leu (as ligações da rodada, o não ligar, os gêmeos)",
      async () => {
        const c = await montar();
        const nums = ["5548911110001", "5548911110002", "5548911110003"];
        for (const n of nums) {
          await t.sql(
            "insert into public.telefone_oposicoes (numero, origem) values ($1, 'equipe')",
            [n],
          );
        }
        for (let i = 0; i < 2; i++) {
          await t.sql("insert into public.ligacao_agentes (nome, atende) values ($1, false)", [
            `Agente ${i}`,
          ]);
        }
        const exts: string[] = [];
        for (const n of ["5548922220001", "5548922220002", "5548922220003"]) {
          await leadEscreve(t, c.cx, n);
          exts.push((await entrada(t, c, n, { ext: `conv_corpo_${n}` })).ext);
        }
        // a 2ª página de cada lista (a do cursor) volta sem corpo; a 1ª, com 2 linhas
        const segunda = (p: PedidoFalso) =>
          p.metodo === "GET" &&
          [...p.params.entries()].some(
            ([k, v]) => ["id", "numero"].includes(k) && v.startsWith("gt."),
          );
        const b = semCorpo(segunda, 2);
        await expect(b.ligacoesNaRodada(exts)).rejects.toMatchObject(FORA);
        await expect(b.oposicoesDe(nums)).rejects.toMatchObject(FORA);
        await expect(b.listarOposicoes()).rejects.toMatchObject(FORA);
        await expect(b.listarGemeos()).rejects.toMatchObject(FORA);
        await expect(b.ligacoesEmAndamentoDaLinha(c.linha)).rejects.toMatchObject(FORA);
        // com as páginas inteiras, as listas vêm completas
        const inteiro = semCorpo(() => false, 2);
        expect([...(await inteiro.ligacoesNaRodada(exts)).keys()].sort()).toEqual([...exts].sort());
        expect([...(await inteiro.oposicoesDe(nums)).keys()].sort()).toEqual(nums);
        expect(await inteiro.ligacoesNaRodada([])).toEqual(new Map());
      },
      TEMPO_TESTE,
    );

    it(
      "as gravações que conferem a linha gravada (UPDATE e DELETE com select, as funções booleanas): sem representação lançam, nunca 'não aplicou'",
      async () => {
        const c = await montar();
        await leadEscreve(t, c.cx, CEL);
        const r = await t.sql(
          "insert into public.ligacao_agentes (nome, uso, atende) values ('Sem canais', 'ligar', false) returning id",
        );
        const avulso = r[0].id as string;
        // com a resposta: o false do banco continua "não aplicou"
        expect(await banco.gravarGemeo(SEM_ID, { linhaVersaoConfig: 1 })).toBe(false);
        expect(await banco.gravarAjustes(SEM_ID, { tetoDiario: 20 })).toBe(false);
        expect(await banco.apagarLinha(c.linha, "2000-01-01T00:00:00.000Z")).toBe(false);
        expect(await banco.confirmarSaida(SEM_ID, SEM_ID, "conv_x", null)).toBe(false);
        // sem representação (a escrita pode ter valido): lança
        const b = semCorpo((p) => p.metodo !== "GET");
        await expect(b.gravarGemeo(c.agente, { linhaVersaoConfig: 2 })).rejects.toMatchObject(FORA);
        await expect(b.gravarAjustes(c.linha, { tetoDiario: 20 })).rejects.toMatchObject(FORA);
        await expect(b.gravarLinha(c.linha, c.g, c.g.atualizadaEm)).rejects.toMatchObject(FORA);
        await expect(b.confirmarSaida(SEM_ID, SEM_ID, "conv_x", null)).rejects.toMatchObject(FORA);
        await expect(b.apagarAgenteSemCanais(avulso)).rejects.toMatchObject(FORA);
        await expect(b.apagarLinha(c.linha, c.g.atualizadaEm)).rejects.toMatchObject(FORA);
        // a releitura do gravarLinha com o HMAC (a linha mudou?) também só vale com a lista
        await expect(
          semCorpo((p) => p.metodo === "GET").gravarLinha(c.linha, c.g, c.g.atualizadaEm, {
            ligacaoHmac: "hmac-do-teste",
          }),
        ).rejects.toMatchObject(FORA);
      },
      TEMPO_TESTE,
    );

    it(
      "criar a linha sem representação lança (nunca a linha criada sem prova)",
      async () => {
        const uAdmin = await t.criarUsuario("admin@semcorpo.teste", "Admin");
        const [{ id: membro }] = await t.sql("select id from public.membros where user_id = $1", [
          uAdmin,
        ]);
        const nova = {
          provedor: "twilio" as const,
          preset: null,
          numero: NUMERO_LINHA,
          nomeEmpresa: "Loja",
          parametros: novaGravada(CONEXAO, Date.now()),
          criadoPor: membro,
        };
        await expect(
          semCorpo((p) => p.metodo === "POST").criarLinha(nova, "token-do-teste"),
        ).rejects.toMatchObject(FORA);
      },
      TEMPO_TESTE,
    );

    it(
      "a PortaNina: os números do contato e a prova da janela sem representação lançam; a lista vazia vale",
      async () => {
        const c = await montar();
        const nina = criarNinaTelefone(null);
        const w = await leadEscreve(t, c.cx, CEL);
        const comCorpo = sessao(c.uAdmin);
        const semIds = {
          supabase: clienteFalso(t, {
            papel: "authenticated",
            userId: c.uAdmin,
            semCorpo: (p) => p.alvo === "contato_identificadores",
          }),
          userId: c.uAdmin,
        } as unknown as ContextoUsuario;
        expect((await nina.numerosDoContato(comCorpo, w.conversa))!.valores).toHaveLength(2);
        await expect(nina.numerosDoContato(semIds, w.conversa)).rejects.toMatchObject(FORA);
        // sem o identificador (a lista vazia): só o contatos.telefone, como antes
        await t.sql("delete from public.contato_identificadores where contato_id = $1", [
          w.contato,
        ]);
        expect((await nina.numerosDoContato(comCorpo, w.conversa))!.valores).toEqual([
          { valor: CEL, origem: "contato" },
        ]);
        expect((await nina.janelaDoContato(w.conversa, c.cx)).telefones).toEqual([]);
        semCorpo((p) => p.alvo === "rpc/telefone_janela_prova");
        await expect(nina.janelaDoContato(w.conversa, c.cx)).rejects.toMatchObject(FORA);
      },
      TEMPO_TESTE,
    );

    it(
      "os agentes da voz (agentes-banco): a lista e as gravações sem representação lançam; o vazio vale",
      async () => {
        const c = await montar();
        const ag = await import("@/features/mensageria/ligacoes/agentes-banco.server");
        const nina = criarNinaTelefone(null);
        // com a resposta: o que não existe continua "não aplicou"
        expect((await ag.listarAgentes()).map((a) => a.id)).toContain(c.agente);
        expect(await ag.gravarSincronia(SEM_ID, { erroSincronia: null })).toBe(false);
        expect(await ag.apagarLinhaAgente(SEM_ID)).toBe(false);
        expect(await ag.paginaDeAgentes(c.agente, 10)).toEqual(
          expect.not.arrayContaining([expect.objectContaining({ id: c.agente })]),
        );
        semCorpo(() => true);
        await expect(ag.listarAgentes()).rejects.toThrow("ler_agentes:fora_do_formato");
        await expect(ag.paginaDeAgentes(null, 10)).rejects.toThrow("ler_agentes:fora_do_formato");
        await expect(nina.listarAgentes()).rejects.toThrow("ler_agentes:fora_do_formato");
        await expect(ag.gravarSincronia(c.agente, { erroSincronia: "x" })).rejects.toThrow(
          "sincronia_agente:fora_do_formato",
        );
        await expect(ag.apagarLinhaAgente(SEM_ID)).rejects.toThrow("apagar_agente:fora_do_formato");
        await expect(
          ag.gravarLimites({ simultaneas: 100, porDia: 5000, porContato: 100 }),
        ).rejects.toThrow("gravar_limites:fora_do_formato");
      },
      TEMPO_TESTE,
    );

    // P2-2 da rodada 4 do Sol na integração: o pós e as presas decidem o texto depois pela leitura
    // de verdade da conexão ativa (a do núcleo, pela PortaNina). Sem representação, ela lança: nada
    // é gravado (o "sem texto depois" é irrevogável na RPC) e o reenvio do pós, ou a próxima passada
    // das presas, decide com a resposta. Zero linhas de verdade grava false; a linha válida, true.
    it(
      "P2-2 da rodada 4: a conexão ativa sem representação, no pós e nas presas, lança sem gravar; a lista vazia de verdade grava false; a linha válida, true",
      async () => {
        const c = await montar();
        await leadEscreve(t, c.cx, CEL);
        const portas = (): PortasTelefone => ({
          banco: criarBancoTelefone(),
          nina: criarNinaTelefone(null),
          ref: null,
          edgePronta: async () => true,
        });
        const comCorpo = () => {
          admin = clienteFalso(t, { antes: (p) => antes?.(p) });
          estado.admin = admin;
        };
        const agora = Date.now();
        for (const origem of ["pos", "presas"] as const) {
          const e = await entrada(t, c, CEL);
          const lig = (await banco.lerLigacao(e.ligacao_id!))!;
          // a leitura da conexão ativa (e só ela) volta sem corpo
          semCorpo((p) => p.metodo === "GET" && p.alvo === "conexoes");
          const p = portas();
          await expect(p.nina.conexaoAtiva()).rejects.toMatchObject(FORA);
          await expect(alcanceOuErro(p.nina, lig.conversaId, CEL, agora)).rejects.toMatchObject(
            FORA,
          );
          // a abertura da voz segue com o "não alcança" de sempre, sem lançar
          expect(await textoDepoisAlcanca(p.nina, lig.conversaId, CEL, agora)).toEqual({
            alcanca: false,
            conexaoId: null,
          });
          await expect(concluirPos(p, lig, FIM, {}, agora, origem)).rejects.toMatchObject(FORA);
          // nada gravado: em andamento e sem decisão, para a próxima tentativa
          expect(await banco.lerLigacao(lig.id)).toMatchObject({
            status: "em_andamento",
            textoDepois: null,
          });
          // a próxima tentativa, com a resposta: a linha válida autoriza
          comCorpo();
          expect(await concluirPos(portas(), lig, FIM, {}, agora, origem)).toMatchObject({
            ligacaoId: lig.id,
            decisao: "armada",
          });
          expect(await banco.lerLigacao(lig.id)).toMatchObject({
            status: "concluida",
            textoDepois: true,
          });
        }
        // zero linhas de verdade: a recusa de sempre, false gravado
        await t.sql("update public.conexoes set ativa = false");
        const e = await entrada(t, c, CEL);
        const lig = (await banco.lerLigacao(e.ligacao_id!))!;
        expect(await portas().nina.conexaoAtiva()).toBeNull();
        expect(await concluirPos(portas(), lig, FIM, {}, agora, "pos")).toMatchObject({
          ligacaoId: lig.id,
        });
        expect(await banco.lerLigacao(lig.id)).toMatchObject({
          status: "concluida",
          textoDepois: false,
        });
      },
      TEMPO_TESTE,
    );

    // P2-1 da rodada 4 do Sol (o envio 6): a reconferência antes do provedor pela
    // telefone_pode_discar_2. Depois de uma reserva válida, só o 'pode' do banco vira o null (pode)
    // da porta; o motivo continua motivo; a resposta sem representação lança, nunca "pode"
    it.skipIf(!temPodeDiscar2(base))(
      "P2-1 da rodada 4: depois de uma reserva válida, o podeDiscar pela telefone_pode_discar_2: 'pode' é null, o motivo vale, e a sem representação lança",
      async () => {
        const c = await montar();
        const w = await leadEscreve(t, c.cx, CEL);
        const r = await banco.iniciarSaida({
          conversaId: w.conversa,
          agenteId: c.agente,
          objetivo: null,
          numero: CEL,
        });
        expect(r).toMatchObject({ permitida: true, motivo: null });
        const lig = r.ligacaoId!;
        const n = admin.pedidos.length;
        expect(await banco.podeDiscar(lig)).toBeNull();
        expect(admin.pedidos.slice(n).map((p) => p.alvo)).toEqual(["rpc/telefone_pode_discar_2"]);
        // sem representação: lança, e a reserva continua aberta e provisória (nada a discar)
        const b = semCorpo((p) => p.alvo === "rpc/telefone_pode_discar_2");
        await expect(b.podeDiscar(lig)).rejects.toMatchObject({
          ...FORA,
          operacao: "telefone_pode_discar_2",
        });
        expect(await banco.lerLigacao(lig)).toMatchObject({
          status: "em_andamento",
          idExterno: `saida-${lig}`,
        });
        // de volta com a resposta: a recusa de verdade continua recusa
        admin = clienteFalso(t, { antes: (p) => antes?.(p) });
        estado.admin = admin;
        await t.sql("insert into public.telefone_oposicoes (numero, origem) values ($1, 'voz')", [
          CEL,
        ]);
        expect(await banco.podeDiscar(lig)).toBe("nao_ligar");
        expect(await banco.podeDiscar(SEM_ID)).toBe("ligacao_invalida");
      },
      TEMPO_TESTE,
    );
  });

  describe("as listas inteiras e o PostgREST falso", () => {
    it(
      "P2-4: com o teto de linhas (2) menor que a página, as listas passam pela página seguinte e vêm inteiras, na ordem",
      async () => {
        const c = await montar();
        expect(PAGINA_TELEFONE).toBeGreaterThan(2);
        // as oposições ativas: 5, com dois instantes iguais (a ordem desempata pelo número)
        const nums = [
          "5548911110001",
          "5548911110002",
          "5548911110003",
          "5548911110004",
          "5548911110005",
        ];
        for (const [i, n] of nums.entries()) {
          await t.sql(
            `insert into public.telefone_oposicoes (numero, origem, desde)
             values ($1, 'equipe', '2026-12-01 12:00:00+00'::timestamptz + ($2 || ' minutes')::interval)`,
            [n, String(i < 2 ? 0 : i)],
          );
        }
        await t.sql(
          "insert into public.telefone_oposicoes (numero, origem, situacao, liberado_em) values ('5548911110009', 'voz', 'liberada', now())",
        );
        for (let i = 0; i < 3; i++) {
          await t.sql("insert into public.ligacao_agentes (nome, atende) values ($1, false)", [
            `Agente ${i}`,
          ]);
        }
        const exts: string[] = [];
        for (const n of ["5548922220001", "5548922220002", "5548922220003"]) {
          await leadEscreve(t, c.cx, n);
          const e = await entrada(t, c, n, { ext: `conv_pagina_${n}` });
          exts.push(e.ext);
        }
        // o que se espera, lido direto do banco
        const oposicoes = (
          await t.sql(
            "select numero from public.telefone_oposicoes where situacao = 'ativa' order by desde desc, numero",
          )
        ).map((r) => r.numero);
        const gemeos = (
          await t.sql("select id from public.ligacao_agentes order by criado_em, id")
        ).map((r) => r.id);
        const andamento = (
          await t.sql(
            "select id from public.ligacoes where linha_id = $1 and status = 'em_andamento' order by iniciada_em, id",
            [c.linha],
          )
        ).map((r) => r.id);
        expect([oposicoes.length, gemeos.length, andamento.length]).toEqual([5, 4, 3]);

        admin = clienteFalso(t, { maxLinhas: 2 });
        estado.admin = admin;
        const b = criarBancoTelefone();
        expect((await b.listarOposicoes()).map((o) => o.numero)).toEqual(oposicoes);
        expect((await b.listarGemeos()).map((g) => g.agenteId)).toEqual(gemeos);
        expect((await b.ligacoesEmAndamentoDaLinha(c.linha)).map((l) => l.id)).toEqual(andamento);
        expect([...(await b.oposicoesDe([...nums, "5548911110009"])).keys()].sort()).toEqual(
          [...nums].sort(),
        );
        expect([...(await b.ligacoesNaRodada(exts)).keys()].sort()).toEqual([...exts].sort());
        // cada lista passou da primeira página (o teto cortou) e parou na página vazia
        const daLista = admin.pedidos.filter((p) => p.alvo === "telefone_oposicoes");
        expect(daLista.length).toBeGreaterThanOrEqual(4);
      },
      TEMPO_TESTE,
    );

    it("P3-2: o HEAD do PostgREST falso confere a projeção, a ordem e o limite como o GET", async () => {
      await montar();
      const get = await admin.from("ligacoes").select("nao_existe");
      const head = await admin
        .from("ligacoes")
        .select("nao_existe", { count: "exact", head: true });
      expect(get.error?.code).toBe("42703");
      expect(head.error).not.toBeNull();
      const ordem = await admin
        .from("ligacoes")
        .select("id", { count: "exact", head: true })
        .order("nao_existe");
      expect(ordem.error).not.toBeNull();
      // a projeção certa conta, com o mesmo filtro do GET
      const certo = await admin
        .from("ligacoes")
        .select("id", { count: "exact", head: true })
        .eq("canal", "telefone")
        .limit(1);
      expect(certo.error).toBeNull();
      expect(certo.count).toBe(0);
    });

    /** Um id de agente que fica no começo da ordem do id (o cursor). */
    const idDe = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    /** Um id de agente que fica no fim da ordem do id. */
    const NO_FIM = "ffffffff-ffff-4fff-bfff-ffffffffff01";

    async function receptivos(quantos: number): Promise<void> {
      // dois no mesmo instante (a ordem desempata pelo id), os outros 5 min depois um do outro
      for (let i = 1; i <= quantos; i++) {
        await t.sql(
          `insert into public.ligacao_agentes (id, nome, atende, criado_em)
         values ($1, $2, false, '2026-12-01 12:00:00+00'::timestamptz + ($3 || ' minutes')::interval)`,
          [idDe(i), `Receptivo ${i}`, String(i <= 2 ? 0 : i * 5)],
        );
      }
    }

    /** O gancho que apaga, antes do n-ésimo GET de `alvo`, o que `apagar` diz (uma vez só). */
    function apagarAntesDoGet(alvo: string, n: number, apagar: string, params: unknown[]): void {
      let gets = 0;
      antes = async (p) => {
        if (p.metodo !== "GET" || p.alvo !== alvo) return;
        gets += 1;
        if (gets !== n) return;
        antes = null;
        await t.sql(apagar, params);
      };
    }

    it(
      "P2-2 da revisão 2: com o teto de linhas (2) menor que a página, a PortaNina lista os agentes inteiros, na ordem (criado_em, id), e acha quem atende depois do teto, sem disputar",
      async () => {
        const c = await montar();
        await t.sql("update public.ligacao_agentes set atende = false");
        await receptivos(4);
        await t.sql(
          `insert into public.ligacao_agentes (id, nome, atende, criado_em)
         values ($1, 'Quem atende', true, now() + interval '1 day')`,
          [NO_FIM],
        );
        const esperado = (
          await t.sql("select id, atende from public.ligacao_agentes order by criado_em, id")
        ).map((r) => [r.id, r.atende]);
        expect(esperado).toHaveLength(6);
        expect(esperado.at(-1)).toEqual([NO_FIM, true]);

        admin = clienteFalso(t, { maxLinhas: 2, antes: (p) => antes?.(p) });
        estado.admin = admin;
        const nina = criarNinaTelefone(null);
        expect((await nina.listarAgentes()).map((a) => [a.id, a.atende])).toEqual(esperado);
        // passou do teto pelas páginas seguintes e parou na página vazia (6 / 2 + 1)
        const gets = () =>
          admin.pedidos.filter((p) => p.metodo === "GET" && p.alvo === "ligacao_agentes");
        expect(gets()).toHaveLength(4);

        // quem atende está depois do teto: a garantia o acha na lista inteira, sem a função
        admin.pedidos.length = 0;
        expect((await nina.garantirAgenteQueAtende(c.mAdmin)).id).toBe(NO_FIM);
        expect(admin.pedidos.map((p) => p.alvo)).not.toContain("rpc/telefone_garantir_atende");
        expect(await t.sql("select id from public.ligacao_agentes where atende")).toEqual([
          { id: NO_FIM },
        ]);
        expect((await banco.lerLinha())!.parametros.atendePendente).toBeFalsy();

        // ninguém atende: o Receptivo mais antigo passa a atender, e a garantia o lê pelo id que a
        // função devolve
        await t.sql("update public.ligacao_agentes set atende = false");
        admin.pedidos.length = 0;
        const g = await nina.garantirAgenteQueAtende(c.mAdmin);
        expect(g).toMatchObject({ id: idDe(1), atende: true });
        expect(
          admin.pedidos.filter((p) => p.alvo === "rpc/telefone_garantir_atende"),
        ).toHaveLength(1);
        expect(await t.sql("select id from public.ligacao_agentes where atende")).toEqual([
          { id: idDe(1) },
        ]);
      },
      TEMPO_TESTE,
    );

    it(
      "P2-2 da revisão 2: o registro apagado antes do cursor (entre a 1ª e a 2ª página) não faz a lista pular o seguinte: os gêmeos, os agentes e as oposições vêm com todos os que ficaram, na ordem",
      async () => {
        await montar();
        await receptivos(5);
        const nums = [
          "5548911110001",
          "5548911110002",
          "5548911110003",
          "5548911110004",
          "5548911110005",
        ];
        for (const [i, n] of nums.entries()) {
          await t.sql(
            `insert into public.telefone_oposicoes (numero, origem, desde)
           values ($1, 'equipe', '2026-12-01 12:00:00+00'::timestamptz + ($2 || ' minutes')::interval)`,
            [n, String(i)],
          );
        }
        const agentesNoBanco = async () =>
          (await t.sql("select id from public.ligacao_agentes order by criado_em, id")).map(
            (r) => r.id as string,
          );
        const oposicoesNoBanco = async () =>
          (
            await t.sql(
              "select numero from public.telefone_oposicoes where situacao = 'ativa' order by desde desc, numero",
            )
          ).map((r) => r.numero as string);
        const agentesAntes = await agentesNoBanco();
        const oposicoesAntes = await oposicoesNoBanco();
        expect([agentesAntes.length, oposicoesAntes.length]).toEqual([6, 5]);

        admin = clienteFalso(t, { maxLinhas: 2, antes: (p) => antes?.(p) });
        estado.admin = admin;
        const b = criarBancoTelefone();
        const nina = criarNinaTelefone(null);

        // o 1º pela ordem do id sai antes da 2ª página: o 3º não pode sumir (o deslocamento pulava)
        apagarAntesDoGet(
          "ligacao_agentes",
          2,
          "delete from public.ligacao_agentes where id = $1",
          [idDe(1)],
        );
        const gemeos = (await b.listarGemeos()).map((g) => g.agenteId);
        expect(antes).toBeNull();
        const ficaram1 = await agentesNoBanco();
        expect(ficaram1).toHaveLength(5);
        expect(gemeos).toEqual(expect.arrayContaining(ficaram1));
        // o apagado já tinha vindo na 1ª página, e a ordem é a de sempre
        expect(gemeos).toEqual(agentesAntes);

        apagarAntesDoGet(
          "ligacao_agentes",
          2,
          "delete from public.ligacao_agentes where id = $1",
          [idDe(2)],
        );
        const agentes = (await nina.listarAgentes()).map((a) => a.id);
        expect(antes).toBeNull();
        const ficaram2 = await agentesNoBanco();
        expect(ficaram2).toHaveLength(4);
        expect(agentes).toEqual(expect.arrayContaining(ficaram2));
        expect(agentes).toEqual(ficaram1);

        apagarAntesDoGet(
          "telefone_oposicoes",
          2,
          "delete from public.telefone_oposicoes where numero = $1",
          [nums[0]],
        );
        const oposicoes = (await b.listarOposicoes()).map((o) => o.numero);
        expect(antes).toBeNull();
        const ficaram3 = await oposicoesNoBanco();
        expect(ficaram3).toHaveLength(4);
        expect(oposicoes).toEqual(expect.arrayContaining(ficaram3));
        expect(oposicoes).toEqual(oposicoesAntes);
      },
      TEMPO_TESTE,
    );

    it(
      "P2-2 da revisão 2: a intenção de criar um gêmeo achada pela marca, com um dos ids já na coluna de um agente (o 3º da ordem, logo depois do teto de linhas, com o 1º apagado entre as páginas): o registrado nunca é apagado, o sem registro sai pelo DELETE e a intenção sai",
      async () => {
        const marca = "marcap22registro";
        const agoraMs = Date.now();
        const dono = "dono-do-teste-p22";
        const c = await montar({
          criando: {
            tipo: "agente",
            marca,
            ate: new Date(agoraMs - 60_000).toISOString(),
            nome: `Bia ${marca}`,
          },
          reconciliando: { dono, ate: new Date(agoraMs + 110_000).toISOString() },
        });
        await receptivos(4);
        // o registrado é o 3º pela ordem (criado_em, id): o 1º da 2ª página de uma lista com o teto
        // (2); com o 1º apagado entre as páginas, o deslocamento o pulava, e a ausência na lista
        // mandava apagar
        await t.sql(
          `insert into public.ligacao_agentes (id, nome, atende, linha_id_externo, criado_em)
         values ($1, 'Bia', false, 'agent_registrado', '2026-12-01 12:05:00+00')`,
          [NO_FIM],
        );
        const eleven = elevenFalsa();
        eleven.estado.agentes.set("agent_registrado", { name: `Bia ${marca}`, config: {} });
        eleven.estado.agentes.set("agent_perdido", { name: `Bia ${marca}`, config: {} });

        admin = clienteFalso(t, { maxLinhas: 2, antes: (p) => antes?.(p) });
        estado.admin = admin;
        apagarAntesDoGet(
          "ligacao_agentes",
          2,
          "delete from public.ligacao_agentes where id = $1",
          [idDe(1)],
        );
        const portas: PortasTelefone = {
          banco: criarBancoTelefone(),
          nina: criarNinaTelefone(null),
          http: { fetch: eleven.fetch, prazoMs: 5_000 },
          edgePronta: async () => true,
        };
        expect(
          await resolverAntesDeCriar(portas, "chave-falsa", c.linha, dono, Date.now() + 60_000),
        ).toBe("ok");
        expect(eleven.pedidosDe("DELETE", "/agents/agent_registrado")).toHaveLength(0);
        expect(eleven.estado.agentes.has("agent_registrado")).toBe(true);
        expect(eleven.pedidosDe("DELETE", "/agents/agent_perdido")).toHaveLength(1);
        expect(eleven.estado.agentes.has("agent_perdido")).toBe(false);
        const l = (await portas.banco.lerLinhaPorId(c.linha))!;
        expect(l.parametros.criando).toBeUndefined();
        expect(l.parametros.sobras ?? []).toEqual([]);
        // a conferência é pontual, pelo id externo, nunca a ausência numa lista
        expect(
          admin.pedidos
            .filter((p) => p.alvo === "ligacao_agentes")
            .map((p) => [p.metodo, p.params.get("linha_id_externo")]),
        ).toEqual([
          ["GET", "eq.agent_registrado"],
          ["GET", "eq.agent_perdido"],
        ]);
      },
      TEMPO_TESTE,
    );
  });

  // -------------------------------------------------------------------------
  // As rotas da linha com as portas reais
  // -------------------------------------------------------------------------

  describe("as rotas da linha com as portas reais", () => {
    const REF = "abcdefghijklmnopqrst";

    it.each([false, true])(
      "o início, a equipe e o pós-chamada de uma entrada, de ponta a ponta no banco local, transferência %s",
      async (transferir) => {
        const c = await montar();
        const w = await leadEscreve(t, c.cx, CEL);
        // a linha nasce pelo adaptador (o token e o HMAC cifrados), como a ativação grava
        await t.sql("delete from public.linhas_telefone");
        const g = gravadaDoCenario();
        const { id } = (await banco.criarLinha(
          {
            provedor: "twilio",
            preset: null,
            numero: NUMERO_LINHA,
            nomeEmpresa: "Empresa Teste",
            parametros: g,
            criadoPor: c.mAdmin,
          },
          "token-da-ponta-a-ponta",
        ))!;
        expect(
          await banco.gravarLinha(id, g, g.atualizadaEm, {
            situacao: "ativa",
            idExterno: "phnum_teste1",
            ligacaoHmac: "hmac-da-ponta-a-ponta",
          }),
        ).toBe(true);
        const portas: PortasTelefone = {
          banco,
          nina: criarNinaTelefone(REF),
          ref: REF,
          edgePronta: async () => true,
        };
        const destino = "5511900000002";
        const agora = transferir ? Date.parse("2026-12-09T14:00:00Z") : Date.now();
        const opcoes = { portas, ambiente: { via: "edge", ref: REF }, agoraMs: agora } as const;
        if (transferir) {
          // A prova do agente em dia usa a mesma configuração que segue para a ElevenLabs.
          await t.sql(
            "update public.configuracao set voz_id = 'voz_bia_1', voz_nome = 'Bia' where id = 1",
          );
          const [agente] = await portas.nina.listarAgentes();
          const linha = (await banco.lerLinhaPorId(id))!;
          const ativa: LinhaGravada = {
            ...g,
            transferencia: "twilio",
            atualizadaEm: carimbo(g.atualizadaEm, agora),
            eleven: {
              ...g.eleven,
              segredoId: "secret_teste",
              webhookId: "wh_teste",
              ferramentaEquipeId: "tool_equipe",
              ferramentaNaoLigarId: "tool_nao_ligar",
            },
          };
          const config = await dadosDoGemeo(portas, { ...linha, parametros: ativa }, agente!, REF);
          if ("ok" in config) throw new Error("Configuração do agente indisponível");
          ativa.gemeos = {
            [c.agente]: {
              id: "agent_tel_1",
              enviado: await hashDaConfig(config),
              tentativaEm: null,
            },
          };
          expect(
            await banco.gravarLinha(id, ativa, g.atualizadaEm, {
              ajustes: { transferencia: destino },
            }),
          ).toBe(true);
          expect(
            await banco.gravarGemeo(c.agente, {
              linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
              linhaSincronizadoEm: new Date(agora).toISOString(),
            }),
          ).toBe(true);
        }

        const inicio = await processarLinha(
          pedidoDaLinha(
            id,
            "inicio",
            corpoInicio({
              agente: "agent_tel_1",
              conversa: "conv_ponta_1",
              chamado: "+554830000000",
            }),
            comBearer("token-da-ponta-a-ponta"),
          ),
          id,
          "inicio",
          opcoes,
        );
        expect(inicio.status).toBe(200);
        const v = ((await inicio.json()) as { dynamic_variables: Record<string, string> })
          .dynamic_variables;
        expect(v["nina_saudacao"]).toMatch(/^Oi, Ana!/);
        const lig = (await banco.lerLigacaoPorIdExterno("conv_ponta_1"))!;
        expect(lig).toMatchObject({
          canal: "telefone",
          linhaId: id,
          direcao: "entrada",
          conversaId: w.conversa,
          numeroExterno: CEL,
          status: "em_andamento",
        });

        // o Bearer errado não grava nada
        const errado = await processarLinha(
          pedidoDaLinha(
            id,
            "inicio",
            corpoInicio({
              agente: "agent_tel_1",
              conversa: "conv_ponta_2",
              chamado: "+554830000000",
            }),
            comBearer("outro-token"),
          ),
          id,
          "inicio",
          opcoes,
        );
        expect(errado.status).toBe(401);
        expect(await banco.lerLigacaoPorIdExterno("conv_ponta_2")).toBeNull();

        // a ferramenta da equipe, com a sessão do início
        const pedir = () =>
          processarLinha(
            pedidoDaLinha(
              id,
              "equipe",
              transferir ? JSON.stringify({ agora: true, motivo: "Dúvida de preço." }) : "{}",
              comBearer("token-da-ponta-a-ponta", v["secret__nina_sessao"]),
            ),
            id,
            "equipe",
            opcoes,
          );
        const equipe = await pedir();
        expect(equipe.status).toBe(200);
        expect((await banco.lerLigacao(lig.id))!.passouEquipe).toBe(true);
        expect(await portas.nina.modoDaConversa(w.conversa)).toBe("humano");
        const lerResumo = async () =>
          (await t.sql("select resumo from public.ligacoes where id=$1", [lig.id]))[0]!.resumo;
        if (transferir) {
          expect(await equipe.json()).toMatchObject({
            destino: "+" + destino,
            transferir_agora: true,
          });
          expect(await (await pedir()).json()).toMatchObject({
            destino: "",
            transferir_agora: false,
          });
          await expect.poll(lerResumo).toBe("Pedido de atendimento por telefone. Dúvida de preço.");
        } else {
          expect(await equipe.json()).not.toHaveProperty("destino");
        }

        // o pós-chamada assinado com o HMAC da linha
        const rodadas = () =>
          t.sql("select id from public.rodadas where conversa_id=$1 order by id", [w.conversa]);
        const antesDoPos = await rodadas();
        const pos = await processarLinha(
          await pedidoDoPos(
            id,
            corpoPos(
              {
                conversa: "conv_ponta_1",
                numeroId: "phnum_teste1",
                naoLigar: !transferir,
                equipe: transferir,
              },
              agora,
            ),
            "hmac-da-ponta-a-ponta",
            agora,
          ),
          id,
          "pos-chamada",
          opcoes,
        );
        const final = await lerResumo();
        await banco.resumirPedido(lig.id, id, "Chegou depois.");
        expect(await lerResumo()).toBe(final);
        expect(pos.status).toBe(200);
        expect(await banco.lerLigacao(lig.id)).toMatchObject({
          status: "concluida",
          passouEquipe: true,
          textoDepois: null,
        });
        expect(await rodadas()).toEqual(antesDoPos);
        const oposicao = (await banco.oposicoesDe([CEL])).get(CEL);
        if (transferir) expect(oposicao).toBeUndefined();
        else expect(oposicao).toMatchObject({ origem: "voz" });
        // o pós de outra assinatura não passa
        const falso = await processarLinha(
          await pedidoDoPos(
            id,
            corpoPos({ conversa: "conv_ponta_1", numeroId: "phnum_teste1" }, agora),
            "outro-hmac",
            agora,
          ),
          id,
          "pos-chamada",
          opcoes,
        );
        expect(falso.status).toBe(401);
      },
      TEMPO_TESTE,
    );
  });
});
