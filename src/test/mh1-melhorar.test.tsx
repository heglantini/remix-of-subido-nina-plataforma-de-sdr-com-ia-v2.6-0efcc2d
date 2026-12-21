import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useMemo, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProvedorDitado, type TranscreverDitado } from "@/components/ditado";
import {
  AVISO_CANCELADO,
  AVISO_FALHA,
  AVISO_MUDOU,
  AVISO_SEGREDO,
  AVISO_TETO,
  GrupoMelhorar,
  NOTA_SEM_MUDANCA,
  PEDIDO_DE_ESCOLHA,
  ROTULO_LOVABLE,
  conferirSaida,
  contarNome,
  mesmoTexto,
  prazoDoNavegadorMs,
  semChavesDuplasNovas,
  useGrupoMelhorar,
  type EntradaMelhorar,
  type MelhorarTexto,
  type SaidaMelhorar,
} from "@/components/melhorar";
import { AreaTexto } from "@/components/subido";
import { saudacaoDoAgente } from "@/features/mensageria/ligacoes/contexto";

import { instalarMicrofone, tirarMicrofone } from "./microfone-falso";

// O "Melhorar" nos campos de texto (spec, seção 3): a máquina de estados
// do campo (tabela 3.2), o candidato à parte (nada passa ao pai antes da escolha), o grupo do formulário
// (3.3), a vez com o Ditar e o Esc (3.4), os segredos (5.2), a validação do campo e os prazos, com uma
// função de servidor falsa no ProvedorDitado.

const MEU = "oi td bem, vendo curso online pra quem quer emagrecer";
const DA_NINA = "Oi, tudo bem? Vendemos um curso online para quem quer emagrecer.";
const DE_NOVO = "Oi! Tudo bem? Temos um curso online para quem quer emagrecer.";

let melhorarTexto: ReturnType<typeof vi.fn<MelhorarTexto>>;

const certo = (texto: string, extra: Partial<Extract<SaidaMelhorar, { ok: true }>> = {}) =>
  (e: EntradaMelhorar): Promise<SaidaMelhorar> =>
    Promise.resolve({ ok: true, texto, dica: null, fonte: "cerebro", geracao: e.geracao, ...extra });

beforeEach(() => {
  vi.useFakeTimers();
  melhorarTexto = vi.fn<MelhorarTexto>(certo(DA_NINA));
  instalarMicrofone();
});

afterEach(() => {
  cleanup();
  tirarMicrofone();
  vi.useRealTimers();
});

async function esvaziar() {
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
}

async function passar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** O pai guarda o valor; a saída mostra o que ele tem (o candidato nunca deve chegar aqui antes da escolha). */
function Campo({
  inicial = MEU,
  rotulo = "Notas",
  chave,
  desligado = false,
  validar,
  ditar = false,
  limite,
  aoConfirmar,
}: {
  inicial?: string;
  rotulo?: string;
  chave?: string;
  desligado?: boolean;
  validar?: (c: string, o: string) => boolean;
  ditar?: boolean;
  limite?: number;
  aoConfirmar?: (c: string) => void;
}) {
  const [valor, setValor] = useState(inicial);
  return (
    <>
      <AreaTexto
        id={`campo-${rotulo}`}
        rotulo={rotulo}
        value={valor}
        disabled={desligado}
        maxCaracteres={limite}
        ditar={ditar}
        melhorar={{ tipo: "observacao", chave, validar, aoConfirmar, limite: limite ?? 2000 }}
        onChange={(e) => setValor(e.target.value)}
      />
      <output data-testid={`pai-${rotulo}`}>{valor}</output>
      <button type="button" onClick={() => setValor((v) => `${v} (mudou por fora)`)}>
        Mudar {rotulo} por fora
      </button>
    </>
  );
}

function comMelhorar(ui: ReactNode, { transcrever }: { transcrever?: TranscreverDitado } = {}) {
  const servico = { conta: "conta-1", melhorarTexto };
  return render(
    <ProvedorDitado melhorar={servico} transcrever={transcrever}>
      {ui}
    </ProvedorDitado>,
  );
}

