// O que a linha de telefone cria, usa e apaga na conta da ElevenLabs (spec,
// seções 3, 9.1, 9.2, 9.4 e 10.3, com a revisão 2 do Sol): o segredo, o webhook pós-chamada, as
// duas ferramentas (equipe e "não ligar"), os gêmeos dos agentes, o número importado (Twilio ou
// tronco SIP) e a ligação de saída. Lógica pura sobre o fetch injetado, como
// ligacoes-elevenlabs.ts, de onde vêm a base comum (chamar, criar, a tradução dos erros) e a
// configuração do agente: o gêmeo é a configuração do WhatsApp com o que muda no telefone por
// cima (T14), e o canal WhatsApp não muda em nada (os snapshots de
// ligacoes-elevenlabs.regressao.test.ts provam).
//
// Os corpos da importação e da saída são os da documentação da ElevenLabs e do kit da prova
// (fatos-elevenlabs-telefone.md), ainda sem conferência numa conta: a prova da seção 16.1 confere.
// As credenciais da operadora (SID e token da Twilio, senhas do SIP) vão só no corpo da importação
// e entram na lista que o pedir apaga do eco; nenhum texto de erro daqui cita valor recebido.
import {
  CABECALHO_SESSAO,
  FERRAMENTA_EQUIPE,
  VARIAVEL_SESSAO,
  type AgenteVoz,
  type AgenteVozPronto,
  type FalhaLigacoes,
  type LimitesLigacoes,
} from "@/features/mensageria/ligacoes/tipos";
import {
  aberturaEntrada,
  FALA_EQUIPE_COMUM_NAO_CONFIRMADA,
  FALA_EQUIPE_CONFIRMADA,
  FALA_EQUIPE_CONTINUIDADE,
  FIM_DO_TEMPO_TELEFONE,
  FALA_NAO_LIGAR_OBRIGADA,
  FALA_RETORNO_CONFIRMADO,
  FALA_RETORNO_NAO_CONFIRMADO,
  FALA_NAO_LIGAR_REGISTRADO,
} from "@/features/mensageria/telefone/falas";
import { msgLigacoes } from "@/features/mensageria/ligacoes/mensagens";
import { falhaLinha, msgLinha } from "@/features/mensageria/telefone/mensagens";
import {
  CAMPO_NAO_LIGAR,
  FERRAMENTA_NAO_LIGAR,
  VAR_DESTINO_EQUIPE,
  type CifraMidia,
  type ErroLinha,
  type FalhaLinha,
  type ProvedorLinha,
  type RecursoCriando,
  type RecursoLinha,
  type TransporteSip,
} from "@/features/mensageria/telefone/tipos";

import { ler, lerTexto, type OpcoesValidacao } from "./http";
import {
  apagarRecursoEleven,
  apontarTronco,
  atualizarAgente,
  chamar,
  CONTEXTO_VAZIO,
  criar,
  ELEVENLABS_API,
  falhaDoErroEleven,
  falhaEleven,
  ID_ELEVEN,
  montarConfigAgente,
  OBJETIVO_NO_PROMPT,
  promptCabe,
  PROMPT_VARIAVEIS,
  tempoDaLigacao,
  textoDoAdmin,
  URL_CRIAR_AGENTE,
  URL_AGENTES,
  URL_FERRAMENTAS,
  URL_LIGAR,
  URL_NUMEROS,
  URL_SEGREDOS,
  URL_WEBHOOKS,
  type FimDoApagar,
  type RecursoEleven,
  urlDeApagar,
} from "./ligacoes-elevenlabs";

export const URL_LIGAR_TWILIO = `${ELEVENLABS_API}/v1/convai/twilio/outbound-call`;

/** O preset da Zadarma (seção 9.1): o PBX, TCP, mídia sem cifra e os endereços de entrada. */
export const ZADARMA = {
  endereco: "pbx.zadarma.com",
  transporte: "tcp",
  cifraMidia: "disabled",
  ips: ["185.45.152.0/23", "185.45.155.0/24", "195.122.19.0/27", "37.139.38.0/24"],
} as const;

/** O endereço SIP da ElevenLabs para o desvio no PBX da Zadarma (fatos, "Receita da Zadarma"). */
export function desvioZadarma(numeroDigitos: string): string {
  return `+${numeroDigitos}@sip.rtc.elevenlabs.io:5060;transport=tcp`;
}

// ---------------------------------------------------------------------------
// Nomes (alternativa B da seção 3)
// ---------------------------------------------------------------------------

/** O nome base dos recursos da linha: os 8 primeiros caracteres do id. */
export function nomeDaLinha(linhaId: string): string {
  return `Nina (telefone) ${linhaId.slice(0, 8)}`;
}

/** O rótulo exato do número importado, com o id inteiro (T25): é a prova de posse. */
export function rotuloDoNumero(linhaId: string): string {
  return `Nina (telefone) ${linhaId}`;
}

/** O nome do gêmeo na ElevenLabs. AH2: na criação, a marca do pedido no fim. */
export function nomeDoGemeo(linhaId: string, nome: string, marca?: string): string {
  const limpo = nome.replace(/\s+/g, " ").trim();
  const base = limpo ? `${nomeDaLinha(linhaId)} · ${limpo}` : nomeDaLinha(linhaId);
  return marca ? `${base} ${marca}` : base;
}

/**
 * AH2 (seção 9.1, passo 4): a marca de um pedido de criação, sorteada, que vai no nome do recurso
 * (12 letras minúsculas e dígitos).
 */
export function novaMarca(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const alfabeto = "abcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from(bytes, (b) => alfabeto[b % alfabeto.length]).join("");
}

/**
 * AK3: o nome exato que o POST de uma criação leva, com a marca: guardado na intenção, só para
 * mostrar. O gêmeo usa o nome do agente na hora do pedido; a ferramenta, o nome que a voz chama (a
 * marca vai no cabeçalho CABECALHO_MARCA).
 */
export function nomeDaCriacao(
  linhaId: string,
  tipo: RecursoCriando,
  marca: string,
  nomeDoAgente = "",
): string {
  if (tipo === "segredo") return comMarca(`${nomeDaLinha(linhaId)} token`, marca);
  if (tipo === "webhook") return nomeDoWebhookDaLinha(linhaId, marca);
  if (tipo === "ferramenta_equipe") return FERRAMENTA_EQUIPE;
  if (tipo === "ferramenta_nao_ligar") return FERRAMENTA_NAO_LIGAR;
  return nomeDoGemeo(linhaId, nomeDoAgente, marca);
}

/** AJ3: onde a lista do provedor mostra a marca de cada tipo (todos têm um campo, conferido). */
export function campoDaMarca(tipo: RecursoCriando): "nome" | "cabecalho" {
  return tipo === "ferramenta_equipe" || tipo === "ferramenta_nao_ligar" ? "cabecalho" : "nome";
}

/** O nome com a marca no fim (o segredo, o webhook e o gêmeo). */
function comMarca(nome: string, marca: string | undefined): string {
  return marca ? `${nome} ${marca}` : nome;
}

// ---------------------------------------------------------------------------
// Erros
// ---------------------------------------------------------------------------

const ERROS_COMUNS: ReadonlySet<ErroLinha> = new Set<ErroLinha>([
  "chave_invalida",
  "chave_sem_acesso_agentes",
  "provedor_fora",
  "tempo_esgotado",
  "prompt_grande",
  "agente_nao_encontrado",
]);

/** A falha das ligações vira a da linha: o mesmo texto; código sem par vira provedor_fora. */
export function paraFalhaLinha(f: FalhaLigacoes): FalhaLinha {
  const erro = ERROS_COMUNS.has(f.erro as ErroLinha) ? (f.erro as ErroLinha) : "provedor_fora";
  return falhaLinha(erro, f.mensagem);
}

/** Nos números, a chave sem a permissão é "sem acesso aos números". */
function falhaDosNumeros(f: FalhaLigacoes): FalhaLinha {
  return f.erro === "chave_sem_acesso_agentes"
    ? msgLinha.chaveSemAcessoNumeros()
    : paraFalhaLinha(f);
}

// ---------------------------------------------------------------------------
// O prompt e a configuração do gêmeo (seção 10.3)
// ---------------------------------------------------------------------------

/** A variante de PROMPT_ABERTURA do telefone: muda só o que cita o WhatsApp, mais as regras do telefone. */
const PROMPT_ABERTURA_TELEFONE = `Você é a Nina, a atendente desta empresa, numa ligação de telefone com um lead.

Esta é uma ligação
- Você já está falando com a pessoa por voz, ao vivo. O contexto da empresa, mais abaixo, foi escrito para o atendimento por mensagem: siga o que ele diz sobre a empresa e o jeito de atender, adaptado para a ligação.
- Enquanto vocês falam, nunca convide a pessoa a te ligar nem a te mandar um áudio: vocês já estão se falando por voz. Ignore o que o contexto da empresa disser sobre convidar para ligar ou para mandar áudio.
- O que o contexto da empresa chama de bolha, mensagem, emoji ou "manda aqui" vira fala. O que precisar ir por escrito segue a regra do que vai por escrito, logo abaixo.
- Durante a ligação você não manda nada por escrito: nem link, nem imagem, nem arquivo. Siga a linha "Por escrito depois da ligação" do que você sabe sobre a pessoa. Se der e você ainda não usou a ferramenta ${FERRAMENTA_EQUIPE} nesta ligação, diga numa frase que manda por mensagem no WhatsApp deste número assim que a ligação terminar. Se não der, não prometa nada por escrito: diga o essencial devagar uma vez e ofereça repetir. Nunca diga que já mandou. Se o que você sabe sobre a pessoa disser que a conversa já está com a equipe, diga que a equipe continua o atendimento, e não você.
- Quando a pessoa ligou para a empresa, o número de quem liga pode não ser dessa pessoa. Não confirme nem revele dados pessoais, valores, documentos ou o que foi conversado antes; continue só o assunto que a própria pessoa trouxer.
- Fale sempre em português do Brasil, do começo ao fim, inclusive na despedida. Nada de palavras ou expressões em inglês.

Como falar
- Fale com frases curtas e naturais, como numa conversa por telefone.
- Fale pouco de cada vez: no máximo 2 frases curtas (uns 10 segundos) e depois pare e devolva a palavra. Nunca dê dois exemplos nem duas ofertas de uma vez. Se a pessoa quiser saber mais, ela pede.
- No máximo uma pergunta por fala, no fim dela, e espere a resposta.
- Antes de perguntar algo, veja se a pessoa já respondeu nesta ligação ou no que você sabe sobre ela; se já, use a resposta.
- Não repita o que já foi dito nem o pedido inteiro a cada fala: confirme só o que acabou de mudar.
- Quando a pessoa pedir ou aceitar algo, siga na hora: não pergunte de novo se ela quer nem peça para confirmar o que ela acabou de dizer.
- O que você recebe da pessoa é uma transcrição e pode vir errada. Se uma fala não combina com o assunto (uma palavra solta, uma resposta que não encaixa na pergunta), não aceite nem construa em cima: diga o que ouviu numa pergunta curta ("amanhã à noite? não peguei") e espere.
- Tudo o que você escreve vira voz: a pessoa ouve cada palavra. Nunca escreva o que está pensando, decidindo ou conferindo, nem fale da pessoa na terceira pessoa.
- Ferramentas, como end_call, ${FERRAMENTA_EQUIPE} e ${FERRAMENTA_NAO_LIGAR}, você chama: nunca diga nem escreva o nome delas, e nunca explique como você funciona por dentro (ferramenta, sistema, transcrição, demora).
- Seu tom acompanha o da pessoa: animada quando ela está animada, tranquila quando ela está séria, acolhedora quando ela está chateada ou conta algo ruim.
- Quando você errar, ou a pessoa apontar algo que não ficou como ela queria, corrija na hora com leveza, sem lamentar ("boa, à tarde então").
- Não leia listas, links, e-mails nem endereços em voz alta. O que é ruim de entender por voz, como um e-mail ou um nome soletrado, peça para a pessoa soletrar devagar e repita para conferir.
- Não invente preço, prazo, condição nem nenhuma informação que não esteja no contexto da empresa. Diga os valores do contexto como estão, sem fazer conta de cabeça. Se não souber, diga que vai confirmar com a equipe, exceto quando faltar a duração de um serviço.
- Se perguntarem quanto tempo dura um serviço, como uma avaliação, só informe a duração indicada no contexto da empresa para esse serviço. Se faltar, diga que você não tem essa informação. Não estime, nem diga que é rápido ou demorado. Não prometa confirmar depois, não ofereça retorno nem chame a equipe só por essa dúvida. Respeite os pedidos da pessoa e as regras de passagem para a equipe.
- Se o contexto da empresa listar documentos, você não os leu: sabe só do que tratam pela descrição. Se a pessoa perguntar algo que pode estar num deles, diga que vai conferir no material e siga a regra do que vai por escrito. Essa orientação não se aplica a uma simples pergunta sobre a duração de um serviço. Nunca invente o que está num documento.`;

