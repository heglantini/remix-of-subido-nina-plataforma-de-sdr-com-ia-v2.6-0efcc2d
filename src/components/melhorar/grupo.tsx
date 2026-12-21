// O grupo de um formulário (spec 3.3): junta os campos com "Melhorar" de uma tela. Enquanto algum deles
// tem a Nina trabalhando ou um texto em prova, as ações que gravam, enviam ou mudam o texto não rodam.
// Os botões continuam clicáveis: o handler pergunta `grupo.travar()`, que chama a atenção para o campo
// pendente (o foco vai ao "Manter", ou ao "Cancelar" com a Nina trabalhando) e devolve `true`.
//
// Uso: `const grupo = useGrupoMelhorar()` na tela, `<GrupoMelhorar grupo={grupo}>` em volta dos campos e,
// no handler, `if (grupo.travar()) return`. Campo sem grupo em volta forma um grupo só dele (o próprio
// hook do campo tem `travar`).
import { createContext, useContext, useMemo, type ReactNode } from "react";

/** O que cada campo do grupo responde. */
export interface MembroGrupo {
  /** A Nina trabalhando ou um texto em prova neste campo. */
  pendente: () => boolean;
  /** Leva o foco ao "Manter" (ou ao "Cancelar"), pisca a linha e avisa o leitor de tela. */
  chamarAtencao: () => void;
}

export interface GrupoDeMelhorar {
  /** Algum campo do grupo está em `trabalhando` ou `em_prova`. */
  pendente: () => boolean;
  /** Chama a atenção para o 1º campo pendente (nada, se nenhum estiver). */
  chamarAtencao: () => void;
  /** Os dois juntos: com um campo pendente, chama a atenção e devolve `true` (a ação não roda). */
  travar: () => boolean;
  /** O campo entra no grupo; a função devolvida o tira. */
  entrar: (membro: MembroGrupo) => () => void;
}

export function criarGrupoMelhorar(): GrupoDeMelhorar {
  const membros = new Set<MembroGrupo>();
  const primeiro = () => {
    for (const m of membros) if (m.pendente()) return m;
    return null;
  };
  return {
    pendente: () => primeiro() !== null,
    chamarAtencao: () => primeiro()?.chamarAtencao(),
    travar: () => {
      const m = primeiro();
      if (!m) return false;
      m.chamarAtencao();
      return true;
    },
    entrar: (membro) => {
      membros.add(membro);
      return () => {
        membros.delete(membro);
      };
    },
  };
}

/** O grupo de uma tela: o mesmo objeto enquanto ela estiver montada. */
export function useGrupoMelhorar(): GrupoDeMelhorar {
  return useMemo(criarGrupoMelhorar, []);
}

const Contexto = createContext<GrupoDeMelhorar | null>(null);

/** Os campos com "Melhorar" aqui dentro entram neste grupo. */
export function GrupoMelhorar({ grupo, children }: { grupo: GrupoDeMelhorar; children: ReactNode }) {
  return <Contexto.Provider value={grupo}>{children}</Contexto.Provider>;
}

/** O grupo em volta do campo, se houver. */
export function useGrupoDoCampo(): GrupoDeMelhorar | null {
  return useContext(Contexto);
}
