// Contratos da linha de telefone comum (spec). Tipos e constantes puros: nada
// aqui toca no banco nem na rede, e a tela também importa este arquivo. O que é da ligação pelo
// WhatsApp continua em ../ligacoes/tipos.ts, sem mudança.
//
// Três grupos:
// - o que fica gravado (LinhaGravada em linhas_telefone.parametros, seção 5.1) e o que as portas
//   devolvem do banco (LinhaLida, LigacaoTelefone, OposicaoLida);
// - o que a tela recebe e manda (EstadoLinha, FormularioLinha, AjustesLinha, o "Ligar por
//   telefone" e o "não ligar"), com os motivos de recusa da seção 11;
// - as constantes do produto (T9, T10, T14).

// ---------------------------------------------------------------------------
// O canal, o provedor e as ações dos callbacks
// ---------------------------------------------------------------------------

/** O canal da ligação (o enum ligacao_canal do banco, seção 5.2). */
export const CANAIS_LIGACAO = ["whatsapp", "telefone"] as const;
export type CanalLigacao = (typeof CANAIS_LIGACAO)[number];

/** A integração da linha (o enum linha_provedor, seção 5.1). */
export const PROVEDORES_LINHA = ["twilio", "sip"] as const;
export type ProvedorLinha = (typeof PROVEDORES_LINHA)[number];

/** A operadora do tronco SIP: o preset da Zadarma ou os campos genéricos. */
export const PRESETS_SIP = ["zadarma", "generico"] as const;
export type PresetSip = (typeof PRESETS_SIP)[number];

/** A situação gravada em linhas_telefone.situacao (seção 5.1; D20 e D28 das ligações). */
export const SITUACOES_LINHA = ["ativando", "ativa", "desativando", "com_pendencias"] as const;
export type SituacaoLinha = (typeof SITUACOES_LINHA)[number];

/** As ações da rota /nina-ligacoes/linha/<linha>/<ação> (T5, seção 4). */
export const ACOES_LINHA = ["inicio", "equipe", "nao-ligar", "pos-chamada"] as const;
export type AcaoLinha = (typeof ACOES_LINHA)[number];

/** Nome da ferramenta webhook do "não ligar" (T12, seção 10.3). */
export const FERRAMENTA_NAO_LIGAR = "nina_nao_ligar";
/** O campo de análise do pós-chamada que pede para não ligar (seção 10.3). */
export const CAMPO_NAO_LIGAR = "nao_ligar";

/** A ElevenLabs resolve a variável antes de chamar a ferramenta da equipe. Só a resposta
 * autorizada da ferramenta pode substituir a string vazia pelo telefone da equipe. */
export const VAR_DESTINO_EQUIPE = "nina_destino_equipe";

/**
 * A versão da configuração dos agentes gêmeos do telefone (T14). A VERSAO_AGENTE do WhatsApp
 * (../ligacoes/tipos.ts) fica em 7; mudança na parte comum do prompt sobe as duas. 2: o "me liga
 * depois" vai à equipe (v2.1, item 4; só no telefone). 3: sem "sim" nem promessa antes da ferramenta
 * da equipe, a fala fixa sem o ok e nenhum motivo inventado (v2.2; só no telefone). 4: a fala fixa com
 * o ok da equipe, sem canal nem prazo; o DDD do número dito; a fala sem o ok do retorno a cada pedido
 * novo (v2.3, teste real de 09/12/2026; só no telefone). 5: conferir o DDD antes de repetir o
 * número e exigir uma confirmação direta da leitura inteira (só no telefone). 6: reafirmar a
 * continuidade com a equipe a cada dúvida sobre a passagem confirmada, inclusive “Tem alguém aí?”.
 * 7: consultar a equipe de novo quando a pessoa pede outra passagem após uma confirmação.
 * 8: usar somente a duração do serviço que a empresa informou, sem estimar quando faltar.
 * 9: confirmar o envio sem outra oferta e conduzir a despedida, inclusive depois de uma interrupção.
 * 10: o pedido direto por escrito também tem prioridade sobre o objetivo de agendar.
 * 11: perguntar por outro canal após um retorno sem confirmação continua sendo insistência.
 * 12: desligar no mesmo turno da despedida e confirmar o pedido direto sem justificativas.
 */
export const VERSAO_AGENTE_TELEFONE = 12;

/** Os segredos da linha (cifrados com aadLinha, como os da conexão). */
export const SEGREDO_LINHA_TOKEN = "ligacaoToken";
export const SEGREDO_DESTINO_EQUIPE = "destinoEquipe";
export const SEGREDO_RAMAL_WEB = "ramalWeb";

/** Visível só no formulário do admin. Nunca devolva as chaves à tela. */
export type RamalDaEquipe = { ramal: string; membroId: string };
export type ConfigurarRamal = RamalDaEquipe & { chave?: string; segredo?: string };
export type RamalProtegido = RamalDaEquipe & {
  chave: string;
  segredo: string;
  dominio: string;
  loginDaNina: string;
};
export type PresencaRamal = {
  aba: string;
  /** Último sinal aceito desta aba. A reserva do servidor mantém a sequência. */
  sequencia: number;
  ate: number;
  estado: "conectando" | "livre" | "ocupado";
  reservadoAte: number;
  /** Revisão na qual a chamada reservou a aba. As renovações preservam esse valor. */
  reserva?: string;
  /** Só a transferência autorizada vincula a ligação ao membro que abriu a aba. */
  pedido?: { ligacao: string; membro: string; desde: string };
  toque?: string;
};
export const SEGREDO_LINHA_HMAC = "ligacaoHmac";

// ---------------------------------------------------------------------------
// Os limites e o horário da saída (T9, T10, seção 10)
// ---------------------------------------------------------------------------

/**
 * O teto da ligação em andamento que segura a desativação (S6 da revisão 2): fixo, o máximo de
 * duração do produto mais a folga, o mesmo das reservas incertas no worker. Nunca a duracao_max_s
 * atual do agente, que pode ter sido reduzida no meio da ligação.
 */
export const TETO_DESATIVAR_MS = 32 * 60 * 1000;

export const TETO_DIARIO_PADRAO = 50;
export const FAIXA_TETO_DIARIO = { min: 1, max: 500 } as const;
export const TENTATIVAS_PADRAO = 3;
export const FAIXA_TENTATIVAS = { min: 1, max: 5 } as const;
/** A janela das tentativas por contato e por número (T9). */
export const JANELA_TENTATIVAS_H = 24;
/** A faixa de ajuste do horário de ligar, em horas cheias, com o fim exclusivo (T10). */
export const FAIXA_HORARIO = { min: 8, max: 21 } as const;

