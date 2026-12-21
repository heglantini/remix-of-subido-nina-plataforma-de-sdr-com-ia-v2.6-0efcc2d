import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { msgAgentes } from "@/features/mensageria/configuracao/agentes-ligacao.server";
import { TEM_ADAPTADOR_TELEFONE } from "@/features/mensageria/telefone/adaptador";
import { VERSAO_AGENTE } from "@/features/mensageria/ligacoes/tipos";
import { msgLinha } from "@/features/mensageria/telefone/mensagens";
import { temAdaptadorTelefone } from "@/features/mensageria/telefone/padrao.server";
import {
  FUNCOES_VELHAS,
  MENSAGEM_FUNCOES_VELHAS,
  TELEFONE_INDISPONIVEL,
  TEXTOS_PASSOS,
  type EstadoCanalAtende,
  type EstadoLinha,
  type LinhaNaTela,
  type ResultadoAgentesNosCanais,
  type ResultadoLinha,
  type TelefoneIndisponivel,
} from "@/features/mensageria/telefone/tipos";
import {
  ServidorConfiguracaoContexto,
  type ServidorConfiguracao,
} from "@/features/plataforma/dados/configuracao";
import {
  HISTORICO_LE_CANAL,
  resultadoDoServidor,
  ServidorLigacoesContexto,
  type ServidorLigacoes,
} from "@/features/plataforma/dados/ligacoes";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { CHAVES_TELEFONE, ServidorTelefoneContexto } from "@/features/plataforma/dados/telefone";
import { criarClienteFalso, type Consulta } from "@/features/plataforma/dados/testes/clienteFalso";
import { criarEstadoInicial } from "@/features/plataforma/exemplo";
import { comTelefoneExemplo, estadoLinhaExemplo } from "@/features/plataforma/exemplo/telefone";
import { areaPorId } from "@/features/plataforma/areas";
import { TelaLigacoes } from "@/features/plataforma/ligacoes";
import {
  rascunhoVazio,
  TEXTO_FALHA_ATIVAR,
  textoSeguroDaFalha,
} from "@/features/plataforma/ligacoes/formularioLinha";
import { TEXTO_ESCOLHA_MUDOU, textoFalhaAgente } from "@/features/plataforma/ligacoes/textos";
import * as textos from "@/features/plataforma/ligacoes/textos-telefone";
import { ProvedorPapel } from "@/features/plataforma/papel";

import {
  ativarLinhaLogica,
  desativarLinhaLogica,
  estadoLinhaLogica,
  tentarDeNovoLinhaLogica,
} from "@/features/mensageria/configuracao/linha.server";
import { cenario, CTX } from "@/features/mensageria/telefone/__testes__/mundo";

import { adiada, servidorTelefoneFalso, type ServidorTelefoneFalso } from "./telefone-falso";

// As telas da linha de telefone no modo banco (spec, seção 11; revisão do Sol no
// PR 3): a leitura que falha não vira "sem telefonia" (P3-11), o "Tentar de novo" das leituras da
// aba Agentes e da lista de "não ligar", e os segredos da gaveta (P3-12). O servidor é o falso
// tipado pelo contrato (telefone-falso.ts); o resto da área lê do banco falso, como no lg4.

// os cartões de sempre no topo, sem o assistente (topo-sem-assistente.tsx diz por quê)
vi.mock(
  "@/features/plataforma/ligacoes/assistente/Assistente",
  () => import("./topo-sem-assistente"),
);

vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return { ...real, movimentoReduzido: () => true, rolarAteEMedir: () => Promise.resolve(null) };
});

const AGORA = new Date("2026-12-02T15:00:00-03:00");
const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
/** Uma credencial fictícia: nenhuma parte dela pode aparecer na tela. */
const TOKEN_FICTICIO = "tok-ficticio-9f3k2q";

afterEach(() => {
  cleanup();
  agentesDoBanco = [AGENTE];
  contextoDoBanco = null;
});

const membro = (papel: "admin" | "atendente") => ({
  id: "mb-1",
  nome: "Ana",
  email: "ana@teste.com",
  papel,
  ativo: true,
  user_id: UID,
  criado_em: "2026-10-01T12:00:00.000Z",
  vistos: {},
});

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
  versao_config: 1,
  sincronizado_em: "2026-11-12T13:00:00.000Z",
  erro_sincronia: null,
  criado_em: "2026-11-01T12:00:00.000Z",
  atualizado_em: "2026-11-01T12:00:00.000Z",
};

/** Os agentes que o banco falso devolve (um teste pode trocar; volta à Nina a cada teste). */
let agentesDoBanco: Record<string, unknown>[] = [AGENTE];
/** A versão atual do Contexto (contexto_versoes); null = nenhuma. */
let contextoDoBanco: Record<string, unknown> | null = null;

const EM = AGORA.toISOString();

/** A linha ativa como o servidor devolve, tirada da demo (o mesmo formato do contrato). */
const ATIVA: EstadoLinha = estadoLinhaExemplo(
  comTelefoneExemplo(criarEstadoInicial(AGORA), AGORA),
  AGORA.toISOString(),
);
const PRONTA: EstadoLinha = {
  situacao: "pronta",
  requisitos: { chaveVoz: true, vozEscolhida: true },
  linha: null,
  passo: null,
  pendencias: [],
};
const lida = (estado: EstadoLinha): ResultadoLinha => ({ ok: true, estado });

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

const SERVIDOR_CONFIGURACAO: Pick<ServidorConfiguracao, "estadoLigacoes" | "listarVozes"> = {
  estadoLigacoes: async () => ({
    ok: false,
    erro: "erro_ao_ler",
    mensagem: "Não deu para ler as ligações pelo WhatsApp agora.",
  }),
  listarVozes: async () => ({ ok: true, vozes: [], atual: null }),
};

function clienteDo(papel: "admin" | "atendente") {
  return criarClienteFalso({
    uid: UID,
    consulta: (c: Consulta) => {
      switch (c.tabela) {
        case "membros":
          return { data: c.unica ? membro(papel) : [membro(papel)], error: null };
        case "contexto_versoes":
          return { data: contextoDoBanco, error: null };
        case "conexoes":
        case "conexao_eventos":
        case "auditoria":
          return { data: null, error: null };
        case "ia_chaves":
        case "ligacoes":
          return { data: [], error: null };
        case "configuracao":
          return { data: CONFIG, error: null };
        case "ligacao_agentes":
          return { data: agentesDoBanco, error: null };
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

function montar(
  tel: ServidorTelefoneFalso,
  papel: "admin" | "atendente" = "admin",
  ligacoes: Partial<ServidorLigacoes> = {},
) {
  const f = clienteDo(papel);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ProvedorPapel papel={papel}>
        <Suspense fallback={<p>suspenso</p>}>
          <ProvedorDados fonte="banco" cliente={f.cliente}>
            <ServidorConfiguracaoContexto.Provider
              value={SERVIDOR_CONFIGURACAO as unknown as ServidorConfiguracao}
            >
              <ServidorTelefoneContexto.Provider value={tel}>
                <ServidorLigacoesContexto.Provider value={{ ...servidorLigacoes(), ...ligacoes }}>
                  <TelaLigacoes />
                </ServidorLigacoesContexto.Provider>
              </ServidorTelefoneContexto.Provider>
            </ServidorConfiguracaoContexto.Provider>
          </ProvedorDados>
        </Suspense>
      </ProvedorPapel>
    </QueryClientProvider>,
  );
  return { qc, f };
}

const cartao = () => document.getElementById("lg-linha");
const noCartao = () => within(cartao()!);

async function esperarCartao() {
  await vi.waitFor(() => expect(cartao()).not.toBeNull());
}

async function abrirAba(nome: string) {
  const aba = await screen.findByRole("tab", { name: nome });
  fireEvent.click(aba);
}

/** O aviso curto da área (o toast), enquanto está na tela. */
const avisoNaTela = () => document.querySelector<HTMLElement>("[data-aviso-ligacoes]");
const gavetaAberta = () => screen.queryByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo });

async function abrirGaveta() {
  await vi.waitFor(() =>
    expect(noCartao().getByRole("button", { name: "Ativar linha" })).toBeEnabled(),
  );
  fireEvent.click(noCartao().getByRole("button", { name: "Ativar linha" }));
  return within(await screen.findByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo }));
}

async function preencherTwilio(g: ReturnType<typeof within>) {
  fireEvent.click(g.getByRole("radio", { name: /Twilio/ }));
  fireEvent.change(g.getByLabelText(/Nome da empresa/), { target: { value: "Empresa Teste" } });
  fireEvent.change(g.getByLabelText(/^Número/), { target: { value: "+55 11 90000-0900" } });
  fireEvent.change(g.getByLabelText("Account SID"), { target: { value: `AC${"b".repeat(32)}` } });
  fireEvent.change(g.getByLabelText("Auth Token"), { target: { value: TOKEN_FICTICIO } });
}

/** Confirma o Desativar linha (o botão do cartão e o do diálogo). */
function desativarComConfirmacao() {
  fireEvent.click(noCartao().getByRole("button", { name: "Desativar linha" }));
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Desativar linha" }),
  );
}

async function abrirAjustesDaLinha() {
  await abrirAba("Ajustes");
  return vi.waitFor(() => {
    const b = document.querySelector<HTMLElement>("[data-lg-linha-ajustes]");
    expect(b).not.toBeNull();
    return b!;
  });
}

describe("a leitura da linha no banco (P3-11)", () => {
  it("a primeira leitura sem resposta não some com o cartão: Sem leitura e Ler de novo", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => {
        throw new Error("rede");
      },
    });
    montar(tel);
    await esperarCartao();
    expect(cartao()).toHaveTextContent("Sem leitura");
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.semLeitura);
    // a rede voltou: o Ler de novo traz a linha
    tel.estadoLinha.mockImplementation(async () => lida(ATIVA));
    fireEvent.click(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.lerDeNovo }));
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    expect(cartao()).not.toHaveTextContent("Sem leitura");
  });

  it("a falha que o servidor responde mostra a frase dele, e não a telefonia que sumiu", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => ({
        ok: false,
        erro: "erro_ao_ler",
        mensagem: "Não conseguimos ler a linha agora. Tente de novo em instantes.",
      }),
    });
    montar(tel);
    await esperarCartao();
    expect(cartao()).toHaveTextContent(
      "Não conseguimos ler a linha agora. Tente de novo em instantes.",
    );
    expect(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.lerDeNovo })).toBeTruthy();
  });

  it("a releitura que falha mantém o último estado lido, com o aviso e o Ler de novo", async () => {
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(ATIVA) });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    tel.estadoLinha.mockImplementation(async () => {
      throw new Error("rede");
    });
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.semAtualizar));
    // o cartão segue com a linha lida antes
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    expect(cartao()!.querySelector("[data-lg-linha-reler]")).not.toBeNull();
  });

  it("só o sem_adaptador some com o cartão", async () => {
    const tel = servidorTelefoneFalso();
    montar(tel);
    await vi.waitFor(() => expect(tel.estadoLinha).toHaveBeenCalled());
    await screen.findByRole("heading", { level: 1, name: "Ligações" });
    await act(async () => {});
    expect(cartao()).toBeNull();
  });

  it("o atendente: a falha de leitura não vira linha desligada", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => ({ ok: false, erro: "erro_ao_ler", mensagem: "Sem leitura." }),
    });
    montar(tel, "atendente");
    await esperarCartao();
    expect(cartao()).toHaveAttribute("data-papel", "atendente");
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.semLeitura);
    expect(cartao()).not.toHaveTextContent(textos.TEXTO_LINHA.atendenteSem);
    expect(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.lerDeNovo })).toBeTruthy();
  });
});

describe("as leituras das abas com Tentar de novo (P3-11)", () => {
  it("Agentes: a leitura dos canais que falha avisa e relê", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      agentesNosCanais: async () => ({
        ok: false,
        erro: "erro_ao_ler",
        mensagem: "Não deu para ler os canais.",
      }),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    await abrirAba("Agentes");
    const aviso = await vi.waitFor(() => {
      const a = document.querySelector<HTMLElement>("[data-lg-canais-erro]");
      expect(a).not.toBeNull();
      return a!;
    });
    expect(aviso).toHaveTextContent(textos.TEXTO_CANAIS_SEM_LEITURA);
    tel.agentesNosCanais.mockImplementation(async () => ({
      ok: true,
      agentes: [
        {
          agenteId: "ag-nina",
          whatsapp: "em_dia",
          telefone: "em_dia",
          erroTelefone: null,
          gemeoExiste: true,
        },
      ],
    }));
    const painelAgentes = screen.getByRole("tabpanel");
    fireEvent.click(within(painelAgentes).getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(document.querySelector("[data-lg-canais-erro]")).toBeNull());
    await vi.waitFor(() =>
      expect(within(painelAgentes).getByRole("list", { name: "Canais de Nina" })).toHaveTextContent(
        "Telefone: em dia",
      ),
    );
  });

  it("Ajustes: a lista de não ligar que falha avisa e relê", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      oposicoes: async () => ({
        ok: false,
        erro: "erro_ao_ler",
        mensagem: "Não deu para ler a lista agora.",
      }),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    await abrirAba("Ajustes");
    await vi.waitFor(() =>
      expect(document.querySelector("[data-lg-oposicoes-erro]")).toHaveTextContent(
        "Não deu para ler a lista agora.",
      ),
    );
    tel.oposicoes.mockImplementation(async () => ({
      ok: true,
      oposicoes: [
        {
          numero: "5511900000007",
          formatado: "+55 11 90000-0007",
          desde: AGORA.toISOString(),
          origem: "voz",
        },
      ],
    }));
    const bloco = document.querySelector<HTMLElement>("[aria-labelledby='lg-h-oposicoes']")!;
    fireEvent.click(within(bloco).getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(bloco).toHaveTextContent("+55 11 90000-0007"));
    expect(document.querySelector("[data-lg-oposicoes-erro]")).toBeNull();
  });

  it("Ajustes: o Liberar manda o número da lista como está, e a recusa aparece (v2.1, item 3)", async () => {
    const lista = {
      ok: true as const,
      oposicoes: [
        {
          numero: "5511900000007",
          formatado: "+55 11 90000-0007",
          desde: AGORA.toISOString(),
          origem: "voz" as const,
        },
      ],
    };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      oposicoes: async () => lista,
      liberar: async () => msgLinha.numeroInvalido(),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    await abrirAba("Ajustes");
    const bloco = await vi.waitFor(() => {
      const b = document.querySelector<HTMLElement>("[aria-labelledby='lg-h-oposicoes']")!;
      expect(b).toHaveTextContent("+55 11 90000-0007");
      return b;
    });
    const liberar = () =>
      fireEvent.click(
        within(bloco).getByRole("button", {
          name: `${textos.TEXTO_AJUSTES_LINHA.liberar} +55 11 90000-0007`,
        }),
      );
    const confirmar = () =>
      fireEvent.click(
        within(
          screen.getByRole("alertdialog", { name: textos.TEXTO_AJUSTES_LINHA.liberarTitulo }),
        ).getByRole("button", { name: textos.TEXTO_AJUSTES_LINHA.liberar }),
      );
    liberar();
    confirmar();
    // a recusa do servidor aparece no bloco, e nada diz "Número liberado."
    await vi.waitFor(() => expect(bloco).toHaveTextContent(msgLinha.numeroInvalido().mensagem));
    expect(tel.liberar).toHaveBeenCalledWith("5511900000007");
    // aceito, o aviso de liberado, sem a recusa
    tel.liberar.mockImplementation(async () => ({ ok: true, resultado: "liberada" }));
    liberar();
    confirmar();
    await vi.waitFor(() => expect(bloco).not.toHaveTextContent(msgLinha.numeroInvalido().mensagem));
    expect(tel.liberar).toHaveBeenLastCalledWith("5511900000007");
  });
});

describe("o Histórico vazio (v2.1, item 7)", () => {
  it("com a linha de telefone, o texto fala do WhatsApp e do telefone; sem ela, como antes", async () => {
    const vazio = () => document.querySelector<HTMLElement>("[data-painel='historico']")!;
    montar(servidorTelefoneFalso({ estadoLinha: async () => lida(ATIVA) }));
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    await vi.waitFor(() =>
      expect(vazio()).toHaveTextContent(textos.TEXTO_HISTORICO_VAZIO_COM_TELEFONE),
    );
    cleanup();
    montar(servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) }));
    await esperarCartao();
    await vi.waitFor(() => expect(vazio()).toHaveTextContent(areaPorId("ligacoes").vazio.texto));
    expect(vazio()).not.toHaveTextContent(textos.TEXTO_HISTORICO_VAZIO_COM_TELEFONE);
  });
});

