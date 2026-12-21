// O estado gravado da linha (linhas_telefone.parametros, LinhaGravada, seção 5.1): a leitura segura
// do JSON que vem do banco e as operações puras que a ativação, a desativação e o "Tentar de novo"
// fazem sobre ele. Nada aqui toca no banco nem na rede.
import { ATIVACAO_ABANDONADA_MS } from "../ligacoes/tipos";
import {
  CANAIS_ATENDE,
  ERROS_ATENDE_QUE_CONTINUAM,
  CIFRAS_MIDIA,
  DESISTIR_IMPORTACAO_MS,
  PENDENCIAS_LINHA,
  MUTACAO_EM_CURSO_MS,
  RECURSOS_LINHA,
  RECURSOS_CRIANDO,
  RECURSOS_MUTACAO,
  TRANSPORTES_SIP,
  type CanaisAtende,
  type ConexaoLinhaGravada,
  type CriadoNaLinha,
  type CriandoNaLinha,
  type GemeoNaLinha,
  type IdentidadeConfirmada,
  type LinhaGravada,
  type SobraPossivel,
  type LinhaLida,
  type MutacaoEmCurso,
  type MutacoesEmCurso,
  type PassoAtivacao,
  type PendenciaLinha,
  type RecursoLinha,
} from "./tipos";

// ---------------------------------------------------------------------------
// A leitura do JSON
// ---------------------------------------------------------------------------

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function textoOuNulo(v: unknown): string | null | undefined {
  if (v === null) return null;
  return typeof v === "string" && v.length > 0 && v.length <= 200 ? v : undefined;
}

function iso(v: unknown): string | null {
  return typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null;
}

function lerConexao(v: unknown): ConexaoLinhaGravada | null | undefined {
  if (v === null) return null;
  const o = obj(v);
  if (!o) return undefined;
  if (o["provedor"] === "twilio") {
    return typeof o["contaFinal4"] === "string" && /^[0-9a-f]{4}$/i.test(o["contaFinal4"])
      ? { provedor: "twilio", contaFinal4: o["contaFinal4"] }
      : undefined;
  }
  if (o["provedor"] !== "sip") return undefined;
  const endereco = o["endereco"];
  const transporte = o["transporte"];
  const cifra = o["cifraMidia"];
  const entrada = obj(o["entrada"]);
  if (
    typeof endereco !== "string" ||
    !endereco ||
    !(TRANSPORTES_SIP as readonly unknown[]).includes(transporte) ||
    !(CIFRAS_MIDIA as readonly unknown[]).includes(cifra) ||
    !entrada
  ) {
    return undefined;
  }
  let lida: { acl: string[] } | { digest: true };
  if (entrada["digest"] === true) lida = { digest: true };
  else if (
    Array.isArray(entrada["acl"]) &&
    entrada["acl"].every((a) => typeof a === "string" && a.length > 0)
  ) {
    lida = { acl: [...(entrada["acl"] as string[])] };
  } else return undefined;
  return {
    provedor: "sip",
    endereco,
    transporte: transporte as "tcp" | "tls",
    cifraMidia: cifra as "disabled" | "allowed" | "required",
    entrada: lida,
  };
}

/**
 * O parametros de linhas_telefone, lido sem confiar no formato. null = fora do formato (quem chama
 * trata como erro ao ler e não grava nada por cima).
 */
