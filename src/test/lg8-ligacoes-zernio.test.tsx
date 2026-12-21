import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EstadoLigacoes, PendenciaLigacoes } from "@/features/mensageria/ligacoes/tipos";
import { textoDoPainel } from "@/features/plataforma/chat/ligar";
import {
  ServidorConfiguracaoContexto,
  estadoLigacoesDe,
  estadoLigacoesExemplo,
  type ServidorConfiguracao,
} from "@/features/plataforma/dados/configuracao";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import { criarClienteFalso, type Consulta } from "@/features/plataforma/dados/testes/clienteFalso";
import { criarEstadoInicial, type ChaveIA, type EstadoBase } from "@/features/plataforma/exemplo";
import { TelaLigacoes } from "@/features/plataforma/ligacoes";
import {
  ACAO_CONFIRMAR_ZERNIO,
  PASSOS_ATIVACAO,
  TEXTO_CONEXAO_MUDOU,
  TEXTO_LIGACOES_MUDARAM,
  TEXTO_SEM_ALVO,
  TEXTO_CONFIRMAR_ZERNIO,
  TEXTO_META_MANUAL,
  TEXTO_ZERNIO_MANUAL,
  TITULO_CONFIRMAR_ZERNIO,
  avisoPendencias,
  nomePendencia,
  textoProvedorManual,
} from "@/features/plataforma/ligacoes/Ativacao";
import {
  NOME_GRUPO,
  PASSOS_ATIVACAO_ZERNIO,
  TEXTOS_ITEM,
  TEXTO_SEM_CONFERIR_ZERNIO,
  apoioDaFase,
  nomeGrupo,
  passosAtivacao,
  provedorDoEstado,
  resumoDaFase,
  textoFalta,
  textoItem,
} from "@/features/plataforma/ligacoes/verificacao";
import { ProvedorPapel } from "@/features/plataforma/papel";

// As ligações pela Zernio na tela (spec, Z5, Z7, Z9 e Z11): o Ativar pede a
// confirmação do admin antes de mandar o id da conexão ao servidor; os passos, a verificação e as
// pendências dizem Zernio; todo desativar termina com a conferência nos dois painéis e o "Já
// desliguei"; e a demonstração faz o mesmo caminho. O cartão de sempre (a Meta) está no
// lg1-cartao-ligacoes.test.tsx; o servidor, no ligacoes.server.test.ts.

// os cartões de sempre no topo, sem o assistente (topo-sem-assistente.tsx diz por quê)
vi.mock(
  "@/features/plataforma/ligacoes/assistente/Assistente",
  () => import("./topo-sem-assistente"),
);

vi.mock("@/components/nina/VooNina", async (original) => {
  const real = await original<typeof import("@/components/nina/VooNina")>();
  return { ...real, movimentoReduzido: () => true, rolarAteEMedir: () => Promise.resolve(null) };
});

const AGORA = new Date("2026-12-11T15:00:00-03:00");
const NUMERO = "+55 11 90000-0000";

async function andar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Espera as leituras e abre a aba Ajustes (o cartão fica no topo ou nos Ajustes). */
async function carregar() {
  for (let i = 0; i < 6; i++) await andar(5);
  const ajustes = screen.queryByRole("tab", { name: "Ajustes" });
  if (ajustes && ajustes.getAttribute("aria-selected") !== "true") {
    fireEvent.click(ajustes);
    await andar(5);
  }
}

const cartao = () => document.getElementById("lg-cartao")!;
const botao = (nome: string | RegExp, dentro: HTMLElement = document.body) =>
  within(dentro).getByRole("button", { name: nome });
const titulo = () => within(cartao()).getByRole("heading", { level: 2 });
const gaveta = () => document.querySelector<HTMLElement>("[data-lg-gaveta='verificacao']");
const dialogoZernio = () => screen.queryByRole("alertdialog", { name: TITULO_CONFIRMAR_ZERNIO });
const ATIVAR = "Ativar ligações";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AGORA);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/* ---------- os textos ---------- */

