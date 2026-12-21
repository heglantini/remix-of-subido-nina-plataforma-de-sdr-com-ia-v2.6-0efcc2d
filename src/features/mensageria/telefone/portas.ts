// As portas do servidor da linha de telefone (spec, seção 15). O código da
// telefonia nunca chama tabela, coluna ou RPC nova sem tipo: tudo o que é novo no banco passa por
// PortaBancoTelefone, que nos testes é um dublê em memória e, depois do types.ts oficial, ganha o
// adaptador real (telefone/banco.server.ts, seção 15.1). Até lá, a fábrica de produção
// (padrao.server.ts) devolve null, "indisponível" (S5 da revisão 2): as rotas /linha/... respondem 404,
// as funções de tela devolvem { disponivel: false } e o código do WhatsApp segue como hoje. Os
// dublês ficam só em telefone/__testes__/, e um teste confere que código de produção não os importa.
//
// PortaNina é o que já existe hoje (as tabelas e funções da base até 0077): o adaptador real está
// em nina.server.ts, sobre as funções de hoje, e os testes passam um dublê.
//
// A ElevenLabs não é porta: o cliente (servidor/telefone-elevenlabs.ts) recebe o fetch nas opções,
// como os clientes de hoje, e os testes passam um fetch dublado.
import type { OpcoesValidacao } from "@/features/servidor/http";

import type { ContextoUsuario } from "../configuracao.server";
import type { AgenteVoz, LimitesLigacoes } from "../ligacoes/tipos";
import type { DestinoDoToque } from "../nucleo/motor.server";
import type { ConexaoServidor, Identificador } from "../nucleo/tipos";
import type {
  AjustesLinha,
  CanalLigacao,
  LigacaoTelefone,
  LinhaGravada,
  LinhaLida,
  MarcaOposicao,
  OposicaoLida,
  OrigemOposicao,
  PresetSip,
  ProvedorLinha,
  SegredosLinha,
  SituacaoLinha,
} from "./tipos";

// ---------------------------------------------------------------------------
// O banco novo (envios 1 a 4 da seção 6)
// ---------------------------------------------------------------------------

/** A linha nova, como a ativação grava (seção 9.1, passo 3). */
export type NovaLinha = {
  provedor: ProvedorLinha;
  preset: PresetSip | null;
  numero: string;
  nomeEmpresa: string;
  parametros: LinhaGravada;
  criadoPor: string;
};

/** O que muda junto com os parametros, na mesma gravação com trava. */
export type ExtrasDaLinha = {
  ramalWeb?: import("./tipos").RamalProtegido | null;
  situacao?: SituacaoLinha;
  /** O número importado; null limpa. */
  idExterno?: string | null;
  /** O segredo do pós-chamada, em texto puro: o adaptador cifra com aadLinha. */
  ligacaoHmac?: string;
  /** Ao trocar o destino cifrado, grave os ajustes junto do carimbo, na mesma instrução. */
  ajustes?: Partial<AjustesLinha>;
};

/** As colunas linha_* de ligacao_agentes (seção 5.3), com a linha a que pertencem. */
export type GemeoLido = {
  agenteId: string;
  linhaIdExterno: string | null;
  linhaVersaoConfig: number;
  linhaSincronizadoEm: string | null;
  linhaErroSincronia: string | null;
  /** A trava da linha inteira (a mesma do WhatsApp, L33). */
  atualizadoEm: string;
};

/** A gravação do gêmeo, como a Sincronia de agentes-banco.server.ts, só nas colunas linha_*. */
export type SincroniaGemeo = {
  linhaIdExterno?: string | null;
  linhaVersaoConfig?: number;
  linhaSincronizadoEm?: string | null;
  linhaErroSincronia?: string | null;
  /** Só grava se o atualizado_em ainda é este (a trava, L33). */
  seAtualizadoEm?: string;
  /** Só grava se o linha_id_externo ainda é este (null = vazio). */
  seLinhaIdExterno?: string | null;
  /**
   * P2-25: só grava se a linha de telefone com este id ainda existe e tem o `linhaIdExterno` gravado
   * em `criados` (tipo agente), na mesma instrução. O adaptador real faz a condição no mesmo UPDATE
   * (desvio 106); quem chama confere de novo depois de gravar e retira o próprio id se a linha saiu.
   */
  seDaLinha?: string;
  /**
   * P2-28: com `seDaLinha`, só grava se a linha ainda está numa destas situações (nunca
   * `desativando`) e a vez dela ainda é deste dono, dentro do prazo, na mesma instrução: a
   * desmontagem que tomou a vez (e já zerou as colunas) torna a publicação tardia impossível. O
   * adaptador real faz a condição no mesmo UPDATE (desvio 111).
   */
  seVez?: { dono: string; situacoes: readonly LinhaLida["situacao"][] };
};

