import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { Suspense, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { VERSAO_AGENTE } from "@/features/mensageria/ligacoes/tipos";
import { NOME_NUMERO_NAO_CONFIRMADO } from "@/features/mensageria/telefone/tipos";
import { BlocoLigacaoDaMensagem } from "@/features/plataforma/comum/BlocoLigacao";
import {
  ServidorConfiguracaoContexto,
  type ServidorConfiguracao,
} from "@/features/plataforma/dados/configuracao";
import {
  HISTORICO_LE_CANAL,
  ServidorLigacoesContexto,
  type ServidorLigacoes,
} from "@/features/plataforma/dados/ligacoes";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { ServidorTelefoneContexto } from "@/features/plataforma/dados/telefone";
import { criarClienteFalso, type Consulta } from "@/features/plataforma/dados/testes/clienteFalso";
import { TelaLigacoes } from "@/features/plataforma/ligacoes";
import { ProvedorPapel } from "@/features/plataforma/papel";

import { servidorTelefoneFalso } from "./telefone-falso";

// P3-14 do PR 3: com o adaptador real ligado (a mesma decisão que o servidor segue em
// temAdaptadorTelefone), o Histórico do banco pede o canal e o número de cada ligação no select de
// verdade do hook. Assim a ligação por telefone ganha o selo, sai do cartão do WhatsApp e conta os
// 32 min fixos (T35), também depois de a linha sair. O módulo da decisão é trocado aqui por um com
// o adaptador ligado; sem ele (os outros arquivos de teste), o select é o de hoje (tf4).

vi.mock("@/features/mensageria/telefone/adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: true }));

vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return { ...real, movimentoReduzido: () => true, rolarAteEMedir: () => Promise.resolve(null) };
});

const AGORA = new Date("2026-12-02T15:00:00-03:00");
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

async function carregar() {
  for (let i = 0; i < 8; i++)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5);
    });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AGORA);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const EU = {
  id: "mb-1",
  nome: "Ana",
  email: "ana@teste.com",
  papel: "admin",
  ativo: true,
  user_id: UID,
  criado_em: "2026-10-01T12:00:00.000Z",
  vistos: {},
};
const CONFIG = {
  id: 1,
  espera_lote_s: 8,
  espera_lote_max_s: 60,
  onboarding_concluido_em: "2026-10-21T12:00:00.000Z",
  atualizado_em: AGORA.toISOString(),
  worker_visto_em: AGORA.toISOString(),
  voz_id: "v1",
  voz_nome: "Voz de teste",
  ligacoes_simultaneas: 4,
  ligacoes_por_dia: 250,
  ligacoes_por_contato: 7,
};
const AGENTE = {
  id: "ag-nina",
  nome: "Nina",
  objetivo: "vendas",
  instrucoes: "",
  regras_equipe: null,
  voz_id: "v1",
  voz_nome: "Voz de teste",
  perfil: "recomendado",
  saudacao: "Oi, {nome}! Aqui é a Nina. Como posso te ajudar?",
  duracao_max_s: 600,
  silencio_s: 25,
  atende: true,
  id_externo: "agent_1",
  versao_config: VERSAO_AGENTE,
  sincronizado_em: "2026-11-12T13:00:00.000Z",
  erro_sincronia: null,
  criado_em: "2026-11-01T12:00:00.000Z",
  atualizado_em: "2026-11-01T12:00:00.000Z",
};

const ha = (min: number) => new Date(AGORA.getTime() - min * 60_000).toISOString();

function ligacao(o: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "lg-1",
    conversa_id: "cv-1",
    mensagem_id: "msg-1",
    agente_id: "ag-nina",
    direcao: "entrada",
    status: "concluida",
    iniciada_em: ha(90),
    encerrada_em: ha(88),
    duracao_s: 120,
    motivo_fim: "client_ended",
    resumo: "Ricardo quer orçamento para a loja nova.",
    transcricao: [],
    passou_equipe: false,
    conversas: {
      contato_id: "ct-1",
      contatos: {
        id: "ct-1",
        nome: "Ricardo Lima",
        nome_whatsapp: null,
        telefone: "5511988887777",
      },
    },
    ...o,
  };
}

const andando = (min: number) => ({
  status: "em_andamento",
  iniciada_em: ha(min),
  encerrada_em: null,
  duracao_s: null,
  resumo: null,
});

/**
 * O banco já migrado: a ligação antiga (de antes da telefonia) tem `canal = 'whatsapp'` pelo
 * default da coluna; a do telefone, o número do outro lado.
 */
