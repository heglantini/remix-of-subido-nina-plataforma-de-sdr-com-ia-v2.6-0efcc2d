import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProvedorDitado, type TranscreverDitado } from "@/components/ditado";
import {
  AVISO_FALHA,
  PEDIDO_DE_ESCOLHA,
  type EntradaMelhorar,
  type MelhorarTexto,
  type SaidaMelhorar,
} from "@/components/melhorar";
import {
  TEXTO_PEDIDO_PADRAO,
  type ModeloPedidoTela,
  type PedidoDeLigacaoTela,
} from "@/features/mensageria/ligacoes/pedido-permissao";
import { Conversa } from "@/features/plataforma/chat/Conversa";
import { Ficha } from "@/features/plataforma/chat/Ficha";
import { CaixaEscrever } from "@/features/plataforma/comum/CaixaEscrever";
import { AbaFicha } from "@/features/plataforma/contatos/AbaFicha";
import { Ensinar } from "@/features/plataforma/contexto/Ensinar";
import { reiniciarContexto } from "@/features/plataforma/contexto/loja";
import { primeiroAlvo, Secao } from "@/features/plataforma/contexto/Secao";
import type { Alvo, GrupoId } from "@/features/plataforma/contexto/tipos";
import type { AcoesLigacoes } from "@/features/plataforma/dados/ligacoes";
import { limparDemoSaida } from "@/features/plataforma/dados/ligarSaida";
import {
  ServidorPedidoLigacaoContexto,
  type ServidorPedidoLigacao,
} from "@/features/plataforma/dados/pedidoLigacao";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { criarClienteFalso } from "@/features/plataforma/dados/testes/clienteFalso";
import {
  criarEstadoInicial,
  idContato,
  idConversa,
  type ChaveIA,
  type EstadoBase,
} from "@/features/plataforma/exemplo";
import { useExemplo } from "@/features/plataforma/exemplo/ProvedorExemplo";
import { GavetaLead } from "@/features/plataforma/kanban/GavetaLead";
import {
  contaDasObservacoes,
  encerrarObservacoes,
  gravarObservacoes,
  type GravacaoObservacoes,
  type SessaoObservacoes,
} from "@/features/plataforma/kanban/filaObservacoes";
import { EditorAgente } from "@/features/plataforma/ligacoes/EditorAgente";
import { PedidoPermissao } from "@/features/plataforma/ligacoes/PedidoPermissao";
import { camposPadrao } from "@/features/plataforma/ligacoes/tipos";
import { ProvedorPapel } from "@/features/plataforma/papel";

import { instalarMicrofone, tirarMicrofone } from "./microfone-falso";

// O "Melhorar" em cada campo da tabela 4.1 (spec): o tipo e o limite de
// cada um, a validação do candidato e as ações que pedem a escolha antes (3.3). A função de servidor é
// falsa; a máquina de estados do campo está em mh1-melhorar.test.tsx.

const navegar = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navegar,
}));

const AGORA = new Date("2026-10-30T17:45:00.000Z");
const MEU = "oi td bem, vendo curso online pra quem quer emagrecer";
const DA_NINA = "Oi, tudo bem? Vendemos um curso online para quem quer emagrecer.";

let melhorarTexto: ReturnType<typeof vi.fn<MelhorarTexto>>;
let transcrever: ReturnType<typeof vi.fn<TranscreverDitado>>;

const certo =
  (texto: string) =>
  (e: EntradaMelhorar): Promise<SaidaMelhorar> =>
    Promise.resolve({ ok: true, texto, dica: null, fonte: "cerebro", geracao: e.geracao });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.setSystemTime(AGORA);
  melhorarTexto = vi.fn<MelhorarTexto>(certo(DA_NINA));
  transcrever = vi.fn<TranscreverDitado>(async () => ({ ok: true, texto: "ditado de teste" }));
  instalarMicrofone();
  reiniciarContexto();
  limparDemoSaida();
});