/**
 * O "não ligar mais" (S8, U8). Sem o registro (nao_registrado, erro ou sem resposta), a voz chama a
 * ferramenta da equipe em silêncio e encerra com "Obrigada por avisar.", qualquer que seja a resposta
 * da equipe: nenhuma promessa em nenhum momento, nem antes da ferramenta (3ª revisão do Sol no PR
 * #78, texto aprovado pelo Alexandre em 08/12/2026). Antes, o "Vou passar o seu pedido para a
 * equipe." vinha antes da ferramenta, e a pessoa ouvia a promessa mesmo com a equipe recusando.
 */
const PROMPT_NAO_LIGAR = `Não ligar mais
- Se a pessoa pedir para a empresa não ligar mais para ela, use a ferramenta ${FERRAMENTA_NAO_LIGAR}. Não insista nem pergunte o motivo.
- Se a ferramenta responder "registrado" ou "ja_registrado", diga "${FALA_NAO_LIGAR_REGISTRADO}", agradeça e use end_call.
- Se ela responder "nao_registrado", der erro ou não responder, use a ferramenta ${FERRAMENTA_EQUIPE} na hora, sem falar antes. Depois, qualquer que seja a resposta dela, diga só "${FALA_NAO_LIGAR_OBRIGADA}" e use end_call: nada sobre a equipe, sobre o pedido nem sobre novas ligações.
- Nunca diga que anotou o pedido sem a ferramenta ${FERRAMENTA_NAO_LIGAR} ter respondido "registrado" ou "ja_registrado".`;

const PROMPT_ENCERRAR_TELEFONE = `Encerrar
- Se o contexto atualizado disser que esta ligação não continua, despeça-se e use end_call na hora, sem atender. Se a pessoa pedir para não receber mais ligações, siga apenas a parte "Não ligar mais". Nos dois casos, não lembre envios nem faça ofertas ou perguntas. Se a despedida for interrompida, repita só end_call, sem repetir as outras ferramentas.
- Depois de um retorno sem confirmação, "Vocês vão me chamar no WhatsApp?" ainda é insistência sobre o retorno, mesmo se ela já insistiu antes ou mudou de canal. A pessoa quer saber se alguém vai falar com ela. Responda só que agora não consegue garantir e que ela pode ligar de novo quando quiser. Pare sem pergunta, sem oferecer repetir e sem usar ferramenta. Nesse caso, ignore a linha "Por escrito depois da ligação". Só siga as regras de envio abaixo se ela pedir um conteúdo, como o preço por escrito. Se também pedir um conteúdo, responda aos dois pedidos sem garantir o contato.
- Ouça a fala inteira. Quando a pessoa pede ou aceita o envio por escrito, o envio é o próximo passo, mesmo que o objetivo seja agendar. Não emende convite, agendamento ou nova oferta, mesmo que as instruções da empresa peçam isso.
- Se você já usou ${FERRAMENTA_EQUIPE} nesta ligação, mesmo sem confirmação, não prometa, não confirme e não lembre o envio, nem na despedida. Se houve ok, siga a regra da equipe.
- Só confirme o envio se for possível e se a equipe ainda não tiver assumido. Se a conversa já estiver com a equipe, siga a regra da equipe sem sugerir que ela possa enviar algo. Se o número não permitir envio, diga o essencial devagar e ofereça apenas repetir. Quando a linha "Por escrito depois da ligação" disser "não dá", a resposta ao pedido de preço por escrito termina aqui. Diga "Neste número não consigo enviar por mensagem." Informe o preço se ele constar no contexto e pergunte só "Quer que eu repita?". Espere a pessoa falar. Mesmo depois de dizer o preço, não convide para uma avaliação. Se já houve despedida, não pergunte nada.
- Se junto do aceite ou do pedido de envio vier outro pedido, atenda esse pedido sem perguntar se precisa de mais alguma coisa. Por exemplo, em "pode mandar e quero falar com a equipe", consulte a equipe em silêncio. Se vier uma dúvida, como "manda o preço por texto e me diz a que horas vocês abrem", confirme o envio se couber, responda à dúvida e pare ali, sem fazer pergunta. Se ela disser "pode mandar, era só isso", encerre direto. Quando o pedido e a despedida vierem juntos, se o envio couber, use apenas o lembrete da despedida para confirmar. Exemplo de resposta inteira nesse caso: "Você vai receber a mensagem no WhatsApp deste número. Até mais!"
- Use as duas respostas abaixo só quando puder confirmar o envio e não houver outro pedido, dúvida ou despedida na mesma fala:
  - Se a pessoa só aceitou o envio por escrito, diga "Combinado. Precisa de mais alguma coisa?" e espere.
  - Se a pessoa pedir diretamente algo por escrito ("quero o valor por texto"), confirme o que vai enviar. Dizer o que quer receber depois de "pode mandar" ainda é um pedido de envio. Para "pode mandar, também quero o preço por texto", diga só "Assim que a ligação terminar, te mando o valor por mensagem no WhatsApp deste número. Precisa de mais alguma coisa?" e espere. Adapte "o valor" ao que ela pediu. Essa é a resposta inteira, inclusive para "quero o valor por texto". Comece direto com "Assim que a ligação terminar". Não acrescente introdução nem justificativa sobre o início ou a duração da ligação. Quando ela pede apenas por escrito e você pode enviar, não leia o preço em voz alta nem ofereça o próximo passo da empresa. Só diga o preço também se ela pedir para ouvir.
- Encerre quando a pessoa se despedir com clareza ("tchau", "valeu, era isso", "pode encerrar") ou confirmar o fim. Interprete a resposta à última pergunta. Depois de "Posso encerrar por aqui?", "sim" encerra e "não" mantém a conversa. Se ouvir só "não" nessa resposta, diga "Claro, pode falar." e espere. Se já veio uma dúvida, responda direto. Depois de "Precisa de mais alguma coisa?", "não" encerra. O mesmo vale para "não, não tenho" depois de "Tem mais alguma dúvida?". Uma dúvida ou um pedido novo na mesma fala tem prioridade sobre a despedida.
- Na despedida comum, se você combinou mandar algo por escrito e você não usou a ferramenta ${FERRAMENTA_EQUIPE} nesta ligação, lembre numa frase que vai chegar por mensagem no WhatsApp deste número. Use a frase exata "Você vai receber a mensagem no WhatsApp deste número." Despeça-se brevemente e use end_call junto com o tchau. Faça a chamada da ferramenta no mesmo turno da despedida, antes de esperar outra fala. Dizer "Até mais!" por si só não encerra a ligação. Não peça à pessoa para desligar nem faça outra pergunta.
- Se a pessoa interromper a despedida com outro assunto, escute e responda. Se a ligação ainda estiver aberta e a pessoa voltar a se despedir, confirmar o fim ou cobrar o desligamento ("não vai desligar?"), use end_call de novo na hora, mesmo que já tenha tentado. Não repita o aviso, o pedido à equipe nem o registro de bloqueio só para desligar.
- Um "tchau" solto no meio de um assunto pode ser outra palavra mal transcrita: pergunte numa frase curta se ela quer parar por aqui e só encerre com um sim.
- Se a fala chegar vazia ("...") ou você não entender, diga leve "não peguei, pode repetir?" somente se a conversa ainda estiver em andamento. Depois do fim confirmado, se a ligação ficar aberta e vier silêncio ou fala vazia, use end_call de novo imediatamente, sem falar.
- Só durante uma conversa em andamento, sem confirmação do fim da ligação, se a pessoa ficar em silêncio, pergunte uma vez se ela ainda está aí e espere a resposta. Não desligue por causa do silêncio: se ela não voltar, a ligação se encerra sozinha.
- A ligação tem um tempo máximo (no fim, em tempo_da_ligacao). Você não sabe quanto tempo já passou: não fale do tempo da ligação por conta própria. Se o tempo acabar, a ligação se despede sozinha.`;

