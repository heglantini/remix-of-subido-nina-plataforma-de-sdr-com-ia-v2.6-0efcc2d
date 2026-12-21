import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, within } from "@testing-library/react";
import { Suspense, type ReactNode } from "react";
import { vi } from "vitest";

import {
  DONO_ITEM_ELEGIBILIDADE,
  ITENS_ELEGIBILIDADE,
  type EstadoItemElegibilidade,
  type EstadoLigacoes,
  type IdItemElegibilidade,
} from "@/features/mensageria/ligacoes/tipos";
import type { EstadoLinha } from "@/features/mensageria/telefone/tipos";
import { LinhaLigacoes } from "@/features/plataforma/configuracao/LinhaLigacoes";
import { CHAVES } from "@/features/plataforma/dados/chaves";
import {
  ServidorConfiguracaoContexto,
  type ServidorConfiguracao,
} from "@/features/plataforma/dados/configuracao";
import {
  COLUNAS_LINHA_DE_BASE,
  ServidorLigacoesContexto,
  type ServidorLigacoes,
} from "@/features/plataforma/dados/ligacoes";
import { ProvedorDados } from "@/features/plataforma/dados/ProvedorDados";
import {
  ServidorTelefoneContexto,
  type ServidorTelefone,
} from "@/features/plataforma/dados/telefone";
import { AssinanteTempoReal, NOME_CANAL } from "@/features/plataforma/dados/tempoReal";
import { criarClienteFalso, type Consulta } from "@/features/plataforma/dados/testes/clienteFalso";
import { criarEstadoInicial } from "@/features/plataforma/exemplo";
import { comTelefoneExemplo, estadoLinhaExemplo } from "@/features/plataforma/exemplo/telefone";
import { TelaLigacoes } from "@/features/plataforma/ligacoes";
import { ConviteDashboard } from "@/features/plataforma/ligacoes/assistente/ConviteDashboard";
import { chaveDoCaminho, donoDoCaminho } from "@/features/plataforma/ligacoes/assistente/guardado";
import { TEL } from "@/features/plataforma/ligacoes/assistente/textos";
import { ProvedorPapel } from "@/features/plataforma/papel";

import { servidorTelefoneFalso, type ServidorTelefoneFalso } from "./telefone-falso";

// O assistente "Configurar ligações" no modo banco, com o banco e os servidores falsos: o que o
// la2-assistente-banco (o adaptador da telefonia ligado) e o la3-assistente-sem-adaptador (desligado,
// como está no código hoje) usam. O banco falso devolve só as colunas que o select pede, como o de
// verdade: sem "canal" no select, a ligação vem sem o canal, o número e a linha.

export const AGORA = new Date("2026-12-07T15:00:00-03:00");
export const UID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const NUMERO_WHATS = "+55 11 90000-0000";

export async function andar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

export async function carregar() {
  for (let i = 0; i < 8; i++) await andar(5);
}

/** O membro da conta (o admin); `id` troca a conta (outro admin no mesmo navegador). */
export function membro(id = "mb-1") {
  return {
    id,
    nome: "Ana",
    email: "ana@teste.com",
    papel: "admin",
    ativo: true,
    user_id: UID,
    criado_em: "2026-10-01T12:00:00.000Z",
    vistos: {},
  };
}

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
};

/** Minutos antes de agora (o relógio falso anda com o teste). */
export const ha = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
export const agora = () => new Date().toISOString();

/** A hora como a tela mostra (o fuso de Brasília). */
export const hora = (iso: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(iso));

/** A linha da Zadarma ligada, como o servidor devolve (a da demo: com o endereço para apontar). */
export const ATIVA: EstadoLinha = estadoLinhaExemplo(
  comTelefoneExemplo(criarEstadoInicial(AGORA), AGORA),
  AGORA.toISOString(),
);
export const NUMERO_LINHA = ATIVA.linha!.numero;
export const ID_LINHA = ATIVA.linha!.id;

/** Outra linha no lugar da ATIVA (desativada e ativada de novo): outro id, outra hora. */
export const OUTRA: EstadoLinha = {
  ...ATIVA,
  linha: {
    ...ATIVA.linha!,
    id: "99999999-9999-4999-8999-999999999999",
    ativadaEm: AGORA.toISOString(),
  },
};