describe("os textos da Zernio", () => {
  it("o provedor do estado: só a Zernio muda os textos; sem provedor é a Meta", () => {
    expect(provedorDoEstado({ provedor: "zernio" })).toBe("zernio");
    expect(provedorDoEstado({})).toBe("meta");
    expect(provedorDoEstado(null)).toBe("meta");
  });

  it("a verificação: a conexão, o acesso e as chamadas livres dizem Zernio; o resto é da Meta", () => {
    expect(textoItem("conexao_meta", "zernio").rotulo).toBe(
      "WhatsApp oficial pela Zernio conectado",
    );
    expect(textoItem("meta_token", "zernio").rotulo).toBe("Acesso da Nina à Zernio");
    expect(textoItem("meta_sip_livre", "zernio").falta).toMatch(/painel da Zernio/);
    // o limite e a saúde do número são regras da Meta, lidas pela Zernio
    expect(textoItem("meta_limite", "zernio")).toBe(TEXTOS_ITEM.meta_limite);
    expect(textoItem("meta_numero", "zernio")).toBe(TEXTOS_ITEM.meta_numero);
    // na Meta, nada muda
    expect(textoItem("meta_token")).toBe(TEXTOS_ITEM.meta_token);
    expect(nomeGrupo("meta", "zernio")).toBe("Na Zernio e na Meta");
    expect(nomeGrupo("meta")).toBe(NOME_GRUPO.meta);
    expect(nomeGrupo("nina", "zernio")).toBe(NOME_GRUPO.nina);
  });

  it("o acesso que falta: o erro da Zernio diz o que fazer; sem erro conhecido, o texto do item", () => {
    const falta = (erro?: string) =>
      textoFalta({ id: "meta_token", ...(erro ? { erro: erro as never } : {}) }, "zernio");
    expect(falta("zernio_chave_sem_grupo")).toMatch(/chave geral, de leitura e escrita/);
    expect(falta("zernio_plano")).toMatch(/Billing/);
    expect(falta("zernio_reconectar")).toMatch(/Reconecte o WhatsApp no painel da Zernio/);
    expect(falta("zernio_chave_invalida")).toBe(textoItem("meta_token", "zernio").falta);
    expect(falta()).toBe(textoItem("meta_token", "zernio").falta);
    // na Meta, o código da Zernio não muda nada
    expect(textoFalta({ id: "meta_token", erro: "zernio_plano" as never })).toBe(
      TEXTOS_ITEM.meta_token.falta,
    );
  });

  it("sem conferir: quem não respondeu foi a Zernio, no resumo e no apoio", () => {
    const meta = {
      requisitos: { conexaoMeta: true, chaveVoz: true, vozEscolhida: true },
      elegibilidade: null,
    };
    const zernio = { ...meta, provedor: "zernio" as const };
    expect(resumoDaFase("sem_conferir", zernio, [])).toBe(TEXTO_SEM_CONFERIR_ZERNIO);
    expect(apoioDaFase("sem_conferir", [], "zernio")).toMatch(/^A Zernio ou a ElevenLabs/);
    expect(resumoDaFase("sem_conferir", meta, [])).not.toBe(TEXTO_SEM_CONFERIR_ZERNIO);
  });

  it("os passos da ativação e as pendências", () => {
    expect(passosAtivacao("zernio")).toBe(PASSOS_ATIVACAO_ZERNIO);
    expect(passosAtivacao("meta")).toBe(PASSOS_ATIVACAO);
    expect(PASSOS_ATIVACAO_ZERNIO.at(-1)).toBe("Ligando as chamadas na Zernio");
    expect(nomePendencia("meta", "zernio")).toBe("As chamadas ligadas na Zernio");
    expect(nomePendencia("meta_manual", "zernio")).toBe("As chamadas ligadas na Zernio");
    expect(nomePendencia("agente", "zernio")).toBe(nomePendencia("agente"));
    expect(textoProvedorManual("zernio")).toBe(TEXTO_ZERNIO_MANUAL);
    expect(textoProvedorManual("meta")).toBe(TEXTO_META_MANUAL);
    const aviso = (p: PendenciaLigacoes[]) => avisoPendencias(p, "zernio");
    expect(aviso(["meta_manual"])).toBe(
      "Falta conferir as ligações nos painéis da Zernio e da Meta. Depois, clique em Já desliguei.",
    );
    expect(aviso(["meta_manual", "eleven_manual"])).toMatch(/Já fiz os dois\.$/);
    // sem a pendência manual, o aviso é o de sempre
    expect(aviso(["agente"])).toBe(avisoPendencias(["agente"]));
  });

  it("os textos novos não têm travessão", () => {
    const todos = [
      TEXTO_ZERNIO_MANUAL,
      TEXTO_CONFIRMAR_ZERNIO,
      TITULO_CONFIRMAR_ZERNIO,
      TEXTO_SEM_CONFERIR_ZERNIO,
      ...PASSOS_ATIVACAO_ZERNIO,
      ...(["conexao_meta", "meta_token", "meta_sip_livre"] as const).flatMap((id) =>
        Object.values(textoItem(id, "zernio")),
      ),
    ];
    for (const t of todos) expect(t).not.toContain("—");
  });

  it("o Ligar no chat, pela Zernio: a Nina só recebe, sem botão", () => {
    const t = textoDoPainel(
      { motivo: "so_recebe", podeLigar: false, podePedir: false } as never,
      "Ana",
      AGORA,
    );
    expect(t.titulo).toBe("A Nina ainda não liga pela Zernio");
    expect(t.texto).toBe(
      "Pela Zernio, a Nina atende as ligações do WhatsApp, mas ainda não liga para o lead.",
    );
    expect(t.tom).toBe("atencao");
    expect(t.texto).not.toContain("—");
  });
});