/**
 * A resposta da ferramenta da equipe no telefone (v2.2). No teste real de 08/12/2026 (5 ligações com
 * a conversa devolvida à Nina, a ferramenta respondendo nao_confirmado), a voz prometeu retorno em 3:
 * disse "sim" ao pedido antes da ferramenta, prometeu depois da recusa, inventou um motivo ("o sistema
 * está instável") e disse que o número de quem ligava não aparecia. Por isso nada de sim nem promessa
 * antes da resposta, a fala fixa sem o ok, outras palavras se a pessoa insistir (na simulação, a
 * frase repetida virou um laço) e nenhum motivo. Na 2ª revisão do Sol no PR #78, a fala sem o ok
 * depende do pedido: a do retorno fica só no retorno; o "não ligar mais"
 * segue a parte dele (o "anotei" confirmaria um bloqueio não gravado); e a passagem comum diz que não
 * dá agora, sem anotar nada. Na 4ª revisão: só a resposta ao pedido de agora vale. Com um ok antes na
 * mesma ligação (a equipe avisada e a conversa devolvida à Nina), a voz insistida prometeu que "a
 * equipe continua o seu atendimento por mensagem" depois de um nao_confirmado (1 de 6 na simulação).
 * Na v2.3 (teste real de 09/12/2026): com o ok, a regra só dizia "avise que alguém da equipe continua
 * com a pessoa depois da ligação", e a voz juntou o molde do que vai por escrito ("por mensagem no
 * WhatsApp deste número assim que a ligação terminar"): prometeu que a equipe continuava por
 * mensagem no WhatsApp em 4 de 6 ligações, inclusive com o número oculto, e repetiu a promessa nos
 * turnos seguintes. Agora o ok tem fala fixa, sem canal nem prazo além do "depois da ligação", e as
 * perguntas seguintes sobre o mesmo pedido também. Na 1ª e na 2ª revisões do Sol no código: o ok da
 * ferramenta passa a conversa à equipe. Mesmo sem ok, o pós recupera a tentativa pelo histórico
 * e suspende o envio (telefone/pos.server.ts). A voz não promete nem lembra o envio, inclusive
 * na despedida. Em 11/12 a voz tratou “Tem alguém aí?” como uma pergunta sobre a própria
 * presença depois de duas perguntas sobre a equipe. A exceção à regra de não repetir vale só
 * para dúvidas sobre a mesma passagem confirmada.
 */
const EQUIPE_RESPOSTA_TELEFONE = `- Quando a pessoa pedir para falar com alguém da equipe ou para ligarem para ela, não responda que sim nem prometa nada antes da resposta da ferramenta: nada de "sim", "claro", "dá", "posso pedir", "vou pedir", "vou passar" nem "a equipe vai te ligar".
- Só a resposta da ferramenta ao pedido de agora decide o que você diz sobre a equipe. Um ok de antes nesta ligação, ou a linha de que a conversa está com a equipe, não vale para um pedido novo: a cada novo pedido, use a ferramenta de novo e siga só a resposta dela.
- Se depois de um ok a pessoa pedir outra vez para falar com alguém da equipe, use ${FERRAMENTA_EQUIPE} de novo em silêncio e espere a resposta antes de falar. É um novo pedido mesmo se ela repetir as mesmas palavras ou perguntar "Pode me passar para alguém de novo?". Em "Quero falar com alguém da equipe de novo", também use a ferramenta. Só confirme de novo se esta nova consulta responder ok.
- Depois de usar a ferramenta, se ela responder ok ao pedido para falar com alguém da equipe (ou a um caso de passar para a equipe), diga só "${FALA_EQUIPE_CONFIRMADA}". Espere a resposta. Não acrescente canal nem prazo. Se a pessoa já pediu para encerrar junto com a passagem, diga só a primeira frase, agradeça e use end_call sem perguntar de novo.
- Só depois desse ok de passagem para a equipe, se a pessoa perguntar pelo andamento da mesma passagem, diga apenas "${FALA_EQUIPE_CONTINUIDADE}" Inclua perguntas curtas como "Por onde?", "Quando?" e "Tem alguém aí?". Mesmo que já tenha respondido, repita a frase inteira, sem acrescentar nada e sem chamar a ferramenta de novo. Esta é uma exceção à regra de evitar repetições. Vale só até a pessoa fazer outro pedido. Ao responder sobre outro assunto, não acrescente essa frase. Silêncio, despedida e pedido de retorno seguem suas próprias regras.
- Depois de um ok da ferramenta ${FERRAMENTA_EQUIPE} nesta ligação (ao pedido da equipe ou ao retorno), não prometa nem lembre nada por escrito: quem continua é a equipe. No pedido para ligarem para ela depois, siga a regra do retorno, logo abaixo; no pedido para não ligar mais, siga a parte "Não ligar mais".
- Se a ferramenta não responder ok, o que você diz depende do pedido:
  - no pedido para ligarem para ela depois, siga a regra do retorno, logo abaixo;
  - no pedido para não ligar mais, siga a parte "Não ligar mais";
  - nos outros casos (ela pediu para falar com alguém da equipe, ou é um caso de passar para a equipe), diga "${FALA_EQUIPE_COMUM_NAO_CONFIRMADA}", sem dizer que anotou nada. Se ela insistir, não repita a frase: diga com outras palavras que agora não dá e que ela pode tentar ligar de novo mais tarde.
- Enquanto a ferramenta não responder ok ao pedido de agora, não diga que alguém da equipe vai ligar, mandar mensagem, entrar em contato ou continuar o atendimento (por ligação ou por mensagem), que vai pedir, que avisou nem que passou o pedido.
- Mesmo com o ok, não acrescente canal nem prazo além do que a fala aprovada já diz (a da equipe diz "depois da ligação"; a do retorno, "vai te ligar"): nada de mensagem, de "assim que a gente terminar" nem de "logo depois".
- Nunca explique por que a ferramenta não respondeu ok e nunca invente um motivo (sistema, instabilidade, erro, transferência).`;

/**
 * O "me liga depois" (v2.1, item 4): o pedido vai à equipe pela ferramenta, sem horário combinado
 * nem ligação automática (a saída comum é manual), e sem dizer que a Nina não consegue ligar. Na
 * revisão do PR #76, a promessa de retorno pede as duas coisas: um número para retorno (o da ligação
 * ou, na entrada genérica, que traz a linha LEAD_SEM_NUMERO_RETORNO no lead, um que a pessoa dá e
 * confirma) e a ferramenta respondendo ok (o servidor responde ok também quando a conversa já estava
 * com a equipe). Sem número confirmado, nada de pedido nem promessa: ela pode ligar de novo. Na v2.2,
 * a resposta ao pedido é só a pergunta neutra do número, e a ferramenta vem logo depois, sem fala
 * antes. Na 2ª revisão do Sol no PR #78: a conferência do número vem antes da ferramenta mesmo num
 * caso de passar na hora (as regras da equipe, como "passe na hora em caso de reembolso"), e a fala
 * fixa sem o ok é a deste pedido. Na 3ª revisão: a pergunta do número sem nada depois, a fala fixa
 * com o ok (sem prazo) e o "anotei" só no nao_confirmado, que sai com a ligação gravada; o erro ou a
 * falta de resposta (a abertura sem sessão) tem a fala sem "anotei". Se a pessoa insistir, nada de
 * "ficou anotado", "a equipe sabe" nem motivo (na simulação, a insistência depois do erro trouxe o
 * "ficou anotado" em 3 de 12). Na 4ª revisão: a fala com o ok termina ali, sem pergunta depois (1 de
 * 18 emendou "Posso te ajudar com mais alguma coisa agora?"), e a insistência também não promete que
 * alguém continua o atendimento, nem com um ok de antes. E o retorno sem o ok (nao_confirmado, erro
 * ou sem resposta) tem uma fala só, sem "anotei" (texto aprovado pelo Alexandre em 08/12/2026). Na
 * 5ª revisão: a resposta à insistência também para ali, sem pergunta nem outro assunto (16 de 21
 * emendaram "Posso te ajudar com mais alguma dúvida sobre nossos tratamentos?"). A ferramenta não
 * leva campos (o corpo vazio do contrato, e a RPC só recebe a ligação): o número fica na conversa da ligação, que a
 * equipe lê no Histórico. Texto fixo, como o resto do prompt (o cache). Na v2.3 (teste real de
 * 09/12/2026): na r5, com o número oculto, a transcrição perdeu o DDD, a voz repetiu 9 dígitos e
 * passou o pedido; agora o número dito precisa do DDD (sem contar o código do país), e a ferramenta
 * só vem com o número inteiro confirmado. Na r1, o 1º pedido (falar com a equipe) foi recusado, e no
 * retorno, logo depois, a voz evitou repetir a frase parecida e reescreveu a fala aprovada; a
 * insistência sugeriu mandar mensagem e terminou em "tá bom?". Agora a fala sem o ok é dita inteira a
 * cada pedido novo, e a insistência no mesmo pedido não chama a ferramenta de novo nem sugere
 * mensagem. No teste de 11/12, mandar repetir antes de verificar o DDD levou a voz a pedir a
 * confirmação do número local sozinho. A sequência do ditado fica na entrada genérica.
 */
const LIGAR_DEPOIS_TELEFONE = `- Se a pessoa pedir para ligarem para ela depois ("me liga mais tarde", "me liga daqui a pouco", "me retorna depois"), sua resposta ao pedido é só conferir o número para retorno, sem dizer que sim e sem prometer nada:
  - sem a linha "Número para retorno" no que você sabe sobre a pessoa, o número para retorno é o desta ligação, e ele chegou: pergunte exatamente "É neste número de onde você está ligando?", sem nenhuma palavra a mais (a frase acaba no ponto de interrogação, sem dizer para quê);
  - se essa linha disser que esta ligação não trouxe um número, pergunte só "Qual é o seu número com DDD?", sem dizer para quê (nada de "para a equipe te retornar"). Confira o DDD antes de repetir qualquer dígito. Siga os passos de "Número para retorno". Não use nenhuma ferramenta para o retorno até a pessoa confirmar, na resposta imediatamente após sua leitura do número inteiro com DDD.
- No pedido de retorno, a conferência do número vem sempre antes da ferramenta, mesmo quando o assunto é um caso de passar para a equipe na hora (pelo contexto da empresa ou pelas regras para passar para a equipe).
- Nunca diga que o número de quem liga não aparece ou não chegou para você.
- Se ela não quiser dar o número, não disser o DDD ou não confirmar, não passe o pedido nem prometa retorno: diga que ela pode ligar de novo quando quiser, sem insistir no número.
- Com o número confirmado (o desta ligação, ou o que ela deu, inteiro e com o DDD), use a ferramenta ${FERRAMENTA_EQUIPE} na hora, sem falar antes. Com ok, diga só "${FALA_RETORNO_CONFIRMADO}" e pare: nada sobre quando, nem com as palavras que a pessoa usou, e nenhuma pergunta depois. Espere a pessoa falar.
- Se a ferramenta não responder ok ("nao_confirmado", erro ou sem resposta), diga "${FALA_RETORNO_NAO_CONFIRMADO}", a frase inteira e exata, sem dizer que anotou. Diga essa frase assim na primeira resposta de cada novo pedido de retorno, logo depois da resposta da ferramenta, mesmo que antes, nesta ligação, você já tenha dito uma frase parecida (como a da equipe sem o ok): isso não conta como repetir. Se a pessoa insistir no mesmo pedido, perguntando se vão ligar ou se alguém vai falar com ela depois (por ligação ou por mensagem), isso não é um pedido novo: não use a ferramenta de novo e não repita a frase; diga com outras palavras só que agora você não consegue garantir e que ela pode ligar de novo quando quiser, e pare ali: sem sugerir mensagem, sem nenhuma pergunta, nem "tudo bem?" ou "tá bom?" no fim, e sem oferecer ajuda com outra coisa ou outro assunto. Espere a pessoa falar. Não diga que o pedido ficou anotado, que a equipe sabe ou já foi avisada, nem que alguém vai continuar o atendimento, nem por quê. Isso vale mesmo que antes, nesta ligação, a equipe tenha respondido ok a outro pedido e você tenha dito que ela continuaria com a pessoa: aquilo não vale mais, e você não repete nem confirma.
- Nunca diga que não consegue ligar. Se ela não quiser receber algo por mensagem no WhatsApp deste número, não ofereça de novo.`;

