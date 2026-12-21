import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TelaConfiguracao } from "@/features/plataforma/configuracao";
import { TEXTO_LINHA_LIGACOES } from "@/features/plataforma/configuracao/LinhaLigacoes";
import { TelaDashboard } from "@/features/plataforma/dashboard/TelaDashboard";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { criarEstadoInicial, type ChaveIA, type EstadoBase } from "@/features/plataforma/exemplo";
import { membroDoPapel } from "@/features/plataforma/exemplo/regras";
import { comTelefoneExemplo } from "@/features/plataforma/exemplo/telefone";
import { TelaLigacoes } from "@/features/plataforma/ligacoes";
import { chaveDoCaminho, donoDoCaminho } from "@/features/plataforma/ligacoes/assistente/guardado";
import { T, TEL, TESTE } from "@/features/plataforma/ligacoes/assistente/textos";
import { TEXTO_GAVETA_LINHA } from "@/features/plataforma/ligacoes/textos-telefone";
import { ProvedorPapel, type Papel } from "@/features/plataforma/papel";

import { imitarScrollDosElementos } from "./rolagem";

// O assistente "Configurar ligações" no modo exemplo (a variação D, escolhida em 07/12/2026): ele é o
// do app, sem nenhum parâmetro na rota, nos três lugares (a área Ligações, o convite do Dashboard e a
// linha da Configuração); o topo da área sem os cartões antigos enquanto nada está ligado, e com eles
// quando um tipo está ligado; o passo do telefone ("Já tenho conta" abre o formulário de sempre com a
// Zadarma escolhida; "Ainda não tenho conta" mostra os quatro passos com os vídeos); e o teste, com o
// que só o modo exemplo mostra. O que muda fora do modo exemplo (a conferência de verdade e o teste
// sem os dois de mentira) está no la2-assistente-banco.test.tsx.

// A conta do Dashboard (useConta) lê o nome no Supabase: aqui, simulado.
const { getUser } = vi.hoisted(() => ({
  getUser: vi.fn(() =>
    Promise.resolve({
      data: { user: { id: "u-1", email: "davi@exemplo.test", user_metadata: { nome: "Davi" } } },
    }),
  ),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getUser } } }));

// O Dashboard com a tela de mentira (a de verdade tem o dv-versao-final): aqui só importa o convite.
vi.mock("@/features/plataforma/dashboard/versoes/final/TelaDashboardFinal", async () => ({
  TelaDashboardFinal: (await import("./d0-tela-falsa")).TelaFalsa,
}));

vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return { ...real, movimentoReduzido: () => true, rolarAteEMedir: () => Promise.resolve(null) };
});

const AGORA = new Date("2026-12-07T15:00:00-03:00");

async function andar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function carregar() {
  for (let i = 0; i < 8; i++) await andar(5);
}

// a tela cheia rola a caixa dela; o caminho fica no navegador: cada teste começa do zero
let desfazer = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AGORA);
  desfazer = imitarScrollDosElementos();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  desfazer();
  localStorage.clear();
  sessionStorage.clear();
});

const CHAVE_VOZ = {
  id: "k-voz",
  finalidade: "voz",
  provedor: "elevenlabs",
  modelo: "",
  status: "ativa",
  ultimos4: "EL11",
  ultimo_erro: null,
  validada_em: AGORA.toISOString(),
  atualizada_em: AGORA.toISOString(),
  atualizada_por: null,
} as ChaveIA;

/** O exemplo com a conexão da Meta, a chave e a voz; `whatsLigado` liga as ligações pelo WhatsApp. */
function pronto(whatsLigado = false): EstadoBase {
  const base = criarEstadoInicial(AGORA);
  return {
    ...base,
    conexao: { ...base.conexao!, gateway: "meta", oficial: true },
    chaves: [...base.chaves.filter((k) => k.finalidade !== "voz"), CHAVE_VOZ],
    configuracao: { ...base.configuracao, voz_id: "exemplo-voz-a", voz_nome: "Voz de exemplo A" },
    ligacoes: whatsLigado ? { ativadaEm: AGORA.toISOString() } : null,
  };
}