/** A entrada pela telefone_iniciar_entrada (seção 7.1, com as classes do S2). */
export type EntradaTelefone = {
  linhaId: string;
  /**
   * O número de quem liga: na forma canônica brasileira (dígitos), ou, de fora do Brasil, o E.164
   * com o "+" (Y2), que só a genérica grava em numero_externo, para mostrar. null = oculto ou não
   * identificado.
   */
  numero: string | null;
  /**
   * p_vinculavel. true = a entrada vinculável (S2): procura a ficha pelo número. false = a genérica: grava num
   * contato novo e isolado, com o `nome` ("Número oculto" ou "Número não confirmado"), nunca numa
   * ficha existente.
   */
  vinculavel: boolean;
  nome: string;
  /** O conversation_id da ElevenLabs. */
  idExterno: string;
  agenteId: string | null;
  idChamada: string | null;
};

export type InicioTelefone = {
  ligacaoId: string | null;
  conversaId: string | null;
  permitida: boolean;
  /** sem_linha, fora_do_teste, limite_*, ligacao_de_outro_canal, ligacao_invalida... */
  motivo: string | null;
};

/** A reserva pela telefone_iniciar_saida (seção 7.1). O número já na forma discável (dígitos). */
export type SaidaTelefone = {
  conversaId: string;
  agenteId: string;
  objetivo: string | null;
  numero: string;
};

export type ReservaTelefone = {
  ligacaoId: string | null;
  idExterno: string | null;
  permitida: boolean;
  motivo: string | null;
};

/** A marca de oposição (telefone_oposicao_marcar). */
export type MarcaDeOposicao =
  { origem: "voz"; ligacaoId: string } | { origem: "equipe"; numero: string; membroId: string };

/**
 * O destino preso da rodada (W9 restrito pelo Y1, seção 9.5): o que a telefone_destino_autorizado lê
 * das colunas rodadas.telefone_conexao_id e telefone_numero. Só a rodada pós-telefone pura prende.
 * presa = false: a guarda do envio não se aplica, e o envio segue como hoje. presa = true com a
 * conexão nula (a conexão foi apagada) ou o número nulo: o envio falha com destino_da_ligacao_mudou.
 * podeReceber (AA1 e AB2, a 4ª coluna, `pode_receber`): nulo sem destino preso; com ele, se o
 * número preso pode receber agora: o modo teste desligado, ou o número na lista para a conversa da
 * rodada (AA1), e, na conexão presa da Meta, a prova inteira da janela, a mesma da telefone_depois
 * (a telefone_janela_vale do PR 1, desvio 34): um só identificador `telefone` da ficha nessa
 * conexão, igual ao número, e a fala do lead por ela nas últimas 24 h (AB2, Y3 e P1-9; desde a
 * v2.1, só a fala do próprio número, pelo autor gravado, e a de antes dela sem autor). A conexão
 * presa apagada não tem janela a conferir (o envio já falha com destino_da_ligacao_mudou).
 * `motivo` (AB2, a 5ª coluna, `motivo text`, contrato do PR 1 em 6678d56) diz a primeira que
 * falhou: fora_do_teste ou janela_fechada (nulo quando pode, ou sem destino preso). false antes de
 * gerar: a rodada conclui vazia; no envio: falha de vez com o motivo, sem chamar o gateway.
 * `destino` (AD2, a 6ª coluna, `destino text`, no mesmo snapshot): o valor GUARDADO do identificador
 * que o pedido usa, pela regra do P2-20 (§9.5): o identificador `telefone` da ficha da conversa da
 * rodada com a forma canônica do número preso, o da conexão presa primeiro e, no empate, o mais
 * recente. Na Meta, é o mesmo identificador único que prova a janela. Nulo sem destino preso, ou
 * quando nenhum identificador da ficha tem a forma canônica do número (o envio falha com
 * destino_da_ligacao_mudou, sem chamar o gateway). O envio usa este valor como o `to`, sem outro I/O
 * entre a leitura e o pedido (AC3).
 */
