// As entradas das funções de tela da linha de telefone (telefone.functions.ts). Só a forma: tipos,
// discriminantes e tamanhos contra corpo absurdo. O conteúdo (formato do número, SID da Twilio,
// faixas dos ajustes, tamanho do objetivo) a lógica confere e responde com o texto do problema, sem
// lançar. Nenhuma mensagem de erro daqui cita valor recebido: o formulário leva credenciais.
import type {
  AjustesLinha,
  FormularioLinha,
  HorarioLinha,
  PedidoAjustesLinha,
  PedidoLigarTelefone,
} from "./tipos";
import { CIFRAS_MIDIA, TRANSPORTES_SIP } from "./tipos";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Folga generosa por campo de texto: o limite de verdade fica na lógica. */
const MAX_TEXTO = 1_000;
const MAX_ACL = 50;

function invalido(): never {
  throw new Error("Pedido inválido.");
}

function objeto(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) invalido();
  return v as Record<string, unknown>;
}

function texto(v: unknown): string {
  if (typeof v !== "string" || v.length > MAX_TEXTO) invalido();
  return v;
}

function textoOpcional(v: unknown): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  return texto(v);
}

function uuid(v: unknown): string {
  if (typeof v !== "string" || !UUID.test(v)) invalido();
  return v;
}

function inteiro(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v)) invalido();
  return v;
}

function umDe<T extends string>(v: unknown, opcoes: readonly T[]): T {
  if (typeof v !== "string" || !(opcoes as readonly string[]).includes(v)) invalido();
  return v as T;
}

export function lerEntradaVaziaTelefone(entrada: unknown): Record<string, never> {
  if (entrada === undefined || entrada === null) return {};
  if (Object.keys(objeto(entrada)).length > 0) invalido();
  return {};
}

/**
 * v2.3: o Desativar e o "Tentar de novo" com o id da linha que o cartão mostra (opcional: o pedido
 * vazio de um cliente de antes continua valendo, sem a conferência).
 */
export function lerEntradaLinhaTelefone(entrada: unknown): { linhaId?: string } {
  if (entrada === undefined || entrada === null) return {};
  const e = objeto(entrada);
  const chaves = Object.keys(e);
  if (chaves.some((k) => k !== "linhaId")) invalido();
  return e["linhaId"] === undefined ? {} : { linhaId: uuid(e["linhaId"]) };
}

/**
 * O "Tentar de novo" (5ª revisão do Sol no código): a linha que o cartão mostra e, com `ativa`, a
 * intenção de reconciliar a linha ativa (o cartão que a mostrava ativa).
 */
export function lerEntradaTentarDeNovoTelefone(entrada: unknown): {
  linhaId?: string;
  ativa?: boolean;
} {
  if (entrada === undefined || entrada === null) return {};
  const e = objeto(entrada);
  if (Object.keys(e).some((k) => k !== "linhaId" && k !== "ativa")) invalido();
  if (e["ativa"] !== undefined && typeof e["ativa"] !== "boolean") invalido();
  return {
    ...(e["linhaId"] === undefined ? {} : { linhaId: uuid(e["linhaId"]) }),
    ...(e["ativa"] === undefined ? {} : { ativa: e["ativa"] as boolean }),
  };
}

export function lerEntradaFormularioLinha(entrada: unknown): { formulario: FormularioLinha } {
  const f = objeto(objeto(entrada)["formulario"]);
  const base = { numero: texto(f["numero"]), nomeEmpresa: texto(f["nomeEmpresa"]) };
  const provedor = umDe(f["provedor"], ["twilio", "sip"] as const);
  if (provedor === "twilio") {
    const t = objeto(f["twilio"]);
    return {
      formulario: {
        ...base,
        provedor,
        twilio: { accountSid: texto(t["accountSid"]), authToken: texto(t["authToken"]) },
      },
    };
  }
  const preset = umDe(f["preset"], ["zadarma", "generico"] as const);
  if (preset === "zadarma") {
    const z = objeto(f["zadarma"]);
    return {
      formulario: {
        ...base,
        provedor,
        preset,
        zadarma: { usuario: texto(z["usuario"]), senha: texto(z["senha"]) },
      },
    };
  }
  const s = objeto(f["sip"]);
  const e = objeto(s["entrada"]);
  let entradaSip: { acl: string[] } | { digest: { usuario: string; senha: string } };
  if ("acl" in e) {
    const acl = e["acl"];
    if (!Array.isArray(acl) || acl.length > MAX_ACL) invalido();
    entradaSip = { acl: acl.map(texto) };
  } else if ("digest" in e) {
    const d = objeto(e["digest"]);
    entradaSip = { digest: { usuario: texto(d["usuario"]), senha: texto(d["senha"]) } };
  } else {
    invalido();
  }
  const usuario = textoOpcional(s["usuario"]);
  const senha = textoOpcional(s["senha"]);
  const dominioFrom = textoOpcional(s["dominioFrom"]);
  return {
    formulario: {
      ...base,
      provedor,
      preset,
      sip: {
        endereco: texto(s["endereco"]),
        transporte: umDe(s["transporte"], TRANSPORTES_SIP),
        cifraMidia: umDe(s["cifraMidia"], CIFRAS_MIDIA),
        ...(usuario !== undefined ? { usuario } : {}),
        ...(senha !== undefined ? { senha } : {}),
        ...(dominioFrom !== undefined ? { dominioFrom } : {}),
        entrada: entradaSip,
      },
    },
  };
}

