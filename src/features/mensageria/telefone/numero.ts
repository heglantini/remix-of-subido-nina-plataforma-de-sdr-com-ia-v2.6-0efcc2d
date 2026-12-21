// O número da linha de telefone (spec, seção 8). Puro: a tela também importa.
// - numeroDoChamador: quem liga, como a operadora manda (seção 8.1). Na dúvida, não identificado.
// - numeroParaDiscar: o número guardado no contato, na forma canônica de discar (seção 8.2), a mesma
//   da telefone_numero_discavel do banco (o TypeScript com "+", o SQL só com os dígitos).
// - ehFixoBR: o fixo brasileiro, que não recebe texto depois da ligação (seção 9.5).
// A tabela de casos da discagem (src/test/banco/telefone-numeros-casos.ts) vale para o TypeScript e
// para o SQL.
//
// Os separadores são só o espaço comum, "-", ".", "(" e ")", iguais no SQL. Qualquer outro
// caractere, inclusive tabulação, marca invisível ou traço Unicode, recusa: discar errado é pior
// que não discar.

/**
 * Os separadores que saem antes de ler os dígitos, iguais na telefone_numero_discavel: só o espaço
 * comum, "-", ".", "(" e ")". Tabulação, quebra de linha e espaço Unicode recusam.
 */
const SEPARADORES = /[ .()-]/g;

/** O número brasileiro válido, com o 55: DDD sem zero; fixo ou celular antigo com 8 dígitos (2 a 9), celular com 9. */
const BR_VALIDO = /^55[1-9]{2}([2-9][0-9]{7}|9[0-9]{8})$/;

const OCULTOS = new Set(["anonymous", "unknown", "private", "restricted"]);

/**
 * P2-13: tira só o espaço comum das pontas (o `trim` tiraria também tabulação e quebra de linha, que
 * a regra recusa, como a da discagem e a do SQL).
 */
function semEspacoNasPontas(texto: string): string {
  return texto.replace(/^ +| +$/g, "");
}

/** A parte do usuário de uma URI SIP (sip: ou sips:, com ou sem <> e parâmetros); null = não é URI. */
function usuarioSip(texto: string): string | null | undefined {
  const t = semEspacoNasPontas(texto).replace(/^< */, "");
  if (!/^sips?:/i.test(t)) return undefined;
  const m = /^sips?:([^@;>]*)@/i.exec(t);
  return m ? (m[1] ?? "") : null;
}

function brValido(digitos: string): string | null {
  return BR_VALIDO.test(digitos) ? digitos : null;
}

/**
 * Quem liga, lido do ANI cru (seção 8.1, AA5):
 * - `{ brasil }`: o número do Brasil com o país ("+55", "0055", ou 12 ou 13 dígitos começando com
 *   55), na forma canônica;
 * - `{ nacional, formato }`: o número do Brasil sem o país (10 ou 11 dígitos, com ou sem o 0 e a
 *   operadora), na forma canônica, com o formato em que veio (AB3). Só vincula à ficha, e só serve ao
 *   modo teste, com aquele formato provado para o provedor (ANI_NACIONAL_PROVADO);
 * - `{ estrangeiro }`: o E.164 com o "+" (Y2), nunca comparado com nada;
 * - null: oculto ou não identificado.
 * A ordem importa: a URI SIP antes de qualquer limpeza; depois os ocultos; depois os separadores;
 * qualquer outro caractere recusa (não engole ramal).
 */
export type Chamador =
  { brasil: string } | { nacional: string; formato: FormatoNacional } | { estrangeiro: string };

/**
 * AB3: o formato exato do ANI nacional, depois da limpeza (a URI SIP e os separadores saem antes):
 * os dígitos depois do prefixo (10 = fixo ou celular antigo, 11 = celular com o 9) e o prefixo (sem
 * nenhum, o 0 da longa distância, ou o 0 e os 2 dígitos da operadora).
 */
export const FORMATOS_NACIONAIS = [
  "10_sem_prefixo",
  "11_sem_prefixo",
  "10_com_zero",
  "11_com_zero",
  "10_com_operadora",
  "11_com_operadora",
] as const;
export type FormatoNacional = (typeof FORMATOS_NACIONAIS)[number];

