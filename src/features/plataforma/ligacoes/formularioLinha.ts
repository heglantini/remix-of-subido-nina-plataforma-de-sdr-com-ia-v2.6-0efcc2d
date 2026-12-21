// O formulário do "Ativar linha" e os números da linha de telefone (spec, seções
// 9.1, 10.2 e 11.1). Puro: a tela, a demo e os testes usam. A conferência daqui é a da tela, antes
// de mandar; o servidor confere tudo de novo e responde com o mesmo texto (msgLinha).
import { msgLinha } from "@/features/mensageria/telefone/mensagens";
import { ehFixoBR, formatarNumero, numeroDaLinha } from "@/features/mensageria/telefone/numero";
import {
  FAIXA_NOME_EMPRESA,
  type CampoFormulario,
  type CifraMidia,
  type FalhaLinha,
  type FormularioLinha,
  type TransporteSip,
} from "@/features/mensageria/telefone/tipos";

/** Como o número chega: Zadarma, Twilio ou outra operadora (o passo 1 da gaveta). */
export type CaminhoLinha = "zadarma" | "twilio" | "generico";

/**
 * O caminho com que um rascunho novo começa: a Zadarma, o padrão desde a AL1 (spec,
 * seção 1, item 4). A Twilio é a segunda opção, e a outra operadora vem por último. Ao retomar um
 * rascunho, a escolha de antes fica (desvio 22 do PR 3).
 */
export const CAMINHO_PADRAO: CaminhoLinha = "zadarma";

/** O rascunho da gaveta: todos os campos, como texto, para nada se perder ao trocar de caminho. */
export interface RascunhoLinha {
  caminho: CaminhoLinha | null;
  numero: string;
  nomeEmpresa: string;
  accountSid: string;
  authToken: string;
  /** Zadarma: o usuário e a senha do ramal do PBX. */
  ramalUsuario: string;
  ramalSenha: string;
  /** Outra operadora: a saída. */
  endereco: string;
  transporte: TransporteSip;
  cifraMidia: CifraMidia;
  sipUsuario: string;
  sipSenha: string;
  /** Outra operadora: como ela se identifica ao chamar a Nina. */
  entrada: "acl" | "digest";
  acl: string;
  digestUsuario: string;
  digestSenha: string;
}

export function rascunhoVazio(nomeEmpresa = ""): RascunhoLinha {
  return {
    caminho: CAMINHO_PADRAO,
    numero: "",
    nomeEmpresa,
    accountSid: "",
    authToken: "",
    ramalUsuario: "",
    ramalSenha: "",
    endereco: "",
    transporte: "tls",
    cifraMidia: "required",
    sipUsuario: "",
    sipSenha: "",
    entrada: "acl",
    acl: "",
    digestUsuario: "",
    digestSenha: "",
  };
}

/**
 * O número da linha em dígitos com o 55 (E.164 sem "+"), ou null fora do formato: a mesma regra do
 * servidor (telefone/numero.ts, numeroDaLinha).
 */
export function digitosDaLinha(texto: string): string | null {
  return numeroDaLinha(texto)?.digitos ?? null;
}

/** "+55 48 98844-6890" (ou "+55 11 3000-0000"), como o servidor formata. */
export function numeroFormatado(digitos: string): string {
  return digitos ? formatarNumero(digitos) : "";
}

/** O fixo do Brasil (não recebe mensagem depois da ligação). */
export function ehFixo(digitos: string): boolean {
  return ehFixoBR(digitos);
}

