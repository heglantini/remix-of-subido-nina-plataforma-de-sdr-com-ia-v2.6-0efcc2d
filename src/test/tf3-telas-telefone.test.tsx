import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { AgenteParaLigar } from "@/features/mensageria/ligacoes/tipos";
import {
  msgLigarTelefone,
  msgLinha,
  textoDaRecusa,
} from "@/features/mensageria/telefone/mensagens";
import type {
  ResultadoAgentesParaLigar,
  ResultadoPermissaoDeLigar,
} from "@/features/mensageria/ligacoes/tipos";
import {
  FUNCOES_VELHAS,
  HORARIO_PADRAO,
  MENSAGEM_FUNCOES_VELHAS,
  NOME_NUMERO_NAO_CONFIRMADO,
  NOME_NUMERO_OCULTO,
  TELEFONE_INDISPONIVEL,
  type EstadoLigarTelefone,
  type EstadoLinha,
  type PendenciaLinha,
  type NumeroDoContato,
  type ResultadoAgentesNosCanais,
  type ResultadoEstadoLigarTelefone,
  type ResultadoLigarTelefone,
} from "@/features/mensageria/telefone/tipos";
import {
  AVISO_LIGAR_FORA_DO_TESTE,
  BotaoLigar,
  CHAVE_CANAL_LIGAR,
} from "@/features/plataforma/chat/BotaoLigar";
import { Conversa } from "@/features/plataforma/chat/Conversa";
import {
  motivoDoNumero,
  numeroPadrao,
  numeroParaLiberar,
  textoDaFalhaTelefone,
} from "@/features/plataforma/chat/LigarTelefone";
import { limparTentativasTelefone } from "@/features/plataforma/chat/tentativasTelefone";
import { LinhaLigacoes } from "@/features/plataforma/configuracao/LinhaLigacoes";
import {
  ServidorSaidaContexto,
  limparDemoSaida,
  type ServidorSaida,
} from "@/features/plataforma/dados/ligarSaida";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import {
  canalDaLinha,
  colunasDoHistorico,
  ligacaoDaLinha,
  respostaDoAtender,
  type LinhaLigacaoBanco,
} from "@/features/plataforma/dados/ligacoes";
import {
  CHAVES_TELEFONE,
  ServidorTelefoneContexto,
  canaisSemAtender,
  comAtender,
  criacaoIncertaDe,
  gemeoDe,
  intervaloDeReleitura,
  lidaLinha,
  prontoNoTelefone,
  semGemeoNoTelefone,
  sobrasDe,
  useLinhaTelefone,
  type AgenteNosCanaisTela,
  type ServidorTelefone,
} from "@/features/plataforma/dados/telefone";
import { opcoesEu } from "@/features/plataforma/dados/leituras";
import { criarClienteFalso } from "@/features/plataforma/dados/testes/clienteFalso";
import {
  criarEstadoInicial,
  idConversa,
  type ChaveIA,
  type EstadoBase,
} from "@/features/plataforma/exemplo";
import {
  ID_AGENTE_NINA,
  ID_AGENTE_RETORNO,
  reduzirLigacoes,
} from "@/features/plataforma/exemplo/ligacoes";
import { LIGACAO_TELEFONE_MS } from "@/features/plataforma/exemplo/ProvedorExemplo";
import {
  comTelefoneExemplo,
  dentroDoHorarioExemplo,
  estadoLinhaExemplo,
  operarTelefoneNoExemplo,
  type TelefoneExemplo,
} from "@/features/plataforma/exemplo/telefone";
import { areaPorId } from "@/features/plataforma/areas";
import { TEXTO_CLIPE, nomeDoLink } from "@/features/onboarding/clipes";
import { TelaLigacoes } from "@/features/plataforma/ligacoes";
import { CartaoLinha, useControleLinha } from "@/features/plataforma/ligacoes/Linha";
import {
  aberturaEntrada,
  aberturaSaida,
  CAMINHO_PADRAO,
  desvioZadarma,
  montarFormulario,
  rascunhoVazio,
} from "@/features/plataforma/ligacoes/formularioLinha";
import * as textos from "@/features/plataforma/ligacoes/textos-telefone";
import { DetalheLigacao } from "@/features/plataforma/ligacoes/Historico";
import {
  EXPLICA_NUMERO_NAO_RECONHECIDO,
  NUMERO_NAO_RECONHECIDO,
  filtrarLigacoes,
  ligacaoEmAndamento,
  numeroDoTelefone,
} from "@/features/plataforma/ligacoes/tipos";
import { ProvedorPapel, type Papel } from "@/features/plataforma/papel";

import { adiada, servidorTelefoneFalso } from "./telefone-falso";

// os cartões de sempre no topo, sem o assistente (topo-sem-assistente.tsx diz por quê)
vi.mock(
  "@/features/plataforma/ligacoes/assistente/Assistente",
  () => import("./topo-sem-assistente"),
);

// As telas da linha de telefone (spec, seção 11; PR 3): o cartão da linha em cada
// estado, a gaveta de ativar, o que o atendente vê, o selo do Histórico, os canais na aba Agentes, o
// bloco dos Ajustes com o "Liberar", e o canal "Por telefone" da janela do Ligar, com o "não ligar"
// por número. O canal WhatsApp tem os testes de sempre (lg6 e lg7), sem mudança.

vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return { ...real, movimentoReduzido: () => true, rolarAteEMedir: () => Promise.resolve(null) };
});

/**
 * O contato que ainda carrega (P3-15): com ele, a Conversa mostra o carregando e desmonta o botão do
 * Ligar, como no Chat quando se troca para uma conversa nova. A leitura de verdade roda sempre (a
 * ordem dos hooks não muda); o teste só troca o que ela devolve.
 */
const contatoFalso = vi.hoisted(() => ({ carregando: false }));
vi.mock("@/features/plataforma/dados/conversa", async (original) => {
  const real = await original<typeof import("@/features/plataforma/dados/conversa")>();
  return {
    ...real,
    useContato: (id: string | null | undefined) => {
      const r = real.useContato(id);
      return contatoFalso.carregando ? { ...r, dados: undefined, carregando: true } : r;
    },
  };
});

const AGORA = new Date("2026-12-02T15:00:00-03:00");
const LEAD = "Ricardo Menezes";
const NUMERO_LINHA = "+55 11 90000-0900";
const NUMERO_RICARDO = "+55 11 90000-0001";
/** A criação incerta de um gêmeo, na forma do contrato (AvisoDeCriacao, com o podeDesistir). */
const GEMEO_INCERTO = {
  tipo: "agente",
  nome: "Nina (telefone) 1a2b3c4d · Vendas a1b2c3d4e5f6",
  marca: "a1b2c3d4e5f6",
  campo: "nome",
  podeDesistir: true,
} as const;

async function andar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function carregar() {
  for (let i = 0; i < 6; i++) await andar(5);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AGORA);
  limparDemoSaida();
  contatoFalso.carregando = false;
  // as tentativas de ligar por telefone moram fora da árvore (P3-15): cada teste começa do zero
  limparTentativasTelefone();
  try {
    window.localStorage.removeItem(CHAVE_CANAL_LIGAR);
  } catch {
    // sem armazenamento, nada a limpar
  }
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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

/** O exemplo com a chave da voz e a voz escolhida; `ativas` liga as ligações pelo WhatsApp. */
function pronto(ativas = false): EstadoBase {
  const base = criarEstadoInicial(AGORA);
  return {
    ...base,
    conexao: { ...base.conexao!, gateway: "meta", oficial: true },
    chaves: [...base.chaves.filter((k) => k.finalidade !== "voz"), CHAVE_VOZ],
    configuracao: { ...base.configuracao, voz_id: "exemplo-voz-a", voz_nome: "Voz de exemplo A" },
    ligacoes: ativas ? { ativadaEm: AGORA.toISOString() } : null,
  };
}

/** Com a linha Zadarma ativa do exemplo, o padrão da AL1 (e o que mudar nela). */
function comLinha(ativas = false, ajuste: Partial<TelefoneExemplo> = {}): EstadoBase {
  return comTelefoneExemplo(pronto(ativas), AGORA, ajuste);
}

/** A mesma linha do exemplo, pela Twilio (a segunda opção da AL1). */
function comLinhaTwilio(): EstadoBase {
  const e = comLinha();
  const t = e.telefone!;
  return {
    ...e,
    telefone: {
      ...t,
      linha: { ...t.linha!, provedor: "twilio", preset: null, entradaSip: null },
    },
  };
}

/** A linha do exemplo com outra situação e pendências. */
function comPendencias(
  pendencias: NonNullable<TelefoneExemplo["linha"]>["pendencias"],
  extra: Partial<NonNullable<TelefoneExemplo["linha"]>> = {},
): EstadoBase {
  const e = comLinha();
  const t = e.telefone!;
  return {
    ...e,
    telefone: {
      ...t,
      linha: { ...t.linha!, situacao: "com_pendencias", pendencias, ...extra },
    },
  };
}

/** A Conversa do teste, que troca de lead como o Chat (P3-15); começa no Ricardo. */
function ConversaDoTeste({
  avisar,
  troca,
}: {
  avisar: (texto: string) => void;
  troca: { para: (lead: string) => void };
}) {
  const [lead, setLead] = useState("ricardo");
  useEffect(() => {
    troca.para = setLead;
  }, [troca]);
  return (
    <Conversa
      conversaId={idConversa(lead)}
      fichaAberta={false}
      onAlternarFicha={() => {}}
      avisar={avisar}
    />
  );
}

