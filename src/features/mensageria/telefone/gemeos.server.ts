// A sincronia dos gêmeos da linha (spec, seção 9.9, "Criar, salvar, contexto,
// voz e limites", e T14). Cada agente tem um gêmeo no conjunto do telefone enquanto a linha está
// ativa. Nunca mexe em quem atende nem nos números: isso é da reconciliação (atende.server.ts).
//
// P2-17 (rodada 2 do PR 2): toda mutação de gêmeo (o PATCH dos que existem e a criação dos que
// faltam) é feita com a vez da linha, um pedido por vez, cada um depois da reconferência (W3) e com
// os dados relidos depois de tomar a vez. Assim um PATCH antigo nunca chega à ElevenLabs depois de
// um mais novo de outra sincronia. O sucesso só é gravado com a trava da linha do agente lida antes
// dos dados: se ela mudou durante o PATCH (um Salvar no meio), a sincronia relê e manda de novo,
// ainda com a vez. Com a vez ocupada, ou sem tempo nela, nada é pedido: os gêmeos que existem ficam
// "atrás" (linha_versao_config 0), e a sincronia seguinte, ou o "Atualizar todos", os leva ao
// estado novo; a criação fica para depois, como antes.
import {
  atualizarGemeo,
  compararGemeo,
  lerAgenteLinha,
  montarConfigGemeo,
} from "@/features/servidor/telefone-elevenlabs";

import { refDoSite } from "../endereco-site.server";
import { agenteAtrasDoContexto } from "../ligacoes/contexto";
import {
  encerrarMutacaoNoAtende,
  garantirMudancaNoAtende,
  marcarMudancaNoAtende,
  type MarcaDeMutacao,
} from "./atende.server";
import { carimbo, comGemeo, gemeosDaLinha } from "./gravada";
import { msgLinha } from "./mensagens";
import {
  agora,
  criarGemeoNaLinha,
  dadosDoGemeo,
  fimDaVez,
  FOLGA_VEZ_MS,
  hashDaConfig,
  http,
  iso,
  lerBaseDosGemeos,
  montarDadosDoGemeo,
  novoDono,
  PRAZO_PATCH_MS,
  tomarVez,
  vezAinda,
  vezDe,
  vezOcupada,
  type BaseDosGemeos,
  type VezDoPedido,
} from "./operacoes.server";
import type { AgenteDaTela, GemeoLido, PortasTelefone } from "./portas";
import {
  RESERVA_REGISTRO_MS,
  VERSAO_AGENTE_TELEFONE,
  type GemeoNaLinha,
  type LinhaLida,
} from "./tipos";

/** P2-17: quantas vezes o PATCH de um gêmeo é refeito na mesma vez quando a linha do agente muda. */
const TENTATIVAS_PATCH = 2;

export type FimDosGemeos = {
  atualizados: number;
  criados: number;
  falhas: number;
  /** Os que ficaram sem gêmeo porque a vez estava ocupada ou acabou (o "Atualizar todos" cria). */
  adiados: number;
  /**
   * O texto da última falha gravada na coluna do gêmeo, só quando houve falha: o "Atualizar" o mostra
   * (2ª revisão do Sol no PR #78).
   */
  ultimaFalha?: string;
  /**
   * A sincronia parou no meio por um erro inesperado (o banco fora, por exemplo), talvez antes de
   * qualquer pedido: os contadores não dizem tudo, e o "Atualizar" mostra a falha (3ª revisão do Sol
   * no PR #78). Só quando acontece.
   */
  interrompida?: true;
};

/**
 * As colunas do gêmeo dizem que ele está em dia: existe, tem a versão do código, sem erro e
 * sincronizado depois do Contexto mais recente (3ª revisão do Sol no PR #78). Não basta: a prova é
 * o hash (gemeosEmDia).
 */
function colunasEmDia(g: GemeoLido | undefined, contextoCriadoEm: string | null): boolean {
  return (
    !!g?.linhaIdExterno &&
    g.linhaVersaoConfig >= VERSAO_AGENTE_TELEFONE &&
    !g.linhaErroSincronia &&
    !agenteAtrasDoContexto(g.linhaSincronizadoEm, contextoCriadoEm)
  );
}

/**
 * Os agentes desta linha com o gêmeo em dia, provado (6ª revisão do Sol no PR #78): além das
 * colunas, o registro do gêmeo na linha (parametros.gemeos) tem o hash da configuração que a
 * ElevenLabs confirmou, e ele é igual ao hash da configuração de agora, montada com a voz, os
 * limites, o nome da empresa, o Contexto e os campos do agente lidos agora. Uma sincronia que mandou
 * a voz antiga (lida antes de a nova ser gravada) registra o hash da antiga, e o gêmeo aparece atrás
 * sem depender de nenhuma escrita depois da mudança. Sem como montar a configuração (sem voz, sem o
 * endereço do site), não há prova: atrás. O "Atualizar" pula os em dia, e a tela mostra os outros
 * como atrás.
 */
export async function gemeosEmDia(
  p: PortasTelefone,
  linha: Pick<LinhaLida, "id" | "nomeEmpresa" | "parametros">,
  agentes: readonly AgenteDaTela[],
  gemeos: readonly GemeoLido[],
  lida?: BaseDosGemeos,
): Promise<Set<string>> {
  return new Set((await provasDosGemeos(p, linha, agentes, gemeos, lida)).keys());
}

/** A prova de um gêmeo em dia: o id dele, o registro na linha e a configuração cujo hash é a prova. */
type ProvaDoGemeo = { idExterno: string; registro: GemeoNaLinha; esperado: unknown };

/**
 * O gemeosEmDia com o que prova cada um (v2.3, a conferência remota): o mesmo critério, e, para cada
 * agente provado, o id do gêmeo, o registro e a configuração montada agora sem a marca (a mesma do
 * hashDaConfig), que o "Conferir" compara com o GET.
 */
