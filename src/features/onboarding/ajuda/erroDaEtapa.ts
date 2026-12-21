// O erro que a etapa mostra agora (spec, seção 3): a etapa publica aqui
// o erro da tentativa que falhou, e a Nina de ajuda lê para oferecer ajuda já sabendo dele. O
// diagnóstico da Evolution chega depois e só entra na mesma tentativa (a resposta que chega depois
// de outra tentativa é descartada). Só memória da aba: nada de chave nem de credencial entra aqui
// (o erro é a mensagem fixa que a tela mostrou, e o diagnóstico não traz segredo).
import { useEffect, useState, useSyncExternalStore } from "react";

import type { DiagnosticoEvolution } from "@/features/servidor/diagnostico-evolution";

import type { Etapa, Gateway } from "../estado";
import { lembrarSegredosDaTela } from "./segredosNaTela";

export interface ErroDaEtapa {
  etapa: Etapa;
  gateway: Gateway | null;
  titulo: string;
  texto: string;
  /** O campo marcado ("serverUrl"), quando o erro é de um campo. */
  campo?: string | null;
  /** O número da tentativa que falhou: o diagnóstico só entra na mesma. */
  tentativa: number;
  diagnostico: DiagnosticoEvolution | null;
  /** O diagnóstico desta tentativa ainda está rodando (a Nina espera por ele antes de responder). */
  diagnosticando: boolean;
  /**
   * A conta dona do formulário que mostrou o erro (DonoDaTela): a ajuda de outra conta não o vê.
   * null: o formulário montou antes de a ajuda saber a conta, e fica com a primeira que ela souber.
   */
  conta: string | null;
}

/**
 * De quem é o formulário de uma etapa: a conta que a ajuda mostrava quando ele montou, ou, se ela
 * ainda não sabia, a primeira que souber. Fica fixa enquanto ele estiver montado: tudo o que ele
 * produz (o erro de uma tentativa, o diagnóstico dela) é dessa conta, mesmo que a tentativa termine
 * depois de outra conta entrar na aba, ou que a outra clique nele.
 */
export interface DonoDaTela {
  conta: string | null;
}

let atual: ErroDaEtapa | null = null;
let proxima = 1;
// a conta que a ajuda mostra (definirContaDosErros); null com a ajuda desmontada ou sem conta
let contaDaTela: string | null = null;
// os formulários montados antes de se saber a conta: ganham a primeira que a ajuda souber
const semDono = new Set<DonoDaTela>();
const ouvintes = new Set<() => void>();

function avisar() {
  for (const o of ouvintes) o();
}

/** O dono de um formulário que monta agora (useDonoDaTela). */
export function criarDonoDaTela(): DonoDaTela {
  const dono: DonoDaTela = { conta: contaDaTela };
  if (contaDaTela === null) semDono.add(dono);
  return dono;
}

/** O dono do formulário desta etapa, criado uma vez por montagem (o que desmonta sem conta sai da espera). */
export function useDonoDaTela(): DonoDaTela {
  const [dono] = useState(criarDonoDaTela);
  useEffect(() => {
    if (dono.conta === null) semDono.add(dono);
    return () => {
      semDono.delete(dono);
    };
  }, [dono]);
  return dono;
}

/**
 * A etapa mostrou um erro: guarda e devolve o número da tentativa (para o diagnóstico). O erro de um
 * formulário de outra conta (a tentativa dela que terminou depois da troca, ou o clique da conta nova
 * no formulário que ficou montado) não entra: volta null, e nada é diagnosticado.
 */
export function mostrarErroDaEtapa(
  e: Omit<ErroDaEtapa, "tentativa" | "diagnostico" | "diagnosticando" | "conta"> & { diagnosticando?: boolean },
  dono: DonoDaTela,
): number | null {
  if (dono.conta !== null && contaDaTela !== null && dono.conta !== contaDaTela) return null;
  // a chave recusada ainda está no campo: guarda o valor para apagá-lo de uma pergunta colada depois
  lembrarSegredosDaTela();
  const tentativa = proxima++;
  atual = { ...e, tentativa, diagnostico: null, diagnosticando: e.diagnosticando ?? false, conta: dono.conta };
  avisar();
  return tentativa;
}

/** O erro, se ele é da conta (o de antes de se saber a conta é da que estiver na tela), ou null. */
export function erroDaConta(erro: ErroDaEtapa | null, conta: string | null): ErroDaEtapa | null {
  return erro && (erro.conta === null || erro.conta === conta) ? erro : null;
}

/**
 * O diagnóstico terminou: só entra se o erro na tela ainda é o da mesma tentativa. null = não veio
 * (falhou, ou a pessoa mudou os campos e o diagnóstico velho não vale mais).
 */
export function anexarDiagnostico(tentativa: number, diagnostico: DiagnosticoEvolution | null): boolean {
  if (!atual || atual.tentativa !== tentativa) return false;
  atual = { ...atual, diagnostico, diagnosticando: false };
  avisar();
  return true;
}

/**
 * A conta que a ajuda mostra agora (useAjuda). O erro de outra conta
 * sai: a etapa montada não sabe da troca, e o erro e o endereço dela não podem ir para a conversa da
 * conta nova. O erro de antes de se saber a conta fica com a que chegar.
 */
export function definirContaDosErros(conta: string | null): void {
  if (conta !== null) {
    for (const dono of semDono) dono.conta = conta;
    semDono.clear();
  }
  if (conta === contaDaTela) return;
  contaDaTela = conta;
  if (!atual || atual.conta === conta) return;
  atual = atual.conta === null ? { ...atual, conta } : null;
  avisar();
}

/**
 * A ajuda desmontou (ou o StrictMode simula): a conta dela sai, o erro guardado fica. O formulário que
 * montar antes de ela voltar espera a conta que ela trouxer, em vez de herdar a de antes.
 */
export function soltarContaDaTela(): void {
  contaDaTela = null;
}

/** O Sair (e os testes): o erro, a conta da tela e os donos à espera saem. */
export function esquecerErrosDaAba(): void {
  contaDaTela = null;
  semDono.clear();
  if (!atual) return;
  atual = null;
  avisar();
}

/** O erro saiu da tela (a pessoa corrigiu, tentou de novo, trocou de etapa). Sem etapa: qualquer um. */
export function limparErroDaEtapa(etapa?: Etapa): void {
  if (!atual || (etapa && atual.etapa !== etapa)) return;
  atual = null;
  avisar();
}

export function lerErroDaEtapa(): ErroDaEtapa | null {
  return atual;
}

function assinar(ouvinte: () => void) {
  ouvintes.add(ouvinte);
  return () => {
    ouvintes.delete(ouvinte);
  };
}

/** O erro que a etapa mostra agora, ou null. */
export function useErroDaEtapa(): ErroDaEtapa | null {
  return useSyncExternalStore(assinar, lerErroDaEtapa, () => null);
}