/** A área Ligações e a Conversa do Ricardo, na mesma demo (a ligação aparece no Histórico). */
function montar({
  estado,
  papel = "admin",
  comConversa = false,
  relogio = () => new Date(AGORA),
}: {
  estado: EstadoBase;
  papel?: Papel;
  comConversa?: boolean;
  /** O relógio da demo (o padrão fica parado em AGORA; `() => new Date()` anda com os timers). */
  relogio?: () => Date;
}) {
  const avisar = vi.fn<(texto: string) => void>();
  const troca = { para: (_lead: string) => {} };
  const raiz = createRootRoute({
    component: () => (
      <ProvedorPapel inicial={papel}>
        <ProvedorDados exemplo={estado} progredirEnvios={false} relogio={relogio}>
          {comConversa ? <ConversaDoTeste avisar={avisar} troca={troca} /> : null}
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
  const outra = createRoute({
    getParentRoute: () => raiz,
    path: "/app/$resto",
    component: () => <h1>Outra área</h1>,
  });
  const router = createRouter({
    routeTree: raiz.addChildren([ligacoes, outra]),
    history: createMemoryHistory({ initialEntries: ["/app/ligacoes"] }),
  });
  render(<RouterProvider router={router} />);
  /** Outra conversa no lugar desta, como o clique na lista do Chat. */
  const trocarConversa = (lead: string) => act(() => troca.para(lead));
  return { avisar, trocarConversa };
}

const cartao = () => document.getElementById("lg-linha");
/** O aviso curto da área (o toast), enquanto está na tela. */
const avisoNaTela = () => document.querySelector<HTMLElement>("[data-aviso-ligacoes]");
const noCartao = () => within(cartao()!);
const aba = (nome: string) => screen.getByRole("tab", { name: nome });

async function abrirAba(nome: string) {
  await carregar();
  fireEvent.click(aba(nome));
  await carregar();
}

/** Todo texto dos textos-telefone, com as funções chamadas com um exemplo. */
function todosOsTextos(v: unknown, saida: string[] = []): string[] {
  if (typeof v === "string") saida.push(v);
  else if (typeof v === "function")
    saida.push(String((v as (...a: unknown[]) => unknown)("Nina", "Empresa", 3)));
  else if (v && typeof v === "object") for (const x of Object.values(v)) todosOsTextos(x, saida);
  return saida;
}

/* ---------- os textos e o formulário ---------- */

describe("os textos da linha", () => {
  it("nenhum texto tem travessão", () => {
    const lista = [
      ...todosOsTextos(textos),
      aberturaEntrada("Empresa Exemplo"),
      aberturaSaida("Ana", "Empresa Exemplo"),
    ];
    expect(lista.length).toBeGreaterThan(80);
    for (const t of lista) expect(t).not.toMatch(/[—–]/);
  });
});

describe("o formulário da gaveta", () => {
  const generico = () => ({
    ...rascunhoVazio("Empresa Exemplo"),
    caminho: "generico" as const,
    numero: "+55 48 3333-4444",
    endereco: "sip.operadora.com.br",
  });

  it("o SIP de outra operadora sem lista de endereços nem usuário de entrada é recusado", () => {
    const r = montarFormulario({ ...generico(), entrada: "acl", acl: "" });
    expect(r).toMatchObject({ ok: false, erro: "sip_sem_identificacao", campo: "entrada" });
    const d = montarFormulario({ ...generico(), entrada: "digest", digestUsuario: "nina" });
    expect(d).toMatchObject({ ok: false, erro: "sip_sem_identificacao" });
  });

  it("com a lista de endereços ou com usuário e senha de entrada, passa", () => {
    const a = montarFormulario({ ...generico(), entrada: "acl", acl: "200.1.2.3\n200.1.2.4/30" });
    expect(a.ok).toBe(true);
    const d = montarFormulario({
      ...generico(),
      entrada: "digest",
      digestUsuario: "nina",
      digestSenha: "segredo-forte",
    });
    expect(d.ok).toBe(true);
  });

  it("o rascunho novo já vem na Zadarma, o padrão da AL1", () => {
    expect(CAMINHO_PADRAO).toBe("zadarma");
    expect(rascunhoVazio("Empresa").caminho).toBe("zadarma");
  });

  it("a Twilio confere o formato do SID e do número", () => {
    const base = { ...rascunhoVazio("Empresa"), caminho: "twilio" as const };
    expect(montarFormulario({ ...base, numero: "123" })).toMatchObject({ erro: "numero_invalido" });
    expect(
      montarFormulario({ ...base, numero: "+55 11 90000-0900", accountSid: "XX1", authToken: "t" }),
    ).toMatchObject({ ok: false, campo: "accountSid" });
    expect(
      montarFormulario({
        ...base,
        numero: "+55 11 90000-0900",
        accountSid: `AC${"a".repeat(32)}`,
        authToken: "token",
      }).ok,
    ).toBe(true);
  });
});

/* ---------- o cartão da linha, em cada estado ---------- */

describe("o cartão da linha (admin)", () => {
  it("sem linha: os dois cartões no topo, os requisitos e o Ativar linha", async () => {
    montar({ estado: pronto() });
    await carregar();
    const topos = document.querySelector("[data-lg-topos]")!;
    expect(topos).not.toBeNull();
    expect(topos.contains(document.getElementById("lg-cartao"))).toBe(true);
    expect(topos.contains(cartao())).toBe(true);
    expect(noCartao().getByRole("heading", { level: 2, name: "Linha de telefone" })).toBeTruthy();
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.semLinha);
    expect(noCartao().getByRole("button", { name: "Ativar linha" })).toBeEnabled();
    expect(cartao()!.textContent).not.toMatch(/[—–]/);
  });

  it("sem a chave da voz: o requisito falta e o atalho leva à Configuração", async () => {
    const base = pronto();
    montar({ estado: { ...base, chaves: base.chaves.filter((k) => k.finalidade !== "voz") } });
    await carregar();
    expect(noCartao().queryByRole("button", { name: "Ativar linha" })).toBeNull();
    expect(noCartao().getByRole("link", { name: "Abrir a Configuração" })).toBeTruthy();
  });

  it("a gaveta: o foco entra no primeiro campo, e o Esc fecha e devolve o foco ao Ativar linha", async () => {
    montar({ estado: pronto() });
    await carregar();
    const ativar = noCartao().getByRole("button", { name: "Ativar linha" });
    ativar.focus();
    fireEvent.click(ativar);
    await carregar();
    const gaveta = screen.getByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo });
    expect(gaveta.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toHaveAttribute("type", "radio");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await carregar();
    expect(screen.queryByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo })).toBeNull();
    expect(document.activeElement).toBe(noCartao().getByRole("button", { name: "Ativar linha" }));
  });

  it("um rascunho novo começa na Zadarma (AL1): o Tronco SIP primeiro e já escolhido, a Twilio depois e a outra operadora por último", async () => {
    montar({ estado: pronto() });
    await carregar();
    fireEvent.click(noCartao().getByRole("button", { name: "Ativar linha" }));
    await carregar();
    const gaveta = screen.getByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo });
    const g = within(gaveta);
    const radios = (sel: string) =>
      within(gaveta.querySelector<HTMLElement>(sel)!).getAllByRole<HTMLInputElement>("radio");
    const caminhos = radios("[data-tf-caminho]");
    expect(caminhos.map((r) => r.value)).toEqual(["zadarma", "twilio"]);
    expect(caminhos[0]).toHaveAccessibleName(new RegExp(textos.TEXTO_GAVETA_LINHA.sip));
    expect(caminhos[1]).toHaveAccessibleName(new RegExp(textos.TEXTO_GAVETA_LINHA.twilio));
    expect(caminhos.map((r) => r.checked)).toEqual([true, false]);
    // o foco entra no primeiro, que é o escolhido
    expect(document.activeElement).toBe(caminhos[0]);
    const operadoras = radios("[data-tf-operadora]");
    expect(operadoras.map((r) => r.value)).toEqual(["zadarma", "generico"]);
    expect(operadoras.map((r) => r.checked)).toEqual([true, false]);
    // os campos da Zadarma já aparecem, e o Ativar linha já está liberado
    expect(g.getByLabelText(textos.TEXTO_GAVETA_LINHA.ramalUsuario)).toBeTruthy();
    expect(g.queryByLabelText("Account SID")).toBeNull();
    expect(g.getByRole("button", { name: "Ativar linha" })).toBeEnabled();
  });

  it("a gaveta da Zadarma: a pergunta com os clipes de antes do número, o Ver onde achar no ramal e os clipes do desvio", async () => {
    montar({ estado: pronto() });
    await carregar();
    fireEvent.click(noCartao().getByRole("button", { name: "Ativar linha" }));
    await carregar();
    const gaveta = screen.getByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo });
    const g = within(gaveta);
    const nomes = (raiz: HTMLElement) =>
      within(raiz)
        .getAllByRole("button")
        .map((b) => b.textContent!.split(" (")[0]);
    // antes do número: a pergunta e um link por etapa, na ordem em que se faz
    const preparo = gaveta.querySelector<HTMLElement>("[data-antes=preparo]")!;
    expect(preparo).toHaveTextContent(textos.TEXTO_GAVETA_LINHA.preparoZadarma);
    expect(nomes(preparo)).toEqual([
      "Criar a conta",
      "Pôr saldo",
      "Comprar o número",
      "Mandar os documentos",
    ]);
    expect(
      preparo.compareDocumentPosition(g.getByLabelText(textos.TEXTO_GAVETA_LINHA.numero)) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // o usuário e a senha do ramal: o mesmo clipe nos dois
    expect(g.getAllByRole("button", { name: nomeDoLink("zadarma-ramal") })).toHaveLength(2);
    // o CallerID do ramal, como passo visível logo depois da senha (sem ele, a Nina não liga)
    const callerId = gaveta.querySelector<HTMLElement>("[data-tf-callerid]")!;
    expect(
      within(callerId).getByRole("heading", { name: textos.TEXTO_GAVETA_LINHA.callerId }),
    ).toBeTruthy();
    expect(callerId).toHaveTextContent("No ramal, em CallerID, escolha o seu número.");
    expect(callerId).toHaveTextContent("a Nina não consegue ligar para fora");
    expect(
      g.getByLabelText(textos.TEXTO_GAVETA_LINHA.ramalSenha).compareDocumentPosition(callerId) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // o desvio: como desviar o ramal e como o número chama o ramal
    const desvio = gaveta.querySelector<HTMLElement>("[data-tf-desvio]")!;
    expect(within(desvio).getByRole("button", { name: nomeDoLink("zadarma-desvio") })).toBeTruthy();
    expect(
      within(desvio).getByRole("button", { name: nomeDoLink("zadarma-entrada") }),
    ).toBeTruthy();
    // o clipe abre na janela, com os passos em texto
    fireEvent.click(within(desvio).getByRole("button", { name: nomeDoLink("zadarma-desvio") }));
    await carregar();
    expect(screen.getByRole("dialog", { name: TEXTO_CLIPE["zadarma-desvio"].titulo })).toBeTruthy();
    expect(gaveta.textContent).not.toMatch(/[—–]/);
  });

  it("a gaveta na Twilio e na outra operadora: sem os clipes da Zadarma", async () => {
    montar({ estado: pronto() });
    await carregar();
    fireEvent.click(noCartao().getByRole("button", { name: "Ativar linha" }));
    await carregar();
    const gaveta = screen.getByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo });
    const semZadarma = () => {
      expect(gaveta.querySelector("[data-antes=preparo]")).toBeNull();
      expect(gaveta.querySelector("[data-tf-callerid]")).toBeNull();
      expect(
        within(gaveta).queryByRole("button", { name: nomeDoLink("zadarma-ramal") }),
      ).toBeNull();
      expect(
        within(gaveta).queryByRole("button", { name: nomeDoLink("zadarma-desvio") }),
      ).toBeNull();
    };
    fireEvent.click(
      within(gaveta.querySelector<HTMLElement>("[data-tf-operadora]")!).getAllByRole("radio")[1]!,
    );
    await carregar();
    semZadarma();
    fireEvent.click(
      within(gaveta.querySelector<HTMLElement>("[data-tf-caminho]")!).getAllByRole("radio")[1]!,
    );
    await carregar();
    semZadarma();
  });

  it("ao retomar um rascunho, vale a escolha de antes (AL1-3, desvio 22): a Twilio fica, o SID fica e o token sai", async () => {
    montar({ estado: pronto() });
    await carregar();
    fireEvent.click(noCartao().getByRole("button", { name: "Ativar linha" }));
    await carregar();
    let gaveta = screen.getByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo });
    let g = within(gaveta);
    // o rascunho novo começa na Zadarma; quem escolhe a Twilio e preenche, e depois cancela
    expect(g.getByRole("radio", { name: /Tronco SIP/ })).toBeChecked();
    fireEvent.click(g.getByRole("radio", { name: /Twilio/ }));
    fireEvent.change(g.getByLabelText("Account SID"), { target: { value: `AC${"c".repeat(32)}` } });
    fireEvent.change(g.getByLabelText("Auth Token"), { target: { value: "token-ficticio" } });
    fireEvent.click(g.getByRole("button", { name: "Cancelar" }));
    await carregar();
    expect(screen.queryByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo })).toBeNull();
    // reabre: a Twilio continua escolhida, o SID continua, e o token saiu
    fireEvent.click(noCartao().getByRole("button", { name: "Ativar linha" }));
    await carregar();
    gaveta = screen.getByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo });
    g = within(gaveta);
    expect(g.getByRole("radio", { name: /Twilio/ })).toBeChecked();
    expect(g.getByRole("radio", { name: /Tronco SIP/ })).not.toBeChecked();
    expect(g.getByLabelText("Account SID")).toHaveValue(`AC${"c".repeat(32)}`);
    expect(g.getByLabelText("Auth Token")).toHaveValue("");
  });

  it("a gaveta recusa o SIP sem identificação e leva o foco ao campo", async () => {
    montar({ estado: pronto() });
    await carregar();
    fireEvent.click(noCartao().getByRole("button", { name: "Ativar linha" }));
    await carregar();
    const gaveta = screen.getByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo });
    const g = within(gaveta);
    fireEvent.click(g.getByRole("radio", { name: /Tronco SIP/ }));
    fireEvent.click(g.getByRole("radio", { name: /Outra operadora/ }));
    fireEvent.change(g.getByLabelText(/^Número/), { target: { value: "+55 48 3333-4444" } });
    fireEvent.change(g.getByLabelText(/Endereço SIP da operadora/), {
      target: { value: "sip.operadora.com.br" },
    });
    // sem lista de endereços nem usuário de entrada
    fireEvent.click(g.getByRole("button", { name: "Ativar linha" }));
    await carregar();
    expect(gaveta).toHaveTextContent(
      "Informe os endereços da operadora ou um usuário e senha de entrada.",
    );
    expect(document.activeElement?.id).toBe("tf-acl");
  });

  it("ativar pela Twilio: os passos e depois a linha ativa", async () => {
    montar({ estado: pronto() });
    await carregar();
    fireEvent.click(noCartao().getByRole("button", { name: "Ativar linha" }));
    await carregar();
    const g = within(screen.getByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo }));
    fireEvent.click(g.getByRole("radio", { name: /Twilio/ }));
    fireEvent.change(g.getByLabelText(/^Número/), { target: { value: "+55 11 90000-0900" } });
    fireEvent.change(g.getByLabelText("Account SID"), { target: { value: `AC${"b".repeat(32)}` } });
    fireEvent.change(g.getByLabelText("Auth Token"), { target: { value: "token-de-teste" } });
    // a prévia é a abertura de entrada, com o rótulo dela, e segue o nome da empresa
    expect(g.getByText(textos.TEXTO_GAVETA_LINHA.previa)).toBeTruthy();
    expect(g.getByText(aberturaEntrada("Empresa Exemplo"))).toBeTruthy();
    expect(g.getByRole("button", { name: "Fechar" })).toBeTruthy();
    fireEvent.click(g.getByRole("button", { name: "Ativar linha" }));
    await andar(50);
    expect(document.querySelector("[data-lg-gaveta='linha']")).toHaveAttribute("aria-busy", "true");
    // durante a ativação a gaveta não fecha: o X sai junto
    expect(g.queryByRole("button", { name: "Fechar" })).toBeNull();
    await andar(8000);
    await carregar();
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    expect(noCartao().getByRole("heading", { level: 2, name: NUMERO_LINHA })).toBeTruthy();
    expect(noCartao().getByRole("button", { name: "Desativar linha" })).toBeTruthy();
  });

  it("ativa: o número, o hoje, quem atende, conferir e desativar com confirmação", async () => {
    montar({ estado: comLinha() });
    await carregar();
    expect(noCartao().getByRole("heading", { level: 2, name: NUMERO_LINHA })).toBeTruthy();
    // a linha de exemplo é uma Zadarma (AL1), com o endereço do desvio no PBX
    expect(cartao()!.querySelector("[aria-label='A linha hoje'] li")).toHaveTextContent(
      /^Zadarma$/,
    );
    expect(cartao()!.querySelector("[data-tf-desvio]")).toHaveTextContent(
      desvioZadarma("5511900000900"),
    );
    // o teto é das ligações de saída: a contagem diz isso (v2.1, item 7)
    expect(cartao()).toHaveTextContent(/Hoje: \d+ de 50 ligações de saída/);
    expect(cartao()).toHaveTextContent("Atende: Nina");
    fireEvent.click(noCartao().getByRole("button", { name: "Conferir linha" }));
    await andar(2000);
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.conferida);
    expect(cartao()).toHaveTextContent("As funções do servidor já têm a linha.");
    fireEvent.click(noCartao().getByRole("button", { name: "Desativar linha" }));
    const dialogo = screen.getByRole("alertdialog");
    expect(dialogo).toHaveTextContent("Desativar a linha?");
    fireEvent.click(within(dialogo).getByRole("button", { name: "Desativar linha" }));
    await andar(8000);
    await carregar();
    expect(noCartao().getByRole("button", { name: "Ativar linha" })).toBeTruthy();
    // na Zadarma, sem o aviso da Twilio
    expect(cartao()).not.toHaveTextContent(textos.TEXTO_LINHA.avisoTwilio);
  });

  it("ativa pela Twilio: o selo dela, sem o desvio, e ao desativar o aviso do que conferir no painel dela", async () => {
    montar({ estado: comLinhaTwilio() });
    await carregar();
    expect(cartao()!.querySelector("[aria-label='A linha hoje'] li")).toHaveTextContent(/^Twilio$/);
    expect(cartao()!.querySelector("[data-tf-desvio]")).toBeNull();
    fireEvent.click(noCartao().getByRole("button", { name: "Desativar linha" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Desativar linha" }),
    );
    await andar(8000);
    await carregar();
    expect(noCartao().getByRole("button", { name: "Ativar linha" })).toBeTruthy();
    // na Twilio, o aviso do que conferir no painel dela
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.avisoTwilio);
  });

  it("a falha simulada da demo só vale saindo de ativa, e vira pendências com Tentar de novo", async () => {
    montar({ estado: comLinha() });
    await carregar();
    fireEvent.click(noCartao().getByRole("checkbox", { name: textos.TEXTO_LINHA.simularFalha }));
    fireEvent.click(noCartao().getByRole("button", { name: "Desativar linha" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Desativar linha" }),
    );
    await andar(8000);
    await carregar();
    expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias");
    expect(
      noCartao().getByRole("heading", { level: 2, name: textos.TEXTO_LINHA.desativacaoIncompleta }),
    ).toBeTruthy();
    expect(noCartao().getByRole("list", { name: "O que ficou para trás" })).toBeTruthy();
    expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  });

  it("com pendências: a lista e o Tentar de novo; quem atende não confirmado tem a frase própria", async () => {
    montar({ estado: comPendencias(["atende"]) });
    await carregar();
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.pendenciaAtende);
    expect(cartao()).toHaveTextContent(textos.TEXTO_PENDENCIA_LINHA.atende);
    expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    expect(noCartao().queryByRole("button", { name: "Desativar linha" })).toBeNull();
  });

  it("eleven_manual: o texto do que apagar à mão e o Já apaguei", async () => {
    montar({ estado: comPendencias(["eleven_manual"]) });
    await carregar();
    expect(cartao()).toHaveTextContent('o que tem o nome "Nina (telefone)');
    expect(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.jaApaguei })).toBeTruthy();
  });

  it("importação incerta: Tentar de novo; o Desistir aparece aos 15 min com a tela aberta", async () => {
    // o relógio da demo anda com os timers: a tela não é montada de novo
    montar({
      estado: comPendencias(["importacao_incerta"], {
        importandoEm: new Date(AGORA.getTime() - 5 * 60_000).toISOString(),
      }),
      relogio: () => new Date(),
    });
    await carregar();
    expect(
      noCartao().getByRole("heading", { level: 2, name: textos.TEXTO_LINHA.ativacaoIncompleta }),
    ).toBeTruthy();
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.importacaoIncerta);
    expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    expect(noCartao().queryByRole("button", { name: textos.TEXTO_LINHA.desistir })).toBeNull();
    expect(noCartao().queryByRole("button", { name: "Desativar linha" })).toBeNull();
    // aos 14 min ainda não
    await andar(9 * 60_000);
    expect(noCartao().queryByRole("button", { name: textos.TEXTO_LINHA.desistir })).toBeNull();
    // passados os 15 min, sem recarregar
    await andar(60_000 + 1_000);
    await carregar();
    fireEvent.click(noCartao().getByRole("button", { name: textos.TEXTO_LINHA.desistir }));
    const dialogo = screen.getByRole("alertdialog");
    expect(dialogo).toHaveTextContent(textos.TEXTO_LINHA.desistirTexto);
  });

  it("funções velhas: o cartão vira o aviso, com o número da linha, sem ativar, conferir nem ligar", async () => {
    montar({ estado: comLinha(false, { funcoesVelhas: true }) });
    await carregar();
    expect(cartao()).toHaveAttribute("data-funcoes", "velhas");
    expect(noCartao().getByRole("heading", { level: 2, name: NUMERO_LINHA })).toBeTruthy();
    expect(cartao()).toHaveTextContent(MENSAGEM_FUNCOES_VELHAS);
    // o que depende das funções novas fica de fora
    for (const nome of ["Ativar linha", "Conferir linha", "Ligar por telefone", "Tentar de novo"])
      expect(noCartao().queryByRole("button", { name: nome })).toBeNull();
  });

  // P3-1 (revisão do Sol no PR 3): com a linha ativa e as funções velhas, o admin ainda desativa
  // (a saída de emergência da v5), com confirmação; o atendente não vê o botão (teste abaixo)
  it("funções velhas com a linha ativa: o Desativar de emergência, com confirmação", async () => {
    montar({ estado: comLinha(false, { funcoesVelhas: true }) });
    await carregar();
    expect(cartao()).toHaveAttribute("data-funcoes", "velhas");
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.emergencia);
    fireEvent.click(noCartao().getByRole("button", { name: "Desativar linha" }));
    const dialogo = screen.getByRole("alertdialog");
    expect(dialogo).toHaveTextContent("Desativar a linha?");
    fireEvent.click(within(dialogo).getByRole("button", { name: "Desativar linha" }));
    await andar(50);
    expect(cartao()).toHaveAttribute("aria-busy", "true");
    expect(cartao()).toHaveTextContent("Desativando");
    await andar(1500);
    await carregar();
    expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.desativada);
    // a linha saiu: o aviso das funções fica, sem o número e sem o Desativar
    expect(cartao()).toHaveAttribute("data-funcoes", "velhas");
    expect(
      noCartao().getByRole("heading", { level: 2, name: textos.TEXTO_LINHA.titulo }),
    ).toBeTruthy();
    expect(noCartao().queryByRole("button", { name: "Desativar linha" })).toBeNull();
  });

  it("a vez ocupada: o texto de esperar quem atende, fora da lista dos recursos", async () => {
    montar({ estado: comPendencias(["vez_ocupada", "agente"]) });
    await carregar();
    expect(cartao()!.querySelector("[data-lg-vez-ocupada]")).toHaveTextContent(
      msgLinha.atendeEmAndamento().mensagem,
    );
    const lista = noCartao().getByRole("list", { name: "O que ficou para trás" });
    expect(lista).toHaveTextContent(textos.TEXTO_PENDENCIA_LINHA.agente);
    expect(lista).not.toHaveTextContent(textos.TEXTO_PENDENCIA_LINHA.vez_ocupada);
    expect(noCartao().getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
  });

  it("AA2: a desativação com a ligação presa para, avisa e mostra o que fazer, sem erro", async () => {
    montar({ estado: comLinha(false, { ligacaoPresa: true }) });
    await carregar();
    fireEvent.click(noCartao().getByRole("button", { name: "Desativar linha" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Desativar linha" }),
    );
    await andar(1500);
    await carregar();
    // o aviso curto é informativo; o cartão relido diz o motivo e o que fazer
    expect(avisoNaTela()).toHaveTextContent(textos.TEXTO_LINHA.naoDesativou);
    expect(noCartao().queryByRole("alert")).toBeNull();
    expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias");
    expect(
      noCartao().getByRole("heading", { level: 2, name: textos.TEXTO_LINHA.desativacaoIncompleta }),
    ).toBeTruthy();
    expect(cartao()!.querySelector("[data-lg-ligacao-presa]")).toHaveTextContent(
      `${msgLinha.ligacaoPresa().mensagem} ${textos.TEXTO_LINHA.presaEnquanto}`,
    );
    // a presa é o motivo, não um recurso a apagar
    expect(noCartao().queryByRole("list", { name: "O que ficou para trás" })).toBeNull();
    expect(noCartao().queryByRole("button", { name: "Desativar linha" })).toBeNull();
    // o Tentar de novo com a ligação ainda aberta para de novo, do mesmo jeito
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await andar(1500);
    await carregar();
    expect(cartao()).toHaveAttribute("data-situacao", "com_pendencias");
    expect(noCartao().queryByRole("alert")).toBeNull();
  });

  it("AA2: com a ligação já fechada, o Tentar de novo desativa a linha", async () => {
    montar({ estado: comPendencias(["ligacao_presa"]) });
    await carregar();
    expect(cartao()!.querySelector("[data-lg-ligacao-presa]")).not.toBeNull();
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await andar(1500);
    await carregar();
    expect(noCartao().getByRole("button", { name: "Ativar linha" })).toBeTruthy();
  });

  it("AB1: o canal sem tempo na passada continua aplicando, sem erro nem Tentar de novo", async () => {
    montar({
      estado: comLinha(true, {
        atendeConfirmado: ID_AGENTE_RETORNO,
        canais: {
          telefone: {
            estado: "erro",
            agenteId: ID_AGENTE_NINA,
            erro: "sem_tempo",
            continua: true,
            em: AGORA.toISOString(),
          },
        },
      }),
    });
    await carregar();
    expect(cartao()!.querySelector("[data-lg-aplicando]")).toHaveTextContent(
      textos.TEXTO_LINHA.aplicandoAgente("Nina"),
    );
    expect(cartao()!.querySelector("[data-lg-sem-atender]")).toBeNull();
    expect(noCartao().queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    // a aba Agentes também mostra aplicando ("conferindo"), não a falha
    await abrirAba("Agentes");
    const nina = document.querySelector<HTMLElement>(`[data-agente='${ID_AGENTE_NINA}']`)!;
    expect(within(nina).getByRole("list", { name: "Canais de Nina" })).toHaveTextContent(
      "Telefone: conferindo",
    );
    expect(nina.querySelector("[data-lg-canal-erro]")).toBeNull();
    // e confirma sozinho na passada seguinte
    await andar(2000);
    await carregar();
    expect(cartao()!.querySelector("[data-lg-aplicando]")).toBeNull();
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.atende("Nina"));
  });

  it("o Atender que falhou num canal: não apontou para o agente, com o Tentar de novo no cartão", async () => {
    montar({
      estado: comLinha(false, {
        atendeConfirmado: ID_AGENTE_RETORNO,
        canais: {
          telefone: {
            estado: "erro",
            agenteId: ID_AGENTE_NINA,
            erro: "nao_confirmou",
            continua: false,
            em: AGORA.toISOString(),
          },
        },
      }),
    });
    await carregar();
    expect(cartao()!.querySelector("[data-lg-sem-atender='telefone']")).toHaveTextContent(
      `Telefone: ${textos.naoApontou("Nina")}`,
    );
    expect(cartao()!.querySelector("[data-lg-aplicando]")).toBeNull();
    // o erro não confirma sozinho: espera o Tentar de novo
    await andar(3000);
    await carregar();
    expect(cartao()!.querySelector("[data-lg-sem-atender]")).not.toBeNull();
    fireEvent.click(noCartao().getByRole("button", { name: "Tentar de novo" }));
    await andar(1500);
    await carregar();
    expect(cartao()!.querySelector("[data-lg-sem-atender]")).toBeNull();
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.atende("Nina"));
    expect(noCartao().queryByRole("button", { name: "Tentar de novo" })).toBeNull();
    expect(noCartao().getByRole("button", { name: "Desativar linha" })).toBeTruthy();
  });

  it("com pendências: o aviso da Twilio fica, e a pendência que a tela não conhece tem o nome geral", async () => {
    const e = comPendencias(["agente", "recurso_novo" as PendenciaLinha]);
    montar({ estado: { ...e, telefone: { ...e.telefone!, avisoTwilio: true } } });
    await carregar();
    expect(cartao()!.querySelector("[data-lg-aviso-twilio]")).toHaveTextContent(
      textos.TEXTO_LINHA.avisoTwilio,
    );
    const lista = noCartao().getByRole("list", { name: "O que ficou para trás" });
    expect(lista).toHaveTextContent(textos.TEXTO_LINHA.pendenciaOutra);
    expect(lista).not.toHaveTextContent("recurso_novo");
  });
});

describe("o cartão da linha (atendente)", () => {
  it("ativa: só a frase do estado, sem botões de admin", async () => {
    montar({ estado: comLinha(), papel: "atendente" });
    await carregar();
    expect(cartao()).toHaveAttribute("data-papel", "atendente");
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.atendenteAtiva(NUMERO_LINHA));
    expect(noCartao().queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Desativar linha" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ativar linha" })).toBeNull();
  });

  it("sem linha e com as funções velhas: só a frase", async () => {
    montar({ estado: pronto(), papel: "atendente" });
    await carregar();
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.atendenteSem);
    cleanup();
    montar({ estado: comLinha(false, { funcoesVelhas: true }), papel: "atendente" });
    await carregar();
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.edgeAtendente);
    expect(noCartao().queryAllByRole("button")).toHaveLength(0);
  });
});

/* ---------- Histórico, Agentes e Ajustes ---------- */

