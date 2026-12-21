import { hashKey, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  agentesNosCanais,
  ativarLinhaTelefone,
  conferirLinhaTelefone,
  desativarLinhaTelefone,
  desistirAtivacaoLinhaTelefone,
  estadoLigarTelefone,
  estadoLinhaTelefone,
  jaApagueiLinhaTelefone,
  liberarNumeroTelefone,
  ligarPorTelefone,
  marcarNaoLigarTelefone,
  oposicoesTelefone,
  salvarAjustesLinhaTelefone,
  tentarDeNovoLinhaTelefone,
} from "@/features/mensageria/telefone.functions";
import { msgLigarTelefone, msgLinha } from "@/features/mensageria/telefone/mensagens";
import { formatarNumero } from "@/features/mensageria/telefone/numero";
import {
  FUNCOES_VELHAS,
  MENSAGEM_FUNCOES_VELHAS,
  TELEFONE_INDISPONIVEL,
  telefoneIndisponivel,
  CANAIS_ATENDE,
  RECURSOS_LINHA,
  type AgenteNosCanais,
  type CanalAtende,
  type EstadoLigarTelefone,
  type EstadoLinha,
  type FalhaLigarTelefone,
  type FalhaLinha,
  type FormularioLinha,
  type ItemDiagnostico,
  type LinhaNaTela,
  type OposicaoNaTela,
  type PedidoAjustesLinha,
  type PedidoLigarTelefone,
  type PendenciaLinha,
  type RecursoLinha,
  type ResultadoAgentesNosCanais,
  type ResultadoDiagnostico,
  type ResultadoEstadoLigarTelefone,
  type ResultadoLiberarNumero,
  type ResultadoLigarTelefone,
  type ResultadoLinha,
  type ResultadoMarcarNaoLigar,
  type ResultadoOposicoes,
  type SituacaoLinha,
  type TelefoneIndisponivel,
} from "@/features/mensageria/telefone/tipos";

import { useExemploOpcional } from "../exemplo/ProvedorExemplo";
import { ehAdmin } from "../exemplo/regras";
import {
  agentesNosCanaisExemplo,
  atendePendenteExemplo,
  diagnosticoExemplo,
  estadoLigarExemplo,
  estadoLinhaExemplo,
  oposicoesExemplo,
  telefoneDe,
  type OperacaoTelefone,
} from "../exemplo/telefone";
import { erroDoCanalContinua } from "../ligacoes/tipos";
import { TEXTO_LINHA, type EstadoDoCanalTela } from "../ligacoes/textos-telefone";
import { useModoDados } from "./ProvedorDados";

// A linha de telefone na tela (spec, seção 11): o estado do cartão, as ações da
// linha, os Ajustes, a aba Agentes e a janela "Por telefone" do Ligar. A tela lê só daqui.
//
// - banco: as funções de servidor de mensageria/telefone.functions.ts (troca nos testes por
//   ServidorTelefoneContexto). Enquanto o servidor responde "indisponível" (S5 da revisão 2), a
//   linha não existe para a tela: sem cartão, sem canal "Por telefone". A falha que o servidor
//   responde (erro_ao_ler...) e a chamada que nem chega a ele (a rede, a função que lançou) são
//   erros que se recuperam com "Ler de novo": a releitura que falha mantém o último estado lido
//   (P3-11 da revisão do Sol no PR 3).
// - exemplo: a demo em memória (exemplo/telefone.ts), pelas ações do ProvedorExemplo. Fora do
//   provedor (uma peça montada sozinha num teste), também conta como indisponível.
// Nada aqui lança: a recusa volta como { ok: false, erro, mensagem }.

const TEXTO_LINHA_INDISPONIVEL = TEXTO_LINHA.edgeAtendente;

/** O estado do cartão como a tela usa (o do contrato). */
export type EstadoLinhaTela = EstadoLinha;

/**
 * O resultado das ações da linha, com o estado que o servidor devolveu depois dela (null = a resposta
 * não trouxe um estado bem formado: a tela relê e não anuncia nada, P3-5). A indisponibilidade
 * guarda o motivo (`funcoes_velhas` nunca vira `sem_adaptador`, P3-1).
 */
export type ResultadoAcaoLinha =
  { ok: true; estado: EstadoLinhaTela | null } | FalhaLinha | TelefoneIndisponivel;

/**
 * O estado de um agente nos canais, com o "conferindo" do Atender (U5 da revisão 3, desvio do PR 3)
 * e os canais em que o Atender dele não chegou ao número (`naoApontou`, P2-2). `gemeoExiste` diz se
 * o gêmeo dele no telefone existe (P3-34): é o campo da resposta, ou, na resposta de antes dele, o
 * que o estado prova (ver `gemeoDe`).
 */
export type AgenteNosCanaisTela = Omit<AgenteNosCanais, "telefone" | "whatsapp"> & {
  whatsapp: EstadoDoCanalTela | null;
  telefone: EstadoDoCanalTela | null;
  naoApontou?: CanalAtende[] | undefined;
};

/**
 * As funções de servidor da linha (troca nos testes), com os tipos do contrato. A tela não confia
 * na forma: cada resposta passa pela conferência daqui antes de chegar à tela.
 */
export interface ServidorTelefone {
  estadoLinha(): Promise<ResultadoLinha>;
  ativar(formulario: FormularioLinha): Promise<ResultadoLinha>;
  /** v2.3: `linhaId` = a linha que o cartão mostra (o servidor não age sobre outra). */
  desativar(linhaId?: string): Promise<ResultadoLinha>;
  /** v2.3: `ativa` = o cartão mostrava a linha ativa (só reconcilia a linha que segue ativa). */
  tentarDeNovo(linhaId?: string, ativa?: boolean): Promise<ResultadoLinha>;
  desistir(): Promise<ResultadoLinha>;
  jaApaguei(): Promise<ResultadoLinha>;
  salvarAjustes(pedido: PedidoAjustesLinha): Promise<ResultadoLinha>;
  conferir(): Promise<ResultadoDiagnostico>;
  oposicoes(): Promise<ResultadoOposicoes>;
  liberar(numero: string): Promise<ResultadoLiberarNumero>;
  agentesNosCanais(): Promise<ResultadoAgentesNosCanais>;
  estadoLigar(conversaId: string): Promise<ResultadoEstadoLigarTelefone>;
  ligar(pedido: PedidoLigarTelefone): Promise<ResultadoLigarTelefone>;
  marcarNaoLigar(conversaId: string, numero: string): Promise<ResultadoMarcarNaoLigar>;
}

export const SERVIDOR_TELEFONE: ServidorTelefone = {
  estadoLinha: () => estadoLinhaTelefone({ data: {} }),
  ativar: (formulario) => ativarLinhaTelefone({ data: { formulario } }),
  desativar: (linhaId) => desativarLinhaTelefone({ data: linhaId ? { linhaId } : {} }),
  tentarDeNovo: (linhaId, ativa) =>
    tentarDeNovoLinhaTelefone({
      data: { ...(linhaId ? { linhaId } : {}), ...(ativa ? { ativa: true } : {}) },
    }),
  desistir: () => desistirAtivacaoLinhaTelefone({ data: {} }),
  jaApaguei: () => jaApagueiLinhaTelefone({ data: {} }),
  salvarAjustes: (pedido) => salvarAjustesLinhaTelefone({ data: pedido }),
  conferir: () => conferirLinhaTelefone({ data: {} }),
  oposicoes: () => oposicoesTelefone({ data: {} }),
  liberar: (numero) => liberarNumeroTelefone({ data: { numero } }),
  agentesNosCanais: () => agentesNosCanais({ data: {} }),
  estadoLigar: (conversaId) => estadoLigarTelefone({ data: { conversaId } }),
  ligar: (pedido) => ligarPorTelefone({ data: pedido }),
  marcarNaoLigar: (conversaId, numero) => marcarNaoLigarTelefone({ data: { conversaId, numero } }),
};