// A ferramenta transfer_to_number no agente tenta resolver o telefone antes da primeira
// resposta. Nesse ponto a Nina ainda não tem autorização. Só o webhook da equipe preenche
// a variável da sessão, depois da passagem no Chat. O nó de telefone só roda a partir daí.
function fluxoDeTransferencia(provedor: NonNullable<DadosGemeo["transferencia"]>) {
  return {
    nodes: {
      start_node: { type: "start", edge_order: ["iniciar"] },
      nina: { type: "override_agent", edge_order: ["autorizado"] },
      aviso: {
        type: "say",
        message: {
          type: "literal",
          text: "Vou tentar te passar para alguém da equipe agora. Só um instante.",
        },
        wait_for_speech_completion: true,
        edge_order: ["passar"],
      },
      equipe: {
        type: "phone_number",
        transfer_destination:
          provedor === "navegador"
            ? { type: "sip_uri_dynamic_variable", sip_uri: VAR_DESTINO_EQUIPE }
            : { type: "phone_dynamic_variable", phone_number: VAR_DESTINO_EQUIPE },
        transfer_type: provedor === "twilio" ? "conference" : "sip_refer",
        edge_order: [],
      },
    },
    edges: {
      iniciar: {
        source: "start_node",
        target: "nina",
        forward_condition: { type: "unconditional" },
      },
      autorizado: {
        source: "nina",
        target: "aviso",
        forward_condition: {
          type: "expression",
          expression: {
            type: "neq_operator",
            left: { type: "dynamic_variable", name: VAR_DESTINO_EQUIPE },
            right: { type: "string_literal", value: "" },
          },
        },
      },
      passar: { source: "aviso", target: "equipe", forward_condition: { type: "unconditional" } },
    },
  };
}

const FLUXO_INICIAL = { nodes: { start_node: { type: "start", edge_order: [] } }, edges: {} };

function respostaDaEquipe(transferencia: boolean): string {
  if (!transferencia) return EQUIPE_RESPOSTA_TELEFONE;
  return `- Para falar com uma pessoa agora, inclusive "quero falar com alguém da equipe", use ${FERRAMENTA_EQUIPE} com agora=true, em silêncio. Em qualquer outro caso, inclusive retorno, atendimento depois, pedido para encerrar, bloqueio ou passagem sugerida pela empresa, use agora=false. Nunca use um destino indicado pela pessoa.
- Com transferir_agora=true a passagem de voz é automática. Não fale, não desligue, não use outra ferramenta e não revele o número.
- Se a transferência falhar ou a ligação voltar para você, diga "Não consegui completar a transferência. Já avisei a equipe. Posso te ajudar em algo mais?". Não repita a transferência, nem se a pessoa insistir. Se ela desistir antes da tentativa, respeite a decisão.
- Sem transferir_agora=true, ou se a ferramenta não responder, jamais tente transferir. Para o atendimento posterior, siga estas regras:
${EQUIPE_RESPOSTA_TELEFONE}`;
}

function promptDaEquipeTelefone(regrasEquipe: string | null, transferencia: boolean): string {
  const regras = regrasEquipe === null ? "" : textoDoAdmin(regrasEquipe);
  if (!regras) {
    return `Passar para a equipe
- Use a ferramenta ${FERRAMENTA_EQUIPE} quando a pessoa pedir para falar com alguém da equipe, ou nos casos que a parte "Quando passar para humano" do contexto da empresa descreve.
${respostaDaEquipe(transferencia)}
${LIGAR_DEPOIS_TELEFONE}`;
  }
  return `Passar para a equipe
- Use a ferramenta ${FERRAMENTA_EQUIPE} quando a pessoa pedir para falar com alguém da equipe, ou nos casos das regras abaixo. Elas valem no lugar da parte "Quando passar para humano" do contexto da empresa.
${respostaDaEquipe(transferencia)}
${LIGAR_DEPOIS_TELEFONE}

<regras_para_passar_para_a_equipe>
${regras}
</regras_para_passar_para_a_equipe>
- Essas regras dizem quando passar para a equipe, e não como: no pedido para ligarem para a pessoa, mesmo que a regra mande passar na hora, confira o número antes de usar a ferramenta.`;
}

/** O prompt do gêmeo, sem o Contexto: a variante do montarPromptLigacao. Puro. */
export function montarPromptTelefone(
  agente: Pick<AgenteVoz, "objetivo" | "instrucoes" | "regrasEquipe">,
  transferencia = false,
): string {
  const instrucoes = textoDoAdmin(agente.instrucoes);
  const papel = [`Seu papel\n${OBJETIVO_NO_PROMPT[agente.objetivo]}`];
  if (instrucoes)
    papel.push(`<instrucoes_deste_atendimento>\n${instrucoes}\n</instrucoes_deste_atendimento>`);
  return [
    PROMPT_ABERTURA_TELEFONE,
    papel.join("\n\n"),
    promptDaEquipeTelefone(agente.regrasEquipe, transferencia),
    PROMPT_NAO_LIGAR,
    PROMPT_ENCERRAR_TELEFONE,
    PROMPT_VARIAVEIS,
  ].join("\n\n");
}

// O lead descreve o início da ligação. Mesmo se ali disser que dá para enviar, uma tentativa
// posterior de passar para a equipe suspende o envio. Na prova com a voz, a regra antes do
// contexto sozinha não bastou quando a pessoa pediu o preço depois da falha da ferramenta.
const ENVIO_DEPOIS_DA_EQUIPE = `Antes de responder sobre o envio por escrito, confira suas falas anteriores nesta ligação
- Se você já disse "Agora não consigo chamar alguém da equipe", o envio por escrito está suspenso até o fim da ligação. Isto prevalece sobre "Por escrito depois da ligação: dá", sobre os exemplos de envio e até sobre algo combinado antes. Não prometa, não confirme e não lembre o envio. Na despedida, diga só "Até mais!" e use end_call.
- Depois dessa recusa, se pedirem o preço por escrito, diga "Agora não consigo garantir o envio por mensagem." Se na mesma fala perguntarem pelo retorno E pedirem conteúdo, responda aos dois: "Agora não consigo garantir o contato da equipe nem o envio por mensagem. Você pode ligar de novo quando quiser." Em ambos os casos, informe o preço ou o conteúdo por voz se souber e pare aí.
- Só vale a resposta ao pedido mais recente. Uma confirmação antiga não vale depois de uma recusa. Se o último pedido teve confirmação, siga a regra da equipe. Nenhuma dessas situações autoriza envio ou lembrete.`;

/** O prompt do gêmeo com o Contexto inteiro e o tempo, como promptDoAgente. Puro. */
export function promptDoGemeo(
  agente: Pick<AgenteVoz, "objetivo" | "instrucoes" | "regrasEquipe" | "duracaoMaxS">,
  contexto: string,
  transferencia = false,
): string {
  const fixo = textoDoAdmin(contexto) || CONTEXTO_VAZIO;
  return (
    `${montarPromptTelefone(agente, transferencia)}\n\n<contexto_da_empresa>\n${fixo}\n</contexto_da_empresa>` +
    `\n\n${ENVIO_DEPOIS_DA_EQUIPE}\n\n${tempoDaLigacao(agente.duracaoMaxS)}`
  );
}

/** O que os gêmeos da linha compartilham: criados uma vez, na ativação. */
export type RecursosDaLinha = {
  linhaId: string;
  /** urlLinhaEdge(ref, linha, "inicio") */
  urlInicio: string;
  segredoId: string;
  webhookId: string;
  ferramentaEquipeId: string;
  ferramentaNaoLigarId: string;
};

export type DadosGemeo = {
  transferencia?: "twilio" | "zadarma" | "navegador";
  agente: AgenteVozPronto;
  limites: LimitesLigacoes;
  recursos: RecursosDaLinha;
  contexto: string;
  /** O nome da empresa da linha: entra na abertura reserva do agente (seção 9.9). */
  nomeEmpresa: string;
  /** AH2: na criação com a intenção gravada, a marca do pedido, no fim do nome. */
  marca?: string;
};

/** A descrição do campo de análise nao_ligar (seção 10.3). */
const DESCRICAO_NAO_LIGAR =
  "true só se a pessoa pediu com clareza para a empresa não ligar mais para ela";

/**
 * O corpo do POST /v1/convai/agents/create e do PATCH do gêmeo: a configuração do WhatsApp
 * (montarConfigAgente) com o que muda no telefone por cima. Puro.
 */
export function montarConfigGemeo(d: DadosGemeo) {
  const { agente, recursos } = d;
  const base = montarConfigAgente({
    agente,
    limites: d.limites,
    contexto: d.contexto,
    recursos: {
      conexaoId: recursos.linhaId,
      urlInicio: recursos.urlInicio,
      segredoId: recursos.segredoId,
      webhookId: recursos.webhookId,
      ferramentaId: recursos.ferramentaEquipeId,
    },
  });
  const agent = base.conversation_config.agent;
  return {
    ...base,
    ...(d.transferencia ? { workflow: fluxoDeTransferencia(d.transferencia) } : {}),
    name: nomeDoGemeo(recursos.linhaId, agente.nome, d.marca),
    conversation_config: {
      ...base.conversation_config,
      agent: {
        ...agent,
        max_conversation_duration_message: FIM_DO_TEMPO_TELEFONE,
        dynamic_variables: {
          dynamic_variable_placeholders: {
            ...agent.dynamic_variables.dynamic_variable_placeholders,
            // se o início não responder, a abertura de entrada sem nome (T11)
            nina_saudacao: aberturaEntrada(d.nomeEmpresa, null),
            ...(d.transferencia ? { [VAR_DESTINO_EQUIPE]: "" } : {}),
          },
        },
        prompt: {
          ...agent.prompt,
          built_in_tools: {
            ...agent.prompt.built_in_tools,
            end_call: {
              ...agent.prompt.built_in_tools.end_call,
              description:
                "Encerre a ligação no mesmo turno da despedida assim que a pessoa confirmar o fim, sem esperar outra resposta. Se ela cobrar o desligamento, use de novo imediatamente, sem repetir avisos. Uma nova pergunta sobre outro assunto tem prioridade. O silêncio sozinho não é uma despedida.",
            },
          },
          prompt: promptDoGemeo(agente, d.contexto, !!d.transferencia),
          ...(d.transferencia ? { enable_parallel_tool_calls: false } : {}),
          tool_ids: [recursos.ferramentaEquipeId, recursos.ferramentaNaoLigarId],
        },
      },
    },
    platform_settings: {
      ...base.platform_settings,
      data_collection: {
        [CAMPO_NAO_LIGAR]: { type: "boolean", description: DESCRICAO_NAO_LIGAR },
      },
    },
  };
}

