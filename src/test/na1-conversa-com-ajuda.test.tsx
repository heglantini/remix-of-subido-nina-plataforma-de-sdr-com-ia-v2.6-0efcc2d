// A conversa com ajuda do onboarding na tela (spec, seções 2 e 8):
// os estados da tabela 2.2, as ações dos balões, as 6 trocas, o sem_acesso, o rascunho, o "Desfazer",
// as ações velhas e o "Melhorar" da caixa travando o resto. O servidor é falso (vi.fn).
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MelhorarTexto, SaidaMelhorar } from "@/components/melhorar";
import { ProvedorDadosOnboarding, criarDadosOnboardingMemoria, type DadosOnboarding } from "@/features/plataforma/dados/onboarding";

const ponto = { x: 60, y: 120, tamanho: 40 };
const voo = {
  ativo: false,
  pousar: vi.fn(),
  voar: vi.fn(() => Promise.resolve()),
  mudarEstado: vi.fn(),
  legenda: vi.fn(),
  soltar: vi.fn(),
};

vi.mock("@/components/nina/VooNina", async (original) => ({
  ...(await original<typeof import("@/components/nina/VooNina")>()),
  useVooNina: () => voo,
  medirNina: vi.fn(() => ponto),
  rolarAteEMedir: vi.fn(() => Promise.resolve(ponto)),
  movimentoReduzido: () => false,
}));

import { esquecerAjudaDaAba } from "@/features/onboarding/ajuda";
import { EtapaConversa } from "@/features/onboarding/conversa";
import {
  EXPLICACOES_FIXAS,
  FRASE_SEGUIR,
  PRAZO_NAVEGADOR_CONVERSA_MS,
  type ResultadoConversa,
  type ServidorConversa,
} from "@/features/onboarding/conversa/ajudar";
import {
  AVISO_TEXTO_NA_CAIXA,
  FALA_PENDENTE,
  FALA_PENDENTE_SEM_IA,
  PLACEHOLDER_PENSANDO,
} from "@/features/onboarding/conversa/conversaComAjuda";
import { melhorarSemSegredosDaTela } from "@/features/onboarding/conversa/EtapaConversa";
import { useConversaComAjuda, type OpcoesConversaComAjuda } from "@/features/onboarding/conversa/useConversaComAjuda";
import { ESTADO_INICIAL, gravarEstadoOnboarding, lerEstadoOnboarding, limparEstadoOnboarding } from "@/features/onboarding/estado";
import { RESUMO_ABRE, ROTEIRO } from "@/features/onboarding/roteiro";

async function passar(ms: number) {
  for (let feito = 0; feito < ms; feito += 20) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(20, ms - feito));
    });
  }
}
/** Deixa as promessas do servidor falso terminarem. */
const soltar = () => act(async () => {});

type SemGeracao<T> = T extends unknown ? Omit<T, "geracao"> : never;
const ajudar = vi.fn<ServidorConversa["ajudar"]>();
/** A próxima resposta do servidor falso, com a geração do pedido. */
function proxima(r: SemGeracao<ResultadoConversa>) {
  ajudar.mockImplementationOnce(async (e) => ({ ...r, geracao: e.geracao }) as ResultadoConversa);
}
function adiada() {
  let resolver!: (r: SemGeracao<ResultadoConversa>) => void;
  let geracao = 0;
  ajudar.mockImplementationOnce(
    (e) =>
      new Promise<ResultadoConversa>((ok) => {
        geracao = e.geracao;
        resolver = (r) => ok({ ...r, geracao } as ResultadoConversa);
      }),
  );
  return (r: SemGeracao<ResultadoConversa>) => act(async () => resolver(r));
}

const salvarContexto = vi.fn<DadosOnboarding["salvarContexto"]>();
const melhorarTexto = vi.fn<MelhorarTexto>();
let contaAtual: string | null = "membro-1";

function montar(opcoes: { semServidor?: boolean; comMelhorar?: boolean } = {}) {
  const dados = criarDadosOnboardingMemoria({
    salvarContexto,
    ...(opcoes.semServidor ? {} : { conversa: { ajudar } }),
    ...(opcoes.comMelhorar ? { melhorarTexto } : {}),
  });
  dados.membro = { emCache: () => contaAtual, useConta: () => contaAtual };
  const arvore = () => (
    <ProvedorDadosOnboarding dados={dados}>
      <EtapaConversa avancar={vi.fn()} voltar={vi.fn()} />
    </ProvedorDadosOnboarding>
  );
  const r = render(arvore());
  return { ...r, rerenderizar: () => r.rerender(arvore()) };
}

function gravarRespostas(n: number, rascunho?: { campo: (typeof ROTEIRO)[number]["campo"]; texto: string }) {
  const respostas: Record<string, string> = {};
  ROTEIRO.slice(0, n).forEach((p, i) => (respostas[p.campo] = `Resposta ${i + 1}`));
  gravarEstadoOnboarding({
    ...ESTADO_INICIAL,
    etapa: "conversa",
    conversa: { respostas, confirmado: false, ...(rascunho ? { rascunho } : {}) },
  });
}

