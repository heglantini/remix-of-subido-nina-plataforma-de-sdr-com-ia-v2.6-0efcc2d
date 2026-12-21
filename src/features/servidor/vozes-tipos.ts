// Tipos comuns da voz da Nina em uso (spec, seção 2): o servidor da ElevenLabs, a
// mensageria e as telas (Configuração e onboarding) usam os mesmos. Não importa nada do servidor
// nem da tela.

/** Quando a Nina responde em áudio (configuracao.voz_resposta). */
export const MODOS_VOZ = ["quando_audio", "sempre", "nunca"] as const;
export type ModoVoz = (typeof MODOS_VOZ)[number];
export const MODO_VOZ_PADRAO: ModoVoz = "quando_audio";

/** Forma de um voice_id da ElevenLabs antes de entrar numa URL (o mesmo check do banco). */
export const VOZ_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_NOME_VOZ = 120;

/** Uma voz da conta da ElevenLabs, como a tela mostra. */
export type VozDaConta = {
  id: string;
  nome: string;
  /** Rótulos traduzidos ("Feminina · brasileira"); null sem rótulo. */
  detalhe: string | null;
  /** A ElevenLabs confere a voz em português. */
  portugues: boolean;
  /** Prévia pública (https), a de português quando houver; null sem prévia. */
  previa: string | null;
  /**
   * Voz da biblioteca da ElevenLabs (nem criada pela conta, nem padrão). No plano grátis ela não
   * funciona pela API: a lista a mostra com o selo "Plano pago". Ausente = voz da conta ou padrão.
   */
  biblioteca?: true;
};

/**
 * O plano da conta da ElevenLabs (GET /v1/user/subscription, campo tier): "gratis" no tier free,
 * "pago" em qualquer outro. No grátis, voz da biblioteca não funciona pela API (doc da ElevenLabs).
 */
export type PlanoElevenLabs = "gratis" | "pago";

/** No plano grátis, a voz da biblioteca não funciona pela API: a lista não a deixa escolher. */
export function vozSoNoPlanoPago(
  voz: Pick<VozDaConta, "biblioteca">,
  plano: PlanoElevenLabs | null | undefined,
): boolean {
  return plano === "gratis" && voz.biblioteca === true;
}

/** A voz escolhida (configuracao.voz_id e voz_nome). */
export type VozEscolhida = { id: string; nome: string };

export type ErroVozes =
  | "chave_invalida"
  | "sem_permissao"
  | "sem_credito"
  | "provedor_fora"
  | "tempo_esgotado"
  | "voz_nao_encontrada"
  | "voz_plano_pago";

/** O que a lista de vozes da tela recebe (da Configuração ou do onboarding). */
export type ResultadoListaVozes =
  | {
      ok: true;
      vozes: VozDaConta[];
      atual: VozEscolhida | null;
      /** O plano da conta; só vem quando a lista tem voz da biblioteca e a ElevenLabs respondeu. */
      plano?: PlanoElevenLabs | null;
    }
  | { ok: false; erro: string; mensagem?: string };
