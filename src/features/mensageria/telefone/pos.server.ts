// O pós de uma ligação por telefone (spec, seção 9.5, com a Y5 da revisão 5):
// a equipe, e depois a telefone_pos_concluir numa transação só (a oposição da análise, o encerrar,
// a decisão do texto e, com true, soltar a bolha e a acordar_motor, com o prazo de 30 min dentro
// dela). O mesmo caminho serve o pós-chamada da linha (na nina-ligacoes) e as presas (na
// nina-worker), que fecham a ligação cujo pós não chegou.
import { pediuEquipe } from "../ligacoes/rotas.server";
import { FUNCAO_WORKER } from "../nucleo/endereco-edge";
import type {
  FimTelefone,
  PortasTelefone,
  PosConcluir,
  PosNaoGravado,
  ResultadoDepois,
  ResultadoPos,
} from "./portas";
import { alcanceOuErro } from "./texto-depois.server";
import { CAMPO_NAO_LIGAR, type LigacaoTelefone } from "./tipos";

type Obj = Record<string, unknown>;

function objeto(v: unknown): Obj {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};
}

/** A análise "não ligar" do agente do telefone (seção 10.3): true só com o valor booleano true. */
export function analiseNaoLigar(data: Obj): boolean {
  const resultados = objeto(objeto(data["analysis"])["data_collection_results"]);
  return objeto(resultados[CAMPO_NAO_LIGAR])["value"] === true;
}

/**
 * Quem fecha: o pós-chamada da linha (na nina-ligacoes), a passada das presas (na nina-worker),
 * quando o pós não chegou, ou a desativação, que fecha as presas da própria linha antes de apagá-la
 * (AA2; AB4: roda fora da nina-worker e não presume a versão dela, então a decisão é sempre false).
 */
export type OrigemDoPos = "pos" | "presas" | "desativar";

/**
 * A decisão do texto que vai para a telefone_pos_concluir (seções 9.5 e 9.6 da spec v6, Y5): só a
 * ligação de telefone concluída, sem a equipe e ainda sem decisão pode receber true, pela
 * textoDepoisAlcanca. O pós roda na nina-ligacoes e lê na hora a nina-worker antes de mandar true:
 * sem ela nova, manda false (sem a repetirDecisoesDoTelefone do W4, a decisão não fica pendente;
 * desvio 23). As presas rodam na própria nina-worker e não conferem; o prazo de 30 min, contado do
 * fim real da chamada, fica com a RPC. P2-7: a leitura do alcance que falha lança (o pós devolve 500
 * e espera o reenvio; as presas repetem na próxima passada), nunca vira false: false é irrevogável
 * na RPC. Só a nina-worker indisponível vira false (a volta de versão). AB4: na desativação, sempre
 * false, sem ler nada.
 */
export async function decisaoDoTexto(
  p: PortasTelefone,
  lig: LigacaoTelefone,
  fim: { status: FimTelefone["status"] },
  agoraMs: number,
  origem: OrigemDoPos,
): Promise<{ textoDepois: boolean; conexaoId: string | null }> {
  const nao = { textoDepois: false, conexaoId: null };
  if (
    lig.canal !== "telefone" ||
    // AB4: a desativação fecha a presa sem texto depois
    origem === "desativar" ||
    // AA2: a ligação legada que perdeu a linha só fecha (a RPC grava false de todo jeito)
    lig.linhaId === null ||
    fim.status !== "concluida" ||
    lig.passouEquipe ||
    lig.textoDepois !== null
  ) {
    return nao;
  }
  const alcance = await alcanceOuErro(p.nina, lig.conversaId, lig.numeroExterno, agoraMs);
  if (!alcance.alcanca) return nao;
  if (origem !== "presas") {
    let pronta = false;
    try {
      pronta = await p.edgePronta({ naHora: true, funcoes: [FUNCAO_WORKER] });
    } catch {
      pronta = false;
    }
    if (!pronta) {
      console.error("linha_pos_chamada", "worker_velho");
      return nao;
    }
  }
  return { textoDepois: true, conexaoId: alcance.conexaoId };
}

