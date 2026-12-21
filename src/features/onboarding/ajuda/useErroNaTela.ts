import { useEffect, useRef } from "react";

import type { Etapa } from "../estado";
import { lerErroDaEtapa, limparErroDaEtapa, mostrarErroDaEtapa, useDonoDaTela } from "./erroDaEtapa";

/**
 * O erro que a etapa mostra (a chave de IA recusada, a voz recusada) vai para a Nina de ajuda, que
 * oferece ajuda já sabendo dele. O mesmo erro (o mesmo título) segue sendo o mesmo da tela quando a
 * pessoa volta ao formulário com o aviso: não vira outra tentativa. null: nenhum erro na tela.
 * A conexão publica o dela pelo useDiagnosticoDaConexao (com o diagnóstico da Evolution). O erro é da
 * conta dona do formulário (DonoDaTela).
 */
export function useErroNaTela(etapa: Etapa, erro: { titulo: string; texto: string; campo?: string | null } | null) {
  const dono = useDonoDaTela();
  const titulo = erro?.titulo ?? null;
  const texto = useRef(erro?.texto ?? "");
  const campo = useRef(erro?.campo ?? null);
  if (erro) {
    texto.current = erro.texto;
    campo.current = erro.campo ?? null;
  }
  useEffect(() => {
    if (!titulo) {
      limparErroDaEtapa(etapa);
      return;
    }
    const atual = lerErroDaEtapa();
    if (atual && atual.etapa === etapa && atual.titulo === titulo) return;
    mostrarErroDaEtapa({ etapa, gateway: null, titulo, texto: texto.current, campo: campo.current }, dono);
  }, [etapa, titulo, dono]);
  useEffect(() => () => limparErroDaEtapa(etapa), [etapa]);
}
