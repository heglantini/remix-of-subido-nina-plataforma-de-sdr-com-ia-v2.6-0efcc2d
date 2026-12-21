// A Nina de ajuda dentro da etapa (desenho C, 07/12/2026): as vagas que a etapa abre, a apresentação
// uma vez por conta, a oferta junto do erro e o painel ligado ao servidor da consultora.
import { StrictMode, useLayoutEffect, useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_PERGUNTA_AJUDA, type EstadoAjuda, type PedidoAjuda, type ResultadoAjuda, type ServidorAjuda } from "@/features/plataforma/consultora/ajuda";
import type { DiagnosticoEvolution } from "@/features/servidor/diagnostico-evolution";
import { ESTADO_INICIAL, gravarEstadoOnboarding, lerEstadoOnboarding, limparEstadoOnboarding } from "@/features/onboarding/estado";

import { AjudaOnboarding } from "./AjudaOnboarding";
import { PREFIXO_APRESENTADA } from "./apresentacao";
import { linhaDoDiagnostico } from "./diagnosticoNaTela";
import {
  anexarDiagnostico,
  criarDonoDaTela,
  esquecerErrosDaAba,
  lerErroDaEtapa,
  limparErroDaEtapa,
  mostrarErroDaEtapa,
  useDonoDaTela,
  type DonoDaTela,
} from "./erroDaEtapa";
import { APRESENTACAO, CHAMADA, LINHA_LOVABLE, PERGUNTA_DO_ERRO } from "./roteiro";
import { esquecerSegredosDaTela, semSegredos } from "./segredosNaTela";
import { esquecerConversasAjuda } from "./useConversaAjuda";
import { ID_CAMPO, ID_PAINEL } from "./useAjuda";
import { useErroNaTela } from "./useErroNaTela";
import { VagaAjuda } from "./VagaAjuda";
import { esquecerAjudaDaAba } from ".";

type Pendente = { pedido: PedidoAjuda; responder: (r: ResultadoAjuda) => void };

function servidorFalso(estado: EstadoAjuda = { ok: true, disponivel: true, fonte: "cerebro", motivo: null, restantes: 40 }) {
  const pendentes: Pendente[] = [];
  const servidor: ServidorAjuda = {
    perguntar: vi.fn(
      (pedido: PedidoAjuda) =>
        new Promise<ResultadoAjuda>((resolve) => {
          pendentes.push({ pedido, responder: resolve });
        }),
    ),
    estado: vi.fn(async () => estado),
  };
  return { servidor, pendentes };
}

const ERRO_URL = {
  titulo: "A URL do servidor precisa ser um endereço com https://.",
  texto: "Corrija o campo marcado e tente de novo.",
  campo: "serverUrl",
};

/** Uma etapa de mentira: abre as vagas como a Conexão abre e publica o erro que a tela mostra. */
function EtapaFalsa({ erro = null, voltouAoFormulario = false }: { erro?: typeof ERRO_URL | null; voltouAoFormulario?: boolean }) {
  useErroNaTela("conexao", erro);
  return (
    <div>
      <h1>Conecte o WhatsApp da empresa</h1>
      <VagaAjuda onde="topo" />
      {erro && !voltouAoFormulario ? <VagaAjuda onde="erro" /> : null}
      {erro && voltouAoFormulario ? <VagaAjuda onde="aviso" /> : null}
      <div>
        <VagaAjuda onde="pe" />
        <button type="button">Conectar</button>
      </div>
    </div>
  );
}

function montar(servidor: ServidorAjuda, props: Parameters<typeof EtapaFalsa>[0] = {}) {
  return render(
    <>
      <EtapaFalsa {...props} />
      <AjudaOnboarding servidor={servidor} conta="u1" />
    </>,
  );
}

// o dono do formulário da ConexaoFalsa montada (o erro dela é publicado com ele)
let donoDaConexao: DonoDaTela | null = null;

function FormularioFalso() {
  donoDaConexao = useDonoDaTela();
  return null;
}

/** A Conexão de mentira: as vagas abertas, e o erro publicado como a Conexão publica (com o diagnóstico). */
function ConexaoFalsa({ servidor, conta = "u1" }: { servidor: ServidorAjuda; conta?: string | null }) {
  return (
    <>
      <div>
        <FormularioFalso />
        <h1>Conecte o WhatsApp da empresa</h1>
        <VagaAjuda onde="topo" />
        <VagaAjuda onde="erro" />
        <div>
          <VagaAjuda onde="pe" />
          <button type="button">Conectar</button>
        </div>
      </div>
      <AjudaOnboarding servidor={servidor} conta={conta} />
    </>
  );
}

const COM_IP = {
  endereco: "sem_https",
  host: "203.0.113.9:32768",
  ehIp: true,
  nomeDoIp: null,
  provedor: null,
  pista: null,
  servidor: "nao_testado",
  versao: null,
  temHttps: false,
  chave: "nao_testada",
  instancia: { nome: "nina", situacao: "nao_sei" },
  instanciaPadrao: true,
  outras: [],
} satisfies DiagnosticoEvolution;

/**
 * A Conexão falhou e o diagnóstico ainda roda: devolve a tentativa (null: o erro era de um formulário
 * de outra conta e não entrou). O formulário é o da ConexaoFalsa montada, ou um que monta agora.
 */
