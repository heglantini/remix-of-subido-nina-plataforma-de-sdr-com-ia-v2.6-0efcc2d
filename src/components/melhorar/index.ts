/* O "Melhorar" dos campos de texto (spec, seções 3 e 4): o estado do
   campo em useMelhorarCampo.ts, o grupo do formulário em grupo.tsx, os controles (a varinha e a linha em
   prova) em Melhorar.tsx e a animação por cima do campo em Espelho.tsx. Quem melhora chega pelo
   ProvedorDitado (`melhorar`); o contrato com o servidor está em contrato.ts. */
export { BotaoMelhorar, LinhaEmProva } from "./Melhorar";
export {
  GrupoMelhorar,
  criarGrupoMelhorar,
  useGrupoDoCampo,
  useGrupoMelhorar,
  type GrupoDeMelhorar,
  type MembroGrupo,
} from "./grupo";
export {
  useMelhorarCampo,
  type AvisoMelhorar,
  type CampoMelhoravel,
  type EstadoMelhorar,
  type MelhorarDoCampo,
  type OpcoesMelhorarCampo,
  type VersaoMelhorada,
} from "./useMelhorarCampo";
export * from "./contrato";
export * from "./regras";
