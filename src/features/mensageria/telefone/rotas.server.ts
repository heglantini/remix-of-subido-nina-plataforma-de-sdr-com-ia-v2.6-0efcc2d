// Os callbacks da linha de telefone (spec, seções 4, 9.3, 9.5 e 12): o que a
// ElevenLabs chama durante uma ligação por telefone, em POST /nina-ligacoes/linha/<linha>/<ação>
// (início, equipe, não ligar e pós-chamada). A edge (src/edge/ligacoes.server.ts) só confere o caminho
// e o método e entrega aqui o Request original e o ambiente dela.
//
// Sem o adaptador (a fábrica de produção hoje), toda rota responde 404, igual a um caminho
// desconhecido, sem ler nem gravar nada. Com ele, as rotas não conferem a versão das funções (seção
// 12): quem as atende é a nina-ligacoes nova por construção, e o início tem só 4 s. O único ponto do
// pós que entrega trabalho ao worker, a decisão true do texto, confere a nina-worker na hora.
//
// Toda leitura com efeito e toda gravação ficam amarradas ao canal telefone, à linha do caminho e à
// ligação: a sessão leva o ligacoes.id (T29), e o pós confere o número da linha.
import { lerConversaEleven } from "@/features/servidor/telefone-elevenlabs";
import { emSegundoPlano } from "@/lib/segundo-plano";

import { agenteAtrasDoContexto } from "../ligacoes/contexto";
import { primeiroNome } from "../ligacoes/contexto";
import {
  assinaturaPosChamadaConfere,
  bearerConfere,
  cabecalhoPosChamadaPlausivel,
} from "../ligacoes/assinatura";
import { ehObjeto } from "../ligacoes/gravadas";
import {
  abrirTeto,
  codigo,
  CONTEXTO_ENCERRAR_NEUTRO,
  direcaoInformada,
  encerradaEm,
  fimDaTranscricao,
  lerCorpo,
  lerJson,
  ligacaoDaSaida,
  MAX_CORPO,
  MAX_CORPO_POS_CHAMADA,
  respostaDoInicio,
  SAUDACAO_NEUTRA,
  type Teto,
} from "../ligacoes/rotas.server";
import { livre, loginDoAtendente } from "./ramal";
import { atualizarPresenca, mesmaReserva } from "./presenca.server";
import { destinoDaEquipe, pedidoDaLigacao, suportaTransferencia } from "./transferencia";
import { dentroDoHorario } from "./horario";
import { assinarSessao, ID_CONVERSA_ELEVEN, lerSessao } from "../ligacoes/sessao";
import { CABECALHO_SESSAO, TETO_INICIO_MS, validadeDaSessao } from "../ligacoes/tipos";
import { AMBIENTE_SITE, type Ambiente } from "../nucleo/ambiente";
import type { DestinoDoToque } from "../nucleo/motor.server";
import {
  aberturaEntrada,
  LEAD_COM_EQUIPE_TELEFONE,
  LEAD_ENTRADA,
  LEAD_SEM_NUMERO_RETORNO,
  LEAD_SEM_REGISTRO,
  linhaPorEscrito,
  MENSAGEM_EQUIPE_JA_TELEFONE,
  MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE,
  MENSAGEM_EQUIPE_TELEFONE,
  SAUDACAO_LIMITE_TELEFONE,
} from "./falas";
import { carimbo, gemeosDaLinha } from "./gravada";
import {
  ANI_NACIONAL_PROVADO,
  canonicaDoChamador,
  canonicaDoRecebido,
  numeroDoChamador,
  telefoneCanonico,
  type Chamador,
  type RotaAni,
} from "./numero";
import { portasOuProducao } from "./padrao.server";
import { pedirReconciliacao, reabrirSeMudou } from "./atende.server";
import { concluirPos, identidadeDoPos } from "./pos.server";
import type { FimTelefone, GemeoLido, PortasTelefone } from "./portas";
import { textoDepoisAlcanca } from "./texto-depois.server";
import {
  ACOES_LINHA,
  NOME_NUMERO_NAO_CONFIRMADO,
  NOME_NUMERO_OCULTO,
  VAR_DESTINO_EQUIPE,
  type AcaoLinha,
  type ClasseDaEntrada,
  type LigacaoTelefone,
  type LinhaLida,
  type RespostaNaoLigar,
  type SegredosLinha,
} from "./tipos";

export type OpcoesLinha = {
  /** Onde o handler roda (nucleo/ambiente.ts): decide só o toque do motor. */
  ambiente?: Ambiente;
  /** As portas; sem elas, as de produção (os testes passam dublês, ou null). */
  portas?: PortasTelefone | null;
  /** Relógio (ms desde 1970); sem ele, o das portas ou Date.now(). Os testes fixam a hora. */
  agoraMs?: number;
  /** Teto do início, desde a chegada do pedido (D26, D32); sem ele, TETO_INICIO_MS. */
  tetoInicioMs?: number;
};

type Obj = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Um id de agente da ElevenLabs, antes de ir ao banco. */
const ID_AGENTE = /^[A-Za-z0-9_-]{1,128}$/;

function json(status: number, corpo: unknown): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

const naoEncontrado = () => json(404, { erro: "nao_encontrado" });
const naoAutorizado = () => json(401, { erro: "nao_autorizado" });
const corpoInvalido = () => json(400, { erro: "corpo_invalido" });

/** Ignora com 200 e um código no log (sem ids nem dados da ligação). */
function ignorar(motivo: string): Response {
  console.error("linha_pos_chamada", motivo);
  return json(200, { ignorado: true });
}

// O placeholder do agente não é enviado na sessão real. Inicializar também nas recusas e
// no estouro do teto, inclusive durante a sincronização de agentes com configurações diferentes.
function inicioDoTelefone(...args: Parameters<typeof respostaDoInicio>) {
  const inicio = respostaDoInicio(...args);
  return {
    ...inicio,
    dynamic_variables: { ...inicio.dynamic_variables, [VAR_DESTINO_EQUIPE]: "" },
  };
}

