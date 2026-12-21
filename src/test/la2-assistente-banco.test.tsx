import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EstadoLigacoes } from "@/features/mensageria/ligacoes/tipos";
import { FUNCOES_VELHAS, TELEFONE_INDISPONIVEL } from "@/features/mensageria/telefone/tipos";
import type {
  EstadoLinha,
  ResultadoLinha,
  TelefoneIndisponivel,
} from "@/features/mensageria/telefone/tipos";
import { LIMITE_HISTORICO_LIGACOES } from "@/features/plataforma/dados/ligacoes";
import { CHAVES_TELEFONE } from "@/features/plataforma/dados/telefone";
import {
  chaveDoCaminho,
  donoDoCaminho,
  pedirAssistente,
} from "@/features/plataforma/ligacoes/assistente/guardado";
import {
  PRAZO_CONFERENCIA_MS,
  atendeNoTelefone,
  conferenciaVencida,
  finalDoNumero,
  PAGINAS_POR_LEITURA,
  avisoDaLinha,
  lerAteABase,
  ligacaoQueChegou,
  maisNovaQue,
  tempoEntre,
  type InstanteLocal,
  type LigacaoConferida,
} from "@/features/plataforma/ligacoes/assistente/logica";
import { T, TEL, TESTE } from "@/features/plataforma/ligacoes/assistente/textos";
import type { Consulta } from "@/features/plataforma/dados/testes/clienteFalso";
import { TEXTO_LINHA } from "@/features/plataforma/ligacoes/textos-telefone";

import {
  AGORA,
  ATIVA,
  ID_LINHA,
  NUMERO_LINHA,
  NUMERO_WHATS,
  OUTRA,
  agora,
  andar,
  apagar,
  avisar,
  avisarSaida,
  banco,
  botaoConferir,
  botaoParar,
  carregar,
  chegar,
  conferencia,
  estadoDaConferencia,
  estadoWhats,
  guardar,
  gravar,
  ha,
  hora,
  ligacao,
  leiturasDaBase,
  leiturasDaConferencia,
  membro,
  montar,
  naTela,
  reiniciarBanco,
  servidorConfiguracao,
  tela,
  trocarConta,
} from "./assistente-banco";
import { imitarScrollDosElementos } from "./rolagem";
import { adiada } from "./telefone-falso";

// O assistente "Configurar ligações" fora do modo exemplo (o banco), com o adaptador da telefonia
// ligado (a mesma decisão que o servidor segue): o Histórico lê o canal e a linha de cada ligação, e a
// conferência do passo do telefone lê do banco as ligações de entrada da linha, página a página até a
// linha de base, no toque, a cada 3 s e a cada aviso do tempo real da tabela `ligacoes` (nunca do cache
// do Histórico; uma leitura por vez, cancelada quando a tentativa acaba). Ela só conta a ligação de entrada
// pelo telefone que chegou na linha olhada e não estava na linha de base (os ids que já estavam no
// banco quando a tela orientou a pedir a ligação, lidos de novo a cada orientação, com o Conferir
// desligado até a leitura de agora chegar; com a página cheia, também as de antes da fronteira dela),
// vista pela tela no máximo 10 minutos antes do toque, até o prazo do toque; no número de sempre (o desvio), a pessoa confirma que
// foi a de teste. Nenhum relógio de outra máquina entra: a hora do banco nas ligações pode estar à
// frente ou atrás da do aparelho. A linha ligada só termina o passo
// com o agente confirmado no número. O caminho é da conta e do modo, também com a área montada. O
// caminho sem nenhum tipo antes dos passos dos tipos volta ao Escolher. O cartão das funções velhas do
// servidor continua no topo. O teste esconde os dois testes que só o modo exemplo tem. O modo exemplo tem o la1-assistente.test.tsx; o adaptador desligado, o
// la3-assistente-sem-adaptador.test.tsx.

vi.mock("@/features/mensageria/telefone/adaptador", () => ({ TEM_ADAPTADOR_TELEFONE: true }));

vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return { ...real, movimentoReduzido: () => true, rolarAteEMedir: () => Promise.resolve(null) };
});

let desfazer = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AGORA);
  desfazer = imitarScrollDosElementos();
  reiniciarBanco();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  desfazer();
  localStorage.clear();
  sessionStorage.clear();
});

const NINA = { agenteId: "ag-nina", nome: "Nina" };
/** Uma linha que não é da Zadarma (a central própria): sem o endereço para apontar. */
const SEM_ZADARMA: EstadoLinha = { ...ATIVA, linha: { ...ATIVA.linha!, desvioSip: null } };
/** O agente escolhido ainda sendo aplicado no número. */
const APLICANDO: EstadoLinha = {
  ...SEM_ZADARMA,
  linha: { ...SEM_ZADARMA.linha!, atende: null, escolhido: NINA, atendePendente: true, canais: {} },
};
/** O número não confirmou o agente, e a falha pede "Tentar de novo". */
const FALHOU: EstadoLinha = {
  ...APLICANDO,
  linha: {
    ...APLICANDO.linha!,
    canais: {
      telefone: {
        estado: "erro",
        agenteId: "ag-nina",
        erro: "nao_confirmou",
        continua: false,
        em: AGORA.toISOString(),
      },
    },
  },
};
/** O agente confirmado no número. */
const CONFIRMADA: EstadoLinha = {
  ...SEM_ZADARMA,
  linha: {
    ...SEM_ZADARMA.linha!,
    atende: NINA,
    escolhido: NINA,
    atendePendente: false,
    canais: {
      telefone: {
        estado: "confirmado",
        agenteId: "ag-nina",
        erro: null,
        continua: false,
        em: AGORA.toISOString(),
      },
    },
  },
};
/** As funções do servidor de antes da telefonia, com a linha gravada e ativa (P3-1). */
const VELHAS_ATIVA: TelefoneIndisponivel = {
  ...FUNCOES_VELHAS,
  numero: NUMERO_LINHA,
  situacao: "ativa",
  podeDesativar: true,
};

/** A conta sem linha, com a telefonia para ligar. */
const PRONTA: EstadoLinha = {
  situacao: "pronta",
  requisitos: { chaveVoz: true, vozEscolhida: true },
  linha: null,
  passo: null,
  pendencias: [],
};

const lida = (estado: EstadoLinha) => async () => ({ ok: true as const, estado });
/** O caminho que o assistente guardou para uma conta. */
const caminhoDe = (id = "mb-1") =>
  JSON.parse(localStorage.getItem(chaveDoCaminho(donoDoCaminho("banco", id))) ?? "{}") as {
    passo?: string;
    aberto?: boolean;
    marcados?: { whatsapp: boolean; telefone: boolean };
    tipos?: { whatsapp: boolean; telefone: boolean } | null;
    desvio?: { conferidoAs: string | null };
  };
const sim = () => within(conferencia()).queryByRole("button", { name: TEL.desvio.conferir.sim });
const nao = () => within(conferencia()).getByRole("button", { name: TEL.desvio.conferir.nao });
const progresso = () =>
  [...tela()!.querySelectorAll("nav ol > li [data-texto]")].map((x) =>
    x.getAttribute("data-texto"),
  );

/**
 * Uma página inteira do Histórico de ligações pelo WhatsApp (sem linha), todas mais novas que as da
 * linha que o banco já tem (a `lg-velha`, de 90 minutos atrás): com elas, a ligação da linha fica de
 * fora da página e da linha de base.
 */
const paginaCheia = () =>
  Array.from({ length: LIMITE_HISTORICO_LIGACOES }, (_, i) =>
    ligacao({
      id: `lg-w-${String(i).padStart(3, "0")}`,
      canal: "whatsapp",
      linha_id: null,
      iniciada_em: ha(1 + i * 0.2),
    }),
  );

/** O sinal de cancelamento que a leitura passou ao banco. */
const sinalDa = (c: Consulta | undefined) =>
  c?.passos.find((p) => p[0] === "abortSignal")?.[1] as AbortSignal | undefined;
/** Fecha o assistente e o reabre pelo guia da área (o passo guardado). */
async function fechar() {
  fireEvent.click(naTela().getByRole("button", { name: T.sair }));
  await carregar();
  expect(tela()).toBeNull();
}
async function reabrir() {
  const guia = document.querySelector<HTMLElement>("[data-la='guia']")!;
  fireEvent.click(within(guia).getByRole("button", { name: T.convite.continuar }));
  await carregar();
  expect(tela()).toHaveAttribute("data-la-passo", "telefone");
}
const DESVIO_TIM = {
  ondeAtende: "meu" as const,
  desvio: {
    operadora: "tim" as const,
    mesmoDdd: null,
    quando: "sempre" as const,
    conferidoAs: null,
  },
};

/* ---------- a conferência de verdade ---------- */

