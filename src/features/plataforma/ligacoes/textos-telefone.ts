// Os textos da linha de telefone na tela (spec, seção 11), em pt-BR e sem
// travessão. Os que o servidor também usa (erros do formulário, recusas do Ligar, a confirmação de
// desativar) vêm de mensageria/telefone/mensagens.ts e não se repetem aqui.
import { AVISO_TWILIO } from "@/features/mensageria/telefone/mensagens";
import type {
  EstadoDoCanal,
  MotivoRecusaTelefone,
  OrigemOposicao,
  PendenciaLinha,
  RecursoLinha,
} from "@/features/mensageria/telefone/tipos";

export const TEXTO_LINHA = {
  meta: "Ligações por telefone",
  titulo: "Linha de telefone",
  semLinha: "Receba e faça ligações num número comum, fixo ou celular, sem depender do WhatsApp.",
  requisitoChave: "Chave da ElevenLabs",
  requisitoVoz: "Voz da Nina escolhida",
  faltaRequisito: "Conecte a chave da ElevenLabs e escolha a voz no cartão Voz da Configuração.",
  ativar: "Ativar linha",
  ativando: "Ativando a linha",
  desativando: "Desativando a linha",
  ativa: "Ativa",
  desligada: "Desligada",
  conferir: "Conferir linha",
  desativar: "Desativar linha",
  tentarDeNovo: "Tentar de novo",
  desistir: "Desistir da ativação",
  jaApaguei: "Já apaguei",
  lendo: "Lendo a linha…",
  semLeitura: "Não deu para ler a linha agora.",
  /** A releitura falhou com o cartão já lido: ele segue com a última leitura (P3-11). */
  semAtualizar: "Não deu para atualizar a linha agora. Este é o último estado lido.",
  lerDeNovo: "Ler de novo",
  ativada: "Linha ativada.",
  desativada: "Linha desativada.",
  /** P3-40: o Desativar que terminou com possíveis sobras (a lista fica no cartão). */
  desativadaComSobras: "Linha desativada. Confira no cartão o que pode ter sobrado na ElevenLabs.",
  /** U7 da revisão 3: o que o atendente vê com as funções do servidor desatualizadas. */
  edgeAtendente: "A linha de telefone não está disponível agora.",
  /** O que o atendente vê. */
  atendenteSem: "A linha de telefone não está ativa.",
  atendenteAtiva: (numero: string) => `Linha ativa no ${numero}.`,
  hoje: (feitas: number, teto: number) =>
    `Hoje: ${feitas.toLocaleString("pt-BR")} de ${teto.toLocaleString("pt-BR")} ligações de saída`,
  atende: (nome: string | null) => (nome ? `Atende: ${nome}` : "Nenhum agente atende"),
  aplicando: "aplicando no número",
  /** P3-6: a escolha salva no banco que o número ainda não confirmou. */
  aplicandoAgente: (nome: string) => `aplicando ${nome} no número`,
  ativacaoIncompleta: "A ativação não terminou",
  desativacaoIncompleta: "Desativação incompleta",
  pendenciaAtende:
    "A linha está pronta, mas o número ainda não confirmou quem atende. Use Tentar de novo.",
  desde: (data: string) => `Desde ${data}`,
  pendenciasAbandonada:
    "A ativação parou no meio. Tentar de novo limpa o que ficou na ElevenLabs para você ativar de novo.",
  /** P3-42: a ativação parada por uma função do servidor desatualizada (AG2). */
  pendenciasFuncoesVelhas:
    "A ativação parou porque as funções do servidor estão desatualizadas. Tentar de novo apaga o que ficou na ElevenLabs.",
  pendenciasDesativacao:
    "A desativação não terminou. Tentar de novo apaga o que ficou na ElevenLabs.",
  importacaoIncerta: "A ElevenLabs ainda não confirmou o número.",
  desistirDepois:
    "Se o número não aparecer, dá para desistir 15 minutos depois do começo da ativação.",
  /** AI3: a busca pela marca de uma criação foi inconclusiva. */
  criacaoIncerta:
    "A ElevenLabs não confirmou uma criação, e ela talvez exista. Tentar de novo procura de novo.",
  criandoOutro: "O que estava sendo criado na ElevenLabs",
  desistirCriacao: "Desistir",
  criacaoSemResposta: "Uma criação ficou sem resposta",
  /** P3-40: o recurso vem pelo mesmo formatador do cartão (só o que veio no dado, AJ3). */
  desistirCriacaoTexto: (recurso: string) =>
    `A Nina para de procurar ${recurso}. O recurso fica anotado neste cartão, para você conferir no painel da ElevenLabs e apagar, se existir.`,
  /** AI3: o que talvez tenha sobrado depois de desistir. */
  sobrasTitulo: "Talvez tenha sobrado na ElevenLabs",
  sobrasDica: "Confira no painel da ElevenLabs e apague, se existir.",
  sobraOutra: "Um recurso",
  /** AJ3: o que veio do recurso, cada um só quando está no dado. */
  detalheNome: "nome",
  detalheMarca: "marca",
  detalheId: "id",
  desistirTitulo: "Desistir?",
  desistirTexto:
    "A linha e o que ela criou saem. Se o número aparecer depois na ElevenLabs, apague ele em Phone Numbers antes de ativar de novo.",
  /** Seção 11.1: o AVISO_TWILIO do contrato, que já tem o texto da spec. */
  avisoTwilio: AVISO_TWILIO,
  /** P3-5: a ação voltou sem o estado confirmado (a linha ainda não está como o pedido). */
  ativadaPendente: "A linha foi criada, mas ainda tem pendências. Veja o cartão.",
  desativadaPendente: "A desativação não terminou. Veja o que ficou no cartão.",
  /** AA2: a desativação parou numa ligação presa; o cartão relido diz o motivo e o que fazer. */
  naoDesativou: "A linha ainda não foi desativada. Veja o cartão.",
  /** AA2: o efeito da ligação presa enquanto ela não fecha (a linha não está mais ativa). */
  presaEnquanto: "Enquanto isso, a linha não atende nem faz ligações.",
  /** P2-12: a ação foi enviada e a releitura falhou; o cartão lê de novo sozinho. */
  resultadoIncerto: "A ação foi enviada. Confira no cartão como a linha ficou.",
  /** P3-1: as funções do servidor velhas com a linha gravada (a saída de emergência). */
  emergencia:
    "Desativar agora apaga a linha e o que ela criou na ElevenLabs, mesmo com as funções desatualizadas.",
  /** A pendência que a tela não conhece (de uma versão mais nova do servidor). */
  pendenciaOutra: "Um recurso da linha na ElevenLabs",
  conferida: "Conferido agora",
  /** P2-11: o item da conferência que não deu para ler agora (só para leitor de tela). */
  naoVerificado: "não verificado",
  simularFalha: "Simular falha na demo",
} as const;