export type DestinoPreso = {
  presa: boolean;
  conexaoId: string | null;
  numero: string | null;
  podeReceber: boolean | null;
  motivo: MotivoNaoRecebe | null;
  destino: string | null;
};

/** Por que o número preso não pode receber agora (AB2). */
export type MotivoNaoRecebe = "fora_do_teste" | "janela_fechada";

/**
 * O retorno da telefone_prender_destino (W9, Y8): presa (gravou), ja_presa (o mesmo par já estava),
 * outro_destino (outro par já estava), rodada_invalida (a rodada sumiu ou já fechou) e
 * argumento_invalido (conexão nula ou número fora da forma canônica brasileira, Y2).
 */
export type ResultadoPrender =
  "presa" | "ja_presa" | "outro_destino" | "rodada_invalida" | "argumento_invalido";

/** O que a rodada lê de cada ligação por telefone pelo id_externo (seção 9.5). */
export type LigacaoNaRodada = {
  id: string;
  canal: CanalLigacao;
  /** ligacoes.linha_id (contrato final do PR 1): null na do WhatsApp e na legada que perdeu a linha. */
  linhaId: string | null;
  status: LigacaoTelefone["status"];
  passouEquipe: boolean;
  /**
   * ligacoes.marco_fim_em (Y5, PR 1): o marco estável do fim, gravado na primeira vez que a ligação
   * encerra (o fim informado, ou o início mais a duração, ou agora, entre o início e o menor de agora
   * e do teto de 32 min); o reenvio não o move. null = aberta.
   */
  marcoFimEm: string | null;
  textoDepois: boolean | null;
  /** O par que a decisão do pós autorizou (texto_conexao_id e texto_numero); null sem true. */
  textoConexaoId: string | null;
  textoNumero: string | null;
};

/** O retorno da telefone_atender (seção 7.0). */
export type ResultadoAtender =
  "ok" | "revisao_mudou" | "sem_linha" | "agente_nao_encontrado" | "ativo_nao_atende";

/**
 * A decisão do texto que a telefone_pos_concluir devolve (Y5, a coluna `decisao`): armada (gravou
 * true, soltou a bolha e chamou a acordar_motor), gravada (gravou; com true fora da Nina, ou false),
 * ja_decidida (a primeira decisão fica), conexao_invalida (true com a conexão nula ou inativa: a RPC
 * grava false), prazo_vencido (passaram 30 min do marco_fim_em: grava false) e nao_elegivel (não
 * concluída ou passada para a equipe: não grava), sem_janela (P1-1 e P1-9 do PR 1: na Meta, sem a
 * prova da janela desta conexão para o número da ligação; grava false) e fora_do_teste (AA1: o modo
 * teste ligado e o número que ligou fora da lista; grava false).
 */
export type ResultadoDepois =
  | "armada"
  | "gravada"
  | "ja_decidida"
  | "conexao_invalida"
  | "prazo_vencido"
  | "nao_elegivel"
  | "sem_janela"
  | "fora_do_teste";

/**
 * As decisões da telefone_pos_concluir que não gravam nada (contrato final do PR 1, revisão 3):
 * nao_encontrada (nenhuma ligação com o uuid ou o id), ligacao_de_outro_canal (não é de telefone ou
 * não é desta linha; também a linha apagada no meio do pós, P1-13: quem fecha é o pós do legado,
 * pelas presas, sem a linha) e id_divergente (achada pelo uuid, já confirmada com outro id, também
 * com o provisório esperado do fechamento sem prova; ou achada só pelo id, que mudou depois da
 * trava; P1-15). O pós-chamada responde 200 sem repetir. As presas relêem a ligação depois de
 * id_divergente e, se ela ganhou o id real e segue em andamento, a fecham pela conversa lida com
 * esse id; as outras duas são definitivas.
 */
export type PosNaoGravado = "nao_encontrada" | "ligacao_de_outro_canal" | "id_divergente";

/**
 * O pós de uma ligação por telefone numa transação só (Y5): a oposição da análise, o encerrar, a
 * decisão do texto e, com true, soltar a bolha e a acordar_motor. A equipe passa antes, fora dela.
 */
