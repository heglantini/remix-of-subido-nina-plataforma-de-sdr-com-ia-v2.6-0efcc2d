// A fila das gravações das observações da gaveta do Kanban (spec, 3.3).
// As observações se gravam ao sair do campo, no texto ditado e no "Manter" do "Melhorar". Uma gravação
// por vez, na ordem em que foram pedidas: o blur que ainda grava o texto da pessoa termina antes de o
// "Manter" gravar o texto da Nina, e o último valor é o do "Manter".
// - Um texto igual ao último da fila (contando o que está gravando) não entra de novo.
// - Com a fila vazia, ele se compara ao que o banco tem agora. A tela diz o que o banco tinha e em que
//   versão (o `atualizado_em` do contato, que o banco muda a cada gravação); cada gravação da fila diz
//   a versão que deixou. A tela mais velha que a última gravação da fila (o banco de antes, ou a
//   releitura atrasada de uma gravação anterior: grava A, depois B, e a tela ainda mostra A) não é o
//   banco de agora, e vale o último valor que a fila gravou. A tela da mesma versão ou mais nova (a
//   releitura da própria gravação, ou outra pessoa que gravou depois, mesmo um texto que a fila já
//   gravou antes) vale. Sem versão (o modo exemplo, que não fica velho), vale a tela.
// - Depois de um erro, o confirmado não muda, e a próxima tentativa (outro blur, outro "Manter") grava.
// A fila é por contato, dentro da camada de dados que grava (`dono`, as ações do ProvedorDados), e fica
// fora do componente: continua entre fechar e reabrir a gaveta.
// - A fila é da conta que está na tela (o usuário da sessão, `membros.user_id`), e cada pedido leva a
//   conta que o fez. Trocada a conta (`contaDasObservacoes`), o que ainda não foi ao servidor sai da
//   fila, sem gravar, e a fila esquece o que a conta anterior gravou; a gravação que já está no
//   servidor só termina. Um pedido de outra conta (uma tela velha) não entra.
// - A tela relê a conta depois de a sessão trocar, e a RLS deixa qualquer membro ativo alterar as
//   observações: ela não diz quem pediu. Por isso, logo antes de cada gravação, a fila lê a sessão de
//   agora; sem sessão, ou com a de outra conta, nada do que espera grava. A gravação sai com o token
//   dessa sessão conferida (`gravar(valor, token)`), e não com o que o cliente ler depois: se outra aba
//   trocar a sessão entre conferir e mandar, o servidor ainda vê quem pediu. E a casca encerra a fila
//   (`encerrarObservacoes`) quando a sessão troca (o mesmo aviso e a mesma regra da guarda do Layout)
//   e quando desmonta; ela só volta a aceitar pedidos com a conta dita de novo.

type Valor = string | null;

/** A versão do registro: o `atualizado_em` do contato (ISO), ou null quando não se sabe. */
export type VersaoObservacoes = string | null;

/** O que a gravação devolve: falhou, ou deu certo e deixou o registro nesta versão. */
export type GravacaoObservacoes = { ok: false } | { ok: true; versao: VersaoObservacoes };

/** Lê a sessão de agora: o usuário e o token de acesso (null: sem sessão). */
export type SessaoObservacoes = () => Promise<{ usuario: string; token: string } | null>;

/** Grava o valor; `token` é o da sessão conferida (null quando não há sessão a conferir, no modo exemplo). */
export type GravarObservacoes = (valor: Valor, token: string | null) => Promise<GravacaoObservacoes>;

type Item = {
  valor: Valor;
  /** A conta que pediu. */
  conta: string | null;
  /** Quem lê a sessão antes de gravar; null: não há sessão a conferir (o modo exemplo, sem banco). */
  sessao: SessaoObservacoes | null;
  gravar: GravarObservacoes;
  terminar: (ok: boolean | null) => void;
};

