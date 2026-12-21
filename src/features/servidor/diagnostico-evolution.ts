// O diagnóstico de um servidor Evolution (spec, seção 5). Diferente
// da validação (conexao.ts), não conecta nem cria nada: descobre o que impede a conexão e onde o
// servidor parece estar hospedado, para a etapa do WhatsApp e a Nina de ajuda mostrarem o caminho.
//
// Segurança (as regras de http.ts valem aqui, e mais estas):
// - só https, e só a um nome: o mesmo alcance do Conectar (conexao.ts, baseEvolution), que já chama
//   por https o endereço digitado. Nada vai por http, e um IP nunca é chamado: o site roda num Worker
//   da Cloudflare, que só faz pedido a nome (developers.cloudflare.com/workers/platform/known-issues,
//   "Fetch to IP addresses"), e não há como fixar o IP conferido mantendo o certificado do nome. Do
//   IP, o diagnóstico sabe o que o endereço diz (a Nina só conecta num domínio) e o nome que o provedor deu a ele;
// - destino público: o endereço passa pelas mesmas recusas da validação (usuário e senha na URL,
//   rede interna) ANTES de qualquer pedido, digitado com ou sem protocolo; um nome só é chamado
//   depois de o DNS (sobre https) dizer, nas duas consultas (A e AAAA), que ele aponta só para
//   endereços públicos. Essa consulta é uma checagem prévia, não uma fixação: o fetch resolve o
//   nome de novo, e um DNS que mude no meio leva o pedido a outro endereço, que só passa do TLS se
//   tiver um certificado válido para o nome (o mesmo que vale para o Conectar);
// - a chave só vai por https, para o endereço que o Conectar aceitaria (digitado com https://), e
//   só depois de a raiz desse mesmo endereço responder como Evolution;
// - redirecionamento nunca é seguido (levaria a chave para outro endereço);
// - cada pedido tem prazo próprio (PRAZO_PEDIDO_MS) dentro do prazo do diagnóstico inteiro, e o
//   corpo é lido com teto de bytes (MAX_CORPO): um servidor lento ou enorme não segura a tela;
// - a resposta não traz a chave nem os tokens das instâncias (o fetchInstances devolve o token de
//   cada uma): só nomes e situação.
//
// O que a Evolution 2.3.8 responde (src/api/routes/index.router.ts e guards/, conferido em
// 04/12/2026): as rotas de instância passam primeiro pelo instanceExistsGuard (404 "does not exist"
// para qualquer chave, quando a instância não existe) e só depois pelo authGuard (passa a chave
// global; passa o token da instância pedida; no fetchInstances, passa o token de qualquer
// instância). O fetchInstances com a chave global lista todas as instâncias, e com um token lista
// só as daquele token. Por isso: 404 no connectionState não diz nada da chave, e a lista vazia só
// sai com a chave global.
//
// Este arquivo não entra nos pacotes da edge (src/edge/pacotes.json): só o site o usa.
import { INSTANCIA_PADRAO, nomeInstancia } from "./conexao";
import {
  abrirPrazo,
  FalhaDeRede,
  lerBytesComTeto,
  lerTexto,
  TempoEsgotado,
  type Fetch,
  type OpcoesValidacao,
} from "./http";

/** Onde o servidor parece estar, quando dá para supor. "vps" = servidor próprio de outro provedor. */
export type ProvedorEvolution = "cloudfy" | "hostinger" | "easypanel" | "coolify" | "vps";

export type SituacaoEndereco =
  /** nada informado */
  | "vazio"
  /** não é um endereço */
  | "invalido"
  /** faltou o https:// no começo (o resto é um endereço) */
  | "sem_protocolo"
  /** começa com http:// */
  | "sem_https"
  /** localhost, rede interna (192.168…, 10…), .local, ou um nome que aponta para rede interna */
  | "rede_interna"
  /** usuário e senha dentro do endereço */
  | "com_senha"
  | "ok";