describe("as abas com a linha", () => {
  it("o Histórico mostra o selo do canal em cada ligação", async () => {
    montar({ estado: comLinha(true) });
    await carregar();
    const lista = document.querySelector<HTMLElement>("[data-lg-lista]")!;
    expect(lista).toHaveTextContent("Telefone · +55");
    expect(lista).toHaveTextContent("WhatsApp");
    const linha = lista.querySelector<HTMLElement>("button[data-ligacao='lg-tel-1']")!;
    expect(linha.getAttribute("aria-label")).toMatch(/por telefone \+55/);
  });

  it('o Histórico: a ligação sem número reconhecível tem um rótulo só, sem o "Número oculto" (revisão do PR #76)', async () => {
    const e = comLinha(true);
    const cv = e.conversas.find((c) => c.id === "cv-diego")!;
    montar({
      estado: {
        ...e,
        contatos: e.contatos.map((c) =>
          c.id === cv.contato_id ? { ...c, nome: NOME_NUMERO_OCULTO, telefone: null } : c,
        ),
        historicoLigacoes: (e.historicoLigacoes ?? []).map((l) =>
          l.id === "lg-tel-2" ? { ...l, numeroExterno: null } : l,
        ),
      },
    });
    await carregar();
    const linha = document.querySelector<HTMLElement>(
      "[data-lg-lista] button[data-ligacao='lg-tel-2']",
    )!;
    expect(linha).toHaveTextContent(NUMERO_NAO_RECONHECIDO);
    expect(linha).not.toHaveTextContent(NOME_NUMERO_OCULTO);
    // o selo fica só "Telefone": o rótulo já está no nome
    expect(linha.querySelector("[data-lg-canal='telefone']")!.textContent).toBe("Telefone");
    expect(linha.getAttribute("aria-label")).toContain(NUMERO_NAO_RECONHECIDO);
    expect(linha.getAttribute("aria-label")).not.toContain(NOME_NUMERO_OCULTO);
  });

  it("a busca do Histórico acha a ligação pelo rótulo que a tela mostra (revisão do PR #76, rodada 2)", async () => {
    const e = comLinha(true);
    const cv = e.conversas.find((c) => c.id === "cv-diego")!;
    montar({
      estado: {
        ...e,
        contatos: e.contatos.map((c) =>
          c.id === cv.contato_id ? { ...c, nome: NOME_NUMERO_OCULTO, telefone: null } : c,
        ),
        historicoLigacoes: (e.historicoLigacoes ?? []).map((l) =>
          l.id === "lg-tel-2" ? { ...l, numeroExterno: null } : l,
        ),
      },
    });
    await carregar();
    const busca = screen.getByPlaceholderText("Buscar por nome ou número");
    const ids = () =>
      Array.from(
        document.querySelectorAll<HTMLElement>("[data-lg-lista] button[data-ligacao]"),
      ).map((b) => b.dataset["ligacao"]);
    // o rótulo inteiro, sem acento e em parte
    for (const termo of [NUMERO_NAO_RECONHECIDO, "numero nao reconhecido", "reconhec"]) {
      fireEvent.change(busca, { target: { value: termo } });
      await carregar();
      expect(ids()).toEqual(["lg-tel-2"]);
    }
    // o nome gravado continua achando (a explicação fala em "oculto")
    fireEvent.change(busca, { target: { value: "oculto" } });
    await carregar();
    expect(ids()).toEqual(["lg-tel-2"]);
  });

  it('filtrarLigacoes: o nome gravado "Número oculto" responde pelo rótulo da tela', () => {
    const base = (e: { id: string; nome: string | null }) =>
      ({
        id: e.id,
        conversaId: "cv",
        agenteId: null,
        direcao: "entrada",
        status: "concluida",
        iniciadaEm: AGORA.toISOString(),
        encerradaEm: null,
        duracaoS: 30,
        motivoFim: null,
        resumo: null,
        transcricao: [],
        passouEquipe: false,
        contatoId: null,
        nome: e.nome,
        telefone: null,
        agenteNome: null,
      }) as Parameters<typeof filtrarLigacoes>[0][number];
    const lista = [base({ id: "o", nome: NOME_NUMERO_OCULTO }), base({ id: "r", nome: "Ricardo" })];
    expect(filtrarLigacoes(lista, "todas", "Número não reconhecido").map((l) => l.id)).toEqual([
      "o",
    ]);
    expect(filtrarLigacoes(lista, "todas", "ricardo").map((l) => l.id)).toEqual(["r"]);
    // "Ricardo" não vira rótulo de ninguém
    expect(filtrarLigacoes(lista, "todas", "reconhecido").map((l) => l.id)).toEqual(["o"]);
  });

  it("Agentes: o estado de cada canal, o conferindo e o erro do Atender com Tentar de novo", async () => {
    montar({ estado: comLinha(true, { atendeConfirmado: null }) });
    await abrirAba("Agentes");
    const nina = document.querySelector<HTMLElement>(`[data-agente='${ID_AGENTE_NINA}']`)!;
    const canais = within(nina).getByRole("list", { name: "Canais de Nina" });
    // os dois canais aplicam o escolhido (P2-2): o tronco da Meta e o número da linha
    expect(canais).toHaveTextContent("WhatsApp: conferindo");
    expect(canais).toHaveTextContent("Telefone: conferindo");
    // o cartão do topo distingue o confirmado no número (nenhum) do escolhido sendo aplicado (P3-6)
    expect(cartao()).toHaveTextContent(
      `${textos.TEXTO_LINHA.atende(null)} · ${textos.TEXTO_LINHA.aplicandoAgente("Nina")}`,
    );
    await andar(2000);
    await carregar();
    expect(within(nina).getByRole("list", { name: "Canais de Nina" })).toHaveTextContent(
      "WhatsApp: em diaTelefone: em dia",
    );
    expect(cartao()).not.toHaveTextContent(textos.TEXTO_LINHA.aplicando);
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.atende("Nina"));
    cleanup();

    // o erro do Atender num canal sai da última reconciliação gravada na linha (P2-2)
    montar({
      estado: comLinha(true, {
        canais: {
          telefone: {
            estado: "confirmado",
            agenteId: ID_AGENTE_NINA,
            erro: null,
            continua: false,
            em: AGORA.toISOString(),
          },
          whatsapp: {
            estado: "erro",
            agenteId: ID_AGENTE_NINA,
            erro: "nao_confirmou",
            continua: false,
            em: AGORA.toISOString(),
          },
        },
      }),
    });
    await abrirAba("Agentes");
    const n2 = document.querySelector<HTMLElement>(`[data-agente='${ID_AGENTE_NINA}']`)!;
    expect(n2.querySelector("[data-lg-canal-erro='whatsapp']")).toHaveTextContent(
      "WhatsApp: não apontou para Nina",
    );
    expect(within(n2).getByRole("list", { name: "Canais de Nina" })).toHaveTextContent(
      "WhatsApp: em diaTelefone: em dia",
    );
    fireEvent.click(within(n2).getByRole("button", { name: "Tentar de novo" }));
    await carregar();
    // o Tentar de novo aplica de novo, e o canal confirma
    expect(n2.querySelector("[data-lg-canal-erro]")).toBeNull();
    await andar(2000);
    await carregar();
    expect(within(n2).getByRole("list", { name: "Canais de Nina" })).toHaveTextContent(
      "WhatsApp: em diaTelefone: em dia",
    );
    expect(cartao()!.querySelector("[data-lg-sem-atender]")).toBeNull();
    cleanup();

    // o erro da sincronia do agente é outra coisa: "Telefone: erro", com o texto dele
    montar({ estado: comLinha(true, { canalAgentes: { [ID_AGENTE_NINA]: "erro" } }) });
    await abrirAba("Agentes");
    const n3 = document.querySelector<HTMLElement>(`[data-agente='${ID_AGENTE_NINA}']`)!;
    expect(n3).toHaveTextContent("Telefone: erro");
    expect(n3).toHaveTextContent("No telefone: A ElevenLabs recusou a mudança do agente");
    expect(n3.querySelector("[data-lg-canal-erro]")).toBeNull();
    expect(n3.textContent).not.toMatch(/[—–]/);
  });

  it("Ajustes: o bloco da linha e o Liberar com confirmação", async () => {
    montar({ estado: comLinha(true) });
    await abrirAba("Ajustes");
    const bloco = document.querySelector<HTMLElement>("[aria-labelledby='lg-h-linha-ajustes']")!;
    expect(bloco).not.toBeNull();
    expect(within(bloco).getByLabelText("Nome da empresa")).toHaveValue("Empresa Exemplo");
    const oposicoes = document.querySelector<HTMLElement>("[aria-labelledby='lg-h-oposicoes']")!;
    expect(oposicoes).toHaveTextContent("+55 11 90000-0007");
    expect(oposicoes).toHaveTextContent("na ligação");
    fireEvent.click(within(oposicoes).getByRole("button", { name: /Liberar/ }));
    const dialogo = screen.getByRole("alertdialog");
    expect(dialogo).toHaveTextContent("Liberar este número?");
    fireEvent.click(within(dialogo).getByRole("button", { name: /Liberar/ }));
    await andar(1500);
    await carregar();
    expect(oposicoes).not.toHaveTextContent("+55 11 90000-0007");
  });

  it("sem linha, os Ajustes ficam como eram", async () => {
    montar({ estado: pronto(true) });
    await abrirAba("Ajustes");
    expect(document.querySelector("[aria-labelledby='lg-h-linha-ajustes']")).toBeNull();
  });
});

/* ---------- o Ligar por telefone (exemplo) ---------- */

const botaoLigar = () => screen.getByRole("button", { name: `Ligar para ${LEAD}` });
const painel = () => document.querySelector<HTMLElement>("[data-lgr-painel]")!;
const ligarPorTelefone = () => within(painel()).getByRole("button", { name: "Ligar por telefone" });

async function abrirLigar() {
  await carregar();
  fireEvent.click(botaoLigar());
  await carregar();
}

describe("o Ligar com a linha (exemplo)", () => {
  it("com os dois canais e sem escolha guardada, abre no telefone quando o WhatsApp não pode ligar", async () => {
    montar({ estado: comLinha(true), papel: "atendente", comConversa: true });
    await abrirLigar();
    const canal = painel().querySelector<HTMLElement>("[data-lgr-canal]")!;
    expect(within(canal).getByRole("radio", { name: "Por telefone" })).toBeChecked();
    // o foco entra no canal escolhido
    expect(document.activeElement).toBe(within(canal).getByRole("radio", { name: "Por telefone" }));
    expect(painel().querySelector("[data-lgr-modo]")).toBeNull();
    expect(painel()).toHaveTextContent(`Para ${NUMERO_RICARDO}`);
    // trocar de canal guarda a escolha, e o WhatsApp é o de sempre
    fireEvent.click(within(canal).getByRole("radio", { name: "Pelo WhatsApp" }));
    await carregar();
    expect(window.localStorage.getItem(CHAVE_CANAL_LIGAR)).toBe("whatsapp");
    expect(painel().querySelector("[data-lgr-modo]")).not.toBeNull();
    expect(painel()).toHaveTextContent("Falta a permissão do lead");
    // fechar e abrir de novo volta no WhatsApp
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await carregar();
    expect(document.activeElement).toBe(botaoLigar());
    fireEvent.click(botaoLigar());
    await carregar();
    expect(within(painel()).getByRole("radio", { name: "Pelo WhatsApp" })).toBeChecked();
  });

  it("ligar por telefone: o aviso, a ligação em andamento e depois concluída no Histórico", async () => {
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    const { avisar } = montar({ estado: comLinha(true), comConversa: true });
    await abrirLigar();
    expect(within(painel()).getByRole("radio", { name: "Por telefone" })).toBeChecked();
    fireEvent.click(ligarPorTelefone());
    await andar(1000);
    await carregar();
    expect(avisar.mock.calls[0]?.[0]).toBe(`Ligando para ${LEAD}…`);
    expect(document.querySelector("[data-lgr-painel]")).toBeNull();
    const lista = document.querySelector<HTMLElement>("[data-lg-lista]")!;
    const nova = () =>
      Array.from(lista.querySelectorAll<HTMLElement>("button[data-ligacao]")).find((b) =>
        b.getAttribute("aria-label")?.includes(LEAD),
      )!;
    expect(nova().getAttribute("aria-label")).toMatch(/por telefone/);
    expect(nova().getAttribute("aria-label")).toMatch(/andamento/i);
    await andar(LIGACAO_TELEFONE_MS + 500);
    await carregar();
    expect(nova().getAttribute("aria-label")).not.toMatch(/andamento/i);
  });

  it("P3-15: na Conversa, A, B carregando e A de novo: o pedido no ar continua preso ao destino", async () => {
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    const { avisar, trocarConversa } = montar({ estado: comLinha(true), comConversa: true });
    await abrirLigar();
    fireEvent.click(ligarPorTelefone());
    await andar(50);
    expect(painel().querySelector("[data-lgr-tel-ligar]")).toHaveTextContent("Ligando…");
    // a Juliana: o contato dela ainda carrega, e a Conversa desmonta o botão do Ligar
    contatoFalso.carregando = true;
    trocarConversa("juliana");
    await carregar();
    expect(screen.queryByRole("button", { name: /^Ligar para/ })).toBeNull();
    // de volta ao Ricardo, com o pedido ainda no ar: a janela nova não libera o destino
    contatoFalso.carregando = false;
    trocarConversa("ricardo");
    await abrirLigar();
    const pe = () => painel().querySelector<HTMLButtonElement>("[data-lgr-tel-ligar]")!;
    expect(pe()).toHaveTextContent("Ligando…");
    expect(pe()).toBeDisabled();
    // a resposta chega: o aviso, e a janela relê e mostra a ligação em andamento, sem soltar
    await andar(1000);
    await carregar();
    expect(avisar.mock.calls.map((c) => c[0])).toContain(`Ligando para ${LEAD}…`);
    expect(painel().querySelector("[data-lgr-bloqueio='ligacao_em_andamento']")).toHaveTextContent(
      textos.TEXTO_RECUSA_COMPLETA.ligacao_em_andamento!,
    );
    expect(ligarPorTelefone()).toBeDisabled();
  });

  // AL1-5: o caminho padrão (a Zadarma, sem trocar de provedor) vai até o fim, e a Twilio continua coberta
  it.each([
    {
      caminho: "zadarma, o padrão, sem trocar de provedor",
      preencher: (g: ReturnType<typeof within>) => {
        fireEvent.change(g.getByLabelText(textos.TEXTO_GAVETA_LINHA.ramalUsuario), {
          target: { value: "100-ficticio" },
        });
        fireEvent.change(g.getByLabelText(textos.TEXTO_GAVETA_LINHA.ramalSenha), {
          target: { value: "senha-ficticia" },
        });
      },
      selo: /^Zadarma$/,
      desvio: desvioZadarma("5511900000900"),
    },
    {
      caminho: "twilio",
      preencher: (g: ReturnType<typeof within>) => {
        fireEvent.click(g.getByRole("radio", { name: /Twilio/ }));
        fireEvent.change(g.getByLabelText("Account SID"), {
          target: { value: `AC${"b".repeat(32)}` },
        });
        fireEvent.change(g.getByLabelText("Auth Token"), { target: { value: "token-de-teste" } });
      },
      selo: /^Twilio$/,
      desvio: null,
    },
  ])(
    "desvio 43: da demo sem linha, ativar pela tela ($caminho) e ligar por telefone na conversa",
    async ({ preencher, selo, desvio }) => {
      window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
      const { avisar } = montar({ estado: pronto(true), comConversa: true });
      await carregar();
      expect(cartao()).toHaveAttribute("data-situacao", "pronta");
      fireEvent.click(noCartao().getByRole("button", { name: "Ativar linha" }));
      await carregar();
      const g = within(screen.getByRole("dialog", { name: textos.TEXTO_GAVETA_LINHA.rotulo }));
      fireEvent.change(g.getByLabelText(/^Número/), { target: { value: NUMERO_LINHA } });
      preencher(g);
      fireEvent.click(g.getByRole("button", { name: "Ativar linha" }));
      await andar(8000);
      await carregar();
      expect(cartao()).toHaveAttribute("data-situacao", "ativa");
      // o selo do provedor e, na Zadarma, o endereço do desvio no cartão
      expect(cartao()!.querySelector("[aria-label='A linha hoje'] li")).toHaveTextContent(selo);
      if (desvio) expect(cartao()!.querySelector("[data-tf-desvio]")).toHaveTextContent(desvio);
      else expect(cartao()!.querySelector("[data-tf-desvio]")).toBeNull();
      // a conversa do Ricardo: o Ligar abre no telefone e liga com a linha que acabou de nascer
      fireEvent.click(botaoLigar());
      await carregar();
      expect(within(painel()).getByRole("radio", { name: "Por telefone" })).toBeChecked();
      expect(ligarPorTelefone()).toBeEnabled();
      fireEvent.click(ligarPorTelefone());
      await andar(1000);
      await carregar();
      expect(avisar.mock.calls.map((c) => c[0])).toContain(`Ligando para ${LEAD}…`);
      const nova = Array.from(
        document.querySelectorAll<HTMLElement>("[data-lg-lista] button[data-ligacao]"),
      ).find((b) => b.getAttribute("aria-label")?.includes(LEAD));
      expect(nova?.getAttribute("aria-label")).toMatch(/por telefone/);
    },
  );

  it("só com a linha: o Ligar aparece e abre direto no telefone", async () => {
    montar({ estado: comLinha(false), papel: "atendente", comConversa: true });
    await abrirLigar();
    expect(painel().querySelector("[data-lgr-canal]")).toBeNull();
    expect(painel().querySelector("[data-lgr-modo]")).toBeNull();
    expect(ligarPorTelefone()).toBeEnabled();
  });

  it("P3-38: com a criação incerta na linha ativa, o cartão avisa e o Ligar segue com o gêmeo comprovado", async () => {
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    const { avisar } = montar({
      estado: comLinha(true, { criacaoIncerta: GEMEO_INCERTO }),
      comConversa: true,
    });
    await carregar();
    const aviso = document.querySelector<HTMLElement>("[data-lg-criacao-incerta]")!;
    expect(aviso).not.toBeNull();
    expect(document.getElementById("lg-linha")).toHaveAttribute("data-situacao", "ativa");
    expect(within(aviso).getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    await abrirLigar();
    expect(within(painel()).getByRole("radio", { name: "Por telefone" })).toBeChecked();
    expect(ligarPorTelefone()).toBeEnabled();
    fireEvent.click(ligarPorTelefone());
    await andar(1000);
    await carregar();
    expect(avisar.mock.calls[0]?.[0]).toBe(`Ligando para ${LEAD}…`);
  });

  it("sem a linha nem o WhatsApp, não há Ligar; com as funções velhas, nem o Por telefone", async () => {
    montar({ estado: pronto(false), comConversa: true });
    await carregar();
    expect(screen.queryByRole("button", { name: `Ligar para ${LEAD}` })).toBeNull();
    cleanup();
    montar({ estado: comLinha(true, { funcoesVelhas: true }), comConversa: true });
    await abrirLigar();
    expect(painel().querySelector("[data-lgr-canal]")).toBeNull();
    expect(painel().querySelector("[data-lgr-modo]")).not.toBeNull();
  });

  it("marcar este número como não ligar: confirmação, o Esc só cancela, e o atendente não libera", async () => {
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    montar({ estado: comLinha(true), papel: "atendente", comConversa: true });
    await abrirLigar();
    const marcar = within(painel()).getByRole("button", {
      name: textos.TEXTO_LIGAR_TELEFONE.marcar,
    });
    fireEvent.click(marcar);
    await carregar();
    const confirma = painel().querySelector<HTMLElement>("[data-lgr-confirma='marcar']")!;
    expect(confirma).toHaveTextContent(`Marcar ${NUMERO_RICARDO} como não ligar?`);
    // o foco começa no Cancelar (a ação que não muda nada), e nada disca com a confirmação aberta
    expect(document.activeElement).toBe(
      within(confirma).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.cancelar }),
    );
    expect(ligarPorTelefone()).toBeDisabled();
    // o Esc cancela só a confirmação; a janela continua aberta
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await carregar();
    expect(painel()).not.toBeNull();
    expect(painel().querySelector("[data-lgr-confirma]")).toBeNull();
    expect(ligarPorTelefone()).toBeEnabled();
    // com o foco fora do grupo (um Tab até o agente), o Esc ainda cancela só a confirmação
    fireEvent.click(
      within(painel()).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.marcar }),
    );
    await carregar();
    const agente = within(painel()).getAllByRole("radio").at(-1)!;
    agente.focus();
    fireEvent.keyDown(agente, { key: "Escape" });
    await carregar();
    expect(painel()).not.toBeNull();
    expect(painel().querySelector("[data-lgr-confirma]")).toBeNull();
    fireEvent.click(
      within(painel()).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.marcar }),
    );
    await carregar();
    fireEvent.click(
      within(painel()).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.marcarConfirmar }),
    );
    await andar(1500);
    await carregar();
    expect(painel()).toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.marcado);
    const bloqueio = painel().querySelector<HTMLElement>("[data-lgr-bloqueio='nao_ligar']")!;
    expect(bloqueio).toHaveTextContent("Este número pediu para não receber ligações");
    expect(bloqueio).toHaveTextContent("pela equipe");
    expect(ligarPorTelefone()).toBeDisabled();
    expect(
      within(painel()).queryByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.liberar }),
    ).toBeNull();
  });

  it("o admin libera o número bloqueado, com confirmação", async () => {
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    const e = comLinha(true);
    const bloqueado: EstadoBase = {
      ...e,
      telefone: {
        ...e.telefone!,
        oposicoes: [
          ...e.telefone!.oposicoes,
          { numero: "5511900000001", desde: AGORA.toISOString(), origem: "voz", situacao: "ativa" },
        ],
      },
    };
    montar({ estado: bloqueado, comConversa: true });
    await abrirLigar();
    expect(ligarPorTelefone()).toBeDisabled();
    expect(ligarPorTelefone()).toHaveAttribute("aria-describedby");
    fireEvent.click(
      within(painel()).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.liberar }),
    );
    await carregar();
    const confirma = painel().querySelector<HTMLElement>("[data-lgr-confirma='liberar']")!;
    expect(confirma).toHaveTextContent(`Liberar ${NUMERO_RICARDO}?`);
    fireEvent.click(within(confirma).getByRole("button", { name: "Liberar" }));
    await andar(1500);
    await carregar();
    expect(painel()).toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.liberado);
    expect(ligarPorTelefone()).toBeEnabled();
  });

  // P3-7: no telefone, o modo teste vale pelo número discado; o bloqueio da conversa fica no WhatsApp
  it("modo teste: fora da lista, a janela abre no telefone com o motivo do número; na lista, liga", async () => {
    const e = comLinha(true);
    const comTeste = (numero: string): EstadoBase => ({
      ...e,
      modoTeste: {
        ligado: true,
        desde: AGORA.toISOString(),
        numeros: [
          { id: "nt-1", numero, nome: null, contato_id: null, criado_em: AGORA.toISOString() },
        ],
      },
    });
    montar({ estado: comTeste("5511999990000"), comConversa: true });
    await abrirLigar();
    expect(within(painel()).getByRole("radio", { name: "Por telefone" })).toBeChecked();
    expect(painel().querySelector("[data-lgr-bloqueio='fora_do_teste']")).toHaveTextContent(
      textoDaRecusa("fora_do_teste"),
    );
    expect(ligarPorTelefone()).toBeDisabled();
    // no WhatsApp, o aviso de sempre do modo teste, sem o pedido de permissão
    fireEvent.click(within(painel()).getByRole("radio", { name: "Pelo WhatsApp" }));
    await carregar();
    expect(painel().querySelector("[data-lgr-fora-teste]")).toHaveTextContent(
      AVISO_LIGAR_FORA_DO_TESTE,
    );
    expect(painel().querySelector("[data-lgr-modo]")).toBeNull();
    cleanup();
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    montar({ estado: comTeste("5511900000001"), comConversa: true });
    await abrirLigar();
    expect(painel().querySelector("[data-lgr-bloqueio]")).toBeNull();
    expect(ligarPorTelefone()).toBeEnabled();
  });

  it("o agente sem o gêmeo no telefone diz que não está pronto, e o padrão escolhe outro", async () => {
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    montar({
      estado: comLinha(true, { canalAgentes: { [ID_AGENTE_RETORNO]: "ausente" } }),
      comConversa: true,
    });
    await abrirLigar();
    const agentes = painel().querySelector<HTMLElement>("[data-lgr-agentes]")!;
    const nina = agentes.querySelector<HTMLElement>(`[data-lgr-agente='${ID_AGENTE_NINA}']`)!;
    const retorno = agentes.querySelector<HTMLElement>(`[data-lgr-agente='${ID_AGENTE_RETORNO}']`)!;
    // o Ativo seria o padrão; sem o gêmeo, fica o que atende
    expect(within(nina).getByRole("radio")).toBeChecked();
    expect(retorno).toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.agenteSemTelefone);
    expect(nina).not.toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.agenteSemTelefone);
    expect(ligarPorTelefone()).toBeEnabled();
    fireEvent.click(within(retorno).getByRole("radio"));
    await carregar();
    const motivo = painel().querySelector<HTMLElement>("[data-lgr-agente-sem-telefone]")!;
    expect(motivo).toHaveTextContent(textoDaRecusa("agente_indisponivel"));
    expect(ligarPorTelefone()).toBeDisabled();
    expect(ligarPorTelefone().getAttribute("aria-describedby")).toContain(motivo.id);
  });
});