export const TEXTO_PENDENCIA_LINHA: Record<PendenciaLinha, string> = {
  numero: "O número na ElevenLabs",
  agente: "Os agentes do telefone na ElevenLabs",
  ferramenta_equipe: "A ferramenta de passar para a equipe",
  ferramenta_nao_ligar: "A ferramenta do não ligar",
  webhook: "O aviso de fim da ligação",
  segredo: "O segredo guardado na ElevenLabs",
  eleven_manual: "O que sobrou na ElevenLabs",
  importacao_incerta: "O número que estava entrando na ElevenLabs",
  atende: "Quem atende no número",
  vez_ocupada: "A troca de quem atende, que estava em andamento",
  ligacao_presa: "Uma ligação da linha que ainda não fechou",
  /** AI3: o recurso aparece pelo que veio dele (RecursoIncertoNaTela, em Linha.tsx). */
  criacao_incerta: "O que estava sendo criado na ElevenLabs",
  /** AG2: uma função do servidor desatualizada parou a ativação, e o desfazer não terminou. */
  funcoes_velhas: "O que a ativação criou e ainda falta desfazer",
};

/** AI3: o recurso de uma criação incerta ou de uma possível sobra, um de cada vez. */
export const TEXTO_RECURSO_CRIADO: Record<RecursoLinha, string> = {
  numero: "O número",
  agente: "Um agente do telefone",
  ferramenta_equipe: "A ferramenta de passar para a equipe",
  ferramenta_nao_ligar: "A ferramenta do não ligar",
  webhook: "O aviso de fim da ligação",
  segredo: "O segredo do aviso de fim da ligação",
};