describe("a conferência do telefone, fora do modo exemplo", () => {
  it("o select do Histórico pede o canal, o número e a linha de cada ligação; o da linha de base, o id e a posição, na ordem e no limite do Histórico; o da conferência, as de entrada pelo telefone da linha", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    const base = leiturasDaBase(f);
    const select = f.consultas.find(
      (c) =>
        c.tabela === "ligacoes" &&
        c.op === "select" &&
        !base.includes(c) &&
        !leiturasDaConferencia(f).includes(c),
    );
    expect(String(select?.valor)).toContain("canal, numero_externo, linha_id");
    expect(base).toHaveLength(1);
    expect(base[0]!.valor).toBe("id, iniciada_em");
    expect(base[0]!.passos).toEqual(select?.passos);
    // a conferência só lê depois do toque, direto do banco
    expect(leiturasDaConferencia(f)).toHaveLength(0);
    fireEvent.click(botaoConferir());
    await carregar();
    const [lida] = leiturasDaConferencia(f);
    expect(String(lida?.valor)).toContain("canal, numero_externo, linha_id");
    expect(lida?.passos).toEqual([
      ["filter", "linha_id", "eq", ID_LINHA],
      ["filter", "canal", "eq", "telefone"],
      ["eq", "direcao", "entrada"],
      ["order", "iniciada_em", { ascending: false }],
      ["order", "id", { ascending: false }],
      ["limit", 50],
      ["abortSignal", expect.anything()],
    ]);
  });

  it("a linha da Zadarma: a ligação que chega no número da Nina marca, o Continuar aparece, e o caminho guardado termina", async () => {
    const { f } = montar();
    await carregar();
    const faixa = document.querySelector<HTMLElement>("[data-la-falta-telefone]")!;
    expect(faixa).toHaveTextContent(TEL.falta.apontar);
    fireEvent.click(within(faixa).getByRole("button", { name: TEL.pendente.botao }));
    await carregar();
    // o caminho abre no começo, com o telefone marcado (o WhatsApp já está ligado); com os dois tipos
    // na tela, o apoio aprovado fica
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(tela()).toHaveTextContent(T.escolher.texto);
    fireEvent.click(naTela().getByRole("button", { name: "Continuar" }));
    await carregar();
    fireEvent.click(naTela().getByRole("button", { name: "Começar" }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "telefone");
    expect(conferencia()).toHaveTextContent(TEL.apontar.texto(NUMERO_LINHA));
    // no cartão da Zadarma, embaixo do endereço, o CallerID do ramal: sem ele, a Nina não liga
    const desvio = tela()!.querySelector<HTMLElement>("[data-tf-desvio]")!;
    const callerId = desvio.parentElement!.querySelector<HTMLElement>("[data-tf-callerid]")!;
    expect(callerId).toHaveTextContent("No ramal, em CallerID, escolha o seu número.");
    expect(
      desvio.compareDocumentPosition(callerId) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // antes da ligação, o passo não acaba: sem o Continuar, com o "Terminar depois"
    expect(document.getElementById("la-avancar")).toBeNull();
    expect(naTela().getByRole("button", { name: TEL.desvio.terminarDepois })).toBeInTheDocument();
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.apontar.esperando);
    await andar(20_000);
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-nova", status: "em_andamento", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
    expect(conferencia()).not.toHaveTextContent(TEL.apontar.esperando);
    expect(document.getElementById("la-avancar")).toBeEnabled();
    // fechado no meio do caminho: a faixa some, e o guia diz que o telefone está pronto
    fireEvent.click(naTela().getByRole("button", { name: T.sair }));
    await carregar();
    expect(tela()).toBeNull();
    expect(document.querySelector("[data-la-falta-telefone]")).toBeNull();
    const guia = document.querySelector<HTMLElement>("[data-la='guia']")!;
    expect(guia).toHaveTextContent(TEL.retomar["pronto"]!);
    // reaberto, continua conferido, e o caminho vai até o resumo com o telefone feito
    fireEvent.click(within(guia).getByRole("button", { name: T.convite.continuar }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "telefone");
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
    fireEvent.click(document.getElementById("la-avancar")!);
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "testar");
    fireEvent.click(naTela().getByRole("button", { name: T.testar.avancar }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "pronto");
    const resumo = tela()!.querySelector<HTMLElement>("[data-la-resumo='telefone']")!;
    expect(resumo).toHaveAttribute("data-estado", "feito");
    expect(resumo).toHaveTextContent(T.pronto.ligado(NUMERO_LINHA));
  });

  it("só conta a ligação nova da linha, a que não estava no banco na orientação; passado um minuto, diz que não chegou e segue olhando, com o Parar", async () => {
    // gravadas antes de a tela orientar: nenhuma conta, nem com o aviso do tempo real atrasado
    gravar(ligacao({ id: "lg-antes", iniciada_em: ha(1) }));
    gravar(ligacao({ id: "lg-antiga", iniciada_em: ha(10) }));
    guardar({});
    const { f } = montar();
    await carregar();
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    fireEvent.click(botaoConferir());
    await carregar();
    await avisar(f, "lg-antes");
    await avisar(f, "lg-antiga");
    // depois do toque: a do WhatsApp, a de saída, a de outra linha e a sem linha também não contam
    await chegar(f, ligacao({ id: "lg-whats", canal: "whatsapp", iniciada_em: agora() }));
    await chegar(f, ligacao({ id: "lg-saida", direcao: "saida", iniciada_em: agora() }));
    await chegar(f, ligacao({ id: "lg-outra", linha_id: OUTRA.linha!.id, iniciada_em: agora() }));
    await chegar(f, ligacao({ id: "lg-sem-linha", linha_id: null, iniciada_em: agora() }));
    expect(conferencia()).toHaveTextContent(TEL.apontar.esperando);
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    await andar(60_000);
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.demorou);
    expect(
      within(conferencia()).getByRole("button", { name: TEL.desvio.conferir.naoChegou }),
    ).toHaveAttribute("aria-expanded", "true");
    for (const d of TEL.apontar.dicas) expect(conferencia()).toHaveTextContent(d);
    // ainda olhando: o Parar continua à mão
    expect(botaoParar()).not.toBeNull();
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-depois", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("o banco à frente do site: a ligação que começou logo antes de a tela orientar de novo, com o tempo real atrasado, não conta", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    await andar(10_000);
    // a ligação começa 1 s antes do Parar, gravada com a hora do banco, 2 s à frente da do site
    gravar(ligacao({ id: "lg-de-antes", iniciada_em: new Date(Date.now() + 2_000).toISOString() }));
    await andar(1_000);
    fireEvent.click(botaoParar()!);
    await carregar();
    // o tempo real atrasado só avisa agora, e a pessoa toca
    await avisar(f, "lg-de-antes");
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    expect(caminhoDe().passo).toBe("telefone");
  });

  it("o banco atrás do site: a ligação de teste que chegou depois da orientação conta, com a hora que o banco gravou", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    await andar(20_000);
    // a hora do banco, dois minutos atrás da do site: a ligação entra no Histórico antes do toque
    const iniciada = ha(2);
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("o registro gravado depois da linha de base conta, mesmo discado antes da orientação: a prova é de ligação nova no banco, não da hora da discagem (o desvio 125), também com a página da base cheia", async () => {
    banco.ligacoes = [...paginaCheia(), ...banco.ligacoes];
    // a ligação começa antes de a tela orientar; o banco só a grava (o commit do início, no fim das
    // travas) depois da leitura da linha de base
    const discada = new Date(Date.now() - 3_000).toISOString();
    guardar({});
    const { f } = montar();
    await carregar();
    expect(leiturasDaBase(f)).toHaveLength(1);
    await andar(2_000);
    await chegar(
      f,
      ligacao({ id: "lg-gravada-depois", status: "em_andamento", iniciada_em: discada }),
    );
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(discada)));
  });

  it("o relógio do aparelho que muda durante a leitura da linha de base não conta: a ligação de antes da tela não conta; a de teste, sim", async () => {
    gravar(ligacao({ id: "lg-anterior", iniciada_em: ha(0.5) }));
    banco.prenderBase = true;
    guardar({});
    const { f } = montar();
    await carregar();
    expect(botaoConferir()).toBeDisabled();
    // durante a leitura, o relógio do aparelho adianta dois minutos
    vi.setSystemTime(Date.now() + 2 * 60_000);
    banco.basesPresas[0]!.soltar();
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    fireEvent.click(botaoConferir());
    await carregar();
    await avisar(f, "lg-anterior");
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    // depois do toque, o relógio do aparelho volta cinco minutos: a de teste conta (com a hora do
    // banco, que segue a dela)
    vi.setSystemTime(Date.now() - 5 * 60_000);
    const iniciada = new Date(AGORA.getTime() + 60_000).toISOString();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("a linha de base que falhou: o Conferir espera e diz que não deu; o 'Tentar de novo' lê de novo, e a ligação de antes dele não conta", async () => {
    banco.falharBase = true;
    guardar({});
    const { f } = montar();
    await carregar();
    expect(botaoConferir()).toBeDisabled();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.semLeitura);
    banco.falharBase = false;
    fireEvent.click(
      within(conferencia()).getByRole("button", { name: TEL.desvio.conferir.lerDeNovo }),
    );
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    expect(conferencia()).not.toHaveTextContent(TEL.desvio.conferir.semLeitura);
    // a releitura de cada orientação (depois do Parar) também pode falhar
    fireEvent.click(botaoConferir());
    await carregar();
    banco.falharBase = true;
    fireEvent.click(botaoParar()!);
    await carregar();
    expect(botaoConferir()).toBeDisabled();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.semLeitura);
    // a ligação que chega sem a linha de base não marca; lida de novo, ela já estava no banco
    await chegar(f, ligacao({ id: "lg-sem-base", iniciada_em: agora() }));
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    banco.falharBase = false;
    fireEvent.click(
      within(conferencia()).getByRole("button", { name: TEL.desvio.conferir.lerDeNovo }),
    );
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-nova", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("a releitura presa ao orientar de novo: o Conferir fica desligado até a linha de base nova, e a ligação de antes dela não marca", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    fireEvent.click(botaoConferir());
    await carregar();
    await andar(10_000);
    // a ligação começa logo antes do Parar (a hora do banco 2 s à frente), e o tempo real atrasa
    gravar(
      ligacao({ id: "lg-antes-do-parar", iniciada_em: new Date(Date.now() + 2_000).toISOString() }),
    );
    await andar(1_000);
    banco.prenderBase = true;
    botaoParar()!.focus();
    fireEvent.click(botaoParar()!);
    await carregar();
    // a orientação nova espera a linha de base dela, mesmo com o Histórico já lido
    expect(botaoConferir()).toBeDisabled();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.lendo);
    expect(leiturasDaBase(f)).toHaveLength(2);
    await avisar(f, "lg-antes-do-parar");
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "parada");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    // a linha de base chega: o Conferir liga, com o foco, e a ligação de antes do Parar não conta
    banco.basesPresas[0]!.soltar();
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    expect(document.activeElement).toBe(botaoConferir());
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    // a de teste, com a hora do banco (os mesmos 2 s à frente)
    const iniciada = new Date(Date.now() + 2_000).toISOString();
    await chegar(f, ligacao({ id: "lg-do-teste", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("o foco do Parar com a linha de base que falha: vai para o 'Tentar de novo'; lida de novo, volta ao Conferir", async () => {
    guardar({});
    montar();
    await carregar();
    // o foco do começo do passo assentado
    await andar(1_000);
    fireEvent.click(botaoConferir());
    await carregar();
    banco.falharBase = true;
    botaoParar()!.focus();
    fireEvent.click(botaoParar()!);
    await carregar();
    const lerDeNovo = within(conferencia()).getByRole("button", {
      name: TEL.desvio.conferir.lerDeNovo,
    });
    expect(botaoConferir()).toBeDisabled();
    expect(document.activeElement).toBe(lerDeNovo);
    banco.falharBase = false;
    fireEvent.click(lerDeNovo);
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    expect(document.activeElement).toBe(botaoConferir());
  });

  it("o foco que a pessoa leva para outro lugar durante a leitura fica lá: com a linha de base lida, com a que falhou e com a lida de novo", async () => {
    guardar({});
    montar();
    await carregar();
    // o foco do começo do passo assentado
    await andar(1_000);
    fireEvent.click(botaoConferir());
    await carregar();
    banco.prenderBase = true;
    botaoParar()!.focus();
    fireEvent.click(botaoParar()!);
    await carregar();
    // durante a leitura, a pessoa vai ao "Não chegou?"
    const naoChegou = within(conferencia()).getByRole("button", {
      name: TEL.desvio.conferir.naoChegou,
    });
    naoChegou.focus();
    banco.basesPresas[0]!.soltar();
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    expect(document.activeElement).toBe(naoChegou);
    // de novo, e a leitura falha com o foco no "Terminar depois"
    fireEvent.click(botaoConferir());
    await carregar();
    botaoParar()!.focus();
    fireEvent.click(botaoParar()!);
    await carregar();
    const depois = naTela().getByRole("button", { name: TEL.desvio.terminarDepois });
    depois.focus();
    banco.basesPresas[1]!.falhar();
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.semLeitura);
    expect(document.activeElement).toBe(depois);
    // o "Tentar de novo" tocado sem o foco nele (o mouse): a leitura nova não leva o foco
    banco.prenderBase = false;
    fireEvent.click(
      within(conferencia()).getByRole("button", { name: TEL.desvio.conferir.lerDeNovo }),
    );
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    expect(document.activeElement).toBe(depois);
  });

  it("a resposta fora de ordem: só vale a linha de base da orientação de agora", async () => {
    banco.prenderBase = true;
    guardar({
      ondeAtende: "meu",
      desvio: { operadora: "tim", mesmoDdd: null, quando: "sempre", conferidoAs: null },
    });
    const { f } = montar();
    await carregar();
    expect(botaoConferir()).toBeDisabled();
    expect(leiturasDaBase(f)).toHaveLength(1);
    // uma ligação começa (a hora do banco 2 s à frente), e a pessoa muda o quando: a tela orienta de
    // novo, e a leitura nova já a vê
    gravar(ligacao({ id: "lg-entre", iniciada_em: new Date(Date.now() + 2_000).toISOString() }));
    await andar(1_000);
    fireEvent.click(
      tela()!.querySelector<HTMLInputElement>("input[type='radio'][value='naoAtende']")!,
    );
    await carregar();
    expect(leiturasDaBase(f)).toHaveLength(2);
    expect(botaoConferir()).toBeDisabled();
    // a resposta nova chega antes da velha, que não vale mais
    banco.basesPresas[1]!.soltar();
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    banco.basesPresas[0]!.soltar();
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    fireEvent.click(botaoConferir());
    await carregar();
    await avisar(f, "lg-entre");
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(sim()).toBeNull();
    // a de teste, depois, conta (com a hora do banco, os mesmos 2 s à frente)
    const iniciada = new Date(Date.now() + 2_000).toISOString();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.pergunta("7777", hora(iniciada)));
  });

  it("a aba escondida não refaz a linha de base: a pessoa sai para o discador, liga e volta, e a ligação dela conta", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    const leituras = leiturasDaBase(f).length;
    const visivel = (v: boolean) => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => (v ? "visible" : "hidden"),
      });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => !v });
      act(() => document.dispatchEvent(new Event("visibilitychange")));
    };
    try {
      visivel(false);
      await andar(90_000);
      // a ligação entra no banco com a aba escondida (sem o aviso do tempo real)
      const iniciada = agora();
      gravar(ligacao({ id: "lg-do-discador", iniciada_em: iniciada }));
      await andar(30_000);
      visivel(true);
      await carregar();
      expect(leiturasDaBase(f)).toHaveLength(leituras);
      expect(botaoConferir()).toBeEnabled();
      fireEvent.click(botaoConferir());
      await carregar();
      expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
      Reflect.deleteProperty(document, "hidden");
    }
  });

  it("a janela antes do toque é curta: com a tela aberta há horas, a ligação vista há muito não conta; a rápida antes do toque, sim", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    // vista com a tela aberta, onze minutos antes do toque
    await chegar(f, ligacao({ id: "lg-cedo", iniciada_em: agora() }));
    await andar(11 * 60_000);
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    fireEvent.click(botaoParar()!);
    await carregar();
    await andar(20 * 60_000);
    await chegar(f, ligacao({ id: "lg-antiga", iniciada_em: agora() }));
    // a tela fica aberta três horas (com o aparelho dormindo: só o relógio da parede anda)
    vi.setSystemTime(Date.now() + 3 * 60 * 60_000);
    await andar(1000);
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    // parou, pediu de novo, e a ligação chegou logo, antes do toque
    fireEvent.click(botaoParar()!);
    await carregar();
    await andar(5_000);
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-rapida", iniciada_em: iniciada }));
    await andar(5_000);
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("a página da base cheia que encolhe: a ligação de antes da orientação, que não cabia nela, sobe para o Histórico quando outra sai em cascata e não conta; a de teste, sim", async () => {
    banco.ligacoes = [...paginaCheia(), ...banco.ligacoes];
    guardar({});
    const { f } = montar();
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    // um admin apaga o contato de uma das ligações da página: ela sai, e a lg-velha (a 301ª) entra
    apagar("lg-w-000");
    await avisarSaida(f, "lg-w-000");
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("o cache velho do Histórico: a ligação de antes que saiu da página (uma página nova sem o aviso do tempo real) não conta no toque seguinte", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    // as ligações novas entram sem o aviso: a lg-velha sai da página do banco, mas fica no cache
    for (const l of paginaCheia()) gravar(l);
    fireEvent.click(botaoParar()!);
    await carregar();
    expect(leiturasDaBase(f)).toHaveLength(2);
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("o cache de uma ligação apagada: a que só ficou no cache do Histórico não conta", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    // a lg-velha sai do banco (o contato apagado) sem o aviso: ela fica só no cache
    apagar("lg-velha");
    fireEvent.click(botaoParar()!);
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("o Histórico velho que chega fora de ordem: a ligação que ele traz, apagada antes da linha de base nova, não conta", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    // uma ligação entra sem aviso; o aviso de outra relê o Histórico, que fica preso com as duas
    gravar(ligacao({ id: "lg-sumiu", iniciada_em: agora() }));
    banco.prenderHistorico = true;
    await chegar(
      f,
      ligacao({ id: "lg-whats-nova", canal: "whatsapp", linha_id: null, iniciada_em: agora() }),
    );
    expect(banco.historicosPresos).toHaveLength(1);
    // ela sai do banco antes da orientação nova
    apagar("lg-sumiu");
    fireEvent.click(botaoConferir());
    await carregar();
    fireEvent.click(botaoParar()!);
    await carregar();
    // o Histórico preso chega depois da linha de base nova, com a ligação que não existe mais
    banco.historicosPresos[0]!.soltar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    banco.prenderHistorico = false;
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("fechar e reabrir com a leitura da vigia no ar: a resposta da tentativa de antes não vale na nova, e a ligação dela já saiu do banco", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    // entra uma ligação, e a pessoa toca: a leitura da vigia tira o retrato com ela e fica no ar
    await chegar(f, ligacao({ id: "lg-a", iniciada_em: agora() }));
    banco.prenderConferencia = true;
    fireEvent.click(botaoConferir());
    await carregar();
    expect(banco.conferenciasPresas).toHaveLength(1);
    banco.prenderConferencia = false;
    // fecha; a ligação sai do banco (o contato apagado), com o tempo real atrasado; reabre e toca
    await fechar();
    apagar("lg-a");
    await reabrir();
    expect(botaoConferir()).toBeEnabled();
    fireEvent.click(botaoConferir());
    await carregar();
    // a resposta de antes chega depois e não vale; a tentativa nova leu de novo
    banco.conferenciasPresas[0]!.soltar();
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    expect(leiturasDaConferencia(f)).toHaveLength(2);
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("a linha de base de uma montagem anterior não vale: fechada e reaberta com a leitura dela no ar", async () => {
    banco.prenderBase = true;
    guardar({});
    const { f } = montar();
    await carregar();
    expect(banco.basesPresas).toHaveLength(1);
    await fechar();
    // com o assistente fechado, entra uma ligação; a linha de base nova a vê
    await chegar(f, ligacao({ id: "lg-fechado", iniciada_em: agora() }));
    await reabrir();
    expect(banco.basesPresas).toHaveLength(2);
    banco.basesPresas[1]!.soltar();
    await carregar();
    banco.basesPresas[0]!.soltar();
    await carregar();
    banco.prenderBase = false;
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
  });

  it("o aviso que chega durante a primeira leitura da vigia: ela lê de novo logo depois e acha a ligação, sem esperar a releitura", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    banco.prenderConferencia = true;
    fireEvent.click(botaoConferir());
    await carregar();
    banco.prenderConferencia = false;
    // a ligação entra durante a primeira leitura (o retrato dela é de antes), com o aviso
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    expect(leiturasDaConferencia(f)).toHaveLength(1);
    banco.conferenciasPresas[0]!.soltar();
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
    expect(leiturasDaConferencia(f)).toHaveLength(2);
  });

  it("uma rajada de avisos mais rápida que a resposta do banco: nenhum cancela a leitura no ar, uma por vez, e a ligação marca durante a rajada", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    // o banco passa a responder em 1 s, e os avisos (de outras ligações) chegam a cada 390 ms
    banco.latenciaConferencia = 1000;
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    for (let i = 0; i < 6; i++) {
      await andar(350);
      await avisar(f, `lg-outra-${i}`);
    }
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
    expect(leiturasDaConferencia(f).length).toBeLessThanOrEqual(3);
  });

  it("a releitura cobre o aviso perdido: sem aviso nenhum, a ligação marca em poucos segundos", async () => {
    guardar({});
    montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    const iniciada = agora();
    gravar(ligacao({ id: "lg-sem-aviso", iniciada_em: iniciada }));
    await andar(3_000);
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("a leitura no ar é cancelada quando a tentativa acaba (no Parar e ao fechar), e nada mais é lido depois", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    banco.prenderConferencia = true;
    fireEvent.click(botaoConferir());
    await carregar();
    const primeira = leiturasDaConferencia(f)[0];
    expect(sinalDa(primeira)?.aborted).toBe(false);
    fireEvent.click(botaoParar()!);
    await carregar();
    expect(sinalDa(primeira)?.aborted).toBe(true);
    fireEvent.click(botaoConferir());
    await carregar();
    const segunda = leiturasDaConferencia(f)[1];
    expect(sinalDa(segunda)?.aborted).toBe(false);
    await fechar();
    expect(sinalDa(segunda)?.aborted).toBe(true);
    await andar(10_000);
    expect(leiturasDaConferencia(f)).toHaveLength(2);
  });

  it("mudar a escolha do desvio com a leitura no ar: a tentativa acaba, e a resposta dela, chegando depois da nova, não vale", async () => {
    guardar(DESVIO_TIM);
    const { f } = montar();
    await carregar();
    await chegar(f, ligacao({ id: "lg-a", iniciada_em: agora() }));
    banco.prenderConferencia = true;
    fireEvent.click(botaoConferir());
    await carregar();
    banco.prenderConferencia = false;
    // a ligação sai do banco, e a pessoa muda o quando: a tela orienta de novo, sem ela na base
    apagar("lg-a");
    fireEvent.click(
      tela()!.querySelector<HTMLInputElement>("input[type='radio'][value='naoAtende']")!,
    );
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    // a resposta da tentativa de antes (com a lg-a) chega depois da nova
    banco.conferenciasPresas[0]!.soltar();
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(sim()).toBeNull();
  });

  it("no desvio, 51 ligações depois da orientação: a de teste, a primeira, aparece mesmo com 50 mais novas na frente (a leitura vai à segunda página)", async () => {
    guardar(DESVIO_TIM);
    const { f } = montar();
    await carregar();
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    for (let i = 0; i < 50; i++) {
      await andar(5_000);
      await chegar(
        f,
        ligacao({
          id: `lg-cliente-${String(i).padStart(2, "0")}`,
          numero_externo: "5511900006666",
          iniciada_em: agora(),
        }),
      );
    }
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.pergunta("7777", hora(iniciada)));
    expect(
      leiturasDaConferencia(f)
        .at(-1)
        ?.passos.some((p) => p[0] === "or"),
    ).toBe(true);
    fireEvent.click(sim()!);
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("o registro novo mais antigo que uma página inteira de ligações novas (a base não enche) conta, com a hora dele", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    // gravado depois da linha de base, com a hora do banco três minutos atrás; depois, 50 mais novas
    const iniciada = ha(3);
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    for (let i = 0; i < 50; i++)
      gravar(ligacao({ id: `lg-nova-${String(i).padStart(2, "0")}`, iniciada_em: agora() }));
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("o registro novo atrás de uma ligação da linha de base fica fora (conservador, desvio 125): a leitura para nela, numa página", async () => {
    // 50 ligações da linha no banco na orientação (a base não enche)
    for (let i = 0; i < 50; i++)
      gravar(ligacao({ id: `lg-b-${String(i).padStart(2, "0")}`, iniciada_em: ha(5 + i * 0.1) }));
    guardar({});
    const { f } = montar();
    await carregar();
    // depois da linha de base, um registro com a hora atrás de todas elas (o commit tardio)
    await chegar(f, ligacao({ id: "lg-tardio", iniciada_em: ha(20) }));
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    const lidas = leiturasDaConferencia(f);
    expect(lidas).toHaveLength(1);
    expect(lidas[0]!.passos.some((p) => p[0] === "or")).toBe(false);
    // a de teste, com a hora do banco depois delas, conta
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("a fronteira da página cheia com a hora em fusos diferentes e microssegundos: o banco falso ordena pelo instante, e o id desempata", async () => {
    const X = "33333333-3333-4333-8333-333333333333";
    banco.ligacoes = [
      ...paginaCheia().slice(0, LIMITE_HISTORICO_LIGACOES - 1),
      // a 300ª: 16:59:00,000002 UTC, escrita em Brasília
      ligacao({
        id: X,
        canal: "whatsapp",
        linha_id: null,
        iniciada_em: "2026-12-07T13:59:00.000002-03:00",
      }),
      // mais antiga que ela (16:00 UTC), mas com o texto "maior": fica fora da página
      ligacao({
        id: "11111111-1111-4111-8111-111111111111",
        canal: "whatsapp",
        linha_id: null,
        iniciada_em: "2026-12-07T19:00:00.000000+03:00",
      }),
      ...banco.ligacoes,
    ];
    guardar({});
    const { f } = montar();
    await carregar();
    // depois da linha de base, duas no mesmo instante da fronteira: a de id menor não passa dela
    await chegar(
      f,
      ligacao({
        id: "22222222-2222-4222-8222-222222222222",
        iniciada_em: "2026-12-07T16:59:00.000002+00:00",
      }),
    );
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    // a de id maior passa
    const iniciada = "2026-12-07T13:59:00.000002-03:00";
    await chegar(f, ligacao({ id: "44444444-4444-4444-8444-444444444444", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("parar antes e depois do aviso de um minuto: a ligação que chega parada não marca; no toque seguinte, conta", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    // parar depois do aviso
    fireEvent.click(botaoConferir());
    await carregar();
    await andar(60_000);
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.demorou);
    fireEvent.click(botaoParar()!);
    await carregar();
    expect(botaoParar()).toBeNull();
    await chegar(f, ligacao({ id: "lg-parou", iniciada_em: agora() }));
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    expect(botaoConferir()).toBeEnabled();
    // parar antes do aviso, com a tela aberta de novo (a ligação de antes dela não conta)
    cleanup();
    const { f: f2 } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    fireEvent.click(botaoParar()!);
    await carregar();
    const iniciada = agora();
    await chegar(f2, ligacao({ id: "lg-parou-2", iniciada_em: iniciada }));
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    // no toque seguinte, a que chegou depois do Parar é a de teste (a tela já orientava a pedir)
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("o prazo: dez minutos sem nada, a conferência para (o foco vai para o estado), e a ligação de depois não marca", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    // as leituras que chegam ao abrir levam o foco para o passo (useAoLigar, 90 ms depois)
    await andar(200);
    fireEvent.click(botaoConferir());
    await carregar();
    botaoParar()!.focus();
    await andar(10 * 60_000);
    await carregar();
    expect(botaoParar()).toBeNull();
    expect(conferencia()).toHaveAttribute("data-estado", "expirou");
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.demorou);
    expect(botaoConferir()).toHaveTextContent(TEL.desvio.conferir.deNovo);
    expect(document.activeElement).toBe(estadoDaConferencia());
    await chegar(f, ligacao({ id: "lg-tarde", iniciada_em: agora() }));
    expect(conferencia()).not.toHaveTextContent("Chegou!");
  });

  it("outra linha no lugar durante a espera: a conferência para, e a ligação da linha de antes não conta", async () => {
    guardar({});
    const { f, qc, tel } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    tel.estadoLinha.mockImplementation(lida(OUTRA));
    await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "parada");
    await chegar(f, ligacao({ id: "lg-da-velha", iniciada_em: agora() }));
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    // conferindo a linha nova, a ligação que ainda chega na de antes também não conta
    fireEvent.click(botaoConferir());
    await carregar();
    await chegar(f, ligacao({ id: "lg-da-velha-2", iniciada_em: agora() }));
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    const iniciada = agora();
    await chegar(
      f,
      ligacao({ id: "lg-da-nova", linha_id: OUTRA.linha!.id, iniciada_em: iniciada }),
    );
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("parado no Parar quando a ligação chega, o foco vai para o estado", async () => {
    guardar({});
    const { f } = montar();
    await carregar();
    await andar(200);
    fireEvent.click(botaoConferir());
    await carregar();
    botaoParar()!.focus();
    await chegar(f, ligacao({ id: "lg-foco", iniciada_em: agora() }));
    expect(conferencia()).toHaveTextContent("Chegou!");
    expect(document.activeElement).toBe(estadoDaConferencia());
  });

  it("a primeira leitura do Histórico atrasada: o Conferir espera a lista, e a de antes da orientação não conta", async () => {
    const trava = adiada<void>();
    banco.trava = trava.promessa;
    guardar({});
    const { f } = montar();
    await carregar();
    expect(botaoConferir()).toBeDisabled();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.lendo);
    // a lista chega já com uma ligação de antes da tela
    banco.ligacoes = [ligacao({ id: "lg-de-antes", iniciada_em: ha(1) }), ...banco.ligacoes];
    banco.trava = null;
    trava.entregar();
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    expect(conferencia()).not.toHaveTextContent(TEL.desvio.conferir.lendo);
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-do-teste", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("a leitura do Histórico que falhou: o Conferir espera, e o 'Tentar de novo' lê de novo", async () => {
    banco.falhar = true;
    guardar({});
    montar();
    await carregar();
    expect(botaoConferir()).toBeDisabled();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.semLeitura);
    banco.falhar = false;
    fireEvent.click(
      within(conferencia()).getByRole("button", { name: TEL.desvio.conferir.lerDeNovo }),
    );
    await carregar();
    expect(botaoConferir()).toBeEnabled();
    expect(conferencia()).not.toHaveTextContent(TEL.desvio.conferir.semLeitura);
  });
});

/* ---------- o desvio: a pessoa confirma ---------- */

describe("o número de sempre (o desvio)", () => {
  const noDesvio = () =>
    guardar({
      ondeAtende: "meu",
      desvio: { operadora: "tim", mesmoDdd: null, quando: "sempre", conferidoAs: null },
    });

  it("a ligação que chega pede a confirmação, com o final do número; o Sim marca o desvio", async () => {
    noDesvio();
    const { f } = montar();
    await carregar();
    expect(naTela().getByRole("heading", { level: 1 })).toHaveTextContent(TEL.desvio.titulo);
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.texto);
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.esperando);
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-desviada", iniciada_em: iniciada }));
    // a operadora não diz para qual número foi: ainda não marca
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.pergunta("7777", hora(iniciada)));
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    expect(document.getElementById("la-avancar")).toBeNull();
    fireEvent.click(within(conferencia()).getByRole("button", { name: TEL.desvio.conferir.sim }));
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
    expect(document.getElementById("la-avancar")).toBeEnabled();
  });

  it("uma ligação direta no número da Nina durante a espera: o Não não marca e segue esperando; a de teste, com o Sim, marca", async () => {
    noDesvio();
    const { f } = montar();
    await carregar();
    await andar(200);
    fireEvent.click(botaoConferir());
    await carregar();
    await chegar(
      f,
      ligacao({ id: "lg-direta", numero_externo: "5521977776666", iniciada_em: agora() }),
    );
    expect(conferencia()).toHaveAttribute("data-estado", "confirmar");
    expect(conferencia()).toHaveTextContent("final 6666");
    const nao = within(conferencia()).getByRole("button", { name: TEL.desvio.conferir.nao });
    nao.focus();
    fireEvent.click(nao);
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.esperando);
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    // o foco do botão que saiu vai para o estado
    expect(document.activeElement).toBe(estadoDaConferencia());
    // a de número oculto também pergunta
    await chegar(f, ligacao({ id: "lg-oculta", numero_externo: null, iniciada_em: agora() }));
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.pergunta(null, hora(agora())));
    fireEvent.click(within(conferencia()).getByRole("button", { name: TEL.desvio.conferir.nao }));
    await carregar();
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-teste", iniciada_em: iniciada }));
    expect(conferencia()).toHaveTextContent("final 7777");
    fireEvent.click(within(conferencia()).getByRole("button", { name: TEL.desvio.conferir.sim }));
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
  });

  it("o prazo é do toque: a candidata do 9º minuto se confirma com o Sim dentro dele", async () => {
    noDesvio();
    const { f } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    await andar(9 * 60_000);
    const iniciada = agora();
    await chegar(f, ligacao({ id: "lg-9", iniciada_em: iniciada }));
    expect(conferencia()).toHaveAttribute("data-estado", "confirmar");
    fireEvent.click(sim()!);
    await carregar();
    expect(conferencia()).toHaveTextContent(TEL.desvio.conferir.chegou(hora(iniciada)));
    expect(caminhoDe().desvio?.conferidoAs).not.toBeNull();
  });

  it("a candidata do 9º minuto sem resposta: no fim do prazo, a pergunta some e a conferência expira", async () => {
    noDesvio();
    const { f } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    await andar(9 * 60_000);
    await chegar(f, ligacao({ id: "lg-9", iniciada_em: agora() }));
    expect(conferencia()).toHaveAttribute("data-estado", "confirmar");
    await andar(60_000);
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "expirou");
    expect(sim()).toBeNull();
    expect(botaoConferir()).toHaveTextContent(TEL.desvio.conferir.deNovo);
    expect(caminhoDe().desvio?.conferidoAs).toBeNull();
  });

  it("a resposta depois do prazo (o relógio da aba parado) não vale: o Sim e o Não expiram a conferência", async () => {
    noDesvio();
    const { f } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    await andar(9 * 60_000);
    await chegar(f, ligacao({ id: "lg-sim", iniciada_em: agora() }));
    expect(conferencia()).toHaveAttribute("data-estado", "confirmar");
    // a aba ficou suspensa: a hora passou do prazo sem o relógio dela disparar
    vi.setSystemTime(Date.now() + 2 * 60_000);
    fireEvent.click(sim()!);
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "expirou");
    expect(conferencia()).not.toHaveTextContent("Chegou!");
    expect(caminhoDe().desvio?.conferidoAs).toBeNull();
    // de novo: a ligação de antes não volta, e o Não fora do prazo também expira
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    await chegar(f, ligacao({ id: "lg-nao", iniciada_em: agora() }));
    expect(conferencia()).toHaveAttribute("data-estado", "confirmar");
    vi.setSystemTime(Date.now() + 11 * 60_000);
    fireEvent.click(nao());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "expirou");
    expect(sim()).toBeNull();
  });

  it("a candidata da conferência encerrada não volta, mesmo com a hora do banco um pouco à frente", async () => {
    noDesvio();
    const { f } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    await chegar(
      f,
      ligacao({
        id: "lg-direta",
        numero_externo: "5521977776666",
        iniciada_em: new Date(Date.now() + 5_000).toISOString(),
      }),
    );
    expect(conferencia()).toHaveAttribute("data-estado", "confirmar");
    fireEvent.click(nao());
    await carregar();
    fireEvent.click(botaoParar()!);
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(sim()).toBeNull();
  });

  it("o Não repetido não renova o prazo: dez minutos depois do toque, a conferência expira", async () => {
    noDesvio();
    const { f } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    const naoFoi = async (id: string) => {
      await chegar(f, ligacao({ id, numero_externo: "5521977776666", iniciada_em: agora() }));
      expect(conferencia()).toHaveAttribute("data-estado", "confirmar");
      fireEvent.click(nao());
      await carregar();
    };
    await andar(2 * 60_000);
    await naoFoi("lg-2");
    await andar(3 * 60_000);
    await naoFoi("lg-5");
    await andar(3 * 60_000);
    await naoFoi("lg-8");
    expect(conferencia()).toHaveAttribute("data-estado", "demorou");
    await andar(2 * 60_000);
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "expirou");
    // a de depois do prazo não pergunta nem marca
    await chegar(f, ligacao({ id: "lg-11", iniciada_em: agora() }));
    expect(conferencia()).toHaveAttribute("data-estado", "expirou");
    expect(sim()).toBeNull();
  });
});

/* ---------- a troca de conta com a área montada ---------- */

describe("a troca de conta sem desmontar a área", () => {
  const desvio = {
    ondeAtende: "meu",
    desvio: { operadora: "tim", mesmoDdd: null, quando: "sempre", conferidoAs: null },
  };

  it("a candidata do desvio de uma conta some na troca e não vale para a outra", async () => {
    guardar(desvio);
    guardar(desvio, donoDoCaminho("banco", "mb-2"));
    const { f, qc } = montar();
    await carregar();
    fireEvent.click(botaoConferir());
    await carregar();
    await chegar(f, ligacao({ id: "lg-da-ana", iniciada_em: agora() }));
    expect(conferencia()).toHaveAttribute("data-estado", "confirmar");
    await trocarConta(qc, "mb-2");
    // a área da outra conta, montada do zero: sem a pergunta nem a conferência de quem saiu
    expect(tela()).toHaveAttribute("data-la-passo", "telefone");
    expect(conferencia()).toHaveAttribute("data-estado", "parada");
    expect(sim()).toBeNull();
    // a ligação de quem saiu começou antes da tela desta conta: não vira a candidata dela
    fireEvent.click(botaoConferir());
    await carregar();
    expect(conferencia()).toHaveAttribute("data-estado", "esperando");
    expect(caminhoDe("mb-2").desvio?.conferidoAs).toBeNull();
    // de volta à primeira conta: também do zero, sem a candidata
    await trocarConta(qc, "mb-1");
    expect(conferencia()).toHaveAttribute("data-estado", "parada");
    expect(sim()).toBeNull();
    expect(caminhoDe("mb-1").desvio?.conferidoAs).toBeNull();
  });

  it("a dispensa do convite do Dashboard é de quem dispensou", async () => {
    const { qc } = montar({
      estadoLinha: async () => TELEFONE_INDISPONIVEL,
      configuracao: servidorConfiguracao(async () => estadoWhats("livre")),
      comDashboard: true,
    });
    await carregar();
    const convite = () => document.querySelector<HTMLElement>("[data-la-dashboard]");
    expect(convite()).not.toBeNull();
    fireEvent.click(
      within(convite()!).getByRole("button", { name: "Dispensar o convite das ligações" }),
    );
    await carregar();
    expect(convite()).toBeNull();
    await trocarConta(qc, "mb-2");
    expect(convite()).not.toBeNull();
    await trocarConta(qc, "mb-1");
    expect(convite()).toBeNull();
  });

  it("o pedido de abrir de uma conta, ainda lendo, não abre o caminho da outra", async () => {
    const whats = adiada<EstadoLigacoes>();
    pedirAssistente(donoDoCaminho("banco", "mb-1"));
    const { qc } = montar({ configuracao: servidorConfiguracao(() => whats.promessa) });
    await carregar();
    expect(tela()).toBeNull();
    await trocarConta(qc, "mb-2");
    whats.entregar(estadoWhats("livre"));
    await carregar();
    expect(tela()).toBeNull();
    expect(caminhoDe("mb-2").aberto ?? false).toBe(false);
  });
});

/* ---------- o agente no número ---------- */

describe("a linha ligada só atende com o agente confirmado no número", () => {
  it("aplicando: o passo diz que confirma e não termina; a falha tem o 'Tentar de novo', que confirma", async () => {
    guardar({});
    const { qc, tel } = montar({ estadoLinha: lida(APLICANDO) });
    await carregar();
    const titulo = () => naTela().getByRole("heading", { level: 1 });
    expect(titulo()).toHaveTextContent(TEL.prontoFalta.titulo);
    expect(tela()!.querySelector("[data-la-atende='aplicando']")).toHaveTextContent(
      TEL.atende.aplicando,
    );
    expect(tela()).not.toHaveTextContent(TEL.ligado.texto(NUMERO_LINHA));
    expect(document.getElementById("la-avancar")).toBeNull();
    expect(naTela().getByRole("button", { name: TEL.desvio.terminarDepois })).toBeInTheDocument();
    // a falha que pede ação
    tel.estadoLinha.mockImplementation(lida(FALHOU));
    await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    await carregar();
    const falha = tela()!.querySelector<HTMLElement>("[data-la-atende='erro']")!;
    expect(falha).toHaveTextContent(TEXTO_LINHA.pendenciaAtende);
    tel.tentarDeNovo.mockImplementation(lida(CONFIRMADA));
    tel.estadoLinha.mockImplementation(lida(CONFIRMADA));
    fireEvent.click(within(falha).getByRole("button", { name: TEXTO_LINHA.tentarDeNovo }));
    await carregar();
    expect(tel.tentarDeNovo).toHaveBeenCalledTimes(1);
    expect(titulo()).toHaveTextContent(TEL.ligado.titulo);
    expect(tela()).toHaveTextContent(TEL.ligado.texto(NUMERO_LINHA));
    expect(tela()!.querySelector("[data-la-atende]")).toBeNull();
    expect(document.getElementById("la-avancar")).toBeEnabled();
  });

  it("fora do caminho: a falha tem a faixa do que falta; o agente ainda aplicando, não", async () => {
    montar({ estadoLinha: lida(FALHOU) });
    await carregar();
    expect(document.querySelector("[data-la-falta-telefone]")).toHaveTextContent(TEL.falta.atende);
    cleanup();
    montar({ estadoLinha: lida(APLICANDO) });
    await carregar();
    expect(document.getElementById("lg-linha")).not.toBeNull();
    expect(document.querySelector("[data-la-falta-telefone]")).toBeNull();
  });

  it("a regra: só o canal do telefone conta; sem nada pendente, vale quem atende", () => {
    expect(atendeNoTelefone(APLICANDO.linha!)).toBe("aplicando");
    expect(atendeNoTelefone(FALHOU.linha!)).toBe("erro");
    expect(atendeNoTelefone(CONFIRMADA.linha!)).toBe("ok");
    // o WhatsApp pendente não segura o telefone confirmado
    const soWhats = {
      ...CONFIRMADA.linha!,
      atendePendente: true,
      canais: { ...CONFIRMADA.linha!.canais, whatsapp: { ...FALHOU.linha!.canais.telefone! } },
    };
    expect(atendeNoTelefone(soWhats)).toBe("ok");
    expect(atendeNoTelefone({ ...CONFIRMADA.linha!, atende: null })).toBe("erro");
  });
});

/* ---------- as funções velhas do servidor ---------- */

describe("as funções do servidor de antes da telefonia, com a linha gravada", () => {
  const cartao = () => document.getElementById("lg-linha");

  it("o cartão de emergência fica no topo, com o Desativar, e o assistente não oferece ligar o telefone", async () => {
    montar({ estadoLinha: async () => VELHAS_ATIVA });
    await carregar();
    expect(cartao()).toHaveAttribute("data-funcoes", "velhas");
    expect(cartao()).toHaveTextContent(TEXTO_LINHA.emergencia);
    expect(within(cartao()!).getByRole("button", { name: "Desativar linha" })).toBeEnabled();
    expect(document.querySelector("[data-la-acrescentar='telefone']")).toBeNull();
    expect(document.querySelector("[data-la-falta-telefone]")).toBeNull();
  });

  it("com o WhatsApp para ligar, o 'Acrescentar' fica ao lado do cartão, e o caminho não tem o telefone", async () => {
    montar({
      estadoLinha: async () => VELHAS_ATIVA,
      configuracao: servidorConfiguracao(async () => estadoWhats("livre")),
    });
    await carregar();
    expect(cartao()).toHaveAttribute("data-funcoes", "velhas");
    const acrescentar = document.querySelector<HTMLElement>("[data-la-acrescentar='whatsapp']")!;
    fireEvent.click(within(acrescentar).getByRole("button", { name: T.acrescentar.botao }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(tela()!.querySelector("[data-la-opcao='telefone']")).toBeNull();
    expect(progresso()).not.toContain("Telefone");
  });

  it("o cartão não espera a leitura das ligações pelo WhatsApp", async () => {
    montar({
      estadoLinha: async () => VELHAS_ATIVA,
      configuracao: servidorConfiguracao(() => new Promise(() => {})),
    });
    await carregar();
    expect(cartao()).toHaveAttribute("data-funcoes", "velhas");
    expect(within(cartao()!).getByRole("button", { name: "Desativar linha" })).toBeEnabled();
  });
});

/* ---------- o caminho guardado: da conta e do modo ---------- */

describe("o caminho guardado é da conta e do modo", () => {
  it("o de outro admin, o da demonstração e o de antes do dono não abrem; o da conta volta", async () => {
    guardar({ testado: true }, donoDoCaminho("banco", "mb-2"));
    guardar({ passo: "testar", testado: true }, donoDoCaminho("exemplo", "mb-1"));
    localStorage.setItem(
      "nina:ligacoes:assistente:d",
      JSON.stringify({ aberto: true, passo: "telefone", comecou: true, testado: true }),
    );
    montar({ comConfiguracao: true });
    await carregar();
    expect(tela()).toBeNull();
    expect(document.querySelector("[data-la='guia']")).toBeNull();
    expect(document.getElementById("cfg-linha-ligacoes")).not.toHaveAttribute("data-la-retomar");
    // o outro admin, no mesmo navegador, acha o caminho dele
    cleanup();
    banco.eu = membro("mb-2");
    montar({ comConfiguracao: true });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "telefone");
    expect(document.getElementById("cfg-linha-ligacoes")).toHaveAttribute("data-la-retomar");
    // e o primeiro, de volta, continua sem caminho
    cleanup();
    banco.eu = membro("mb-1");
    montar();
    await carregar();
    expect(tela()).toBeNull();
  });
});

/* ---------- as escolhas guardadas contra o que dá agora ---------- */

describe("as escolhas guardadas valem só para o que dá agora", () => {
  it("o telefone que saiu desta conta não liga o Continuar do Escolher nem entra no caminho", async () => {
    guardar({ passo: "escolher", marcados: { whatsapp: false, telefone: true }, comecou: false });
    montar({
      estadoLinha: async () => TELEFONE_INDISPONIVEL,
      configuracao: servidorConfiguracao(async () => estadoWhats("livre")),
    });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(tela()!.querySelector("[data-la-opcao='telefone']")).toBeNull();
    expect(document.getElementById("la-avancar")).toBeDisabled();
    expect(progresso()).not.toContain("Telefone");
    fireEvent.click(tela()!.querySelector<HTMLInputElement>("[data-la-opcao='whatsapp']")!);
    await carregar();
    expect(document.getElementById("la-avancar")).toBeEnabled();
    expect(progresso()).toEqual(["Escolher", "Entender", "WhatsApp", "Testar"]);
  });

  it("o WhatsApp que a Meta recusou depois de marcado não liga o Continuar", async () => {
    guardar({ passo: "escolher", marcados: { whatsapp: true, telefone: false }, comecou: false });
    montar({ configuracao: servidorConfiguracao(async () => estadoWhats("recusada")) });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(tela()!.querySelector("[data-la-opcao='whatsapp']")).toBeNull();
    expect(document.getElementById("la-avancar")).toBeDisabled();
  });

  it("o único tipo (o telefone) sai no Entender: volta ao Escolher, sem Continuar, e volta marcado com a linha", async () => {
    guardar({ passo: "entender", marcados: { whatsapp: false, telefone: true } });
    const { qc, tel } = montar({
      estadoLinha: async () => TELEFONE_INDISPONIVEL,
      configuracao: servidorConfiguracao(async () => estadoWhats("livre")),
    });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(document.getElementById("la-avancar")).toBeDisabled();
    expect(progresso()).toEqual(["Escolher", "Entender", "Testar"]);
    expect(caminhoDe().passo).toBe("escolher");
    // a telefonia volta para esta conta: o Escolher oferece o telefone, ainda marcado
    tel.estadoLinha.mockImplementation(lida(PRONTA));
    await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(tela()!.querySelector("[data-la-opcao='telefone']")).toBeChecked();
    expect(document.getElementById("la-avancar")).toBeEnabled();
    expect(progresso()).toContain("Telefone");
  });

  it("o único tipo sai na Voz: volta ao Escolher, sem pedir a voz", async () => {
    guardar({ passo: "voz", comVoz: true, marcados: { whatsapp: false, telefone: true } });
    montar({
      estadoLinha: async () => TELEFONE_INDISPONIVEL,
      configuracao: servidorConfiguracao(async () => estadoWhats("livre")),
    });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(document.getElementById("la-avancar")).toBeDisabled();
    expect(caminhoDe().passo).toBe("escolher");
  });

  it("a leitura do tipo não escolhido atrasada: o caminho sem tipo volta ao Escolher na hora, sem gravar a escolha vazia", async () => {
    const whats = adiada<EstadoLigacoes>();
    guardar({ passo: "entender", comVoz: true, marcados: { whatsapp: false, telefone: true } });
    montar({
      estadoLinha: async () => TELEFONE_INDISPONIVEL,
      configuracao: servidorConfiguracao(() => whats.promessa),
    });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(document.getElementById("la-avancar")).toBeDisabled();
    expect(caminhoDe().passo).toBe("escolher");
    whats.entregar(estadoWhats("livre"));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(caminhoDe().marcados).toEqual({ whatsapp: false, telefone: true });
  });

  it("a leitura do tipo escolhido atrasada: o Entender não deixa começar até ela chegar", async () => {
    const linha = adiada<ResultadoLinha>();
    guardar({ passo: "entender", comVoz: true, marcados: { whatsapp: false, telefone: true } });
    montar({
      estadoLinha: () => linha.promessa,
      configuracao: servidorConfiguracao(async () => estadoWhats("livre")),
    });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "entender");
    expect(document.getElementById("la-avancar")).toBeDisabled();
    linha.entregar({ ok: true, estado: PRONTA });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "entender");
    expect(document.getElementById("la-avancar")).toBeEnabled();
  });

  it("a leitura do tipo escolhido atrasada na Voz: a voz espera, e o telefone que saiu leva ao Escolher", async () => {
    const linha = adiada<ResultadoLinha>();
    guardar({ passo: "voz", comVoz: true, marcados: { whatsapp: false, telefone: true } });
    montar({
      estadoLinha: () => linha.promessa,
      configuracao: servidorConfiguracao(async () => estadoWhats("livre")),
    });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "voz");
    expect(tela()!.querySelector("[inert]")).not.toBeNull();
    expect(document.getElementById("la-avancar")).toBeNull();
    linha.entregar(TELEFONE_INDISPONIVEL);
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(document.getElementById("la-avancar")).toBeDisabled();
    expect(caminhoDe().marcados).toEqual({ whatsapp: false, telefone: true });
  });

  it("um de dois sai antes dos passos dos tipos: o caminho segue com o outro", async () => {
    guardar({ passo: "voz", comVoz: true, marcados: { whatsapp: true, telefone: true } });
    montar({
      estadoLinha: async () => TELEFONE_INDISPONIVEL,
      configuracao: servidorConfiguracao(async () => estadoWhats("livre")),
    });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "voz");
    expect(progresso()).toEqual(["Escolher", "Entender", "Voz", "WhatsApp", "Testar"]);
  });

  it("o WhatsApp que a Meta recusou, único escolhido, volta do Entender ao Escolher", async () => {
    guardar({ passo: "entender", marcados: { whatsapp: true, telefone: false } });
    montar({
      estadoLinha: async () => TELEFONE_INDISPONIVEL,
      configuracao: servidorConfiguracao(async () => estadoWhats("recusada")),
    });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "escolher");
    expect(tela()!.querySelector("[data-la-opcao='whatsapp']")).toBeNull();
    expect(document.getElementById("la-avancar")).toBeDisabled();
  });

  it("no passo do telefone, o telefone que saiu desta conta diz o motivo e deixa seguir sem ele", async () => {
    guardar({ marcados: { whatsapp: false, telefone: true } });
    montar({ estadoLinha: async () => TELEFONE_INDISPONIVEL });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "telefone");
    expect(tela()).toHaveTextContent(TEXTO_LINHA.edgeAtendente);
    fireEvent.click(naTela().getByRole("button", { name: T.telefone.pular }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "testar");
    expect(progresso()).not.toContain("Telefone");
  });
});