/** O horário de ligar (as colunas semana_* e sabado_*). sabado null = não liga no sábado. */
export type HorarioLinha = {
  semana: { inicio: number; fim: number };
  sabado: { inicio: number; fim: number } | null;
};

export const HORARIO_PADRAO: HorarioLinha = {
  semana: { inicio: 9, fim: 20 },
  sabado: { inicio: 10, fim: 16 },
};

/** O nome da empresa que a voz fala na abertura (o check linhas_telefone_empresa). */
export const FAIXA_NOME_EMPRESA = { min: 1, max: 60 } as const;

// ---------------------------------------------------------------------------
// O estado gravado em linhas_telefone.parametros (LinhaGravada, seção 5.1)
// ---------------------------------------------------------------------------

/**
 * O que a linha cria na ElevenLabs, na ordem de apagar da D17 (seção 9.2): o número primeiro (a
 * entrada para na hora), os gêmeos, as duas ferramentas, o webhook e o segredo.
 */
export const RECURSOS_LINHA = [
  "numero",
  "agente",
  "ferramenta_equipe",
  "ferramenta_nao_ligar",
  "webhook",
  "segredo",
] as const;
export type RecursoLinha = (typeof RECURSOS_LINHA)[number];

/** Um recurso que esta linha criou (parametros.criados): só isso é apagado ao desativar (T25). */
export type CriadoNaLinha = { tipo: RecursoLinha; id: string };

/** O dono da vez quando quem a tem é a desmontagem da linha (seção 9.2, passo 2). */
export const DONO_DESMONTAGEM = "desmontagem";

/**
 * O que não saiu numa desativação ou ativação desfeita: cada recurso, "eleven_manual" (a 401:
 * apagar no painel da ElevenLabs, D30) ou "importacao_incerta" (o POST do número sem resposta clara,
 * S3 da revisão 2: o "Tentar de novo" reconcilia pelo rótulo, e o "Desistir" só aparece depois de
 * DESISTIR_IMPORTACAO_MS).
 */
export const PENDENCIAS_LINHA = [
  ...RECURSOS_LINHA,
  "eleven_manual",
  "importacao_incerta",
  /** a ativação não confirmou quem atende no número (seção 9.1, passo 5): "Tentar de novo" retoma */
  "atende",
  /**
   * a desmontagem achou a vez com uma reconciliação de quem atende (seção 9.2, passo 2): nada saiu, e
   * o "Tentar de novo" retoma depois que a vez vence
   */
  "vez_ocupada",
  /**
   * AA2: a desativação achou uma ligação da linha presa (em andamento há 32 min ou mais) e não
   * conseguiu fechá-la; nada saiu, e o "Tentar de novo" fecha as presas e desativa de novo
   */
  "ligacao_presa",
  /**
   * AI3 (seção 9.1, passo 4): uma intenção `criando` com a busca pela marca inconclusiva, na ativação
   * ou na desmontagem. O recurso talvez exista; o "Tentar de novo" procura de novo, ou o admin
   * desiste (a marca vai para `sobras`)
   */
  "criacao_incerta",
  /**
   * AG2 (seção 9.1, passo 6): uma conferência depois da reserva achou uma função velha, e o desfazer
   * não terminou. O que sobrou fica em `criados`; com as funções novas publicadas de novo, o "Tentar
   * de novo" desfaz o resto, ou o Desativar desmonta
   */
  "funcoes_velhas",
] as const;
export type PendenciaLinha = (typeof PENDENCIAS_LINHA)[number];

/**
 * AG2 e AH2 (seção 9.1, passo 1): o prazo absoluto da ativação e de cada "Tentar de novo" dela,
 * contado do começo de cada um. Cabe, com a reserva do registro, no limite de parede das edge
 * functions (150 s no plano gratuito do Supabase). Depois dele, nenhum pedido começa e nada vai a
 * "ativa"; a volta de versão espera este prazo, a reserva e mais 2 min (seção 15.2).
 */
export const PRAZO_ATIVACAO_MS = 120 * 1000;
/**
 * AH2: o tempo guardado para registrar o resultado de um pedido admitido. Um pedido só começa se
 * couberem, até o PRAZO_ATIVACAO_MS, o teto dele e esta reserva; o id que ele devolver é registrado
 * até PRAZO_ATIVACAO_MS + RESERVA_REGISTRO_MS.
 */
export const RESERVA_REGISTRO_MS = 10 * 1000;

/** AH2: o que a ativação cria com a intenção gravada antes (seção 9.1, passo 4). */
export const RECURSOS_CRIANDO = [
  "segredo",
  "webhook",
  "ferramenta_equipe",
  "ferramenta_nao_ligar",
  "agente",
] as const;
export type RecursoCriando = (typeof RECURSOS_CRIANDO)[number];
/**
 * AH2, AI2 e AI3 (seção 5.1 e 9.1, passo 4): a intenção de uma criação da linha na ElevenLabs (na
 * ativação, na sincronia dos gêmeos e na reconciliação), gravada por CAS antes da última guarda e
 * tirada na mesma gravação que registra o id. Uma por vez: enquanto ela existe, nenhuma outra criação
 * começa. A `marca` é sorteada para o pedido e vai num campo que a lista do provedor devolve (no fim
 * do nome do segredo, do webhook e do gêmeo; na ferramenta, cujo nome é o que a voz chama, no
 * cabeçalho CABECALHO_MARCA da ação). `ate` é o último instante em que a guarda deixa o pedido sair
 * (nada fica entre a guarda e o envio: se saiu, saiu até `ate`); a ausência na lista só é definitiva
 * AUSENCIA_DEFINITIVA_MS depois dele. AK3: `nome` é o nome exato preparado para o POST, só para
 * mostrar (o aviso da criação incerta, o Desistir e as sobras), nunca refeito com o nome atual do
 * agente. AJ1: a do gêmeo não guarda o agente: o gêmeo achado pela marca nunca é adotado (só a
 * intenção sai, se o id já está na coluna de algum agente; senão, é apagado).
 */
export type CriandoNaLinha = {
  tipo: RecursoCriando;
  marca: string;
  ate: string;
  nome: string;
};

/**
 * AI2: o tempo máximo entre a gravação da intenção e o envio (o preparo: as leituras do contexto do
 * gêmeo, por exemplo, e a última guarda). O `ate` da intenção é a gravação mais este tempo.
 */
export const PREPARO_MAX_MS = 20 * 1000;
/**
 * AI3: a ausência da marca na lista completa só é definitiva este tempo depois do `ate` da intenção.
 * Antes, a busca é inconclusiva.
 */
export const AUSENCIA_DEFINITIVA_MS = 2 * 60 * 1000;