const area = (nome = "Notas") => screen.getByRole("textbox", { name: nome }) as HTMLTextAreaElement;
const pai = (nome = "Notas") => screen.getByTestId(`pai-${nome}`).textContent;
const botaoMelhorar = (dentro: HTMLElement = document.body) =>
  within(dentro).getByRole("button", { name: "Melhorar" });
const manter = () => screen.getByRole("button", { name: "Manter" });
const voltar = () => screen.getByRole("button", { name: "Voltar ao meu texto" });
const cancelarMelhora = () => screen.getByRole("button", { name: "Cancelar a melhora do texto" });
const linha = () => document.querySelector<HTMLElement>("[data-melhorar-linha]");

/** Pede a melhora e deixa a resposta chegar (a animação ainda roda). */
async function pedir(botao: HTMLElement = botaoMelhorar()) {
  fireEvent.mouseDown(botao);
  fireEvent.click(botao);
  await esvaziar();
}

/** Pede e espera a animação acabar: o texto fica em prova. */
async function melhorarAteAProva(botao?: HTMLElement) {
  await pedir(botao);
  await passar(5000);
}

/* ---------------- as regras puras ---------------- */

describe("as regras do Melhorar", () => {
  it("o prazo do navegador: 15 s até 1.000 letras, 23 s acima", () => {
    expect(prazoDoNavegadorMs("a".repeat(1000))).toBe(15_000);
    expect(prazoDoNavegadorMs("a".repeat(1001))).toBe(23_000);
  });

  it("o {nome} conta igual ao da saudação do agente", () => {
    for (const t of ["Oi {nome}, tudo bem?", "Oi { NOME }!", "Oi {nome} e {Nome}", "Oi, tudo bem?", "{nomes}"]) {
      const doAgente = (saudacaoDoAgente(t, "Zuleica").match(/Zuleica/g) ?? []).length;
      expect(contarNome(t), t).toBe(doAgente);
    }
  });

  it("nenhum {{ ou }} novo", () => {
    expect(semChavesDuplasNovas("Oi {{1}}", "Oi {{1}}")).toBe(true);
    expect(semChavesDuplasNovas("Oi {{1}}", "Oi")).toBe(false);
    expect(semChavesDuplasNovas("Oi", "Oi }}")).toBe(true);
  });

  it("a saída presa ao pedido: geração, limite, dica, fonte e segredo", () => {
    const base = { geracao: 3, limite: 50, origem: "texto da pessoa" };
    const ok = { ok: true as const, texto: "Texto melhorado.", dica: null, fonte: "cerebro" as const, geracao: 3 };
    expect(conferirSaida(ok, base)).toMatchObject({ ok: true });
    expect(conferirSaida({ ...ok, geracao: 2 }, base)).toEqual({ ok: false, erro: "falha" });
    expect(conferirSaida({ ...ok, texto: "x".repeat(51) }, base)).toEqual({ ok: false, erro: "falha" });
    expect(conferirSaida({ ...ok, texto: "   " }, base)).toEqual({ ok: false, erro: "falha" });
    expect(conferirSaida({ ...ok, dica: "d".repeat(161) }, base)).toEqual({ ok: false, erro: "falha" });
    expect(conferirSaida({ ...ok, fonte: "outra" as never }, base)).toEqual({ ok: false, erro: "falha" });
    expect(conferirSaida({ ...ok, texto: "Chave sk-abcdefghijklmnopqrstuvwxyz123456" }, { ...base, limite: 200 })).toEqual({
      ok: false,
      erro: "segredo",
    });
    expect(conferirSaida(null, base)).toEqual({ ok: false, erro: "falha" });
    expect(conferirSaida({ ok: false, erro: "teto", geracao: 3 }, base)).toEqual({ ok: false, erro: "teto" });
  });
});

/* ---------------- a máquina de estados (tabela 3.2) ---------------- */