const entrada = () => screen.getByRole("textbox", { name: "Sua resposta para a Nina" });
function enviar(texto: string) {
  fireEvent.change(entrada(), { target: { value: texto } });
  fireEvent.keyDown(entrada(), { key: "Enter" });
}
const botao = (nome: string | RegExp) => screen.getByRole("button", { name: nome });
const semBotao = (nome: string | RegExp) => expect(screen.queryByRole("button", { name: nome })).toBeNull();
const faixa = () => screen.getByRole("group", { name: "Ajuda da Nina para esta pergunta" });
const respostas = () => lerEstadoOnboarding().conversa.respostas;
const checks = () => screen.queryAllByText(/resposta confirmada/);

beforeEach(() => {
  vi.useFakeTimers();
  limparEstadoOnboarding();
  esquecerAjudaDaAba();
  voo.ativo = false;
  vi.clearAllMocks();
  ajudar.mockReset();
  melhorarTexto.mockReset();
  contaAtual = "membro-1";
  salvarContexto.mockReset();
  salvarContexto.mockResolvedValue({ ok: true, valor: { id: 7, numero: 1 } });
});
afterEach(() => {
  vi.useRealTimers();
  window.sessionStorage.clear();
  for (const el of document.querySelectorAll("input[data-teste-segredo]")) el.remove();
});

describe("sem o servidor da conversa", () => {
  it("a conversa é a de antes: sem pílula, sem check, todo envio é a resposta", async () => {
    montar({ semServidor: true });
    await passar(20000);
    semBotao(/não entendi/i);
    enviar("Uma resposta qualquer");
    expect(respostas()["empresa_oferta"]).toBe("Uma resposta qualquer");
    expect(checks()).toHaveLength(0);
    semBotao("Desfazer");
  });
});