/**
 * AI3 (seção 5.1): uma intenção inconclusiva de que o admin desistiu ("Desistir"): o recurso pode
 * ter sobrado na conta da ElevenLabs com este tipo e esta marca. A tela a mostra, e o aviso final do
 * Desativar a repete.
 */
export type SobraPossivel = { tipo: RecursoCriando; nome: string; marca?: string; id?: string };

/**
 * AI2 (seção 9.1, passo 1): os tetos de cada pedido do caminho obrigatório da ativação, fixados pelo
 * PR 2 de modo que o caminho inteiro, com a RESERVA_REGISTRO_MS e a gravação da reserva da linha,
 * caiba no PRAZO_ATIVACAO_MS (90 s de tetos, mais 10 s da reserva e 5 s da gravação: 105 s de 120 s).
 * Cada um é também o prazo do pedido HTTP.
 */
export const TETO_CRIACAO_MS = 10 * 1000;
export const TETO_IMPORTACAO_MS = 15 * 1000;
export const TETO_PATCH_ATIVACAO_MS = 10 * 1000;
export const TETO_GET_MS = 5 * 1000;
/** A reserva da linha e a transição para `ativa`, que só gravam no banco. */
export const TETO_GRAVACAO_MS = 5 * 1000;
/** O DELETE de compensação (AI6): só a posse e o orçamento dele, sem as versões. */
export const TETO_DELETE_MS = 10 * 1000;
/**
 * AI2: o caminho obrigatório da ativação, na ordem, com o teto de cada passo. A reconciliação do fim
 * reserva o GET do número, o gêmeo de quem atende, o PATCH e o GET da confirmação.
 */
export const CAMINHO_OBRIGATORIO = [
  ["segredo", TETO_CRIACAO_MS],
  ["webhook", TETO_CRIACAO_MS],
  ["ferramenta_equipe", TETO_CRIACAO_MS],
  ["ferramenta_nao_ligar", TETO_CRIACAO_MS],
  ["numero", TETO_IMPORTACAO_MS],
  ["reconciliacao", TETO_GET_MS + TETO_CRIACAO_MS + TETO_PATCH_ATIVACAO_MS + TETO_GET_MS],
  ["transicao", TETO_GRAVACAO_MS],
] as const;
export type PassoObrigatorio = (typeof CAMINHO_OBRIGATORIO)[number][0];

/** AI2: a soma dos tetos dos passos obrigatórios depois de `passo` (null = o caminho inteiro). */
export function tetosDepoisDe(passo: PassoObrigatorio | null): number {
  const i = passo === null ? -1 : CAMINHO_OBRIGATORIO.findIndex(([x]) => x === passo);
  return CAMINHO_OBRIGATORIO.slice(i + 1).reduce((t, [, ms]) => t + ms, 0);
}

/**
 * AH1 e AI6 (seção 9.9, passo 8): a identidade que a baixa de atendePendente confirmou. `numeroId`,
 * o id do número da linha (null sem a linha valendo como canal); `troncoId`, o do tronco da Meta na
 * conexão (null sem as ligações pelo WhatsApp); `agentes`, com a chave no id de quem atende em
 * ligacao_agentes e, no valor, o id externo de cada canal aplicável (`telefone`, o gêmeo,
 * `linha_id_externo`; `whatsapp`, o agente da Meta, `id_externo`). O canal que não se aplica, ou sem
 * o id, fica ausente. Também é o formato do `observado` (AI1).
 */
export type IdentidadeConfirmada = {
  numeroId: string | null;
  troncoId: string | null;
  agentes: Record<string, { telefone?: string; whatsapp?: string }>;
};

export const TRANSPORTES_SIP = ["tcp", "tls"] as const;
export type TransporteSip = (typeof TRANSPORTES_SIP)[number];
export const CIFRAS_MIDIA = ["disabled", "allowed", "required"] as const;
export type CifraMidia = (typeof CIFRAS_MIDIA)[number];

/** Como a operadora se identifica ao chamar a linha (R2): ACL de endereços ou digest. */
export type EntradaSipGravada = { acl: string[] } | { digest: true };

/** Quanto tempo depois do importando.em o "Desistir da ativação" aparece (S3). */
export const DESISTIR_IMPORTACAO_MS = 15 * 60 * 1000;

/** A conexão gravada, sem nenhuma senha (T4). */
export type ConexaoLinhaGravada =
  | {
      provedor: "sip";
      endereco: string;
      transporte: TransporteSip;
      cifraMidia: CifraMidia;
      entrada: EntradaSipGravada;
    }
  | { provedor: "twilio"; contaFinal4: string };

export type ReenvioLinha = "ligado" | "pendente";

/** Os canais de quem atende (seção 9.9): o número da linha e o tronco da Meta. */
export const CANAIS_ATENDE = ["telefone", "whatsapp"] as const;
export type CanalAtende = (typeof CANAIS_ATENDE)[number];

/**
 * O estado de um canal na última reconciliação de quem atende (P2-2): confirmado pelo GET para o
 * agente `agenteId` (o da Nina), ou erro, com o motivo. Uma escolha nova (outro agente) torna o
 * estado antigo só histórico: a tela compara `agenteId` com o escolhido.
 */
export type EstadoCanalAtende = {
  estado: "confirmado" | "erro";
  agenteId: string;
  /** O motivo da falha (MotivoNaoConfirmou da reconciliação); null quando confirmado. */
  erro: string | null;
  /**
   * Pendência 5 do PR 3: o erro some sozinho enquanto atendePendente estiver ligado (a passada
   * seguinte do worker, acordado também pelo relógio de hora em hora, refaz o canal): a tela mostra
   * "aplicando". false = pede ação ("Tentar de novo"). Sempre false quando confirmado. São true os
   * motivos de ERROS_ATENDE_QUE_CONTINUAM e o nao_confirmou passageiro (a leitura que falhou, o
   * provedor fora, o espelho da Meta que não gravou, o número que outro PATCH deixou); são false o
   * nao_confirmou que pede ação (o número que sumiu da conta, o escolhido sem o agente do canal, a
   * criação do gêmeo recusada pela chave, pelo crédito ou pelo prompt) e o linha_mudou. Um estado
   * gravado antes deste campo lê o padrão do motivo.
   */
  continua: boolean;
  /** Quando foi gravado (ISO). */
  em: string;
};

/**
 * Pendência 5 do PR 3: os motivos de erro de um canal que passam sozinhos (continua = true), por
 * padrão. O nao_confirmou diz o seu em cada caso (EstadoCanalAtende.continua).
 */