export type PosConcluir = {
  /**
   * p_linha: a linha do caminho do callback (obrigatória). null só nas presas, para a ligação legada
   * que já perdeu a linha (AA2 da revisão 6): a RPC aceita só quando a ligação também não tem linha,
   * e aí a decisão do texto é sempre false.
   */
  linhaId: string | null;
  /** p_ligacao: o uuid da ligação (na saída, o da reserva, a nina_ligacao); a identidade preferida. */
  ligacaoId: string | null;
  /** p_id_externo: o conversation_id confirmado, ou o provisório "saida-<uuid>". Um dos dois. */
  idExterno: string | null;
  fim: FimTelefone;
  /** analysis.data_collection_results.nao_ligar = true: a oposição com origem voz. */
  naoLigar: boolean;
  /**
   * A decisão que o servidor calculou (textoDepoisAlcanca). A RPC só a grava com a ligação de
   * telefone concluída, sem a equipe, sem decisão e dentro dos 30 min do marco do fim; fora do prazo
   * grava false.
   */
  textoDepois: boolean;
  conexaoId: string | null;
};

export type ResultadoPos = {
  ligacaoId: string;
  conversaId: string;
  /** null = não havia oposição a marcar (naoLigar false). */
  oposicao: MarcaOposicao | null;
  decisao: ResultadoDepois;
};

/** A resposta da telefone_saida_previa (P2-11). */
export type PreviaSaida = { motivo: string | null; reavaliarEm: string | null };

export interface PortaBancoTelefone {
  // ---- a linha (linhas_telefone) ----
  /** A linha da instalação (uma só, T3), em qualquer situação. null = não há. */
  lerLinha(): Promise<LinhaLida | null>;
  lerLinhaPorId(id: string): Promise<LinhaLida | null>;
  lerSegredosLinha(id: string): Promise<SegredosLinha>;
  lerRamalWeb(id: string): Promise<import("./tipos").RamalProtegido | null>;
  /** Grava a linha "ativando" com o token cifrado. false = já existe uma (o índice único). */
  criarLinha(nova: NovaLinha, ligacaoToken: string): Promise<{ id: string } | null>;
  /**
   * Grava os parametros (e os extras) só se parametros.atualizadaEm ainda é `seAtualizadaEm`.
   * false = alguém gravou no meio, ou a linha saiu.
   */
  gravarLinha(
    id: string,
    parametros: LinhaGravada,
    seAtualizadaEm: string,
    extras?: ExtrasDaLinha,
  ): Promise<boolean>;
  /**
   * Os Ajustes (seção 11.1, P3-4): grava só as colunas presentes, numa instrução só, sem tocar as
   * outras. false = a linha saiu.
   */
  gravarAjustes(id: string, campos: Partial<AjustesLinha>): Promise<boolean>;
  /** Apaga a linha só se parametros.atualizadaEm ainda é `seAtualizadaEm`. */
  apagarLinha(id: string, seAtualizadaEm: string): Promise<boolean>;
  /**
   * telefone_linha_desativar(p_linha, p_atualizada_em) (seção 7.1, P2-15). importacao_pendente = há
   * parametros.importando sem resolução (U4 da revisão 3): a limpeza espera o "Tentar de novo" ou o
   * "Desistir". em_andamento = uma ligação de telefone da linha em andamento dentro do teto fixo de
   * 32 min; ligacao_presa (AA2) = em andamento há 32 min ou mais: o servidor fecha as presas da
   * linha e tenta de novo. linha_mudou (P2-15) = `atualizadaEm` não nulo e diferente do
   * parametros.atualizadaEm lido sob a trava da linha: nada muda, e o servidor relê e decide de novo
   * (a ativação que renovou o progresso, pelo mesmo carimbo, não é desmontada).
   */
  desativarLinha(
    id: string,
    atualizadaEm: string | null,
  ): Promise<
    | "desativando"
    | "em_andamento"
    | "ligacao_presa"
    | "sem_linha"
    | "importacao_pendente"
    | "linha_mudou"
  >;
  /**
   * As saídas por telefone de hoje (a instalação tem uma linha só), desde a meia-noite de São Paulo:
   * o mesmo que o SQL do teto conta, todas.
   */
  contarSaidasHoje(linhaId: string): Promise<number>;
  /** A última ligação da linha (o diagnóstico). */
  ultimaLigacao(
    linhaId: string,
  ): Promise<{ status: string; motivoFim: string | null; iniciadaEm: string } | null>;

