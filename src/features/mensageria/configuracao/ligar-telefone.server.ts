// O "Ligar por telefone" e o "não ligar" do botão Ligar (spec, seções 9.4, 10 e
// 11.2, com as revisões 2 a 4 do Sol). Qualquer membro ativo, como na A5; o servidor confere o papel.
// Tudo o que é novo no banco passa pelas portas (telefone/portas.ts), e sem o adaptador real (S5)
// toda função devolve { ok: false, disponivel: false }, e a janela mostra só o WhatsApp.
//
// Uso (pelas funções de telefone.functions.ts):
//   estadoLigarTelefoneLogica(ctx, conversaId)          → ResultadoEstadoLigarTelefone
//   ligarPorTelefoneLogica(ctx, pedido)                 → ResultadoLigarTelefone
//   marcarNaoLigarLogica(ctx, { conversaId, numero })   → ResultadoMarcarNaoLigar
// O último parâmetro de cada uma são as portas: ausente = as de produção (padrao.server.ts).
//
// O Ligar confere as funções da edge na hora (W6); a janela usa a conferência guardada.
import { ligarPeloNumero } from "@/features/servidor/telefone-elevenlabs";

import type { ContextoUsuario } from "../configuracao.server";
import { agenteAtrasDoContexto } from "../ligacoes/contexto";
import { assinarSessao } from "../ligacoes/sessao";
import { VARIAVEL_LIGACAO, VARIAVEL_SESSAO, validadeDaSessao } from "../ligacoes/tipos";
import { LEAD_SAIDA, lerObjetivo, linhaDoObjetivo } from "./saida.server";
import { aberturaSaida, LEAD_COM_EQUIPE_TELEFONE, linhaPorEscrito } from "../telefone/falas";
import { gemeosDaLinha } from "../telefone/gravada";
import { msgLigarTelefone, textoDaRecusa } from "../telefone/mensagens";
import {
  discavelDoContato,
  discavelDoPedido,
  ehDoContato,
  ehFixoBR,
  formatarNumero,
  type Discavel,
} from "../telefone/numero";
import { meiaNoiteSP, proximaHora } from "../telefone/horario";
import { agora, http } from "../telefone/operacoes.server";
import { abrirTelefone, portasOuProducao } from "../telefone/padrao.server";
import type { PortasTelefone } from "../telefone/portas";
import { textoDepoisAlcanca } from "../telefone/texto-depois.server";
import {
  MOTIVOS_RECUSA_TELEFONE,
  TELEFONE_INDISPONIVEL,
  VAR_DESTINO_EQUIPE,
  type HorarioLinha,
  type LinhaLida,
  type MotivoRecusaTelefone,
  type NumeroDoContato,
  type PedidoLigarTelefone,
  type ResultadoEstadoLigarTelefone,
  type ResultadoLigarTelefone,
  type ResultadoMarcarNaoLigar,
} from "../telefone/tipos";

type Portas = PortasTelefone | null | undefined;

function ehMotivo(v: string | null): v is MotivoRecusaTelefone {
  return v !== null && (MOTIVOS_RECUSA_TELEFONE as readonly string[]).includes(v);
}

// o horário de ligar, puro (o dublê da prévia usa o mesmo)
export { dentroDoHorario } from "../telefone/horario";

// ---------------------------------------------------------------------------
// A janela "Como ligar"
// ---------------------------------------------------------------------------

/**
 * P2-11: os motivos da prévia que não dependem do número (valem para a conversa, o contato, a linha
 * ou a conta). Os outros (nao_ligar, fora_do_teste, numero_nao_e_do_contato, numero_invalido,
 * limite_tentativas_contato) são o bloqueio daquele número.
 */
const MOTIVOS_GERAIS: ReadonlySet<MotivoRecusaTelefone> = new Set([
  "sem_linha",
  "saida_desligada",
  "conversa_nao_encontrada",
  "sem_contato_anterior",
  "fora_do_horario",
  "ligacao_em_andamento",
  "limite_simultaneas",
  "limite_por_dia",
  "limite_por_contato",
  "limite_da_linha",
  "ligacao_invalida",
]);

