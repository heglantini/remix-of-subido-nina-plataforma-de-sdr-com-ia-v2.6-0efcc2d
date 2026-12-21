import { afterEach, describe, expect, it } from "vitest";

import { CHAVE_APAGADA } from "@/features/plataforma/consultora/segredos";

import { esquecerErrosDaAba, limparErroDaEtapa, mostrarErroDaEtapa } from "./erroDaEtapa";
import { colarSemSegredos, contaDosSegredos, esquecerSegredosDaTela, semSegredos } from "./segredosNaTela";
import { enderecoParaMostrar } from "./useAjuda";

// valores sem cara de chave: só o campo da tela diz que são segredo
const SENHA = "minhaSenhaDaEvolution2026";
const MARCADO = "outraCoisaQueOFiltroNaoPega";

function campo(tipo: "password" | "text", valor: string, segredo = false) {
  const el = document.createElement("input");
  el.type = tipo;
  if (segredo) el.setAttribute("data-segredo", "");
  el.value = valor;
  document.body.append(el);
  return el;
}

afterEach(() => {
  esquecerErrosDaAba();
  document.body.innerHTML = "";
  esquecerSegredosDaTela();
  limparErroDaEtapa();
});

describe("segredos da tela", () => {
  it("o valor de um campo de senha ou marcado vira [chave apagada]; o campo comum não", () => {
    campo("password", SENHA);
    campo("text", MARCADO, true);
    campo("text", "evo.minhaempresa.com.br");
    const t = semSegredos(`colei ${SENHA} e ${MARCADO} no evo.minhaempresa.com.br`);
    expect(t).toBe(`colei ${CHAVE_APAGADA} e ${CHAVE_APAGADA} no evo.minhaempresa.com.br`);
  });

  it("o valor fica lembrado depois que a etapa apaga o campo (o erro guarda na hora)", () => {
    const el = campo("password", SENHA);
    mostrarErroDaEtapa({ etapa: "cerebro", gateway: null, titulo: "A chave não passou.", texto: "" }, { conta: null });
    el.value = "";
    expect(semSegredos(`a chave é ${SENHA}`)).not.toContain(SENHA);
  });

  it("a chave curta sai como palavra inteira; pedaço de outra palavra fica", () => {
    campo("password", "nina");
    expect(semSegredos("a chave é nina, e a Nina ninando não conecta")).toBe(`a chave é ${CHAVE_APAGADA}, e a Nina ninando não conecta`);
    expect(semSegredos("colei nina.")).toBe(`colei ${CHAVE_APAGADA}.`);
  });

  it("qualquer tamanho é lembrado, como palavra inteira", () => {
    campo("password", "abc");
    expect(semSegredos("abc deu erro, abcd não")).toBe(`${CHAVE_APAGADA} deu erro, abcd não`);
  });

  it("a ponta que não é letra nem algarismo não pede borda: \"lua+\" sai também em \"lua+deu\"", () => {
    campo("password", "lua+");
    expect(semSegredos("colei lua+deu erro")).toBe(`colei ${CHAVE_APAGADA}deu erro`);
    campo("password", "#sol");
    expect(semSegredos("é a#sol")).toBe(`é a${CHAVE_APAGADA}`);
    // a ponta com letra continua pedindo borda
    expect(semSegredos("luar+")).toBe("luar+");
  });

  it("sair (a conta some) esquece os valores guardados", () => {
    const el = campo("password", MARCADO);
    contaDosSegredos("u1");
    mostrarErroDaEtapa({ etapa: "cerebro", gateway: null, titulo: "A chave não passou.", texto: "" }, { conta: null });
    el.remove();
    expect(semSegredos(MARCADO)).toBe(CHAVE_APAGADA);
    contaDosSegredos(null);
    expect(semSegredos(MARCADO)).toBe(MARCADO);
  });

  it("a conta que chega depois não apaga o que foi guardado; outra conta, sim", () => {
    // um valor sem cara de chave: só a memória da tela o apaga
    const el = campo("password", MARCADO);
    contaDosSegredos(null);
    mostrarErroDaEtapa({ etapa: "cerebro", gateway: null, titulo: "A chave não passou.", texto: "" }, { conta: null });
    el.remove();
    contaDosSegredos("u1");
    expect(semSegredos(MARCADO)).toBe(CHAVE_APAGADA);
    contaDosSegredos("u1");
    expect(semSegredos(MARCADO)).toBe(CHAVE_APAGADA);
    contaDosSegredos("u2");
    expect(semSegredos(MARCADO)).toBe(MARCADO);
  });

  it("um segredo dentro de outro: o mais longo sai inteiro", () => {
    campo("password", "segredo1");
    campo("password", "segredo1-com-mais");
    expect(semSegredos("é segredo1-com-mais")).toBe(`é ${CHAVE_APAGADA}`);
  });
});

describe("enderecoParaMostrar", () => {
  it("tira usuário, senha, caminho, parâmetros e âncora", () => {
    expect(enderecoParaMostrar("https://admin:s3nh4@evo.exemplo.com.br:8080/api/chave123?apikey=abc#x")).toBe("https://evo.exemplo.com.br:8080");
  });

  it("só mostra o protocolo quando a pessoa digitou", () => {
    expect(enderecoParaMostrar("evo.exemplo.com.br")).toBe("evo.exemplo.com.br");
    expect(enderecoParaMostrar("http://203.0.113.9:32768/")).toBe("http://203.0.113.9:32768");
  });

  it("outro protocolo, texto que não é endereço ou vazio: nada", () => {
    expect(enderecoParaMostrar("ftp://evo.exemplo.com.br")).toBeNull();
    expect(enderecoParaMostrar("javascript://alert(1)")).toBeNull();
    expect(enderecoParaMostrar("não sei o endereço")).toBeNull();
    expect(enderecoParaMostrar("   ")).toBeNull();
  });

  it("o segredo da tela no caminho não aparece (o caminho sai inteiro)", () => {
    campo("password", SENHA);
    expect(enderecoParaMostrar(`https://evo.exemplo.com.br/${SENHA}`)).toBe("https://evo.exemplo.com.br");
  });
});