  // ---- os gêmeos (ligacao_agentes.linha_*) ----
  /**
   * Todos os agentes, com as colunas do gêmeo. A lista inteira, mas não uma foto (o adaptador real lê
   * por cursor, em várias leituras): não serve de prova de ausência para apagar um recurso.
   */
  listarGemeos(): Promise<GemeoLido[]>;
  /**
   * P2-2 da revisão 2 do adaptador: algum agente tem este id em linha_id_externo, numa leitura só e
   * pontual. É a conferência de quem apagaria o recurso pela ausência (a recuperação da intenção).
   */
  gemeoRegistrado(idExterno: string): Promise<boolean>;
  gravarGemeo(agenteId: string, s: SincroniaGemeo): Promise<boolean>;
  /** Zera linha_id_externo das linhas com estes ids (a desmontagem da linha). */
  zerarGemeos(idsExternos: readonly string[]): Promise<void>;
  /**
   * P2-6: o fim do Apagar com a telefonia, numa instrução só (sem SELECT antes): apaga a linha do
   * agente só se ele não atende e os dois canais estão vazios (`id_externo` e `linha_id_externo`
   * nulos). false = não apagou (ele voltou a atender, ou uma sincronia recriou um dos dois). A
   * implementação: `delete from ligacao_agentes where id = $1 and not atende and id_externo is null
   * and linha_id_externo is null returning id`.
   */
  apagarAgenteSemCanais(agenteId: string): Promise<boolean>;
  /** ligacao_agente_soltar_canais (seção 7.1). */
  soltarCanais(agenteId: string): Promise<{
    motivo: string | null;
    idExterno: string | null;
    linhaIdExterno: string | null;
  }>;

  // ---- as ligações por telefone (ligacoes.canal, linha_id, numero_externo...) ----
  iniciarEntrada(e: EntradaTelefone): Promise<InicioTelefone>;
  iniciarSaida(s: SaidaTelefone): Promise<ReservaTelefone>;
  /**
   * telefone_saida_previa (P2-11, contrato final do PR 1): as regras da reserva, sem efeito nenhum,
   * para a janela "Como ligar". Sempre uma resposta; `motivo` null = pode ligar. Os motivos são os da
   * reserva, menos agente_indisponivel. `reavaliarEm` só vem com fora_do_horario (o próximo início do
   * horário) e ligacao_em_andamento (o fim do teto mais longo). Só o service_role chama.
   */
  saidaPrevia(conversaId: string, numero: string): Promise<PreviaSaida>;
  /**
   * telefone_pode_discar_2 (o envio 6): null = pode, só quando o banco devolveu 'pode'; senão
   * ligacao_invalida (a reserva sumiu ou não é mais provisória: confirmada durante a espera),
   * sem_linha, saida_desligada, nao_ligar, fora_do_teste, fora_do_horario ou reserva_fechada (U6).
   * A ligacao_invalida e a reserva_fechada não fecham a reserva e aparecem como ligacao_invalida.
   * A resposta que não é texto (inclusive a sem representação) lança: nunca vira "pode".
   */
  podeDiscar(ligacaoId: string): Promise<string | null>;
  /** telefone_saida_confirmar. */
  confirmarSaida(
    ligacaoId: string,
    linhaId: string,
    idExterno: string,
    idChamada: string | null,
  ): Promise<boolean>;
  /** O aviso da transferência só entra no resumo vazio enquanto a chamada está em curso. */
  resumirPedido(id: string, linha: string, resumo: string): Promise<void>;
  /** A ligação pelo id (uuid). */
  lerLigacao(id: string): Promise<LigacaoTelefone | null>;
  /** Instante da passagem, antes de atualizar o resumo ou encerrar a parte da IA. */
  inicioEsperaRamal(id: string): Promise<string | null>;
  /** Identifica a revisão da configuração, da linha, da ligação e da conversa, sem dados pessoais. */
  revisaoTransferencia(linhaId: string, ligacaoId: string, conversaId: string): Promise<string>;
  /** A ligação pelo id_externo (o conversation_id, ou o provisório "saida-<uuid>"). */
  lerLigacaoPorIdExterno(idExterno: string): Promise<LigacaoTelefone | null>;
  /**
   * AA2: as ligações de telefone desta linha em andamento (`ligacoes.linha_id`, `canal = 'telefone'`,
   * `status = 'em_andamento'`), das mais antigas para as mais novas. Lança se o banco falhar.
   */
  ligacoesEmAndamentoDaLinha(linhaId: string): Promise<LigacaoTelefone[]>;
  /**
   * telefone_pos_concluir (Y5, contrato final do PR 1): tudo ou nada, com a linha, o uuid e o id, os
   * 8 dados do encerrar, p_nao_ligar, p_texto_depois e p_conexao. As decisões que não gravam
   * (`PosNaoGravado`) voltam como texto. Com armada, a própria RPC chama a acordar_motor. Lança se o
   * banco falhar (nada foi gravado, e o reenvio ou as presas repetem).
   */
  posConcluir(p: PosConcluir): Promise<ResultadoPos | PosNaoGravado>;
  /** O canal, o texto_depois e o par autorizado das ligações destes id_externo (a rodada, 9.5). */
  ligacoesNaRodada(idsExternos: readonly string[]): Promise<Map<string, LigacaoNaRodada>>;
  /**
   * telefone_prender_destino (W9, Y8): a rodada pós-telefone pura grava o par autorizado antes de
   * gerar. O número já vem na forma canônica brasileira (a RPC não normaliza). Lança se o banco
   * falhar.
   */
  prenderDestinoDaRodada(
    rodadaId: string,
    conexaoId: string | null,
    numero: string | null,
  ): Promise<ResultadoPrender>;
  /**
   * telefone_destino_autorizado (W9, com a AA1 e a AB2): o destino preso e se ele pode receber
   * agora, com o motivo, lido antes de gerar e em cada tentativa do envio. Lança se o banco falhar
   * (a rodada falha passageira; o envio não sai e falha como erro_interno passageiro).
   */
  destinoAutorizadoDaRodada(rodadaId: string): Promise<DestinoPreso>;
  /**
   * P2-1 da revisão da integração: a rodada tem o destino preso? É o `presa` da
   * telefone_destino_autorizado (rodadas.telefone_numero não nulo), numa leitura simples da tabela
   * rodadas, sem a RPC: o envio da rodada comum não depende dela. A rodada que não existe não está
   * presa (a RPC devolveria o mesmo). Lança se o banco falhar (o envio não sai e falha como
   * erro_interno passageiro).
   */
  rodadaTemDestinoPreso(rodadaId: string): Promise<boolean>;

