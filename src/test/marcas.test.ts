import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// As duas marcas (src/canal.ts). O código e as regras de CSS são os mesmos; a marca entra só por token.
// Este teste lê a folha do app como o build lê (os @import de src/styles.css, fora de comentário), monta
// o que vale no <html> de cada marca (a cascata das camadas e dos seletores) e resolve as cadeias de
// var(). Confere que toda variável de CSS que a Nina usa tem valor válido na VIA e no Subido (sem ciclo,
// sem nome que falta, sem palavra que esvazia o valor), e que cada valor que é marca (cor, raio,
// movimento, material, foco) foi decidido para o Subido no arquivo dele (src/styles/marcas/subido.css),
// ou está em HERDA_DA_VIA, com o motivo de valer igual nas duas. O CSS não distingue maiúsculas nos nomes
// de função e de at-rule (VAR(), @IMPORT): o leitor também não.
//
// O leitor é uma aproximação do navegador. Antes de uma versão, a conferência da bancada
// (conferir-css.mjs, no LEIA-ME dela) lê os valores calculados do CSS compilado num Chromium.

const SRC = path.resolve(__dirname, "..");
const DS = path.join(SRC, "design-system", "via");
const rel = (caminho: string) => path.relative(SRC, caminho).split(path.sep).join("/");
const ler = (caminho: string) => readFileSync(caminho, "utf-8");
const semComentario = (texto: string) => texto.replace(/\/\*[\s\S]*?\*\//g, "");

const ENTRADA = path.join(SRC, "styles.css");
const TOKENS_VIA = path.join(DS, "styles", "tokens.css");
const PONTE = path.join(SRC, "styles", "subido.css");
const ARQUIVO_SUBIDO = path.join(SRC, "styles", "marcas", "subido.css");
const SELETOR_SUBIDO = ':root[data-marca="subido"]';

/** O <html> de cada marca, no tema claro (o Subido não tem escuro; o escuro da VIA não muda). */
const HTML = {
  via: { "data-marca": "via", "data-theme": "light" },
  subido: { "data-marca": "subido", "data-theme": "light" },
} as const;
type NomeDaMarca = keyof typeof HTML;
const MARCAS = Object.keys(HTML) as NomeDaMarca[];

/**
 * Valores que valem igual no Subido, e por quê. Prefixo termina em "*". Token novo que é marca (cor,
 * forma, movimento) se decide no arquivo do Subido; aqui só entra o que é igual por escolha.
 */
const HERDA_DA_VIA: Record<string, string> = {
  "--via-space-*": "a escala de espaço acompanha a tipografia, que é a Geist nas duas marcas",
  "--via-fs-*": "a escala de tipo da Geist, a fonte das duas marcas",
  "--via-fw-*": "os pesos da Geist, a fonte das duas marcas",
  "--via-lh-*": "a entrelinha da escala da Geist",
  "--via-ls-*": "o espaçamento entre letras da Geist",
  "--via-font": "a Geist, a fonte das duas marcas (kit do Subido)",
  "--via-font-display": "a Geist, a fonte das duas marcas (kit do Subido)",
  "--via-font-mono": "a Geist Mono, a mono das duas marcas (kit do Subido)",
  "--via-z-*": "a pilha das camadas é a das peças da VIA, que as duas marcas usam",
  "--via-content": "a largura máxima de leitura não é marca",
  "--via-rim-mask": "a máscara técnica do aro do vidro, sem cor",
  "--via-white": "o branco é o mesmo",
  "--via-black": "o preto é o mesmo",
  "--via-gray-100": "o neutro do kit do Subido é o da VIA",
  "--via-gray-400": "o neutro do kit do Subido é o da VIA",
  "--via-gray-500": "o neutro do kit do Subido é o da VIA",
  "--via-gray-700": "o neutro do kit do Subido é o da VIA",
  "--sb-grafite": "o fundo escuro do logo de terceiro que só funciona no escuro: o mesmo nas duas",
  // só as classes utilitárias da VIA (tokens.css), que a Nina não usa (CLASSES_SEM_USO, abaixo)
  "--via-mesh-light": "só a classe .via-mesh-light",
  "--via-mesh-navy": "só a classe .via-mesh-navy",
  "--via-noise": "só a classe .via-noise",
  "--via-shadow-glass-dark": "só a classe .via-glass-dark",
  "--via-lens-blur": "só a classe .via-glass--lens",
};

/** As classes utilitárias da VIA cujos tokens o Subido herda sem decidir: a Nina não pode usar. */
const CLASSES_SEM_USO = [
  "via-mesh-light",
  "via-mesh-navy",
  "via-noise",
  "via-glass-dark",
  "via-glass--lens",
  "via-lens-on",
];

/** Nomes que só o Subido declara (a VIA usa a reserva do var()), e por quê. */
const SO_DO_SUBIDO: Record<string, string> = {
  "--subido-blue": 'o azul do "AI" do logo (kit do Subido); a VIA não tem',
  "--sb-nina-traco":
    "o traço do check e o vão das contas da Nina; na VIA, a cor do ponto (a reserva)",
  "--sb-nina-ponto-invertido":
    "o ponto da Nina onde o símbolo inverte (áudio da equipe, decisão no Kanban); na VIA, o navy do fundo",
  "--sb-lado-pe-quebra": "o logo do Subido desce para a linha de baixo do rodapé; na VIA, nowrap",
  "--sb-lado-pe-recuo": "na linha de baixo, o logo alinha com o ícone do status; na VIA, 0",
  "--sb-figurinha-fundo": "a figurinha de exemplo do Chat; na VIA, a cor fixa dela (a reserva)",
  "--sb-figurinha-ponto": "a figurinha de exemplo do Chat; na VIA, a cor fixa dela (a reserva)",
};

/**
 * Variáveis que um arquivo usa sem valor no <html> e sem que nenhum arquivo perto dele as escreva (o
 * próprio arquivo, ou uma peça ligada a ele por import, na mesma pasta), e por quê. Prefixo termina em "*".
 */
const LOCAIS_DE_FORA: Record<string, string> = {
  "--radix-*": "a Radix escreve no elemento, em tempo de execução (as peças do shadcn)",
};

// ---------- O CSS: blocos, declarações e a folha do app ----------

type Bloco = { seletor: string; corpo: string; dentro: string[] };

/** Os blocos de regra de um CSS, com o seletor e as at-rules em volta (o @media, o @layer). */
function blocos(css: string): Bloco[] {
  const saida: Bloco[] = [];
  const pilha: string[] = [];
  let inicio = 0;
  for (let i = 0; i < css.length; i++) {
    const letra = css[i];
    if (letra === "{") {
      // aspas simples ou duplas no seletor dão no mesmo
      pilha.push(css.slice(inicio, i).trim().replace(/\s+/g, " ").replace(/'/g, '"'));
      inicio = i + 1;
    } else if (letra === "}") {
      const seletor = pilha.pop();
      if (seletor !== undefined && !seletor.startsWith("@")) {
        saida.push({ seletor, corpo: css.slice(inicio, i), dentro: [...pilha] });
      }
      inicio = i + 1;
    } else if (letra === ";" && (pilha.length === 0 || pilha[pilha.length - 1]!.startsWith("@"))) {
      inicio = i + 1;
    }
  }
  return saida;
}

/** As variáveis declaradas num bloco, com o valor (espaços normalizados; o vazio também vale). */
function declaracoes(corpo: string): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const m of `${corpo};`.matchAll(/(--[\w-]+)\s*:([^;]*);/g)) {
    mapa.set(m[1]!, m[2]!.replace(/\s+/g, " ").trim());
  }
  return mapa;
}

/** O que os blocos de topo com este seletor declaram, o último valor vencendo. */
function raiz(css: string, seletor: string): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const b of blocos(css)) {
    if (b.seletor === seletor && b.dentro.length === 0)
      for (const [k, v] of declaracoes(b.corpo)) mapa.set(k, v);
  }
  return mapa;
}

