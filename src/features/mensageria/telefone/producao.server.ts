// As portas de produção da linha de telefone (spec, seção 15.1): o banco dos 5
// envios (banco.server.ts), o que já existe (nina.server.ts) e a conferência das funções publicadas
// da edge (U7, W6 e T31: edgeProntaParaLinha, com a guarda de 5 min e o `naHora`). Só padrao.server.ts
// importa daqui, e só com TEM_ADAPTADOR_TELEFONE ligado.
import { refDoSite } from "../endereco-site.server";
import { criarBancoTelefone } from "./banco.server";
import { edgeProntaParaLinha, FUNCOES_DA_LINHA } from "./edge-pronta";
import { criarNinaTelefone } from "./nina.server";
import type { PortasTelefone } from "./portas";

/**
 * As portas reais. `refDaEdge`: o ref da função, que src/edge registra (usarRefDaEdge, em
 * padrao.server.ts); ausente = o site, com o ref do .env (refDoSite). null = nenhum: a edge não é
 * conferida (conta como velha) e os endereços da linha não se montam. O mesmo ref é o destino do
 * toque sem destino explícito (nina.acordar(null)): sem ele, não há toque.
 */
export function portasReais(refDaEdge?: string | null): PortasTelefone {
  const ref = refDaEdge !== undefined ? refDaEdge : refDoSite();
  return {
    banco: criarBancoTelefone(),
    nina: criarNinaTelefone(ref),
    ref,
    edgePronta: (o) =>
      edgeProntaParaLinha(
        ref,
        undefined,
        Date.now(),
        o?.funcoes ?? FUNCOES_DA_LINHA,
        o?.naHora ?? false,
        o?.transferencia ?? false,
        o?.navegador ?? false,
      ),
  };
}