/** A despedida neutra de toda recusa do início (seção 4): nenhuma cita o WhatsApp. */
function despedidaNeutra(): Response {
  return json(200, inicioDoTelefone(SAUDACAO_NEUTRA, CONTEXTO_ENCERRAR_NEUTRO, "", ""));
}

function despedidaDoLimite(): Response {
  return json(200, inicioDoTelefone(SAUDACAO_LIMITE_TELEFONE, CONTEXTO_ENCERRAR_NEUTRO, "", ""));
}

function destinoDoPedido(ambiente: Ambiente, req: Request): DestinoDoToque {
  return ambiente.via === "edge"
    ? { via: "edge", ref: ambiente.ref }
    : { via: "site", origem: new URL(req.url).origin };
}

/** O contexto de cada pedido: as portas, a linha do caminho, os segredos, a hora e o toque. */
type Pedido = {
  req: Request;
  p: PortasTelefone;
  linha: LinhaLida;
  segredos: SegredosLinha;
  agoraMs: number;
  relogio: () => number;
  destino: DestinoDoToque;
};

/** Ponto de entrada da função nina-ligacoes da edge para a linha de telefone. */
export async function processarLinha(
  req: Request,
  linhaId: string,
  acao: AcaoLinha,
  opcoes: OpcoesLinha = {},
): Promise<Response> {
  if (!(ACOES_LINHA as readonly string[]).includes(acao) || !UUID.test(linhaId)) {
    return naoEncontrado();
  }
  if (req.method !== "POST") return json(405, { erro: "metodo_nao_permitido" });
  // sem o adaptador, nada do telefone existe; com ele, sem conferir versão (seção 12)
  const p = await portasOuProducao(opcoes.portas);
  if (!p) return naoEncontrado();

  // o teto do início conta desde a chegada (D32): a leitura da linha entra nele
  const chegadaMs = Date.now();
  const teto = acao === "inicio" ? abrirTeto(opcoes.tetoInicioMs ?? TETO_INICIO_MS) : null;
  try {
    let linha: LinhaLida | null;
    let segredos: SegredosLinha;
    try {
      if (acao === "equipe") {
        // O destino precisa ter sido lido entre as duas conferências da revisão da linha.
        linha = await p.banco.lerLinhaPorId(linhaId);
        segredos = await p.banco.lerSegredosLinha(linhaId);
      } else {
        const lendo = Promise.all([
          p.banco.lerLinhaPorId(linhaId),
          p.banco.lerSegredosLinha(linhaId),
        ]);
        [linha, segredos] = await (teto ? teto.correr(lendo) : lendo);
      }
    } catch (erro) {
      // v2.2 (2ª revisão do Sol no PR #78): no início, o corte na leitura da linha também diz a etapa
      // e o tempo desde a chegada, como os outros cortes do teto
      if (acao === "inicio") {
        console.error("linha_inicio", codigo(erro), "etapa:linha", `ms:${Date.now() - chegadaMs}`);
      } else {
        console.error("linha_callback", codigo(erro));
      }
      // no início, a ligação não pode ficar muda: a despedida neutra (sem gravar nada)
      return acao === "inicio" ? despedidaNeutra() : json(503, { erro: "indisponivel" });
    }
    // a linha que saiu: o caminho não existe mais (seção 4, "Linha desativada no meio")
    if (!linha) return naoEncontrado();
    const segredo = acao === "pos-chamada" ? segredos.ligacaoHmac : segredos.ligacaoToken;
    if (!(segredo ?? "").trim()) return naoEncontrado();
    const agoraMs = opcoes.agoraMs ?? (p.agoraMs ? p.agoraMs() : Date.now());
    const pedido: Pedido = {
      req,
      p,
      linha,
      segredos,
      agoraMs,
      relogio: () => opcoes.agoraMs ?? p.agoraMs?.() ?? Date.now(),
      destino: destinoDoPedido(opcoes.ambiente ?? AMBIENTE_SITE, req),
    };
    switch (acao) {
      case "inicio":
        return await inicio(pedido, teto!, chegadaMs);
      case "equipe":
        return await equipe(pedido);
      case "nao-ligar":
        return await naoLigar(pedido);
      case "pos-chamada":
        return await posChamada(pedido);
    }
    return naoEncontrado();
  } finally {
    teto?.encerrar();
  }
}

// ---------------------------------------------------------------------------
// O início (seção 9.3)
// ---------------------------------------------------------------------------

/** Os cabeçalhos SIP com o nome em minúsculas. */
function nomesDeCabecalhos(v: unknown): string[] {
  return ehObjeto(v) ? Object.keys(v).map((k) => k.toLowerCase()) : [];
}

/** O pedido veio pelo WhatsApp da Meta (seção 4): cabeçalho x-wa-meta-* ou sip_wa_meta_*. */
function temCabecalhoDaMeta(corpo: Obj): boolean {
  const nomes = [
    ...nomesDeCabecalhos(corpo["sip_headers"]),
    ...nomesDeCabecalhos(corpo["sip_header_dynamic_variables"]),
    ...Object.keys(corpo).map((k) => k.toLowerCase()),
  ];
  return nomes.some((n) => n.startsWith("x-wa-meta-") || n.startsWith("sip_wa_meta_"));
}

/**
 * A classe da entrada (seção 9.3, S2, e P2-8): vinculável só com os dois números (o chamado igual ao
 * da linha pela forma canônica e quem liga identificado); genérica com um deles faltando; inválida
 * com um agent_id que não é gêmeo desta linha, ou com quem liga sendo o próprio número da linha (um
 * início recebido por engano numa saída, seção 4; AA7: pela forma canônica que a numeroDoChamador
 * devolve, com ou sem o país). Qualquer gêmeo da linha é um agente desta instalação: o gêmeo não
 * muda a classe (Y6). `chamador` é quem liga lido na borda (seção 8.1): o número de fora do Brasil
 * é sempre genérica (Y2), e o nacional sem o país só vincula com o formato provado do provedor da
 * linha (AA5, AB3); até a prova, e sempre no SIP genérico, é genérica (atende, sem ficha).
 */