async function provasDosGemeos(
  p: PortasTelefone,
  linha: Pick<LinhaLida, "id" | "nomeEmpresa" | "parametros">,
  agentes: readonly AgenteDaTela[],
  gemeos: readonly GemeoLido[],
  lida?: BaseDosGemeos,
): Promise<Map<string, ProvaDoGemeo>> {
  const provas = new Map<string, ProvaDoGemeo>();
  // P2-25: só vale o gêmeo que esta linha criou
  const nossos = gemeosDaLinha(linha.parametros, gemeos);
  const base = lida ?? (await lerBaseDosGemeos(p));
  const ref = p.ref !== undefined ? p.ref : refDoSite();
  for (const a of agentes) {
    const g = nossos.find((x) => x.agenteId === a.id);
    if (!colunasEmDia(g, base.contexto.criadoEm)) continue;
    const registro = linha.parametros.gemeos?.[a.id];
    if (!registro?.enviado || registro.id !== g!.linhaIdExterno) continue;
    const dados = montarDadosDoGemeo(base, linha, a, ref);
    if ("ok" in dados) continue;
    if ((await hashDaConfig(dados)) !== registro.enviado) continue;
    const { marca: _marca, ...semMarca } = dados;
    void _marca;
    provas.set(a.id, { idExterno: registro.id, registro, esperado: montarConfigGemeo(semMarca) });
  }
  return provas;
}

/**
 * O "em dia" da tela, numa leitura consistente (11ª revisão do Sol no PR #78). A prova compara o
 * hash do registro com a configuração de agora, e as duas vêm de leituras separadas: a tela podia
 * ler o hash de A, a sincronia aplicar a voz B, a configuração voltar para A, e só então a tela ler
 * a voz, respondendo "em dia" com B na ElevenLabs. Aqui a linha (com o registro) é lida antes e
 * depois das outras leituras, e a resposta só vale se o registro não mudou no meio: todo PATCH grava
 * a marca do envio no registro antes de sair, então nenhum PATCH chegou à ElevenLabs entre as duas
 * leituras, e o hash confirmado e a configuração lida valem para o mesmo instante. Sem leitura
 * estável em três voltas, ninguém está em dia (o lado seguro).
 */
export async function lerGemeosEmDia(p: PortasTelefone): Promise<Set<string>> {
  for (let volta = 0; volta < 3; volta += 1) {
    const antes = await p.banco.lerLinha();
    if (!antes || antes.situacao !== "ativa") return new Set();
    const [agentes, gemeos] = await Promise.all([p.nina.listarAgentes(), p.banco.listarGemeos()]);
    const emDia = await gemeosEmDia(p, antes, agentes, gemeos);
    const depois = await p.banco.lerLinhaPorId(antes.id);
    if (depois?.parametros.atualizadaEm === antes.parametros.atualizadaEm) return emDia;
  }
  return new Set();
}

/** O que o item "gemeos" do "Conferir linha" mostra (seção 9.7): as contagens, como antes. */
export type ConferenciaGemeos = {
  /** Quem atende sem gêmeo desta linha, ou com o gêmeo fora da ElevenLabs (404). */
  faltaQuemAtende: boolean;
  /** Gêmeos que o GET deu como fora da ElevenLabs (404). */
  ausentes: number;
  /** Sem a prova de em dia, ou com a configuração na ElevenLabs diferente da prova. */
  atras: number;
  /** O GET que falhou, veio incompleto ou de outro agente, ou a prova que mudou no meio. */
  naoVerificados: number;
};

/** A foto do "Conferir": a linha, os agentes com o gêmeo desta linha, quem atende e as provas. */
type FotoDosGemeos = {
  linha: LinhaLida;
  /** Todos os agentes que existem, com o id do gêmeo desta linha (null = sem gêmeo). */
  alvos: { agenteId: string; idExterno: string | null }[];
  atende: string | null;
  provas: Map<string, ProvaDoGemeo>;
};

/**
 * A foto numa leitura estável (como o lerGemeosEmDia): a linha `linhaId` lida antes e depois das
 * outras leituras, com o mesmo `atualizadaEm`, até 3 voltas. null = a linha sumiu, não está ativa
 * ou não parou de mudar.
 */
async function fotoDosGemeos(p: PortasTelefone, linhaId: string): Promise<FotoDosGemeos | null> {
  for (let volta = 0; volta < 3; volta += 1) {
    const antes = await p.banco.lerLinhaPorId(linhaId);
    if (!antes || antes.situacao !== "ativa") return null;
    const [agentes, gemeos] = await Promise.all([p.nina.listarAgentes(), p.banco.listarGemeos()]);
    const provas = await provasDosGemeos(p, antes, agentes, gemeos);
    const depois = await p.banco.lerLinhaPorId(linhaId);
    if (depois?.parametros.atualizadaEm !== antes.parametros.atualizadaEm) continue;
    const nossos = gemeosDaLinha(antes.parametros, gemeos);
    return {
      linha: antes,
      alvos: agentes.map((a) => ({
        agenteId: a.id,
        idExterno: nossos.find((g) => g.agenteId === a.id)?.linhaIdExterno ?? null,
      })),
      atende: agentes.find((a) => a.atende)?.id ?? null,
      provas,
    };
  }
  return null;
}

function mesmoRegistro(a: GemeoNaLinha | undefined, b: GemeoNaLinha): boolean {
  return (
    !!a &&
    a.id === b.id &&
    a.enviado === b.enviado &&
    a.tentativaEm === b.tentativaEm &&
    (a.envio ?? null) === (b.envio ?? null)
  );
}

/** A mesma lista nas duas fotos: os mesmos agentes, com os mesmos gêmeos, e o mesmo quem atende. */
function mesmaLista(a: FotoDosGemeos, b: FotoDosGemeos): boolean {
  const chave = (f: FotoDosGemeos) =>
    JSON.stringify([
      f.linha.id,
      f.atende,
      f.alvos.map((x) => `${x.agenteId}:${x.idExterno ?? ""}`).sort(),
    ]);
  return chave(a) === chave(b);
}

