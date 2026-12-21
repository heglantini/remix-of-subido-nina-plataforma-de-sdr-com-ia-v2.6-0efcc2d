import {
  msgLigarTelefone,
  msgLinha,
  textoDaRecusa,
} from "@/features/mensageria/telefone/mensagens";
import { ehCanonico, numeroParaDiscar } from "@/features/mensageria/telefone/numero";
import {
  DESISTIR_IMPORTACAO_MS,
  FAIXA_HORARIO,
  FUNCOES_VELHAS,
  FAIXA_NOME_EMPRESA,
  FAIXA_TENTATIVAS,
  FAIXA_TETO_DIARIO,
  HORARIO_PADRAO,
  TENTATIVAS_PADRAO,
  TETO_DIARIO_PADRAO,
  type AgenteNosCanais,
  type AjustesLinha,
  type AvisoDeCriacao,
  type CanaisAtende,
  type EstadoLigarTelefone,
  type EstadoLinha,
  type FalhaLigarTelefone,
  type FalhaLinha,
  type FormularioLinha,
  type HorarioLinha,
  type ItemDiagnostico,
  type MotivoRecusaTelefone,
  type NumeroDoContato,
  type OposicaoNaTela,
  type OrigemOposicao,
  type PedidoAjustesLinha,
  type PedidoLigarTelefone,
  type PendenciaLinha,
  type PresetSip,
  type ProvedorLinha,
  type SituacaoLinha,
  type TelefoneIndisponivel,
} from "@/features/mensageria/telefone/tipos";

import { diaLocal } from "../comum/tempo";
import {
  aberturaSaida,
  conferirFormulario,
  desvioZadarma,
  digitosDaLinha,
  ehFixo,
  numeroFormatado,
} from "../ligacoes/formularioLinha";
import { erroDoCanalContinua, type LigacaoGuardada } from "../ligacoes/tipos";
import { numeroNoTesteExemplo } from "./modoTeste";
import { ehAdmin } from "./regras";
import type { EstadoBase, Membro } from "./tipos";

// A linha de telefone na demo (spec, seção 11.3): a mesma regra das funções de
// servidor, em memória. Começa sem linha (o "Ativar linha" cria a linha do formulário, que abre na
// Zadarma, o padrão da AL1); `comTelefoneExemplo` monta a linha de exemplo já ativa, uma Zadarma, com
// ligações por telefone e um número que pediu para não receber ligações (os testes e a bancada usam).
//
// A demo confere as mesmas recusas do servidor, inclusive o horário de ligar (no relógio da demo, o
// do ProvedorExemplo, que os testes e a bancada fixam) e o contato anterior (o lead que já escreveu
// ou completou uma ligação). Ela não fala com a ElevenLabs: a ativação e a desativação andam pelos
// passos com tempo de mentira (dados/telefone.ts).

/** O número fictício da linha de exemplo, no padrão de exemplo/dados.ts (11 9000x-xxxx). */
export const NUMERO_LINHA_EXEMPLO = "5511900000900";
export const ID_LINHA_EXEMPLO = "linha-exemplo-0001";
/** O nome que a Nina da demo fala (o mesmo das conversas do exemplo). */
export const EMPRESA_EXEMPLO = "Empresa Exemplo";

export interface LinhaExemplo {
  id: string;
  provedor: ProvedorLinha;
  preset: PresetSip | null;
  /** Só dígitos. */
  numero: string;
  situacao: SituacaoLinha;
  nomeEmpresa: string;
  ativadaEm: string | null;
  saidaLigada: boolean;
  tetoDiario: number;
  transferencia?: string | null;
  tentativasPorContato: number;
  horario: HorarioLinha;
  entradaSip: "acl" | "digest" | null;
  pendencias: PendenciaLinha[];
  abandonada?: boolean | undefined;
  /** importacao_incerta: quando a ativação começou a importar o número. */
  importandoEm?: string | null | undefined;
}

export interface OposicaoExemplo {
  /** Só dígitos. */
  numero: string;
  desde: string;
  origem: OrigemOposicao;
  situacao: "ativa" | "liberada";
}

/** O que a demo guarda do telefone. Ausente = sem linha e sem oposições. */
export interface TelefoneExemplo {
  linha: LinhaExemplo | null;
  oposicoes: OposicaoExemplo[];
  /** O aviso da Twilio depois de desativar (some na próxima ativação). */
  avisoTwilio?: boolean | undefined;
  /**
   * T31 e U7: simula as funções do servidor publicadas de antes da telefonia (o servidor responde
   * FUNCOES_VELHAS; a demo guarda aqui para mostrar o cartão nos testes e na bancada).
   */
  funcoesVelhas?: boolean | undefined;
  /** O agente que o número do telefone já confirmou como o que atende (U5 da revisão 3). */
  atendeConfirmado?: string | null | undefined;
  /**
   * O estado do canal telefone de cada agente na demo (o agente fora da lista está em dia; "ausente"
   * = sem o gêmeo no telefone, e o Ligar por telefone dele é recusado).
   */
  canalAgentes?: Record<string, "em_dia" | "atras" | "erro" | "ausente"> | undefined;
  /**
   * P2-2: o estado de cada canal na última reconciliação de quem atende, como o servidor grava.
   * Ausente = o do número confirmado (atendeConfirmado). A confirmação da demo o limpa, menos com um
   * erro que pede "Tentar de novo" (que não confirma sozinho).
   */
  canais?: CanaisAtende | undefined;
  /**
   * AA2: uma ligação da linha ficou aberta e não fecha: a desativação para com a pendência
   * ligacao_presa, e o "Tentar de novo" também, até a ligação fechar.
   */
  ligacaoPresa?: boolean | undefined;
  /**
   * AI3: a criação sem desfecho e as possíveis sobras depois de desistir, na forma do contrato
   * (`AvisoDeCriacao`): o nome do pedido e, só quando a lista do provedor a mostra, a marca e o
   * campo dela (AJ3). Com a linha em com_pendencias, ela leva também a pendência criacao_incerta.
   */
  criacaoIncerta?: (AvisoDeCriacao & { podeDesistir: boolean }) | undefined;
  sobras?: AvisoDeCriacao[] | undefined;
}