describe("os estados da pergunta da vez (2.2)", () => {
  it("aberta → pensando → resposta: a bolha ganha o check e a pergunta seguinte vem", async () => {
    montar();
    await passar(20000);
    expect(botao(/não entendi/i)).toBeInTheDocument();
    const resolver = adiada();
    enviar("Somos uma padaria de bairro");
    // pensando: a bolha esperando, a caixa só leitura, nada mais envia
    expect(ajudar).toHaveBeenCalledTimes(1);
    expect(ajudar.mock.calls[0]![0]).toMatchObject({ conta: "membro-1", indice: 0, pedido: "enviar", texto: "Somos uma padaria de bairro" });
    expect(entrada()).toHaveAttribute("readonly");
    expect(entrada()).toHaveAttribute("placeholder", PLACEHOLDER_PENSANDO);
    expect(entrada()).toHaveValue("");
    expect(screen.getByText("pensando…")).toBeInTheDocument();
    expect(botao(/não entendi/i)).toHaveAttribute("aria-disabled", "true");
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    // o Enter durante o pensando não manda outro pedido
    fireEvent.change(entrada(), { target: { value: "outra" } });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    fireEvent.click(botao(/não entendi/i));
    expect(ajudar).toHaveBeenCalledTimes(1);
    await resolver({ ok: true, tipo: "resposta" });
    expect(respostas()["empresa_oferta"]).toBe("Somos uma padaria de bairro");
    expect(checks()).toHaveLength(1);
    await passar(20000);
    expect(screen.getByText(ROTEIRO[1]!.pergunta)).toBeInTheDocument();
  });

  it("dúvida com sugestão: a mensagem vai para a faixa sem check; 'Usar esta resposta' confirma a sugestão numa bolha nova", async () => {
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "duvida", fala: "Pode ser só o nome e o que vocês vendem.", sugestao: "Padaria do bairro", fonte: "cerebro" });
    enviar("Padaria do bairro. Precisa de mais?");
    await soltar();
    const f = faixa();
    expect(within(f).getByText("Padaria do bairro. Precisa de mais?")).toBeInTheDocument();
    expect(within(f).getByText("Pode ser só o nome e o que vocês vendem.")).toBeInTheDocument();
    expect(within(f).getByText(/não conta como resposta/)).toBeInTheDocument();
    expect(checks()).toHaveLength(0);
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    // a pílula só muda depois do 1º uso dela
    expect(botao("Não entendi")).toBeInTheDocument();
    fireEvent.click(botao("Usar esta resposta"));
    expect(respostas()["empresa_oferta"]).toBe("Padaria do bairro");
    // a mensagem que gerou a sugestão continua na faixa, como ajuda; a sugestão vira a bolha com o check
    expect(within(faixa()).getByText("Padaria do bairro. Precisa de mais?")).toBeInTheDocument();
    expect(checks()).toHaveLength(1);
    semBotao("Usar esta resposta");
  });

  it("dúvida sem sugestão: 'Isso já é a minha resposta' confirma a própria mensagem, que sai da faixa", async () => {
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "duvida", fala: "Me conta o que vocês vendem.", fonte: "cerebro" });
    enviar("não sei explicar direito");
    await soltar();
    expect(within(faixa()).getByText("não sei explicar direito")).toBeInTheDocument();
    fireEvent.click(botao("Isso já é a minha resposta"));
    expect(respostas()["empresa_oferta"]).toBe("não sei explicar direito");
    expect(within(faixa()).queryByText("não sei explicar direito")).toBeNull();
    expect(checks()).toHaveLength(1);
  });

  it("síntese e 'Editar antes': enviado igual, confirma sem IA; mudado, passa pela leitura", async () => {
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "sintese", fala: "Posso usar assim?", sugestao: "Padaria e confeitaria", fonte: "lovable" });
    enviar("as duas");
    await soltar();
    fireEvent.click(botao("Editar antes"));
    expect(entrada()).toHaveValue("Padaria e confeitaria");
    enviar("Padaria e confeitaria");
    expect(ajudar).toHaveBeenCalledTimes(1);
    expect(respostas()["empresa_oferta"]).toBe("Padaria e confeitaria");

    // na pergunta seguinte, o texto mudado vai ao servidor
    await passar(20000);
    proxima({ ok: true, tipo: "sintese", fala: "Posso usar assim?", sugestao: "Famílias do bairro", fonte: "cerebro" });
    enviar("isso");
    await soltar();
    fireEvent.click(botao("Editar antes"));
    proxima({ ok: true, tipo: "resposta" });
    enviar("Famílias do bairro e escritórios");
    expect(ajudar).toHaveBeenCalledTimes(3);
    await soltar();
    expect(respostas()["cliente_ideal"]).toBe("Famílias do bairro e escritórios");
  });

  it("B1: a síntese tem só 'Usar esta resposta' e 'Editar antes': o 'sim' que a gerou não vira resposta", async () => {
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "sintese", fala: "Posso usar assim?", sugestao: "Padaria e confeitaria", fonte: "cerebro" });
    enviar("sim");
    await soltar();
    expect(botao("Usar esta resposta")).toBeInTheDocument();
    expect(botao("Editar antes")).toBeInTheDocument();
    semBotao("Isso já é a minha resposta");
    // a dúvida que respondeu a mensagem continua com ela
    proxima({ ok: true, tipo: "duvida", fala: "Me conta o que vocês vendem.", fonte: "cerebro" });
    enviar("não sei");
    await soltar();
    expect(botao("Isso já é a minha resposta")).toBeInTheDocument();
  });

  it("falha: a mensagem fica pendente; 'Tentar de novo' pede de novo e 'Usar como resposta' confirma", async () => {
    montar();
    await passar(20000);
    ajudar.mockRejectedValueOnce(new Error("rede"));
    enviar("Somos uma oficina");
    await soltar();
    expect(screen.getByText(FALA_PENDENTE)).toBeInTheDocument();
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    proxima({ ok: false, erro: "ia_indisponivel" });
    fireEvent.click(botao("Tentar de novo"));
    expect(ajudar).toHaveBeenCalledTimes(2);
    expect(ajudar.mock.calls[1]![0].texto).toBe("Somos uma oficina");
    await soltar();
    expect(screen.getByText(FALA_PENDENTE)).toBeInTheDocument();
    fireEvent.click(botao("Usar como resposta"));
    expect(respostas()["empresa_oferta"]).toBe("Somos uma oficina");
    expect(checks()).toHaveLength(1);
  });

  it("o prazo do navegador vence: vira pendente, e a resposta atrasada não muda nada", async () => {
    montar();
    await passar(20000);
    const resolver = adiada();
    enviar("Somos uma oficina");
    await passar(PRAZO_NAVEGADOR_CONVERSA_MS.enviar + 40);
    expect(screen.getByText(FALA_PENDENTE)).toBeInTheDocument();
    await resolver({ ok: true, tipo: "resposta" });
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    expect(screen.getByText(FALA_PENDENTE)).toBeInTheDocument();
  });

  it("'Não entendi': explicando, depois a explicação na faixa; na falha, a explicação fixa", async () => {
    montar();
    await passar(20000);
    const resolver = adiada();
    fireEvent.click(botao("Não entendi"));
    expect(ajudar.mock.calls[0]![0]).toMatchObject({ pedido: "explicar", texto: "", indice: 0 });
    expect(within(faixa()).getByText("A Nina está pensando")).toBeInTheDocument();
    expect(entrada()).toHaveAttribute("readonly");
    await resolver({ ok: true, tipo: "explicacao", fala: "Quero saber o nome e o que vocês vendem.", fonte: "cerebro" });
    expect(within(faixa()).getByText("Quero saber o nome e o que vocês vendem.")).toBeInTheDocument();
    expect(botao("Ainda não entendi")).toBeInTheDocument();
    proxima({ ok: false, erro: "falha" });
    fireEvent.click(botao("Ainda não entendi"));
    await soltar();
    expect(within(faixa()).getByText(EXPLICACOES_FIXAS.empresa_oferta)).toBeInTheDocument();
  });

  it("a resposta que não é da variante do pedido conta como falha (o explicar que volta 'resposta')", async () => {
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "resposta" });
    fireEvent.click(botao("Não entendi"));
    await soltar();
    expect(within(faixa()).getByText(EXPLICACOES_FIXAS.empresa_oferta)).toBeInTheDocument();
    expect(respostas()["empresa_oferta"]).toBeUndefined();
  });
});