  // ---- quem atende (S7) ----
  /**
   * telefone_atender (seção 7.1): grava atende, atendePendente = true e uma revisão nova, numa
   * transação só, em qualquer situação da linha, com a trava pela revisão (parametros.atualizadaEm).
   * Nunca grava o eleven.agenteId: só a reconciliação, depois do GET do número. sem_linha = não há
   * linha, e o Atender de hoje vale (ligacao_agente_atender, com a compensação). Lança se o banco
   * falhar.
   */
  atender(agenteId: string, revisao: string): Promise<ResultadoAtender>;

  // ---- o "não ligar" (telefone_oposicoes) ----
  marcarOposicao(m: MarcaDeOposicao): Promise<MarcaOposicao>;
  liberarOposicao(
    numero: string,
    membroId: string,
  ): Promise<"liberada" | "sem_oposicao" | "membro_invalido" | "argumento_invalido">;
  listarOposicoes(): Promise<OposicaoLida[]>;
  /** As oposições ativas destes números (dígitos discáveis). */
  oposicoesDe(numeros: readonly string[]): Promise<Map<string, OposicaoLida>>;
}

// ---------------------------------------------------------------------------
// O que já existe (a base até 0077)
// ---------------------------------------------------------------------------

/** Um agente de voz (a linha de ligacao_agentes, só as colunas que já existem). */
export type AgenteDaTela = AgenteVoz & {
  id: string;
  atende: boolean;
  idExterno: string | null;
  /** versao_config do canal WhatsApp (a aba Agentes compara com VERSAO_AGENTE). */
  versaoConfig: number;
  sincronizadoEm: string | null;
  erroSincronia: string | null;
};

/** A ligação de hoje pelo id_externo (acharLigacao) e o fim (encerrarLigacao). */
export type FimTelefone = {
  status: "concluida" | "nao_completada";
  encerradaEm: string | null;
  duracaoS: number | null;
  motivoFim: string | null;
  resumo: string | null;
  transcricao: { papel: string; texto: string; segundos: number | null }[];
  custoCreditos: number | null;
};

