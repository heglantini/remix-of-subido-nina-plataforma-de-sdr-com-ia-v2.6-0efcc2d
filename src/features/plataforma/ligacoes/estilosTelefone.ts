import type { Classes } from "@/components/subido/cx";

import estilos from "./Telefone.module.css";

/** As classes da linha de telefone (prefixo "tf"), spec, seção 11. */
export const tf = estilos as Classes<
  | "tfTopo"
  | "tfNumero"
  | "tfLinhaTitulo"
  | "tfDados"
  | "tfDesvio"
  | "tfDesvioLinha"
  | "tfDesvioClipes"
  | "tfPrevia"
  | "tfNota"
  | "tfLinhaCampos"
  | "tfSelect"
  | "tfSelectCurto"
  | "tfRotulo"
  | "tfHorario"
  | "tfFaixa"
  | "tfFaixaNome"
  | "tfChaves"
  | "tfOposicoes"
  | "tfOposicao"
  | "tfOposicaoTexto"
  | "tfSubH"
  | "tfCanais"
  | "tfCanal"
  | "tfCanalErro"
  | "tfCanalErroLista"
  | "tfNotaEditor"
  | "tfCanalHist"
  | "tfInterruptor"
  | "tfPe"
  | "tfAcoes"
>;