function faixa(v: unknown): { inicio: number; fim: number } {
  const o = objeto(v);
  return { inicio: inteiro(o["inicio"]), fim: inteiro(o["fim"]) };
}

function horario(v: unknown): HorarioLinha {
  const h = objeto(v);
  return { semana: faixa(h["semana"]), sabado: h["sabado"] === null ? null : faixa(h["sabado"]) };
}

/** P3-4: o id da linha aberta e só os campos mudados (pelo menos um). */
export function lerEntradaAjustesLinha(entrada: unknown): PedidoAjustesLinha {
  const e = objeto(entrada);
  const c = objeto(e["campos"]);
  const campos: Partial<AjustesLinha> = {};
  if (c["navegador"] !== undefined) {
    if (c["transferencia"] !== undefined) invalido();
    const n = objeto(c["navegador"]);
    campos.navegador = {
      membroId: uuid(n["membroId"]).toLowerCase(),
      ramal: texto(n["ramal"]).trim(),
      ...(n["chave"] != null ? { chave: texto(n["chave"]).trim() } : {}),
      ...(n["segredo"] != null ? { segredo: texto(n["segredo"]).trim() } : {}),
    };
  }
  if (c["transferencia"] !== undefined) {
    campos.transferencia = c["transferencia"] === null ? null : texto(c["transferencia"]);
  }
  if (c["nomeEmpresa"] !== undefined) campos.nomeEmpresa = texto(c["nomeEmpresa"]);
  if (c["saidaLigada"] !== undefined) {
    if (typeof c["saidaLigada"] !== "boolean") invalido();
    campos.saidaLigada = c["saidaLigada"];
  }
  if (c["tetoDiario"] !== undefined) campos.tetoDiario = inteiro(c["tetoDiario"]);
  if (c["tentativasPorContato"] !== undefined) {
    campos.tentativasPorContato = inteiro(c["tentativasPorContato"]);
  }
  if (c["horario"] !== undefined) campos.horario = horario(c["horario"]);
  if (Object.keys(campos).length === 0) invalido();
  return { linhaId: uuid(e["linhaId"]), campos };
}

export function lerEntradaConversaTelefone(entrada: unknown): { conversaId: string } {
  return { conversaId: uuid(objeto(entrada)["conversaId"]) };
}

export function lerEntradaLigarTelefone(entrada: unknown): PedidoLigarTelefone {
  const e = objeto(entrada);
  const pedido: PedidoLigarTelefone = {
    conversaId: uuid(e["conversaId"]),
    numero: texto(e["numero"]),
  };
  if (e["agenteId"] !== undefined && e["agenteId"] !== null) pedido.agenteId = uuid(e["agenteId"]);
  const objetivo = textoOpcional(e["objetivo"]);
  if (objetivo !== undefined) pedido.objetivo = objetivo;
  return pedido;
}

/** O número de uma oposição (marcar pela equipe ou liberar), como veio: a lógica normaliza. */
export function lerEntradaNumeroTelefone(entrada: unknown): { numero: string } {
  return { numero: texto(objeto(entrada)["numero"]) };
}

/** A marca da equipe: o número e a conversa de onde veio (para conferir que é do contato). */
export function lerEntradaMarcarNaoLigar(entrada: unknown): { conversaId: string; numero: string } {
  const e = objeto(entrada);
  return { conversaId: uuid(e["conversaId"]), numero: texto(e["numero"]) };
}

export function lerEntradaRamal(entrada: unknown): import("./ramal").PedidoRamal {
  const e = objeto(entrada);
  const acao = umDe(e["acao"], [
    "consultar",
    "abrir",
    "livre",
    "ocupado",
    "sair",
    "assumir",
  ] as const);
  const membroId = uuid(e["membroId"]).toLowerCase();
  if (acao === "consultar") return { acao, membroId };
  const aba = uuid(e["aba"]).toLowerCase();
  if (acao === "assumir") {
    const origem = texto(e["origem"]);
    if (!/^[a-f0-9]{64}$/.test(origem)) return invalido();
    return { acao, membroId, aba, toque: uuid(e["toque"]).toLowerCase(), origem };
  }
  if (acao === "livre" || acao === "ocupado") {
    const sequencia = e["sequencia"];
    if (typeof sequencia !== "number" || !Number.isSafeInteger(sequencia) || sequencia < 1)
      return invalido();
    const sinal = { acao, membroId, aba, sequencia } as const;
    return acao === "ocupado" && e["toque"] !== undefined
      ? { ...sinal, toque: uuid(e["toque"]).toLowerCase() }
      : sinal;
  }
  return { acao, membroId, aba };
}