afterEach(() => {
  cleanup();
  tirarMicrofone();
  vi.useRealTimers();
  reiniciarContexto();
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

const servico = () => ({ conta: "conta-1", melhorarTexto });

function Provedor({ children }: { children: ReactNode }) {
  return (
    <ProvedorDitado transcrever={transcrever} melhorar={servico()}>
      {children}
    </ProvedorDitado>
  );
}

function Exemplo({
  children,
  papel = "admin",
  estado,
}: {
  children: ReactNode;
  papel?: "admin" | "atendente";
  estado?: () => EstadoBase;
}) {
  return (
    <ProvedorPapel inicial={papel}>
      <ProvedorDados exemplo={estado ?? (() => criarEstadoInicial(AGORA))} progredirEnvios={false} relogio={() => AGORA}>
        <Provedor>{children}</Provedor>
      </ProvedorDados>
    </ProvedorPapel>
  );
}

/** O que o banco do exemplo tem nas observações do contato. */
function useObservacoes(contato: string, visto: { obs?: string | null | undefined }) {
  visto.obs = useExemplo().estado.contatos.find((c) => c.id === idContato(contato))?.observacoes;
}

const manter = () => screen.getByRole("button", { name: "Manter" });
const linhas = () => Array.from(document.querySelectorAll<HTMLElement>("[data-melhorar-linha]"));
const blocoDe = (campo: HTMLElement, seletor: string) => campo.closest<HTMLElement>(seletor)!;

/** Pede a melhora e espera a animação: o texto da Nina fica em prova. */
async function melhorarAteAProva(botao: HTMLElement) {
  fireEvent.mouseDown(botao);
  fireEvent.click(botao);
  await esvaziar();
  await passar(5000);
}

const escrever = (campo: HTMLElement, texto: string) => fireEvent.change(campo, { target: { value: texto } });

/** A última chamada à função falsa: o tipo, o limite e o texto que a tela mandou. */
const ultimoPedido = () => melhorarTexto.mock.calls.at(-1)![0];

/** A ação esbarrou na prova: o foco foi para o "Manter", a linha pisca e o leitor de tela ouve o pedido. */
function pediuAEscolha() {
  expect(manter()).toHaveFocus();
  expect(linhas().some((l) => l.dataset["estado"] === "prova" && l.dataset["atencao"])).toBe(true);
  expect(screen.getAllByRole("status").some((s) => s.textContent?.trim() === PEDIDO_DE_ESCOLHA)).toBe(true);
}

/* ---------------- #1 a #3: a caixa de escrever ---------------- */

describe("#1 a #3: a caixa de escrever da conversa", () => {
  function caixa() {
    const aoEnviar = vi.fn(() => ({ ok: true }) as never);
    render(
      <Provedor>
        <CaixaEscrever conversaId="cv-melhorar" aoEnviar={aoEnviar} destinatario="Ricardo" />
      </Provedor>,
    );
    const campo = screen.getByRole("textbox", { name: /^Mensagem/ }) as HTMLTextAreaElement;
    return { aoEnviar, campo };
  }

  it("a varinha redonda logo depois do Ditar; pede como mensagem_lead, até 4.000", async () => {
    const { campo } = caixa();
    await esvaziar();
    const varinha = screen.getByRole("button", { name: "Melhorar meu texto" });
    const ditar = screen.getByRole("button", { name: "Ditar" });
    expect(ditar.nextElementSibling).toBe(varinha);
    escrever(campo, MEU);
    await melhorarAteAProva(varinha);
    expect(ultimoPedido()).toMatchObject({ conta: "conta-1", tipo: "mensagem_lead", limite: 4_000, texto: MEU });
    expect(campo.value).toBe(DA_NINA);
  });

  it("em prova, o Enter, o enviar, o anexo e o microfone pedem a escolha; depois do Manter, o texto da Nina sai", async () => {
    const { aoEnviar, campo } = caixa();
    await esvaziar();
    escrever(campo, MEU);
    await melhorarAteAProva(screen.getByRole("button", { name: "Melhorar meu texto" }));

    act(() => campo.focus());
    fireEvent.keyDown(campo, { key: "Enter" });
    await esvaziar();
    expect(aoEnviar).not.toHaveBeenCalled();
    pediuAEscolha();

    act(() => campo.focus());
    fireEvent.click(screen.getByRole("button", { name: "Anexar imagem ou documento" }));
    expect(screen.queryByRole("menu")).toBeNull();
    pediuAEscolha();

    act(() => campo.focus());
    const mic = screen.getByRole("button", { name: /^Gravar áudio/ });
    fireEvent.pointerDown(mic);
    fireEvent.click(mic);
    await esvaziar();
    expect(screen.queryByRole("status", { name: /Gravando|Pedindo/ })).toBeNull();
    pediuAEscolha();

    fireEvent.click(manter());
    await esvaziar();
    expect(campo.value).toBe(DA_NINA);
    act(() => campo.focus());
    fireEvent.keyDown(campo, { key: "Enter" });
    await esvaziar();
    expect(aoEnviar).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(aoEnviar.mock.calls[0])).toContain(DA_NINA);
  });

  it("trocar de conversa com o texto em prova: o texto da Nina some, sem passar para a outra", async () => {
    function Trocavel() {
      const [conv, setConv] = useState("cv-a");
      return (
        <>
          <button type="button" onClick={() => setConv("cv-b")}>
            outra conversa
          </button>
          <CaixaEscrever conversaId={conv} aoEnviar={vi.fn()} destinatario="Ricardo" />
        </>
      );
    }
    render(
      <Provedor>
        <Trocavel />
      </Provedor>,
    );
    await esvaziar();
    const campo = screen.getByRole("textbox", { name: /^Mensagem/ }) as HTMLTextAreaElement;
    escrever(campo, MEU);
    await melhorarAteAProva(screen.getByRole("button", { name: "Melhorar meu texto" }));
    expect(campo.value).toBe(DA_NINA);
    fireEvent.click(screen.getByRole("button", { name: "outra conversa" }));
    await esvaziar();
    expect((screen.getByRole("textbox", { name: /^Mensagem/ }) as HTMLTextAreaElement).value).not.toContain(DA_NINA);
    expect(screen.queryByRole("button", { name: "Manter" })).toBeNull();
  });
});

/* ---------------- #4: as observações do Kanban ---------------- */

describe("#4: as observações da gaveta do lead", () => {
  it("sair do campo em prova grava o texto da pessoa; o Manter grava o da Nina, depois", async () => {
    const visto: { obs?: string | null | undefined } = {};
    function Espiao() {
      useObservacoes("fernando", visto);
      return null;
    }
    render(
      <Exemplo>
        <Espiao />
        <GavetaLead contatoId={idContato("fernando")} aoFechar={vi.fn()} />
      </Exemplo>,
    );
    await esvaziar();
    const obs = screen.getByRole("textbox", { name: "Observações da equipe" }) as HTMLTextAreaElement;
    act(() => obs.focus());
    escrever(obs, MEU);
    await melhorarAteAProva(within(blocoDe(obs, "section")).getByRole("button", { name: "Melhorar" }));
    expect(ultimoPedido()).toMatchObject({ tipo: "observacao", limite: 2_000, texto: MEU });
    expect(obs.value).toBe(DA_NINA);
    expect(visto.obs).not.toBe(DA_NINA);

    fireEvent.blur(obs);
    await esvaziar();
    expect(visto.obs).toBe(MEU);

    fireEvent.click(manter());
    await esvaziar();
    await esvaziar();
    expect(visto.obs).toBe(DA_NINA);
    expect(obs.value).toBe(DA_NINA);
  });
});

/* ---------------- #5: as observações da Ficha do Chat ---------------- */

describe("#5: as observações da Ficha", () => {
  it("em prova, o Salvar pede a escolha; depois do Manter, salva o texto da Nina", async () => {
    const visto: { obs?: string | null | undefined } = {};
    function Espiao() {
      useObservacoes("ricardo", visto);
      return null;
    }
    render(
      <Exemplo>
        <Espiao />
        <Ficha conversaId={idConversa("ricardo")} modo="coluna" aoFechar={vi.fn()} aoApagado={vi.fn()} avisar={vi.fn()} agora={AGORA.getTime()} />
      </Exemplo>,
    );
    await esvaziar();
    const obs = screen.getByRole("textbox", { name: "Observações da equipe" }) as HTMLTextAreaElement;
    escrever(obs, MEU);
    await melhorarAteAProva(screen.getByRole("button", { name: "Melhorar" }));
    expect(ultimoPedido()).toMatchObject({ tipo: "observacao", limite: 2_000 });

    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await esvaziar();
    pediuAEscolha();
    expect(visto.obs).not.toBe(DA_NINA);

    fireEvent.click(manter());
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await esvaziar();
    expect(visto.obs).toBe(DA_NINA);
  });
});

/* ---------------- #6: a Ficha em edição (Contatos) ---------------- */

describe("#6: a Ficha em edição", () => {
  it("em prova, o Salvar do formulário pede a escolha; nome e e-mail não têm o Melhorar", async () => {
    const visto: { obs?: string | null | undefined } = {};
    const aoEditar = vi.fn();
    function Espiao() {
      useObservacoes("juliana", visto);
      return null;
    }
    render(
      <Exemplo>
        <Espiao />
        <AbaFicha
          contatoId={idContato("juliana")}
          agora={AGORA.getTime()}
          irParaAba={vi.fn()}
          verNaConversa={vi.fn()}
          avisar={vi.fn()}
          editando
          aoEditar={aoEditar}
        />
      </Exemplo>,
    );
    await esvaziar();
    expect(screen.getAllByRole("button", { name: "Melhorar" })).toHaveLength(1);
    const obs = screen.getByRole("textbox", { name: "Observações da equipe" }) as HTMLTextAreaElement;
    escrever(obs, MEU);
    await melhorarAteAProva(within(blocoDe(obs, "[data-campo]")).getByRole("button", { name: "Melhorar" }));

    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await esvaziar();
    pediuAEscolha();
    expect(aoEditar).not.toHaveBeenCalled();

    fireEvent.click(manter());
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await esvaziar();
    await esvaziar();
    expect(visto.obs).toBe(DA_NINA);
  });
});

/* ---------------- #7 e #8: o Ligar ---------------- */

describe("#8: o objetivo da ligação", () => {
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
  const estado = (): EstadoBase => {
    const base = criarEstadoInicial(AGORA);
    return {
      ...base,
      conexao: { ...base.conexao!, gateway: "meta", oficial: true },
      chaves: [...base.chaves.filter((k) => k.finalidade !== "voz"), CHAVE_VOZ],
      configuracao: { ...base.configuracao, voz_id: "v1", voz_nome: "Voz" },
      ligacoes: { ativadaEm: AGORA.toISOString() },
    };
  };

  async function abrirLigar() {
    render(
      <Exemplo papel="atendente" estado={estado}>
        <Conversa conversaId={idConversa("ricardo")} fichaAberta={false} onAlternarFicha={() => {}} avisar={vi.fn()} />
      </Exemplo>,
    );
    await esvaziar();
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Ricardo Menezes" }));
    await esvaziar();
    const painel = document.querySelector<HTMLElement>("[data-lgr-painel]")!;
    const objetivo = within(painel).getByRole("textbox", { name: "Objetivo da ligação (opcional)" }) as HTMLTextAreaElement;
    return { painel, objetivo };
  }

  it("pede como objetivo_ligacao, até 500; acima disso, o texto da Nina é recusado e o da pessoa fica", async () => {
    const { objetivo } = await abrirLigar();
    escrever(objetivo, MEU);
    melhorarTexto.mockImplementation(certo(`${DA_NINA} ${"a".repeat(480)}`));
    await melhorarAteAProva(within(blocoDe(objetivo, "[data-campo]")).getByRole("button", { name: "Melhorar" }));
    expect(ultimoPedido()).toMatchObject({ tipo: "objetivo_ligacao", limite: 500 });
    expect(objetivo.value).toBe(MEU);
    expect(screen.queryByRole("button", { name: "Manter" })).toBeNull();
    expect(linhas().some((l) => l.textContent?.includes(AVISO_FALHA))).toBe(true);
  });

  it("em prova, a ação do pé (ligar ou pedir) pede a escolha", async () => {
    const { painel, objetivo } = await abrirLigar();
    escrever(objetivo, MEU);
    await melhorarAteAProva(within(blocoDe(objetivo, "[data-campo]")).getByRole("button", { name: "Melhorar" }));
    expect(objetivo.value).toBe(DA_NINA);
    const acao = painel.querySelector<HTMLButtonElement>("[class*=lgrPeAcoes] button");
    expect(acao).not.toBeNull();
    fireEvent.click(acao!);
    await esvaziar();
    pediuAEscolha();
  });
});

/* ---------------- #9: o texto padrão do pedido de permissão ---------------- */

describe("#9: o texto padrão do pedido de permissão", () => {
  function montar() {
    const modelo: ModeloPedidoTela = {
      estado: "aprovado",
      motivo: null,
      texto: TEXTO_PEDIDO_PADRAO,
      categoria: "utilidade",
      editarDeNovoEm: null,
    };
    const pedido: PedidoDeLigacaoTela = { texto: TEXTO_PEDIDO_PADRAO, doProduto: true, modelo, modeloDesatualizado: false };
    const servidor = {
      ler: vi.fn(async () => ({ ok: true, pedido })),
      salvar: vi.fn(async () => ({ ok: true, pedido })),
      enviarModelo: vi.fn(async () => ({ ok: true, pedido })),
    } as unknown as ServidorPedidoLigacao;
    const f = criarClienteFalso({ uid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ProvedorDados fonte="banco" cliente={f.cliente}>
          <ServidorPedidoLigacaoContexto.Provider value={servidor}>
            <Provedor>
              <PedidoPermissao avisar={vi.fn()} />
            </Provedor>
          </ServidorPedidoLigacaoContexto.Provider>
        </ProvedorDados>
      </QueryClientProvider>,
    );
    return servidor;
  }

  it("chaves duplas no texto da Nina: recusado, o texto da pessoa fica", async () => {
    montar();
    await esvaziar();
    await esvaziar();
    const campo = screen.getByRole("textbox", { name: "Texto padrão do pedido" }) as HTMLTextAreaElement;
    melhorarTexto.mockImplementation(certo("Oi {{1}}, podemos te ligar pelo WhatsApp? Toque em permitir."));
    await melhorarAteAProva(within(blocoDe(campo, "[data-campo]")).getByRole("button", { name: "Melhorar" }));
    expect(ultimoPedido()).toMatchObject({ tipo: "texto_permissao", limite: 1_024, texto: TEXTO_PEDIDO_PADRAO });
    expect(campo.value).toBe(TEXTO_PEDIDO_PADRAO);
    expect(screen.queryByRole("button", { name: "Manter" })).toBeNull();
  });

  it("em prova, o Salvar o texto pede a escolha; depois do Manter, salva o texto da Nina", async () => {
    const servidor = montar();
    await esvaziar();
    await esvaziar();
    const campo = screen.getByRole("textbox", { name: "Texto padrão do pedido" }) as HTMLTextAreaElement;
    escrever(campo, `${TEXTO_PEDIDO_PADRAO} Obrigado`);
    const NOVO = "Podemos te ligar pelo WhatsApp? Se puder, toque em permitir. Obrigado!";
    melhorarTexto.mockImplementation(certo(NOVO));
    await melhorarAteAProva(within(blocoDe(campo, "[data-campo]")).getByRole("button", { name: "Melhorar" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar o texto" }));
    await esvaziar();
    pediuAEscolha();
    expect(servidor.salvar).not.toHaveBeenCalled();

    fireEvent.click(manter());
    fireEvent.click(screen.getByRole("button", { name: "Salvar o texto" }));
    await esvaziar();
    expect(JSON.stringify(vi.mocked(servidor.salvar).mock.calls)).toContain(NOVO);
  });
});

/* ---------------- #10 a #13: o Contexto ---------------- */

describe("#10 a #13: o Contexto", () => {
  const montar = (ui: ReactNode, papel: "admin" | "atendente" = "admin") =>
    render(
      <ProvedorPapel inicial={papel}>
        <Provedor>{ui}</Provedor>
      </ProvedorPapel>,
    );

  function Tela({ grupo: g0, alvo: a0 }: { grupo: GrupoId; alvo?: Alvo }) {
    const [alvo, setAlvo] = useState<Alvo>(a0 ?? primeiroAlvo(g0));
    return <Secao grupo={g0} alvo={alvo} estreita={false} aoEscolher={setAlvo} aoTrocarGrupo={vi.fn()} aoVoltar={vi.fn()} />;
  }

  it("#10, Ensinar algo novo: em prova, o Mandar e o Enter pedem a escolha", async () => {
    const aoDescobrir = vi.fn();
    montar(<Ensinar aberto pensarMs={0} aoFechar={vi.fn()} aoDescobrir={aoDescobrir} aoAbrirAlvo={vi.fn()} />);
    await passar(10);
    const balao = screen.getByRole("dialog");
    const caixa = within(balao).getByRole("textbox", { name: "O que a Nina precisa saber" }) as HTMLTextAreaElement;
    escrever(caixa, MEU);
    await melhorarAteAProva(within(balao).getByRole("button", { name: "Melhorar meu texto" }));
    expect(ultimoPedido()).toMatchObject({ tipo: "contexto_ensinar", limite: 2_000 });
    expect(caixa.value).toBe(DA_NINA);

    fireEvent.click(within(balao).getByRole("button", { name: "Mandar para a Nina" }));
    await esvaziar();
    pediuAEscolha();
    act(() => caixa.focus());
    fireEvent.keyDown(caixa, { key: "Enter" });
    await esvaziar();
    pediuAEscolha();
    expect(caixa.value).toBe(DA_NINA);
  });

  it("#12, \"Conte algo novo\": em prova, o Mandar e o Enter pedem a escolha; o texto que passaria do limite do campo é recusado", async () => {
    montar(<Tela grupo="oferta" alvo="cliente_ideal" />);
    await esvaziar();
    const editor = document.querySelector<HTMLElement>("#ctx-editor")!;
    // fora da edição, só a caixa tem o Melhorar (a varinha redonda)
    expect(within(editor).queryAllByRole("button", { name: /^Melhorar/ })).toHaveLength(1);
    const caixa = within(editor).getByRole("textbox", { name: /Mandar para a Nina sobre/ }) as HTMLTextAreaElement;
    escrever(caixa, MEU);

    melhorarTexto.mockImplementation(certo("x".repeat(2_000)));
    await melhorarAteAProva(within(editor).getByRole("button", { name: "Melhorar meu texto" }));
    expect(ultimoPedido()).toMatchObject({ tipo: "contexto_ensinar", limite: 2_000 });
    expect(caixa.value).toBe(MEU);
    expect(screen.queryByRole("button", { name: "Manter" })).toBeNull();

    melhorarTexto.mockImplementation(certo(DA_NINA));
    await passar(5000);
    await melhorarAteAProva(within(editor).getByRole("button", { name: "Melhorar meu texto" }));
    expect(caixa.value).toBe(DA_NINA);
    fireEvent.click(within(editor).getByRole("button", { name: "Mandar para a Nina" }));
    await esvaziar();
    pediuAEscolha();
    act(() => caixa.focus());
    fireEvent.keyDown(caixa, { key: "Enter" });
    await esvaziar();
    pediuAEscolha();
    expect(caixa.value).toBe(DA_NINA);
  });

  it("#11, o texto do campo: pede como contexto_campo; em prova, o Salvar versão pede a escolha; o Terminar edição tira o texto da Nina", async () => {
    montar(<Tela grupo="oferta" alvo="cliente_ideal" />);
    await esvaziar();
    const editor = document.querySelector<HTMLElement>("#ctx-editor")!;
    fireEvent.click(within(editor).getByRole("button", { name: "Editar texto" }));
    await esvaziar();
    const texto = within(editor).getByRole("textbox", { name: /O que a Nina sabe sobre/ }) as HTMLTextAreaElement;
    escrever(texto, MEU);
    await melhorarAteAProva(within(editor).getByRole("button", { name: "Melhorar" }));
    expect(ultimoPedido()).toMatchObject({ tipo: "contexto_campo", limite: 2_000, texto: MEU });
    expect(texto.value).toBe(DA_NINA);
    // o contador conta o que está à vista
    expect(within(editor).getByText(`${DA_NINA.length} de 2.000 letras`)).toBeInTheDocument();

    fireEvent.click(within(editor).getByRole("button", { name: /^Salvar versão/ }));
    await esvaziar();
    pediuAEscolha();

    fireEvent.click(within(editor).getByRole("button", { name: "Terminar edição" }));
    await esvaziar();
    expect(screen.queryByRole("button", { name: "Manter" })).toBeNull();
    fireEvent.click(within(editor).getByRole("button", { name: "Editar texto" }));
    await esvaziar();
    expect((within(editor).getByRole("textbox", { name: /O que a Nina sabe sobre/ }) as HTMLTextAreaElement).value).toBe(MEU);
  });

  it("#11, o Manter passa o texto da Nina ao rascunho do campo", async () => {
    montar(<Tela grupo="oferta" alvo="cliente_ideal" />);
    await esvaziar();
    const editor = document.querySelector<HTMLElement>("#ctx-editor")!;
    fireEvent.click(within(editor).getByRole("button", { name: "Editar texto" }));
    await esvaziar();
    const texto = within(editor).getByRole("textbox", { name: /O que a Nina sabe sobre/ }) as HTMLTextAreaElement;
    escrever(texto, MEU);
    await melhorarAteAProva(within(editor).getByRole("button", { name: "Melhorar" }));
    fireEvent.click(manter());
    await esvaziar();
    fireEvent.click(within(editor).getByRole("button", { name: "Terminar edição" }));
    await esvaziar();
    fireEvent.click(within(editor).getByRole("button", { name: "Editar texto" }));
    await esvaziar();
    expect((within(editor).getByRole("textbox", { name: /O que a Nina sabe sobre/ }) as HTMLTextAreaElement).value).toBe(DA_NINA);
  });

  it("#13, a resposta de uma pergunta livre: pede como contexto_campo; a pergunta (uma linha) não tem o Melhorar", async () => {
    montar(<Tela grupo="livres" alvo="livre-novo" />);
    await esvaziar();
    const editor = document.querySelector<HTMLElement>("#ctx-editor")!;
    expect(within(editor).getAllByRole("button", { name: "Melhorar" })).toHaveLength(1);
    const resposta = within(editor).getByRole("textbox", { name: "Resposta" }) as HTMLTextAreaElement;
    escrever(resposta, MEU);
    const botao = within(blocoDe(resposta, "[class*=fCampo]")).getByRole("button", { name: "Melhorar" });
    await melhorarAteAProva(botao);
    expect(ultimoPedido()).toMatchObject({ tipo: "contexto_campo", limite: 2_000, texto: MEU });
    expect(resposta.value).toBe(DA_NINA);
    fireEvent.click(manter());
    await esvaziar();
    expect(resposta.value).toBe(DA_NINA);
  });

  it("o atendente só lê o Contexto: nenhum Melhorar", async () => {
    montar(<Tela grupo="oferta" alvo="cliente_ideal" />, "atendente");
    await esvaziar();
    expect(screen.queryAllByRole("button", { name: /^Melhorar/ })).toHaveLength(0);
  });
});

/* ---------------- #14 a #16: o agente de voz ---------------- */

describe("#14 a #16: o agente de voz", () => {
  const SAUDACAO = "Oi {nome}, aqui é a Nina da loja. Tudo bem com você?";

  function montar() {
    const acoes = {
      criarAgente: vi.fn(async () => ({ ok: true, id: "ag-1" })),
    } as unknown as AcoesLigacoes;
    render(
      <Provedor>
        <EditorAgente
          agente={null}
          inicial={{ ...camposPadrao(), nome: "Vendas", saudacao: SAUDACAO }}
          listarVozes={async () => ({ ok: true, vozes: [] }) as never}
          acoes={acoes}
          aoFechar={vi.fn()}
          aoTerminar={vi.fn()}
        />
      </Provedor>,
    );
    return acoes;
  }

  const campo = (nome: string) => screen.getByRole("textbox", { name: nome }) as HTMLTextAreaElement;
  const melhorarDe = (nome: string) => within(blocoDe(campo(nome), "[data-campo]")).getByRole("button", { name: "Melhorar" });

  it("Instruções, Regras próprias e Saudação têm o Melhorar, cada um com o seu tipo e limite; o nome não", async () => {
    montar();
    await esvaziar();
    expect(screen.getAllByRole("button", { name: "Melhorar" })).toHaveLength(2);
    expect(blocoDe(campo("Nome"), "[data-campo]").querySelector("[data-melhorar]")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Regras próprias/ }));
    await esvaziar();
    expect(screen.getAllByRole("button", { name: "Melhorar" })).toHaveLength(3);

    escrever(campo("Instruções"), MEU);
    await melhorarAteAProva(melhorarDe("Instruções"));
    expect(ultimoPedido()).toMatchObject({ tipo: "instrucoes_agente", limite: 4_000 });
    fireEvent.click(manter());

    escrever(campo("Quando este agente passa para a equipe"), MEU);
    await melhorarAteAProva(melhorarDe("Quando este agente passa para a equipe"));
    expect(ultimoPedido()).toMatchObject({ tipo: "passar_equipe_agente", limite: 2_000 });
    fireEvent.click(manter());

    melhorarTexto.mockImplementation(certo("Oi {nome}! Aqui é a Nina, da loja. Tudo bem?"));
    await melhorarAteAProva(melhorarDe("Saudação"));
    expect(ultimoPedido()).toMatchObject({ tipo: "saudacao_agente", limite: 300, texto: SAUDACAO });
  });

  it("a saudação: o texto da Nina sem o {nome} da pessoa é recusado", async () => {
    montar();
    await esvaziar();
    melhorarTexto.mockImplementation(certo("Olá! Aqui é a Nina, da loja. Tudo bem com você?"));
    await melhorarAteAProva(melhorarDe("Saudação"));
    expect(campo("Saudação").value).toBe(SAUDACAO);
    expect(screen.queryByRole("button", { name: "Manter" })).toBeNull();
    expect(linhas().some((l) => l.textContent?.includes(AVISO_FALHA))).toBe(true);
  });

  it("em prova, o Criar agente, a troca do uso e a troca das regras pedem a escolha; depois do Manter, salva o texto da Nina", async () => {
    const acoes = montar();
    await esvaziar();
    const NOVA = "Oi {nome}! Aqui é a Nina, da loja. Tudo bem?";
    melhorarTexto.mockImplementation(certo(NOVA));
    await melhorarAteAProva(melhorarDe("Saudação"));
    expect(campo("Saudação").value).toBe(NOVA);

    fireEvent.click(screen.getByRole("button", { name: "Criar agente" }));
    await esvaziar();
    pediuAEscolha();
    expect(acoes.criarAgente).not.toHaveBeenCalled();

    const receptiva = screen.getByRole("radio", { name: /Receptiva/ });
    const ativa = screen.getByRole("radio", { name: /Ativa/ });
    fireEvent.click(ativa);
    await esvaziar();
    pediuAEscolha();
    expect(receptiva).toBeChecked();

    fireEvent.click(screen.getByRole("radio", { name: /Regras próprias/ }));
    await esvaziar();
    pediuAEscolha();
    expect(screen.queryByRole("textbox", { name: "Quando este agente passa para a equipe" })).toBeNull();

    fireEvent.click(manter());
    fireEvent.click(screen.getByRole("button", { name: "Criar agente" }));
    await esvaziar();
    expect(acoes.criarAgente).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(acoes.criarAgente).mock.calls[0])).toContain(NOVA);
  });
});

/* ---------------- a fila das observações do Kanban ---------------- */

describe("a fila das gravações das observações", () => {
  /** A versão do registro (o `atualizado_em` do contato), no formato do banco. */
  const v = (s: number) => `2026-12-07T12:00:${String(s).padStart(2, "0")}.123456+00:00`;

  /** Uma gravação que só termina quando o teste mandar (com a versão nova do registro). */
  function gravador() {
    const pedidos: { valor: string | null; terminar: (ok: boolean, versao?: string | null) => void }[] = [];
    const gravar = vi.fn(
      (valor: string | null) =>
        new Promise<GravacaoObservacoes>((fim) => {
          pedidos.push({ valor, terminar: (ok, versao = null) => fim(ok ? { ok: true, versao } : { ok: false }) });
        }),
    );
    return { gravar, pedidos };
  }

  /** O pedido da tela: o que o banco tinha quando ela leu, e em que versão. */
  const tela = (
    banco: string | null,
    versao: string | null,
    gravar: ReturnType<typeof gravador>["gravar"],
    conta = "eu",
    sessao: SessaoObservacoes | null = null,
  ) => ({ conta, sessao, banco, versao, gravar });

  it("uma gravação por vez, na ordem pedida: o texto da pessoa e depois o da Nina", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    const a = gravarObservacoes(dono, "c1", MEU, tela(null, v(0), gravar));
    const b = gravarObservacoes(dono, "c1", DA_NINA, tela(null, v(0), gravar));
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual([MEU]);
    pedidos[0]!.terminar(true, v(1));
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual([MEU, DA_NINA]);
    pedidos[1]!.terminar(true, v(2));
    expect(await a).toBe(true);
    expect(await b).toBe(true);
  });

  it("o mesmo texto do último pedido não entra de novo; voltar ao texto do banco com outro na fila grava", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    void gravarObservacoes(dono, "c1", MEU, tela("antes", v(0), gravar));
    expect(await gravarObservacoes(dono, "c1", MEU, tela("antes", v(0), gravar))).toBeNull();
    void gravarObservacoes(dono, "c1", "antes", tela("antes", v(0), gravar));
    await esvaziar();
    pedidos[0]!.terminar(true, v(1));
    await esvaziar();
    pedidos[1]!.terminar(true, v(2));
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual([MEU, "antes"]);
  });

  it("sem releitura, o último confirmado vale; com o banco relido, vale o banco", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    const a = gravarObservacoes(dono, "c1", MEU, tela(null, v(0), gravar));
    await esvaziar();
    pedidos[0]!.terminar(true, v(1));
    await a;
    // a tela ainda mostra o banco de antes (null, na versão 0): o mesmo texto não grava de novo; voltar
    // a vazio grava
    expect(await gravarObservacoes(dono, "c1", MEU, tela(null, v(0), gravar))).toBeNull();
    void gravarObservacoes(dono, "c1", null, tela(null, v(0), gravar));
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual([MEU, null]);
    pedidos[1]!.terminar(true, v(2));
    await esvaziar();
    // a releitura da própria gravação (a mesma versão) vale
    expect(await gravarObservacoes(dono, "c1", null, tela(null, v(2), gravar))).toBeNull();
    // relido (outra pessoa gravou "outro", depois): vale o banco
    expect(await gravarObservacoes(dono, "c1", "outro", tela("outro", v(3), gravar))).toBeNull();
    expect(pedidos).toHaveLength(2);
  });

  it("A5: grava A, depois B; com a tela ainda mostrando A (uma releitura atrasada), voltar para A grava", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    const a = gravarObservacoes(dono, "c1", "A", tela("X", v(0), gravar));
    await esvaziar();
    pedidos[0]!.terminar(true, v(1));
    await a;
    const b = gravarObservacoes(dono, "c1", "B", tela("X", v(0), gravar));
    await esvaziar();
    pedidos[1]!.terminar(true, v(2));
    await b;
    // chega a releitura da gravação de A (atrasada): a tela mostra A, na versão de A, mas o banco tem B
    const volta = gravarObservacoes(dono, "c1", "A", tela("A", v(1), gravar));
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual(["A", "B", "A"]);
    pedidos[2]!.terminar(true, v(3));
    expect(await volta).toBe(true);
    // e o mesmo com a releitura de A chegando antes de B ser pedido
    const outro = {};
    const g = gravador();
    void gravarObservacoes(outro, "c1", "A", tela("X", v(0), g.gravar));
    await esvaziar();
    g.pedidos[0]!.terminar(true, v(1));
    await esvaziar();
    void gravarObservacoes(outro, "c1", "B", tela("A", v(1), g.gravar));
    await esvaziar();
    g.pedidos[1]!.terminar(true, v(2));
    await esvaziar();
    void gravarObservacoes(outro, "c1", "A", tela("A", v(1), g.gravar));
    await esvaziar();
    expect(g.pedidos.map((p) => p.valor)).toEqual(["A", "B", "A"]);
  });

  it("A7: grava A, depois B; outro membro restaura A e a tela relê A: gravar B de novo grava", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    const a = gravarObservacoes(dono, "c1", "A", tela("X", v(0), gravar));
    await esvaziar();
    pedidos[0]!.terminar(true, v(1));
    await a;
    const b = gravarObservacoes(dono, "c1", "B", tela("A", v(1), gravar));
    await esvaziar();
    pedidos[1]!.terminar(true, v(2));
    await b;
    // outro membro grava A de novo (versão 3), e a tela relê: o banco tem A, mais novo que a fila
    const deNovo = gravarObservacoes(dono, "c1", "B", tela("A", v(3), gravar));
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual(["A", "B", "B"]);
    pedidos[2]!.terminar(true, v(4));
    expect(await deNovo).toBe(true);
    // e, com a tela em A mais nova que a fila, salvar A não grava (o banco já tem A)
    const outro = {};
    const g = gravador();
    void gravarObservacoes(outro, "c1", "A", tela("X", v(0), g.gravar));
    await esvaziar();
    g.pedidos[0]!.terminar(true, v(1));
    await esvaziar();
    void gravarObservacoes(outro, "c1", "B", tela("A", v(1), g.gravar));
    await esvaziar();
    g.pedidos[1]!.terminar(true, v(2));
    await esvaziar();
    expect(await gravarObservacoes(outro, "c1", "A", tela("A", v(3), g.gravar))).toBeNull();
    expect(g.pedidos).toHaveLength(2);
  });

  it("sem versão (o modo exemplo, que não fica velho), vale a tela", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    const a = gravarObservacoes(dono, "c1", "A", tela("X", null, gravar));
    await esvaziar();
    pedidos[0]!.terminar(true, null);
    await a;
    // a tela já mostra A: não grava de novo; outra pessoa gravou B e a tela mostra B: voltar para A grava
    expect(await gravarObservacoes(dono, "c1", "A", tela("A", null, gravar))).toBeNull();
    void gravarObservacoes(dono, "c1", "A", tela("B", null, gravar));
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual(["A", "A"]);
  });

  it("depois de um erro, a próxima tentativa grava; cada camada de dados tem a sua fila", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    const a = gravarObservacoes(dono, "c1", MEU, tela(null, v(0), gravar));
    await esvaziar();
    pedidos[0]!.terminar(false);
    expect(await a).toBe(false);
    void gravarObservacoes(dono, "c1", MEU, tela(null, v(0), gravar));
    await esvaziar();
    expect(pedidos).toHaveLength(2);
    // outra camada (outro ProvedorDados): a fila começa vazia
    void gravarObservacoes({}, "c1", MEU, tela(null, v(0), gravar));
    await esvaziar();
    expect(pedidos).toHaveLength(3);
  });

  it("B5: trocar de conta tira da fila o que ainda não começou; a gravação em curso só termina", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    const a = gravarObservacoes(dono, "c1", MEU, tela(null, v(0), gravar));
    const b = gravarObservacoes(dono, "c1", DA_NINA, tela(null, v(0), gravar));
    await esvaziar();
    contaDasObservacoes(dono, "outra");
    expect(await b).toBeNull();
    pedidos[0]!.terminar(true, v(1));
    expect(await a).toBe(true);
    await esvaziar();
    // o texto da Nina, pedido pela conta anterior, nunca chega ao servidor
    expect(pedidos.map((p) => p.valor)).toEqual([MEU]);
    // a conta nova grava pela fila dela
    const c = gravarObservacoes(dono, "c1", DA_NINA, tela(MEU, v(1), gravar, "outra"));
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual([MEU, DA_NINA]);
    pedidos[1]!.terminar(true, v(2));
    expect(await c).toBe(true);
  });

  it("B5: o pedido de uma tela velha, da conta anterior, não entra na fila", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    contaDasObservacoes(dono, "eu");
    contaDasObservacoes(dono, "outra");
    expect(await gravarObservacoes(dono, "c1", MEU, tela(null, v(0), gravar))).toBeNull();
    await esvaziar();
    expect(pedidos).toHaveLength(0);
  });

  it("A8: a sessão troca antes de a tela reler a conta: o que não foi ao servidor sai da fila, sem gravar", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    let usuario: string | null = "eu";
    const sessao = vi.fn(async () => (usuario ? { usuario, token: `tk-${usuario}` } : null));
    const a = gravarObservacoes(dono, "c1", MEU, tela(null, v(0), gravar, "eu", sessao));
    const b = gravarObservacoes(dono, "c1", DA_NINA, tela(null, v(0), gravar, "eu", sessao));
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual([MEU]);
    // a gravação leva o token da sessão conferida, não o que o cliente ler depois
    expect(gravar).toHaveBeenLastCalledWith(MEU, "tk-eu");
    // outra aba entrou com outra conta: a sessão daqui já é dela, e a tela ainda não releu a conta
    usuario = "outra";
    pedidos[0]!.terminar(true, v(1));
    expect(await a).toBe(true);
    expect(await b).toBeNull();
    // um pedido novo da tela velha também não grava, nem sem sessão
    expect(await gravarObservacoes(dono, "c2", MEU, tela(null, v(0), gravar, "eu", sessao))).toBeNull();
    usuario = null;
    expect(await gravarObservacoes(dono, "c2", MEU, tela(null, v(0), gravar, "eu", sessao))).toBeNull();
    expect(pedidos.map((p) => p.valor)).toEqual([MEU]);
    // a sessão volta a ser desta conta: a fila não ficou presa
    usuario = "eu";
    const c = gravarObservacoes(dono, "c2", MEU, tela(null, v(0), gravar, "eu", sessao));
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual([MEU, MEU]);
    pedidos[1]!.terminar(true, v(2));
    expect(await c).toBe(true);
  });

  it("A8: o pedido que lia a sessão quando a conta trocou não vai ao servidor", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    type Sessao = { usuario: string; token: string } | null;
    let soltarSessao: (s: Sessao) => void = () => {};
    const sessao = () => new Promise<Sessao>((r) => (soltarSessao = r));
    contaDasObservacoes(dono, "eu");
    const a = gravarObservacoes(dono, "c1", MEU, tela(null, v(0), gravar, "eu", sessao));
    await esvaziar();
    contaDasObservacoes(dono, "outra");
    expect(await a).toBeNull();
    soltarSessao({ usuario: "eu", token: "tk-eu" });
    await esvaziar();
    expect(pedidos).toHaveLength(0);
  });

  it("A8: a casca encerra a fila (desmontou, ou a sessão trocou): o que não foi ao servidor sai, e nada entra até a conta voltar", async () => {
    const dono = {};
    const { gravar, pedidos } = gravador();
    contaDasObservacoes(dono, "eu");
    const a = gravarObservacoes(dono, "c1", MEU, tela(null, v(0), gravar));
    const b = gravarObservacoes(dono, "c1", DA_NINA, tela(null, v(0), gravar));
    await esvaziar();
    encerrarObservacoes(dono);
    expect(await b).toBeNull();
    // a gravação que já estava no servidor só termina
    pedidos[0]!.terminar(true, v(1));
    expect(await a).toBe(true);
    expect(await gravarObservacoes(dono, "c1", DA_NINA, tela(MEU, v(1), gravar))).toBeNull();
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual([MEU]);
    // a conta dita de novo (a casca montou de novo) reabre a fila
    contaDasObservacoes(dono, "eu");
    const c = gravarObservacoes(dono, "c1", DA_NINA, tela(MEU, v(1), gravar));
    await esvaziar();
    expect(pedidos.map((p) => p.valor)).toEqual([MEU, DA_NINA]);
    pedidos[1]!.terminar(true, v(2));
    expect(await c).toBe(true);
  });
});
