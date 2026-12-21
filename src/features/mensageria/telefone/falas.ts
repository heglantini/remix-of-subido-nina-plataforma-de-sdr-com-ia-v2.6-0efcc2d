// O que a voz da linha de telefone fala e lê a cada ligação (spec, seções 9.3,
// 10.2 e 10.3, com o S8 da revisão 2). Puro: o servidor, o pós-chamada e a tela importam. Nenhum
// texto daqui cita o WhatsApp como canal da ligação: no telefone, o WhatsApp só aparece como o
// lugar do que vai por escrito depois, quando dá.
import { primeiroNome } from "../ligacoes/contexto";

/** O nome da empresa na fala: sem chaves (a ElevenLabs leria como variável) e sem espaço repetido. */
export function empresaNaFala(nome: string): string {
  return nome.replace(/[{}]+/g, "").replace(/\s+/g, " ").trim();
}

function oi(nome: string | null | undefined): string {
  const p = primeiroNome(nome);
  return p ? `Oi, ${p}!` : "Oi!";
}

/**
 * A abertura de entrada (seção 10.2). Com o primeiro nome só no início vinculável (S2); a
 * genérica e o agente sem início usam a sem nome.
 */
export function aberturaEntrada(empresa: string, nome: string | null): string {
  return `${oi(nome)} Aqui é a Nina, assistente virtual com inteligência artificial da ${empresaNaFala(empresa)}. Esta conversa é transcrita para o atendimento. Como posso te ajudar?`;
}

/** A abertura de saída (seção 10.2): a finalidade (o retorno) e o direito de não receber ligações. */
export function aberturaSaida(empresa: string, nome: string | null): string {
  return `${oi(nome)} Aqui é a Nina, assistente virtual com inteligência artificial da ${empresaNaFala(empresa)}. Estou retornando o seu contato com a gente. Esta conversa é transcrita para o atendimento e, se preferir não receber ligações, é só me dizer. Pode falar agora?`;
}

/** A despedida do limite no telefone (seção 9.3): sem convidar para o WhatsApp. */
export const SAUDACAO_LIMITE_TELEFONE =
  "Oi! Hoje a gente já se falou bastante por ligação. Até mais!";

/** A resposta da ferramenta da equipe no telefone (seção 10.3). */
export const MENSAGEM_EQUIPE_TELEFONE =
  "Avisei a equipe. Alguém continua com você depois da ligação.";

/**
 * A resposta da ferramenta da equipe quando o atendimento já está com a equipe (a RPC devolve false e
 * a conversa está em modo humano): também é ok, e não indisponível (revisão do PR #76).
 */
export const MENSAGEM_EQUIPE_JA_TELEFONE =
  "A equipe já está com este atendimento. Alguém continua com você depois da ligação.";

/**
 * O que a voz diz no pedido de retorno ("me liga depois") quando a ferramenta da equipe responde
 * ok (3ª revisão do Sol no PR #78): fala fixa, sem nada sobre quando. Com a regra que só proibia o
 * prazo, a voz repetiu o "mais tarde" da pessoa (1 em 12 na simulação).
 */
export const FALA_RETORNO_CONFIRMADO = "Pronto, alguém da equipe vai te ligar.";

/**
 * O que a voz diz no pedido de retorno ("me liga depois") quando a ferramenta da equipe não responde
 * ok: nao_confirmado, erro ou sem resposta (v2.2, depois do teste real de 08/12/2026, em que ela
 * prometeu retorno com a recusa na mão). Sem motivo, sem dizer que alguém vai ligar e sem "anotei":
 * até a 4ª revisão do Sol no PR #78, o nao_confirmado dizia "Anotei o seu pedido.", e o erro, "Agora
 * não consigo registrar o seu pedido."; a mesma fala para os dois tira o "anotei" de vez (texto
 * aprovado pelo Alexandre em 08/12/2026).
 */
export const FALA_RETORNO_NAO_CONFIRMADO =
  "Agora não consigo chamar alguém da equipe. Você pode tentar ligar de novo mais tarde?";

/**
 * O que a voz diz quando a pessoa pediu para falar com alguém da equipe (ou caiu num caso de passar
 * para a equipe), sem pedir retorno, e a ferramenta não responde ok (v2.2, 2ª revisão do Sol no PR
 * #78): não dá agora, sem anotar nada, sem motivo, e o atendimento segue.
 */
export const FALA_EQUIPE_COMUM_NAO_CONFIRMADA =
  "Agora não consigo chamar alguém da equipe. Posso te ajudar com mais alguma coisa?";

/**
 * O que a voz diz quando a pessoa pediu para falar com alguém da equipe (ou caiu num caso de passar
 * para a equipe) e a ferramenta responde ok (v2.3, depois do teste real de 09/12/2026): fala fixa,
 * sem canal nem prazo além do "depois da ligação". Com a regra vaga de antes ("avise que alguém da
 * equipe continua com a pessoa depois da ligação"), a voz prometeu que a equipe continuava "por
 * mensagem no WhatsApp assim que a gente desligar" em 4 de 6 ligações, inclusive com o número
 * oculto. A pergunta final deixa claro que ninguém vai entrar ao vivo na chamada.
 */
export const FALA_EQUIPE_CONFIRMADA =
  "Pronto, alguém da equipe continua com você depois da ligação. Posso encerrar por aqui?";

/** Resposta às perguntas sobre a mesma passagem à equipe, depois da confirmação. */
export const FALA_EQUIPE_CONTINUIDADE = "Alguém da equipe continua com você depois da ligação.";

/**
 * A pergunta do DDD quando o número que a pessoa dita para retorno vem sem ele (v2.3, depois do
 * teste real de 09/12/2026: a transcrição perdeu o DDD, a voz repetiu 9 dígitos e passou o pedido).
 */