/**
 * Um número do contato (Y10, variante B): um identificador `telefone` da ficha, ou o
 * `contatos.telefone`. As duas origens vêm separadas, para a regra do número: o identificador, e o
 * `contatos.telefone` igual a um identificador `telefone` da mesma ficha, seguem a regra estrita do
 * número guardado; o `contatos.telefone` diferente é digitado e passa pela `numeroParaDiscar`.
 */
export type NumeroGuardado = { valor: string; origem: "identificador" | "contato" };

export interface PortaNina {
  /** A chave da ElevenLabs guardada (finalidade voz), decifrada. null = não há. Lança se não abriu. */
  chaveDaVoz(): Promise<string | null>;
  /** O resumo da chave da voz, para os requisitos (sem a chave). */
  chaveDaVozAtiva(): Promise<boolean>;
  /** A voz do cartão Voz. null = não escolhida. */
  vozPadrao(): Promise<string | null>;
  contexto(): Promise<{ texto: string; criadoEm: string | null }>;
  limites(): Promise<LimitesLigacoes>;
  /** As ligações pelo WhatsApp estão ativas (parametros.ligacoes da conexão em "ativa"). */
  ligacoesAtivas(): Promise<boolean>;
  /**
   * Todos os agentes, do mais antigo ao mais novo. P2-2 da revisão 2 do adaptador: a lista inteira,
   * sem o teto de linhas do PostgREST (o adaptador real lê por cursor).
   */
  listarAgentes(): Promise<AgenteDaTela[]>;
  /** O agente que atende (cria o "Nina" padrão se não há nenhum, L2). Lança se o banco falhar. */
  garantirAgenteQueAtende(membroId: string): Promise<AgenteDaTela>;
  /** O nome da empresa do onboarding (nomeDaEmpresa). null = não há. */
  nomeDaEmpresa(): Promise<string | null>;
  /** O lead da conversa para o nina_lead (lerLeadDaLigacao): a ficha inteira (Y1). */
  lead(
    conversaId: string,
    idExternoAtual?: string,
  ): Promise<{ nome: string | null; texto: string }>;
  /** O lead restrito da entrada (seção 9.3): o primeiro nome do contato. */
  primeiroNome(conversaId: string): Promise<string | null>;
  modoDaConversa(conversaId: string): Promise<string | null>;
  modoTeste(): Promise<boolean | null>;
  /** ligacao_encerrar (a mesma RPC, recriada no envio 4 com o canal). */
  encerrar(
    idExterno: string,
    fim: FimTelefone,
  ): Promise<{ ligacaoId: string; conversaId: string } | null>;
  /**
   * ligacao_passar_para_equipe (o servidor confere o canal e a linha antes). true: passou agora;
   * false: não passou agora, porque a ligação já tinha passado (uma vez por ligação: a conversa pode
   * ter voltado para a Nina depois) ou a conversa já não estava com a Nina (a passagem fica gravada
   * do mesmo jeito). Quem precisa saber se a equipe está com a conversa lê o modo. Nunca é falha: o
   * banco fora lança.
   */
  passarParaEquipe(ligacaoId: string): Promise<boolean>;
  /** Acorda o worker (com renovar). Nunca lança. */
  acordar(destino: DestinoDoToque | null): Promise<void>;
  /** O id do membro admin ativo da sessão; null = não é. */
  membroAdmin(ctx: ContextoUsuario): Promise<string | null>;
  /** O id do membro ativo da sessão; null = não é. */
  membroAtivo(ctx: ContextoUsuario): Promise<string | null>;
  atendenteAtivo(id: string): Promise<boolean>;
  /**
   * A conversa existe e o membro da sessão a vê: o contato e os números dele (seção 8.2), cada um
   * com a origem (Y10, variante B). P2-4: a leitura usa o cliente da sessão (`ctx.supabase`, com a
   * RLS da conversa, como a saída pelo WhatsApp), nunca o cliente do servidor; null = a conversa não
   * existe ou o membro não a vê. Leitura, reserva e oposição só seguem depois dela.
   */
  numerosDoContato(
    ctx: ContextoUsuario,
    conversaId: string,
  ): Promise<{ contatoId: string; nome: string | null; valores: NumeroGuardado[] } | null>;