export function lerLinhaGravada(v: unknown): LinhaGravada | null {
  const o = obj(v);
  if (!o || o["versao"] !== 1) return null;
  const atualizadaEm = iso(o["atualizadaEm"]);
  if (!atualizadaEm) return null;
  const ativadaEm = o["ativadaEm"] === null ? null : iso(o["ativadaEm"]);
  if (ativadaEm === null && o["ativadaEm"] !== null) return null;
  const el = obj(o["eleven"]);
  if (!el) return null;
  const ids = ["segredoId", "webhookId", "ferramentaEquipeId", "ferramentaNaoLigarId", "agenteId"];
  const eleven: Record<string, string | null> = {};
  for (const k of ids) {
    const t = textoOuNulo(el[k] ?? null);
    if (t === undefined) return null;
    eleven[k] = t;
  }
  let importando: LinhaGravada["importando"] = null;
  if (o["importando"] !== null && o["importando"] !== undefined) {
    const imp = obj(o["importando"]);
    const em = imp ? iso(imp["em"]) : null;
    if (!imp || typeof imp["numero"] !== "string" || !/^\d{8,15}$/.test(imp["numero"]) || !em) {
      return null;
    }
    importando = { numero: imp["numero"], em };
  }
  const reenvio = o["reenvio"] ?? null;
  if (reenvio !== null && reenvio !== "ligado" && reenvio !== "pendente") return null;
  const conexao = lerConexao(o["conexao"] ?? null);
  if (conexao === undefined) return null;
  if (!Array.isArray(o["criados"]) || !Array.isArray(o["pendencias"])) return null;
  const criados: CriadoNaLinha[] = [];
  for (const c of o["criados"]) {
    const co = obj(c);
    if (
      !co ||
      !(RECURSOS_LINHA as readonly unknown[]).includes(co["tipo"]) ||
      typeof co["id"] !== "string" ||
      !co["id"]
    ) {
      return null;
    }
    criados.push({ tipo: co["tipo"] as RecursoLinha, id: co["id"] });
  }
  const pendencias: PendenciaLinha[] = [];
  for (const p of o["pendencias"]) {
    if (!(PENDENCIAS_LINHA as readonly unknown[]).includes(p)) return null;
    if (!pendencias.includes(p as PendenciaLinha)) pendencias.push(p as PendenciaLinha);
  }
  let reconciliando: LinhaGravada["reconciliando"] = null;
  if (o["reconciliando"] !== null && o["reconciliando"] !== undefined) {
    const r = obj(o["reconciliando"]);
    const ate = r ? iso(r["ate"]) : null;
    if (!ate) return null;
    // sem dono (gravada antes do campo): ninguém a limpa, e ela vence sozinha
    const dono = typeof r?.["dono"] === "string" ? r["dono"] : "";
    reconciliando = { ate, dono };
  }
  const pr = obj(o["presencaRamal"]);
  const pedido = obj(pr?.["pedido"]);
  const presencaRamal: LinhaGravada["presencaRamal"] =
    pr &&
    o["transferencia"] === "navegador" &&
    typeof pr["aba"] === "string" &&
    /^[a-f0-9]{64}$/.test(pr["aba"]) &&
    typeof pr["ate"] === "number" &&
    typeof pr["reservadoAte"] === "number" &&
    (pr["estado"] === "livre" || pr["estado"] === "ocupado" || pr["estado"] === "conectando")
      ? {
          aba: pr["aba"],
          sequencia:
            typeof pr["sequencia"] === "number" &&
            Number.isSafeInteger(pr["sequencia"]) &&
            pr["sequencia"] > 0
              ? pr["sequencia"]
              : 0,
          ate: pr["ate"],
          estado: pr["estado"],
          reservadoAte: pr["reservadoAte"],
          ...(typeof pr["reserva"] === "string" ? { reserva: pr["reserva"] } : {}),
          ...(typeof pr["toque"] === "string" ? { toque: pr["toque"] } : {}),
          ...(pedido &&
          typeof pedido["ligacao"] === "string" &&
          typeof pedido["membro"] === "string" &&
          typeof pedido["desde"] === "string" &&
          Number.isFinite(Date.parse(pedido["desde"]))
            ? {
                pedido: {
                  ligacao: pedido["ligacao"],
                  membro: pedido["membro"],
                  desde: pedido["desde"],
                },
              }
            : {}),
        }
      : undefined;
  return {
    versao: 1,
    ...(presencaRamal ? { presencaRamal } : {}),
    ...(o["transferencia"] === "zadarma" ||
    o["transferencia"] === "twilio" ||
    o["transferencia"] === "navegador"
      ? { transferencia: o["transferencia"] }
      : {}),
    atualizadaEm,
    ativadaEm,
    eleven: eleven as LinhaGravada["eleven"],
    // ausente (a linha gravada antes do campo) = desligado
    atendePendente: o["atendePendente"] === true,
    reconciliando,
    importando,
    reenvio,
    conexao,
    criados,
    pendencias,
    canais: lerCanais(o["canais"]),
    ...lerMutacoes(o["mutacoesEmCurso"], atualizadaEm),
    ...lerCriando(o["criando"]),
    ...lerSobras(o["sobras"]),
    ...identidade("confirmado", o["confirmado"]),
    ...identidade("observado", o["observado"]),
    ...lerGemeos(o["gemeos"]),
  };
}

