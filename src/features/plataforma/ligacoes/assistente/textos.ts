// Os textos do assistente "Configurar ligações", em pt-BR, curtos e sem travessão. O que é de cada
// ativação (os passos, os erros, os campos do número) continua vindo de verificacao.ts e de
// textos-telefone.ts.

import type { IdPasso, SituacaoTelefone, SituacaoWhats, TipoLigacao } from "./logica";

export const T = {
  nome: "Configurar ligações",
  convite: {
    titulo: "A Nina também atende ligação",
    texto: "Pelo WhatsApp, por um número de telefone ou pelos dois. Você escolhe e ela te guia.",
    /** Sem o telefone nesta conta (o servidor não o oferece): o convite fala só do WhatsApp. */
    textoSoWhatsApp: "Pelo WhatsApp, no mesmo número das conversas. Ela te guia.",
    botao: "Configurar ligações",
    continuar: "Continuar de onde parei",
    /** O convite discreto do Dashboard. */
    curto: "A Nina também atende ligação.",
    /** Com o caminho pela metade (na área, na Configuração e no Dashboard). */
    andamento: "Falta terminar de configurar as ligações",
    andamentoTexto: "A Nina guardou onde você parou. É só continuar.",
  },
  acrescentar: {
    whatsapp: "Ligações pelo WhatsApp",
    telefone: "Ligações por telefone",
    texto: {
      whatsapp: "Falta ligar este. A Nina atende e liga por dentro do WhatsApp.",
      telefone: "Falta ligar este. Um número de telefone para a Nina atender e ligar.",
    },
    botao: "Acrescentar",
  },
  escolher: {
    titulo: "Por onde a Nina vai ligar?",
    texto: "Pode ser um, pode ser os dois. Dá para acrescentar o outro depois.",
    nenhum: "Marque pelo menos um para continuar.",
    jaLigado: "Já está ligado",
    indisponivel: "Não disponível agora",
  },
  entender: {
    titulo: "Antes de ligar, o que muda",
    texto: "Em poucas linhas, para você saber no que está entrando.",
    muda: "O que muda",
    precisa: "O que precisa",
    custo: "Tempo e custo",
    avancar: "Começar",
  },
  voz: {
    titulo: "Antes, a voz da Nina",
    texto: "As ligações usam a ElevenLabs. É uma chave e uma voz, e vale para os dois tipos.",
    chave: "Chave da ElevenLabs",
    chaveDica:
      "Na ElevenLabs, crie a chave em Developers, API Keys. Ligue os acessos User, Text to Speech, Speech to Text, Voices, ElevenLabs Agents e Webhooks.",
    conectar: "Conectar",
    conectando: "Conferindo a chave…",
    chaveOk: "Chave conectada",
    escolha: "Escolha a voz",
    vozOk: (nome: string) => `A voz é ${nome}`,
    naConfiguracao: "Trocar na Configuração",
    chaveVazia: "Cole a chave da ElevenLabs.",
    chaveRecusada: "A ElevenLabs não aceitou esta chave. Confira e cole de novo.",
    vozRecusada: "Não deu para gravar a voz agora. Tente de novo.",
  },
  whatsapp: {
    titulo: "Ativar ligações pelo WhatsApp",
    texto: "A Nina confere o seu número e liga as chamadas. Você não precisa preencher nada.",
    botao: "Ativar agora",
    ligando: "Ativando as ligações pelo WhatsApp",
    ok: (numero: string | null) =>
      numero ? `Ligado. A Nina atende no ${numero}.` : "Ligado. A Nina já atende.",
    recusaLimite: (limite: string | null) =>
      limite
        ? `A Meta só libera ligação para quem pode falar com 2.000 pessoas por dia. O seu limite hoje é ${limite}.`
        : "A Meta só libera ligação para quem pode falar com 2.000 pessoas por dia. O seu número ainda não chegou lá.",
    recusaOutra: "A Meta ainda não liberou ligação para este número.",
    comoLiberar: "Ver como liberar",
    verDetalhes: "Ver o que faltou",
    pular: "Seguir sem o WhatsApp",
    deNovo: "Tentar de novo",
    semMeta: (conexao: string | null) =>
      conexao
        ? `O seu WhatsApp está na ${conexao}. Ligação só funciona na conexão oficial, pela Meta ou pela Zernio.`
        : "Ligação pelo WhatsApp só funciona na conexão oficial, pela Meta ou pela Zernio.",
    abrirConfiguracao: "Abrir a Configuração",
    pendente: "A ativação ficou pela metade. O cartão das ligações mostra o que falta.",
  },
  telefone: {
    titulo: "Ligar o número de telefone",
    texto:
      "Você informa o número e os dados que a operadora te deu. A Nina cuida do resto e te mostra o que apontar na operadora.",
    botao: "Informar o número",
    ligando: "Ligando o número",
    ok: (numero: string | null) =>
      numero ? `Ligado. A Nina atende no ${numero}.` : "Ligado. A Nina já atende.",
    pular: "Fazer depois",
    pendente: "A ativação ficou pela metade. O cartão da linha mostra o que falta.",
    verCartao: "Ver o cartão",
  },
  testar: {
    titulo: "Hora de ouvir a Nina",
    texto: "Uma ligação rápida, só para você ouvir como ficou.",
    seuNumero: "Seu celular, com DDD",
    ligando: "Ligando para você…",
    tocando: (numero: string) => `A Nina está ligando para ${numero}. Atenda e converse com ela.`,
    numeroInvalido: "Escreva o seu celular com DDD.",
    peloWhats: (numero: string | null) =>
      numero
        ? `Ligue pelo WhatsApp para ${numero}.`
        : "Ligue pelo WhatsApp para o seu número conectado.",
    avancar: "Já testei",
    depois: "Testar depois",
    exemplo: "No modo exemplo a ligação é de mentira: o telefone não toca.",
  },
  pronto: {
    titulo: "Ligações no ar",
    texto: "A Nina já atende. O histórico de cada ligação aparece aqui na área.",
    nada: "Ficou para depois",
    nadaTexto: "Nada foi ligado ainda. É só voltar aqui quando quiser.",
    botao: "Ver as ligações",
    /** O resumo, linha por linha: o que foi ligado, o que ficou para depois e o que não dá agora. */
    ligado: (numero: string | null) => (numero ? `Ligado no ${numero}` : "Ligado"),
    depois: "Ficou para depois",
    pendente: "Falta terminar a ativação",
    semLimite: "Indisponível: falta o limite de 2.000 conversas por dia",
    semLiberacao: "Indisponível: a Meta ainda não liberou este número",
    semMeta: "Indisponível: a conexão não é a oficial (Meta ou Zernio)",
    teste: "Teste",
    testeFeito: "Feito",
    testeSemNada: "Só depois de ligar um tipo",
    acrescentar: (tipo: TipoLigacao) =>
      tipo === "telefone" ? "Acrescentar o telefone" : "Acrescentar o WhatsApp",
  },
  sair: "Continuar depois",
  /** O que o "Continuar depois" faz, para quem passa o mouse ou usa leitor de tela. */
  sairDica: "Continuar depois: a Nina guarda onde você parou",
  voltar: "Voltar",
  rever: "Rever",
  resumo: "Resumo",
  tudoFeito: "Tudo feito",
  continuar: "Continuar",
  fechar: "Fechar",
  passoDe: (n: number, total: number) => `Passo ${n} de ${total}`,
  feitos: (n: number, total: number, pulados: number) =>
    pulados
      ? `${n} de ${total} passos feitos, ${pulados} para depois`
      : `${n} de ${total} passos feitos`,
} as const;