describe("o nome da empresa na gaveta (v2.1, item 6)", () => {
  it("vem preenchido com o nome do Contexto, e continua editável", async () => {
    contextoDoBanco = {
      id: 3,
      empresa_oferta: "Somos a Padaria Pão Quente, vendemos pães artesanais.",
      criado_em: AGORA.toISOString(),
    };
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) });
    montar(tel);
    const g = await abrirGaveta();
    const campo = g.getByLabelText(/Nome da empresa/);
    expect(campo).toHaveValue("Padaria Pão Quente");
    // a prévia da abertura já fala o nome
    expect(
      screen.getByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo }),
    ).toHaveTextContent("Padaria Pão Quente");
    // editado, o nome da pessoa fica, mesmo fechando e abrindo de novo
    fireEvent.change(campo, { target: { value: "Pão Quente Centro" } });
    fireEvent.click(g.getByRole("button", { name: textos.TEXTO_GAVETA_LINHA.cancelar }));
    await vi.waitFor(() => expect(gavetaAberta()).toBeNull());
    const g2 = await abrirGaveta();
    expect(g2.getByLabelText(/Nome da empresa/)).toHaveValue("Pão Quente Centro");
  });

  it("o Contexto que chega depois de abrir a gaveta preenche o campo intocado (revisão do PR #76)", async () => {
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) });
    const { qc } = montar(tel);
    const g = await abrirGaveta();
    const campo = g.getByLabelText(/Nome da empresa/);
    expect(campo).toHaveValue("");
    contextoDoBanco = {
      id: 3,
      empresa_oferta: "Somos a Padaria Pão Quente, vendemos pães artesanais.",
      criado_em: AGORA.toISOString(),
    };
    await qc.invalidateQueries();
    await vi.waitFor(() => expect(campo).toHaveValue("Padaria Pão Quente"));
  });

  it("o Contexto atrasado não mexe no campo que a pessoa já mexeu, nem se ela o deixou vazio", async () => {
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) });
    const { qc } = montar(tel);
    const g = await abrirGaveta();
    const campo = g.getByLabelText(/Nome da empresa/);
    fireEvent.change(campo, { target: { value: "Pão" } });
    fireEvent.change(campo, { target: { value: "" } });
    contextoDoBanco = {
      id: 3,
      empresa_oferta: "Somos a Padaria Pão Quente, vendemos pães artesanais.",
      criado_em: AGORA.toISOString(),
    };
    await qc.invalidateQueries();
    // o Contexto chegou (a consulta respondeu com ele) e o campo continua como a pessoa deixou
    await vi.waitFor(() =>
      expect(
        qc
          .getQueryCache()
          .findAll()
          .some((q) => JSON.stringify(q.state.data ?? null).includes("Padaria Pão Quente")),
      ).toBe(true),
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(campo).toHaveValue("");
    // nem ao fechar e abrir de novo
    fireEvent.click(g.getByRole("button", { name: textos.TEXTO_GAVETA_LINHA.cancelar }));
    await vi.waitFor(() => expect(gavetaAberta()).toBeNull());
    const g2 = await abrirGaveta();
    expect(g2.getByLabelText(/Nome da empresa/)).toHaveValue("");
  });

  it("sem nome curto no Contexto, o campo fica vazio, como antes", async () => {
    contextoDoBanco = {
      id: 3,
      empresa_oferta:
        "A gente é uma rede de padarias artesanais com fermentação natural em três bairros da cidade",
      criado_em: AGORA.toISOString(),
    };
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) });
    montar(tel);
    const g = await abrirGaveta();
    expect(g.getByLabelText(/Nome da empresa/)).toHaveValue("");
  });
});

describe("os segredos da gaveta (P3-12)", () => {
  it("a falha que ecoa a credencial não mostra a credencial", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(PRONTA),
      ativar: async () => ({
        ok: false,
        erro: "chave_invalida",
        mensagem: `A Twilio respondeu 401 para o token ${TOKEN_FICTICIO}.`,
      }),
    });
    montar(tel);
    const g = await abrirGaveta();
    await preencherTwilio(g);
    fireEvent.click(g.getByRole("button", { name: "Ativar linha" }));
    await vi.waitFor(() => expect(tel.ativar).toHaveBeenCalled());
    const gaveta = screen.getByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo });
    await vi.waitFor(() => expect(gaveta).toHaveTextContent(TEXTO_FALHA_ATIVAR));
    expect(document.body.textContent).not.toContain(TOKEN_FICTICIO);
    expect(document.body.textContent).not.toContain("9f3k2q");
  });

  it("cancelar limpa os campos sensíveis", async () => {
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) });
    montar(tel);
    const g = await abrirGaveta();
    await preencherTwilio(g);
    fireEvent.keyDown(g.getByLabelText("Auth Token"), { key: "Escape" });
    await vi.waitFor(() =>
      expect(screen.queryByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo })).toBeNull(),
    );
    const g2 = await abrirGaveta();
    fireEvent.click(g2.getByRole("radio", { name: /Twilio/ }));
    expect(g2.getByLabelText("Auth Token")).toHaveValue("");
    // o que não é segredo fica, para não digitar de novo
    expect(g2.getByLabelText("Account SID")).toHaveValue(`AC${"b".repeat(32)}`);
  });

  it("a gaveta que fecha porque a telefonia sumiu também limpa os segredos", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(PRONTA),
      ativar: async () => TELEFONE_INDISPONIVEL,
    });
    montar(tel);
    const g = await abrirGaveta();
    await preencherTwilio(g);
    fireEvent.click(g.getByRole("button", { name: "Ativar linha" }));
    await vi.waitFor(() =>
      expect(screen.queryByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo })).toBeNull(),
    );
    const g2 = await abrirGaveta();
    fireEvent.click(g2.getByRole("radio", { name: /Twilio/ }));
    expect(g2.getByLabelText("Auth Token")).toHaveValue("");
  });
});

describe("a gaveta que some numa releitura (P3-17)", () => {
  it("a releitura com as funções velhas fecha a gaveta e limpa os segredos; a volta traz o formulário sem eles", async () => {
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) });
    const { qc } = montar(tel);
    const g = await abrirGaveta();
    await preencherTwilio(g);
    // uma releitura (a volta para a aba, o foco) acha as funções velhas: o cartão vira o aviso
    tel.estadoLinha.mockImplementation(async () => FUNCOES_VELHAS);
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-funcoes", "velhas"));
    expect(gavetaAberta()).toBeNull();
    expect(document.body.textContent).not.toContain(TOKEN_FICTICIO);
    // a linha volta: a gaveta não reabre sozinha, e o token não volta com ela
    tel.estadoLinha.mockImplementation(async () => lida(PRONTA));
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
    expect(gavetaAberta()).toBeNull();
    const g2 = await abrirGaveta();
    fireEvent.click(g2.getByRole("radio", { name: /Twilio/ }));
    expect(g2.getByLabelText("Auth Token")).toHaveValue("");
    expect(g2.getByLabelText("Account SID")).toHaveValue(`AC${"b".repeat(32)}`);
  });

  it("P3-27: a gaveta que some durante o envio fecha e limpa; a recusa atrasada fica no cartão, sem reabrir com o token", async () => {
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) });
    const envio = adiada<ResultadoLinha>();
    tel.ativar.mockImplementation(() => envio.promessa);
    const { qc } = montar(tel);
    const g = await abrirGaveta();
    await preencherTwilio(g);
    fireEvent.click(g.getByRole("button", { name: "Ativar linha" }));
    await vi.waitFor(() => expect(tel.ativar).toHaveBeenCalledTimes(1));
    // no meio do envio, a releitura acha as funções velhas: a gaveta sai e os segredos com ela
    tel.estadoLinha.mockImplementation(async () => FUNCOES_VELHAS);
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-funcoes", "velhas"));
    expect(gavetaAberta()).toBeNull();
    expect(document.body.textContent).not.toContain(TOKEN_FICTICIO);
    // a linha volta pronta com o envio ainda no ar: a gaveta não reabre, e o cartão acompanha
    tel.estadoLinha.mockImplementation(async () => lida(PRONTA));
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativando"));
    expect(gavetaAberta()).toBeNull();
    // a recusa comum chega: o erro no cartão, a gaveta fechada e o token fora da tela
    await act(async () => envio.entregar(msgLinha.twilioRecusou()));
    await vi.waitFor(() =>
      expect(noCartao().getByRole("alert")).toHaveTextContent(msgLinha.twilioRecusou().mensagem),
    );
    expect(cartao()).toHaveAttribute("data-situacao", "pronta");
    expect(gavetaAberta()).toBeNull();
    expect(document.body.textContent).not.toContain(TOKEN_FICTICIO);
    // o Ativar linha reabre o formulário sem o token
    const g2 = await abrirGaveta();
    fireEvent.click(g2.getByRole("radio", { name: /Twilio/ }));
    expect(g2.getByLabelText("Auth Token")).toHaveValue("");
    expect(g2.getByLabelText("Account SID")).toHaveValue(`AC${"b".repeat(32)}`);
  });

  it("o sem_adaptador numa releitura também fecha e limpa", async () => {
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) });
    const { qc } = montar(tel);
    const g = await abrirGaveta();
    await preencherTwilio(g);
    tel.estadoLinha.mockImplementation(async () => TELEFONE_INDISPONIVEL);
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(cartao()).toBeNull());
    tel.estadoLinha.mockImplementation(async () => lida(PRONTA));
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await esperarCartao();
    expect(gavetaAberta()).toBeNull();
    const g2 = await abrirGaveta();
    fireEvent.click(g2.getByRole("radio", { name: /Twilio/ }));
    expect(g2.getByLabelText("Auth Token")).toHaveValue("");
  });
});

describe("a frase segura da ativação (P3-17)", () => {
  const r = {
    ...rascunhoVazio("Empresa"),
    caminho: "twilio" as const,
    accountSid: `AC${"b".repeat(32)}`,
    authToken: "ab",
  };
  it("só passa a frase escrita no código; o eco truncado e a senha curta não aparecem", () => {
    // a frase do código passa como veio
    expect(textoSeguroDaFalha(msgLinha.provedorFora(), r)).toBe(msgLinha.provedorFora().mensagem);
    // uma frase nova do servidor com parte do token (o eco truncado) vira o texto fixo do código
    expect(
      textoSeguroDaFalha(
        { ok: false, erro: "twilio_recusou", mensagem: `Token tok-ficti... recusado` },
        r,
      ),
    ).toBe(msgLinha.twilioRecusou().mensagem);
    // a senha de 2 letras ecoada não passa (antes, o filtro ignorava menos de 4)
    expect(
      textoSeguroDaFalha({ ok: false, erro: "chave_invalida", mensagem: "Senha ab errada" }, r),
    ).toBe(TEXTO_FALHA_ATIVAR);
    // o campo recusado pelo servidor ganha o texto do campo, e não o que veio
    expect(
      textoSeguroDaFalha(
        {
          ok: false,
          erro: "campos_invalidos",
          mensagem: "Auth Token ab inválido",
          campo: "authToken",
        },
        r,
      ),
    ).toBe("Confira o Auth Token da Twilio.");
    // o rótulo da conta aparece, a não ser que repita o que foi digitado
    expect(textoSeguroDaFalha(msgLinha.numeroJaNaConta("Loja centro"), r)).toContain(
      '"Loja centro"',
    );
    expect(textoSeguroDaFalha(msgLinha.numeroJaNaConta("ab"), r)).toBe(
      msgLinha.numeroJaNaConta().mensagem,
    );
  });
});

/* ---------- as ações da linha com o contrato do PR 2 ---------- */

/** As funções velhas com a linha ativa, como o estadoLinha devolve ao admin (P3-1). */
const VELHAS_ATIVA: TelefoneIndisponivel = {
  ...FUNCOES_VELHAS,
  numero: ATIVA.linha!.numero,
  situacao: "ativa",
  podeDesativar: true,
};

describe("as funções velhas no banco (P3-1)", () => {
  it("com a linha ativa, o admin desativa com confirmação, e o cartão relê", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => VELHAS_ATIVA,
      desativar: async () => lida(PRONTA),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-funcoes", "velhas"));
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.emergencia);
    // depois de desativar, as funções seguem velhas, e a linha não existe mais
    tel.estadoLinha.mockImplementation(async () => FUNCOES_VELHAS);
    desativarComConfirmacao();
    await vi.waitFor(() => expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.desativada));
    await vi.waitFor(() =>
      expect(noCartao().queryByRole("button", { name: "Desativar linha" })).toBeNull(),
    );
    expect(tel.desativar).toHaveBeenCalledTimes(1);
    expect(cartao()).toHaveTextContent(MENSAGEM_FUNCOES_VELHAS);
  });

  it("a recusa do Desativar aparece no cartão; sem o podeDesativar, não há botão", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => VELHAS_ATIVA,
      desativar: async () => msgLinha.emAndamento(),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-funcoes", "velhas"));
    desativarComConfirmacao();
    await vi.waitFor(() =>
      expect(noCartao().getByRole("alert")).toHaveTextContent(msgLinha.emAndamento().mensagem),
    );
    expect(avisoNaTela()).toBeNull();
    cleanup();
    montar(
      servidorTelefoneFalso({
        estadoLinha: async () => ({ ...VELHAS_ATIVA, podeDesativar: false }),
      }),
    );
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-funcoes", "velhas"));
    expect(noCartao().queryAllByRole("button")).toHaveLength(0);
  });

  it("o Ativar recusado pelas funções velhas fecha a gaveta e diz o motivo", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(PRONTA),
      ativar: async () => FUNCOES_VELHAS,
    });
    montar(tel);
    const g = await abrirGaveta();
    await preencherTwilio(g);
    tel.estadoLinha.mockImplementation(async () => FUNCOES_VELHAS);
    fireEvent.click(g.getByRole("button", { name: "Ativar linha" }));
    await vi.waitFor(() => expect(gavetaAberta()).toBeNull());
    expect(avisoNaTela()).toHaveTextContent(MENSAGEM_FUNCOES_VELHAS);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-funcoes", "velhas"));
  });
});

describe("o estado que a ação devolve (P3-5 e P3-6)", () => {
  it("a ativação que volta com pendências não diz Linha ativada", async () => {
    const pendente: EstadoLinha = { ...ATIVA, situacao: "com_pendencias", pendencias: ["webhook"] };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(PRONTA),
      ativar: async () => lida(pendente),
    });
    montar(tel);
    const g = await abrirGaveta();
    await preencherTwilio(g);
    tel.estadoLinha.mockImplementation(async () => lida(pendente));
    fireEvent.click(g.getByRole("button", { name: "Ativar linha" }));
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    expect(gavetaAberta()).toBeNull();
    expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.ativadaPendente);
    expect(document.body.textContent).not.toContain(textos.TEXTO_LINHA.ativada);
  });

  it("o Desativar indisponível é erro, e a desativação incompleta manda ver o cartão", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      desativar: async () => TELEFONE_INDISPONIVEL,
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    desativarComConfirmacao();
    await vi.waitFor(() =>
      expect(noCartao().getByRole("alert")).toHaveTextContent(textos.TEXTO_LINHA.edgeAtendente),
    );
    expect(avisoNaTela()).toBeNull();
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    // a limpeza que parou no meio devolve a linha com pendências: o estado devolvido vale
    const incompleta: EstadoLinha = {
      ...ATIVA,
      situacao: "com_pendencias",
      pendencias: ["agente"],
    };
    tel.desativar.mockImplementation(async () => lida(incompleta));
    desativarComConfirmacao();
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.desativadaPendente);
    expect(document.body.textContent).not.toContain(textos.TEXTO_LINHA.desativada);
  });

  it("o escolhido sendo aplicado no cartão e em Agentes; o Conferir traz a linha confirmada", async () => {
    const nina = { agenteId: "ag-nina", nome: "Nina" };
    const pendente: EstadoLinha = {
      ...ATIVA,
      linha: { ...ATIVA.linha!, atende: null, escolhido: nina, atendePendente: true, canais: {} },
    };
    const confirmada: EstadoLinha = {
      ...ATIVA,
      linha: {
        ...ATIVA.linha!,
        atende: nina,
        escolhido: nina,
        atendePendente: false,
        canais: {
          telefone: {
            estado: "confirmado",
            agenteId: "ag-nina",
            erro: null,
            continua: false,
            em: EM,
          },
          whatsapp: {
            estado: "confirmado",
            agenteId: "ag-nina",
            erro: null,
            continua: false,
            em: EM,
          },
        },
      },
    };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(pendente),
      agentesNosCanais: async () => ({
        ok: true,
        agentes: [
          {
            agenteId: "ag-nina",
            whatsapp: "em_dia",
            telefone: "em_dia",
            erroTelefone: null,
            gemeoExiste: true,
          },
        ],
      }),
      // a releitura de quem atende vem com o Conferir (o estadoLinha segue o de antes)
      conferir: async () => ({
        ok: true,
        itens: [{ id: "funcoes", estado: "ok", texto: "As funções do servidor já têm a linha." }],
        estado: confirmada,
      }),
    });
    montar(tel);
    await vi.waitFor(() =>
      expect(cartao()).toHaveTextContent(
        `${textos.TEXTO_LINHA.atende(null)} · ${textos.TEXTO_LINHA.aplicandoAgente("Nina")}`,
      ),
    );
    await abrirAba("Agentes");
    const painel = screen.getByRole("tabpanel");
    await vi.waitFor(() =>
      expect(within(painel).getByRole("list", { name: "Canais de Nina" })).toHaveTextContent(
        "Telefone: conferindo",
      ),
    );
    fireEvent.click(noCartao().getByRole("button", { name: "Conferir linha" }));
    await vi.waitFor(() =>
      expect(cartao()).not.toHaveTextContent(textos.TEXTO_LINHA.aplicandoAgente("Nina")),
    );
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.atende("Nina"));
    await vi.waitFor(() =>
      expect(within(painel).getByRole("list", { name: "Canais de Nina" })).toHaveTextContent(
        "Telefone: em dia",
      ),
    );
  });
});