function falhouComDiagnostico(): number | null {
  let tentativa: number | null = null;
  act(() => {
    tentativa = mostrarErroDaEtapa(
      {
        etapa: "conexao",
        gateway: "evolution",
        titulo: ERRO_URL.titulo,
        texto: ERRO_URL.texto,
        campo: "serverUrl",
        diagnosticando: true,
      },
      donoDaConexao ?? criarDonoDaTela(),
    );
  });
  return tentativa;
}

function respostaOk(pedido: PedidoAjuda, texto: string): ResultadoAjuda {
  return { ok: true, texto, guias: [], conferida: true, fonte: "cerebro", restantes: 39, geracao: pedido.geracao };
}

async function mandar(painel: HTMLElement, texto: string) {
  const campo = document.getElementById(ID_CAMPO) as HTMLTextAreaElement;
  await vi.waitFor(() => expect(campo).not.toBeDisabled());
  fireEvent.change(campo, { target: { value: texto } });
  fireEvent.click(within(painel).getByRole("button", { name: "Enviar a pergunta" }));
}

/** No jsdom nada tem tamanho: para o foco, os botões da tela contam como visíveis. */
function tudoVisivel() {
  return vi
    .spyOn(Element.prototype, "getClientRects")
    .mockImplementation(() => ({ length: 1, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList);
}

beforeEach(() => {
  gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "conexao" });
  localStorage.clear();
});

afterEach(() => {
  donoDaConexao = null;
  esquecerErrosDaAba();
  esquecerSegredosDaTela();
  esquecerConversasAjuda();
  limparErroDaEtapa();
  limparEstadoOnboarding();
  localStorage.clear();
});

