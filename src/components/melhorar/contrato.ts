// O contrato do "Melhorar" do lado da tela (spec, seção 4.2): a entrada e
// a saída da função de servidor `melhorarTexto` (src/features/servidor/melhorar.functions.ts), copiadas
// da spec. A tela recebe a função pronta pelo ProvedorDitado (`melhorar`), com a conta de quem está na
// tela; os testes e a bancada passam uma falsa. Puro, sem nada do servidor.
import type { CampoContexto } from "@/features/onboarding/roteiro";

/** Os tipos de texto que o "Melhorar" aceita: a lista branca da tabela 4.1. */
export const TIPOS_MELHORAR = [
  "mensagem_lead",
  "observacao",
  "pedido_ligacao",
  "objetivo_ligacao",
  "texto_permissao",
  "contexto_ensinar",
  "contexto_campo",
  "instrucoes_agente",
  "passar_equipe_agente",
  "saudacao_agente",
  "resposta_onboarding",
] as const;

export type TipoMelhorar = (typeof TIPOS_MELHORAR)[number];

/** Os erros que o servidor devolve. */
export const ERROS_MELHORAR = [
  "sem_acesso",
  "segredo",
  "teto",
  "teto_membro",
  "ocupada",
  "demorou",
  "ia_indisponivel",
  "sem_ia",
  "nao_coube",
  "falha",
] as const;

export type ErroMelhorar = (typeof ERROS_MELHORAR)[number];

/** Quem respondeu: o cérebro da empresa ou a IA do Lovable (que usa os créditos do workspace). */
export type FonteMelhorar = "cerebro" | "lovable";

/**
 * A entrada de `melhorarTexto`. `campo` é obrigatório no `resposta_onboarding` (uma das chaves de
 * CAMPOS_CONTEXTO) e proibido nos outros tipos. `geracao` volta igual na saída: a tela descarta a
 * resposta de um pedido que já não é o dela.
 */
export interface EntradaMelhorar {
  conta: string;
  tipo: TipoMelhorar;
  texto: string;
  limite: number;
  campo?: CampoContexto;
  geracao: number;
}

/** A saída de `melhorarTexto`: o texto melhorado (com a dica, se faltar algo) ou o erro. */
export type SaidaMelhorar =
  | { ok: true; texto: string; dica: string | null; fonte: FonteMelhorar; geracao: number }
  | { ok: false; erro: ErroMelhorar; voltaEm?: string | null; geracao: number };

/** A função de servidor, como a tela a chama (os testes passam uma falsa). */
export type MelhorarTexto = (entrada: EntradaMelhorar) => Promise<SaidaMelhorar>;

/**
 * O que o ProvedorDitado recebe para o "Melhorar": a função e a conta (o id de `membros`) de quem está
 * na tela, que vai em toda entrada.
 */
export interface ServicoMelhorar {
  conta: string;
  melhorarTexto: MelhorarTexto;
}

/** A dica tem até 160 letras (ou não vem). */
export const MAX_DICA = 160;

/** O servidor espera 12 s até 1.000 letras e 20 s acima; o navegador, 3 s a mais. */
export function prazoDoNavegadorMs(texto: string): number {
  return (Array.from(texto).length > 1_000 ? 20_000 : 12_000) + 3_000;
}
