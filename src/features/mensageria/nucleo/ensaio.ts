// AG5 (revisão 12 da spec de telefonia, seção 12, e o passo 21 da seção 16.2): a trava do ensaio da
// volta de versão, só na cópia de validação. O segredo NINA_ENSAIO_PAUSA pausa etapas inteiras das
// pegadas do worker, de todas as conversas: "envios" (a pegar_envios) e "rodadas" (a pegar_rodadas e
// a pegar_rodadas_com_retornos), separadas por vírgula. Com a etapa pausada, o código desta versão
// nem chama a pegada: nada é lido antes, nada é marcado e nenhuma tentativa é gasta. Sem o segredo,
// ou com ele vazio, nada muda. A versão sem telefonia não conhece o segredo: só ela consome o que
// ficou na fila durante a pausa.
//
// Um ponto só: as três RPCs só são chamadas em banco.server.ts (pegarRodadas,
// pegarRodadasComRetornos e pegarEnvios), e as três passam por pegarComTrava antes da chamada. Assim
// a pausa vale para todas as entradas: o worker, o caminho com retornos e o recuo para a
// pegar_rodadas, a passada curta do site e o cron do site. A trava não lê a fila nem as conversas.
// ensaio-varredura.test.ts varre o código e falha se uma chamada escapar dela.

/** O nome do segredo (cadastrado só na cópia do ensaio, nunca no original nem numa cópia em uso). */
export const SEGREDO_ENSAIO_PAUSA = "NINA_ENSAIO_PAUSA";

/** As etapas que a trava pausa: os envios (pegar_envios) e as rodadas (as duas pegadas de rodada). */
export const ETAPAS_DO_ENSAIO = ["envios", "rodadas"] as const;
export type EtapaDoEnsaio = (typeof ETAPAS_DO_ENSAIO)[number];

export type PausaDoEnsaio = Record<EtapaDoEnsaio, boolean> & {
  /** O valor trouxe um item que não é uma etapa: as duas ficam pausadas (o aviso vai ao log). */
  desconhecido: boolean;
};

const SEM_PAUSA: PausaDoEnsaio = { envios: false, rodadas: false, desconhecido: false };

/**
 * As etapas pausadas pelo valor do segredo. Ausente, vazio ou só vírgulas e espaços: nenhuma. Os
 * itens valem sem diferença de maiúsculas e com espaços em volta. Um item que não é uma etapa pausa
 * as duas: o segredo só existe na cópia do ensaio, e lá pausar a mais só atrasa.
 */
export function pausaDoEnsaio(valor: unknown): PausaDoEnsaio {
  if (typeof valor !== "string") return SEM_PAUSA;
  const itens = valor
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter((x) => x.length > 0);
  if (itens.length === 0) return SEM_PAUSA;
  if (itens.some((x) => !(ETAPAS_DO_ENSAIO as readonly string[]).includes(x))) {
    return { envios: true, rodadas: true, desconhecido: true };
  }
  return {
    envios: itens.includes("envios"),
    rodadas: itens.includes("rodadas"),
    desconhecido: false,
  };
}

/**
 * O segredo, lido do ambiente da função a cada pegada. O ambiente que não deixa ler fica fora do
 * ensaio (nada pausado). O item desconhecido vai ao log como aviso, sem o valor.
 */
export function lerPausaDoEnsaio(): PausaDoEnsaio {
  let valor: unknown;
  try {
    valor = process.env[SEGREDO_ENSAIO_PAUSA];
  } catch {
    return SEM_PAUSA;
  }
  const pausa = pausaDoEnsaio(valor);
  if (pausa.desconhecido) console.warn("nina_ensaio_pausa", "item_desconhecido");
  return pausa;
}

/**
 * A trava: com a etapa pausada pelo ensaio, devolve vazio sem chamar a pegada (nada lido, nada
 * marcado, nenhuma tentativa gasta); senão, a pegada. Lança o que a pegada lançar.
 */
export async function pegarComTrava<T>(
  etapa: EtapaDoEnsaio,
  pegada: () => Promise<T[]>,
): Promise<T[]> {
  if (lerPausaDoEnsaio()[etapa]) return [];
  return pegada();
}