export type SituacaoServidor =
  | "nao_testado"
  /** o nome não aponta para nenhum servidor (o DNS ainda não foi configurado) */
  | "sem_dns"
  /** respondeu como Evolution, em https */
  | "evolution"
  /** respondeu, mas não parece Evolution */
  | "outro"
  /** a Evolution pede a ativação da licença */
  | "licenca"
  | "nao_alcancou"
  | "demorou";

export type SituacaoChave =
  | "nao_testada"
  | "vazia"
  /** abre a instância pedida (é a global ou o token dela) */
  | "abre_instancia"
  /** é a global, e o servidor ainda não tem nenhuma instância: a Nina cria no Conectar */
  | "global_sem_instancia"
  /** não abre a instância pedida, mas abre outras (veja `outras` e `instancia.situacao`) */
  | "abre_outras"
  /** o servidor recusou a chave */
  | "recusada"
  /** a Evolution respondeu algo que não dá para ler com certeza */
  | "nao_sei";

/** "existe" = a instância existe, mas a chave não deixou ver se está conectada. */
export type SituacaoInstancia = "conectada" | "desconectada" | "existe" | "nao_existe" | "nao_sei";

export type DiagnosticoEvolution = {
  endereco: SituacaoEndereco;
  /** o host (com a porta, se houver), sem caminho nem credencial; null se não deu para ler */
  host: string | null;
  /** o host é um IP (sem nome): o https precisa de um nome */
  ehIp: boolean;
  /** o nome que o provedor dá ao IP (ex.: srv123.hstgr.cloud), quando há */
  nomeDoIp: string | null;
  /** um palpite pelo nome ou pela resposta, nunca uma certeza */
  provedor: ProvedorEvolution | null;
  /** de onde veio o palpite do provedor */
  pista: "endereco" | "nome_do_ip" | "resposta" | null;
  servidor: SituacaoServidor;
  /** a versão da Evolution, quando a raiz respondeu */
  versao: string | null;
  /** a Evolution respondeu em https */
  temHttps: boolean;
  chave: SituacaoChave;
  instancia: { nome: string; situacao: SituacaoInstancia };
  /**
   * o nome usado é o padrão (o campo vazio ou "nina"). Vem à parte porque o nome pode sair do
   * resultado (quando repete a chave), e o fato tem de continuar certo
   */
  instanciaPadrao: boolean;
  /** os nomes das instâncias que a chave abre, quando não abre a pedida (até MAX_OUTRAS) */
  outras: string[];
};

/** Quantos nomes de instância voltam, no máximo. */
export const MAX_OUTRAS = 10;
/** O prazo do diagnóstico inteiro, do primeiro pedido ao último. */
export const PRAZO_DIAGNOSTICO_MS = 8_000;
/** O prazo de cada pedido (uma porta que só fala http segura o aperto de mão do TLS até o fim). */
export const PRAZO_PEDIDO_MS = 3_000;
/** O teto do corpo de cada resposta. */
export const MAX_CORPO = 64 * 1024;
/** O teto da lista de instâncias (cada uma vem com perfil, número e contagens). */
export const MAX_CORPO_LISTA = 256 * 1024;

const DNS_JSON = "https://cloudflare-dns.com/dns-query";

type Entrada = { serverUrl?: string; apiKey?: string; instanceName?: string };

function vazio(nome: string): DiagnosticoEvolution {
  return {
    endereco: "vazio",
    host: null,
    ehIp: false,
    nomeDoIp: null,
    provedor: null,
    pista: null,
    servidor: "nao_testado",
    versao: null,
    temHttps: false,
    chave: "nao_testada",
    instancia: { nome, situacao: "nao_sei" },
    instanciaPadrao: nome === INSTANCIA_PADRAO,
    outras: [],
  };
}

