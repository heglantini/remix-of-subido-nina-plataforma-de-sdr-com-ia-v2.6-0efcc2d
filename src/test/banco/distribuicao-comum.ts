import { montarBase } from "./montar";

export const ENVIO_DISTRIBUICAO = "0088_nina_modo_distribuicao.sql";

// A 0088 exige o ramal da 0087. A validação do padrão Cloud exige a tabela da 0088.
export function daDistribuicao(nome: string): boolean {
  return (
    nome === ENVIO_DISTRIBUICAO || /^(?:\d{4}_)?nina_distribuicao_padrao_cloud\.sql$/.test(nome)
  );
}

// As provas de reaplicação e de hashes anteriores precisam da base de antes do envio.
// Os testes de comportamento continuam na base completa. distribuicao.test.ts confere
// também que os envios antigos não podem sobrescrever as novas guardas.
export function antesDaDistribuicao(filtro?: (nome: string) => boolean) {
  return montarBase({
    semExtra: true,
    filtroMigrations: (nome) => nome < ENVIO_DISTRIBUICAO && (!filtro || filtro(nome)),
  });
}