export function numeroDoChamador(texto: string | null | undefined): Chamador | null {
  if (typeof texto !== "string") return null;
  // P2-13: caractere de controle em qualquer lugar (inclusive no host da URI) recusa
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(texto)) return null;
  let t = texto;
  const sip = usuarioSip(t);
  if (sip === null) return null;
  if (sip !== undefined) t = sip;
  const bruto = semEspacoNasPontas(t);
  if (!bruto || OCULTOS.has(bruto.toLowerCase()) || !/[0-9]/.test(bruto)) return null;
  const limpo = bruto.replace(SEPARADORES, "");
  if (!/^\+?[0-9]+$/.test(limpo)) return null;

  if (limpo.startsWith("+") || limpo.startsWith("00")) {
    const d = limpo.slice(limpo.startsWith("+") ? 1 : 2);
    if (d.length < 8 || d.length > 15) return null;
    if (d.startsWith("55")) return brasil(d);
    // o código do país nunca começa com zero
    return /^[1-9]/.test(d) ? { estrangeiro: `+${d}` } : null;
  }
  const n = limpo.length;
  // O zero da frente vem antes dos 10 ou 11 dígitos: como o DDD nunca começa com zero, "0" + 10
  // dígitos (11 no total) só pode ser o prefixo de longa distância.
  if (limpo.startsWith("0")) {
    // "0" + DDD + número
    if (n === 11) return nacional(`55${limpo.slice(1)}`, "10_com_zero");
    if (n === 12) return nacional(`55${limpo.slice(1)}`, "11_com_zero");
    // "0" + operadora (2 dígitos) + DDD + número
    if (n === 13) return nacional(`55${limpo.slice(3)}`, "10_com_operadora");
    if (n === 14) return nacional(`55${limpo.slice(3)}`, "11_com_operadora");
    return null;
  }
  if ((n === 12 || n === 13) && limpo.startsWith("55")) return brasil(limpo);
  if (n === 10) return nacional(`55${limpo}`, "10_sem_prefixo");
  if (n === 11) return nacional(`55${limpo}`, "11_sem_prefixo");
  // 8 ou 9 dígitos (local, sem DDD) e o resto: não identificado
  return null;
}

/** O número do Brasil na forma canônica (o celular de 12 dígitos ganha o 9); null = inválido. */
function canonicaBR(digitos: string): string | null {
  const d = brValido(digitos);
  return d ? telefoneCanonico(d) : null;
}

function brasil(digitos: string): Chamador | null {
  const c = canonicaBR(digitos);
  return c ? { brasil: c } : null;
}

function nacional(digitos: string, formato: FormatoNacional): Chamador | null {
  const c = canonicaBR(digitos);
  return c ? { nacional: c, formato } : null;
}

/** A forma canônica do Brasil, com ou sem o país; null = estrangeiro ou não identificado. */
export function canonicaDoChamador(c: Chamador | null): string | null {
  if (!c) return null;
  if ("brasil" in c) return c.brasil;
  if ("nacional" in c) return c.nacional;
  return null;
}

/**
 * AD1 (revisão 9 da spec): a rota da linha para o ANI nacional, o provedor e o transporte gravados
 * nela: a Twilio, e o preset da Zadarma em TCP ou em TLS. O SIP genérico não tem rota.
 */
export const ROTAS_ANI = ["twilio", "zadarma_tcp", "zadarma_tls"] as const;
export type RotaAni = (typeof ROTAS_ANI)[number];

/**
 * AA5, AB3 e AD1 (seção 8.1): o ANI nacional (sem o país) só vincula à ficha, e só serve ao modo
 * teste, quando a prova (seção 16.2) observou, naquela rota, ligações de celular brasileiro naquele
 * formato exato, sempre igual, e também que um número de fora não chega nesse mesmo formato. Cada
 * formato só vira true com um comentário ao lado, com a data e o resultado da prova; formato não
 * observado continua false, e a prova de uma rota não vale para a outra (a zadarma_tcp não habilita
 * a zadarma_tls). O SIP genérico não tem entrada: ali o nacional nunca vincula, porque cada operadora
 * manda o ANI de um jeito. Sem a prova, o nacional entra como genérica (atende, sem ficha) e vai ao
 * banco sem número (com o modo teste ligado, é recusado); o com o país vincula sem prova.
 */
export const ANI_NACIONAL_PROVADO: Readonly<
  Record<RotaAni, Readonly<Record<FormatoNacional, boolean>>>