export type OperacaoTelefone =
  | { tipo: "ativar"; formulario: FormularioLinha }
  | { tipo: "desativar"; falhar?: boolean | undefined }
  | { tipo: "tentarDeNovo" }
  | { tipo: "desistir" }
  | { tipo: "jaApaguei" }
  | { tipo: "salvarAjustes"; pedido: PedidoAjustesLinha }
  | { tipo: "liberar"; numero: string }
  | { tipo: "marcarNaoLigar"; conversaId: string; numero: string }
  | { tipo: "ligar"; pedido: PedidoLigarTelefone }
  | { tipo: "concluir"; ligacaoId: string }
  | { tipo: "confirmarAtende" };

export type ResultadoTelefoneExemplo =
  | {
      ok: true;
      ligacaoId?: string | undefined;
      resultado?: "marcada" | "ja_marcada" | "liberada" | "sem_oposicao" | undefined;
      /** Nas ações da linha: o estado depois dela, como as funções de servidor devolvem (P3-5). */
      estado?: EstadoLinha | undefined;
    }
  | FalhaLinha
  | FalhaLigarTelefone
  | TelefoneIndisponivel;

const VAZIO: TelefoneExemplo = { linha: null, oposicoes: [] };

export function telefoneDe(estado: Pick<EstadoBase, "telefone">): TelefoneExemplo {
  return estado.telefone ?? VAZIO;
}

/** Só os dígitos de um número (com o 55 quando faltou). */
function digitos(n: string): string {
  return digitosDaLinha(n) ?? n.replace(/\D/g, "");
}

/** As ligações por telefone de saída feitas hoje (dia de São Paulo). */
function feitasHoje(estado: Pick<EstadoBase, "historicoLigacoes">, agora: string): number {
  const hoje = diaLocal(agora);
  return (estado.historicoLigacoes ?? []).filter(
    (l) => l.canal === "telefone" && l.direcao === "saida" && diaLocal(l.iniciadaEm) === hoje,
  ).length;
}

function requisitos(estado: Pick<EstadoBase, "chaves" | "configuracao">) {
  const kv = estado.chaves.find((k) => k.finalidade === "voz");
  return {
    chaveVoz: !!kv && kv.provedor === "elevenlabs" && kv.status === "ativa",
    vozEscolhida: !!estado.configuracao.voz_id,
  };
}

/** O estado do cartão, como estadoLinhaTelefone devolve (mais o campo local da edge, U7). */
export function estadoLinhaExemplo(
  estado: Pick<
    EstadoBase,
    "telefone" | "chaves" | "configuracao" | "historicoLigacoes" | "ligacaoAgentes"
  >,
  agora: string,
): EstadoLinha {
  const t = telefoneDe(estado);
  const req = requisitos(estado);
  const l = t.linha;
  if (!l) {
    return {
      situacao: req.chaveVoz && req.vozEscolhida ? "pronta" : "indisponivel",
      requisitos: req,
      linha: null,
      passo: null,
      pendencias: [],
      ...(t.avisoTwilio ? { avisoTwilio: true } : {}),
      ...(t.sobras?.length ? { sobras: t.sobras } : {}),
    };
  }
  const agentes = estado.ligacaoAgentes ?? [];
  // P3-6: o escolhido (o Atender, no banco) e o confirmado no número, que a demo confirma sozinha
  // uns segundos depois (confirmarAtende)
  const escolhido = agentes.find((a) => a.atende) ?? null;
  const confirmado = t.atendeConfirmado
    ? (agentes.find((a) => a.id === t.atendeConfirmado) ?? null)
    : null;
  const incerta = l.pendencias.includes("importacao_incerta");
  const desistirEm = l.importandoEm
    ? new Date(Date.parse(l.importandoEm) + DESISTIR_IMPORTACAO_MS).toISOString()
    : null;
  const podeDesistir = incerta && !!desistirEm && Date.parse(agora) >= Date.parse(desistirEm);
  return {
    situacao: l.situacao,
    requisitos: req,
    linha: {
      id: l.id,
      provedor: l.provedor,
      preset: l.preset,
      numero: numeroFormatado(l.numero),
      numeroDigitos: l.numero,
      nomeEmpresa: l.nomeEmpresa,
      ativadaEm: l.ativadaEm,
      atende: confirmado ? { agenteId: confirmado.id, nome: confirmado.nome } : null,
      escolhido: escolhido ? { agenteId: escolhido.id, nome: escolhido.nome } : null,
      atendePendente: atendePendenteExemplo(estado),
      canais: canaisExemplo(t, confirmado?.id ?? null, agora),
      hoje: { feitas: feitasHoje(estado, agora), teto: l.tetoDiario },
      saidaLigada: l.saidaLigada,
      horario: l.horario,
      ...(l.transferencia ? { transferencia: l.transferencia } : {}),
      tentativasPorContato: l.tentativasPorContato,
      reenvio: "ligado",
      desvioSip: l.preset === "zadarma" ? desvioZadarma(l.numero) : null,
      entradaSip: l.entradaSip,
    },
    passo: null,
    pendencias: l.pendencias,
    ...(l.abandonada ? { abandonada: true } : {}),
    ...(l.pendencias.includes("eleven_manual")
      ? {
          textoManual: `Apague por lá, à mão, o que tem o nome "Nina (telefone) ${l.id.slice(0, 8)}". Depois, clique em Já apaguei.`,
        }
      : {}),
    ...(incerta ? { podeDesistir } : {}),
    ...(incerta && desistirEm ? { desistirEm } : {}),
    ...(t.avisoTwilio ? { avisoTwilio: true } : {}),
    ...(t.criacaoIncerta ? { criacaoIncerta: t.criacaoIncerta } : {}),
    ...(t.sobras?.length ? { sobras: t.sobras } : {}),
  };
}