export const TEXTO_GAVETA_LINHA = {
  rotulo: "Ativar a linha de telefone",
  titulo: "Ativar a linha",
  passo1: "Como o número chega",
  twilio: "Twilio",
  twilioDica: "Número comprado na Twilio",
  sip: "Tronco SIP",
  sipDica: "Número de uma operadora com SIP",
  zadarma: "Zadarma",
  generico: "Outra operadora",
  passo2: "Os dados do número",
  numero: "Número",
  numeroDica: "Com DDD, no formato +55 DDD número.",
  ajudaTwilio: "O número precisa fazer e receber ligações de voz. A Nina não usa SMS.",
  ajudaCredencial: "Usamos só para ligar o número na ElevenLabs. Não guardamos.",
  sid: "Account SID",
  token: "Auth Token",
  /** A pergunta com os clipes da Zadarma, antes do número (só com os clipes no catálogo). */
  preparoZadarma: "Ainda não tem o número na Zadarma?",
  ramalUsuario: "Usuário do ramal",
  ramalSenha: "Senha do ramal",
  /** O CallerID do ramal: sem ele, a Zadarma não deixa a Nina ligar para fora (v2.1, item 2). */
  callerId: "CallerID do ramal",
  callerIdTexto:
    "No ramal, em CallerID, escolha o seu número. Sem isso, a Nina não consegue ligar para fora.",
  quemChama: "Quem pode chamar a Nina",
  quemChamaZadarma: "Só os endereços da Zadarma. A Nina preenche a lista sozinha.",
  desvio: "No PBX da Zadarma, desvie o número para:",
  desvioSemNumero: "Escreva o número acima para ver o endereço.",
  copiar: "Copiar",
  copiado: "Endereço copiado.",
  naoCopiou: "Não deu para copiar. Selecione o endereço e copie.",
  saida: "Saída",
  endereco: "Endereço SIP da operadora",
  enderecoDica: "Ex.: sip.operadora.com.br",
  transporte: "Transporte",
  cifra: "Criptografia da mídia",
  cifraOpcoes: {
    required: "Obrigatória",
    allowed: "Se a operadora aceitar",
    disabled: "Desligada",
  },
  sipUsuario: "Usuário da saída (opcional)",
  sipSenha: "Senha da saída (opcional)",
  identificacao: "Como a operadora se identifica ao chamar a Nina",
  porEnderecos: "Pelos endereços (lista de IPs)",
  porSenha: "Por usuário e senha",
  acl: "Endereços da operadora",
  aclDica: "Um por linha. A Nina só atende chamadas que vêm deles.",
  digestUsuario: "Usuário de entrada",
  digestSenha: "Senha de entrada",
  empresa: "Nome da empresa (a Nina fala ao ligar)",
  /** A prévia é da abertura de entrada (P3-13): a de saída muda com o nome do lead. */
  previa: "Abertura ao atender uma ligação",
  cancelar: "Cancelar",
  fechar: "Fechar",
} as const;

