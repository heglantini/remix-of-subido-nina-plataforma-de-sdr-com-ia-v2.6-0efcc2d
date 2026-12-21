// A tabela de casos da discagem pelo telefone (spec, seção 8.2): a mesma lista
// vale para o numeroParaDiscar do servidor (que devolve a forma canônica com "+" na frente) e para a
// telefone_numero_discavel do banco (nina_telefone_funcoes, só os dígitos). O teste
// telefone-numeros.test.ts confere o banco; o do servidor importa esta mesma lista.
//
// Esta conversão é só da borda (Y2): o número cru que chega ao servidor (o ANI, o digitado pela
// equipe). Ela põe o 55 em 10 ou 11 dígitos, então leria os dígitos de um número de fora do Brasil
// guardado sem o "+" (o alemão +49 911 123456, que o WhatsApp guarda como 49911123456) como um
// celular do Brasil (5549911123456). Por isso o banco nunca a aplica ao que já está guardado: o
// identificador, o telefone da ficha e a lista do modo teste entram nas comparações pela
// telefone_canonico (CASOS_CANONICO, abaixo), que nunca põe o 55.
//
// A regra, depois de tirar o espaço comum, "-", ".", "(" e ")":
// - "+" seguido de dígitos que não começam com 55: fora_do_brasil;
// - "+55" e dígitos: os dígitos; 10 ou 11 dígitos: ganham o 55; "0" e 10 ou 11 dígitos: perdem o
//   zero e ganham o 55; outros só dígitos: como estão;
// - depois, 55 + DDD + 9 + 8 dígitos fica; 55 + DDD + 8 dígitos começando de 6 a 9 (o celular antigo)
//   ganha o 9 depois do DDD; 55 + DDD + 8 dígitos começando de 2 a 5 (o fixo) fica;
// - o resto (outro caractere, outro tamanho, DDD com zero, local começando com 0 ou 1): numero_invalido.

export type MotivoNaoDiscavel = "fora_do_brasil" | "numero_invalido";

/** Um caso: o número guardado no contato e a forma canônica (só dígitos) ou a recusa com o motivo. */
export type CasoDiscagem =
  | { readonly entrada: string; readonly canonica: string }
  | { readonly entrada: string; readonly canonica: null; readonly motivo: MotivoNaoDiscavel };

const ok = (entrada: string, canonica: string): CasoDiscagem => ({ entrada, canonica });
const nao = (entrada: string, motivo: MotivoNaoDiscavel): CasoDiscagem => ({
  entrada,
  canonica: null,
  motivo,
});