/* ---------- o histórico por canal (P3-9, a parte da tela) ---------- */

/** O valor de um número do cartão do WhatsApp ("Ligações hoje", "Minutos no mês"...). */
function numeroDoTopo(rotulo: string): string {
  const dl = document.querySelector<HTMLElement>("[aria-label='As ligações em números']")!;
  const dt = Array.from(dl.querySelectorAll("dt")).find((d) => d.textContent === rotulo)!;
  return dt.nextElementSibling?.textContent ?? "";
}

describe("o histórico por canal", () => {
  it("o cartão do WhatsApp conta só as ligações do WhatsApp", async () => {
    montar({ estado: pronto(true) });
    await carregar();
    const semTelefone = {
      hoje: numeroDoTopo("Ligações hoje"),
      minutos: numeroDoTopo("Minutos no mês"),
    };
    cleanup();
    // a mesma demo com as ligações por telefone de hoje: os números do WhatsApp não mudam
    montar({ estado: comLinha(true) });
    await carregar();
    expect(document.querySelector("[data-lg-lista]")).toHaveTextContent("Telefone · +55");
    expect(numeroDoTopo("Ligações hoje")).toBe(semTelefone.hoje);
    expect(numeroDoTopo("Minutos no mês")).toBe(semTelefone.minutos);
  });

  it("o teto do andamento é por canal: 32 min no telefone, 35 no WhatsApp", async () => {
    const ha = (min: number) => new Date(AGORA.getTime() - min * 60_000).toISOString();
    expect(
      ligacaoEmAndamento(
        { status: "em_andamento", iniciadaEm: ha(31), canal: "telefone" },
        AGORA.getTime(),
      ),
    ).toBe(true);
    expect(
      ligacaoEmAndamento(
        { status: "em_andamento", iniciadaEm: ha(33), canal: "telefone" },
        AGORA.getTime(),
      ),
    ).toBe(false);
    expect(
      ligacaoEmAndamento(
        { status: "em_andamento", iniciadaEm: ha(33), canal: "whatsapp" },
        AGORA.getTime(),
      ),
    ).toBe(true);
    expect(
      ligacaoEmAndamento({ status: "em_andamento", iniciadaEm: ha(33) }, AGORA.getTime()),
    ).toBe(true);
    expect(
      ligacaoEmAndamento(
        { status: "em_andamento", iniciadaEm: ha(36), canal: "whatsapp" },
        AGORA.getTime(),
      ),
    ).toBe(false);
    // na lista: a do telefone com 33 min já não está em andamento; a do WhatsApp ainda está
    const e = comLinha(true);
    const lista = e.historicoLigacoes ?? [];
    const tel = lista.find((l) => l.id === "lg-tel-1")!;
    const wa = lista.find((l) => l.canal !== "telefone")!;
    const andando = {
      status: "em_andamento" as const,
      iniciadaEm: ha(33),
      encerradaEm: null,
      duracaoS: null,
      resumo: null,
    };
    montar({
      estado: {
        ...e,
        historicoLigacoes: [
          { ...tel, ...andando, id: "lg-tel-33" },
          { ...wa, ...andando, id: "lg-wa-33" },
          ...lista,
        ],
      },
    });
    await carregar();
    const item = (id: string) =>
      document
        .querySelector<HTMLElement>(`button[data-ligacao='${id}']`)!
        .getAttribute("aria-label");
    expect(item("lg-tel-33")).not.toMatch(/andamento/i);
    expect(item("lg-wa-33")).toMatch(/andamento/i);
  });

  it("os selos saem da própria ligação, mesmo depois de a linha sair", async () => {
    const e = comLinha(true);
    montar({ estado: { ...e, telefone: { ...e.telefone!, linha: null } } });
    await carregar();
    const lista = document.querySelector<HTMLElement>("[data-lg-lista]")!;
    expect(lista).toHaveTextContent("Telefone · +55");
    expect(
      lista
        .querySelector<HTMLElement>("button[data-ligacao='lg-tel-1']")!
        .getAttribute("aria-label"),
    ).toMatch(/por telefone \+55/);
  });
});

describe("o leitor do canal no Histórico (P3-9)", () => {
  const LEGADO: LinhaLigacaoBanco = {
    id: "lg-1",
    conversa_id: "cv-1",
    mensagem_id: null,
    agente_id: null,
    direcao: "entrada",
    status: "concluida",
    iniciada_em: AGORA.toISOString(),
    encerrada_em: null,
    duracao_s: 30,
    motivo_fim: null,
    resumo: null,
    transcricao: [],
    passou_equipe: false,
  };

  it("o canal e o número saem da linha; a de antes da telefonia fica sem canal", () => {
    expect(canalDaLinha({ canal: "whatsapp", numero_externo: null })).toEqual({
      canal: "whatsapp",
    });
    expect(canalDaLinha({ canal: "telefone", numero_externo: "5511900000001" })).toEqual({
      canal: "telefone",
      numeroExterno: "5511900000001",
    });
    expect(canalDaLinha({ canal: "telefone", numero_externo: "+4930123456" })).toEqual({
      canal: "telefone",
      numeroExterno: "+4930123456",
    });
    // o que não é número não vira número
    expect(canalDaLinha({ canal: "telefone", numero_externo: "sip:abc" })).toEqual({
      canal: "telefone",
      numeroExterno: null,
    });
    // a coluna ausente (a leitura de hoje) e um canal que a tela não conhece ficam sem canal
    expect(canalDaLinha({})).toEqual({});
    expect(canalDaLinha({ canal: "outro" })).toEqual({});
    expect(ligacaoDaLinha(LEGADO, new Map())).not.toHaveProperty("canal");
    expect(
      ligacaoDaLinha({ ...LEGADO, canal: "telefone", numero_externo: "5511900000001" }, new Map()),
    ).toMatchObject({ canal: "telefone", numeroExterno: "5511900000001" });
    // as colunas novas só entram no select com o adaptador real (P3-14; o select do hook no tf5)
    expect(colunasDoHistorico(false)).not.toContain("numero_externo");
    expect(colunasDoHistorico(true)).toContain("canal, numero_externo");
  });

  it("a genérica: o número não confirmado leva a marca, e o oculto fica pelo nome", () => {
    expect(numeroDoTelefone({ numeroExterno: "5511900000001", nome: "Ricardo" })).toBe(
      "+55 11 90000-0001",
    );
    expect(
      numeroDoTelefone({ numeroExterno: "5511900000001", nome: NOME_NUMERO_NAO_CONFIRMADO }),
    ).toBe("+55 11 90000-0001 (não confirmado)");
    expect(numeroDoTelefone({ numeroExterno: null, nome: NOME_NUMERO_NAO_CONFIRMADO })).toBe(
      NOME_NUMERO_NAO_CONFIRMADO,
    );
    // sem número reconhecível (oculto ou de ramal, v2.1 item 5): o rótulo não afirma que foi oculto
    expect(numeroDoTelefone({ numeroExterno: null, nome: NOME_NUMERO_OCULTO })).toBe(
      NUMERO_NAO_RECONHECIDO,
    );
    expect(
      numeroDoTelefone({ numeroExterno: "+4930123456", nome: NOME_NUMERO_NAO_CONFIRMADO }),
    ).toBe("+4930123456 (não confirmado)");
    // a ficha renomeada pela equipe (P3-14): a origem não confirmada sai dos dados da ligação
    expect(numeroDoTelefone({ numeroExterno: "+4930123456", nome: "Cliente de Berlim" })).toBe(
      "+4930123456 (não confirmado)",
    );
    expect(numeroDoTelefone({ numeroExterno: null, nome: "Cliente da loja" })).toBe(
      NOME_NUMERO_NAO_CONFIRMADO,
    );
  });

  it("o detalhe da ligação sem número reconhecível: o rótulo, a explicação e quem falou (v2.1, itens 5 e 7)", () => {
    const lg = {
      ...ligacaoDaLinha({ ...LEGADO, canal: "telefone", numero_externo: null }, new Map()),
      nome: NOME_NUMERO_OCULTO,
      agenteNome: "Nina",
      transcricao: [
        { papel: "agente" as const, texto: "Oi! Aqui é a Nina.", segundos: 0 },
        { papel: "lead" as const, texto: "Oi, tudo bem?", segundos: 3 },
      ],
    };
    render(
      <DetalheLigacao
        ligacao={lg}
        agora={AGORA.getTime()}
        aoVoltar={() => {}}
        aoAbrirConversa={() => {}}
      />,
    );
    const detalhe = document.querySelector<HTMLElement>("[data-lg-detalhe]")!;
    // revisão do PR #76: a tela diz "Número não reconhecido" em todo lugar (o título, quem falou), sem
    // repetir o rótulo na linha de baixo e sem o "Número oculto" gravado no contato
    expect(detalhe.querySelector("h2")).toHaveTextContent(NUMERO_NAO_RECONHECIDO);
    expect(detalhe).not.toHaveTextContent(NOME_NUMERO_OCULTO);
    const meta = Array.from(detalhe.querySelectorAll("p")).find((el) =>
      el.textContent?.startsWith("Por telefone"),
    )!;
    expect(meta).not.toHaveTextContent(NUMERO_NAO_RECONHECIDO);
    expect(detalhe.querySelector("[data-lg-nao-reconhecido]")).toHaveTextContent(
      EXPLICA_NUMERO_NAO_RECONHECIDO,
    );
    // quem ligou fala pelo mesmo rótulo, e não como "Número"
    const falaDoLead = detalhe.querySelector<HTMLElement>("li[data-papel='lead']")!;
    expect(falaDoLead).toHaveTextContent(`${NUMERO_NAO_RECONHECIDO}Oi, tudo bem?`);
    cleanup();
    // com número, nada de explicação
    render(
      <DetalheLigacao
        ligacao={{ ...lg, nome: "Ricardo Alves", numeroExterno: "5511900000001" }}
        agora={AGORA.getTime()}
        aoVoltar={() => {}}
        aoAbrirConversa={() => {}}
      />,
    );
    expect(document.querySelector("[data-lg-nao-reconhecido]")).toBeNull();
    expect(document.querySelector("li[data-papel='lead']")).toHaveTextContent(
      "RicardoOi, tudo bem?",
    );
  });
});

/* ---------- os textos da área (P3-13) ---------- */

describe("os textos da área com os dois canais", () => {
  it("a descrição da área Ligações não fala de um canal só", () => {
    expect(areaPorId("ligacoes").descricao).not.toMatch(/WhatsApp|telefone/i);
  });

  it("com o WhatsApp desligado, o título diz que é o WhatsApp, e o cartão do telefone fica ao lado", async () => {
    montar({ estado: comLinha(false), papel: "atendente" });
    await carregar();
    expect(
      screen.getByRole("heading", { level: 2, name: textos.TEXTO_WHATSAPP_DESLIGADAS }),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2, name: "Ligações desligadas" })).toBeNull();
    expect(cartao()).toHaveTextContent(textos.TEXTO_LINHA.atendenteAtiva(NUMERO_LINHA));
  });
});

/* ---------- a demo confere como o servidor (desvio 9) ---------- */

describe("a demo do Por telefone confere o horário e o contato anterior", () => {
  it("fora do horário: o motivo, o Ligar travado e o Conferir de novo com o relógio", async () => {
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    // quarta, 20h30 (a semana vai das 9h às 20h)
    vi.setSystemTime(new Date("2026-12-02T20:30:00-03:00"));
    montar({ estado: comLinha(true), comConversa: true, relogio: () => new Date() });
    await abrirLigar();
    const bloqueio = painel().querySelector<HTMLElement>("[data-lgr-bloqueio='fora_do_horario']")!;
    expect(bloqueio).toHaveTextContent(/Fora do horário de ligar \(seg a sex, 9h às 20h/);
    expect(ligarPorTelefone()).toBeDisabled();
    // quinta, 9h05: o Conferir de novo relê na hora do relógio
    vi.setSystemTime(new Date("2026-12-03T09:05:00-03:00"));
    fireEvent.click(
      within(bloqueio).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.conferirDeNovo }),
    );
    await carregar();
    expect(painel().querySelector("[data-lgr-bloqueio]")).toBeNull();
    expect(ligarPorTelefone()).toBeEnabled();
  });

  it("no domingo, nunca", () => {
    const h = HORARIO_PADRAO;
    expect(dentroDoHorarioExemplo(h, "2026-12-06T15:00:00-03:00")).toBe(false);
    expect(dentroDoHorarioExemplo(h, "2026-12-05T15:00:00-03:00")).toBe(true);
    expect(dentroDoHorarioExemplo(h, "2026-12-05T16:00:00-03:00")).toBe(false);
    expect(dentroDoHorarioExemplo({ ...h, sabado: null }, "2026-12-05T11:00:00-03:00")).toBe(false);
  });

  it("sem contato anterior (nenhuma mensagem do lead nem ligação concluída), a demo não liga", async () => {
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    const e = comLinha(false);
    const ricardo = idConversa("ricardo");
    montar({
      estado: {
        ...e,
        mensagens: e.mensagens.filter((m) => m.conversa_id !== ricardo || m.direcao !== "entrada"),
        historicoLigacoes: (e.historicoLigacoes ?? []).filter((l) => l.conversaId !== ricardo),
      },
      comConversa: true,
    });
    await abrirLigar();
    expect(painel().querySelector("[data-lgr-bloqueio='sem_contato_anterior']")).toHaveTextContent(
      textoDaRecusa("sem_contato_anterior"),
    );
    expect(ligarPorTelefone()).toBeDisabled();
  });
});

/* ---------- a regra do número no painel ---------- */

const numero = (n: Partial<NumeroDoContato> & { valor: string }): NumeroDoContato => ({
  discavel: `+${n.valor}`,
  formatado: n.valor,
  motivo: null,
  fixo: false,
  oposicao: null,
  // o bloqueio do número como o servidor lê: o formato, senão o "não ligar"
  bloqueio: n.motivo ?? (n.oposicao ? "nao_ligar" : null),
  ...n,
});

const estadoLigar = (e: Partial<EstadoLigarTelefone> = {}): EstadoLigarTelefone => ({
  linhaAtiva: true,
  saidaLigada: true,
  numeros: [],
  motivo: null,
  motivoGeral: null,
  reavaliarEm: null,
  texto: null,
  hoje: { feitas: 0, teto: 50 },
  horario: HORARIO_PADRAO,
  podeLiberar: false,
  ...e,
});

