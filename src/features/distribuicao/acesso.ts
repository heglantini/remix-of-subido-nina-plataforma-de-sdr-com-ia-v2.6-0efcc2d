// O consumidor decide de onde vem a leitura. Só a confirmação explícita de uma instalação
// independente libera o trabalho. Cada requisição faz sua leitura, sem memorizar o estado.
export type Leitura = (sinal: AbortSignal) => Promise<unknown>;

export type Modo =
  | { modo: "normal" }
  | { modo: "nova" }
  | { modo: "modelo"; projeto: string }
  | { modo: "indisponivel" };

export function projetoValido(id: string): boolean {
  return (
    id !== "00000000-0000-0000-0000-000000000000" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
  );
}

function interpretar(dado: unknown): Modo {
  if (dado && typeof dado === "object" && "modo" in dado) {
    const campos = Object.keys(dado);
    if (campos.length === 1 && (dado.modo === "normal" || dado.modo === "nova")) {
      return { modo: dado.modo };
    }
    if (
      campos.length === 2 &&
      dado.modo === "modelo" &&
      "projeto" in dado &&
      typeof dado.projeto === "string" &&
      projetoValido(dado.projeto)
    ) {
      return { modo: "modelo", projeto: dado.projeto };
    }
  }
  return { modo: "indisponivel" };
}

export async function consultarModo(ler: Leitura, limiteMs = 1200): Promise<Modo> {
  const controle = new AbortController();
  let relogio: ReturnType<typeof setTimeout> | undefined;
  try {
    const teto = new Promise<null>((resolver) => {
      relogio = setTimeout(() => {
        resolver(null);
        controle.abort();
      }, limiteMs);
    });
    return interpretar(await Promise.race([ler(controle.signal), teto]));
  } catch {
    return { modo: "indisponivel" };
  } finally {
    clearTimeout(relogio);
  }
}