describe("a conferência que abre no celular (P3-30)", () => {
  it("rola o pé com as ações junto da lista: a margem de rolagem cobre a lista acima dele", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      conferir: async () => ({
        ok: true,
        itens: [
          { id: "funcoes", estado: "ok", texto: "As funções do servidor já têm a linha." },
          { id: "numero", estado: "ok", texto: "O número está na ElevenLabs." },
        ],
      }),
    });
    const rolou: { alvo: Element; margem: string; opcoes: unknown }[] = [];
    const original = Element.prototype.scrollIntoView;
    const caixa = Element.prototype.getBoundingClientRect;
    // jsdom não tem layout: o bloco da conferência começa em 300 e o pé em 520
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const top = this.hasAttribute("data-lg-linha-pe")
        ? 520
        : this.querySelector(":scope > #lg-linha-conferencia")
          ? 300
          : 0;
      return { top, bottom: top + 40, left: 0, right: 390, width: 390, height: 40 } as DOMRect;
    };
    Element.prototype.scrollIntoView = function (this: HTMLElement, opcoes?: unknown) {
      rolou.push({ alvo: this, margem: this.style.scrollMarginTop, opcoes });
    };
    try {
      montar(tel);
      await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
      fireEvent.click(noCartao().getByRole("button", { name: "Conferir linha" }));
      await vi.waitFor(() =>
        expect(document.activeElement).toBe(document.getElementById("lg-linha-conferencia")),
      );
      const daConferencia = rolou.filter((r) => r.alvo.hasAttribute("data-lg-linha-pe"));
      expect(daConferencia).toHaveLength(1);
      const [r] = daConferencia;
      // o alvo é o pé com as duas ações, e a margem de cima cobre a lista (520 - 300)
      expect(
        within(r!.alvo as HTMLElement).getByRole("button", { name: "Fechar a conferência" }),
      ).toBeInTheDocument();
      expect(
        within(r!.alvo as HTMLElement).getByRole("button", { name: "Desativar linha" }),
      ).toBeInTheDocument();
      expect(r!.margem).toBe("220px");
      expect(r!.opcoes).toMatchObject({ block: "nearest" });
      // depois da rolagem, a margem sai (o Tab segue o scroll-padding da área)
      expect((r!.alvo as HTMLElement).style.scrollMarginTop).toBe("");
    } finally {
      Element.prototype.scrollIntoView = original;
      Element.prototype.getBoundingClientRect = caixa;
    }
  });
});

describe("os Ajustes da linha por campo (P3-4)", () => {
  it("salva só os campos mudados, presos à linha aberta; a saída mudada por outra sessão fica", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      oposicoes: async () => ({ ok: true, oposicoes: [] }),
    });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    const bloco = await abrirAjustesDaLinha();
    fireEvent.change(within(bloco).getByLabelText("Nome da empresa"), {
      target: { value: "Empresa Nova" },
    });
    // outra sessão desliga as saídas enquanto o nome está sendo editado
    const desligada: EstadoLinha = { ...ATIVA, linha: { ...ATIVA.linha!, saidaLigada: false } };
    tel.estadoLinha.mockImplementation(async () => lida(desligada));
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    const saida = () =>
      within(bloco).getByRole("switch", { name: textos.TEXTO_AJUSTES_LINHA.saida });
    await vi.waitFor(() => expect(saida()).toHaveAttribute("aria-checked", "false"));
    expect(within(bloco).getByLabelText("Nome da empresa")).toHaveValue("Empresa Nova");
    tel.salvarAjustes.mockImplementation(async () =>
      lida({ ...desligada, linha: { ...desligada.linha!, nomeEmpresa: "Empresa Nova" } }),
    );
    fireEvent.click(within(bloco).getByRole("button", { name: textos.TEXTO_AJUSTES_LINHA.salvar }));
    await vi.waitFor(() => expect(tel.salvarAjustes).toHaveBeenCalledTimes(1));
    expect(tel.salvarAjustes.mock.calls[0]![0]).toEqual({
      linhaId: ATIVA.linha!.id,
      campos: { nomeEmpresa: "Empresa Nova" },
    });
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_AJUSTES_LINHA.salvos),
    );
    expect(saida()).toHaveAttribute("aria-checked", "false");
  });

  it("a linha trocada entre abrir e salvar: nada gravado, o aviso e os ajustes da linha de agora", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      oposicoes: async () => ({ ok: true, oposicoes: [] }),
      salvarAjustes: async () => msgLinha.linhaMudou(),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    const bloco = await abrirAjustesDaLinha();
    fireEvent.change(within(bloco).getByLabelText("Nome da empresa"), {
      target: { value: "Outra Empresa" },
    });
    fireEvent.click(within(bloco).getByRole("button", { name: textos.TEXTO_AJUSTES_LINHA.salvar }));
    await vi.waitFor(() => expect(bloco).toHaveTextContent(msgLinha.linhaMudou().mensagem));
    expect(within(bloco).getByLabelText("Nome da empresa")).toHaveValue(ATIVA.linha!.nomeEmpresa);
    expect(avisoNaTela()).toBeNull();
  });

  it("as oposições indisponíveis dizem isso, sem o erro nem o Tentar de novo (P3-11)", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      oposicoes: async () => FUNCOES_VELHAS,
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    await abrirAjustesDaLinha();
    await vi.waitFor(() =>
      expect(document.querySelector("[data-lg-oposicoes-indisponivel]")).toHaveTextContent(
        textos.TEXTO_LINHA.edgeAtendente,
      ),
    );
    expect(document.querySelector("[data-lg-oposicoes-erro]")).toBeNull();
    const bloco = document.querySelector<HTMLElement>("[aria-labelledby='lg-h-oposicoes']")!;
    expect(within(bloco).queryByRole("button", { name: "Tentar de novo" })).toBeNull();
  });
});

describe("transferência para a equipe nos Ajustes da linha", () => {
  const A = textos.TEXTO_AJUSTES_LINHA;
  const comLinha = (campos: Partial<LinhaNaTela>): EstadoLinha => ({
    ...ATIVA,
    linha: { ...ATIVA.linha!, ...campos },
  });

  async function abrir(estado: EstadoLinha) {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(estado),
      oposicoes: async () => ({ ok: true, oposicoes: [] }),
    });
    montar(tel);
    const bloco = within(await abrirAjustesDaLinha());
    const chave = () => bloco.getByRole("switch", { name: A.transferencia });
    const campo = () => bloco.getByLabelText(A.destino);
    const salvar = () => fireEvent.click(bloco.getByRole("button", { name: A.salvar }));
    return { tel, bloco, chave, campo, salvar };
  }

  it("permite desligar mesmo se o número da equipe ficar ilegível", async () => {
    const { tel, campo, chave, salvar } = await abrir(comLinha({ transferenciaSemDestino: true }));
    expect(chave()).toBeChecked();
    expect(campo()).toHaveAccessibleDescription(A.transferenciaSemDestino);
    fireEvent.click(chave());
    tel.salvarAjustes.mockResolvedValueOnce(lida(ATIVA));
    salvar();
    expect(tel.salvarAjustes).toHaveBeenCalledWith({
      linhaId: ATIVA.linha!.id,
      campos: { transferencia: null },
    });
    await vi.waitFor(() => expect(chave()).not.toBeChecked());
  });
  it("explica quando falta atualizar a voz mesmo com o número salvo", async () => {
    const { campo } = await abrir(
      comLinha({ transferencia: "5511900000001", transferenciaPendente: true }),
    );
    expect(campo()).toHaveAccessibleDescription(A.transferenciaPendente);
  });

  it("na Zadarma começa desligada, valida o destino e salva só o número, mesmo com saídas desligadas", async () => {
    const estado = comLinha({ saidaLigada: false, hoje: { feitas: 10, teto: 10 } });
    const { tel, bloco, chave, campo, salvar } = await abrir(estado);
    expect(chave()).not.toBeChecked();
    expect(bloco.queryByLabelText(A.destino)).toBeNull();
    fireEvent.click(chave());
    expect(campo()).toHaveAccessibleDescription(/horário de ligar.*minutos.*caixa postal/i);
    for (const value of ["", "1234", "+1 212 555 0100", ATIVA.linha!.numero]) {
      fireEvent.change(campo(), { target: { value } });
      salvar();
      expect(campo()).toHaveFocus();
      expect(campo()).toHaveAccessibleDescription(/DDD.*diferente do número da linha/);
      expect(tel.salvarAjustes).not.toHaveBeenCalled();
    }
    fireEvent.change(campo(), { target: { value: "(48) 3333-4444" } });
    expect(campo()).toBeValid();
    const envio = adiada<ResultadoLinha>();
    tel.salvarAjustes.mockImplementation(() => envio.promessa);
    salvar();
    expect(tel.salvarAjustes).toHaveBeenCalledWith({
      linhaId: estado.linha!.id,
      campos: { transferencia: "554833334444" },
    });
    expect(campo()).toBeDisabled();
    expect(chave()).toHaveAttribute("aria-disabled", "true");
    await act(async () =>
      envio.entregar(lida(comLinha({ ...estado.linha!, transferencia: "554833334444" }))),
    );
    await vi.waitFor(() => expect(campo()).toHaveValue("+55 48 3333-4444"));
    expect(bloco.queryByRole("button", { name: A.salvar })).toBeNull();
  });

  it("na Twilio ignora mudanças de formato, deixa desfazer e só remove o destino ao desligar", async () => {
    const linha = comLinha({ provedor: "twilio", preset: null, transferencia: "5511900000001" });
    const { tel, bloco, chave, campo, salvar } = await abrir(linha);
    expect(chave()).toBeChecked();
    expect(campo()).toHaveValue("+55 11 90000-0001");
    fireEvent.change(campo(), { target: { value: "(11) 90000-0001" } });
    expect(bloco.queryByRole("button", { name: A.salvar })).toBeNull();
    fireEvent.change(campo(), { target: { value: "" } });
    salvar();
    expect(tel.salvarAjustes).not.toHaveBeenCalled();
    fireEvent.click(bloco.getByRole("button", { name: A.desfazer }));
    expect(campo()).toHaveValue("+55 11 90000-0001");
    expect(campo()).toBeValid();
    const nova = comLinha({ ...linha.linha!, transferencia: "5511900000002" });
    tel.salvarAjustes.mockResolvedValueOnce(lida(nova));
    fireEvent.change(campo(), { target: { value: "+55 (11) 90000-0002" } });
    salvar();
    expect(tel.salvarAjustes).toHaveBeenCalledWith({
      linhaId: linha.linha!.id,
      campos: { transferencia: "5511900000002" },
    });
    await vi.waitFor(() => expect(campo()).toHaveValue("+55 11 90000-0002"));
    fireEvent.click(chave());
    expect(bloco.queryByLabelText(A.destino)).toBeNull();
    tel.salvarAjustes.mockResolvedValueOnce(
      lida(comLinha({ ...linha.linha!, transferencia: null })),
    );
    salvar();
    expect(tel.salvarAjustes).toHaveBeenLastCalledWith({
      linhaId: linha.linha!.id,
      campos: { transferencia: null },
    });
    await vi.waitFor(() => expect(bloco.queryByRole("button", { name: A.salvar })).toBeNull());
    expect(chave()).not.toBeChecked();
  });

  it.each([
    ["SIP genérico", comLinha({ preset: "generico" })],
    ["linha pendente", { ...ATIVA, situacao: "com_pendencias" } as const],
  ] as const)("não oferece transferência em %s", async (_, estado) => {
    const { bloco } = await abrir(estado);
    expect(bloco.queryByRole("switch", { name: A.transferencia })).toBeNull();
    expect(bloco.queryByLabelText(A.destino)).toBeNull();
  });

  it("o atendente não vê os Ajustes nem o número da equipe", async () => {
    const estado = comLinha({ transferencia: "5511900000001" });
    montar(servidorTelefoneFalso({ estadoLinha: async () => lida(estado) }), "atendente");
    await esperarCartao();
    expect(screen.queryByRole("tab", { name: "Ajustes" })).toBeNull();
    expect(screen.queryByRole("switch", { name: A.transferencia })).toBeNull();
    expect(document.body).not.toHaveTextContent("90000-0001");
  });
});

/* ---------- o contrato do PR 2 em 1d443d3 (spec v6.2) ---------- */

/** A linha da desativação parada pela ligação presa (AA2), como o cartão relê. */
const PRESA: EstadoLinha = { ...ATIVA, situacao: "com_pendencias", pendencias: ["ligacao_presa"] };

describe("a ligação presa na desativação (AA2)", () => {
  it("a desativação volta com_pendencias: o aviso curto, o cartão relido e o Tentar de novo", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      desativar: async () => msgLinha.ligacaoPresa(),
      tentarDeNovo: async () => msgLinha.ligacaoPresa(),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    tel.estadoLinha.mockImplementation(async () => lida(PRESA));
    desativarComConfirmacao();
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    // não é erro: o aviso é informativo e o cartão diz o motivo e o que fazer
    expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.naoDesativou);
    expect(noCartao().queryByRole("alert")).toBeNull();
    expect(cartao()!.querySelector("[data-lg-ligacao-presa]")).toHaveTextContent(
      msgLinha.ligacaoPresa().mensagem,
    );
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.presaEnquanto);
    expect(noCartao().queryByRole("list", { name: "O que ficou para trás" })).toBeNull();
    // o Tentar de novo vai ao servidor, que desativa de novo; a presa de novo, o mesmo estado
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(tel.tentarDeNovo).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeEnabled(),
    );
    expect(noCartao().queryByRole("alert")).toBeNull();
    // a ligação fechou: o Tentar de novo desativa
    tel.tentarDeNovo.mockImplementation(async () => lida(PRONTA));
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
  });

  it("a presa junto com outras sobras: o motivo no texto e os recursos na lista", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida({ ...PRESA, pendencias: ["agente", "ligacao_presa"] }),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    const lista = noCartao().getByRole("list", { name: "O que ficou para trás" });
    expect(lista).toHaveTextContent(textos.TEXTO_PENDENCIA_LINHA.agente);
    expect(lista).not.toHaveTextContent(textos.TEXTO_PENDENCIA_LINHA.ligacao_presa);
    expect(cartao()!.querySelector("[data-lg-ligacao-presa]")).not.toBeNull();
  });
});

