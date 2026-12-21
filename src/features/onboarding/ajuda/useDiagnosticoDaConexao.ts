// O erro do "Conectar" para a Nina de ajuda e o diagnóstico da Evolution (spec,
// seções 3 e 5). A etapa do WhatsApp chama `aoFalhar` quando mostra um erro: o erro vai para a Nina
// (erroDaEtapa) e, na Evolution com a chave colada, o diagnóstico roda por trás. O erro aparece na
// hora; a linha do diagnóstico chega depois, só se ainda for a mesma tentativa na tela.
import { useCallback, useEffect, useRef, useState } from "react";

import type { CamposDiagnostico, EntradaDiagnostico, ResultadoDiagnostico } from "@/features/servidor/diagnosticar-conexao.functions";

import type { Gateway } from "../estado";
import { linhaDoDiagnostico, type LinhaDiagnostico } from "./diagnosticoNaTela";
import { anexarDiagnostico, limparErroDaEtapa, mostrarErroDaEtapa, useDonoDaTela } from "./erroDaEtapa";

export interface FalhaDaConexao {
  gateway: Gateway;
  titulo: string;
  texto: string;
  /** O campo que o erro marcou, se houver. */
  campo?: string | null;
  /**
   * Os campos da Evolution que foram enviados, com a chave colada. Sem eles (a retomada, que não tem
   * a chave), nada é diagnosticado.
   */
  campos?: CamposDiagnostico | null;
}

export interface DiagnosticoDaConexao {
  /** A linha do diagnóstico para pôr por baixo do erro, quando houver. */
  linha: LinhaDiagnostico | null;
  aoFalhar: (f: FalhaDaConexao) => void;
  /** O erro saiu da tela (corrigir, tentar de novo, sucesso, QR). */
  limpar: () => void;
  /**
   * A pessoa mudou um campo depois do erro: o erro continua na tela, mas o diagnóstico era dos
   * campos de antes (o que está rodando é descartado, e o que chegou sai).
   */
  invalidar: () => void;
}

export function useDiagnosticoDaConexao(
  diagnosticar: ((e: EntradaDiagnostico) => Promise<ResultadoDiagnostico>) | undefined,
): DiagnosticoDaConexao {
  const [linha, setLinha] = useState<LinhaDiagnostico | null>(null);
  // a conta dona do formulário: a tentativa que termina depois de outra conta entrar não vai para a
  // Nina nem é diagnosticada (os campos e a chave são da outra)
  const dono = useDonoDaTela();
  const rodada = useRef(0);
  const diagnosticarRef = useRef(diagnosticar);
  diagnosticarRef.current = diagnosticar;

  // a etapa saiu da tela: o erro dela não fica para a Nina de outra etapa
  useEffect(
    () => () => {
      rodada.current += 1;
      limparErroDaEtapa("conexao");
    },
    [],
  );

  // a tentativa do erro na tela (para o invalidar soltar o diagnóstico dela)
  const tentativaAtual = useRef<number | null>(null);

  const aoFalhar = useCallback((f: FalhaDaConexao) => {
    const minha = ++rodada.current;
    setLinha(null);
    const chamar = diagnosticarRef.current;
    const campos = f.campos;
    // sem saber a conta dona do formulário, nada é diagnosticado (o servidor confere a conta)
    const conta = dono.conta;
    const vaiDiagnosticar =
      f.gateway === "evolution" && !!chamar && !!campos && !!conta && !!campos.apiKey.trim() && !!campos.serverUrl.trim();
    const tentativa = mostrarErroDaEtapa(
      {
        etapa: "conexao",
        gateway: f.gateway,
        titulo: f.titulo,
        texto: f.texto,
        campo: f.campo ?? null,
        diagnosticando: vaiDiagnosticar,
      },
      dono,
    );
    tentativaAtual.current = tentativa;
    if (tentativa === null || !vaiDiagnosticar || !chamar || !campos || !conta) return;
    // o servidor confere que a sessão ainda é a da conta dona do formulário
    chamar({ ...campos, conta }).then(
      (r) => {
        if (rodada.current !== minha) return;
        if (!r.ok) {
          anexarDiagnostico(tentativa, null);
          return;
        }
        if (!anexarDiagnostico(tentativa, r.diagnostico)) return;
        setLinha(linhaDoDiagnostico(r.diagnostico));
      },
      // sem o diagnóstico, o erro do "Conectar" continua valendo sozinho
      () => {
        if (rodada.current === minha) anexarDiagnostico(tentativa, null);
      },
    );
  }, [dono]);

  const limpar = useCallback(() => {
    rodada.current += 1;
    tentativaAtual.current = null;
    setLinha(null);
    limparErroDaEtapa("conexao");
  }, []);

  const invalidar = useCallback(() => {
    const tentativa = tentativaAtual.current;
    if (tentativa === null) return;
    rodada.current += 1;
    tentativaAtual.current = null;
    setLinha(null);
    anexarDiagnostico(tentativa, null);
  }, []);

  return { linha, aoFalhar, limpar, invalidar };
}
