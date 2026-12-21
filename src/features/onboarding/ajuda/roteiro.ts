import { ETAPAS_DA_AJUDA } from "@/features/plataforma/consultora/ajuda";

import type { Etapa } from "../estado";
import type { ErroDaEtapa } from "./erroDaEtapa";

// O texto fixo da Nina de ajuda no onboarding (o desenho C, "Dentro da etapa"). As respostas vêm do
// servidor (a Nina consultora, spec, seção 4); aqui ficam a apresentação,
// a oferta no erro, as perguntas prontas e a despedida. Sem travessão.

/** A apresentação, debaixo do título da 1ª etapa em que ela aparece. */
export const APRESENTACAO = {
  titulo: "Oi, eu sou a Nina.",
  texto: "Travou? Me chama aqui ou no canto da tela.",
} as const;

/** Debaixo do título, depois da apresentação. */
export const CHAMADA = "Dúvida nesta etapa? Pergunte à Nina";

/** No fim (Preparo): a mesma Nina continua no mesmo canto da plataforma. */
export const DESPEDIDA = "Na plataforma eu fico aqui, neste mesmo canto. Pode me chamar quando quiser.";

/** A pergunta que vai sozinha quando a pessoa aceita a ajuda no erro (não aparece na conversa). */
export const PERGUNTA_DO_ERRO = "Deu esse erro na tela. O que eu faço?";

export interface Oferta {
  /** O que ela viu. */
  vi: string;
  /** O convite. */
  convite: string;
  aceitar: string;
}

const CAMPOS_DA_URL = new Set(["serverUrl"]);
const CAMPOS_DE_CHAVE = new Set(["apiKey", "token", "instanceToken", "clientToken", "accessToken", "appSecret"]);

export function ofertaDo(erro: ErroDaEtapa): Oferta {
  const convite = "Quer que eu veja com você?";
  const aceitar = "Ver com a Nina";
  if (erro.campo && CAMPOS_DA_URL.has(erro.campo)) return { vi: "Vi que a URL do servidor não passou.", convite, aceitar };
  if (erro.etapa === "cerebro") return { vi: "Vi que a IA não aceitou.", convite, aceitar };
  if (erro.etapa === "voz") return { vi: "Vi que a voz não passou.", convite, aceitar };
  if (erro.campo && CAMPOS_DE_CHAVE.has(erro.campo)) return { vi: "Vi que a chave não passou.", convite, aceitar };
  return { vi: "Vi que não conectou.", convite, aceitar };
}

/** As perguntas prontas do painel, por etapa (vão ao servidor como pergunta da pessoa). */
const SUGESTOES: Partial<Record<Etapa, readonly string[]>> = {
  cerebro: ["Qual IA escolher?", "Como crio a chave?", "Quanto custa a IA do Lovable?"],
  conexao: ["Oficial ou não oficial?", "O que é a Evolution?", "Onde acho a chave da Evolution?"],
  voz: ["Preciso da voz agora?", "Como crio a chave da ElevenLabs?"],
};

export function sugestoesDa(etapa: Etapa): readonly string[] {
  return SUGESTOES[etapa] ?? [];
}

/** O nome de cada etapa, como na barra de cima. */
export const NOME_DA_ETAPA: Record<Etapa, string> = Object.fromEntries(ETAPAS_DA_AJUDA.map((e) => [e.id, e.nome])) as Record<
  Etapa,
  string
>;

/** A linha discreta do painel quando a resposta sai pela IA do Lovable (seção 3 da spec). */
export const LINHA_LOVABLE = "Respondendo pela IA do Lovable: usa os créditos do Lovable e custa mais por mensagem.";
