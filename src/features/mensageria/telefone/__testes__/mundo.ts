// O banco e a Nina em memória para os testes da linha de telefone: os dublês de PortaBancoTelefone
// (com as regras da seção 7.0 e os retornos do SQL do PR 1) e de PortaNina, sobre um estado só (o
// "mundo"), que o teste lê e muda. Cada método passa por `ganchos` (para simular quem grava no
// meio) e por `falhas` (o banco fora). Só os testes importam daqui: um teste confere.
import type { ContextoUsuario } from "../../configuracao.server";
import { AGENTE_PADRAO, type LimitesLigacoes } from "../../ligacoes/tipos";
import type { ConexaoServidor, Identificador } from "../../nucleo/tipos";
import { dentroDoHorario, proximaHora } from "../horario";
import { ehCanonico, ehDoContato, numeroParaDiscar, telefoneCanonico } from "../numero";
import {
  type AgenteDaTela,
  type FimTelefone,
  type GemeoLido,
  type JanelaDoContato,
  type LigacaoNaRodada,
  type MarcaDeOposicao,
  type NumeroGuardado,
  type PortaBancoTelefone,
  type ResultadoDepois,
  type PortaNina,
  type PortasTelefone,
} from "../portas";
import {
  HORARIO_PADRAO,
  TENTATIVAS_PADRAO,
  TETO_DESATIVAR_MS,
  TETO_DIARIO_PADRAO,
  type LigacaoTelefone,
  type LinhaLida,
  type MarcaOposicao,
  type OposicaoLida,
  type SegredosLinha,
} from "../tipos";
import { provaDaJanelaMeta } from "../texto-depois.server";
import { elevenFalsa, type ElevenFalsa } from "./eleven";

export const REF = "abcdefghijklmnopqrst";
export const ADMIN = "aaaaaaaa-0000-4000-8000-000000000001";
export const ATENDENTE = "aaaaaaaa-0000-4000-8000-000000000002";
export const CTX = { supabase: {}, userId: "u" } as unknown as ContextoUsuario;

export type AgenteNoMundo = AgenteDaTela & {
  linhaIdExterno: string | null;
  linhaVersaoConfig: number;
  linhaSincronizadoEm: string | null;
  linhaErroSincronia: string | null;
  atualizadoEm: string;
};

export type LigacaoNoMundo = LigacaoTelefone & {
  encerradaEm: string | null;
  atualizadoEm: string;
  resumo: string | null;
  idChamada: string | null;
  textoConexaoId: string | null;
  textoNumero: string | null;
  motivoFim: string | null;
  /** O marco estável do fim (Y5): gravado na primeira vez que a ligação encerra. */
  marcoFimEm: string | null;
};

/** Uma rodada do worker, para o destino preso (W9): aberta enquanto não concluiu nem falhou. */
export type RodadaNoMundo = {
  aberta: boolean;
  presa: { conexaoId: string | null; numero: string | null } | null;
  /** A conversa da rodada: a janela da Meta da telefone_destino_autorizado (AB2) lê por ela. */
  conversaId?: string;
};

/** O prazo da decisão do texto dentro da telefone_pos_concluir (Y5). */
export const PRAZO_POS_MS = 30 * 60 * 1000;

/** O teto do marco do fim: o início mais 32 min (a ligacao_teto_canal do telefone). */
const TETO_MARCO_MS = 32 * 60 * 1000;

/** O número de fora do Brasil que a genérica guarda (o check ligacoes_numero_externo). */
const FORA_DO_BRASIL = /^[+][1-9][0-9]{7,14}$/;

export type ConversaNoMundo = {
  id: string;
  contatoId: string;
  nome: string | null;
  /** Os identificadores `telefone` da ficha. */
  numeros: string[];
  /**
   * P2-5 e P2-22: os identificadores `telefone` com a conexão de cada um (contato_identificadores.
   * conexao_id) e, para o AD2, quando cada um foi gravado (`em`; ausente = a ordem da lista, o
   * último mais recente). Ausente = os telefones de `destino`, sem conexão: o dublê nunca atribui
   * um identificador à conexão ativa (P2-22).
   */
  identificadores?: { valor: string; conexaoId: string | null; em?: string }[];
  /**
   * P2-5 (Y3 com o P1-9) e P2-22: as falas do lead com a conexão de cada uma. Ausente = nenhuma:
   * o `ultimaDoLeadEm` é de todas as conexões e não prova a janela de nenhuma. `numero` (v2.1, 9ª
   * revisão do Sol no PR #75): o autor gravado (a forma canônica; "" = sem um número só); ausente =
   * de antes da v2.1, conta para qualquer número.
   */
  falasDoLead?: { conexaoId: string | null; em: string; numero?: string }[];
  /**
   * P2-22: as ligações pelo WhatsApp da conversa, que abrem a janela como na base (a do lead mesmo
   * sem ser atendida, 0028; a da empresa só concluída, 0035), pelo início.
   */
  ligacoesWhatsapp?: {
    conexaoId: string;
    direcao: "entrada" | "saida";
    status: string;
    iniciadaEm: string;
    /**
     * O número da bolha da ligação: o autor da do lead (como em falasDoLead) e o número discado da
     * da empresa (10ª revisão do Sol no PR #75); ausente = sem número (de antes da v2.1).
     */
    numero?: string;
  }[];
  /** O contatos.telefone (Y10); ausente = nulo. */
  telefoneDoContato?: string | null;
  /** P2-4: os usuários da sessão que NÃO veem a conversa (a RLS); ausente = todos veem. */
  invisivelPara?: string[];
  modo: string;
  ultimaDoLeadEm: string | null;
  destino: Identificador[];
};