export const TEXTO_AJUSTES_LINHA = {
  titulo: "Linha de telefone",
  ajuda: "Valem só para as ligações por telefone.",
  empresa: "Nome da empresa",
  empresaDica: "A Nina fala este nome ao atender e ao ligar.",
  horario: "Horário de ligar",
  horarioAjuda: "Fora deste horário, a Nina não liga. Domingo, não liga.",
  semana: "Segunda a sexta",
  sabado: "Sábado",
  das: "Das",
  ate: "até",
  tetoDiario: "Ligações de saída por dia",
  tetoAjuda: "Passou disso, a linha não liga mais no dia. Vira à meia-noite de Brasília.",
  tentativas: "Tentativas por contato ou por número",
  tentativasAjuda: "Em 24 horas, contando as que não completaram.",
  saida: "Ligações de saída por telefone",
  saidaAjuda: "Desligadas, a Nina só atende pelo telefone.",
  transferencia: "Transferências para a equipe",
  modo: "Onde a equipe atende?",
  web: "O cliente liga para o mesmo número. Quando a Nina transfere, o atendente recebe a ligação aqui pelo Telefone Web da Zadarma.",
  preparar: "Como preparar a Zadarma",
  habilitar: "No painel da Zadarma, ative o Telefone Web e autorize o domínio publicado da Nina.",
  dominioAtual: "Domínio desta tela",
  ramalAjuda:
    "Reserve um ramal só para o atendente, diferente do ramal da Nina. Desative os desvios nesse ramal.",
  painel: "Abrir painel da Zadarma",
  ramal: "Ramal exclusivo do atendente",
  atendente: "Atendente da equipe",
  escolha: "Selecione o atendente",
  carregando: "Carregando equipe…",
  falhaEquipe: "Não foi possível carregar a equipe",
  semAtivos: "Nenhum membro ativo",
  chave: "Key da API Zadarma",
  segredo: "Secret da API Zadarma",
  chaves: "Copie as duas chaves da área de API do painel da Zadarma.",
  troca: "Para manter as chaves da API Zadarma, deixe os dois campos em branco.",
  exemploWeb: "A configuração do Telefone Web só está disponível na sua conta.",
  erroRamal: "Informe um ramal de 100 a 999.",
  erroMembro: "Selecione um membro ativo da equipe.",
  erroChaves: "Preencha Key e Secret da API Zadarma juntos.",
  destino: "Telefone da equipe com DDD",
  destinoExemplo: "(11) 90000-0000",
  transferenciaPendente: "Destino salvo. Atualize os agentes de voz para concluir a transferência.",
  transferenciaSemDestino:
    "Não foi possível ler o telefone da equipe. Informe o número de novo ou desligue a transferência.",
  transferenciaAjuda:
    "A Nina só tenta transferir no horário de ligar. A transferência pode consumir minutos do plano. Se a equipe recusar ou não atender, a chamada pode ir para a caixa postal. O pedido fica no Chat.",
  ligadas: "Ligadas",
  desligadas: "Desligadas",
  naoMudou: "Mudanças ainda não salvas",
  desfazer: "Desfazer",
  salvar: "Salvar a linha",
  salvos: "Ajustes da linha salvos.",
  naoSalvou: "Não deu para salvar os ajustes da linha. Tente de novo.",
  oposicoes: "Números que pediram para não receber ligações",
  oposicoesVazio: "Nenhum número pediu.",
  oposicoesLendo: "Carregando os números…",
  oposicoesAjuda:
    "A Nina e a equipe não ligam para eles pela linha. Liberar é só para quando a pessoa pedir.",
  liberar: "Liberar",
  liberarTitulo: "Liberar este número?",
  liberarTexto: (numero: string) =>
    `A Nina e a equipe voltam a poder ligar para ${numero}. Libere só se a pessoa pediu.`,
  liberado: "Número liberado.",
  naoLiberou: "Não deu para liberar o número. Tente de novo.",
} as const;

export const TEXTO_ORIGEM: Record<OrigemOposicao, string> = {
  voz: "na ligação",
  equipe: "pela equipe",
};

export const TEXTO_LIGAR_TELEFONE = {
  canais: "Por onde ligar",
  whatsapp: "Pelo WhatsApp",
  telefone: "Por telefone",
  para: (numero: string) => `Para ${numero}`,
  escolherNumero: "Número",
  bloqueado: "pediu para não receber ligações",
  foraDoBrasil: "fora do Brasil",
  invalido: "não discável: corrija na ficha",
  /** O número da ficha que a linha não disca (o formato): o que fazer (P3-7, Y10). */
  corrijaNaFicha: "Corrija o número na ficha do contato.",
  /** O agente sem o gêmeo no telefone, na lista do "Quem liga" (desvio 3). */
  agenteSemTelefone: "ainda não está pronto no telefone",
  fixo: "Fixo: a Nina não manda mensagem depois da ligação.",
  conferindo: "Conferindo a linha…",
  /** Depois de marcar, liberar ou de uma recusa: a janela relê antes de deixar ligar (P3-2). */
  reconferindo: "Conferindo o número de novo…",
  conferirDeNovo: "Conferir de novo",
  botao: "Ligar por telefone",
  ligando: "Ligando…",
  marcar: "Marcar este número como não ligar",
  marcarPergunta: (numero: string) =>
    `Marcar ${numero} como não ligar? A Nina e a equipe deixam de ligar para ele pela linha. Só um admin libera depois.`,
  marcarConfirmar: "Marcar como não ligar",
  marcado: "Número marcado como não ligar.",
  jaMarcado: "Este número já estava marcado como não ligar.",
  liberar: "Liberar este número",
  liberarPergunta: (numero: string) =>
    `Liberar ${numero}? A Nina e a equipe voltam a poder ligar para ele.`,
  liberarConfirmar: "Liberar",
  liberado: "Número liberado.",
  semLiberar: "Este número já estava liberado.",
  cancelar: "Cancelar",
  semAgente: "Escolha o agente que vai ligar.",
  /** A prontidão dos agentes no telefone ainda não foi lida (P3-16): nada liga até ela chegar. */
  conferindoAgentes: "Conferindo os agentes no telefone…",
  /** A leitura da prontidão dos agentes falhou (P3-16): o Tentar de novo relê. */
  agentesSemLeitura: "Não deu para conferir os agentes no telefone agora.",
  /** A resposta de uma ligação pedida noutra abertura da janela, ou noutra conversa (P3-3). */
  deOutraJanela: (nome: string, texto: string) => `Ligação para ${nome}: ${texto}`,
} as const;