/** Uma linha de `ligacoes` como o banco devolve: por padrão, de entrada, pelo telefone, na ATIVA. */
export function ligacao(o: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "lg-1",
    conversa_id: "cv-1",
    mensagem_id: `msg-${String(o["id"] ?? "1")}`,
    agente_id: "ag-nina",
    direcao: "entrada",
    status: "concluida",
    iniciada_em: ha(30),
    encerrada_em: null,
    duracao_s: 60,
    motivo_fim: "client_ended",
    resumo: null,
    transcricao: [],
    passou_equipe: false,
    canal: "telefone",
    numero_externo: "5511988887777",
    linha_id: ID_LINHA,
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

/** Uma leitura presa: o retrato do banco é da hora do pedido, e a resposta espera o teste. */
export interface LeituraPresa {
  soltar(): void;
  falhar(): void;
}

/**
 * O banco falso: as ligações que ele devolve (o teste acrescenta as que chegam e apaga as que somem),
 * com os filtros, o cursor, a ordem e o limite de cada leitura aplicados, como o de verdade (a hora
 * como instante, até o microssegundo e com o fuso, e o id no empate). A leitura das ligações pode
 * ficar presa (`trava`, a rede lenta: a resposta sai na hora em que solta) ou falhar. A da linha de
 * base, a do Histórico e a da conferência podem ficar presas uma a uma (`prenderBase`,
 * `prenderHistorico` e `prenderConferencia`, com as presas na ordem dos pedidos, o retrato da hora
 * do pedido); a da linha de base pode falhar sozinha (`falharBase`), e a da conferência pode demorar
 * (`latenciaConferencia`, em ms, com o retrato da hora do pedido). E o membro da conta.
 */
export const banco = {
  ligacoes: [] as Record<string, unknown>[],
  trava: null as Promise<void> | null,
  falhar: false,
  prenderBase: false,
  basesPresas: [] as LeituraPresa[],
  falharBase: false,
  prenderHistorico: false,
  historicosPresos: [] as LeituraPresa[],
  prenderConferencia: false,
  conferenciasPresas: [] as LeituraPresa[],
  latenciaConferencia: 0,
  eu: membro(),
};

export function reiniciarBanco() {
  banco.ligacoes = [
    ligacao({ id: "lg-velha", canal: "telefone", iniciada_em: ha(90) }),
    ligacao({ id: "lg-whats-velha", canal: "whatsapp", linha_id: null, iniciada_em: ha(120) }),
  ];
  banco.trava = null;
  banco.falhar = false;
  banco.prenderBase = false;
  banco.basesPresas = [];
  banco.falharBase = false;
  banco.prenderHistorico = false;
  banco.historicosPresos = [];
  banco.prenderConferencia = false;
  banco.conferenciasPresas = [];
  banco.latenciaConferencia = 0;
  banco.eu = membro();
}

/** As leituras das ligações: a linha de base, a da conferência (filtrada pela linha) e o Histórico. */
const ehLinhaDeBase = (c: Consulta) =>
  c.tabela === "ligacoes" && String(c.valor) === COLUNAS_LINHA_DE_BASE;
const ehDaConferencia = (c: Consulta) =>
  c.tabela === "ligacoes" && c.passos.some((p) => p[0] === "filter");
export const leiturasDaBase = (f: { consultas: Consulta[] }) => f.consultas.filter(ehLinhaDeBase);
export const leiturasDaConferencia = (f: { consultas: Consulta[] }) =>
  f.consultas.filter(ehDaConferencia);

/**
 * Um `timestamptz` como o banco o compara: o instante, em microssegundos desde 1970 (o fuso já
 * aplicado). O texto ISO não serve: "00:00:01-03:00" vem antes de "03:00:00+00:00" no texto, e é um
 * segundo mais novo.
 */
function instante(t: unknown): bigint {
  const texto = String(t ?? "");
  const ms = Date.parse(texto);
  if (!Number.isFinite(ms)) throw new Error(`hora que o banco não grava: ${texto}`);
  const fracao = /\.(\d+)/.exec(texto)?.[1] ?? "";
  return BigInt(ms) * 1000n + BigInt(`${fracao}000000`.slice(3, 6));
}

/** Compara dois valores de uma coluna como o banco: a hora como instante; o resto como texto. */
function comparar(coluna: string, a: unknown, b: unknown): number {
  if (coluna === "iniciada_em") {
    const x = instante(a);
    const y = instante(b);
    return x === y ? 0 : x < y ? -1 : 1;
  }
  const x = String(a ?? "");
  const y = String(b ?? "");
  return x === y ? 0 : x < y ? -1 : 1;
}

/**
 * O cursor da conferência (o `or` que só deixa as que vêm depois de uma posição na ordem do
 * Histórico): `iniciada_em < t`, ou `iniciada_em = t` e `id < i`.
 */
const CURSOR = /^iniciada_em\.lt\."([^"]+)",and\(iniciada_em\.eq\."([^"]+)",id\.lt\."([^"]+)"\)$/;
function depoisDoCursor(filtro: unknown) {
  const m = CURSOR.exec(String(filtro));
  if (!m || m[1] !== m[2]) throw new Error(`or que o banco falso não conhece: ${String(filtro)}`);
  const [, t, , id] = m;
  return (l: Record<string, unknown>) => {
    const d = comparar("iniciada_em", l["iniciada_em"], t);
    return d < 0 || (d === 0 && String(l["id"]) < id!);
  };
}