/** Os endereços da lista (um por linha, ou separados por vírgula ou espaço). */
export function listaDeEnderecos(texto: string): string[] {
  return texto
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/**
 * Para onde desviar o número no PBX da Zadarma (a receita da Zadarma para a ElevenLabs). Antes de
 * ativar, a tela monta pelo número digitado; ativa, vale o `desvioSip` que o servidor manda.
 */
export function desvioZadarma(digitos: string): string {
  return `+${digitos}@sip.rtc.elevenlabs.io:5060;transport=tcp`;
}

/** A abertura de entrada (seção 10.2), a prévia do campo "Nome da empresa". */
export function aberturaEntrada(empresa: string): string {
  const e = empresa.trim() || "sua empresa";
  return `Oi! Aqui é a Nina, assistente virtual com inteligência artificial da ${e}. Esta conversa é transcrita para o atendimento. Como posso te ajudar?`;
}

/** A abertura de saída (seção 10.2). */
export function aberturaSaida(nome: string | null, empresa: string): string {
  const oi = nome ? `Oi, ${nome}!` : "Oi!";
  return `${oi} Aqui é a Nina, assistente virtual com inteligência artificial da ${empresa}. Estou retornando o seu contato com a gente. Esta conversa é transcrita para o atendimento e, se preferir não receber ligações, é só me dizer. Pode falar agora?`;
}

/** O Account SID da Twilio: AC e mais 32 letras e números. */
const SID_TWILIO = /^AC[0-9a-zA-Z]{32}$/;

function vazio(campo: Parameters<typeof msgLinha.camposInvalidos>[1], texto: string): FalhaLinha {
  return msgLinha.camposInvalidos(texto, campo);
}

/**
 * O formulário que vai ao servidor, ou a primeira falha (com o campo). A ordem é a da gaveta, de
 * cima para baixo, para o foco ir ao primeiro campo errado.
 */
export function montarFormulario(
  r: RascunhoLinha,
): { ok: true; formulario: FormularioLinha } | FalhaLinha {
  if (!r.caminho) return msgLinha.camposInvalidos("Escolha como o número chega.");
  const digitos = digitosDaLinha(r.numero);
  if (!digitos) return msgLinha.numeroInvalido();
  const nomeEmpresa = r.nomeEmpresa.trim();
  if (nomeEmpresa.length < FAIXA_NOME_EMPRESA.min)
    return vazio("nomeEmpresa", "Escreva o nome da empresa que a Nina fala ao ligar.");
  if (nomeEmpresa.length > FAIXA_NOME_EMPRESA.max)
    return vazio("nomeEmpresa", `O nome da empresa pode ter até ${FAIXA_NOME_EMPRESA.max} letras.`);
  const base = { numero: `+${digitos}`, nomeEmpresa };

  if (r.caminho === "twilio") {
    const sid = r.accountSid.trim();
    if (!sid) return vazio("accountSid", "Cole o Account SID da Twilio.");
    if (!SID_TWILIO.test(sid)) return msgLinha.twilioInvalido();
    const token = r.authToken.trim();
    if (!token) return vazio("authToken", "Cole o Auth Token da Twilio.");
    return {
      ok: true,
      formulario: { ...base, provedor: "twilio", twilio: { accountSid: sid, authToken: token } },
    };
  }

  if (r.caminho === "zadarma") {
    const usuario = r.ramalUsuario.trim();
    if (!usuario) return vazio("usuario", "Escreva o usuário do ramal do PBX da Zadarma.");
    if (!r.ramalSenha) return vazio("senha", "Escreva a senha do ramal do PBX da Zadarma.");
    return {
      ok: true,
      formulario: {
        ...base,
        provedor: "sip",
        preset: "zadarma",
        zadarma: { usuario, senha: r.ramalSenha },
      },
    };
  }

  const endereco = r.endereco.trim();
  if (!endereco) return vazio("endereco", "Escreva o endereço SIP da operadora.");
  const usuario = r.sipUsuario.trim();
  if (!!usuario !== !!r.sipSenha)
    return vazio(
      usuario ? "senha" : "usuario",
      "Preencha o usuário e a senha da saída, ou deixe os dois em branco.",
    );
  let entrada: { acl: string[] } | { digest: { usuario: string; senha: string } };
  if (r.entrada === "acl") {
    const acl = listaDeEnderecos(r.acl);
    if (acl.length === 0) return msgLinha.sipSemIdentificacao();
    entrada = { acl };
  } else {
    const du = r.digestUsuario.trim();
    if (!du || !r.digestSenha) return msgLinha.sipSemIdentificacao();
    entrada = { digest: { usuario: du, senha: r.digestSenha } };
  }
  return {
    ok: true,
    formulario: {
      ...base,
      provedor: "sip",
      preset: "generico",
      sip: {
        endereco,
        transporte: r.transporte,
        cifraMidia: r.cifraMidia,
        ...(usuario ? { usuario, senha: r.sipSenha } : {}),
        entrada,
      },
    },
  };
}

/**
 * A conferência do formulário pronto (a mesma regra, para quem recebe o FormularioLinha sem passar
 * pela gaveta: a demo). Devolve a primeira falha ou null.
 */
export function conferirFormulario(f: FormularioLinha): FalhaLinha | null {
  if (!digitosDaLinha(f.numero)) return msgLinha.numeroInvalido();
  const n = f.nomeEmpresa.trim().length;
  if (n < FAIXA_NOME_EMPRESA.min || n > FAIXA_NOME_EMPRESA.max)
    return vazio("nomeEmpresa", "Escreva o nome da empresa que a Nina fala ao ligar.");
  if (f.provedor === "twilio") {
    if (!SID_TWILIO.test(f.twilio.accountSid.trim())) return msgLinha.twilioInvalido();
    if (!f.twilio.authToken.trim()) return vazio("authToken", "Cole o Auth Token da Twilio.");
    return null;
  }
  if (f.preset === "zadarma") {
    if (!f.zadarma.usuario.trim() || !f.zadarma.senha)
      return vazio("usuario", "Escreva o usuário e a senha do ramal do PBX da Zadarma.");
    return null;
  }
  if (!f.sip.endereco.trim()) return vazio("endereco", "Escreva o endereço SIP da operadora.");
  const e = f.sip.entrada;
  const identificada =
    "acl" in e ? e.acl.some((x) => x.trim()) : !!e.digest.usuario.trim() && !!e.digest.senha;
  return identificada ? null : msgLinha.sipSemIdentificacao();
}

/* ---------- as credenciais do rascunho (P3-12 da revisão do Sol no PR 3) ---------- */

/** Os campos do rascunho que guardam segredo (token e senhas). */
const CAMPOS_SEGREDO = ["authToken", "ramalSenha", "sipSenha", "digestSenha"] as const;

/**
 * O rascunho sem os segredos: a gaveta que fecha (Cancelar, o X, o Esc, a linha que sumiu) não
 * guarda token nem senha para a próxima abertura. O resto fica, para não digitar tudo de novo.
 */
export function semSegredos(r: RascunhoLinha): RascunhoLinha {
  const limpo = { ...r };
  for (const k of CAMPOS_SEGREDO) limpo[k] = "";
  return limpo;
}

/** O texto de cada falha da ativação quando a frase que veio não pode aparecer. */
const TEXTO_FIXO_FALHA: Partial<Record<FalhaLinha["erro"], string>> = {
  twilio_invalido: msgLinha.twilioInvalido().mensagem,
  twilio_recusou: msgLinha.twilioRecusou().mensagem,
  numero_invalido: msgLinha.numeroInvalido().mensagem,
  numero_ja_na_conta: msgLinha.numeroJaNaConta().mensagem,
  numero_duplicado_na_conta: msgLinha.numeroDuplicadoNaConta().mensagem,
  sip_sem_identificacao: msgLinha.sipSemIdentificacao().mensagem,
  chave_sem_acesso_numeros: msgLinha.chaveSemAcessoNumeros().mensagem,
  provedor_fora: msgLinha.provedorFora().mensagem,
  erro_ao_gravar: msgLinha.erroAoGravar().mensagem,
};

/** O texto de cada campo que o servidor recusa (campos_invalidos), sem nada do que foi digitado. */
const TEXTO_DO_CAMPO: Partial<Record<CampoFormulario, string>> = {
  numero: msgLinha.numeroInvalido().mensagem,
  nomeEmpresa: "Confira o nome da empresa que a Nina fala ao ligar.",
  accountSid: msgLinha.twilioInvalido().mensagem,
  authToken: "Confira o Auth Token da Twilio.",
  usuario: "Confira o usuário e a senha.",
  senha: "Confira o usuário e a senha.",
  endereco: "Confira o endereço SIP da operadora.",
  transporte: "Confira o transporte e a criptografia do tronco.",
  cifraMidia: "Confira o transporte e a criptografia do tronco.",
  entrada: "Confira como a operadora se identifica ao chamar a Nina.",
  dominioFrom: "Confira o domínio do From.",
};

/**
 * As frases fixas da linha (as de msgLinha sem parâmetro): escritas no código, nunca trazem o que
 * foi digitado, e a gaveta as mostra como vieram. A de campos_invalidos, que leva um texto, fica de
 * fora (sem o texto, ela não tem frase).
 */
const FRASES_DA_LINHA: ReadonlySet<string> = new Set(
  Object.values(msgLinha).flatMap((f) => {
    try {
      const r = (f as () => FalhaLinha | undefined)();
      return typeof r?.mensagem === "string" ? [r.mensagem] : [];
    } catch {
      return [];
    }
  }),
);

/** A frase do número já na conta com o rótulo achado (S3); o rótulo é o grupo 1. */
const JA_NA_CONTA =
  /^Este número já está na sua conta da ElevenLabs, com o nome "([^"]*)"\. Tire ele de lá \(Phone Numbers\) e tente de novo\.$/;