type Fila = {
  itens: Item[];
  /** O primeiro item está andando: conferindo a sessão ou no servidor. */
  andando: boolean;
  /** O primeiro item já foi ao servidor: ele só termina. */
  noServidor: boolean;
  /** O último valor que o servidor confirmou, e a versão do registro que essa gravação deixou. */
  confirmado: { valor: Valor; versao: VersaoObservacoes } | null;
};

/** A fila encerrada (a sessão trocou, ou a casca desmontou): nenhum pedido entra até a conta voltar. */
const ENCERRADA = Symbol("encerrada");

type Registro = {
  /** A conta da fila; `undefined` até o primeiro pedido ou a primeira troca. */
  conta: string | null | undefined | typeof ENCERRADA;
  filas: Map<string, Fila>;
};

let registros = new WeakMap<object, Registro>();

function registroDe(dono: object): Registro {
  let r = registros.get(dono);
  if (!r) {
    r = { conta: undefined, filas: new Map() };
    registros.set(dono, r);
  }
  return r;
}

/**
 * A tela, na versão `tela`, já mostra o banco de depois da gravação que deixou a versão `gravada`
 * (ou de mais tarde). Sem a versão da gravação, a tela vale; sem a da tela, não dá para dizer, e vale
 * a gravação.
 */
function telaEmDia(tela: VersaoObservacoes, gravada: VersaoObservacoes): boolean {
  if (gravada === null) return true;
  if (tela === null) return false;
  const t = microssegundos(tela);
  const g = microssegundos(gravada);
  if (g === null) return true;
  if (t === null) return false;
  return t >= g;
}

/**
 * O instante de um `timestamptz` do banco em microssegundos. O `Date.parse` sozinho para no
 * milissegundo, e duas gravações no mesmo milissegundo (12:00:01.123400 e .123456) pareceriam iguais.
 */
