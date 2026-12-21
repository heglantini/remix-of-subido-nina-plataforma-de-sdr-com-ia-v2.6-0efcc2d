// A decisão do adaptador real do banco (Y4) num módulo sem servidor, para a tela também ler: o
// servidor (temAdaptadorTelefone, em padrao.server.ts) e a leitura do canal das ligações (o
// Histórico e o bloco da ligação no Chat) mudam juntos (P3-14 do PR 3). Ligada no commit de
// integração (08/12/2026), com o adaptador real e o types.ts dos 5 envios da telefonia (seção 15.1).
// Voltar a false desliga a linha no servidor e o canal na tela, sem mexer no banco.
export const TEM_ADAPTADOR_TELEFONE: boolean = true;