describe("o número escolhido no Por telefone", () => {
  it("o padrão é o primeiro discável sem não ligar", () => {
    const a = numero({
      valor: "5511900000001",
      oposicao: { desde: AGORA.toISOString(), origem: "voz" },
    });
    const b = numero({ valor: "5511900000002" });
    const c = numero({ valor: "4930000000", discavel: null, motivo: "fora_do_brasil" });
    expect(numeroPadrao([c, a, b])).toBe(b);
    expect(numeroPadrao([c, a])).toBe(a);
    expect(numeroPadrao([c])).toBeNull();
  });

  it("os motivos do número valem só para ele; os gerais valem para todos", () => {
    const a = numero({ valor: "5511900000001" });
    const b = numero({ valor: "5511900000002" });
    const deA = estadoLigar({
      numeros: [a, b],
      motivo: "nao_ligar",
      texto: textoDaRecusa("nao_ligar"),
    });
    expect(motivoDoNumero(deA, a)?.motivo).toBe("nao_ligar");
    expect(motivoDoNumero(deA, b)).toBeNull();
    const geral = estadoLigar({
      numeros: [a, b],
      motivo: "saida_desligada",
      texto: textoDaRecusa("saida_desligada"),
    });
    expect(motivoDoNumero(geral, b)?.texto).toBe(
      "As ligações de saída por telefone estão desligadas em Ligações, Ajustes.",
    );
    expect(motivoDoNumero(estadoLigar({ motivo: "sem_numero" }), null)?.texto).toBe(
      "Este contato não tem número de telefone.",
    );
  });

  it("P3-7: o primeiro número bloqueado não trava o segundo, e o motivo geral vale para os dois", () => {
    const a = numero({
      valor: "5511900000001",
      oposicao: { desde: AGORA.toISOString(), origem: "voz" },
    });
    const b = numero({ valor: "5511900000002" });
    const soDoPrimeiro = estadoLigar({
      numeros: [a, b],
      motivo: "nao_ligar",
      texto: textoDaRecusa("nao_ligar"),
    });
    expect(motivoDoNumero(soDoPrimeiro, a)?.motivo).toBe("nao_ligar");
    expect(motivoDoNumero(soDoPrimeiro, b)).toBeNull();
    // fora do horário: o motivo do padrão é o "não ligar", mas o geral vale para o segundo
    const fora = estadoLigar({
      numeros: [a, b],
      motivo: "nao_ligar",
      texto: textoDaRecusa("nao_ligar"),
      motivoGeral: "fora_do_horario",
      reavaliarEm: "2026-12-03T09:00:00-03:00",
    });
    expect(motivoDoNumero(fora, a)?.motivo).toBe("nao_ligar");
    expect(motivoDoNumero(fora, b)).toEqual({
      motivo: "fora_do_horario",
      texto: textoDaRecusa("fora_do_horario", { horario: HORARIO_PADRAO, teto: 50 }),
    });
    // a linha fora do ar e as saídas desligadas vêm antes do número
    const desligada = estadoLigar({
      numeros: [a, b],
      motivo: "saida_desligada",
      motivoGeral: "saida_desligada",
    });
    expect(motivoDoNumero(desligada, a)?.motivo).toBe("saida_desligada");
    // o bloqueio que o servidor dá ao número vale mais que o formato lido
    const c = numero({ valor: "5511900000003", bloqueio: "fora_do_brasil" });
    expect(motivoDoNumero(estadoLigar({ numeros: [c] }), c)?.motivo).toBe("fora_do_brasil");
  });

  it("P2-11: a prévia dá o bloqueio de cada número e o motivo geral, e a tela segue os dois", () => {
    const a = numero({ valor: "5511900000001", bloqueio: "limite_tentativas_contato" });
    const b = numero({ valor: "5511900000002", bloqueio: "fora_do_teste" });
    const c = numero({ valor: "5511900000003" });
    // o motivo do número vale só para ele; o número livre liga
    const porNumero = estadoLigar({
      numeros: [a, b, c],
      motivo: "limite_tentativas_contato",
      texto: textoDaRecusa("limite_tentativas_contato"),
    });
    expect(motivoDoNumero(porNumero, a)?.motivo).toBe("limite_tentativas_contato");
    expect(motivoDoNumero(porNumero, b)?.motivo).toBe("fora_do_teste");
    expect(motivoDoNumero(porNumero, c)).toBeNull();
    // a ligação em andamento e o contato anterior são da conversa: valem para todos os números
    for (const geral of ["ligacao_em_andamento", "sem_contato_anterior"] as const) {
      const e = estadoLigar({
        numeros: [c],
        motivo: geral,
        motivoGeral: geral,
        texto: textoDaRecusa(geral),
      });
      // P3-24: a ligação em andamento leva o texto completo de hoje (o resumo chega à conversa)
      expect(motivoDoNumero(e, c)).toEqual({
        motivo: geral,
        texto: textos.TEXTO_RECUSA_COMPLETA[geral] ?? textoDaRecusa(geral),
      });
    }
  });

  it("P3-20 e P3-24: o não ligar sai dos dados de cada número; os limites com o texto completo", () => {
    const a = numero({
      valor: "5511900000001",
      oposicao: { desde: "2026-11-28T12:00:00.000Z", origem: "voz" },
    });
    const b = numero({
      valor: "5511900000002",
      oposicao: { desde: "2026-11-30T12:00:00.000Z", origem: "equipe" },
    });
    const deA = textoDaRecusa("nao_ligar", { oposicao: a.oposicao! });
    const e = estadoLigar({ numeros: [a, b], motivo: "nao_ligar", texto: deA });
    expect(motivoDoNumero(e, a)?.texto).toBe(deA);
    expect(motivoDoNumero(e, b)?.texto).toBe(textoDaRecusa("nao_ligar", { oposicao: b.oposicao! }));
    expect(motivoDoNumero(e, b)?.texto).toContain("pela equipe");
    // P3-33: as tentativas saem da leitura que bloqueou: o texto da própria prévia no número
    // padrão; o secundário, sem o valor nesta leitura, fica com a frase genérica
    const c = numero({ valor: "5511900000003", bloqueio: "limite_tentativas_contato" });
    const c2 = numero({ valor: "5511900000005", bloqueio: "limite_tentativas_contato" });
    const comTres = textoDaRecusa("limite_tentativas_contato", { tentativas: 3 });
    const t = estadoLigar({
      numeros: [c, c2],
      motivo: "limite_tentativas_contato",
      texto: comTres,
    });
    expect(motivoDoNumero(t, c)?.texto).toBe(comTres);
    expect(motivoDoNumero(t, c2)?.texto).toBe(textoDaRecusa("limite_tentativas_contato"));
    // os limites da conta apontam os Ajustes, como no WhatsApp
    const d = numero({ valor: "5511900000004" });
    for (const m of ["limite_por_contato", "limite_simultaneas", "limite_por_dia"] as const) {
      const lim = estadoLigar({ numeros: [d], motivo: m, motivoGeral: m, texto: textoDaRecusa(m) });
      expect(motivoDoNumero(lim, d)?.texto).toContain("(Ajustes das ligações)");
      expect(textoDaFalhaTelefone(msgLigarTelefone.recusa(m))).toBe(
        textos.TEXTO_RECUSA_COMPLETA[m],
      );
    }
  });

  it("o único número fora do formato diz o motivo e pede a correção na ficha (Y10)", () => {
    const so = numero({ valor: "(11) 9000-1", discavel: null, motivo: "numero_invalido" });
    const e = estadoLigar({
      numeros: [so],
      motivo: "numero_invalido",
      texto: textoDaRecusa("numero_invalido"),
    });
    const corrija = `${textoDaRecusa("numero_invalido")} ${textos.TEXTO_LIGAR_TELEFONE.corrijaNaFicha}`;
    expect(numeroPadrao(e.numeros)).toBeNull();
    expect(motivoDoNumero(e, null)).toEqual({ motivo: "numero_invalido", texto: corrija });
    // o servidor que já disser a frase não a vê repetida
    expect(motivoDoNumero(estadoLigar({ ...e, texto: corrija }), null)?.texto).toBe(corrija);
    // a recusa na hora: o argumento_invalido do banco é o mesmo caso
    expect(
      textoDaFalhaTelefone({ ok: false, erro: "argumento_invalido", mensagem: "Número inválido." }),
    ).toBe(`Número inválido. ${textos.TEXTO_LIGAR_TELEFONE.corrijaNaFicha}`);
    expect(textoDaFalhaTelefone(FUNCOES_VELHAS)).toBe(MENSAGEM_FUNCOES_VELHAS);
  });
});

/* ---------- o modo banco, com o servidor falso ---------- */

const AGENTES: AgenteParaLigar[] = [
  {
    id: "ag-n",
    nome: "Nina",
    uso: "receber",
    objetivo: "vendas",
    atende: true,
    indisponivel: null,
    desatualizado: false,
  },
];

const NUMEROS: NumeroDoContato[] = [
  numero({ valor: "5548988446890", formatado: "+55 48 98844-6890" }),
  numero({
    valor: "5548999990000",
    formatado: "+55 48 99999-0000",
    oposicao: { desde: "2026-11-30T12:00:00.000Z", origem: "equipe" },
  }),
  numero({
    valor: "493012345678",
    discavel: null,
    formatado: "+49 30 12345678",
    motivo: "fora_do_brasil",
  }),
];

/** A leitura do Ligar: livre, ou com o motivo (geral, de todos os números). */
const lido = (e: Partial<EstadoLigarTelefone> = {}): ResultadoEstadoLigarTelefone => ({
  ok: true,
  estado: estadoLigar({ numeros: NUMEROS, ...e }),
});
const LIVRE = lido();
const comMotivo = (
  motivo: EstadoLigarTelefone["motivo"] & string,
  e: Partial<EstadoLigarTelefone> = {},
) => lido({ motivo, texto: textoDaRecusa(motivo), ...e });
const RESERVA_PRESA = comMotivo("ligacao_em_andamento");
const FALHA_PROVEDOR: ResultadoLigarTelefone = {
  ok: false,
  erro: "provedor_fora",
  mensagem: "A ElevenLabs não conseguiu fazer a ligação agora. Tente de novo em alguns minutos.",
};

/** A Nina pronta no telefone (o gêmeo existe): sem o registro dela, o Ligar não disca (P3-26). */
const NINA_NO_TELEFONE: ResultadoAgentesNosCanais = {
  ok: true,
  agentes: [
    { agenteId: "ag-n", whatsapp: null, telefone: "em_dia", erroTelefone: null, gemeoExiste: true },
  ],
};

function servidorTelefone(sobre: Partial<ServidorTelefone> = {}) {
  return servidorTelefoneFalso({
    agentesNosCanais: async () => NINA_NO_TELEFONE,
    estadoLigar: async () => LIVRE,
    ligar: async () => ({ ok: true, ligacaoId: "lg-t1" }),
    marcarNaoLigar: async () => ({ ok: true, resultado: "marcada" }),
    liberar: async () => ({ ok: true, resultado: "liberada" }),
    ...sobre,
  });
}

function servidorSaida(): ServidorSaida {
  const semPermissao: ResultadoPermissaoDeLigar = {
    ok: false,
    erro: "erro_ao_ler",
    mensagem: "Não deu para conferir a permissão agora.",
  };
  const agentes: ResultadoAgentesParaLigar = { ok: true, agentes: AGENTES };
  return {
    permissao: vi.fn(async () => semPermissao),
    pedir: vi.fn(async () => semPermissao),
    ligar: vi.fn(async () => semPermissao),
    agentes: vi.fn(async () => agentes),
  };
}

const JULIANA = { conversaId: "cv-1", nome: "Juliana", telefone: "5548988446890" };
const MARCOS = { conversaId: "cv-2", nome: "Marcos", telefone: "5511977776666" };
type Lead = typeof JULIANA;

/** O admin da conta (a rota /app já leu). */
const MEMBRO_ADMIN = {
  id: "mb-1",
  nome: "Ana",
  email: "ana@teste.com",
  papel: "admin" as const,
  ativo: true,
  user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  criado_em: "2026-10-01T12:00:00.000Z",
  vistos: {},
};

/** O cartão da linha do admin, como a área Ligações o monta (para ver o cartão e o Ligar juntos). */
function CartaoDoBanco() {
  const leitura = useLinhaTelefone();
  const controle = useControleLinha(leitura, () => {});
  return <CartaoLinha leitura={leitura} controle={controle} aoAvisar={() => {}} />;
}