type Folha = { caminho: string; camada: string | null; condicao: string | null };

/** A camada de um @import (o que vem depois do endereço): layer(nome), layer sozinho (anônima) ou nenhuma. */
function camadaDoImport(cauda: string): string | null | undefined {
  const nome = /\blayer\s*\(\s*([\w-]+)\s*\)/i.exec(cauda);
  if (nome) return nome[1]!;
  return /\blayer\b(?!\s*\()/i.test(cauda) ? "<anônima>" : undefined;
}

/**
 * A condição de um @import: o que sobra tirando a camada (uma media query, um supports()). Folha com
 * condição não vale sempre na tela: com "print", a marca só vale na impressão.
 */
function condicaoDoImport(cauda: string): string | null {
  const resto = cauda
    .replace(/\blayer\s*\(\s*[\w-]+\s*\)/gi, "")
    .replace(/\blayer\b/gi, "")
    .trim();
  return resto === "" ? null : resto;
}

/**
 * As folhas que a entrada carrega, na ordem da cascata (o que um arquivo importa vem antes dele), com a
 * camada e a condição do @import. Só os @import fora de comentário, e só os do projeto (o Tailwind não
 * traz token).
 */
function folhasDe(
  caminho: string,
  camada: string | null = null,
  condicao: string | null = null,
  vistas = new Set<string>(),
): Folha[] {
  if (vistas.has(caminho)) return [];
  vistas.add(caminho);
  const saida: Folha[] = [];
  const texto = semComentario(ler(caminho));
  for (const m of texto.matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?([^;]*);/gi)) {
    if (!m[1]!.startsWith(".")) continue;
    const destino = path.resolve(path.dirname(caminho), m[1]!);
    const propria = condicaoDoImport(m[2]!);
    const junta = [condicao, propria].filter(Boolean).join(" e ") || null;
    saida.push(...folhasDe(destino, camadaDoImport(m[2]!) ?? camada, junta, vistas));
  }
  saida.push({ caminho, camada, condicao });
  return saida;
}