describe("a razão da ação até a releitura mostrar (P3-21)", () => {
  const razao = () => cartao()?.querySelector<HTMLElement>("[data-lg-linha-razao]") ?? null;

  it("funções velhas: a desativação de emergência parada na presa diz a razão no cartão", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => VELHAS_ATIVA,
      desativar: async () => msgLinha.ligacaoPresa(),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-funcoes", "velhas"));
    desativarComConfirmacao();
    await vi.waitFor(() => expect(tel.desativar).toHaveBeenCalled());
    // o cartão relido continua o das funções velhas, sem as pendências: a razão fica nele
    await vi.waitFor(() => expect(razao()).toHaveTextContent(msgLinha.ligacaoPresa().mensagem));
    expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.naoDesativou);
    expect(noCartao().queryByRole("alert")).toBeNull();
    await vi.waitFor(() => expect(tel.estadoLinha.mock.calls.length).toBeGreaterThan(1));
    expect(razao()).not.toBeNull();
  });

  it("a releitura que falha mantém a razão; a que mostra a presa a troca pelo texto do cartão", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      desativar: async () => msgLinha.ligacaoPresa(),
    });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    tel.estadoLinha.mockImplementation(async () => {
      throw new Error("rede");
    });
    desativarComConfirmacao();
    await vi.waitFor(() => expect(razao()).toHaveTextContent(msgLinha.ligacaoPresa().mensagem));
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    // a leitura volta e mostra a presa: o cartão diz o motivo, sem repetir a razão
    tel.estadoLinha.mockImplementation(async () => lida(PRESA));
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    expect(razao()).toBeNull();
    expect(cartao()!.querySelector("[data-lg-ligacao-presa]")).not.toBeNull();
  });

  it("P3-29: o Conferir que falha não apaga a razão; o estado novo da mesma linha também não", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      desativar: async () => msgLinha.ligacaoPresa(),
      conferir: async () => msgLinha.provedorFora(),
    });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    tel.estadoLinha.mockImplementation(async () => {
      throw new Error("rede");
    });
    desativarComConfirmacao();
    await vi.waitFor(() => expect(razao()).toHaveTextContent(msgLinha.ligacaoPresa().mensagem));
    // o Conferir falha: o erro aparece, e a razão continua no cartão
    fireEvent.click(noCartao().getByRole("button", { name: "Conferir linha" }));
    await vi.waitFor(() => expect(tel.conferir).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(noCartao().getByRole("alert")).toHaveTextContent(msgLinha.provedorFora().mensagem),
    );
    expect(razao()).toHaveTextContent(msgLinha.ligacaoPresa().mensagem);
    // uma leitura nova da mesma linha, ainda ativa (outro objeto, outro número do dia): não explica
    // a presa nem mostra que ela passou, e a razão fica
    const outraContagem: EstadoLinha = {
      ...ATIVA,
      linha: {
        ...ATIVA.linha!,
        hoje: { ...ATIVA.linha!.hoje, feitas: ATIVA.linha!.hoje.feitas + 1 },
      },
    };
    tel.estadoLinha.mockImplementation(async () => lida(outraContagem));
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() =>
      expect(cartao()).toHaveTextContent(
        textos.TEXTO_LINHA.hoje(outraContagem.linha!.hoje.feitas, outraContagem.linha!.hoje.teto),
      ),
    );
    expect(razao()).toHaveTextContent(msgLinha.ligacaoPresa().mensagem);
    // a linha saiu (outra situação): a razão sai junto
    tel.estadoLinha.mockImplementation(async () => lida(PRONTA));
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
    expect(razao()).toBeNull();
  });

  it("o mesmo código em outra ação: a importação pendente, sem o aviso da desativação", async () => {
    const INCERTA: EstadoLinha = {
      ...ATIVA,
      situacao: "com_pendencias",
      pendencias: ["agente"],
    };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(INCERTA),
      tentarDeNovo: async () => msgLinha.importacaoPendente(),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(tel.tentarDeNovo).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(msgLinha.importacaoPendente().mensagem),
    );
    expect(avisoNaTela()).not.toHaveTextContent(textos.TEXTO_LINHA.naoDesativou);
    // o cartão não mostra a importação incerta: a razão fica nele
    expect(razao()).toHaveTextContent(msgLinha.importacaoPendente().mensagem);
  });
});

describe("o prazo da ativação e a desativação com a importação pendente (PR 2 em cf2d125)", () => {
  it("as frases do tempo_esgotado passam como o servidor mandou", () => {
    const r = { ...rascunhoVazio("Empresa"), caminho: "twilio" as const };
    for (const f of [
      msgLinha.semTempoParaAtivar(),
      msgLinha.ativacaoSemTempo(),
      msgLinha.retomadaSemTempo(),
    ]) {
      expect(f.erro).toBe("tempo_esgotado");
      expect(textoSeguroDaFalha(f, r)).toBe(f.mensagem);
    }
  });

  it("o Ativar sem tempo para a conferência: a frase do servidor na gaveta", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(PRONTA),
      ativar: async () => msgLinha.semTempoParaAtivar(),
    });
    montar(tel);
    const g = await abrirGaveta();
    await preencherTwilio(g);
    fireEvent.click(g.getByRole("button", { name: "Ativar linha" }));
    await vi.waitFor(() => expect(tel.ativar).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(document.getElementById("tf-gaveta-erro")).toHaveTextContent(
        msgLinha.semTempoParaAtivar().mensagem,
      ),
    );
  });

  it("o Tentar de novo que passou do tempo: a frase do servidor no cartão", async () => {
    const PARADA: EstadoLinha = {
      ...ATIVA,
      situacao: "com_pendencias",
      pendencias: ["agente"],
      abandonada: true,
      linha: { ...ATIVA.linha!, ativadaEm: null },
    };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(PARADA),
      tentarDeNovo: async () => msgLinha.ativacaoSemTempo(),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(tel.tentarDeNovo).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(noCartao().getByRole("alert")).toHaveTextContent(msgLinha.ativacaoSemTempo().mensagem),
    );
  });

  it("o Tentar de novo que não coube no prazo e nada mudou: a frase do servidor, e o clique seguinte retoma na hora (desvios 114 e 115 do PR 2)", async () => {
    const PARADA_NO_ATENDE: EstadoLinha = {
      ...ATIVA,
      situacao: "com_pendencias",
      pendencias: ["atende"],
      linha: { ...ATIVA.linha!, ativadaEm: null },
    };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(PARADA_NO_ATENDE),
      tentarDeNovo: async () => msgLinha.retomadaSemTempo(),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(tel.tentarDeNovo).toHaveBeenCalledTimes(1));
    expect(tel.tentarDeNovo.mock.calls[0]![1]).toBe(false);
    await vi.waitFor(() =>
      expect(noCartao().getByRole("alert")).toHaveTextContent(msgLinha.retomadaSemTempo().mensagem),
    );
    // nenhuma espera própria da tela: o botão volta na hora, e o clique seguinte vai ao servidor
    expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias");
    expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
    tel.tentarDeNovo.mockImplementation(async () => lida(ATIVA));
    tel.estadoLinha.mockImplementation(async () => lida(ATIVA));
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(tel.tentarDeNovo).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    expect(noCartao().queryByRole("alert")).toBeNull();
  });

  // desvio 118 do PR 2: a gravação da retomada que pode ter sido aplicada (a resposta se perdeu)
  // devolve o resultado incerto; a linha talvez já esteja em "ativando"
  const PARADAS: [string, EstadoLinha][] = [
    [
      "parada no atende (114)",
      {
        ...ATIVA,
        situacao: "com_pendencias",
        pendencias: ["atende"],
        linha: { ...ATIVA.linha!, ativadaEm: null },
      },
    ],
    [
      "com a importação pendente (117)",
      {
        ...ATIVA,
        situacao: "com_pendencias",
        pendencias: ["importacao_incerta"],
        podeDesistir: false,
        linha: { ...ATIVA.linha!, ativadaEm: null },
      },
    ],
  ];
  for (const [nome, parada] of PARADAS) {
    it(`o Tentar de novo da retomada ${nome} com resultado incerto: o aviso curto, sem erro, e o cartão relido em ativação (desvio 118 do PR 2)`, async () => {
      const tel = servidorTelefoneFalso({
        estadoLinha: async () => lida(parada),
        tentarDeNovo: async () => msgLinha.resultadoIncerto(),
      });
      montar(tel);
      await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
      const leiturasAntes = tel.estadoLinha.mock.calls.length;
      tel.estadoLinha.mockImplementation(async () =>
        lida({ ...parada, situacao: "ativando", passo: "criando_agentes", pendencias: [] }),
      );
      fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
      await vi.waitFor(() => expect(tel.tentarDeNovo).toHaveBeenCalledTimes(1));
      await vi.waitFor(() =>
        expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.resultadoIncerto),
      );
      // sem o estado na resposta, o cartão relê: a promoção que foi gravada aparece
      await vi.waitFor(() =>
        expect(tel.estadoLinha.mock.calls.length).toBeGreaterThan(leiturasAntes),
      );
      await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativando"));
      expect(noCartao().queryByRole("alert")).toBeNull();
      expect(document.body.textContent).not.toContain(msgLinha.resultadoIncerto().mensagem);
      expect(document.body.textContent).not.toContain(msgLinha.retomadaSemTempo().mensagem);
      expect(document.body.textContent).not.toContain(msgLinha.ativacaoSemTempo().mensagem);
    });
  }

  it("o Desativar com a importação pendente: não desativou, e o cartão relido diz que o número não confirmou", async () => {
    const IMPORTANDO: EstadoLinha = {
      ...ATIVA,
      situacao: "com_pendencias",
      pendencias: ["importacao_incerta"],
      podeDesistir: false,
    };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      desativar: async () => msgLinha.importacaoPendente(),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    tel.estadoLinha.mockImplementation(async () => lida(IMPORTANDO));
    desativarComConfirmacao();
    await vi.waitFor(() => expect(tel.desativar).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.naoDesativou),
    );
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.importacaoIncerta);
    expect(noCartao().queryByRole("alert")).toBeNull();
    // o cartão já mostra o motivo: a razão da ação não se repete
    expect(cartao()!.querySelector("[data-lg-linha-razao]")).toBeNull();
  });
});

describe("o passo da ativação no banco (P3-22)", () => {
  it("a gaveta e o cartão seguem o passo do servidor; antes do primeiro, nenhum marcado", async () => {
    let terminar: (v: ResultadoLinha) => void = () => {};
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(PRONTA),
      ativar: () => new Promise<ResultadoLinha>((ok) => (terminar = ok)),
    });
    const { qc } = montar(tel);
    const g = await abrirGaveta();
    await preencherTwilio(g);
    fireEvent.click(g.getByRole("button", { name: "Ativar linha" }));
    await vi.waitFor(() => expect(tel.ativar).toHaveBeenCalled());
    const barraDaGaveta = () =>
      within(gavetaAberta()!).getByRole("progressbar", { name: "Progresso da ativação da linha" });
    const passoDaGaveta = () =>
      gavetaAberta()!.querySelector<HTMLElement>("li[aria-current='step']")?.textContent ?? null;
    // nada comprovado ainda: a barra gira sem passo, e nenhum aparece em curso
    expect(barraDaGaveta()).toHaveAttribute("data-indeterminado");
    expect(passoDaGaveta()).toBeNull();
    // o servidor grava os passos; o cartão relê e a gaveta mostra o mesmo
    const ativando = (passo: NonNullable<EstadoLinha["passo"]>): EstadoLinha => ({
      ...PRONTA,
      situacao: "ativando",
      passo,
    });
    for (const passo of ["criando_agentes", "ligando_numero"] as const) {
      tel.estadoLinha.mockImplementation(async () => lida(ativando(passo)));
      await act(async () => {
        await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
      });
      await vi.waitFor(() => expect(passoDaGaveta()).toBe(TEXTOS_PASSOS[passo]));
      expect(barraDaGaveta()).not.toHaveAttribute("data-indeterminado");
      expect(cartao()!.querySelector("li[aria-current='step']")).toHaveTextContent(
        TEXTOS_PASSOS[passo],
      );
      // P3-41: a ativação cria só o agente que atende (AI2); o texto é o do contrato desde o PR 2
      // em 26f66c0 (desvio 109 de lá)
      if (passo === "criando_agentes") {
        expect(passoDaGaveta()).toBe("Criando o agente que atende");
        expect(cartao()!.querySelector("li[aria-current='step']")!.textContent).toBe(
          "Criando o agente que atende",
        );
        expect(TEXTOS_PASSOS.criando_agentes).toBe("Criando o agente que atende");
      }
    }
    await act(async () => {
      terminar(lida(ATIVA));
    });
    await vi.waitFor(() => expect(gavetaAberta()).toBeNull());
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
  });
});

describe("quem atende em cada canal (P2-2 e AB1)", () => {
  const nina = { agenteId: "ag-nina", nome: "Nina" };
  const comCanais = (canais: NonNullable<EstadoLinha["linha"]>["canais"]): EstadoLinha => ({
    ...ATIVA,
    linha: { ...ATIVA.linha!, atende: nina, escolhido: nina, atendePendente: true, canais },
  });

  it("o sem_tempo é aplicando; o erro do WhatsApp é não apontou em Agentes, fora do cartão (P3-37)", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () =>
        lida(
          comCanais({
            telefone: {
              estado: "erro",
              agenteId: "ag-nina",
              erro: "sem_tempo",
              continua: true,
              em: EM,
            },
          }),
        ),
      agentesNosCanais: async () => ({
        ok: true,
        agentes: [
          {
            agenteId: "ag-nina",
            whatsapp: "em_dia",
            telefone: "em_dia",
            erroTelefone: null,
            gemeoExiste: true,
          },
        ],
      }),
    });
    const atender = vi.fn(async (id: string) => ({ ok: true, id, reconciliacao: "confirmada" }));
    const { qc } = montar(tel, "admin", { atender });
    await vi.waitFor(() =>
      expect(cartao()!.querySelector("[data-lg-aplicando]")).toHaveTextContent(
        textos.TEXTO_LINHA.aplicando,
      ),
    );
    expect(cartao()!.querySelector("[data-lg-sem-atender]")).toBeNull();
    expect(noCartao().queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    // o tronco da Meta não apontou: o erro dele, com o Tentar de novo, fica em Agentes; o cartão
    // é só do telefone, que confirmou (spec, 11.1)
    tel.estadoLinha.mockImplementation(async () =>
      lida(
        comCanais({
          telefone: {
            estado: "confirmado",
            agenteId: "ag-nina",
            erro: null,
            continua: false,
            em: EM,
          },
          whatsapp: {
            estado: "erro",
            agenteId: "ag-nina",
            erro: "nao_confirmou",
            continua: false,
            em: EM,
          },
        }),
      ),
    );
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(cartao()!.querySelector("[data-lg-aplicando]")).toBeNull());
    expect(cartao()!.querySelector("[data-lg-sem-atender]")).toBeNull();
    expect(noCartao().queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    await abrirAba("Agentes");
    const painel = screen.getByRole("tabpanel");
    const erro = await vi.waitFor(() => {
      const e = painel.querySelector<HTMLElement>("[data-lg-canal-erro='whatsapp']");
      expect(e).toHaveTextContent(`WhatsApp: ${textos.naoApontou("Nina")}`);
      return e!;
    });
    expect(within(painel).getByRole("list", { name: "Canais de Nina" })).toHaveTextContent(
      "WhatsApp: em diaTelefone: em dia",
    );
    // o Tentar de novo de Agentes reconcilia de novo quem atende
    fireEvent.click(within(erro).getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(atender).toHaveBeenCalledWith("ag-nina"));
    // o diagnóstico que manda usar o Tentar de novo ainda o traz ao cartão
    tel.conferir.mockImplementation(async () => ({
      ok: true,
      itens: [
        {
          id: "atende",
          estado: "atencao",
          texto: "Ainda aplicando quem atende no número. Use Tentar de novo.",
        },
      ],
    }));
    fireEvent.click(noCartao().getByRole("button", { name: "Conferir linha" }));
    await vi.waitFor(() =>
      expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeTruthy(),
    );
  });

  it("o telefone que não apontou fica no cartão, com o Tentar de novo (P3-37)", async () => {
    const falha = {
      estado: "erro",
      agenteId: "ag-nina",
      erro: "provedor_fora",
      continua: false,
      em: EM,
    } as const;
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(comCanais({ telefone: falha, whatsapp: falha })),
    });
    montar(tel);
    const item = await vi.waitFor(() => {
      const e = cartao()!.querySelector<HTMLElement>("[data-lg-sem-atender='telefone']");
      expect(e).toHaveTextContent(`Telefone: ${textos.naoApontou("Nina")}`);
      return e!;
    });
    expect(item).toBeTruthy();
    expect(cartao()!.querySelector("[data-lg-sem-atender='whatsapp']")).toBeNull();
    tel.tentarDeNovo.mockImplementation(async () =>
      lida({ ...ATIVA, linha: { ...ATIVA.linha!, atende: nina, escolhido: nina } }),
    );
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(cartao()!.querySelector("[data-lg-sem-atender]")).toBeNull());
    expect(tel.tentarDeNovo).toHaveBeenCalledTimes(1);
  });

  it("o continua de cada canal manda (P3-32): o nao_confirmou passageiro é aplicando, e o WhatsApp pendente não é o número", async () => {
    const NOS_CANAIS: ResultadoAgentesNosCanais = {
      ok: true,
      agentes: [
        {
          agenteId: "ag-nina",
          whatsapp: "em_dia",
          telefone: "em_dia",
          erroTelefone: null,
          gemeoExiste: true,
        },
      ],
    };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () =>
        lida(
          comCanais({
            telefone: {
              estado: "erro",
              agenteId: "ag-nina",
              erro: "nao_confirmou",
              continua: true,
              em: EM,
            },
          }),
        ),
      agentesNosCanais: async () => NOS_CANAIS,
    });
    const { qc } = montar(tel);
    // o nao_confirmou com continua passa sozinho: aplicando, sem o Tentar de novo
    await vi.waitFor(() =>
      expect(cartao()!.querySelector("[data-lg-aplicando]")).toHaveTextContent(
        textos.TEXTO_LINHA.aplicando,
      ),
    );
    expect(cartao()!.querySelector("[data-lg-sem-atender]")).toBeNull();
    expect(noCartao().queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    await abrirAba("Agentes");
    const painel = screen.getByRole("tabpanel");
    await vi.waitFor(() =>
      expect(within(painel).getByRole("list", { name: "Canais de Nina" })).toHaveTextContent(
        "Telefone: conferindo",
      ),
    );
    expect(painel.querySelector("[data-lg-canal-erro]")).toBeNull();
    expect(within(painel).queryByRole("button", { name: "Tentar de novo" })).toBeNull();

    // o telefone confirmou e só o WhatsApp segue (continua): o cartão do número não diz aplicando
    tel.estadoLinha.mockImplementation(async () =>
      lida(
        comCanais({
          telefone: {
            estado: "confirmado",
            agenteId: "ag-nina",
            erro: null,
            continua: false,
            em: EM,
          },
          whatsapp: {
            estado: "erro",
            agenteId: "ag-nina",
            erro: "sem_tempo",
            continua: true,
            em: EM,
          },
        }),
      ),
    );
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() =>
      expect(within(painel).getByRole("list", { name: "Canais de Nina" })).toHaveTextContent(
        "Telefone: em dia",
      ),
    );
    expect(cartao()!.querySelector("[data-lg-aplicando]")).toBeNull();
    expect(cartao()!.querySelector("[data-lg-sem-atender]")).toBeNull();

    // uma resposta de antes do campo lê o padrão do motivo: o provedor_fora pede ação
    tel.estadoLinha.mockImplementation(async () =>
      lida(
        comCanais({
          telefone: {
            estado: "erro",
            agenteId: "ag-nina",
            erro: "provedor_fora",
            em: EM,
          } as unknown as EstadoCanalAtende,
        }),
      ),
    );
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() =>
      expect(cartao()!.querySelector("[data-lg-sem-atender='telefone']")).not.toBeNull(),
    );
    expect(cartao()!.querySelector("[data-lg-aplicando]")).toBeNull();
  });
});