/** O motivo da prévia como a tela o mostra (o argumento_invalido é o número inválido, Y2). */
function motivoDaPrevia(motivo: string | null): MotivoRecusaTelefone | null {
  if (motivo === null) return null;
  if (motivo === "argumento_invalido") return "numero_invalido";
  // um código que o servidor não conhece não vira texto cru: o genérico
  return ehMotivo(motivo) ? motivo : "ligacao_invalida";
}

export async function estadoLigarTelefoneLogica(
  ctx: ContextoUsuario,
  conversaId: string,
  portas?: Portas,
): Promise<ResultadoEstadoLigarTelefone> {
  const aberto = await abrirTelefone(portas);
  if (!aberto.ok) return aberto;
  const p = aberto.portas;
  try {
    if (!(await p.nina.membroAtivo(ctx))) return msgLigarTelefone.semAcesso();
    // P2-4: a conversa lida com a sessão (a RLS) antes de qualquer outra leitura
    const contato = await p.nina.numerosDoContato(ctx, conversaId);
    if (!contato) return msgLigarTelefone.recusa("conversa_nao_encontrada");
    const [linha, admin] = await Promise.all([p.banco.lerLinha(), p.nina.membroAdmin(ctx)]);
    const vistos = new Set<string>();
    const lidos: { valor: string; d: Discavel }[] = [];
    for (const n of contato.valores) {
      const valor = n.valor;
      // Y2 e Y10 (variante B): a regra do número guardado, que nunca põe o 55 (o alemão do WhatsApp
      // não vira do Brasil); só o contatos.telefone digitado passa pela regra da borda
      const d = discavelDoContato(n, contato.valores);
      const chave = d.ok ? d.digitos : `bruto:${valor}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      lidos.push({ valor, d });
    }
    const discaveis = lidos.flatMap((x) => (x.d.ok ? [x.d.digitos] : []));
    const oposicoes = await p.banco.oposicoesDe(discaveis);
    const linhaAtiva = linha?.situacao === "ativa";
    const feitas = linha ? await p.banco.contarSaidasHoje(linha.id) : 0;
    const agoraMs = agora(p);
    // P3-7: os motivos gerais (valem para todo número), separados do bloqueio de cada número
    let motivoGeral: MotivoRecusaTelefone | null = null;
    let reavaliarEm: string | null = null;
    if (!linha || !linhaAtiva) motivoGeral = "sem_linha";
    else if (!linha.saidaLigada) motivoGeral = "saida_desligada";
    // P2-11: o resto, pela prévia do banco (as regras da reserva, sem efeito), número a número. O
    // motivo que não depende do número vira o geral; o que depende, o bloqueio daquele número
    const previas = new Map<string, MotivoRecusaTelefone | null>();
    if (motivoGeral === null) {
      const lidas = await Promise.all(
        discaveis.map(async (n) => [n, await p.banco.saidaPrevia(conversaId, n)] as const),
      );
      for (const [n, previa] of lidas) {
        const m = motivoDaPrevia(previa.motivo);
        if (m !== null && MOTIVOS_GERAIS.has(m)) {
          if (motivoGeral === null) {
            motivoGeral = m;
            reavaliarEm =
              m === "limite_da_linha" ? proximaHora(agoraMs, meiaNoiteSP) : previa.reavaliarEm;
          }
          previas.set(n, null);
        } else previas.set(n, m);
      }
    }
    const numeros: NumeroDoContato[] = lidos.map(({ valor, d }) => {
      const o = d.ok ? oposicoes.get(d.digitos) : undefined;
      // sem a prévia (o geral já barra tudo), a oposição lida ainda marca o número
      const bloqueio = !d.ok
        ? d.motivo
        : previas.has(d.digitos)
          ? (previas.get(d.digitos) ?? null)
          : o
            ? "nao_ligar"
            : null;
      return {
        valor,
        discavel: d.ok ? d.discavel : null,
        formatado: d.ok ? formatarNumero(d.digitos) : valor,
        motivo: d.ok ? null : d.motivo,
        fixo: d.ok && ehFixoBR(d.digitos),
        oposicao: o ? { desde: o.desde, origem: o.origem } : null,
        bloqueio,
      };
    });
    const padrao = numeros.find((n) => n.discavel) ?? numeros[0];
    // o motivo do número padrão (o de antes): o geral primeiro, depois o do número
    let motivo: MotivoRecusaTelefone | null = null;
    if (motivoGeral === "sem_linha" || motivoGeral === "saida_desligada") motivo = motivoGeral;
    else if (!padrao) motivo = "sem_numero";
    else if (padrao.bloqueio) motivo = padrao.bloqueio;
    else motivo = motivoGeral;
    return {
      ok: true,
      estado: {
        linhaAtiva,
        saidaLigada: linha?.saidaLigada ?? false,
        numeros,
        motivo,
        motivoGeral,
        reavaliarEm,
        texto: motivo
          ? textoDaRecusa(motivo, {
              ...(linha ? { horario: linha.horario, teto: linha.tetoDiario } : {}),
              oposicao: padrao?.oposicao ?? null,
            })
          : null,
        hoje: { feitas, teto: linha?.tetoDiario ?? 0 },
        horario: linha?.horario ?? { semana: { inicio: 9, fim: 20 }, sabado: null },
        podeLiberar: !!admin,
      },
    };
  } catch {
    return msgLigarTelefone.erroAoLer();
  }
}

// ---------------------------------------------------------------------------
// Ligar (seção 9.4)
// ---------------------------------------------------------------------------

/** A reserva não saiu: fecha como não completada (nao_saiu). Nunca lança. */
async function fecharSemSair(p: PortasTelefone, idExterno: string): Promise<void> {
  try {
    await p.nina.encerrar(idExterno, {
      status: "nao_completada",
      encerradaEm: new Date(agora(p)).toISOString(),
      duracaoS: 0,
      motivoFim: "nao_saiu",
      resumo: null,
      transcricao: [],
      custoCreditos: null,
    });
  } catch {
    console.error("telefone_saida_fechar_falhou");
  }
}

function recusaDe(motivo: string | null, linha: LinhaLida | null): ResultadoLigarTelefone {
  // Y2: o número fora da forma canônica, no banco, é argumento_invalido
  if (motivo === "argumento_invalido") return msgLigarTelefone.recusa("numero_invalido");
  if (!ehMotivo(motivo)) return msgLigarTelefone.erroAoGravar();
  return msgLigarTelefone.recusa(motivo, {
    ...(linha
      ? {
          horario: linha.horario,
          teto: linha.tetoDiario,
          tentativas: linha.tentativasPorContato,
        }
      : {}),
  });
}

/** O que a saída leu antes de reservar e usa até o provedor (P2-9). */
type IdentidadeDaSaida = {
  ligacaoId: string;
  linha: LinhaLida;
  agenteId: string;
  gemeoId: string;
  chave: string;
  token: string;
};

/** O que a releitura achou: tudo igual, a reserva fechada, a reserva confirmada ou outra coisa. */
type Conferencia = "igual" | "reserva_fechada" | "confirmada" | "mudou";

/**
 * P2-9: a reserva e o que vai ao provedor são da mesma linha e do mesmo gêmeo. Relê a reserva (de
 * telefone, de saída, desta linha e deste agente), a linha (a mesma, ativa, com o mesmo número e o
 * mesmo provedor), o gêmeo do agente, a chave da voz e o token da linha: qualquer um diferente do
 * lido antes da reserva = "mudou" (uma linha reposta, um gêmeo recriado ou uma chave trocada no
 * intervalo). P2-14: a reserva também tem de continuar aberta ("reserva_fechada") e com o id
 * provisório esperado ("confirmada": um pós ou uma confirmação gravou o id real). Lança se o banco
 * falhar.
 */
async function mesmaIdentidade(
  p: PortasTelefone,
  x: IdentidadeDaSaida,
  provisorio: string,
): Promise<Conferencia> {
  const [reserva, linha, gemeos, chave, segredos] = await Promise.all([
    p.banco.lerLigacao(x.ligacaoId),
    p.banco.lerLinhaPorId(x.linha.id),
    p.banco.listarGemeos(),
    p.nina.chaveDaVoz(),
    p.banco.lerSegredosLinha(x.linha.id),
  ]);
  const daSaida =
    !!reserva &&
    reserva.canal === "telefone" &&
    reserva.direcao === "saida" &&
    reserva.linhaId === x.linha.id &&
    reserva.agenteId === x.agenteId;
  if (daSaida && reserva.idExterno !== provisorio) return "confirmada";
  if (daSaida && reserva.status !== "em_andamento") return "reserva_fechada";
  return daSaida &&
    !!linha &&
    linha.situacao === "ativa" &&
    linha.idExterno === x.linha.idExterno &&
    linha.provedor === x.linha.provedor &&
    // P2-31: a reconferência com o mesmo critério da primeira leitura (só o gêmeo desta linha)
    gemeosDaLinha(linha.parametros, gemeos).find((g) => g.agenteId === x.agenteId)
      ?.linhaIdExterno === x.gemeoId &&
    chave === x.chave &&
    segredos.ligacaoToken === x.token
    ? "igual"
    : "mudou";
}

/**
 * A identidade conferida; diferente ou ilegível, a reserva fecha sem sair. A reserva que já fechou
 * ou já foi confirmada não é mais nossa: só a mensagem, sem fechar nada (U6). null = confere.
 */
async function conferirIdentidade(
  p: PortasTelefone,
  x: IdentidadeDaSaida,
  provisorio: string,
): Promise<ResultadoLigarTelefone | null> {
  let c: Conferencia;
  try {
    c = await mesmaIdentidade(p, x, provisorio);
  } catch {
    await fecharSemSair(p, provisorio);
    return msgLigarTelefone.erroAoLer();
  }
  if (c === "igual") return null;
  if (c === "reserva_fechada") return msgLigarTelefone.recusa("reserva_fechada");
  if (c === "confirmada") return msgLigarTelefone.recusa("ligacao_invalida");
  console.error("telefone_saida_identidade_mudou");
  await fecharSemSair(p, provisorio);
  return msgLigarTelefone.recusa("ligacao_invalida");
}

export async function ligarPorTelefoneLogica(
  ctx: ContextoUsuario,
  pedido: PedidoLigarTelefone,
  portas?: Portas,
): Promise<ResultadoLigarTelefone> {
  // W6: as funções da edge conferidas na hora, sem a guarda
  const aberto = await abrirTelefone(portas, { naHora: true });
  if (!aberto.ok) return aberto;
  const p = aberto.portas;
  const obj = lerObjetivo(pedido.objetivo);
  if (!obj.ok) return msgLigarTelefone.objetivoGrande();
  const objetivo = obj.objetivo;
  const d = discavelDoPedido(pedido.numero);
  if (!d.ok) return msgLigarTelefone.recusa(d.motivo);

  // 1. o membro, o contato, a linha, a chave e o agente
  let linha: LinhaLida | null;
  let chave: string | null;
  let token: string | null;
  let agenteId: string;
  let gemeoId: string | null;
  let gemeoSincronizadoEm: string | null;
  try {
    if (!(await p.nina.membroAtivo(ctx))) return msgLigarTelefone.semAcesso();
    // P2-4: a conversa lida com a sessão (a RLS) antes de qualquer outra leitura
    const contato = await p.nina.numerosDoContato(ctx, pedido.conversaId);
    if (!contato) return msgLigarTelefone.recusa("conversa_nao_encontrada");
    // 2. o número escolhido é um dos números do contato (seção 8.2, Y10 variante B)
    if (!ehDoContato(d.digitos, contato.valores)) {
      return msgLigarTelefone.recusa("numero_nao_e_do_contato");
    }
    linha = await p.banco.lerLinha();
    if (!linha || linha.situacao !== "ativa" || !linha.idExterno) {
      return msgLigarTelefone.recusa("sem_linha");
    }
    if (!linha.saidaLigada) return msgLigarTelefone.recusa("saida_desligada");
    // AH1 e AI1: o Ligar também compara a identidade de agora com a confirmada (nunca lança)
    const { reabrirSeMudou } = await import("../telefone/atende.server");
    await reabrirSeMudou(p, linha);
    chave = await p.nina.chaveDaVoz();
    token = (await p.banco.lerSegredosLinha(linha.id)).ligacaoToken;
    const [agentes, gemeos] = await Promise.all([p.nina.listarAgentes(), p.banco.listarGemeos()]);
    const agente = pedido.agenteId
      ? agentes.find((a) => a.id === pedido.agenteId)
      : agentes.find((a) => a.atende);
    if (!agente) return msgLigarTelefone.recusa("agente_indisponivel");
    agenteId = agente.id;
    // P2-25: só vale o gêmeo que esta linha criou
    const gemeo = gemeosDaLinha(linha.parametros, gemeos).find((g) => g.agenteId === agente.id);
    gemeoId = gemeo?.linhaIdExterno ?? null;
    gemeoSincronizadoEm = gemeo?.linhaSincronizadoEm ?? null;
  } catch {
    return msgLigarTelefone.erroAoLer();
  }
  if (!chave || !token) return msgLigarTelefone.recusa("sem_linha");
  if (!gemeoId) return msgLigarTelefone.recusa("agente_indisponivel");

  // 3. a reserva
  let reserva: Awaited<ReturnType<PortasTelefone["banco"]["iniciarSaida"]>>;
  try {
    reserva = await p.banco.iniciarSaida({
      conversaId: pedido.conversaId,
      agenteId,
      objetivo,
      numero: d.digitos,
    });
  } catch {
    return msgLigarTelefone.erroAoGravar();
  }
  if (!reserva.permitida || !reserva.ligacaoId || !reserva.idExterno) {
    return recusaDe(reserva.motivo, linha);
  }
  const ligacaoId = reserva.ligacaoId;
  const provisorio = reserva.idExterno;
  // P2-9: a reserva é da linha e do gêmeo lidos, antes de assinar a sessão com o token deles
  const identidade: IdentidadeDaSaida = { ligacaoId, linha, agenteId, gemeoId, chave, token };
  const antesDeAssinar = await conferirIdentidade(p, identidade, provisorio);
  if (antesDeAssinar) return antesDeAssinar;

  // 4. as variáveis: a abertura de saída, o lead completo e a sessão com l = a reserva (T29)
  let variaveis: Record<string, string>;
  try {
    const [contexto, leadLido, modo, alcance] = await Promise.all([
      p.nina.contexto(),
      p.nina.lead(pedido.conversaId, provisorio),
      p.nina.modoDaConversa(pedido.conversaId),
      textoDepoisAlcanca(p.nina, pedido.conversaId, d.digitos, agora(p)),
    ]);
    const lead = [
      leadLido.texto,
      LEAD_SAIDA,
      objetivo ? linhaDoObjetivo(objetivo) : "",
      modo && modo !== "nina" ? LEAD_COM_EQUIPE_TELEFONE : "",
      linhaPorEscrito(alcance.alcanca),
    ]
      .filter(Boolean)
      .join("\n\n");
    // W7: no telefone, o teto fixo (a duração do agente pode mudar no meio da ligação)
    const sessao = await assinarSessao(
      token,
      pedido.conversaId,
      ligacaoId,
      Math.floor(agora(p) / 1000),
      validadeDaSessao(null),
    );
    variaveis = {
      nina_saudacao: aberturaSaida(linha.nomeEmpresa, leadLido.nome),
      nina_contexto: agenteAtrasDoContexto(gemeoSincronizadoEm, contexto.criadoEm)
        ? contexto.texto
        : "",
      nina_lead: lead,
      [VAR_DESTINO_EQUIPE]: "",
      [VARIAVEL_LIGACAO]: ligacaoId,
      [VARIAVEL_SESSAO]: sessao,
    };
  } catch {
    await fecharSemSair(p, provisorio);
    return msgLigarTelefone.erroAoLer();
  }

  // 5. P2-9: a identidade de novo depois da montagem das variáveis (que leva tempo), com a reserva
  // ainda aberta e provisória (P2-14). As leituras preparatórias terminam aqui
  const antesDoProvedor = await conferirIdentidade(p, identidade, provisorio);
  if (antesDoProvedor) return antesDoProvedor;
  // P2-14: a autorização de discar é a última leitura antes do provedor (a reserva aberta, a
  // oposição, a linha, o modo teste e o horário, numa transação do banco), sem nenhum await entre
  // ela e o pedido
  let motivo: string | null;
  try {
    motivo = await p.banco.podeDiscar(ligacaoId);
  } catch {
    await fecharSemSair(p, provisorio);
    return msgLigarTelefone.erroAoLer();
  }
  if (motivo === "reserva_fechada" || motivo === "ligacao_invalida") {
    // U6: a reserva já fechou (as presas, por exemplo), ou não é mais a reserva provisória (o
    // contrato final do PR 1: um pós ou uma confirmação gravou o id durante a espera; nada a
    // discar). Só a mensagem, sem fechar: ela não é mais nossa
    return msgLigarTelefone.recusa(motivo);
  }
  if (motivo) {
    await fecharSemSair(p, provisorio);
    return recusaDe(motivo, linha);
  }

  // 6. o provedor
  const chamada = await ligarPeloNumero(
    chave,
    {
      provedor: linha.provedor,
      agenteId: gemeoId,
      numeroId: linha.idExterno!,
      para: d.digitos,
      variaveis,
    },
    http(p),
  );
  if (!chamada.ok && chamada.incerto) {
    // T21: a ligação pode ter saído; a reserva fica, e nada é refeito sozinho
    await p.nina.acordar(null);
    return msgLigarTelefone.talvezTenhaSaido();
  }
  if (!chamada.ok) {
    await fecharSemSair(p, provisorio);
    return chamada.erro === "tempo_esgotado"
      ? msgLigarTelefone.tempo()
      : msgLigarTelefone.provedorFora();
  }
  // 7. deu certo
  try {
    if (
      !(await p.banco.confirmarSaida(
        ligacaoId,
        linha.id,
        chamada.conversaEleven,
        chamada.idChamada,
      ))
    ) {
      console.error("telefone_saida_confirmar_recusada");
    }
  } catch {
    // o pós-chamada confirma pela nina_ligacao
    console.error("telefone_saida_confirmar_falhou");
  }
  await p.nina.acordar(null);
  return { ok: true, ligacaoId };
}

// ---------------------------------------------------------------------------
// O "não ligar" pela equipe (T12)
// ---------------------------------------------------------------------------

export async function marcarNaoLigarLogica(
  ctx: ContextoUsuario,
  pedido: { conversaId: string; numero: string },
  portas?: Portas,
): Promise<ResultadoMarcarNaoLigar> {
  const p = await portasOuProducao(portas);
  if (!p) return TELEFONE_INDISPONIVEL;
  const d = discavelDoPedido(pedido.numero);
  if (!d.ok) return msgLigarTelefone.recusa(d.motivo);
  try {
    const membro = await p.nina.membroAtivo(ctx);
    if (!membro) return msgLigarTelefone.semAcesso();
    // P2-4: a conversa lida com a sessão (a RLS) antes de marcar
    const contato = await p.nina.numerosDoContato(ctx, pedido.conversaId);
    if (!contato) return msgLigarTelefone.recusa("conversa_nao_encontrada");
    if (!ehDoContato(d.digitos, contato.valores)) {
      return msgLigarTelefone.recusa("numero_nao_e_do_contato");
    }
    const r = await p.banco.marcarOposicao({
      origem: "equipe",
      numero: d.digitos,
      membroId: membro,
    });
    if (r === "marcada" || r === "ja_marcada") return { ok: true, resultado: r };
    if (r === "membro_invalido") return msgLigarTelefone.semAcesso();
    if (r === "sem_numero" || r === "argumento_invalido") {
      return msgLigarTelefone.recusa("numero_invalido");
    }
    return msgLigarTelefone.erroAoGravar();
  } catch {
    return msgLigarTelefone.erroAoGravar();
  }
}