describe("o tipo bloqueado antes dos passos dos tipos não volta ao avançar", () => {
  const linhaDo = (bloqueado: "whatsapp" | "telefone") =>
    bloqueado === "telefone" ? async () => TELEFONE_INDISPONIVEL : lida(PRONTA);
  const whatsDo = (bloqueado: "whatsapp" | "telefone") =>
    servidorConfiguracao(async () => estadoWhats(bloqueado === "whatsapp" ? "recusada" : "livre"));

  it.each([
    { bloqueado: "whatsapp", passo: "entender" },
    { bloqueado: "whatsapp", passo: "voz" },
    { bloqueado: "telefone", passo: "entender" },
    { bloqueado: "telefone", passo: "voz" },
  ] as const)(
    "$bloqueado bloqueado no $passo: o caminho segue com o outro, sem ele no progresso nem no Voltar, e a escolha guardada fica",
    async ({ bloqueado, passo }) => {
      const comVoz = passo === "voz";
      guardar({ passo, comVoz, marcados: { whatsapp: true, telefone: true } });
      montar({ estadoLinha: linhaDo(bloqueado), configuracao: whatsDo(bloqueado) });
      await carregar();
      const outro = bloqueado === "whatsapp" ? "telefone" : "whatsapp";
      const caminho = [
        "Escolher",
        "Entender",
        ...(comVoz ? ["Voz"] : []),
        outro === "telefone" ? "Telefone" : "WhatsApp",
        "Testar",
      ];
      expect(tela()).toHaveAttribute("data-la-passo", passo);
      expect(progresso()).toEqual(caminho);
      fireEvent.click(document.getElementById("la-avancar")!);
      await carregar();
      expect(tela()).toHaveAttribute("data-la-passo", outro);
      expect(progresso()).toEqual(caminho);
      // a escolha fica guardada (o tipo volta quando der); os tipos que seguem são os do caminho
      expect(caminhoDe().marcados).toEqual({ whatsapp: true, telefone: true });
      expect(caminhoDe().tipos).toEqual({ [bloqueado]: false, [outro]: true });
      // o Voltar volta ao passo de antes, e não ao do tipo bloqueado
      fireEvent.click(naTela().getByRole("button", { name: T.voltar }));
      await carregar();
      expect(tela()).toHaveAttribute("data-la-passo", passo);
      expect(progresso()).toEqual(caminho);
    },
  );

  it("o WhatsApp que a Meta liberou depois volta ao caminho, antes do telefone, e o Voltar o alcança", async () => {
    guardar({ passo: "entender", marcados: { whatsapp: true, telefone: true } });
    montar({ estadoLinha: lida(PRONTA), configuracao: whatsDo("whatsapp") });
    await carregar();
    fireEvent.click(naTela().getByRole("button", { name: "Começar" }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "telefone");
    expect(progresso()).toEqual(["Escolher", "Entender", "Telefone", "Testar"]);
    // mais tarde, com a Meta liberando o número, a área abre de novo
    cleanup();
    montar({ estadoLinha: lida(PRONTA), configuracao: whatsDo("telefone") });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "telefone");
    expect(progresso()).toEqual(["Escolher", "Entender", "WhatsApp", "Telefone", "Testar"]);
    fireEvent.click(naTela().getByRole("button", { name: T.voltar }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "whatsapp");
  });

  it("o telefone que voltou para esta conta volta ao caminho, depois do WhatsApp", async () => {
    guardar({ passo: "voz", comVoz: true, marcados: { whatsapp: true, telefone: true } });
    const { qc, tel } = montar({
      estadoLinha: linhaDo("telefone"),
      configuracao: whatsDo("telefone"),
    });
    await carregar();
    fireEvent.click(document.getElementById("la-avancar")!);
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "whatsapp");
    expect(progresso()).toEqual(["Escolher", "Entender", "Voz", "WhatsApp", "Testar"]);
    tel.estadoLinha.mockImplementation(lida(PRONTA));
    await qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "whatsapp");
    expect(progresso()).toEqual(["Escolher", "Entender", "Voz", "WhatsApp", "Telefone", "Testar"]);
  });

  it("a Meta que recusa no próprio passo do WhatsApp: o passo diz o motivo e tem a saída, e o WhatsApp segue no caminho depois", async () => {
    guardar({ passo: "whatsapp", marcados: { whatsapp: true, telefone: true } });
    montar({ estadoLinha: lida(PRONTA), configuracao: whatsDo("whatsapp") });
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "whatsapp");
    expect(tela()).toHaveTextContent(T.whatsapp.recusaLimite(null));
    expect(progresso()).toEqual(["Escolher", "Entender", "WhatsApp", "Telefone", "Testar"]);
    fireEvent.click(naTela().getByRole("button", { name: "Seguir só com o telefone" }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "telefone");
    expect(progresso()).toEqual(["Escolher", "Entender", "WhatsApp", "Telefone", "Testar"]);
    expect(caminhoDe().tipos?.whatsapp).toBe(true);
    fireEvent.click(naTela().getByRole("button", { name: T.voltar }));
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "whatsapp");
    expect(tela()).toHaveTextContent(T.whatsapp.recusaLimite(null));
  });
});