export function classeDaEntrada(
  linha: LinhaLida,
  gemeos: readonly GemeoLido[],
  agenteEleven: string,
  chamado: unknown,
  chamador: Chamador | null,
): ClasseDaEntrada {
  if (!gemeos.some((g) => g.linhaIdExterno === agenteEleven)) return "invalida";
  const canonico = canonicaDoChamador(chamador);
  if (canonico !== null && canonico === telefoneCanonico(linha.numero)) return "invalida";
  return entradaComNumero(linha, chamado, chamador) ? "vinculavel" : "generica";
}

/**
 * A entrada traz o número para retorno (S2, AB3): o número chamado é o da linha e quem liga tem a
 * forma canônica provada. Sem banco: o início sem sessão (o teto estourado) também usa, para pôr a
 * linha LEAD_SEM_NUMERO_RETORNO no lead da genérica (2ª revisão do Sol no PR #78).
 */
function entradaComNumero(linha: LinhaLida, chamado: unknown, chamador: Chamador | null): boolean {
  // Y2: o número chamado, cru, pela borda (com o "+", sem pôr o 55 em número de fora); o da linha,
  // guardado, pela regra do número guardado
  const numeroChamado = typeof chamado === "string" ? canonicaDoRecebido(chamado) : null;
  const mesmaLinha = numeroChamado !== null && numeroChamado === telefoneCanonico(linha.numero);
  return mesmaLinha && canonicoProvado(linha, chamador) !== null;
}

/**
 * AD1: a rota da linha que recebeu a ligação (a do caminho do callback): o provedor e o transporte
 * gravados nela. null = sem rota (o SIP genérico, ou a conexão gravada que não bate com o provedor).
 */
function rotaDaLinha(linha: LinhaLida): RotaAni | null {
  const c = linha.parametros.conexao;
  if (linha.provedor === "twilio") return c?.provedor === "twilio" ? "twilio" : null;
  if (linha.preset !== "zadarma" || c?.provedor !== "sip") return null;
  return c.transporte === "tls" ? "zadarma_tls" : c.transporte === "tcp" ? "zadarma_tcp" : null;
}

/**
 * A forma canônica de quem liga que pode achar ficha e servir ao modo teste: a do número com o país,
 * ou a do nacional no formato provado da rota desta linha (AA5, AB3 e AD1; no SIP genérico, nunca).
 * null = oculto, de fora do Brasil, ou nacional sem a prova.
 */
function canonicoProvado(linha: LinhaLida, chamador: Chamador | null): string | null {
  if (!chamador) return null;
  if ("brasil" in chamador) return chamador.brasil;
  if (!("nacional" in chamador)) return null;
  const rota = rotaDaLinha(linha);
  return rota && ANI_NACIONAL_PROVADO[rota][chamador.formato] ? chamador.nacional : null;
}

/**
 * Onde o início estava (v2.2, para o log): no teste real de 08/12/2026, uma abertura neutra numa
 * ligação gravada (r2) e um 401 na ferramenta da equipe (r5) pareciam o teto estourado, sem o log que
 * dissesse em que passo. Só nomes de passo, sem dado da ligação.
 */
type PassoDoInicio = { atual: "corpo" | "gemeos" | "gravar" | "lead" | "sessao" | "pronto" };

async function inicio(x: Pedido, teto: Teto, chegadaMs: number): Promise<Response> {
  const { req, p, linha } = x;
  const token = x.segredos.ligacaoToken!;
  if (!bearerConfere(req.headers.get("authorization"), token)) {
    console.error("linha_inicio", "bearer_recusado");
    return naoAutorizado();
  }
  const passo: PassoDoInicio = { atual: "corpo" };
  const decorrido = () => `ms:${Date.now() - chegadaMs}`;
  // autenticado: daqui em diante, nunca 4xx (a ligação ficaria muda); recusa vira despedida neutra
  const lido = await teto.correr(lerCorpo(req, MAX_CORPO)).catch((erro: unknown) => {
    // o corte do teto (ou a leitura que falhou) na leitura do corpo, com a etapa (2ª revisão do Sol)
    console.error("linha_inicio", codigo(erro), `etapa:${passo.atual}`, decorrido());
    return null;
  });
  const corpo = lido?.ok ? lerJson(lido.texto) : null;
  if (!corpo) {
    if (lido) console.error("linha_inicio", "corpo_invalido");
    return despedidaNeutra();
  }
  const agenteEleven = corpo["agent_id"];
  const conversaEleven = corpo["conversation_id"];
  if (
    linha.situacao !== "ativa" ||
    typeof agenteEleven !== "string" ||
    !ID_AGENTE.test(agenteEleven) ||
    typeof conversaEleven !== "string" ||
    !ID_CONVERSA_ELEVEN.test(conversaEleven)
  ) {
    console.error("linha_inicio", "invalida");
    return despedidaNeutra();
  }
  if (temCabecalhoDaMeta(corpo)) {
    console.error("linha_inicio", "linha_recebeu_whatsapp");
    return despedidaNeutra();
  }
  const chamador = numeroDoChamador(
    typeof corpo["caller_id"] === "string" ? corpo["caller_id"] : null,
  );
  // o modo teste lido junto, como na ligação pelo WhatsApp: a resposta degradada só leva a abertura
  // quando ele está confirmado desligado
  const lendoModo = teto.correr(p.nina.modoTeste()).catch(() => null);
  const trabalho = inicioNoBanco(x, agenteEleven, conversaEleven, chamador, corpo, token, passo);
  // o trabalho de banco segue depois da resposta, se o teto estourar (D26); depois do teto, o log diz
  // quanto ele levou de fato
  let estourou = false;
  emSegundoPlano(
    trabalho.finally(() => {
      if (estourou) {
        console.error(
          "linha_inicio",
          "terminou_depois_do_teto",
          `etapa:${passo.atual}`,
          decorrido(),
        );
      }
    }),
  );
  try {
    return await teto.correr(trabalho);
  } catch (erro) {
    const motivo = codigo(erro);
    estourou = motivo === "tempo_esgotado";
    console.error("linha_inicio", motivo, `etapa:${passo.atual}`, decorrido());
    // estourou o teto: a abertura sem nome e sem sessão (a equipe e o "não ligar" recusam, e o pós
    // acha a ligação se a gravação terminar), só com o modo teste confirmado desligado
    const modo = await lendoModo;
    if (modo !== false) {
      console.error(
        "linha_inicio",
        "sem_sessao_despedida",
        modo === true ? "modo_teste_ligado" : "modo_teste_nao_lido",
      );
      return despedidaNeutra();
    }
    console.error("linha_inicio", "sem_sessao_abertura");
    // a genérica (oculto, ramal, nacional sem prova, de fora) também aqui leva a linha do número
    // para retorno: sem ela, o "me liga depois" do prompt supõe que o número chegou (2ª revisão)
    const semNumero = entradaComNumero(linha, corpo["called_number"], chamador)
      ? ""
      : LEAD_SEM_NUMERO_RETORNO;
    // sem a sessão, nada do que a pessoa pedir fica registrado pela voz: nada de "anotei" (3ª revisão)
    return json(
      200,
      inicioDoTelefone(
        aberturaEntrada(linha.nomeEmpresa, null),
        "",
        [LEAD_ENTRADA, linhaPorEscrito(false), semNumero, LEAD_SEM_REGISTRO]
          .filter(Boolean)
          .join("\n\n"),
        "",
      ),
    );
  }
}