export function microssegundos(iso: string): bigint | null {
  const fracao = /^([^.]*T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(.*)$/.exec(iso);
  if (!fracao) {
    const ms = Date.parse(iso);
    return Number.isNaN(ms) ? null : BigInt(ms) * 1000n;
  }
  const [, antes, digitos = "", depois] = fracao;
  const segundos = Date.parse(`${antes}${depois}`);
  if (Number.isNaN(segundos)) return null;
  return BigInt(segundos) * 1000n + BigInt(digitos.slice(0, 6).padEnd(6, "0"));
}

/**
 * Tira das filas o que ainda não foi ao servidor (cada pedido termina com `null`) e recomeça as filas
 * vazias, sem o que a conta anterior gravou. A gravação em curso termina sozinha, sem passar a vez.
 */
function esvaziar(r: Registro): void {
  const velhas = [...r.filas.values()];
  r.filas = new Map();
  for (const fila of velhas) {
    for (const item of fila.itens.splice(fila.noServidor ? 1 : 0)) item.terminar(null);
  }
}

/** A conta que está na tela, para a fila de `dono`. Outra conta: a fila esvazia (`esvaziar`). */
export function contaDasObservacoes(dono: object, conta: string | null): void {
  const r = registroDe(dono);
  if (r.conta === conta) return;
  const antes = r.conta;
  r.conta = conta;
  if (antes !== undefined) esvaziar(r);
}

/**
 * Encerra a fila de `dono`: a sessão trocou ou a casca desmontou. O que não foi ao servidor sai sem
 * gravar, e nenhum pedido entra até a conta ser dita de novo (`contaDasObservacoes`).
 */
export function encerrarObservacoes(dono: object): void {
  const r = registros.get(dono);
  if (!r) return;
  r.conta = ENCERRADA;
  esvaziar(r);
}

/** O token da sessão de agora, se ela for a da conta que pediu (senão, null). */
async function sessaoDoPedido(sessao: SessaoObservacoes, conta: string | null): Promise<string | null> {
  try {
    const s = await sessao();
    return s !== null && s.usuario === conta && s.token ? s.token : null;
  } catch {
    return null;
  }
}

function andar(r: Registro, filas: Map<string, Fila>, contatoId: string, fila: Fila): void {
  if (fila.andando) return;
  const item = fila.itens[0];
  if (!item) return;
  fila.andando = true;
  const fim = (g: GravacaoObservacoes) => {
    if (g.ok) fila.confirmado = { valor: item.valor, versao: g.versao };
    fila.itens.shift();
    fila.andando = false;
    fila.noServidor = false;
    item.terminar(g.ok);
    if (fila.itens.length) andar(r, filas, contatoId, fila);
    else if (!fila.confirmado) filas.delete(contatoId);
  };
  const comecar = (token: string | null) => {
    fila.noServidor = true;
    let promessa: Promise<GravacaoObservacoes>;
    try {
      promessa = item.gravar(item.valor, token);
    } catch {
      promessa = Promise.resolve({ ok: false });
    }
    promessa.then(
      (g) => fim(g?.ok ? { ok: true, versao: g.versao ?? null } : { ok: false }),
      () => fim({ ok: false }),
    );
  };
  // sem sessão a conferir (o modo exemplo), a gravação começa já
  const sessao = item.sessao;
  if (!sessao) {
    comecar(null);
    return;
  }
  void sessaoDoPedido(sessao, item.conta).then((token) => {
    // saiu da fila enquanto a sessão era lida: a conta trocou, ou a fila foi encerrada
    if (fila.itens[0] !== item) return;
    // a sessão já não é a de quem pediu: nada desta conta que espera grava mais
    if (token === null || r.conta !== item.conta) {
      esvaziar(r);
      return;
    }
    // a gravação leva o token conferido: o servidor vê a sessão de quem pediu
    comecar(token);
  });
}

/**
 * Pede a gravação das observações do contato. `dono` é a camada de dados que grava (as `acoes` do
 * useDados); `conta` é a conta que está na tela (o `user_id` do Eu); `sessao` lê o usuário e o token da
 * sessão de agora (null no modo exemplo); `banco` é o que o banco tem agora (o `contato.observacoes` que a
 * tela vê) e `versao`, a versão em que a tela o leu (o `contato.atualizado_em`); `gravar` faz a
 * gravação com o token da sessão conferida e devolve se o servidor confirmou, com a versão nova do registro. Devolve, quando acabar,
 * `true` (gravou), `false` (falhou) ou `null` (não precisou gravar, ou não gravou porque a conta ou a
 * sessão trocou, ou a fila foi encerrada).
 */
export function gravarObservacoes(
  dono: object,
  contatoId: string,
  valor: Valor,
  {
    conta,
    sessao,
    banco,
    versao,
    gravar,
  }: {
    conta: string | null;
    sessao: SessaoObservacoes | null;
    banco: Valor;
    versao: VersaoObservacoes;
    gravar: GravarObservacoes;
  },
): Promise<boolean | null> {
  const r = registroDe(dono);
  if (r.conta === undefined) r.conta = conta;
  else if (r.conta !== conta) return Promise.resolve(null);
  const filas = r.filas;
  let fila = filas.get(contatoId);
  if (!fila) {
    fila = { itens: [], andando: false, noServidor: false, confirmado: null };
    filas.set(contatoId, fila);
  }
  const ultimo = fila.itens[fila.itens.length - 1];
  if (ultimo) {
    if (ultimo.valor === valor) return Promise.resolve(null);
  } else {
    // a tela mais velha que a última gravação da fila não é o banco de agora: vale o que ela gravou
    const c = fila.confirmado;
    const referencia = c && !telaEmDia(versao, c.versao) ? c.valor : banco;
    if (referencia === valor) return Promise.resolve(null);
  }
  const f = fila;
  const m = filas;
  return new Promise((terminar) => {
    f.itens.push({ valor, conta, sessao, gravar, terminar });
    andar(r, m, contatoId, f);
  });
}

/** Para os testes: esquece todas as filas. */
export function limparFilasObservacoes(): void {
  registros = new WeakMap();
}