/**
 * O começo da marca de envio que o "Conferir" grava ao tirar uma prova (5ª revisão do Sol no código):
 * o rodízio a distingue da marca de um PATCH cuja confirmação não foi gravada.
 */
const MARCA_DO_CONFERIR = "conferir:";

/**
 * Tira a prova dos gêmeos divergentes numa gravação só, por CAS da linha (seção 9.7, a 2ª exceção do
 * "só lê"): só com a mesma linha ativa e a vez livre, e só os registros ainda iguais aos da foto.
 * Cada um fica sem a confirmação (enviado null), com uma marca de envio nova (o resultado atrasado de
 * um envio antigo não a confirma de novo) e a `tentativaEm` igual (o lugar no rodízio não muda);
 * nenhum PATCH sai daqui. Com a vez ocupada, nada é gravado: a prova cai no "Conferir" seguinte.
 */
async function retirarProvas(
  p: PortasTelefone,
  foto: FotoDosGemeos,
  agenteIds: readonly string[],
): Promise<void> {
  try {
    for (let volta = 0; volta < 3; volta += 1) {
      const l = await p.banco.lerLinhaPorId(foto.linha.id);
      if (!l || l.situacao !== "ativa" || vezOcupada(l.parametros, agora(p))) return;
      let g = l.parametros;
      let n = 0;
      for (const id of agenteIds) {
        const atual = g.gemeos?.[id];
        const daFoto = foto.provas.get(id)?.registro;
        if (!atual || !daFoto || !mesmoRegistro(atual, daFoto)) continue;
        g = comGemeo(g, id, {
          id: atual.id,
          enviado: null,
          tentativaEm: atual.tentativaEm,
          envio: `${MARCA_DO_CONFERIR}${crypto.randomUUID()}`,
        });
        n += 1;
      }
      if (n === 0) return;
      const gravada = { ...g, atualizadaEm: carimbo(l.parametros.atualizadaEm, agora(p)) };
      if (await p.banco.gravarLinha(l.id, gravada, l.parametros.atualizadaEm)) return;
    }
  } catch {
    console.error("linha_gemeo_conferir", "prova_nao_retirada");
  }
}

/**
 * A conferência remota dos gêmeos do "Conferir linha" (v2.3, seção 9.7; os limites 5b e 5c do PR
 * #78): a prova local diz que a ElevenLabs confirmou a configuração de agora, mas uma edição à mão no
 * painel ou um PATCH antigo aplicado atrasado a desmentem sem a Nina saber. Aqui:
 * 1. a foto estável da linha `linhaId` (a que abriu o "Conferir");
 * 2. um GET de cada gêmeo da foto: 404 = ausente; outro erro = não verificado; o corpo de um gêmeo
 *    provado comparado com a configuração da prova (compararGemeo);
 * 3. as provas divergentes caem numa gravação só, com a vez livre (retirarProvas): o "Atualizar"
 *    seguinte manda o PATCH;
 * 4. a revalidação, noutra foto estável, prevalece sobre os GETs: com outra lista, nada vale (null);
 *    em dia só o que deu igual e continua provado com o mesmo registro; provado agora com outro
 *    registro, ou sem ter sido comparado, não verificado; sem prova, atrás.
 * null = não deu para conferir (a linha sumiu, não está ativa, não parou de mudar, ou a lista mudou
 * no meio). Nunca manda PATCH nem muda a `tentativaEm`.
 */
export async function conferirGemeos(
  p: PortasTelefone,
  chave: string,
  linhaId: string,
): Promise<ConferenciaGemeos | null> {
  const foto = await fotoDosGemeos(p, linhaId);
  if (!foto) return null;
  type Lido = "ausente" | "nao_verificado" | "existe" | "igual" | "diferente";
  const lidos = new Map<string, Lido>();
  for (const a of foto.alvos) {
    if (!a.idExterno) continue;
    const r = await lerAgenteLinha(chave, a.idExterno, http(p));
    if (r === "ausente" || r === "erro") {
      lidos.set(a.agenteId, r === "ausente" ? "ausente" : "nao_verificado");
      continue;
    }
    const prova = foto.provas.get(a.agenteId);
    if (prova) {
      lidos.set(a.agenteId, compararGemeo(prova.esperado, r.corpo, a.idExterno));
      continue;
    }
    // sem prova (atrás de qualquer jeito): só confere que o corpo é deste gêmeo
    const corpo = r.corpo as { agent_id?: unknown } | null;
    lidos.set(
      a.agenteId,
      corpo && typeof corpo === "object" && corpo.agent_id === a.idExterno
        ? "existe"
        : "nao_verificado",
    );
  }
  const divergentes = foto.alvos
    .filter((a) => lidos.get(a.agenteId) === "diferente")
    .map((a) => a.agenteId);
  if (divergentes.length > 0) await retirarProvas(p, foto, divergentes);
  const nova = await fotoDosGemeos(p, linhaId);
  if (!nova || !mesmaLista(foto, nova)) return null;
  const doAtende = foto.alvos.find((a) => a.agenteId === foto.atende);
  const conta: ConferenciaGemeos = {
    faltaQuemAtende: !doAtende?.idExterno || lidos.get(doAtende.agenteId) === "ausente",
    ausentes: 0,
    atras: 0,
    naoVerificados: 0,
  };
  for (const a of foto.alvos) {
    const lido = lidos.get(a.agenteId);
    if (lido === "ausente") conta.ausentes += 1;
    else if (lido === "nao_verificado") conta.naoVerificados += 1;
    else {
      const antes = foto.provas.get(a.agenteId);
      const agoraProvado = nova.provas.get(a.agenteId);
      if (!agoraProvado) conta.atras += 1;
      // provado agora com outro registro (uma sincronia confirmou no meio), ou sem ter sido comparado:
      // o GET é de antes, e o "Atualizar" pularia o gêmeo (1ª revisão do Sol no código)
      else if (!antes || !mesmoRegistro(agoraProvado.registro, antes.registro)) {
        conta.naoVerificados += 1;
      }
      // a mesma prova, desmentida, que não caiu (a vez ocupada, a gravação recusada)
      else if (lido === "diferente") conta.atras += 1;
      else if (lido !== "igual") conta.naoVerificados += 1;
    }
  }
  return conta;
}