/* ---------- o foco não sai da tela ---------- */

describe("o foco fica na tela cheia", () => {
  it("com o foco no body, o Tab e o Shift+Tab voltam para a tela, e o Esc fecha", async () => {
    guardar({});
    montar();
    await carregar();
    const dentro = () => tela()!.contains(document.activeElement);
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(dentro()).toBe(true);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Tab", shiftKey: true });
    expect(dentro()).toBe(true);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await carregar();
    expect(tela()).toBeNull();
  });

  it("o 'Ativar agora' que some no andamento e a ativação recusada deixam o foco na tela", async () => {
    const resposta = adiada<unknown>();
    guardar({ passo: "whatsapp", marcados: { whatsapp: true, telefone: false } });
    montar({
      configuracao: servidorConfiguracao(async () => estadoWhats("livre"), {
        ativarLigacoes: () => resposta.promessa as never,
      }),
    });
    await carregar();
    const ativar = document.getElementById("lg-ativar")!;
    ativar.focus();
    fireEvent.click(ativar);
    await carregar();
    expect(document.getElementById("lg-ativar")).toBeNull();
    expect(tela()!.contains(document.activeElement)).toBe(true);
    resposta.entregar({ ok: false, erro: "falha", mensagem: "Não deu para ativar agora." });
    await carregar();
    expect(document.getElementById("lg-ativar")).not.toBeNull();
    expect(tela()!.contains(document.activeElement)).toBe(true);
  });
});