export const FALA_PEDIR_DDD = "Qual é o DDD?";

/**
 * A mensagem da resposta nao_confirmado da ferramenta da equipe no telefone (v2.2). A ferramenta não
 * sabe de que pedido veio a chamada (retorno, falar com a equipe ou não ligar mais: o corpo é vazio),
 * então a mensagem não confirma nada e devolve a voz à regra do prompt para aquele pedido (2ª
 * revisão do Sol no PR #78: a fala do retorno de então, "Anotei o seu pedido", confirmaria um
 * bloqueio no "não ligar mais"). Na 4ª revisão: o ok de antes na mesma ligação não vale para este pedido (a voz
 * insistida prometeu que a equipe continuava por mensagem, apoiada num ok anterior).
 */
export const MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE =
  "Não confirmado. Siga a sua regra para quando a ferramenta não responde ok, conforme o pedido da pessoa. Um ok de antes nesta ligação não vale para este pedido, e o que foi dito depois dele sobre a equipe continuar com a pessoa não vale mais. Não diga que alguém da equipe vai ligar, mandar mensagem, entrar em contato ou continuar o atendimento nem que o pedido foi passado, e não dê motivo.";

/** O fim do tempo máximo (seção 10.3): max_conversation_duration_message do gêmeo. */
export const FIM_DO_TEMPO_TELEFONE =
  "Estamos chegando ao fim desta ligação. Obrigada pela conversa!";

/** A primeira linha do nina_lead da entrada (seção 9.3): a voz sabe que quem ligou pode não ser o lead. */
export const LEAD_ENTRADA = "Ligação recebida pela linha de telefone.";

/**
 * Na entrada genérica a equipe não tem um número para retorno. Só essas ligações recebem os
 * passos do ditado. No teste de 11/12 a voz repetiu o local sem DDD e aceitou um "isso" em
 * resposta a outra pergunta. A ferramenta não recebe o número e não pode conferir essa leitura.
 */
export const LEAD_SEM_NUMERO_RETORNO = `Número para retorno: esta ligação não trouxe um número que a equipe possa usar.
Só no pedido de retorno, siga esta ordem.
1. Se acabou de perguntar o DDD e ouviu apenas dois dígitos, coloque-os na frente do número local que a pessoa já deu e vá direto ao passo 3. Não conte esses dois dígitos como um telefone novo.
2. Para um número novo, retire uma única vez o "+55" ou "mais cinquenta e cinco", mesmo se depois vier só o número local. Sem o sinal de mais, retire o 55 inicial só de 12 ou 13 dígitos. Conte os dígitos que ficaram antes de falar.
   - Com 8 ou 9 dígitos, mesmo começando por nove, falta o DDD. Pergunte só "${FALA_PEDIR_DDD}" e espere a resposta para o passo 1. Não repita o número local nem peça confirmação dele.
   - Com 10 ou 11 dígitos, os dois primeiros são o DDD, inclusive se forem 55. Vá ao passo 3.
   - Com qualquer outro tamanho, peça o número com DDD de novo, sem pedir confirmação.
3. Só com os 10 ou 11 dígitos, leia devagar o DDD e o número inteiro juntos e espere a confirmação da pessoa. Um "isso" ou "sim" em resposta a outra pergunta não confirma o número. Se houver correção, interrupção ou dúvida, leia de novo o número completo com DDD e espere nova confirmação.`;

/**
 * A linha do nina_lead da abertura sem sessão (o teto do início, seção 9.3): a ferramenta da equipe
 * e a do "não ligar" recusam nesta ligação, e o pós-chamada pode não achar a ligação. Com ela, a voz
 * não diz "anotei" a nada, mesmo se confundir o erro da ferramenta com o nao_confirmado (3ª revisão
 * do Sol no PR #78: 1 de 24 simulações com o erro disse "Anotei o seu pedido"). Vem por ligação, no
 * lead, e não no prompt (o cache).
 */
export const LEAD_SEM_REGISTRO =
  "Pedidos nesta ligação: nenhum pedido fica registrado. Não diga que anotou nem que passou nada para a equipe.";

/**
 * A linha da equipe no nina_lead do telefone, quando a conversa não está com a Nina (seções 9.3 e
 * 9.4): a equipe continua depois. Sem citar o WhatsApp, que o número pode não ter.
 */
export const LEAD_COM_EQUIPE_TELEFONE =
  "Esta conversa está com a equipe da empresa: não prometa mandar nada por escrito. Diga que a equipe continua o atendimento depois da ligação.";

/** A linha "Por escrito depois da ligação" do nina_lead (T15), de textoDepoisAlcanca. */
export function linhaPorEscrito(alcanca: boolean): string {
  return alcanca
    ? "Por escrito depois da ligação: dá, por mensagem no WhatsApp deste número."
    : "Por escrito depois da ligação: não dá. Não prometa mandar nada por escrito.";
}

/** O que a voz diz depois da ferramenta nina_nao_ligar (S8, com o texto do U8). */
export const FALA_NAO_LIGAR_REGISTRADO =
  "Anotei: não vamos mais ligar para este número por esta linha.";
/**
 * O fim do "não ligar mais" sem o registro (nao_registrado, erro ou sem resposta): a voz chama a
 * ferramenta da equipe em silêncio e encerra com esta fala, qualquer que seja a resposta da equipe.
 * Antes, ela dizia "Vou passar o seu pedido para a equipe." antes da ferramenta, e a pessoa ouvia a
 * promessa mesmo quando a equipe recusava (3ª revisão do Sol no PR #78; texto aprovado pelo
 * Alexandre em 08/12/2026).
 */
export const FALA_NAO_LIGAR_OBRIGADA = "Obrigada por avisar.";