/**
 * A ordem do "Atualizar" (5ª, 6ª e 10ª revisões do Sol no PR #78): primeiro os gêmeos sem erro, na
 * ordem da tela; depois os com erro, do que o telefone mandou PATCH há mais tempo ao que mandou por
 * último (o `tentativaEm` do registro do gêmeo na linha, que só a sincronia dos gêmeos grava, depois
 * de cada PATCH despachado; sem nenhum, vem primeiro). O atualizado_em da linha do agente não serve:
 * a sincronia do WhatsApp também o renova, na ordem da tela. Com gêmeos que falham sempre e a vez
 * curta, cada clique avança: o gêmeo saudável não fica atrás dos mesmos que falharam no clique
 * anterior, e os que falham se revezam. Limite da v2.3: com as gravações dos resultados falhando sem
 * parar, as horas não mudam, e o rodízio pode exigir mais cliques (o rodízio sorteado da 11ª revisão
 * saiu: ele atrasava o caso normal).
 */
function emRodizio(
  ids: readonly string[],
  de: (id: string) => GemeoLido | undefined,
  registro: (id: string) => GemeoNaLinha | undefined,
): string[] {
  const tentouEm = (id: string) => {
    const t = Date.parse(registro(id)?.tentativaEm ?? "");
    return Number.isFinite(t) ? t : 0;
  };
  const porTentativa = (lista: string[]) =>
    lista
      .map((id, i) => ({ id, i, t: tentouEm(id) }))
      .sort((a, b) => a.t - b.t || a.i - b.i)
      .map((x) => x.id);
  const comErro = (id: string) => !!de(id)?.linhaErroSincronia;
  // v2.3 (4ª e 5ª revisões do Sol no código): o gêmeo sem erro cuja prova o "Conferir" tirou (a marca
  // dele) já passou pela fila: vai depois dos com erro, também nos cliques seguintes, para não passar
  // na frente do rodízio. O PATCH sem resultado gravado (outra marca) fica na frente, como na v2.2
  const caiu = (id: string) => {
    const r = registro(id);
    return !!r && r.enviado === null && !!r.envio?.startsWith(MARCA_DO_CONFERIR);
  };
  return [
    ...ids.filter((id) => !comErro(id) && !caiu(id)),
    ...porTentativa(ids.filter(comErro)),
    ...porTentativa(ids.filter((id) => !comErro(id) && caiu(id))),
  ];
}

/**
 * O menor prazo com que um PATCH sai (8ª revisão do Sol no PR #78): a metade do de sempre. É o único
 * corte de tempo depois de gravar a marca do envio: a reconferência e a hora de mandar cobram este
 * prazo mais a folga do registro, e nada a mais.
 */
const PRAZO_MINIMO_PATCH_MS = PRAZO_PATCH_MS / 2;

/** O envio marcado no registro do gêmeo, antes do PATCH. */
type EnvioMarcado = {
  /** A marca deste envio no registro: o resultado só é gravado com ela ainda lá. */
  envio: string;
  /** O fim do que o PATCH pode usar: o menor entre o fim da vez e o prazo de quem chama. */
  fimMs: number;
};

/**
 * Antes do PATCH, com a vez (W3 e as revisões 6 a 10 do Sol no PR #78): a reconferência e a marca do
 * envio numa gravação só, por CAS da linha. O registro fica sem a confirmação de antes (enviado null)
 * e com a marca deste envio; a `tentativaEm` fica como estava (10ª revisão). Assim um PATCH sem
 * resposta clara, ou cujo resultado não foi gravado, nunca deixa valer o hash de um envio anterior.
 *
 * 7ª revisão: depois da gravação, a posse é conferida de novo numa leitura, porque a gravação pode
 * chegar ao banco e demorar a responder (no meio, a vez vence, e outra sincronia manda e confirma a
 * configuração nova). O PATCH só sai com a vez ainda deste dono e a marca ainda a deste envio. Uma
 * marca que outro gravador apagou (uma função antiga da edge) é gravada de novo.
 *
 * 8ª revisão: a marca só é gravada com o prazo inteiro do PATCH e a folga cabendo; depois dela, a
 * reconferência cobra o prazo mínimo e a folga, o mesmo corte da hora de mandar.
 *
 * 10ª revisão: sem reversão. Se o PATCH não sai (a vez perdida, o prazo que faltou, o banco fora, a
 * resposta perdida), o registro fica sem a confirmação e com a `tentativaEm` de antes: o gêmeo
 * aparece atrás (o lado seguro; o "Atualizar" seguinte o resolve com um PATCH) e mantém o lugar na
 * fila do rodízio. null = parar.
 */
async function marcarEnvio(
  p: PortasTelefone,
  vez: VezDoPedido,
  agenteId: string,
  id: string,
  limiteMs: number,
): Promise<EnvioMarcado | null> {
  try {
    for (let volta = 0; volta < 3; volta += 1) {
      // o envio só começa com o prazo inteiro: sem ele, nada é gravado
      const l = await vezAinda(p, vez, PRAZO_PATCH_MS, ["ativa"], limiteMs);
      if (typeof l === "string") return null;
      const envio = crypto.randomUUID();
      const registro: GemeoNaLinha = {
        id,
        enviado: null,
        tentativaEm: l.parametros.gemeos?.[agenteId]?.tentativaEm ?? null,
        envio,
      };
      const g = {
        ...comGemeo(l.parametros, agenteId, registro),
        atualizadaEm: carimbo(l.parametros.atualizadaEm, agora(p)),
      };
      if (!(await p.banco.gravarLinha(l.id, g, l.parametros.atualizadaEm))) continue;
      // a posse de novo, depois da gravação, com o relógio de depois da leitura e o corte de mandar
      const conferida = await vezAinda(p, vez, PRAZO_MINIMO_PATCH_MS, ["ativa"], limiteMs);
      if (typeof conferida === "string") return null;
      const vigente = conferida.parametros.gemeos?.[agenteId];
      if (vigente?.id !== id || vigente.envio !== envio || vigente.enviado !== null) continue;
      return { envio, fimMs: Math.min(fimDaVez(conferida.parametros), limiteMs) };
    }
  } catch {
    console.error("linha_gemeo_sincronia", "envio_nao_marcado");
  }
  return null;
}