export const ERROS_ATENDE_QUE_CONTINUAM = [
  "sem_tempo",
  "incerto",
  "perdeu_a_vez",
  "em_andamento",
  "erro_ao_gravar",
  // AF1 e AG1: uma mudança em curso segura a baixa; a passada seguinte a dá
  "mudanca_em_curso",
  // AI3: a criação do gêmeo esperando o desfecho de uma intenção; a passada seguinte retoma pela busca
  "criacao_incerta",
] as const;
export type CanaisAtende = Partial<Record<CanalAtende, EstadoCanalAtende>>;

/**
 * AF1 e AG1 (revisões 11 e 12 da spec): o recurso da confirmação de quem atende que uma mudança fora
 * da telefone_atender está trocando, com uma chamada externa no meio: o tronco da Meta (e o agente
 * dele na linha de quem atende, na ativação das ligações pelo WhatsApp), o número da linha e os ids
 * dos gêmeos.
 */
export const RECURSOS_MUTACAO = ["tronco_meta", "numero_linha", "gemeos"] as const;
export type RecursoMutacao = (typeof RECURSOS_MUTACAO)[number];

/**
 * AG1: a entrada de uma operação em parametros.mutacoesEmCurso. `desde` é o carimbo da gravação que
 * a pôs (ou a renovou) e `venceEm`, o fim da validade dela (desde + MUTACAO_EM_CURSO_MS). Enquanto
 * ela vale, a reconciliação aplica e confirma, mas não desliga atendePendente.
 */
export type MutacaoEmCurso = { recurso: RecursoMutacao; desde: string; venceEm: string };

/**
 * AG1: as mudanças em curso, uma entrada por operação (a chave é o id da operação, `opId`). Cada
 * operação só acrescenta, renova ou apaga a própria entrada, sempre por CAS do carimbo da linha com
 * releitura: nenhuma escrita troca o mapa sem ter lido a versão atual.
 */
export type MutacoesEmCurso = Record<string, MutacaoEmCurso>;

/** AF1 e AG1: a entrada vence em 10 min (quem a pôs caiu antes de apagá-la). */
export const MUTACAO_EM_CURSO_MS = 10 * 60 * 1000;

/**
 * AG1: antes de cada publicação externa, a operação renova a própria entrada se ela sumiu ou se
 * faltam menos disto para vencer. Cada chamada externa da operação tem prazo de no máximo 30 s.
 */
export const RENOVAR_MUTACAO_MS = 2 * 60 * 1000;

/**
 * AF1 e AG1: o canal que cada recurso em mudança segura (seção 9.9, passo 8): com uma entrada que
 * segura a baixa, esse canal fica com o erro `mudanca_em_curso` (continua), mesmo confirmado.
 */
export const CANAL_DA_MUTACAO: Record<RecursoMutacao, CanalAtende> = {
  tronco_meta: "whatsapp",
  numero_linha: "telefone",
  gemeos: "telefone",
};

/**
 * O registro do telefone sobre o gêmeo de um agente, em parametros.gemeos, pela chave do agente (6ª
 * revisão do Sol no PR #78). Só a sincronia dos gêmeos grava, com a vez: o WhatsApp não mexe aqui.
 */
export type GemeoNaLinha = {
  /** O gêmeo (linha_id_externo) a que o registro se refere: com outro id, o registro não vale. */
  id: string;
  /**
   * O hash da configuração que a ElevenLabs confirmou (o PATCH que respondeu ok, ou a criação). null
   * = um envio que começou e não teve a confirmação gravada. O gêmeo só está em dia com este hash
   * igual ao da configuração de agora (o "em dia" provado, e não presumido).
   */
  enviado: string | null;
  /**
   * A hora do último PATCH (ou criação) que o telefone despachou para este gêmeo (ISO): a ordem do
   * rodízio do "Atualizar". 10ª revisão: só avança depois de o pedido sair, junto do resultado; a
   * gravação de antes do PATCH a mantém. null = nenhum envio registrado.
   */
  tentativaEm: string | null;
  /**
   * 10ª revisão: a marca do envio em curso, gravada antes do PATCH junto da limpeza da confirmação.
   * O resultado (a confirmação ou o erro) só é gravado com o registro ainda com esta marca. null =
   * nenhuma (a criação). v2.3: a que o "Conferir" grava ao tirar uma prova começa com `conferir:`.
   */
  envio?: string | null;
};

export type LinhaGravada = {
  /** O destino fica cifrado em segredos. Ausente em instalações antigas e com a opção desligada. */
  transferencia?: "zadarma" | "twilio" | "navegador";
  /** Só o resumo da sessão do ramal e a validade, sem identidade ou credenciais. */
  presencaRamal?: PresencaRamal;
  versao: 1;
  /** ISO 8601, a cada gravação: a trava das escritas (como em LigacoesGravadas). */
  atualizadaEm: string;
  ativadaEm: string | null;
  eleven: {
    segredoId: string | null;
    webhookId: string | null;
    ferramentaEquipeId: string | null;
    ferramentaNaoLigarId: string | null;
    /** O gêmeo do Receptivo ligado ao número agora (seção 9.9, passo 4). */
    agenteId: string | null;
  };
  /** O número que está sendo importado, gravado antes do POST (seção 9.1, passo 4.6). */
  importando: { numero: string; em: string } | null;
  reenvio: ReenvioLinha | null;
  conexao: ConexaoLinhaGravada | null;
  criados: CriadoNaLinha[];
  pendencias: PendenciaLinha[];
  /**
   * U5: true antes de qualquer PATCH de quem atende (a telefone_atender liga), e false só depois de
   * um GET do número que confirma o agente certo (a reconciliação desliga).
   */
  atendePendente: boolean;
  /**
   * A vez (seção 9.9): só quem a tem cria gêmeo, faz PATCH de quem atende ou desmonta a linha, até
   * `ate` (ISO, 2 min, sem renovar). `dono` é o id sorteado por quem a tomou; na desmontagem,
   * DONO_DESMONTAGEM, dois-pontos e um id sorteado (P2-3). Antes de cada pedido, quem a tem confere
   * de novo o dono e o prazo. Só o dono a limpa, e só depois de confirmar; numa falha, ela vence
   * sozinha. null = livre.
   */
  reconciliando: { ate: string; dono: string } | null;
  /**
   * P2-2: o estado de cada canal na última reconciliação (o número da linha e o tronco da Meta).
   * atendePendente só desliga quando todos os canais vivos confirmam. Ausente na linha gravada antes
   * do campo = vazio.
   */
  canais: CanaisAtende;
  /**
   * AG1: as mudanças de recursos da confirmação em curso, fora da telefone_atender, uma entrada por
   * operação. Ausente = nenhuma. Cada entrada entra junto com atendePendente e o carimbo novo, antes
   * de mudar o recurso; quem mudou apaga só a sua depois de publicar a mudança, e ela vence sozinha
   * em MUTACAO_EM_CURSO_MS.
   */
  mutacoesEmCurso?: MutacoesEmCurso;
  /** AH2 e AI3: a intenção da criação em curso (seção 9.1, passo 4). Ausente ou null = nenhuma. */
  criando?: CriandoNaLinha | null;
  /** AI3: as intenções de que o admin desistiu (o recurso pode ter sobrado na conta). */
  sobras?: SobraPossivel[];
  /** AH1: a identidade da última baixa. Ausente = nenhuma baixa com o campo (a linha fica pendente). */
  confirmado?: IdentidadeConfirmada | null;
  /**
   * AI1: a identidade que estava no banco quando a pendência foi reaberta pela última vez. Com a
   * pendência aberta e a identidade de agora igual a esta, quem lê não grava nada (a mesma
   * divergência, já detectada). A baixa o apaga.
   */
  observado?: IdentidadeConfirmada | null;
  /** 6ª revisão do Sol no PR #78: o registro de cada gêmeo, pela chave do agente. Ausente = nenhum. */
  gemeos?: Record<string, GemeoNaLinha>;
};