/**
 * 6ª revisão do Sol no PR #78: o registro dos gêmeos. Só informativo e conservador: o registro fora do
 * formato é deixado de fora (o gêmeo fica sem a prova de em dia, e o "Atualizar" o manda de novo),
 * sem recusar a linha inteira. Ausente ou vazio = nenhum.
 */
function lerGemeos(v: unknown): { gemeos?: Record<string, GemeoNaLinha> } {
  const mapa = obj(v);
  if (!mapa) return {};
  const lidos: Record<string, GemeoNaLinha> = {};
  for (const [agenteId, e] of Object.entries(mapa)) {
    const o = obj(e);
    const tentativaEm = o && o["tentativaEm"] !== null ? iso(o["tentativaEm"]) : null;
    const enviado = o?.["enviado"];
    const envio = o?.["envio"] ?? null;
    if (
      !o ||
      typeof o["id"] !== "string" ||
      !o["id"] ||
      (o["tentativaEm"] !== null && !tentativaEm) ||
      (enviado !== null && (typeof enviado !== "string" || !enviado)) ||
      (envio !== null && (typeof envio !== "string" || !envio))
    ) {
      continue;
    }
    lidos[agenteId] = {
      id: o["id"],
      enviado: enviado as string | null,
      tentativaEm,
      envio: envio as string | null,
    };
  }
  return Object.keys(lidos).length > 0 ? { gemeos: lidos } : {};
}

/** O registro do gêmeo de um agente, trocado (6ª revisão do Sol no PR #78). */
export function comGemeo(g: LinhaGravada, agenteId: string, registro: GemeoNaLinha): LinhaGravada {
  return { ...g, gemeos: { ...(g.gemeos ?? {}), [agenteId]: registro } };
}

/** O campo de identidade, só quando ele vale. */
function identidade(
  campo: "confirmado" | "observado",
  v: unknown,
): { confirmado?: IdentidadeConfirmada; observado?: IdentidadeConfirmada } {
  const i = lerIdentidade(v);
  return i ? { [campo]: i } : {};
}

/** Um id externo: texto não vazio, até 128 caracteres. */
function idExterno(x: unknown): string | null {
  return typeof x === "string" && x.length > 0 && x.length <= 128 ? x : null;
}

/** Um instante ISO lido; fora do formato, null. */
function instante(x: unknown): string | null {
  return typeof x === "string" && Number.isFinite(Date.parse(x)) ? x : null;
}

/** A forma da marca de uma criação (novaMarca: 12 letras minúsculas e dígitos; até 64 lidas). */
export const FORMA_DA_MARCA = /^[a-z0-9]{8,64}$/;

/** AK3: o nome do pedido, só para mostrar: texto de até 200 caracteres; fora disso, vazio. */
function nomeMostrado(v: unknown): string {
  return typeof v === "string" && v.length <= 200 ? v : "";
}

/**
 * AH2 e AI3: a intenção da criação. Ausente ou nula = nenhuma. Fora do formato, ela não some: fica
 * com a marca vazia, que nenhuma busca acha (a busca é sempre inconclusiva, como no tipo sem campo
 * listável), e o `ate` da época 0; ela só sai pelo Desistir.
 */