/**
 * Depois do PATCH despachado (10ª revisão): o resultado no registro do gêmeo, numa escrita só, por
 * CAS da linha e só com a marca deste envio ainda lá. A `tentativaEm` avança para a hora do envio
 * (sempre depois da anterior), e `enviado` leva o hash do que a ElevenLabs confirmou, ou null quando
 * o PATCH falhou. Outro envio marcado depois (de outra sincronia, depois desta vez) já trocou a
 * marca: este não grava nada. false = não gravou (o gêmeo fica sem a prova, atrás, e o "Atualizar"
 * o manda de novo).
 */
async function registrarResultado(
  p: PortasTelefone,
  linhaId: string,
  agenteId: string,
  r: { id: string; envio: string; despachadoEm: number; enviado: string | null },
  ateMs: number,
): Promise<boolean> {
  try {
    for (let volta = 0; volta < 5; volta += 1) {
      if (agora(p) > ateMs) return false;
      const l = await p.banco.lerLinhaPorId(linhaId);
      const atual = l?.parametros.gemeos?.[agenteId];
      // P2-30: também depois da leitura
      if (
        agora(p) > ateMs ||
        !l ||
        !atual ||
        atual.id !== r.id ||
        atual.envio !== r.envio ||
        atual.enviado !== null
      ) {
        return false;
      }
      const g = {
        ...comGemeo(l.parametros, agenteId, {
          id: r.id,
          enviado: r.enviado,
          tentativaEm: carimbo(atual.tentativaEm, r.despachadoEm),
          envio: r.envio,
        }),
        atualizadaEm: carimbo(l.parametros.atualizadaEm, agora(p)),
      };
      if (await p.banco.gravarLinha(l.id, g, l.parametros.atualizadaEm)) return true;
    }
  } catch {
    console.error("linha_gemeo_sincronia", "resultado_nao_gravado");
  }
  return false;
}

/**
 * Leva os gêmeos ao estado da Nina: o PATCH dos que existem e a criação dos que faltam, com a vez
 * (P2-17). `agenteIds` = só estes (criar e salvar um agente); ausente = todos (o Contexto, a voz, os
 * limites, o nome da empresa, o "Atualizar todos"). null = nada a fazer: sem as portas, sem a linha
 * ativa ou sem a chave da voz. Nunca lança: o erro de cada gêmeo fica na coluna
 * linha_erro_sincronia.
 */