/** As oposições ativas, a mais nova primeiro (a lista dos Ajustes). */
export function oposicoesExemplo(estado: Pick<EstadoBase, "telefone">): OposicaoNaTela[] {
  return telefoneDe(estado)
    .oposicoes.filter((o) => o.situacao === "ativa")
    .sort((a, b) => b.desde.localeCompare(a.desde))
    .map((o) => ({
      numero: o.numero,
      formatado: numeroFormatado(o.numero),
      desde: o.desde,
      origem: o.origem,
    }));
}

/**
 * U5: o Atender mudou e o número ainda não confirmou o agente novo ("aplicando no número"). Na demo,
 * a confirmação chega sozinha uns segundos depois (confirmarAtende).
 */
export function atendePendenteExemplo(
  estado: Pick<EstadoBase, "telefone" | "ligacaoAgentes">,
): boolean {
  const t = telefoneDe(estado);
  if (t.linha?.situacao !== "ativa") return false;
  const atende = (estado.ligacaoAgentes ?? []).find((a) => a.atende)?.id ?? null;
  // P2-2: também com um canal gravado que ainda não confirmou o escolhido (o outro canal)
  const canalAberto = Object.values(t.canais ?? {}).some(
    (c) => c.estado !== "confirmado" || c.agenteId !== atende,
  );
  return (t.atendeConfirmado ?? null) !== atende || canalAberto;
}

/** Os canais de quem atende (P2-2): os gravados, senão o número confirmado no telefone. */
function canaisExemplo(t: TelefoneExemplo, confirmado: string | null, agora: string): CanaisAtende {
  if (t.canais) return t.canais;
  return confirmado
    ? {
        telefone: {
          estado: "confirmado",
          agenteId: confirmado,
          erro: null,
          continua: false,
          em: agora,
        },
      }
    : {};
}

/** Um canal com o erro que pede "Tentar de novo" para o agente escolhido (o que continua passa). */
function erroQueEspera(t: TelefoneExemplo, escolhido: string | null): boolean {
  return Object.values(t.canais ?? {}).some(
    (c) => c.estado === "erro" && !erroDoCanalContinua(c) && c.agenteId === escolhido,
  );
}

/**
 * O estado de cada agente nos dois canais (a aba Agentes). O `gemeoExiste` segue o servidor (P3-34):
 * na demo, o "erro" é o da atualização, com o gêmeo, e o "ausente" não tem gêmeo.
 */
export function agentesNosCanaisExemplo(
  estado: Pick<EstadoBase, "telefone" | "ligacoes" | "ligacaoAgentes">,
): AgenteNosCanais[] {
  const t = telefoneDe(estado);
  const linhaAtiva = t.linha?.situacao === "ativa";
  // o "conferindo" do Atender vem da linha, como no banco (dados/telefone.ts, comAtender)
  return (estado.ligacaoAgentes ?? []).map((a) => {
    const canal = t.canalAgentes?.[a.id] ?? "em_dia";
    return {
      agenteId: a.id,
      whatsapp: estado.ligacoes
        ? a.erroSincronia
          ? "erro"
          : a.atrasadoContexto
            ? "atras"
            : "em_dia"
        : null,
      telefone: linhaAtiva ? canal : null,
      erroTelefone:
        linhaAtiva && canal === "erro"
          ? "A ElevenLabs recusou a mudança do agente do telefone."
          : null,
      gemeoExiste: linhaAtiva && canal !== "ausente",
    };
  });
}

/** O "Conferir linha" da demo: tudo certo. */
export function diagnosticoExemplo(
  estado: Pick<EstadoBase, "telefone" | "historicoLigacoes" | "ligacaoAgentes">,
  agora: string,
): ItemDiagnostico[] {
  const l = telefoneDe(estado).linha;
  if (!l) return [];
  const atende = (estado.ligacaoAgentes ?? []).find((a) => a.atende)?.nome ?? "Nina";
  const aplicando = atendePendenteExemplo(estado);
  const itens: ItemDiagnostico[] = [
    { id: "funcoes", estado: "ok", texto: "As funções do servidor já têm a linha." },
    { id: "numero", estado: "ok", texto: "O número está na ElevenLabs e ligado à Nina." },
    aplicando
      ? { id: "atende", estado: "atencao", texto: `Aplicando ${atende} no número.` }
      : { id: "atende", estado: "ok", texto: `Quem atende no número: ${atende}.` },
  ];
  if (l.provedor === "sip")
    itens.push({
      id: "entrada_sip",
      estado: "ok",
      texto: "Só a operadora consegue chamar a Nina.",
    });
  itens.push(
    { id: "gemeos", estado: "ok", texto: "Os agentes do telefone estão em dia." },
    { id: "ferramentas", estado: "ok", texto: "As ferramentas da linha estão no lugar." },
    { id: "webhook", estado: "ok", texto: "O aviso de fim da ligação está ligado." },
    {
      id: "hoje",
      estado: "ok",
      texto: `Hoje: ${feitasHoje(estado, agora)} de ${l.tetoDiario} ligações de saída.`,
    },
    { id: "chave", estado: "ok", texto: "A chave da ElevenLabs está ativa." },
  );
  return itens;
}

/** Os números do contato da conversa (no exemplo, só o telefone do contato). */
function numerosDaConversa(
  estado: Pick<EstadoBase, "conversas" | "contatos" | "telefone">,
  conversaId: string,
): NumeroDoContato[] {
  const conversa = estado.conversas.find((c) => c.id === conversaId);
  const contato = conversa ? estado.contatos.find((c) => c.id === conversa.contato_id) : undefined;
  const valor = contato?.telefone ?? null;
  if (!valor) return [];
  // o telefone do exemplo é só dígitos com o 55: o "+" faz a leitura de numeroParaDiscar certa
  const r = numeroParaDiscar(valor.startsWith("+") ? valor : `+${valor.replace(/\D/g, "")}`);
  const d = r.ok ? r.digitos : null;
  const op = d
    ? telefoneDe(estado).oposicoes.find((o) => o.numero === d && o.situacao === "ativa")
    : undefined;
  return [
    {
      valor,
      discavel: r.ok ? r.discavel : null,
      formatado: d ? numeroFormatado(d) : valor,
      motivo: r.ok ? null : r.motivo,
      fixo: d ? ehFixo(d) : false,
      oposicao: op ? { desde: op.desde, origem: op.origem } : null,
      // P3-7: o que impede só este número (o formato ou o "não ligar"), como o servidor lê
      bloqueio: r.ok ? (op ? "nao_ligar" : null) : r.motivo,
    },
  ];
}