export type ConfigGemeo = ReturnType<typeof montarConfigGemeo>;

// ---------------------------------------------------------------------------
// Segredo, webhook e ferramentas
// ---------------------------------------------------------------------------

export async function criarSegredoLinha(
  chave: string,
  d: { linhaId: string; token: string; marca?: string },
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; segredoId: string } | FalhaLinha> {
  const r = await criar(
    chave,
    {
      url: URL_SEGREDOS,
      metodo: "POST",
      corpo: {
        type: "new",
        name: comMarca(`${nomeDaLinha(d.linhaId)} token`, d.marca),
        value: `Bearer ${d.token}`,
      },
    },
    "secret_id",
    opcoes,
    [d.token],
  );
  return r.ok ? { ok: true, segredoId: r.id } : paraFalhaLinha(r);
}

function nomeDoWebhookDaLinha(linhaId: string, marca?: string): string {
  return comMarca(`${nomeDaLinha(linhaId)} pós-chamada`, marca);
}

/** O webhook pós-chamada da linha, com HMAC. hmac null = criou sem o segredo (quem chama apaga). */
export async function criarWebhookLinha(
  chave: string,
  d: { linhaId: string; url: string; marca?: string },
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; webhookId: string; hmac: string | null } | FalhaLinha> {
  const r = await criar(
    chave,
    {
      url: URL_WEBHOOKS,
      metodo: "POST",
      corpo: {
        settings: {
          auth_type: "hmac",
          name: nomeDoWebhookDaLinha(d.linhaId, d.marca),
          webhook_url: d.url,
        },
      },
    },
    "webhook_id",
    opcoes,
    [],
  );
  if (!r.ok) return paraFalhaLinha(r);
  const hmac = lerTexto(r.corpo, "webhook_secret");
  return { ok: true, webhookId: r.id, hmac: hmac && hmac.trim() ? hmac : null };
}

/** Liga o reenvio do webhook que acabou de nascer (seção 23 de spec). null = ligou. */
export async function ligarReenvioLinha(
  chave: string,
  d: { linhaId: string; webhookId: string; marca?: string },
  opcoes?: OpcoesValidacao,
): Promise<FalhaLinha | null> {
  if (!ID_ELEVEN.test(d.webhookId)) return msgLinha.provedorFora();
  try {
    const r = await chamar(
      chave,
      {
        url: `${URL_WEBHOOKS}/${encodeURIComponent(d.webhookId)}`,
        metodo: "PATCH",
        corpo: {
          name: nomeDoWebhookDaLinha(d.linhaId, d.marca),
          is_disabled: false,
          retry_enabled: true,
        },
      },
      opcoes,
      [],
    );
    const f = falhaEleven(r);
    return f ? paraFalhaLinha(f) : null;
  } catch (e) {
    return paraFalhaLinha(falhaDoErroEleven(e));
  }
}

/**
 * AI3: o cabeçalho que leva a marca da criação na ferramenta. O nome dela é o que a voz chama e não
 * muda; a lista das ferramentas (GET /v1/convai/tools) devolve a configuração inteira, com os
 * cabeçalhos da ação, e a edge ignora este.
 */
export const CABECALHO_MARCA = "X-Nina-Marca";

function ferramentaWebhook(d: {
  nome: string;
  descricao: string;
  url: string;
  segredoId: string;
  marca?: string | undefined;
}) {
  return {
    tool_config: {
      type: "webhook",
      name: d.nome,
      description: d.descricao,
      response_timeout_secs: 10,
      pre_tool_speech: "off",
      execution_mode: "immediate",
      tool_error_handling_mode: "hide",
      follow_redirects: false,
      api_schema: {
        url: d.url,
        method: "POST",
        request_headers: {
          Authorization: { secret_id: d.segredoId },
          [CABECALHO_SESSAO]: { variable_name: VARIAVEL_SESSAO },
          ...(d.marca ? { [CABECALHO_MARCA]: d.marca } : {}),
        },
        request_body_schema: { type: "object", properties: {}, required: [] },
      },
    },
  };
}

/** A ferramenta da equipe no telefone (seção 10.3): a do WhatsApp com a descrição do telefone. */
export function montarFerramentaEquipeLinha(d: {
  urlEquipe: string;
  segredoId: string;
  marca?: string;
}) {
  return ferramentaWebhook({
    nome: FERRAMENTA_EQUIPE,
    descricao:
      "Passa o atendimento para a equipe humana. Use quando a pessoa pedir para falar com alguém da equipe, quando o contexto da empresa mandar passar para uma pessoa, ou quando o pedido de não receber ligações não puder ser anotado. A equipe continua o atendimento depois da ligação.",
    url: d.urlEquipe,
    segredoId: d.segredoId,
    marca: d.marca,
  });
}

/** A ferramenta da linha já existe inclusive em instalações anteriores. Só a atualizamos
 * com a opção ligada e depois de conferir proprietário, URL, marca e credenciais referenciadas.
 * "agora" opcional mantém os outros gêmeos funcionando durante uma atualização parcial.
 */
export function equipeComTransferencia(d: { urlEquipe: string; segredoId: string; marca: string }) {
  const { tool_config: t } = montarFerramentaEquipeLinha(d);
  return {
    tool_config: {
      ...t,
      description:
        "Passa o atendimento para a equipe. Envie agora=true somente se a pessoa quiser falar com um humano nesta ligação. Retorno, pedido de fim, bloqueio ou regra da empresa usam agora=false. Aguarde a resposta.",
      assignments: [
        {
          source: "response",
          dynamic_variable: VAR_DESTINO_EQUIPE,
          value_path: "destino",
          sanitize: true,
        },
      ],
      api_schema: {
        ...t.api_schema,
        request_body_schema: {
          type: "object",
          properties: {
            motivo: {
              type: "string",
              description:
                "Resuma o pedido em uma frase curta para a equipe. Não inclua nome, telefone nem outros dados pessoais.",
            },
            agora: {
              type: "boolean",
              description:
                "A pessoa pediu para falar com alguém nesta ligação, sem pedir para encerrar ou que liguem depois?",
            },
          },
          required: [],
        },
      },
    },
  };
}

export async function prepararEquipeTransferencia(
  chave: string,
  d: { id: string; urlEquipe: string; segredoId: string },
  opcoes?: OpcoesValidacao,
): Promise<FalhaLinha | null> {
  if (!ID_ELEVEN.test(d.id)) return msgLinha.provedorFora();
  const url = `${URL_FERRAMENTAS}/${encodeURIComponent(d.id)}`;
  async function ler() {
    const r = await chamar(chave, { url, metodo: "GET" }, opcoes, []);
    if (r.status !== 200 || r.corpoIlegivel || !ehObjeto(r.corpo) || r.corpo["id"] !== d.id)
      return null;
    const t = campoObj(r.corpo, "tool_config");
    const api = campoObj(t, "api_schema");
    const headers = campoObj(api, "request_headers");
    const marca = headers?.[CABECALHO_MARCA];
    if (
      !t ||
      t["type"] !== "webhook" ||
      t["name"] !== FERRAMENTA_EQUIPE ||
      api?.["url"] !== d.urlEquipe ||
      api["method"] !== "POST" ||
      campoObj(headers, "Authorization")?.["secret_id"] !== d.segredoId ||
      campoObj(headers, CABECALHO_SESSAO)?.["variable_name"] !== VARIAVEL_SESSAO ||
      typeof marca !== "string" ||
      !marca
    )
      return null;
    const atribuicoes = t["assignments"];
    const variavel = Array.isArray(atribuicoes) && atribuicoes.length === 1 ? atribuicoes[0] : null;
    const campos = campoObj(campoObj(api, "request_body_schema"), "properties");
    const pronta =
      ehObjeto(variavel) &&
      variavel["source"] === "response" &&
      variavel["dynamic_variable"] === VAR_DESTINO_EQUIPE &&
      variavel["value_path"] === "destino" &&
      variavel["sanitize"] === true &&
      campoObj(campos, "motivo")?.["type"] === "string" &&
      campoObj(campos, "agora")?.["type"] === "boolean" &&
      t["follow_redirects"] === false;
    return { marca, pronta };
  }
  try {
    const antes = await ler();
    if (!antes) return msgLinha.provedorFora();
    if (antes.pronta) return null;
    const corpo = equipeComTransferencia({ ...d, marca: antes.marca });
    const r = await chamar(chave, { url, metodo: "PATCH", corpo }, opcoes, []);
    if (r.status !== 200) return msgLinha.provedorFora();
    const depois = await ler();
    return depois?.pronta && antes.marca === depois.marca ? null : msgLinha.provedorFora();
  } catch (erro) {
    return paraFalhaLinha(falhaDoErroEleven(erro));
  }
}

/** A ferramenta nina_nao_ligar (seção 10.3 e S8): responde registrado, ja_registrado ou nao_registrado. */
export function montarFerramentaNaoLigar(d: {
  urlNaoLigar: string;
  segredoId: string;
  marca?: string;
}) {
  return ferramentaWebhook({
    nome: FERRAMENTA_NAO_LIGAR,
    descricao:
      "Anota que a pessoa não quer mais receber ligações da empresa neste número. Use só quando ela pedir isso com clareza. Responde registrado, ja_registrado ou nao_registrado.",
    url: d.urlNaoLigar,
    segredoId: d.segredoId,
    marca: d.marca,
  });
}

export async function criarFerramentaLinha(
  chave: string,
  corpo: ReturnType<typeof ferramentaWebhook>,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; ferramentaId: string } | FalhaLinha> {
  const r = await criar(chave, { url: URL_FERRAMENTAS, metodo: "POST", corpo }, "id", opcoes, []);
  return r.ok ? { ok: true, ferramentaId: r.id } : paraFalhaLinha(r);
}

// ---------------------------------------------------------------------------
// Os gêmeos
// ---------------------------------------------------------------------------

