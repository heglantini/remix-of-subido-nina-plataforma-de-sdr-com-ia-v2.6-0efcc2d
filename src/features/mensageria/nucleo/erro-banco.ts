// O erro do banco e as leituras que só valem com a representação que a consulta promete (a
// varredura da rodada 3 do Sol na integração da telefonia, desvio 124 do PR 2). Sem dependências:
// os testes que trocam o nucleo/banco.server por um dublê continuam com estas funções reais.

/** Falha numa chamada ao banco. message = "<operação>:<código>", sem detalhe. */
export class ErroBanco extends Error {
  readonly operacao: string;
  readonly codigo: string;
  constructor(operacao: string, codigo: string) {
    super(`${operacao}:${codigo}`);
    this.name = "ErroBanco";
    this.operacao = operacao;
    this.codigo = codigo;
  }
}

/** A resposta fora do formato combinado (sem representação, o tipo errado, o valor fora do enum). */
export function foraDoFormato(operacao: string): ErroBanco {
  return new ErroBanco(operacao, "fora_do_formato");
}

/**
 * A coleção que uma consulta do PostgREST devolveu. Só a lista prova o que diz, inclusive a
 * ausência: a resposta sem representação (data nulo sem erro, que o postgrest-js devolve para o
 * corpo vazio de um 2xx) ou de outro tipo lança fora_do_formato, e quem chama decide como a trata
 * (falha passageira, passada inconclusiva). Com `maximo`, a lista maior que o contrato da consulta
 * (a chave primária com limit 1) também lança. A lista vazia vale.
 */
export function colecao<T>(
  operacao: string,
  data: readonly T[] | null | undefined,
  maximo = Number.POSITIVE_INFINITY,
): T[] {
  if (!Array.isArray(data) || data.length > maximo) throw foraDoFormato(operacao);
  return data as T[];
}

/** O booleano de uma função do banco que sempre devolve true ou false; outro valor lança. */
export function simOuNao(operacao: string, data: unknown): boolean {
  if (typeof data !== "boolean") throw foraDoFormato(operacao);
  return data;
}

/** O texto, se é um dos valores do enum; outro valor (inclusive nulo) lança fora_do_formato. */
export function umValor<T extends string>(operacao: string, v: unknown, valores: readonly T[]): T {
  if (typeof v === "string" && (valores as readonly string[]).includes(v)) return v as T;
  throw foraDoFormato(operacao);
}