/** A frase genérica da ativação recusada, sem nada do que foi digitado. */
export const TEXTO_FALHA_ATIVAR =
  "Não deu para ativar a linha com esses dados. Confira e tente de novo.";

/**
 * A frase da falha que a gaveta mostra (P3-17): só passa a frase escrita no código (msgLinha) e,
 * no número já na conta, o rótulo que não repete nada do rascunho. O resto (o eco de um
 * fornecedor, uma frase nova do servidor) vira o texto fixo do código da falha, o do campo, ou o
 * genérico. Não depende do tamanho da senha: nada que veio de fora aparece.
 */
export function textoSeguroDaFalha(f: FalhaLinha, r: RascunhoLinha): string {
  if (FRASES_DA_LINHA.has(f.mensagem)) return f.mensagem;
  const rotulo = f.erro === "numero_ja_na_conta" ? JA_NA_CONTA.exec(f.mensagem)?.[1] : undefined;
  if (rotulo !== undefined) {
    const digitados = [r.accountSid, ...CAMPOS_SEGREDO.map((k) => r[k])]
      .map((v) => v.trim())
      .filter(Boolean);
    if (!digitados.some((v) => rotulo.includes(v))) return f.mensagem;
  }
  return (
    TEXTO_FIXO_FALHA[f.erro] ??
    (f.campo ? TEXTO_DO_CAMPO[f.campo] : undefined) ??
    TEXTO_FALHA_ATIVAR
  );
}