describe("as trocas e o sem_acesso (2.2 e 2.3)", () => {
  it("6 trocas sem aceitar sozinho: a frase depois da 6ª, envio direto a pendente sem 'Tentar de novo' e a explicação fixa", async () => {
    montar();
    await passar(20000);
    for (let i = 1; i <= 6; i++) {
      proxima({ ok: true, tipo: "duvida", fala: `Dúvida número ${i}`, fonte: "cerebro" });
      enviar(`mensagem ${i}`);
      await soltar();
    }
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    expect(within(faixa()).getByText(FRASE_SEGUIR)).toBeInTheDocument();
    // o balão da 6ª ainda tem a ação dele
    expect(botao("Isso já é a minha resposta")).toBeInTheDocument();
    enviar("mensagem 7");
    expect(ajudar).toHaveBeenCalledTimes(6);
    expect(screen.getByText(FALA_PENDENTE_SEM_IA)).toBeInTheDocument();
    semBotao("Tentar de novo");
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    fireEvent.click(botao(/não entendi/i));
    expect(ajudar).toHaveBeenCalledTimes(6);
    expect(within(faixa()).getByText(EXPLICACOES_FIXAS.empresa_oferta)).toBeInTheDocument();
    // a mensagem 7 virou fala da ajuda e voltou para a caixa vazia
    expect(entrada()).toHaveValue("mensagem 7");
  });

  it("sem_acesso: a recusa da ajuda das etapas, só 'Usar como resposta', e a ajuda desligada nesta aba", async () => {
    montar();
    await passar(20000);
    proxima({ ok: false, erro: "sem_acesso" });
    enviar("Somos uma oficina");
    await soltar();
    expect(screen.getByText("Só o admin configura a Nina. Peça ao admin para seguir daqui.")).toBeInTheDocument();
    semBotao("Tentar de novo");
    fireEvent.click(botao("Usar como resposta"));
    expect(respostas()["empresa_oferta"]).toBe("Somos uma oficina");
    await passar(20000);
    enviar("Famílias");
    expect(ajudar).toHaveBeenCalledTimes(1);
    expect(respostas()["cliente_ideal"]).toBeUndefined();
    fireEvent.click(botao(/não entendi/i));
    expect(ajudar).toHaveBeenCalledTimes(1);
    expect(within(faixa()).getByText(EXPLICACOES_FIXAS.cliente_ideal)).toBeInTheDocument();
  });
});

describe("B2: a ajuda sem IA por falta do cérebro volta ao reabrir a etapa", () => {
  it("sem_ia desliga a ajuda nesta etapa; arrumado o cérebro e reaberta a conversa, ela volta a ler", async () => {
    const tela = montar();
    await passar(20000);
    proxima({ ok: false, erro: "sem_ia" });
    enviar("Somos uma oficina");
    await soltar();
    expect(screen.getByText("Agora eu não consigo ler por aqui. É a sua resposta?")).toBeInTheDocument();
    // na mesma etapa, a ajuda fica sem IA: a mensagem seguinte não vai ao servidor
    enviar("Somos uma oficina mecânica");
    expect(ajudar).toHaveBeenCalledTimes(1);
    // a pessoa volta ao cérebro, arruma a chave e reabre a conversa
    tela.unmount();
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "resposta" });
    enviar("Somos uma oficina");
    expect(ajudar).toHaveBeenCalledTimes(2);
    await soltar();
    expect(respostas()["empresa_oferta"]).toBe("Somos uma oficina");
  });

  it("o sem_acesso continua desligando a ajuda na aba, mesmo reaberta a etapa", async () => {
    const tela = montar();
    await passar(20000);
    proxima({ ok: false, erro: "sem_acesso" });
    enviar("Somos uma oficina");
    await soltar();
    tela.unmount();
    montar();
    await passar(20000);
    enviar("Somos uma oficina");
    expect(ajudar).toHaveBeenCalledTimes(1);
  });
});

describe("o rascunho (2.3)", () => {
  it("pensando e pendente guardam a mensagem; o texto da caixa vence; a síntese guarda a sugestão", async () => {
    montar();
    await passar(20000);
    const resolver = adiada();
    enviar("Somos uma oficina");
    await soltar();
    expect(lerEstadoOnboarding().conversa.rascunho).toEqual({ campo: "empresa_oferta", texto: "Somos uma oficina" });
    await resolver({ ok: false, erro: "demorou" });
    expect(lerEstadoOnboarding().conversa.rascunho?.texto).toBe("Somos uma oficina");
    fireEvent.change(entrada(), { target: { value: "outro texto" } });
    await soltar();
    expect(lerEstadoOnboarding().conversa.rascunho?.texto).toBe("outro texto");
    fireEvent.change(entrada(), { target: { value: "" } });
    await soltar();
    expect(lerEstadoOnboarding().conversa.rascunho?.texto).toBe("Somos uma oficina");
    // a síntese: a sugestão é o texto de recuperação
    proxima({ ok: true, tipo: "sintese", fala: "Posso usar assim?", sugestao: "Oficina mecânica", fonte: "cerebro" });
    enviar("isso");
    await soltar();
    expect(lerEstadoOnboarding().conversa.rascunho?.texto).toBe("Oficina mecânica");
  });

  it("recarregada a página, o texto de recuperação volta na caixa e passa pela leitura", async () => {
    gravarRespostas(0, { campo: "empresa_oferta", texto: "Oficina mecânica" });
    montar();
    await passar(20000);
    expect(entrada()).toHaveValue("Oficina mecânica");
    proxima({ ok: true, tipo: "resposta" });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    expect(ajudar).toHaveBeenCalledTimes(1);
    await soltar();
    expect(respostas()["empresa_oferta"]).toBe("Oficina mecânica");
  });

  it("'Não entendi' a partir da pendente: a mensagem volta para a caixa vazia; com outro texto, a caixa vence", async () => {
    montar();
    await passar(20000);
    ajudar.mockRejectedValueOnce(new Error("rede"));
    enviar("Somos uma oficina");
    await soltar();
    proxima({ ok: true, tipo: "explicacao", fala: "Explico de novo.", fonte: "cerebro" });
    fireEvent.click(botao(/não entendi/i));
    expect(entrada()).toHaveValue("Somos uma oficina");
    await soltar();
    expect(within(faixa()).getByText("Somos uma oficina")).toBeInTheDocument();

    ajudar.mockRejectedValueOnce(new Error("rede"));
    enviar("Outra mensagem");
    await soltar();
    fireEvent.change(entrada(), { target: { value: "texto meu" } });
    proxima({ ok: true, tipo: "explicacao", fala: "Mais uma vez.", fonte: "cerebro" });
    fireEvent.click(botao(/não entendi/i));
    expect(entrada()).toHaveValue("texto meu");
  });
});