/* ---------- a Zernio ---------- */

describe("o WhatsApp pela Zernio no assistente", () => {
  it("o 'Ativar agora' pede a confirmação da Zernio; só o 'Conferi, ativar' chama o servidor", async () => {
    const ativarLigacoes = vi.fn(async () => ({ ok: true, estado: estadoWhats("ativa") }));
    guardar({ passo: "whatsapp", marcados: { whatsapp: true, telefone: false } });
    montar({
      configuracao: servidorConfiguracao(
        async () => ({ ...estadoWhats("livre"), provedor: "zernio", conexaoId: "cx-z" }),
        { ativarLigacoes: ativarLigacoes as never },
      ),
    });
    await carregar();
    const dialogo = () =>
      document.querySelector<HTMLElement>("[role='alertdialog'][aria-labelledby]");
    fireEvent.click(document.getElementById("lg-ativar")!);
    await carregar();
    const dlg = dialogo()!;
    expect(dlg).toHaveTextContent("Ativar as ligações pela Zernio?");
    fireEvent.click(within(dlg).getByRole("button", { name: "Cancelar" }));
    await carregar();
    expect(dialogo()).toBeNull();
    expect(ativarLigacoes).not.toHaveBeenCalled();
    fireEvent.click(document.getElementById("lg-ativar")!);
    await carregar();
    fireEvent.click(within(dialogo()!).getByRole("button", { name: "Conferi, ativar" }));
    await carregar();
    expect(ativarLigacoes).toHaveBeenCalledTimes(1);
    expect(ativarLigacoes).toHaveBeenCalledWith({ numeroLivre: "cx-z" });
  });

  it("o andamento da ativação diz Zernio, não Meta (Sol, rodada 10)", async () => {
    const resposta = adiada<{ ok: true; estado: EstadoLigacoes }>();
    guardar({ passo: "whatsapp", marcados: { whatsapp: true, telefone: false } });
    montar({
      configuracao: servidorConfiguracao(
        async () => ({ ...estadoWhats("livre"), provedor: "zernio", conexaoId: "cx-z" }),
        { ativarLigacoes: (() => resposta.promessa) as never },
      ),
    });
    await carregar();
    fireEvent.click(document.getElementById("lg-ativar")!);
    await carregar();
    const dlg = document.querySelector<HTMLElement>("[role='alertdialog'][aria-labelledby]")!;
    fireEvent.click(within(dlg).getByRole("button", { name: "Conferi, ativar" }));
    await carregar();
    const andamento = document.querySelector<HTMLElement>("[role='status'] ol")!;
    expect(andamento).toHaveTextContent("Ligando as chamadas na Zernio");
    expect(andamento).not.toHaveTextContent("na Meta");
    await act(async () => resposta.entregar({ ok: true, estado: estadoWhats("ativa") }));
  });
});

