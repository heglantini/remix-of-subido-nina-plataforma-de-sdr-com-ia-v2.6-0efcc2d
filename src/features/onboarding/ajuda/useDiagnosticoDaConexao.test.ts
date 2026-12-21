import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ResultadoDiagnostico } from "@/features/servidor/diagnosticar-conexao.functions";
import type { DiagnosticoEvolution } from "@/features/servidor/diagnostico-evolution";

import { definirContaDosErros, esquecerErrosDaAba, lerErroDaEtapa } from "./erroDaEtapa";
import { useDiagnosticoDaConexao } from "./useDiagnosticoDaConexao";

const COM_IP = {
  endereco: "sem_https",
  host: "203.0.113.9:32768",
  ehIp: true,
  nomeDoIp: null,
  provedor: null,
  pista: null,
  servidor: "nao_testado",
  versao: null,
  temHttps: false,
  chave: "nao_testada",
  instancia: { nome: "nina", situacao: "nao_sei" },
  instanciaPadrao: true,
  outras: [],
} satisfies DiagnosticoEvolution;

const CAMPOS = { serverUrl: "http://203.0.113.9:32768/", apiKey: "chave-de-teste", instanceName: "nina" };

function adiado() {
  let resolver!: (r: ResultadoDiagnostico) => void;
  const promessa = new Promise<ResultadoDiagnostico>((r) => (resolver = r));
  return { promessa, resolver };
}

// a Nina de ajuda montada já sabe a conta (como no app)
beforeEach(() => definirContaDosErros("u1"));
afterEach(() => esquecerErrosDaAba());