/** Os filtros, o cursor, a ordem e o limite da leitura, como o banco aplica. */
function aplicarPassos(c: Consulta, linhas: Record<string, unknown>[]) {
  let r = [...linhas];
  const ordem: { coluna: string; asc: boolean }[] = [];
  let limite: number | null = null;
  for (const [nome, ...args] of c.passos) {
    if (nome === "eq") r = r.filter((l) => l[String(args[0])] === args[1]);
    else if (nome === "filter" && args[1] === "eq")
      r = r.filter((l) => l[String(args[0])] === args[2]);
    else if (nome === "or") r = r.filter(depoisDoCursor(args[0]));
    else if (nome === "order")
      ordem.push({
        coluna: String(args[0]),
        asc: (args[1] as { ascending?: boolean } | undefined)?.ascending !== false,
      });
    else if (nome === "limit") limite = Number(args[0]);
  }
  r.sort((x, y) => {
    for (const { coluna, asc } of ordem) {
      const d = comparar(coluna, x[coluna], y[coluna]);
      if (d !== 0) return d * (asc ? 1 : -1);
    }
    return 0;
  });
  return limite === null ? r : r.slice(0, limite);
}

/** As colunas que o select pediu: sem o canal, a linha vem sem as colunas do telefone. */
function soAsPedidas(c: Consulta, linhas: Record<string, unknown>[]) {
  const pedido = String(c.valor);
  return aplicarPassos(c, linhas).map((l) => {
    const r = { ...l };
    if (!/\bcanal\b/.test(pedido)) delete r["canal"];
    if (!pedido.includes("numero_externo")) delete r["numero_externo"];
    if (!pedido.includes("linha_id")) delete r["linha_id"];
    return r;
  });
}

/** Uma leitura presa, com o retrato tirado agora. */
function presa<T>(fila: LeituraPresa[], retrato: T, erro: T): T {
  return new Promise<T>((pronto) =>
    fila.push({ soltar: () => pronto(retrato), falhar: () => pronto(erro) }),
  ) as unknown as T;
}