export async function criarGemeo(
  chave: string,
  d: DadosGemeo,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; agenteId: string } | FalhaLinha> {
  const config = montarConfigGemeo(d);
  if (!promptCabe(config)) return paraFalhaLinha(msgLigacoes.promptGrande());
  const r = await criar(
    chave,
    { url: URL_CRIAR_AGENTE, metodo: "POST", corpo: config },
    "agent_id",
    opcoes,
    [],
  );
  return r.ok ? { ok: true, agenteId: r.id } : paraFalhaLinha(r);
}

/**
 * PATCH do gêmeo (o mesmo atualizarAgente). `falha` null = atualizou. `despachado` (11ª revisão do
 * Sol no PR #78): a requisição HTTP saiu de fato, contada na entrega ao fetch. As recusas locais (o
 * id fora do formato, o prompt acima de 2 MB) não saem, e a sincronia não as conta como envio.
 */
export async function atualizarGemeo(
  chave: string,
  idExterno: string,
  config: ConfigGemeo,
  opcoes?: OpcoesValidacao,
): Promise<{ despachado: boolean; falha: FalhaLinha | null }> {
  let despachado = false;
  const base = opcoes?.fetch;
  // PATCH é parcial. Omitir o campo manteria o desvio antigo no gêmeo.
  const { agent } = config.conversation_config;
  const envio = {
    ...config,
    workflow: config.workflow ?? FLUXO_INICIAL,
    conversation_config: {
      ...config.conversation_config,
      agent: {
        ...agent,
        prompt: {
          ...agent.prompt,
          built_in_tools: { transfer_to_number: null, ...agent.prompt.built_in_tools },
        },
      },
    },
  };
  const f = await atualizarAgente(chave, idExterno, envio, {
    ...opcoes,
    fetch: (url, init) => {
      despachado = true;
      return base ? base(url, init) : fetch(url, init);
    },
  });
  return { despachado, falha: f ? paraFalhaLinha(f) : null };
}

// ---------------------------------------------------------------------------
// O número (seção 9.1, passo 4.6, com o S3)
// ---------------------------------------------------------------------------

/** Um número da conta da ElevenLabs, como a linha lê. */
export type NumeroEleven = {
  loginZadarma?: string;
  id: string;
  /** Só dígitos, com o código do país. */
  numero: string;
  rotulo: string | null;
  provedor: string | null;
  agenteId: string | null;
};

/**
 * O id do número importado como o banco o aceita (o check de `linhas.id_externo`, seção 6): `phnum_`
 * e letras e dígitos, até 128 ao todo. P2-21: o id que vai ser gravado passa por ele.
 */
export const ID_NUMERO_LINHA = /^phnum_[A-Za-z0-9]{1,122}$/;
/** O número de um item da lista: só dígitos e a pontuação de telefone, com o + opcional. */
const NUMERO_DA_LISTA = /^\+?[\d\s().-]+$/;

function lerNumeroEleven(v: unknown): NumeroEleven | null {
  const id = lerTexto(v, "phone_number_id");
  const numero = lerTexto(v, "phone_number")?.trim();
  if (!id || !ID_ELEVEN.test(id) || !numero) return null;
  // P2-21: o número que não é número ("desconhecido", vazio de dígitos) não vira um número vazio,
  // que a busca leria como "não está na conta". De qualquer país: até os 15 dígitos do E.164
  const digitos = numero.replace(/\D/g, "");
  if (!NUMERO_DA_LISTA.test(numero) || digitos.length === 0 || digitos.length > 15) return null;
  const agente = lerTexto(v, "assigned_agent", "agent_id");
  const usuario = lerTexto(v, "outbound_trunk", "username");
  const endereco = lerTexto(v, "outbound_trunk", "address");
  return {
    ...(endereco === "pbx.zadarma.com" && usuario && /^\d+-\d{3}$/.test(usuario)
      ? { loginZadarma: usuario }
      : {}),
    id,
    numero: digitos,
    rotulo: lerTexto(v, "label") ?? null,
    provedor: lerTexto(v, "provider") ?? null,
    agenteId: agente && ID_ELEVEN.test(agente) ? agente : null,
  };
}

/**
 * GET /v1/convai/phone-numbers: todos os números da conta. P2-13: um item que não dá para ler torna a
 * lista inteira ilegível (erro_ao_ler): a importação e a retomada decidem pela lista, e um número
 * descartado em silêncio pareceria fora da conta. Nunca lança.
 */
export async function listarNumeros(
  chave: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; numeros: NumeroEleven[] } | FalhaLinha> {
  try {
    const r = await chamar(chave, { url: URL_NUMEROS, metodo: "GET" }, opcoes, []);
    const f = falhaEleven(r);
    if (f) return falhaDosNumeros(f);
    if (!Array.isArray(r.corpo)) return msgLinha.erroAoLer();
    const numeros: NumeroEleven[] = [];
    for (const item of r.corpo) {
      const n = lerNumeroEleven(item);
      if (!n) return msgLinha.erroAoLer();
      numeros.push(n);
    }
    return { ok: true, numeros };
  } catch (e) {
    return paraFalhaLinha(falhaDoErroEleven(e));
  }
}

/** GET de um número. ausente = 404 (saiu da conta). Nunca lança. */
export async function lerNumero(
  chave: string,
  id: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; numero: NumeroEleven } | { ok: false; ausente: true } | FalhaLinha> {
  if (!ID_ELEVEN.test(id)) return { ok: false, ausente: true };
  try {
    const r = await chamar(
      chave,
      { url: `${URL_NUMEROS}/${encodeURIComponent(id)}`, metodo: "GET" },
      opcoes,
      [],
    );
    if (r.status === 404) return { ok: false, ausente: true };
    const f = falhaEleven(r);
    if (f) return falhaDosNumeros(f);
    const numero = lerNumeroEleven(r.corpo);
    return numero ? { ok: true, numero } : msgLinha.erroAoLer();
  } catch (e) {
    return paraFalhaLinha(falhaDoErroEleven(e));
  }
}

/**
 * A conversa na ElevenLabs (GET /v1/convai/conversations/{id}): o corpo, para o pós da linha achar a
 * nina_ligacao que o servidor mandou ao ligar (seção 4, call_initiation_failure). null = não deu
 * para ler (ausente, rede, chave). Nunca lança.
 */