export const ServidorTelefoneContexto = createContext<ServidorTelefone>(SERVIDOR_TELEFONE);

/** As chaves do React Query da linha (fora de CHAVES: nenhuma tabela do tempo real as invalida). */
export const CHAVES_TELEFONE = {
  linha: ["telefone", "linha"],
  oposicoes: ["telefone", "oposicoes"],
  canais: ["telefone", "canais"],
} as const;

/* ---------- a forma das respostas ---------- */

function objeto(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** A falha que o servidor respondeu, com a frase dele; null se não é uma falha bem formada. */
function falhaDe<T extends FalhaLinha | FalhaLigarTelefone>(v: unknown): T | null {
  const o = objeto(v);
  if (!o || o["ok"] !== false || typeof o["erro"] !== "string" || typeof o["mensagem"] !== "string")
    return null;
  return o as T;
}

/**
 * A indisponibilidade com o motivo dela (P3-1): com as funções do servidor velhas, a frase do
 * servidor (ou a do contrato); qualquer outro motivo é a telefonia ausente.
 */
export function indisponivelDe(v: TelefoneIndisponivel): TelefoneIndisponivel {
  if (v.motivo !== "funcoes_velhas") return TELEFONE_INDISPONIVEL;
  return {
    ...FUNCOES_VELHAS,
    mensagem: typeof v.mensagem === "string" && v.mensagem ? v.mensagem : MENSAGEM_FUNCOES_VELHAS,
  };
}

/** A resposta de uma ação da linha, com o estado devolvido. A chamada que lançou vira "erro ao gravar". */
export function resultadoAcaoLinha(v: unknown): ResultadoAcaoLinha {
  if (telefoneIndisponivel(v)) return indisponivelDe(v);
  const o = objeto(v);
  if (o?.["ok"] === true) {
    const lida = lidaLinha(v);
    return { ok: true, estado: lida.tipo === "estado" ? lida.estado : null };
  }
  return falhaDe<FalhaLinha>(v) ?? msgLinha.erroAoGravar();
}

type LidaLinha =
  | { tipo: "indisponivel" }
  /** T31 e U7: as funções do servidor publicadas são de antes da telefonia (funcoes_velhas). */
  | { tipo: "funcoes"; funcoes: FuncoesVelhas }
  | { tipo: "estado"; estado: EstadoLinhaTela }
  | { tipo: "falha"; falha: FalhaLinha };

/**
 * A leitura do estado: indisponível, o estado ou a falha que o servidor respondeu. Com
 * `sem_adaptador` (ou um motivo que a tela não conhece), nada do telefone aparece; com
 * `funcoes_velhas`, o cartão vira o aviso, com o número da linha quando ela existe (T31). A
 * resposta fora da forma é uma falha de leitura, nunca "indisponível" (P3-11).
 */
export function lidaLinha(v: unknown): LidaLinha {
  if (telefoneIndisponivel(v))
    return v.motivo === "funcoes_velhas"
      ? {
          tipo: "funcoes",
          funcoes: {
            mensagem: v.mensagem || MENSAGEM_FUNCOES_VELHAS,
            numero: typeof v.numero === "string" && v.numero ? v.numero : null,
            linhaId: typeof v.linhaId === "string" && v.linhaId ? v.linhaId : null,
            situacao: typeof v.situacao === "string" ? v.situacao : null,
            podeDesativar: v.podeDesativar === true,
          },
        }
      : { tipo: "indisponivel" };
  const o = objeto(v);
  const estado = objeto(o?.["estado"]);
  if (o?.["ok"] === true && estado && typeof estado["situacao"] === "string")
    return { tipo: "estado", estado: estado as unknown as EstadoLinhaTela };
  const falha = falhaDe<FalhaLinha>(v);
  if (falha?.erro === "indisponivel") return { tipo: "indisponivel" };
  return { tipo: "falha", falha: falha ?? msgLinha.erroAoLer() };
}

async function chamar(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

/* ---------- a criação incerta e as possíveis sobras (AI3) ---------- */

/**
 * AI3 (decisões da revisão 14): a busca pela marca de uma criação na ElevenLabs foi inconclusiva, e
 * o recurso talvez exista. Na ativação e na desmontagem, a linha fica com_pendencias com esta
 * pendência; na linha ativa, ela segue ativa (P3-38). O "Tentar de novo" busca de novo e o
 * "Desistir" deixa o recurso anotado como possível sobra. O recurso vem em `criacaoIncerta` e as
 * sobras em `sobras` (o `AvisoDeCriacao` do contrato), lidos sem confiar na forma.
 */
export const PENDENCIA_CRIACAO_INCERTA = "criacao_incerta" as const satisfies PendenciaLinha;

/**
 * O que a tela sabe de um recurso que talvez exista na ElevenLabs (o `AvisoDeCriacao` do contrato):
 * o tipo (null se a tela não o conhece), o nome do pedido, a marca e o id, cada um só quando vem no
 * dado. A AJ3 (revisão 15): a tela nunca diz onde a marca está; o `campo` do contrato é só
 * informativo e fica de fora.
 */
export type RecursoIncerto = {
  tipo: RecursoLinha | null;
  nome: string | null;
  marca: string | null;
  id: string | null;
};

/**
 * A criação incerta, com o `podeDesistir` do contrato (o `ate` passou e a ativação não está viva).
 * null quando a resposta não o diz (a que só traz a pendência). O Desistir só com ele verdadeiro.
 */
export type CriacaoIncerta = RecursoIncerto & { podeDesistir: boolean | null };

/** Uma possível sobra na ElevenLabs, depois do Desistir de uma criação incerta (AI3). */
export type SobraPossivel = RecursoIncerto;

function recursoDe(v: unknown): RecursoLinha | null {
  return typeof v === "string" && (RECURSOS_LINHA as readonly string[]).includes(v)
    ? (v as RecursoLinha)
    : null;
}

function textoDe(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function recursoIncertoDe(o: Record<string, unknown> | null): RecursoIncerto {
  return {
    tipo: recursoDe(o?.["tipo"]),
    nome: textoDe(o?.["nome"]),
    marca: textoDe(o?.["marca"]),
    id: textoDe(o?.["id"]),
  };
}

/**
 * A criação incerta do estado, em qualquer situação da linha (P3-38: na linha `ativa`, a sincronia
 * dos gêmeos a deixa sem tirar a linha de `ativa`). Vale o campo `criacaoIncerta` bem formado (um
 * objeto com o tipo); na resposta sem ele, a pendência `criacao_incerta`, com o recurso sem
 * detalhe. O servidor manda o campo com qualquer intenção gravada, também a criação ainda no ar:
 * sem a pendência e com `podeDesistir` falso (o `ate` não passou), ela não é incerta ainda, e o
 * cartão não avisa. null sem nada disso.
 */
export function criacaoIncertaDe(e: EstadoLinhaTela): CriacaoIncerta | null {
  const dado = objeto((e as unknown as Record<string, unknown>)["criacaoIncerta"]);
  const pendencia = (e.pendencias as readonly string[]).includes(PENDENCIA_CRIACAO_INCERTA);
  const pode = typeof dado?.["podeDesistir"] === "boolean" ? dado["podeDesistir"] : null;
  if (dado && textoDe(dado["tipo"])) {
    if (!pendencia && pode === false) return null;
    return { ...recursoIncertoDe(dado), podeDesistir: pode };
  }
  if (!pendencia) return null;
  return { ...recursoIncertoDe(dado), podeDesistir: pode };
}

/** As sobras de duas fontes (o estado e o fim do Desativar), sem repetir a mesma. */
export function juntarSobras(...listas: SobraPossivel[][]): SobraPossivel[] {
  const vistas = new Set<string>();
  return listas.flat().filter((x) => {
    const chave = JSON.stringify([x.tipo, x.nome, x.marca, x.id]);
    if (vistas.has(chave)) return false;
    vistas.add(chave);
    return true;
  });
}

/**
 * As possíveis sobras que o estado traz. Cada uma fica se vier com algo que a identifique (o tipo
 * como texto, o nome, a marca ou o id); a que não é objeto, ou vem vazia, fica de fora.
 */
export function sobrasDe(e: EstadoLinhaTela): SobraPossivel[] {
  const v = (e as unknown as Record<string, unknown>)["sobras"];
  if (!Array.isArray(v)) return [];
  return v.flatMap((x): SobraPossivel[] => {
    const o = objeto(x);
    if (!o) return [];
    const r = recursoIncertoDe(o);
    return textoDe(o["tipo"]) || r.nome || r.marca || r.id ? [r] : [];
  });
}

/* ---------- o estado do cartão ---------- */

/**
 * O aviso das funções velhas: o texto do servidor, o número e a situação da linha gravada (null sem
 * linha) e se o admin pode desativar mesmo assim (a saída de emergência, P3-1).
 */
export type FuncoesVelhas = {
  mensagem: string;
  numero: string | null;
  /** v2.3: o id da linha gravada (o Desativar de emergência o leva). */
  linhaId: string | null;
  situacao: SituacaoLinha | null;
  podeDesativar: boolean;
};

export interface LeituraLinha {
  /**
   * null = ainda não se sabe (lendo, ou a primeira leitura ficou sem resposta); false = o servidor
   * disse que a linha não existe nesta versão (sem cartão nem canal).
   */
  disponivel: boolean | null;
  estado: EstadoLinhaTela | null;
  /**
   * A falha que o servidor respondeu na última leitura (o cartão mostra, com "Ler de novo"). Ela
   * não apaga o estado lido antes: com ele, o cartão segue com o último estado e avisa.
   */
  falha: FalhaLinha | null;
  /**
   * T31 e U7: as funções do servidor publicadas são de antes da telefonia. O cartão inteiro vira o
   * aviso (com o número da linha, quando ela existe), nada liga e o "Por telefone" não aparece.
   */
  funcoes: FuncoesVelhas | null;
  /**
   * A última leitura ficou sem resposta (a rede, a função que lançou). Com um estado já lido, o
   * cartão segue com ele e avisa; sem nenhum, o cartão mostra "Sem leitura" (P3-11).
   */
  semResposta: boolean;
  /** Lendo agora (a primeira leitura ou o "Ler de novo"). */
  lendo: boolean;
  ler: () => void;
}

/** Reler enquanto a linha está ativando ou desativando (por outra aba, ou pela própria). */
const RELER_ANDANDO_MS = 5000;
/** Reler enquanto o número não confirma quem atende (P3-6): o cartão e a aba Agentes acompanham. */
const RELER_ATENDE_MS = 10_000;
/** Sem a hora do Desistir na resposta, a importação incerta relê a cada minuto. */
const RELER_INCERTA_MS = 60_000;
/** O menor intervalo da espera do Desistir (o relógio da máquina pode estar adiantado). */
const RELER_MINIMO_MS = 15_000;
/**
 * P3-43: reler enquanto há uma criação que o servidor ainda não deixa desistir (`podeDesistir`
 * falso), mostrada ou não: quando o prazo do pedido passa, a tela aberta recebe o aviso sozinha.
 */
const RELER_CRIACAO_MS = 15_000;

/**
 * De quanto em quanto reler a linha (false = só quando pedirem). Na importação incerta, relê na hora
 * em que o Desistir passa a valer (`desistirEm`, P3-8): a autorização é do servidor, e a tela aberta a
 * recebe sem recarregar. Com uma criação que ainda não se pode desistir (P3-43), relê também, até a
 * intenção sumir ou o servidor autorizar; o relógio local nunca libera o Desistir.
 */
export function intervaloDeReleitura(e: EstadoLinhaTela, agoraMs: number): number | false {
  if (e.situacao === "ativando" || e.situacao === "desativando") return RELER_ANDANDO_MS;
  const criacao = esperaCriacao(e) ? RELER_CRIACAO_MS : false;
  if (e.situacao === "ativa" && e.linha?.atendePendente) return menor(RELER_ATENDE_MS, criacao);
  if (!esperaDesistir(e)) return criacao;
  const em = e.desistirEm ? Date.parse(e.desistirEm) : NaN;
  if (!Number.isFinite(em)) return menor(RELER_INCERTA_MS, criacao);
  return menor(Math.max(em - agoraMs + 1000, RELER_MINIMO_MS), criacao);
}

function menor(a: number, b: number | false): number {
  return b === false ? a : Math.min(a, b);
}

/**
 * P3-43: a intenção de criação gravada (o campo bem formado) que o servidor ainda não deixa
 * desistir, também a que o cartão não mostra (a criação ainda no ar, sem a pendência).
 */
function esperaCriacao(e: EstadoLinhaTela): boolean {
  const dado = objeto((e as unknown as Record<string, unknown>)["criacaoIncerta"]);
  return !!dado && !!textoDe(dado["tipo"]) && dado["podeDesistir"] === false;
}

/** A importação incerta que ainda não pode desistir. */
function esperaDesistir(e: EstadoLinhaTela): boolean {
  return (
    e.situacao === "com_pendencias" &&
    e.pendencias.includes("importacao_incerta") &&
    e.podeDesistir !== true
  );
}

/** A falha da leitura da linha como erro da query: o React Query guarda o último estado lido. */
class FalhaNaLeitura extends Error {
  constructor(readonly falha: FalhaLinha) {
    super(falha.erro);
  }
}

function useLinhaBanco(): LeituraLinha {
  const servidor = useContext(ServidorTelefoneContexto);
  const q = useQuery({
    queryKey: CHAVES_TELEFONE.linha,
    // A chamada que lança (sem resposta) e a falha que o servidor respondeu viram o erro da query:
    // o React Query guarda o último estado lido, e o cartão segue com ele (P3-11).
    queryFn: async () => {
      const lida = lidaLinha(await servidor.estadoLinha());
      if (lida.tipo === "falha") throw new FalhaNaLeitura(lida.falha);
      return lida;
    },
    retry: false,
    staleTime: 30_000,
    refetchInterval: (query) => {
      const d = query.state.data;
      return d?.tipo === "estado" ? intervaloDeReleitura(d.estado, Date.now()) : false;
    },
  });
  const d = q.data;
  return {
    disponivel: d ? d.tipo !== "indisponivel" : null,
    estado: d?.tipo === "estado" ? d.estado : null,
    falha: q.error instanceof FalhaNaLeitura ? q.error.falha : null,
    funcoes: d?.tipo === "funcoes" ? d.funcoes : null,
    semResposta: q.isError,
    lendo: q.isFetching,
    ler: () => void q.refetch(),
  };
}

/** A hora da demo: o relógio do ProvedorExemplo (os testes e a bancada fixam), senão a da máquina. */
function agoraExemplo(ex: ReturnType<typeof useExemploOpcional>): string {
  return (ex?.acoes.relogio?.() ?? new Date()).toISOString();
}

const SEM_LEITURA = { semResposta: false, lendo: false, ler: () => {} } as const;

function useLinhaExemplo(): LeituraLinha {
  const ex = useExemploOpcional();
  const estado = ex?.estado;
  const operar = ex?.acoes.telefone;
  // a hora em que a leitura da demo muda sozinha (o Desistir dos 15 min): um tique a remonta
  const [tique, setTique] = useState(0);
  // U5 na demo: o número confirma o agente novo do Atender uns segundos depois
  const aplicando = !!estado && atendePendenteExemplo(estado);
  useEffect(() => {
    if (!aplicando || !operar) return;
    const t = setTimeout(() => operar({ tipo: "confirmarAtende" }), CONFIRMAR_ATENDE_MS);
    return () => clearTimeout(t);
  }, [aplicando, operar]);
  const leitura = useMemo<LeituraLinha>(() => {
    void tique;
    if (!estado)
      return { disponivel: false, estado: null, falha: null, funcoes: null, ...SEM_LEITURA };
    const t = telefoneDe(estado);
    if (t.funcoesVelhas)
      return {
        disponivel: true,
        estado: null,
        falha: null,
        funcoes: {
          mensagem: MENSAGEM_FUNCOES_VELHAS,
          numero: t.linha ? formatarNumero(t.linha.numero) : null,
          linhaId: null,
          situacao: t.linha?.situacao ?? null,
          podeDesativar: ehAdmin(estado.eu) && !!t.linha && t.linha.situacao !== "desativando",
        },
        ...SEM_LEITURA,
      };
    return {
      disponivel: true,
      estado: estadoLinhaExemplo(estado, agoraExemplo(ex)),
      falha: null,
      funcoes: null,
      ...SEM_LEITURA,
    };
  }, [estado, ex, tique]);
  // a importação incerta: o Desistir aparece na hora do `desistirEm`, com a tela aberta (P3-8)
  const espera =
    leitura.estado && esperaDesistir(leitura.estado) ? (leitura.estado.desistirEm ?? null) : null;
  useEffect(() => {
    if (!espera) return;
    const falta = Date.parse(espera) - Date.parse(agoraExemplo(ex));
    const t = setTimeout(() => setTique((n) => n + 1), Math.max(falta, 0) + 50);
    return () => clearTimeout(t);
  }, [espera, ex]);
  return leitura;
}

const LINHA = { banco: useLinhaBanco, exemplo: useLinhaExemplo } as const;

/** O estado da linha de telefone (todo membro ativo lê; o atendente vê só a frase). */
export function useLinhaTelefone(): LeituraLinha {
  return LINHA[useModoDados()]();
}

/** A linha está ativa e pode ligar (a Conversa mostra o Ligar; o canal "Por telefone" aparece). */
export function linhaPodeLigar(l: Pick<LeituraLinha, "estado" | "funcoes">): boolean {
  return l.estado?.situacao === "ativa" && !l.funcoes;
}

/* ---------- as ações da linha (só o admin) ---------- */

export interface AcoesLinha {
  ativar(formulario: FormularioLinha): Promise<ResultadoAcaoLinha>;
  /**
   * `falhar`: a falha simulada da demo (só saindo de "ativa"). v2.3: `linhaId` = a linha que o
   * cartão mostrava quando a pessoa abriu a confirmação.
   */
  desativar(opcoes?: {
    falhar?: boolean | undefined;
    linhaId?: string | null | undefined;
  }): Promise<ResultadoAcaoLinha>;
  /** v2.3: `linhaId` = a linha que o cartão mostra; `ativa` = o cartão a mostrava ativa. */
  tentarDeNovo(linhaId?: string | null, ativa?: boolean): Promise<ResultadoAcaoLinha>;
  desistir(): Promise<ResultadoAcaoLinha>;
  jaApaguei(): Promise<ResultadoAcaoLinha>;
  /** P3-4: só os campos mudados, presos à linha que a pessoa abriu. */
  salvarAjustes(pedido: PedidoAjustesLinha): Promise<ResultadoAcaoLinha>;
  conferir(): Promise<{ ok: true; itens: ItemDiagnostico[] } | FalhaLinha | TelefoneIndisponivel>;
  liberar(
    numero: string,
  ): Promise<
    { ok: true; resultado: "liberada" | "sem_oposicao" } | FalhaLinha | TelefoneIndisponivel
  >;
}

function useAcoesLinhaBanco(): AcoesLinha {
  const servidor = useContext(ServidorTelefoneContexto);
  const qc = useQueryClient();
  return useMemo(() => {
    // o estado que a ação devolveu vira a leitura do cartão; sem ele (a falha, a indisponibilidade,
    // a resposta fora da forma), o cartão relê. Os canais sempre releem (P3-5 e P3-6).
    // Com as funções velhas no cartão, o estado da ação (o Desativar de emergência) não vira a
    // leitura: as funções continuam velhas, e só a releitura diz o que o cartão mostra (P3-1).
    const guardar = async (estado: EstadoLinhaTela | null | undefined) => {
      const atual = qc.getQueryData<LidaLinha>(CHAVES_TELEFONE.linha);
      if (estado && atual?.tipo !== "funcoes") {
        // a leitura que estava no caminho é de antes da ação: não pode chegar depois e sobrescrever
        await qc.cancelQueries({ queryKey: CHAVES_TELEFONE.linha });
        const lida: LidaLinha = { tipo: "estado", estado };
        qc.setQueryData(CHAVES_TELEFONE.linha, lida);
      } else void qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.linha });
      void qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.canais });
    };
    const aplicar = async (fn: () => Promise<unknown>): Promise<ResultadoAcaoLinha> => {
      const v = await chamar(fn);
      const r = v === undefined ? msgLinha.erroAoGravar() : resultadoAcaoLinha(v);
      await guardar(r.ok ? r.estado : null);
      return r;
    };
    return {
      ativar: (f) => aplicar(() => servidor.ativar(f)),
      desativar: (opcoes) => aplicar(() => servidor.desativar(opcoes?.linhaId ?? undefined)),
      tentarDeNovo: (linhaId, ativa) =>
        aplicar(() => servidor.tentarDeNovo(linhaId ?? undefined, ativa)),
      desistir: () => aplicar(() => servidor.desistir()),
      jaApaguei: () => aplicar(() => servidor.jaApaguei()),
      salvarAjustes: (p) => aplicar(() => servidor.salvarAjustes(p)),
      conferir: async () => {
        const v = await chamar(() => servidor.conferir());
        // o Conferir pode reconciliar quem atende: a linha relida vem junto (P3-6)
        const o = objeto(v);
        const e = objeto(o?.["estado"]);
        await guardar(
          o?.["ok"] === true && e && typeof e["situacao"] === "string"
            ? (e as unknown as EstadoLinhaTela)
            : null,
        );
        if (telefoneIndisponivel(v)) return indisponivelDe(v);
        if (o?.["ok"] === true && Array.isArray(o["itens"]))
          return { ok: true, itens: o["itens"] as ItemDiagnostico[] };
        return falhaDe<FalhaLinha>(v) ?? msgLinha.erroAoLer();
      },
      liberar: async (numero) => {
        const v = await chamar(() => servidor.liberar(numero));
        void qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.oposicoes });
        if (telefoneIndisponivel(v)) return indisponivelDe(v);
        const o = objeto(v);
        if (
          o?.["ok"] === true &&
          (o["resultado"] === "liberada" || o["resultado"] === "sem_oposicao")
        )
          return { ok: true, resultado: o["resultado"] };
        return falhaDe<FalhaLinha>(v) ?? msgLinha.erroAoGravar();
      },
    };
  }, [servidor, qc]);
}