function emAndamento(l: LigacaoGuardada): boolean {
  return l.status === "em_andamento";
}

const HORA_SP = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Sao_Paulo",
  weekday: "short",
  hour: "numeric",
  hourCycle: "h23",
});

/** Dentro do horário de ligar (T10), no relógio de São Paulo; domingo, nunca. A regra do servidor. */
export function dentroDoHorarioExemplo(h: HorarioLinha, agora: string): boolean {
  const partes = HORA_SP.formatToParts(new Date(agora));
  const dia = partes.find((x) => x.type === "weekday")?.value;
  const hora = Number(partes.find((x) => x.type === "hour")?.value);
  if (!Number.isFinite(hora) || dia === "Sun") return false;
  const faixa = dia === "Sat" ? h.sabado : h.semana;
  return !!faixa && hora >= faixa.inicio && hora < faixa.fim;
}

/** O lead já falou com a empresa: escreveu na conversa ou completou uma ligação (seção 11.2). */
function temContatoAnterior(estado: EstadoBase, conversaId: string): boolean {
  if (estado.mensagens.some((m) => m.conversa_id === conversaId && m.direcao === "entrada"))
    return true;
  return (estado.historicoLigacoes ?? []).some(
    (x) => x.conversaId === conversaId && x.status === "concluida",
  );
}

/** A primeira recusa para ligar desta conversa para o número (null = pode). */
function recusaDoLigar(
  estado: EstadoBase,
  conversaId: string,
  numero: NumeroDoContato | null,
  agora: string,
): MotivoRecusaTelefone | null {
  const l = telefoneDe(estado).linha;
  if (!l || l.situacao !== "ativa") return "sem_linha";
  if (!l.saidaLigada) return "saida_desligada";
  const conversa = estado.conversas.find((c) => c.id === conversaId);
  if (!conversa) return "conversa_nao_encontrada";
  if (!numero) return "sem_numero";
  if (numero.motivo) return numero.motivo;
  if (numero.oposicao) return "nao_ligar";
  // o modo teste no telefone é do número discado (P3-7), não do contato
  if (
    estado.modoTeste?.ligado &&
    !(numero.discavel && numeroNoTesteExemplo(estado, numero.discavel.slice(1)))
  )
    return "fora_do_teste";
  if (!temContatoAnterior(estado, conversaId)) return "sem_contato_anterior";
  const daConversa = (estado.historicoLigacoes ?? []).filter((x) => x.conversaId === conversaId);
  if (daConversa.some(emAndamento)) return "ligacao_em_andamento";
  if (feitasHoje(estado, agora) >= l.tetoDiario) return "limite_da_linha";
  if (!dentroDoHorarioExemplo(l.horario, agora)) return "fora_do_horario";
  const desde = Date.parse(agora) - 24 * 3_600_000;
  const tentativas = (estado.historicoLigacoes ?? []).filter(
    (x) =>
      x.canal === "telefone" &&
      x.direcao === "saida" &&
      Date.parse(x.iniciadaEm) >= desde &&
      (x.conversaId === conversaId ||
        (!!numero.discavel && x.numeroExterno === numero.discavel.slice(1))),
  ).length;
  if (tentativas >= l.tentativasPorContato) return "limite_tentativas_contato";
  return null;
}

const HORA_MS = 3_600_000;

/** A próxima hora cheia em que `vale` passa a valer (até 8 dias), como o servidor (P3-7). */
function proximaHora(agora: string, vale: (iso: string) => boolean): string | null {
  const primeira = Math.floor(Date.parse(agora) / HORA_MS) * HORA_MS + HORA_MS;
  for (let i = 0; i < 24 * 8; i += 1) {
    const iso = new Date(primeira + i * HORA_MS).toISOString();
    if (vale(iso)) return iso;
  }
  return null;
}

/** A meia-noite de São Paulo (o "hoje" do teto da linha). */
function meiaNoiteSP(iso: string): boolean {
  return Number(HORA_SP.formatToParts(new Date(iso)).find((x) => x.type === "hour")?.value) === 0;
}

/**
 * P3-7: o motivo que vale para qualquer número (sem_linha, saida_desligada, limite_da_linha,
 * fora_do_horario) e quando ele vence sozinho, na ordem do servidor.
 */
function motivoGeralDoLigar(
  estado: EstadoBase,
  agora: string,
): { motivoGeral: MotivoRecusaTelefone | null; reavaliarEm: string | null } {
  const l = telefoneDe(estado).linha;
  if (!l || l.situacao !== "ativa") return { motivoGeral: "sem_linha", reavaliarEm: null };
  if (!l.saidaLigada) return { motivoGeral: "saida_desligada", reavaliarEm: null };
  if (feitasHoje(estado, agora) >= l.tetoDiario)
    return { motivoGeral: "limite_da_linha", reavaliarEm: proximaHora(agora, meiaNoiteSP) };
  if (!dentroDoHorarioExemplo(l.horario, agora))
    return {
      motivoGeral: "fora_do_horario",
      reavaliarEm: proximaHora(agora, (iso) => dentroDoHorarioExemplo(l.horario, iso)),
    };
  return { motivoGeral: null, reavaliarEm: null };
}