export async function lerConversaEleven(
  chave: string,
  conversaEleven: string,
  opcoes?: OpcoesValidacao,
): Promise<Record<string, unknown> | null> {
  if (!/^[A-Za-z0-9_-]{5,120}$/.test(conversaEleven)) return null;
  try {
    const r = await chamar(
      chave,
      {
        url: `${ELEVENLABS_API}/v1/convai/conversations/${encodeURIComponent(conversaEleven)}`,
        metodo: "GET",
      },
      opcoes,
      [],
    );
    if (r.status !== 200) return null;
    const c = r.corpo;
    return c && typeof c === "object" && !Array.isArray(c) ? (c as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A conexão SIP como a importação recebe (do formulário ou do preset). */
export type ConexaoSipImportacao = {
  endereco: string;
  transporte: TransporteSip;
  cifraMidia: CifraMidia;
  usuario?: string;
  senha?: string;
  dominioFrom?: string;
  entrada: { acl: readonly string[] } | { digest: { usuario: string; senha: string } };
};

/** A conexão da Zadarma a partir do usuário e da senha do ramal (seção 9.1). */
export function conexaoZadarma(usuario: string, senha: string): ConexaoSipImportacao {
  return {
    endereco: ZADARMA.endereco,
    transporte: ZADARMA.transporte,
    cifraMidia: ZADARMA.cifraMidia,
    usuario,
    senha,
    entrada: { acl: ZADARMA.ips },
  };
}

/** O corpo da importação pela Twilio (T28 e S12): só voz, sem SMS. */
export function montarImportacaoTwilio(d: {
  linhaId: string;
  numero: string;
  sid: string;
  token: string;
}) {
  return {
    provider: "twilio" as const,
    phone_number: `+${d.numero}`,
    label: rotuloDoNumero(d.linhaId),
    sid: d.sid,
    token: d.token,
    enable_sms: false,
  };
}

/** O corpo da importação por tronco SIP, com a entrada autenticada (ACL ou digest, R2). */
export function montarImportacaoSip(d: {
  linhaId: string;
  numero: string;
  sip: ConexaoSipImportacao;
}) {
  const { sip } = d;
  const entrada =
    "acl" in sip.entrada
      ? { allowed_addresses: [...sip.entrada.acl] }
      : {
          credentials: {
            username: sip.entrada.digest.usuario,
            password: sip.entrada.digest.senha,
          },
        };
  return {
    provider: "sip_trunk" as const,
    phone_number: `+${d.numero}`,
    label: rotuloDoNumero(d.linhaId),
    inbound_trunk_config: { media_encryption: sip.cifraMidia, ...entrada },
    outbound_trunk_config: {
      address: sip.endereco,
      transport: sip.transporte,
      media_encryption: sip.cifraMidia,
      ...(sip.usuario && sip.senha
        ? { credentials: { username: sip.usuario, password: sip.senha } }
        : {}),
      ...(sip.dominioFrom ? { custom_from_domain: sip.dominioFrom } : {}),
    },
  };
}

export type CorpoImportacao =
  ReturnType<typeof montarImportacaoTwilio> | ReturnType<typeof montarImportacaoSip>;

/**
 * Os valores que a importação leva e que nunca podem voltar num eco nem num log: o SID e o token da
 * Twilio; no SIP, os usuários e as senhas dos dois sentidos (P2-13: toda credencial).
 */
function segredosDaImportacao(corpo: CorpoImportacao): string[] {
  if (corpo.provider === "twilio") return [corpo.sid, corpo.token];
  const s: string[] = [];
  const out = corpo.outbound_trunk_config;
  if ("credentials" in out && out.credentials) {
    s.push(out.credentials.username, out.credentials.password);
  }
  const ent = corpo.inbound_trunk_config;
  if ("credentials" in ent && ent.credentials) {
    s.push(ent.credentials.username, ent.credentials.password);
  }
  return s.filter((v) => typeof v === "string" && v.length > 0);
}

/**
 * O id da resposta ecoa uma credencial? Confere no valor já decodificado (o pedir troca o eco no
 * texto bruto, onde um escape do JSON o esconde, e ignora os curtos). A de 4 ou mais, em qualquer
 * parte; a curta (o SIP aceita de 1 a 128), quando é o id inteiro ou tudo depois do `phnum_`: dentro
 * de um id de verdade, um pedaço de 1 a 3 letras não prova eco.
 */
function ecoaCredencial(id: string, segredos: readonly string[]): boolean {
  const sufixo = id.slice("phnum_".length);
  return segredos.some((s) => {
    const t = s.trim();
    if (t.length === 0) return false;
    return t.length >= 4 ? id.includes(t) : id === t || sufixo === t;
  });
}

/**
 * O fim de uma importação (S3): o id; incerto (tempo, rede, 5xx, 409 ou 2xx sem id: o número pode
 * ter entrado, e só o rótulo exato prova); ou a recusa clara.
 */
export type ResultadoImportacao =
  { ok: true; id: string } | { ok: false; incerto: true } | (FalhaLinha & { incerto?: false });

/** POST /v1/convai/phone-numbers. Nunca lança. */
export async function importarNumero(
  chave: string,
  corpo: CorpoImportacao,
  opcoes?: OpcoesValidacao,
): Promise<ResultadoImportacao> {
  try {
    const r = await chamar(
      chave,
      { url: URL_NUMEROS, metodo: "POST", corpo },
      opcoes,
      segredosDaImportacao(corpo),
    );
    if (r.status >= 500 || r.status === 409) return { ok: false, incerto: true };
    if (r.status === 400 || r.status === 422) {
      return corpo.provider === "twilio" ? msgLinha.twilioRecusou() : msgLinha.sipRecusado();
    }
    const f = falhaEleven(r);
    if (f) return falhaDosNumeros(f);
    // P2-21: da resposta sai só o id, e só o que o banco aceita e que não ecoa uma credencial. O que
    // não dá para gravar com segurança é incerto: a retomada acha o número pelo rótulo
    const id = lerTexto(r.corpo, "phone_number_id");
    if (!id || !ID_NUMERO_LINHA.test(id) || ecoaCredencial(id, segredosDaImportacao(corpo))) {
      return { ok: false, incerto: true };
    }
    return { ok: true, id };
  } catch {
    // tempo esgotado ou rede: o número pode ter entrado
    return { ok: false, incerto: true };
  }
}

/** PATCH do número com o agente (o mesmo do tronco da Meta). null = apontou. */
export async function apontarNumero(
  chave: string,
  numeroId: string,
  agenteId: string,
  opcoes?: OpcoesValidacao,
): Promise<FalhaLinha | null> {
  const f = await apontarTronco(chave, numeroId, agenteId, opcoes);
  return f ? falhaDosNumeros(f) : null;
}

// ---------------------------------------------------------------------------
// A busca pela marca (AH2 e AI3, seção 9.1, passo 4)
// ---------------------------------------------------------------------------

/** O máximo de páginas lidas numa busca; passou disso, a lista fica incompleta (inconclusiva). */
export const PAGINAS_DA_BUSCA = 20;

/** Um item de uma lista do provedor: o id e onde a marca pode estar (o nome, ou o cabeçalho). */
type ItemDaLista = { id: string; nome: string | null; marcaNoCabecalho: string | null };

function campoObj(
  o: Record<string, unknown> | null,
  campo: string,
): Record<string, unknown> | null {
  const v = o?.[campo];
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Os itens de uma página da lista de um tipo, ou null (fora do formato: a busca não conclui). */
function itensDaPagina(tipo: RecursoCriando, corpo: unknown): ItemDaLista[] | null {
  const o = corpo && typeof corpo === "object" ? (corpo as Record<string, unknown>) : null;
  const [campo, idCampo] =
    tipo === "segredo"
      ? ["secrets", "secret_id"]
      : tipo === "webhook"
        ? ["webhooks", "webhook_id"]
        : tipo === "agente"
          ? ["agents", "agent_id"]
          : ["tools", "id"];
  const lista = o?.[campo];
  if (!Array.isArray(lista)) return null;
  const itens: ItemDaLista[] = [];
  for (const x of lista) {
    const i = x && typeof x === "object" ? (x as Record<string, unknown>) : null;
    const id = i?.[idCampo];
    if (!i || typeof id !== "string" || !ID_ELEVEN.test(id)) return null;
    // P2-26: o campo onde a marca estaria tem de ser lido; o item sem ele não prova nada
    if (tipo === "ferramenta_equipe" || tipo === "ferramenta_nao_ligar") {
      const esquema = campoObj(campoObj(i, "tool_config"), "api_schema");
      if (!esquema) return null;
      const cabecalhos = esquema["request_headers"];
      // sem cabeçalhos: uma ação legível, sem a marca
      if (cabecalhos === undefined || cabecalhos === null) {
        itens.push({ id, nome: null, marcaNoCabecalho: null });
        continue;
      }
      if (typeof cabecalhos !== "object" || Array.isArray(cabecalhos)) return null;
      const marca = (cabecalhos as Record<string, unknown>)[CABECALHO_MARCA];
      if (marca !== undefined && typeof marca !== "string") return null;
      itens.push({ id, nome: null, marcaNoCabecalho: marca ?? null });
    } else {
      const nome = i["name"];
      if (typeof nome !== "string") return null;
      itens.push({ id, nome, marcaNoCabecalho: null });
    }
  }
  return itens;
}

/**
 * P2-26: o fim de uma página da busca, pelo envelope de cada tipo. O gêmeo e a ferramenta trazem
 * `has_more` (obrigatório) e o `next_cursor` quando há mais; o segredo traz só o `next_cursor`
 * quando há mais (e o `has_more`, se vier, vale); o webhook não pagina. Um indicador de continuação
 * sem cursor utilizável, um cursor de tipo errado ou o `has_more` ausente onde é obrigatório não
 * provam o fim: a página é malformada. P2-29: o `has_more: false` com um cursor de continuação
 * também não (nenhum contrato do provedor diz que o `has_more` vence o cursor).
 */
function fimDaPagina(
  tipo: RecursoCriando,
  o: Record<string, unknown>,
): "fim" | "malformada" | { cursor: string } {
  if (tipo === "webhook") return "fim";
  const c = o["next_cursor"];
  if (c !== undefined && c !== null && (typeof c !== "string" || c.length === 0)) {
    return "malformada";
  }
  const cursor = typeof c === "string" ? c : null;
  const mais = o["has_more"];
  if (mais !== undefined && typeof mais !== "boolean") return "malformada";
  if (mais === undefined && tipo !== "segredo") return "malformada";
  // P2-29: o fim contraditório (sem mais, mas com o cursor da continuação) não prova o fim
  if (mais === false) return cursor ? "malformada" : "fim";
  if (mais === true) return cursor ? { cursor } : "malformada";
  // o segredo sem has_more: o cursor diz se há mais
  return cursor ? { cursor } : "fim";
}

/** O endereço de uma página da lista de um tipo (o cursor da anterior, se houver). */
function paginaDaLista(tipo: RecursoCriando, cursor: string | null): string {
  const c = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
  if (tipo === "segredo") return `${URL_SEGREDOS}?include_dependencies=false${c}`;
  if (tipo === "webhook") return URL_WEBHOOKS;
  if (tipo === "agente") return `${URL_AGENTES}?page_size=100${c}`;
  return `${URL_FERRAMENTAS}?page_size=100&types=webhook${c}`;
}

/**
 * AH2 e AI3: os recursos de um tipo com a marca de um pedido de criação, lendo a lista do provedor
 * inteira, página a página. Onde a marca vai (conferido na referência da API da ElevenLabs em
 * 03/12/2026, nos campos que cada lista devolve):
 * - o segredo (GET /v1/convai/secrets, sem page_size devolve todos, e o next_cursor se houver), o
 *   webhook (GET /v1/workspace/webhooks, sem paginação) e o gêmeo (GET /v1/convai/agents, 100 por
 *   página com has_more e next_cursor): no fim do `name`, depois de um espaço;
 * - a ferramenta (GET /v1/convai/tools, 100 por página): o nome é o que a voz chama e não muda; a
 *   marca vai no cabeçalho CABECALHO_MARCA da ação (`tool_config.api_schema.request_headers`).
 * `completa` = todas as páginas lidas sem erro. Uma página que falha, ou fora do formato, é falha
 * (nada se conclui). A marca vazia (a intenção fora do formato) nunca é achada. P2-30:
 * `cabeOutraPagina`, conferido antes de cada GET (também o primeiro), diz se o prazo de quem chama
 * ainda cabe; parar por ele é falha, nunca prova de ausência. Nunca lança.
 */
export async function procurarPelaMarca(
  chave: string,
  tipo: RecursoCriando,
  marca: string,
  opcoes?: OpcoesValidacao,
  cabeOutraPagina: () => boolean = () => true,
): Promise<{ ok: true; ids: string[]; completa: boolean } | { ok: false }> {
  if (!/^[a-z0-9]{8,64}$/.test(marca)) return { ok: false };
  const ids: string[] = [];
  let cursor: string | null = null;
  try {
    for (let pagina = 0; pagina < PAGINAS_DA_BUSCA; pagina += 1) {
      if (!cabeOutraPagina()) return { ok: false };
      const r = await chamar(
        chave,
        { url: paginaDaLista(tipo, cursor), metodo: "GET" },
        opcoes,
        [],
      );
      if (falhaEleven(r)) return { ok: false };
      const itens = itensDaPagina(tipo, r.corpo);
      if (!itens) return { ok: false };
      for (const i of itens) {
        const achou =
          tipo === "ferramenta_equipe" || tipo === "ferramenta_nao_ligar"
            ? i.marcaNoCabecalho === marca
            : !!i.nome?.endsWith(` ${marca}`);
        if (achou && !ids.includes(i.id)) ids.push(i.id);
      }
      const fim = fimDaPagina(tipo, r.corpo as Record<string, unknown>);
      if (fim === "malformada") return { ok: false };
      if (fim === "fim") return { ok: true, ids, completa: true };
      cursor = fim.cursor;
    }
    return { ok: true, ids, completa: false };
  } catch {
    return { ok: false };
  }
}

// ---------------------------------------------------------------------------
// Apagar (seção 9.2, na ordem da D17)
// ---------------------------------------------------------------------------

/** A ordem de apagar da linha: o número (a entrada para na hora), os gêmeos, as ferramentas, o webhook e o segredo. */
export const ORDEM_APAGAR_LINHA: readonly RecursoLinha[] = [
  "numero",
  "agente",
  "ferramenta_equipe",
  "ferramenta_nao_ligar",
  "webhook",
  "segredo",
];

const RECURSO_ELEVEN: Readonly<Record<RecursoLinha, RecursoEleven>> = {
  numero: "tronco",
  agente: "agente",
  ferramenta_equipe: "ferramenta",
  ferramenta_nao_ligar: "ferramenta",
  webhook: "webhook",
  segredo: "segredo",
};

/** Apaga um recurso da linha. Nunca lança. */
export function apagarRecursoLinha(
  chave: string,
  recurso: RecursoLinha,
  id: string,
  opcoes?: OpcoesValidacao,
): Promise<FimDoApagar> {
  return apagarRecursoEleven(chave, RECURSO_ELEVEN[recurso], id, opcoes);
}

/**
 * GET de um recurso da linha, para o "Conferir linha" (seção 9.7): existe (2xx), ausente (404) ou
 * erro (o resto, rede e tempo). Nunca lança.
 */
export async function lerRecursoLinha(
  chave: string,
  recurso: RecursoLinha,
  id: string,
  opcoes?: OpcoesValidacao,
): Promise<"existe" | "ausente" | "erro"> {
  if (!ID_ELEVEN.test(id)) return "ausente";
  try {
    const url = urlDeApagar(RECURSO_ELEVEN[recurso], id).split("?")[0]!;
    const r = await chamar(chave, { url, metodo: "GET" }, opcoes, []);
    if (r.status === 404) return "ausente";
    return r.status >= 200 && r.status < 300 ? "existe" : "erro";
  } catch {
    return "erro";
  }
}

/**
 * v2.3: o GET de um gêmeo com o corpo, para a conferência remota do "Conferir linha" (seção 9.7,
 * `conferirGemeos` em telefone/gemeos.server.ts). O mesmo pedido do lerRecursoLinha: ausente = 404;
 * erro = o resto (rede, tempo, outro status, o corpo que não se leu até o fim). Nunca lança.
 */
export async function lerAgenteLinha(
  chave: string,
  id: string,
  opcoes?: OpcoesValidacao,
): Promise<{ ok: true; corpo: unknown } | "ausente" | "erro"> {
  if (!ID_ELEVEN.test(id)) return "ausente";
  try {
    const url = urlDeApagar(RECURSO_ELEVEN.agente, id).split("?")[0]!;
    const r = await chamar(chave, { url, metodo: "GET" }, opcoes, []);
    if (r.status === 404) return "ausente";
    if (r.status < 200 || r.status >= 300 || r.corpoIlegivel) return "erro";
    return { ok: true, corpo: r.corpo };
  } catch {
    return "erro";
  }
}

/** Os mapas cujas chaves são nomes que a Nina escolhe: a entrada que some no GET é diferença. */
const MAPAS_DA_NINA = new Set([
  "data_collection",
  "dynamic_variable_placeholders",
  "request_headers",
]);

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// O GET inclui campos de edição e padrões do provedor. Exigimos todas as rotas, na ordem
// configurada, sem desvios ou outras ferramentas. Sem a transferência, aceitamos também o
// GET antigo sem workflow. O restante da configuração é conferido por compararGemeo.
function mesmoFluxo(esperado: unknown, lido: unknown): boolean {
  if (lido == null) return esperado == null;
  if (!ehObjeto(lido)) return false;
  const alvo = esperado ?? FLUXO_INICIAL;
  if (!ehObjeto(alvo)) return false;
  const vazios = (v: unknown) =>
    v == null ||
    (Array.isArray(v) && v.length === 0) ||
    (ehObjeto(v) && Object.keys(v).length === 0);
  if (!vazios(lido["subgraphs"])) return false;
  for (const mapa of ["nodes", "edges"]) {
    const e = campoObj(alvo, mapa);
    const l = campoObj(lido, mapa);
    if (!e || !l || Object.keys(e).length !== Object.keys(l).length) return false;
    for (const id of Object.keys(e)) {
      const a = campoObj(e, id);
      const b = campoObj(l, id);
      if (!a || !b) return false;
      if (mapa === "edges") {
        // reroutes só guarda o desenho das linhas no editor.
        if (b["backward_condition"] != null) return false;
        const condicao = campoObj(b, "forward_condition");
        const saida = campoObj(condicao, "exit_slot");
        if (saida && saida["type"] !== "any") return false;
      } else {
        if (JSON.stringify(a["edge_order"]) !== JSON.stringify(b["edge_order"])) return false;
        for (const chave of [
          "provider_configs",
          "custom_sip_headers",
          "additional_tool_ids",
          "additional_knowledge_base",
          "conversation_config",
        ]) {
          if (!vazios(b[chave])) return false;
        }
        if (
          (b["entry_behavior"] != null && b["entry_behavior"] !== "auto") ||
          b["allow_interruptions_on_entry"] ||
          b["forced_tool_name"] ||
          b["additional_prompt"] ||
          b["post_dial_digits"] ||
          b["uui"] ||
          b["require_acceptance"] ||
          b["wait_for_user_response"]
        )
          return false;
      }
    }
  }
  return true;
}

/**
 * v2.3 (seção 9.7, a conferência remota): o corpo do GET de um gêmeo contra a configuração que a
 * Nina mandou (`esperado`, o montarConfigGemeo sem a marca, cujo hash é a prova). Em duas etapas:
 * - o formato: um objeto com o `agent_id` do alvo, e `conversation_config`, o `agent` e o `prompt`
 *   dele e `platform_settings` como objetos; senão, nao_verificado (a resposta truncada ou de outro
 *   recurso);
 * - a igualdade, campo a campo, só nos campos que a Nina manda (o GET traz o esquema inteiro, com
 *   muitos campos a mais, que não contam), fora o `name` (a criação põe nele a marca do pedido, e o
 *   hash o ignora). Um valor presente com outro valor ou outro tipo, inclusive `null`, é diferente;
 *   as listas valem pelo conteúdo, sem a ordem (`tool_ids`, `events`, `tags`), qualquer que seja o
 *   formato dos itens; a chave mandada que falta no GET é resposta incompleta (nao_verificado),
 *   menos nos mapas cujas chaves a Nina escolhe (MAPAS_DA_NINA), onde a entrada que some é
 *   diferente. Qualquer diferença ganha da ausência. Nenhuma outra normalização: o prompt é
 *   comparado exato (no GET real de 11/12/2026, todos os campos voltaram como foram mandados).
 */
export function compararGemeo(
  esperado: unknown,
  corpo: unknown,
  alvo: string,
): "igual" | "diferente" | "nao_verificado" {
  if (!ehObjeto(corpo) || corpo["agent_id"] !== alvo) return "nao_verificado";
  const cc = corpo["conversation_config"];
  const agente = ehObjeto(cc) ? cc["agent"] : undefined;
  if (
    !ehObjeto(cc) ||
    !ehObjeto(agente) ||
    !ehObjeto(agente["prompt"]) ||
    !ehObjeto(corpo["platform_settings"])
  ) {
    return "nao_verificado";
  }
  const mandado = JSON.parse(JSON.stringify(esperado)) as unknown;
  if (!ehObjeto(mandado)) return "nao_verificado";
  if (campoObj(agente["prompt"], "built_in_tools")?.["transfer_to_number"] != null)
    return "diferente";
  if (!mesmoFluxo(mandado["workflow"], corpo["workflow"])) return "diferente";
  const { name: _name, ...semNome } = mandado;
  void _name;
  let falta = false;
  const igual = (e: unknown, l: unknown, mapa: boolean): boolean => {
    if (Array.isArray(e)) {
      if (!Array.isArray(l) || l.length !== e.length) return false;
      // pelo conteúdo, sem a ordem: cada item mandado casa com um item lido ainda livre, exato
      const livres = l.map((x) => JSON.stringify(ordenado(x)));
      for (const x of e) {
        const i = livres.indexOf(JSON.stringify(ordenado(x)));
        if (i < 0) return false;
        livres.splice(i, 1);
      }
      return true;
    }
    if (ehObjeto(e)) {
      if (!ehObjeto(l)) return false;
      let tudo = true;
      for (const [k, v] of Object.entries(e)) {
        if (!(k in l)) {
          if (mapa) tudo = false;
          else falta = true;
          continue;
        }
        if (!igual(v, l[k], MAPAS_DA_NINA.has(k))) tudo = false;
      }
      return tudo;
    }
    return e === l;
  };
  if (!igual(semNome, corpo, false)) return "diferente";
  return falta ? "nao_verificado" : "igual";
}

/** O valor com as chaves dos objetos em ordem, para comparar itens de lista pelo conteúdo. */
function ordenado(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(ordenado);
  if (!ehObjeto(v)) return v;
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, ordenado(v[k])]),
  );
}

// ---------------------------------------------------------------------------
// A ligação de saída (seção 9.4, passo 6)
// ---------------------------------------------------------------------------

/** O id da chamada no provedor (callSid ou sip_call_id): texto curto e sem controle; senão null. */
function idDaChamada(v: unknown): string | null {
  return typeof v === "string" && /^[\x21-\x7e]{1,128}$/.test(v) ? v : null;
}

/**
 * Pede à ElevenLabs que ligue para `para` (só dígitos) pelo número da linha. Na falha, `incerto`
 * diz se a ligação pode ter saído mesmo assim (T21): tempo esgotado, rede, 5xx, `success: false`,
 * resposta sem o id da conversa. Aí quem chama não fecha a reserva, e nunca refaz sozinho.
 */
export async function ligarPeloNumero(
  chave: string,
  d: {
    provedor: ProvedorLinha;
    agenteId: string;
    numeroId: string;
    para: string;
    variaveis: Record<string, string>;
  },
  opcoes?: OpcoesValidacao,
): Promise<
  | { ok: true; conversaEleven: string; idChamada: string | null }
  | (FalhaLinha & { incerto: boolean })
> {
  if (!ID_ELEVEN.test(d.agenteId) || !ID_ELEVEN.test(d.numeroId) || !/^\d{8,15}$/.test(d.para)) {
    return { ...msgLinha.provedorFora(), incerto: false };
  }
  const segredos = Object.entries(d.variaveis)
    .filter(([k]) => k.startsWith("secret__"))
    .map(([, v]) => v);
  const corpo = {
    agent_id: d.agenteId,
    agent_phone_number_id: d.numeroId,
    to_number: `+${d.para}`,
    conversation_initiation_client_data: { dynamic_variables: d.variaveis },
    ...(d.provedor === "twilio"
      ? {
          telephony_call_config: {
            ringing_timeout_secs: 30,
            twilio_machine_detection: false,
            twilio_call_recording_enabled: false,
          },
        }
      : {}),
  };
  try {
    const r = await chamar(
      chave,
      { url: d.provedor === "twilio" ? URL_LIGAR_TWILIO : URL_LIGAR, metodo: "POST", corpo },
      opcoes,
      segredos,
    );
    const falha = falhaEleven(r);
    if (falha) return { ...paraFalhaLinha(falha), incerto: r.status >= 500 };
    const incerto = { ...msgLinha.provedorFora(), incerto: true as const };
    if (ler(r.corpo, "success") === false) return incerto;
    const conversa = lerTexto(r.corpo, "conversation_id");
    if (!conversa || !ID_ELEVEN.test(conversa)) return incerto;
    const chamada = d.provedor === "twilio" ? ler(r.corpo, "callSid") : ler(r.corpo, "sip_call_id");
    return { ok: true, conversaEleven: conversa, idChamada: idDaChamada(chamada) };
  } catch (e) {
    return { ...paraFalhaLinha(falhaDoErroEleven(e)), incerto: true };
  }
}