/** O nome de cada tipo e a linha do que é. */
export const TIPO: Record<TipoLigacao, { nome: string; oQueE: string; precisa: string }> = {
  whatsapp: {
    nome: "WhatsApp",
    oQueE:
      "A Nina atende por dentro do WhatsApp, no número que você já conectou. Na conexão da Meta, ela também liga.",
    precisa: "Precisa da conexão oficial, pela Meta ou pela Zernio.",
  },
  telefone: {
    nome: "Telefone",
    oQueE: "Os clientes ligam no seu número de sempre, ou num número novo, e a Nina atende.",
    precisa: "Precisa de um número da Nina na Zadarma. A gente mostra como.",
  },
};

/** O "Entender" de cada tipo: o que muda, o que precisa, e a noção de tempo e de custo (sem preço). */
export const ENTENDER: Record<TipoLigacao, { muda: string; precisa: string; custo: string }> = {
  whatsapp: {
    muda: "Quem ligar pelo WhatsApp para o seu número fala com a Nina. Na conexão da Meta, ela também pode ligar para os seus leads.",
    precisa:
      "A conexão oficial, pela Meta ou pela Zernio, com o limite de 2.000 conversas por dia. A Nina confere isso sozinha.",
    custo:
      "É na hora, sem conta nova. A voz usa a sua conta da ElevenLabs. Na Meta, as ligações que a Nina fizer podem ser cobradas. Na Zernio, os minutos das ligações saem do seu saldo lá.",
  },
  telefone: {
    muda: "Quem ligar fala com a Nina. Ela também liga de volta para quem já conversou com a sua empresa.",
    precisa:
      "Um número da Nina na Zadarma, uma operadora pela internet. Se quiser manter o seu número, ele passa as ligações para ela. A gente mostra tudo em vídeo.",
    custo: "A Zadarma cobra o número por mês e os minutos. A voz usa a sua conta da ElevenLabs.",
  },
};