/** Uma linha de linhas_telefone, como as portas devolvem (sem os segredos). */
export type LinhaLida = {
  id: string;
  provedor: ProvedorLinha;
  preset: PresetSip | null;
  /** Só dígitos, E.164 sem "+". */
  numero: string;
  /** O número importado na ElevenLabs (phnum_...). */
  idExterno: string | null;
  situacao: SituacaoLinha;
  nomeEmpresa: string;
  saidaLigada: boolean;
  tetoDiario: number;
  tentativasPorContato: number;
  horario: HorarioLinha;
  parametros: LinhaGravada;
  criadoPor: string | null;
  criadoEm: string;
  atualizadoEm: string;
};

/** Os segredos da linha, já decifrados pelo adaptador. Nunca vão à tela nem ao log. */
export type SegredosLinha = {
  destinoEquipe?: string;
  ligacaoToken: string | null;
  ligacaoHmac: string | null;
};

// ---------------------------------------------------------------------------
// A ligação por telefone e o "não ligar" no banco
// ---------------------------------------------------------------------------

/** Uma linha de ligacoes com as colunas da telefonia (seção 5.2), como a porta devolve. */
export type LigacaoTelefone = {
  id: string;
  canal: CanalLigacao;
  linhaId: string | null;
  direcao: "entrada" | "saida";
  idExterno: string;
  conversaId: string;
  agenteId: string | null;
  numeroExterno: string | null;
  status: "em_andamento" | "concluida" | "nao_completada";
  passouEquipe: boolean;
  textoDepois: boolean | null;
  iniciadaEm: string;
};

export const ORIGENS_OPOSICAO = ["voz", "equipe"] as const;
export type OrigemOposicao = (typeof ORIGENS_OPOSICAO)[number];

/** Uma linha de telefone_oposicoes (seção 5.4). */
export type OposicaoLida = {
  numero: string;
  situacao: "ativa" | "liberada";
  desde: string;
  origem: OrigemOposicao;
  ligacaoId: string | null;
  liberadoEm: string | null;
};

/** O que a telefone_oposicao_marcar devolve (seção 7.1). */
export type MarcaOposicao =
  | "marcada"
  | "ja_marcada"
  | "ignorada_liberada_depois"
  | "sem_numero"
  | "ligacao_invalida"
  | "membro_invalido"
  /** Y2: o número da equipe fora da forma canônica do Brasil (o banco não converte). */
  | "argumento_invalido";

// ---------------------------------------------------------------------------
// A tela: o cartão da linha, a ativação e os Ajustes (seção 11.1)
// ---------------------------------------------------------------------------

/**
 * O que o cartão mostra: indisponivel (falta requisito), pronta (pode ativar), e as situações
 * gravadas. "ativando" parado há mais de ATIVACAO_ABANDONADA_MS aparece como com_pendencias, com
 * `abandonada`.
 */
export type SituacaoLinhaTela = "indisponivel" | "pronta" | SituacaoLinha;

export type RequisitosLinha = {
  /** Chave da ElevenLabs (finalidade voz) ativa. */
  chaveVoz: boolean;
  /** configuracao.voz_id preenchida. */
  vozEscolhida: boolean;
};

/** Os passos da ativação que a barra mostra (seção 11.1, "Ativando"). */
export const PASSOS_ATIVACAO = [
  "conferindo_chave",
  "criando_recursos",
  "criando_agentes",
  "ligando_numero",
  "conferindo",
] as const;
export type PassoAtivacao = (typeof PASSOS_ATIVACAO)[number];

export const TEXTOS_PASSOS: Record<PassoAtivacao, string> = {
  conferindo_chave: "Conferindo a chave",
  criando_recursos: "Criando os recursos",
  criando_agentes: "Criando o agente que atende",
  ligando_numero: "Ligando o número",
  conferindo: "Conferindo",
};

/** A linha como o cartão mostra (só com a linha existente). */
export type LinhaNaTela = {
  navegador?: RamalDaEquipe;
  /** Apenas na leitura do administrador. */
  transferencia?: string | null;
  /** A configuração foi salva, mas ainda não há prova da atualização na voz. */
  transferenciaPendente?: boolean;
  /** O número protegido precisa ser informado novamente ou removido. */
  transferenciaSemDestino?: boolean;
  id: string;
  provedor: ProvedorLinha;
  preset: PresetSip | null;
  /** Formatado (ex.: "+55 48 98844-6890"). */
  numero: string;
  /** Só dígitos. */
  numeroDigitos: string;
  nomeEmpresa: string;
  ativadaEm: string | null;
  /**
   * O agente confirmado no número: o do gêmeo que o número aponta (eleven.agenteId, gravado só
   * depois do GET); null = nenhum.
   */
  atende: { agenteId: string; nome: string } | null;
  /**
   * P3-6: o agente escolhido no banco (o Atender). Com `atendePendente`, a escolha está salva e sendo
   * aplicada no número; enquanto isso, ele pode ser diferente de `atende`.
   */
  escolhido: { agenteId: string; nome: string } | null;
  /** P3-6: a escolha ainda não foi confirmada no número (parametros.atendePendente). */
  atendePendente: boolean;
  /**
   * P2-2 e P2-12: o estado de cada canal na última reconciliação (parametros.canais). Um canal
   * confirmado para outro agente que não o escolhido ainda está sendo aplicado.
   */
  canais: CanaisAtende;
  /** "Hoje: 3 de 50 ligações de saída" (as saídas por telefone desde a meia-noite de São Paulo). */
  hoje: { feitas: number; teto: number };
  saidaLigada: boolean;
  horario: HorarioLinha;
  tentativasPorContato: number;
  reenvio: ReenvioLinha | null;
  /**
   * Na Zadarma: o endereço SIP para onde desviar o número no PBX (seção 11.1). null nos outros.
   */
  desvioSip: string | null;
  /** Só SIP: como a entrada se identifica (o diagnóstico confere). */
  entradaSip: "acl" | "digest" | null;
};

