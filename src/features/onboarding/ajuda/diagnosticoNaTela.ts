// O diagnóstico da Evolution em uma linha para a tela (spec, seção 5):
// o que trava a conexão, dito de um jeito que a pessoa resolve. Vem depois do erro do "Conectar",
// por baixo dele, e só quando o diagnóstico diz algo que o erro ainda não disse. A conversa com a
// Nina recebe o diagnóstico inteiro (em códigos); aqui é só a frase curta.
import type { DiagnosticoEvolution } from "@/features/servidor/diagnostico-evolution";

export type LinhaDiagnostico = { texto: string; /** a pessoa resolve trocando o endereço */ campo: "serverUrl" | "apiKey" | "instanceName" | null };

const NOME_PROVEDOR: Record<NonNullable<DiagnosticoEvolution["provedor"]>, string> = {
  cloudfy: "na Cloudfy",
  hostinger: "na Hostinger",
  easypanel: "no Easypanel",
  coolify: "no Coolify",
  vps: "numa VPS",
};

function onde(d: DiagnosticoEvolution): string {
  return d.provedor ? ` Parece que ele está ${NOME_PROVEDOR[d.provedor]}.` : "";
}

/**
 * A linha que explica o erro, ou null quando o diagnóstico não acrescenta nada. Só diz o que o
 * diagnóstico sabe: um IP nunca é chamado (ver diagnostico-evolution.ts), e um nome só por https.
 */
export function linhaDoDiagnostico(d: DiagnosticoEvolution): LinhaDiagnostico | null {
  switch (d.endereco) {
    case "vazio":
    case "invalido":
      return null;
    case "com_senha":
      return { texto: "O endereço tem usuário e senha dentro dele. Deixe só o endereço do servidor.", campo: "serverUrl" };
    case "rede_interna":
      return {
        texto: "Esse endereço só existe dentro da sua rede (ou da sua máquina). A Nina precisa de um endereço público, com https://.",
        campo: "serverUrl",
      };
    default:
      break;
  }
  // um IP nunca é chamado (o site roda num Worker, que só chama nome), com http:// ou https:// na frente
  if (d.ehIp) {
    return {
      texto: `A Nina só conecta num domínio com https://, para a chave não viajar aberta. Endereço com número (IP) não serve: o servidor precisa de um domínio.${onde(d)}`,
      campo: "serverUrl",
    };
  }
  if (d.endereco === "sem_https" && d.temHttps) {
    return { texto: "Seu servidor também responde em https://. Troque o começo do endereço para https://.", campo: "serverUrl" };
  }
  if (d.endereco === "sem_protocolo" && d.temHttps) {
    return { texto: "Seu servidor responde em https://. Coloque https:// no começo do endereço.", campo: "serverUrl" };
  }
  switch (d.servidor) {
    case "sem_dns":
      return { texto: "Esse endereço não existe na internet. Confira se ele foi digitado certo.", campo: "serverUrl" };
    case "outro":
      return { texto: "Nesse endereço responde outro programa, não a Evolution. Confira o endereço.", campo: "serverUrl" };
    case "nao_alcancou":
    case "demorou":
      return d.endereco === "sem_https"
        ? {
            texto: `Esse endereço não abre em https://. Ative o https (o cadeado) desse domínio no painel do servidor.${onde(d)}`,
            campo: "serverUrl",
          }
        : {
            texto: "O servidor não respondeu em https://. Confira se ele está ligado, se o endereço e a porta estão certos e se o https (o cadeado) está ativo.",
            campo: "serverUrl",
          };
    default:
      break;
  }
  switch (d.chave) {
    case "recusada":
      return {
        texto: "O servidor recusou a chave. Use a chave global da Evolution (AUTHENTICATION_API_KEY), não o token de uma instância.",
        campo: "apiKey",
      };
    case "abre_outras":
      // só quando a instância existe e a chave não a abre: a global abriria. Com a instância que não
      // existe, a chave pode ser a global (que lista todas): a tela não afirma nada
      if (d.instancia.situacao !== "existe") break;
      return {
        texto: "Essa chave é de outra instância. Use a chave global da Evolution, ou o nome da instância dessa chave.",
        campo: "apiKey",
      };
    default:
      break;
  }
  if (d.instancia.situacao === "desconectada") {
    return { texto: "A instância existe, mas o WhatsApp não está conectado nela.", campo: null };
  }
  return null;
}

/**
 * O aviso antes do "Conectar", só olhando o que a pessoa digitou: o endereço em http:// nunca
 * conecta. null quando não há nada a avisar.
 */
export function avisoDoEndereco(bruto: string): string | null {
  const t = bruto.trim();
  if (/^http:\/\//i.test(t)) return "Esse endereço começa com http://. A Nina só conecta em https://.";
  return null;
}