> = {
  // nenhum formato provado (03/12/2026)
  twilio: {
    "10_sem_prefixo": false,
    "11_sem_prefixo": false,
    "10_com_zero": false,
    "11_com_zero": false,
    "10_com_operadora": false,
    "11_com_operadora": false,
  },
  // nenhum formato provado (03/12/2026)
  zadarma_tcp: {
    "10_sem_prefixo": false,
    "11_sem_prefixo": false,
    "10_com_zero": false,
    "11_com_zero": false,
    "10_com_operadora": false,
    "11_com_operadora": false,
  },
  // nenhum formato provado (03/12/2026)
  zadarma_tls: {
    "10_sem_prefixo": false,
    "11_sem_prefixo": false,
    "10_com_zero": false,
    "11_com_zero": false,
    "10_com_operadora": false,
    "11_com_operadora": false,
  },
};

export type MotivoNaoDiscavel = "fora_do_brasil" | "numero_invalido";

export type Discavel =
  | {
      ok: true;
      /** "+55..." */ discavel: string;
      /** só dígitos, a forma canônica */ digitos: string;
    }
  | { ok: false; motivo: MotivoNaoDiscavel };

/**
 * O número do contato na forma de discar (seção 8.2). A mesma regra da telefone_numero_discavel:
 * o SQL devolve os dígitos ou nulo nos dois motivos.
 */
export function numeroParaDiscar(texto: string | null | undefined): Discavel {
  const invalido: Discavel = { ok: false, motivo: "numero_invalido" };
  if (typeof texto !== "string") return invalido;
  const limpo = texto.replace(SEPARADORES, "");
  if (!/^\+?[0-9]+$/.test(limpo)) return invalido;
  let d: string;
  if (limpo.startsWith("+")) {
    d = limpo.slice(1);
    if (!d.startsWith("55")) return { ok: false, motivo: "fora_do_brasil" };
  } else if (limpo.startsWith("0") && (limpo.length === 11 || limpo.length === 12)) {
    // antes dos 10 ou 11 dígitos: o DDD nunca começa com zero
    d = `55${limpo.slice(1)}`;
  } else if (limpo.length === 10 || limpo.length === 11) {
    d = `55${limpo}`;
  } else {
    d = limpo;
  }
  let canonico: string | null = null;
  if (/^55[1-9]{2}9[0-9]{8}$/.test(d)) canonico = d;
  else if (/^55[1-9]{2}[6-9][0-9]{7}$/.test(d)) canonico = `${d.slice(0, 4)}9${d.slice(4)}`;
  else if (/^55[1-9]{2}[2-5][0-9]{7}$/.test(d)) canonico = d;
  if (!canonico) return invalido;
  return { ok: true, discavel: `+${canonico}`, digitos: canonico };
}

/**
 * A forma canônica de um número **já guardado** com o país, só dígitos (Y2; a telefone_canonico do
 * banco, com a tabela CASOS_CANONICO): o identificador "telefone", o contatos.telefone, a lista do
 * modo teste, o numero_externo e o texto_numero da ligação. Só o Brasil: o celular com o 9 e o fixo
 * ficam, o celular antigo de 12 dígitos ganha o 9, e o resto é null. Nunca põe o 55 nem tira o "+":
 * o alemão que o WhatsApp guarda como 49911123456 nunca vira o celular 5549911123456. Toda
 * comparação, discagem ou envio a partir de um número guardado passa por aqui, nunca pela
 * numeroParaDiscar, que é só da borda (o número cru que chega: o ANI, o digitado).
 */
export function telefoneCanonico(guardado: string | null | undefined): string | null {
  if (typeof guardado !== "string") return null;
  if (/^55[1-9]{2}9[0-9]{8}$/.test(guardado)) return guardado;
  if (/^55[1-9]{2}[6-9][0-9]{7}$/.test(guardado)) {
    return `${guardado.slice(0, 4)}9${guardado.slice(4)}`;
  }
  if (/^55[1-9]{2}[2-5][0-9]{7}$/.test(guardado)) return guardado;
  return null;
}

/** O número guardado é exatamente a forma canônica (o formato que as funções do banco aceitam). */
export function ehCanonico(numero: string | null | undefined): numero is string {
  return typeof numero === "string" && telefoneCanonico(numero) === numero;
}