async function inicioNoBanco(
  x: Pedido,
  agenteEleven: string,
  conversaEleven: string,
  chamador: Chamador | null,
  corpo: Obj,
  token: string,
  passo: PassoDoInicio,
): Promise<Response> {
  const { p, linha, agoraMs } = x;
  passo.atual = "gemeos";
  // 1. os gêmeos e quem atende: a classe da entrada. P2-31: só vale o gêmeo que esta linha criou (um
  // id alheio na coluna não é desta linha: a entrada por ele é inválida)
  const [gemeosLidos, agentes] = await Promise.all([
    p.banco.listarGemeos(),
    p.nina.listarAgentes(),
  ]);
  const gemeos = gemeosDaLinha(linha.parametros, gemeosLidos);
  const quemAtende = agentes.find((a) => a.atende);
  const gemeoDeQuemAtende = quemAtende
    ? (gemeos.find((g) => g.agenteId === quemAtende.id)?.linhaIdExterno ?? null)
    : null;
  // Y2: só a forma canônica brasileira entra numa comparação; quem liga de fora do Brasil é genérico.
  // AB3: o nacional sem o formato provado também não (nem para o modo teste)
  const canonico = canonicoProvado(linha, chamador);
  const classe = classeDaEntrada(linha, gemeos, agenteEleven, corpo["called_number"], chamador);
  if (classe === "invalida") {
    console.error(
      "linha_inicio",
      gemeos.some((g) => g.linhaIdExterno === agenteEleven)
        ? "chamador_e_a_linha"
        : "agente_desconhecido",
    );
    return despedidaNeutra();
  }
  const gemeo = gemeos.find((g) => g.linhaIdExterno === agenteEleven)!;
  const vinculavel = classe === "vinculavel";
  const idChamada =
    typeof corpo["call_sid"] === "string" && corpo["call_sid"].length <= 128
      ? corpo["call_sid"]
      : typeof corpo["call_id"] === "string" && corpo["call_id"].length <= 128
        ? corpo["call_id"]
        : null;

  // 2. a ligação (uma transação; nenhuma recusa grava nada, W2)
  passo.atual = "gravar";
  const gravada = await p.banco.iniciarEntrada({
    linhaId: linha.id,
    // a vinculável e a genérica do Brasil levam a forma canônica (na genérica, só para o modo teste:
    // não fica guardada); a de fora, o E.164 com o "+", só para mostrar (Y2); o nacional sem o
    // formato provado vai sem número (AB3): com o modo teste ligado, a entrada o recusa
    numero: canonico ?? (chamador && "estrangeiro" in chamador ? chamador.estrangeiro : null),
    vinculavel,
    nome: vinculavel ? "" : chamador ? NOME_NUMERO_NAO_CONFIRMADO : NOME_NUMERO_OCULTO,
    idExterno: conversaEleven,
    agenteId: gemeo.agenteId,
    idChamada,
  });
  // Y6, depois de gravar a entrada (seção 9.3): o número atendeu por um gêmeo desta linha que não é
  // o de quem o banco manda atender (um PATCH velho aplicado depois da confirmação). A ligação segue
  // pela classe dela, e a linha pede a reconciliação: liga atendePendente e acorda o worker, que
  // aponta o número de novo
  if (
    gemeoDeQuemAtende !== null &&
    agenteEleven !== gemeoDeQuemAtende &&
    !linha.parametros.atendePendente
  ) {
    emSegundoPlano(pedirReconciliacao(p, linha).then(() => p.nina.acordar(x.destino)));
  }
  if (!gravada.permitida || !gravada.ligacaoId || !gravada.conversaId) {
    console.error("linha_inicio", gravada.motivo ?? "recusada");
    return gravada.motivo?.startsWith("limite_") ? despedidaDoLimite() : despedidaNeutra();
  }
  const { ligacaoId, conversaId } = gravada;
  // o worker acordado desde o começo: ele confere as presas durante a ligação
  emSegundoPlano(p.nina.acordar(x.destino));

  // 3. o lead restrito (seção 9.3, passo 5): nada da ficha além do primeiro nome
  passo.atual = "lead";
  const numeroExterno = vinculavel ? canonico : null;
  const [contexto, nome, modo, alcance] = await Promise.all([
    p.nina.contexto(),
    vinculavel ? p.nina.primeiroNome(conversaId) : Promise.resolve(null),
    vinculavel ? p.nina.modoDaConversa(conversaId) : Promise.resolve(null),
    textoDepoisAlcanca(p.nina, conversaId, numeroExterno, agoraMs),
  ]);
  const primeiro = primeiroNome(nome);
  const lead = [
    LEAD_ENTRADA,
    primeiro ? `Primeiro nome: ${primeiro}` : "",
    linhaPorEscrito(vinculavel && alcance.alcanca),
    // a genérica não deixa número na ficha: no "me liga depois", a voz pede um (revisão do PR #76)
    vinculavel ? "" : LEAD_SEM_NUMERO_RETORNO,
    vinculavel && modo && modo !== "nina" ? LEAD_COM_EQUIPE_TELEFONE : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  // a sessão com l = o ligacoes.id (T29), com o teto fixo (W7)
  passo.atual = "sessao";
  const sessao = await assinarSessao(
    token,
    conversaId,
    ligacaoId,
    Math.floor(agoraMs / 1000),
    validadeDaSessao(null),
  );
  const mandarContexto = agenteAtrasDoContexto(gemeo.linhaSincronizadoEm, contexto.criadoEm);
  passo.atual = "pronto";
  return json(
    200,
    inicioDoTelefone(
      aberturaEntrada(linha.nomeEmpresa, vinculavel ? primeiro : null),
      mandarContexto ? contexto.texto : "",
      lead,
      sessao,
    ),
  );
}

// ---------------------------------------------------------------------------
// As ferramentas (equipe e "não ligar")
// ---------------------------------------------------------------------------

/**
 * A ligação da sessão, conferida (seção 4): canal telefone, a linha do caminho e a conversa da
 * sessão. null = recusada (sessão inválida, de outra linha, ou ligação de outro canal). Cada recusa
 * deixa um código no log, com o rótulo da ferramenta (v2.2: o 401 da r5 do teste real de 08/12/2026
 * não tinha como ser lido depois). Sem ids nem a sessão.
 */
async function ligacaoDaSessao(
  x: Pedido,
  rotulo: "linha_equipe" | "linha_nao_ligar",
): Promise<LigacaoTelefone | null | "erro"> {
  const token = x.segredos.ligacaoToken!;
  const cabecalho = x.req.headers.get(CABECALHO_SESSAO);
  if (!cabecalho?.trim()) {
    // o início não emitiu sessão: o teto estourou, ou a ElevenLabs não recebeu a resposta dele
    console.error(rotulo, "sessao_ausente");
    return null;
  }
  const sessao = await lerSessao(token, cabecalho, Math.floor(x.agoraMs / 1000));
  if (!sessao) {
    // assinatura, formato ou validade
    console.error(rotulo, "sessao_recusada");
    return null;
  }
  if (!UUID.test(sessao.conversaEleven)) {
    console.error(rotulo, "sessao_sem_ligacao");
    return null;
  }
  let lig: LigacaoTelefone | null;
  try {
    lig = await x.p.banco.lerLigacao(sessao.conversaEleven);
  } catch (erro) {
    console.error(rotulo, "ligacao_ilegivel", codigo(erro));
    return "erro";
  }
  const motivo = !lig
    ? "ligacao_nao_encontrada"
    : lig.canal !== "telefone"
      ? "ligacao_de_outro_canal"
      : lig.linhaId !== x.linha.id
        ? "ligacao_de_outra_linha"
        : lig.conversaId !== sessao.conversaId
          ? "ligacao_de_outra_conversa"
          : null;
  if (motivo) {
    console.error(rotulo, motivo);
    return null;
  }
  return lig;
}

/** O corpo das ferramentas: vazio ou um objeto JSON. */
async function corpoDaFerramenta(req: Request): Promise<Response | Obj> {
  const lido = await lerCorpo(req, MAX_CORPO);
  if (!lido.ok) return lido.resposta;
  return lido.texto.trim() === "" ? {} : (lerJson(lido.texto) ?? corpoInvalido());
}

/** Só a primeira passagem confirmada libera o número, nunca o telefone ditado na conversa.
 * Uma indisponibilidade aqui não desfaz o atendimento humano que o Chat já recebeu.
 */
async function tentarTransferencia(x: Pedido, lig: LigacaoTelefone): Promise<string | null> {
  const { linha, p } = x;
  const origem = telefoneCanonico(lig.numeroExterno);
  const navegador = linha.parametros.transferencia === "navegador";
  const destino = navegador ? null : x.segredos.destinoEquipe;
  if (
    !origem ||
    !lig.agenteId ||
    !suportaTransferencia(linha) ||
    (navegador
      ? linha.provedor !== "sip" || !livre(linha.parametros.presencaRamal, x.relogio())
      : !destino ||
        destinoDaEquipe(destino, linha.numero) !== destino ||
        destino === origem ||
        linha.parametros.transferencia !== (linha.provedor === "twilio" ? "twilio" : "zadarma")) ||
    linha.situacao !== "ativa" ||
    lig.passouEquipe ||
    lig.status !== "em_andamento" ||
    !ID_CONVERSA_ELEVEN.test(lig.idExterno) ||
    lig.idExterno.startsWith("saida-") ||
    !dentroDoHorario(linha.horario, x.agoraMs)
  )
    return null;
  let cancelar: LinhaLida | undefined;
  try {
    const { gemeosEmDia } = await import("./gemeos.server");
    const [agentes, gemeos] = await Promise.all([p.nina.listarAgentes(), p.banco.listarGemeos()]);
    const atuais = await gemeosEmDia(
      p,
      linha,
      agentes.filter((a) => a.id === lig.agenteId),
      gemeos,
    );
    if (!atuais.has(lig.agenteId)) return null;
    let reserva = linha.parametros;
    let uri: string | null = null;
    if (navegador) {
      const ramal = await p.banco.lerRamalWeb(linha.id);
      if (
        !ramal ||
        !(await p.nina.atendenteAtivo(ramal.membroId)) ||
        (await p.nina.modoTeste()) !== false
      )
        return null;
      const { ramalSemDesvio } = await import("@/features/servidor/ramal-zadarma");
      if (
        !(await ramalSemDesvio(ramal, loginDoAtendente(ramal), {
          ...p.http,
          prazoMs: Math.min(p.http?.prazoMs ?? 1500, 1500),
        }))
      )
        return null;
      // Só um pedido pode ocupar a aba. A reserva antecede a autorização final.
      const pr = linha.parametros.presencaRamal;
      if (!pr) return null;
      const desde = await p.banco.inicioEsperaRamal(lig.id);
      if (!desde) return null;
      const ocupada = await atualizarPresenca(p, linha, x.relogio, "reservar", pr.aba, {
        pedido: { ligacao: lig.id, membro: ramal.membroId, desde },
      });
      if (!ocupada) return null;
      cancelar = { ...linha, parametros: ocupada };
      if (!(await p.nina.atendenteAtivo(ramal.membroId))) return null;
      reserva = ocupada;
      uri = "sip:" + ramal.ramal + "@pbx.zadarma.com";
    }
    // Uma oposição pode ser liberada só após ligar o modo teste. Aceitar o modo de
    // antes com a oposição de depois autorizaria algo que nunca esteve permitido.
    // Confira as revisões dos demais registros dos dois lados da leitura de oposição.
    const revisar = () => p.banco.revisaoTransferencia(linha.id, lig.id, lig.conversaId);
    // Se o sinal da aba atravessar a conferência, releia o conjunto inteiro
    // uma vez. Nunca combine permissões de duas leituras diferentes.
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const antes = await revisar();
      const [modo, oposicoes, chamada, atendimento] = await Promise.all([
        p.nina.modoTeste(),
        p.banco.oposicoesDe(destino ? [origem, destino] : [origem]),
        p.banco.lerLigacao(lig.id),
        p.nina.modoDaConversa(lig.conversaId),
      ]);
      const atual = await p.banco.lerLinhaPorId(linha.id);
      if (
        !antes ||
        modo !== false ||
        oposicoes.size !== 0 ||
        atual?.situacao !== "ativa" ||
        (navegador
          ? !mesmaReserva(linha, reserva, atual, x.relogio())
          : atual.parametros.atualizadaEm !== reserva.atualizadaEm) ||
        !dentroDoHorario(atual.horario, x.relogio()) ||
        atendimento !== "humano" ||
        !chamada?.passouEquipe ||
        chamada.status !== "em_andamento" ||
        chamada.idExterno !== lig.idExterno ||
        chamada.agenteId !== lig.agenteId ||
        chamada.linhaId !== linha.id ||
        chamada.conversaId !== lig.conversaId ||
        telefoneCanonico(chamada.numeroExterno) !== origem
      )
        return null;
      if ((await revisar()) === antes) {
        cancelar = undefined;
        return uri ?? (destino ? "+" + destino : null);
      }
      if (!navegador) return null;
    }
    return null;
  } catch {
    console.error("linha_equipe", "transferencia_indisponivel");
    return null;
  } finally {
    const aba = cancelar?.parametros.presencaRamal?.aba;
    if (cancelar && aba)
      await atualizarPresenca(p, cancelar, x.relogio, "liberar", aba).catch(() => null);
  }
}

