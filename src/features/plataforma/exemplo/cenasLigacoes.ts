import { IDS, criarEstadoInicial } from "./dados";
import type { ChaveIA, EstadoBase } from "./tipos";

// As contas de mentira do assistente "Configurar ligações" (ligacoes/assistente/): cada cena é um
// ponto de partida diferente, para ver o assistente sem servidor. Só a bancada das fotos usa (o
// LayoutExemplo recebe o estado pelo `exemplo`), com a cena pedida em `?__cena=`, que ela grava na
// aba; o app de verdade não lê nada disto.

/**
 * A cena de exemplo (`?__cena=sem-limite`):
 *   meta          WhatsApp oficial da Meta com o limite de 2.000: os dois tipos marcados
 *   sem-limite    Meta oficial sem o limite de 2.000: só o telefone
 *   outro         outra conexão de WhatsApp (Evolution): só o telefone
 *   sem-voz       Meta oficial, sem a chave da ElevenLabs e sem voz: o assistente resolve antes
 *   whatsapp      as ligações pelo WhatsApp já ativas: o assistente oferece o telefone
 */
export type CenaAssistente = "meta" | "sem-limite" | "outro" | "sem-voz" | "whatsapp";

export const CENAS_ASSISTENTE: readonly CenaAssistente[] = [
  "meta",
  "sem-limite",
  "outro",
  "sem-voz",
  "whatsapp",
];

/** A chave da aba onde a bancada grava a cena. */
export const CHAVE_CENA_ASSISTENTE = "nina:ligacoes:cena";

export function lerCenaAssistente(): CenaAssistente | null {
  try {
    const v =
      typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(CHAVE_CENA_ASSISTENTE);
    return CENAS_ASSISTENTE.includes(v as CenaAssistente) ? (v as CenaAssistente) : null;
  } catch {
    return null;
  }
}

function chaveDaVoz(iso: string): ChaveIA {
  return {
    id: "ch-voz",
    finalidade: "voz",
    provedor: "elevenlabs",
    modelo: "",
    status: "ativa",
    ultimos4: "EL11",
    ultimo_erro: null,
    validada_em: iso,
    atualizada_em: iso,
    atualizada_por: IDS.voce,
  };
}

/** O estado do exemplo de uma cena do assistente. */
export function cenaLigacoesExemplo(cena: CenaAssistente, agora: Date): EstadoBase {
  const base = criarEstadoInicial(agora);
  const iso = agora.toISOString();
  const semVoz = cena === "sem-voz";
  const meta = cena !== "outro";
  const ativas = cena === "whatsapp";
  return {
    ...base,
    conexao: base.conexao
      ? meta
        ? { ...base.conexao, gateway: "meta", oficial: true }
        : { ...base.conexao, gateway: "evolution", oficial: false }
      : null,
    chaves: [
      ...base.chaves.filter((k) => k.finalidade !== "voz"),
      ...(semVoz ? [] : [chaveDaVoz(iso)]),
    ],
    configuracao: semVoz
      ? base.configuracao
      : { ...base.configuracao, voz_id: "exemplo-voz-a", voz_nome: "Voz de exemplo A" },
    ligacoes: ativas ? { ativadaEm: iso } : null,
    // sem nada ativo, a conta ainda não teve ligação nenhuma
    historicoLigacoes: ativas ? base.historicoLigacoes : [],
    ...(cena === "sem-limite" ? { ligacoesLimite250: true } : {}),
    // o tempo de uma ativação de verdade: os passos aparecem um a um
    ligacoesDemoraMs: 3200,
  };
}