/** Por que o WhatsApp não pode ser marcado, e o que fazer (null = pode). */
export function motivoWhats(
  sw: SituacaoWhats,
): { texto: string; acao: "liberar" | "configuracao" | null } | null {
  if (sw.k === "meta_recusa")
    return {
      texto: sw.porLimite ? T.whatsapp.recusaLimite(sw.limite) : T.whatsapp.recusaOutra,
      acao: "liberar",
    };
  if (sw.k === "sem_meta") return { texto: T.whatsapp.semMeta(sw.conexao), acao: "configuracao" };
  if (sw.k === "pendente") return { texto: T.whatsapp.pendente, acao: null };
  return null;
}

/** Por que o telefone não pode ser marcado (null = pode). */
export function motivoTelefone(st: SituacaoTelefone): string | null {
  if (st.k === "pendente") return T.telefone.pendente;
  return null;
}

/** O título de cada passo (o "pronto" muda com o que ficou ligado). */
export function tituloDoPasso(passo: IdPasso, algoLigado = true): string {
  if (passo === "pronto") return algoLigado ? T.pronto.titulo : T.pronto.nada;
  return T[passo].titulo;
}

/** A frase de apoio de cada passo. */
export function textoDoPasso(passo: IdPasso, algoLigado = true): string {
  if (passo === "pronto") return algoLigado ? T.pronto.texto : T.pronto.nadaTexto;
  return T[passo].texto;
}

/**
 * O passo do telefone. Começa pelo que a pessoa quer (os clientes ligam no número de sempre ou num
 * novo), depois a conta na Zadarma: quem já tem preenche o número e o ramal na gaveta "Ativar linha"
 * de sempre; quem não tem vê os quatro passos, cada um com o vídeo. Ligada a linha, a pessoa aponta o
 * número para a Nina na Zadarma e, no número de sempre, desvia as ligações do celular para ela. A
 * central telefônica própria (Twilio ou outra operadora) fica numa tela à parte, com o pedido pronto
 * para quem cuida dela.
 */
