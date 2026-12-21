import { vi, type Mock } from "vitest";

import { TELEFONE_INDISPONIVEL } from "@/features/mensageria/telefone/tipos";
import type { ServidorTelefone } from "@/features/plataforma/dados/telefone";

// O servidor da telefonia falso dos testes das telas (spec, seção 11), com as
// respostas tipadas pelo contrato (src/features/mensageria/telefone/tipos.ts): o teste só troca as
// funções de que precisa, e o TypeScript recusa a resposta que o servidor não daria.

export type ServidorTelefoneFalso = { [K in keyof ServidorTelefone]: Mock<ServidorTelefone[K]> };

/**
 * O padrão é o de uma instalação sem o adaptador (sem_adaptador em tudo), a mesma resposta que o
 * servidor dá quando a telefonia ainda não existe; `sobre` troca as funções do teste.
 */
export function servidorTelefoneFalso(
  sobre: Partial<ServidorTelefone> = {},
): ServidorTelefoneFalso {
  const sem = async () => TELEFONE_INDISPONIVEL;
  const f: ServidorTelefone = {
    estadoLinha: sem,
    ativar: sem,
    desativar: sem,
    tentarDeNovo: sem,
    desistir: sem,
    jaApaguei: sem,
    salvarAjustes: sem,
    conferir: sem,
    oposicoes: sem,
    liberar: sem,
    agentesNosCanais: sem,
    estadoLigar: sem,
    ligar: sem,
    marcarNaoLigar: sem,
    ...sobre,
  };
  return {
    estadoLinha: vi.fn(f.estadoLinha),
    ativar: vi.fn(f.ativar),
    desativar: vi.fn(f.desativar),
    tentarDeNovo: vi.fn(f.tentarDeNovo),
    desistir: vi.fn(f.desistir),
    jaApaguei: vi.fn(f.jaApaguei),
    salvarAjustes: vi.fn(f.salvarAjustes),
    conferir: vi.fn(f.conferir),
    oposicoes: vi.fn(f.oposicoes),
    liberar: vi.fn(f.liberar),
    agentesNosCanais: vi.fn(f.agentesNosCanais),
    estadoLigar: vi.fn(f.estadoLigar),
    ligar: vi.fn(f.ligar),
    marcarNaoLigar: vi.fn(f.marcarNaoLigar),
  };
}

/** Uma resposta que o teste entrega quando quiser (a resposta atrasada, ou fora de ordem). */
export function adiada<T>() {
  let entregar: (v: T) => void = () => {};
  const promessa = new Promise<T>((r) => {
    entregar = r;
  });
  return { promessa, entregar };
}