/** A demo responde depressa: um respiro curto deixa ver o "Salvando…" e o giro. */
function devagar<T>(valor: T, ms = 350): Promise<T> {
  return new Promise((ok) => setTimeout(() => ok(valor), ms));
}

function useAcoesLinhaExemplo(): AcoesLinha {
  const ex = useExemploOpcional();
  const operar = ex?.acoes.telefone;
  const estadoRef = useRef(ex?.estado);
  estadoRef.current = ex?.estado;
  const exRef = useRef(ex);
  exRef.current = ex;
  return useMemo(() => {
    const op = (o: OperacaoTelefone): ResultadoAcaoLinha => {
      if (!operar) return TELEFONE_INDISPONIVEL;
      const r = operar(o);
      if (r.ok) return { ok: true, estado: r.estado ?? null };
      return telefoneIndisponivel(r) ? indisponivelDe(r) : (r as FalhaLinha);
    };
    return {
      ativar: async (formulario) => op({ tipo: "ativar", formulario }),
      desativar: async (opcoes) => devagar(op({ tipo: "desativar", falhar: opcoes?.falhar })),
      tentarDeNovo: async () => devagar(op({ tipo: "tentarDeNovo" })),
      desistir: async () => devagar(op({ tipo: "desistir" })),
      jaApaguei: async () => devagar(op({ tipo: "jaApaguei" })),
      salvarAjustes: async (pedido) => devagar(op({ tipo: "salvarAjustes", pedido })),
      conferir: async () => {
        const e = estadoRef.current;
        if (!e) return TELEFONE_INDISPONIVEL;
        return devagar(
          { ok: true as const, itens: diagnosticoExemplo(e, agoraExemplo(exRef.current)) },
          700,
        );
      },
      liberar: async (numero) => {
        if (!operar) return TELEFONE_INDISPONIVEL;
        const r = operar({ tipo: "liberar", numero });
        if (telefoneIndisponivel(r)) return indisponivelDe(r);
        if (!r.ok) return r as FalhaLinha;
        return devagar({
          ok: true as const,
          resultado: r.resultado === "liberada" ? "liberada" : "sem_oposicao",
        });
      },
    };
  }, [operar]);
}