/**
 * O que a janela "Por telefone" lê (estadoLigarTelefone). O motivo geral e o bloqueio de cada número
 * seguem o servidor; o `motivo` do número padrão vai além dele (a demo também confere na leitura o
 * modo teste, o contato anterior, a ligação em andamento e as tentativas, que o servidor só confere
 * ao ligar), para a demo explicar o bloqueio antes do clique.
 */
export function estadoLigarExemplo(
  estado: EstadoBase,
  conversaId: string,
  admin: boolean,
  agora: string,
): EstadoLigarTelefone {
  const l = telefoneDe(estado).linha;
  const numeros = numerosDaConversa(estado, conversaId);
  const padrao = numeros.find((n) => n.discavel) ?? numeros[0] ?? null;
  const motivo = recusaDoLigar(estado, conversaId, padrao, agora);
  const { motivoGeral, reavaliarEm } = motivoGeralDoLigar(estado, agora);
  const horario = l?.horario ?? HORARIO_PADRAO;
  return {
    linhaAtiva: l?.situacao === "ativa",
    saidaLigada: !!l?.saidaLigada,
    numeros,
    motivo,
    motivoGeral,
    reavaliarEm,
    texto: motivo ? textoDaRecusa(motivo, dadosDaRecusa(l, padrao?.oposicao)) : null,
    hoje: { feitas: feitasHoje(estado, agora), teto: l?.tetoDiario ?? TETO_DIARIO_PADRAO },
    horario,
    podeLiberar: admin,
  };
}

/** Os dados que o texto da recusa usa, só os que existem. */
function dadosDaRecusa(l: LinhaExemplo | null, oposicao: NumeroDoContato["oposicao"] | undefined) {
  return {
    horario: l?.horario ?? HORARIO_PADRAO,
    ...(l ? { teto: l.tetoDiario, tentativas: l.tentativasPorContato } : {}),
    oposicao: oposicao ?? null,
  };
}

function comTelefone(estado: EstadoBase, t: TelefoneExemplo): EstadoBase {
  return { ...estado, telefone: t };
}

function faixa(v: number, f: { min: number; max: number }): boolean {
  return Number.isInteger(v) && v >= f.min && v <= f.max;
}

function horarioValido(h: HorarioLinha): boolean {
  const ok = (x: { inicio: number; fim: number }) =>
    faixa(x.inicio, FAIXA_HORARIO) && faixa(x.fim, FAIXA_HORARIO) && x.inicio < x.fim;
  return ok(h.semana) && (h.sabado === null || ok(h.sabado));
}

/**
 * Uma operação da linha na demo: a mesma regra das funções de servidor, contra o estado em memória.
 * Devolve o estado novo (o mesmo objeto quando nada mudou) e o resultado.
 */
export function operarTelefoneNoExemplo(
  estado: EstadoBase,
  op: OperacaoTelefone,
  eu: Membro,
  agora: string,
  novoId: () => string,
): { estado: EstadoBase; resultado: ResultadoTelefoneExemplo } {
  const r = operar(estado, op, eu, agora, novoId);
  // as ações da linha devolvem o estado de depois, como o servidor (P3-5)
  if (r.resultado.ok && ACOES_DA_LINHA.has(op.tipo))
    return { ...r, resultado: { ...r.resultado, estado: estadoLinhaExemplo(r.estado, agora) } };
  return r;
}

/** As operações que, no servidor, conferem as funções da edge (seção 12). */
const CONFEREM_A_EDGE = new Set<OperacaoTelefone["tipo"]>([
  "ativar",
  "tentarDeNovo",
  "salvarAjustes",
  "ligar",
]);

const ACOES_DA_LINHA = new Set<OperacaoTelefone["tipo"]>([
  "ativar",
  "desativar",
  "tentarDeNovo",
  "desistir",
  "jaApaguei",
  "salvarAjustes",
]);