/** "WhatsApp: em dia", "Telefone: atrás"... (a aba Agentes com os dois canais). */
export type EstadoDoCanalTela = EstadoDoCanal | "conferindo";
export const TEXTO_ESTADO_CANAL: Record<EstadoDoCanalTela, string> = {
  em_dia: "em dia",
  atras: "atrás",
  erro: "erro",
  ausente: "não criado",
  conferindo: "conferindo",
};

/**
 * O aviso do Atender com a linha de telefone ativa enquanto falta a confirmação nos números (P3-6 e
 * P3-18): a escolha está salva, e a troca ainda está sendo aplicada. Só a confirmação de todos os
 * canais vira o "Agora {nome} atende as ligações.".
 */
export const textoAtendeComTelefone = (nome: string) =>
  `Escolha salva: ${nome} atende as ligações. A troca ainda está sendo aplicada nos números.`;

/** O Atender confirmado em todos os canais (P3-18). */
export const textoAtendeConfirmado = (nome: string) => `Agora ${nome} atende as ligações.`;

/** Algum agente atrás ou sem o gêmeo no telefone (P3-16): o Atualizar da aba Agentes resolve. */
export const TEXTO_ATUALIZACAO_TELEFONE =
  "Algum agente ainda não está em dia no telefone. Atualizar leva a configuração para lá.";

/** O Atender que não chegou ao número de um canal (seção 11.1, "Agentes"). */
export const naoApontou = (agente: string) => `não apontou para ${agente}`;

export const NOTA_EDITOR_TELEFONE =
  "No telefone, a Nina começa com a abertura fixa, que avisa que é uma inteligência artificial.";

export const TEXTO_CANAL = { whatsapp: "WhatsApp", telefone: "Telefone" } as const;

/** O Histórico vazio com a linha de telefone (v2.1, item 7): o texto da área fala só do WhatsApp. */
export const TEXTO_HISTORICO_VAZIO_COM_TELEFONE =
  "Quando um lead ligar pelo WhatsApp ou para o telefone da Nina, a ligação aparece aqui com o resumo e a conversa.";

/** A leitura dos canais dos agentes falhou (P3-11). */
export const TEXTO_CANAIS_SEM_LEITURA = "Não deu para conferir os canais dos agentes agora.";

/** O cartão do WhatsApp desligado ao lado do cartão do telefone (P3-13). */
export const TEXTO_WHATSAPP_DESLIGADAS = "Ligações pelo WhatsApp desligadas";

/**
 * Os textos de hoje (do WhatsApp) que a janela do telefone reusa (seção 11.2, P3-24): a ligação em
 * andamento diz que o resumo chega à conversa, e os limites da conta apontam os Ajustes. O servidor
 * ainda manda a frase curta destes motivos; a tela mostra a completa.
 */
export const TEXTO_RECUSA_COMPLETA: Partial<Record<MotivoRecusaTelefone, string>> = {
  ligacao_em_andamento:
    "Já há uma ligação em andamento. Quando ela terminar, o resumo aparece na conversa.",
  limite_por_contato:
    "Este contato já chegou ao limite de ligações das últimas 24 horas (Ajustes das ligações).",
  limite_simultaneas:
    "A conta já está no limite de ligações ao mesmo tempo (Ajustes das ligações). Tente quando uma terminar.",
  limite_por_dia: "A conta já chegou ao limite de ligações de hoje (Ajustes das ligações).",
};