/* ---------- o teste ---------- */

describe("o teste, fora do modo exemplo", () => {
  it("sem 'Falar com a Nina agora' nem 'A Nina me liga': ligar do celular para a linha e o WhatsApp", async () => {
    guardar({ passo: "testar", marcados: { whatsapp: true, telefone: true } });
    montar();
    await carregar();
    expect(tela()).toHaveAttribute("data-la-passo", "testar");
    expect(naTela().queryByRole("button", { name: TESTE.falar })).toBeNull();
    expect(tela()).not.toHaveTextContent(TESTE.falarTexto);
    expect(naTela().queryByRole("button", { name: TESTE.ligarParaMim })).toBeNull();
    expect(tela()!.querySelector("#la-teste-numero")).toBeNull();
    // a ligação de verdade: do celular, no número da linha (na tela larga, para copiar)
    expect(tela()).toHaveTextContent(TESTE.doCelular(NUMERO_LINHA));
    expect(naTela().getByRole("button", { name: TESTE.copiar })).toBeInTheDocument();
    // e pelo WhatsApp, no número da conexão
    expect(naTela().getByRole("link", { name: new RegExp(TESTE.abrirWhats) })).toHaveAttribute(
      "href",
      `https://wa.me/${NUMERO_WHATS.replace(/\D/g, "")}`,
    );
  });
});