/**
 * Um número guardado na forma de discar (o seletor do "Por telefone", seção 8.2), pela regra do
 * número guardado (telefoneCanonico). Sem a forma canônica: fora_do_brasil só com o "+" de outro
 * país; o resto (inclusive o de fora guardado sem o "+", que não dá para distinguir) é
 * numero_invalido.
 */
export function discavelDoGuardado(guardado: string | null | undefined): Discavel {
  const c = telefoneCanonico(guardado);
  if (c) return { ok: true, discavel: `+${c}`, digitos: c };
  const fora =
    typeof guardado === "string" && /^\+[0-9]/.test(guardado) && !guardado.startsWith("+55");
  return { ok: false, motivo: fora ? "fora_do_brasil" : "numero_invalido" };
}

/**
 * O número que a tela manda no pedido (Ligar, "não ligar"): o discável do seletor ("+55..."), ou o
 * valor guardado. Pela regra do número guardado: "+55" seguido da forma guardada vale; nada é
 * convertido além do 9 do celular antigo.
 */
export function discavelDoPedido(numero: string | null | undefined): Discavel {
  if (typeof numero === "string" && /^\+55[0-9]+$/.test(numero)) {
    return discavelDoGuardado(numero.slice(1));
  }
  return discavelDoGuardado(numero);
}

/**
 * Y10, variante B: o discável de um número do contato. O identificador, e o `contatos.telefone`
 * igual (o mesmo texto) a um identificador `telefone` da mesma ficha, seguem a regra estrita do
 * número guardado; o `contatos.telefone` diferente é um número digitado e passa pela
 * `numeroParaDiscar`. A mesma regra vale no seletor, no Ligar e na oposição (e no banco, desvio 25
 * do PR 1). Hoje o `contatos.telefone` é sempre a cópia de um identificador.
 */
export function discavelDoContato(
  n: { valor: string; origem: "identificador" | "contato" },
  todos: readonly { valor: string; origem: "identificador" | "contato" }[],
): Discavel {
  if (n.origem === "identificador") return discavelDoGuardado(n.valor);
  const copia = todos.some((x) => x.origem === "identificador" && x.valor === n.valor);
  return copia ? discavelDoGuardado(n.valor) : numeroParaDiscar(n.valor);
}

/** O número pedido (em dígitos canônicos) é um dos números do contato, pela regra B da Y10. */
export function ehDoContato(
  digitos: string,
  todos: readonly { valor: string; origem: "identificador" | "contato" }[],
): boolean {
  return todos.some((n) => {
    const d = discavelDoContato(n, todos);
    return d.ok && d.digitos === digitos;
  });
}

/** A forma canônica (só dígitos) do número cru que chega na borda; null = não discável. */
export function formaCanonica(texto: string | null | undefined): string | null {
  const r = numeroParaDiscar(texto);
  return r.ok ? r.digitos : null;
}

/**
 * A forma canônica de um número que chega da operadora (o called_number e o caller_id do início):
 * lê como quem liga (a URI SIP, os ocultos) e devolve a forma de discar. null = não identificado,
 * fora do Brasil ou inválido. É a comparação do S2 (nunca a numero_chave, que iguala fixo e celular).
 */
export function canonicaDoRecebido(texto: string | null | undefined): string | null {
  return canonicaDoChamador(numeroDoChamador(texto));
}

/** O fixo brasileiro (seção 8.2). */
export function ehFixoBR(digitos: string): boolean {
  return /^55[1-9]{2}[2-5][0-9]{7}$/.test(digitos);
}

/** "+55 48 98844-6890" (ou "+55 48 3333-4444"); fora do padrão, "+" e os dígitos. */
export function formatarNumero(digitos: string): string {
  const m13 = /^55([1-9]{2})([0-9]{5})([0-9]{4})$/.exec(digitos);
  if (m13) return `+55 ${m13[1]} ${m13[2]}-${m13[3]}`;
  const m12 = /^55([1-9]{2})([0-9]{4})([0-9]{4})$/.exec(digitos);
  if (m12) return `+55 ${m12[1]} ${m12[2]}-${m12[3]}`;
  return `+${digitos}`;
}

/**
 * O número da linha digitado no formulário (seção 9.1): o mesmo de discar, porque a linha é
 * brasileira. null = "O número precisa estar no formato +55 DDD número.".
 */
export function numeroDaLinha(texto: string): { digitos: string; discavel: string } | null {
  const r = numeroParaDiscar(texto);
  return r.ok ? { digitos: r.digitos, discavel: r.discavel } : null;
}