const AGIR = { banco: useAcoesLinhaBanco, exemplo: useAcoesLinhaExemplo } as const;

export function useAcoesLinha(): AcoesLinha {
  return AGIR[useModoDados()]();
}

/* ---------- os números que pediram para não receber ligações (Ajustes, só admin) ---------- */

export interface LeituraOposicoes {
  oposicoes: OposicaoNaTela[] | null;
  falha: FalhaLinha | null;
  /** O servidor disse que a telefonia não está disponível (não é erro de leitura, P3-11). */
  indisponivel: boolean;
  lendo: boolean;
  ler: () => void;
}

function useOposicoesBanco(ativo: boolean): LeituraOposicoes {
  const servidor = useContext(ServidorTelefoneContexto);
  const q = useQuery({
    queryKey: CHAVES_TELEFONE.oposicoes,
    enabled: ativo,
    retry: false,
    queryFn: async (): Promise<
      { oposicoes: OposicaoNaTela[] } | { falha: FalhaLinha } | { indisponivel: true }
    > => {
      const v = await chamar(() => servidor.oposicoes());
      if (telefoneIndisponivel(v)) return { indisponivel: true };
      const o = objeto(v);
      if (o?.["ok"] === true && Array.isArray(o["oposicoes"]))
        return { oposicoes: o["oposicoes"] as OposicaoNaTela[] };
      return { falha: falhaDe<FalhaLinha>(v) ?? msgLinha.erroAoLer() };
    },
  });
  const d = q.data;
  return {
    oposicoes: d && "oposicoes" in d ? d.oposicoes : null,
    falha: d && "falha" in d ? d.falha : null,
    indisponivel: !!d && "indisponivel" in d,
    lendo: q.isFetching,
    ler: () => void q.refetch(),
  };
}