function clienteDo() {
  return criarClienteFalso({
    uid: UID,
    consulta: (c: Consulta) => {
      switch (c.tabela) {
        case "membros":
          return { data: banco.eu, error: null };
        case "conexoes":
        case "conexao_eventos":
        case "auditoria":
        case "contexto_versoes":
          return { data: null, error: null };
        case "ia_chaves":
          return { data: [CHAVE_VOZ], error: null };
        case "configuracao":
          return { data: CONFIG, error: null };
        case "ligacao_agentes":
          return { data: [], error: null };
        case "ligacoes": {
          const erro = { data: null, error: { code: "42501", message: "sem acesso ao histórico" } };
          if (banco.falhar) return erro;
          const responder = () => ({ data: soAsPedidas(c, banco.ligacoes), error: null });
          // o banco tira o retrato na hora do pedido; a resposta chega quando o teste soltar
          if (ehLinhaDeBase(c)) {
            if (banco.falharBase) return erro;
            if (banco.prenderBase && !banco.trava)
              return presa(
                banco.basesPresas,
                responder(),
                erro as unknown as ReturnType<typeof responder>,
              );
          } else if (ehDaConferencia(c)) {
            if (banco.prenderConferencia && !banco.trava)
              return presa(
                banco.conferenciasPresas,
                responder(),
                erro as unknown as ReturnType<typeof responder>,
              );
            if (banco.latenciaConferencia > 0 && !banco.trava) {
              const retrato = responder();
              return new Promise((pronto) =>
                setTimeout(() => pronto(retrato), banco.latenciaConferencia),
              ) as unknown as ReturnType<typeof responder>;
            }
          } else if (banco.prenderHistorico && !banco.trava)
            return presa(
              banco.historicosPresos,
              responder(),
              erro as unknown as ReturnType<typeof responder>,
            );
          // a leitura presa: o cliente de verdade é assíncrono, e a resposta espera a trava
          if (banco.trava)
            return banco.trava.then(responder) as unknown as ReturnType<typeof responder>;
          return responder();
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

/** Uma verificação de elegibilidade com os itens dados (o resto ok). */
function elegibilidade(estados: Partial<Record<IdItemElegibilidade, EstadoItemElegibilidade>>) {
  const itens = ITENS_ELEGIBILIDADE.map((id) => ({
    id,
    dono: DONO_ITEM_ELEGIBILIDADE[id],
    estado: estados[id] ?? ("ok" as EstadoItemElegibilidade),
  }));
  return {
    versao: 1,
    elegivel: itens.every((i) => i.estado === "ok"),
    limiteMeta: null,
    itens,
    conferidaEm: "2026-11-03T17:40:00.000Z",
  };
}

const REQUISITOS = { conexaoMeta: true, chaveVoz: true, vozEscolhida: true };

/**
 * O estado das ligações pelo WhatsApp: ativas (o padrão), livres para ativar, ou recusadas pela Meta
 * na última verificação.
 */
export function estadoWhats(k: "ativa" | "livre" | "recusada"): EstadoLigacoes {
  if (k === "ativa")
    return {
      situacao: "ativa",
      requisitos: REQUISITOS,
      numero: NUMERO_WHATS,
      ativadaEm: "2026-11-01T13:00:00.000Z",
      pendencias: [],
    } as unknown as EstadoLigacoes;
  return {
    situacao: "pronta",
    requisitos: REQUISITOS,
    numero: null,
    ativadaEm: null,
    pendencias: [],
    elegibilidade: k === "recusada" ? elegibilidade({ meta_limite: "falta" }) : null,
  } as unknown as EstadoLigacoes;
}

export function servidorConfiguracao(
  whats: () => Promise<EstadoLigacoes> = async () => estadoWhats("ativa"),
  sobre: Partial<ServidorConfiguracao> = {},
): ServidorConfiguracao {
  return {
    estadoLigacoes: async () => ({ ok: true, estado: await whats() }),
    listarVozes: async () => ({ ok: true, vozes: [], atual: null }),
    ...sobre,
  } as unknown as ServidorConfiguracao;
}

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

interface OpcoesMontar {
  /** O estado da linha de telefone (padrão: a ATIVA). */
  estadoLinha?: ServidorTelefone["estadoLinha"];
  /** O servidor da Configuração (padrão: as ligações pelo WhatsApp ativas). */
  configuracao?: ServidorConfiguracao;
  /** Também a linha das ligações da Configuração (o atalho do assistente). */
  comConfiguracao?: boolean;
  /** Também o convite do Dashboard. */
  comDashboard?: boolean;
}

/** A área Ligações do admin no modo banco. */
export function montar({
  estadoLinha = async () => ({ ok: true, estado: ATIVA }),
  configuracao = servidorConfiguracao(),
  comConfiguracao = false,
  comDashboard = false,
}: OpcoesMontar = {}) {
  const f = clienteDo();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tel: ServidorTelefoneFalso = servidorTelefoneFalso({ estadoLinha });
  const arvore = (filhos: ReactNode) => (
    <QueryClientProvider client={qc}>
      <ProvedorPapel papel="admin">
        <Suspense fallback={<p>suspenso</p>}>
          <ProvedorDados fonte="banco" cliente={f.cliente}>
            <ServidorConfiguracaoContexto.Provider value={configuracao}>
              <ServidorTelefoneContexto.Provider value={tel}>
                <ServidorLigacoesContexto.Provider value={servidorLigacoes()}>
                  <AssinanteTempoReal juntarMs={0} />
                  {filhos}
                </ServidorLigacoesContexto.Provider>
              </ServidorTelefoneContexto.Provider>
            </ServidorConfiguracaoContexto.Provider>
          </ProvedorDados>
        </Suspense>
      </ProvedorPapel>
    </QueryClientProvider>
  );
  render(
    arvore(
      <>
        <TelaLigacoes />
        {comConfiguracao ? <LinhaLigacoes oculto={false} /> : null}
        {comDashboard ? <ConviteDashboard /> : null}
      </>,
    ),
  );
  return { f, qc, tel };
}

/**
 * Outra conta entra no mesmo navegador sem desmontar a área (a sessão troca e a leitura do membro é
 * refeita, como o ouvinte de sessão faz).
 */
export async function trocarConta(qc: QueryClient, id: string): Promise<void> {
  banco.eu = membro(id);
  await act(async () => {
    await qc.invalidateQueries({ queryKey: CHAVES.eu });
  });
  await carregar();
}

/**
 * Uma ligação gravada no banco, sem o aviso do tempo real (ainda): a ligação começa gravada (a
 * `telefone_iniciar_entrada` grava a linha no começo), e o aviso pode atrasar.
 */
export function gravar(linha: Record<string, unknown>): void {
  banco.ligacoes = [linha, ...banco.ligacoes];
}

/** Uma ligação que some do banco sem o aviso do tempo real (ainda): a cascata de um contato apagado. */
export function apagar(id: string): void {
  banco.ligacoes = banco.ligacoes.filter((l) => l["id"] !== id);
}

/** O tempo real avisa que uma ligação saiu (o cache a tira, e as leituras relêem). */
export async function avisarSaida(f: ReturnType<typeof clienteDo>, id: unknown): Promise<void> {
  const canal = f.canais.find((c) => c.nome === NOME_CANAL)!;
  act(() => canal.emitir({ table: "ligacoes", eventType: "DELETE", old: { id } }));
  await carregar();
}

/** O tempo real avisa de uma ligação (o Histórico relê). */
export async function avisar(f: ReturnType<typeof clienteDo>, id: unknown): Promise<void> {
  const canal = f.canais.find((c) => c.nome === NOME_CANAL)!;
  act(() => canal.emitir({ table: "ligacoes", eventType: "INSERT", new: { id } }));
  await carregar();
}

/** Uma ligação nova no banco: entra na tabela e o tempo real avisa. */
export async function chegar(
  f: ReturnType<typeof clienteDo>,
  linha: Record<string, unknown>,
): Promise<void> {
  gravar(linha);
  await avisar(f, linha["id"]);
}

/** O caminho guardado no navegador, como o assistente grava (useAssistente.ts), de um dono. */
export function guardar(
  parcial: Record<string, unknown>,
  dono = donoDoCaminho("banco", banco.eu.id),
): void {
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
      ondeAtende: "novo",
      desvio: { operadora: null, mesmoDdd: null, quando: "sempre", conferidoAs: null },
      apontadoAs: null,
      linha: null,
      ...parcial,
    }),
  );
}

export const tela = () => document.querySelector<HTMLElement>("[data-la='tela']");
export const naTela = () => within(tela()!);
export const conferencia = () =>
  document.querySelector<HTMLElement>("section[aria-labelledby='la-d-conferir']")!;
export const estadoDaConferencia = () =>
  conferencia().querySelector<HTMLElement>("[role='status']")!;
export const botaoConferir = () =>
  document.getElementById("la-d-conferir-botao") as HTMLButtonElement;
export const botaoParar = () =>
  within(conferencia()).queryByRole("button", { name: TEL.desvio.conferir.parar });
