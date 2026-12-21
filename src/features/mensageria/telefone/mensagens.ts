// As mensagens fixas da linha de telefone (spec, seções 9, 10.2 e 11), em pt-BR e
// sem travessão. Nenhuma cita chave, token, senha nem texto vindo do provedor. Puro: a tela também
// importa (os textos finais da tela podem morar em ligacoes/textos.ts, a partir destes).
import type {
  ErroLigarTelefone,
  ErroLinha,
  FalhaLigarTelefone,
  FalhaLinha,
  CampoFormulario,
  HorarioLinha,
  MotivoRecusaTelefone,
  OrigemOposicao,
} from "./tipos";

export function falhaLinha(erro: ErroLinha, mensagem: string, campo?: CampoFormulario): FalhaLinha {
  return campo ? { ok: false, erro, mensagem, campo } : { ok: false, erro, mensagem };
}

export function falhaLigar(erro: ErroLigarTelefone, mensagem: string): FalhaLigarTelefone {
  return { ok: false, erro, mensagem };
}

export const msgLinha = {
  semAcesso: () => falhaLinha("sem_acesso", "Só um admin pode mudar a linha de telefone."),
  semChaveVoz: () =>
    falhaLinha(
      "sem_chave_voz",
      "Cadastre a chave da ElevenLabs no cartão Voz antes de ativar a linha.",
    ),
  semVoz: () =>
    falhaLinha("sem_voz", "Escolha a voz da Nina no cartão Voz antes de ativar a linha."),
  jaExiste: () => falhaLinha("ja_existe", "Já existe uma linha de telefone nesta Nina."),
  comPendencias: () =>
    falhaLinha(
      "com_pendencias",
      "A linha anterior deixou pendências. Use Tentar de novo no cartão antes de ativar outra.",
    ),
  ativacaoAbandonada: () =>
    falhaLinha(
      "ativacao_abandonada",
      "A ativação anterior parou no meio. Use Tentar de novo no cartão para limpar e ative de novo.",
    ),
  /** AH2: a reserva da linha não coube no prazo da ativação (nada foi criado). */
  semTempoParaAtivar: () =>
    falhaLinha(
      "tempo_esgotado",
      "A conferência antes de ativar demorou mais que o previsto, e nada foi criado. Tente de novo.",
    ),
  /**
   * P2-32 e P2-33: o "Tentar de novo" que não coube no prazo antes de mudar a linha (nada foi
   * gravado); o clique seguinte pode retomar na hora.
   */
  retomadaSemTempo: () =>
    falhaLinha(
      "tempo_esgotado",
      "A conferência antes de retomar demorou mais que o previsto, e nada mudou. Tente de novo.",
    ),
  /** AH2: o prazo da ativação acabou no meio; a linha fica em ativação e segue o abandono. */
  ativacaoSemTempo: () =>
    falhaLinha(
      "tempo_esgotado",
      "A ativação passou do tempo e parou no meio. Em 2 minutos, use Tentar de novo.",
    ),
  ativacaoInterrompida: () =>
    falhaLinha(
      "ativacao_interrompida",
      "A linha mudou no meio da ativação, e o que foi criado saiu. Tente de novo.",
    ),
  camposInvalidos: (texto: string, campo?: CampoFormulario) =>
    falhaLinha("campos_invalidos", texto, campo),
  numeroInvalido: () =>
    falhaLinha("numero_invalido", "O número precisa estar no formato +55 DDD número.", "numero"),
  sipSemIdentificacao: () =>
    falhaLinha(
      "sip_sem_identificacao",
      "Informe os endereços da operadora ou um usuário e senha de entrada. Sem isso, qualquer um poderia chamar a sua linha.",
      "entrada",
    ),
  twilioInvalido: () =>
    falhaLinha(
      "twilio_invalido",
      "Confira o Account SID: ele começa com AC e tem 34 letras e números.",
      "accountSid",
    ),
  /** S3: o rótulo do número achado na conta vai no texto (limpo e curto), para o admin achar. */
  numeroJaNaConta: (rotulo?: string | null) => {
    const nome = rotuloNoTexto(rotulo);
    return falhaLinha(
      "numero_ja_na_conta",
      nome
        ? `Este número já está na sua conta da ElevenLabs, com o nome "${nome}". Tire ele de lá (Phone Numbers) e tente de novo.`
        : "Este número já está na sua conta da ElevenLabs. Tire ele de lá (Phone Numbers) e tente de novo.",
      "numero",
    );
  },
  numeroDuplicadoNaConta: () =>
    falhaLinha(
      "numero_duplicado_na_conta",
      "Este número aparece mais de uma vez na sua conta da ElevenLabs, e nada foi ligado nem apagado. Deixe só um em Phone Numbers e use Tentar de novo.",
    ),
  numeroAindaNaoAparece: () =>
    falhaLinha(
      "numero_ainda_nao_aparece",
      "A ElevenLabs ainda não mostra o número. Tente de novo em alguns minutos.",
    ),
  cedoParaDesistir: () =>
    falhaLinha(
      "cedo_para_desistir",
      "A ElevenLabs ainda pode estar terminando de importar o número. Use Tentar de novo; o Desistir aparece 15 minutos depois do início.",
    ),
  /** U4: a desativação espera a importação incerta se resolver. */
  importacaoPendente: () =>
    falhaLinha(
      "com_pendencias",
      "A ElevenLabs ainda não confirmou o número. Use Tentar de novo ou, depois de 15 min, Desistir da ativação.",
    ),
  twilioRecusou: () => falhaLinha("twilio_recusou", "A Twilio recusou o SID ou o token."),
  sipRecusado: () =>
    falhaLinha(
      "campos_invalidos",
      "A ElevenLabs recusou os dados do tronco SIP. Confira o endereço, o transporte, a criptografia e os usuários e senhas.",
      "endereco",
    ),
  provedorFora: () =>
    falhaLinha(
      "provedor_fora",
      "A ElevenLabs não respondeu como esperado. Pode ser uma instabilidade do lado dela: tente de novo em alguns minutos.",
    ),
  chaveSemAcessoNumeros: () =>
    falhaLinha("chave_sem_acesso_numeros", "A chave da ElevenLabs não tem acesso aos números."),
  emAndamento: () =>
    falhaLinha(
      "em_andamento",
      "Há uma ligação em andamento nesta linha. Tente de novo quando ela terminar.",
    ),
  /**
   * AA2: a ligação presa que não fechou na desativação (ou no Tentar de novo dela). A linha fica em
   * com_pendencias com a pendência ligacao_presa, e nada é apagado.
   */
  ligacaoPresa: () =>
    falhaLinha(
      "com_pendencias",
      "Uma ligação desta linha ficou aberta e ainda não fechou. Tente de novo em alguns minutos.",
    ),
  semLinha: () => falhaLinha("sem_linha", "A linha de telefone não está ativa."),
  /** P3-4: a linha foi trocada entre abrir os Ajustes e salvar. */
  /** P2-12: a releitura depois de uma ação falhou. */
  resultadoIncerto: () =>
    falhaLinha(
      "resultado_incerto",
      "A ação foi enviada, mas não deu para ler a linha agora. Atualize a página para ver como ficou.",
    ),
  linhaMudou: () =>
    falhaLinha("linha_mudou", "A linha mudou enquanto você editava. Abra os ajustes de novo."),
  /**
   * v2.3: o Desativar ou o "Tentar de novo" de um cartão que mostrava outra linha (a de antes foi
   * apagada e outra ativada no meio): nada foi feito, e o cartão relê. Texto novo, para o Alexandre
   * conferir.
   */
  outraLinha: () =>
    falhaLinha("linha_mudou", "A linha mudou desde que você abriu o cartão. Nada foi feito."),
  /** W3: a reconciliação de quem atende tem a vez; a desmontagem espera ela terminar. */
  atendeEmAndamento: () =>
    falhaLinha(
      "em_andamento",
      "A Nina está aplicando quem atende no número. Tente de novo em 2 minutos.",
    ),
  semEndereco: () =>
    falhaLinha(
      "endereco_indisponivel",
      "Não conseguimos montar o endereço que a ElevenLabs chama na linha desta Nina, e nada foi criado. Tente de novo em instantes.",
    ),
  erroAoGravar: () =>
    falhaLinha("erro_ao_gravar", "Não conseguimos salvar agora. Tente de novo em instantes."),
  erroAoLer: () =>
    falhaLinha("erro_ao_ler", "Não conseguimos ler a linha agora. Tente de novo em instantes."),
  indisponivel: () =>
    falhaLinha(
      "indisponivel",
      "A linha de telefone ainda não está disponível nesta versão da Nina.",
    ),
};