export async function sincronizarGemeos(o: {
  portas?: PortasTelefone | null | undefined;
  agenteIds?: readonly string[];
  /**
   * AI2: o prazo absoluto de quem chama, com a reserva do registro já tirada (o fim da ativação, que
   * dispara a sincronia dos outros agentes): cada criação só começa se couber nele.
   */
  limiteMs?: number;
  /**
   * Só os gêmeos que ainda não estão em dia (o "Atualizar"): os outros ficam de fora. Com vários
   * gêmeos e a vez curta, cada clique avança, em vez de refazer os primeiros e deixar o último sem
   * tempo de novo (3ª revisão do Sol no PR #78). As outras sincronias levam uma mudança nova e
   * mandam a todos.
   */
  soAtrasados?: boolean;
}): Promise<FimDosGemeos | null> {
  const fim: FimDosGemeos = { atualizados: 0, criados: 0, falhas: 0, adiados: 0 };
  /**
   * P2-27: com o prazo da ativação, nenhuma escrita depois do fim do registro. Calculado antes de
   * qualquer leitura, para valer também no erro inesperado (o catch): uma leitura que falha depois do
   * prazo não grava nada (5ª revisão do Sol no PR #78)
   */
  const registrarAte = o.limiteMs !== undefined ? o.limiteMs + RESERVA_REGISTRO_MS : Infinity;
  // para o erro inesperado (o catch): as portas e os gêmeos que já receberam a mudança
  let portas: PortasTelefone | null = null;
  const feitos = new Set<string>();
  try {
    const { portasOuProducao } = await import("./padrao.server");
    const p = await portasOuProducao(o.portas);
    if (!p) return null;
    portas = p;
    const linha = await p.banco.lerLinha();
    if (!linha || linha.situacao !== "ativa") return null;
    const chave = await p.nina.chaveDaVoz();
    if (!chave) return null;
    const ref = p.ref !== undefined ? p.ref : refDoSite();
    const deste = (todos: AgenteDaTela[]) =>
      o.agenteIds ? todos.filter((a) => o.agenteIds!.includes(a.id)) : todos;
    /**
     * Os agentes desta sincronia; com `soAtrasados`, sem os que têm o gêmeo em dia (provado), e em
     * rodízio (os que o telefone tentou por último vão para o fim).
     */
    // `doComeco`: na contagem dos adiados, o gêmeo também conta se estava pendente na linha do começo
    const pedidosDe = async (l: LinhaLida, doComeco?: LinhaLida) => {
      const agentes = deste(await p.nina.listarAgentes());
      const ids = agentes.map((a) => a.id);
      if (!o.soAtrasados) return ids;
      const gemeos = await p.banco.listarGemeos();
      const comeco = doComeco && doComeco !== l ? doComeco : null;
      // 7ª revisão do Sol no código: a voz, os limites e o Contexto lidos uma vez só para as duas
      // linhas (a v2.2 lia uma vez; uma 2ª leitura que falha ou muda não muda a contagem)
      const base = comeco ? await lerBaseDosGemeos(p) : undefined;
      const emDia = await gemeosEmDia(p, l, agentes, gemeos, base);
      const emDiaNoComeco = comeco ? await gemeosEmDia(p, comeco, agentes, gemeos, base) : emDia;
      // P2-25: só vale o gêmeo que esta linha criou
      const nossos = gemeosDaLinha(l.parametros, gemeos);
      return emRodizio(
        ids.filter((id) => !emDia.has(id) || !emDiaNoComeco.has(id)),
        (id) => nossos.find((g) => g.agenteId === id),
        (id) => l.parametros.gemeos?.[id],
      );
    };

    /** O erro do gêmeo, só se ele ainda é o mesmo (null = sem gêmeo). */
    const marcarErro = async (agenteId: string, id: string | null, mensagem: string) => {
      fim.falhas += 1;
      fim.ultimaFalha = mensagem;
      if (agora(p) > registrarAte) return;
      try {
        await p.banco.gravarGemeo(agenteId, { linhaErroSincronia: mensagem, seLinhaIdExterno: id });
      } catch {
        console.error("linha_gemeo_sincronia", "erro_ao_gravar");
      }
    };
    /**
     * P2-17: o gêmeo que não recebeu a configuração nova fica "atrás" (só se ainda é o mesmo). Muda a
     * trava da linha do agente: quem tem a vez e está no meio do PATCH dele relê e manda de novo.
     * O "Atualizar" (soAtrasados) não marca nada: ele não traz mudança nova, e os pedidos dele já
     * estão atrás (versão anterior, erro, Contexto mais novo). Assim a gravação não renova o
     * atualizado_em de quem ficou sem tempo, que é a ordem do rodízio (5ª revisão do Sol no PR #78).
     */
    const deixarAtras = async (agenteIds: readonly string[]) => {
      if (o.soAtrasados) return;
      const gemeos = await p.banco.listarGemeos();
      for (const id of agenteIds) {
        const g = gemeos.find((x) => x.agenteId === id);
        if (!g?.linhaIdExterno) continue;
        // P2-30: cada escrita (depois da leitura demorada) só até o prazo do registro
        if (agora(p) > registrarAte) return;
        await p.banco
          .gravarGemeo(id, { linhaVersaoConfig: 0, seLinhaIdExterno: g.linhaIdExterno })
          .catch(() => false);
      }
    };

    // 1. a vez, antes de qualquer pedido (P2-17); só com a linha ainda ativa
    const dono = novoDono();
    /** A última linha relida (na saída por prazo, a contagem dos adiados usa ela, sem outra leitura). */
    let ultima: LinhaLida | null = null;
    const finalidade = {
      pode: (l: LinhaLida) => l.situacao === "ativa",
      aoReler: (l: LinhaLida) => {
        ultima = l;
      },
    };
    // P2-30: a tomada (e cada CAS dela) só dentro do prazo de quem chama
    let vez = await tomarVez(p, linha, dono, undefined, finalidade, o.limiteMs ?? Infinity);
    // v2.3 (1ª a 3ª revisões do Sol no código): as gravações do "Conferir" (sem a vez) também
    // disputam o CAS. As 3 tentativas perdidas com a vez ainda livre, a linha ativa e o prazo de pé
    // ganham mais uma rodada, no mesmo clique; as seguintes, só com uma prova retirada desde a leitura
    // anterior (cada gravação do "Conferir" tira ao menos uma), e só das que havia no começo, cada
    // gêmeo valendo uma vez só (4ª revisão: no máximo 1 + as provas do começo). Com a vez de outro,
    // como antes
    const limite = o.limiteMs ?? Infinity;
    const comProva = (l: LinhaLida) =>
      new Set(
        Object.entries(l.parametros.gemeos ?? {})
          .filter(([, x]) => x?.enviado)
          .map(([id]) => id),
      );
    const doComeco = comProva(linha);
    let provasAntes = doComeco;
    const contadas = new Set<string>();
    let rodadas = 0;
    while (vez === "ocupada" && agora(p) <= limite) {
      const relida = await p.banco.lerLinhaPorId(linha.id).catch(() => null);
      if (relida) ultima = relida;
      if (!relida || relida.situacao !== "ativa" || vezOcupada(relida.parametros, agora(p))) break;
      const agoraComProva = comProva(relida);
      const retiradas = [...provasAntes].filter(
        (id) => doComeco.has(id) && !agoraComProva.has(id) && !contadas.has(id),
      );
      if (rodadas > 0 && retiradas.length === 0) break;
      for (const id of retiradas) contadas.add(id);
      provasAntes = agoraComProva;
      rodadas += 1;
      vez = await tomarVez(p, relida, dono, undefined, finalidade, limite);
    }
    if (typeof vez === "string") {
      // v2.3: as provas podem ter caído no meio (o "Conferir", seção 9.7): conta com a última linha
      // que esta sincronia leu, sem outra leitura (5ª revisão do Sol no código: uma releitura que
      // falha não zera os adiados), e também com a do começo, como na v2.2 (6ª revisão: uma
      // confirmação de passagem na releitura não tira da contagem o gêmeo que estava pendente)
      const pedidos = await pedidosDe(ultima ?? linha, linha);
      // 4ª revisão do Sol no PR #78: a vez que não se toma por erro do banco também deixa a mudança
      // pendente, como a vez ocupada (senão o gêmeo segue "em dia" com a configuração antiga)
      if (vez === "ocupada" || vez === "erro") await deixarAtras(pedidos);
      fim.adiados += pedidos.length;
      return fim;
    }

    // 2. cada agente, com os dados relidos depois da vez e a reconferência antes de cada pedido
    const pedidos = await pedidosDe(vez);
    let limpa = true;
    // AI3: uma intenção sem desfecho segura as criações seguintes (os PATCH seguem)
    let podeCriar = true;
    for (const [i, agenteId] of pedidos.entries()) {
      const r = await sincronizarUm(p, chave, ref, linha.id, dono, agenteId, marcarErro, {
        podeCriar,
        limiteMs: o.limiteMs,
      });
      if (r === "espera") {
        podeCriar = false;
        fim.adiados += 1;
        continue;
      }
      if (r === "atualizado" || r === "criado") feitos.add(agenteId);
      if (r === "atualizado") fim.atualizados += 1;
      else if (r === "criado") fim.criados += 1;
      else if (r === "falhou") limpa = false;
      else if (r === "atras") {
        await deixarAtras([agenteId]);
        fim.adiados += 1;
      } else if (r === "parou") {
        // a vez acabou ou não cabe mais: este e os seguintes ficam atrás, para depois
        const resto = pedidos.slice(i);
        await deixarAtras(resto);
        fim.adiados += resto.length;
        limpa = false;
        break;
      }
    }
    // 3. só quem tem a vez a limpa, e só quando nenhum pedido ficou sem resposta clara. P2-27: com o
    // prazo da ativação, só até o fim do registro (depois dele, a vez vence sozinha)
    if (limpa && agora(p) <= registrarAte) {
      const l = await p.banco.lerLinhaPorId(linha.id);
      // P2-30: também depois da leitura
      if (l && vezDe(l.parametros, dono, agora(p)) && agora(p) <= registrarAte) {
        await p.banco.gravarLinha(
          l.id,
          {
            ...l.parametros,
            reconciliando: null,
            atualizadaEm: carimbo(l.parametros.atualizadaEm, agora(p)),
          },
          l.parametros.atualizadaEm,
        );
      }
    }
    return fim;
  } catch {
    console.error("linha_gemeo_sincronia", "excecao");
    fim.interrompida = true;
    // 4ª revisão do Sol no PR #78: a sincronia de uma mudança (a voz, o Contexto, os limites, o nome
    // da empresa, o Salvar) que parou num erro inesperado deixa pendentes os gêmeos que não a
    // receberam. Senão eles seguem "em dia" com a configuração antiga, e o "Atualizar", que pula os em
    // dia, não manda nada. O "Atualizar" não traz mudança nova: não marca nada
    if (portas && !o.soAtrasados) {
      await deixarPendentes(portas, o.agenteIds, feitos, registrarAte);
    }
    return fim;
  }
}