function operar(
  estado: EstadoBase,
  op: OperacaoTelefone,
  eu: Membro,
  agora: string,
  novoId: () => string,
): { estado: EstadoBase; resultado: ResultadoTelefoneExemplo } {
  const t = telefoneDe(estado);
  const nada = (resultado: ResultadoTelefoneExemplo) => ({ estado, resultado });
  // AA2: a ligação presa que não fechou: nada sai, e a linha fica com a pendência
  const presa = (l: LinhaExemplo) => ({
    estado: comTelefone(estado, {
      ...t,
      linha: {
        ...l,
        situacao: "com_pendencias" as const,
        pendencias: [
          ...l.pendencias.filter((x) => x !== "ligacao_presa"),
          "ligacao_presa" as const,
        ],
      },
    }),
    resultado: msgLinha.ligacaoPresa() as ResultadoTelefoneExemplo,
  });
  const admin = ehAdmin(eu);
  const soAdmin = new Set<OperacaoTelefone["tipo"]>([
    "ativar",
    "desativar",
    "tentarDeNovo",
    "desistir",
    "jaApaguei",
    "salvarAjustes",
    "liberar",
  ]);
  if (soAdmin.has(op.tipo) && !admin) return nada(msgLinha.semAcesso());
  // T31: com as funções do servidor velhas, nada liga; a limpeza (desativar, desistir, "Já apaguei",
  // liberar e marcar) não confere a edge, como no servidor
  if (t.funcoesVelhas && CONFEREM_A_EDGE.has(op.tipo)) return nada(FUNCOES_VELHAS);

  switch (op.tipo) {
    case "ativar": {
      if (t.linha?.pendencias.includes("importacao_incerta")) return nada(msgLinha.comPendencias());
      const req = requisitos(estado);
      if (!req.chaveVoz) return nada(msgLinha.semChaveVoz());
      if (!req.vozEscolhida) return nada(msgLinha.semVoz());
      if (t.linha?.situacao === "com_pendencias")
        return nada(t.linha.abandonada ? msgLinha.ativacaoAbandonada() : msgLinha.comPendencias());
      if (t.linha) return nada(msgLinha.jaExiste());
      const falha = conferirFormulario(op.formulario);
      if (falha) return nada(falha);
      const f = op.formulario;
      const linha: LinhaExemplo = {
        id: ID_LINHA_EXEMPLO,
        provedor: f.provedor,
        preset: f.provedor === "sip" ? f.preset : null,
        numero: digitos(f.numero),
        situacao: "ativa",
        nomeEmpresa: f.nomeEmpresa.trim(),
        ativadaEm: agora,
        saidaLigada: true,
        tetoDiario: TETO_DIARIO_PADRAO,
        tentativasPorContato: TENTATIVAS_PADRAO,
        horario: HORARIO_PADRAO,
        entradaSip:
          f.provedor === "twilio"
            ? null
            : f.preset === "zadarma"
              ? "acl"
              : "acl" in f.sip.entrada
                ? "acl"
                : "digest",
        pendencias: [],
      };
      const atende = (estado.ligacaoAgentes ?? []).find((a) => a.atende)?.id ?? null;
      return {
        // a linha nova começa sem as sobras da anterior (no servidor, elas moram na linha)
        estado: comTelefone(estado, {
          ...t,
          linha,
          avisoTwilio: false,
          atendeConfirmado: atende,
          sobras: undefined,
        }),
        resultado: { ok: true },
      };
    }
    case "desativar": {
      const l = t.linha;
      if (!l) return nada(msgLinha.semLinha());
      if (l.pendencias.includes("importacao_incerta")) return nada(msgLinha.importacaoPendente());
      if (
        l.situacao === "ativa" &&
        (estado.historicoLigacoes ?? []).some((x) => x.canal === "telefone" && emAndamento(x))
      )
        return nada(msgLinha.emAndamento());
      if (t.ligacaoPresa) return presa(l);
      if (op.falhar && l.situacao === "ativa") {
        return {
          estado: comTelefone(estado, {
            ...t,
            linha: { ...l, situacao: "com_pendencias", pendencias: ["agente", "webhook"] },
          }),
          resultado: { ok: true },
        };
      }
      return {
        estado: comTelefone(estado, {
          ...t,
          linha: null,
          criacaoIncerta: undefined,
          avisoTwilio: l.provedor === "twilio",
        }),
        resultado: { ok: true },
      };
    }
    case "tentarDeNovo": {
      const l = t.linha;
      if (!l) return nada(msgLinha.semLinha());
      // a linha ativa: a reconciliação de quem atende (o número confirma o escolhido) e, com uma
      // criação incerta (P3-38), a busca pela marca, que na demo acha o recurso; a linha fica ativa
      if (l.situacao === "ativa") {
        const atende = (estado.ligacaoAgentes ?? []).find((a) => a.atende)?.id ?? null;
        return {
          estado: comTelefone(estado, {
            ...t,
            atendeConfirmado: atende,
            canais: undefined,
            criacaoIncerta: undefined,
          }),
          resultado: { ok: true },
        };
      }
      // AA2: a desativação parada pela ligação presa desativa de novo, se ela já fechou
      if (l.pendencias.includes("ligacao_presa") && t.ligacaoPresa) return presa(l);
      if (l.pendencias.includes("importacao_incerta")) {
        return {
          estado: comTelefone(estado, {
            ...t,
            linha: {
              ...l,
              situacao: "ativa",
              pendencias: [],
              importandoEm: null,
              abandonada: false,
            },
          }),
          resultado: { ok: true },
        };
      }
      // a desmontagem acha pela marca o recurso de uma criação incerta e o apaga junto
      return {
        estado: comTelefone(estado, {
          ...t,
          linha: null,
          criacaoIncerta: undefined,
          avisoTwilio: l.provedor === "twilio" && !l.abandonada,
        }),
        resultado: { ok: true },
      };
    }
    case "desistir": {
      const l = t.linha;
      if (!l) return nada(msgLinha.semLinha());
      // AI3: desistir da criação incerta tira a pendência e deixa o recurso como possível sobra,
      // com o que se sabia dele (o nome e a marca só quando vieram, AJ3). Antes de valer, o
      // servidor devolve a linha como está. P3-46: a linha fica na situação em que estava (a
      // desmontagem em com_pendencias segue para o Tentar de novo, que a termina)
      if (t.criacaoIncerta) {
        if (!t.criacaoIncerta.podeDesistir) return { estado, resultado: { ok: true } };
        const pendencias = l.pendencias.filter((p) => p !== "criacao_incerta");
        const { podeDesistir: _pode, ...sobra } = t.criacaoIncerta;
        return {
          estado: comTelefone(estado, {
            ...t,
            criacaoIncerta: undefined,
            sobras: [...(t.sobras ?? []), sobra],
            linha: { ...l, pendencias },
          }),
          resultado: { ok: true },
        };
      }
      const desde = l.importandoEm ? Date.parse(agora) - Date.parse(l.importandoEm) : 0;
      if (l.pendencias.includes("importacao_incerta") && desde < DESISTIR_IMPORTACAO_MS)
        return nada(msgLinha.cedoParaDesistir());
      return { estado: comTelefone(estado, { ...t, linha: null }), resultado: { ok: true } };
    }
    case "jaApaguei": {
      const l = t.linha;
      if (!l) return nada(msgLinha.semLinha());
      if (!l.pendencias.includes("eleven_manual")) return { estado, resultado: { ok: true } };
      // P3-46: com a criação ainda sem desfecho, a desmontagem não termina: só a limpeza à mão sai,
      // e a criação incerta fica para o Tentar de novo ou o Desistir
      if (t.criacaoIncerta) {
        return {
          estado: comTelefone(estado, {
            ...t,
            linha: { ...l, pendencias: l.pendencias.filter((p) => p !== "eleven_manual") },
          }),
          resultado: { ok: true },
        };
      }
      return { estado: comTelefone(estado, { ...t, linha: null }), resultado: { ok: true } };
    }
    case "salvarAjustes": {
      // P3-4: só os campos mudados, por cima do que está gravado, presos à linha aberta
      const l = t.linha;
      if (!l) return nada(msgLinha.semLinha());
      if (op.pedido.linhaId !== l.id) return nada(msgLinha.linhaMudou());
      const a: Partial<AjustesLinha> = op.pedido.campos;
      const nome = a.nomeEmpresa?.trim();
      if (
        nome !== undefined &&
        (nome.length < FAIXA_NOME_EMPRESA.min || nome.length > FAIXA_NOME_EMPRESA.max)
      )
        return nada(
          msgLinha.camposInvalidos("Escreva o nome da empresa, com até 60 letras.", "nomeEmpresa"),
        );
      if (
        (a.tetoDiario !== undefined && !faixa(a.tetoDiario, FAIXA_TETO_DIARIO)) ||
        (a.tentativasPorContato !== undefined && !faixa(a.tentativasPorContato, FAIXA_TENTATIVAS))
      )
        return nada(msgLinha.camposInvalidos("Confira os limites da linha."));
      if (a.horario !== undefined && !horarioValido(a.horario))
        return nada(
          msgLinha.camposInvalidos("O horário de ligar começa antes de terminar, entre 8h e 21h."),
        );
      return {
        estado: comTelefone(estado, {
          ...t,
          linha: {
            ...l,
            ...(nome !== undefined ? { nomeEmpresa: nome } : {}),
            ...(a.transferencia !== undefined ? { transferencia: a.transferencia } : {}),
            ...(a.saidaLigada !== undefined ? { saidaLigada: a.saidaLigada } : {}),
            ...(a.tetoDiario !== undefined ? { tetoDiario: a.tetoDiario } : {}),
            ...(a.tentativasPorContato !== undefined
              ? { tentativasPorContato: a.tentativasPorContato }
              : {}),
            ...(a.horario !== undefined ? { horario: a.horario } : {}),
          },
        }),
        resultado: { ok: true },
      };
    }
    case "liberar": {
      // como no servidor (liberarNumeroLogica): só a forma canônica, sem o "+"
      if (!ehCanonico(op.numero)) return nada(msgLinha.numeroInvalido());
      const d = op.numero;
      const achou = t.oposicoes.some((o) => o.numero === d && o.situacao === "ativa");
      if (!achou) return nada({ ok: true, resultado: "sem_oposicao" });
      return {
        estado: comTelefone(estado, {
          ...t,
          oposicoes: t.oposicoes.map((o) =>
            o.numero === d && o.situacao === "ativa" ? { ...o, situacao: "liberada" } : o,
          ),
        }),
        resultado: { ok: true, resultado: "liberada" },
      };
    }
    case "marcarNaoLigar": {
      const numeros = numerosDaConversa(estado, op.conversaId);
      const d = digitos(op.numero);
      if (!estado.conversas.some((c) => c.id === op.conversaId))
        return nada(msgLigarTelefone.recusa("conversa_nao_encontrada"));
      if (!numeros.some((n) => n.discavel === `+${d}`))
        return nada(msgLigarTelefone.recusa("numero_nao_e_do_contato"));
      if (t.oposicoes.some((o) => o.numero === d && o.situacao === "ativa"))
        return nada({ ok: true, resultado: "ja_marcada" });
      return {
        estado: comTelefone(estado, {
          ...t,
          oposicoes: [
            ...t.oposicoes,
            { numero: d, desde: agora, origem: "equipe", situacao: "ativa" },
          ],
        }),
        resultado: { ok: true, resultado: "marcada" },
      };
    }
    case "ligar": {
      const p = op.pedido;
      const numeros = numerosDaConversa(estado, p.conversaId);
      const numero = numeros.find((n) => n.discavel === p.numero) ?? null;
      if (!numero && numeros.length > 0 && telefoneDe(estado).linha?.situacao === "ativa")
        return nada(msgLigarTelefone.recusa("numero_nao_e_do_contato"));
      const l = t.linha;
      const motivo = recusaDoLigar(estado, p.conversaId, numero, agora);
      if (motivo) return nada(msgLigarTelefone.recusa(motivo, dadosDaRecusa(l, numero?.oposicao)));
      if ((p.objetivo ?? "").length > 500) return nada(msgLigarTelefone.objetivoGrande());
      const agentes = estado.ligacaoAgentes ?? [];
      const agente = p.agenteId
        ? agentes.find((a) => a.id === p.agenteId)
        : (agentes.find((a) => a.atende) ?? agentes[0]);
      // sem o gêmeo no telefone, o servidor recusa (o agente ainda não está pronto neste canal)
      if (!agente || t.canalAgentes?.[agente.id] === "ausente")
        return nada(msgLigarTelefone.recusa("agente_indisponivel"));
      const id = novoId();
      const nova: LigacaoGuardada = {
        id,
        conversaId: p.conversaId,
        agenteId: agente.id,
        direcao: "saida",
        status: "em_andamento",
        iniciadaEm: agora,
        encerradaEm: null,
        duracaoS: null,
        motivoFim: null,
        resumo: null,
        transcricao: [],
        passouEquipe: false,
        objetivo: p.objetivo?.trim() || null,
        canal: "telefone",
        numeroExterno: numero!.discavel!.slice(1),
      };
      return {
        estado: { ...estado, historicoLigacoes: [nova, ...(estado.historicoLigacoes ?? [])] },
        resultado: { ok: true, ligacaoId: id },
      };
    }
    case "concluir": {
      const lista = estado.historicoLigacoes ?? [];
      const x = lista.find((l) => l.id === op.ligacaoId);
      if (!x || x.status !== "em_andamento") return nada({ ok: true });
      const conversa = estado.conversas.find((c) => c.id === x.conversaId);
      const contato = conversa
        ? estado.contatos.find((c) => c.id === conversa.contato_id)
        : undefined;
      const primeiro = contato?.nome?.split(" ")[0] ?? null;
      const empresa = t.linha?.nomeEmpresa ?? EMPRESA_EXEMPLO;
      const fim = new Date(Date.parse(x.iniciadaEm) + 96_000).toISOString();
      const concluida: LigacaoGuardada = {
        ...x,
        status: "concluida",
        encerradaEm: Date.parse(agora) > Date.parse(fim) ? agora : fim,
        duracaoS: 96,
        motivoFim: "agent_ended",
        resumo: `${primeiro ?? "O contato"} atendeu a ligação pela linha de telefone. A Nina retomou o assunto da conversa e combinou o próximo passo por mensagem.`,
        transcricao: [
          { papel: "agente", texto: aberturaSaida(primeiro, empresa), segundos: 1 },
          { papel: "lead", texto: "Oi, Nina. Posso falar, sim.", segundos: 12 },
          {
            papel: "agente",
            texto:
              "Que bom! Vi que você pediu um orçamento. Posso te mandar os detalhes por mensagem?",
            segundos: 18,
          },
          { papel: "lead", texto: "Pode mandar. Obrigado!", segundos: 80 },
        ],
      };
      return {
        estado: { ...estado, historicoLigacoes: lista.map((l) => (l.id === x.id ? concluida : l)) },
        resultado: { ok: true },
      };
    }
    case "confirmarAtende": {
      const atende = (estado.ligacaoAgentes ?? []).find((a) => a.atende)?.id ?? null;
      // o erro de um canal espera o "Tentar de novo"; o que continua passa sozinho
      if (erroQueEspera(t, atende)) return nada({ ok: true });
      if ((t.atendeConfirmado ?? null) === atende && !t.canais) return nada({ ok: true });
      return {
        estado: comTelefone(estado, { ...t, atendeConfirmado: atende, canais: undefined }),
        resultado: { ok: true },
      };
    }
  }
}