/** Com a linha da Zadarma do exemplo ligada (a que a pessoa ainda aponta para a Nina). */
function comLinha(whatsLigado = false): EstadoBase {
  return comTelefoneExemplo(pronto(whatsLigado), AGORA);
}

/** O admin da demonstração (o "Você"): o membro que o modo exemplo usa como conta. */
const ADMIN_EXEMPLO = membroDoPapel(criarEstadoInicial(AGORA).membros, "admin").id;
/** O dono do caminho na demonstração: o modo exemplo e o admin do exemplo. */
const DONO_EXEMPLO = donoDoCaminho("exemplo", ADMIN_EXEMPLO);

/** O caminho guardado no navegador, como o assistente grava (useAssistente.ts). */
function guardar(parcial: Record<string, unknown>, dono = DONO_EXEMPLO) {
  localStorage.setItem(
    chaveDoCaminho(dono),
    JSON.stringify({
      aberto: true,
      passo: "telefone",
      marcados: { whatsapp: false, telefone: true },
      comVoz: false,
      testado: false,
      comecou: true,
      etapaTelefone: "onde",
      trilhaTelefone: [],
      ondeAtende: null,
      desvio: { operadora: null, mesmoDdd: null, quando: "sempre", conferidoAs: null },
      apontadoAs: null,
      linha: null,
      ...parcial,
    }),
  );
}