function useOposicoesExemplo(): LeituraOposicoes {
  const estado = useExemploOpcional()?.estado;
  return useMemo(
    () => ({
      oposicoes: estado ? oposicoesExemplo(estado) : [],
      falha: null,
      indisponivel: !estado,
      lendo: false,
      ler: () => {},
    }),
    [estado],
  );
}

const OPOSICOES = { banco: useOposicoesBanco, exemplo: useOposicoesExemplo } as const;

export function useOposicoesTelefone(ativo: boolean): LeituraOposicoes {
  return OPOSICOES[useModoDados()](ativo);
}

/* ---------- cada agente nos dois canais (aba Agentes, só admin) ---------- */

/** Quanto a demo leva para confirmar o Atender no número do telefone (o "conferindo"). */
const CONFIRMAR_ATENDE_MS = 1800;

function canalDe(v: unknown): EstadoDoCanalTela | null {
  return v === "em_dia" || v === "atras" || v === "erro" || v === "ausente" || v === "conferindo"
    ? v
    : null;
}

/**
 * P3-34: o gêmeo do agente no telefone existe. Vale o `gemeoExiste` da resposta, mesmo com o estado
 * "erro" (a atualização que falhou guarda o gêmeo). Sem o campo (a resposta de antes dele), só o
 * estado prova: o "erro" não prova, porque a criação que falhou também é "erro". Sem o canal, ou
 * "ausente", nunca existe.
 */
export function gemeoDe(telefone: EstadoDoCanalTela | null, campo: unknown): boolean {
  if (telefone === null || telefone === "ausente") return false;
  if (typeof campo === "boolean") return campo;
  return telefone !== "erro";
}

/**
 * O agente está pronto para ligar pelo telefone (P3-16, P3-34): o registro dele foi lido, com o
 * canal do telefone e o gêmeo que existe (mesmo "erro" ou "conferindo").
 */
export function prontoNoTelefone(a: AgenteNosCanaisTela | null | undefined): boolean {
  return !!a && a.telefone !== null && a.telefone !== "ausente" && a.gemeoExiste;
}

