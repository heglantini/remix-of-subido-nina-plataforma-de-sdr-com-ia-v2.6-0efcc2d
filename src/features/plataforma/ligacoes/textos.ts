import { textoDoErro } from "../dados/estados";
import type { Resultado } from "../dados/tipos";

// Os textos da área Ligações que mais de uma peça usa.

/** O texto de uma recusa das ações dos agentes. */
export function textoFalhaAgente(r: Extract<Resultado, { ok: false }>): string {
  // a frase do servidor, quando vem: a troca de quem atende que não terminou no número (P2-6) e a
  // ligação em andamento dizem o que fazer, e não "escolha outro"
  if (r.erro === "agente_que_atende")
    return (
      r.detalhe ?? "Este agente atende as ligações. Escolha outro para atender antes de apagar."
    );
  if (r.erro === "sem_permissao" || r.erro === "sem_acesso")
    return "Só um admin pode mudar os agentes.";
  if (r.erro === "nome_vazio") return "Confira os campos do agente e tente de novo.";
  if (r.erro === "uso_do_agente")
    return "Só um agente Receptivo atende as ligações do número, e o primeiro agente é Receptivo.";
  // a frase fixa do servidor (a ElevenLabs recusou, o prompt ficou grande, a mudança ficou salva...)
  if (r.erro === "falha" && r.detalhe) return r.detalhe;
  return textoDoErro(r.erro);
}

/**
 * AI5 (decisões da revisão 14): o Atender achou outra escolha gravada no meio (`escolha_mudou`). A
 * área relê a lista e a linha.
 */
export const TEXTO_ESCOLHA_MUDOU =
  "Outra pessoa escolheu outro agente agora há pouco. Confira e escolha de novo.";

export const TEXTO_ATUALIZACAO =
  "Melhoramos a voz e a conversa dos agentes. Atualizar leva a configuração nova para todos, sem mudar o que você escreveu.";

/** O Contexto mudou depois da última atualização de algum agente (L14). */
export const TEXTO_ATUALIZACAO_CONTEXTO =
  "O Contexto mudou depois da última atualização dos agentes de voz. Atualizar leva o Contexto novo para as ligações. Até lá, cada ligação recebe o Contexto atual no começo.";