/* ---------- a regra ---------- */

describe("ligacaoQueChegou", () => {
  const desde = AGORA.getTime();
  const em = (ms: number) => new Date(desde + ms).toISOString();
  const l = (o: Partial<LigacaoConferida> & { id: string }): LigacaoConferida => ({
    direcao: "entrada",
    canal: "telefone",
    iniciadaEm: em(10_000),
    linhaId: ID_LINHA,
    ...o,
  });
  const toque: InstanteLocal = { perf: 1_000_000, data: desde };
  /** Todas vistas um segundo antes do toque, salvo as de `vistas`. */
  const tentativa = (
    lista: LigacaoConferida[],
    o: {
      base?: string[];
      fronteira?: { iniciadaEm: string; id: string };
      antes?: string[];
      vistas?: Record<string, InstanteLocal>;
    } = {},
  ) => ({
    linhaId: ID_LINHA,
    base: new Set(o.base ?? []),
    fronteira: o.fronteira ?? null,
    antes: new Set(o.antes ?? []),
    vistas: new Map(
      lista.map((x) => [x.id, o.vistas?.[x.id] ?? { perf: toque.perf - 1000, data: desde - 1000 }]),
    ),
    toque,
  });

  it("a primeira ligação de entrada pelo telefone que chegou na linha e não estava na linha de base", () => {
    const lista = [l({ id: "b", iniciadaEm: em(30_000) }), l({ id: "a", iniciadaEm: em(5_000) })];
    expect(ligacaoQueChegou(lista, tentativa(lista))?.id).toBe("a");
    expect(ligacaoQueChegou(lista, tentativa(lista, { base: ["a"] }))?.id).toBe("b");
  });

  it("a hora do banco não conta: a da linha de base não conta nem com a hora à frente, e a nova conta com a hora atrás", () => {
    const naBase = l({ id: "na-base", iniciadaEm: em(60_000) });
    const nova = l({ id: "nova", iniciadaEm: em(-2 * 60 * 60_000) });
    expect(ligacaoQueChegou([naBase], tentativa([naBase], { base: ["na-base"] }))).toBeNull();
    expect(ligacaoQueChegou([nova], tentativa([nova]))?.id).toBe("nova");
  });

  it("não conta a que a pessoa disse que não era, a do WhatsApp, a de saída, a sem canal, a de outra linha nem a sem data", () => {
    const lista = [
      l({ id: "nao-era" }),
      l({ id: "whats", canal: "whatsapp" }),
      l({ id: "saida", direcao: "saida" }),
      l({ id: "sem-canal", canal: undefined }),
      l({ id: "outra", linhaId: "outra-linha" }),
      l({ id: "sem-linha", linhaId: null }),
      l({ id: "ruim", iniciadaEm: "sem data" }),
    ];
    expect(ligacaoQueChegou(lista, tentativa(lista, { antes: ["nao-era"] }))).toBeNull();
    expect(ligacaoQueChegou(undefined, tentativa([]))).toBeNull();
  });

  it("vista pela tela até dez minutos antes do toque, ou depois dele; antes disso (num dos dois relógios do aparelho), não; sem vista, não", () => {
    const x = l({ id: "x" });
    const vista = (perf: number, data: number) => tentativa([x], { vistas: { x: { perf, data } } });
    const dez = 10 * 60_000;
    expect(ligacaoQueChegou([x], vista(toque.perf - dez, desde - dez))?.id).toBe("x");
    expect(ligacaoQueChegou([x], vista(toque.perf + 5000, desde + 5000))?.id).toBe("x");
    expect(ligacaoQueChegou([x], vista(toque.perf - dez - 1, desde - 1000))).toBeNull();
    // o aparelho dormiu: o performance.now() parou, o Date.now() andou três horas
    expect(ligacaoQueChegou([x], vista(toque.perf - 1000, desde - 3 * 60 * 60_000))).toBeNull();
    const semVista = { ...tentativa([x]), vistas: new Map<string, InstanteLocal>() };
    expect(ligacaoQueChegou([x], semVista)).toBeNull();
  });

  it("a página da base cheia: só conta a que passa da fronteira dela na ordem do banco (a hora e, no empate, o id)", () => {
    const fronteira = { iniciadaEm: em(0), id: "m" };
    const antes = l({ id: "z", iniciadaEm: em(-1) });
    const naHoraIdMenor = l({ id: "a", iniciadaEm: em(0) });
    const naHoraIdMaior = l({ id: "n", iniciadaEm: em(0) });
    const depois = l({ id: "b", iniciadaEm: em(1) });
    const t = (x: LigacaoConferida) => tentativa([x], { fronteira });
    expect(ligacaoQueChegou([antes], t(antes))).toBeNull();
    expect(ligacaoQueChegou([naHoraIdMenor], t(naHoraIdMenor))).toBeNull();
    expect(ligacaoQueChegou([naHoraIdMaior], t(naHoraIdMaior))?.id).toBe("n");
    expect(ligacaoQueChegou([depois], t(depois))?.id).toBe("b");
  });

  it("a ordem do banco vai até o microssegundo, com o fuso que ele grava", () => {
    const x = (iniciadaEm: string, id = "x") => ({ iniciadaEm, id });
    expect(
      maisNovaQue(x("2026-12-08T03:00:00.123457+00:00"), x("2026-12-08T03:00:00.123456+00:00")),
    ).toBe(true);
    expect(
      maisNovaQue(x("2026-12-08T03:00:00.123456+00:00"), x("2026-12-08T03:00:00.123457+00:00")),
    ).toBe(false);
    expect(maisNovaQue(x("2026-12-08T00:00:01-03:00"), x("2026-12-08T03:00:00+00:00"))).toBe(true);
    expect(maisNovaQue(x("2026-12-08T03:00:00Z", "b"), x("2026-12-08T03:00:00.000Z", "a"))).toBe(
      true,
    );
    expect(maisNovaQue(x("sem data"), x("2026-12-08T03:00:00Z"))).toBe(false);
  });

  it("a leitura da vigia: página a página, com o cursor na última, até a primeira da linha de base", async () => {
    const lista = Array.from({ length: 120 }, (_, i) =>
      l({ id: `x${String(999 - i)}`, iniciadaEm: em(-i * 1000) }),
    );
    const pedidos: (string | null)[] = [];
    const ler = async (depois: { iniciadaEm: string; id: string } | null) => {
      pedidos.push(depois?.id ?? null);
      const desde = depois ? lista.findIndex((x) => x.id === depois.id) + 1 : 0;
      return lista.slice(desde, desde + 50);
    };
    // a 101ª está na base: três páginas, e só as 100 de antes dela
    const t = { base: new Set([lista[100]!.id]), fronteira: null };
    const novas = await lerAteABase(ler, t, 50);
    expect(novas.map((x) => x.id)).toEqual(lista.slice(0, 100).map((x) => x.id));
    expect(pedidos).toEqual([null, lista[49]!.id, lista[99]!.id]);
    // a que não passa da fronteira também para a leitura
    pedidos.length = 0;
    const naFronteira = {
      base: new Set<string>(),
      fronteira: { iniciadaEm: lista[10]!.iniciadaEm, id: lista[10]!.id },
    };
    expect((await lerAteABase(ler, naFronteira, 50)).length).toBe(10);
    expect(pedidos).toEqual([null]);
    // a página que não enche é a última
    pedidos.length = 0;
    expect((await lerAteABase(ler, { base: new Set<string>(), fronteira: null }, 50)).length).toBe(
      120,
    );
    expect(pedidos).toHaveLength(3);
  });

  it("a leitura da vigia tem um teto de páginas, e a que falha lança", async () => {
    let pedidos = 0;
    const sempre = async () => {
      pedidos += 1;
      return Array.from({ length: 50 }, (_, i) =>
        l({ id: `p${pedidos}-${i}`, iniciadaEm: em(-pedidos * 100_000 - i) }),
      );
    };
    const novas = await lerAteABase(sempre, { base: new Set<string>(), fronteira: null }, 50);
    expect(pedidos).toBe(PAGINAS_POR_LEITURA);
    expect(novas).toHaveLength(PAGINAS_POR_LEITURA * 50);
    await expect(
      lerAteABase(
        () => Promise.reject(new Error("rede")),
        { base: new Set<string>(), fronteira: null },
        50,
      ),
    ).rejects.toThrow("rede");
  });

  it("a escolha da primeira vai até o microssegundo e, no empate, pelo id", () => {
    const a = l({ id: "b", iniciadaEm: "2026-12-07T18:00:00.000002+00:00" });
    const b = l({ id: "a", iniciadaEm: "2026-12-07T15:00:00.000001-03:00" });
    const c = l({ id: "c", iniciadaEm: "2026-12-07T18:00:00.000001Z" });
    expect(ligacaoQueChegou([a, b], tentativa([a, b]))?.id).toBe("a");
    expect(ligacaoQueChegou([c, b], tentativa([c, b]))?.id).toBe("a");
  });

  it("o aviso que pode trazer a ligação de teste: inserida ou mudada, da linha, de entrada pelo telefone (sem o dado, pode); o apagado e o de outra tabela, não", () => {
    const aviso = (
      eventType: "INSERT" | "UPDATE" | "DELETE",
      nova?: Record<string, unknown>,
      table = "ligacoes",
    ) => ({
      table,
      eventType,
      new: nova,
    });
    expect(avisoDaLinha(aviso("INSERT", { id: "x" }), ID_LINHA)).toBe(true);
    expect(
      avisoDaLinha(
        aviso("UPDATE", { id: "x", linha_id: ID_LINHA, canal: "telefone", direcao: "entrada" }),
        ID_LINHA,
      ),
    ).toBe(true);
    expect(avisoDaLinha(aviso("INSERT", { id: "x", linha_id: "outra" }), ID_LINHA)).toBe(false);
    expect(avisoDaLinha(aviso("INSERT", { id: "x", linha_id: null }), ID_LINHA)).toBe(false);
    expect(avisoDaLinha(aviso("INSERT", { id: "x", canal: "whatsapp" }), ID_LINHA)).toBe(false);
    expect(avisoDaLinha(aviso("INSERT", { id: "x", direcao: "saida" }), ID_LINHA)).toBe(false);
    expect(avisoDaLinha(aviso("DELETE"), ID_LINHA)).toBe(false);
    expect(avisoDaLinha(aviso("INSERT", { id: "x" }, "mensagens"), ID_LINHA)).toBe(false);
  });

  it("o tempo entre dois instantes do aparelho: o mais longo dos dois relógios dele", () => {
    const de = { perf: 500, data: 9_000_000 };
    expect(tempoEntre(de, { perf: 1_500, data: 9_001_000 })).toBe(1_000);
    // o aparelho dormiu uma hora: o performance.now() parou, o Date.now() andou
    expect(tempoEntre(de, { perf: 1_500, data: 9_000_000 + 3_600_000 })).toBe(3_600_000);
    // alguém atrasou o relógio: o Date.now() voltou, e vale o performance.now()
    expect(tempoEntre(de, { perf: 60_500, data: 8_000_000 })).toBe(60_000);
  });

  it("o prazo é absoluto, do toque: vence na hora marcada", () => {
    expect(PRAZO_CONFERENCIA_MS).toBe(10 * 60_000);
    const ate = desde + PRAZO_CONFERENCIA_MS;
    expect(conferenciaVencida({ ate }, ate - 1)).toBe(false);
    expect(conferenciaVencida({ ate }, ate)).toBe(true);
  });

  it("o final do número: os 4 últimos dígitos; o oculto fica sem", () => {
    expect(finalDoNumero("5511988887777")).toBe("7777");
    expect(finalDoNumero("+4930123456")).toBe("3456");
    expect(finalDoNumero(null)).toBeNull();
    expect(finalDoNumero("12")).toBeNull();
  });
});