function lerCriando(v: unknown): { criando?: CriandoNaLinha } {
  if (v === null || v === undefined) return {};
  const o = obj(v);
  const tipo = o?.["tipo"];
  const marca = o?.["marca"];
  const ate = instante(o?.["ate"]);
  const nome = o?.["nome"];
  const tipoOk = (RECURSOS_CRIANDO as readonly unknown[]).includes(tipo);
  const marcaOk = typeof marca === "string" && FORMA_DA_MARCA.test(marca);
  return {
    criando: {
      tipo: tipoOk ? (tipo as CriandoNaLinha["tipo"]) : "agente",
      marca: tipoOk && marcaOk && ate ? marca : "",
      ate: ate ?? new Date(0).toISOString(),
      nome: nomeMostrado(nome),
    },
  };
}

/** AI3: as sobras possíveis. O item fora do formato fica, com a marca vazia (a tela mostra o tipo). */
function lerSobras(v: unknown): { sobras?: SobraPossivel[] } {
  if (!Array.isArray(v) || v.length === 0) return {};
  const sobras = v.slice(0, 50).map((x): SobraPossivel => {
    const o = obj(x);
    const tipo = o?.["tipo"];
    const marca = o?.["marca"];
    const id = idExterno(o?.["id"]);
    return {
      tipo: (RECURSOS_CRIANDO as readonly unknown[]).includes(tipo)
        ? (tipo as SobraPossivel["tipo"])
        : "agente",
      nome: nomeMostrado(o?.["nome"]),
      ...(typeof marca === "string" && FORMA_DA_MARCA.test(marca) ? { marca } : {}),
      ...(id ? { id } : {}),
    };
  });
  return { sobras };
}

/**
 * AH1, AI1 e AI6: uma identidade (o `confirmado` e o `observado`). Ausente, nula ou fora do formato =
 * nenhuma (a linha ativa fica pendente: a de agora sempre difere de nenhuma).
 */
export function lerIdentidade(v: unknown): IdentidadeConfirmada | null {
  const o = obj(v);
  if (!o) return null;
  const opcional = (x: unknown) => (x === null ? null : (idExterno(x) ?? undefined));
  const numeroId = opcional(o["numeroId"]);
  const troncoId = opcional(o["troncoId"]);
  const ags = obj(o["agentes"]);
  if (numeroId === undefined || troncoId === undefined || !ags) return null;
  const agentes: IdentidadeConfirmada["agentes"] = {};
  for (const [agenteId, e] of Object.entries(ags)) {
    const a = obj(e);
    if (!a) return null;
    const ids: { telefone?: string; whatsapp?: string } = {};
    for (const canal of ["telefone", "whatsapp"] as const) {
      if (a[canal] === undefined) continue;
      const id = idExterno(a[canal]);
      if (!id) return null;
      ids[canal] = id;
    }
    agentes[agenteId] = ids;
  }
  return { numeroId, troncoId, agentes };
}

/** AI1: duas identidades iguais (a ordem das chaves não conta; null nunca é igual). */
export function mesmaIdentidade(
  a: IdentidadeConfirmada | null | undefined,
  b: IdentidadeConfirmada | null | undefined,
): boolean {
  if (!a || !b) return false;
  if (a.numeroId !== b.numeroId || a.troncoId !== b.troncoId) return false;
  const ka = Object.keys(a.agentes).sort();
  const kb = Object.keys(b.agentes).sort();
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every(
    (k) =>
      a.agentes[k]!.telefone === b.agentes[k]!.telefone &&
      a.agentes[k]!.whatsapp === b.agentes[k]!.whatsapp,
  );
}

/**
 * AG1: as mudanças em curso, uma entrada por operação. Ausente, nulo ou vazio = nenhuma. A entrada
 * fora do formato conta como posta na última gravação da linha (`atualizadaEm`), com a validade
 * inteira: uma entrada que segura a baixa nunca some por não ser lida, e a primeira gravação seguinte
 * a guarda no formato, com o vencimento fixo. O mapa que não é um objeto vira uma entrada só, assim.
 */