const LIGACOES = [
  ligacao({ id: "lg-antiga", canal: "whatsapp", numero_externo: null }),
  ligacao({
    id: "lg-tel",
    mensagem_id: "msg-tel",
    direcao: "saida",
    canal: "telefone",
    numero_externo: "5511900000001",
    duracao_s: 600,
  }),
  ligacao({
    id: "lg-tel-33",
    mensagem_id: "msg-tel-33",
    canal: "telefone",
    numero_externo: "5511900000002",
    ...andando(33),
  }),
  ligacao({
    id: "lg-wa-33",
    mensagem_id: "msg-wa-33",
    canal: "whatsapp",
    numero_externo: null,
    ...andando(33),
  }),
  // a genérica renomeada pela equipe: a origem não confirmada não vem do nome (P3-14)
  ligacao({
    id: "lg-tel-renomeada",
    mensagem_id: "msg-tel-ren",
    canal: "telefone",
    numero_externo: null,
    conversas: {
      contato_id: "ct-2",
      contatos: { id: "ct-2", nome: "Cliente da loja", nome_whatsapp: null, telefone: null },
    },
  }),
];

function clienteDo() {
  return criarClienteFalso({
    uid: UID,
    consulta: (c: Consulta) => {
      switch (c.tabela) {
        case "membros":
          return { data: EU, error: null };
        case "conexoes":
        case "conexao_eventos":
        case "auditoria":
        case "contexto_versoes":
          return { data: null, error: null };
        case "ia_chaves":
          return { data: [], error: null };
        case "configuracao":
          return { data: CONFIG, error: null };
        case "ligacao_agentes":
          return { data: [AGENTE], error: null };
        case "ligacoes": {
          // como o banco: só vêm as colunas pedidas (sem "canal" no select, a linha vem sem elas)
          const linhas = String(c.valor).includes("canal")
            ? LIGACOES
            : LIGACOES.map(({ canal: _c, numero_externo: _n, ...resto }) => resto);
          const porMensagem = c.passos.find((p) => p[0] === "eq" && p[1] === "mensagem_id");
          if (porMensagem) {
            const l = linhas.find((x) => x["mensagem_id"] === porMensagem[2]);
            return { data: l ? { ...l, ligacao_agentes: { nome: "Nina" } } : null, error: null };
          }
          return { data: linhas, error: null };
        }
        default:
          return undefined;
      }
    },
    rpc: (nome) =>
      nome === "motor_pendencias_com_retornos"
        ? { data: [{ proximo_em: null, vencido_desde: null, atrasado_desde: null }], error: null }
        : undefined,
  });
}

const SERVIDOR_CONFIGURACAO = {
  estadoLigacoes: async () => ({
    ok: true,
    estado: {
      situacao: "ativa",
      requisitos: { conexaoMeta: true, chaveVoz: true, vozEscolhida: true },
      numero: "+55 11 90000-0000",
      ativadaEm: "2026-11-01T13:00:00.000Z",
      pendencias: [],
    },
  }),
  listarVozes: async () => ({ ok: true, vozes: [], atual: null }),
} as unknown as ServidorConfiguracao;

function servidorLigacoes(): ServidorLigacoes {
  const ok = async () => ({ ok: true });
  return {
    criarAgente: async () => ({ ok: true, id: "ag-novo" }),
    salvarAgente: ok,
    apagarAgente: ok,
    atender: ok,
    atualizarAgentes: ok,
    sincronizarContexto: ok,
    salvarLimites: ok,
    adotarAgenteDoTronco: ok,
  };
}

function montar(filho: ReactNode = <TelaLigacoes />) {
  const f = clienteDo();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // a linha já foi desativada (sem linha): as ligações por telefone continuam com o selo
  const tel = servidorTelefoneFalso({
    estadoLinha: async () => ({
      ok: true,
      estado: {
        situacao: "pronta",
        requisitos: { chaveVoz: true, vozEscolhida: true },
        linha: null,
        passo: null,
        pendencias: [],
      },
    }),
  });
  render(
    <QueryClientProvider client={qc}>
      <ProvedorPapel papel="admin">
        <Suspense fallback={<p>suspenso</p>}>
          <ProvedorDados fonte="banco" cliente={f.cliente}>
            <ServidorConfiguracaoContexto.Provider value={SERVIDOR_CONFIGURACAO}>
              <ServidorTelefoneContexto.Provider value={tel}>
                <ServidorLigacoesContexto.Provider value={servidorLigacoes()}>
                  {filho}
                </ServidorLigacoesContexto.Provider>
              </ServidorTelefoneContexto.Provider>
            </ServidorConfiguracaoContexto.Provider>
          </ProvedorDados>
        </Suspense>
      </ProvedorPapel>
    </QueryClientProvider>,
  );
  return f;
}