/**
 * O agente lido no telefone sem o gêmeo comprovado ("ausente", ou o "erro" sem prova): o Ligar não o
 * oferece, e o Atualizar da aba Agentes o resolve (P3-16, P3-34).
 */
export function semGemeoNoTelefone(a: AgenteNosCanaisTela | null | undefined): boolean {
  return !!a && a.telefone !== null && !prontoNoTelefone(a);
}

/** Os canais de cada agente na aba Agentes: a lista lida, e o erro da leitura com o "Tentar de novo". */
export interface LeituraCanais {
  /**
   * null = sem leitura ainda, ou o servidor disse que a telefonia não está disponível (a aba mostra
   * os agentes sem os canais, sem erro).
   */
  lista: AgenteNosCanaisTela[] | null;
  /**
   * Uma leitura já chegou (a lista, ou a indisponibilidade). A prontidão dos agentes no telefone
   * só vale lida (P3-16): antes dela, o Ligar não sabe quem tem o gêmeo.
   */
  lida: boolean;
  /** A última leitura falhou (a lista, se houver, é a anterior). */
  erro: boolean;
  lendo: boolean;
  /**
   * A lista em cache foi posta em dúvida (uma mudança invalidou a consulta) e a releitura ainda
   * não chegou (P3-26): ela serve para mostrar, mas não para dizer quem está pronto no telefone. A
   * releitura comum (abrir de novo, o Tentar de novo) mantém a lista válida enquanto lê.
   */
  invalidada: boolean;
  ler: () => void;
}

/**
 * O Atender em cada canal, pela última reconciliação (`canais`, P2-2): o escolhido confirmado no
 * canal ("ok"), o erro que pede "Tentar de novo" ("erro") ou ainda aplicando ("aplicando"). O erro
 * com `continua` (o `sem_tempo` de AB1, o `nao_confirmou` passageiro) não pede ação: o canal continua
 * sozinho na próxima passada. O estado gravado para
 * outro agente é de uma escolha antiga, e o canal sem estado ainda não foi tentado: os dois estão
 * aplicando. Sem `atendePendente`, todos os canais vivos confirmaram (null = nada a mostrar).
 */
export function atenderNoCanal(
  ln: Pick<LinhaNaTela, "atendePendente" | "escolhido" | "canais"> | null | undefined,
  canal: CanalAtende,
): "ok" | "erro" | "aplicando" | null {
  if (!ln?.atendePendente || !ln.escolhido) return null;
  // a tela não confia na forma: um servidor de antes do campo não manda `canais`
  const c = (ln.canais as LinhaNaTela["canais"] | undefined)?.[canal];
  if (!c || c.agenteId !== ln.escolhido.agenteId) return "aplicando";
  if (c.estado === "confirmado") return "ok";
  // o `continua` do canal diz se o erro passa sozinho (P3-32); sem ele, o padrão do motivo
  return erroDoCanalContinua(c) ? "aplicando" : "erro";
}

/** Os canais em que o Atender do escolhido falhou de vez ("Telefone: não apontou para Vendas"). */
export function canaisSemAtender(
  ln: Pick<LinhaNaTela, "atendePendente" | "escolhido" | "canais"> | null | undefined,
): CanalAtende[] {
  return CANAIS_ATENDE.filter((k) => atenderNoCanal(ln, k) === "erro");
}

/**
 * Desvio 1 do PR 3: o "conferindo" do Atender sai da linha (o escolhido com `atendePendente`), e não
 * do `EstadoDoCanal` do contrato. O agente escolhido fica "conferindo" em cada canal até o canal
 * confirmar; o canal que falhou de vez guarda o estado lido e entra em `naoApontou`.
 */
export function comAtender(
  lista: AgenteNosCanaisTela[] | null,
  linha: Pick<EstadoLinhaTela, "situacao" | "linha"> | null,
): AgenteNosCanaisTela[] | null {
  const ln: LinhaNaTela | null | undefined = linha?.linha;
  if (!lista || linha?.situacao !== "ativa" || !ln?.atendePendente || !ln.escolhido) return lista;
  const id = ln.escolhido.agenteId;
  return lista.map((a) => {
    if (a.agenteId !== id) return a;
    // o gêmeo que não existe no telefone ("ausente", ou o "erro" sem prova) fica como foi lido: a
    // troca no número não o resolve, e o Ligar precisa dele para não oferecer o agente (P3-16, P3-34)
    const noCanal = (k: CanalAtende) =>
      a[k] === null || a[k] === "ausente" || (k === "telefone" && !a.gemeoExiste)
        ? a[k]
        : atenderNoCanal(ln, k) === "aplicando"
          ? "conferindo"
          : a[k];
    const naoApontou = CANAIS_ATENDE.filter(
      (k) => a[k] !== null && atenderNoCanal(ln, k) === "erro",
    );
    return {
      ...a,
      whatsapp: noCanal("whatsapp"),
      telefone: noCanal("telefone"),
      ...(naoApontou.length > 0 ? { naoApontou } : {}),
    };
  });
}

/**
 * P3-35: a consulta posta em dúvida (invalidada) até a releitura chegar, acompanhada pelo cache da
 * chave. A invalidação por cima de uma releitura em voo não muda a lista, o erro nem o "lendo", mas
 * chega à tela por aqui.
 */
function useInvalidada(chave: QueryKey): boolean {
  const qc = useQueryClient();
  const hash = hashKey(chave);
  const assinar = useCallback(
    (avisar: () => void) =>
      qc.getQueryCache().subscribe((ev) => {
        if (ev.query.queryHash === hash) avisar();
      }),
    [qc, hash],
  );
  const ler = useCallback(() => !!qc.getQueryCache().get(hash)?.state.isInvalidated, [qc, hash]);
  return useSyncExternalStore(assinar, ler, ler);
}

function useCanaisBanco(ativo: boolean): LeituraCanais {
  const servidor = useContext(ServidorTelefoneContexto);
  const qc = useQueryClient();
  const linha = useLinhaBanco().estado;
  // quando o número confirma (ou desiste), os canais releem: o estado do telefone pode ter mudado
  const aplicando = !!(linha?.situacao === "ativa" && linha.linha?.atendePendente);
  const antes = useRef(aplicando);
  useEffect(() => {
    if (antes.current && !aplicando)
      void qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.canais });
    antes.current = aplicando;
  }, [aplicando, qc]);
  const q = useQuery({
    queryKey: CHAVES_TELEFONE.canais,
    enabled: ativo,
    retry: false,
    // a falha (a do servidor, ou a chamada que lançou) vira o erro da query, que guarda a lista; a
    // indisponibilidade é a lista vazia (null), sem erro (P3-11)
    queryFn: async (): Promise<AgenteNosCanaisTela[] | null> => {
      const v: unknown = await servidor.agentesNosCanais();
      if (telefoneIndisponivel(v)) return null;
      const o = objeto(v);
      if (o?.["ok"] !== true || !Array.isArray(o["agentes"]))
        throw new Error(falhaDe<FalhaLinha>(v)?.erro ?? "erro_ao_ler");
      return (o["agentes"] as Record<string, unknown>[]).map((a) => {
        const telefone = canalDe(a["telefone"]);
        return {
          agenteId: String(a["agenteId"]),
          whatsapp: canalDe(a["whatsapp"]),
          telefone,
          erroTelefone: typeof a["erroTelefone"] === "string" ? a["erroTelefone"] : null,
          gemeoExiste: gemeoDe(telefone, a["gemeoExiste"]),
        };
      });
    },
  });
  const lista = useMemo(() => comAtender(q.data ?? null, linha), [q.data, linha]);
  const invalidada = useInvalidada(CHAVES_TELEFONE.canais);
  return {
    lista,
    lida: q.data !== undefined,
    erro: q.isError,
    lendo: q.isFetching,
    invalidada,
    ler: () => void q.refetch(),
  };
}