/** As três áreas numa rota de verdade, sem parâmetro nenhum (o assistente é o do app). */
function montar({
  estado = pronto(),
  papel = "admin",
  url = "/app/ligacoes",
}: { estado?: EstadoBase; papel?: Papel; url?: string } = {}) {
  const raiz = createRootRoute({
    component: () => (
      <ProvedorPapel inicial={papel}>
        <ProvedorDados exemplo={estado} progredirEnvios={false} relogio={() => new Date(AGORA)}>
          <Outlet />
        </ProvedorDados>
      </ProvedorPapel>
    ),
  });
  const ligacoes = createRoute({
    getParentRoute: () => raiz,
    path: "/app/ligacoes",
    component: TelaLigacoes,
  });
  const configuracao = createRoute({
    getParentRoute: () => raiz,
    path: "/app/configuracao",
    component: TelaConfiguracao,
  });
  const dashboard = createRoute({
    getParentRoute: () => raiz,
    path: "/app/dashboard",
    component: () => <TelaDashboard relogio={() => new Date(AGORA)} />,
  });
  const router = createRouter({
    routeTree: raiz.addChildren([ligacoes, configuracao, dashboard]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

const tela = () => document.querySelector<HTMLElement>("[data-la='tela']");
const naTela = () => within(tela()!);
const etapa = () => tela()!.querySelector("[data-la-d-etapa]")?.getAttribute("data-la-d-etapa");
const opcao = (tipo: string) =>
  tela()!.querySelector<HTMLInputElement>(`[data-la-opcao='${tipo}']`)!;
const gavetaLinha = () => screen.getByRole("dialog", { name: TEXTO_GAVETA_LINHA.rotulo });
const zadarmaEscolhida = (g: HTMLElement) =>
  g.querySelector<HTMLInputElement>("input[name$='-operadora'][value='zadarma']");

/* ---------- sem parâmetro, nos três lugares ---------- */

describe("o assistente é o do app, sem parâmetro", () => {
  it("na área Ligações, o convite fica no lugar dos dois cartões e abre o caminho", async () => {
    const router = montar();
    await carregar();
    expect(router.state.location.searchStr).toBe("");
    // nada ligado: nem o cartão das ligações pelo WhatsApp nem o da linha de telefone
    expect(document.getElementById("lg-cartao")).toBeNull();
    expect(document.getElementById("lg-linha")).toBeNull();
    expect(document.querySelector("[data-lg-topos]")).toBeNull();
    const convite = document.querySelector<HTMLElement>("[data-la-convite]")!;
    expect(within(convite).getByRole("heading", { level: 2 })).toHaveTextContent(T.convite.titulo);
    fireEvent.click(within(convite).getByRole("button", { name: T.convite.botao }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    // os dois tipos, livres, vêm marcados
    expect(opcao("whatsapp")).toBeChecked();
    expect(opcao("telefone")).toBeChecked();
  });

  it("no Dashboard, o admin vê o convite, e ele abre o caminho na área Ligações", async () => {
    const router = montar({ url: "/app/dashboard" });
    await carregar();
    const faixa = document.querySelector<HTMLElement>("[data-la-dashboard]")!;
    expect(faixa).toHaveTextContent(T.convite.curto);
    fireEvent.click(within(faixa).getByRole("button", { name: T.convite.botao }));
    await carregar();
    expect(router.state.location.pathname).toBe("/app/ligacoes");
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
  });

  it("no Dashboard, o atendente não vê o convite, e o admin com algo ligado também não", async () => {
    montar({ url: "/app/dashboard", papel: "atendente" });
    await carregar();
    expect(document.querySelector("[data-la-dashboard]")).toBeNull();
    cleanup();
    montar({ url: "/app/dashboard", estado: pronto(true) });
    await carregar();
    expect(document.querySelector("[data-la-dashboard]")).toBeNull();
  });

  it("na Configuração, nada ligado: a linha é o atalho do assistente e abre o caminho na área", async () => {
    const router = montar({ url: "/app/configuracao" });
    await carregar();
    const linha = document.getElementById("cfg-linha-ligacoes")!;
    expect(linha).toHaveAttribute("data-la-configuracao");
    expect(linha).toHaveTextContent(T.convite.texto);
    fireEvent.click(within(linha).getByRole("link", { name: T.convite.botao }));
    await carregar();
    expect(router.state.location.pathname).toBe("/app/ligacoes");
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
  });

  it("na Configuração, tudo ligado: 'Abrir Ligações'; com o caminho pela metade, continuar de onde parou", async () => {
    montar({ url: "/app/configuracao", estado: comLinha(true) });
    await carregar();
    let linha = document.getElementById("cfg-linha-ligacoes")!;
    expect(linha).not.toHaveAttribute("data-la-configuracao");
    expect(linha).toHaveTextContent(TEXTO_LINHA_LIGACOES);
    expect(within(linha).getByRole("link", { name: "Abrir Ligações" })).toHaveAttribute(
      "href",
      "/app/ligacoes",
    );
    cleanup();
    guardar({ aberto: false });
    montar({ url: "/app/configuracao", estado: comLinha(true) });
    await carregar();
    linha = document.getElementById("cfg-linha-ligacoes")!;
    expect(linha).toHaveAttribute("data-la-retomar");
    expect(within(linha).getByRole("link", { name: T.convite.continuar })).toBeInTheDocument();
  });
});

/* ---------- os cartões de sempre ---------- */

describe("os cartões de sempre", () => {
  it("com os dois tipos ligados, o topo é o de sempre: o resumo das ativas e o cartão da linha", async () => {
    montar({ estado: comLinha(true) });
    await carregar();
    const topos = document.querySelector<HTMLElement>("[data-lg-topos]")!;
    expect(topos.querySelector("[data-lg-topo='ativas']")).not.toBeNull();
    // a linha: quem atende e o desativar continuam no cartão dela
    const linha = document.getElementById("lg-linha")!;
    expect(topos.contains(linha)).toBe(true);
    expect(linha).toHaveTextContent("Atende: Nina");
    expect(within(linha).getByRole("button", { name: "Desativar linha" })).toBeInTheDocument();
    // a linha da Zadarma ainda não conferida tem a faixa do que falta, e nada de convite
    const faixa = document.querySelector<HTMLElement>("[data-la-falta-telefone]")!;
    expect(faixa).toHaveTextContent(TEL.falta.apontar);
    expect(document.querySelectorAll("[data-la-convite]")).toHaveLength(1);
    // o desativar das ligações pelo WhatsApp fica nos Ajustes, no cartão de sempre
    fireEvent.click(screen.getByRole("tab", { name: "Ajustes" }));
    await carregar();
    expect(
      within(document.getElementById("lg-cartao")!).getByRole("button", {
        name: "Desativar ligações",
      }),
    ).toBeInTheDocument();
  });

  it("com um tipo ligado, o cartão dele fica, e o do outro vira 'Acrescentar', que abre o caminho", async () => {
    montar({ estado: pronto(true) });
    await carregar();
    expect(document.querySelector("[data-lg-topo='ativas']")).not.toBeNull();
    expect(document.getElementById("lg-linha")).toBeNull();
    const acrescentar = document.querySelector<HTMLElement>("[data-la-acrescentar='telefone']")!;
    expect(acrescentar).toHaveTextContent(T.acrescentar.texto.telefone);
    fireEvent.click(within(acrescentar).getByRole("button", { name: T.acrescentar.botao }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(opcao("telefone")).toBeChecked();
  });

  it("só a linha ligada: o cartão dela fica, e o das ligações pelo WhatsApp vira 'Acrescentar'", async () => {
    montar({ estado: comLinha() });
    await carregar();
    expect(document.getElementById("lg-cartao")).toBeNull();
    expect(document.getElementById("lg-linha")).not.toBeNull();
    expect(document.querySelector("[data-la-acrescentar='whatsapp']")).not.toBeNull();
  });
});

/* ---------- o passo do telefone ---------- */

/** Do convite até a primeira tela do telefone, só com o telefone marcado. */
async function irAoTelefone() {
  montar();
  await carregar();
  fireEvent.click(screen.getByRole("button", { name: T.convite.botao }));
  await carregar();
  fireEvent.click(opcao("whatsapp"));
  fireEvent.click(naTela().getByRole("button", { name: "Continuar" }));
  await carregar();
  expect(tela()).toHaveAttribute("data-la-passo", "entender");
  fireEvent.click(naTela().getByRole("button", { name: "Começar" }));
  await carregar();
  expect(tela()).toHaveAttribute("data-la-passo", "telefone");
  expect(etapa()).toBe("onde");
}

describe("o passo do telefone", () => {
  it("'Já tenho conta' abre o formulário 'Ativar a linha' com a Zadarma escolhida, sem chave de API", async () => {
    await irAoTelefone();
    fireEvent.click(document.getElementById("la-d-novo")!);
    await carregar();
    expect(etapa()).toBe("conta");
    // as duas escolhas: ter ou não ter a conta (o caminho pela chave de API saiu)
    expect(tela()).not.toHaveTextContent(/API/);
    const tenho = document.getElementById("lg-linha-ativar")!;
    expect(tenho).toHaveTextContent(TEL.conta.tenho);
    fireEvent.click(tenho);
    await carregar();
    expect(zadarmaEscolhida(gavetaLinha())).toBeChecked();
    // trocou para a Twilio e fechou: de novo pelo "Já tenho conta", volta com a Zadarma
    fireEvent.click(gavetaLinha().querySelector<HTMLInputElement>("input[value='twilio']")!);
    expect(zadarmaEscolhida(gavetaLinha())).toBeNull();
    fireEvent.click(within(gavetaLinha()).getByRole("button", { name: "Fechar" }));
    await carregar();
    expect(screen.queryByRole("dialog", { name: TEXTO_GAVETA_LINHA.rotulo })).toBeNull();
    fireEvent.click(document.getElementById("lg-linha-ativar")!);
    await carregar();
    expect(zadarmaEscolhida(gavetaLinha())).toBeChecked();
  });

  it("'Ainda não tenho conta': quatro passos na Zadarma, cada um com o vídeo", async () => {
    await irAoTelefone();
    fireEvent.click(document.getElementById("la-d-novo")!);
    await carregar();
    fireEvent.click(document.getElementById("la-d-nao-tenho")!);
    await carregar();
    expect(etapa()).toBe("comprar");
    expect(tela()).toHaveTextContent(TEL.comprar.texto);
    expect(TEL.comprar.texto).toMatch(/^Quatro passos/);
    expect(tela()!.querySelectorAll("[data-la-d-etapa] ol > li")).toHaveLength(4);
    expect(TEL.comprar.itens.map((i) => i.clipe)).toEqual([
      "zadarma-conta",
      "zadarma-recarga",
      "zadarma-numero",
      "zadarma-documentos",
    ]);
    // os quatro com o vídeo pronto (nenhuma capa de "vídeo em gravação")
    const videos = naTela().getAllByRole("button", { name: /^Ver o vídeo: / });
    expect(videos.map((b) => b.getAttribute("aria-label"))).toEqual(
      TEL.comprar.itens.map((i) => `Ver o vídeo: ${i.video}`),
    );
    expect(tela()!.querySelector("[role='img'][aria-label$='vídeo em gravação']")).toBeNull();
    // o dos documentos abre na janela do clipe
    fireEvent.click(videos[3]!);
    await carregar();
    const janela = screen.getByRole("dialog", { name: "Como mandar os documentos do número" });
    expect(janela.querySelector("video")?.getAttribute("src")).toContain("zadarma-documentos");
    fireEvent.click(within(janela).getByRole("button", { name: "Fechar o vídeo" }));
    await carregar();
    // quem já comprou o número segue para o formulário, com a Zadarma
    fireEvent.click(naTela().getByRole("button", { name: TEL.comprar.jaTenho }));
    await carregar();
    expect(zadarmaEscolhida(gavetaLinha())).toBeChecked();
  });

  it("no modo exemplo, a conferência do número na Zadarma é simulada", async () => {
    guardar({ ondeAtende: "novo" });
    montar({ estado: comLinha() });
    await carregar();
    const conferir = () =>
      document.querySelector<HTMLElement>("[aria-labelledby='la-d-conferir']")!;
    expect(conferir()).toHaveTextContent(TEL.apontar.textoExemplo);
    fireEvent.click(
      within(conferir()).getByRole("button", { name: TEL.desvio.conferir.botaoExemplo }),
    );
    await carregar();
    expect(conferir()).toHaveTextContent(TEL.desvio.conferir.esperandoExemplo);
    await andar(4200);
    expect(conferir()).toHaveTextContent(TEL.desvio.conferir.chegou("15:00"));
  });

  it("no modo exemplo, o desvio também pede a confirmação: o Sim marca, o Não para", async () => {
    guardar({
      ondeAtende: "meu",
      desvio: { operadora: "tim", mesmoDdd: null, quando: "sempre", conferidoAs: null },
    });
    montar({ estado: comLinha() });
    await carregar();
    const conferir = () =>
      document.querySelector<HTMLElement>("[aria-labelledby='la-d-conferir']")!;
    const tocar = async () => {
      fireEvent.click(
        within(conferir()).getByRole("button", { name: TEL.desvio.conferir.botaoExemplo }),
      );
      await carregar();
      await andar(4200);
    };
    await tocar();
    expect(conferir()).toHaveTextContent(TEL.desvio.conferir.pergunta("4321", "15:00"));
    fireEvent.click(within(conferir()).getByRole("button", { name: TEL.desvio.conferir.nao }));
    await carregar();
    expect(conferir()).not.toHaveTextContent("Chegou!");
    expect(conferir()).not.toHaveTextContent(TEL.desvio.conferir.esperandoExemplo);
    await tocar();
    fireEvent.click(within(conferir()).getByRole("button", { name: TEL.desvio.conferir.sim }));
    await carregar();
    expect(conferir()).toHaveTextContent(TEL.desvio.conferir.chegou("15:00"));
  });

  it("o caminho guardado no banco (ou de antes do dono) não abre na demonstração", async () => {
    guardar({ ondeAtende: "novo" }, donoDoCaminho("banco", ADMIN_EXEMPLO));
    localStorage.setItem(
      "nina:ligacoes:assistente:d",
      JSON.stringify({ aberto: true, passo: "telefone", comecou: true }),
    );
    montar({ estado: comLinha() });
    await carregar();
    expect(tela()).toBeNull();
  });
});

/* ---------- o teste ---------- */

describe("o teste, no modo exemplo", () => {
  it("mostra os dois testes de mentira: falar com a Nina aqui e 'A Nina me liga'", async () => {
    guardar({ passo: "testar", marcados: { whatsapp: true, telefone: true } });
    montar({ estado: comLinha(true) });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "testar");
    expect(naTela().getByRole("button", { name: TESTE.falar })).toBeInTheDocument();
    expect(tela()).toHaveTextContent(TESTE.exemploFalar);
    expect(naTela().getByRole("button", { name: TESTE.ligarParaMim })).toBeInTheDocument();
    // o número da linha é de mentira: nada de ligar nem copiar
    expect(tela()).toHaveTextContent(TESTE.doCelularExemplo);
    expect(naTela().queryByRole("button", { name: TESTE.copiar })).toBeNull();
  });
});
