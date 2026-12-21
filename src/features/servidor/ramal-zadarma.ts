import { createHash, createHmac } from "node:crypto";
import { abrirPrazo, ler, lerTexto, pedir, type OpcoesValidacao } from "./http";

export type ContaZadarma = { chave: string; segredo: string };
type Resultado = "ok" | "conta" | "ramal" | "dominio" | "indisponivel";
type Consultar = (
  caminho: string,
  parametros?: { sip: string } | { pbx_number: string },
) => Promise<unknown>;

class ContaRecusada extends Error {}

// https://zadarma.com/en/support/api/ (Authorization). Cada GET tem no máximo
// um parâmetro. A base64 é do texto hexadecimal do HMAC, não dos bytes.
async function consultarComPrazo<T>(
  conta: ContaZadarma,
  opcoes: OpcoesValidacao | undefined,
  executar: (get: Consultar) => Promise<T>,
  falha: T,
  recusada: T = falha,
): Promise<T> {
  const prazo = abrirPrazo(opcoes?.prazoMs ?? 4000);
  try {
    const { chave, segredo } = conta;
    if (!chave.trim() || !segredo.trim() || /[\s:]/.test(chave)) return recusada;
    return await executar(async (caminho, parametros) => {
      const query = new URLSearchParams(parametros).toString();
      const md5 = createHash("md5").update(query).digest("hex");
      const assinatura = createHmac("sha1", segredo)
        .update(caminho + query + md5)
        .digest("hex");
      const url = "https://api.zadarma.com" + caminho + (query ? "?" + query : "");
      const { status, corpo } = await pedir(opcoes, prazo, url, {
        method: "GET",
        cache: "no-store",
        headers: { Authorization: chave + ":" + btoa(assinatura) },
      });
      if (prazo.sinal.aborted) throw new Error();
      if (status === 401 || status === 403) throw new ContaRecusada();
      if (status !== 200 || ler(corpo, "status") !== "success") throw new Error();
      return corpo;
    });
  } catch (erro) {
    return erro instanceof ContaRecusada ? recusada : falha;
  } finally {
    prazo.encerrar();
  }
}

function separar(login: string) {
  const partes = /^(\d+)-(\d{3})$/.exec(login);
  return partes && { pbx: partes[1]!, numero: partes[2]! };
}

function igual(valor: unknown, esperado: string) {
  return valor === esperado || (typeof valor === "number" && String(valor) === esperado);
}

async function semDesvio(get: Consultar, pbx: string, numero: string) {
  const dados = await get("/v1/pbx/redirection/", { pbx_number: numero });
  const estado = ler(dados, "current_status");
  if (
    !igual(ler(dados, "pbx_id"), pbx) ||
    !igual(ler(dados, "pbx_name"), numero) ||
    (estado !== "off" && estado !== "on")
  )
    throw new Error();
  return estado === "off";
}

export async function conferirRamal(
  conta: ContaZadarma,
  loginDaNina: string,
  ramal: string,
  dominio: string,
  opcoes?: OpcoesValidacao,
): Promise<Resultado> {
  const nina = separar(loginDaNina);
  if (!nina) return "ramal";
  const destino = separar(/^\d{3}$/.test(ramal) ? nina.pbx + "-" + ramal : ramal);
  if (!destino || destino.pbx !== nina.pbx || destino.numero === nina.numero) return "ramal";
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(dominio)) return "dominio";

  return consultarComPrazo<Resultado>(
    conta,
    opcoes,
    async (get) => {
      const dados = await get("/v1/pbx/internal/");
      const id = ler(dados, "pbx_id");
      const numeros = ler(dados, "numbers");
      if (!Array.isArray(numeros) || (typeof id !== "number" && typeof id !== "string"))
        return "indisponivel";
      if (!igual(id, nina.pbx)) return "conta";
      if (![nina, destino].every(({ numero }) => numeros.some((n) => igual(n, numero))))
        return "ramal";
      if (!(await semDesvio(get, destino.pbx, destino.numero))) return "ramal";
      const web = await get("/v1/webrtc/");
      const dominios = ler(web, "domains");
      if (ler(web, "is_exists") !== true || !Array.isArray(dominios)) return "dominio";
      return dominios.some(
        (d) => typeof d === "string" && d.toLowerCase() === dominio.toLowerCase(),
      )
        ? "ok"
        : "dominio";
    },
    "indisponivel",
    "conta",
  );
}

// O Telefone Web usa o canal push até o aceite. O registro SIP convencional não
// mede a presença do navegador. A sessão da Nina é verificada sob trava na entrega.
export async function ramalSemDesvio(conta: ContaZadarma, login: string, opcoes?: OpcoesValidacao) {
  const ext = separar(login);
  if (!ext) return false;
  return consultarComPrazo(conta, opcoes, (get) => semDesvio(get, ext.pbx, ext.numero), false);
}

export async function abrirTelefoneWeb(
  conta: ContaZadarma,
  login: string,
  opcoes?: OpcoesValidacao,
): Promise<string | null> {
  if (!separar(login)) return null;
  return consultarComPrazo(
    conta,
    opcoes,
    async (get) => {
      const dados = await get("/v1/webrtc/get_key/", { sip: login });
      const chave = lerTexto(dados, "key");
      if (
        !chave ||
        /\s/.test(chave) ||
        chave.includes(conta.segredo) ||
        chave.includes(conta.chave)
      )
        return null;
      return chave;
    },
    null,
  );
}