function useCanaisExemplo(ativo: boolean): LeituraCanais {
  const ex = useExemploOpcional();
  const estado = ex?.estado;
  const operar = ex?.acoes.telefone;
  const lista = useMemo(
    () =>
      estado && ativo
        ? comAtender(agentesNosCanaisExemplo(estado), estadoLinhaExemplo(estado, agoraExemplo(ex)))
        : null,
    [estado, ativo, ex],
  );
  const conferindo = !!lista?.some((a) => a.telefone === "conferindo");
  useEffect(() => {
    if (!conferindo || !operar) return;
    const t = setTimeout(() => operar({ tipo: "confirmarAtende" }), CONFIRMAR_ATENDE_MS);
    return () => clearTimeout(t);
  }, [conferindo, operar]);
  return useMemo(
    () => ({
      lista,
      lida: lista !== null,
      erro: false,
      lendo: false,
      invalidada: false,
      ler: () => {},
    }),
    [lista],
  );
}

const CANAIS = { banco: useCanaisBanco, exemplo: useCanaisExemplo } as const;

/** O estado de cada agente nos dois canais (sem lista, a aba mostra como hoje). */
export function useAgentesNosCanais(ativo: boolean): LeituraCanais {
  return CANAIS[useModoDados()](ativo);
}

/* ---------- a janela "Por telefone" do Ligar ---------- */

export type AgindoTelefone = "ligando" | "marcando" | "liberando" | null;

export type ResultadoLigarTela =
  { ok: true; ligacaoId: string } | FalhaLigarTelefone | TelefoneIndisponivel;
export type ResultadoMarcarTela =
  { ok: true; resultado: "marcada" | "ja_marcada" } | FalhaLigarTelefone | TelefoneIndisponivel;
export type ResultadoLiberarTela =
  { ok: true; resultado: "liberada" | "sem_oposicao" } | FalhaLinha | TelefoneIndisponivel;

export interface ControleLigarTelefone {
  /** O último estado lido nesta abertura (null = nenhum ainda). */
  estado: EstadoLigarTelefone | null;
  /**
   * O estado vale para discar: veio de uma leitura feita depois da última mudança desta abertura
   * (marcar, liberar, a recusa do Ligar). Até a releitura certa, nada disca (P3-2).
   */
  valido: boolean;
  /**
   * A marca (marcaDeTempo) do começo da última leitura válida (0 = nenhuma). A tentativa incerta só
   * se solta com uma leitura começada depois dela que mostre o destino livre (P3-3), e a que acabou
   * de sair, com uma leitura começada depois da resposta (P3-15).
   */
  lidoEm: number;
  /**
   * A marca do começo da leitura em voo, a da geração mais recente (0 = nenhuma em voo). A que
   * começou antes de uma resposta do Ligar não fala dela: a tela a troca por uma nova (P3-31).
   */
  lendoDesde: number;
  /** A última leitura falhou (com a frase do servidor): vale mais que o estado anterior. */
  falha: FalhaLigarTelefone | null;
  /**
   * O canal sumiu (o servidor respondeu indisponível, com o motivo): vale mais que o estado
   * anterior. null = disponível.
   */
  indisponivel: TelefoneIndisponivel | null;
  lendo: boolean;
  agindo: AgindoTelefone;
  ler: () => void;
  ligar(pedido: Omit<PedidoLigarTelefone, "conversaId">): Promise<ResultadoLigarTela>;
  marcar(numero: string): Promise<ResultadoMarcarTela>;
  liberar(numero: string): Promise<ResultadoLiberarTela>;
}

/** A frase da indisponibilidade: a das funções velhas (do servidor) ou a da linha fora do ar (P3-1). */
export function textoIndisponivel(v: TelefoneIndisponivel): string {
  return v.motivo === "funcoes_velhas"
    ? v.mensagem || MENSAGEM_FUNCOES_VELHAS
    : TEXTO_LINHA_INDISPONIVEL;
}

function resultadoLigar(v: unknown): ResultadoLigarTela {
  if (telefoneIndisponivel(v)) return indisponivelDe(v);
  const o = objeto(v);
  if (o?.["ok"] === true && typeof o["ligacaoId"] === "string")
    return { ok: true, ligacaoId: o["ligacaoId"] };
  return falhaDe<FalhaLigarTelefone>(v) ?? msgLigarTelefone.erroAoGravar();
}

function resultadoMarcar(v: unknown): ResultadoMarcarTela {
  if (telefoneIndisponivel(v)) return indisponivelDe(v);
  const o = objeto(v);
  if (o?.["ok"] === true && (o["resultado"] === "marcada" || o["resultado"] === "ja_marcada"))
    return { ok: true, resultado: o["resultado"] };
  return falhaDe<FalhaLigarTelefone>(v) ?? msgLigarTelefone.erroAoGravar();
}

function resultadoLiberar(v: unknown): ResultadoLiberarTela {
  if (telefoneIndisponivel(v)) return indisponivelDe(v);
  const o = objeto(v);
  if (o?.["ok"] === true && (o["resultado"] === "liberada" || o["resultado"] === "sem_oposicao"))
    return { ok: true, resultado: o["resultado"] };
  return falhaDe<FalhaLinha>(v) ?? msgLinha.erroAoGravar();
}

let ultimaMarca = 0;
/**
 * Uma marca de tempo que só cresce (o Date.now, ou 1 ms a mais quando repetiria): a ordem entre a
 * resposta de um pedido e a leitura que começa depois dela não depende de as duas caírem no mesmo
 * milissegundo (P3-15).
 */
export function marcaDeTempo(): number {
  ultimaMarca = Math.max(Date.now(), ultimaMarca + 1);
  return ultimaMarca;
}