function lerMutacoes(v: unknown, atualizadaEm: string): { mutacoesEmCurso?: MutacoesEmCurso } {
  if (v === null || v === undefined) return {};
  const ilegivel = (): MutacaoEmCurso => ({
    recurso: "tronco_meta",
    desde: atualizadaEm,
    venceEm: new Date(Date.parse(atualizadaEm) + MUTACAO_EM_CURSO_MS).toISOString(),
  });
  const mapa = obj(v);
  if (!mapa) return { mutacoesEmCurso: { ilegivel: ilegivel() } };
  const lidas: MutacoesEmCurso = {};
  for (const [opId, e] of Object.entries(mapa)) {
    const o = obj(e);
    const desde = o ? iso(o["desde"]) : null;
    const venceEm = o ? iso(o["venceEm"]) : null;
    const recurso = o?.["recurso"];
    if (!desde || !venceEm || !(RECURSOS_MUTACAO as readonly unknown[]).includes(recurso)) {
      lidas[opId] = ilegivel();
      continue;
    }
    // o vencimento nunca passa da validade contada do início: um valor torto não segura para sempre
    const teto = Date.parse(desde) + MUTACAO_EM_CURSO_MS;
    lidas[opId] = {
      recurso: recurso as MutacaoEmCurso["recurso"],
      desde,
      venceEm: Date.parse(venceEm) > teto ? new Date(teto).toISOString() : venceEm,
    };
  }
  return Object.keys(lidas).length > 0 ? { mutacoesEmCurso: lidas } : {};
}

/**
 * O estado por canal (P2-2): só informativo, então o que não lê é deixado de fora, sem recusar a
 * linha inteira. Ausente = vazio.
 */
function lerCanais(v: unknown): CanaisAtende {
  const o = obj(v);
  const canais: CanaisAtende = {};
  if (!o) return canais;
  for (const canal of CANAIS_ATENDE) {
    const c = obj(o[canal]);
    const em = c ? iso(c["em"]) : null;
    if (
      !c ||
      !em ||
      (c["estado"] !== "confirmado" && c["estado"] !== "erro") ||
      typeof c["agenteId"] !== "string" ||
      !c["agenteId"] ||
      (c["erro"] !== null && typeof c["erro"] !== "string")
    ) {
      continue;
    }
    const erro = c["erro"] as string | null;
    const continua =
      c["estado"] === "erro" &&
      (typeof c["continua"] === "boolean"
        ? c["continua"]
        : erro !== null && (ERROS_ATENDE_QUE_CONTINUAM as readonly string[]).includes(erro));
    canais[canal] = { estado: c["estado"], agenteId: c["agenteId"], erro, continua, em };
  }
  return canais;
}

// ---------------------------------------------------------------------------
// As operações puras
// ---------------------------------------------------------------------------

/** Um ISO novo para atualizadaEm, sempre depois do anterior (a trava compara). */
export function carimbo(anterior: string | null, agoraMs: number): string {
  const antes = anterior ? Date.parse(anterior) : NaN;
  const ms = Number.isFinite(antes) && agoraMs <= antes ? antes + 1 : agoraMs;
  return new Date(ms).toISOString();
}

/** O estado da linha que nasce em "ativando" (seção 9.1, passo 3). */
export function novaGravada(conexao: ConexaoLinhaGravada, agoraMs: number): LinhaGravada {
  return {
    versao: 1,
    atualizadaEm: carimbo(null, agoraMs),
    ativadaEm: null,
    eleven: {
      segredoId: null,
      webhookId: null,
      ferramentaEquipeId: null,
      ferramentaNaoLigarId: null,
      agenteId: null,
    },
    atendePendente: false,
    reconciliando: null,
    importando: null,
    reenvio: null,
    conexao,
    criados: [],
    pendencias: [],
    canais: {},
  };
}

/** Acrescenta um recurso criado (sem repetir o mesmo par). */
export function comCriado(g: LinhaGravada, tipo: RecursoLinha, id: string): LinhaGravada {
  if (g.criados.some((c) => c.tipo === tipo && c.id === id)) return g;
  return { ...g, criados: [...g.criados, { tipo, id }] };
}