  // ---- o tronco da Meta na reconciliação de quem atende (P2-2) ----
  /**
   * O canal da Meta vivo agora: a conexão ativa com as ligações pelo WhatsApp em "ativa" e o tronco
   * na ElevenLabs. null = sem o canal. A reconciliação lê no instante da vez e de novo antes de cada
   * mutação. Lança se o banco falhar. Produção: `canalMetaDasLigacoes` (configuracao/tronco-meta).
   */
  canalMeta(): Promise<{ conexaoId: string; troncoId: string } | null>;
  /**
   * Grava o espelho do agente do tronco (parametros.ligacoes.eleven.agenteId da conexão), com a trava
   * das ligações. AE1: só se o tronco das ligações ainda é `troncoId` (o que o GET da reconciliação
   * leu). true = gravado, ou nada a espelhar (as ligações saíram); false = o tronco é outro, ou a
   * trava foi disputada demais. Lança se o banco falhar. Produção:
   * `espelharAgenteDoTronco(conexaoId, null, id, troncoId)`.
   */
  espelharMeta(conexaoId: string, troncoId: string, agenteEleven: string): Promise<boolean>;

  // ---- o texto depois da ligação (seção 9.5) ----
  conexaoAtiva(): Promise<ConexaoServidor | null>;
  /** O destino que o gateway escolheria (nucleo/banco.server.ts, destinoDoContato), na ordem dele. */
  destinoDoContato(conversaId: string, conexaoId: string): Promise<Identificador[]>;
  /**
   * P2-5 e Y3 (com o P1-9 do PR 1): a prova da janela da Meta, lida de uma vez. Os identificadores
   * `telefone` da ficha da conversa, cada um com a conexão dele (`contato_identificadores.conexao_id`,
   * nulo = de nenhuma), e a última fala do lead NESTA conversa com `conexao_id` igual ao dado, nunca
   * o `ultima_do_lead_em` agregado, por autor (desde a v2.1: o número que falou, e à parte as que
   * contam para qualquer número). Conta a lista fechada de fala e a ligação pelo WhatsApp por esta
   * conexão pela regra da base (a do lead mesmo sem ser atendida, 0028; a da empresa só atendida,
   * 0035); a bolha da ligação por telefone e o evento administrativo não contam. É a mesma regra da
   * telefone_depois (P1-9). Lança se o banco falhar.
   */
  janelaDoContato(conversaId: string, conexaoId: string): Promise<JanelaDoContato>;
}

/** A prova da janela da Meta (P2-5, Y3 com o P1-9). */
export type JanelaDoContato = {
  telefones: { valor: string; conexaoId: string | null }[];
  /**
   * A última fala do lead pela conexão pedida, por autor (a forma canônica do número que falou; ISO):
   * a fala e a ligação do lead (v2.1, 9ª revisão do Sol no PR #75) e a ligação da empresa atendida,
   * pelo número discado (10ª revisão). Sem chave = nenhuma.
   */
  falas: Record<string, string>;
  /**
   * A última das que contam para qualquer número pela conexão pedida (ISO): a fala e as ligações
   * gravadas sem o número (de antes da v2.1, ou a saída pelo servidor de antes). null = nenhuma.
   */
  ultimaSemAutorEm: string | null;
};

/** O que a lógica da linha recebe: as duas portas e as opções do fetch e do relógio. */
export type PortasTelefone = {
  banco: PortaBancoTelefone;
  nina: PortaNina;
  /** fetch e prazo dos pedidos à ElevenLabs (os testes passam um fetch dublado). */
  http?: OpcoesValidacao;
  /** O ref do projeto (os endereços da edge); ausente = o do site (refDoSite). */
  ref?: string | null;
  /** Relógio (ms desde 1970); ausente = Date.now(). */
  agoraMs?: () => number;
  /**
   * U7 da revisão 3: as funções publicadas da edge declaram a telefonia (edge-pronta.ts). A fábrica
   * de produção liga em edgeProntaParaLinha; os dublês respondem o que o teste pede. Com `naHora`
   * (W6 da revisão 4: ativar, ligar e retomar a ativação), lê sem a guarda de 5 min, e a falha
   * conta como velha. Com `funcoes`, confere só estas (o pós-chamada confere só a nina-worker antes
   * de soltar a bolha, seção 9.5); sem elas, a nina-worker e a nina-ligacoes.
   */
  edgePronta: (opcoes?: {
    naHora?: boolean;
    funcoes?: readonly string[];
    transferencia?: boolean;
    navegador?: boolean;
  }) => Promise<boolean>;
};

export type { OrigemOposicao };