/**
 * Melhor esforço, depois do erro inesperado: os gêmeos desta sincronia que não receberam a mudança
 * ficam "atrás" (linha_versao_config 0, só se ainda são os mesmos). Com o banco fora, a gravação
 * também falha, e o log diz.
 */
async function deixarPendentes(
  p: PortasTelefone,
  agenteIds: readonly string[] | undefined,
  feitos: ReadonlySet<string>,
  ate: number,
): Promise<void> {
  try {
    for (const g of await p.banco.listarGemeos()) {
      if (agenteIds && !agenteIds.includes(g.agenteId)) continue;
      if (feitos.has(g.agenteId) || !g.linhaIdExterno) continue;
      if (agora(p) > ate) return;
      const ok = await p.banco
        .gravarGemeo(g.agenteId, { linhaVersaoConfig: 0, seLinhaIdExterno: g.linhaIdExterno })
        .catch(() => false);
      if (!ok) console.error("linha_gemeo_sincronia", "pendencia_nao_gravada");
    }
  } catch {
    console.error("linha_gemeo_sincronia", "pendencia_nao_gravada");
  }
}

/**
 * Um gêmeo, com a vez: o PATCH (refeito se a linha do agente mudar no meio) ou a criação.
 * "nada" = o agente saiu (ou o gêmeo, no meio); "falhou" = o erro ficou na coluna (a vez vence
 * sozinha: o PATCH sem resposta clara pode ainda chegar); "parou" = a vez acabou ou o pedido não
 * cabe mais nela; "atras" = a linha do agente mudou a cada volta, e o gêmeo fica atrás.
 */