const FOLHAS = folhasDe(ENTRADA);
/** A ordem das camadas (o @layer da entrada); declaração fora de camada vence todas. */
const CAMADAS = (/@layer\s+([\w\s,-]+);/i.exec(semComentario(ler(ENTRADA)))?.[1] ?? "")
  .split(",")
  .map((c) => c.trim())
  .filter(Boolean);

/** Separa uma lista de seletores pelas vírgulas de fora de parênteses. */
function seletores(lista: string): string[] {
  const saida: string[] = [];
  let fundo = 0;
  let inicio = 0;
  for (let i = 0; i < lista.length; i++) {
    if (lista[i] === "(") fundo++;
    else if (lista[i] === ")") fundo--;
    else if (lista[i] === "," && fundo === 0) {
      saida.push(lista.slice(inicio, i).trim());
      inicio = i + 1;
    }
  }
  saida.push(lista.slice(inicio).trim());
  return saida;
}

/** A especificidade com que o seletor pega o <html> com estes atributos, ou null se não pega. */
function noHtml(seletor: string, atributos: Record<string, string>): number | null {
  let resto = seletor;
  let peso = 0;
  const comeco = /^(:root|html)/i.exec(resto);
  if (comeco) {
    peso += comeco[1]!.toLowerCase() === ":root" ? 10 : 1;
    resto = resto.slice(comeco[1]!.length);
  } else if (!resto.startsWith("[")) return null;
  while (resto) {
    const m = /^\[([\w-]+)(?:="([^"]*)")?\]/.exec(resto);
    if (!m) return null;
    const atributo = m[1]!.toLowerCase();
    if (!(atributo in atributos) || (m[2] !== undefined && atributos[atributo] !== m[2]))
      return null;
    peso += 10;
    resto = resto.slice(m[0].length);
  }
  return peso;
}

type Declaracao = { valor: string; arquivo: string; peso: [number, number, number] };

/** O que vale no <html> da marca: a declaração que vence a cascata, para cada variável. */
function noHtmlDa(marca: NomeDaMarca): Map<string, Declaracao> {
  const vale = new Map<string, Declaracao>();
  let ordem = 0;
  const vence = (a: Declaracao["peso"], b: Declaracao["peso"]) =>
    a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];
  for (const folha of FOLHAS) {
    // folha de @import com condição não vale sempre na tela (o primeiro teste a recusa)
    if (folha.condicao !== null) continue;
    const texto = semComentario(ler(folha.caminho));
    // o @theme do Tailwind vira variável do :root, na camada theme
    const tema = [...texto.matchAll(/@theme\b[^{]*\{([^{}]*)\}/gi)].map((m) => ({
      seletor: ":root",
      corpo: m[1]!,
      dentro: ["@layer theme"],
    }));
    for (const b of [...tema, ...blocos(texto)]) {
      // @media e companhia são preferências desligadas por padrão (o teste da acessibilidade, abaixo)
      if (b.dentro.some((d) => !/^@layer\b/i.test(d))) continue;
      const camada = folha.camada ?? /^@layer\s+([\w-]+)/i.exec(b.dentro.at(-1) ?? "")?.[1] ?? null;
      // camada fora da lista do @layer (ou anônima) entra depois das declaradas, abaixo do que não tem camada
      const nivel =
        camada === null
          ? CAMADAS.length
          : CAMADAS.includes(camada)
            ? CAMADAS.indexOf(camada)
            : CAMADAS.length - 0.5;
      const pesos = seletores(b.seletor)
        .map((s) => noHtml(s, HTML[marca]))
        .filter((p) => p !== null);
      if (pesos.length === 0) continue;
      for (const [nome, valor] of declaracoes(b.corpo)) {
        const nova: Declaracao = {
          valor,
          arquivo: folha.caminho,
          peso: [nivel, Math.max(...pesos), ordem++],
        };
        const atual = vale.get(nome);
        if (!atual || vence(nova.peso, atual.peso)) vale.set(nome, nova);
      }
    }
  }
  return vale;
}

const NO_HTML: Record<NomeDaMarca, Map<string, Declaracao>> = {
  via: noHtmlDa("via"),
  subido: noHtmlDa("subido"),
};

type Resolvido = { valor: string } | { erro: string };
type Valores = ReadonlyMap<string, { valor: string }>;

/**
 * Palavras que, no valor de uma variável, a deixam sem valor no <html> (o var() dela cai na reserva, ou a
 * propriedade fica inválida): initial, inherit e unset (no :root não há de quem herdar), revert, e o
 * valor vazio. O revert-layer devolve o valor da camada de baixo: no Subido, o da VIA.
 */