/** O rótulo vindo da conta, só para mostrar: sem aspas nem controle, com no máximo 60 letras. */
function rotuloNoTexto(rotulo: string | null | undefined): string | null {
  if (!rotulo) return null;
  const limpo = rotulo
    .replace(/\p{Cc}|"/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!limpo) return null;
  return limpo.length > 60 ? `${limpo.slice(0, 59)}…` : limpo;
}

/** A pendência eleven_manual: o que apagar à mão (seção 9.2, passo 4). */
export function textoManualDaLinha(linhaId: string): string {
  const nome = `Nina (telefone) ${linhaId.slice(0, 8)}`;
  return `A chave da ElevenLabs não alcança mais a conta. Apague por lá, à mão: em Phone Numbers, o número "Nina (telefone) ${linhaId}"; em Agents, os agentes "${nome} · ..."; em Tools, as ferramentas da linha; em Webhooks, "${nome} pós-chamada"; e em Secrets, "${nome} token". Depois, clique em Já apaguei.`;
}

/** O aviso final da Twilio ao desativar (seção 11.1). */
export const AVISO_TWILIO =
  "Confira no painel da Twilio para onde o número aponta agora, na voz e no SMS.";

/** A confirmação do "Desativar linha" (seção 11.1). */
export const CONFIRMAR_DESATIVAR =
  "Desativar a linha? O número para de receber ligações pela Nina, e os agentes do telefone saem da ElevenLabs.";

// ---------------------------------------------------------------------------
// O "Ligar por telefone" (seção 11.2)
// ---------------------------------------------------------------------------

const DATA = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** "02/12/2026" no horário de Brasília. */
export function dataEmBrasilia(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? DATA.format(d) : "";
}

function hora(h: number): string {
  return `${h}h`;
}

/** "seg a sex, 9h às 20h; sáb, 10h às 16h" (ou "sáb, não liga"). */
export function textoDoHorario(h: HorarioLinha): string {
  const semana = `seg a sex, ${hora(h.semana.inicio)} às ${hora(h.semana.fim)}`;
  const sabado = h.sabado
    ? `sáb, ${hora(h.sabado.inicio)} às ${hora(h.sabado.fim)}`
    : "sáb e dom, não liga";
  return `${semana}; ${sabado}`;
}

/** Dados que alguns textos de recusa usam. */
export type DadosDaRecusa = {
  horario?: HorarioLinha;
  teto?: number;
  tentativas?: number;
  oposicao?: { desde: string; origem: OrigemOposicao } | null;
};

/** O texto de cada motivo de recusa (seção 11.2), pronto para a tela e para o servidor. */
export function textoDaRecusa(m: MotivoRecusaTelefone, d: DadosDaRecusa = {}): string {
  switch (m) {
    case "sem_numero":
      return "Este contato não tem número de telefone.";
    case "numero_invalido":
      return "Este número não está num formato que a linha consiga discar.";
    case "fora_do_brasil":
      return "Por enquanto, a linha só liga para números do Brasil.";
    case "sem_linha":
      return "A linha de telefone não está ativa.";
    case "saida_desligada":
      return "As ligações de saída por telefone estão desligadas em Ligações, Ajustes.";
    case "conversa_nao_encontrada":
      return "Não achamos esta conversa.";
    case "sem_contato_anterior":
      return "A Nina só liga de volta para quem já falou com a empresa. Este contato ainda não escreveu nem fez uma ligação completa.";
    case "numero_nao_e_do_contato":
      return "Este número não é de um dos números do contato. Escolha um número da lista.";
    case "nao_ligar": {
      const o = d.oposicao;
      if (!o) return "Este número pediu para não receber ligações.";
      const quem = o.origem === "voz" ? "na ligação" : "pela equipe";
      return `Este número pediu para não receber ligações (${dataEmBrasilia(o.desde)}, ${quem}).`;
    }
    case "fora_do_teste":
      return "Modo teste ligado: este número não está na lista.";
    case "fora_do_horario":
      return d.horario
        ? `Fora do horário de ligar (${textoDoHorario(d.horario)}).`
        : "Fora do horário de ligar.";
    case "agente_indisponivel":
      return "Este agente ainda não está pronto no telefone. Abra a aba Agentes e clique em Atualizar.";
    case "ligacao_em_andamento":
      return "Já há uma ligação em andamento nesta conversa.";
    case "limite_simultaneas":
      return "A Nina já está no limite de ligações ao mesmo tempo. Tente de novo daqui a pouco.";
    case "limite_por_dia":
      return "A Nina chegou ao limite de ligações de hoje da conta.";
    case "limite_por_contato":
      return "Este contato já recebeu muitas ligações nas últimas 24 h.";
    case "limite_da_linha":
      return d.teto
        ? `A linha chegou ao limite de hoje (${d.teto} ligações).`
        : "A linha chegou ao limite de hoje.";
    case "limite_tentativas_contato":
      return d.tentativas
        ? `Já foram ${d.tentativas} tentativas para este contato ou número nas últimas 24 h.`
        : "Já foram muitas tentativas para este contato ou número nas últimas 24 h.";
    case "ligacao_invalida":
      return "Não deu para ligar agora. Tente de novo em instantes.";
    case "reserva_fechada":
      return "Esta ligação já foi encerrada. Tente de novo.";
  }
}

export const msgLigarTelefone = {
  semAcesso: () => falhaLigar("sem_acesso", "Você não tem acesso a esta conversa."),
  recusa: (m: MotivoRecusaTelefone, d?: DadosDaRecusa) => falhaLigar(m, textoDaRecusa(m, d)),
  objetivoGrande: () =>
    falhaLigar("objetivo_invalido", "O objetivo da ligação pode ter até 500 letras."),
  erroAoLer: () =>
    falhaLigar("erro_ao_ler", "Não conseguimos ler a conversa agora. Tente de novo em instantes."),
  erroAoGravar: () =>
    falhaLigar("erro_ao_gravar", "Não conseguimos registrar a ligação agora. Tente de novo."),
  provedorFora: () =>
    falhaLigar(
      "provedor_fora",
      "A ElevenLabs não conseguiu fazer a ligação agora. Tente de novo em alguns minutos.",
    ),
  tempo: () =>
    falhaLigar("tempo_esgotado", "A ElevenLabs demorou para responder, e a ligação não saiu."),
  /** O incerto (T21): o mesmo texto da ligação pelo WhatsApp. */
  talvezTenhaSaido: () =>
    falhaLigar(
      "talvez_tenha_saido",
      "A ElevenLabs não confirmou a ligação a tempo, e ela pode ter saído. Espere o fim dela (ou alguns minutos) antes de tentar de novo.",
    ),
};

/** "Ligando para {nome}…" do sucesso (seção 11.2). */
export function textoLigando(nome: string | null): string {
  return nome ? `Ligando para ${nome}…` : "Ligando…";
}