describe("useDiagnosticoDaConexao", () => {
  it("o erro vai para a Nina na hora; o diagnóstico entra depois, com a linha", async () => {
    const d = adiado();
    const diagnosticar = vi.fn(() => d.promessa);
    const { result } = renderHook(() => useDiagnosticoDaConexao(diagnosticar));
    act(() => result.current.aoFalhar({ gateway: "evolution", titulo: "Não conectou.", texto: "Use https.", campos: CAMPOS }));
    expect(lerErroDaEtapa()).toMatchObject({ etapa: "conexao", gateway: "evolution", titulo: "Não conectou.", diagnostico: null });
    expect(diagnosticar).toHaveBeenCalledWith({ ...CAMPOS, conta: "u1" });
    expect(result.current.linha).toBeNull();
    await act(async () => d.resolver({ ok: true, diagnostico: COM_IP }));
    expect(lerErroDaEtapa()?.diagnostico).toEqual(COM_IP);
    expect(result.current.linha?.texto).toContain("(IP) não serve");
  });

  it("o formulário é da conta que o abriu: a tentativa que termina com outra conta na tela não vai para a Nina nem é diagnosticada", () => {
    definirContaDosErros("u1");
    const diagnosticar = vi.fn(() => adiado().promessa);
    const { result } = renderHook(() => useDiagnosticoDaConexao(diagnosticar));
    act(() => definirContaDosErros("u2"));
    act(() => result.current.aoFalhar({ gateway: "evolution", titulo: "Não conectou.", texto: "", campos: CAMPOS }));
    expect(lerErroDaEtapa()).toBeNull();
    expect(diagnosticar).not.toHaveBeenCalled();
    expect(result.current.linha).toBeNull();
    // de volta à conta dona, o formulário publica e diagnostica
    act(() => definirContaDosErros("u1"));
    act(() => result.current.aoFalhar({ gateway: "evolution", titulo: "Não conectou.", texto: "", campos: CAMPOS }));
    expect(lerErroDaEtapa()).toMatchObject({ conta: "u1", diagnosticando: true });
    expect(diagnosticar).toHaveBeenCalledTimes(1);
    // o servidor confere que a sessão ainda é a da conta dona do formulário
    expect(diagnosticar).toHaveBeenCalledWith({ ...CAMPOS, conta: "u1" });
  });

  it("montou antes de se saber a conta: o formulário é da primeira que chega, e com a seguinte nada é diagnosticado", () => {
    esquecerErrosDaAba();
    const diagnosticar = vi.fn(() => adiado().promessa);
    const { result } = renderHook(() => useDiagnosticoDaConexao(diagnosticar));
    act(() => definirContaDosErros("u1"));
    act(() => definirContaDosErros("u2"));
    act(() => result.current.aoFalhar({ gateway: "evolution", titulo: "Não conectou.", texto: "", campos: CAMPOS }));
    expect(lerErroDaEtapa()).toBeNull();
    expect(diagnosticar).not.toHaveBeenCalled();
  });

  it("sem saber a conta, o erro vai para a Nina, mas nada é diagnosticado (o servidor confere a conta)", () => {
    esquecerErrosDaAba();
    const diagnosticar = vi.fn(() => adiado().promessa);
    const { result } = renderHook(() => useDiagnosticoDaConexao(diagnosticar));
    act(() => result.current.aoFalhar({ gateway: "evolution", titulo: "Não conectou.", texto: "", campos: CAMPOS }));
    expect(lerErroDaEtapa()).toMatchObject({ conta: null, diagnosticando: false });
    expect(diagnosticar).not.toHaveBeenCalled();
  });

  it("o diagnóstico de uma tentativa velha não entra (a pessoa já corrigiu)", async () => {
    const d = adiado();
    const { result } = renderHook(() => useDiagnosticoDaConexao(() => d.promessa));
    act(() => result.current.aoFalhar({ gateway: "evolution", titulo: "A", texto: "", campos: CAMPOS }));
    act(() => result.current.limpar());
    expect(lerErroDaEtapa()).toBeNull();
    await act(async () => d.resolver({ ok: true, diagnostico: COM_IP }));
    expect(result.current.linha).toBeNull();
    expect(lerErroDaEtapa()).toBeNull();
  });

  it("sem diagnóstico: outro gateway, sem a chave (retomada) ou sem a função", () => {
    const diagnosticar = vi.fn(() => adiado().promessa);
    const { result } = renderHook(() => useDiagnosticoDaConexao(diagnosticar));
    act(() => result.current.aoFalhar({ gateway: "zapi", titulo: "A", texto: "", campos: CAMPOS }));
    act(() => result.current.aoFalhar({ gateway: "evolution", titulo: "B", texto: "", campos: { ...CAMPOS, apiKey: " " } }));
    act(() => result.current.aoFalhar({ gateway: "evolution", titulo: "C", texto: "", campos: null }));
    expect(diagnosticar).not.toHaveBeenCalled();
    expect(lerErroDaEtapa()?.titulo).toBe("C");

    const sem = renderHook(() => useDiagnosticoDaConexao(undefined));
    act(() => sem.result.current.aoFalhar({ gateway: "evolution", titulo: "D", texto: "", campos: CAMPOS }));
    expect(lerErroDaEtapa()?.titulo).toBe("D");
  });

  it("recusa ou falha do diagnóstico: o erro fica sozinho", async () => {
    const { result } = renderHook(() => useDiagnosticoDaConexao(() => Promise.reject(new Error("rede"))));
    await act(async () => result.current.aoFalhar({ gateway: "evolution", titulo: "A", texto: "", campos: CAMPOS }));
    expect(result.current.linha).toBeNull();
    expect(lerErroDaEtapa()?.titulo).toBe("A");

    const outro = renderHook(() => useDiagnosticoDaConexao(async () => ({ ok: false as const, erro: "muitas_chamadas" as const })));
    await act(async () => outro.result.current.aoFalhar({ gateway: "evolution", titulo: "B", texto: "", campos: CAMPOS }));
    expect(outro.result.current.linha).toBeNull();
    expect(lerErroDaEtapa()?.diagnostico).toBeNull();
  });

  it("enquanto o diagnóstico roda, o erro diz que ele vem; a recusa e a falha encerram a espera", async () => {
    const d = adiado();
    const { result } = renderHook(() => useDiagnosticoDaConexao(() => d.promessa));
    act(() => result.current.aoFalhar({ gateway: "evolution", titulo: "A", texto: "", campos: CAMPOS }));
    expect(lerErroDaEtapa()?.diagnosticando).toBe(true);
    await act(async () => d.resolver({ ok: false, erro: "muitas_chamadas" }));
    expect(lerErroDaEtapa()).toMatchObject({ diagnosticando: false, diagnostico: null });

    const r = renderHook(() => useDiagnosticoDaConexao(() => Promise.reject(new Error("rede"))));
    await act(async () => r.result.current.aoFalhar({ gateway: "evolution", titulo: "B", texto: "", campos: CAMPOS }));
    expect(lerErroDaEtapa()).toMatchObject({ titulo: "B", diagnosticando: false, diagnostico: null });

    // sem diagnóstico a rodar (outro gateway), não há o que esperar
    const z = renderHook(() => useDiagnosticoDaConexao(() => adiado().promessa));
    act(() => z.result.current.aoFalhar({ gateway: "zapi", titulo: "C", texto: "", campos: CAMPOS }));
    expect(lerErroDaEtapa()).toMatchObject({ titulo: "C", diagnosticando: false });
  });

  it("a pessoa mudou um campo depois do erro: o diagnóstico que chega depois não entra, e a espera acaba", async () => {
    const d = adiado();
    const { result } = renderHook(() => useDiagnosticoDaConexao(() => d.promessa));
    act(() => result.current.aoFalhar({ gateway: "evolution", titulo: "A", texto: "", campos: CAMPOS }));
    const tentativa = lerErroDaEtapa()!.tentativa;
    act(() => result.current.invalidar());
    // o erro continua na tela (é o da última tentativa), sem diagnóstico a esperar
    expect(lerErroDaEtapa()).toMatchObject({ titulo: "A", tentativa, diagnosticando: false, diagnostico: null });
    await act(async () => d.resolver({ ok: true, diagnostico: COM_IP }));
    expect(lerErroDaEtapa()?.diagnostico).toBeNull();
    expect(result.current.linha).toBeNull();
  });

  it("mudar um campo também tira a linha do diagnóstico que já chegou", async () => {
    const { result } = renderHook(() => useDiagnosticoDaConexao(async () => ({ ok: true as const, diagnostico: COM_IP })));
    await act(async () => result.current.aoFalhar({ gateway: "evolution", titulo: "A", texto: "", campos: CAMPOS }));
    expect(result.current.linha).not.toBeNull();
    act(() => result.current.invalidar());
    expect(result.current.linha).toBeNull();
    expect(lerErroDaEtapa()?.diagnostico).toBeNull();
    // sem erro na tela, invalidar não faz nada
    act(() => result.current.limpar());
    act(() => result.current.invalidar());
    expect(lerErroDaEtapa()).toBeNull();
  });

  it("a etapa sai da tela: o erro dela sai da Nina", () => {
    const { result, unmount } = renderHook(() => useDiagnosticoDaConexao(undefined));
    act(() => result.current.aoFalhar({ gateway: "meta", titulo: "A", texto: "" }));
    expect(lerErroDaEtapa()).not.toBeNull();
    unmount();
    expect(lerErroDaEtapa()).toBeNull();
  });
});