export type EstadoLinha = {
  situacao: SituacaoLinhaTela;
  requisitos: RequisitosLinha;
  linha: LinhaNaTela | null;
  /** Durante "ativando": o passo em que a ativação está (pelo que já foi criado). */
  passo: PassoAtivacao | null;
  pendencias: PendenciaLinha[];
  /** true = com_pendencias vindo de uma ativação parada (D20), e não de uma desativação. */
  abandonada?: boolean;
  /**
   * Na pendência eleven_manual: o que apagar à mão no painel da ElevenLabs, com os nomes
   * "Nina (telefone) <8>" (seção 9.2, passo 4).
   */
  textoManual?: string | null;
  /** Depois de desativar uma linha da Twilio: conferir para onde o número aponta (seção 9.2). */
  avisoTwilio?: boolean;
  /**
   * Na pendência importacao_incerta (S3): o "Desistir da ativação" já pode aparecer (passaram
   * DESISTIR_IMPORTACAO_MS do importando.em).
   */
  podeDesistir?: boolean;
  /**
   * P3-8: na importacao_incerta, quando o "Desistir da ativação" passa a valer (importando.em mais
   * DESISTIR_IMPORTACAO_MS), para a tela reler sozinha sem recarregar. O servidor decide de novo no
   * Desistir. A ativação abandonada com `importando` sempre chega como com_pendencias.
   */
  desistirEm?: string;
  /**
   * AI3, AJ3 e AK3 (seção 11.1): a criação incerta, uma intenção `criando` sem desfecho, com o nome
   * do pedido. `podeDesistir`: o "Desistir" já vale (passou o `ate`, e a ativação não está viva).
   */
  criacaoIncerta?: AvisoDeCriacao & { podeDesistir: boolean };
  /** AI3: as possíveis sobras, no cartão e no aviso final do Desativar (a linha que saiu). */
  sobras?: AvisoDeCriacao[];
};

/**
 * AI3, AJ3 e AK3: um recurso que a ElevenLabs talvez tenha, para conferir à mão: o tipo, o nome do
 * pedido (o guardado na intenção) e, só quando a lista do provedor a mostra, a marca e o campo dela
 * (o fim do nome, ou o cabeçalho da ferramenta).
 */
export type AvisoDeCriacao = {
  tipo: RecursoCriando;
  nome: string;
  marca: string | null;
  campo: "nome" | "cabecalho" | null;
  /** Só nas sobras de um gêmeo achado que não saiu (AJ1): o id dele. */
  id?: string;
};

/**
 * A telefonia ainda não está disponível (T31, com o S5 e o U7): toda função de tela devolve isto.
 * - sem_adaptador: o adaptador real do banco ainda não existe; a tela não mostra nada do telefone
 *   (nem o cartão, nem o "Por telefone", nem o bloco de Ajustes).
 * - funcoes_velhas: a nina-worker ou a nina-ligacoes publicadas ainda não declaram a telefonia no
 *   GET .../versao; o cartão aparece só com a `mensagem`, sem botões, e com o `numero` da linha
 *   quando ela existe. O "Por telefone" do Ligar não aparece.
 */
export type TelefoneIndisponivel = {
  ok: false;
  disponivel: false;
  motivo: "sem_adaptador" | "funcoes_velhas";
  mensagem?: string;
  /** Só em funcoes_velhas com a linha gravada: o número formatado. */
  numero?: string;
  /** v2.3, só em funcoes_velhas com a linha gravada: o id dela (o Desativar de emergência o leva). */
  linhaId?: string;
  /**
   * P3-1, só em funcoes_velhas com a linha gravada (no estadoLinha): a situação dela. O número
   * sozinho pode ser de uma linha pendente.
   */
  situacao?: SituacaoLinha;
  /**
   * P3-1: o admin pode desativar mesmo assim (o desativarLinha não confere a edge, a saída de
   * emergência da seção 15.2). false para quem não é admin e para a linha em ativação recente.
   */
  podeDesativar?: boolean;
};
export const MENSAGEM_FUNCOES_VELHAS = "Atualize as funções do servidor para usar a linha.";
export const TELEFONE_INDISPONIVEL: TelefoneIndisponivel = {
  ok: false,
  disponivel: false,
  motivo: "sem_adaptador",
};
export const FUNCOES_VELHAS: TelefoneIndisponivel = {
  ok: false,
  disponivel: false,
  motivo: "funcoes_velhas",
  mensagem: MENSAGEM_FUNCOES_VELHAS,
};

/** O recurso que o GET .../versao de cada função da edge declara quando ela já tem a telefonia (U7). */
export const RECURSO_TELEFONIA = "telefonia";
// A v2 exige o mesmo fluxo nativo na ativação e na verificação do agente durante a chamada.
export const RECURSO_TRANSFERENCIA = "transferencia_telefone_v2";
export const RECURSO_RAMAL = "ramal_web_zadarma_v2";

export function telefoneIndisponivel(v: unknown): v is TelefoneIndisponivel {
  return !!v && typeof v === "object" && (v as { disponivel?: unknown }).disponivel === false;
}

/** Os erros das funções da linha. Cada um tem o texto em mensagens.ts (msgLinha). */
export type ErroLinha =
  | "sem_acesso"
  | "sem_chave_voz"
  | "sem_voz"
  | "ja_existe"
  | "com_pendencias"
  | "ativacao_abandonada"
  | "ativacao_interrompida"
  | "campos_invalidos"
  | "numero_invalido"
  | "sip_sem_identificacao"
  | "twilio_invalido"
  | "numero_ja_na_conta"
  /** mais de um número igual na conta depois da importação: nada é ligado nem apagado (S3) */
  | "numero_duplicado_na_conta"
  /** o "Tentar de novo" da importacao_incerta ainda não acha o número com o rótulo da linha (S3) */
  | "numero_ainda_nao_aparece"
  /** o "Desistir da ativação" antes de DESISTIR_IMPORTACAO_MS (S3) */
  | "cedo_para_desistir"
  | "twilio_recusou"
  | "chave_sem_acesso_numeros"
  | "chave_invalida"
  | "chave_sem_acesso_agentes"
  | "sem_credito"
  | "chave_bloqueada"
  | "provedor_fora"
  | "tempo_esgotado"
  | "prompt_grande"
  | "agente_nao_encontrado"
  | "endereco_indisponivel"
  | "em_andamento"
  | "sem_linha"
  /** P3-4: a linha que a tela abriu não é mais a do banco (foi trocada); nada foi gravado */
  | "linha_mudou"
  | "erro_ao_gravar"
  | "erro_ao_ler"
  /**
   * P2-12: a ação foi feita (ou pode ter sido), mas a releitura depois dela falhou: o estado não é
   * conhecido, e a tela relê. Nunca a foto de antes da ação
   */
  | "resultado_incerto"
  /** o adaptador do banco ainda não existe nesta versão (seção 15.1) */
  | "indisponivel";

