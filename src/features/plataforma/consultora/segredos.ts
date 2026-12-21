// O filtro de segredo do texto livre da ajuda do onboarding (spec,
// seção 4): quem trava na chave costuma colar a chave na pergunta. O que parece chave vira
// "[chave apagada]" antes de ir ao modelo. Erra para o lado de apagar: uma palavra comprida sem
// espaço some junto, e a resposta não perde nada com isso. Puro.

export const CHAVE_APAGADA = "[chave apagada]";

// UUID (o token de instância da Evolution v2, o id de projeto): 8-4-4-4-12, maiúsculo ou não
const UUID = /\b[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}\b/gi;
// prefixos conhecidos (OpenAI, Anthropic, OpenRouter, Stripe, Meta, Google, GitHub, Slack,
// ElevenLabs), com o que vem colado
const PREFIXOS = /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{8,}|\bEAA[A-Za-z0-9]{20,}|\bAIza[0-9A-Za-z_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abpr]-[A-Za-z0-9-]{10,}/g;
// um bloco longo de letras e algarismos (com _ e -), que tenha os dois: palavra comum não tem
// algarismo, e número comprido (telefone, CNPJ) não tem letra
const BLOCO = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{24,}(?![A-Za-z0-9_-])/g;

// o valor depois de um rótulo de segredo: a chave global curta e sem cara de chave ("apikey: nina2024",
// "senha = minhasenha") só se reconhece pelo rótulo. O rótulo pode vir entre aspas, como no JSON
// ({"password": "lua azul"}). Com ":" ou "=", entre aspas, tudo o que está dentro, de qualquer
// tamanho, com espaço ou não (Senha="lua azul"); com "=", qualquer valor, até só de símbolos
// (senha=!!!); com ":", a partir de 4, o que tem cara de segredo ou fecha a frase ("Chave global:
// evolucao.", e não "Chave: onde encontro?" nem "Chave: usar?"); com "é", só o que tem algarismo e
// 6 ou mais caracteres, entre aspas ou não ("a chave é global?" e "a senha é “casa verde”" ficam;
// "a senha é “casa verde7”" sai)
const ROTULO = String.raw`\b(api[\s_-]?key|authentication_api_key|chave(?:\s+(?:global|da\s+api|de\s+api|da\s+inst[âa]ncia))?|token|senha|password|secret|segredo)`;
// as aspas que abrem e as que fecham, inclusive as tipográficas (o celular e o Word trocam as retas
// por elas). O apóstrofo (reto ou tipográfico) entre duas letras ou algarismos não fecha ("d'água"),
// nem a aspa escapada com barra, como no JSON ("casa \"verde\"7"). O valor pode ter quebra de linha
const PARES_DE_ASPAS: readonly (readonly [string, string])[] = [
  ['"', '"'],
  ["'", "'"],
  ["`", "`"],
  ["\u201c", "\u201d"],
  ["\u201e", "\u201c"],
  ["\u2018", "\u2019"],
  ["\u00ab", "\u00bb"],
];
const APOSTROFOS = new Set(["'", "\u2019"]);
const re = (c: string) => c.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
const ENTRE_ASPAS = PARES_DE_ASPAS.map(([a, f]) =>
  APOSTROFOS.has(f)
    ? `${re(a)}((?:\\\\[\\s\\S]|[^${re(f)}\\\\]|(?<=[\\p{L}\\p{N}])${re(f)}(?=[\\p{L}\\p{N}]))+)${re(f)}`
    : `${re(a)}((?:\\\\[\\s\\S]|[^${re(f)}\\\\])+)${re(f)}`,
).join("|");
const ABERTURAS = `[${PARES_DE_ASPAS.map(([a]) => re(a)).join("")}]`;
// a aspa que fecha o rótulo no JSON ("password": ...)
const FECHAMENTOS = `[${[...new Set(PARES_DE_ASPAS.map(([, f]) => re(f)))].join("")}]`;
// o marcador colado a mais texto é um valor ("[chave apagada]verde"): entra inteiro
const MARCADOR = String.raw`\[chave apagada\]\S*`;
// grupos: 1 o rótulo, 2 o sinal; um por par de aspas, com o valor fechado pela aspa do mesmo par; e
// o último, o valor sem aspas, até o espaço (uma aspa aberta e não fechada fica de fora dele)
const ROTULO_SINAL = new RegExp(`${ROTULO}${FECHAMENTOS}?(\\s*[:=]\\s*)(?:${ENTRE_ASPAS}|${ABERTURAS}?(${MARCADOR}|\\S+))`, "giu");
// os mesmos grupos, com "é" no lugar do sinal; sem aspas, só o valor que tem algarismo
const ROTULO_E = new RegExp(`${ROTULO}(\\s+(?:é|eh)\\s+)(?:${ENTRE_ASPAS}|(${MARCADOR}|[^\\s"'\`]*\\d[^\\s"'\`]*))`, "giu");