/** O texto contém a chave, sem diferenciar maiúscula (o endereço vem em minúsculas). */
function contemAChave(texto: string, chave: string): boolean {
  return texto.toLowerCase().includes(chave.toLowerCase());
}

/**
 * A chave colada no próprio endereço (no nome, no caminho ou na consulta, inclusive codificada):
 * pedir o DNS ou a raiz levaria a chave antes de a Evolution ser confirmada. Codificação quebrada
 * conta como se levasse: sem ler o endereço decodificado, não dá para dizer que a chave não está nele.
 */
function enderecoLevaAChave(digitado: string, url: URL, chave: string): boolean {
  const semProtocolo = digitado.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  let lido: string;
  try {
    lido = decodeURIComponent(`${url.host}${url.pathname}${url.search}`);
  } catch {
    return true;
  }
  return contemAChave(semProtocolo, chave) || contemAChave(lido, chave);
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** IPv4 que não é endereço público da internet. */
function ipv4Interno(ip: string): boolean {
  const m = IPV4.exec(ip);
  if (!m) return false;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** IPv6 que não é unicast global (2000::/3), ou que embute um IPv4 (::ffff:, 64:ff9b::). */
function ipv6Interno(ip: string): boolean {
  const h = ip.toLowerCase();
  if (h.includes(".")) return true;
  const primeiro = h.startsWith(":") ? 0 : parseInt(h.split(":")[0] || "0", 16);
  if (!Number.isFinite(primeiro)) return true;
  return (primeiro & 0xe000) !== 0x2000;
}

/** Um IP (como o DNS devolve) que não é público. */
export function ipInterno(ip: string): boolean {
  const h = ip.replace(/^\[|\]$/g, "");
  if (h.includes(":")) return ipv6Interno(h);
  return IPV4.test(h) ? ipv4Interno(h) : true;
}

/** O host da URL (como o URL do navegador normaliza) que a Nina, na nuvem, nunca alcança. */
function hostInterno(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (h.startsWith("[")) return ipInterno(h);
  if (IPV4.test(h)) return ipv4Interno(h);
  if (!h.includes(".")) return true;
  return /(^|\.)(localhost|local|internal|lan|home|corp|intranet|home\.arpa)$/.test(h);
}

/** O provedor pelo nome do servidor (o que o próprio painel do provedor dá). */
export function provedorPeloNome(host: string): ProvedorEvolution | null {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  if (/(^|\.)hstgr\.(cloud|io)$/.test(h)) return "hostinger";
  if (/(^|\.)easypanel\.host$/.test(h)) return "easypanel";
  if (/(^|\.)(sslip|nip)\.io$/.test(h)) return "coolify";
  if (/cloudfy/.test(h)) return "cloudfy";
  return null;
}

const COM_PROTOCOLO = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * O endereço como a pessoa digitou, já lido. Toda recusa (credencial, rede interna) vale para o
 * endereço com ou sem protocolo: nada aqui pede nada.
 */
export function lerEndereco(bruto: string): { situacao: SituacaoEndereco; url: URL | null } {
  const texto = bruto.trim();
  if (!texto) return { situacao: "vazio", url: null };
  const temProtocolo = COM_PROTOCOLO.test(texto);
  let url: URL;
  try {
    url = new URL(temProtocolo ? texto : `https://${texto}`);
  } catch {
    return { situacao: "invalido", url: null };
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    return { situacao: "invalido", url: null };
  }
  if (url.username || url.password) return { situacao: "com_senha", url };
  if (hostInterno(url.hostname)) return { situacao: "rede_interna", url };
  if (!temProtocolo) return { situacao: "sem_protocolo", url };
  return { situacao: url.protocol === "http:" ? "sem_https" : "ok", url };
}

/** Só a origem, em https (a porta padrão do http já vem vazia no URL; outra porta fica). */
function origemHttps(url: URL): string {
  const u = new URL(url.origin);
  u.protocol = "https:";
  return u.origin;
}

/** A base em https como a validação usa: origem e caminho, sem barra no fim. */
function baseHttps(url: URL): string {
  return origemHttps(url) + url.pathname.replace(/\/+$/, "");
}

// ---------- pedidos ----------

type Resposta = { status: number; corpo: unknown; ilegivel: boolean };

const fetchPadrao: Fetch = (input, init) => fetch(input, init);

/** Um prazo filho: acaba no próprio tempo ou quando o pai acaba. */
function prazoFilho(pai: AbortSignal, ms: number): { sinal: AbortSignal; encerrar: () => void } {
  const c = new AbortController();
  const relogio = setTimeout(() => c.abort(), ms);
  const seguir = () => c.abort();
  if (pai.aborted) c.abort();
  else pai.addEventListener("abort", seguir, { once: true });
  return {
    sinal: c.signal,
    encerrar: () => {
      clearTimeout(relogio);
      pai.removeEventListener("abort", seguir);
    },
  };
}

function lerJson(texto: string): unknown {
  if (!texto) return null;
  try {
    return JSON.parse(texto) as unknown;
  } catch {
    return texto;
  }
}

type Pedido = {
  fazer: Fetch;
  /** o prazo do diagnóstico inteiro */
  sinal: AbortSignal;
  prazoPedidoMs: number;
};

/**
 * Um pedido sem seguir redirecionamento, com prazo próprio e teto de bytes no corpo. O corpo é lido
 * como veio (trocar a chave antes de ler o JSON mudaria os valores: a chave "open" apagaria o estado
 * "open"); quem lê tira a chave do que devolve (testarChave).
 */
async function pedirLimitado(p: Pedido, url: string, init: RequestInit, maxBytes: number = MAX_CORPO): Promise<Resposta> {
  const prazo = prazoFilho(p.sinal, p.prazoPedidoMs);
  try {
    if (prazo.sinal.aborted) throw new TempoEsgotado();
    let r: Response;
    try {
      r = await p.fazer(url, { ...init, redirect: "manual", signal: prazo.sinal });
    } catch {
      if (prazo.sinal.aborted) throw new TempoEsgotado();
      throw new FalhaDeRede();
    }
    let bytes: Uint8Array | null;
    try {
      bytes = await lerBytesComTeto(r, maxBytes);
    } catch {
      if (prazo.sinal.aborted) throw new TempoEsgotado();
      return { status: r.status, corpo: null, ilegivel: true };
    }
    if (bytes === null) return { status: r.status, corpo: null, ilegivel: true };
    return { status: r.status, corpo: lerJson(new TextDecoder().decode(bytes)), ilegivel: false };
  } finally {
    prazo.encerrar();
  }
}

/** Os IPs de um nome (A e AAAA), por DNS sobre https. null = o DNS não respondeu. */
async function resolver(p: Pedido, nome: string): Promise<string[] | null> {
  const perguntar = async (tipo: "A" | "AAAA"): Promise<string[] | null> => {
    try {
      const r = await pedirLimitado(p, `${DNS_JSON}?name=${encodeURIComponent(nome)}&type=${tipo}`, {
        method: "GET",
        headers: { accept: "application/dns-json" },
      });
      if (r.status !== 200 || r.corpo === null || typeof r.corpo !== "object") return null;
      // o código do DNS vem dentro do 200: 0 respondeu, 3 o nome não existe; qualquer outro (falha
      // do servidor de nomes, recusa) não prova nada
      const codigo = (r.corpo as { Status?: unknown }).Status;
      if (codigo === 3) return [];
      if (codigo !== 0) return null;
      const respostas = (r.corpo as { Answer?: unknown }).Answer;
      if (!Array.isArray(respostas)) return [];
      const ips: string[] = [];
      for (const item of respostas) {
        const t = (item as { type?: unknown })?.type;
        const dado = lerTexto(item, "data");
        if ((t === 1 || t === 28) && dado) ips.push(dado);
      }
      return ips;
    } catch {
      return null;
    }
  };
  const [a, aaaa] = await Promise.all([perguntar("A"), perguntar("AAAA")]);
  // sem as duas respostas, não há prova de que o nome só aponta para a internet pública (um AAAA
  // interno escondido atrás de uma consulta que falhou): o nome não é chamado
  if (a === null || aaaa === null) return null;
  return [...a, ...aaaa];
}

/** O nome que o provedor deu ao IP (registro PTR), por DNS sobre https. */
async function nomeDoIp(p: Pedido, ip: string): Promise<string | null> {
  const partes = IPV4.exec(ip);
  if (!partes) return null;
  const reverso = `${partes[4]}.${partes[3]}.${partes[2]}.${partes[1]}.in-addr.arpa`;
  try {
    const r = await pedirLimitado(p, `${DNS_JSON}?name=${reverso}&type=PTR`, {
      method: "GET",
      headers: { accept: "application/dns-json" },
    });
    if (r.status !== 200 || r.corpo === null || typeof r.corpo !== "object") return null;
    const respostas = (r.corpo as { Answer?: unknown }).Answer;
    if (!Array.isArray(respostas)) return null;
    for (const item of respostas) {
      const dado = lerTexto(item, "data");
      if (dado && dado.length <= 253 && /^[a-z0-9.-]+\.?$/i.test(dado)) return dado.replace(/\.$/, "").toLowerCase();
    }
    return null;
  } catch {
    return null;
  }
}

type Raiz = { servidor: SituacaoServidor; versao: string | null; cliente: string | null };

/**
 * A raiz da Evolution pelo formato da resposta (GET / do index.router.ts, igual da 1.5 à 2.4): HTTP
 * 200 e um corpo com `status: 200`, a frase inteira "Welcome to the Evolution API, it is working!" e
 * a versão em texto, que volta (null: não é a Evolution). Versão e nome de cliente sozinhos qualquer
 * painel tem, e a chave não vai para ele; qualquer outra resposta é "outro".
 */
const FRASE_DA_RAIZ = "Welcome to the Evolution API, it is working!";

/**
 * A licença pendente: o portão da licença (src/licensing/runtime.ts, da 2.4.0-rc1 em diante,
 * conferido na rc1, na rc2 e na `develop` em 07/12/2026) responde 503 com `error: "service not
 * activated"` e `code: "LICENSE_REQUIRED"` a toda rota, menos a raiz e as da licença. Ele vem antes
 * do guarda da chave: com a licença pendente, a chave não é julgada. Só esse formato conta.
 */
function licencaPendente(r: Resposta): boolean {
  const c = r.corpo;
  if (r.status !== 503 || c === null || typeof c !== "object") return false;
  const o = c as { error?: unknown; code?: unknown };
  return o.error === "service not activated" && o.code === "LICENSE_REQUIRED";
}

function versaoDaRaiz(r: Resposta): string | null {
  if (r.status !== 200 || r.corpo === null || typeof r.corpo !== "object") return null;
  const o = r.corpo as { status?: unknown; message?: unknown; version?: unknown };
  return o.status === 200 && o.message === FRASE_DA_RAIZ && typeof o.version === "string" ? o.version : null;
}

/** A raiz da Evolution: pública, sem chave. */
async function lerRaiz(p: Pedido, endereco: string): Promise<Raiz> {
  let r: Resposta;
  try {
    r = await pedirLimitado(p, `${endereco}/`, { method: "GET" });
  } catch (falhou) {
    return { servidor: falhou instanceof TempoEsgotado ? "demorou" : "nao_alcancou", versao: null, cliente: null };
  }
  // a raiz passa pelo portão da licença; o formato dele aqui só vem de um proxy que reescreve o caminho
  if (licencaPendente(r)) return { servidor: "licenca", versao: null, cliente: null };
  const versao = versaoDaRaiz(r);
  if (versao !== null) {
    return { servidor: "evolution", versao: versao.length <= 20 ? versao : null, cliente: lerTexto(r.corpo, "clientName") ?? null };
  }
  return { servidor: "outro", versao: null, cliente: null };
}

/**
 * O erro exato que a Evolution dá (o filtro de erros do main.ts da 2.3.x devolve `{ status, error,
 * response: { message } }`). Nestas rotas, só dois: a recusa do guarda de autenticação
 * (auth.guard.ts: 401 "Unauthorized", com a mensagem "Unauthorized") e a do guarda de existência
 * (instance.guard.ts: 404 "Not Found", com `The "<nome>" instance does not exist`). Um proxy na
 * frente (nginx, Cloudflare, firewall) responde com outro corpo, outra mensagem ou 403: dele, nada se
 * conclui.
 */
const RECUSA_DA_CHAVE = { status: 401, erro: "Unauthorized", mensagem: /^Unauthorized$/ } as const;
const INSTANCIA_INEXISTENTE = { status: 404, erro: "Not Found", mensagem: /^The ".*" instance does not exist$/ } as const;

function erroDaEvolution(r: Resposta, esperado: typeof RECUSA_DA_CHAVE | typeof INSTANCIA_INEXISTENTE): boolean {
  const c = r.corpo;
  if (r.status !== esperado.status || c === null || typeof c !== "object" || Array.isArray(c)) return false;
  const o = c as { status?: unknown; error?: unknown; response?: unknown };
  if (o.status !== esperado.status || o.error !== esperado.erro || o.response === null || typeof o.response !== "object") return false;
  const mensagem = (o.response as { message?: unknown }).message;
  const mensagens = typeof mensagem === "string" ? [mensagem] : Array.isArray(mensagem) ? mensagem : [];
  return mensagens.length > 0 && mensagens.every((m) => typeof m === "string" && esperado.mensagem.test(m));
}

function nomesDasInstancias(lista: unknown[]): string[] {
  const nomes: string[] = [];
  for (const item of lista) {
    const nome = lerTexto(item, "name") ?? lerTexto(item, "instance", "instanceName");
    if (nome && nome.length <= 100 && !nomes.includes(nome)) nomes.push(nome);
  }
  return nomes;
}

type ResultadoChave = Pick<DiagnosticoEvolution, "chave" | "instancia" | "outras"> & { licenca?: true };

/** Os estados que a Evolution dá à instância (connectionStatus.state): só esses dizem algo. */
const ESTADOS_DESCONECTADA = new Set(["close", "connecting", "refused"]);

/**
 * A chave contra a instância pedida e, se ela não abrir, contra a lista de instâncias. Só chega
 * aqui com a raiz em https já confirmada como Evolution.
 */
async function testarChave(p: Pedido, b: string, chave: string, nome: string): Promise<ResultadoChave> {
  const cabecalhos = { apikey: chave };
  const naoSei = (situacao: SituacaoInstancia = "nao_sei"): ResultadoChave => ({
    chave: "nao_sei",
    instancia: { nome, situacao },
    outras: [],
  });

  let estado: Resposta;
  try {
    estado = await pedirLimitado(
      p,
      `${b}/instance/connectionState/${encodeURIComponent(nome)}`,
      { method: "GET", headers: cabecalhos },
    );
  } catch {
    return naoSei();
  }
  if (licencaPendente(estado)) return { ...naoSei(), licenca: true };
  if (estado.status >= 200 && estado.status < 300) {
    const st = lerTexto(estado.corpo, "instance", "state") ?? lerTexto(estado.corpo, "state");
    if (st === "open") return { chave: "abre_instancia", instancia: { nome, situacao: "conectada" }, outras: [] };
    if (st !== undefined && ESTADOS_DESCONECTADA.has(st)) {
      return { chave: "abre_instancia", instancia: { nome, situacao: "desconectada" }, outras: [] };
    }
    return naoSei();
  }
  // daqui para baixo, só o erro que a própria Evolution deu: a recusa de um proxy não diz nada
  let instancia: SituacaoInstancia;
  // 401: a instância existe (o guarda de existência veio antes) e a chave não a abre
  if (erroDaEvolution(estado, RECUSA_DA_CHAVE)) instancia = "existe";
  // 404 "does not exist": a instância não existe; a chave ainda não foi julgada
  else if (erroDaEvolution(estado, INSTANCIA_INEXISTENTE)) instancia = "nao_existe";
  else return naoSei();

  let lista: Resposta;
  try {
    lista = await pedirLimitado(
      p,
      `${b}/instance/fetchInstances`,
      { method: "GET", headers: cabecalhos },
      MAX_CORPO_LISTA,
    );
  } catch {
    return naoSei(instancia);
  }
  if (erroDaEvolution(lista, RECUSA_DA_CHAVE)) return { chave: "recusada", instancia: { nome, situacao: instancia }, outras: [] };
  if (lista.status < 200 || lista.status >= 300 || !Array.isArray(lista.corpo)) return naoSei(instancia);
  // só a chave global recebe a lista vazia (com um token, sem instância, a Evolution dá 401)
  if (lista.corpo.length === 0) {
    return instancia === "nao_existe"
      ? { chave: "global_sem_instancia", instancia: { nome, situacao: instancia }, outras: [] }
      : naoSei(instancia);
  }
  // um nome que contém a chave não volta (só os nomes saem daqui; o corpo nunca)
  const outras = nomesDasInstancias(lista.corpo).filter((n) => n !== nome && !contemAChave(n, chave));
  if (outras.length === 0) return naoSei(instancia);
  return { chave: "abre_outras", instancia: { nome, situacao: instancia }, outras: outras.slice(0, MAX_OUTRAS) };
}

function aplicarPistaDaResposta(d: DiagnosticoEvolution, cliente: string | null) {
  if (cliente && /hostinger/i.test(cliente) && (!d.provedor || d.provedor === "vps")) {
    d.provedor = "hostinger";
    d.pista = "resposta";
  }
}

/**
 * O diagnóstico completo. Nunca lança: o que não deu para testar volta como "nao_testado",
 * "nao_testada" ou "nao_sei". Os pedidos dividem um prazo só (PRAZO_DIAGNOSTICO_MS, ou o de
 * `opcoes`), e cada um tem o seu (PRAZO_PEDIDO_MS, nunca maior que o do diagnóstico).
 */
/**
 * Nenhum texto do resultado repete a chave: a pessoa pode ter colado a chave no nome da instância ou
 * no endereço, e o resultado vai para a tela e para a ajuda. O texto que contém a chave (sem
 * diferenciar maiúscula, porque o endereço vem em minúsculas) sai: null, ou o nome da instância vazio.
 */
function semEcoDaChave(d: DiagnosticoEvolution, chave: string): DiagnosticoEvolution {
  if (!chave) return d;
  const tem = (t: string) => contemAChave(t, chave);
  const limpo = (t: string | null) => (t !== null && tem(t) ? null : t);
  return {
    ...d,
    host: limpo(d.host),
    nomeDoIp: limpo(d.nomeDoIp),
    versao: limpo(d.versao),
    instancia: { ...d.instancia, nome: tem(d.instancia.nome) ? "" : d.instancia.nome },
    outras: d.outras.filter((n) => !tem(n)),
  };
}

export async function diagnosticarEvolution(entrada: Entrada, opcoes?: OpcoesValidacao): Promise<DiagnosticoEvolution> {
  return semEcoDaChave(await diagnosticar(entrada, opcoes), (entrada.apiKey ?? "").trim());
}

async function diagnosticar(entrada: Entrada, opcoes?: OpcoesValidacao): Promise<DiagnosticoEvolution> {
  const nome = nomeInstancia(entrada.instanceName);
  const d = vazio(nome);
  const { situacao, url } = lerEndereco(entrada.serverUrl ?? "");
  d.endereco = situacao;
  const chave = (entrada.apiKey ?? "").trim();
  d.chave = chave ? "nao_testada" : "vazia";
  if (!url) return d;
  d.host = url.host;
  d.ehIp = IPV4.test(url.hostname) || url.hostname.startsWith("[");
  if (situacao === "com_senha" || situacao === "rede_interna") return d;
  // a chave colada no endereço iria ao DNS e ao servidor antes de a Evolution ser confirmada: nada é
  // pedido, e o diagnóstico fica sem testar. O host sai (com acento, ele vem em punycode, e a chave
  // não se reconhece nele depois)
  if (chave && enderecoLevaAChave(entrada.serverUrl ?? "", url, chave)) {
    d.host = null;
    return d;
  }

  const pelo = provedorPeloNome(url.hostname);
  if (pelo) {
    d.provedor = pelo;
    d.pista = "endereco";
  }

  const prazoMs = opcoes?.prazoMs ?? PRAZO_DIAGNOSTICO_MS;
  const prazo = abrirPrazo(prazoMs);
  const p: Pedido = {
    fazer: opcoes?.fetch ?? fetchPadrao,
    sinal: prazo.sinal,
    prazoPedidoMs: Math.min(PRAZO_PEDIDO_MS, prazoMs),
  };
  try {
    if (d.ehIp) {
      // o IP não é chamado (o Worker só faz pedido a nome): o nome que o provedor deu a ele diz onde
      // ele está, e o endereço já diz o resto (a Nina só conecta num domínio)
      d.nomeDoIp = await nomeDoIp(p, url.hostname);
      if (!d.provedor) {
        const doIp = d.nomeDoIp ? provedorPeloNome(d.nomeDoIp) : null;
        d.provedor = doIp ?? "vps";
        d.pista = doIp ? "nome_do_ip" : null;
      }
      return d;
    }

    // o nome só é chamado se o DNS disser que ele aponta só para a internet pública
    const ips = await resolver(p, url.hostname);
    if (ips === null) return d;
    if (ips.length === 0) {
      d.servidor = "sem_dns";
      return d;
    }
    if (ips.some(ipInterno)) {
      d.endereco = "rede_interna";
      return d;
    }

    // a raiz em https, sem chave. Digitado com http://, o mesmo nome em https (quem digitou http://
    // por engano); sem protocolo, o endereço com https:// na frente. Nos dois, a chave não vai: o
    // Conectar recusa esse endereço, e a chave só segue para o endereço que ele aceitaria
    const emHttps = await lerRaiz(p, situacao === "sem_https" ? origemHttps(url) : baseHttps(url));
    d.temHttps = emHttps.servidor === "evolution";
    d.servidor = emHttps.servidor;
    d.versao = emHttps.versao;
    aplicarPistaDaResposta(d, emHttps.cliente);
    if (situacao !== "ok" || !d.temHttps || !chave) return d;
    // a chave colada no nome da instância iria no caminho do pedido (e nos registros do servidor e
    // de quem está no meio): a chave fica sem testar
    if (contemAChave(nome, chave)) return d;

    const resultado = await testarChave(p, baseHttps(url), chave, nome);
    if (resultado.licenca) d.servidor = "licenca";
    d.chave = resultado.chave;
    d.instancia = resultado.instancia;
    d.outras = resultado.outras;
    return d;
  } catch (falhou) {
    if (falhou instanceof TempoEsgotado || falhou instanceof FalhaDeRede) {
      if (d.servidor === "nao_testado") d.servidor = falhou instanceof TempoEsgotado ? "demorou" : "nao_alcancou";
      return d;
    }
    throw falhou;
  } finally {
    prazo.encerrar();
  }
}