const ESVAZIA = /^(?:initial|inherit|unset|revert|revert-layer)?$/i;

/** O valor computado da variável num <html>: os var() trocados, como o navegador faz. */
function resolverEm(valores: Valores, nome: string, caminho: string[] = []): Resolvido {
  if (caminho.includes(nome)) return { erro: `ciclo: ${[...caminho, nome].join(" → ")}` };
  const d = valores.get(nome);
  if (!d) return { erro: `${nome} sem valor` };
  const puro = d.valor.replace(/!\s*important\s*$/i, "").trim();
  if (ESVAZIA.test(puro)) return { erro: `${nome} vale "${puro}", que deixa o token sem valor` };
  return substituirEm(valores, d.valor, [...caminho, nome]);
}

const resolver = (nome: string, marca: NomeDaMarca) => resolverEm(NO_HTML[marca], nome);

/** As cores com nome do CSS e as cores do sistema (as palavras que valem como cor). */
const PALAVRAS_DE_COR = new Set(
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown
  burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan
  darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid
  darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet
  deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro
  ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki
  lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow
  lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray
  lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine
  mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise
  mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab
  orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru
  pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown
  seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan
  teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen
  transparent currentcolor
  accentcolor accentcolortext activetext buttonborder buttonface buttontext canvas canvastext field
  fieldtext graytext highlight highlighttext linktext mark marktext selecteditem selecteditemtext
  visitedtext`.split(/\s+/),
);
/** As funções de cor cujos argumentos são só números (com unidade ou %) e none. */
const DE_NUMEROS = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)$/;
const NUMERO = /^(?:[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:%|deg|rad|grad|turn)?|none)$/;

/**
 * Um valor que é uma cor, depois de trocados os var(). Tolerante, não um verificador da gramática: aceita
 * uma palavra de cor (nome do CSS ou cor do sistema), um hex de 3, 4, 6 ou 8 dígitos, ou uma função de
 * cor conhecida com argumento, e o valor inteiro tem de ser essa cor (um valor só). Nas funções de
 * números (rgb, hsl, hwb, lab, lch e as variantes), cada argumento tem de ser um número, uma porcentagem,
 * um ângulo ou none. **Não confere** quantos argumentos vêm nem a faixa deles, nem o que vai dentro de
 * color(), color-mix() e light-dark(): isso fica com a conferência do CSS compilado no navegador
 * (conferir-css.mjs, só nas amostras dela) e com as fotos da bancada.
 */
function eCor(valor: string): boolean {
  const v = valor.trim().toLowerCase();
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(v)) return true;
  if (/^[a-z]+$/.test(v)) return PALAVRAS_DE_COR.has(v);
  const m = /^([a-z-]+)\((.*)\)$/s.exec(v);
  if (!m || !(DE_NUMEROS.test(m[1]!) || ["color", "color-mix", "light-dark"].includes(m[1]!)))
    return false;
  // um valor só: o ")" do fim é o que fecha a função ("rgb(1 2 3) rgb(4 5 6)" são dois)
  let fundo = 0;
  for (let i = m[1]!.length; i < v.length; i++) {
    if (v[i] === "(") fundo++;
    else if (v[i] === ")" && --fundo === 0 && i < v.length - 1) return false;
  }
  const dentro = m[2]!.trim();
  if (fundo !== 0 || dentro === "") return false;
  return (
    !DE_NUMEROS.test(m[1]!) ||
    dentro
      .split(/[\s,/]+/)
      .filter(Boolean)
      .every((x) => NUMERO.test(x))
  );
}

function substituirEm(valores: Valores, valor: string, caminho: string[]): Resolvido {
  let saida = "";
  let i = 0;
  for (;;) {
    // o nome da função não distingue maiúsculas (VAR() é var())
    const achado = valor.slice(i).search(/var\(/i);
    const k = achado < 0 ? -1 : i + achado;
    if (k < 0) return { valor: saida + valor.slice(i) };
    saida += valor.slice(i, k);
    let fundo = 1;
    let fim = k + 4;
    let virgula = -1;
    for (; fim < valor.length && fundo > 0; fim++) {
      if (valor[fim] === "(") fundo++;
      else if (valor[fim] === ")") fundo--;
      else if (valor[fim] === "," && fundo === 1 && virgula < 0) virgula = fim;
    }
    const nome = valor.slice(k + 4, virgula < 0 ? fim - 1 : virgula).trim();
    const reserva = virgula < 0 ? undefined : valor.slice(virgula + 1, fim - 1).trim();
    const r = resolverEm(valores, nome, caminho);
    // um ciclo invalida a cadeia inteira, com ou sem reserva
    if ("erro" in r && (reserva === undefined || r.erro.startsWith("ciclo"))) return r;
    const parte = "erro" in r ? substituirEm(valores, reserva!, caminho) : r;
    if ("erro" in parte) return parte;
    saida += parte.valor;
    i = fim;
  }
}

const herdaDe = (chave: string, nome: string) =>
  chave.endsWith("*") ? nome.startsWith(chave.slice(0, -1)) : nome === chave;

function motivo(lista: Record<string, string>, nome: string): string | undefined {
  const chave = Object.keys(lista).find((c) => herdaDe(c, nome));
  return chave === undefined ? undefined : lista[chave];
}

const cssSubido = semComentario(ler(ARQUIVO_SUBIDO));
const tokensVia = semComentario(ler(TOKENS_VIA));
const doSubido = raiz(cssSubido, SELETOR_SUBIDO);

// ---------- O que a Nina usa: as folhas e telas dela, e as peças da VIA que ela importa ----------

function arquivos(pasta: string, filtro: (nome: string) => boolean): string[] {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = path.join(pasta, nome);
    if (caminho === DS || caminho === ARQUIVO_SUBIDO) return [];
    if (statSync(caminho).isDirectory()) return arquivos(caminho, filtro);
    return filtro(nome) && !/\.(test|spec)\./.test(nome) ? [caminho] : [];
  });
}

/** Resolve um import para um arquivo de src/, ou undefined (pacote, asset ou fora de src). */
function resolverImport(de: string, alvo: string): string | undefined {
  const limpo = alvo.replace(/\?.*$/, "");
  let base: string;
  if (limpo.startsWith("@/")) base = path.join(SRC, limpo.slice(2));
  else if (limpo.startsWith(".")) base = path.resolve(path.dirname(de), limpo);
  else return undefined;
  for (const fim of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) {
    const caminho = base + fim;
    if (existsSync(caminho) && statSync(caminho).isFile()) return caminho;
  }
  return undefined;
}

function importsDe(caminho: string): string[] {
  const texto = ler(caminho);
  const alvos = caminho.endsWith(".css")
    ? [...semComentario(texto).matchAll(/@import\s+(?:url\()?["']([^"']+)["']/gi)].map((m) => m[1]!)
    : [...texto.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?["']([^"']+)["']/g)].map(
        (m) => m[1]!,
      );
  return alvos.flatMap((alvo) => resolverImport(caminho, alvo) ?? []);
}

const DA_NINA = [
  ...arquivos(SRC, (nome) => nome.endsWith(".css")),
  ...arquivos(SRC, (nome) => /\.tsx?$/.test(nome)).filter((c) => !rel(c).startsWith("test/")),
];

/** As peças da VIA que a Nina carrega: o que ela importa de design-system/via, e o que isso importa. */
function pecasDaVia(): string[] {
  const vistos = new Set<string>();
  const fila = DA_NINA.flatMap(importsDe).filter((c) => c.startsWith(DS + path.sep));
  while (fila.length > 0) {
    const caminho = fila.pop()!;
    if (vistos.has(caminho) || !/\.(css|tsx?)$/.test(caminho)) continue;
    vistos.add(caminho);
    fila.push(...importsDe(caminho).filter((c) => c.startsWith(DS + path.sep)));
  }
  return [...vistos].sort();
}

const PECAS = pecasDaVia();
const LIDOS = [...DA_NINA, ...PECAS];

type Uso = { nome: string; onde: string; comReserva: boolean };

/** Todo var() das folhas, telas e peças, de qualquer prefixo. */
const USOS: Uso[] = LIDOS.flatMap((caminho) => {
  const texto = caminho.endsWith(".css") ? semComentario(ler(caminho)) : ler(caminho);
  return [...texto.matchAll(/var\(\s*(--[\w-]+)\s*([,)])/gi)].map((m) => ({
    nome: m[1]!,
    onde: caminho,
    comReserva: m[2] === ",",
  }));
});

const pegaOHtml = (seletor: string) =>
  seletores(seletor).some((s) => MARCAS.some((m) => noHtml(s, HTML[m]) !== null));

/**
 * As variáveis que um arquivo escreve num elemento: no CSS, em bloco que não é o do <html> (o do <html> é
 * token, e vale para todos); no código, no style de um componente ou num setProperty.
 */
function escritasEm(caminho: string): Set<string> {
  const texto = ler(caminho);
  return new Set(
    caminho.endsWith(".css")
      ? blocos(semComentario(texto))
          .filter((b) => !pegaOHtml(b.seletor))
          .flatMap((b) => [...declaracoes(b.corpo).keys()])
      : [...texto.matchAll(/["'`](--[\w-]+)["'`](?:\s+as\s+[\w.<>]+)?\s*[:,\]]/g)].map(
          (m) => m[1]!,
        ),
  );
}