/**
 * A linha de exemplo já ativa (spec 11.3): uma Zadarma (o tronco SIP com o preset, o padrão desde a
 * AL1, com a entrada pelos endereços da Zadarma) no número fictício, com duas ligações por
 * telefone no histórico (uma de saída concluída e uma recebida) e um número que pediu para não
 * receber ligações. A demo comum começa sem linha (o "Ativar linha" chega aqui pela gaveta); quem
 * monta a demo já com a linha passa `exemplo={() => comTelefoneExemplo(criarEstadoInicial(agora),
 * agora)}` ao LayoutExemplo (os testes e a bancada fazem assim).
 */
export function comTelefoneExemplo(
  base: EstadoBase,
  agora: Date,
  ajuste: Partial<TelefoneExemplo> = {},
): EstadoBase {
  const ms = agora.getTime();
  const iso = (minutosAtras: number) => new Date(ms - minutosAtras * 60_000).toISOString();
  const atende =
    (base.ligacaoAgentes ?? []).find((a) => a.atende) ?? base.ligacaoAgentes?.[0] ?? null;
  const conversa = (lead: string) => base.conversas.find((c) => c.id === `cv-${lead}`);
  const telefoneDoLead = (lead: string) => {
    const cv = conversa(lead);
    const ct = cv ? base.contatos.find((c) => c.id === cv.contato_id) : undefined;
    return ct?.telefone ?? null;
  };
  const novas: LigacaoGuardada[] = [];
  const ana = telefoneDoLead("ana");
  if (conversa("ana") && ana) {
    novas.push({
      id: "lg-tel-1",
      conversaId: "cv-ana",
      agenteId: atende?.id ?? null,
      direcao: "saida",
      status: "concluida",
      iniciadaEm: iso(50),
      encerradaEm: iso(48),
      duracaoS: 118,
      motivoFim: "agent_ended",
      resumo:
        "Ana Clara atendeu pela linha de telefone e confirmou a visita para medir o telhado na sexta.",
      transcricao: [
        { papel: "agente", texto: aberturaSaida("Ana Clara", EMPRESA_EXEMPLO), segundos: 1 },
        { papel: "lead", texto: "Oi, Nina! Posso falar, sim.", segundos: 14 },
        {
          papel: "agente",
          texto: "Combinado: visita na sexta às 10h para medir o telhado.",
          segundos: 110,
        },
      ],
      passouEquipe: false,
      objetivo: "Confirmar a visita técnica.",
      canal: "telefone",
      numeroExterno: ana,
    });
  }
  const diego = telefoneDoLead("diego");
  if (conversa("diego") && diego) {
    novas.push({
      id: "lg-tel-2",
      conversaId: "cv-diego",
      agenteId: atende?.id ?? null,
      direcao: "entrada",
      status: "concluida",
      iniciadaEm: iso(130),
      encerradaEm: iso(127),
      duracaoS: 162,
      motivoFim: "client_ended",
      resumo:
        "Diego ligou no número da empresa para saber o prazo de instalação. A Nina explicou e mandou o resumo por mensagem.",
      transcricao: [],
      passouEquipe: false,
      canal: "telefone",
      numeroExterno: diego,
    });
  }
  const linha: LinhaExemplo = {
    id: ID_LINHA_EXEMPLO,
    provedor: "sip",
    preset: "zadarma",
    numero: NUMERO_LINHA_EXEMPLO,
    situacao: "ativa",
    nomeEmpresa: EMPRESA_EXEMPLO,
    ativadaEm: new Date(ms - 6 * 86_400_000).toISOString(),
    saidaLigada: true,
    tetoDiario: TETO_DIARIO_PADRAO,
    tentativasPorContato: TENTATIVAS_PADRAO,
    horario: HORARIO_PADRAO,
    entradaSip: "acl",
    pendencias: [],
  };
  const marcos = telefoneDoLead("marcos");
  return {
    ...base,
    historicoLigacoes: [...novas, ...(base.historicoLigacoes ?? [])].sort((a, b) =>
      b.iniciadaEm.localeCompare(a.iniciadaEm),
    ),
    telefone: {
      linha,
      oposicoes: marcos
        ? [
            {
              numero: marcos,
              desde: new Date(ms - 2 * 86_400_000).toISOString(),
              origem: "voz",
              situacao: "ativa",
            },
          ]
        : [],
      atendeConfirmado: atende?.id ?? null,
      ...ajuste,
    },
  };
}