function montarBanco(tel = servidorTelefone(), { canalWhatsApp = false, comCartao = false } = {}) {
  const avisar = vi.fn<(texto: string) => void>();
  const f = criarClienteFalso({ uid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // a conta já lida, como a rota /app deixa: a linha da Configuração guarda o caminho por conta
  qc.setQueryData(opcoesEu(f.cliente).queryKey, MEMBRO_ADMIN);
  const saida = servidorSaida();
  // `carregando`: a conversa nova ainda lê o contato, e o Chat desmonta o botão (P3-15)
  const arvore = (lead: Lead, carregando = false): ReactNode => (
    <QueryClientProvider client={qc}>
      <ProvedorDados fonte="banco" cliente={f.cliente}>
        <ServidorSaidaContexto.Provider value={saida}>
          <ServidorTelefoneContexto.Provider value={tel}>
            {carregando ? (
              <p>Carregando a conversa</p>
            ) : (
              <BotaoLigar
                conversaId={lead.conversaId}
                nome={lead.nome}
                telefone={lead.telefone}
                aoAvisar={avisar}
                canalWhatsApp={canalWhatsApp}
                canalTelefone
              />
            )}
            <LinhaLigacoes oculto={false} />
            {comCartao ? <CartaoDoBanco /> : null}
          </ServidorTelefoneContexto.Provider>
        </ServidorSaidaContexto.Provider>
      </ProvedorDados>
    </QueryClientProvider>
  );
  const r = render(arvore(JULIANA));
  /**
   * Outra conversa no mesmo lugar: o BotaoLigar fica; com `carregando`, ele sai, como na Conversa
   * enquanto o contato da conversa nova carrega.
   */
  const trocar = (lead: Lead, { carregando = false } = {}) => r.rerender(arvore(lead, carregando));
  return { tel, avisar, trocar, qc };
}

/** Abre a janela e espera o Ligar pronto para discar (a leitura e os agentes chegaram). */
async function abrirPronto(nome = "Juliana") {
  fireEvent.click(screen.getByRole("button", { name: `Ligar para ${nome}` }));
  await vi.waitFor(() => expect(ligarPorTelefone()).toBeEnabled());
}

const falhaNoPe = () => painel().querySelector<HTMLElement>("[data-lgr-tel-falha]");
/** O botão do pé pelo lugar, e não pelo nome (que vira "Ligando…" com o pedido no ar). */
const peLigar = () => painel().querySelector<HTMLButtonElement>("[data-lgr-tel-ligar]");

describe("a criação que ainda não se pode desistir relê sozinha (P3-43)", () => {
  const ATIVA_BANCO = estadoLinhaExemplo(comLinha(true), AGORA.toISOString());
  const linhaCom = (extra: Record<string, unknown>) =>
    ({ ok: true, estado: { ...ATIVA_BANCO, ...extra } }) as unknown as Awaited<
      ReturnType<ServidorTelefone["estadoLinha"]>
    >;
  const NO_AR = { ...GEMEO_INCERTO, podeDesistir: false };
  const aviso = () => document.querySelector<HTMLElement>("[data-lg-criacao-incerta]");

  /**
   * O cartão e o Ligar no banco, com a resposta da linha trocável (sem invalidar nada à mão), e um
   * observador que anota se o aviso da criação apareceu em algum momento (ele não pode piscar).
   */
  function montarComLinha(primeira: ReturnType<typeof linhaCom>) {
    let resposta = primeira;
    const tel = servidorTelefone({ estadoLinha: async () => resposta });
    const m = montarBanco(tel, { comCartao: true });
    let viu = false;
    const obs = new MutationObserver(() => {
      if (aviso()) viu = true;
    });
    obs.observe(document.body, { childList: true, subtree: true });
    onTestFinished(() => obs.disconnect());
    return {
      ...m,
      responder: (r: ReturnType<typeof linhaCom>) => {
        resposta = r;
      },
      viuAviso: () => viu,
      lidas: () => tel.estadoLinha.mock.calls.length,
    };
  }

  it("sem a pendência: relê até o servidor autorizar, e o aviso chega com os dois botões", async () => {
    expect(ATIVA_BANCO.linha?.atendePendente).toBe(false);
    const m = montarComLinha(linhaCom({ criacaoIncerta: NO_AR }));
    await carregar();
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    expect(aviso()).toBeNull();
    const antes = m.lidas();
    // o prazo passa no servidor: a tela aberta relê sozinha, sem clique nem invalidação
    m.responder(linhaCom({ criacaoIncerta: GEMEO_INCERTO }));
    await andar(15_000);
    await carregar();
    expect(m.lidas()).toBeGreaterThan(antes);
    expect(aviso()).not.toBeNull();
    expect(within(aviso()!).getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
    expect(
      within(aviso()!).getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }),
    ).toBeEnabled();
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    // liberado, a releitura sozinha para
    const liberado = m.lidas();
    await andar(60_000);
    expect(m.lidas()).toBe(liberado);
  });

  it("com a pendência: o Tentar de novo já está, e o Desistir chega com a autorização do servidor", async () => {
    const m = montarComLinha(linhaCom({ pendencias: ["criacao_incerta"], criacaoIncerta: NO_AR }));
    await carregar();
    expect(aviso()).not.toBeNull();
    expect(within(aviso()!).getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
    expect(cartao()!.querySelector("#lg-linha-desistir")).toBeNull();
    // o relógio local não libera o Desistir: só a resposta do servidor
    await andar(15_000);
    await carregar();
    expect(cartao()!.querySelector("#lg-linha-desistir")).toBeNull();
    const antes = m.lidas();
    m.responder(linhaCom({ pendencias: ["criacao_incerta"], criacaoIncerta: GEMEO_INCERTO }));
    await andar(15_000);
    await carregar();
    expect(m.lidas()).toBeGreaterThan(antes);
    expect(
      within(aviso()!).getByRole("button", { name: textos.TEXTO_LINHA.desistirCriacao }),
    ).toBeEnabled();
  });

  it("a intenção some (a criação normal): o aviso não pisca, a releitura para, e o Ligar segue com o gêmeo", async () => {
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    const m = montarComLinha(linhaCom({ criacaoIncerta: NO_AR }));
    await carregar();
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    const antes = m.lidas();
    m.responder(linhaCom({}));
    await andar(15_000);
    await carregar();
    expect(m.lidas()).toBeGreaterThan(antes);
    const depois = m.lidas();
    await andar(60_000);
    expect(m.lidas()).toBe(depois);
    expect(m.viuAviso()).toBe(false);
    expect(cartao()).toHaveAttribute("data-situacao", "ativa");
    // o Ligar usa o gêmeo comprovado da Nina, como antes
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await carregar();
    expect(ligarPorTelefone()).toBeEnabled();
  });
});

describe("o Por telefone no banco", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it("o seletor de números: cada um diz se está bloqueado, e o pedido leva o número escolhido", async () => {
    const { tel, avisar } = montarBanco();
    await abrirPronto();
    const numeros = painel().querySelector<HTMLElement>("[data-lgr-numeros]")!;
    const radios = within(numeros).getAllByRole("radio");
    expect(radios).toHaveLength(3);
    expect(radios[0]).toBeChecked();
    expect(radios[2]).toBeDisabled();
    expect(numeros).toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.bloqueado);
    expect(numeros).toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.foraDoBrasil);
    // o número bloqueado: a prévia relê (P3-19), e o motivo e o Ligar desabilitado
    const lidas = tel.estadoLigar.mock.calls.length;
    fireEvent.click(radios[1]!);
    expect(ligarPorTelefone()).toBeDisabled();
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-bloqueio='nao_ligar']")).toHaveTextContent(
        "pela equipe",
      ),
    );
    expect(tel.estadoLigar.mock.calls.length).toBe(lidas + 1);
    expect(ligarPorTelefone()).toBeDisabled();
    // de volta ao primeiro: relê de novo, e liga com ele e com o agente marcado
    fireEvent.click(radios[0]!);
    expect(ligarPorTelefone()).toBeDisabled();
    await vi.waitFor(() => expect(ligarPorTelefone()).toBeEnabled());
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith("Ligando para Juliana…"));
    expect(tel.ligar).toHaveBeenCalledWith({
      conversaId: "cv-1",
      numero: "+5548988446890",
      agenteId: "ag-n",
    });
    expect(document.querySelector("[data-lgr-painel]")).toBeNull();
  });

  it("o não ligar vai ao servidor com o número escolhido, e nada disca até a releitura", async () => {
    const tel = servidorTelefone();
    montarBanco(tel);
    await abrirPronto();
    const releitura = adiada<ResultadoEstadoLigarTelefone>();
    tel.estadoLigar.mockImplementationOnce(() => releitura.promessa);
    fireEvent.click(
      within(painel()).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.marcar }),
    );
    fireEvent.click(
      within(painel()).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.marcarConfirmar }),
    );
    await vi.waitFor(() => expect(painel()).toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.marcado));
    expect(tel.marcarNaoLigar).toHaveBeenCalledWith("cv-1", "+5548988446890");
    // a leitura de antes de marcar não vale: "Conferindo o número de novo…" e o Ligar travado
    expect(painel()).toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.reconferindo);
    expect(ligarPorTelefone()).toBeDisabled();
    const marcados = NUMEROS.map((n) =>
      n.discavel
        ? { ...n, oposicao: { desde: AGORA.toISOString(), origem: "equipe" as const } }
        : n,
    );
    await act(async () => releitura.entregar(lido({ numeros: marcados })));
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-bloqueio='nao_ligar']")).not.toBeNull(),
    );
    expect(painel()).not.toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.reconferindo);
    expect(ligarPorTelefone()).toBeDisabled();
  });

  it('o Liberar manda o número na forma do banco, sem o "+", e a recusa aparece no pé (v2.1, item 3)', async () => {
    // o número da Juliana com o "não ligar", e o admin pode liberar
    const bloqueado = lido({ podeLiberar: true, numeros: [NUMEROS[1]!] });
    const tel = servidorTelefone({ estadoLigar: async () => bloqueado });
    montarBanco(tel);
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    const liberar = () =>
      within(painel()).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.liberar });
    const confirmar = () =>
      fireEvent.click(
        within(painel().querySelector<HTMLElement>("[data-lgr-confirma='liberar']")!).getByRole(
          "button",
          { name: textos.TEXTO_LIGAR_TELEFONE.liberarConfirmar },
        ),
      );
    await vi.waitFor(() => expect(liberar()).toBeEnabled());
    fireEvent.click(liberar());
    confirmar();
    await vi.waitFor(() =>
      expect(painel()).toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.liberado),
    );
    // a forma canônica, como o "não ligar" fica gravado (o discável "+55..." o servidor recusa)
    expect(tel.liberar).toHaveBeenCalledWith("5548999990000");
    expect(falhaNoPe()).toBeNull();
    // o servidor que recusa: o texto aparece no pé, com o que fazer, e não "Número liberado."
    tel.liberar.mockImplementationOnce(async () => msgLinha.numeroInvalido());
    await vi.waitFor(() => expect(liberar()).toBeEnabled());
    fireEvent.click(liberar());
    confirmar();
    await vi.waitFor(() =>
      expect(falhaNoPe()).toHaveTextContent(msgLinha.numeroInvalido().mensagem),
    );
    expect(falhaNoPe()).toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.corrijaNaFicha);
    expect(painel()).not.toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.liberado);
  });

  it("numeroParaLiberar: o discável vira a forma canônica; sem ela, vai o valor gravado", () => {
    expect(numeroParaLiberar({ discavel: "+5548999990000", valor: "5548999990000" })).toBe(
      "5548999990000",
    );
    // o celular antigo de 12 dígitos ganha o 9, como no banco
    expect(numeroParaLiberar({ discavel: null, valor: "554899990000" })).toBe("5548999990000");
    expect(numeroParaLiberar({ discavel: null, valor: "493012345678" })).toBe("493012345678");
  });

  it("a recusa de última hora mostra o texto do servidor e relê o número", async () => {
    const tel = servidorTelefone({
      ligar: async () => ({
        ok: false,
        erro: "nao_ligar",
        mensagem: textoDaRecusa("nao_ligar"),
      }),
    });
    montarBanco(tel);
    await abrirPronto();
    tel.estadoLigar.mockImplementation(async () =>
      lido({
        numeros: NUMEROS.map((n, i) =>
          i === 0 ? { ...n, oposicao: { desde: AGORA.toISOString(), origem: "voz" } } : n,
        ),
      }),
    );
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(falhaNoPe()).toHaveTextContent(textoDaRecusa("nao_ligar")));
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-bloqueio='nao_ligar']")).not.toBeNull(),
    );
    expect(tel.estadoLigar).toHaveBeenCalledTimes(2);
    expect(ligarPorTelefone()).toBeDisabled();
  });

  it("a releitura que falha vale mais que o estado anterior, e o Tentar de novo relê", async () => {
    const tel = servidorTelefone({ ligar: async () => FALHA_PROVEDOR });
    montarBanco(tel);
    await abrirPronto();
    tel.estadoLigar.mockImplementationOnce(async () => ({
      ok: false,
      erro: "erro_ao_ler",
      mensagem: "Não conseguimos conferir o número agora.",
    }));
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-tel-leitura='falhou']")).toHaveTextContent(
        "Não conseguimos conferir o número agora.",
      ),
    );
    // sem o estado anterior, sem o Ligar
    expect(within(painel()).queryByRole("button", { name: "Ligar por telefone" })).toBeNull();
    expect(painel().querySelector("[data-lgr-numeros]")).toBeNull();
    fireEvent.click(
      within(painel()).getByRole("button", { name: textos.TEXTO_LINHA.tentarDeNovo }),
    );
    await vi.waitFor(() => expect(ligarPorTelefone()).toBeEnabled());
    expect(painel().querySelector("[data-lgr-tel-leitura]")).toBeNull();
  });

  it("o canal que some na releitura vale mais que o estado anterior", async () => {
    const tel = servidorTelefone();
    montarBanco(tel);
    await abrirPronto();
    tel.estadoLigar.mockImplementation(async () => TELEFONE_INDISPONIVEL);
    fireEvent.click(
      within(painel()).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.marcar }),
    );
    fireEvent.click(
      within(painel()).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.marcarConfirmar }),
    );
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-tel-sem-canal]")).toHaveTextContent(
        textos.TEXTO_LINHA.edgeAtendente,
      ),
    );
    expect(within(painel()).queryByRole("button", { name: "Ligar por telefone" })).toBeNull();
  });

  it("o bloqueio que passa sozinho (o horário) tem o Conferir de novo", async () => {
    const tel = servidorTelefone({ estadoLigar: async () => comMotivo("fora_do_horario") });
    montarBanco(tel);
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    const bloqueio = await vi.waitFor(() => {
      const b = painel().querySelector<HTMLElement>("[data-lgr-bloqueio='fora_do_horario']");
      expect(b).not.toBeNull();
      return b!;
    });
    expect(ligarPorTelefone()).toBeDisabled();
    // deu a hora: a releitura solta o Ligar sem fechar a janela
    tel.estadoLigar.mockImplementation(async () => LIVRE);
    fireEvent.click(
      within(bloqueio).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.conferirDeNovo }),
    );
    await vi.waitFor(() => expect(ligarPorTelefone()).toBeEnabled());
    // o "não ligar" não passa sozinho: sem o Conferir de novo
    fireEvent.click(within(painel()).getAllByRole("radio")[1]!);
    expect(
      within(painel()).queryByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.conferirDeNovo }),
    ).toBeNull();
  });

  it("P3-7: o motivo geral que vence sozinho relê na hora do reavaliarEm, sem clique", async () => {
    const tel = servidorTelefone({
      estadoLigar: async () =>
        comMotivo("fora_do_horario", {
          motivoGeral: "fora_do_horario",
          reavaliarEm: new Date(Date.now() + 200).toISOString(),
        }),
    });
    montarBanco(tel);
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-bloqueio='fora_do_horario']")).not.toBeNull(),
    );
    expect(ligarPorTelefone()).toBeDisabled();
    tel.estadoLigar.mockImplementation(async () => LIVRE);
    await vi.waitFor(() => expect(ligarPorTelefone()).toBeEnabled(), { timeout: 4000 });
    expect(tel.estadoLigar).toHaveBeenCalledTimes(2);
  });

  it("P3-1: as funções velhas na hora de ligar mantêm o motivo, e a janela relê", async () => {
    const tel = servidorTelefone({ ligar: async () => FUNCOES_VELHAS });
    montarBanco(tel);
    await abrirPronto();
    tel.estadoLigar.mockImplementation(async () => FUNCOES_VELHAS);
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-tel-sem-canal]")).toHaveTextContent(
        MENSAGEM_FUNCOES_VELHAS,
      ),
    );
    expect(painel()).not.toHaveTextContent(textos.TEXTO_LINHA.edgeAtendente);
    expect(tel.ligar).toHaveBeenCalledTimes(1);
  });

  it("a resposta atrasada de uma conversa não mexe na janela da outra", async () => {
    const tel = servidorTelefone();
    const { avisar, trocar } = montarBanco(tel);
    await abrirPronto();
    const lenta = adiada<ResultadoLigarTelefone>();
    tel.ligar.mockImplementationOnce(() => lenta.promessa);
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(peLigar()).toHaveTextContent("Ligando…"));
    // outra conversa: a janela fecha; a do Marcos abre e ganha um objetivo
    trocar(MARCOS);
    await vi.waitFor(() => expect(document.querySelector("[data-lgr-painel]")).toBeNull());
    await abrirPronto("Marcos");
    const objetivo = within(painel()).getByLabelText("Objetivo da ligação (opcional)");
    fireEvent.change(objetivo, { target: { value: "retomar a proposta" } });
    // a recusa da Juliana chega: vira um aviso que diz de quem é, e a janela do Marcos fica
    await act(async () => lenta.entregar(FALHA_PROVEDOR));
    await vi.waitFor(() =>
      expect(avisar).toHaveBeenCalledWith(
        textos.TEXTO_LIGAR_TELEFONE.deOutraJanela("Juliana", FALHA_PROVEDOR.mensagem),
      ),
    );
    expect(painel()).not.toBeNull();
    expect(within(painel()).getByLabelText("Objetivo da ligação (opcional)")).toHaveValue(
      "retomar a proposta",
    );
    expect(falhaNoPe()).toBeNull();
    expect(ligarPorTelefone()).toBeEnabled();
  });

  it("respostas fora de ordem: cada uma fala do seu lead e só a da janela aberta a fecha", async () => {
    const tel = servidorTelefone();
    const { avisar, trocar } = montarBanco(tel);
    const deJuliana = adiada<ResultadoLigarTelefone>();
    const deMarcos = adiada<ResultadoLigarTelefone>();
    tel.ligar
      .mockImplementationOnce(() => deJuliana.promessa)
      .mockImplementationOnce(() => deMarcos.promessa);
    await abrirPronto();
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(tel.ligar).toHaveBeenCalledTimes(1));
    trocar(MARCOS);
    await vi.waitFor(() => expect(document.querySelector("[data-lgr-painel]")).toBeNull());
    await abrirPronto("Marcos");
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(tel.ligar).toHaveBeenCalledTimes(2));
    // a do Marcos chega primeiro e fecha a janela dele
    await act(async () => deMarcos.entregar({ ok: true, ligacaoId: "lg-m" }));
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith("Ligando para Marcos…"));
    expect(document.querySelector("[data-lgr-painel]")).toBeNull();
    // a da Juliana chega depois, com a janela do Marcos aberta de novo: só o aviso
    await abrirPronto("Marcos");
    await act(async () => deJuliana.entregar({ ok: true, ligacaoId: "lg-j" }));
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith("Ligando para Juliana…"));
    expect(painel()).not.toBeNull();
    expect(ligarPorTelefone()).toBeEnabled();
  });

  it("a tentativa pendente fica presa ao destino ao fechar e abrir a janela", async () => {
    const tel = servidorTelefone();
    const { avisar } = montarBanco(tel);
    await abrirPronto();
    const lenta = adiada<ResultadoLigarTelefone>();
    tel.ligar.mockImplementationOnce(() => lenta.promessa);
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(peLigar()).toHaveTextContent("Ligando…"));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await vi.waitFor(() => expect(document.querySelector("[data-lgr-painel]")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await vi.waitFor(() => expect(peLigar()).toHaveTextContent("Ligando…"));
    expect(peLigar()).toBeDisabled();
    // a resposta é da abertura anterior: avisa, e esta janela fica aberta. A ligação saiu, então
    // a prévia que esta abertura leu antes não vale: ela relê e mostra a ligação em andamento (P3-15)
    const lidas = tel.estadoLigar.mock.calls.length;
    tel.estadoLigar.mockImplementation(async () => RESERVA_PRESA);
    await act(async () => lenta.entregar({ ok: true, ligacaoId: "lg-t1" }));
    expect(peLigar()).toBeDisabled();
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith("Ligando para Juliana…"));
    expect(painel()).not.toBeNull();
    await vi.waitFor(() =>
      expect(
        painel().querySelector("[data-lgr-bloqueio='ligacao_em_andamento']"),
      ).toHaveTextContent(textos.TEXTO_RECUSA_COMPLETA.ligacao_em_andamento!),
    );
    expect(tel.estadoLigar.mock.calls.length).toBe(lidas + 1);
    expect(ligarPorTelefone()).toBeDisabled();
  });

  it("P3-33: o limite de tentativas sai da prévia que bloqueou, e não da leitura da linha", async () => {
    // a linha lida antes ainda diz 5; outra sessão baixou para 3, e a prévia nova já bloqueia
    const linha = estadoLinhaExemplo(
      comTelefoneExemplo(criarEstadoInicial(AGORA), AGORA),
      AGORA.toISOString(),
    );
    const comCinco = { ...linha, linha: { ...linha.linha!, tentativasPorContato: 5 } };
    const comTres = textoDaRecusa("limite_tentativas_contato", { tentativas: 3 });
    const tel = servidorTelefone({
      estadoLinha: async () => ({ ok: true, estado: comCinco }),
      estadoLigar: async () =>
        lido({
          numeros: [
            numero({ valor: "5548988446890", bloqueio: "limite_tentativas_contato" }),
            numero({ valor: "5548999990001", bloqueio: "limite_tentativas_contato" }),
          ],
          motivo: "limite_tentativas_contato",
          texto: comTres,
        }),
    });
    montarBanco(tel);
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    const bloqueio = () =>
      painel().querySelector<HTMLElement>("[data-lgr-bloqueio='limite_tentativas_contato']");
    await vi.waitFor(() => expect(bloqueio()).toHaveTextContent(comTres));
    expect(bloqueio()).not.toHaveTextContent("5 tentativas");
    // o outro número não tem o valor nesta leitura: a frase genérica
    const radios = within(painel().querySelector<HTMLElement>("[data-lgr-numeros]")!).getAllByRole(
      "radio",
    );
    fireEvent.click(radios[1]!);
    await vi.waitFor(() =>
      expect(bloqueio()).toHaveTextContent(textoDaRecusa("limite_tentativas_contato")),
    );
    expect(bloqueio()).not.toHaveTextContent("5 tentativas");
    expect(tel.estadoLinha).toHaveBeenCalled();
  });

  it("P3-31: o sucesso que chega com a primeira prévia da nova abertura em voo pede outra leitura", async () => {
    const tel = servidorTelefone();
    const { avisar } = montarBanco(tel);
    await abrirPronto();
    const lenta = adiada<ResultadoLigarTelefone>();
    tel.ligar.mockImplementationOnce(() => lenta.promessa);
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(peLigar()).toHaveTextContent("Ligando…"));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await vi.waitFor(() => expect(document.querySelector("[data-lgr-painel]")).toBeNull());
    // a nova abertura começa a prévia antes da resposta, e ela fica retida
    const retida = adiada<ResultadoEstadoLigarTelefone>();
    tel.estadoLigar.mockImplementationOnce(() => retida.promessa);
    const antes = tel.estadoLigar.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await vi.waitFor(() => expect(tel.estadoLigar.mock.calls.length).toBe(antes + 1));
    // a próxima leitura já mostra a reserva em andamento
    tel.estadoLigar.mockImplementation(async () => RESERVA_PRESA);
    await act(async () => lenta.entregar({ ok: true, ligacaoId: "lg-t1" }));
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith("Ligando para Juliana…"));
    // a prévia em voo começou antes da resposta: a tela a troca por uma nova, sem esperar a retida
    await vi.waitFor(() => expect(tel.estadoLigar.mock.calls.length).toBe(antes + 2));
    await vi.waitFor(() =>
      expect(
        painel().querySelector("[data-lgr-bloqueio='ligacao_em_andamento']"),
      ).toHaveTextContent(textos.TEXTO_RECUSA_COMPLETA.ligacao_em_andamento!),
    );
    expect(ligarPorTelefone()).toBeDisabled();
    // a retida chega depois, livre: é de uma geração velha e não muda nada
    await act(async () => retida.entregar(LIVRE));
    expect(painel().querySelector("[data-lgr-bloqueio='ligacao_em_andamento']")).not.toBeNull();
    expect(ligarPorTelefone()).toBeDisabled();
    expect(tel.estadoLigar.mock.calls.length).toBe(antes + 2);
  });

  it("P3-31: a releitura depois do sucesso que falha não relê sem fim", async () => {
    const tel = servidorTelefone();
    montarBanco(tel);
    await abrirPronto();
    const lenta = adiada<ResultadoLigarTelefone>();
    tel.ligar.mockImplementationOnce(() => lenta.promessa);
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(peLigar()).toHaveTextContent("Ligando…"));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await vi.waitFor(() => expect(document.querySelector("[data-lgr-painel]")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await vi.waitFor(() => expect(peLigar()).toHaveTextContent("Ligando…"));
    const lidas = tel.estadoLigar.mock.calls.length;
    // a leitura falha depois de um instante, como na rede (a releitura chega a ficar em voo)
    tel.estadoLigar.mockImplementation(async () => {
      await new Promise((ok) => setTimeout(ok, 5));
      return msgLigarTelefone.erroAoLer();
    });
    await act(async () => lenta.entregar({ ok: true, ligacaoId: "lg-t1" }));
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-tel-leitura='falhou']")).not.toBeNull(),
    );
    await act(async () => {
      await new Promise((ok) => setTimeout(ok, 80));
    });
    expect(tel.estadoLigar.mock.calls.length).toBe(lidas + 1);
  });

  it("P3-15: A, B carregando e A de novo, com o pedido no ar: o destino continua preso", async () => {
    const tel = servidorTelefone();
    const { avisar, trocar } = montarBanco(tel);
    await abrirPronto();
    const lenta = adiada<ResultadoLigarTelefone>();
    tel.ligar.mockImplementationOnce(() => lenta.promessa);
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(peLigar()).toHaveTextContent("Ligando…"));
    // o Marcos ainda carrega: o botão sai; depois a Juliana, que também passa pelo carregando
    trocar(MARCOS, { carregando: true });
    expect(screen.queryByRole("button", { name: /^Ligar para/ })).toBeNull();
    trocar(MARCOS);
    trocar(JULIANA, { carregando: true });
    trocar(JULIANA);
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await vi.waitFor(() => expect(peLigar()).toHaveTextContent("Ligando…"));
    expect(peLigar()).toBeDisabled();
    // a resposta chega: a janela relê e mostra a ligação em andamento, sem soltar o destino
    tel.estadoLigar.mockImplementation(async () => RESERVA_PRESA);
    await act(async () => lenta.entregar({ ok: true, ligacaoId: "lg-t1" }));
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith("Ligando para Juliana…"));
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-bloqueio='ligacao_em_andamento']")).not.toBeNull(),
    );
    expect(ligarPorTelefone()).toBeDisabled();
  });

  it("P3-15: a recusa que chega com o botão desmontado vira aviso, e não fica na volta", async () => {
    const tel = servidorTelefone();
    const { avisar, trocar } = montarBanco(tel);
    await abrirPronto();
    const lenta = adiada<ResultadoLigarTelefone>();
    tel.ligar.mockImplementationOnce(() => lenta.promessa);
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(peLigar()).toHaveTextContent("Ligando…"));
    trocar(MARCOS, { carregando: true });
    await act(async () => lenta.entregar(FALHA_PROVEDOR));
    await vi.waitFor(() =>
      expect(avisar).toHaveBeenCalledWith(
        textos.TEXTO_LIGAR_TELEFONE.deOutraJanela("Juliana", FALHA_PROVEDOR.mensagem),
      ),
    );
    trocar(JULIANA);
    await abrirPronto();
    expect(falhaNoPe()).toBeNull();
  });

  it("P3-19: trocar de número relê a prévia, e só a leitura mais nova vale", async () => {
    const livres = [
      numero({ valor: "5548988446890", formatado: "+55 48 98844-6890" }),
      numero({ valor: "5548977770000", formatado: "+55 48 97777-0000" }),
    ];
    const tel = servidorTelefone({ estadoLigar: async () => lido({ numeros: livres }) });
    montarBanco(tel);
    await abrirPronto();
    const radios = () =>
      within(painel().querySelector<HTMLElement>("[data-lgr-numeros]")!).getAllByRole("radio");
    // depois de abrir, a equipe desliga as saídas: a troca para o segundo número relê e mostra
    const desligadas = comMotivo("saida_desligada", {
      numeros: livres,
      motivoGeral: "saida_desligada",
    });
    tel.estadoLigar.mockImplementation(async () => desligadas);
    fireEvent.click(radios()[1]!);
    expect(ligarPorTelefone()).toBeDisabled();
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-bloqueio='saida_desligada']")).not.toBeNull(),
    );
    expect(ligarPorTelefone()).toBeDisabled();
    // uma leitura lenta e outra rápida: a lenta (de antes) chega por último e não vale
    const lenta = adiada<ResultadoEstadoLigarTelefone>();
    tel.estadoLigar.mockImplementationOnce(() => lenta.promessa);
    fireEvent.click(radios()[0]!);
    fireEvent.click(radios()[1]!);
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-bloqueio='saida_desligada']")).not.toBeNull(),
    );
    await act(async () => lenta.entregar(lido({ numeros: livres })));
    expect(painel().querySelector("[data-lgr-bloqueio='saida_desligada']")).not.toBeNull();
    expect(ligarPorTelefone()).toBeDisabled();
  });

  it("P3-20: cada número em oposição mostra a data e a origem dele", async () => {
    const a = numero({
      valor: "5548988446890",
      formatado: "+55 48 98844-6890",
      oposicao: { desde: "2026-11-28T12:00:00.000Z", origem: "voz" },
    });
    const b = numero({
      valor: "5548999990000",
      formatado: "+55 48 99999-0000",
      oposicao: { desde: "2026-11-30T12:00:00.000Z", origem: "equipe" },
    });
    const c = numero({ valor: "5548977770000", formatado: "+55 48 97777-0000" });
    const deA = textoDaRecusa("nao_ligar", { oposicao: a.oposicao! });
    const deB = textoDaRecusa("nao_ligar", { oposicao: b.oposicao! });
    // o servidor manda o texto calculado para o primeiro número (o A)
    const tel = servidorTelefone({
      estadoLigar: async () => lido({ numeros: [a, b, c], motivo: "nao_ligar", texto: deA }),
    });
    montarBanco(tel);
    await abrirPronto();
    const radios = () =>
      within(painel().querySelector<HTMLElement>("[data-lgr-numeros]")!).getAllByRole("radio");
    const bloqueio = () => painel().querySelector<HTMLElement>("[data-lgr-bloqueio='nao_ligar']");
    fireEvent.click(radios()[1]!);
    await vi.waitFor(() => expect(bloqueio()).toHaveTextContent(deB));
    expect(bloqueio()).not.toHaveTextContent(deA);
    fireEvent.click(radios()[0]!);
    await vi.waitFor(() => expect(bloqueio()).toHaveTextContent(deA));
    expect(bloqueio()).not.toHaveTextContent(deB);
  });

  it("P3-16: a prontidão dos agentes no telefone: lendo trava, e a falha tem o Tentar de novo", async () => {
    const leitura = adiada<ResultadoAgentesNosCanais>();
    const tel = servidorTelefone({ agentesNosCanais: () => leitura.promessa });
    montarBanco(tel);
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-prontidao='lendo']")).toHaveTextContent(
        textos.TEXTO_LIGAR_TELEFONE.conferindoAgentes,
      ),
    );
    await vi.waitFor(() => expect(painel().querySelector("[data-lgr-numeros]")).not.toBeNull());
    expect(ligarPorTelefone()).toBeDisabled();
    await act(async () => leitura.entregar(msgLinha.erroAoLer()));
    const falhou = await vi.waitFor(() => {
      const e = painel().querySelector<HTMLElement>("[data-lgr-prontidao='falhou']");
      expect(e).not.toBeNull();
      return e!;
    });
    expect(within(falhou).getByRole("alert")).toHaveTextContent(
      textos.TEXTO_LIGAR_TELEFONE.agentesSemLeitura,
    );
    expect(ligarPorTelefone()).toBeDisabled();
    tel.agentesNosCanais.mockImplementation(async () => ({
      ok: true,
      agentes: [
        {
          agenteId: "ag-n",
          whatsapp: null,
          telefone: "em_dia",
          erroTelefone: null,
          gemeoExiste: true,
        },
      ],
    }));
    fireEvent.click(within(falhou).getByRole("button", { name: textos.TEXTO_LINHA.tentarDeNovo }));
    await vi.waitFor(() => expect(ligarPorTelefone()).toBeEnabled());
    expect(painel().querySelector("[data-lgr-prontidao]")).toBeNull();
  });

  it("P3-16: a recusa por agente sem o gêmeo relê a prontidão, e o agente fica marcado", async () => {
    const tel = servidorTelefone({
      agentesNosCanais: async () => ({
        ok: true,
        agentes: [
          {
            agenteId: "ag-n",
            whatsapp: null,
            telefone: "em_dia",
            erroTelefone: null,
            gemeoExiste: true,
          },
        ],
      }),
      ligar: async () => msgLigarTelefone.recusa("agente_indisponivel"),
    });
    montarBanco(tel);
    await abrirPronto();
    const lidas = tel.agentesNosCanais.mock.calls.length;
    tel.agentesNosCanais.mockImplementation(async () => ({
      ok: true,
      agentes: [
        {
          agenteId: "ag-n",
          whatsapp: null,
          telefone: "ausente",
          erroTelefone: null,
          gemeoExiste: false,
        },
      ],
    }));
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() =>
      expect(falhaNoPe()).toHaveTextContent(textoDaRecusa("agente_indisponivel")),
    );
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-agente-sem-telefone]")).not.toBeNull(),
    );
    expect(tel.agentesNosCanais.mock.calls.length).toBeGreaterThan(lidas);
    expect(ligarPorTelefone()).toBeDisabled();
  });

  it("P3-26: sem o registro do agente no telefone (a telefonia indisponível ou o agente omitido), o Ligar não disca e oferece reler", async () => {
    const tel = servidorTelefone({ agentesNosCanais: async () => TELEFONE_INDISPONIVEL });
    montarBanco(tel);
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    const semRegistro = await vi.waitFor(() => {
      const e = painel().querySelector<HTMLElement>("[data-lgr-prontidao='sem-registro']");
      expect(e).not.toBeNull();
      return e!;
    });
    await vi.waitFor(() => expect(painel().querySelector("[data-lgr-numeros]")).not.toBeNull());
    expect(ligarPorTelefone()).toBeDisabled();
    expect(within(semRegistro).getByRole("alert")).toHaveTextContent(
      textos.TEXTO_LIGAR_TELEFONE.agentesSemLeitura,
    );
    expect(ligarPorTelefone().getAttribute("aria-describedby") ?? "").toContain(
      within(semRegistro).getByRole("alert").id,
    );
    // a leitura nova traz outro agente, e a Nina (a escolhida) fica de fora: ainda não disca
    tel.agentesNosCanais.mockImplementation(async () => ({
      ok: true,
      agentes: [
        {
          agenteId: "ag-x",
          whatsapp: null,
          telefone: "em_dia",
          erroTelefone: null,
          gemeoExiste: true,
        },
      ],
    }));
    const lidas = tel.agentesNosCanais.mock.calls.length;
    fireEvent.click(
      within(semRegistro).getByRole("button", { name: textos.TEXTO_LINHA.tentarDeNovo }),
    );
    await vi.waitFor(() => expect(tel.agentesNosCanais.mock.calls.length).toBeGreaterThan(lidas));
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-prontidao='sem-registro']")).not.toBeNull(),
    );
    expect(ligarPorTelefone()).toBeDisabled();
    // com o registro da Nina, ela liga
    tel.agentesNosCanais.mockImplementation(async () => NINA_NO_TELEFONE);
    fireEvent.click(
      within(painel().querySelector<HTMLElement>("[data-lgr-prontidao='sem-registro']")!).getByRole(
        "button",
        { name: textos.TEXTO_LINHA.tentarDeNovo },
      ),
    );
    await vi.waitFor(() => expect(ligarPorTelefone()).toBeEnabled());
    expect(painel().querySelector("[data-lgr-prontidao]")).toBeNull();
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(tel.ligar).toHaveBeenCalledTimes(1));
  });

  it("P3-26: a prontidão invalidada não liga até a releitura; a releitura comum mantém a lista válida", async () => {
    const tel = servidorTelefone();
    const { qc } = montarBanco(tel);
    await abrirPronto();
    // a releitura comum (o mesmo dado relido): a lista em cache continua valendo
    const comum = adiada<ResultadoAgentesNosCanais>();
    tel.agentesNosCanais.mockImplementation(() => comum.promessa);
    void qc.refetchQueries({ queryKey: CHAVES_TELEFONE.canais });
    await vi.waitFor(() => expect(tel.agentesNosCanais).toHaveBeenCalledTimes(2));
    expect(ligarPorTelefone()).toBeEnabled();
    await act(async () => comum.entregar(NINA_NO_TELEFONE));
    // uma mudança põe a lista em dúvida (a Nina perdeu o gêmeo no meio): nada liga até a resposta
    const nova = adiada<ResultadoAgentesNosCanais>();
    tel.agentesNosCanais.mockImplementation(() => nova.promessa);
    void qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.canais });
    await vi.waitFor(() => expect(ligarPorTelefone()).toBeDisabled());
    expect(painel().querySelector("[data-lgr-prontidao='lendo']")).not.toBeNull();
    await act(async () =>
      nova.entregar({
        ok: true,
        agentes: [
          {
            agenteId: "ag-n",
            whatsapp: null,
            telefone: "ausente",
            erroTelefone: null,
            gemeoExiste: false,
          },
        ],
      }),
    );
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-agente-sem-telefone]")).not.toBeNull(),
    );
    expect(ligarPorTelefone()).toBeDisabled();
    expect(tel.ligar).not.toHaveBeenCalled();
  });

  it("P3-35: a invalidação por cima de uma releitura em voo trava o Ligar até a releitura nova", async () => {
    const tel = servidorTelefone();
    const { qc } = montarBanco(tel);
    await abrirPronto();
    // a releitura comum começa e fica sem resposta: a lista em cache segue valendo
    const comum = adiada<ResultadoAgentesNosCanais>();
    tel.agentesNosCanais.mockImplementation(() => comum.promessa);
    void qc.refetchQueries({ queryKey: CHAVES_TELEFONE.canais });
    await vi.waitFor(() => expect(tel.agentesNosCanais).toHaveBeenCalledTimes(2));
    // o React Query avisa a tela no tique seguinte: a tela já mostra a releitura em voo
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(ligarPorTelefone()).toBeEnabled();
    // a invalidação chega por cima, com as duas respostas presas: a lista, o erro e o "lendo" não
    // mudam, mas o Ligar trava
    const nova = adiada<ResultadoAgentesNosCanais>();
    tel.agentesNosCanais.mockImplementation(() => nova.promessa);
    void qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.canais });
    await vi.waitFor(() => expect(tel.agentesNosCanais).toHaveBeenCalledTimes(3));
    await vi.waitFor(() => expect(ligarPorTelefone()).toBeDisabled());
    expect(painel().querySelector("[data-lgr-prontidao='lendo']")).not.toBeNull();
    // a resposta da releitura cancelada não solta o Ligar
    await act(async () => comum.entregar(NINA_NO_TELEFONE));
    expect(ligarPorTelefone()).toBeDisabled();
    // a resposta nova solta
    await act(async () => nova.entregar(NINA_NO_TELEFONE));
    await vi.waitFor(() => expect(ligarPorTelefone()).toBeEnabled());
    expect(painel().querySelector("[data-lgr-prontidao]")).toBeNull();
    expect(tel.ligar).not.toHaveBeenCalled();
  });

  it("P3-34: o erro de criação (sem o gêmeo) não liga, nem na leitura depois da recusa", async () => {
    // a leitura diz em dia; a ligação é recusada porque o gêmeo sumiu (a criação de novo falhou)
    const tel = servidorTelefone({
      ligar: async () => msgLigarTelefone.recusa("agente_indisponivel"),
    });
    montarBanco(tel);
    await abrirPronto();
    const lidas = tel.agentesNosCanais.mock.calls.length;
    tel.agentesNosCanais.mockImplementation(async () => ({
      ok: true,
      agentes: [
        {
          agenteId: "ag-n",
          whatsapp: null,
          telefone: "erro",
          erroTelefone: "A ElevenLabs recusou a criação do agente.",
          gemeoExiste: false,
        },
      ],
    }));
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() =>
      expect(falhaNoPe()).toHaveTextContent(textoDaRecusa("agente_indisponivel")),
    );
    // a segunda leitura (depois da recusa) traz o erro sem o gêmeo: o agente fica marcado e o
    // Ligar não volta
    await vi.waitFor(() => expect(tel.agentesNosCanais.mock.calls.length).toBeGreaterThan(lidas));
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-agente-sem-telefone]")).not.toBeNull(),
    );
    expect(ligarPorTelefone()).toBeDisabled();
    expect(painel()).toHaveTextContent(textos.TEXTO_LIGAR_TELEFONE.agenteSemTelefone);
    expect(tel.ligar).toHaveBeenCalledTimes(1);
  });

  it("P3-34: sem o campo do gêmeo (a resposta de antes dele), o erro conta como não confirmado", async () => {
    // a forma de antes do campo, que o contrato de hoje não aceita mais
    const antiga = {
      ok: true,
      agentes: [
        {
          agenteId: "ag-n",
          whatsapp: null,
          telefone: "erro",
          erroTelefone: "A ElevenLabs recusou o agente.",
        },
      ],
    } as ResultadoAgentesNosCanais;
    const tel = servidorTelefone({ agentesNosCanais: async () => antiga });
    montarBanco(tel);
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await vi.waitFor(() =>
      expect(painel().querySelector("[data-lgr-agente-sem-telefone]")).not.toBeNull(),
    );
    await vi.waitFor(() => expect(painel().querySelector("[data-lgr-numeros]")).not.toBeNull());
    expect(ligarPorTelefone()).toBeDisabled();
    expect(painel().querySelector("[data-lgr-agente-sem-telefone]")).toHaveTextContent(
      textoDaRecusa("agente_indisponivel"),
    );
    expect(tel.ligar).not.toHaveBeenCalled();
  });

  it("P3-34: o erro de atualização (o gêmeo existe) liga", async () => {
    const tel = servidorTelefone({
      agentesNosCanais: async () => ({
        ok: true,
        agentes: [
          {
            agenteId: "ag-n",
            whatsapp: null,
            telefone: "erro",
            erroTelefone: "A ElevenLabs recusou a mudança do agente.",
            gemeoExiste: true,
          },
        ],
      }),
    });
    montarBanco(tel);
    await abrirPronto();
    expect(painel().querySelector("[data-lgr-agente-sem-telefone]")).toBeNull();
    expect(painel().querySelector("[data-lgr-prontidao]")).toBeNull();
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(tel.ligar).toHaveBeenCalledTimes(1));
  });

  it("a recusa do telefone fica no canal dele: o WhatsApp não a mostra", async () => {
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    const tel = servidorTelefone({ ligar: async () => FALHA_PROVEDOR });
    montarBanco(tel, { canalWhatsApp: true });
    await abrirPronto();
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(falhaNoPe()).toHaveTextContent(FALHA_PROVEDOR.mensagem));
    fireEvent.click(within(painel()).getByRole("radio", { name: "Pelo WhatsApp" }));
    await vi.waitFor(() => expect(painel().querySelector("[data-lgr-modo]")).not.toBeNull());
    expect(painel()).not.toHaveTextContent(FALHA_PROVEDOR.mensagem);
    fireEvent.click(within(painel()).getByRole("radio", { name: "Por telefone" }));
    await vi.waitFor(() => expect(falhaNoPe()).toHaveTextContent(FALHA_PROVEDOR.mensagem));
  });

  it("a incerta fica presa ao destino ao trocar de canal e ao reabrir, até a releitura soltar", async () => {
    window.localStorage.setItem(CHAVE_CANAL_LIGAR, "telefone");
    const incerta = msgLigarTelefone.talvezTenhaSaido();
    const tel = servidorTelefone({ ligar: async () => incerta });
    montarBanco(tel, { canalWhatsApp: true });
    await abrirPronto();
    // o servidor guarda a reserva: a releitura mostra a ligação em andamento
    tel.estadoLigar.mockImplementation(async () => RESERVA_PRESA);
    fireEvent.click(ligarPorTelefone());
    await vi.waitFor(() => expect(falhaNoPe()).toHaveTextContent(incerta.mensagem));
    expect(ligarPorTelefone()).toBeDisabled();
    // o WhatsApp e de volta: a trava continua
    fireEvent.click(within(painel()).getByRole("radio", { name: "Pelo WhatsApp" }));
    await vi.waitFor(() => expect(painel().querySelector("[data-lgr-modo]")).not.toBeNull());
    fireEvent.click(within(painel()).getByRole("radio", { name: "Por telefone" }));
    await vi.waitFor(() => expect(falhaNoPe()).toHaveTextContent(incerta.mensagem));
    expect(ligarPorTelefone()).toBeDisabled();
    // fechar e abrir: a trava continua
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await vi.waitFor(() => expect(document.querySelector("[data-lgr-painel]")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Ligar para Juliana" }));
    await vi.waitFor(() => expect(falhaNoPe()).toHaveTextContent(incerta.mensagem));
    expect(ligarPorTelefone()).toBeDisabled();
    // a reserva fechou: o Conferir de novo relê, e a leitura nova solta o destino
    tel.estadoLigar.mockImplementation(async () => LIVRE);
    fireEvent.click(
      within(painel()).getByRole("button", { name: textos.TEXTO_LIGAR_TELEFONE.conferirDeNovo }),
    );
    await vi.waitFor(() => expect(ligarPorTelefone()).toBeEnabled());
    expect(falhaNoPe()).toBeNull();
  });

  it("a Configuração só diz por telefone quando a linha existe para a tela", async () => {
    const { tel } = montarBanco();
    await vi.waitFor(() => expect(tel.estadoLinha).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(document.getElementById("cfg-m-ligacoes")).toHaveTextContent("Ligações pelo WhatsApp"),
    );
    expect(document.getElementById("cfg-m-ligacoes")).not.toHaveTextContent("por telefone");
    cleanup();
    montarBanco(
      servidorTelefone({
        estadoLinha: async () => ({ ...FUNCOES_VELHAS, numero: NUMERO_LINHA }),
      }),
    );
    expect(
      await screen.findByText("Ligações pelo WhatsApp e por telefone", {
        selector: "#cfg-m-ligacoes",
      }),
    ).toBeTruthy();
  });
});