describe("nenhuma ação apaga o que a pessoa escreveu (2.2)", () => {
  it("com outro texto na caixa, a ação avisa e põe o foco nela", async () => {
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "duvida", fala: "Assim?", sugestao: "Oficina", fonte: "cerebro" });
    enviar("oficina, precisa mais?");
    await soltar();
    fireEvent.change(entrada(), { target: { value: "estou escrevendo" } });
    fireEvent.click(botao("Usar esta resposta"));
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    expect(screen.getByText(AVISO_TEXTO_NA_CAIXA)).toBeInTheDocument();
    expect(entrada()).toHaveFocus();
    expect(entrada()).toHaveValue("estou escrevendo");
    fireEvent.click(botao("Editar antes"));
    expect(entrada()).toHaveValue("estou escrevendo");
    // com o mesmo texto da ação, ela roda
    fireEvent.change(entrada(), { target: { value: "Oficina" } });
    fireEvent.click(botao("Usar esta resposta"));
    expect(respostas()["empresa_oferta"]).toBe("Oficina");
  });

  it("A1: 'Tentar de novo' com outro texto na caixa não roda: avisa e o texto novo fica", async () => {
    montar();
    await passar(20000);
    ajudar.mockRejectedValueOnce(new Error("rede"));
    enviar("Somos uma oficina");
    await soltar();
    fireEvent.change(entrada(), { target: { value: "na verdade, somos uma padaria" } });
    proxima({ ok: true, tipo: "resposta" });
    fireEvent.click(botao("Tentar de novo"));
    await soltar();
    expect(ajudar).toHaveBeenCalledTimes(1);
    expect(screen.getByText(AVISO_TEXTO_NA_CAIXA)).toBeInTheDocument();
    expect(entrada()).toHaveFocus();
    expect(entrada()).toHaveValue("na verdade, somos uma padaria");
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    // com o mesmo texto da mensagem na caixa, ele roda (a confirmação não apaga nada da pessoa)
    fireEvent.change(entrada(), { target: { value: "Somos uma oficina" } });
    fireEvent.click(botao("Tentar de novo"));
    expect(ajudar).toHaveBeenCalledTimes(2);
    await soltar();
    expect(respostas()["empresa_oferta"]).toBe("Somos uma oficina");
  });

  it("A1: um texto que entrou na caixa durante o pensando não some com a confirmação: a decisão volta para a pessoa", async () => {
    const confirmar = vi.fn<OpcoesConversaComAjuda["confirmar"]>(() => 1);
    const limparCaixa = vi.fn();
    const opcoes = (naCaixa: string): OpcoesConversaComAjuda => ({
      conta: "membro-1",
      servidor: { ajudar },
      q: 0,
      podeResponder: true,
      naCaixa,
      chipAtivo: () => null,
      confirmar,
      porNaCaixa: vi.fn(),
      limparCaixa,
      focarCaixa: vi.fn(),
      travado: () => false,
      aoMexer: vi.fn(),
    });
    const h = renderHook((naCaixa: string) => useConversaComAjuda(opcoes(naCaixa)), { initialProps: "Somos uma oficina" });
    const resolver = adiada();
    act(() => h.result.current.enviar("Somos uma oficina"));
    expect(h.result.current.vez.fase).toBe("pensando");
    // um texto chega à caixa com a Nina lendo (um ditado, o setter do campo): a resposta não o apaga
    h.rerender("texto que entrou depois");
    await resolver({ ok: true, tipo: "resposta" });
    expect(confirmar).not.toHaveBeenCalled();
    expect(h.result.current.vez).toMatchObject({ fase: "pendente", m: "Somos uma oficina" });
    // com a caixa de volta vazia (ou com o mesmo texto), a resposta confirma
    h.rerender("");
    const outra = adiada();
    act(() => h.result.current.tentarDeNovo());
    await outra({ ok: true, tipo: "resposta" });
    expect(confirmar).toHaveBeenCalledWith("Somos uma oficina", true);
  });

  it("clique duplo no 'Usar como resposta' confirma uma vez só", async () => {
    montar();
    await passar(20000);
    ajudar.mockRejectedValueOnce(new Error("rede"));
    enviar("Somos uma oficina");
    await soltar();
    const usar = botao("Usar como resposta");
    fireEvent.click(usar);
    fireEvent.click(usar);
    expect(screen.getByRole("log").querySelectorAll('[data-de="eu"]')).toHaveLength(1);
    expect(checks()).toHaveLength(1);
  });
});