async function equipe(x: Pedido): Promise<Response> {
  if (!bearerConfere(x.req.headers.get("authorization"), x.segredos.ligacaoToken!)) {
    console.error("linha_equipe", "bearer_recusado");
    return naoAutorizado();
  }
  const corpo = await corpoDaFerramenta(x.req);
  if (corpo instanceof Response) return corpo;
  const negar =
    x.linha.parametros.transferencia || "agora" in corpo
      ? { destino: "", transferir_agora: false }
      : {};
  const lig = await ligacaoDaSessao(x, "linha_equipe");
  if (lig === "erro") return json(503, { ok: false, erro: "indisponivel" });
  if (!lig) return naoAutorizado();
  try {
    if (await x.p.nina.passarParaEquipe(lig.id)) {
      const destino =
        corpo["agora"] === true && Object.keys(corpo).every((k) => k === "agora" || k === "motivo")
          ? await tentarTransferencia(x, lig)
          : null;
      if (destino) {
        emSegundoPlano(
          x.p.banco
            .resumirPedido(lig.id, x.linha.id, pedidoDaLigacao(corpo["motivo"]))
            .catch(() => {
              console.error("linha_equipe", "aviso_indisponivel");
            }),
        );
        return json(200, {
          ok: true,
          destino,
          transferir_agora: true,
          mensagem: "Tente transferir agora. Se falhar, a equipe já foi avisada.",
        });
      }
      return json(200, { ok: true, ...negar, mensagem: MENSAGEM_EQUIPE_TELEFONE });
    }
    // false (revisão do PR #76): a passagem desta ligação já estava gravada, ou a conversa já não
    // estava com a Nina. Vale o estado de agora: com a equipe, ok. Devolvida à Nina, a RPC não passa
    // de novo nesta ligação (uma vez por ligação, base 0024), e não há outro caminho do servidor sem
    // mudar o banco (a nina_passar_para_humano pede uma rodada; o assumir_conversa, um membro): não
    // confirmado, e a voz não promete. Só o banco fora (que lança) é indisponível. Na v2.2, o não
    // confirmado leva a mensagem com o que falar e o que não prometer, como o ok
    const modo = await x.p.nina.modoDaConversa(lig.conversaId);
    if (modo === "humano")
      return json(200, { ok: true, ...negar, mensagem: MENSAGEM_EQUIPE_JA_TELEFONE });
    return json(200, {
      ok: false,
      ...negar,
      erro: "nao_confirmado",
      mensagem: MENSAGEM_EQUIPE_NAO_CONFIRMADA_TELEFONE,
    });
  } catch (erro) {
    console.error("linha_equipe", codigo(erro));
    return json(503, { ok: false, erro: "indisponivel" });
  }
}