describe("a leitura do estado da linha", () => {
  it("sem_adaptador some; funcoes_velhas vira o aviso com o número", () => {
    expect(lidaLinha(TELEFONE_INDISPONIVEL)).toEqual({ tipo: "indisponivel" });
    expect(lidaLinha({ ...FUNCOES_VELHAS, numero: NUMERO_LINHA })).toEqual({
      tipo: "funcoes",
      funcoes: {
        mensagem: MENSAGEM_FUNCOES_VELHAS,
        numero: NUMERO_LINHA,
        linhaId: null,
        situacao: null,
        podeDesativar: false,
      },
    });
    // v2.3: o id da linha gravada, que o Desativar de emergência leva
    expect(
      lidaLinha({
        ...FUNCOES_VELHAS,
        numero: NUMERO_LINHA,
        linhaId: "11111111-1111-4111-8111-111111111111",
      }),
    ).toMatchObject({ funcoes: { linhaId: "11111111-1111-4111-8111-111111111111" } });
    // P3-1: a situação da linha e a saída de emergência vêm do servidor
    expect(
      lidaLinha({
        ...FUNCOES_VELHAS,
        numero: NUMERO_LINHA,
        situacao: "ativa",
        podeDesativar: true,
      }),
    ).toMatchObject({ funcoes: { situacao: "ativa", podeDesativar: true } });
    expect(lidaLinha(FUNCOES_VELHAS)).toMatchObject({
      funcoes: { numero: null, podeDesativar: false },
    });
    // a resposta que não se entende é falha de leitura, e não a telefonia que sumiu (P3-11)
    expect(lidaLinha(undefined)).toMatchObject({ tipo: "falha", falha: { erro: "erro_ao_ler" } });
  });

  it("P3-8 e P3-6: a releitura segue o desistirEm e o número que ainda não confirmou", () => {
    const agora = AGORA.getTime();
    const incerta = (extra: Partial<EstadoLinha> = {}): EstadoLinha => ({
      situacao: "com_pendencias",
      requisitos: { chaveVoz: true, vozEscolhida: true },
      linha: null,
      passo: null,
      pendencias: ["importacao_incerta"],
      ...extra,
    });
    const em = (ms: number) => new Date(agora + ms).toISOString();
    expect(intervaloDeReleitura(incerta({ desistirEm: em(10 * 60_000) }), agora)).toBe(
      10 * 60_000 + 1000,
    );
    // perto da hora, nunca menos de 15 s; sem a hora, a cada minuto; liberado, só quando pedirem
    expect(intervaloDeReleitura(incerta({ desistirEm: em(2000) }), agora)).toBe(15_000);
    expect(intervaloDeReleitura(incerta(), agora)).toBe(60_000);
    expect(intervaloDeReleitura(incerta({ podeDesistir: true }), agora)).toBe(false);
    // a demo calcula o desistirEm como o servidor: o importando.em mais os 15 min
    const ex = estadoLinhaExemplo(
      comPendencias(["importacao_incerta"], { importandoEm: em(-5 * 60_000) }),
      AGORA.toISOString(),
    );
    expect(ex.desistirEm).toBe(em(10 * 60_000));
    expect(ex.podeDesistir).toBeFalsy();
    const pendente = estadoLinhaExemplo(comLinha(false, { atendeConfirmado: null }), em(0));
    expect(pendente.linha).toMatchObject({
      atende: null,
      escolhido: { agenteId: ID_AGENTE_NINA },
      atendePendente: true,
    });
    expect(intervaloDeReleitura(pendente, agora)).toBe(10_000);
    const confirmada = estadoLinhaExemplo(comLinha(), em(0));
    expect(confirmada.linha?.atendePendente).toBe(false);
    expect(intervaloDeReleitura(confirmada, agora)).toBe(false);
    expect(intervaloDeReleitura({ ...confirmada, situacao: "desativando" }, agora)).toBe(5000);
    // P3-43: a criação que ainda não se pode desistir relê a cada 15 s, mostrada ou não; liberada,
    // sumida ou fora da forma, não; os outros intervalos ficam, e o menor vale
    const comCriacao = (e: EstadoLinha, criacaoIncerta: unknown) =>
      ({ ...e, criacaoIncerta }) as unknown as EstadoLinha;
    const noAr = { ...GEMEO_INCERTO, podeDesistir: false };
    expect(intervaloDeReleitura(comCriacao(confirmada, noAr), agora)).toBe(15_000);
    expect(
      intervaloDeReleitura(
        comCriacao({ ...confirmada, pendencias: ["criacao_incerta"] }, noAr),
        agora,
      ),
    ).toBe(15_000);
    expect(intervaloDeReleitura(comCriacao(confirmada, GEMEO_INCERTO), agora)).toBe(false);
    // a resposta sem o podeDesistir não diz que espera: nada de releitura por ela
    expect(intervaloDeReleitura(comCriacao(confirmada, { tipo: "agente" }), agora)).toBe(false);
    expect(intervaloDeReleitura(comCriacao(confirmada, { podeDesistir: false }), agora)).toBe(
      false,
    );
    expect(intervaloDeReleitura(comCriacao(pendente, noAr), agora)).toBe(10_000);
    expect(
      intervaloDeReleitura(comCriacao(incerta({ desistirEm: em(10 * 60_000) }), noAr), agora),
    ).toBe(15_000);
    expect(
      intervaloDeReleitura(comCriacao({ ...confirmada, situacao: "desativando" }, noAr), agora),
    ).toBe(5000);
  });

  it("P3-6 e P2-2: o escolhido fica conferindo em cada canal até o canal confirmar", () => {
    const lista: AgenteNosCanaisTela[] = [ID_AGENTE_NINA, ID_AGENTE_RETORNO].map((agenteId) => ({
      agenteId,
      whatsapp: "em_dia",
      telefone: "em_dia",
      erroTelefone: null,
      gemeoExiste: true,
    }));
    const pendente = estadoLinhaExemplo(
      comLinha(false, { atendeConfirmado: null }),
      AGORA.toISOString(),
    );
    expect(comAtender(lista, pendente)?.map((a) => [a.whatsapp, a.telefone])).toEqual([
      ["conferindo", "conferindo"],
      ["em_dia", "em_dia"],
    ]);
    expect(comAtender(lista, estadoLinhaExemplo(comLinha(), AGORA.toISOString()))).toBe(lista);
    expect(comAtender(null, pendente)).toBeNull();
    // cada canal pelo estado gravado: confirmado para o escolhido, sem tempo (AB1), erro, e o
    // estado de uma escolha antiga (outro agente), que ainda está aplicando
    const em = AGORA.toISOString();
    const com = (canais: TelefoneExemplo["canais"]) =>
      estadoLinhaExemplo(comLinha(false, { atendeConfirmado: null, canais }), em);
    const nina = (e: ReturnType<typeof com>) => comAtender(lista, e)![0]!;
    const semTempo = com({
      telefone: { estado: "confirmado", agenteId: ID_AGENTE_NINA, erro: null, continua: false, em },
      whatsapp: { estado: "erro", agenteId: ID_AGENTE_NINA, erro: "sem_tempo", continua: true, em },
    });
    expect(nina(semTempo)).toMatchObject({ whatsapp: "conferindo", telefone: "em_dia" });
    expect(nina(semTempo).naoApontou).toBeUndefined();
    expect(canaisSemAtender(semTempo.linha)).toEqual([]);
    const falhou = com({
      telefone: {
        estado: "erro",
        agenteId: ID_AGENTE_NINA,
        erro: "nao_confirmou",
        continua: false,
        em,
      },
      whatsapp: {
        estado: "erro",
        agenteId: ID_AGENTE_RETORNO,
        erro: "nao_confirmou",
        continua: false,
        em,
      },
    });
    expect(nina(falhou)).toMatchObject({
      whatsapp: "conferindo",
      telefone: "em_dia",
      naoApontou: ["telefone"],
    });
    expect(canaisSemAtender(falhou.linha)).toEqual(["telefone"]);
    // sem atendePendente, o erro gravado é história: nada a mostrar
    expect(canaisSemAtender(falhou.linha && { ...falhou.linha, atendePendente: false })).toEqual(
      [],
    );
    // o servidor de antes do campo (sem canais): tudo aplicando, nada de erro
    const semCampo = { ...pendente.linha!, canais: undefined as never };
    expect(canaisSemAtender(semCampo)).toEqual([]);
    // P3-16: o gêmeo que não existe no telefone continua ausente durante a troca (o Ligar não o
    // oferece); o conferindo não o cobre
    const semGemeo = lista.map((a, i) =>
      i === 0 ? { ...a, telefone: "ausente" as const, gemeoExiste: false } : a,
    );
    expect(comAtender(semGemeo, pendente)![0]).toMatchObject({
      whatsapp: "conferindo",
      telefone: "ausente",
    });
    // P3-34: o "erro" sem o gêmeo (a criação que falhou) também fica como foi lido; o "erro" com o
    // gêmeo (a atualização que falhou) confere, e segue pronto para ligar
    const comErro = (gemeoExiste: boolean) =>
      comAtender(
        lista.map((a, i) => (i === 0 ? { ...a, telefone: "erro" as const, gemeoExiste } : a)),
        pendente,
      )![0]!;
    expect(comErro(false)).toMatchObject({ telefone: "erro" });
    expect(prontoNoTelefone(comErro(false))).toBe(false);
    expect(comErro(true)).toMatchObject({ telefone: "conferindo" });
    expect(prontoNoTelefone(comErro(true))).toBe(true);
  });

  it("P3-34: o gêmeo no telefone vem do campo; sem ele, o erro não prova o gêmeo", () => {
    // com o campo: vale ele, mesmo no erro (a atualização que falhou guarda o gêmeo)
    expect(gemeoDe("erro", true)).toBe(true);
    expect(gemeoDe("erro", false)).toBe(false);
    expect(gemeoDe("em_dia", false)).toBe(false);
    expect(gemeoDe("atras", true)).toBe(true);
    // sem o campo (a resposta de antes dele): o estado prova, menos o erro
    expect(gemeoDe("em_dia", undefined)).toBe(true);
    expect(gemeoDe("atras", undefined)).toBe(true);
    expect(gemeoDe("erro", undefined)).toBe(false);
    expect(gemeoDe("erro", "sim")).toBe(false);
    // sem o canal, ou ausente, nunca existe
    expect(gemeoDe("ausente", true)).toBe(false);
    expect(gemeoDe(null, true)).toBe(false);
    const ag = (telefone: AgenteNosCanaisTela["telefone"], gemeoExiste: boolean) => ({
      agenteId: "ag",
      whatsapp: null,
      telefone,
      erroTelefone: null,
      gemeoExiste,
    });
    expect(prontoNoTelefone(ag("conferindo", true))).toBe(true);
    expect(prontoNoTelefone(ag("erro", false))).toBe(false);
    expect(semGemeoNoTelefone(ag("erro", false))).toBe(true);
    expect(semGemeoNoTelefone(ag(null, false))).toBe(false);
    expect(prontoNoTelefone(undefined)).toBe(false);
  });

  it("P3-36: a resposta do Atender traz a reconciliação; a demo responde como o servidor", () => {
    expect(respostaDoAtender({ ok: true, id: "a", reconciliacao: "pendente" })).toEqual({
      reconciliacao: "pendente",
    });
    // a forma inesperada fica de fora, sem lançar
    expect(respostaDoAtender({ ok: true, reconciliacao: "talvez", canais: "x" })).toEqual({});
    expect(respostaDoAtender(null)).toEqual({});
    const em = AGORA.toISOString();
    const atender = (e: EstadoBase, agenteId: string) =>
      reduzirLigacoes(e, { tipo: "atenderAgenteLigacao", agenteId }, em);
    // sem linha de telefone, não precisa
    expect(atender(pronto(true), "ag-suporte").resultado).toEqual({
      ok: true,
      reconciliacao: "nao_precisa",
    });
    // com a linha ativa, a troca fica pendente até o número confirmar
    const troca = atender(comLinha(true), "ag-suporte");
    expect(troca.resultado).toEqual({ ok: true, reconciliacao: "pendente" });
    // o mesmo agente, já confirmado no número: confirmada
    expect(atender(comLinha(true), ID_AGENTE_NINA).resultado).toEqual({
      ok: true,
      reconciliacao: "confirmada",
    });
  });

  it("AI3 e P3-38: a demo deixa a criação incerta na linha ativa; o Tentar de novo a acha e o Desistir a anota", () => {
    // a sincronia dos gêmeos: a linha continua ativa, sem a pendência, só com o recurso
    const e = comLinha(true, { criacaoIncerta: GEMEO_INCERTO });
    const em = AGORA.toISOString();
    const antes = estadoLinhaExemplo(e, em);
    const recurso = {
      tipo: "agente",
      nome: GEMEO_INCERTO.nome,
      marca: GEMEO_INCERTO.marca,
      id: null,
    };
    expect(antes.situacao).toBe("ativa");
    expect(antes.pendencias).toEqual([]);
    expect(criacaoIncertaDe(antes)).toEqual({ ...recurso, podeDesistir: true });
    expect(sobrasDe(antes)).toEqual([]);
    const admin = e.membros.find((m) => m.papel === "admin")!;
    // o Tentar de novo procura e acha: o aviso sai, e a linha não é desmontada
    const tentar = operarTelefoneNoExemplo(e, { tipo: "tentarDeNovo" }, admin, em, () => "x");
    expect(tentar.resultado.ok).toBe(true);
    const achou = estadoLinhaExemplo(tentar.estado, em);
    expect(achou.situacao).toBe("ativa");
    expect(achou.linha?.numero).toBe(antes.linha?.numero);
    expect(criacaoIncertaDe(achou)).toBeNull();
    expect(sobrasDe(achou)).toEqual([]);
    // o Desistir: a linha segue ativa, e o recurso vira possível sobra
    const r = operarTelefoneNoExemplo(e, { tipo: "desistir" }, admin, em, () => "x");
    expect(r.resultado.ok).toBe(true);
    const depois = estadoLinhaExemplo(r.estado, em);
    expect(depois.situacao).toBe("ativa");
    expect(criacaoIncertaDe(depois)).toBeNull();
    expect(sobrasDe(depois)).toEqual([recurso]);
    // antes do prazo do pedido, o Desistir não vale: a demo devolve a linha como está, como o
    // servidor, e a criação ainda no ar não é incerta na linha ativa
    const cedo = comLinha(true, { criacaoIncerta: { ...GEMEO_INCERTO, podeDesistir: false } });
    const r2 = operarTelefoneNoExemplo(cedo, { tipo: "desistir" }, admin, em, () => "x");
    expect(r2.resultado.ok).toBe(true);
    expect(r2.estado).toBe(cedo);
    expect(criacaoIncertaDe(estadoLinhaExemplo(cedo, em))).toBeNull();
  });

  it("P3-46: na demo, o Desistir mantém a situação, o Tentar de novo termina a desmontagem e o Já apaguei espera a criação", () => {
    const em = AGORA.toISOString();
    const base = comLinha(true);
    const admin = base.membros.find((m) => m.papel === "admin")!;
    const op = (e: EstadoBase, tipo: "desistir" | "tentarDeNovo" | "jaApaguei") =>
      operarTelefoneNoExemplo(e, { tipo }, admin, em, () => "x");
    const comCriacao = (pendencias: PendenciaLinha[], ativadaEm: string | null): EstadoBase => {
      const e = comPendencias(pendencias, { ativadaEm });
      return { ...e, telefone: { ...e.telefone!, criacaoIncerta: GEMEO_INCERTO } };
    };
    const sobra = {
      tipo: "agente",
      nome: GEMEO_INCERTO.nome,
      marca: GEMEO_INCERTO.marca,
      id: null,
    };
    // a desmontagem de uma linha que já foi ativa e a de uma ativação que parou: a mesma coisa
    for (const ativadaEm of [em, null]) {
      const d = op(comCriacao(["criacao_incerta"], ativadaEm), "desistir");
      expect(d.resultado.ok).toBe(true);
      const desistida = estadoLinhaExemplo(d.estado, em);
      expect(desistida.situacao).toBe("com_pendencias");
      expect(desistida.linha?.ativadaEm).toBe(ativadaEm);
      expect(desistida.pendencias).toEqual([]);
      expect(criacaoIncertaDe(desistida)).toBeNull();
      expect(sobrasDe(desistida)).toEqual([sobra]);
      const fim = estadoLinhaExemplo(op(d.estado, "tentarDeNovo").estado, em);
      expect(fim.situacao).toBe("pronta");
      expect(fim.linha).toBeNull();
      expect(sobrasDe(fim)).toEqual([sobra]);
    }
    // as duas pendências (a foto): o Já apaguei tira só a limpeza à mão, e a criação fica
    const duas = comCriacao(["criacao_incerta", "eleven_manual"], em);
    const j = estadoLinhaExemplo(op(duas, "jaApaguei").estado, em);
    expect(j.situacao).toBe("com_pendencias");
    expect(j.pendencias).toEqual(["criacao_incerta"]);
    expect(criacaoIncertaDe(j)).toMatchObject({ tipo: "agente", marca: GEMEO_INCERTO.marca });
    // depois do Desistir, o Já apaguei termina a desmontagem, com a sobra
    const d2 = op(duas, "desistir");
    expect(estadoLinhaExemplo(d2.estado, em).pendencias).toEqual(["eleven_manual"]);
    const fim2 = op(d2.estado, "jaApaguei");
    const lido2 = estadoLinhaExemplo(fim2.estado, em);
    expect(lido2.linha).toBeNull();
    expect(sobrasDe(lido2)).toEqual([sobra]);
    // a linha nova começa sem as sobras da anterior (no servidor, elas moram na linha)
    const form = montarFormulario({
      ...rascunhoVazio("Empresa Exemplo"),
      caminho: "generico",
      numero: "+55 48 3333-4444",
      endereco: "sip.operadora.com.br",
      entrada: "acl",
      acl: "200.1.2.3",
    });
    if (!form.ok) throw new Error("formulário de teste inválido");
    const nova = operarTelefoneNoExemplo(
      fim2.estado,
      { tipo: "ativar", formulario: form.formulario },
      admin,
      em,
      () => "x",
    );
    expect(nova.resultado.ok).toBe(true);
    expect(sobrasDe(estadoLinhaExemplo(nova.estado, em))).toEqual([]);
  });

  it("AJ3: a criação incerta e as sobras guardam só o que veio no dado", () => {
    const comPend = (extra: Record<string, unknown>) =>
      ({
        pendencias: ["criacao_incerta"],
        ...extra,
      }) as unknown as Parameters<typeof criacaoIncertaDe>[0];
    // sem o campo: só a pendência, sem tipo nem detalhe
    expect(criacaoIncertaDe(comPend({}))).toEqual({
      tipo: null,
      nome: null,
      marca: null,
      id: null,
      podeDesistir: null,
    });
    // P3-38: o campo bem formado vale sem a pendência (a linha ativa); fora da forma, não
    expect(
      criacaoIncertaDe(
        comPend({ pendencias: [], criacaoIncerta: { tipo: "webhook", marca: "m" } }),
      ),
    ).toEqual({
      tipo: "webhook",
      nome: null,
      marca: "m",
      id: null,
      podeDesistir: null,
    });
    // a forma do contrato: a marca null, o campo (só informativo, fica de fora) e o podeDesistir
    const comCampo = (criacaoIncerta: Record<string, unknown>) =>
      criacaoIncertaDe(comPend({ pendencias: [], criacaoIncerta }));
    expect(
      comCampo({
        tipo: "ferramenta_equipe",
        nome: "n",
        marca: null,
        campo: null,
        podeDesistir: true,
      }),
    ).toEqual({ tipo: "ferramenta_equipe", nome: "n", marca: null, id: null, podeDesistir: true });
    expect(
      comCampo({ tipo: "agente", nome: "n", marca: "m", campo: "nome", podeDesistir: true }),
    ).toEqual({ tipo: "agente", nome: "n", marca: "m", id: null, podeDesistir: true });
    // o podeDesistir do contrato: a criação ainda no ar (falso, sem a pendência) não é incerta; com
    // a pendência, ela fica, sem o Desistir; um valor fora da forma conta como não dito
    expect(comCampo({ tipo: "agente", marca: "m", podeDesistir: false })).toBeNull();
    expect(
      criacaoIncertaDe(comPend({ criacaoIncerta: { tipo: "agente", podeDesistir: false } }))
        ?.podeDesistir,
    ).toBe(false);
    expect(comCampo({ tipo: "agente", podeDesistir: true })?.podeDesistir).toBe(true);
    expect(comCampo({ tipo: "agente", podeDesistir: "sim" })?.podeDesistir).toBeNull();
    expect(
      criacaoIncertaDe(comPend({ pendencias: [], criacaoIncerta: { marca: "m" } })),
    ).toBeNull();
    expect(criacaoIncertaDe(comPend({ pendencias: [], criacaoIncerta: null }))).toBeNull();
    expect(criacaoIncertaDe(comPend({ pendencias: [], criacaoIncerta: "webhook" }))).toBeNull();
    // o tipo sem campo listável: o nome real, sem marca
    expect(
      criacaoIncertaDe(
        comPend({
          criacaoIncerta: { tipo: "ferramenta_equipe", nome: " nina_passar_para_equipe " },
        }),
      ),
    ).toEqual({
      tipo: "ferramenta_equipe",
      nome: "nina_passar_para_equipe",
      marca: null,
      id: null,
      podeDesistir: null,
    });
    // sem a pendência, nada
    expect(criacaoIncertaDe(comPend({ pendencias: [] }))).toBeNull();
    expect(
      sobrasDe(
        comPend({
          sobras: [
            { tipo: "ferramenta_equipe", nome: "nina_passar_para_equipe" },
            { tipo: "agente", marca: "nina-c04e12", campo: "nome", id: "agent_7k2" },
            { tipo: "webhook", nome: "n", marca: null, campo: null },
            { tipo: "desconhecido" },
            { marca: "" },
            null,
            "nina-x",
          ],
        }),
      ),
    ).toEqual([
      { tipo: "ferramenta_equipe", nome: "nina_passar_para_equipe", marca: null, id: null },
      { tipo: "agente", nome: null, marca: "nina-c04e12", id: "agent_7k2" },
      { tipo: "webhook", nome: "n", marca: null, id: null },
      { tipo: null, nome: null, marca: null, id: null },
    ]);
  });

  it("a demo recusa as ações de admin para o atendente", () => {
    const e = comLinha();
    const atendente = e.membros.find((m) => m.papel === "atendente")!;
    const r = operarTelefoneNoExemplo(
      e,
      { tipo: "liberar", numero: "5511900000007" },
      atendente,
      AGORA.toISOString(),
      () => "x",
    );
    expect(r.resultado.ok).toBe(false);
  });
});