/** As ligações por import, nos dois sentidos, entre arquivos da mesma pasta. */
const VIZINHOS = new Map<string, Set<string>>();
for (const caminho of LIDOS)
  for (const alvo of importsDe(caminho)) {
    if (path.dirname(alvo) !== path.dirname(caminho)) continue;
    for (const [de, para] of [
      [caminho, alvo],
      [alvo, caminho],
    ] as const)
      VIZINHOS.set(de, (VIZINHOS.get(de) ?? new Set()).add(para));
  }

/**
 * A variável é escrita perto do uso: no próprio arquivo ou numa peça ligada a ele por import, na mesma
 * pasta (o componente, o CSS dele, o arquivo de estilos que junta os módulos, a tela que monta a peça).
 * Escrita numa outra tela não conta: lá ela não chega.
 */
function escritaPerto(nome: string, caminho: string): boolean {
  const vistos = new Set([caminho]);
  const fila = [caminho];
  while (fila.length > 0) {
    const atual = fila.pop()!;
    if (escritasEm(atual).has(nome)) return true;
    for (const v of VIZINHOS.get(atual) ?? []) {
      if (vistos.has(v)) continue;
      vistos.add(v);
      fila.push(v);
    }
  }
  return false;
}

const temValor = (nome: string) => MARCAS.every((m) => NO_HTML[m].has(nome));