describe("o aviso do Atender e as falhas por canal em Agentes (P3-18)", () => {
  const nina = { agenteId: "ag-nina", nome: "Nina" };
  const OUTRO = {
    ...AGENTE,
    id: "ag-vendas",
    nome: "Vendas",
    atende: false,
    id_externo: "agent_2",
  };
  const confirmado = (agenteId: string) =>
    ({ estado: "confirmado", agenteId, erro: null, continua: false, em: EM }) as const;
  const NOS_CANAIS: ResultadoAgentesNosCanais = {
    ok: true,
    agentes: [
      {
        agenteId: "ag-nina",
        whatsapp: "em_dia",
        telefone: "em_dia",
        erroTelefone: null,
        gemeoExiste: true,
      },
      {
        agenteId: "ag-vendas",
        whatsapp: "em_dia",
        telefone: "em_dia",
        erroTelefone: null,
        gemeoExiste: true,
      },
    ],
  };

  async function atenderVendas() {
    await abrirAba("Agentes");
    const painel = screen.getByRole("tabpanel");
    const botao = await vi.waitFor(() =>
      within(painel).getByRole("button", { name: "Atender as ligações com Vendas" }),
    );
    await vi.waitFor(() => expect(botao).toBeEnabled());
    fireEvent.click(botao);
  }

  it("a reconciliação confirmada na resposta: Agora Vendas atende", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      agentesNosCanais: async () => NOS_CANAIS,
    });
    montarComAgentes(tel, {
      atender: async (id) => ({
        ok: true,
        id,
        canais: { whatsapp: confirmado(id), telefone: confirmado(id) },
        reconciliacao: "confirmada",
      }),
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    await atenderVendas();
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.textoAtendeConfirmado("Vendas")),
    );
  });

  it("a vez ocupada com a leitura dos canais falhando: só a escolha salva", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      agentesNosCanais: async () => NOS_CANAIS,
    });
    // em_andamento: outra reconciliação tem a vez, e a resposta não traz os canais
    montarComAgentes(tel, { atender: async (id) => ({ ok: true, id, reconciliacao: "pendente" }) });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    await abrirAba("Agentes");
    await vi.waitFor(() =>
      expect(screen.getByRole("tabpanel").querySelector("[data-lg-canais]")).not.toBeNull(),
    );
    tel.agentesNosCanais.mockImplementation(async () => {
      throw new Error("rede");
    });
    await atenderVendas();
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.textoAtendeComTelefone("Vendas")),
    );
    expect(avisoNaTela()).not.toHaveTextContent("Agora Vendas atende");
  });

  it("P3-28: com a linha ativando, o Atender sem os canais na resposta é escolha salva", async () => {
    const ATIVANDO: EstadoLinha = { ...ATIVA, situacao: "ativando", passo: "ligando_numero" };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVANDO),
      agentesNosCanais: async () => NOS_CANAIS,
    });
    // a reconciliação da ativação tem a vez: o servidor salva a escolha e não traz os canais
    montarComAgentes(tel, { atender: async (id) => ({ ok: true, id }) });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativando"));
    await atenderVendas();
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.textoAtendeComTelefone("Vendas")),
    );
    expect(avisoNaTela()).not.toHaveTextContent("Agora Vendas atende");
    // o painel dos canais segue só na linha ativa
    expect(screen.getByRole("tabpanel").querySelector("[data-lg-canais]")).toBeNull();
  });

  it("AI5: outra pessoa escolheu outro agente no meio: o aviso diz e a área relê", async () => {
    const SUPORTE = { ...OUTRO, id: "ag-suporte", nome: "Suporte", id_externo: "agent_3" };
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(ATIVA) });
    const antes = tel.estadoLinha.mock.calls.length;
    agentesDoBanco = [AGENTE, OUTRO, SUPORTE];
    montar(tel, "admin", {
      atender: async () => {
        // a escolha de outra pessoa (Suporte) entrou entre a leitura e o pedido
        agentesDoBanco = [{ ...AGENTE, atende: false }, OUTRO, { ...SUPORTE, atende: true }];
        return { ok: false, erro: "escolha_mudou", mensagem: "Outra escolha entrou." };
      },
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    const lidasLinha = tel.estadoLinha.mock.calls.length;
    await atenderVendas();
    const painel = screen.getByRole("tabpanel");
    await vi.waitFor(() => expect(painel).toHaveTextContent(TEXTO_ESCOLHA_MUDOU));
    expect(avisoNaTela()).toBeNull();
    // a área relê: a Nina deixa de atender, e a linha também é relida
    await vi.waitFor(() =>
      expect(
        within(painel).getByRole("button", { name: "Atender as ligações com Nina" }),
      ).toBeInTheDocument(),
    );
    expect(
      within(painel).queryByRole("button", { name: "Atender as ligações com Suporte" }),
    ).toBeNull();
    expect(tel.estadoLinha.mock.calls.length).toBeGreaterThan(Math.max(antes, lidasLinha));
  });

  it("P3-36: sem linha de telefone no pedido (não precisa), Agora Vendas atende", async () => {
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) });
    montarComAgentes(tel, {
      atender: async (id) => ({ ok: true, id, reconciliacao: "nao_precisa" }),
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
    await atenderVendas();
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.textoAtendeConfirmado("Vendas")),
    );
  });

  it("P3-36: a resposta sem o campo da reconciliação é escolha salva, mesmo sem linha lida", async () => {
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) });
    montarComAgentes(tel, { atender: async (id) => ({ ok: true, id }) });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
    await atenderVendas();
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.textoAtendeComTelefone("Vendas")),
    );
    expect(avisoNaTela()).not.toHaveTextContent("Agora Vendas atende");
  });

  it("P3-36: com a primeira leitura da linha pendente, a reconciliação pendente é escolha salva", async () => {
    const leitura = adiada<ResultadoLinha>();
    const tel = servidorTelefoneFalso({ estadoLinha: () => leitura.promessa });
    // a linha existe no servidor: a vez ocupada salva a escolha sem os canais
    montarComAgentes(tel, { atender: async (id) => ({ ok: true, id, reconciliacao: "pendente" }) });
    await atenderVendas();
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.textoAtendeComTelefone("Vendas")),
    );
    expect(avisoNaTela()).not.toHaveTextContent("Agora Vendas atende");
    // a leitura ainda não chegou: nada na tela disse que a linha não existe
    expect(cartao()).toBeNull();
    await act(async () => leitura.entregar(lida(ATIVA)));
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
  });

  it("P3-36: a linha surgida noutra sessão (a tela leu sem linha) não vira Agora atende", async () => {
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) });
    montarComAgentes(tel, {
      atender: async (id) => {
        // outra sessão ativou a linha entre a leitura e o pedido: o servidor reconcilia, e a vez
        // ocupada deixa pendente
        tel.estadoLinha.mockImplementation(async () => lida(ATIVA));
        return { ok: true, id, reconciliacao: "pendente" };
      },
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
    await atenderVendas();
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.textoAtendeComTelefone("Vendas")),
    );
    expect(avisoNaTela()).not.toHaveTextContent("Agora Vendas atende");
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
  });

  it("o confirmado só num canal da resposta ainda é escolha salva", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      agentesNosCanais: async () => NOS_CANAIS,
    });
    montarComAgentes(tel, {
      atender: async (id) => ({
        ok: true,
        id,
        canais: {
          telefone: confirmado(id),
          whatsapp: { estado: "erro", agenteId: id, erro: "sem_tempo", continua: true, em: EM },
        },
        reconciliacao: "pendente",
      }),
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    await atenderVendas();
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.textoAtendeComTelefone("Vendas")),
    );
  });

  it("os dois canais com falha aparecem em Agentes, com um Tentar de novo", async () => {
    const falha = (erro: string) =>
      ({ estado: "erro", agenteId: "ag-nina", erro, continua: false, em: EM }) as const;
    const tel = servidorTelefoneFalso({
      estadoLinha: async () =>
        lida({
          ...ATIVA,
          linha: {
            ...ATIVA.linha!,
            atende: nina,
            escolhido: nina,
            atendePendente: true,
            canais: { whatsapp: falha("nao_confirmou"), telefone: falha("provedor_fora") },
          },
        }),
      agentesNosCanais: async () => NOS_CANAIS,
    });
    const atender = vi.fn(async (id: string) => ({ ok: true, id }));
    montarComAgentes(tel, { atender });
    await abrirAba("Agentes");
    const painel = screen.getByRole("tabpanel");
    const erro = await vi.waitFor(() => {
      const e = painel.querySelector<HTMLElement>("[data-lg-canal-erro]");
      expect(e).not.toBeNull();
      return e!;
    });
    expect(erro).toHaveAttribute("data-lg-canal-erro", "telefone whatsapp");
    expect(erro).toHaveTextContent(`WhatsApp: ${textos.naoApontou("Nina")}`);
    expect(erro).toHaveTextContent(`Telefone: ${textos.naoApontou("Nina")}`);
    const botoes = within(erro).getAllByRole("button", { name: "Tentar de novo" });
    expect(botoes).toHaveLength(1);
    fireEvent.click(botoes[0]!);
    await vi.waitFor(() => expect(atender).toHaveBeenCalledWith("ag-nina"));
  });

  it("o agente sem o gêmeo no telefone pede o Atualizar, mesmo sem a Meta (P3-16)", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      agentesNosCanais: async (): Promise<ResultadoAgentesNosCanais> => ({
        ok: true,
        agentes: [
          {
            agenteId: "ag-nina",
            whatsapp: "em_dia",
            telefone: "em_dia",
            erroTelefone: null,
            gemeoExiste: true,
          },
          {
            agenteId: "ag-vendas",
            whatsapp: "em_dia",
            telefone: "ausente",
            erroTelefone: null,
            gemeoExiste: false,
          },
        ],
      }),
    });
    const atualizarAgentes = vi.fn(async () => ({ ok: true }));
    montarComAgentes(tel, { atualizarAgentes });
    await abrirAba("Agentes");
    const painel = screen.getByRole("tabpanel");
    await vi.waitFor(() => expect(painel).toHaveTextContent(textos.TEXTO_ATUALIZACAO_TELEFONE));
    fireEvent.click(within(painel).getByRole("button", { name: "Atualizar" }));
    await vi.waitFor(() => expect(atualizarAgentes).toHaveBeenCalled());
  });

  it.each([
    ["a criação que falhou (sem o gêmeo)", "pede", { gemeoExiste: false }],
    ["a resposta de antes do campo do gêmeo", "pede", {}],
    // 2ª revisão do Sol no PR #78: a atualização que falhou deixa o gêmeo com a configuração antiga
    ["a atualização que falhou (o gêmeo existe)", "pede", { gemeoExiste: true }],
  ] as const)("P3-34: o erro no telefone com %s %s o Atualizar", async (_, quer, campo) => {
    const pede = quer === "pede";
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      agentesNosCanais: async () =>
        ({
          ok: true,
          agentes: [
            {
              agenteId: "ag-nina",
              whatsapp: "em_dia",
              telefone: "em_dia",
              erroTelefone: null,
              gemeoExiste: true,
            },
            {
              agenteId: "ag-vendas",
              whatsapp: "em_dia",
              telefone: "erro",
              erroTelefone: "A ElevenLabs recusou o agente.",
              ...campo,
            },
          ],
        }) as ResultadoAgentesNosCanais,
    });
    const atualizarAgentes = vi.fn(async () => ({ ok: true }));
    // os dois em dia na versão: só o telefone pode pedir o Atualizar
    const emDia = { versao_config: VERSAO_AGENTE };
    agentesDoBanco = [
      { ...AGENTE, ...emDia },
      { ...OUTRO, ...emDia },
    ];
    montar(tel, "admin", { atualizarAgentes });
    await abrirAba("Agentes");
    const painel = screen.getByRole("tabpanel");
    await vi.waitFor(() =>
      expect(
        painel.querySelector("[data-lg-canais] [data-canal='telefone'][data-estado='erro']"),
      ).not.toBeNull(),
    );
    if (!pede) {
      expect(painel).not.toHaveTextContent(textos.TEXTO_ATUALIZACAO_TELEFONE);
      expect(within(painel).queryByRole("button", { name: "Atualizar" })).toBeNull();
      return;
    }
    expect(painel).toHaveTextContent(textos.TEXTO_ATUALIZACAO_TELEFONE);
    fireEvent.click(within(painel).getByRole("button", { name: "Atualizar" }));
    await vi.waitFor(() => expect(atualizarAgentes).toHaveBeenCalled());
  });

  it("o Atualizar que falha no telefone mostra a falha e o botão fica (2ª revisão do PR #78)", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      agentesNosCanais: async (): Promise<ResultadoAgentesNosCanais> => ({
        ok: true,
        agentes: [
          {
            agenteId: "ag-nina",
            whatsapp: "em_dia",
            telefone: "erro",
            erroTelefone: "A ElevenLabs não respondeu como esperado.",
            gemeoExiste: true,
          },
        ],
      }),
    });
    const falha =
      "Um agente não foi atualizado no telefone. A ElevenLabs não respondeu como esperado.";
    const atualizarAgentes = vi.fn(async () => ({
      ok: false as const,
      erro: "provedor_fora" as const,
      mensagem: falha,
    }));
    const emDia = { versao_config: VERSAO_AGENTE };
    agentesDoBanco = [{ ...AGENTE, ...emDia }];
    montar(tel, "admin", { atualizarAgentes });
    await abrirAba("Agentes");
    const painel = screen.getByRole("tabpanel");
    await vi.waitFor(() => expect(painel).toHaveTextContent(textos.TEXTO_ATUALIZACAO_TELEFONE));
    fireEvent.click(within(painel).getByRole("button", { name: "Atualizar" }));
    await vi.waitFor(() => expect(painel).toHaveTextContent(falha));
    expect(painel).not.toHaveTextContent("Agente atualizado.");
    expect(within(painel).getByRole("button", { name: "Atualizar" })).toBeEnabled();
  });

  /** A área com a Nina (que atende) e o Vendas (Receptivo, que não atende). */
  function montarComAgentes(tel: ServidorTelefoneFalso, ligacoes: Partial<ServidorLigacoes>) {
    agentesDoBanco = [AGENTE, OUTRO];
    return montar(tel, "admin", ligacoes);
  }
});