export const TEL = {
  onde: {
    titulo: "Onde os clientes vão ligar?",
    texto: "A Nina atende dos dois jeitos. Dá para mudar depois.",
    meu: "No número que já uso",
    meuTexto:
      "Você mantém o seu número. A Nina ganha um número na Zadarma, e o seu passa as ligações para ele.",
    meuPe: "Quando a Nina liga, aparece o número dela, não o seu.",
    novo: "Num número novo",
    novoTexto: "Um número só da Nina. Bom para anúncio ou para separar do seu.",
    novoPe: "Quando a Nina liga, aparece este número.",
    porque: "Por que a Nina precisa de um número dela?",
    porqueTexto:
      "O chip do celular não entrega a ligação pela internet, e é por ela que a Nina atende. Então ela ganha um número na Zadarma, uma operadora pela internet. Se quiser manter o seu, ele passa as ligações para o dela, e o cliente nem percebe.",
    central: "Minha empresa já tem uma central telefônica pela internet",
  },
  conta: {
    titulo: "O número da Nina, na Zadarma",
    textoMeu:
      "É para onde o seu número vai passar as ligações. Os clientes continuam ligando no seu.",
    textoNovo: "É o número que você vai divulgar para os clientes.",
    tenho: "Já tenho conta na Zadarma",
    tenhoTexto: "Você informa o número e o ramal da Zadarma. Os vídeos mostram onde achar.",
    tenhoPe: "Depois, você aponta o número para a Nina, e a tela confere.",
    naoTenho: "Ainda não tenho conta",
    naoTenhoTexto: "Quatro passos na Zadarma, cada um com um vídeo curto.",
    naoTenhoPe: "A Zadarma confere documentos antes de liberar o número.",
  },
  comprar: {
    titulo: "Abrir a conta e comprar o número",
    texto: "Quatro passos na Zadarma. Cada um tem um vídeo curto com os cliques.",
    abrir: "Abrir a Zadarma",
    enderecoZadarma: "https://zadarma.com/pt/",
    itens: [
      {
        clipe: "zadarma-conta",
        nome: "Abra a conta",
        texto: "No site da Zadarma, em português.",
        video: "Como abrir a conta na Zadarma",
      },
      {
        clipe: "zadarma-recarga",
        nome: "Ponha saldo",
        texto: "O número e as ligações saem desse saldo.",
        video: "Como pôr saldo na Zadarma",
      },
      {
        clipe: "zadarma-numero",
        nome: "Compre um número fixo do Brasil",
        texto: "Escolha a cidade e o número da lista.",
        video: "Como comprar o número fixo",
      },
      {
        clipe: "zadarma-documentos",
        nome: "Mande os documentos",
        texto: "O RG ou o passaporte, na mesma página da compra.",
        video: "Como mandar os documentos do número",
      },
    ],
    espera:
      "A Zadarma confere os documentos antes de liberar o número. Pode fechar: a Nina guarda onde você parou.",
    jaTenho: "Já tenho o número",
  },
  central: {
    titulo: "Ligar a sua central telefônica",
    texto:
      "Se o seu número já está numa central pela internet, como a Twilio ou outra operadora com SIP, a Nina se liga nela. Quem cuida da central sabe fazer.",
    mandar: "Mandar para quem cuida da central",
    mandarTexto: "Um pedido pronto, para você ver e copiar.",
    mandarPe: "Senha e token não vão na mensagem.",
    eu: "Eu mesmo preencho",
    euTexto: "O formulário com os dados da central e do número.",
    euPe: "Twilio ou operadora com SIP.",
    pedidoTitulo: "O pedido",
    copiarPedido: "Copiar o pedido",
    copiado: "Pedido copiado. É só colar no WhatsApp ou no e-mail.",
    naoCopiou: "Não deu para copiar. Selecione o texto e copie.",
    naoSei: "Não sabe se tem? Volte e escolha um número na Zadarma.",
    pedido: (empresa: string) =>
      [
        `Oi! Quero ligar o número da ${empresa || "empresa"} na Nina, a nossa atendente com IA, para ela atender e fazer ligações por ele.`,
        "",
        "Você me ajuda a preencher os dados da nossa central na Nina? É em Ligações, Configurar ligações. Dá para fazer junto comigo, ou eu te convido para a equipe.",
        "- Se o número é da Twilio: o número e a conta da Twilio.",
        "- Se é de outra operadora com SIP: o número e os dados do tronco SIP.",
        "",
        "Não mande senha nem token por mensagem: digite direto na Nina.",
      ].join("\n"),
  },
  ligado: {
    titulo: "A Nina já atende no telefone",
    /** Na Zadarma: o número está na Nina, mas a Zadarma ainda não manda as ligações para ela. */
    tituloManual: "Falta um passo na Zadarma",
    exemplo: "Modo exemplo: este endereço é de mentira. Não use na Zadarma.",
    textoManual: (numero: string | null) =>
      `O ${numero ?? "número"} já está na Nina. Aponte ele para ela na Zadarma, e quem ligar fala com ela.`,
    texto: (numero: string | null) =>
      numero ? `Quem ligar para ${numero} fala com ela.` : "Quem ligar para o número fala com ela.",
  },
  /** Linha da Zadarma: a conferência de que o número já chega na Nina. */
  apontar: {
    titulo: "Confira se chegou na Nina",
    texto: (numero: string | null) =>
      `Depois de apontar o número na Zadarma, ligue para ${numero ?? "o número da Nina"} de outro telefone. Quando a Nina atender, aparece aqui.`,
    textoExemplo:
      "Na Nina de verdade, alguém liga no número dela e a tela avisa quando ela atende. Aqui a ligação é simulada.",
    esperando: "Esperando uma ligação no número da Nina…",
    dicas: [
      "Na Zadarma, confira se o número foi desviado para o endereço acima, inteiro.",
      "Ligue de um celular ou fixo comum, não de dentro da própria Zadarma.",
      "Ainda não deu? Peça ao suporte da Zadarma para apontar o número para esse endereço.",
    ],
  },
  /** A faixa da linha ligada fora do caminho, que ainda não atende os clientes. */
  pendente: {
    titulo: "Falta um passo no telefone",
    botao: "Terminar agora",
  },
  /** O agente no número da linha ligada, ainda não confirmado (o cartão da linha diz o mesmo). */
  atende: {
    aplicando: "Confirmando no número que a Nina atende…",
  },
  /** O que ainda falta para a linha ligada atender os clientes (no resumo e no guia parado). */
  falta: {
    atende: "Falta o número confirmar que a Nina atende",
    apontar: "Falta apontar o número para a Nina na Zadarma",
    desvio: "Falta passar as ligações do seu número para a Nina",
    ambos: "Falta apontar o número na Zadarma e passar as ligações do seu número para a Nina",
  },
  /** Quem escolheu o número de sempre: o desvio do celular é o passo de verdade, não um extra. */
  desvio: {
    titulo: "Agora, passe as ligações do seu número para a Nina",
    texto:
      "É um ajuste no seu celular, chamado desvio de chamadas (ou siga-me). Leva um minuto, e dá para desligar quando quiser.",
    pronta: (numero: string | null) =>
      numero ? `A Nina já atende no ${numero}.` : "A Nina já atende no número dela.",
    /** Na Zadarma: o número está na Nina, mas a Zadarma ainda não manda as ligações para ela. */
    prontaManual: (numero: string | null) =>
      `O ${numero ?? "número"} já está na Nina. Antes do desvio, aponte ele para ela na Zadarma:`,
    /**
     * O número do desvio, como as operadoras publicam (conferido em 07/12): a TIM pede 0 + 41 + DDD +
     * número em todo caso (siga-me, só pós-pago); a Claro pede o número sem nada no mesmo DDD e 0 +
     * DDD + número fora dele; a Vivo não publica, então vai o interurbano dela (0 + 15 + DDD), e a
     * conferência diz se chegou. Nunca +55: com ele, o desvio do teste de 07/12 não chegou na Zadarma.
     */
    operadora: "Qual é a operadora do seu celular?",
    operadoras: { tim: "TIM", vivo: "Vivo", claro: "Claro", outra: "Outra" },
    soTimPos: "Na TIM, o desvio é só do pós-pago.",
    ddd: (ddd: string) => `O seu celular é do DDD ${ddd}?`,
    sim: "Sim",
    nao: "Não",
    escolha: "Escolha a operadora para ver o código.",
    escolhaDdd: (ddd: string) => `Responda se o seu celular é do DDD ${ddd} para ver o código.`,
    /** Modo exemplo: o aviso vem antes do passo a passo, que fica só para ler. */
    exemplo:
      "Modo exemplo: o número da Nina aqui é de mentira. Leia o passo a passo, mas não faça nada no seu celular.",
    codigoTituloExemplo: "O código que você digitaria no app Telefone",
    ajustesExemplo: "Como seria pelos ajustes do celular",
    quando: "Quando passar para a Nina?",
    sempre: "Sempre",
    sempreTexto: "O seu celular não toca mais. Tudo vai para a Nina.",
    naoAtende: "Só quando eu não atender",
    naoAtendeTexto: "Você atende primeiro. Se não atender, cai na Nina.",
    codigoTitulo: "No app Telefone, digite este código e toque para ligar",
    codigo: (servico: "21" | "61", numero: string) => `*${servico}*${numero}#`,
    copiarCodigo: "Copiar o código",
    codigoCopiado: "Código copiado.",
    confirma:
      "A operadora responde com uma mensagem na tela. Com dois chips, use o do número que os clientes conhecem.",
    desligar: (servico: "21" | "61") =>
      servico === "21"
        ? "Para desligar, digite #21# e toque para ligar."
        : "Para desligar, digite #61# e toque para ligar (e #67# e #62#, se usou).",
    ocupado:
      "Para passar também quando estiver ocupado ou sem sinal, repita com *67* e com *62* no lugar do *61*.",
    trocar: "Se o Sempre estava ligado, desligue antes com #21#.",
    /** Só a TIM publica todos os códigos (o de ligar, os condicionais e os de desligar). */
    naoPublica: (operadora: string | null) =>
      operadora
        ? `A ${operadora} não publica todos estes códigos. São os padrão dos celulares, e a conferência mostra se funcionou.`
        : "São os códigos padrão dos celulares. A conferência mostra se funcionou.",
    outraCodigo: "Troque XX pelo código da sua operadora para interurbano.",
    ajustes: "Prefere pelos ajustes do celular?",
    numeroNina: "O número da Nina para o desvio",
    numeroOutra: "Com o código da sua operadora no lugar do XX. Sem +55.",
    copiarNumero: "Copiar o número da Nina",
    copiar: "Copiar",
    copiado: "Número copiado.",
    naoCopiou: "Não deu para copiar. Selecione e copie.",
    iphone: "iPhone",
    android: "Android",
    passos: {
      sempre: {
        iphone: [
          "Abra Ajustes, depois Apps e Telefone. Com dois chips, escolha a linha.",
          "Toque em Encaminhar Ligações e ligue.",
          "Em Encaminhar Para, escreva o número da Nina como está acima.",
        ],
        android: [
          "Abra o app Telefone, o menu de três pontos e Configurações.",
          "Abra Encaminhamento de chamadas. No Samsung fica em Serviços suplementares; no Pixel, em Contas de chamada.",
          "Escolha Sempre encaminhar e escreva o número da Nina como está acima.",
        ],
      },
      naoAtende: {
        iphone: ["Os ajustes do iPhone só têm o Sempre. Para este, use o código."],
        android: [
          "Abra o app Telefone, o menu de três pontos e Configurações.",
          "Em Encaminhamento de chamadas, escolha Quando não atender.",
          "Escreva o número da Nina como está acima. Se quiser, faça o mesmo em Quando ocupado e Quando inacessível.",
        ],
      },
    },
    notas: [
      "Ligação pelo WhatsApp não passa pelo desvio. Para isso, use as ligações pelo WhatsApp.",
      "A operadora cobra o trecho desviado como uma ligação sua, local ou interurbana.",
      "Faça o desvio só por aqui. Se alguém pedir por mensagem ou ligação para você digitar um código de desvio, é golpe.",
    ],
    conferir: {
      titulo: "Confira se chegou na Nina",
      texto:
        "Peça para alguém ligar no seu número, de outro telefone. Quando a Nina atender, aparece aqui.",
      botao: "Já pedi, conferir",
      botaoExemplo: "Simular uma ligação",
      textoExemplo:
        "Na Nina de verdade, alguém liga no seu número e a tela avisa quando ela atende. Aqui a ligação é simulada.",
      esperandoExemplo: "Simulando uma ligação…",
      antes: "Escolha a operadora lá em cima antes de conferir.",
      antesDdd: (ddd: string) =>
        `Responda lá em cima se o seu celular é do DDD ${ddd} antes de conferir.`,
      esperando: "Esperando uma ligação no seu número…",
      parar: "Parar",
      chegou: (hora: string) => `Chegou! A Nina atendeu uma ligação às ${hora}.`,
      /**
       * No desvio: a operadora não diz para qual número a ligação foi discada. A pessoa confirma que
       * foi a de teste, pelo final do número que ligou.
       */
      pergunta: (final: string | null, hora: string) =>
        final
          ? `Chegou uma ligação do número com final ${final}, às ${hora}. Foi a de teste, para o seu número de sempre?`
          : `Chegou uma ligação de número oculto, às ${hora}. Foi a de teste, para o seu número de sempre?`,
      sim: "Sim",
      nao: "Não",
      /** Antes da primeira leitura do Histórico, não dá para saber o que é ligação nova. */
      lendo: "Carregando as ligações…",
      semLeitura: "Não deu para carregar as ligações.",
      lerDeNovo: "Tentar de novo",
      deNovo: "Conferir de novo",
      demorou: "Ainda não chegou nenhuma ligação.",
      naoChegou: "Não chegou?",
      dicas: [
        "Ligue de outro telefone. Do próprio celular, o desvio não acontece.",
        "Confira se a operadora mostrou a mensagem de que ativou. Se recusou, confira o número: sem +55.",
        "Ainda não deu? Ligue para a operadora e peça o siga-me para o número da Nina.",
      ],
    },
    terminarDepois: "Terminar depois",
  },
  /** O resumo com a linha ligada, mas que ainda não atende os clientes: ainda não está no ar. */
  prontoFalta: {
    titulo: "Quase lá",
    texto: {
      atende:
        "A Nina já tem o número dela. Falta ele confirmar que ela atende. É só voltar aqui quando quiser.",
      apontar:
        "A Nina já tem o número dela. Falta apontar ele para ela na Zadarma. É só voltar aqui quando quiser.",
      desvio:
        "A Nina já tem o número dela. Falta passar as ligações do seu para ela. É só voltar aqui quando quiser.",
      ambos:
        "A Nina já tem o número dela. Falta apontar ele para ela na Zadarma e passar as ligações do seu. É só voltar aqui quando quiser.",
    },
  },
  /** Quem escolheu um número novo: o desvio do celular fica como extra, fechado. */
  meuNumero: {
    titulo: "Atender também no número que você já usa",
    texto:
      "Desvie as ligações do seu celular para o número da Nina. Quem ligar no número de sempre fala com ela.",
    abrir: "Ver como desviar",
  },
  retomar: {
    atende: "Falta o número confirmar que a Nina atende.",
    desvio: "Falta passar as ligações do seu número para a Nina, no seu celular.",
    apontar: "Falta apontar o número para a Nina na Zadarma.",
    ambos: "Falta apontar o número na Zadarma e passar as ligações do seu número para a Nina.",
    /** A linha já atende: o que resta no caminho é o teste. */
    prontoDesvio: "Desvio conferido. Continue para o teste.",
    pronto: "O telefone está pronto. Continue para o teste.",
    comprar: "Você parou na compra do número na Zadarma.",
    central: "Você parou em ligar a sua central telefônica.",
  } as Partial<Record<string, string>>,
} as const;