describe("as ações velhas (conta, q, p, geracao)", () => {
  it("a resposta de um pedido de outra conta não muda nada", async () => {
    const tela = montar();
    await passar(20000);
    const resolver = adiada();
    enviar("Somos uma oficina");
    contaAtual = "membro-2";
    tela.rerenderizar();
    await resolver({ ok: true, tipo: "resposta" });
    expect(respostas()["empresa_oferta"]).toBeUndefined();
  });

  it("A4: trocar de conta no pensando: a conta nova começa com a pergunta aberta, sem herdar o pedido", async () => {
    const tela = montar();
    await passar(20000);
    const resolver = adiada();
    enviar("Somos uma oficina");
    expect(entrada()).toHaveAttribute("readonly");
    contaAtual = "membro-2";
    tela.rerenderizar();
    expect(entrada()).not.toHaveAttribute("readonly");
    expect(botao(/não entendi/i)).not.toHaveAttribute("aria-disabled");
    expect(screen.queryByText("pensando…")).toBeNull();
    await resolver({ ok: true, tipo: "resposta" });
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    // a conta nova envia normalmente
    proxima({ ok: true, tipo: "resposta" });
    enviar("Padaria do bairro");
    expect(ajudar).toHaveBeenCalledTimes(2);
    expect(ajudar.mock.calls[1]![0]).toMatchObject({ conta: "membro-2", texto: "Padaria do bairro" });
    await soltar();
    expect(respostas()["empresa_oferta"]).toBe("Padaria do bairro");
  });

  it("A4: trocar de conta com uma mensagem pendente: a conta nova não herda o pendente", async () => {
    const tela = montar();
    await passar(20000);
    ajudar.mockRejectedValueOnce(new Error("rede"));
    enviar("Somos uma oficina");
    await soltar();
    expect(botao("Usar como resposta")).toBeInTheDocument();
    contaAtual = "membro-2";
    tela.rerenderizar();
    semBotao("Usar como resposta");
    semBotao("Tentar de novo");
  });

  it("A6: a conta some por um instante e volta a mesma, com um pedido no ar: a pergunta volta aberta e a caixa não trava", async () => {
    const tela = montar();
    await passar(20000);
    const resolver = adiada();
    enviar("Somos uma oficina");
    expect(entrada()).toHaveAttribute("readonly");
    contaAtual = null;
    tela.rerenderizar();
    contaAtual = "membro-1";
    tela.rerenderizar();
    // o pedido de antes da troca não vale mais: ele não volta como "pensando"
    expect(entrada()).not.toHaveAttribute("readonly");
    expect(screen.queryByText("pensando…")).toBeNull();
    expect(botao(/não entendi/i)).not.toHaveAttribute("aria-disabled");
    await resolver({ ok: true, tipo: "resposta" });
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    expect(entrada()).not.toHaveAttribute("readonly");
    // e a mesma conta segue enviando
    proxima({ ok: true, tipo: "resposta" });
    enviar("Padaria do bairro");
    expect(ajudar).toHaveBeenCalledTimes(2);
    await soltar();
    expect(respostas()["empresa_oferta"]).toBe("Padaria do bairro");
  });

  it("A6: conta A → conta B → conta A, com um pedido e com uma mensagem pendente: a conta A não reencontra o estado velho", async () => {
    const tela = montar();
    await passar(20000);
    const resolver = adiada();
    enviar("Somos uma oficina");
    contaAtual = "membro-2";
    tela.rerenderizar();
    contaAtual = "membro-1";
    tela.rerenderizar();
    expect(entrada()).not.toHaveAttribute("readonly");
    expect(screen.queryByText("pensando…")).toBeNull();
    await resolver({ ok: true, tipo: "resposta" });
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    // a mensagem pendente da conta A também não volta depois de passar pela B
    ajudar.mockRejectedValueOnce(new Error("rede"));
    enviar("Padaria do bairro");
    await soltar();
    expect(botao("Usar como resposta")).toBeInTheDocument();
    contaAtual = "membro-2";
    tela.rerenderizar();
    contaAtual = "membro-1";
    tela.rerenderizar();
    semBotao("Usar como resposta");
    semBotao("Tentar de novo");
    proxima({ ok: true, tipo: "resposta" });
    enviar("Oficina mecânica");
    await soltar();
    expect(respostas()["empresa_oferta"]).toBe("Oficina mecânica");
  });

  it("A4: com o servidor e ainda sem a conta, o envio espera (não vira resposta sem a leitura)", async () => {
    contaAtual = null;
    const tela = montar();
    await passar(20000);
    enviar("Somos uma oficina");
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    expect(ajudar).not.toHaveBeenCalled();
    expect(entrada()).toHaveValue("Somos uma oficina");
    expect(screen.getByRole("button", { name: "Enviar resposta" })).toBeDisabled();
    // a conta chega: o mesmo texto vai para a leitura
    contaAtual = "membro-1";
    tela.rerenderizar();
    proxima({ ok: true, tipo: "resposta" });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    expect(ajudar).toHaveBeenCalledTimes(1);
    await soltar();
    expect(respostas()["empresa_oferta"]).toBe("Somos uma oficina");
  });

  it("desmontar no meio: a resposta que chega depois é ignorada", async () => {
    const tela = montar();
    await passar(20000);
    const resolver = adiada();
    enviar("Somos uma oficina");
    tela.unmount();
    await resolver({ ok: true, tipo: "resposta" });
    expect(respostas()["empresa_oferta"]).toBeUndefined();
  });

  it("a resposta de um pedido anterior ao Desfazer não vale para a pergunta que voltou", async () => {
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "resposta" });
    enviar("Somos uma oficina");
    await soltar();
    await passar(20000);
    fireEvent.click(botao("Desfazer"));
    const resolver = adiada();
    enviar("Somos uma oficina mecânica");
    // a pessoa escreve de novo e a resposta chega com outra geração
    await resolver({ ok: true, tipo: "duvida", fala: "Quero mais detalhes.", fonte: "cerebro" });
    expect(within(faixa()).getByText("Quero mais detalhes.")).toBeInTheDocument();
  });

  it("o balão de uma ajuda velha não tem ação: só o do último pedido", async () => {
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "duvida", fala: "Primeira", sugestao: "A", fonte: "cerebro" });
    enviar("primeira mensagem");
    await soltar();
    proxima({ ok: true, tipo: "duvida", fala: "Segunda", sugestao: "B", fonte: "cerebro" });
    enviar("segunda mensagem");
    await soltar();
    expect(screen.getAllByRole("button", { name: "Usar esta resposta" })).toHaveLength(1);
    fireEvent.click(botao("Usar esta resposta"));
    expect(respostas()["empresa_oferta"]).toBe("B");
  });
});