describe("a criação incerta e as possíveis sobras (AI3)", () => {
  /**
   * O estado com o recurso da criação e as sobras (AI3), lidos sem confiar na forma: aqui, a
   * resposta sem o `podeDesistir` nem o `campo`, que a tela trata como não ditos.
   */
  const comAi3 = (e: EstadoLinha, extra: Record<string, unknown>) =>
    ({ ...e, ...extra }) as unknown as EstadoLinha;
  const INCERTA = comAi3(ATIVA, {
    situacao: "com_pendencias",
    pendencias: ["criacao_incerta"],
    criacaoIncerta: { tipo: "webhook", marca: "nina-7f3a91", podeDesistir: true },
  });
  const SOBRA = { tipo: "webhook", marca: "nina-7f3a91" };
  const MARCA = textos.TEXTO_LINHA.detalheMarca;

  it("a criação sem desfecho fica no cartão com o Desistir; desistir mostra a possível sobra", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(INCERTA),
      desistir: async () => lida(comAi3(ATIVA, { sobras: [SOBRA] })),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    // a linha já estava ativa (a sincronia dos gêmeos): não é uma desativação
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.criacaoSemResposta);
    expect(cartao()).not.toHaveTextContent(textos.TEXTO_LINHA.desativacaoIncompleta);
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.criacaoIncerta);
    expect(noCartao().getByRole("list", { name: "O que ficou para trás" })).toHaveTextContent(
      `${textos.TEXTO_RECURSO_CRIADO.webhook} · ${MARCA} ${SOBRA.marca}`,
    );
    expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    expect(cartao()!.querySelector("[data-lg-sobras]")).toBeNull();
    tel.estadoLinha.mockImplementation(async () => lida(comAi3(ATIVA, { sobras: [SOBRA] })));
    fireEvent.click(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }));
    const dialogo = screen.getByRole("alertdialog");
    // P3-40: o diálogo diz o recurso com o mesmo formatador do cartão
    expect(dialogo).toHaveTextContent(
      textos.TEXTO_LINHA.desistirCriacaoTexto(
        `o aviso de fim da ligação (${MARCA} ${SOBRA.marca})`,
      ),
    );
    fireEvent.click(
      within(dialogo).getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }),
    );
    await vi.waitFor(() => expect(tel.desistir).toHaveBeenCalledTimes(1));
    const sobras = await vi.waitFor(() => {
      const e = cartao()!.querySelector<HTMLElement>("[data-lg-sobras]");
      expect(e).not.toBeNull();
      return e!;
    });
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    expect(sobras).toHaveTextContent(textos.TEXTO_LINHA.sobrasTitulo);
    expect(sobras).toHaveTextContent(
      `${textos.TEXTO_RECURSO_CRIADO.webhook} · ${MARCA} ${SOBRA.marca}`,
    );
    expect(sobras).toHaveTextContent(textos.TEXTO_LINHA.sobrasDica);
  });

  it("na ativação, sem o tipo, e a sobra também na linha que saiu", async () => {
    const naAtivacao = comAi3(
      { ...ATIVA, linha: { ...ATIVA.linha!, ativadaEm: null } as LinhaNaTela },
      { situacao: "com_pendencias", pendencias: ["criacao_incerta"] },
    );
    const tel = servidorTelefoneFalso({ estadoLinha: async () => lida(naAtivacao) });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.ativacaoIncompleta);
    expect(noCartao().getByRole("list", { name: "O que ficou para trás" })).toHaveTextContent(
      textos.TEXTO_LINHA.criandoOutro,
    );
    // a sobra continua com a linha fora (pronta para ativar de novo); a que não é objeto, ou vem
    // vazia, fica de fora; a que vem só com o tipo fica, sem detalhe (AJ3)
    tel.estadoLinha.mockImplementation(async () =>
      lida(
        comAi3(PRONTA, {
          sobras: [{ tipo: "outra", marca: "nina-b2" }, { tipo: "webhook" }, 7, {}, { marca: " " }],
        }),
      ),
    );
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    const sobras = await vi.waitFor(() => {
      const e = cartao()!.querySelector<HTMLElement>("[data-lg-sobras]");
      expect(e).not.toBeNull();
      return e!;
    });
    expect(cartao()).toHaveAttribute("data-situacao", "pronta");
    const itens = sobras.querySelectorAll("[data-lg-sobra]");
    expect(itens).toHaveLength(2);
    expect(itens[0]).toHaveTextContent(`${textos.TEXTO_LINHA.sobraOutra} · ${MARCA} nina-b2`);
    expect(itens[1]!.textContent).toBe(textos.TEXTO_RECURSO_CRIADO.webhook);
  });

  it("a ativação parada por uma função velha lista o que falta desfazer, com o Tentar de novo (AG2)", async () => {
    const parada = {
      ...ATIVA,
      situacao: "com_pendencias",
      pendencias: ["funcoes_velhas", "webhook"],
      linha: { ...ATIVA.linha!, ativadaEm: null } as LinhaNaTela,
    } as EstadoLinha;
    montar(servidorTelefoneFalso({ estadoLinha: async () => lida(parada) }));
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    const itens = within(noCartao().getByRole("list", { name: "O que ficou para trás" }))
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(itens).toEqual([
      textos.TEXTO_PENDENCIA_LINHA.funcoes_velhas,
      textos.TEXTO_PENDENCIA_LINHA.webhook,
    ]);
    expect(itens).not.toContain(textos.TEXTO_LINHA.pendenciaOutra);
    expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    // P3-42: o motivo, sem falar em desativação nem prometer outra ativação
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.ativacaoIncompleta);
    expect(Array.from(cartao()!.querySelectorAll("p")).map((x) => x.textContent)).toContain(
      "A ativação parou porque as funções do servidor estão desatualizadas. Tentar de novo apaga o que ficou na ElevenLabs.",
    );
    expect(cartao()).not.toHaveTextContent(textos.TEXTO_LINHA.pendenciasDesativacao);
  });

  it("o tipo sem campo listável mostra o nome real, sem presumir a marca no nome (AJ3)", async () => {
    // a ferramenta: o nome é o que a voz chama, e a marca não está nele; o gêmeo achado pela marca
    // que o DELETE não apagou vem com a marca e o id (AJ1)
    const FERRAMENTA = { tipo: "ferramenta_equipe", nome: "nina_passar_para_equipe" };
    const GEMEO = { tipo: "agente", marca: "nina-c04e12", id: "agent_7k2" };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () =>
        lida(
          comAi3(ATIVA, {
            situacao: "com_pendencias",
            pendencias: ["criacao_incerta"],
            criacaoIncerta: { ...FERRAMENTA, podeDesistir: true },
          }),
        ),
      desistir: async () => lida(comAi3(ATIVA, { sobras: [FERRAMENTA, GEMEO] })),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    const item = noCartao().getByRole("list", { name: "O que ficou para trás" });
    expect(item.textContent).toBe(
      `${textos.TEXTO_RECURSO_CRIADO.ferramenta_equipe} · ${textos.TEXTO_LINHA.detalheNome} ${FERRAMENTA.nome}`,
    );
    // nenhum texto do Desistir, da criação incerta e das sobras diz onde a marca está
    for (const t of [
      textos.TEXTO_LINHA.criacaoIncerta,
      textos.TEXTO_LINHA.desistirCriacaoTexto("o recurso"),
      textos.TEXTO_LINHA.sobrasTitulo,
      textos.TEXTO_LINHA.sobrasDica,
    ])
      expect(t).not.toMatch(/marca/i);
    tel.estadoLinha.mockImplementation(async () =>
      lida(comAi3(ATIVA, { sobras: [FERRAMENTA, GEMEO] })),
    );
    fireEvent.click(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }));
    // P3-40: o diálogo mostra a ferramenta pelo nome real, sem marca
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      textos.TEXTO_LINHA.desistirCriacaoTexto(
        `a ferramenta de passar para a equipe (${textos.TEXTO_LINHA.detalheNome} ${FERRAMENTA.nome})`,
      ),
    );
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: textos.TEXTO_LINHA.desistirCriacao,
      }),
    );
    const sobras = await vi.waitFor(() => {
      const e = cartao()!.querySelector<HTMLElement>("[data-lg-sobras]");
      expect(e).not.toBeNull();
      return e!;
    });
    const [ferramenta, gemeo] = sobras.querySelectorAll("[data-lg-sobra]");
    expect(ferramenta).toHaveAttribute("data-lg-sobra", "ferramenta_equipe");
    expect(ferramenta!.textContent).toBe(
      `${textos.TEXTO_RECURSO_CRIADO.ferramenta_equipe} · ${textos.TEXTO_LINHA.detalheNome} ${FERRAMENTA.nome}`,
    );
    expect(gemeo!.textContent).toBe(
      `${textos.TEXTO_RECURSO_CRIADO.agente} · ${MARCA} ${GEMEO.marca} · ${textos.TEXTO_LINHA.detalheId} ${GEMEO.id}`,
    );
  });
});

describe("a criação incerta com a linha ativa (P3-38)", () => {
  /** A linha ativa da sincronia dos gêmeos: sem atendePendente, sem diagnóstico, sem pendência. */
  const ativaCom = (extra: Record<string, unknown>) =>
    ({ ...ATIVA, ...extra }) as unknown as EstadoLinha;
  /** A criação incerta na forma do contrato (o AvisoDeCriacao com o podeDesistir, do PR 2). */
  const VENDAS = {
    tipo: "agente",
    nome: "Nina (telefone) 1a2b3c4d · Vendas a1b2c3d4e5f6",
    marca: "a1b2c3d4e5f6",
    campo: "nome",
    podeDesistir: true,
  };
  /** A mesma, como possível sobra (sem o podeDesistir). */
  const { podeDesistir: _pode, ...SOBRA_VENDAS } = VENDAS;
  const NOME = textos.TEXTO_LINHA.detalheNome;
  const MARCA = textos.TEXTO_LINHA.detalheMarca;
  const aviso = () => cartao()!.querySelector<HTMLElement>("[data-lg-criacao-incerta]");

  it("o aviso com o recurso, o Tentar de novo e o Desistir, sem tirar a linha de ativa", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ativaCom({ criacaoIncerta: VENDAS })),
    });
    montar(tel);
    await vi.waitFor(() => expect(aviso()).not.toBeNull());
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    expect(cartao()).toHaveTextContent(ATIVA.linha!.numero);
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.ativa);
    expect(cartao()).not.toHaveTextContent("Com pendências");
    expect(aviso()).toHaveTextContent(textos.TEXTO_LINHA.criacaoSemResposta);
    expect(aviso()).toHaveTextContent(textos.TEXTO_LINHA.criacaoIncerta);
    expect(aviso()!.querySelector("[data-lg-criacao-recurso]")!.textContent).toBe(
      `${textos.TEXTO_RECURSO_CRIADO.agente} · ${NOME} ${VENDAS.nome}`,
    );
    expect(within(aviso()!).getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
    expect(
      within(aviso()!).getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }),
    ).toBeEnabled();
    // um Tentar de novo só; o Conferir e o Desativar seguem, e as abas também
    expect(noCartao().getAllByRole("button", { name: "Tentar de novo" })).toHaveLength(1);
    expect(noCartao().getByRole("button", { name: "Conferir linha" })).toBeTruthy();
    expect(noCartao().getByRole("button", { name: "Desativar linha" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Agentes" })).toBeTruthy();
  });

  it("só pela pendência (a resposta sem o campo): o recurso sem detalhe; o campo sem tipo não conta", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ativaCom({ pendencias: ["criacao_incerta"] })),
    });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(aviso()).not.toBeNull());
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    expect(aviso()!.querySelector("[data-lg-criacao-recurso]")!.textContent).toBe(
      textos.TEXTO_LINHA.criandoOutro,
    );
    expect(within(aviso()!).getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    // sem o podeDesistir verdadeiro, nada de Desistir
    expect(cartao()!.querySelector("#lg-linha-desistir")).toBeNull();
    // o campo fora da forma, sem a pendência: nada de aviso
    tel.estadoLinha.mockImplementation(async () =>
      lida(ativaCom({ criacaoIncerta: { marca: "nina-x" } })),
    );
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(aviso()).toBeNull());
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
  });

  it("o Tentar de novo ainda inconclusivo mantém o aviso; o que acha o recurso o tira; nada com o pedido no ar", async () => {
    const envio = adiada<ResultadoLinha>();
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ativaCom({ criacaoIncerta: VENDAS })),
      tentarDeNovo: () => envio.promessa,
    });
    montar(tel);
    await vi.waitFor(() => expect(aviso()).not.toBeNull());
    fireEvent.click(within(aviso()!).getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(tel.tentarDeNovo).toHaveBeenCalledTimes(1));
    // o cartão da linha ativa manda a intenção de reconciliá-la (5ª revisão do Sol no código)
    expect(tel.tentarDeNovo.mock.calls[0]!.slice(0, 2)).toEqual([ATIVA.linha!.id, true]);
    // com o pedido no ar, nenhuma ação
    expect(
      within(aviso()!).getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }),
    ).toBeDisabled();
    expect(noCartao().getByRole("button", { name: "Desativar linha" })).toBeDisabled();
    await act(async () => {
      envio.entregar(lida(ativaCom({ criacaoIncerta: VENDAS })));
    });
    await vi.waitFor(() =>
      expect(within(aviso()!).getByRole("button", { name: "Tentar de novo" })).toBeEnabled(),
    );
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    expect(tel.desistir).not.toHaveBeenCalled();
    // a busca acha o recurso: o aviso sai, e a linha segue ativa
    tel.tentarDeNovo.mockImplementation(async () => lida(ATIVA));
    tel.estadoLinha.mockImplementation(async () => lida(ATIVA));
    fireEvent.click(within(aviso()!).getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(aviso()).toBeNull());
    expect(tel.tentarDeNovo).toHaveBeenCalledTimes(2);
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
  });

  it("o Tentar de novo acha o gêmeo pela marca e ele não sai: o aviso some e a sobra fica, com o id (desvio 110 do PR 2)", async () => {
    const ACHADO = { ...SOBRA_VENDAS, id: "agent_7f3a91c0" };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ativaCom({ criacaoIncerta: VENDAS })),
      tentarDeNovo: async () => lida(ativaCom({ sobras: [ACHADO] })),
    });
    montar(tel);
    await vi.waitFor(() => expect(aviso()).not.toBeNull());
    // as sobras da linha viva ficam gravadas nela: a leitura seguinte as traz de novo
    tel.estadoLinha.mockImplementation(async () => lida(ativaCom({ sobras: [ACHADO] })));
    fireEvent.click(within(aviso()!).getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(aviso()).toBeNull());
    expect(tel.tentarDeNovo).toHaveBeenCalledTimes(1);
    expect(tel.desistir).not.toHaveBeenCalled();
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    expect(cartao()!.querySelector("[data-lg-sobra]")!.textContent).toBe(
      `${textos.TEXTO_RECURSO_CRIADO.agente} · ${NOME} ${VENDAS.nome} · ${textos.TEXTO_LINHA.detalheId} ${ACHADO.id}`,
    );
    expect(noCartao().getByRole("button", { name: "Desativar linha" })).toBeEnabled();
  });

  it("o Desistir mostra o recurso no diálogo, mantém a linha ativa e deixa a possível sobra", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ativaCom({ criacaoIncerta: VENDAS })),
      desistir: async () => lida(ativaCom({ sobras: [SOBRA_VENDAS] })),
    });
    montar(tel);
    await vi.waitFor(() => expect(aviso()).not.toBeNull());
    fireEvent.click(
      within(aviso()!).getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }),
    );
    const dialogo = screen.getByRole("alertdialog");
    expect(dialogo).toHaveTextContent(
      textos.TEXTO_LINHA.desistirCriacaoTexto(`um agente do telefone (${NOME} ${VENDAS.nome})`),
    );
    tel.estadoLinha.mockImplementation(async () => lida(ativaCom({ sobras: [SOBRA_VENDAS] })));
    fireEvent.click(
      within(dialogo).getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }),
    );
    await vi.waitFor(() => expect(tel.desistir).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(aviso()).toBeNull());
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    expect(cartao()!.querySelector("[data-lg-sobra]")!.textContent).toBe(
      `${textos.TEXTO_RECURSO_CRIADO.agente} · ${NOME} ${VENDAS.nome}`,
    );
  });

  it("a criação ainda no ar (podeDesistir falso, sem a pendência) não avisa; passado o prazo, o aviso e o Desistir", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () =>
        lida(ativaCom({ criacaoIncerta: { ...VENDAS, podeDesistir: false } })),
    });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    expect(aviso()).toBeNull();
    expect(noCartao().queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    expect(cartao()!.querySelector("#lg-linha-desistir")).toBeNull();
    tel.estadoLinha.mockImplementation(async () => lida(ativaCom({ criacaoIncerta: VENDAS })));
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(aviso()).not.toBeNull());
    expect(
      within(aviso()!).getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }),
    ).toBeEnabled();
  });

  it("com a pendência e o podeDesistir falso, o aviso e o Tentar de novo ficam, sem o Desistir", async () => {
    const cedo = { ...VENDAS, podeDesistir: false };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () =>
        lida(ativaCom({ pendencias: ["criacao_incerta"], criacaoIncerta: cedo })),
    });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(aviso()).not.toBeNull());
    expect(within(aviso()!).getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
    expect(cartao()!.querySelector("#lg-linha-desistir")).toBeNull();
    // na desmontagem também: a criação fica na lista, com o Tentar de novo e sem o Desistir
    tel.estadoLinha.mockImplementation(async () =>
      lida(
        ativaCom({
          situacao: "com_pendencias",
          pendencias: ["agente", "criacao_incerta"],
          criacaoIncerta: cedo,
        }),
      ),
    );
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    expect(cartao()).toHaveTextContent(VENDAS.marca);
    expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
    expect(cartao()!.querySelector("#lg-linha-desistir")).toBeNull();
  });

  it("o campo da marca é só informativo: nem o cartão nem o diálogo dizem onde ela está (AJ3)", async () => {
    const FERRAMENTA = {
      tipo: "ferramenta_equipe",
      nome: "nina_passar_para_equipe",
      marca: "f0e1d2c3b4a5",
      campo: "cabecalho",
      podeDesistir: true,
    };
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ativaCom({ criacaoIncerta: FERRAMENTA })),
    });
    montar(tel);
    await vi.waitFor(() => expect(aviso()).not.toBeNull());
    expect(aviso()!.querySelector("[data-lg-criacao-recurso]")!.textContent).toBe(
      `${textos.TEXTO_RECURSO_CRIADO.ferramenta_equipe} · ${NOME} ${FERRAMENTA.nome} · ${MARCA} ${FERRAMENTA.marca}`,
    );
    fireEvent.click(
      within(aviso()!).getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }),
    );
    const dialogo = screen.getByRole("alertdialog");
    expect(dialogo).toHaveTextContent(
      textos.TEXTO_LINHA.desistirCriacaoTexto(
        `a ferramenta de passar para a equipe (${NOME} ${FERRAMENTA.nome}, ${MARCA} ${FERRAMENTA.marca})`,
      ),
    );
    for (const el of [cartao()!, dialogo])
      expect(el.textContent).not.toMatch(/cabeçalho|cabecalho|fim do nome/i);
  });

  it("a importação incerta vem antes: nem o aviso nem o Desistir da criação", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () =>
        lida(
          ativaCom({
            situacao: "com_pendencias",
            pendencias: ["importacao_incerta", "criacao_incerta"],
            criacaoIncerta: VENDAS,
            podeDesistir: false,
            linha: { ...ATIVA.linha!, ativadaEm: null },
          }),
        ),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.importacaoIncerta);
    expect(aviso()).toBeNull();
    expect(cartao()!.querySelector("#lg-linha-desistir")).toBeNull();
    expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  });
});