describe("Nina de ajuda dentro da etapa", () => {
  it("sem a ajuda ligada, as vagas da etapa não deixam nada na tela", () => {
    const { container } = render(<EtapaFalsa erro={ERRO_URL} />);
    expect(container.querySelectorAll("[data-ajuda-vaga]")).toHaveLength(0);
    expect(screen.queryByText(APRESENTACAO.titulo)).toBeNull();
  });

  it("na 1ª vez ela se apresenta debaixo do título; depois de abrir o painel, fica só a pergunta", async () => {
    const { servidor } = servidorFalso();
    const { unmount } = montar(servidor);

    const chamada = screen.getByRole("button", { name: new RegExp(APRESENTACAO.titulo) });
    expect(chamada).toHaveTextContent(APRESENTACAO.texto);
    expect(screen.getByRole("button", { name: "Travou? Pergunte à Nina" })).toBeInTheDocument();

    fireEvent.click(chamada);
    expect(await screen.findByRole("dialog", { name: "Fale com a Nina" })).toBeInTheDocument();
    expect(localStorage.getItem(PREFIXO_APRESENTADA + "u1")).toBe("1");
    unmount();

    // outra visita da mesma conta: só a pergunta
    montar(servidor);
    expect(screen.queryByText(APRESENTACAO.titulo)).toBeNull();
    expect(screen.getByRole("button", { name: CHAMADA })).toBeInTheDocument();
  });

  it("outra conta na mesma aba (a ajuda continua montada): a apresentação vale pela marca da conta nova", async () => {
    const { servidor } = servidorFalso();
    localStorage.setItem(PREFIXO_APRESENTADA + "u1", "1");
    const { rerender } = render(<ConexaoFalsa servidor={servidor} conta="u1" />);
    expect(screen.queryByText(APRESENTACAO.titulo)).toBeNull();
    // a conta nova nunca viu: ela se apresenta
    rerender(<ConexaoFalsa servidor={servidor} conta="u2" />);
    expect(await screen.findByRole("button", { name: new RegExp(APRESENTACAO.titulo) })).toBeInTheDocument();
    // a volta para a conta que já viu: só a pergunta
    rerender(<ConexaoFalsa servidor={servidor} conta="u1" />);
    await vi.waitFor(() => expect(screen.queryByText(APRESENTACAO.titulo)).toBeNull());
  });

  it("a conta que chega depois (do nada para a conta) não traz de volta a apresentação que a pessoa já viu", async () => {
    const { servidor } = servidorFalso();
    const { rerender } = render(<ConexaoFalsa servidor={servidor} conta={null} />);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(APRESENTACAO.titulo) }));
    await screen.findByRole("dialog", { name: "Fale com a Nina" });
    rerender(<ConexaoFalsa servidor={servidor} conta="u9" />);
    expect(screen.queryByText(APRESENTACAO.titulo)).toBeNull();
  });

  it("o erro na tela vira a oferta junto do erro, e aceitar manda a pergunta escondida com o erro", async () => {
    const { servidor, pendentes } = servidorFalso();
    montar(servidor, { erro: ERRO_URL });

    const oferta = screen.getByRole("region", { name: "A Nina viu o erro" });
    expect(oferta).toHaveTextContent("Vi que a URL do servidor não passou.");
    expect(oferta).toHaveTextContent("Quer que eu veja com você?");
    // o canto mostra que ela viu o erro
    expect(screen.getByRole("button", { name: "Fale com a Nina (ela viu o erro e pode ajudar)" })).toBeInTheDocument();

    fireEvent.click(within(oferta).getByRole("button", { name: /Ver com a Nina/ }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
    expect(pendentes[0]!.pedido).toMatchObject({
      pergunta: PERGUNTA_DO_ERRO,
      historico: [],
      contexto: { etapa: "conexao", erro: { titulo: ERRO_URL.titulo, texto: ERRO_URL.texto } },
    });
    // a pergunta automática não aparece como fala da pessoa; o assunto do erro, sim
    const conversa = within(painel).getByRole("log", { name: "Conversa com a Nina" });
    expect(conversa).not.toHaveTextContent(PERGUNTA_DO_ERRO);
    expect(conversa).toHaveTextContent(ERRO_URL.titulo);

    await act(async () =>
      pendentes[0]!.responder({
        ok: true,
        texto: "Seu servidor está em http. Use o endereço com https.",
        guias: ["evolution"],
        conferida: true,
        fonte: "cerebro",
        restantes: 39,
        geracao: pendentes[0]!.pedido.geracao,
      }),
    );
    expect(conversa).toHaveTextContent("Seu servidor está em http. Use o endereço com https.");
    // o guia indicado vira botão (abre o vídeo)
    expect(within(conversa).getByRole("button", { name: /Onde achar o endereço do servidor e a chave da Evolution/ })).toBeInTheDocument();
    // com o painel aberto, a oferta sai do palco
    expect(screen.queryByRole("region", { name: "A Nina viu o erro" })).toBeNull();
  });

  it("de volta ao formulário, a oferta fica colada no aviso do erro", () => {
    const { servidor } = servidorFalso();
    montar(servidor, { erro: ERRO_URL, voltouAoFormulario: true });
    expect(screen.getByRole("button", { name: /Quer que eu veja esse erro com você\?/ })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "A Nina viu o erro" })).toBeNull();
  });

  it("pela IA do Lovable, o painel avisa que custa mais", async () => {
    const { servidor } = servidorFalso({ ok: true, disponivel: true, fonte: "lovable", motivo: null, restantes: 40 });
    montar(servidor);
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    expect(await within(painel).findByText(LINHA_LOVABLE)).toBeInTheDocument();
  });

  it("sem IA nenhuma, o painel diz que ela não responde e não deixa perguntar", async () => {
    const { servidor } = servidorFalso({ ok: true, disponivel: false, fonte: null, motivo: "sem_ia", restantes: null });
    montar(servidor);
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    const campo = await within(painel).findByPlaceholderText("A Nina não responde por aqui agora");
    expect(campo).toBeDisabled();
  });

  it("aceitar a ajuda com o diagnóstico rodando: a pergunta espera por ele e já vai com ele", async () => {
    const { servidor, pendentes } = servidorFalso();
    render(<ConexaoFalsa servidor={servidor} />);
    const tentativa = falhouComDiagnostico()!;
    fireEvent.click(within(screen.getByRole("region", { name: "A Nina viu o erro" })).getByRole("button", { name: /Ver com a Nina/ }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    // ela já está "digitando", mas não perguntou ao servidor sem o diagnóstico
    expect(within(painel).getByText("digitando…")).toBeInTheDocument();
    expect(servidor.perguntar).not.toHaveBeenCalled();

    act(() => {
      anexarDiagnostico(tentativa, COM_IP);
    });
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
    expect(pendentes[0]!.pedido).toMatchObject({
      pergunta: PERGUNTA_DO_ERRO,
      contexto: { etapa: "conexao", gateway: "evolution", erro: { titulo: ERRO_URL.titulo }, diagnostico: COM_IP },
    });
    // o topo do painel mostra o que o diagnóstico descobriu
    expect(painel).toHaveTextContent(linhaDoDiagnostico(COM_IP)!.texto);
    expect(servidor.perguntar).toHaveBeenCalledTimes(1);
  });

  it("o diagnóstico não chega: depois de 10 s a pergunta vai sem ele", async () => {
    vi.useFakeTimers();
    try {
      const { servidor, pendentes } = servidorFalso();
      render(<ConexaoFalsa servidor={servidor} />);
      falhouComDiagnostico();
      fireEvent.click(within(screen.getByRole("region", { name: "A Nina viu o erro" })).getByRole("button", { name: /Ver com a Nina/ }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(9_000);
      });
      expect(servidor.perguntar).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_100);
      });
      expect(pendentes).toHaveLength(1);
      expect(pendentes[0]!.pedido.contexto).toMatchObject({ erro: { titulo: ERRO_URL.titulo }, diagnostico: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it("outra conta com a etapa montada: o erro e a oferta da anterior somem, e a pergunta que esperava o diagnóstico não vai", async () => {
    const { servidor } = servidorFalso();
    const { rerender } = render(<ConexaoFalsa servidor={servidor} conta="u1" />);
    const tentativa = falhouComDiagnostico()!;
    expect(lerErroDaEtapa()).toMatchObject({ conta: "u1" });
    fireEvent.click(within(screen.getByRole("region", { name: "A Nina viu o erro" })).getByRole("button", { name: /Ver com a Nina/ }));
    await screen.findByRole("dialog", { name: "Fale com a Nina" });
    rerender(<ConexaoFalsa servidor={servidor} conta="u2" />);
    expect(lerErroDaEtapa()).toBeNull();
    act(() => {
      anexarDiagnostico(tentativa, COM_IP);
    });
    await new Promise((ok) => setTimeout(ok, 30));
    expect(servidor.perguntar).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "A Nina viu o erro" })).toBeNull();
    expect(screen.queryByRole("button", { name: /ela viu o erro/ })).toBeNull();
  });

  it("o erro de outra conta guardado não aparece nem no render em que a conta muda", () => {
    const { servidor } = servidorFalso();
    const { rerender } = render(<ConexaoFalsa servidor={servidor} conta="u1" />);
    falhouComDiagnostico();
    expect(screen.getByRole("region", { name: "A Nina viu o erro" })).toBeInTheDocument();
    // a ajuda some (saiu do onboarding) e volta com outra conta: o erro da u1 não volta com ela
    rerender(<div />);
    rerender(<ConexaoFalsa servidor={servidor} conta="u2" />);
    expect(screen.queryByRole("region", { name: "A Nina viu o erro" })).toBeNull();
  });

  it("no próprio render em que a conta muda (antes dos efeitos), o erro da anterior já não aparece", () => {
    const { servidor } = servidorFalso();
    const vistos: boolean[] = [];
    // roda depois de a tela ir para o DOM e antes dos efeitos da ajuda (que tiram o erro guardado)
    function Espia() {
      useLayoutEffect(() => {
        vistos.push(!!screen.queryByRole("button", { name: /ela viu o erro/ }));
      });
      return null;
    }
    const { rerender } = render(
      <>
        <ConexaoFalsa servidor={servidor} conta="u1" />
        <Espia />
      </>,
    );
    falhouComDiagnostico();
    expect(screen.getByRole("button", { name: /ela viu o erro/ })).toBeInTheDocument();
    vistos.length = 0;
    rerender(
      <>
        <ConexaoFalsa servidor={servidor} conta="u2" />
        <Espia />
      </>,
    );
    expect(vistos[0]).toBe(false);
  });

  it("o formulário é da conta que o abriu: a tentativa dela que termina depois da troca não chega à conta nova, mesmo que a nova use a tela antes", async () => {
    const { servidor, pendentes } = servidorFalso();
    const { rerender } = render(<ConexaoFalsa servidor={servidor} conta="u1" />);
    // a u1 clica em Conectar; a conta troca com o pedido no ar
    fireEvent.click(screen.getByRole("button", { name: "Conectar" }));
    rerender(<ConexaoFalsa servidor={servidor} conta="u2" />);
    // a u2 usa a tela antes de o erro chegar: clica no Conectar e abre a ajuda
    fireEvent.click(screen.getByRole("button", { name: "Conectar" }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(APRESENTACAO.titulo) }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    // o erro chega: é do formulário da u1, não entra
    expect(falhouComDiagnostico()).toBeNull();
    expect(lerErroDaEtapa()).toBeNull();
    expect(screen.queryByRole("region", { name: "A Nina viu o erro" })).toBeNull();
    // a pergunta da u2 vai sem erro nenhum
    await mandar(painel, "Como conecto?");
    expect(pendentes[0]!.pedido.contexto).toMatchObject({ erro: null, diagnostico: null });
    // a etapa montada de novo com a u2 é dela
    rerender(<div />);
    rerender(<ConexaoFalsa servidor={servidor} conta="u2" />);
    expect(falhouComDiagnostico()).not.toBeNull();
    expect(lerErroDaEtapa()).toMatchObject({ conta: "u2" });
    expect(screen.getByRole("region", { name: "A Nina viu o erro" })).toBeInTheDocument();
  });

  it("o formulário que montou antes de se saber a conta é da primeira que chega, e não passa para a seguinte", () => {
    const { servidor } = servidorFalso();
    const { rerender } = render(<ConexaoFalsa servidor={servidor} conta={null} />);
    rerender(<ConexaoFalsa servidor={servidor} conta="u1" />);
    rerender(<ConexaoFalsa servidor={servidor} conta="u2" />);
    expect(falhouComDiagnostico()).toBeNull();
    expect(lerErroDaEtapa()).toBeNull();
    // de volta à u1, o formulário (dela) publica de novo
    rerender(<ConexaoFalsa servidor={servidor} conta="u1" />);
    expect(falhouComDiagnostico()).not.toBeNull();
    expect(screen.getByRole("region", { name: "A Nina viu o erro" })).toBeInTheDocument();
  });

  it("o formulário que monta enquanto a ajuda está fora (desmontada) espera a conta que ela trouxer, sem herdar a de antes", () => {
    const { servidor } = servidorFalso();
    const { rerender } = render(<ConexaoFalsa servidor={servidor} conta="u1" />);
    rerender(<div />);
    rerender(<ConexaoFalsa servidor={servidor} conta="u2" />);
    expect(falhouComDiagnostico()).not.toBeNull();
    expect(lerErroDaEtapa()).toMatchObject({ conta: "u2" });
  });

  it("no render da troca de conta, o painel aberto já não mostra o assunto (o erro e o endereço) da anterior", async () => {
    const { servidor } = servidorFalso();
    const vistos: boolean[] = [];
    function Espia() {
      useLayoutEffect(() => {
        const painel = document.getElementById(ID_PAINEL);
        vistos.push(!!painel && (painel.textContent ?? "").includes(ERRO_URL.titulo));
      });
      return null;
    }
    const { rerender } = render(
      <>
        <ConexaoFalsa servidor={servidor} conta="u1" />
        <Espia />
      </>,
    );
    falhouComDiagnostico();
    fireEvent.click(within(screen.getByRole("region", { name: "A Nina viu o erro" })).getByRole("button", { name: /Ver com a Nina/ }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    expect(painel).toHaveTextContent(ERRO_URL.titulo);
    expect(document.getElementById(ID_PAINEL)).toBe(painel);
    vistos.length = 0;
    rerender(
      <>
        <ConexaoFalsa servidor={servidor} conta="u2" />
        <Espia />
      </>,
    );
    expect(vistos[0]).toBe(false);
  });

  it("no StrictMode (efeitos montados duas vezes), o erro de antes de se saber a conta não se perde", () => {
    const { servidor } = servidorFalso();
    falhouComDiagnostico();
    render(
      <StrictMode>
        <ConexaoFalsa servidor={servidor} conta="u1" />
      </StrictMode>,
    );
    expect(lerErroDaEtapa()).toMatchObject({ conta: "u1" });
    expect(screen.getByRole("region", { name: "A Nina viu o erro" })).toBeInTheDocument();
  });

  it("o Sair esquece o erro e as contas guardadas", () => {
    falhouComDiagnostico();
    act(() => esquecerAjudaDaAba());
    expect(lerErroDaEtapa()).toBeNull();
  });

  it("o erro de antes de se saber a conta fica com a conta que chega", () => {
    const { servidor } = servidorFalso();
    const { rerender } = render(<ConexaoFalsa servidor={servidor} conta={null} />);
    falhouComDiagnostico();
    expect(lerErroDaEtapa()).toMatchObject({ conta: null });
    expect(screen.getByRole("region", { name: "A Nina viu o erro" })).toBeInTheDocument();
    rerender(<ConexaoFalsa servidor={servidor} conta="u3" />);
    expect(lerErroDaEtapa()).toMatchObject({ conta: "u3" });
    expect(screen.getByRole("region", { name: "A Nina viu o erro" })).toBeInTheDocument();
    // e não passa para a conta seguinte
    rerender(<ConexaoFalsa servidor={servidor} conta="u4" />);
    expect(lerErroDaEtapa()).toBeNull();
  });

  it("fechar o chat enquanto ela espera o diagnóstico: o diagnóstico que chega na animação não manda a pergunta", async () => {
    const { servidor } = servidorFalso();
    render(<ConexaoFalsa servidor={servidor} />);
    const tentativa = falhouComDiagnostico()!;
    fireEvent.click(within(screen.getByRole("region", { name: "A Nina viu o erro" })).getByRole("button", { name: /Ver com a Nina/ }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    fireEvent.click(within(painel).getByRole("button", { name: "Fechar o chat" }));
    // o diagnóstico chega enquanto o painel ainda está fechando
    act(() => {
      anexarDiagnostico(tentativa, COM_IP);
    });
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Fale com a Nina" })).toBeNull());
    expect(servidor.perguntar).not.toHaveBeenCalled();
  });

  it("minimizar enquanto ela espera o diagnóstico: a pergunta vai quando ele chega, e a resposta fica na conversa", async () => {
    const { servidor, pendentes } = servidorFalso();
    render(<ConexaoFalsa servidor={servidor} />);
    const tentativa = falhouComDiagnostico()!;
    fireEvent.click(within(screen.getByRole("region", { name: "A Nina viu o erro" })).getByRole("button", { name: /Ver com a Nina/ }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    fireEvent.click(within(painel).getByRole("button", { name: "Minimizar a conversa (Esc)" }));
    act(() => {
      anexarDiagnostico(tentativa, COM_IP);
    });
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
  });

  it("o erro sai da tela enquanto ela espera o diagnóstico: a pergunta sobre ele não vai", async () => {
    const { servidor } = servidorFalso();
    render(<ConexaoFalsa servidor={servidor} />);
    falhouComDiagnostico();
    fireEvent.click(within(screen.getByRole("region", { name: "A Nina viu o erro" })).getByRole("button", { name: /Ver com a Nina/ }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    act(() => limparErroDaEtapa());
    await vi.waitFor(() => expect(within(painel).queryByText("digitando…")).toBeNull());
    expect(servidor.perguntar).not.toHaveBeenCalled();
  });

  it("trocou de etapa com a resposta no ar: a conversa recomeça e a resposta atrasada não entra", async () => {
    const { servidor, pendentes } = servidorFalso();
    montar(servidor);
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    await mandar(painel, "Qual IA eu escolho?");
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
    const conversa = () => within(screen.getByRole("dialog", { name: "Fale com a Nina" })).getByRole("log", { name: "Conversa com a Nina" });
    expect(conversa()).toHaveTextContent("Qual IA eu escolho?");

    act(() => gravarEstadoOnboarding({ ...lerEstadoOnboarding(), etapa: "cerebro" }));
    expect(conversa()).not.toHaveTextContent("Qual IA eu escolho?");
    await act(async () => pendentes[0]!.responder(respostaOk(pendentes[0]!.pedido, "Resposta da etapa de antes.")));
    expect(conversa()).not.toHaveTextContent("Resposta da etapa de antes.");
    // a etapa nova pergunta de novo, sem a troca de antes no histórico
    await mandar(screen.getByRole("dialog", { name: "Fale com a Nina" }), "E a chave?");
    await vi.waitFor(() => expect(pendentes).toHaveLength(2));
    expect(pendentes[1]!.pedido).toMatchObject({ historico: [], contexto: { etapa: "cerebro" } });
  });

  it("a recusa sem_ia da etapa anterior chega depois: o campo da etapa nova continua ligado", async () => {
    const { servidor, pendentes } = servidorFalso();
    montar(servidor);
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    await mandar(painel, "Qual IA eu escolho?");
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
    act(() => gravarEstadoOnboarding({ ...lerEstadoOnboarding(), etapa: "cerebro" }));
    await act(async () => pendentes[0]!.responder({ ok: false, erro: "sem_ia", geracao: pendentes[0]!.pedido.geracao }));
    expect(document.getElementById(ID_CAMPO)).not.toBeDisabled();
  });

  it("a ajuda deixa de responder com o foco no campo: o foco vai ao painel", async () => {
    const { servidor, pendentes } = servidorFalso();
    montar(servidor);
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    await vi.waitFor(() => expect(document.getElementById(ID_CAMPO)).toHaveFocus());
    await mandar(painel, "Qual IA eu escolho?");
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
    document.getElementById(ID_CAMPO)!.focus();
    await act(async () => pendentes[0]!.responder({ ok: false, erro: "teto", geracao: pendentes[0]!.pedido.geracao }));
    expect(document.getElementById(ID_CAMPO)).toBeDisabled();
    expect(document.getElementById(ID_PAINEL)).toHaveFocus();
  });

  it("a ajuda deixa de responder com a pessoa fora do campo: o foco fica onde ela deixou", async () => {
    const { servidor, pendentes } = servidorFalso();
    montar(servidor);
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    await mandar(painel, "Qual IA eu escolho?");
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
    const campo = document.getElementById(ID_CAMPO) as HTMLTextAreaElement;
    campo.focus();
    // a pessoa clica fora (no fundo da página): o foco vai ao corpo
    act(() => campo.blur());
    expect(document.activeElement).toBe(document.body);
    await act(async () => pendentes[0]!.responder({ ok: false, erro: "teto", geracao: pendentes[0]!.pedido.geracao }));
    expect(campo).toBeDisabled();
    expect(document.activeElement).toBe(document.body);
  });

  it("o campo desliga e o navegador tira o foco dele: o foco vai ao painel", async () => {
    const { servidor, pendentes } = servidorFalso();
    montar(servidor);
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    await mandar(painel, "Qual IA eu escolho?");
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
    const campo = document.getElementById(ID_CAMPO) as HTMLTextAreaElement;
    campo.focus();
    // o que o navegador faz com o campo desligado em foco, e o jsdom não faz (no jsdom, o campo
    // desligado nem perde o foco): o campo já desligado perde o foco, e o foco cai no corpo
    act(() => {
      campo.disabled = true;
      fireEvent.focusOut(campo);
    });
    const ativo = vi.spyOn(document, "activeElement", "get").mockReturnValue(document.body);
    await act(async () => pendentes[0]!.responder({ ok: false, erro: "teto", geracao: pendentes[0]!.pedido.geracao }));
    ativo.mockRestore();
    expect(document.getElementById(ID_PAINEL)).toHaveFocus();
  });

  it("colar no limite: entra só o que cabe, e o texto que já estava fica", async () => {
    const chave = "minhaChaveGlobalDaEvolution2026";
    const { servidor } = servidorFalso();
    render(
      <>
        <input type="password" defaultValue={chave} aria-label="Chave da Evolution" />
        <ConexaoFalsa servidor={servidor} />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    await screen.findByRole("dialog", { name: "Fale com a Nina" });
    const campo = document.getElementById(ID_CAMPO) as HTMLTextAreaElement;
    await vi.waitFor(() => expect(campo).not.toBeDisabled());

    // faltam 5 para o teto, o cursor no meio: a chave vira o marcador, cortado no que cabe, e o fim do
    // texto fica
    const antes = "a ".repeat((MAX_PERGUNTA_AJUDA - 10) / 2) + " bbbb";
    fireEvent.change(campo, { target: { value: antes } });
    campo.setSelectionRange(MAX_PERGUNTA_AJUDA - 10, MAX_PERGUNTA_AJUDA - 10);
    fireEvent.paste(campo, { clipboardData: { getData: () => chave } });
    expect(campo.value).toBe("a ".repeat((MAX_PERGUNTA_AJUDA - 10) / 2) + "[chav" + " bbbb");
    expect(campo.value).not.toContain(chave.slice(0, 5));

    // cheio, com uma seleção: a colagem troca a seleção e cabe no lugar dela
    const cheio = "c ".repeat(MAX_PERGUNTA_AJUDA / 2);
    fireEvent.change(campo, { target: { value: cheio } });
    campo.setSelectionRange(100, 109);
    fireEvent.paste(campo, { clipboardData: { getData: () => chave } });
    expect(campo.value).toBe(cheio.slice(0, 100) + "[chave ap" + cheio.slice(109));

    // cheio, sem seleção: nada entra
    fireEvent.change(campo, { target: { value: cheio } });
    campo.setSelectionRange(50, 50);
    fireEvent.paste(campo, { clipboardData: { getData: () => "xyz" } });
    expect(campo.value).toBe(cheio);
  });

  it("a chave colada no campo da pergunta já aparece apagada", async () => {
    const chave = "minhaChaveGlobalDaEvolution2026";
    const { servidor, pendentes } = servidorFalso();
    render(
      <>
        <input type="password" defaultValue={chave} aria-label="Chave da Evolution" />
        <ConexaoFalsa servidor={servidor} />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    const campo = document.getElementById(ID_CAMPO) as HTMLTextAreaElement;
    await vi.waitFor(() => expect(campo).not.toBeDisabled());
    fireEvent.change(campo, { target: { value: "minha chave é " } });
    campo.setSelectionRange(14, 14);
    fireEvent.paste(campo, { clipboardData: { getData: () => chave } });
    expect(campo.value).toBe("minha chave é [chave apagada]");
    fireEvent.click(within(painel).getByRole("button", { name: "Enviar a pergunta" }));
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
    expect(JSON.stringify(pendentes[0]!.pedido)).not.toContain(chave);
  });

  it("a chave que só se completa com o que já estava escrito também sai ao colar", async () => {
    const chave = "casa verde";
    const { servidor, pendentes } = servidorFalso();
    render(
      <>
        <input type="password" defaultValue={chave} aria-label="Chave da Evolution" />
        <ConexaoFalsa servidor={servidor} />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
    const campo = document.getElementById(ID_CAMPO) as HTMLTextAreaElement;
    await vi.waitFor(() => expect(campo).not.toBeDisabled());
    // "casa " digitado, "verde" colado, e o resto da frase depois do cursor
    fireEvent.change(campo, { target: { value: "minha senha é casa  e deu erro" } });
    campo.setSelectionRange(19, 19);
    fireEvent.paste(campo, { clipboardData: { getData: () => "verde" } });
    expect(campo.value).toBe("minha senha é [chave apagada] e deu erro");
    // o cursor fica logo depois do que entrou, antes do resto da frase
    await vi.waitFor(() => expect(campo.selectionStart).toBe("minha senha é [chave apagada]".length));
    fireEvent.click(within(painel).getByRole("button", { name: "Enviar a pergunta" }));
    await vi.waitFor(() => expect(pendentes).toHaveLength(1));
    expect(JSON.stringify(pendentes[0]!.pedido)).not.toContain(chave);
  });

  it("colar no limite: a chave que se completa com o rascunho é reconhecida antes do corte, e o campo não passa do teto", async () => {
    const chave = "casa verde";
    const { servidor } = servidorFalso();
    render(
      <>
        <input type="password" defaultValue={chave} aria-label="Chave da Evolution" />
        <ConexaoFalsa servidor={servidor} />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    await screen.findByRole("dialog", { name: "Fale com a Nina" });
    const campo = document.getElementById(ID_CAMPO) as HTMLTextAreaElement;
    await vi.waitFor(() => expect(campo).not.toBeDisabled());
    for (const tamanho of [MAX_PERGUNTA_AJUDA - 3, MAX_PERGUNTA_AJUDA - 5, MAX_PERGUNTA_AJUDA - 10]) {
      // o rascunho termina em "casa " e a colagem traz "verde", com pouco espaço até o teto
      const antes = "x".repeat(tamanho - 6) + " casa ";
      fireEvent.change(campo, { target: { value: antes } });
      campo.setSelectionRange(tamanho, tamanho);
      fireEvent.paste(campo, { clipboardData: { getData: () => "verde" } });
      expect(campo.value, String(tamanho)).not.toMatch(/casa|ver/);
      expect(campo.value.length, String(tamanho)).toBeLessThanOrEqual(MAX_PERGUNTA_AJUDA);
      expect(campo.value.startsWith("x".repeat(tamanho - 6) + " [chave a"), String(tamanho)).toBe(true);
    }
  });

  it("outra conta na aba: a chave que a anterior digitou não fica guardada", () => {
    const chave = "chaveDaContaAnterior";
    const { servidor } = servidorFalso();
    const { rerender } = render(
      <>
        <input type="password" defaultValue={chave} aria-label="Chave" />
        <ConexaoFalsa servidor={servidor} conta="u1" />
      </>,
    );
    falhouComDiagnostico(); // o erro guarda os segredos da tela
    expect(semSegredos(`a chave é ${chave} sim`)).toBe("a chave é [chave apagada] sim");
    // a mesma tela, agora com a outra conta e sem o campo (a ajuda não desmonta: só a conta muda)
    rerender(
      <>
        {null}
        <ConexaoFalsa servidor={servidor} conta="u2" />
      </>,
    );
    expect(semSegredos(`a chave é ${chave} sim`)).toBe(`a chave é ${chave} sim`);
  });

  it("a chave usada no clique fica guardada, mesmo que a etapa limpe o campo no sucesso", () => {
    // o Conectar que deu certo: limpa a chave antes de qualquer erro ou pergunta
    function FormularioQueLimpa() {
      const [chave, setChave] = useState("girassol");
      return (
        <form
          onSubmit={(ev) => {
            ev.preventDefault();
            setChave("");
          }}
        >
          <input type="password" aria-label="Chave" value={chave} onChange={(ev) => setChave(ev.target.value)} />
          <button type="button" onClick={() => setChave("")}>
            Conectar agora
          </button>
        </form>
      );
    }
    const { servidor } = servidorFalso();
    const { unmount } = render(
      <>
        <FormularioQueLimpa />
        <ConexaoFalsa servidor={servidor} />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Conectar agora" }));
    expect(screen.getByLabelText("Chave")).toHaveValue("");
    expect(semSegredos("Tentei com girassol e deu erro")).toBe("Tentei com [chave apagada] e deu erro");
    unmount();

    // pelo Enter, que envia o formulário
    render(
      <>
        <FormularioQueLimpa />
        <ConexaoFalsa servidor={servidor} />
      </>,
    );
    const campo = screen.getByLabelText("Chave");
    fireEvent.change(campo, { target: { value: "margarida" } });
    fireEvent.keyDown(campo, { key: "Enter" });
    fireEvent.submit(campo.closest("form")!);
    expect(campo).toHaveValue("");
    expect(semSegredos("e com margarida também")).toBe("e com [chave apagada] também");
  });

  it("a ajuda desmontada (saiu do onboarding) esquece as chaves; voltar com a mesma conta não as traz", () => {
    const chave = "valorQueSoOCampoConhece";
    const { servidor } = servidorFalso();
    const { unmount } = render(
      <>
        <input type="password" defaultValue={chave} aria-label="Chave" />
        <ConexaoFalsa servidor={servidor} conta="u1" />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Conectar" }));
    unmount();
    render(<ConexaoFalsa servidor={servidor} conta="u1" />);
    expect(semSegredos(`a chave é ${chave}`)).toBe(`a chave é ${chave}`);
  });

  it("trocou de conta: o rascunho e a conversa da outra conta não aparecem", async () => {
    const { servidor } = servidorFalso();
    const { rerender } = render(<ConexaoFalsa servidor={servidor} conta="u1" />);
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    await screen.findByRole("dialog", { name: "Fale com a Nina" });
    const campo = document.getElementById(ID_CAMPO) as HTMLTextAreaElement;
    await vi.waitFor(() => expect(campo).not.toBeDisabled());
    fireEvent.change(campo, { target: { value: "rascunho da u1" } });
    rerender(<ConexaoFalsa servidor={servidor} conta="u2" />);
    expect((document.getElementById(ID_CAMPO) as HTMLTextAreaElement).value).toBe("");
  });

  it("fechar devolve o foco a quem abriu o painel", async () => {
    const rects = tudoVisivel();
    try {
      localStorage.setItem(PREFIXO_APRESENTADA + "u1", "1");
      const { servidor } = servidorFalso();
      montar(servidor);
      const chamada = screen.getByRole("button", { name: CHAMADA });
      chamada.focus();
      fireEvent.click(chamada);
      const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
      await vi.waitFor(() => expect(document.getElementById(ID_CAMPO)).toHaveFocus());
      fireEvent.click(within(painel).getByRole("button", { name: "Fechar o chat" }));
      await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Fale com a Nina" })).toBeNull());
      await vi.waitFor(() => expect(screen.getByRole("button", { name: CHAMADA })).toHaveFocus());
    } finally {
      rects.mockRestore();
    }
  });

  it("aberto pela oferta do erro, que some com o painel: o foco volta ao lugar dela, no 'Voltar à conversa'", async () => {
    const rects = tudoVisivel();
    try {
      const { servidor } = servidorFalso();
      montar(servidor, { erro: ERRO_URL });
      const aceitar = within(screen.getByRole("region", { name: "A Nina viu o erro" })).getByRole("button", { name: /Ver com a Nina/ });
      aceitar.focus();
      fireEvent.click(aceitar);
      const painel = await screen.findByRole("dialog", { name: "Fale com a Nina" });
      await vi.waitFor(() => expect(document.getElementById(ID_CAMPO)).toHaveFocus());
      fireEvent.keyDown(painel, { key: "Escape" });
      await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "Fale com a Nina" })).toBeNull());
      // não o símbolo do canto nem a chamada do topo: a ajuda que está onde a pessoa estava
      await vi.waitFor(() => expect(screen.getByRole("button", { name: /Voltar à conversa com a Nina/ })).toHaveFocus());
    } finally {
      rects.mockRestore();
    }
  });

  it("sem IA, o campo desligado não recebe o foco: vai o painel", async () => {
    const { servidor } = servidorFalso({ ok: true, disponivel: false, fonte: null, motivo: "sem_ia", restantes: null });
    montar(servidor);
    fireEvent.click(screen.getByRole("button", { name: "Travou? Pergunte à Nina" }));
    await screen.findByRole("dialog", { name: "Fale com a Nina" });
    await vi.waitFor(() => expect(document.getElementById(ID_PAINEL)).toHaveFocus());
    expect(document.getElementById(ID_CAMPO)).toBeDisabled();
  });

  it("fora das etapas com ajuda (a conversa), nada aparece", () => {
    gravarEstadoOnboarding({ ...ESTADO_INICIAL, etapa: "conversa" });
    const { servidor } = servidorFalso();
    montar(servidor);
    expect(screen.queryByRole("button", { name: /Fale com a Nina/ })).toBeNull();
    expect(screen.queryByText(APRESENTACAO.titulo)).toBeNull();
  });
});