describe("o chip do tom (2.2)", () => {
  it("o texto exato do chip confirma sem IA; com texto a mais, passa pela leitura", async () => {
    gravarRespostas(6);
    montar();
    await passar(20000);
    const chip = ROTEIRO[6]!.sugestoes![0]!;
    fireEvent.click(botao(chip.rotulo));
    fireEvent.keyDown(entrada(), { key: "Enter" });
    expect(ajudar).not.toHaveBeenCalled();
    expect(respostas()["tom_voz"]).toBe(chip.texto);
    await passar(20000);
    const chipH = ROTEIRO[7]!.sugestoes![0]!;
    fireEvent.click(botao(chipH.rotulo));
    fireEvent.change(entrada(), { target: { value: `${chipH.texto}\nMenos nos feriados.` } });
    proxima({ ok: true, tipo: "resposta" });
    fireEvent.keyDown(entrada(), { key: "Enter" });
    expect(ajudar).toHaveBeenCalledTimes(1);
  });
});

describe("o Desfazer (2.4)", () => {
  it("nas duas origens: restaura a pergunta com o texto na caixa e apaga a resposta", async () => {
    gravarRespostas(1);
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "duvida", fala: "Assim?", sugestao: "Famílias", fonte: "cerebro" });
    enviar("famílias, serve?");
    await soltar();
    fireEvent.click(botao("Usar esta resposta"));
    expect(respostas()["cliente_ideal"]).toBe("Famílias");
    await passar(20000);
    expect(screen.getByText(ROTEIRO[2]!.pergunta)).toBeInTheDocument();
    fireEvent.click(botao("Desfazer"));
    expect(respostas()["cliente_ideal"]).toBeUndefined();
    expect(respostas()["empresa_oferta"]).toBe("Resposta 1");
    expect(screen.queryByText(ROTEIRO[2]!.pergunta)).toBeNull();
    expect(screen.getByText("Pergunta 2 de 8")).toBeInTheDocument();
    expect(entrada()).toHaveValue("Famílias");
    // a ajuda de antes fica
    expect(within(faixa()).getByText("famílias, serve?")).toBeInTheDocument();
    semBotao("Desfazer");
  });

  it("some quando a pessoa começa a escrever a próxima resposta", async () => {
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "resposta" });
    enviar("Oficina");
    await soltar();
    await passar(20000);
    expect(botao("Desfazer")).toBeInTheDocument();
    fireEvent.change(entrada(), { target: { value: "c" } });
    semBotao("Desfazer");
  });

  it("na última pergunta, cancela o resumo e volta da conversa completa; montar e editar o invalidam", async () => {
    gravarRespostas(7);
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "resposta" });
    enviar("Segunda a sexta");
    await soltar();
    // no meio da fala do resumo
    await passar(1200);
    fireEvent.click(botao("Desfazer"));
    await passar(20000);
    expect(screen.queryByText(RESUMO_ABRE)).toBeNull();
    expect(screen.getByText("Pergunta 8 de 8")).toBeInTheDocument();
    expect(entrada()).toHaveValue("Segunda a sexta");
    expect(respostas()["horario"]).toBeUndefined();

    // de novo, agora até o fim: abrir uma linha do resumo tira o Desfazer
    proxima({ ok: true, tipo: "resposta" });
    enviar("Segunda a sexta");
    await soltar();
    await passar(20000);
    expect(botao("Desfazer")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Alterar Tom de voz/ }));
    semBotao("Desfazer");
  });

  it("o montar o invalida antes de ler as respostas", async () => {
    gravarRespostas(7);
    montar();
    await passar(20000);
    proxima({ ok: true, tipo: "resposta" });
    enviar("Segunda a sexta");
    await soltar();
    await passar(20000);
    expect(botao("Desfazer")).toBeInTheDocument();
    fireEvent.click(botao(/Pode montar/));
    semBotao("Desfazer");
    await soltar();
    expect(salvarContexto).toHaveBeenCalledWith(expect.objectContaining({ horario: "Segunda a sexta" }));
  });
});