const rotulo = (id: string) =>
  document.querySelector<HTMLElement>(`button[data-ligacao='${id}']`)?.getAttribute("aria-label") ??
  "";

describe("o Histórico do banco com o adaptador ligado (P3-14)", () => {
  it("a chave do Histórico segue a decisão do adaptador", () => {
    expect(HISTORICO_LE_CANAL).toBe(true);
  });

  it("o select de verdade pede canal e número; selo, número e teto saem de cada ligação", async () => {
    const f = montar();
    await carregar();
    const lista = document.querySelector<HTMLElement>("[data-lg-lista]")!;
    // o select efetivo do hook
    const select = f.consultas.find((c) => c.tabela === "ligacoes" && c.op === "select");
    expect(String(select?.valor)).toContain("canal, numero_externo");
    // a antiga é do WhatsApp; a do telefone tem o selo com o número, mesmo sem a linha
    expect(rotulo("lg-antiga")).toMatch(/WhatsApp/);
    expect(rotulo("lg-antiga")).not.toMatch(/telefone/i);
    expect(rotulo("lg-tel")).toMatch(/por telefone \+55 11 90000-0001/);
    expect(lista).toHaveTextContent("Telefone · +55 11 90000-0001");
    // a faixa de 32 a 35 min: o telefone já não está em andamento; o WhatsApp ainda está
    expect(rotulo("lg-tel-33")).not.toMatch(/andamento/i);
    expect(rotulo("lg-wa-33")).toMatch(/andamento/i);
    // a genérica renomeada continua não confirmada (não vira "oculto" nem um número de alguém)
    expect(rotulo("lg-tel-renomeada")).toContain(NOME_NUMERO_NAO_CONFIRMADO);
  });

  it("o cartão do WhatsApp conta só as ligações do WhatsApp", async () => {
    montar();
    await carregar();
    const topo = document.querySelector<HTMLElement>("[data-lg-topo='ativas']")!;
    expect(topo).not.toBeNull();
    const valor = (r: string) =>
      [...topo.querySelectorAll("dt")].find((dt) => dt.textContent === r)?.nextElementSibling
        ?.textContent;
    // hoje: a antiga e a do WhatsApp em andamento (as três do telefone ficam fora)
    expect(valor("Ligações hoje")).toBe("2");
    // no mês: só os 2 min da antiga (os 10 min do telefone não entram)
    expect(valor("Minutos no mês")).toBe("2");
    // em andamento: só a do WhatsApp com 33 min
    expect(valor("Em andamento")).toBe("1");
  });

  it("o bloco da ligação no Chat pede o canal e o número: o telefone com 33 min já não está em andamento (P3-25)", async () => {
    const f = montar(
      <>
        <BlocoLigacaoDaMensagem mensagemId="msg-tel-33" texto="Ligação" momento={ha(33)} />
        <BlocoLigacaoDaMensagem mensagemId="msg-wa-33" texto="Ligação" momento={ha(33)} />
      </>,
    );
    await carregar();
    const selects = f.consultas.filter((c) => c.tabela === "ligacoes" && c.op === "select");
    expect(selects.length).toBe(2);
    for (const c of selects) expect(String(c.valor)).toMatch(/, canal, numero_externo$/);
    const blocos = document.querySelectorAll<HTMLElement>("[data-ligacao]");
    // o telefone passou dos 32 min (T35): título, fase e ao vivo dizem o mesmo
    expect(blocos[0]).not.toHaveAttribute("data-vivo");
    expect(blocos[0]).toHaveAttribute("data-fase", "concluida");
    expect(blocos[0]).toHaveTextContent("Ligação sem resumo");
    expect(blocos[0]).not.toHaveTextContent("Ligação em andamento");
    // o WhatsApp tem o teto de 35 min (L38): segue em andamento
    expect(blocos[1]).toHaveAttribute("data-vivo");
    expect(blocos[1]).toHaveAttribute("data-fase", "andamento");
    expect(blocos[1]).toHaveTextContent("Ligação em andamento");
  });
});