/** Tudo o que se alcança num <html> a partir destes nomes, seguindo os var() dos valores. */
function alcancadosEm(valores: Valores, nomes: string[]): Set<string> {
  const vistos = new Set<string>();
  const fila = [...nomes];
  while (fila.length > 0) {
    const nome = fila.pop()!;
    // nome sem valor só chega aqui por um var() com reserva (sem reserva, o teste dos usos acusa)
    if (vistos.has(nome) || !valores.has(nome)) continue;
    vistos.add(nome);
    for (const m of valores.get(nome)!.valor.matchAll(/var\(\s*(--[\w-]+)/gi)) fila.push(m[1]!);
  }
  return vistos;
}

/** O que se alcança no <html> do Subido a partir dos nomes que a Nina usa. */
const ALCANCADOS = alcancadosEm(
  NO_HTML.subido,
  USOS.map((u) => u.nome),
);
const COR_CRUA = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i;

/** Valor que é decisão de marca: literal (cor, medida, tempo) e não só uma conta de outros tokens. */
function eMarca(valor: string): boolean {
  return !/var\(/i.test(valor) || COR_CRUA.test(valor);
}

/**
 * Os valores de marca que o Subido alcança sem decidir no arquivo dele. A ponte é o vocabulário das telas:
 * o que ela fixa sem cor (medida, curva, a escala de tipo da Nina) vale nas duas por escolha, porque as
 * interações são as da VIA (decisão de 10/12/2026); cor fixa na ponte precisa de motivo, como as outras.
 */
const NAO_DECIDIDOS = [...ALCANCADOS].filter((nome) => {
  const d = NO_HTML.subido.get(nome)!;
  if (d.arquivo === ARQUIVO_SUBIDO || !eMarca(d.valor)) return false;
  return d.arquivo !== PONTE || COR_CRUA.test(d.valor);
});

// O leitor de CSS deste teste, com casos montados: as armadilhas que já enganaram ele.
describe("o leitor de CSS do teste", () => {
  const valores = (o: Record<string, string>) =>
    new Map(Object.entries(o).map(([k, valor]) => [k, { valor }]));

  it("@import com condição não vale sempre; a camada não é condição", () => {
    expect(condicaoDoImport(" print")).toBe("print");
    expect(condicaoDoImport(" screen and (min-width: 900px)")).toBe(
      "screen and (min-width: 900px)",
    );
    expect(condicaoDoImport(" layer(via) supports(display: grid)")).toBe("supports(display: grid)");
    expect(condicaoDoImport(" layer(via)")).toBeNull();
    expect(condicaoDoImport(" LAYER")).toBeNull();
    expect(condicaoDoImport("")).toBeNull();
    expect(camadaDoImport(" layer(via)")).toBe("via");
    expect(camadaDoImport(" layer")).toBe("<anônima>");
    expect(camadaDoImport(" print")).toBeUndefined();
  });

  it("palavra que esvazia o valor é erro, em maiúscula ou com !important", () => {
    for (const v of [
      "initial",
      "inherit",
      "unset",
      "revert",
      "revert-layer",
      "",
      "INITIAL",
      "initial !important",
    ])
      expect(
        resolverEm(valores({ "--a": "var(--b)", "--b": v }), "--a"),
        JSON.stringify(v),
      ).toHaveProperty("erro");
    expect(resolverEm(valores({ "--a": "initial-letter" }), "--a")).toEqual({
      valor: "initial-letter",
    });
  });

  it("VAR() é var(): o ciclo em maiúsculas é ciclo, e a troca acontece", () => {
    const r = resolverEm(valores({ "--a": "VAR(--b)", "--b": "Var(--a, red)" }), "--a");
    expect(r).toEqual({ erro: "ciclo: --a → --b → --a" });
    expect(resolverEm(valores({ "--a": "VAR(--b)", "--b": "#0b91f8" }), "--a")).toEqual({
      valor: "#0b91f8",
    });
  });

  it("reserva válida para um nome que não existe vale a reserva, e não derruba nada", () => {
    const v = valores({ "--a": "var(--nao-existe, #fff)", "--c": "var(--nao-existe)" });
    expect(resolverEm(v, "--a")).toEqual({ valor: "#fff" });
    expect(resolverEm(v, "--c")).toEqual({ erro: "--nao-existe sem valor" });
    expect([...alcancadosEm(v, ["--a"])]).toEqual(["--a"]);
  });

  it("reconhece uma cor, e não confunde medida, sombra, borda ou valor quebrado com cor", () => {
    for (const cor of [
      "#8a93a6",
      "#fff",
      "#fff8",
      "#0e153180",
      "rgb(255 255 255 / 0.5)",
      "rgba(10, 31, 59, 0.05)",
      "hsl(210deg 40% 50%)",
      "oklch(0.7 0.1 250 / none)",
      "color-mix(in srgb, #0e1531 10%, transparent)",
      "light-dark(#fff, #000)",
      "transparent",
      "currentColor",
      "rebeccapurple",
      "CanvasText",
    ])
      expect(eCor(cor), cor).toBe(true);
    for (const outro of [
      "24px",
      "0 2px 6px rgba(10, 31, 59, 0.05)",
      "1px solid #000",
      "initial",
      "batata",
      "#12345",
      "#1234567",
      "rgb(batata)",
      "rgb()",
      "rgb(1 2 3) rgb(4 5 6)",
      "rgb(1 2 3",
      "linear-gradient(#fff, #000)",
    ])
      expect(eCor(outro), outro).toBe(false);
    const v = valores({ "--a": "var(--nao-existe, rebeccapurple)" });
    expect(eCor((resolverEm(v, "--a") as { valor: string }).valor)).toBe(true);
  });
});

describe("as duas marcas", () => {
  it("a folha do app carrega a VIA, a ponte e a marca Subido (@import fora de comentário)", () => {
    const raizDoApp = ler(path.join(SRC, "routes", "__root.tsx"));
    expect(raizDoApp).toMatch(/^import appCss from "\.\.\/styles\.css\?url";$/m);
    const carregadas = FOLHAS.map((f) => rel(f.caminho));
    // sem condição no @import (só a camada): com "print" ou "(min-width…)", a folha não vale sempre na tela
    expect(
      FOLHAS.filter((f) => f.condicao !== null).map((f) => `${rel(f.caminho)}: ${f.condicao}`),
    ).toEqual([]);
    expect(carregadas).toContain(rel(TOKENS_VIA));
    expect(carregadas).toContain(rel(PONTE));
    expect(carregadas).toContain(rel(ARQUIVO_SUBIDO));
    // e os tokens dela vencem no <html> do Subido (fora de camada, e acima do :root da VIA e da ponte)
    const perdem = [...doSubido.keys()].filter(
      (nome) => NO_HTML.subido.get(nome)?.arquivo !== ARQUIVO_SUBIDO,
    );
    expect(perdem).toEqual([]);
    // e nada dela chega ao <html> da VIA
    expect([...NO_HTML.via.values()].filter((d) => d.arquivo === ARQUIVO_SUBIDO)).toEqual([]);
  });

  it("lê as peças da VIA que a Nina carrega", () => {
    const nomes = PECAS.map(rel);
    expect(nomes).toContain("design-system/via/styles/tokens.css");
    expect(nomes).toContain("design-system/via/lib/Button/Button.css");
    expect(nomes).toContain("design-system/via/lib/_shared/material.css");
  });

  it("pega nome com _ (o --via-space-0_5 é um token, não o --via-space-0)", () => {
    const nomes = new Set(USOS.map((u) => u.nome));
    expect(nomes.has("--via-space-0_5")).toBe(true);
    expect(nomes.has("--via-space-0")).toBe(false);
    expect([...nomes].filter((n) => n.includes("_")).every(temValor)).toBe(true);
  });

  it("a Nina não usa as classes utilitárias da VIA cujos tokens o Subido herda sem decidir", () => {
    const usam = DA_NINA.filter((c) =>
      CLASSES_SEM_USO.some((classe) => new RegExp(`(^|[^\\w-])${classe}(?![\\w-])`).test(ler(c))),
    );
    expect(usam.map(rel)).toEqual([]);
  });

  it("toda variável usada tem valor válido nas duas marcas (sem ciclo, sem nome que falta), ou é local", () => {
    const problemas = new Set<string>();
    for (const { nome, onde, comReserva } of USOS) {
      const ondeRel = rel(onde);
      const emAlguma = MARCAS.some((m) => NO_HTML[m].has(nome));
      if (emAlguma) {
        for (const marca of MARCAS) {
          if (!NO_HTML[marca].has(nome)) {
            if (!comReserva && !escritaPerto(nome, onde))
              problemas.add(`${ondeRel}: ${nome} sem valor na ${marca}`);
            continue;
          }
          const r = resolver(nome, marca);
          if ("erro" in r) problemas.add(`${ondeRel}: ${nome} inválida na ${marca} (${r.erro})`);
        }
      } else if (!comReserva && !escritaPerto(nome, onde) && !motivo(LOCAIS_DE_FORA, nome)) {
        problemas.add(`${ondeRel}: ${nome} sem valor nas marcas e sem declarar perto`);
      }
    }
    expect([...problemas].sort()).toEqual([]);
  });

  it("todo valor de marca que o Subido alcança foi decidido no arquivo dele, ou herda com motivo", () => {
    const soltos = NAO_DECIDIDOS.filter((nome) => motivo(HERDA_DA_VIA, nome) === undefined).map(
      (nome) =>
        `${nome}: ${NO_HTML.subido.get(nome)!.valor.slice(0, 60)} (${rel(NO_HTML.subido.get(nome)!.arquivo)})`,
    );
    expect(soltos.sort()).toEqual([]);
  });

  it("não tem herança sobrando nem herança que o Subido redefine", () => {
    for (const chave of Object.keys(HERDA_DA_VIA)) {
      expect(
        NAO_DECIDIDOS.some((n) => herdaDe(chave, n)),
        `${chave} não serve a nada`,
      ).toBe(true);
      expect(
        [...doSubido.keys()].filter((n) => herdaDe(chave, n)),
        chave,
      ).toEqual([]);
    }
    for (const chave of Object.keys(LOCAIS_DE_FORA))
      expect(
        USOS.some((u) => herdaDe(chave, u.nome)),
        `${chave} não serve a nada`,
      ).toBe(true);
  });

  it("o Subido só redefine nome que existe na VIA, salvo os só dele", () => {
    const novos = [...doSubido.keys()].filter((n) => !NO_HTML.via.has(n) && !(n in SO_DO_SUBIDO));
    expect(novos).toEqual([]);
    for (const nome of Object.keys(SO_DO_SUBIDO)) {
      expect(doSubido.has(nome), nome).toBe(true);
      expect(NO_HTML.via.has(nome), `${nome} não pode valer na VIA`).toBe(false);
    }
  });

  it('o arquivo do Subido só vale com data-marca="subido" (no canal da VIA, nada dele se aplica)', () => {
    const todos = blocos(cssSubido);
    expect(todos.length).toBeGreaterThan(0);
    expect(todos.filter((b) => b.seletor !== SELETOR_SUBIDO).map((b) => b.seletor)).toEqual([]);
    expect(todos.flatMap((b) => b.dentro).filter((d) => !d.startsWith("@media "))).toEqual([]);
    // fora de bloco, só comentário
    expect(
      cssSubido
        .replace(/[^{}]*\{[^{}]*\}/g, "")
        .replace(/@media[^{]*\{\s*\}/g, "")
        .trim(),
    ).toBe("");
  });

  it("um token que é cor na VIA continua cor no Subido", () => {
    // --sb-borda-campo: 24px é um valor válido para o leitor, mas a borda do campo e o ponto da Nina
    // dormindo ficam sem cor no navegador
    let conferidos = 0;
    const trocados = [...doSubido.keys()].flatMap((nome) => {
      const via = resolver(nome, "via");
      const sub = resolver(nome, "subido");
      if (!("valor" in via) || !eCor(via.valor) || !("valor" in sub)) return [];
      conferidos++;
      return eCor(sub.valor) ? [] : [`${nome}: ${sub.valor.slice(0, 60)}`];
    });
    expect(conferidos).toBeGreaterThan(0);
    expect(trocados).toEqual([]);
  });

  it("repete os ajustes de acessibilidade da VIA para os tokens que redefine", () => {
    const faltando: string[] = [];
    const doArquivo = blocos(cssSubido);
    for (const b of blocos(tokensVia)) {
      const media = b.dentro.at(-1);
      if (b.dentro.length !== 1 || !media?.startsWith("@media")) continue;
      if (!b.seletor.split(",").some((s) => s.trim() === ":root")) continue;
      for (const nome of declaracoes(b.corpo).keys()) {
        if (!doSubido.has(nome)) continue;
        const repetido = doArquivo.some(
          (s) => s.dentro[0] === media && declaracoes(s.corpo).has(nome),
        );
        if (!repetido) faltando.push(`${media}: ${nome}`);
      }
    }
    expect(faltando).toEqual([]);
  });
});