describe("o Melhorar da caixa (#18) e do resumo (#17)", () => {
  function melhorarDevolve(texto: string) {
    melhorarTexto.mockImplementation(async (e) => ({ ok: true, texto, dica: null, fonte: "cerebro", geracao: e.geracao }) as SaidaMelhorar);
  }

  it("a varinha da caixa pede o tipo resposta_onboarding com o campo da pergunta e a conta", async () => {
    montar({ comMelhorar: true });
    await passar(20000);
    melhorarDevolve("Somos uma oficina mecânica de bairro.");
    fireEvent.change(entrada(), { target: { value: "somos uma oficina mecanica de bairro" } });
    fireEvent.click(botao("Melhorar meu texto"));
    await soltar();
    expect(melhorarTexto).toHaveBeenCalledWith(
      expect.objectContaining({ conta: "membro-1", tipo: "resposta_onboarding", campo: "empresa_oferta", limite: 2000 }),
    );
  });

  it("com a Nina melhorando, o enviar, o 'Não entendi' e o Desfazer esperam a escolha", async () => {
    gravarRespostas(1);
    montar({ comMelhorar: true });
    await passar(20000);
    proxima({ ok: true, tipo: "resposta" });
    enviar("Famílias do bairro");
    await soltar();
    await passar(20000);
    // a próxima pergunta: a Nina melhorando um texto (que não chega)
    melhorarTexto.mockImplementation(() => new Promise(() => {}));
    fireEvent.change(entrada(), { target: { value: "escritorios e comercio da regiao" } });
    fireEvent.click(botao("Melhorar meu texto"));
    await soltar();
    fireEvent.keyDown(entrada(), { key: "Enter" });
    fireEvent.click(botao(/não entendi/i));
    expect(ajudar).toHaveBeenCalledTimes(1);
  });

  it("em prova, o 'Desfazer' da anterior e as ações dos balões pedem a escolha", async () => {
    montar({ comMelhorar: true });
    await passar(20000);
    proxima({ ok: true, tipo: "duvida", fala: "Assim?", sugestao: "Oficina", fonte: "cerebro" });
    enviar("oficina, serve?");
    await soltar();
    melhorarDevolve("Uma oficina mecânica no centro.");
    fireEvent.change(entrada(), { target: { value: "uma oficina mecanica no centro" } });
    fireEvent.click(botao("Melhorar meu texto"));
    await passar(5000);
    expect(screen.getByRole("button", { name: "Manter" })).toBeInTheDocument();
    fireEvent.click(botao("Usar esta resposta"));
    expect(respostas()["empresa_oferta"]).toBeUndefined();
    expect(screen.getByRole("button", { name: "Manter" })).toHaveFocus();
    // o rascunho continua com o texto da pessoa
    expect(lerEstadoOnboarding().conversa.rascunho?.texto).toBe("uma oficina mecanica no centro");
  });

  it("o editor do resumo tem a varinha, e o Salvar espera a escolha", async () => {
    gravarRespostas(8);
    montar({ comMelhorar: true });
    await passar(20000);
    fireEvent.click(screen.getByRole("button", { name: /^Alterar Preço/ }));
    await passar(200);
    const editor = screen.getByRole("textbox", { name: "Preço" });
    melhorarDevolve("A partir de cem reais por pacote.");
    fireEvent.change(editor, { target: { value: "a partir de cem reais por pacote" } });
    fireEvent.click(botao("Melhorar"));
    await passar(5000);
    expect(melhorarTexto).toHaveBeenCalledWith(expect.objectContaining({ tipo: "resposta_onboarding", campo: "preco" }));
    fireEvent.click(botao("Salvar"));
    expect(respostas()["preco"]).toBe("Resposta 3");
    fireEvent.click(botao("Manter"));
    fireEvent.click(botao("Salvar"));
    expect(respostas()["preco"]).toBe("A partir de cem reais por pacote.");
  });
});

describe("os segredos da tela no Melhorar do onboarding (5.2)", () => {
  it("o valor exato de um campo de segredo na entrada ou na saída recusa como 'segredo'", async () => {
    const campoSegredo = document.createElement("input");
    campoSegredo.type = "password";
    campoSegredo.value = "minha-chave-curta";
    campoSegredo.dataset["testeSegredo"] = "";
    document.body.appendChild(campoSegredo);
    const base = vi.fn<MelhorarTexto>(async (e) => ({ ok: true, texto: "texto novo", dica: null, fonte: "cerebro", geracao: e.geracao }));
    const m = melhorarSemSegredosDaTela(base);
    const entradaBase = { conta: "c", tipo: "resposta_onboarding" as const, limite: 2000, campo: "preco" as const, geracao: 3 };
    expect(await m({ ...entradaBase, texto: "a chave é minha-chave-curta" })).toEqual({ ok: false, erro: "segredo", geracao: 3 });
    expect(base).not.toHaveBeenCalled();
    base.mockResolvedValueOnce({ ok: true, texto: "use minha-chave-curta", dica: null, fonte: "cerebro", geracao: 3 });
    expect(await m({ ...entradaBase, texto: "um texto limpo" })).toEqual({ ok: false, erro: "segredo", geracao: 3 });
    expect(await m({ ...entradaBase, texto: "um texto limpo" })).toMatchObject({ ok: true, texto: "texto novo" });
  });

  it("na conversa, o segredo na mensagem vira '[chave apagada]' antes da bolha e do pedido", async () => {
    montar();
    await passar(20000);
    const campoSegredo = document.createElement("input");
    campoSegredo.type = "password";
    campoSegredo.value = "minha-chave-curta";
    campoSegredo.dataset["testeSegredo"] = "";
    document.body.appendChild(campoSegredo);
    proxima({ ok: true, tipo: "resposta" });
    enviar("Somos a oficina minha-chave-curta");
    expect(ajudar.mock.calls[0]![0].texto).toBe("Somos a oficina [chave apagada]");
    await soltar();
    expect(respostas()["empresa_oferta"]).toBe("Somos a oficina [chave apagada]");
  });
});