export const CASOS_DISCAGEM: readonly CasoDiscagem[] = [
  // o celular com o 9
  ok("5548988446890", "5548988446890"),
  ok("+5548988446890", "5548988446890"),
  ok("+55 48 98844-6890", "5548988446890"),
  ok("+ 55 (48) 98844-6890", "5548988446890"),
  ok("55 48 98844 6890", "5548988446890"),
  ok("(48) 98844-6890", "5548988446890"),
  ok("48988446890", "5548988446890"),
  ok("48.98844.6890", "5548988446890"),
  ok(" 48 98844-6890 ", "5548988446890"),
  ok("048 98844-6890", "5548988446890"),
  // o celular antigo, sem o 9 (local de 6 a 9): ganha o 9 depois do DDD
  ok("554888446890", "5548988446890"),
  ok("+55 48 8844-6890", "5548988446890"),
  ok("48 8844-6890", "5548988446890"),
  ok("048 8844-6890", "5548988446890"),
  ok("11 6123-4567", "5511961234567"),
  ok("11 7123-4567", "5511971234567"),
  ok("11 9123-4567", "5511991234567"),
  ok("4898844689", "5548998844689"),
  // o fixo (local de 2 a 5): como está
  ok("(48) 3333-4444", "554833334444"),
  ok("+55 11 2345-6789", "551123456789"),
  ok("554833334444", "554833334444"),
  ok("011 5555-0000", "551155550000"),
  ok("11 4004-0001", "551140040001"),
  // "0" e 10 dígitos: o zero sai mesmo quando o DDD que sobra é outro (01 98765-4321 = DDD 19)
  ok("01 98765-4321", "5519987654321"),
  // fora do Brasil
  nao("+1 (415) 555-0100", "fora_do_brasil"),
  nao("+14155550100", "fora_do_brasil"),
  nao("+351 912 345 678", "fora_do_brasil"),
  nao("+54 9 11 1234-5678", "fora_do_brasil"),
  nao("+0 48 98844-6890", "fora_do_brasil"),
  // o alemão ambíguo (Y2): com o "+", é de fora; sem o "+", a borda o lê como do Brasil (DDD 49)
  nao("+49 911 123456", "fora_do_brasil"),
  nao("+49911123456", "fora_do_brasil"),
  nao("+49 911 1234567", "fora_do_brasil"),
  ok("49 91112-3456", "5549911123456"),
  // sem "+", o número de fora não é reconhecido: vira um brasileiro inválido ou fica como está
  nao("14155550100", "numero_invalido"),
  nao("0014155550100", "numero_invalido"),
  nao("00 55 48 98844-6890", "numero_invalido"),
  // tamanho errado
  nao("98844-6890", "numero_invalido"),
  nao("8844-6890", "numero_invalido"),
  nao("+55 48 9884-468", "numero_invalido"),
  nao("+55 48 98844-68900", "numero_invalido"),
  nao("55489884468901", "numero_invalido"),
  nao("+55", "numero_invalido"),
  nao("+", "numero_invalido"),
  nao("", "numero_invalido"),
  nao("   ", "numero_invalido"),
  // DDD com zero, local começando com 0 ou 1, 13 dígitos sem o 9
  nao("10 98765-4321", "numero_invalido"),
  nao("+55 08 98844-6890", "numero_invalido"),
  nao("11 1234-5678", "numero_invalido"),
  nao("11 0234-5678", "numero_invalido"),
  nao("5511887654321", "numero_invalido"),
  nao("55 11 2 2345-6789", "numero_invalido"),
  // "0" + operadora + DDD (só vale para quem liga, seção 8.1)
  nao("0 21 48 98844-6890", "numero_invalido"),
  // outro caractere: letra, ramal, barra, "++", tabulação, quebra de linha, espaço Unicode
  nao("48 98844-6890 ramal 2", "numero_invalido"),
  nao("48 98844-6890;ext=2", "numero_invalido"),
  nao("48/98844-6890", "numero_invalido"),
  nao("++55 48 98844-6890", "numero_invalido"),
  nao("55+48988446890", "numero_invalido"),
  nao("\t48 98844-6890", "numero_invalido"),
  nao("48 98844-6890\n", "numero_invalido"),
  nao("48 98844-6890", "numero_invalido"),
  nao("４８ 98844-6890", "numero_invalido"),
  nao("abc", "numero_invalido"),
];

/**
 * A forma canônica de um número já guardado com o país, só dígitos (Y2; a telefone_canonico do
 * banco): o identificador "telefone", o contatos.telefone, a lista do modo teste. Só o Brasil, e
 * nunca põe o 55.
 */
export interface CasoCanonico {
  readonly guardado: string;
  readonly canonica: string | null;
}

const can = (guardado: string, canonica: string | null): CasoCanonico => ({ guardado, canonica });

export const CASOS_CANONICO: readonly CasoCanonico[] = [
  // o celular com o 9, o fixo e o DDD 49 do Brasil: como estão
  can("5548988446890", "5548988446890"),
  can("554833334444", "554833334444"),
  can("5549911123456", "5549911123456"),
  can("5511912345678", "5511912345678"),
  // o celular antigo, sem o 9 (local de 6 a 9): ganha o 9
  can("554888446890", "5548988446890"),
  can("551161234567", "5511961234567"),
  // de fora do Brasil, guardado sem o "+": nunca vira do Brasil
  can("49911123456", null),
  can("499111234567", null),
  can("14155550100", null),
  can("351912345678", null),
  can("5491112345678", null),
  // sem o país, com "+" ou formatado: não é forma guardada
  can("48988446890", null),
  can("4888446890", null),
  can("+5548988446890", null),
  can("55 48 98844-6890", null),
  can("(48) 98844-6890", null),
  can("", null),
  // o resto do Brasil fora do formato
  can("5548888446890", null),
  can("5508988446890", null),
  can("550898844689", null),
  can("5548188446890", null),
  can("554813334444", null),
  can("55489884468901", null),
];