function useLigarTelefoneBanco(conversaId: string, aberto: boolean): ControleLigarTelefone {
  const servidor = useContext(ServidorTelefoneContexto);
  const qc = useQueryClient();
  const [estado, setEstado] = useState<EstadoLigarTelefone | null>(null);
  const [valido, setValido] = useState(false);
  const [lidoEm, setLidoEm] = useState(0);
  const [lendoDesde, setLendoDesde] = useState(0);
  const [falha, setFalha] = useState<FalhaLigarTelefone | null>(null);
  const [indisponivel, setIndisponivel] = useState<TelefoneIndisponivel | null>(null);
  const [lendo, setLendo] = useState(false);
  const [agindo, setAgindo] = useState<AgindoTelefone>(null);
  // Cada leitura tem o seu número: só a última vale (a resposta atrasada de uma leitura anterior,
  // de outra conversa ou de antes de fechar, chega e não muda nada).
  const geracao = useRef(0);

  const ler = useCallback(() => {
    const g = ++geracao.current;
    // a marca é a do começo da leitura: a que começou antes de uma resposta não fala dela
    const inicio = marcaDeTempo();
    setLendo(true);
    setLendoDesde(inicio);
    setValido(false);
    void chamar(() => servidor.estadoLigar(conversaId)).then((v) => {
      if (g !== geracao.current) return;
      setLendo(false);
      setLendoDesde(0);
      if (telefoneIndisponivel(v)) {
        setFalha(null);
        setIndisponivel(indisponivelDe(v));
        return;
      }
      const o = objeto(v);
      const e = objeto(o?.["estado"]);
      if (o?.["ok"] === true && e && Array.isArray(e["numeros"])) {
        setEstado(e as unknown as EstadoLigarTelefone);
        setFalha(null);
        setIndisponivel(null);
        setValido(true);
        setLidoEm(inicio);
        return;
      }
      setIndisponivel(null);
      setFalha(falhaDe<FalhaLigarTelefone>(v) ?? msgLigarTelefone.erroAoLer());
    });
  }, [servidor, conversaId]);

  useEffect(() => {
    geracao.current++;
    setEstado(null);
    setValido(false);
    setLidoEm(0);
    setLendoDesde(0);
    setFalha(null);
    setIndisponivel(null);
    setAgindo(null);
    setLendo(false);
    if (aberto) ler();
  }, [aberto, conversaId, ler]);

  // P3-7: o motivo geral que vence sozinho (o horário, o limite do dia) relê na hora em que vence
  useReavaliar(aberto ? (estado?.reavaliarEm ?? null) : null, Date.now, ler);

  // Depois de mudar algo (ou de uma recusa), o estado lido é de antes: nada disca até reler.
  const depoisDeMudar = () => {
    setValido(false);
    ler();
  };

  return {
    estado,
    valido,
    lidoEm,
    lendoDesde,
    falha,
    indisponivel,
    lendo,
    agindo,
    ler,
    ligar: async (p) => {
      setAgindo("ligando");
      const r = resultadoLigar(await chamar(() => servidor.ligar({ ...p, conversaId })));
      setAgindo(null);
      // a recusa de última hora: o estado de agora mostra o motivo
      if (!r.ok) depoisDeMudar();
      // P3-16: o agente sem o gêmeo no telefone: a prontidão lida antes não vale mais
      if (!r.ok && "erro" in r && r.erro === "agente_indisponivel")
        void qc.resetQueries({ queryKey: CHAVES_TELEFONE.canais });
      return r;
    },
    marcar: async (numero) => {
      setAgindo("marcando");
      const r = resultadoMarcar(await chamar(() => servidor.marcarNaoLigar(conversaId, numero)));
      setAgindo(null);
      depoisDeMudar();
      void qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.oposicoes });
      return r;
    },
    liberar: async (numero) => {
      setAgindo("liberando");
      const r = resultadoLiberar(await chamar(() => servidor.liberar(numero)));
      setAgindo(null);
      depoisDeMudar();
      void qc.invalidateQueries({ queryKey: CHAVES_TELEFONE.oposicoes });
      return r;
    },
  };
}

function useLigarTelefoneExemplo(conversaId: string, aberto: boolean): ControleLigarTelefone {
  const ex = useExemploOpcional();
  const estadoBase = ex?.estado;
  const operar = ex?.acoes.telefone;
  const [agindo, setAgindo] = useState<AgindoTelefone>(null);
  // o "Conferir de novo" na demo: lê de novo na hora do relógio (o horário que passou)
  const [tique, setTique] = useState(0);
  // a demo lê na hora, do estado em memória: o estado vale sempre, e a leitura é a de agora
  const [lidoEm, setLidoEm] = useState(0);
  const estado = useMemo(() => {
    void tique;
    return estadoBase && aberto
      ? estadoLigarExemplo(estadoBase, conversaId, ehAdmin(estadoBase.eu), agoraExemplo(ex))
      : null;
  }, [estadoBase, conversaId, aberto, ex, tique]);
  useEffect(() => {
    setLidoEm(estado ? marcaDeTempo() : 0);
  }, [estado]);
  const agoraDemo = useCallback(() => Date.parse(agoraExemplo(ex)), [ex]);
  const reler = useCallback(() => setTique((n) => n + 1), []);
  useReavaliar(estado?.reavaliarEm ?? null, agoraDemo, reler);
  return {
    estado,
    valido: true,
    lidoEm,
    lendoDesde: 0,
    falha: null,
    indisponivel: operar ? null : TELEFONE_INDISPONIVEL,
    lendo: false,
    agindo,
    ler: () => setTique((n) => n + 1),
    ligar: async (p) => {
      if (!operar) return TELEFONE_INDISPONIVEL;
      setAgindo("ligando");
      const r = await devagar(operar({ tipo: "ligar", pedido: { ...p, conversaId } }), 600);
      setAgindo(null);
      if (r.ok) return { ok: true, ligacaoId: r.ligacaoId ?? "" };
      if (telefoneIndisponivel(r)) return indisponivelDe(r);
      return r as FalhaLigarTelefone;
    },
    marcar: async (numero) => {
      if (!operar) return TELEFONE_INDISPONIVEL;
      setAgindo("marcando");
      const r = await devagar(operar({ tipo: "marcarNaoLigar", conversaId, numero }));
      setAgindo(null);
      if (telefoneIndisponivel(r)) return indisponivelDe(r);
      if (r.ok)
        return { ok: true, resultado: r.resultado === "ja_marcada" ? "ja_marcada" : "marcada" };
      return r as FalhaLigarTelefone;
    },
    liberar: async (numero) => {
      if (!operar) return TELEFONE_INDISPONIVEL;
      setAgindo("liberando");
      const r = await devagar(operar({ tipo: "liberar", numero }));
      setAgindo(null);
      if (telefoneIndisponivel(r)) return indisponivelDe(r);
      if (r.ok)
        return { ok: true, resultado: r.resultado === "liberada" ? "liberada" : "sem_oposicao" };
      return r as FalhaLinha;
    },
  };
}

/** O maior atraso de um setTimeout (cerca de 24 dias): acima disso, ele dispara na hora. */
const MAIOR_ESPERA_MS = 2_147_483_647;

/**
 * Relê quando o motivo geral vence sozinho (`reavaliarEm`, P3-7), com um segundo de folga para o
 * servidor já ver a hora nova. `agora` é o relógio de quem lê (o da demo pode ser fixo).
 */
function useReavaliar(em: string | null, agora: () => number, reler: () => void): void {
  useEffect(() => {
    if (!em) return;
    const alvo = Date.parse(em);
    if (!Number.isFinite(alvo)) return;
    const falta = Math.max(alvo - agora() + 1000, 1000);
    if (falta > MAIOR_ESPERA_MS) return;
    const t = setTimeout(reler, falta);
    return () => clearTimeout(t);
  }, [em, agora, reler]);
}

const LIGAR = { banco: useLigarTelefoneBanco, exemplo: useLigarTelefoneExemplo } as const;

/** A janela "Por telefone": lê ao abrir (e depois de cada ação), liga, marca e libera. */
export function useLigarTelefone(conversaId: string, aberto: boolean): ControleLigarTelefone {
  return LIGAR[useModoDados()](conversaId, aberto);
}