/** A resposta da ferramenta nina_nao_ligar (seção 10.3). */
export function respostaNaoLigar(marca: string | null): RespostaNaoLigar {
  if (marca === "marcada") return "registrado";
  if (marca === "ja_marcada") return "ja_registrado";
  return "nao_registrado";
}

async function naoLigar(x: Pedido): Promise<Response> {
  if (!bearerConfere(x.req.headers.get("authorization"), x.segredos.ligacaoToken!)) {
    console.error("linha_nao_ligar", "bearer_recusado");
    return naoAutorizado();
  }
  const ruim = await corpoDaFerramenta(x.req);
  if (ruim instanceof Response) return ruim;
  const responder = (r: RespostaNaoLigar) => json(200, { ok: true, resultado: r });
  // sessão recusada, ligação de outro canal ou de outra linha, ou o banco fora: nao_registrado (a
  // voz então passa o pedido para a equipe)
  const lig = await ligacaoDaSessao(x, "linha_nao_ligar");
  if (!lig || lig === "erro") return responder("nao_registrado");
  try {
    const marca = await x.p.banco.marcarOposicao({ origem: "voz", ligacaoId: lig.id });
    return responder(respostaNaoLigar(marca));
  } catch (erro) {
    console.error("linha_nao_ligar", codigo(erro));
    return responder("nao_registrado");
  }
}