/* ---------- modo exemplo ---------- */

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

/** O exemplo com tudo pronto para ligar, com o WhatsApp pela Zernio (ou pela Meta). */
function exemploZernio(gateway: "zernio" | "meta" = "zernio"): EstadoBase {
  const base = criarEstadoInicial(AGORA);
  return {
    ...base,
    conexao: { ...base.conexao!, gateway, oficial: true, nome: NUMERO },
    chaves: [...base.chaves.filter((k) => k.finalidade !== "voz"), CHAVE_VOZ],
    configuracao: { ...base.configuracao, voz_id: "v1", voz_nome: "Voz de teste" },
  };
}

function montarExemplo(estado: EstadoBase) {
  return render(
    <ProvedorPapel inicial="admin">
      <ProvedorDados exemplo={estado} progredirEnvios={false} relogio={() => new Date(AGORA)}>
        <TelaLigacoes />
      </ProvedorDados>
    </ProvedorPapel>,
  );
}

describe("a Zernio no modo exemplo", () => {
  it("o estado da demo diz o provedor e a conexão; na Meta, nada disso", () => {
    const z = exemploZernio();
    const e = estadoLigacoesExemplo(z);
    expect(e.requisitos.conexaoMeta).toBe(true);
    expect(e.provedor).toBe("zernio");
    expect(e.conexaoId).toBe(z.conexao!.id);
    const m = estadoLigacoesExemplo(exemploZernio("meta"));
    expect(m.provedor).toBeUndefined();
    expect(m.conexaoId).toBeUndefined();
  });

  it("Ativar pede a confirmação; Cancelar não ativa; 'Conferi, ativar' ativa", async () => {
    montarExemplo(exemploZernio());
    await carregar();
    fireEvent.click(botao(ATIVAR, cartao()));
    await andar(5);
    let dlg = dialogoZernio()!;
    expect(dlg).toHaveTextContent(TEXTO_CONFIRMAR_ZERNIO);
    expect(dlg).toHaveTextContent(`Número: ${NUMERO}.`);
    // nada começou: a gaveta só abre depois da confirmação
    expect(gaveta()).toBeNull();
    fireEvent.click(botao("Cancelar", dlg));
    await carregar();
    expect(dialogoZernio()).toBeNull();
    expect(cartao().getAttribute("data-situacao")).toBe("pronta");

    fireEvent.click(botao(ATIVAR, cartao()));
    await andar(5);
    dlg = dialogoZernio()!;
    fireEvent.click(botao(ACAO_CONFIRMAR_ZERNIO, dlg));
    await carregar();
    expect(dialogoZernio()).toBeNull();
    expect(cartao().getAttribute("data-situacao")).toBe("ativa");
    expect(titulo()).toHaveTextContent(`Ativas no número ${NUMERO}`);
  });

  it("Desativar avisa da conferência; depois, a pendência dos dois painéis e o 'Já desliguei'", async () => {
    montarExemplo(exemploZernio());
    await carregar();
    fireEvent.click(botao(ATIVAR, cartao()));
    await andar(5);
    fireEvent.click(botao(ACAO_CONFIRMAR_ZERNIO, dialogoZernio()!));
    await carregar();

    fireEvent.click(botao("Desativar ligações", cartao()));
    const dlg = screen.getByRole("alertdialog", { name: "Desativar as ligações?" });
    expect(dlg).toHaveTextContent(
      "A Nina deixa de atender ligações neste número. Dá para ativar de novo quando quiser. Depois, você confere no painel da Zernio e no Gerenciador do WhatsApp.",
    );
    fireEvent.click(botao("Desativar", dlg));
    await carregar();
    expect(cartao().getAttribute("data-situacao")).toBe("com_pendencias");
    expect(cartao()).toHaveTextContent(TEXTO_ZERNIO_MANUAL);
    expect(cartao()).not.toHaveTextContent(TEXTO_META_MANUAL);
    const lista = within(cartao()).getByRole("list", { name: "O que ficou para trás" });
    expect(within(lista).getByRole("listitem")).toHaveTextContent("As chamadas ligadas na Zernio");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Falta conferir as ligações nos painéis da Zernio e da Meta. Depois, clique em Já desliguei.",
    );
    // a pendência fica na releitura (outra aba, a volta para a tela)
    fireEvent.click(botao("Já desliguei", cartao()));
    await carregar();
    expect(cartao().getAttribute("data-situacao")).toBe("pronta");
    expect(botao(ATIVAR, cartao())).toBeEnabled();
  });

  it("na Meta, o Ativar não pede a confirmação da Zernio", async () => {
    montarExemplo(exemploZernio("meta"));
    await carregar();
    fireEvent.click(botao(ATIVAR, cartao()));
    await carregar();
    expect(dialogoZernio()).toBeNull();
    expect(cartao().getAttribute("data-situacao")).toBe("ativa");
  });
});