function temLetraEAlgarismo(texto: string): boolean {
  return /[A-Za-z]/.test(texto) && /\d/.test(texto);
}

/**
 * O valor depois de "chave:" é segredo, e não o começo de uma pergunta ("Chave: Onde encontro?",
 * "Chave: usar?"): tem 4 ou mais caracteres e tem algarismo, símbolo, maiúscula no meio da palavra
 * ou é muito comprido, ou então fecha a frase (vem no fim, ou antes de vírgula, ponto e vírgula,
 * ponto). Interrogação e exclamação não fecham: são pergunta. Uma senha só de letras no meio de uma
 * frase escapa daqui; a tela apaga o valor exato do campo de senha (segredosNaTela).
 */
function pareceValor(valor: string, depois: string): boolean {
  const limpo = valor.replace(/[?!.,;:]+$/, "");
  if (limpo.length < 4) return false;
  const pergunta = /[?!]/.test(valor.slice(limpo.length));
  if (!pergunta && (limpo !== valor || /^\s*($|[\n,;)]|\.(\s|$))/.test(depois))) return true;
  return /\d/.test(limpo) || /[-_.+/=@#$%&*!]/.test(limpo) || /\p{Lu}/u.test(limpo.slice(1)) || limpo.length >= 20;
}

/**
 * Troca o valor do fim de `m` (sem aspas) por CHAVE_APAGADA, deixando a pontuação que fecha a frase.
 * Só o marcador sozinho (a tela filtra e o servidor filtra de novo) fica como está: um valor que só
 * começa parecido ("[chave verde]") ou que tem mais texto colado ("[chave apagada]verde") sai.
 */
function trocarValor(m: string, valor: string): string {
  const fim = valor.match(/[?!.,;:]+$/)?.[0] ?? "";
  // só pontuação ("senha=!!!"): o valor inteiro é o segredo
  const sobra = fim.length < valor.length ? fim : "";
  if (valor.slice(0, valor.length - sobra.length) === CHAVE_APAGADA) return m;
  return `${m.slice(0, m.length - valor.length)}${CHAVE_APAGADA}${sobra}`;
}

/** Troca o valor entre aspas no fim de `m` (a aspa que fecha é o último caractere). */
function trocarEntreAspas(m: string, valor: string): string {
  return valor === CHAVE_APAGADA ? m : `${m.slice(0, m.length - valor.length - 1)}${CHAVE_APAGADA}${m.slice(-1)}`;
}

/** Os grupos de ROTULO_SINAL e ROTULO_E: o sinal, o valor entre aspas (se houver) e o sem aspas. */
function lerGrupos(args: unknown[]): { si: string; entre: string | undefined; solto: string; depois: string } {
  // (rótulo, sinal, um valor por par de aspas, o valor sem aspas, posição, texto)
  const todo = args[args.length - 1] as string;
  const onde = args[args.length - 2] as number;
  const valores = args.slice(2, -2) as (string | undefined)[];
  return {
    si: args[1] as string,
    entre: valores.slice(0, -1).find((v) => v !== undefined),
    solto: valores[valores.length - 1] ?? "",
    depois: todo.slice(onde),
  };
}

function apagarDepoisDoRotulo(texto: string): string {
  return texto
    .replace(ROTULO_SINAL, (m: string, ...args: unknown[]) => {
      const { si, entre, solto: v, depois } = lerGrupos(args);
      if (entre !== undefined) return trocarEntreAspas(m, entre);
      const comMarcador = v.toLowerCase().startsWith(CHAVE_APAGADA);
      return si.includes("=") || comMarcador || pareceValor(v, depois.slice(m.length)) ? trocarValor(m, v) : m;
    })
    .replace(ROTULO_E, (m: string, ...args: unknown[]) => {
      const { entre, solto } = lerGrupos(args);
      if (entre !== undefined) return entre.length >= 6 && /\d/.test(entre) ? trocarEntreAspas(m, entre) : m;
      return solto.length >= 6 ? trocarValor(m, solto) : m;
    });
}

export function filtrarSegredos(texto: string): string {
  return apagarDepoisDoRotulo(texto)
    .replace(PREFIXOS, CHAVE_APAGADA)
    .replace(UUID, CHAVE_APAGADA)
    .replace(BLOCO, (m) => (temLetraEAlgarismo(m) ? CHAVE_APAGADA : m));
}