/**
 * O teste: a pessoa liga para a Nina pelo número ou pelo WhatsApp. No modo exemplo, também falar com
 * a Nina aqui mesmo e "a Nina me liga" (os dois de mentira; PassoTeste.tsx).
 */
export const TESTE = {
  falar: "Falar com a Nina agora",
  falarTexto: "Aqui no navegador, pelo microfone. Sem digitar nada.",
  conectando: "Chamando a Nina…",
  falando: "Você está falando com a Nina",
  encerrar: "Encerrar",
  encerrada: "Conversa encerrada. Quer falar de novo?",
  deNovo: "Falar de novo",
  falarNota: "Testa a voz e o jeito da Nina. Para testar o número, use as opções abaixo.",
  exemploFalar: "No modo exemplo a conversa é de mentira: o microfone não liga.",
  numero: "Testar o número",
  numeroTexto: "Uma ligação pelo número, para conferir que ele chega na Nina.",
  soExemplo: "No modo exemplo o número é de mentira. Na Nina de verdade, isto liga para ela.",
  ligarParaMim: "A Nina me liga",
  ligarParaEla: (numero: string) => `Ligar para ${numero}`,
  doCelular: (numero: string) => `Do seu celular, ligue para ${numero}.`,
  doCelularExemplo:
    "No modo exemplo este número é de mentira. Na Nina de verdade, você liga para ele do seu celular.",
  copiar: "Copiar",
  copiado: "Número copiado.",
  peloWhats: "Pelo WhatsApp",
  abrirWhats: "Abrir no WhatsApp",
} as const;