describe("a criação incerta junto da limpeza à mão (P3-39)", () => {
  const WEBHOOK = { tipo: "webhook", marca: "nina-7f3a91", podeDesistir: true };
  const MANUAL = "Apague à mão no painel da ElevenLabs: Nina (telefone) 1a2b3c4d.";
  const comAs = (pendencias: string[], extra: Record<string, unknown> = {}) =>
    ({
      ...ATIVA,
      situacao: "com_pendencias",
      pendencias,
      textoManual: MANUAL,
      ...extra,
    }) as unknown as EstadoLinha;

  it("as duas pendências: o Tentar de novo procura de novo, o Desistir é da criação e o Já apaguei da limpeza", async () => {
    const duas = comAs(["criacao_incerta", "eleven_manual"], { criacaoIncerta: WEBHOOK });
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(duas),
      tentarDeNovo: async () => lida(duas),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.criacaoIncerta);
    expect(cartao()).toHaveTextContent(MANUAL);
    const botoes = () =>
      noCartao()
        .getAllByRole("button")
        .map((b) => b.textContent);
    expect(botoes()).toEqual(
      expect.arrayContaining([
        textos.TEXTO_LINHA.desistirCriacao,
        textos.TEXTO_LINHA.jaApaguei,
        textos.TEXTO_LINHA.tentarDeNovo,
      ]),
    );
    fireEvent.click(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.tentarDeNovo }));
    await vi.waitFor(() => expect(tel.tentarDeNovo).toHaveBeenCalledTimes(1));
    expect(tel.jaApaguei).not.toHaveBeenCalled();
    expect(tel.desistir).not.toHaveBeenCalled();
    // a busca segue inconclusiva: as três ações continuam
    await vi.waitFor(() =>
      expect(
        noCartao().getByRole("button", { name: textos.TEXTO_LINHA.tentarDeNovo }),
      ).toBeEnabled(),
    );
    expect(botoes()).toEqual(
      expect.arrayContaining([
        textos.TEXTO_LINHA.desistirCriacao,
        textos.TEXTO_LINHA.jaApaguei,
        textos.TEXTO_LINHA.tentarDeNovo,
      ]),
    );
  });

  it("só a eleven_manual: o Já apaguei, sem o Tentar de novo nem o Desistir, como antes", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(comAs(["agente", "eleven_manual"])),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    expect(cartao()).toHaveTextContent(MANUAL);
    expect(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.jaApaguei })).toBeTruthy();
    expect(noCartao().queryByRole("button", { name: textos.TEXTO_LINHA.tentarDeNovo })).toBeNull();
    expect(cartao()!.querySelector("#lg-linha-desistir")).toBeNull();
  });
});

describe("as possíveis sobras no fim do Desativar (P3-40)", () => {
  it("a resposta pronta com sobras: o aviso manda conferir, e a lista fica no cartão depois da releitura", async () => {
    const SOBRAS = [
      { tipo: "ferramenta_equipe", nome: "nina_passar_para_equipe" },
      { tipo: "agente", nome: "Vendas (telefone)", marca: "nina-c04e12", id: "agent_7k2" },
      { tipo: "webhook" },
    ];
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      desativar: async () => lida({ ...PRONTA, sobras: SOBRAS } as unknown as EstadoLinha),
    });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    // a linha apagada não guarda as sobras: a releitura volta sem elas (e com a voz por escolher,
    // para a leitura nova se ver no cartão)
    const RELIDA = { ...PRONTA, requisitos: { chaveVoz: true, vozEscolhida: false } };
    tel.estadoLinha.mockImplementation(async () => lida(RELIDA));
    desativarComConfirmacao();
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.desativadaComSobras),
    );
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() =>
      expect(
        noCartao()
          .getByRole("list", { name: "O que a linha precisa" })
          .querySelectorAll("[data-estado='falta']"),
      ).toHaveLength(1),
    );
    expect(cartao()).toHaveAttribute("data-situacao", "pronta");
    const itens = Array.from(cartao()!.querySelectorAll("[data-lg-sobra]")).map(
      (e) => e.textContent,
    );
    const N = textos.TEXTO_LINHA.detalheNome;
    expect(itens).toEqual([
      `${textos.TEXTO_RECURSO_CRIADO.ferramenta_equipe} · ${N} nina_passar_para_equipe`,
      `${textos.TEXTO_RECURSO_CRIADO.agente} · ${N} Vendas (telefone) · ${textos.TEXTO_LINHA.detalheMarca} nina-c04e12 · ${textos.TEXTO_LINHA.detalheId} agent_7k2`,
      textos.TEXTO_RECURSO_CRIADO.webhook,
    ]);
  });

  /** O que o Desistir da intenção deixou como possível sobra (a marca está inteira no nome). */
  const GEMEO = {
    tipo: "agente",
    nome: "Nina (telefone) 1a2b3c4d · Vendas a1b2c3d4e5f6",
    marca: "a1b2c3d4e5f6",
    campo: "nome",
  };
  const ITEM_GEMEO = `${textos.TEXTO_RECURSO_CRIADO.agente} · ${textos.TEXTO_LINHA.detalheNome} ${GEMEO.nome}`;
  /** A releitura depois que a linha saiu: sem as sobras, e com a voz por escolher (para se ver). */
  const RELIDA = { ...PRONTA, requisitos: { chaveVoz: true, vozEscolhida: false } };
  const comSobras = (e: EstadoLinha, sobras: unknown[]) =>
    ({ ...e, sobras }) as unknown as EstadoLinha;
  const itens = () =>
    Array.from(cartao()!.querySelectorAll("[data-lg-sobra]")).map((e) => e.textContent);
  /** Relê e espera a leitura sem as sobras chegar ao cartão. */
  async function relerSemSobras(qc: QueryClient) {
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() =>
      expect(
        noCartao()
          .getByRole("list", { name: "O que a linha precisa" })
          .querySelectorAll("[data-estado='falta']"),
      ).toHaveLength(1),
    );
  }

  it("P3-44: o Tentar de novo que termina a desmontagem depois do Desistir da intenção guarda a lista", async () => {
    const DESMONTANDO = {
      ...ATIVA,
      situacao: "com_pendencias",
      pendencias: ["agente", "criacao_incerta"],
      criacaoIncerta: { ...GEMEO, podeDesistir: true },
    } as unknown as EstadoLinha;
    const DESISTIDA = comSobras({ ...ATIVA, situacao: "com_pendencias", pendencias: ["agente"] }, [
      GEMEO,
    ]);
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(DESMONTANDO),
      desistir: async () => lida(DESISTIDA),
      tentarDeNovo: async () => lida(comSobras(PRONTA, [GEMEO])),
    });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    tel.estadoLinha.mockImplementation(async () => lida(DESISTIDA));
    fireEvent.click(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: textos.TEXTO_LINHA.desistirCriacao,
      }),
    );
    await vi.waitFor(() => expect(itens()).toEqual([ITEM_GEMEO]));
    // o Tentar de novo termina a desmontagem: a linha sai, e a lista vem na resposta
    tel.estadoLinha.mockImplementation(async () => lida(RELIDA));
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
    expect(tel.tentarDeNovo).toHaveBeenCalledTimes(1);
    // a leitura seguinte, sem a linha, não traz as sobras: a lista fica no cartão
    await relerSemSobras(qc);
    expect(itens()).toEqual([ITEM_GEMEO]);
    expect(cartao()!.querySelector("[data-lg-sobras]")).toHaveTextContent(
      textos.TEXTO_LINHA.sobrasDica,
    );
  });

  it("P3-44: o Já apaguei e o Desistir da ativação que terminam a desmontagem também guardam a lista", async () => {
    const WEBHOOK = {
      tipo: "webhook",
      nome: "Nina (telefone) 1a2b3c4d pós-chamada 7f3a91c04e12",
      marca: "7f3a91c04e12",
      campo: "nome",
    };
    const ITEM_WEBHOOK = `${textos.TEXTO_RECURSO_CRIADO.webhook} · ${textos.TEXTO_LINHA.detalheNome} ${WEBHOOK.nome}`;
    const MANUAL = comSobras(
      {
        ...ATIVA,
        situacao: "com_pendencias",
        pendencias: ["eleven_manual"],
        textoManual: "Apague à mão no painel da ElevenLabs: Nina (telefone) 1a2b3c4d.",
      },
      [WEBHOOK],
    );
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(MANUAL),
      jaApaguei: async () => lida(comSobras(PRONTA, [WEBHOOK])),
    });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    tel.estadoLinha.mockImplementation(async () => lida(RELIDA));
    fireEvent.click(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.jaApaguei }));
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
    await relerSemSobras(qc);
    expect(itens()).toEqual([ITEM_WEBHOOK]);
    cleanup();
    // o Desistir da ativação (a importação incerta) que termina a desmontagem
    const IMPORTANDO: EstadoLinha = {
      ...ATIVA,
      situacao: "com_pendencias",
      pendencias: ["importacao_incerta"],
      podeDesistir: true,
      linha: { ...ATIVA.linha!, ativadaEm: null },
    };
    const tel2 = servidorTelefoneFalso({
      estadoLinha: async () => lida(IMPORTANDO),
      desistir: async () => lida(comSobras(PRONTA, [GEMEO])),
    });
    const m2 = montar(tel2);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
    tel2.estadoLinha.mockImplementation(async () => lida(RELIDA));
    fireEvent.click(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.desistir }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: textos.TEXTO_LINHA.desistir,
      }),
    );
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
    await relerSemSobras(m2.qc);
    expect(itens()).toEqual([ITEM_GEMEO]);
  });

  it("P3-44: o Desativar de emergência (funções velhas) mostra as sobras, sem nenhum botão", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => VELHAS_ATIVA,
      desativar: async () => lida(comSobras(PRONTA, [GEMEO])),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-funcoes", "velhas"));
    tel.estadoLinha.mockImplementation(async () => FUNCOES_VELHAS);
    desativarComConfirmacao();
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.desativadaComSobras),
    );
    await vi.waitFor(() =>
      expect(noCartao().queryByRole("button", { name: "Desativar linha" })).toBeNull(),
    );
    expect(cartao()).toHaveAttribute("data-funcoes", "velhas");
    expect(cartao()).toHaveTextContent(MENSAGEM_FUNCOES_VELHAS);
    expect(itens()).toEqual([ITEM_GEMEO]);
    expect(noCartao().queryAllByRole("button")).toHaveLength(0);
  });

  it("P3-45: a marca inteira no nome não se repete; a que não está nele, e o id, aparecem", async () => {
    const N = textos.TEXTO_LINHA.detalheNome;
    const M = textos.TEXTO_LINHA.detalheMarca;
    const SOBRAS = [
      { ...GEMEO, id: "agent_7k2" },
      {
        tipo: "ferramenta_equipe",
        nome: "nina_passar_para_equipe",
        marca: "f0e1d2c3b4a5",
        campo: "cabecalho",
      },
      { tipo: "segredo", nome: "Nina (telefone) 1a2b3c4d token", marca: null, campo: null },
    ];
    montar(servidorTelefoneFalso({ estadoLinha: async () => lida(comSobras(PRONTA, SOBRAS)) }));
    await vi.waitFor(() => expect(itens()).toHaveLength(3));
    expect(itens()).toEqual([
      `${ITEM_GEMEO} · ${textos.TEXTO_LINHA.detalheId} agent_7k2`,
      `${textos.TEXTO_RECURSO_CRIADO.ferramenta_equipe} · ${N} nina_passar_para_equipe · ${M} f0e1d2c3b4a5`,
      `${textos.TEXTO_RECURSO_CRIADO.segredo} · ${N} Nina (telefone) 1a2b3c4d token`,
    ]);
  });

  describe("P3-48: as sobras pertencem ao ciclo da linha que saiu", () => {
    /** L2: a linha que outra sessão ativou (outro id e outro número), sem clique nesta tela. */
    const L2: EstadoLinha = {
      ...ATIVA,
      linha: {
        ...ATIVA.linha!,
        id: "linha-exemplo-0002",
        numero: "+55 11 90000-0950",
        numeroDigitos: "5511900000950",
      },
    };
    const S2 = {
      tipo: "webhook",
      nome: "Nina (telefone) linha-ex pós-chamada 0a1b2c3d4e5f",
      marca: "0a1b2c3d4e5f",
      campo: "nome",
    };
    const ITEM_S2 = `${textos.TEXTO_RECURSO_CRIADO.webhook} · ${textos.TEXTO_LINHA.detalheNome} ${S2.nome}`;
    const S3 = {
      tipo: "segredo",
      nome: "Nina (telefone) linha-ex token 5e6f7a8b9c0d",
      marca: "5e6f7a8b9c0d",
      campo: "nome",
    };
    const ITEM_S3 = `${textos.TEXTO_RECURSO_CRIADO.segredo} · ${textos.TEXTO_LINHA.detalheNome} ${S3.nome}`;
    const lista = () => cartao()!.querySelector("[data-lg-sobras]");

    /** L1 termina pelo Tentar de novo com S1, e a releitura sem linha a conserva. */
    async function fimDeL1(tel: ServidorTelefoneFalso, qc: QueryClient) {
      await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
      tel.estadoLinha.mockImplementation(async () => lida(RELIDA));
      fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
      await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
      await relerSemSobras(qc);
      expect(itens()).toEqual([ITEM_GEMEO]);
    }

    async function ler(
      qc: QueryClient,
      e: ResultadoLinha | typeof FUNCOES_VELHAS,
      tel: ServidorTelefoneFalso,
    ) {
      tel.estadoLinha.mockImplementation(async () => e);
      await act(async () => {
        await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
      });
    }

    const L1 = {
      ...ATIVA,
      situacao: "com_pendencias",
      pendencias: ["agente"],
    } as unknown as EstadoLinha;

    it("a L2 lida sem clique tira S1; as funções velhas não; o Desativar de L2 sem sobras não a traz de volta", async () => {
      const tel = servidorTelefoneFalso({
        estadoLinha: async () => lida(L1),
        tentarDeNovo: async () => lida(comSobras(PRONTA, [GEMEO])),
        desativar: async () => lida(PRONTA),
      });
      const { qc } = montar(tel);
      await fimDeL1(tel, qc);
      // as funções velhas não são prova de outra linha: S1 fica
      await ler(qc, FUNCOES_VELHAS, tel);
      await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-funcoes", "velhas"));
      expect(itens()).toEqual([ITEM_GEMEO]);
      // outra sessão ativou L2: a leitura a traz, e S1 não aparece no cartão dela
      await ler(qc, lida(L2), tel);
      await vi.waitFor(() => expect(cartao()).toHaveTextContent(L2.linha!.numero));
      expect(cartao()).toHaveAttribute("data-situacao", "ativa");
      expect(lista()).toBeNull();
      // o Desativar de L2 sem sobras: a lista fica vazia, também depois da releitura sem linha
      tel.estadoLinha.mockImplementation(async () => lida(RELIDA));
      desativarComConfirmacao();
      await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
      expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.desativada);
      await relerSemSobras(qc);
      expect(lista()).toBeNull();
    });

    it("a leitura atrasada da própria L1 (o mesmo id) não é prova de outra linha: S1 fica", async () => {
      const tel = servidorTelefoneFalso({
        estadoLinha: async () => lida(L1),
        tentarDeNovo: async () => lida(comSobras(PRONTA, [GEMEO])),
      });
      const { qc } = montar(tel);
      await fimDeL1(tel, qc);
      await ler(qc, lida(L1), tel);
      await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"));
      await ler(qc, lida(RELIDA), tel);
      await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
      expect(itens()).toEqual([ITEM_GEMEO]);
    });

    it("o fim que a tela não viu começar (as funções velhas, sem o id): a resposta sem sobras esvazia a lista", async () => {
      const tel = servidorTelefoneFalso({
        estadoLinha: async () => lida(L1),
        tentarDeNovo: async () => lida(comSobras(PRONTA, [GEMEO])),
        desativar: async () => lida(PRONTA),
      });
      const { qc } = montar(tel);
      await fimDeL1(tel, qc);
      // as funções velhas com uma linha gravada: sem o id, não é prova, e S1 fica
      await ler(qc, VELHAS_ATIVA, tel);
      await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-funcoes", "velhas"));
      expect(itens()).toEqual([ITEM_GEMEO]);
      // o Desativar de emergência dela termina sem sobras: a lista é a desse fim (vazia)
      tel.estadoLinha.mockImplementation(async () => FUNCOES_VELHAS);
      desativarComConfirmacao();
      await vi.waitFor(() =>
        expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.desativada),
      );
      await vi.waitFor(() =>
        expect(noCartao().queryByRole("button", { name: "Desativar linha" })).toBeNull(),
      );
      expect(lista()).toBeNull();
    });

    it("a L2 com as sobras dela mostra só S2; o fim de L2 com sobras deixa só as desse fim", async () => {
      const tel = servidorTelefoneFalso({
        estadoLinha: async () => lida(L1),
        tentarDeNovo: async () => lida(comSobras(PRONTA, [GEMEO])),
        desativar: async () => lida(comSobras(PRONTA, [S3])),
      });
      const { qc } = montar(tel);
      await fimDeL1(tel, qc);
      await ler(qc, lida(comSobras(L2, [S2])), tel);
      await vi.waitFor(() => expect(cartao()).toHaveTextContent(L2.linha!.numero));
      expect(itens()).toEqual([ITEM_S2]);
      // o fim de L2 traz S3: só S3 fica, nem S1 nem S2
      tel.estadoLinha.mockImplementation(async () => lida(RELIDA));
      desativarComConfirmacao();
      await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
      expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.desativadaComSobras);
      await relerSemSobras(qc);
      expect(itens()).toEqual([ITEM_S3]);
    });
  });

  it("sem sobras, o aviso de sempre e nenhuma lista", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      desativar: async () => lida(PRONTA),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    tel.estadoLinha.mockImplementation(async () => lida(PRONTA));
    desativarComConfirmacao();
    await vi.waitFor(() => expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.desativada));
    expect(avisoNaTela()).not.toHaveTextContent(textos.TEXTO_LINHA.desativadaComSobras);
    expect(cartao()!.querySelector("[data-lg-sobras]")).toBeNull();
  });
});