describe("colarSemSegredos", () => {
  it("a chave que o pedaço colado sozinho esconderia: a leitura do texto inteiro vem antes", () => {
    campo("password", "casa sk-abcdefgh123");
    const r = colarSemSegredos("Onde colo casa ", 15, 15, "sk-abcdefgh123", 500);
    expect(r).toEqual({ texto: `Onde colo ${CHAVE_APAGADA}`, cursor: `Onde colo ${CHAVE_APAGADA}`.length });
  });

  it("campo cheio: o texto de fora da seleção que nenhum trecho apagado tocou fica, e o teto corta o marcador", () => {
    campo("password", "casa verde");
    const fimDoTexto = "verde do cliente.";
    const comeco = "y ".repeat((500 - fimDoTexto.length - 1) / 2) + " ";
    const rascunho = comeco + fimDoTexto;
    expect(rascunho).toHaveLength(500);
    const r = colarSemSegredos(rascunho, comeco.length, comeco.length, "casa ", 500)!;
    expect(r.texto).toBe(comeco + "[chav" + " do cliente.");
    expect(r.texto).toHaveLength(500);
    expect(r.cursor).toBe(comeco.length + 5);
  });

  it("colado no meio de uma palavra: o valor exato se vê no pedaço colado", () => {
    campo("password", "casaverde");
    expect(colarSemSegredos("abcdef", 3, 3, "casaverde", 500)).toEqual({ texto: `abc${CHAVE_APAGADA}def`, cursor: 3 + CHAVE_APAGADA.length });
  });

  it("o corte que junta as pontas não deixa a chave que elas formam (a pessoa a tinha digitado)", () => {
    campo("password", "abcd");
    // o campo cheio é "x ab|cd y" com o cursor no meio: nada do colado cabe, e as pontas juntas são a chave
    const r = colarSemSegredos("x abcd y", 4, 4, "zz", 8)!;
    expect(r.texto).not.toContain("abcd");
    expect(r.texto.length).toBeLessThanOrEqual(8);
  });

  it("a chave que já estava no começo do rascunho: o texto vizinho do cursor fica, e só o colado cede lugar", () => {
    const comeco = "senha=abc123 ";
    const vizinho = "texto vizinho ";
    const fim = "p ".repeat(20);
    const rascunho = comeco + vizinho + fim;
    const marcado = semSegredos(comeco);
    const cresce = marcado.length - comeco.length;
    expect(cresce).toBeGreaterThan(3);
    // sobra lugar para 3 letras além do marcador: entram 3 do colado
    const cabe = colarSemSegredos(rascunho, rascunho.length - fim.length, rascunho.length - fim.length, "colado aqui!", rascunho.length + cresce + 3)!;
    expect(cabe.texto).toBe(marcado + vizinho + "col" + fim);
    // o marcador sozinho já passa do teto: o colado não entra, o vizinho fica, e o fim é cortado (como no envio)
    const max = rascunho.length + 3;
    const r = colarSemSegredos(rascunho, rascunho.length - fim.length, rascunho.length - fim.length, "colado aqui!", max)!;
    expect(r.texto).toBe((marcado + vizinho + fim).slice(0, max));
    expect(r.texto).toContain(vizinho);
    expect(r.cursor).toBe((marcado + vizinho).length);
  });

  it("a chave que já estava no fim do rascunho: o que vem depois do cursor fica inteiro", () => {
    const inicio = "inicio ";
    const depois = "vizinho senha=abc123";
    const marcado = semSegredos(depois);
    const max = inicio.length + marcado.length + 3;
    const r = colarSemSegredos(inicio + depois, inicio.length, inicio.length, "colado aqui!", max)!;
    expect(r).toEqual({ texto: inicio + "col" + marcado, cursor: inicio.length + 3 });
  });

  it("a ponta filtrada sozinha não inventa chave: palavra comum cortada na seleção fica (desenha=circulo)", () => {
    const fim = "desenha=circulo";
    const rascunho = "x ".repeat((500 - fim.length) / 2) + " " + fim;
    expect(rascunho).toHaveLength(500);
    const pos = rascunho.length - fim.length + 2; // entre "de" e "senha"
    const r = colarSemSegredos(rascunho, pos, pos, "re", 500);
    // nada do colado cabe: o rascunho fica como estava, e o cursor no lugar
    expect(r).toEqual({ texto: rascunho, cursor: pos });
    // com lugar, o colado entra entre as duas pontas
    const curto = "um " + fim;
    expect(colarSemSegredos(curto, 5, 5, "re", 500)).toBeNull();
  });

  it("um rascunho que já passava do teto sai no teto", () => {
    expect(colarSemSegredos("y".repeat(12), 6, 6, "z", 10)).toEqual({ texto: "y".repeat(10), cursor: 6 });
  });

  it("sem nada a apagar e cabendo: null (fica a colagem comum); passando do teto: corta como o maxLength", () => {
    campo("password", "casa verde");
    expect(colarSemSegredos("Onde colo ", 10, 10, "a chave?", 500)).toBeNull();
    expect(colarSemSegredos("x".repeat(498), 498, 498, "abcd", 500)).toEqual({ texto: "x".repeat(498) + "ab", cursor: 500 });
  });
});
