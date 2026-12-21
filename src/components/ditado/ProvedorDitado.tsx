// Quem transcreve o ditado dos campos de texto (Ditar.tsx), quem melhora o texto ("Melhorar", em
// components/melhorar) e a vez de cada um. A plataforma monta o provedor com as funções de servidor de
// qualquer membro (Layout); o onboarding, com a dele (só admin). As duas são independentes: sem
// `transcrever`, nenhum campo mostra o Ditar; sem `melhorar`, nenhum mostra o "Melhorar".
import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";

import type { ServicoMelhorar } from "@/components/melhorar/contrato";

import type { TranscreverDitado } from "./ditado";

export interface ContextoDitado {
  /** Sem ela, o Ditar não aparece. */
  transcrever: TranscreverDitado | null;
  /** Sem ele, o "Melhorar" não aparece. */
  melhorar: ServicoMelhorar | null;
  /**
   * Uma operação por vez na tela (o Ditar e o "Melhorar" trabalhando): quem começa para o que estava em
   * curso. `cancelar` é o do dono, chamado se outro campo tomar a vez.
   */
  tomarVez: (dono: object, cancelar: () => void) => void;
  /** O dono terminou (ou saiu da tela): a vez fica livre. */
  soltarVez: (dono: object) => void;
}

const Contexto = createContext<ContextoDitado | null>(null);

export function ProvedorDitado({
  transcrever,
  melhorar,
  children,
}: {
  /** Sem ela, os campos ficam sem o Ditar (a tela de exemplo sem servidor, os testes). */
  transcrever?: TranscreverDitado | undefined;
  /** Sem ele, os campos ficam sem o "Melhorar". */
  melhorar?: ServicoMelhorar | undefined;
  children: ReactNode;
}) {
  const vez = useRef<{ dono: object; cancelar: () => void } | null>(null);
  // as funções mudam de identidade a cada render de quem monta o provedor: o contexto lê as mais novas
  const atual = useRef(transcrever);
  atual.current = transcrever;
  const melhorarAtual = useRef(melhorar);
  melhorarAtual.current = melhorar;
  const ditaAqui = !!transcrever;
  const melhoraAqui = !!melhorar;
  // a conta entra no pedido: trocar de conta troca o contexto (o pedido da conta anterior não vale)
  const conta = melhorar?.conta ?? null;
  const valor = useMemo<ContextoDitado | null>(
    () =>
      ditaAqui || melhoraAqui
        ? {
            transcrever: ditaAqui
              ? (e) => (atual.current ? atual.current(e) : Promise.reject(new Error("sem_transcrever")))
              : null,
            melhorar:
              melhoraAqui && conta !== null
                ? {
                    conta,
                    melhorarTexto: (e) =>
                      melhorarAtual.current
                        ? melhorarAtual.current.melhorarTexto(e)
                        : Promise.reject(new Error("sem_melhorar")),
                  }
                : null,
            tomarVez: (dono, cancelar) => {
              const antes = vez.current;
              vez.current = { dono, cancelar };
              if (antes && antes.dono !== dono) antes.cancelar();
            },
            soltarVez: (dono) => {
              if (vez.current?.dono === dono) vez.current = null;
            },
          }
        : null,
    [ditaAqui, melhoraAqui, conta],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

/** O provedor do ditado e do "Melhorar" em volta (null = nenhum dos dois aqui). */
export function useProvedorDitado(): ContextoDitado | null {
  return useContext(Contexto);
}