// ---------------------------------------------------------------------------
// O pós-chamada (seções 4 e 9.5)
// ---------------------------------------------------------------------------

function objeto(v: unknown): Obj {
  return ehObjeto(v) ? v : {};
}

/** O metadata.phone_call do corpo. */
function chamadaDe(data: Obj): Obj {
  return objeto(objeto(data["metadata"])["phone_call"]);
}

/** O pós veio de uma ligação pelo WhatsApp da Meta (os cabeçalhos sip_wa_meta_*). */
function posDoWhatsApp(data: Obj): boolean {
  const tel = chamadaDe(data);
  return nomesDeCabecalhos(tel["sip_header_dynamic_variables"]).some((n) =>
    n.startsWith("sip_wa_meta_"),
  );
}

/** O id da chamada no provedor (para conferir com a fatura): o call_sid ou o sip_call_id. */
function idChamadaDe(data: Obj): string | null {
  const tel = chamadaDe(data);
  for (const k of ["call_sid", "sip_call_id", "call_id"]) {
    const v = tel[k];
    if (typeof v === "string" && v.length > 0 && v.length <= 128) return v;
  }
  return null;
}

async function posChamada(x: Pedido): Promise<Response> {
  const { req, agoraMs } = x;
  // o formato e o horário da assinatura antes de ler o corpo (até 8 MB)
  const assinatura = req.headers.get("elevenlabs-signature");
  if (!cabecalhoPosChamadaPlausivel(assinatura, Math.floor(agoraMs / 1000))) return naoAutorizado();
  const lido = await lerCorpo(req, MAX_CORPO_POS_CHAMADA);
  if (!lido.ok) return lido.resposta;
  const confere = await assinaturaPosChamadaConfere(
    assinatura,
    lido.texto,
    x.segredos.ligacaoHmac ?? undefined,
    Math.floor(agoraMs / 1000),
  );
  if (!confere) return naoAutorizado();
  const corpo = lerJson(lido.texto);
  if (!corpo || !ehObjeto(corpo["data"])) return corpoInvalido();
  const data = corpo["data"];
  const tipo = corpo["type"];
  if (tipo !== "post_call_transcription" && tipo !== "call_initiation_failure") {
    return json(200, { ignorado: true });
  }
  const conversaEleven = data["conversation_id"];
  if (typeof conversaEleven !== "string" || !ID_CONVERSA_ELEVEN.test(conversaEleven)) {
    return corpoInvalido();
  }
  if (posDoWhatsApp(data)) return ignorar("linha_recebeu_whatsapp");
  // o número da linha (P2-7: a conferência de cada evento). A transcrição tem de trazer o
  // phone_number_id importado por esta linha; a falha de início correlaciona pelo id e pela reserva,
  // e o número, se vier, tem de ser o desta linha
  if (
    tipo === "post_call_transcription" ? !numeroDaLinha(x, data, true) : !numeroDaLinha(x, data)
  ) {
    return ignorar("linha_outro_numero");
  }
  try {
    if (tipo === "post_call_transcription") {
      return await posTranscricao(x, corpo, data, conversaEleven);
    }
    return await falhaNoInicio(x, corpo, data, conversaEleven);
  } catch (erro) {
    // erro de banco em qualquer passo: 500, e o reenvio repete do começo (cada passo aguenta)
    console.error("linha_pos_chamada", codigo(erro));
    return json(500, { erro: "erro" });
  }
}

/**
 * O phone_number_id do corpo é o desta linha. `exigir`: ausente não vale (a transcrição); sem ele,
 * ausente vale (a falha de início, que correlaciona pelo id e pela reserva, P2-7).
 */
function numeroDaLinha(x: Pedido, data: Obj, exigir = false): boolean {
  const numero = chamadaDe(data)["phone_number_id"];
  if (numero === undefined || numero === null) return !exigir;
  return !!x.linha.idExterno && numero === x.linha.idExterno;
}

/** A ligação é de telefone e desta linha. */
function daLinha(lig: LigacaoTelefone | null, linhaId: string): lig is LigacaoTelefone {
  return !!lig && lig.canal === "telefone" && lig.linhaId === linhaId;
}

/**
 * Confirma a reserva de saída desta linha pelo conversation_id (seção 4, regra 2). A reserva tem de
 * ser de telefone, desta linha e de saída. Devolve a ligação já pelo id externo confirmado, ou o
 * motivo de ignorar. Lança se o banco falhar.
 */