async function sincronizarUm(
  p: PortasTelefone,
  chave: string,
  ref: string | null,
  linhaId: string,
  dono: string,
  agenteId: string,
  marcarErro: (agenteId: string, id: string | null, mensagem: string) => Promise<void>,
  criacao: { podeCriar: boolean; limiteMs: number | undefined },
): Promise<"atualizado" | "criado" | "nada" | "falhou" | "parou" | "atras" | "espera"> {
  for (let tentativa = 0; tentativa < TENTATIVAS_PATCH; tentativa += 1) {
    // P2-6: o carimbo de sincronizado é o instante da leitura, antes dos dados: um Contexto ou uma
    // config que muda depois dela deixa o gêmeo atrás, nunca em dia
    const lidoEm = iso(agora(p));
    const [agentes, gemeosLidos, daLinha] = await Promise.all([
      p.nina.listarAgentes(),
      p.banco.listarGemeos(),
      p.banco.lerLinhaPorId(linhaId),
    ]);
    const agente = agentes.find((a) => a.id === agenteId);
    if (!agente) return "nada";
    if (!daLinha) return "parou";
    // P2-25: só vale o gêmeo que esta linha criou; o id alheio conta como sem gêmeo
    const lido = gemeosDaLinha(daLinha.parametros, gemeosLidos).find(
      (g) => g.agenteId === agenteId,
    );
    const id = lido?.linhaIdExterno ?? null;
    if (!id) {
      // a criação: só na primeira leitura (um gêmeo que sumiu no meio do PATCH não é recriado aqui)
      if (tentativa > 0) return "nada";
      // AI3: outra criação ficou sem desfecho nesta sincronia: esta não começa (o gêmeo fica atrás)
      if (!criacao.podeCriar) return "espera";
      // AG1 (seção 9.9): o gêmeo de quem atende é um recurso da confirmação. A sincronia marca a
      // mudança antes (atendePendente, carimbo novo e a entrada dela em mutacoesEmCurso), renova a
      // entrada logo antes do POST se preciso, e a apaga depois de gravar o id (ou de desistir)
      let marca: MarcaDeMutacao | null = null;
      if (agente.atende) {
        // P2-30: a marca (trabalho novo) só dentro do prazo de admitir; a renovação também, e o fim
        // dela até o prazo do registro
        const r = await marcarMudancaNoAtende(p, "gemeos", criacao.limiteMs ?? Infinity);
        if (r === "sem_linha") return "parou";
        if (r === "falhou") {
          // sem a marca, a mudança não começa: fica para a próxima sincronia
          await marcarErro(agenteId, null, msgLinha.erroAoGravar().mensagem);
          return "falhou";
        }
        marca = r;
      }
      try {
        const l = await vezAinda(
          p,
          { linhaId, dono },
          PRAZO_PATCH_MS,
          ["ativa"],
          criacao.limiteMs ?? Infinity,
        );
        if (typeof l === "string") return "parou";
        const criado = await criarGemeoNaLinha(p, chave, l, agente, ["ativa"], dono, {
          revisao: lido?.atualizadoEm ?? null,
          ...(criacao.limiteMs !== undefined ? { limiteMs: criacao.limiteMs } : {}),
          ...(marca
            ? {
                antesDePublicar: () =>
                  garantirMudancaNoAtende(p, marca, criacao.limiteMs ?? Infinity),
              }
            : {}),
          colunaAtual: lido?.alheio ?? null,
        });
        if (criado === "sem_tempo") return "parou";
        // AI3: a intenção sem desfecho (esta, ou uma de antes): nenhuma outra criação começa
        if (criado === "criacao_incerta") return "espera";
        // as versões só valem no contexto da ativação: aqui nunca chega
        if (criado === "funcoes_velhas") return "parou";
        // só a reconciliação confere a escolha na guarda: aqui nunca chega
        if (criado === "escolha_mudou") return "parou";
        if (!criado.ok) {
          // sem resposta clara, a criação não se repete nesta vez, e a vez vence sozinha (9.9)
          await marcarErro(agenteId, null, criado.mensagem);
          return "falhou";
        }
        return "criado";
      } finally {
        if (
          marca &&
          !(await encerrarMutacaoNoAtende(
            p,
            marca,
            (criacao.limiteMs ?? Infinity) + RESERVA_REGISTRO_MS,
          ))
        ) {
          console.error("linha_gemeo_sincronia", "encerrar_mutacao_falhou");
        }
      }
    }
    const linha = await p.banco.lerLinhaPorId(linhaId);
    if (!linha) return "parou";
    const dados = await dadosDoGemeo(p, linha, agente, ref);
    if ("ok" in dados) {
      await marcarErro(agenteId, id, dados.mensagem);
      return "nada";
    }
    // 6ª revisão do Sol no PR #78: o hash do que vai, para a prova do em dia
    const enviado = await hashDaConfig(dados);
    // W3: a reconferência imediatamente antes do PATCH, depois das leituras lentas, junto da marca
    // do envio. P2-27: com o prazo de quem chama (a ativação), também dentro dele
    const limite = criacao.limiteMs ?? Infinity;
    const marcado = await marcarEnvio(p, { linhaId, dono }, agenteId, id, limite);
    // 10ª revisão: sem o envio, nada a desfazer: a confirmação já foi limpa, e a `tentativaEm` ficou
    if (!marcado) return "parou";
    // 7ª revisão: o prazo do PATCH, contado na hora de mandar, termina antes do fim da vez (com a
    // folga do registro): um pedido que sai tarde (o processo parado no meio) não chega à ElevenLabs
    // depois de a vez passar para outra sincronia. Sem metade do prazo de sempre, não sai
    const prazoMs = Math.min(PRAZO_PATCH_MS, marcado.fimMs - FOLGA_VEZ_MS - agora(p));
    if (prazoMs < PRAZO_MINIMO_PATCH_MS) return "parou";
    const despachadoEm = agora(p);
    const { despachado, falha: f } = await atualizarGemeo(
      chave,
      id,
      montarConfigGemeo(dados),
      http(p, prazoMs),
    );
    // P2-27: o registro do PATCH (o erro ou o em dia), só até o fim do registro; depois dele, o gêmeo
    // fica como a coluna diz, e a sincronia seguinte confere de novo
    if (agora(p) > limite + RESERVA_REGISTRO_MS) return "parou";
    const resultado = (hash: string | null) =>
      registrarResultado(
        p,
        linhaId,
        agenteId,
        { id, envio: marcado.envio, despachadoEm, enviado: hash },
        limite + RESERVA_REGISTRO_MS,
      );
    if (f) {
      await marcarErro(agenteId, id, f.mensagem);
      // 10ª revisão: o PATCH saiu, e a hora dele entra no registro (o rodízio), sem confirmação. 11ª:
      // só se a requisição HTTP saiu de fato; a recusa local (o prompt acima de 2 MB) não avança a
      // hora, e o gêmeo fica atrás com o erro na coluna
      if (despachado) await resultado(null);
      return "falhou";
    }
    // P2-6 e P2-17: só com a linha do agente ainda a lida (a trava) e o mesmo gêmeo. Um Salvar no
    // meio muda a trava: este PATCH não fica marcado como em dia, e a volta seguinte relê e manda a
    // configuração nova, ainda com a vez
    const gravou = await p.banco.gravarGemeo(agenteId, {
      linhaVersaoConfig: VERSAO_AGENTE_TELEFONE,
      linhaSincronizadoEm: lidoEm,
      linhaErroSincronia: null,
      seLinhaIdExterno: id,
      ...(lido ? { seAtualizadoEm: lido.atualizadoEm } : {}),
    });
    if (gravou) {
      // a prova: o hash do que a ElevenLabs confirmou e a hora do envio, no registro, só com a marca
      // deste envio. Sem ela, o gêmeo fica atrás (adiado), e o "Atualizar" o manda de novo
      return (await resultado(enviado)) ? "atualizado" : "atras";
    }
  }
  // a linha do agente mudou a cada volta: o gêmeo fica atrás, para a próxima sincronia
  return "atras";
}