describe("Melhorar: o candidato fica à parte até a escolha", () => {
  it("sem `melhorar` no provedor, a varinha não aparece; sem `transcrever`, o Ditar não aparece", async () => {
    render(
      <ProvedorDitado transcrever={undefined}>
        <Campo ditar />
      </ProvedorDitado>,
    );
    await esvaziar();
    expect(screen.queryByRole("button", { name: "Melhorar" })).toBeNull();
    cleanup();
    comMelhorar(<Campo ditar />);
    await esvaziar();
    expect(botaoMelhorar()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ditar" })).toBeNull();
  });

  it("a varinha vale de 15 letras ao limite", async () => {
    comMelhorar(<Campo inicial="curto demais" limite={60} />);
    expect(botaoMelhorar()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(botaoMelhorar());
    expect(melhorarTexto).not.toHaveBeenCalled();
    fireEvent.change(area(), { target: { value: "agora tem quinze letras" } });
    expect(botaoMelhorar()).not.toHaveAttribute("aria-disabled");
    fireEvent.change(area(), { target: { value: "x".repeat(61) } });
    expect(botaoMelhorar()).toHaveAttribute("aria-disabled", "true");
  });

  it("livre → trabalhando → em prova: o campo mostra o candidato, o pai continua com o texto da pessoa", async () => {
    comMelhorar(<Campo />);
    await pedir();
    expect(melhorarTexto).toHaveBeenCalledWith({ conta: "conta-1", tipo: "observacao", texto: MEU, limite: 2000, geracao: 1 });
    expect(linha()).toHaveAttribute("data-estado", "trabalhando");
    expect(area()).toHaveAttribute("readonly");
    expect(botaoMelhorar()).toHaveAttribute("aria-busy", "true");
    await passar(5000);
    expect(linha()).toHaveAttribute("data-estado", "prova");
    expect(area()).toHaveValue(DA_NINA);
    expect(area()).not.toHaveAttribute("readonly");
    expect(pai()).toBe(MEU);
    expect(within(linha()!).getByText("Melhorado pela Nina")).toBeInTheDocument();
  });

  it("Manter: o onChange recebe o candidato, e o foco fica no campo com o cursor no fim", async () => {
    const aoConfirmar = vi.fn();
    comMelhorar(<Campo aoConfirmar={aoConfirmar} />);
    await melhorarAteAProva();
    fireEvent.click(manter());
    expect(pai()).toBe(DA_NINA);
    expect(area()).toHaveValue(DA_NINA);
    expect(aoConfirmar).toHaveBeenCalledWith(DA_NINA);
    expect(aoConfirmar).toHaveBeenCalledTimes(1);
    expect(linha()).toBeNull();
    expect(document.activeElement).toBe(area());
    expect(area().selectionStart).toBe(DA_NINA.length);
  });

  it("Voltar ao meu texto: o candidato some e nada muda no pai", async () => {
    comMelhorar(<Campo />);
    await melhorarAteAProva();
    fireEvent.click(voltar());
    await esvaziar();
    expect(area()).toHaveValue(MEU);
    expect(pai()).toBe(MEU);
    expect(linha()).toBeNull();
    expect(document.activeElement).toBe(area());
  });

  it("a edição da pessoa sobre o candidato passa ao pai e tira o campo da prova", async () => {
    comMelhorar(<Campo />);
    await melhorarAteAProva();
    fireEvent.change(area(), { target: { value: `${DA_NINA} Até amanhã.` } });
    expect(pai()).toBe(`${DA_NINA} Até amanhã.`);
    expect(linha()).toBeNull();
  });

  it("Ctrl+Z e Cmd+Z (sem Shift) em prova viram o Voltar; Ctrl+Shift+Z, não", async () => {
    comMelhorar(<Campo />);
    await melhorarAteAProva();
    fireEvent.keyDown(area(), { key: "z", ctrlKey: true, shiftKey: true });
    expect(linha()).toHaveAttribute("data-estado", "prova");
    const ev = fireEvent.keyDown(area(), { key: "z", ctrlKey: true });
    expect(ev).toBe(false);
    await esvaziar();
    expect(area()).toHaveValue(MEU);
    await melhorarAteAProva();
    fireEvent.keyDown(area(), { key: "Z", metaKey: true });
    await esvaziar();
    expect(area()).toHaveValue(MEU);
  });

  it("o desfazer pelo menu (beforeinput historyUndo) em prova também é o Voltar", async () => {
    comMelhorar(<Campo />);
    await melhorarAteAProva();
    const ev = new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true });
    act(() => {
      area().dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    await esvaziar();
    expect(area()).toHaveValue(MEU);
    expect(pai()).toBe(MEU);
  });

  it("Esc e Cancelar no trabalho voltam ao livre sem mudar nada; em prova, o Esc fica com a tela", async () => {
    const naTela = vi.fn();
    comMelhorar(
      <div onKeyDown={(e) => e.key === "Escape" && naTela()}>
        <Campo />
      </div>,
    );
    await pedir();
    fireEvent.keyDown(area(), { key: "Escape" });
    expect(naTela).not.toHaveBeenCalled();
    expect(area()).toHaveValue(MEU);
    expect(linha()).toHaveTextContent(AVISO_CANCELADO);
    await passar(5000);
    expect(area()).toHaveValue(MEU);

    await pedir();
    fireEvent.click(cancelarMelhora());
    expect(area()).toHaveValue(MEU);
    expect(linha()).toHaveTextContent(AVISO_CANCELADO);

    await melhorarAteAProva();
    fireEvent.keyDown(area(), { key: "Escape" });
    expect(naTela).toHaveBeenCalledTimes(1);
    expect(linha()).toHaveAttribute("data-estado", "prova");
  });

  it("cancelar depois de a resposta chegar (no meio da animação) também não muda nada", async () => {
    comMelhorar(<Campo />);
    await pedir();
    await passar(400);
    expect(area()).toHaveValue(DA_NINA);
    fireEvent.click(cancelarMelhora());
    expect(area()).toHaveValue(MEU);
    expect(pai()).toBe(MEU);
    expect(linha()).toHaveTextContent(AVISO_CANCELADO);
    await passar(5000);
    expect(area()).toHaveValue(MEU);
    expect(screen.queryByRole("button", { name: "Manter" })).toBeNull();
  });

  it("falha e teto: o aviso aparece e o texto fica como estava", async () => {
    melhorarTexto.mockImplementationOnce(async (e) => ({ ok: false, erro: "ia_indisponivel", geracao: e.geracao }));
    comMelhorar(<Campo />);
    await pedir();
    expect(screen.getByRole("alert")).toHaveTextContent(AVISO_FALHA);
    expect(area()).toHaveValue(MEU);
    melhorarTexto.mockImplementationOnce(async (e) => ({ ok: false, erro: "teto_membro", geracao: e.geracao }));
    await pedir();
    expect(screen.getByRole("alert")).toHaveTextContent(AVISO_TETO);
    melhorarTexto.mockRejectedValueOnce(new Error("rede"));
    await pedir();
    expect(screen.getByRole("alert")).toHaveTextContent(AVISO_FALHA);
    expect(pai()).toBe(MEU);
  });

  it("o mesmo texto de volta: a Nina diz que já está claro, sem prova", async () => {
    melhorarTexto.mockImplementationOnce(certo(`  ${MEU} `));
    comMelhorar(<Campo />);
    await pedir();
    expect(linha()).toHaveTextContent(NOTA_SEM_MUDANCA);
    expect(screen.queryByRole("button", { name: "Manter" })).toBeNull();
  });

  it("C1: só a quebra de linha mudou: é mudança, e o texto vai à prova", async () => {
    // os espaços das pontas e os repetidos dentro da linha não contam; a quebra de linha conta
    expect(mesmoTexto("  Oi,   tudo bem? ", "Oi, tudo bem?")).toBe(true);
    expect(mesmoTexto("Oi.\r\nTudo bem?", "Oi.\nTudo bem?")).toBe(true);
    expect(mesmoTexto("Oi. \nTudo bem?", "Oi.\nTudo bem?")).toBe(true);
    expect(mesmoTexto("Oi.\nTudo bem?", "Oi. Tudo bem?")).toBe(false);
    expect(mesmoTexto("Oi.\n\nTudo bem?", "Oi.\nTudo bem?")).toBe(false);
    const juntas = "Primeira frase. Segunda frase.";
    const separadas = "Primeira frase.\n\nSegunda frase.";
    melhorarTexto.mockImplementationOnce(certo(separadas));
    comMelhorar(<Campo inicial={juntas} />);
    await melhorarAteAProva();
    expect(linha()).not.toHaveTextContent(NOTA_SEM_MUDANCA);
    expect(area()).toHaveValue(separadas);
    fireEvent.click(manter());
    expect(pai()).toBe(separadas);
  });

  it("a dica e a fonte aparecem na linha em prova", async () => {
    melhorarTexto.mockImplementationOnce(certo(DA_NINA, { dica: "diga também a faixa de preço", fonte: "lovable" }));
    comMelhorar(<Campo />);
    await melhorarAteAProva();
    expect(linha()).toHaveTextContent("Dica: diga também a faixa de preço");
    expect(linha()).toHaveTextContent(ROTULO_LOVABLE);
  });

  it("o 2º Melhorar parte do candidato: falha e cancelado voltam ao candidato anterior; certo troca, e a base continua a da pessoa", async () => {
    comMelhorar(<Campo />);
    await melhorarAteAProva();

    melhorarTexto.mockImplementationOnce(async (e) => ({ ok: false, erro: "falha", geracao: e.geracao }));
    await pedir();
    expect(melhorarTexto).toHaveBeenLastCalledWith(expect.objectContaining({ texto: DA_NINA }));
    expect(linha()).toHaveAttribute("data-estado", "prova");
    expect(area()).toHaveValue(DA_NINA);

    melhorarTexto.mockImplementationOnce(certo(DE_NOVO));
    await pedir();
    fireEvent.keyDown(area(), { key: "Escape" });
    expect(linha()).toHaveAttribute("data-estado", "prova");
    expect(area()).toHaveValue(DA_NINA);

    melhorarTexto.mockImplementationOnce(certo(DE_NOVO));
    await melhorarAteAProva();
    expect(area()).toHaveValue(DE_NOVO);
    expect(pai()).toBe(MEU);
    fireEvent.click(voltar());
    await esvaziar();
    expect(area()).toHaveValue(MEU);
  });

  it("o valor do pai que muda por fora no trabalho ou na prova descarta, com o aviso", async () => {
    comMelhorar(<Campo />);
    await pedir();
    fireEvent.click(screen.getByRole("button", { name: "Mudar Notas por fora" }));
    expect(linha()).toHaveTextContent(AVISO_MUDOU);
    expect(area()).toHaveValue(`${MEU} (mudou por fora)`);
    await passar(5000);
    expect(area()).toHaveValue(`${MEU} (mudou por fora)`);

    await melhorarAteAProva();
    fireEvent.click(screen.getByRole("button", { name: "Mudar Notas por fora" }));
    expect(linha()).toHaveTextContent(AVISO_MUDOU);
    expect(area()).toHaveValue(`${MEU} (mudou por fora) (mudou por fora)`);
  });

  it("a troca de dono descarta em silêncio", async () => {
    function Troca() {
      const [dono, setDono] = useState("a");
      return (
        <>
          <Campo chave={dono} />
          <button type="button" onClick={() => setDono("b")}>
            Outro dono
          </button>
        </>
      );
    }
    comMelhorar(<Troca />);
    await melhorarAteAProva();
    fireEvent.click(screen.getByRole("button", { name: "Outro dono" }));
    expect(linha()).toBeNull();
    expect(area()).toHaveValue(MEU);
  });

  describe("A3: a conta entra na identidade do pedido e do candidato", () => {
    /** O provedor com a conta da tela: o teste troca a conta sem desmontar o campo. */
    function ComConta({ conta, children }: { conta: string; children: ReactNode }) {
      const servico = useMemo(() => ({ conta, melhorarTexto }), [conta]);
      return <ProvedorDitado melhorar={servico}>{children}</ProvedorDitado>;
    }

    it("a resposta que chega depois da troca de conta é ignorada; o campo fica livre com o texto da pessoa", async () => {
      let responder: (r: SaidaMelhorar) => void = () => {};
      melhorarTexto.mockImplementationOnce((e) => new Promise((ok) => (responder = (r) => ok({ ...r, geracao: e.geracao }))));
      const tela = render(<ComConta conta="conta-1"><Campo /></ComConta>);
      await pedir();
      expect(melhorarTexto).toHaveBeenCalledWith(expect.objectContaining({ conta: "conta-1" }));
      tela.rerender(<ComConta conta="conta-2"><Campo /></ComConta>);
      act(() => responder({ ok: true, texto: DA_NINA, dica: null, fonte: "cerebro", geracao: 0 }));
      await esvaziar();
      await passar(5000);
      expect(area()).toHaveValue(MEU);
      expect(screen.queryByRole("button", { name: "Manter" })).toBeNull();
      expect(area()).not.toHaveAttribute("readonly");
      // a conta nova pede de novo, com a conta dela
      await melhorarAteAProva();
      expect(melhorarTexto).toHaveBeenLastCalledWith(expect.objectContaining({ conta: "conta-2" }));
      expect(area()).toHaveValue(DA_NINA);
    });

    it("o candidato em prova some na troca de conta, sem passar ao pai", async () => {
      const tela = render(<ComConta conta="conta-1"><Campo /></ComConta>);
      await melhorarAteAProva();
      expect(area()).toHaveValue(DA_NINA);
      tela.rerender(<ComConta conta="conta-2"><Campo /></ComConta>);
      expect(area()).toHaveValue(MEU);
      expect(linha()).toBeNull();
      expect(pai()).toBe(MEU);
    });
  });

  it("o campo desligado pela tela descarta e sai do grupo", async () => {
    function Tela() {
      const grupo = useGrupoMelhorar();
      const [desligado, setDesligado] = useState(false);
      const [salvo, setSalvo] = useState(false);
      return (
        <GrupoMelhorar grupo={grupo}>
          <Campo desligado={desligado} />
          <button type="button" onClick={() => setDesligado(true)}>
            Desligar
          </button>
          <button type="button" onClick={() => !grupo.travar() && setSalvo(true)}>
            Salvar
          </button>
          {salvo ? <p>Salvo</p> : null}
        </GrupoMelhorar>
      );
    }
    comMelhorar(<Tela />);
    await melhorarAteAProva();
    fireEvent.click(screen.getByRole("button", { name: "Desligar" }));
    expect(linha()).toBeNull();
    expect(area()).toHaveValue(MEU);
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(screen.getByText("Salvo")).toBeInTheDocument();
  });

  it("B4: o só leitura segue a tela e o Melhorar: a tela que trava o campo no meio do trabalho o deixa travado", async () => {
    function Tela() {
      const [valor, setValor] = useState(MEU);
      const [travado, setTravado] = useState(false);
      return (
        <>
          <AreaTexto
            id="campo-Notas"
            rotulo="Notas"
            value={valor}
            readOnly={travado}
            melhorar={{ tipo: "observacao", limite: 2000 }}
            onChange={(e) => setValor(e.target.value)}
          />
          <button type="button" onClick={() => setTravado((t) => !t)}>
            Travar
          </button>
        </>
      );
    }
    melhorarTexto.mockImplementationOnce(() => new Promise(() => {}));
    comMelhorar(<Tela />);
    expect(area()).not.toHaveAttribute("readonly");
    await pedir();
    // trabalhando: só leitura pelo Melhorar
    expect(area()).toHaveAttribute("readonly");
    // a tela trava o campo (o Melhorar sai): o só leitura dela continua
    fireEvent.click(screen.getByRole("button", { name: "Travar" }));
    await esvaziar();
    expect(linha()).toBeNull();
    expect(area()).toHaveAttribute("readonly");
    // a tela solta: o campo volta a ser editável
    fireEvent.click(screen.getByRole("button", { name: "Travar" }));
    expect(area()).not.toHaveAttribute("readonly");
  });

  it("com movimento reduzido, o texto vai direto para a prova", async () => {
    const antes = window.matchMedia;
    window.matchMedia = ((q: string) => ({ ...antes(q), matches: q.includes("reduce") })) as typeof window.matchMedia;
    try {
      comMelhorar(<Campo />);
      await pedir();
      expect(linha()).toHaveAttribute("data-estado", "prova");
      expect(area()).toHaveValue(DA_NINA);
    } finally {
      window.matchMedia = antes;
    }
  });
});

/* ---------------- segredos, validação e prazos ---------------- */

describe("Melhorar: segredo, validação do campo e prazos", () => {
  it("segredo no texto: recusa antes do pedido, com o texto intacto", async () => {
    const comChave = "minha chave é sk-abcdefghijklmnopqrstuvwxyz123456 viu";
    comMelhorar(<Campo inicial={comChave} />);
    await pedir();
    expect(melhorarTexto).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(AVISO_SEGREDO);
    expect(area()).toHaveValue(comChave);
  });

  it("segredo no candidato ou na dica: recusa como segredo", async () => {
    melhorarTexto.mockImplementationOnce(certo("Use a chave sk-abcdefghijklmnopqrstuvwxyz123456 aqui."));
    comMelhorar(<Campo />);
    await pedir();
    expect(screen.getByRole("alert")).toHaveTextContent(AVISO_SEGREDO);
    expect(area()).toHaveValue(MEU);
    melhorarTexto.mockImplementationOnce(certo(DA_NINA, { dica: "cole a chave sk-abcdefghijklmnopqrstuvwxyz123456" }));
    await pedir();
    expect(screen.getByRole("alert")).toHaveTextContent(AVISO_SEGREDO);
    expect(area()).toHaveValue(MEU);
  });

  it("o candidato que não passa na validação do campo é falha", async () => {
    const validar = vi.fn(() => false);
    comMelhorar(<Campo validar={validar} />);
    await pedir();
    expect(validar).toHaveBeenCalledWith(DA_NINA, MEU);
    expect(screen.getByRole("alert")).toHaveTextContent(AVISO_FALHA);
    expect(area()).toHaveValue(MEU);
  });

  it("o candidato maior que o limite é falha", async () => {
    melhorarTexto.mockImplementationOnce(certo("x".repeat(70)));
    comMelhorar(<Campo limite={60} />);
    await pedir();
    expect(screen.getByRole("alert")).toHaveTextContent(AVISO_FALHA);
  });

  it("o prazo do navegador vence: falha; a resposta atrasada é ignorada", async () => {
    let responder: (r: SaidaMelhorar) => void = () => {};
    melhorarTexto.mockImplementationOnce(() => new Promise((ok) => (responder = ok)));
    comMelhorar(<Campo />);
    await pedir();
    await passar(15_000);
    expect(screen.getByRole("alert")).toHaveTextContent(AVISO_FALHA);
    act(() => responder({ ok: true, texto: DA_NINA, dica: null, fonte: "cerebro", geracao: 1 }));
    await esvaziar();
    await passar(5000);
    expect(area()).toHaveValue(MEU);
    expect(screen.queryByRole("button", { name: "Manter" })).toBeNull();
  });

  it("a resposta de um pedido cancelado não volta depois do pedido novo", async () => {
    const respostas: ((r: SaidaMelhorar) => void)[] = [];
    melhorarTexto.mockImplementation((e) => new Promise((ok) => respostas.push(() => ok({ ok: true, texto: e.geracao === 1 ? DE_NOVO : DA_NINA, dica: null, fonte: "cerebro", geracao: e.geracao }))));
    comMelhorar(<Campo />);
    await pedir();
    fireEvent.click(cancelarMelhora());
    await pedir();
    act(() => respostas[0]!({} as SaidaMelhorar));
    await esvaziar();
    act(() => respostas[1]!({} as SaidaMelhorar));
    await esvaziar();
    await passar(5000);
    expect(area()).toHaveValue(DA_NINA);
  });
});

/* ---------------- o grupo do formulário (3.3) ---------------- */

describe("Melhorar: o grupo segura as ações que gravam", () => {
  function Formulario({ aoSalvar }: { aoSalvar: () => void }) {
    const grupo = useGrupoMelhorar();
    return (
      <GrupoMelhorar grupo={grupo}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (grupo.travar()) return;
            aoSalvar();
          }}
        >
          <Campo rotulo="Um" />
          <Campo rotulo="Dois" />
          <button type="submit">Salvar</button>
        </form>
      </GrupoMelhorar>
    );
  }

  it("em prova, o Salvar não roda: o foco vai ao Manter, a linha pede a escolha e o leitor de tela ouve", async () => {
    const aoSalvar = vi.fn();
    comMelhorar(<Formulario aoSalvar={aoSalvar} />);
    const [, dois] = screen.getAllByRole("button", { name: "Melhorar" });
    await melhorarAteAProva(dois);
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(aoSalvar).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(manter());
    expect(linha()).toHaveAttribute("data-atencao");
    expect(within(linha()!).getByText("Escolha")).toBeInTheDocument();
    expect(screen.getAllByRole("status").some((s) => s.textContent === PEDIDO_DE_ESCOLHA)).toBe(true);
    // pelo Enter (o submit do formulário) também
    fireEvent.submit(area("Um").closest("form")!);
    expect(aoSalvar).not.toHaveBeenCalled();
    fireEvent.click(manter());
    expect(pai("Dois")).toBe(DA_NINA);
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(aoSalvar).toHaveBeenCalledTimes(1);
  });

  it("trabalhando, o Salvar leva o foco ao Cancelar", async () => {
    const aoSalvar = vi.fn();
    comMelhorar(<Formulario aoSalvar={aoSalvar} />);
    await pedir(screen.getAllByRole("button", { name: "Melhorar" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(aoSalvar).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(cancelarMelhora());
  });
});

/* ---------------- a vez, o Ditar e o Esc (3.4) ---------------- */

describe("Melhorar: a vez com o Ditar", () => {
  const transcrever = vi.fn<TranscreverDitado>(async () => ({ ok: true, texto: "e mais" }));

  async function ditarPor(botao: HTMLElement) {
    fireEvent.click(botao);
    await esvaziar();
    await passar(1500);
    fireEvent.click(botao);
    await esvaziar();
  }

  it("o Ditar em outro campo cancela o Melhorar trabalhando (volta ao estado de antes)", async () => {
    comMelhorar(
      <>
        <Campo rotulo="Um" />
        <Campo rotulo="Dois" ditar />
      </>,
      { transcrever },
    );
    await esvaziar();
    await pedir(screen.getAllByRole("button", { name: "Melhorar" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Ditar" }));
    await esvaziar();
    expect(area("Um")).toHaveValue(MEU);
    expect(screen.queryByText("A Nina está melhorando seu texto…")).toBeNull();
  });

  it("o Melhorar cancela o Ditar de outro campo; no mesmo campo, um desliga o outro", async () => {
    comMelhorar(
      <>
        <Campo rotulo="Um" ditar />
        <Campo rotulo="Dois" ditar />
      </>,
      { transcrever },
    );
    await esvaziar();
    const [ditarUm] = screen.getAllByRole("button", { name: "Ditar" });
    fireEvent.click(ditarUm!);
    await esvaziar();
    expect(ditarUm).toHaveAttribute("aria-pressed", "true");
    // ditando no campo Um: a varinha dele fica apagada
    const [melhorarUm, melhorarDois] = screen.getAllByRole("button", { name: "Melhorar" });
    expect(melhorarUm).toHaveAttribute("aria-disabled", "true");
    await pedir(melhorarDois);
    expect(ditarUm).toHaveAttribute("aria-pressed", "false");
    // a Nina trabalhando no campo Dois: o Ditar dele fica apagado
    const ditarDois = screen.getAllByRole("button", { name: "Ditar" })[1]!;
    expect(ditarDois).toHaveAttribute("aria-disabled", "true");
  });

  it("o Ditar em prova entra sobre o candidato e conta como edição (pelo setter com input)", async () => {
    comMelhorar(<Campo ditar />, { transcrever });
    await esvaziar();
    await melhorarAteAProva();
    await ditarPor(screen.getByRole("button", { name: "Ditar" }));
    expect(pai()).toBe(`${DA_NINA} e mais`);
    expect(linha()).toBeNull();
  });

  it("o Ditar em prova pelo insertText do navegador também conta como edição", async () => {
    const exec = vi.fn((comando: string, _ui: boolean, valor: string) => {
      const el = document.activeElement as HTMLTextAreaElement;
      el.setRangeText(valor, el.selectionStart, el.selectionEnd, "end");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return comando === "insertText";
    });
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    try {
      comMelhorar(<Campo ditar />, { transcrever });
      await esvaziar();
      await melhorarAteAProva();
      await ditarPor(screen.getByRole("button", { name: "Ditar" }));
      expect(exec).toHaveBeenCalled();
      expect(pai()).toBe(`${DA_NINA} e mais`);
      expect(linha()).toBeNull();
    } finally {
      delete (document as { execCommand?: unknown }).execCommand;
    }
  });
});