function uuid(n: number, prefixo = "00000000"): string {
  return `${prefixo}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function clonar<T>(v: T): T {
  return structuredClone(v);
}

export type Mundo = ReturnType<typeof criarMundo>;

export function criarMundo() {
  let seq = 0;
  const m = {
    agoraMs: Date.parse("2026-12-03T15:00:00.000Z"),
    seq: () => ++seq,
    agentes: [] as AgenteNoMundo[],
    ramalWeb: null as import("../tipos").RamalProtegido | null,
    linha: null as (LinhaLida & { segredos: SegredosLinha }) | null,
    ligacoes: [] as LigacaoNoMundo[],
    oposicoes: new Map<string, OposicaoLida>(),
    conversas: new Map<string, ConversaNoMundo>(),
    rodadas: new Map<string, RodadaNoMundo>(),
    admin: ADMIN as string | null,
    ativo: ADMIN as string | null,
    chave: "chave-voz" as string | null,
    voz: "voz-1" as string | null,
    contexto: {
      texto: "Somos a Loja Exemplo.",
      criadoEm: "2026-12-01T10:00:00.000Z" as string | null,
    },
    limites: { simultaneas: 2, porDia: 50, porContato: 3 } as LimitesLigacoes,
    nomeEmpresa: "Loja Exemplo" as string | null,
    ligacoesAtivas: false,
    /** O tronco da Meta vivo (P2-2): a conexão, o tronco e o espelho do agente nele. null = sem. */
    meta: null as { conexaoId: string; troncoId: string; agenteNoTronco: string | null } | null,
    modoTeste: false as boolean | null,
    listaTeste: [] as string[],
    conexao: null as ConexaoServidor | null,
    /**
     * P2-22: as outras conexões que ainda existem (não ativas). A janela da Meta vale por conexão
     * existente, ativa ou não (a telefone_janela_vale).
     */
    outrasConexoes: [] as { id: string; gateway: string }[],
    edgePronta: true,
    /** O que a leitura na hora vê (W6); null = o mesmo de edgePronta. */
    edgeNaHora: null as boolean | null,
    /** O que a leitura na hora só da nina-worker vê (o pós, seção 9.5); null = edgeNaHora. */
    workerNaHora: null as boolean | null,
    acordados: 0,
    /** Força a recusa da entrada, da saída ou do discar com este motivo. */
    recusaEntrada: null as string | null,
    recusaSaida: null as string | null,
    recusaDiscar: null as string | null,
    falhas: new Set<string>(),
    ganchos: {} as Record<string, (() => void | Promise<void>) | undefined>,
    chamadas: [] as string[],
  };
  const agoraIso = () => new Date(m.agoraMs).toISOString();

  /**
   * O marco do fim (Y5, a ligacao_encerrar do PR 1): o fim informado; sem ele, o início mais a
   * duração; sem os dois, agora. Fica entre o início e o menor de agora e do teto de 32 min.
   */
  function marcoDoFim(g: LigacaoNoMundo, fim: FimTelefone): string {
    const inicio = Date.parse(g.iniciadaEm);
    let v = fim.encerradaEm
      ? Date.parse(fim.encerradaEm)
      : fim.duracaoS !== null
        ? inicio + fim.duracaoS * 1000
        : m.agoraMs;
    if (!Number.isFinite(v)) v = m.agoraMs;
    v = Math.max(inicio, Math.min(v, m.agoraMs, inicio + TETO_MARCO_MS));
    return new Date(v).toISOString();
  }

  /**
   * As regras da reserva de saída (a telefone_iniciar_saida dublada), sem gravar nada: a reserva e
   * a prévia (P2-11) usam as mesmas. `agenteId` null = a prévia, que não confere o agente. O
   * `recusaSaida` vale para as duas; o `recusaDiscar` só para a prévia (na reserva, ele é do
   * podeDiscar). null = pode.
   */
  function motivoDaSaida(conversaId: string, numero: string, agenteId: string | null) {
    const l = m.linha;
    if (!ehCanonico(numero)) return "argumento_invalido";
    if (!l || l.situacao !== "ativa") return "sem_linha";
    if (!l.saidaLigada) return "saida_desligada";
    const conversa = m.conversas.get(conversaId);
    if (!conversa) return "conversa_nao_encontrada";
    // Y10, variante B (desvio 25 do PR 1): o contatos.telefone que não é cópia passa pela borda
    const valores: NumeroGuardado[] = conversa.numeros.map((valor) => ({
      valor,
      origem: "identificador",
    }));
    if (conversa.telefoneDoContato) {
      valores.push({ valor: conversa.telefoneDoContato, origem: "contato" });
    }
    if (!ehDoContato(numero, valores)) return "numero_nao_e_do_contato";
    if (oposicaoAtiva(numero)) return "nao_ligar";
    if (m.recusaSaida) return m.recusaSaida;
    if (agenteId !== null) {
      const agente = m.agentes.find((a) => a.id === agenteId);
      if (!agente || !agente.linhaIdExterno) return "agente_indisponivel";
    }
    if (m.ligacoes.some((g) => g.conversaId === conversaId && g.status === "em_andamento")) {
      return "ligacao_em_andamento";
    }
    const feitas = m.ligacoes.filter(
      (g) => g.linhaId === l.id && g.canal === "telefone" && g.direcao === "saida",
    ).length;
    if (feitas >= l.tetoDiario) return "limite_da_linha";
    // na reserva, o horário é do podeDiscar
    if (agenteId === null && !dentroDoHorario(l.horario, m.agoraMs)) return "fora_do_horario";
    if (agenteId === null && m.recusaDiscar) return m.recusaDiscar;
    return null;
  }

  async function passo(nome: string) {
    m.chamadas.push(nome);
    const g = m.ganchos[nome];
    if (g) {
      delete m.ganchos[nome];
      await g();
    }
    if (m.falhas.has(nome)) throw new Error("banco_fora");
  }

  function carimboDoBanco(anterior: string): string {
    const antes = Date.parse(anterior);
    const ms = Number.isFinite(antes) && m.agoraMs <= antes ? antes + 1 : m.agoraMs;
    return new Date(ms).toISOString();
  }

  function gemeoLido(a: AgenteNoMundo): GemeoLido {
    return {
      agenteId: a.id,
      linhaIdExterno: a.linhaIdExterno,
      linhaVersaoConfig: a.linhaVersaoConfig,
      linhaSincronizadoEm: a.linhaSincronizadoEm,
      linhaErroSincronia: a.linhaErroSincronia,
      atualizadoEm: a.atualizadoEm,
    };
  }

  function semSegredos(l: NonNullable<typeof m.linha>): LinhaLida {
    const { segredos: _s, ...resto } = l;
    return clonar(resto);
  }

  function oposicaoAtiva(numero: string): OposicaoLida | null {
    const o = m.oposicoes.get(numero);
    return o && o.situacao === "ativa" ? o : null;
  }

  function marcar(o: MarcaDeOposicao): MarcaOposicao {
    let numero: string | null;
    let ligacaoId: string | null = null;
    let desdeDaLigacao: string | null = null;
    if (o.origem === "voz") {
      const g = m.ligacoes.find((x) => x.id === o.ligacaoId && x.canal === "telefone");
      if (!g) return "ligacao_invalida";
      numero = telefoneCanonico(g.numeroExterno);
      ligacaoId = g.id;
      desdeDaLigacao = g.iniciadaEm;
    } else {
      if (o.membroId !== m.ativo && o.membroId !== m.admin) return "membro_invalido";
      // Y2: a equipe manda a forma canônica; o banco não converte
      if (!ehCanonico(o.numero)) return "argumento_invalido";
      numero = o.numero;
    }
    if (!numero) return "sem_numero";
    const atual = m.oposicoes.get(numero);
    if (atual?.situacao === "ativa") return "ja_marcada";
    if (
      atual?.situacao === "liberada" &&
      desdeDaLigacao &&
      atual.liberadoEm &&
      Date.parse(atual.liberadoEm) > Date.parse(desdeDaLigacao)
    ) {
      return "ignorada_liberada_depois";
    }
    m.oposicoes.set(numero, {
      numero,
      situacao: "ativa",
      desde: agoraIso(),
      origem: o.origem,
      ligacaoId,
      liberadoEm: null,
    });
    return "marcada";
  }

  /** Os identificadores `telefone` da ficha, com a conexão de cada um (P2-22: nada inferido). */
  function telefonesDa(
    c: ConversaNoMundo,
  ): { valor: string; conexaoId: string | null; em?: string }[] {
    return (
      c.identificadores ??
      c.destino
        .filter((d) => d.tipo === "telefone")
        .map((d) => ({ valor: d.valor, conexaoId: null }))
    );
  }

  /** A janela do contato por esta conexão (a porta janelaDoContato e a decisão dubladas). */
  function janelaDe(conversaId: string, conexaoId: string): JanelaDoContato {
    const c = m.conversas.get(conversaId);
    if (!c) return { telefones: [], falas: {}, ultimaSemAutorEm: null };
    // P2-22: a ligação pelo WhatsApp abre a janela pelo início (a do lead sempre; a da empresa só
    // concluída). v2.1: a fala e a ligação do lead contam pelo autor, e a da empresa atendida pelo
    // número discado (10ª revisão); as sem número, para qualquer número
    const abre = [
      ...(c.falasDoLead ?? [])
        .filter((f) => f.conexaoId === conexaoId)
        .map((f) => ({ autor: f.numero, em: f.em })),
      ...(c.ligacoesWhatsapp ?? [])
        .filter(
          (w) => w.conexaoId === conexaoId && (w.direcao === "entrada" || w.status === "concluida"),
        )
        .map((w) => ({ autor: w.numero, em: w.iniciadaEm })),
    ];
    const falas: Record<string, string> = {};
    let semAutor: string | null = null;
    for (const { autor, em } of abre) {
      if (autor === undefined) {
        if (semAutor === null || em > semAutor) semAutor = em;
      } else if (autor !== "" && (!Object.hasOwn(falas, autor) || em > falas[autor]!)) {
        falas[autor] = em;
      }
    }
    return {
      telefones: clonar(
        telefonesDa(c).map(({ valor, conexaoId: cx }) => ({ valor, conexaoId: cx })),
      ),
      falas,
      ultimaSemAutorEm: semAutor,
    };
  }

  /** A conexão que ainda existe (ativa ou não), com o gateway; null = apagada ou nula. */
  function conexaoExistente(id: string | null): { id: string; gateway: string } | null {
    if (!id) return null;
    if (m.conexao?.id === id) return { id, gateway: m.conexao.gateway };
    return m.outrasConexoes.find((c) => c.id === id) ?? null;
  }

  /**
   * A telefone_janela_vale (AB2, P2-22): fora da Meta, ou sem a conexão, vale; na Meta (a conexão
   * existente, ativa ou não), um só identificador `telefone` da ficha nela, igual ao número, e a
   * fala do lead ou a ligação pelo WhatsApp por ela nas últimas 24 h (desde a v2.1, a do lead só do
   * próprio número, pelo autor).
   */
  function janelaVale(conversaId: string | null, conexaoId: string | null, numero: string | null) {
    const cx = conexaoExistente(conexaoId);
    if (!cx || cx.gateway !== "meta") return true;
    if (!conversaId || !numero) return false;
    return provaDaJanelaMeta(janelaDe(conversaId, cx.id), cx.id, numero, m.agoraMs);
  }

  /**
   * A telefone_numero_no_teste (AA1 e Y10 B, P2-22): o número na lista pela forma canônica, ou o
   * contatos.telefone digitado da ficha (que não é cópia de um identificador), com os mesmos dígitos
   * de um número da lista e convertido para o número.
   */
  function noTeste(conversaId: string | null, numero: string | null): boolean {
    if (!numero) return false;
    if (m.listaTeste.some((n) => telefoneCanonico(n) === numero)) return true;
    const c = conversaId ? m.conversas.get(conversaId) : undefined;
    const digitado = c?.telefoneDoContato ?? null;
    if (!c || !digitado) return false;
    if (telefonesDa(c).some((t) => t.valor === digitado)) return false;
    const digitos = digitado.replace(/[^0-9]/g, "");
    const discavel = numeroParaDiscar(digitado);
    return m.listaTeste.includes(digitos) && discavel.ok && discavel.digitos === numero;
  }

  /**
   * AD2 (a 6ª coluna da telefone_destino_autorizado): o valor guardado do identificador `telefone`
   * da ficha com a forma canônica do número, o da conexão presa primeiro e, no empate, o mais
   * recente (P2-20). null = nenhum.
   */
  function destinoDe(conversaId: string | null, conexaoId: string | null, numero: string | null) {
    const c = conversaId ? m.conversas.get(conversaId) : undefined;
    if (!c || !numero) return null;
    const candidatos = telefonesDa(c)
      .map((t, i) => ({ ...t, i }))
      .filter((t) => telefoneCanonico(t.valor) === numero);
    candidatos.sort((a, b) => {
      const conexao = Number(b.conexaoId === conexaoId) - Number(a.conexaoId === conexaoId);
      if (conexao !== 0) return conexao;
      const em = (b.em ?? "").localeCompare(a.em ?? "");
      return em !== 0 ? em : b.i - a.i;
    });
    return candidatos[0]?.valor ?? null;
  }

  /** A decisão do texto da telefone_pos_concluir (o que a telefone_depois fazia), com o prazo. */

  function decidir(
    g: LigacaoNoMundo,
    textoDepois: boolean,
    conexaoId: string | null,
  ): ResultadoDepois {
    if (g.canal !== "telefone" || g.status !== "concluida" || g.passouEquipe) return "nao_elegivel";
    if (g.textoDepois !== null) return "ja_decidida";
    if (m.agoraMs - Date.parse(g.marcoFimEm ?? agoraIso()) > PRAZO_POS_MS) {
      g.textoDepois = false;
      return "prazo_vencido";
    }
    if (!textoDepois) {
      g.textoDepois = false;
      return "gravada";
    }
    if (!conexaoId || !m.conexao || m.conexao.id !== conexaoId) {
      g.textoDepois = false;
      return "conexao_invalida";
    }
    const numero = telefoneCanonico(g.numeroExterno);
    if (!numero) {
      g.textoDepois = false;
      return "gravada";
    }
    // AA1: o modo teste ligado e o número fora da lista (outro número da ficha não vale)
    if (m.modoTeste && !noTeste(g.conversaId, numero)) {
      g.textoDepois = false;
      return "fora_do_teste";
    }
    // P1-1 e P1-9 do PR 1: na Meta, a prova da janela desta conexão para o número da ligação
    if (!janelaVale(g.conversaId, conexaoId, numero)) {
      g.textoDepois = false;
      return "sem_janela";
    }
    g.textoDepois = true;
    g.textoConexaoId = conexaoId;
    g.textoNumero = numero;
    return m.conversas.get(g.conversaId)?.modo === "nina" ? "armada" : "gravada";
  }

  const banco: PortaBancoTelefone = {
    async lerLinha() {
      await passo("lerLinha");
      return m.linha ? semSegredos(m.linha) : null;
    },
    async lerLinhaPorId(id) {
      await passo("lerLinhaPorId");
      return m.linha && m.linha.id === id ? semSegredos(m.linha) : null;
    },
    async lerRamalWeb(id) {
      await passo("lerRamalWeb");
      return id === m.linha?.id && m.ramalWeb ? clonar(m.ramalWeb) : null;
    },
    async lerSegredosLinha(id) {
      await passo("lerSegredosLinha");
      return m.linha && m.linha.id === id
        ? { ...m.linha.segredos }
        : { ligacaoToken: null, ligacaoHmac: null };
    },
    async criarLinha(nova, token) {
      await passo("criarLinha");
      if (m.linha) return null;
      const id = uuid(m.seq(), "11111111");
      m.linha = {
        id,
        provedor: nova.provedor,
        preset: nova.preset,
        numero: nova.numero,
        idExterno: null,
        situacao: "ativando",
        nomeEmpresa: nova.nomeEmpresa,
        saidaLigada: true,
        tetoDiario: TETO_DIARIO_PADRAO,
        tentativasPorContato: TENTATIVAS_PADRAO,
        horario: clonar(HORARIO_PADRAO),
        parametros: clonar(nova.parametros),
        criadoPor: nova.criadoPor,
        criadoEm: agoraIso(),
        atualizadoEm: agoraIso(),
        segredos: { ligacaoToken: token, ligacaoHmac: null },
      };
      return { id };
    },
    async gravarLinha(id, parametros, seAtualizadaEm, extras) {
      await passo("gravarLinha");
      const l = m.linha;
      if (!l || l.id !== id || l.parametros.atualizadaEm !== seAtualizadaEm) return false;
      l.parametros = clonar(parametros);
      if (extras?.situacao) l.situacao = extras.situacao;
      if (extras?.idExterno !== undefined) l.idExterno = extras.idExterno;
      if (extras?.ramalWeb !== undefined) m.ramalWeb = clonar(extras.ramalWeb);
      if (extras?.ajustes) {
        const { transferencia, ...campos } = extras.ajustes;
        if (transferencia === null) delete l.segredos.destinoEquipe;
        else if (transferencia) l.segredos.destinoEquipe = transferencia;
        Object.assign(l, clonar(campos));
      }
      if (extras?.ligacaoHmac !== undefined) l.segredos.ligacaoHmac = extras.ligacaoHmac;
      l.atualizadoEm = agoraIso();
      return true;
    },
    async gravarAjustes(id, a) {
      await passo("gravarAjustes");
      const l = m.linha;
      if (!l || l.id !== id) return false;
      // só as colunas presentes (P3-4)
      if (a.nomeEmpresa !== undefined) l.nomeEmpresa = a.nomeEmpresa;
      if (a.saidaLigada !== undefined) l.saidaLigada = a.saidaLigada;
      if (a.tetoDiario !== undefined) l.tetoDiario = a.tetoDiario;
      if (a.tentativasPorContato !== undefined) l.tentativasPorContato = a.tentativasPorContato;
      if (a.horario !== undefined) l.horario = clonar(a.horario);
      l.atualizadoEm = agoraIso();
      return true;
    },
    async apagarLinha(id, seAtualizadaEm) {
      await passo("apagarLinha");
      const l = m.linha;
      if (!l || l.id !== id || l.parametros.atualizadaEm !== seAtualizadaEm) return false;
      m.ramalWeb = null;
      m.linha = null;
      for (const g of m.ligacoes) if (g.linhaId === id) g.linhaId = null;
      return true;
    },
    async desativarLinha(id, atualizadaEm) {
      await passo("desativarLinha");
      const l = m.linha;
      if (!l || l.id !== id) return "sem_linha";
      // P2-15: o carimbo de quem decidiu, conferido sob a trava, antes de tudo
      if (atualizadaEm !== null && atualizadaEm !== l.parametros.atualizadaEm) {
        return "linha_mudou";
      }
      if (l.parametros.importando) return "importacao_pendente";
      const emAndamento = m.ligacoes.some(
        (g) =>
          g.linhaId === id &&
          g.canal === "telefone" &&
          g.status === "em_andamento" &&
          m.agoraMs - Date.parse(g.iniciadaEm) < TETO_DESATIVAR_MS,
      );
      if (emAndamento) return "em_andamento";
      // AA2: a de qualquer idade segura a linha (sem ela, perderia a linha e o fechamento)
      const presa = m.ligacoes.some(
        (g) => g.linhaId === id && g.canal === "telefone" && g.status === "em_andamento",
      );
      if (presa) return "ligacao_presa";
      l.situacao = "desativando";
      l.parametros.atualizadaEm = carimboDoBanco(l.parametros.atualizadaEm);
      return "desativando";
    },
    async contarSaidasHoje(linhaId) {
      await passo("contarSaidasHoje");
      return m.ligacoes.filter(
        (g) => g.linhaId === linhaId && g.canal === "telefone" && g.direcao === "saida",
      ).length;
    },
    async ultimaLigacao(linhaId) {
      await passo("ultimaLigacao");
      const daLinha = m.ligacoes.filter((g) => g.linhaId === linhaId);
      const u = daLinha[daLinha.length - 1];
      return u ? { status: u.status, motivoFim: u.motivoFim, iniciadaEm: u.iniciadaEm } : null;
    },

    async listarGemeos() {
      await passo("listarGemeos");
      return m.agentes.map(gemeoLido);
    },
    async gemeoRegistrado(idExterno) {
      await passo("gemeoRegistrado");
      return m.agentes.some((a) => a.linhaIdExterno === idExterno);
    },
    async gravarGemeo(agenteId, s) {
      await passo("gravarGemeo");
      const a = m.agentes.find((x) => x.id === agenteId);
      if (!a) return false;
      if (s.seAtualizadoEm !== undefined && a.atualizadoEm !== s.seAtualizadoEm) return false;
      if (s.seLinhaIdExterno !== undefined && a.linhaIdExterno !== s.seLinhaIdExterno) return false;
      // P2-25: a linha que criou o gêmeo ainda existe e o tem em `criados`
      if (
        s.seDaLinha !== undefined &&
        (m.linha?.id !== s.seDaLinha ||
          !m.linha.parametros.criados.some((c) => c.tipo === "agente" && c.id === s.linhaIdExterno))
      ) {
        return false;
      }
      // P2-28: a situação e a vez da linha, na mesma escrita
      if (s.seVez !== undefined) {
        const v = m.linha?.parametros.reconciliando;
        if (
          !m.linha ||
          !s.seVez.situacoes.includes(m.linha.situacao) ||
          v?.dono !== s.seVez.dono ||
          !(Date.parse(v.ate) > m.agoraMs)
        ) {
          return false;
        }
      }
      if (s.linhaIdExterno !== undefined) a.linhaIdExterno = s.linhaIdExterno;
      if (s.linhaVersaoConfig !== undefined) a.linhaVersaoConfig = s.linhaVersaoConfig;
      if (s.linhaSincronizadoEm !== undefined) a.linhaSincronizadoEm = s.linhaSincronizadoEm;
      if (s.linhaErroSincronia !== undefined) a.linhaErroSincronia = s.linhaErroSincronia;
      a.atualizadoEm = carimboDoBanco(a.atualizadoEm);
      return true;
    },
    async apagarAgenteSemCanais(agenteId) {
      await passo("apagarAgenteSemCanais");
      const i = m.agentes.findIndex(
        (a) => a.id === agenteId && !a.atende && !a.idExterno && !a.linhaIdExterno,
      );
      if (i < 0) return false;
      m.agentes.splice(i, 1);
      return true;
    },
    async zerarGemeos(ids) {
      await passo("zerarGemeos");
      for (const a of m.agentes) {
        if (a.linhaIdExterno && ids.includes(a.linhaIdExterno)) {
          a.linhaIdExterno = null;
          a.linhaSincronizadoEm = null;
          a.linhaErroSincronia = null;
        }
      }
    },
    async soltarCanais(agenteId) {
      await passo("soltarCanais");
      const a = m.agentes.find((x) => x.id === agenteId);
      if (!a) return { motivo: "nao_encontrado", idExterno: null, linhaIdExterno: null };
      if (a.atende) return { motivo: "atende", idExterno: null, linhaIdExterno: null };
      const r = { motivo: null, idExterno: a.idExterno, linhaIdExterno: a.linhaIdExterno };
      a.idExterno = null;
      a.linhaIdExterno = null;
      return r;
    },

    async iniciarEntrada(e) {
      await passo("iniciarEntrada");
      // Y2: a vinculável só com o canônico; a genérica com o canônico, o "+" de fora ou nulo
      const numeroOk = e.vinculavel
        ? ehCanonico(e.numero)
        : e.numero === null || ehCanonico(e.numero) || FORA_DO_BRASIL.test(e.numero);
      if (!numeroOk || e.numero?.startsWith("+55")) {
        return {
          ligacaoId: null,
          conversaId: null,
          permitida: false,
          motivo: "argumento_invalido",
        };
      }
      const l = m.linha;
      if (!l || l.id !== e.linhaId || l.situacao !== "ativa") {
        return { ligacaoId: null, conversaId: null, permitida: false, motivo: "sem_linha" };
      }
      const ja = m.ligacoes.find((g) => g.idExterno === e.idExterno);
      if (ja) {
        return ja.canal === "telefone" && ja.linhaId === e.linhaId
          ? { ligacaoId: ja.id, conversaId: ja.conversaId, permitida: true, motivo: null }
          : {
              ligacaoId: null,
              conversaId: null,
              permitida: false,
              motivo: "ligacao_de_outro_canal",
            };
      }
      if (m.modoTeste) {
        const c = telefoneCanonico(e.numero);
        if (!c || !m.listaTeste.map((n) => telefoneCanonico(n)).includes(c)) {
          return { ligacaoId: null, conversaId: null, permitida: false, motivo: "fora_do_teste" };
        }
      }
      if (m.recusaEntrada) {
        return { ligacaoId: null, conversaId: null, permitida: false, motivo: m.recusaEntrada };
      }
      let conversa: ConversaNoMundo | undefined;
      if (e.vinculavel && e.numero) {
        const c = telefoneCanonico(e.numero);
        conversa = [...m.conversas.values()].find((cv) =>
          cv.numeros.some((n) => telefoneCanonico(n) === c),
        );
      }
      if (!conversa) {
        const n = m.seq();
        conversa = {
          id: uuid(n, "cccccccc"),
          contatoId: uuid(n, "dddddddd"),
          nome: e.vinculavel ? null : e.nome,
          numeros: e.vinculavel && e.numero ? [e.numero] : [],
          modo: "nina",
          ultimaDoLeadEm: null,
          destino: [],
        };
        m.conversas.set(conversa.id, conversa);
      }
      const lig: LigacaoNoMundo = {
        id: uuid(m.seq(), "eeeeeeee"),
        canal: "telefone",
        linhaId: e.linhaId,
        direcao: "entrada",
        idExterno: e.idExterno,
        conversaId: conversa.id,
        agenteId: e.agenteId,
        // Y2: a genérica só guarda o número de fora do Brasil (o E.164 com o "+"), para mostrar
        numeroExterno: e.vinculavel ? e.numero : e.numero?.startsWith("+") ? e.numero : null,
        status: "em_andamento",
        passouEquipe: false,
        textoDepois: null,
        iniciadaEm: agoraIso(),
        encerradaEm: null,
        atualizadoEm: agoraIso(),
        resumo: null,
        idChamada: e.idChamada,
        textoConexaoId: null,
        textoNumero: null,
        motivoFim: null,
        marcoFimEm: null,
      };
      m.ligacoes.push(lig);
      return { ligacaoId: lig.id, conversaId: conversa.id, permitida: true, motivo: null };
    },
    async iniciarSaida(s) {
      await passo("iniciarSaida");
      const recusa = (motivo: string) => ({
        ligacaoId: null,
        idExterno: null,
        permitida: false,
        motivo,
      });
      const l = m.linha;
      const motivo = motivoDaSaida(s.conversaId, s.numero, s.agenteId);
      if (motivo) return recusa(motivo);
      if (!l) return recusa("sem_linha");
      const id = uuid(m.seq(), "ffffffff");
      const lig: LigacaoNoMundo = {
        id,
        canal: "telefone",
        linhaId: l.id,
        direcao: "saida",
        idExterno: `saida-${id}`,
        conversaId: s.conversaId,
        agenteId: s.agenteId,
        numeroExterno: s.numero,
        status: "em_andamento",
        passouEquipe: false,
        textoDepois: null,
        iniciadaEm: agoraIso(),
        encerradaEm: null,
        atualizadoEm: agoraIso(),
        resumo: null,
        idChamada: null,
        textoConexaoId: null,
        textoNumero: null,
        motivoFim: null,
        marcoFimEm: null,
      };
      m.ligacoes.push(lig);
      return { ligacaoId: id, idExterno: lig.idExterno, permitida: true, motivo: null };
    },
    async saidaPrevia(conversaId, numero) {
      await passo("saidaPrevia");
      const motivo = motivoDaSaida(conversaId, numero, null);
      if (motivo === "ligacao_em_andamento") {
        const g = m.ligacoes.find(
          (x) => x.conversaId === conversaId && x.status === "em_andamento",
        );
        const fim = g ? Date.parse(g.iniciadaEm) + TETO_DESATIVAR_MS : null;
        return { motivo, reavaliarEm: fim ? new Date(fim).toISOString() : null };
      }
      if (motivo === "fora_do_horario") {
        const h = m.linha!.horario;
        return { motivo, reavaliarEm: proximaHora(m.agoraMs, (ms) => dentroDoHorario(h, ms)) };
      }
      return { motivo, reavaliarEm: null };
    },
    async podeDiscar(ligacaoId) {
      await passo("podeDiscar");
      const g = m.ligacoes.find((x) => x.id === ligacaoId);
      // a reserva sumida, de outro canal ou já confirmada (não é mais "saida-<uuid>")
      if (
        !g ||
        g.canal !== "telefone" ||
        g.direcao !== "saida" ||
        g.idExterno !== `saida-${g.id}`
      ) {
        return "ligacao_invalida";
      }
      if (g.status !== "em_andamento") return "reserva_fechada";
      const l = m.linha;
      if (!l || l.id !== g.linhaId || l.situacao !== "ativa") return "sem_linha";
      if (!l.saidaLigada) return "saida_desligada";
      if (g.numeroExterno && oposicaoAtiva(g.numeroExterno)) return "nao_ligar";
      // o modo teste no número discado e o horário de agora (como a telefone_pode_discar)
      if (m.modoTeste && !m.listaTeste.some((n) => telefoneCanonico(n) === g.numeroExterno)) {
        return "fora_do_teste";
      }
      if (!dentroDoHorario(l.horario, m.agoraMs)) return "fora_do_horario";
      return m.recusaDiscar;
    },
    async confirmarSaida(ligacaoId, linhaId, idExterno, idChamada) {
      await passo("confirmarSaida");
      const g = m.ligacoes.find((x) => x.id === ligacaoId);
      if (!g || g.canal !== "telefone" || g.linhaId !== linhaId) return false;
      if (!g.idExterno.startsWith("saida-") && g.idExterno !== idExterno) return false;
      g.idExterno = idExterno;
      g.idChamada = idChamada;
      return true;
    },
    async resumirPedido(id, linha, resumo) {
      await passo("resumirPedido");
      const lig = m.ligacoes.find((x) => x.id === id && x.linhaId === linha);
      if (lig?.passouEquipe && lig.status === "em_andamento" && !lig.resumo) lig.resumo = resumo;
    },
    async lerLigacao(id) {
      await passo("lerLigacao");
      const g = m.ligacoes.find((x) => x.id === id);
      return g ? ligacaoLida(g) : null;
    },
    async ligacoesEmAndamentoDaLinha(linhaId) {
      await passo("ligacoesEmAndamentoDaLinha");
      return m.ligacoes
        .filter(
          (g) => g.linhaId === linhaId && g.canal === "telefone" && g.status === "em_andamento",
        )
        .sort((a, b) => a.iniciadaEm.localeCompare(b.iniciadaEm))
        .map(ligacaoLida);
    },
    async lerLigacaoPorIdExterno(idExterno) {
      await passo("lerLigacaoPorIdExterno");
      const g = m.ligacoes.find((x) => x.idExterno === idExterno);
      return g ? ligacaoLida(g) : null;
    },
    async posConcluir(x) {
      await passo("posConcluir");
      if (!x.ligacaoId && !x.idExterno) throw new Error("ligacao_invalida");
      // o uuid é a identidade preferida (P1-4 do PR 1)
      const g = x.ligacaoId
        ? m.ligacoes.find((l) => l.id === x.ligacaoId)
        : m.ligacoes.find((l) => l.idExterno === x.idExterno);
      if (!g) return "nao_encontrada";
      // a busca e a trava da ligação são passos separados na RPC: o gancho "posConcluir:trava" roda
      // entre os dois (a confirmação ou a exclusão da linha que chegam no meio), sem contar chamada
      const naTrava = m.ganchos["posConcluir:trava"];
      if (naTrava) {
        delete m.ganchos["posConcluir:trava"];
        await naTrava();
      }
      // a linha nula só vale para a ligação que também não tem linha (AA2); a linha apagada no meio
      // deixa a ligação sem linha: outro canal, nada gravado (P1-13)
      if (g.canal !== "telefone" || g.linhaId !== x.linhaId) return "ligacao_de_outro_canal";
      // P1-15: só pelo id, o id relido com a trava tem de ser o da busca
      if (!x.ligacaoId && g.idExterno !== x.idExterno) return "id_divergente";
      // P1-10: com o uuid e o id, ainda provisória, grava o id; confirmada com outro, outro
      // provisório ou o id de outra ligação, id_divergente (nada gravado)
      if (x.ligacaoId && x.idExterno && g.idExterno !== x.idExterno) {
        const novoId = x.idExterno;
        if (
          g.idExterno !== `saida-${g.id}` ||
          novoId.startsWith("saida-") ||
          m.ligacoes.some((o) => o.idExterno === novoId && o.id !== g.id)
        ) {
          return "id_divergente";
        }
        g.idExterno = novoId;
      }
      // uma transação só: a oposição, o encerrar e a decisão (a falha acima não gravou nada)
      const oposicao = x.naoLigar ? marcar({ origem: "voz", ligacaoId: g.id }) : null;
      if (g.status === "em_andamento") {
        g.status = x.fim.status;
        g.motivoFim = x.fim.motivoFim;
        g.encerradaEm = x.fim.encerradaEm;
        g.resumo = x.fim.resumo;
        g.atualizadoEm = agoraIso();
        // o marco grava na primeira vez que encerra, e o reenvio não o move
        g.marcoFimEm ??= marcoDoFim(g, x.fim);
      }
      // a legada sem linha: a decisão é sempre false (AA2)
      const decisao = decidir(g, x.linhaId === null ? false : x.textoDepois, x.conexaoId);
      // com true, solta a bolha e chama a acordar_motor (depois do commit)
      if (decisao === "armada") m.acordados += 1;
      return { ligacaoId: g.id, conversaId: g.conversaId, oposicao, decisao };
    },
    async ligacoesNaRodada(ids) {
      await passo("ligacoesNaRodada");
      const r = new Map<string, LigacaoNaRodada>();
      for (const g of m.ligacoes) {
        if (ids.includes(g.idExterno))
          r.set(g.idExterno, {
            id: g.id,
            canal: g.canal,
            linhaId: g.linhaId,
            status: g.status,
            passouEquipe: g.passouEquipe,
            marcoFimEm: g.marcoFimEm,
            textoDepois: g.textoDepois,
            textoConexaoId: g.textoConexaoId,
            textoNumero: g.textoNumero,
          });
      }
      return r;
    },
    async prenderDestinoDaRodada(rodadaId, conexaoId, numero) {
      await passo("prenderDestinoDaRodada");
      // a conexão tem de existir (a RPC confere), e o número já chega na forma canônica (Y2)
      if (!conexaoId || !ehCanonico(numero) || m.conexao?.id !== conexaoId) {
        return "argumento_invalido";
      }
      const r = m.rodadas.get(rodadaId);
      if (!r || !r.aberta) return "rodada_invalida";
      if (!r.presa) {
        r.presa = { conexaoId, numero };
        return "presa";
      }
      return r.presa.conexaoId === conexaoId && r.presa.numero === numero
        ? "ja_presa"
        : "outro_destino";
    },
    async rodadaTemDestinoPreso(rodadaId) {
      await passo("rodadaTemDestinoPreso");
      // o mesmo `presa` da destinoAutorizadoDaRodada abaixo; a rodada que não existe não está presa
      return Boolean(m.rodadas.get(rodadaId)?.presa);
    },
    async destinoAutorizadoDaRodada(rodadaId) {
      await passo("destinoAutorizadoDaRodada");
      const r = m.rodadas.get(rodadaId);
      const presa = r?.presa ?? null;
      if (!presa) {
        return {
          presa: false,
          conexaoId: null,
          numero: null,
          podeReceber: null,
          motivo: null,
          destino: null,
        };
      }
      const conversaId = r?.conversaId ?? null;
      // AD2: o destino no mesmo snapshot da autorização
      const par = {
        presa: true,
        conexaoId: presa.conexaoId,
        numero: presa.numero,
        destino: destinoDe(conversaId, presa.conexaoId, presa.numero),
      };
      // AA1: lido a cada chamada; o modo teste desligado, ou o número preso na lista (Y10 B)
      if (m.modoTeste && !noTeste(conversaId, presa.numero)) {
        return { ...par, podeReceber: false, motivo: "fora_do_teste" };
      }
      // AB2 (a telefone_janela_vale, a mesma prova da telefone_depois): na conexão presa da Meta
      // que ainda existe, ativa ou não (P2-22), um só identificador da ficha nela, igual ao número,
      // e a fala do lead ou a ligação pelo WhatsApp por ela nas 24 h. A conexão apagada (ou de
      // outro gateway) não tem janela a conferir
      if (!janelaVale(conversaId, presa.conexaoId, presa.numero)) {
        return { ...par, podeReceber: false, motivo: "janela_fechada" };
      }
      return { ...par, podeReceber: true, motivo: null };
    },
    async atender(agenteId, revisao) {
      await passo("atender");
      const l = m.linha;
      if (!l) return "sem_linha";
      if (l.parametros.atualizadaEm !== revisao) return "revisao_mudou";
      const a = m.agentes.find((x) => x.id === agenteId);
      if (!a) return "agente_nao_encontrado";
      if (a.uso !== "receber") return "ativo_nao_atende";
      for (const x of m.agentes) x.atende = x.id === agenteId;
      l.parametros.atendePendente = true;
      l.parametros.atualizadaEm = carimboDoBanco(l.parametros.atualizadaEm);
      return "ok";
    },
    async marcarOposicao(o) {
      await passo("marcarOposicao");
      return marcar(o);
    },
    async liberarOposicao(numero, membroId) {
      await passo("liberarOposicao");
      if (!ehCanonico(numero)) return "argumento_invalido";
      if (membroId !== m.admin) return "membro_invalido";
      const o = m.oposicoes.get(numero);
      if (!o || o.situacao !== "ativa") return "sem_oposicao";
      o.situacao = "liberada";
      o.liberadoEm = agoraIso();
      return "liberada";
    },
    async listarOposicoes() {
      await passo("listarOposicoes");
      return [...m.oposicoes.values()].filter((o) => o.situacao === "ativa").map(clonar);
    },
    async inicioEsperaRamal(id) {
      const g = m.ligacoes.find((x) => x.id === id);
      return g?.passouEquipe && g.status === "em_andamento" ? agoraIso() : null;
    },
    async revisaoTransferencia(linhaId, ligacaoId, conversaId) {
      await passo("revisaoTransferencia");
      const ligacao = m.ligacoes.find((l) => l.id === ligacaoId);
      return JSON.stringify([
        m.modoTeste,
        m.linha?.id === linhaId && m.linha.parametros.atualizadaEm,
        m.linha?.situacao,
        ligacao?.status,
        ligacao?.passouEquipe,
        m.conversas.get(conversaId)?.modo,
      ]);
    },
    async oposicoesDe(numeros) {
      await passo("oposicoesDe");
      const r = new Map<string, OposicaoLida>();
      for (const n of numeros) {
        const o = oposicaoAtiva(n);
        if (o) r.set(n, clonar(o));
      }
      return r;
    },
  };

  function ligacaoLida(g: LigacaoNoMundo): LigacaoTelefone {
    return {
      id: g.id,
      canal: g.canal,
      linhaId: g.linhaId,
      direcao: g.direcao,
      idExterno: g.idExterno,
      conversaId: g.conversaId,
      agenteId: g.agenteId,
      numeroExterno: g.numeroExterno,
      status: g.status,
      passouEquipe: g.passouEquipe,
      textoDepois: g.textoDepois,
      iniciadaEm: g.iniciadaEm,
    };
  }

  function agenteDaTela(a: AgenteNoMundo): AgenteDaTela {
    const {
      linhaIdExterno: _1,
      linhaVersaoConfig: _2,
      linhaSincronizadoEm: _3,
      linhaErroSincronia: _4,
      atualizadoEm: _5,
      ...resto
    } = a;
    return clonar(resto);
  }

  const nina: PortaNina = {
    async chaveDaVoz() {
      await passo("chaveDaVoz");
      return m.chave;
    },
    async chaveDaVozAtiva() {
      await passo("chaveDaVozAtiva");
      return !!m.chave;
    },
    async vozPadrao() {
      await passo("vozPadrao");
      return m.voz;
    },
    async contexto() {
      await passo("contexto");
      return { ...m.contexto };
    },
    async limites() {
      await passo("limites");
      return { ...m.limites };
    },
    async ligacoesAtivas() {
      await passo("ligacoesAtivas");
      return m.ligacoesAtivas;
    },
    async canalMeta() {
      await passo("canalMeta");
      return m.meta ? { conexaoId: m.meta.conexaoId, troncoId: m.meta.troncoId } : null;
    },
    async espelharMeta(conexaoId, troncoId, agenteEleven) {
      await passo("espelharMeta");
      if (!m.meta || m.meta.conexaoId !== conexaoId) return true;
      // AE1: o espelho é do tronco que o GET leu; outro tronco não ganha o espelho
      if (m.meta.troncoId !== troncoId) return false;
      m.meta.agenteNoTronco = agenteEleven;
      return true;
    },
    async listarAgentes() {
      await passo("listarAgentes");
      return m.agentes.map(agenteDaTela);
    },
    async garantirAgenteQueAtende() {
      await passo("garantirAgenteQueAtende");
      const ja = m.agentes.find((a) => a.atende);
      if (ja) return agenteDaTela(ja);
      const primeiro = m.agentes.find((a) => a.uso === "receber");
      if (primeiro) {
        primeiro.atende = true;
        return agenteDaTela(primeiro);
      }
      const novo = adicionarAgente(m, { atende: true });
      return agenteDaTela(novo);
    },
    async nomeDaEmpresa() {
      await passo("nomeDaEmpresa");
      return m.nomeEmpresa;
    },
    async lead(conversaId) {
      await passo("lead");
      const c = m.conversas.get(conversaId);
      return { nome: c?.nome ?? null, texto: c?.nome ? `Nome: ${c.nome}` : "" };
    },
    async primeiroNome(conversaId) {
      await passo("primeiroNome");
      return m.conversas.get(conversaId)?.nome ?? null;
    },
    async modoDaConversa(conversaId) {
      await passo("modoDaConversa");
      return m.conversas.get(conversaId)?.modo ?? null;
    },
    async modoTeste() {
      await passo("modoTeste");
      return m.modoTeste;
    },
    async encerrar(idExterno, fim: FimTelefone) {
      await passo("encerrar");
      const g = m.ligacoes.find((x) => x.idExterno === idExterno);
      if (!g) return null;
      if (g.status === "em_andamento") {
        g.status = fim.status;
        g.motivoFim = fim.motivoFim;
        g.encerradaEm = fim.encerradaEm;
        g.resumo = fim.resumo;
        g.atualizadoEm = agoraIso();
        g.marcoFimEm ??= marcoDoFim(g, fim);
      }
      return { ligacaoId: g.id, conversaId: g.conversaId };
    },
    async passarParaEquipe(ligacaoId) {
      // como a ligacao_passar_para_equipe (0024): a ligação que sumiu lança; a que já passou dá
      // false; senão grava a passagem, e só a conversa que estava com a Nina dá true (a que já
      // estava com a equipe também dá false, com a passagem gravada)
      await passo("passarParaEquipe");
      const g = m.ligacoes.find((x) => x.id === ligacaoId);
      if (!g) throw new Error("ligacao_nao_encontrada");
      if (g.passouEquipe) return false;
      g.passouEquipe = true;
      const c = m.conversas.get(g.conversaId);
      if (!c || c.modo !== "nina") return false;
      c.modo = "humano";
      return true;
    },
    async acordar() {
      await passo("acordar");
      m.acordados += 1;
    },
    async membroAdmin() {
      await passo("membroAdmin");
      return m.admin;
    },
    async atendenteAtivo(id) {
      await passo("atendenteAtivo");
      return m.ativo === id;
    },
    async membroAtivo() {
      await passo("membroAtivo");
      return m.ativo;
    },
    async numerosDoContato(ctx, conversaId) {
      await passo("numerosDoContato");
      const c = m.conversas.get(conversaId);
      // P2-4: a leitura com a sessão; a conversa que ela não vê não existe para ela
      if (!c || c.invisivelPara?.includes(ctx.userId)) return null;
      const valores: NumeroGuardado[] = c.numeros.map((valor) => ({
        valor,
        origem: "identificador",
      }));
      if (c.telefoneDoContato) valores.push({ valor: c.telefoneDoContato, origem: "contato" });
      return { contatoId: c.contatoId, nome: c.nome, valores };
    },
    async conexaoAtiva() {
      await passo("conexaoAtiva");
      return m.conexao ? clonar(m.conexao) : null;
    },
    async janelaDoContato(conversaId, conexaoId) {
      await passo("janelaDoContato");
      return janelaDe(conversaId, conexaoId);
    },
    async destinoDoContato(conversaId) {
      await passo("destinoDoContato");
      return clonar(m.conversas.get(conversaId)?.destino ?? []);
    },
  };

  return Object.assign(m, { banco, nina });
}

/** Uma ligação por telefone no mundo, com o que o teste mudar. */
export function novaLigacao(m: Mundo, g: Partial<LigacaoNoMundo> = {}): LigacaoNoMundo {
  const agora = new Date(m.agoraMs).toISOString();
  const lig: LigacaoNoMundo = {
    id: uuid(m.seq(), "eeeeeeee"),
    canal: "telefone",
    linhaId: m.linha?.id ?? null,
    direcao: "entrada",
    idExterno: `conv_${m.seq()}`,
    conversaId: uuid(m.seq(), "cccccccc"),
    agenteId: null,
    numeroExterno: null,
    status: "em_andamento",
    passouEquipe: false,
    textoDepois: null,
    iniciadaEm: agora,
    encerradaEm: null,
    atualizadoEm: agora,
    resumo: null,
    idChamada: null,
    textoConexaoId: null,
    textoNumero: null,
    motivoFim: null,
    marcoFimEm: null,
    ...g,
  };
  m.ligacoes.push(lig);
  return lig;
}

/** Um agente de voz no mundo (o "Nina" padrão, com o que o teste mudar). */
export function adicionarAgente(
  m: { seq: () => number; agoraMs: number; agentes: AgenteNoMundo[] },
  a: Partial<AgenteNoMundo> = {},
): AgenteNoMundo {
  const n = m.seq();
  const novo: AgenteNoMundo = {
    ...AGENTE_PADRAO,
    id: uuid(n, "aaaabbbb"),
    atende: false,
    idExterno: null,
    versaoConfig: 0,
    sincronizadoEm: null,
    erroSincronia: null,
    linhaIdExterno: null,
    linhaVersaoConfig: 0,
    linhaSincronizadoEm: null,
    linhaErroSincronia: null,
    atualizadoEm: new Date(m.agoraMs).toISOString(),
    ...a,
  };
  m.agentes.push(novo);
  return novo;
}

/** As portas sobre o mundo e a ElevenLabs falsa. */
export function portasDoMundo(
  m: ReturnType<typeof criarMundo>,
  eleven: ElevenFalsa = elevenFalsa(),
): PortasTelefone {
  return {
    banco: m.banco,
    nina: m.nina,
    http: { fetch: eleven.fetch, prazoMs: 1000 },
    ref: REF,
    agoraMs: () => m.agoraMs,
    edgePronta: async (o) => {
      const so = o?.funcoes ? `:${o.funcoes.join(",")}` : "";
      m.chamadas.push((o?.naHora ? "edgePronta:naHora" : "edgePronta") + so);
      if (o?.funcoes && o.funcoes.length === 1 && o.funcoes[0] === "nina-worker") {
        return m.workerNaHora ?? m.edgeNaHora ?? m.edgePronta;
      }
      return o?.naHora ? (m.edgeNaHora ?? m.edgePronta) : m.edgePronta;
    },
  };
}

/** O mundo, a ElevenLabs falsa e as portas, prontos. */
export function cenario() {
  const mundo = criarMundo();
  const eleven = elevenFalsa();
  return { mundo, eleven, portas: portasDoMundo(mundo, eleven) };
}