/* ---------- no banco ---------- */

const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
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
const CONEXAO = {
  id: "cx-1",
  nome: NUMERO,
  gateway: "zernio",
  status: "conectada",
  ativa: true,
  oficial: true,
  id_externo: "123",
  ultimo_erro: null,
  criado_em: "2026-10-20T12:00:00.000Z",
  atualizado_em: "2026-10-20T12:00:00.000Z",
};
const CHAVE_RESPOSTA = {
  id: "k-1",
  finalidade: "resposta",
  provedor: "anthropic",
  modelo: "claude-haiku-5-5",
  status: "ativa",
  ultimos4: "TSTE",
  ultimo_erro: null,
  validada_em: AGORA.toISOString(),
  atualizada_em: AGORA.toISOString(),
  atualizada_por: null,
} as ChaveIA;
const CONFIG = {
  id: 1,
  espera_lote_s: 8,
  espera_lote_max_s: 60,
  onboarding_concluido_em: "2026-10-21T12:00:00.000Z",
  atualizado_em: AGORA.toISOString(),
  worker_visto_em: AGORA.toISOString(),
  voz_id: "v1",
  voz_nome: "Voz de teste",
};
const REQ_OK = { conexaoMeta: true, chaveVoz: true, vozEscolhida: true };
/** A conexão que o banco falso devolve (um teste troca o WhatsApp no meio). */
let conexaoNoBanco: typeof CONEXAO = CONEXAO;
beforeEach(() => {
  conexaoNoBanco = CONEXAO;
});

function est(
  situacao: EstadoLigacoes["situacao"],
  extra: Partial<EstadoLigacoes> = {},
): EstadoLigacoes {
  return {
    situacao,
    requisitos: REQ_OK,
    elegibilidade: null,
    numero: null,
    ativadaEm: null,
    pendencias: [],
    provedor: "zernio",
    conexaoId: "cx-1",
    // as ligações gravadas vêm com o alvo do desativar, como o servidor manda (Sol, rodada 9)
    ...(situacao === "pronta" || situacao === "indisponivel"
      ? {}
      : { alvo: { conexaoId: "cx-1", versao: "2026-12-11T17:55:00.000Z" } }),
    ...extra,
  };
}
const ATIVA = est("ativa", { numero: NUMERO, ativadaEm: "2026-12-01T13:00:00.000Z" });

function servidorFalso(sobre: Partial<Record<keyof ServidorConfiguracao, unknown>> = {}) {
  const ok = (extra: Record<string, unknown> = {}) => vi.fn(async () => ({ ok: true, ...extra }));
  const s = {
    conferirConexao: ok({
      conexao_id: "cx-1",
      gateway: "zernio",
      nome: NUMERO,
      status: "conectada",
    }),
    revalidarChaveIA: ok({ status: "ativa" }),
    listarVozes: ok({ vozes: [], atual: null }),
    estadoLigacoes: ok({ estado: est("pronta") }),
    ativarLigacoes: ok({ estado: ATIVA }),
    desativarLigacoes: ok({ estado: est("pronta") }),
    ...sobre,
  };
  return s as unknown as ServidorConfiguracao &
    Record<keyof ServidorConfiguracao, ReturnType<typeof vi.fn>>;
}