async function saidaDaReserva(
  x: Pedido,
  reservaId: string,
  conversaEleven: string,
  idChamada: string | null,
): Promise<LigacaoTelefone | "ligacao_de_outro_canal" | "pos_sem_inicio"> {
  const reserva = await x.p.banco.lerLigacao(reservaId);
  if (!reserva) return "pos_sem_inicio";
  if (!daLinha(reserva, x.linha.id) || reserva.direcao !== "saida") {
    return "ligacao_de_outro_canal";
  }
  if (reserva.idExterno !== conversaEleven) {
    await x.p.banco.confirmarSaida(reserva.id, x.linha.id, conversaEleven, idChamada);
  }
  const lig = await x.p.banco.lerLigacaoPorIdExterno(conversaEleven);
  if (!lig) return "pos_sem_inicio";
  return lig.id === reserva.id ? lig : "ligacao_de_outro_canal";
}

async function posTranscricao(
  x: Pedido,
  corpo: Obj,
  data: Obj,
  conversaEleven: string,
): Promise<Response> {
  const { p, linha } = x;
  // a ordem do U3: o conflito antes de qualquer busca
  const direcao = direcaoInformada(data);
  const reservaId = ligacaoDaSaida(data);
  if (
    direcao === null ||
    (direcao === "entrada" && reservaId) ||
    (direcao === "saida" && !reservaId)
  ) {
    return ignorar("pos_conflito");
  }
  let lig: LigacaoTelefone;
  if (direcao === "saida") {
    const r = await saidaDaReserva(x, reservaId!, conversaEleven, idChamadaDe(data));
    if (typeof r === "string") return ignorar(r);
    lig = r;
  } else {
    // a entrada: só a que o início gravou com esse conversation_id (não há recuperação pelo pós)
    const achada = await p.banco.lerLigacaoPorIdExterno(conversaEleven);
    if (!achada) return ignorar("pos_sem_inicio");
    if (!daLinha(achada, linha.id) || achada.direcao !== "entrada") {
      return ignorar("ligacao_de_outro_canal");
    }
    lig = achada;
  }

  const fim: FimTelefone = fimDaTranscricao(corpo, data, x.agoraMs);
  // Y5: a equipe, e depois a telefone_pos_concluir numa transação só (pos.server.ts). O pós roda na
  // nina-ligacoes: confere na hora a nina-worker antes de soltar a bolha
  const r = await concluirPos(p, lig, fim, data, x.agoraMs, "pos");
  // P2-7 e o contrato final do PR 1: a ligação sumiu entre a leitura e a RPC, mudou de linha ou o
  // id diverge. Definitivo: não há o que repetir, 200 com log
  if (typeof r === "string") return ignorar(r === "nao_encontrada" ? "pos_ligacao_sumiu" : r);
  // AH1 e AI1: o pós-chamada compara a identidade de agora com a confirmada (nunca lança); a
  // pendência reaberta é da passada do worker acordado logo abaixo
  await reabrirSeMudou(p, linha);
  // acorda o worker (a RPC já acorda com a bolha solta; este cobre o resto)
  await p.nina.acordar(x.destino);
  return json(200, { ok: true });
}

/**
 * call_initiation_failure (seção 9.5): correlaciona pelo conversation_id (o id externo confirmado)
 * ou pela nina_ligacao (do corpo ou da conversa na ElevenLabs), nunca pelo número. Fecha como
 * nao_completada, sem aviso por texto, e acorda o worker.
 */
async function falhaNoInicio(
  x: Pedido,
  corpo: Obj,
  data: Obj,
  conversaEleven: string,
): Promise<Response> {
  const { p, linha } = x;
  // P2-7: o que o corpo informa (a direção e a nina_ligacao) tem de bater com a ligação achada
  const direcao = direcaoInformada(data);
  const reservaDoCorpo = ligacaoDaSaida(data);
  if (direcao === "entrada" && reservaDoCorpo) return ignorar("pos_conflito");
  let lig = await p.banco.lerLigacaoPorIdExterno(conversaEleven);
  if (lig && !daLinha(lig, linha.id)) return ignorar("ligacao_de_outro_canal");
  if (
    lig &&
    ((direcao !== null && direcao !== lig.direcao) ||
      (reservaDoCorpo !== null && reservaDoCorpo !== lig.id))
  ) {
    return ignorar("pos_conflito");
  }
  if (!lig) {
    if (direcao === "entrada") return ignorar("linha_falha_sem_ligacao");
    let reservaId = reservaDoCorpo;
    if (!reservaId) {
      const chave = await p.nina.chaveDaVoz().catch(() => null);
      const conversa = chave ? await lerConversaEleven(chave, conversaEleven, p.http) : null;
      // a conversa lida também confere o número, se trouxer (P2-7)
      if (conversa && !numeroDaLinha(x, conversa)) return ignorar("linha_outro_numero");
      reservaId = conversa ? ligacaoDaSaida(conversa) : null;
    }
    if (!reservaId) return ignorar("linha_falha_sem_ligacao");
    const r = await saidaDaReserva(x, reservaId, conversaEleven, idChamadaDe(data));
    if (typeof r === "string") {
      return ignorar(r === "pos_sem_inicio" ? "linha_falha_sem_ligacao" : r);
    }
    lig = r;
  }
  const fim: FimTelefone = {
    status: "nao_completada",
    encerradaEm: encerradaEm(corpo, data, x.agoraMs),
    duracaoS: null,
    motivoFim: "nao_atendida",
    resumo: null,
    transcricao: [],
    custoCreditos: null,
  };
  // spec v6, seção 9.5: pela telefone_pos_concluir, que grava o marco e não decide (nao_elegivel)
  const r = await p.banco.posConcluir({
    ...identidadeDoPos(lig),
    fim,
    naoLigar: false,
    textoDepois: false,
    conexaoId: null,
  });
  if (typeof r === "string") {
    return ignorar(r === "nao_encontrada" ? "linha_falha_sem_ligacao" : r);
  }
  // AH1 e AI1: como na transcrição
  await reabrirSeMudou(p, x.linha);
  await p.nina.acordar(x.destino);
  return json(200, { ok: true });
}