export type FalhaLinha = {
  ok: false;
  erro: ErroLinha;
  mensagem: string;
  /** O campo do formulário a corrigir, quando o erro é de um campo. */
  campo?: CampoFormulario;
};
export type ResultadoLinha = { ok: true; estado: EstadoLinha } | FalhaLinha | TelefoneIndisponivel;

/** Os campos do formulário (para a tela marcar o campo com erro). */
export type CampoFormulario =
  | "navegador"
  | "transferencia"
  | "numero"
  | "nomeEmpresa"
  | "accountSid"
  | "authToken"
  | "usuario"
  | "senha"
  | "endereco"
  | "transporte"
  | "cifraMidia"
  | "entrada"
  | "dominioFrom";

/**
 * O formulário do "Ativar linha" (seção 9.1, passo 2). As credenciais vão uma vez à ElevenLabs e
 * são descartadas (T4).
 */
export type FormularioLinha = {
  /** "+55 DDD número". */
  numero: string;
  nomeEmpresa: string;
} & (
  | { provedor: "twilio"; twilio: { accountSid: string; authToken: string } }
  | { provedor: "sip"; preset: "zadarma"; zadarma: { usuario: string; senha: string } }
  | {
      provedor: "sip";
      preset: "generico";
      sip: {
        endereco: string;
        transporte: TransporteSip;
        cifraMidia: CifraMidia;
        /** Usuário e senha da saída, opcionais (os dois ou nenhum). */
        usuario?: string;
        senha?: string;
        dominioFrom?: string;
        /** Obrigatória (R2): a ACL de endereços da operadora ou usuário e senha de entrada. */
        entrada: { acl: string[] } | { digest: { usuario: string; senha: string } };
      };
    }
);

/** Os Ajustes da linha (seção 11.1, "Ajustes"), só admin. */
export type AjustesLinha = {
  navegador?: ConfigurarRamal;
  transferencia?: string | null;
  nomeEmpresa: string;
  saidaLigada: boolean;
  tetoDiario: number;
  tentativasPorContato: number;
  horario: HorarioLinha;
};

/**
 * O Salvar dos Ajustes (P3-4): só os campos que a pessoa mudou, com o id da linha que ela abriu. O
 * servidor grava só esses campos, um por um, por cima do que está no banco: o "Desligar saídas" de
 * outra sessão não volta se esta mudou só o nome. No mesmo campo, vale o último Salvar. A linha
 * trocada (apagada e ativada de novo) entre abrir e salvar dá linha_mudou, sem gravar nada.
 */
export type PedidoAjustesLinha = { linhaId: string; campos: Partial<AjustesLinha> };

/**
 * O "Conferir linha" (seção 9.7): cada item como ok, atenção, erro ou não verificado (P2-11: o que
 * não deu para ler agora, ou o que a ElevenLabs não deixa ler daqui e vale como cadastrado).
 */
export const ITENS_DIAGNOSTICO = [
  "funcoes",
  "numero",
  "atende",
  "entrada_sip",
  "gemeos",
  "ferramentas",
  "webhook",
  "hoje",
  "ultima",
  "chave",
] as const;
export type IdItemDiagnostico = (typeof ITENS_DIAGNOSTICO)[number];
export type ItemDiagnostico = {
  id: IdItemDiagnostico;
  estado: "ok" | "atencao" | "erro" | "nao_verificado";
  texto: string;
};
/**
 * P3-6: `estado` é a linha relida depois da reconciliação que o Conferir pode rodar (ausente só se
 * essa releitura falhou; os itens valem mesmo assim).
 */
export type ResultadoDiagnostico =
  { ok: true; itens: ItemDiagnostico[]; estado?: EstadoLinha } | FalhaLinha | TelefoneIndisponivel;

// ---------------------------------------------------------------------------
// O botão Ligar "Por telefone" (seção 11.2) e o "não ligar" (T12)
// ---------------------------------------------------------------------------

/**
 * Os motivos de recusa da saída por telefone: os da telefone_iniciar_saida e da
 * telefone_pode_discar (seção 7.1), mais os do servidor (fora_do_brasil, sem_numero). Cada um tem o
 * texto da seção 11.2 em mensagens.ts (textoDaRecusa).
 */
export const MOTIVOS_RECUSA_TELEFONE = [
  "sem_numero",
  "numero_invalido",
  "fora_do_brasil",
  "sem_linha",
  "saida_desligada",
  "conversa_nao_encontrada",
  "sem_contato_anterior",
  "numero_nao_e_do_contato",
  "nao_ligar",
  "fora_do_teste",
  "fora_do_horario",
  "agente_indisponivel",
  "ligacao_em_andamento",
  "limite_simultaneas",
  "limite_por_dia",
  "limite_por_contato",
  "limite_da_linha",
  "limite_tentativas_contato",
  "ligacao_invalida",
  /** P2-14 e a seção 11.2: a reserva fechou antes de discar (as presas, por exemplo) */
  "reserva_fechada",
] as const;
export type MotivoRecusaTelefone = (typeof MOTIVOS_RECUSA_TELEFONE)[number];

/** Um número do contato no seletor do "Por telefone" (seção 8.2). */
export type NumeroDoContato = {
  /** Como está gravado (contatos.telefone ou o identificador). */
  valor: string;
  /** A forma discável, com "+" (ex.: "+5548988446890"); null = não dá para discar. */
  discavel: string | null;
  /** Para mostrar (ex.: "+55 48 98844-6890"); o valor gravado quando não é discável. */
  formatado: string;
  /** Por que não dá para discar (o item aparece desabilitado com o texto). */
  motivo: "fora_do_brasil" | "numero_invalido" | null;
  /** O número fixo do Brasil não recebe texto depois da ligação (seção 9.5). */
  fixo: boolean;
  /** A oposição ativa deste número (seção 11.2, "não ligar"); null = pode ligar. */
  oposicao: { desde: string; origem: OrigemOposicao } | null;
  /**
   * P3-7: o que impede este número, sozinho (numero_invalido, fora_do_brasil, nao_ligar); null =
   * nada dele. Os motivos gerais vêm em `motivoGeral`. O resto (modo teste, contato anterior,
   * ligação em andamento, tentativas) o banco confere na reserva.
   */
  bloqueio: MotivoRecusaTelefone | null;
};