/**
 * A identidade que vai para a telefone_pos_concluir (contrato final do PR 1, revisão 3): a linha da
 * ligação (o caminho do callback já conferiu que é a dele; nula só no legado, pelas presas, AA2), o
 * uuid só na saída (o da reserva, a nina_ligacao; nulo na entrada) e sempre o id lido. P1-15: a
 * reserva nunca confirmada (o fechamento sem prova do provedor) vai com o uuid e o provisório
 * esperado, "saida-<uuid>", juntos: se a confirmação gravou o id real antes da trava, a RPC devolve
 * id_divergente sem encerrar, e quem fecha relê a ligação (as presas).
 */
export function identidadeDoPos(
  lig: Pick<LigacaoTelefone, "id" | "linhaId" | "direcao" | "idExterno">,
): Pick<PosConcluir, "linhaId" | "ligacaoId" | "idExterno"> {
  return {
    linhaId: lig.linhaId,
    ligacaoId: lig.direcao === "saida" ? lig.id : null,
    idExterno: lig.idExterno,
  };
}

/** As decisões que recusaram o sim que o servidor mandou: a promessa da voz fica sem cumprir. */
const SIM_RECUSADO: ReadonlySet<ResultadoDepois> = new Set([
  "prazo_vencido",
  "sem_janela",
  "fora_do_teste",
]);

/**
 * O pós (Y5): 1. a equipe, antes de fechar (fechada, a ligação soltaria a conversa); 2. a
 * telefone_pos_concluir, de uma vez (na genérica, a oposição dá sem_numero e nada é gravado).
 * `dados` é o `data` do post_call_transcription ou a conversa inteira lida da ElevenLabs (o mesmo
 * formato). As decisões que não gravam (`PosNaoGravado`: a ligação sumiu, é de outro canal ou de
 * outra linha, ou o id diverge) voltam como texto: são definitivas, e quem chama responde 200 ou
 * só registra, sem repetir. Lança se o banco falhar: nada foi gravado na RPC, e o reenvio ou a
 * passada seguinte das presas repete (a equipe passa uma vez só).
 */
export async function concluirPos(
  p: PortasTelefone,
  lig: LigacaoTelefone,
  fim: FimTelefone,
  dados: Obj,
  agoraMs: number,
  origem: OrigemDoPos,
): Promise<ResultadoPos | PosNaoGravado> {
  let passou = lig.passouEquipe;
  if (pediuEquipe(dados["transcript"]) && !passou) {
    // false aqui é a conversa que já não estava com a Nina (a passagem desta ligação ainda não estava
    // gravada, e a RPC a grava) ou a passagem que outra chamada (a ferramenta da voz) gravou entre a
    // leitura da ligação e esta RPC: nos dois casos a ligação passou, e segue (revisão do PR #76).
    // A ligação que já passou na leitura não chega aqui, nem a devolvida à Nina depois: o pós não a
    // passa de novo. O banco fora lança, e o reenvio repete
    await p.nina.passarParaEquipe(lig.id);
    passou = true;
  }
  const decisao = await decisaoDoTexto(p, { ...lig, passouEquipe: passou }, fim, agoraMs, origem);
  const r = await p.banco.posConcluir({
    ...identidadeDoPos(lig),
    fim,
    naoLigar: analiseNaoLigar(dados),
    ...decisao,
  });
  // o sim recusado pela RPC (fechada depois dos 30 min do fim, sem a janela desta conexão, ou fora
  // do modo teste): a promessa da voz fica sem cumprir (seção 9.6)
  if (typeof r !== "string" && decisao.textoDepois && SIM_RECUSADO.has(r.decisao)) {
    console.error(
      origem === "pos" ? "linha_pos_chamada" : "ligacao_presa",
      `telefone_texto_${r.decisao}`,
    );
  }
  return r;
}