describe("o Conferir honesto e as releituras incertas (P2-11 e P2-12)", () => {
  it("o Conferir sem o estado relê o cartão; o não verificado é neutro; atenção em quem atende traz o Tentar de novo", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      conferir: async () => ({
        ok: true,
        itens: [
          { id: "funcoes", estado: "ok", texto: "As funções do servidor estão em dia." },
          { id: "numero", estado: "nao_verificado", texto: "Não deu para ler o número agora." },
          {
            id: "atende",
            estado: "atencao",
            texto: "Ainda aplicando quem atende no número. Use Tentar de novo.",
          },
        ],
      }),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    const antes = tel.estadoLinha.mock.calls.length;
    expect(noCartao().queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    fireEvent.click(noCartao().getByRole("button", { name: "Conferir linha" }));
    const item = await vi.waitFor(() => {
      const i = cartao()!.querySelector<HTMLElement>("[data-diagnostico='nao_verificado']");
      expect(i).not.toBeNull();
      return i!;
    });
    expect(item).toHaveTextContent("Não deu para ler o número agora.");
    expect(item).toHaveAttribute("data-estado", "depois");
    // sem o estado na resposta, o cartão relê a linha
    await vi.waitFor(() => expect(tel.estadoLinha.mock.calls.length).toBeGreaterThan(antes));
    // o texto manda usar o Tentar de novo: ele aparece
    expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  });

  it("o Desativar com resultado incerto avisa sem erro, e o cartão relê", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      desativar: async () => msgLinha.resultadoIncerto(),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    tel.estadoLinha.mockImplementation(async () => lida(PRONTA));
    desativarComConfirmacao();
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
    expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.resultadoIncerto);
    expect(noCartao().queryByRole("alert")).toBeNull();
    expect(document.body.textContent).not.toContain(msgLinha.resultadoIncerto().mensagem);
  });

  it("o Ativar com resultado incerto fecha a gaveta sem os segredos, e o cartão relê", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(PRONTA),
      ativar: async () => msgLinha.resultadoIncerto(),
    });
    montar(tel);
    const g = await abrirGaveta();
    await preencherTwilio(g);
    tel.estadoLinha.mockImplementation(async () => lida(ATIVA));
    fireEvent.click(g.getByRole("button", { name: "Ativar linha" }));
    await vi.waitFor(() => expect(gavetaAberta()).toBeNull());
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.resultadoIncerto);
    expect(document.body.textContent).not.toContain(TOKEN_FICTICIO);
  });

  it("os Ajustes com resultado incerto: o aviso, o rascunho fica até a releitura mostrar o gravado", async () => {
    const tel = servidorTelefoneFalso({
      estadoLinha: async () => lida(ATIVA),
      oposicoes: async () => ({ ok: true, oposicoes: [] }),
      salvarAjustes: async () => msgLinha.resultadoIncerto(),
    });
    const { qc } = montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    const bloco = await abrirAjustesDaLinha();
    fireEvent.change(within(bloco).getByLabelText("Nome da empresa"), {
      target: { value: "Empresa Nova" },
    });
    fireEvent.click(within(bloco).getByRole("button", { name: textos.TEXTO_AJUSTES_LINHA.salvar }));
    await vi.waitFor(() =>
      expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.resultadoIncerto),
    );
    expect(bloco).not.toHaveTextContent(msgLinha.resultadoIncerto().mensagem);
    expect(within(bloco).getByLabelText("Nome da empresa")).toHaveValue("Empresa Nova");
    // a releitura mostra que gravou: o campo deixa de ser mudança
    tel.estadoLinha.mockImplementation(async () =>
      lida({ ...ATIVA, linha: { ...ATIVA.linha!, nomeEmpresa: "Empresa Nova" } }),
    );
    await act(async () => {
      await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    });
    await vi.waitFor(() =>
      expect(
        within(bloco).queryByRole("button", { name: textos.TEXTO_AJUSTES_LINHA.salvar }),
      ).toBeNull(),
    );
  });
});

describe("o Apagar do agente com a troca pendente (P2-6)", () => {
  it("a frase do servidor vale mais que a do agente que atende", () => {
    expect(textoFalhaAgente(resultadoDoServidor(msgAgentes.trocaPendente()) as never)).toBe(
      msgAgentes.trocaPendente().mensagem,
    );
    expect(textoFalhaAgente(resultadoDoServidor(msgAgentes.emLigacao()) as never)).toBe(
      msgAgentes.emLigacao().mensagem,
    );
    // sem a frase (a demo), a de sempre
    expect(textoFalhaAgente({ ok: false, erro: "agente_que_atende" })).toBe(
      "Este agente atende as ligações. Escolha outro para atender antes de apagar.",
    );
  });
});

describe("o Histórico preso à decisão do adaptador (P3-14)", () => {
  it("a tela e o servidor seguem a mesma decisão; sem o adaptador, o select é o de hoje, e com ele, o com o canal", async () => {
    // a constante compartilhada é a que o servidor declara em temAdaptadorTelefone: se uma mudar
    // sem a outra, este teste falha (o adaptador ligado está no tf5)
    expect(temAdaptadorTelefone()).toBe(TEM_ADAPTADOR_TELEFONE);
    expect(HISTORICO_LE_CANAL).toBe(temAdaptadorTelefone());
    const { f } = montar(servidorTelefoneFalso({ estadoLinha: async () => lida(PRONTA) }));
    await esperarCartao();
    await vi.waitFor(() =>
      expect(f.consultas.some((c) => c.tabela === "ligacoes" && c.op === "select")).toBe(true),
    );
    const select = f.consultas.find((c) => c.tabela === "ligacoes" && c.op === "select")!;
    // o valor da constante é o do commit: os dois lados seguem a mesma
    if (HISTORICO_LE_CANAL) expect(String(select.valor)).toContain("canal, numero_externo");
    else expect(String(select.valor)).not.toMatch(/\bcanal\b|numero_externo/);
  });
});

/* ---------- v2.3: a desativação parada sai pelo cartão (o teste real de 09/12/2026) ---------- */

describe("v2.3: a desativação parada, com a lógica do servidor sobre os dublês", () => {
  /**
   * A linha ativa no mundo (o banco e a ElevenLabs falsos) e o Desativar cuja resposta se perdeu logo
   * depois da RPC: a linha fica `desativando`, sem ninguém com a vez. O servidor da tela chama a
   * lógica real, com o id que o cartão manda.
   */
  async function paradaNoMundo() {
    const c = cenario();
    const r = await ativarLinhaLogica(
      CTX,
      {
        numero: "+55 48 3333-4444",
        nomeEmpresa: "Loja Exemplo",
        provedor: "twilio",
        twilio: { accountSid: `AC${"0".repeat(32)}`, authToken: "f".repeat(32) },
      },
      c.portas,
    );
    expect(r.ok).toBe(true);
    const linhaId = c.mundo.linha!.id;
    c.mundo.ganchos["desativarLinha"] = () => {
      c.mundo.falhas.add("lerLinhaPorId");
    };
    expect(await desativarLinhaLogica(CTX, c.portas, linhaId)).toMatchObject({
      erro: "resultado_incerto",
    });
    c.mundo.falhas.delete("lerLinhaPorId");
    expect(c.mundo.linha!.situacao).toBe("desativando");
    const tel = servidorTelefoneFalso({
      estadoLinha: () => estadoLinhaLogica(CTX, c.portas),
      desativar: (id) => desativarLinhaLogica(CTX, c.portas, id),
      tentarDeNovo: (id, ativa) => tentarDeNovoLinhaLogica(CTX, c.portas, id, ativa),
    });
    return { ...c, linhaId, tel };
  }

  it("parte de desativando sem botão; a releitura de 5 s traz com_pendencias; o Tentar de novo limpa", async () => {
    const { mundo, eleven, linhaId, tel } = await paradaNoMundo();
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "desativando"));
    expect(noCartao().queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    expect(noCartao().queryByRole("button", { name: "Desativar linha" })).toBeNull();
    // passam os 2 min sem ninguém com a vez: a releitura sozinha (a cada 5 s) mostra a saída
    mundo.agoraMs += 2 * 60_000 + 1_000;
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias"), {
      timeout: 8_000,
      interval: 100,
    });
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.desativacaoIncompleta);
    expect(cartao()).not.toHaveTextContent(textos.TEXTO_LINHA.ativacaoIncompleta);
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "pronta"));
    // o cartão de pendências não manda a intenção da linha ativa (5ª revisão do Sol no código)
    expect(tel.tentarDeNovo).toHaveBeenCalledWith(linhaId, false);
    expect(mundo.linha).toBeNull();
    expect(eleven.contagem()).toMatchObject({ agentes: 0, numeros: 0, webhooks: 0 });
  }, 15_000);

  it("com as funções velhas: o cartão recarregado depois dos 2 min tem o Desativar de emergência, e o clique limpa", async () => {
    const { mundo, linhaId, tel } = await paradaNoMundo();
    mundo.edgePronta = false;
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-funcoes", "velhas"));
    expect(cartao()).toHaveAttribute("data-situacao", "desativando");
    expect(noCartao().queryByRole("button", { name: "Desativar linha" })).toBeNull();
    // recarregar depois dos 2 min (nesse modo a tela não relê sozinha)
    mundo.agoraMs += 2 * 60_000 + 1_000;
    cleanup();
    montar(tel);
    await vi.waitFor(() =>
      expect(noCartao().getByRole("button", { name: "Desativar linha" })).toBeEnabled(),
    );
    desativarComConfirmacao();
    await vi.waitFor(() => expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.desativada));
    expect(tel.desativar).toHaveBeenCalledWith(linhaId);
    expect(mundo.linha).toBeNull();
  });

  it("o Desativar com a confirmação aberta antes da troca da linha: linha_mudou, nada feito na outra", async () => {
    const { mundo, eleven, portas } = cenario();
    const formulario = (numero: string) => ({
      numero,
      nomeEmpresa: "Loja Exemplo",
      provedor: "twilio" as const,
      twilio: { accountSid: `AC${"0".repeat(32)}`, authToken: "f".repeat(32) },
    });
    expect((await ativarLinhaLogica(CTX, formulario("+55 48 3333-4444"), portas)).ok).toBe(true);
    const a = mundo.linha!.id;
    const tel = servidorTelefoneFalso({
      estadoLinha: () => estadoLinhaLogica(CTX, portas),
      desativar: (id) => desativarLinhaLogica(CTX, portas, id),
    });
    montar(tel);
    await vi.waitFor(() => expect(cartao()).toHaveAttribute("data-situacao", "ativa"));
    fireEvent.click(noCartao().getByRole("button", { name: "Desativar linha" }));
    const dialogo = within(screen.getByRole("alertdialog"));
    // outra sessão desativa a A e ativa a B enquanto a confirmação está aberta aqui
    expect((await desativarLinhaLogica(CTX, portas, a)).ok).toBe(true);
    expect((await ativarLinhaLogica(CTX, formulario("+55 48 3333-5555"), portas)).ok).toBe(true);
    const b = mundo.linha!.id;
    expect(b).not.toBe(a);
    const antes = eleven.pedidos.length;
    fireEvent.click(dialogo.getByRole("button", { name: "Desativar linha" }));
    await vi.waitFor(() => expect(tel.desativar).toHaveBeenCalledTimes(1));
    expect(tel.desativar).toHaveBeenCalledWith(a);
    await vi.waitFor(() =>
      expect(noCartao().getByRole("alert")).toHaveTextContent(
        "A linha mudou desde que você abriu o cartão. Nada foi feito.",
      ),
    );
    // nada saiu nem mudou na B, e o cartão relido mostra a linha de agora
    expect(mundo.linha).toMatchObject({ id: b, situacao: "ativa" });
    expect(eleven.pedidos.slice(antes).filter((p) => p.metodo !== "GET")).toHaveLength(0);
    await vi.waitFor(() => expect(cartao()).toHaveTextContent("3333-5555"));
  });
});