/** O que a janela "Como ligar" lê para o canal telefone (estadoLigarTelefone). */
export type EstadoLigarTelefone = {
  /** A linha está ativa: o canal telefone aparece. */
  linhaAtiva: boolean;
  saidaLigada: boolean;
  numeros: NumeroDoContato[];
  /**
   * O motivo que desabilita o botão "Ligar por telefone" para o número padrão (o primeiro
   * discável), conferido na leitura: sem_numero, sem_contato_anterior, fora_do_horario,
   * saida_desligada, limite_da_linha, fora_do_teste... null = pode tentar (o banco confere de novo
   * na reserva).
   */
  motivo: MotivoRecusaTelefone | null;
  /**
   * P3-7: o motivo que vale para qualquer número (sem_linha, saida_desligada, limite_da_linha,
   * fora_do_horario); null = nenhum. Um número está livre na leitura quando este e o `bloqueio`
   * dele são null.
   */
  motivoGeral: MotivoRecusaTelefone | null;
  /**
   * P3-7: quando o motivo geral vence sozinho (o início da próxima faixa do horário, ou a meia-noite
   * de São Paulo no limite da linha), para a tela reler; null = não vence sozinho.
   */
  reavaliarEm: string | null;
  /** O texto do motivo (textoDaRecusa), pronto para a tela. */
  texto: string | null;
  hoje: { feitas: number; teto: number };
  horario: HorarioLinha;
  /** O membro é admin: vê o "Liberar este número". */
  podeLiberar: boolean;
};

export type ResultadoEstadoLigarTelefone =
  { ok: true; estado: EstadoLigarTelefone } | FalhaLigarTelefone | TelefoneIndisponivel;

/** O pedido do "Ligar por telefone". O número é o discável escolhido no seletor ("+55..."). */
export type PedidoLigarTelefone = {
  conversaId: string;
  numero: string;
  agenteId?: string;
  objetivo?: string;
};

export type ErroLigarTelefone =
  | MotivoRecusaTelefone
  | "sem_acesso"
  | "objetivo_invalido"
  | "erro_ao_ler"
  | "erro_ao_gravar"
  | "provedor_fora"
  | "tempo_esgotado"
  /** a ligação pode ter saído: a reserva fica, e nada é refeito sozinho (T21) */
  | "talvez_tenha_saido";

export type FalhaLigarTelefone = { ok: false; erro: ErroLigarTelefone; mensagem: string };
export type ResultadoLigarTelefone =
  { ok: true; ligacaoId: string } | FalhaLigarTelefone | TelefoneIndisponivel;

/** Uma oposição ativa na lista dos Ajustes (seção 11.1). */
export type OposicaoNaTela = {
  /** Só dígitos (a forma de telefone_numero_discavel). */
  numero: string;
  formatado: string;
  desde: string;
  origem: OrigemOposicao;
};

export type ResultadoOposicoes =
  { ok: true; oposicoes: OposicaoNaTela[] } | FalhaLinha | TelefoneIndisponivel;
export type ResultadoMarcarNaoLigar =
  { ok: true; resultado: "marcada" | "ja_marcada" } | FalhaLigarTelefone | TelefoneIndisponivel;
export type ResultadoLiberarNumero =
  { ok: true; resultado: "liberada" | "sem_oposicao" } | FalhaLinha | TelefoneIndisponivel;

/**
 * P3-36 (rodada 4 do PR 3): o que a resposta do Atender diz da reconciliação de quem atende.
 * - `nao_precisa`: não havia a linha de telefone no momento do pedido (também sem as portas da
 *   telefonia, a produção sem o adaptador);
 * - `confirmada`: os canais aplicáveis (o número da linha e o tronco da Meta) foram confirmados;
 * - `pendente`: a escolha foi gravada, e a reconciliação ficou para depois (a vez ocupada, sem tempo,
 *   um canal desconhecido, uma mudança em curso, a falha que passa sozinha ou pede ação).
 */
export type ReconciliacaoDoAtender = "nao_precisa" | "confirmada" | "pendente";

/** O "Atender" com os dois canais (seção 9.9): quem atende em cada canal ativo, depois da troca. */
export type AtendeNosCanais = {
  whatsapp: { agenteId: string | null } | null;
  telefone: { agenteId: string | null } | null;
};

/** O estado de cada agente em cada canal, na aba Agentes (seção 11.1, "Agentes"). */
export type EstadoDoCanal = "em_dia" | "atras" | "erro" | "ausente";
export type AgenteNosCanais = {
  agenteId: string;
  whatsapp: EstadoDoCanal | null;
  telefone: EstadoDoCanal | null;
  /** O texto do erro do canal telefone (linha_erro_sincronia), quando há. */
  erroTelefone: string | null;
  /**
   * P3-34 (rodada 4 do PR 3): o canal do telefone tem o gêmeo deste agente na ElevenLabs
   * (linha_id_externo preenchido), mesmo com o estado "erro" (a atualização que falhou). Sem a linha
   * ativa, ou sem o id (a criação que falhou), false. O id remoto não é exposto.
   */
  gemeoExiste: boolean;
};
export type ResultadoAgentesNosCanais =
  { ok: true; agentes: AgenteNosCanais[] } | FalhaLinha | TelefoneIndisponivel;

// ---------------------------------------------------------------------------
// A entrada e a ferramenta do "não ligar" (S2 e S8 da revisão 2)
// ---------------------------------------------------------------------------

/**
 * A classe da entrada (S2): inválida (despedida neutra, nada gravado), genérica (atende sem nome e
 * sem CRM, grava num contato novo e isolado) ou vinculável (o gêmeo ligado ao número, o número
 * chamado igual na forma canônica e quem liga identificado: procura a ficha).
 */
export type ClasseDaEntrada = "invalida" | "generica" | "vinculavel";

/** O nome do contato novo e isolado da entrada genérica (S2). */
export const NOME_NUMERO_OCULTO = "Número oculto";
export const NOME_NUMERO_NAO_CONFIRMADO = "Número não confirmado";

/** O que a ferramenta nina_nao_ligar devolve à voz (S8). */
export type RespostaNaoLigar = "registrado" | "ja_registrado" | "nao_registrado";