function montarBanco(servidor = servidorFalso()) {
  const f = criarClienteFalso({
    uid: UID,
    consulta: (c: Consulta) => {
      switch (c.tabela) {
        case "membros":
          return { data: EU, error: null };
        case "conexoes":
          return { data: conexaoNoBanco, error: null };
        case "conexao_eventos":
        case "auditoria":
          return { data: null, error: null };
        case "ia_chaves":
          return { data: [CHAVE_RESPOSTA, { ...CHAVE_VOZ, id: "k-3" }], error: null };
        case "configuracao":
          return { data: CONFIG, error: null };
        default:
          return undefined;
      }
    },
    rpc: (nome) =>
      nome === "motor_pendencias_com_retornos"
        ? { data: [{ proximo_em: null, vencido_desde: null, atrasado_desde: null }], error: null }
        : undefined,
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ProvedorPapel papel="admin">
        <Suspense fallback={<p>suspenso</p>}>
          <ProvedorDados fonte="banco" cliente={f.cliente}>
            <ServidorConfiguracaoContexto.Provider value={servidor}>
              <TelaLigacoes />
            </ServidorConfiguracaoContexto.Provider>
          </ProvedorDados>
        </Suspense>
      </ProvedorPapel>
    </QueryClientProvider>,
  );
  return { servidor, qc };
}

describe("a Zernio no banco", () => {
  it("o estado que vem do servidor guarda o provedor e a conexão; fora do formato, nada", () => {
    const base = { situacao: "pronta", requisitos: REQ_OK, pendencias: [] };
    const conexaoId = "0b6f1c1e-6a1d-4f7e-9a51-2f1f3c7d9e10";
    expect(estadoLigacoesDe({ ...base, provedor: "zernio", conexaoId })).toMatchObject({
      provedor: "zernio",
      conexaoId,
    });
    const meta = estadoLigacoesDe({ ...base, provedor: "meta", conexaoId: 7 })!;
    expect(meta.provedor).toBeUndefined();
    expect(meta.conexaoId).toBeUndefined();
    const torto = estadoLigacoesDe({ ...base, provedor: "zernio", conexaoId: "a b/../c" })!;
    expect(torto.conexaoId).toBeUndefined();
    expect(estadoLigacoesDe({ ...base, conexaoId: "x".repeat(65) })!.conexaoId).toBeUndefined();
    // o alvo do desativar (Sol, rodada 9): a conexão e a versão, só na forma do servidor
    const alvo = { conexaoId, versao: "2026-12-11T18:00:00.000Z" };
    expect(estadoLigacoesDe({ ...base, alvo })!.alvo).toEqual(alvo);
    // o estado antigo, sem atualizadaEm: a versão vazia fica (Sol, rodada 11)
    const antigo = { conexaoId, versao: "" };
    expect(estadoLigacoesDe({ ...base, alvo: antigo })!.alvo).toEqual(antigo);
    for (const torta of [
      { ...alvo, conexaoId: "a b" },
      { ...alvo, versao: 7 },
      { ...alvo, versao: "<script>" },
      { conexaoId },
      "x",
    ])
      expect(estadoLigacoesDe({ ...base, alvo: torta })!.alvo).toBeUndefined();
  });

  it("a confirmação manda o id da conexão; os passos são os da Zernio", async () => {
    let soltar: (v: unknown) => void = () => {};
    const servidor = servidorFalso({
      ativarLigacoes: vi.fn(() => new Promise((r) => (soltar = r))),
    });
    montarBanco(servidor);
    await carregar();
    fireEvent.click(botao(ATIVAR, cartao()));
    await andar(5);
    // sem a confirmação, o servidor não é chamado
    expect(servidor.ativarLigacoes).not.toHaveBeenCalled();
    const dlg = dialogoZernio()!;
    expect(dlg).toHaveTextContent(`Número: ${NUMERO}.`);
    fireEvent.click(botao(ACAO_CONFIRMAR_ZERNIO, dlg));
    await andar(5);
    expect(servidor.ativarLigacoes).toHaveBeenCalledTimes(1);
    expect(servidor.ativarLigacoes).toHaveBeenCalledWith({ numeroLivre: "cx-1" });
    const passos = within(gaveta()!).getByRole("list", { name: "Passos da ativação" });
    expect(
      within(passos)
        .getAllByRole("listitem")
        .map((i) => i.textContent?.replace(" (feito)", "")),
    ).toEqual([...PASSOS_ATIVACAO_ZERNIO]);
    await act(async () => soltar({ ok: true, estado: ATIVA }));
    await carregar();
    expect(titulo()).toHaveTextContent(`Ativas no número ${NUMERO}`);
  });

  it("o estado e a Configuração discordam no Ativar: o diálogo não abre, a tela relê e avisa (Sol, rodada 9)", async () => {
    let conexaoId = "cx-9";
    const servidor = servidorFalso({
      estadoLigacoes: vi.fn(async () => ({ ok: true, estado: est("pronta", { conexaoId }) })),
    });
    montarBanco(servidor);
    await carregar();
    expect(servidor.estadoLigacoes).toHaveBeenCalledTimes(1);
    // a releitura acha a conexão que a Configuração mostra
    conexaoId = "cx-1";
    fireEvent.click(botao(ATIVAR, cartao()));
    await carregar();
    expect(dialogoZernio()).toBeNull();
    expect(within(cartao()).getByRole("alert")).toHaveTextContent(TEXTO_CONEXAO_MUDOU);
    expect(servidor.estadoLigacoes).toHaveBeenCalledTimes(2);
    expect(servidor.ativarLigacoes).not.toHaveBeenCalled();
    // agora as duas dizem cx-1: o diálogo mostra o número dela, e a confirmação leva o id dela
    fireEvent.click(botao(ATIVAR, cartao()));
    await andar(5);
    expect(dialogoZernio()).toHaveTextContent(`Número: ${NUMERO}.`);
    fireEvent.click(botao(ACAO_CONFIRMAR_ZERNIO, dialogoZernio()!));
    await andar(5);
    expect(servidor.ativarLigacoes).toHaveBeenCalledWith({ numeroLivre: "cx-1" });
  });

  it("sem o telefone, a Zernio dá o nome da conta: o diálogo diz 'Conta', não 'Número' (Sol, rodada 9)", async () => {
    conexaoNoBanco = { ...CONEXAO, nome: "Loja Centro" };
    montarBanco();
    await carregar();
    fireEvent.click(botao(ATIVAR, cartao()));
    await andar(5);
    expect(dialogoZernio()).toHaveTextContent("Conta: Loja Centro.");
    expect(dialogoZernio()).not.toHaveTextContent("Número:");
  });

  it("conexao_mudou (a confirmação era de outra conexão): o aviso, a gaveta fechada e o estado relido (Sol, rodada 9)", async () => {
    const mensagem = "O WhatsApp conectado mudou. Confira o número de novo e ative.";
    const servidor = servidorFalso({
      ativarLigacoes: vi.fn(async () => ({ ok: false, erro: "conexao_mudou", mensagem })),
    });
    montarBanco(servidor);
    await carregar();
    fireEvent.click(botao(ATIVAR, cartao()));
    await andar(5);
    fireEvent.click(botao(ACAO_CONFIRMAR_ZERNIO, dialogoZernio()!));
    await carregar();
    expect(within(cartao()).getByRole("alert")).toHaveTextContent(mensagem);
    expect(gaveta()).toBeNull();
    expect(servidor.estadoLigacoes).toHaveBeenCalledTimes(2);
  });

  it("outra aba troca o WhatsApp com o diálogo aberto: ele fecha, avisa, e nada vai ao servidor (Sol, rodada 8)", async () => {
    let conexaoId = "cx-1";
    const servidor = servidorFalso({
      estadoLigacoes: vi.fn(async () => ({ ok: true, estado: est("pronta", { conexaoId }) })),
    });
    const { qc } = montarBanco(servidor);
    await carregar();
    fireEvent.click(botao(ATIVAR, cartao()));
    await andar(5);
    expect(dialogoZernio()).toHaveTextContent(`Número: ${NUMERO}.`);
    // a outra aba salvou outro número pela Zernio: a Configuração e o estado relidos dizem cx-2
    conexaoId = "cx-2";
    conexaoNoBanco = { ...CONEXAO, id: "cx-2", nome: "+55 11 98888-0000" };
    await act(async () => {
      await qc.invalidateQueries();
    });
    await carregar();
    expect(dialogoZernio()).toBeNull();
    expect(within(cartao()).getByRole("alert")).toHaveTextContent(TEXTO_CONEXAO_MUDOU);
    expect(servidor.ativarLigacoes).not.toHaveBeenCalled();
    // o Ativar abre a confirmação do número novo, e ela leva o id dele
    fireEvent.click(botao(ATIVAR, cartao()));
    await andar(5);
    expect(dialogoZernio()).toHaveTextContent("Número: +55 11 98888-0000.");
    fireEvent.click(botao(ACAO_CONFIRMAR_ZERNIO, dialogoZernio()!));
    await andar(5);
    expect(servidor.ativarLigacoes).toHaveBeenCalledWith({ numeroLivre: "cx-2" });
  });

  it("zernio_confirmar (a conexão mudou em outra aba): o aviso, a gaveta fechada e o estado relido", async () => {
    const mensagem =
      "Antes de ativar, confirme que as ligações deste número não estão ligadas em outro sistema.";
    const servidor = servidorFalso({
      ativarLigacoes: vi.fn(async () => ({ ok: false, erro: "zernio_confirmar", mensagem })),
    });
    montarBanco(servidor);
    await carregar();
    fireEvent.click(botao(ATIVAR, cartao()));
    await andar(5);
    fireEvent.click(botao(ACAO_CONFIRMAR_ZERNIO, dialogoZernio()!));
    await carregar();
    expect(within(cartao()).getByRole("alert")).toHaveTextContent(mensagem);
    expect(gaveta()).toBeNull();
    expect(servidor.estadoLigacoes).toHaveBeenCalledTimes(2);
    // o Ativar pede a confirmação de novo
    fireEvent.click(botao(ATIVAR, cartao()));
    await andar(5);
    expect(dialogoZernio()).not.toBeNull();
  });

  it("a pendência da Zernio: os dois painéis, a lista e o 'Já desliguei', que chama o desativar", async () => {
    const alvo = { conexaoId: "cx-1", versao: "2026-12-11T18:00:00.000Z" };
    const servidor = servidorFalso({
      estadoLigacoes: vi.fn(async () => ({
        ok: true,
        estado: est("com_pendencias", { pendencias: ["meta_manual"], alvo }),
      })),
    });
    montarBanco(servidor);
    await carregar();
    expect(cartao()).toHaveTextContent(TEXTO_ZERNIO_MANUAL);
    const lista = within(cartao()).getByRole("list", { name: "O que ficou para trás" });
    expect(within(lista).getByRole("listitem")).toHaveTextContent("As chamadas ligadas na Zernio");
    fireEvent.click(botao("Já desliguei", cartao()));
    await carregar();
    expect(servidor.desativarLigacoes).toHaveBeenCalledTimes(1);
    // preso à pendência que a tela mostrou (Sol, rodada 9)
    expect(servidor.desativarLigacoes).toHaveBeenCalledWith({ alvo });
    expect(cartao().getAttribute("data-situacao")).toBe("pronta");
  });

  it("ligacoes_mudaram (outra aba concluiu, trocou ou ativou de novo): o aviso e o estado relido, nada desmontado (Sol, rodada 9)", async () => {
    const mensagem =
      "As ligações mudaram em outra tela. Confira o cartão de novo antes de desativar.";
    let estado = est("com_pendencias", {
      pendencias: ["meta_manual"],
      alvo: { conexaoId: "cx-1", versao: "2026-12-11T18:00:00.000Z" },
    });
    const servidor = servidorFalso({
      estadoLigacoes: vi.fn(async () => ({ ok: true, estado })),
      desativarLigacoes: vi.fn(async () => ({ ok: false, erro: "ligacoes_mudaram", mensagem })),
    });
    montarBanco(servidor);
    await carregar();
    // a outra aba ativou de novo: a releitura mostra "Ativas"
    estado = { ...ATIVA, alvo: { conexaoId: "cx-1", versao: "2026-12-11T18:05:00.000Z" } };
    fireEvent.click(botao("Já desliguei", cartao()));
    await carregar();
    expect(within(cartao()).getByRole("alert")).toHaveTextContent(mensagem);
    expect(servidor.estadoLigacoes).toHaveBeenCalledTimes(2);
    expect(cartao().getAttribute("data-situacao")).toBe("ativa");
  });

  it("o diálogo do desativar fica preso às ligações de quando abriu: se mudam, ele fecha e nada vai ao servidor (Sol, rodada 10)", async () => {
    let estado = ATIVA;
    const servidor = servidorFalso({
      estadoLigacoes: vi.fn(async () => ({ ok: true, estado })),
    });
    const { qc } = montarBanco(servidor);
    await carregar();
    fireEvent.click(botao("Desativar ligações", cartao()));
    expect(screen.getByRole("alertdialog", { name: "Desativar as ligações?" })).toBeTruthy();
    // outra sessão desligou A e ativou B: a releitura mostra as ligações de B
    conexaoNoBanco = { ...CONEXAO, id: "cx-2", nome: "+55 11 98888-0000" };
    estado = {
      ...ATIVA,
      conexaoId: "cx-2",
      alvo: { conexaoId: "cx-2", versao: "2026-12-11T18:10:00.000Z" },
    };
    await act(async () => {
      await qc.invalidateQueries();
    });
    await carregar();
    expect(screen.queryByRole("alertdialog", { name: "Desativar as ligações?" })).toBeNull();
    expect(within(cartao()).getByRole("alert")).toHaveTextContent(TEXTO_LIGACOES_MUDARAM);
    expect(servidor.desativarLigacoes).not.toHaveBeenCalled();
    // o Desativar de novo abre para B, e o pedido vai preso a B
    fireEvent.click(botao("Desativar ligações", cartao()));
    fireEvent.click(
      botao("Desativar", screen.getByRole("alertdialog", { name: "Desativar as ligações?" })),
    );
    await carregar();
    expect(servidor.desativarLigacoes).toHaveBeenCalledWith({ alvo: estado.alvo });
  });

  it("o estado antigo, sem atualizadaEm (a versão vazia): o 'Já desliguei' vai ao servidor com ela (Sol, rodada 11)", async () => {
    const alvo = { conexaoId: "cx-1", versao: "" };
    const servidor = servidorFalso({
      estadoLigacoes: vi.fn(async () => ({
        ok: true,
        estado: est("com_pendencias", { pendencias: ["meta_manual"], alvo }),
      })),
    });
    montarBanco(servidor);
    await carregar();
    fireEvent.click(botao("Já desliguei", cartao()));
    await carregar();
    expect(servidor.desativarLigacoes).toHaveBeenCalledWith({ alvo });
    expect(cartao().getAttribute("data-situacao")).toBe("pronta");
  });

  it("sem o alvo no estado, o 'Já desliguei' não vai ao servidor: a tela relê (Sol, rodada 10)", async () => {
    const { alvo: _semAlvo, ...pendente } = est("com_pendencias", { pendencias: ["meta_manual"] });
    const servidor = servidorFalso({
      estadoLigacoes: vi.fn(async () => ({ ok: true, estado: pendente })),
    });
    montarBanco(servidor);
    await carregar();
    fireEvent.click(botao("Já desliguei", cartao()));
    await carregar();
    expect(servidor.desativarLigacoes).not.toHaveBeenCalled();
    expect(within(cartao()).getByRole("alert")).toHaveTextContent(TEXTO_SEM_ALVO);
    expect(servidor.estadoLigacoes).toHaveBeenCalledTimes(2);
  });

  it("o 'Já desliguei' cedo demais: a pendência continua e o aviso diz para esperar", async () => {
    const mensagem =
      "A Zernio ainda pode estar desligando. Espere alguns minutos e clique de novo.";
    const servidor = servidorFalso({
      estadoLigacoes: vi.fn(async () => ({
        ok: true,
        estado: est("com_pendencias", { pendencias: ["meta_manual"] }),
      })),
      desativarLigacoes: vi.fn(async () => ({ ok: false, erro: "zernio_aguarde", mensagem })),
    });
    montarBanco(servidor);
    await carregar();
    fireEvent.click(botao("Já desliguei", cartao()));
    await carregar();
    expect(servidor.desativarLigacoes).toHaveBeenCalledTimes(1);
    expect(within(cartao()).getByRole("alert")).toHaveTextContent(mensagem);
    expect(cartao().getAttribute("data-situacao")).toBe("com_pendencias");
  });
});