/** O que `criados` lista, na ordem de apagar da D17. */
export function criadosNaOrdem(
  criados: readonly CriadoNaLinha[],
  ordem: readonly RecursoLinha[],
): CriadoNaLinha[] {
  return ordem.flatMap((tipo) => criados.filter((c) => c.tipo === tipo));
}

/** As pendências de um estado: cada tipo que ainda está em `criados` (ou só eleven_manual). */
export function pendenciasDosCriados(
  criados: readonly CriadoNaLinha[],
  elevenManual: boolean,
  importacaoIncerta = false,
  criacaoIncerta = false,
): PendenciaLinha[] {
  const lista: PendenciaLinha[] = [];
  if (importacaoIncerta) lista.push("importacao_incerta");
  if (criacaoIncerta) lista.push("criacao_incerta");
  if (criados.length === 0) return lista;
  if (elevenManual) return [...lista, "eleven_manual"];
  for (const tipo of RECURSOS_LINHA) {
    if (criados.some((c) => c.tipo === tipo)) lista.push(tipo);
  }
  return lista;
}

/**
 * AI3: o "Desistir" de uma criação incerta já vale: há uma intenção, o `ate` dela passou (um pedido
 * que saiu, saiu até ele) e a ativação não está viva.
 */
export function podeDesistirDaCriacao(
  linha: Pick<LinhaLida, "situacao" | "parametros">,
  agoraMs: number,
): boolean {
  const c = linha.parametros.criando;
  if (!c) return false;
  if (linha.situacao === "ativando" && !ativacaoAbandonada(linha, agoraMs)) return false;
  const ate = Date.parse(c.ate);
  return !Number.isFinite(ate) || agoraMs > ate;
}

/** A ativação parada há mais de 2 minutos (D20). */
export function ativacaoAbandonada(
  linha: Pick<LinhaLida, "situacao" | "parametros">,
  agoraMs: number,
): boolean {
  if (linha.situacao !== "ativando") return false;
  const em = Date.parse(linha.parametros.atualizadaEm);
  return !Number.isFinite(em) || agoraMs - em > ATIVACAO_ABANDONADA_MS;
}

/** O "Desistir da ativação" já pode (S3): passaram 15 min do importando.em. */
export function podeDesistir(g: LinhaGravada, agoraMs: number): boolean {
  if (!g.importando) return false;
  const em = Date.parse(g.importando.em);
  return Number.isFinite(em) && agoraMs - em >= DESISTIR_IMPORTACAO_MS;
}

/** O passo da barra durante "ativando", pelo que já foi criado. */
export function passoDaAtivacao(g: LinhaGravada): PassoAtivacao {
  const tem = (t: RecursoLinha) => g.criados.some((c) => c.tipo === t);
  if (tem("numero")) return "conferindo";
  if (g.importando || tem("agente")) return "ligando_numero";
  if (tem("ferramenta_nao_ligar")) return "criando_agentes";
  if (tem("segredo")) return "criando_recursos";
  return "conferindo_chave";
}

/** Os ids dos gêmeos que esta linha criou. */
export function gemeosCriados(g: LinhaGravada): string[] {
  return g.criados.filter((c) => c.tipo === "agente").map((c) => c.id);
}

/**
 * P2-25: os gêmeos que esta linha usa. Só vale o id da coluna que está em `criados` dela; o resto
 * (um registro atrasado que chegou depois da desmontagem de outra linha) conta como sem gêmeo, e
 * `alheio` guarda o valor da coluna, para a gravação nova trocar por CAS.
 */
export function gemeosDaLinha<T extends { linhaIdExterno: string | null }>(
  g: LinhaGravada | null | undefined,
  gemeos: readonly T[],
): (T & { alheio?: string })[] {
  const nossos = new Set(g ? gemeosCriados(g) : []);
  return gemeos.map((x) =>
    x.linhaIdExterno && !nossos.has(x.linhaIdExterno)
      ? { ...x, linhaIdExterno: null, alheio: x.linhaIdExterno }
      : x,
  );
}
