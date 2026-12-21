// A linha de telefone na área Ligações (spec, seções 9.1, 9.2, 9.7 e 11.1, com as
// revisões 2, 3 e 4 do Sol). Só admin, menos o estado do cartão, que todo membro ativo lê. O
// servidor confere o papel em cada função; a tela só esconde. Tudo o que é novo no banco passa
// pelas portas (telefone/portas.ts), e sem o adaptador real (S5) toda função devolve
// { ok: false, disponivel: false }.
//
// Uso (pelas funções de telefone.functions.ts):
//   estadoLinhaLogica(ctx)                     → ResultadoLinha
//   ativarLinhaLogica(ctx, formulario)         → ResultadoLinha (seção 9.1, com o S3 e o U4)
//   desativarLinhaLogica(ctx)                  → ResultadoLinha (seção 9.2, com o S6 e o W3)
//   tentarDeNovoLinhaLogica(ctx)               → ResultadoLinha (pendências; importacao_incerta reconcilia)
//   desistirAtivacaoLinhaLogica(ctx)           → ResultadoLinha (só 15 min depois do importando.em)
//   jaApagueiLinhaLogica(ctx)                  → ResultadoLinha (a pendência eleven_manual, D30)
//   salvarAjustesLinhaLogica(ctx, pedido)      → ResultadoLinha
//   conferirLinhaLogica(ctx)                   → ResultadoDiagnostico (seção 9.7; roda reconciliarAtende)
//   listarOposicoesLogica(ctx)                 → ResultadoOposicoes
//   liberarNumeroLogica(ctx, numero)           → ResultadoLiberarNumero
//   agentesNosCanaisLogica(ctx)                → ResultadoAgentesNosCanais
// O último parâmetro de cada uma são as portas: ausente = as de produção (padrao.server.ts).
//
// Ativar, "Tentar de novo" (que retoma a ativação) e o "Conferir linha" conferem as funções da edge
// na hora (W6); o estado do cartão usa a conferência guardada. A limpeza (desativar, desistir, "Já
// apaguei", oposições) não depende da edge.
import { refDoSite } from "../endereco-site.server";
import type { ContextoUsuario } from "../configuracao.server";
import { ATIVACAO_ABANDONADA_MS, VERSAO_AGENTE } from "../ligacoes/tipos";
import { conferirAcessoAgentes } from "@/features/servidor/ligacoes-elevenlabs";
import {
  criarFerramentaLinha,
  criarGemeo,
  criarSegredoLinha,
  criarWebhookLinha,
  ID_NUMERO_LINHA,
  importarNumero,
  lerNumero,
  lerRecursoLinha,
  ligarReenvioLinha,
  listarNumeros,
  prepararEquipeTransferencia,
  montarFerramentaEquipeLinha,
  montarFerramentaNaoLigar,
  montarImportacaoSip,
  montarImportacaoTwilio,
  nomeDaCriacao,
  novaMarca,
  paraFalhaLinha,
  rotuloDoNumero,
} from "@/features/servidor/telefone-elevenlabs";
import type { OpcoesValidacao } from "@/features/servidor/http";

import { fecharPresasDaLinha } from "../ligacoes/presas.server";
import { reabrirSeMudou, reconciliarAtende } from "../telefone/atende.server";
import { urlsDaLinha } from "../telefone/endereco";
import { validarAjustes, validarFormulario, type LinhaValidada } from "../telefone/formulario";
import { gerarSegredo } from "../nucleo/cifra";
import {
  carimbo,
  ativacaoAbandonada,
  comCriado,
  gemeosDaLinha,
  novaGravada,
  pendenciasDosCriados,
  podeDesistir,
  podeDesistirDaCriacao,
} from "../telefone/gravada";
import {
  destinoDaEquipe,
  ERRO_DESTINO_EQUIPE,
  suportaTransferencia,
} from "../telefone/transferencia";
import { msgLinha } from "../telefone/mensagens";
import { ehCanonico, formatarNumero, telefoneCanonico } from "../telefone/numero";
import {
  agora,
  apagarCriados,
  avisosDasSobras,
  RECUSAS_DEFINITIVAS,
  resolverNaDesmontagem,
  retirarIntencao,
  dadosDoGemeo,
  desativacaoParadaRelida,
  finalizarLimpeza,
  http,
  iso,
  montarEstado,
  FOLGA_VEZ_MS,
  novoDonoDesmontagem,
  PRAZO_PATCH_MS,
  progredir,
  tomarVez,
  type ExtrasDoEstado,
  type Progresso,
} from "../telefone/operacoes.server";
import { abrirTelefone, portasOuProducao } from "../telefone/padrao.server";
import type { AgenteDaTela, PortasTelefone } from "../telefone/portas";
import {
  FUNCOES_VELHAS,
  PRAZO_ATIVACAO_MS,
  PREPARO_MAX_MS,
  RESERVA_REGISTRO_MS,
  TELEFONE_INDISPONIVEL,
  TETO_CRIACAO_MS,
  TETO_GRAVACAO_MS,
  TETO_IMPORTACAO_MS,
  TETO_PATCH_ATIVACAO_MS,
  tetosDepoisDe,
  type PendenciaLinha,
  type RecursoCriando,
  VERSAO_AGENTE_TELEFONE,
  type AgenteNosCanais,
  type RamalProtegido,
  type PedidoAjustesLinha,
  type CriadoNaLinha,
  type EstadoDoCanal,
  type FalhaLinha,
  type FormularioLinha,
  type ItemDiagnostico,
  type LinhaGravada,
  type LinhaLida,
  type ResultadoAgentesNosCanais,
  type ResultadoDiagnostico,
  type ResultadoLiberarNumero,
  type ResultadoLinha,
  type ResultadoOposicoes,
} from "../telefone/tipos";

type Portas = PortasTelefone | null | undefined;

/** Um uuid qualquer, só para conferir se o ref monta os endereços antes de criar a linha. */
const UUID_DE_PROVA = "00000000-0000-4000-8000-000000000000";

// ---------------------------------------------------------------------------
// O comum
// ---------------------------------------------------------------------------

async function exigirAdmin(p: PortasTelefone, ctx: ContextoUsuario): Promise<string | FalhaLinha> {
  try {
    return (await p.nina.membroAdmin(ctx)) ?? msgLinha.semAcesso();
  } catch {
    return msgLinha.erroAoLer();
  }
}

async function comEstado(
  p: PortasTelefone,
  linha: LinhaLida | null | FalhaLinha,
  extras: ExtrasDoEstado = {},
  leitor?: ContextoUsuario,
): Promise<ResultadoLinha> {
  // P2-12: a releitura que falhou chega como falha (resultado incerto) e passa adiante
  if (ehFalha(linha)) return linha;
  try {
    const estado = await montarEstado(p, linha, extras);
    // Todas as ações exigem admin. Na consulta geral (leitor), omita o telefone para os demais.
    if (
      linha?.parametros.transferencia &&
      estado.linha &&
      (!leitor || (await p.nina.membroAdmin(leitor)))
    ) {
      if (linha.parametros.transferencia === "navegador") {
        const r = await p.banco.lerRamalWeb(linha.id);
        if (r) estado.linha.navegador = { ramal: r.ramal, membroId: r.membroId };
        else estado.linha.transferenciaSemDestino = true;
      } else {
        const { destinoEquipe } = await p.banco.lerSegredosLinha(linha.id);
        if (!destinoEquipe || destinoDaEquipe(destinoEquipe, linha.numero) !== destinoEquipe)
          estado.linha.transferenciaSemDestino = true;
        else estado.linha.transferencia = destinoEquipe;
      }
      if (!estado.linha.transferenciaSemDestino) {
        // Não apresentar uma configuração gravada como pronta se o envio do agente falhou.
        const { gemeosEmDia } = await import("../telefone/gemeos.server");
        const conferida = await Promise.all([p.nina.listarAgentes(), p.banco.listarGemeos()])
          .then(async ([agentes, gemeos]) => {
            const provas = await gemeosEmDia(p, linha, agentes, gemeos);
            return (
              !!estado.linha?.atende &&
              provas.has(estado.linha.atende.agenteId) &&
              agentes.every((a) => provas.has(a.id))
            );
          })
          .catch(() => false);
        if (!conferida) estado.linha.transferenciaPendente = true;
      }
    }
    return { ok: true, estado };
  } catch {
    return msgLinha.erroAoLer();
  }
}

async function lerLinha(p: PortasTelefone): Promise<LinhaLida | null | FalhaLinha> {
  try {
    return await p.banco.lerLinha();
  } catch {
    return msgLinha.erroAoLer();
  }
}

function ehFalha(v: unknown): v is FalhaLinha {
  return !!v && typeof v === "object" && (v as { ok?: unknown }).ok === false;
}

async function lerChave(p: PortasTelefone): Promise<string | null | FalhaLinha> {
  try {
    return await p.nina.chaveDaVoz();
  } catch {
    return msgLinha.erroAoLer();
  }
}

/** O ref dos endereços da edge: o das portas, ou o do site. */
function refDasPortas(p: PortasTelefone): string | null {
  return p.ref !== undefined ? p.ref : refDoSite();
}

/**
 * A linha relida depois de uma ação. P2-12: a leitura que falha é resultado incerto (a ação pode ter
 * valido), nunca a foto de antes; null = a linha saiu.
 */
async function relida(p: PortasTelefone, linha: LinhaLida): Promise<LinhaLida | null | FalhaLinha> {
  return relidaPorId(p, linha.id);
}

// ---------------------------------------------------------------------------
// O estado
// ---------------------------------------------------------------------------

export async function estadoLinhaLogica(
  ctx: ContextoUsuario,
  portas?: Portas,
): Promise<ResultadoLinha> {
  const p = await portasOuProducao(portas);
  if (!p) return TELEFONE_INDISPONIVEL;
  const aberto = await abrirTelefone(p);
  try {
    if (!(await p.nina.membroAtivo(ctx))) return msgLinha.semAcesso();
  } catch {
    return msgLinha.erroAoLer();
  }
  const linha = await lerLinha(p);
  if (ehFalha(linha)) return linha;
  if (!aberto.ok) {
    if (!linha || aberto.motivo !== "funcoes_velhas") return aberto;
    // P3-1: a situação da linha e a saída de emergência (o desativar não confere a edge)
    let admin = false;
    try {
      admin = !!(await p.nina.membroAdmin(ctx));
    } catch {
      admin = false;
    }
    const recente = linha.situacao === "ativando" && !ativacaoAbandonada(linha, agora(p));
    // v2.3: a desativação parada (ninguém com a vez, sem gravação há 2 min) também tem a saída
    const desmontando =
      linha.situacao === "desativando" && !(await desativacaoParadaRelida(p, linha));
    return {
      ...aberto,
      // v2.3: a linha que o cartão mostra, presa ao Desativar de emergência
      linhaId: linha.id,
      numero: formatarNumero(linha.numero),
      situacao: linha.situacao,
      // P2-11: com a importação incerta, a desativação recusa; o botão também não aparece
      podeDesativar: admin && !recente && !desmontando && !linha.parametros.importando,
    };
  }
  // AH1 e AI1: a leitura da tela compara a identidade de agora com a confirmada e reabre a pendência
  // (uma vez por identidade)
  const r = await reabrirSeMudou(p, linha);
  return comEstado(p, r.r === "reaberta" ? r.linha : linha, {}, ctx);
}

// ---------------------------------------------------------------------------
// Ativar (seção 9.1)
// ---------------------------------------------------------------------------

/**
 * A ativação em curso: as portas, a chave, o progresso gravado (a posse) e o prazo absoluto dela
 * (AG2 e AH2: PRAZO_ATIVACAO_MS desde o começo do Ativar ou do "Tentar de novo" que a retoma).
 */
type Ativacao = {
  p: PortasTelefone;
  chave: string;
  pr: Progresso;
  ref: string | null;
  fimMs: number;
};

/** O fim do prazo de uma ativação que começa agora (o Ativar, ou o "Tentar de novo" que a retoma). */
function prazoDaAtivacao(p: PortasTelefone): number {
  return agora(p) + PRAZO_ATIVACAO_MS;
}

/** A gravação sem a intenção de criação (AI2: `nao_enviado`, ou o id registrado). */
function semCriando(g: LinhaGravada): LinhaGravada {
  const { criando: _sai, ...resto } = g;
  return resto;
}

/**
 * Desfaz a ativação (seção 9.1, passo 6): apaga o que ela criou, na ordem da D17. Se a linha ainda
 * é desta ativação, grava o fim (apaga a linha, ou com_pendencias com o que ficou). Se outro
 * processo mexeu na linha, só apaga o que esta ativação criou e não grava nada por cima. Nunca com
 * `importando` gravado (U4): quem chama limpa o importando antes. AI3: com uma intenção `criando`
 * sem desfecho, a busca pela marca vem antes (achou, o recurso sai junto; inconclusivo, a linha fica
 * com_pendencias com a criacao_incerta). AI6: cada DELETE só confere a vez e o orçamento (o teto e a
 * reserva dentro do prazo da ativação), nunca as versões. `pendencia` (AG2: funcoes_velhas) vai com
 * o que ficar.
 */
async function desfazer(
  a: Ativacao,
  falha: FalhaLinha,
  extra: CriadoNaLinha[] = [],
  pendencia?: PendenciaLinha,
): Promise<FalhaLinha> {
  const { p, chave, pr } = a;
  let nossos = [...pr.g.criados];
  for (const c of extra) {
    if (!nossos.some((x) => x.tipo === c.tipo && x.id === c.id)) nossos.push(c);
  }
  // P2-1: a linha é lida ANTES de decidir o que apagar. Sem ler, nada sai (o recurso pode ter sido
  // adotado por outra tentativa); a limpeza da linha cuida dele depois
  let lida: LinhaLida | null;
  try {
    lida = await p.banco.lerLinhaPorId(pr.linhaId);
  } catch {
    console.error("telefone_ativar_desfazer_sem_leitura");
    return falha;
  }
  const nossa =
    lida !== null &&
    lida.situacao === pr.situacao &&
    JSON.stringify(lida.parametros.criados) === JSON.stringify(pr.g.criados) &&
    JSON.stringify(lida.parametros.criando ?? null) === JSON.stringify(pr.g.criando ?? null) &&
    lida.parametros.importando === null;
  // o que a linha de agora registra foi adotado por quem sobreviveu (a retomada, a limpeza): nunca
  // sai por esta compensação
  if (lida && !nossa) {
    const adotados = lida.parametros.criados;
    nossos = nossos.filter(
      (c) =>
        !adotados.some((x) => x.tipo === c.tipo && x.id === c.id) &&
        !(c.tipo === "numero" && c.id === lida!.idExterno),
    );
  }
  if (lida && nossa) {
    // P2-27: depois do limite do registro, a compensação não grava nada: a linha fica como está (em
    // "ativando", com o que criou) e segue o abandono, que a desmonta
    const registrarAte = a.fimMs + RESERVA_REGISTRO_MS;
    if (agora(p) > registrarAte) return falha;
    // P2-3: a compensação da linha que ainda é desta ativação segue o protocolo da desmontagem: com
    // a vez (token próprio), conferida antes de cada DELETE. Sem a vez, nada sai agora: a linha vai
    // a com_pendencias com o que criou (o "Tentar de novo" limpa depois)
    const dono = novoDonoDesmontagem();
    const comVez = await tomarVez(
      p,
      lida,
      dono,
      (g) => ({ ...g, criados: nossos }),
      undefined,
      registrarAte,
    );
    if (typeof comVez === "string") {
      const pr2: Progresso = { linhaId: lida.id, g: lida.parametros, situacao: lida.situacao };
      const r = await progredir(
        p,
        pr2,
        (g) => ({
          ...g,
          criados: nossos,
          pendencias: [
            ...pendenciasDosCriados(nossos, false, false, g.criando !== undefined),
            ...(pendencia ? [pendencia] : []),
          ],
        }),
        { situacao: "com_pendencias" },
        registrarAte,
      );
      if (r !== "ok") console.error("telefone_ativar_desfazer_gravar_falhou");
      return falha;
    }
    // AI3: a intenção sem desfecho passa pela busca antes dos DELETE
    const resolvida = await resolverNaDesmontagem(p, chave, comVez, dono, registrarAte);
    const linha = resolvida === "erro" ? comVez : resolvida;
    const fim = await apagarCriados(p, chave, linha.parametros.criados, false, {
      linhaId: lida.id,
      dono,
      limiteMs: a.fimMs,
    });
    const r = await finalizarLimpeza(
      p,
      chave,
      linha,
      fim,
      false,
      dono,
      pendencia ? [pendencia] : [],
      a.fimMs,
    );
    if (r === "erro" || r === "perdeu_a_vez")
      console.error("telefone_ativar_desfazer_gravar_falhou");
    else await metaNoFim(p, chave, a.fimMs);
    return falha;
  }
  // o que não foi registrado nem adotado por ninguém é só desta tentativa: sai aqui
  const fim = await apagarCriados(p, chave, nossos);
  if (fim.restantes.length > 0) console.error("telefone_ativar_pendencias_sem_registro");
  return falha;
}

/**
 * AI2 (seção 9.1, passo 1): a última guarda de um pedido da ativação, só de leitura, colada no envio:
 * as versões das duas funções, na hora, em paralelo com a releitura da posse (a situação e o carimbo
 * que o passo 1 gravou); por último, com o relógio de depois dessas leituras, o orçamento: o teto do
 * pedido, a RESERVA_REGISTRO_MS e os tetos dos passos obrigatórios que faltam, até o fim do prazo, e
 * o `ate` da intenção.
 */
async function guarda(
  a: Ativacao,
  tetoMs: number,
  depoisMs: number,
  ate?: number,
): Promise<"ok" | "posse" | "versoes" | "orcamento" | "erro"> {
  let emDia: boolean;
  let l: LinhaLida | null;
  try {
    [emDia, l] = await Promise.all([funcoesEmDia(a.p), a.p.banco.lerLinhaPorId(a.pr.linhaId)]);
  } catch {
    return "erro";
  }
  if (!emDia) return "versoes";
  if (!l || l.situacao !== a.pr.situacao || l.parametros.atualizadaEm !== a.pr.g.atualizadaEm) {
    return "posse";
  }
  const t = agora(a.p);
  if (ate !== undefined && t > ate) return "orcamento";
  if (t + tetoMs + RESERVA_REGISTRO_MS + depoisMs > a.fimMs) return "orcamento";
  return "ok";
}

/** Quantas vezes um pedido da ativação recomeça do passo 1 quando a guarda recusa só pela posse. */
const RECOMECOS = 3;

/** O que a guarda recusada devolve a quem chama (o pedido não saiu). */
async function recusada(
  a: Ativacao,
  g: "posse" | "versoes" | "orcamento" | "erro",
): Promise<ResultadoLinha> {
  if (g === "versoes") return desfazerPorFuncoesVelhas(a.p, a.chave, a.pr.linhaId, a.fimMs);
  // pelo orçamento, a linha fica como está e segue o abandono (passo 7)
  if (g === "orcamento") return msgLinha.ativacaoSemTempo();
  if (g === "erro") return msgLinha.erroAoLer();
  return msgLinha.ativacaoInterrompida();
}

/**
 * AI2 e AI3 (seção 9.1, passos 1 e 4): uma criação da ativação, na ordem de todo pedido: 1. a
 * intenção `criando` e a posse (o progresso), juntas, por CAS; 2. o preparo (o corpo); 3. a última
 * guarda; 4. o envio na hora. O id entra em `criados` e a intenção sai na mesma gravação, com a posse
 * pelo carimbo (relida e regravada se só ele mudou, com a linha ainda em `ativando`), até o limite
 * absoluto PRAZO + RESERVA (AH2); depois dele, ou com a linha em outra situação, nada é gravado, e o
 * recurso fica para a busca pela marca. A guarda que recusa tira a intenção sem busca (`nao_enviado`)
 * e, só pela posse, recomeça do passo 1. A recusa clara do provedor tira a intenção e desfaz; a
 * falha incerta deixa a intenção e desfaz o resto.
 */
async function criarNaAtivacao<T extends { ok: true }>(
  a: Ativacao,
  tipo: Exclude<RecursoCriando, "agente">,
  enviar: (marca: string, prazo: OpcoesValidacao | undefined) => Promise<T | FalhaLinha>,
  registrar: (g: LinhaGravada, r: T) => LinhaGravada,
  extras?: (r: T) => Parameters<typeof progredir>[3],
): Promise<{ feito: T; marca: string } | ResultadoLinha> {
  const { p } = a;
  // P2-27: o prazo de admitir um pedido é o da guarda (o fim menos o teto e a reserva); o de registrar
  // o que voltou (o id, a recusa clara, a falha) é o fim mais a reserva
  const registrarAte = a.fimMs + RESERVA_REGISTRO_MS;
  for (let volta = 0; volta < RECOMECOS; volta += 1) {
    // 1. a intenção e a posse
    const marca = novaMarca();
    const ate = agora(p) + PREPARO_MAX_MS;
    const nome = nomeDaCriacao(a.pr.linhaId, tipo, marca);
    // P2-30: a admissão da intenção, só dentro do prazo da ativação
    const r1 = await progredir(
      p,
      a.pr,
      (g) => ({ ...g, criando: { tipo, marca, ate: iso(ate), nome } }),
      undefined,
      a.fimMs,
    );
    if (r1 !== "ok" && agora(p) > a.fimMs) return msgLinha.ativacaoSemTempo();
    if (r1 !== "ok") {
      return desfazer(a, r1 === "erro" ? msgLinha.erroAoGravar() : msgLinha.ativacaoInterrompida());
    }
    // 2 e 3. o preparo (o corpo é montado no envio, sem espera) e a última guarda
    const g = await guarda(a, TETO_CRIACAO_MS, tetosDepoisDe(tipo), ate);
    if (g !== "ok") {
      // nao_enviado: a intenção sai sem busca. P2-27: a guarda lenta que volta depois do limite não
      // grava nem desfaz nada (a intenção fica, e a busca acha a ausência)
      if (agora(p) > registrarAte) return msgLinha.ativacaoSemTempo();
      const saiu = await progredir(p, a.pr, semCriando, undefined, registrarAte);
      if (g === "posse" && saiu === "ok") continue;
      if (saiu === "erro") return msgLinha.erroAoGravar();
      return recusada(a, g);
    }
    // 4. o envio, na hora
    const r = await enviar(marca, http(p, TETO_CRIACAO_MS));
    // o registro (do id ou da falha), até o limite absoluto: depois dele, nada é gravado nem
    // desfeito, e a intenção fica para a busca pela marca (a linha segue o abandono)
    if (agora(p) > registrarAte) return msgLinha.ativacaoSemTempo();
    if (!r.ok) {
      if (
        RECUSAS_DEFINITIVAS.has(r.erro) &&
        (await progredir(p, a.pr, semCriando, undefined, registrarAte)) === "erro"
      ) {
        return msgLinha.erroAoGravar();
      }
      return desfazer(a, r);
    }
    const w = await progredir(
      p,
      a.pr,
      (x) => registrar(semCriando(x), r),
      extras?.(r),
      registrarAte,
    );
    if (w === "ok") return { feito: r, marca };
    if (w === "erro") return msgLinha.erroAoGravar();
    // o prazo do registro acabou entre as CAS: a intenção fica para a busca pela marca
    if (agora(p) > registrarAte) return msgLinha.ativacaoSemTempo();
    return msgLinha.ativacaoInterrompida();
  }
  return msgLinha.ativacaoInterrompida();
}

export async function ativarLinhaLogica(
  ctx: ContextoUsuario,
  formulario: FormularioLinha,
  portas?: Portas,
): Promise<ResultadoLinha> {
  // W6: a conferência das funções na hora, sem a guarda
  const aberto = await abrirTelefone(portas, { naHora: true });
  if (!aberto.ok) return aberto;
  const p = aberto.portas;
  // AG2: o prazo absoluto, contado do começo
  const fimMs = prazoDaAtivacao(p);
  const membro = await exigirAdmin(p, ctx);
  if (typeof membro !== "string") return membro;
  const v = validarFormulario(formulario);
  if (!v.ok) return v;

  // 1. os requisitos
  let chave: string | null;
  try {
    if (!(await p.nina.chaveDaVozAtiva())) return msgLinha.semChaveVoz();
    if (!(await p.nina.vozPadrao())) return msgLinha.semVoz();
    const existente = await p.banco.lerLinha();
    if (existente) {
      if (ativacaoAbandonada(existente, agora(p))) {
        return existente.parametros.importando
          ? msgLinha.importacaoPendente()
          : msgLinha.ativacaoAbandonada();
      }
      return existente.situacao === "com_pendencias"
        ? msgLinha.comPendencias()
        : msgLinha.jaExiste();
    }
    chave = await p.nina.chaveDaVoz();
  } catch {
    return msgLinha.erroAoLer();
  }
  if (!chave) return msgLinha.semChaveVoz();
  const ref = refDasPortas(p);
  if (!urlsDaLinha(ref, UUID_DE_PROVA)) return msgLinha.semEndereco();
  // AG2 e P2-33: o caminho obrigatório inteiro (a reserva e os passos dela) cabendo até o fim; cada
  // etapa da pré-validação (um GET, a gravação do agente padrão) só começa com ele cabendo
  const semTempo = () =>
    agora(p) + TETO_GRAVACAO_MS + RESERVA_REGISTRO_MS + tetosDepoisDe(null) > fimMs;

  // 2. a chave e o número na conta, antes de criar qualquer coisa
  if (semTempo()) return msgLinha.semTempoParaAtivar();
  const acesso = await conferirAcessoAgentes(chave, http(p));
  if (acesso) return paraFalhaLinha(acesso);
  if (semTempo()) return msgLinha.semTempoParaAtivar();
  const lista = await listarNumeros(chave, http(p));
  if (!lista.ok) return lista;
  const iguais = lista.numeros.filter((n) => n.numero === v.linha.numero);
  if (iguais.length > 1) return msgLinha.numeroDuplicadoNaConta();
  if (iguais.length === 1) return msgLinha.numeroJaNaConta(iguais[0]!.rotulo);

  // 3. quem atende (a "Nina" padrão, sem agentes) e a linha "ativando". AI2: só o gêmeo de quem
  // atende é do caminho obrigatório, e quem o cria é a reconciliação do fim, com a escolha de lá
  if (semTempo()) return msgLinha.semTempoParaAtivar();
  try {
    await p.nina.garantirAgenteQueAtende(membro);
  } catch {
    return msgLinha.erroAoLer();
  }
  // AG2, AH2 e AI2: a reserva passa pela última guarda, sem intenção nem posse: as versões e o
  // orçamento do caminho obrigatório inteiro
  if (!(await funcoesEmDia(p))) return FUNCOES_VELHAS;
  if (semTempo()) return msgLinha.semTempoParaAtivar();
  const token = gerarSegredo();
  let criada: { id: string } | null;
  const g0 = novaGravada(v.linha.conexao, agora(p));
  try {
    criada = await p.banco.criarLinha(
      {
        provedor: v.linha.provedor,
        preset: v.linha.preset,
        numero: v.linha.numero,
        nomeEmpresa: v.linha.nomeEmpresa,
        parametros: g0,
        criadoPor: membro,
      },
      token,
    );
  } catch {
    return msgLinha.erroAoGravar();
  }
  if (!criada) return msgLinha.jaExiste();
  const a: Ativacao = {
    p,
    chave,
    ref,
    fimMs,
    pr: { linhaId: criada.id, g: g0, situacao: "ativando" },
  };
  return ativarNaEleven(a, v.linha, token);
}

/** O passo 4 da seção 9.1: o caminho obrigatório (AI2), o número e o fim. */
async function ativarNaEleven(
  a: Ativacao,
  v: LinhaValidada,
  token: string,
): Promise<ResultadoLinha> {
  const { p, chave, pr } = a;
  const linhaId = pr.linhaId;
  const urls = urlsDaLinha(a.ref, linhaId);
  if (!urls) return desfazer(a, msgLinha.semEndereco());

  // 4.1 o segredo
  const segredo = await criarNaAtivacao(
    a,
    "segredo",
    (marca, prazo) => criarSegredoLinha(chave, { linhaId, token, marca }, prazo),
    (g, r) =>
      comCriado({ ...g, eleven: { ...g.eleven, segredoId: r.segredoId } }, "segredo", r.segredoId),
  );
  if (!("feito" in segredo)) return segredo;
  const segredoId = segredo.feito.segredoId;

  // 4.2 o webhook pós-chamada, com o HMAC cifrado. Sem o HMAC, o id entra em `criados` (sai no
  // desfazer) sem virar o webhook da linha
  const webhook = await criarNaAtivacao(
    a,
    "webhook",
    (marca, prazo) => criarWebhookLinha(chave, { linhaId, url: urls["pos-chamada"], marca }, prazo),
    (g, r) =>
      r.hmac
        ? comCriado(
            { ...g, eleven: { ...g.eleven, webhookId: r.webhookId } },
            "webhook",
            r.webhookId,
          )
        : comCriado(g, "webhook", r.webhookId),
    (r) => (r.hmac ? { ligacaoHmac: r.hmac } : undefined),
  );
  if (!("feito" in webhook)) return webhook;
  if (!webhook.feito.hmac) return desfazer(a, msgLinha.provedorFora());
  const webhookId = webhook.feito.webhookId;

  // o reenvio (opcional, fora do caminho obrigatório): a posse renovada e a guarda; sem a guarda, ou
  // sem resposta clara, fica pendente (seção 23 de spec)
  // P2-30: a renovação e o registro do reenvio, só até o prazo do registro; depois dele, nada é
  // gravado nem desfeito (a linha segue o abandono)
  const registrarAte = a.fimMs + RESERVA_REGISTRO_MS;
  let ligado = false;
  const renovou = await progredir(p, pr, (g) => g, undefined, a.fimMs);
  if (renovou !== "ok" && agora(p) > a.fimMs) return msgLinha.ativacaoSemTempo();
  if (renovou !== "ok") return desfazer(a, msgLinha.ativacaoInterrompida());
  const gr = await guarda(a, TETO_PATCH_ATIVACAO_MS, tetosDepoisDe("webhook"));
  if (gr === "versoes") return recusada(a, gr);
  if (gr === "ok") {
    ligado = !(await ligarReenvioLinha(
      chave,
      { linhaId, webhookId, marca: webhook.marca },
      http(p, TETO_PATCH_ATIVACAO_MS),
    ));
  }
  if (agora(p) > registrarAte) return msgLinha.ativacaoSemTempo();
  const fr = await progredir(
    p,
    pr,
    (g) => ({ ...g, reenvio: ligado ? "ligado" : "pendente" }),
    undefined,
    registrarAte,
  );
  if (fr !== "ok" && agora(p) > registrarAte) return msgLinha.ativacaoSemTempo();
  if (fr !== "ok") return desfazer(a, msgLinha.ativacaoInterrompida());

  // 4.3 e 4.4 as duas ferramentas
  const equipe = await criarNaAtivacao(
    a,
    "ferramenta_equipe",
    (marca, prazo) =>
      criarFerramentaLinha(
        chave,
        montarFerramentaEquipeLinha({ urlEquipe: urls.equipe, segredoId, marca }),
        prazo,
      ),
    (g, r) =>
      comCriado(
        { ...g, eleven: { ...g.eleven, ferramentaEquipeId: r.ferramentaId } },
        "ferramenta_equipe",
        r.ferramentaId,
      ),
  );
  if (!("feito" in equipe)) return equipe;
  const naoLigar = await criarNaAtivacao(
    a,
    "ferramenta_nao_ligar",
    (marca, prazo) =>
      criarFerramentaLinha(
        chave,
        montarFerramentaNaoLigar({ urlNaoLigar: urls["nao-ligar"], segredoId, marca }),
        prazo,
      ),
    (g, r) =>
      comCriado(
        { ...g, eleven: { ...g.eleven, ferramentaNaoLigarId: r.ferramentaId } },
        "ferramenta_nao_ligar",
        r.ferramentaId,
      ),
  );
  if (!("feito" in naoLigar)) return naoLigar;

  // 4.6 o número (seção 9.1.1)
  const numero = await importar(a, v);
  if (numero) return numero;

  // 4.5, 4.7, 4.8 e 5: o gêmeo de quem atende, o apontamento, a confirmação e o fim
  return fimDaAtivacao(p, chave, linhaId, a.fimMs);
}

/**
 * A importação do número na ativação (seção 9.1.1, passos 1 a 4), na ordem de todo pedido (AI2): o
 * `importando` e a posse por CAS, o corpo, a última guarda e o POST na hora. A guarda que recusa tira
 * o `importando` (a mesma linha e a mesma intenção, pela trava do progresso), e a importação volta a
 * não começada, sem importacao_incerta. null = o número entrou em `criados` e a ativação segue.
 */
async function importar(a: Ativacao, v: LinhaValidada): Promise<ResultadoLinha | null> {
  const { p, chave, pr } = a;
  const linhaId = pr.linhaId;
  // 1. procurar de novo (outra cópia pode ter importado desde a conferência). P2-30: a importação só
  // começa (nem a lista sai) dentro do prazo de admitir; depois dele, a linha segue o abandono
  if (agora(p) > a.fimMs) return msgLinha.ativacaoSemTempo();
  const lista = await listarNumeros(chave, http(p));
  if (!lista.ok) return desfazer(a, lista);
  const iguais = lista.numeros.filter((n) => n.numero === v.numero);
  if (iguais.length > 1) return desfazer(a, msgLinha.numeroDuplicadoNaConta());
  if (iguais.length === 1) return desfazer(a, msgLinha.numeroJaNaConta(iguais[0]!.rotulo));
  // P2-27: o registro do que voltou do POST (o id, a incerteza, a recusa), só até o fim mais a reserva
  const registrarAte = a.fimMs + RESERVA_REGISTRO_MS;

  for (let volta = 0; volta < RECOMECOS; volta += 1) {
    // 2. a intenção e a posse, gravadas antes do POST (U4)
    // P2-30: a admissão da importação, só dentro do prazo da ativação
    const r1 = await progredir(
      p,
      pr,
      (g) => ({ ...g, importando: { numero: v.numero, em: iso(agora(p)) } }),
      undefined,
      a.fimMs,
    );
    if (r1 !== "ok" && agora(p) > a.fimMs) return msgLinha.ativacaoSemTempo();
    if (r1 !== "ok") {
      return desfazer(a, r1 === "erro" ? msgLinha.erroAoGravar() : msgLinha.ativacaoInterrompida());
    }
    const c = v.credenciais;
    const corpo =
      c.provedor === "twilio"
        ? montarImportacaoTwilio({ linhaId, numero: v.numero, sid: c.sid, token: c.token })
        : montarImportacaoSip({ linhaId, numero: v.numero, sip: c.sip });
    const g = await guarda(a, TETO_IMPORTACAO_MS, tetosDepoisDe("numero"));
    if (g !== "ok") {
      // o POST não saiu: o importando sai (só o desta intenção), e a importação volta a não começada.
      // P2-27: depois do limite, nada é gravado (a retomada resolve pelo rótulo)
      if (agora(p) > registrarAte) return msgLinha.ativacaoSemTempo();
      const saiu = await progredir(
        p,
        pr,
        (x) => ({ ...x, importando: null }),
        undefined,
        registrarAte,
      );
      if (g === "posse" && saiu === "ok") continue;
      if (saiu === "erro") return msgLinha.erroAoGravar();
      return recusada(a, g);
    }
    const imp = await importarNumero(chave, corpo, http(p, TETO_IMPORTACAO_MS));

    // 3. resposta clara com o id, registrada até o limite absoluto (AH2); depois dele, o importando
    // fica, e a retomada acha o número pelo rótulo
    if (imp.ok) {
      const id = imp.id;
      if (agora(p) > registrarAte) {
        // só a leitura: a retomada pode já ter adotado este id (sucesso idempotente, P2-1)
        const adotada = await numeroAdotado(p, linhaId, id);
        return adotada && adotada !== "erro" ? comEstado(p, adotada) : msgLinha.ativacaoSemTempo();
      }
      const r = await progredir(
        p,
        pr,
        (x) => comCriado({ ...x, importando: null }, "numero", id),
        { idExterno: id },
        registrarAte,
      );
      if (r === "ok") return null;
      // o prazo acabou entre as CAS: o importando fica, e a retomada acha o número pelo rótulo
      if (agora(p) > registrarAte) return msgLinha.ativacaoSemTempo();
      if (r === "erro") {
        // a gravação do id falhou: a linha fica com o importando, e a retomada acha o número pelo
        // rótulo (passo 5); nada é limpo
        console.error("telefone_ativar_numero_gravar_falhou");
        return msgLinha.erroAoGravar();
      }
      // P2-1: a retomada adotou este mesmo id: sucesso idempotente, e quem adotou segue a ativação
      const adotada = await numeroAdotado(p, linhaId, id);
      if (adotada === "erro") return msgLinha.erroAoGravar();
      if (adotada) return comEstado(p, adotada);
      // outro processo mexeu na linha: o número é desta ativação (o id veio na resposta) e sai junto
      return desfazer(a, msgLinha.ativacaoInterrompida(), [{ tipo: "numero", id }]);
    }

    // P2-27: a falha que volta depois do limite não grava nem desfaz nada: o importando fica, e a
    // retomada (ou a limpeza) resolve pelo rótulo
    if (agora(p) > registrarAte) return msgLinha.ativacaoSemTempo();

    // 4. importação incerta: com_pendencias, mantendo a linha e o importando
    if ("incerto" in imp && imp.incerto === true) {
      const r = await progredir(
        p,
        pr,
        (x) => ({ ...x, pendencias: ["importacao_incerta"] }),
        { situacao: "com_pendencias" },
        registrarAte,
      );
      if (r !== "ok") return msgLinha.erroAoGravar();
      return comEstado(p, await relidaPorId(p, linhaId));
    }

    // recusa clara: limpa o importando e só então desfaz
    const r = await progredir(p, pr, (x) => ({ ...x, importando: null }), undefined, registrarAte);
    if (r !== "ok") return imp;
    return desfazer(a, imp);
  }
  return msgLinha.ativacaoInterrompida();
}

/**
 * A linha já registra este número (a retomada o adotou, P2-1): a linha lida, ou null (não adotou),
 * ou "erro" (a leitura falhou: nada é desfeito, e a limpeza decide depois).
 */
async function numeroAdotado(
  p: PortasTelefone,
  linhaId: string,
  numeroId: string,
): Promise<LinhaLida | null | "erro"> {
  try {
    const l = await p.banco.lerLinhaPorId(linhaId);
    if (!l) return null;
    const tem =
      l.idExterno === numeroId ||
      l.parametros.criados.some((c) => c.tipo === "numero" && c.id === numeroId);
    return tem ? l : null;
  } catch {
    return "erro";
  }
}

/** A linha relida pelo id (P2-12): a leitura que falha é resultado incerto; null = a linha saiu. */
async function relidaPorId(p: PortasTelefone, id: string): Promise<LinhaLida | null | FalhaLinha> {
  try {
    return await p.banco.lerLinhaPorId(id);
  } catch {
    return msgLinha.resultadoIncerto();
  }
}

/** As funções da edge na hora (W6); a conferência que falha vale "velhas". */
async function funcoesEmDia(p: PortasTelefone): Promise<boolean> {
  try {
    return await p.edgePronta({ naHora: true });
  } catch {
    return false;
  }
}

/**
 * O fim da ativação (seção 9.1, passos 4.5, 4.7, 4.8 e 5): a reconciliação cria o gêmeo de quem
 * atende na hora dela (AI2 e AJ3: a escolha de agora, também depois de um Atender no meio), aponta o
 * número e, confirmado pelo GET, leva a linha a "ativa". Tudo dentro do prazo da ativação: o
 * `restaMs` dela desconta a reserva do registro e a gravação da transição, e cada pedido confere as
 * versões na última guarda (AG2). Sem tempo, a linha fica em "ativando" e segue o abandono (AH2). Sem
 * confirmar, ela vai a com_pendencias com "atende" (ou criacao_incerta, AI3), e o "Tentar de novo"
 * retoma daqui. AF2: com uma função velha, a ativação desfaz, como numa falha. AI2: com a linha
 * ativa, a sincronia cria os gêmeos dos outros agentes, um por vez, no que sobrar do prazo.
 */
/**
 * P2-37: a resposta da ativação que passou do prazo com a linha em "ativando" (ela segue o abandono).
 * "Em 2 minutos" só com a espera confirmada pela linha de agora (a lida no momento, ou uma releitura;
 * ler não muda nada): ainda em "ativando" e fora do abandono. Sem essa confirmação (a linha já
 * abandonada, que o clique seguinte limpa; a que saiu de "ativando"; a leitura que falha), a
 * orientação de atualizar a página para ver como ficou.
 */
async function semTempoNoFim(
  p: PortasTelefone,
  linhaId: string,
  lida?: LinhaLida,
): Promise<FalhaLinha> {
  const l = lida ?? (await relidaPorId(p, linhaId));
  if (!ehFalha(l) && l && l.situacao === "ativando" && !ativacaoAbandonada(l, agora(p))) {
    return msgLinha.ativacaoSemTempo();
  }
  return msgLinha.resultadoIncerto();
}

async function fimDaAtivacao(
  p: PortasTelefone,
  chave: string,
  linhaId: string,
  fimMs: number,
): Promise<ResultadoLinha> {
  const rec = await reconciliarAtende(p, {
    chave,
    ativacao: true,
    antesDeAtivar: () => funcoesEmDia(p),
    versoes: () => funcoesEmDia(p),
    fimMs: fimMs - RESERVA_REGISTRO_MS - TETO_GRAVACAO_MS,
    registrarAteMs: fimMs + RESERVA_REGISTRO_MS,
  });
  if (rec.ok) {
    await gemeosDosOutros(p, rec.agenteId, fimMs);
    return comEstado(p, await relidaPorId(p, linhaId));
  }
  // AH2 e P2-27: depois do limite absoluto, a ativação não grava mais nada (nem a falha, nem o desfazer
  // das funções velhas): a linha fica como está e segue o abandono
  if (agora(p) > fimMs + RESERVA_REGISTRO_MS) return semTempoNoFim(p, linhaId);
  if (rec.motivo === "funcoes_velhas") return desfazerPorFuncoesVelhas(p, chave, linhaId, fimMs);
  // AH2: depois do prazo, a linha fica em "ativando" e segue o abandono
  if (rec.motivo === "sem_tempo") {
    const l = await relidaPorId(p, linhaId);
    if (ehFalha(l) || !l || l.situacao !== "ativando") return comEstado(p, l);
    return semTempoNoFim(p, linhaId, l);
  }
  const pendencia: PendenciaLinha = rec.motivo === "criacao_incerta" ? "criacao_incerta" : "atende";
  for (let t = 0; t < 3; t += 1) {
    // P2-27: cada releitura e cada CAS da falha, só até o limite absoluto
    if (agora(p) > fimMs + RESERVA_REGISTRO_MS) return semTempoNoFim(p, linhaId);
    let l: LinhaLida | null;
    try {
      l = await p.banco.lerLinhaPorId(linhaId);
    } catch {
      // P2-12: depois da reconciliação, a leitura que falha não diz como a linha ficou
      return msgLinha.resultadoIncerto();
    }
    if (!l || l.situacao !== "ativando") return comEstado(p, l);
    // P2-30: também entre a leitura e a CAS
    if (agora(p) > fimMs + RESERVA_REGISTRO_MS) return semTempoNoFim(p, linhaId, l);
    const g: LinhaGravada = {
      ...l.parametros,
      pendencias: [pendencia],
      atualizadaEm: new Date(
        Math.max(agora(p), Date.parse(l.parametros.atualizadaEm) + 1),
      ).toISOString(),
    };
    try {
      if (
        await p.banco.gravarLinha(linhaId, g, l.parametros.atualizadaEm, {
          situacao: "com_pendencias",
        })
      ) {
        return comEstado(p, { ...l, situacao: "com_pendencias", parametros: g });
      }
    } catch {
      return msgLinha.erroAoGravar();
    }
  }
  return msgLinha.erroAoGravar();
}

/**
 * AI2 (seção 9.1, passo 5): com a linha ativa, a sincronia normal cria os gêmeos dos outros agentes,
 * um por vez, com o prazo da ativação (menos a reserva do registro) e a intenção única. O que não
 * couber fica "atrás", e o "Atualizar todos" o cria depois. Nunca lança.
 */
async function gemeosDosOutros(
  p: PortasTelefone,
  quemAtende: string,
  fimMs: number,
): Promise<void> {
  try {
    const outros = (await p.nina.listarAgentes())
      .filter((x) => x.id !== quemAtende)
      .map((x) => x.id);
    if (outros.length === 0) return;
    const { sincronizarGemeos } = await import("../telefone/gemeos.server");
    await sincronizarGemeos({
      portas: p,
      agenteIds: outros,
      limiteMs: fimMs - RESERVA_REGISTRO_MS,
    });
  } catch {
    console.error("telefone_ativar_gemeos_dos_outros");
  }
}

/**
 * AF2 e AG2: a ativação parada por uma função velha depois da reserva desfaz na hora (seção 9.1,
 * passo 6), a partir da linha de agora: apaga o que ela registra (e o recurso de uma intenção achado
 * pela marca), com cada DELETE só pela vez e pelo orçamento (AI6), e a linha. O que não sair fica em
 * com_pendencias com funcoes_velhas, também fora de "ativa". Com `importando`, nada é desmontado
 * (seção 9.1.1). A linha que já não está em "ativando" é de outro processo: só o estado.
 */
async function desfazerPorFuncoesVelhas(
  p: PortasTelefone,
  chave: string,
  linhaId: string,
  fimMs: number,
): Promise<ResultadoLinha> {
  let l: LinhaLida | null;
  try {
    l = await p.banco.lerLinhaPorId(linhaId);
  } catch {
    return msgLinha.resultadoIncerto();
  }
  if (!l || l.situacao !== "ativando") return comEstado(p, l);
  if (l.parametros.importando) return FUNCOES_VELHAS;
  const a: Ativacao = {
    p,
    chave,
    ref: refDasPortas(p),
    fimMs,
    pr: { linhaId, g: l.parametros, situacao: "ativando" },
  };
  await desfazer(a, msgLinha.ativacaoInterrompida(), [], "funcoes_velhas");
  return FUNCOES_VELHAS;
}

// ---------------------------------------------------------------------------
// A limpeza (seção 9.2): desativar, "Tentar de novo", "Desistir", "Já apaguei"
// ---------------------------------------------------------------------------

/**
 * A desmontagem com a vez de outro (seção 9.2, passo 2): nada sai, e a linha vai a com_pendencias
 * com a pendência vez_ocupada, mantendo `criados` e a vez de quem a tem. O "Tentar de novo" retoma
 * depois que ela vence.
 */
async function esperarAVez(p: PortasTelefone, linha: LinhaLida): Promise<ResultadoLinha> {
  const pr: Progresso = { linhaId: linha.id, g: linha.parametros, situacao: linha.situacao };
  const r = await progredir(
    p,
    pr,
    (g) => ({
      ...g,
      pendencias: [...g.pendencias.filter((x) => x !== "vez_ocupada"), "vez_ocupada"],
    }),
    { situacao: "com_pendencias" },
  );
  if (r === "erro") return msgLinha.erroAoGravar();
  return comEstado(p, await relida(p, linha));
}

/** Apaga o que `criados` lista e grava o fim. Recusa com `importando` (U4). */
/**
 * P2-2 (adendo): o fim de uma desmontagem leva o tronco da Meta a quem atende no banco. Um Atender
 * feito enquanto a desmontagem tinha a vez devolveu "em andamento" e ficou só no banco. Sem a linha,
 * a reconciliação faz só o tronco, sem a vez. true = rodou (a linha pode ter mudado). Nunca lança;
 * o que não confirmar fica no log, e com a linha, em atendePendente.
 */
async function metaNoFim(
  p: PortasTelefone,
  chave: string | null,
  fimMs?: number,
): Promise<boolean> {
  if (!chave) return false;
  // P2-27 e P2-30: no desfazer da ativação, com o fim absoluto dela (nunca um tempo relativo medido
  // antes da leitura do canal): o pedido só começa cabendo até o fim (menos a reserva), e o registro
  // só até o fim mais a reserva
  const prazo =
    fimMs === undefined
      ? {}
      : {
          fimMs: fimMs - RESERVA_REGISTRO_MS - TETO_GRAVACAO_MS,
          registrarAteMs: fimMs + RESERVA_REGISTRO_MS,
        };
  const cabe = () => prazo.fimMs === undefined || agora(p) < prazo.fimMs;
  if (!cabe()) return false;
  try {
    if (!(await p.nina.canalMeta())) return false;
    if (!cabe()) return false;
    const r = await reconciliarAtende(p, { chave, ...prazo });
    if (!r.ok && r.motivo !== "em_andamento" && r.motivo !== "mudanca_em_curso") {
      console.error("telefone_desmontagem_meta", r.motivo);
    }
  } catch {
    console.error("telefone_desmontagem_meta", "excecao");
  }
  return true;
}

async function limpar(
  p: PortasTelefone,
  linha: LinhaLida,
  chave: string | null,
  confirmar = false,
): Promise<ResultadoLinha> {
  if (linha.parametros.importando) return msgLinha.importacaoPendente();
  // toda desmontagem toma a vez antes de apagar (W3): uma reconciliação no meio para antes do
  // próximo pedido, e nenhuma nova começa
  // P2-3: o token da desmontagem é único (o prefixo e um id sorteado), conferido antes de cada DELETE
  const dono = novoDonoDesmontagem();
  const comVez = await tomarVez(
    p,
    linha,
    dono,
    (g) => ({
      ...g,
      pendencias: g.pendencias.filter((x) => x !== "vez_ocupada" && x !== "ligacao_presa"),
    }),
    {
      // P2-15: cada releitura confere que a linha ainda é de desmontar (a ativação que renovou o
      // progresso, ou a linha que voltou a ativa, não é tomada), e a ativação abandonada vira
      // desativando na mesma gravação da vez: a renovação dela perde a trava pela situação
      pode: (l) => !l.parametros.importando && podeDesmontar(l, agora(p)),
      situacao: (l) => (l.situacao === "ativando" ? "desativando" : undefined),
    },
  );
  if (comVez === "erro") return msgLinha.erroAoGravar();
  if (comVez === "sem_linha") return comEstado(p, null);
  // sem `ateMs`, a tomada nunca devolve sem_tempo
  if (comVez === "sem_tempo") return msgLinha.erroAoGravar();
  if (comVez === "linha_mudou") {
    const l = await relida(p, linha);
    if (ehFalha(l)) return msgLinha.erroAoLer();
    if (l?.parametros.importando) return msgLinha.importacaoPendente();
    return comEstado(p, l);
  }
  if (comVez === "ocupada") {
    const l = await relida(p, linha);
    if (ehFalha(l)) return msgLinha.erroAoLer();
    if (!l) return comEstado(p, null);
    if (l.parametros.importando) return msgLinha.importacaoPendente();
    return esperarAVez(p, l);
  }
  // AI3 (seção 9.2, passo 3): a intenção sem desfecho passa pela busca antes dos DELETE
  const resolvida = await resolverNaDesmontagem(p, chave, comVez, dono);
  if (resolvida === "erro") return msgLinha.erroAoGravar();
  const fim = await apagarCriados(p, chave, resolvida.parametros.criados, confirmar, {
    linhaId: resolvida.id,
    dono,
  });
  const r = await finalizarLimpeza(p, chave, resolvida, fim, confirmar, dono);
  if (r === "erro") return msgLinha.erroAoGravar();
  // a vez venceu no meio: o resto fica para a próxima desmontagem, e o estado é o do banco
  if (r === "perdeu_a_vez") return comEstado(p, await relida(p, comVez));
  // P2-2 (adendo): uma escolha feita enquanto a desmontagem tinha a vez ficou só no banco
  const comMeta = await metaNoFim(p, chave);
  const numeroSaiu = !fim.restantes.some((c) => c.tipo === "numero");
  const tinhaNumero = linha.parametros.criados.some((c) => c.tipo === "numero");
  // AI3 (seção 9.2, passo 4): a linha que saiu leva as sobras para o aviso final
  const sobras = r === null ? avisosDasSobras(resolvida) : [];
  return comEstado(p, r && comMeta ? await relida(p, r) : r, {
    avisoTwilio: linha.provedor === "twilio" && tinhaNumero && numeroSaiu,
    ...(sobras.length > 0 ? { sobras } : {}),
  });
}

/**
 * P2-15: a linha que a desmontagem pode tomar: a que já desmonta, a com pendências e a ativação
 * abandonada (sem progresso há ATIVACAO_ABANDONADA_MS). Nunca a ativa nem a ativação viva.
 */
function podeDesmontar(l: LinhaLida, agoraMs: number): boolean {
  return (
    l.situacao === "desativando" ||
    l.situacao === "com_pendencias" ||
    ativacaoAbandonada(l, agoraMs)
  );
}

/** Quantas vezes o Desativar relê e decide de novo quando a linha muda sob a trava (P2-15). */
const TENTATIVAS_DESATIVAR = 3;

/**
 * v2.3 (5ª revisão do Sol no plano): o Desativar e o "Tentar de novo" presos à linha que o cartão
 * mostra. Com o cartão parado na linha A, outra pessoa pode terminar a limpeza dela e ativar a B; o
 * clique antigo não age sobre a B. Sem o id (um cliente de antes), como antes.
 */
function outraLinha(linha: LinhaLida, esperada: string | undefined): boolean {
  return esperada !== undefined && linha.id !== esperada;
}

export async function desativarLinhaLogica(
  ctx: ContextoUsuario,
  portas?: Portas,
  esperada?: string,
): Promise<ResultadoLinha> {
  const p = await portasOuProducao(portas);
  if (!p) return TELEFONE_INDISPONIVEL;
  const membro = await exigirAdmin(p, ctx);
  if (typeof membro !== "string") return membro;
  const chave = await lerChave(p);
  if (ehFalha(chave)) return chave;
  // P2-15: a decisão (inclusive a do abandono) vale para o carimbo lido; a RPC o confere sob a trava
  // da linha e devolve linha_mudou se ele mudou (a ativação renovou o progresso, por exemplo): relê
  // e decide de novo
  for (let t = 0; t < TENTATIVAS_DESATIVAR; t += 1) {
    const linha = await lerLinha(p);
    if (ehFalha(linha)) return linha;
    if (!linha) return msgLinha.semLinha();
    // a cada volta: a linha relida tem de ser a que o cartão mostrava
    if (outraLinha(linha, esperada)) return msgLinha.outraLinha();
    if (linha.parametros.importando) return msgLinha.importacaoPendente();
    if (linha.situacao === "ativando" && !ativacaoAbandonada(linha, agora(p))) {
      return comEstado(p, linha);
    }
    const r = await desativarELimpar(p, linha, chave);
    if (r !== "linha_mudou") return r;
  }
  return comEstado(p, await lerLinha(p));
}

/**
 * A telefone_linha_desativar e, com desativando, a limpeza. AA2: com ligacao_presa (uma ligação da
 * linha em andamento há 32 min ou mais), fecha as presas só desta linha, com ela ainda existindo, e
 * tenta de novo; se a presa continuar, a linha vai a com_pendencias com a pendência ligacao_presa, e
 * nada é apagado (o "Tentar de novo" volta aqui).
 */
async function desativarELimpar(
  p: PortasTelefone,
  linha: LinhaLida,
  chave: string | null,
): Promise<ResultadoLinha | "linha_mudou"> {
  // P2-15: com o carimbo lido ao decidir (a RPC recusa com linha_mudou se ele mudou)
  const desativar = async () => {
    try {
      return await p.banco.desativarLinha(linha.id, linha.parametros.atualizadaEm);
    } catch {
      return "erro" as const;
    }
  };
  let r = await desativar();
  if (r === "linha_mudou") return r;
  if (r === "ligacao_presa") {
    const buscar = http(p)?.fetch;
    await fecharPresasDaLinha(p, linha.id, chave, {
      agoraMs: agora(p),
      ...(buscar ? { fetch: buscar as typeof fetch } : {}),
    });
    r = await desativar();
    if (r === "linha_mudou") return r;
    if (r === "ligacao_presa") return presaPendente(p, linha);
  }
  if (r === "erro") return msgLinha.erroAoGravar();
  if (r === "sem_linha") return msgLinha.semLinha();
  if (r === "importacao_pendente") return msgLinha.importacaoPendente();
  if (r === "em_andamento") return msgLinha.emAndamento();
  const desativando = await relida(p, linha);
  if (ehFalha(desativando)) return desativando;
  if (!desativando) return comEstado(p, null);
  return limpar(p, desativando, chave);
}

/**
 * AA2: a presa que não fechou. A linha vai a com_pendencias com a pendência ligacao_presa (sem
 * entrada nem saída nova: as duas exigem a linha ativa), nada é apagado, e a ação devolve o texto
 * da presa (a tela relê o cartão, que mostra a pendência e o Tentar de novo).
 */
async function presaPendente(p: PortasTelefone, linha: LinhaLida): Promise<ResultadoLinha> {
  console.error("telefone_desativar", "ligacao_presa");
  const pr: Progresso = { linhaId: linha.id, g: linha.parametros, situacao: linha.situacao };
  const r = await progredir(
    p,
    pr,
    (g) => ({
      ...g,
      pendencias: [...g.pendencias.filter((x) => x !== "ligacao_presa"), "ligacao_presa"],
    }),
    { situacao: "com_pendencias" },
  );
  if (r === "erro") return msgLinha.erroAoGravar();
  return msgLinha.ligacaoPresa();
}

export async function tentarDeNovoLinhaLogica(
  ctx: ContextoUsuario,
  portas?: Portas,
  esperada?: string,
  paraAtiva?: boolean,
): Promise<ResultadoLinha> {
  // P2-12: as funções na hora (W6) só para retomar a ativação; retomar a desmontagem não confere
  // a edge (é a saída de emergência da seção 15.2)
  const p = await portasOuProducao(portas);
  if (!p) return TELEFONE_INDISPONIVEL;
  const edgeNaHora = async (): Promise<boolean> => {
    try {
      return await p.edgePronta({ naHora: true });
    } catch {
      return false;
    }
  };
  // AG2 e AH2: o "Tentar de novo" que retoma a ativação tem o prazo contado do próprio começo
  const fimMs = prazoDaAtivacao(p);
  const membro = await exigirAdmin(p, ctx);
  if (typeof membro !== "string") return membro;
  const linha = await lerLinha(p);
  if (ehFalha(linha)) return linha;
  if (!linha) return comEstado(p, null);
  // v2.3: só a linha que o cartão mostrava
  if (outraLinha(linha, esperada)) return msgLinha.outraLinha();
  // 4ª e 5ª revisões do Sol no código: o cartão que mostrava a linha ativa só a reconcilia se ela
  // seguir ativa (a desativação de outra pessoa no meio não vira limpeza); a retomada da limpeza fica
  // com a trava de sempre
  if (paraAtiva && linha.situacao !== "ativa") return msgLinha.outraLinha();
  const chave = await lerChave(p);
  if (ehFalha(chave)) return chave;
  const g = linha.parametros;

  // a ativação ainda em curso, inclusive com o POST da importação no ar (P2-1): ninguém adota
  // nem limpa enquanto a dona está viva
  if (linha.situacao === "ativando" && !ativacaoAbandonada(linha, agora(p)))
    return comEstado(p, linha);
  // com importando: reconcilia pelo GET, nunca limpa nem importa de novo (U4)
  if (g.importando) {
    if (!(await edgeNaHora())) return FUNCOES_VELHAS;
    if (!chave) return msgLinha.semChaveVoz();
    return retomarImportacao(p, chave, linha, fimMs);
  }
  // a linha ativa: a reconciliação de quem atende
  if (linha.situacao === "ativa") {
    if (!(await edgeNaHora())) return FUNCOES_VELHAS;
    if (!chave) return msgLinha.semChaveVoz();
    // P3-47: o clique também procura pela marca a intenção que ficou (o gêmeo opcional incerto)
    const r = await reconciliarAtende(p, { chave, resolverIntencao: true, linhaId: linha.id });
    // v2.3: a linha que trocou entre a leitura e a vez (nada foi feito)
    if (!r.ok && r.motivo === "linha_mudou" && r.canal === null) return msgLinha.outraLinha();
    return comEstado(p, await relida(p, linha));
  }
  // a ativação que não confirmou quem atende: retoma o fim
  if (
    linha.situacao === "com_pendencias" &&
    g.pendencias.length === 1 &&
    g.pendencias[0] === "atende" &&
    linha.idExterno
  ) {
    if (!(await edgeNaHora())) return FUNCOES_VELHAS;
    if (!chave) return msgLinha.semChaveVoz();
    // P2-32: a volta a "ativando" é trabalho novo: só com o resto do caminho obrigatório (o fim da
    // ativação) cabendo no prazo deste clique, conferido antes e em cada CAS (também depois da
    // releitura de um conflito). Fora dele, nada é gravado: a linha fica em com_pendencias, com o
    // `atende` e o carimbo, e o clique seguinte retoma na hora
    const admitirAte = fimMs - TETO_GRAVACAO_MS - RESERVA_REGISTRO_MS - tetosDepoisDe("numero");
    if (agora(p) > admitirAte) return msgLinha.retomadaSemTempo();
    const pr: Progresso = { linhaId: linha.id, g, situacao: "com_pendencias" };
    const r = await progredir(
      p,
      pr,
      (x) => ({ ...x, pendencias: [] }),
      { situacao: "ativando" },
      admitirAte,
    );
    // P2-36: "nada mudou" só com a recusa comprovada (nenhuma CAS feita); a porta que lança pode ter
    // gravado, e a pessoa confere o estado
    if (r === "sem_tempo") return msgLinha.retomadaSemTempo();
    if (r === "erro") return msgLinha.resultadoIncerto();
    if (r !== "ok") return msgLinha.erroAoGravar();
    return fimDaAtivacao(p, chave, linha.id, fimMs);
  }
  // AA2: a desativação parada por uma ligação presa: fecha as presas e desativa de novo. Nunca limpa
  // direto: apagar a linha deixaria a presa sem a linha e sem o fechamento
  if (linha.situacao === "com_pendencias" && g.pendencias.includes("ligacao_presa")) {
    const r = await desativarELimpar(p, linha, chave);
    // P2-15: a linha mudou depois desta leitura: o estado de agora, e o Tentar de novo decide de novo
    return r === "linha_mudou" ? comEstado(p, await relida(p, linha)) : r;
  }
  // o resto (com_pendencias, ativação abandonada, desativando parada): limpa
  return limpar(p, linha, chave);
}

/** A retomada com importando (seção 9.1.1, passo 6). */
async function retomarImportacao(
  p: PortasTelefone,
  chave: string,
  linha: LinhaLida,
  fimMs: number,
): Promise<ResultadoLinha> {
  const imp = linha.parametros.importando!;
  // P2-33 e P2-35: a promoção a "ativando" é admissão de trabalho novo (o fim da ativação): a lista,
  // a transição e cada CAS dela (também a repetida depois da releitura de um conflito) só com o
  // resto do caminho obrigatório cabendo; senão, o importando fica, e nada é pedido nem gravado
  const admitirAte = fimMs - TETO_GRAVACAO_MS - RESERVA_REGISTRO_MS - tetosDepoisDe("numero");
  const cabe = () => agora(p) <= admitirAte;
  if (!cabe()) return msgLinha.retomadaSemTempo();
  const lista = await listarNumeros(chave, http(p));
  if (!lista.ok) return lista;
  const iguais = lista.numeros.filter((n) => n.numero === imp.numero);
  if (iguais.length > 1) return msgLinha.numeroDuplicadoNaConta();
  if (iguais.length === 0) return msgLinha.numeroAindaNaoAparece();
  const n = iguais[0]!;
  if (n.rotulo !== rotuloDoNumero(linha.id)) return msgLinha.numeroJaNaConta(n.rotulo);
  // P2-21: o id que vai ser gravado tem de ser o que o banco aceita; senão, a importação segue
  // incerta, sem gravar nem limpar
  if (!ID_NUMERO_LINHA.test(n.id)) return msgLinha.erroAoLer();
  // P2-30: a transição só começa com o resto do caminho obrigatório cabendo no prazo; senão, o
  // importando fica (a precedência dele) e nada é gravado
  if (!cabe()) return msgLinha.retomadaSemTempo();
  // o número é desta linha: entra em `criados`, o importando sai, e a ativação segue do 4.7
  const pr: Progresso = { linhaId: linha.id, g: linha.parametros, situacao: linha.situacao };
  const r = await progredir(
    p,
    pr,
    (g) => ({
      ...comCriado({ ...g, importando: null }, "numero", n.id),
      pendencias: g.pendencias.filter((x) => x !== "importacao_incerta"),
    }),
    { situacao: "ativando", idExterno: n.id },
    admitirAte,
  );
  // P2-35 e P2-36: o vencimento sem escrita (a releitura mostrou a mesma ativação, e nenhuma CAS
  // foi feita) deixa o importando para o clique seguinte; a porta que lança pode ter gravado
  if (r === "sem_tempo") return msgLinha.retomadaSemTempo();
  if (r === "erro") return msgLinha.resultadoIncerto();
  if (r !== "ok") {
    // a resposta da própria ativação gravou o mesmo id no meio (no prazo de registro dela, AH2):
    // sucesso idempotente (P2-1)
    const adotada = await numeroAdotado(p, linha.id, n.id);
    if (adotada === "erro") return msgLinha.erroAoGravar();
    if (adotada) return comEstado(p, adotada);
    // P2-38: a trava perdida (outro progresso na releitura, ou as tentativas esgotadas por conflitos
    // só de revisão, como o Atender) não desfez nada: o importando e o número ficam, e o clique
    // seguinte retoma. Um conflito passageiro, sem dizer que algo saiu
    return msgLinha.erroAoGravar();
  }
  return fimDaAtivacao(p, chave, linha.id, fimMs);
}

export async function desistirAtivacaoLinhaLogica(
  ctx: ContextoUsuario,
  portas?: Portas,
): Promise<ResultadoLinha> {
  const p = await portasOuProducao(portas);
  if (!p) return TELEFONE_INDISPONIVEL;
  const membro = await exigirAdmin(p, ctx);
  if (typeof membro !== "string") return membro;
  const linha = await lerLinha(p);
  if (ehFalha(linha)) return linha;
  if (!linha) return comEstado(p, null);
  if (!linha.parametros.importando) return desistirDaCriacao(p, linha);
  // o prazo conferido no servidor (S3)
  if (!podeDesistir(linha.parametros, agora(p))) return msgLinha.cedoParaDesistir();
  const chave = await lerChave(p);
  if (ehFalha(chave)) return chave;
  const pr: Progresso = { linhaId: linha.id, g: linha.parametros, situacao: linha.situacao };
  // P2-1: a desistência leva a linha a "desativando" na mesma gravação que solta o importando: a
  // resposta tardia do POST e uma retomada perdem a trava e não adotam nada depois disto
  const r = await progredir(
    p,
    pr,
    (g) => ({
      ...g,
      importando: null,
      pendencias: g.pendencias.filter((x) => x !== "importacao_incerta"),
    }),
    { situacao: "desativando" },
  );
  if (r !== "ok") return msgLinha.erroAoGravar();
  return limpar(p, { ...linha, situacao: "desativando", parametros: pr.g }, chave);
}

/**
 * AI3 e AK3 (seção 9.1, passo 4): o Desistir de uma criação incerta. A intenção sai, e o recurso
 * entra em `sobras` com o nome e a marca dela, na mesma escrita por CAS, só com a mesma intenção
 * (AJ3). Só depois do `ate` dela (um pedido que saiu, saiu até ele) e fora de uma ativação viva; a
 * resposta tardia do pedido não acha mais a intenção e não registra nada. A linha fica como está
 * (com_pendencias segue para o "Tentar de novo"; a ativa volta a criar).
 */
async function desistirDaCriacao(p: PortasTelefone, linha: LinhaLida): Promise<ResultadoLinha> {
  const c = linha.parametros.criando;
  if (!c || !podeDesistirDaCriacao(linha, agora(p))) return comEstado(p, linha);
  const r = await retirarIntencao(p, linha.id, c.marca, (g) => ({
    ...g,
    sobras: [
      ...(g.sobras ?? []),
      { tipo: c.tipo, nome: c.nome, ...(c.marca ? { marca: c.marca } : {}) },
    ],
    pendencias: g.pendencias.filter((x) => x !== "criacao_incerta"),
  }));
  if (r === "erro") return msgLinha.erroAoGravar();
  return comEstado(p, typeof r === "string" ? await relida(p, linha) : r);
}

export async function jaApagueiLinhaLogica(
  ctx: ContextoUsuario,
  portas?: Portas,
): Promise<ResultadoLinha> {
  const p = await portasOuProducao(portas);
  if (!p) return TELEFONE_INDISPONIVEL;
  const membro = await exigirAdmin(p, ctx);
  if (typeof membro !== "string") return membro;
  const linha = await lerLinha(p);
  if (ehFalha(linha)) return linha;
  if (!linha) return comEstado(p, null);
  if (linha.parametros.importando) return msgLinha.importacaoPendente();
  if (!linha.parametros.pendencias.includes("eleven_manual")) return comEstado(p, linha);
  const chave = await lerChave(p);
  if (ehFalha(chave)) return chave;
  // D30: com a chave, tenta os DELETE antes; 2xx, 404 e 401 confirmam
  return limpar(p, linha, chave, true);
}

// ---------------------------------------------------------------------------
// Os Ajustes (seção 11.1)
// ---------------------------------------------------------------------------

export async function salvarAjustesLinhaLogica(
  ctx: ContextoUsuario,
  pedido: PedidoAjustesLinha,
  portas?: Portas,
  origem: string | null = null,
): Promise<ResultadoLinha> {
  const aberto = await abrirTelefone(portas);
  if (!aberto.ok) return aberto;
  const p = aberto.portas;
  const membro = await exigirAdmin(p, ctx);
  if (typeof membro !== "string") return membro;
  const v = validarAjustes(pedido.campos);
  if (!v.ok) return v;
  const linha = await lerLinha(p);
  if (ehFalha(linha)) return linha;
  if (!linha) return msgLinha.semLinha();
  // P3-4: a linha que a tela abriu; só os campos mudados, por cima do banco
  if (linha.id !== pedido.linhaId) return msgLinha.linhaMudou();
  const { navegador, ...ajustes } = v.ajustes;
  const mudouDestino = navegador !== undefined || ajustes.transferencia !== undefined;
  try {
    if (!mudouDestino) {
      if (!(await p.banco.gravarAjustes(linha.id, ajustes))) return msgLinha.linhaMudou();
    } else {
      if (linha.situacao !== "ativa" || !suportaTransferencia(linha)) return msgLinha.linhaMudou();
      const original = linha.parametros;
      const novo = { ...original, atualizadaEm: carimbo(original.atualizadaEm, agora(p)) };
      let ramalWeb: RamalProtegido | null = null;
      delete novo.presencaRamal;
      if (ajustes.transferencia === null) {
        // Desligar funciona mesmo sem acesso ao provedor.
        delete novo.transferencia;
      } else {
        if (navegador) {
          if (linha.provedor !== "sip" || linha.preset !== "zadarma") return msgLinha.linhaMudou();
          ajustes.transferencia = null;
        } else {
          const numero = destinoDaEquipe(ajustes.transferencia ?? "", linha.numero);
          if (!numero) return msgLinha.camposInvalidos(ERRO_DESTINO_EQUIPE, "transferencia");
          ajustes.transferencia = numero;
        }
        // A linha comum continua funcionando numa instalação parcialmente atualizada.
        if (
          !(await p.edgePronta({
            naHora: true,
            transferencia: true,
            ...(navegador ? { navegador: true } : {}),
          }))
        )
          return FUNCOES_VELHAS;
        const urls = urlsDaLinha(refDasPortas(p), linha.id);
        const { ferramentaEquipeId: id, segredoId } = original.eleven;
        if (
          !urls ||
          !id ||
          !segredoId ||
          !original.criados.some((c) => c.tipo === "ferramenta_equipe" && c.id === id)
        )
          return msgLinha.provedorFora();
        const chave = await lerChave(p);
        if (!chave) return msgLinha.semChaveVoz();
        if (typeof chave !== "string") return chave;
        if (navegador) {
          const { prepararRamal } = await import("../telefone/ramal.server");
          const r = await prepararRamal(p, linha, navegador, origem, chave);
          if ("ok" in r) return r;
          ramalWeb = r;
        }
        const falha = await prepararEquipeTransferencia(
          chave,
          { id, urlEquipe: urls.equipe, segredoId },
          http(p),
        );
        if (falha) return falha;
        novo.transferencia = navegador
          ? "navegador"
          : linha.provedor === "twilio"
            ? "twilio"
            : "zadarma";
      }
      if (
        !(await p.banco.gravarLinha(linha.id, novo, original.atualizadaEm, { ajustes, ramalWeb }))
      )
        return msgLinha.linhaMudou();
    }
  } catch {
    return msgLinha.erroAoGravar();
  }
  const depois = await relida(p, linha);
  // a saudação reserva dos gêmeos usa o nome da empresa (seção 9.9): sincroniza (com a releitura
  // incerta, também: o Salvar gravou)
  const nomeMudou = ehFalha(depois)
    ? v.ajustes.nomeEmpresa !== undefined && v.ajustes.nomeEmpresa !== linha.nomeEmpresa
    : !!depois && depois.situacao === "ativa" && depois.nomeEmpresa !== linha.nomeEmpresa;
  if (nomeMudou || mudouDestino) {
    const { sincronizarGemeos } = await import("../telefone/gemeos.server");
    const fim = await sincronizarGemeos({ portas: p });
    if (mudouDestino) {
      const relida = await lerLinha(p);
      if (ehFalha(relida) || relida?.id !== linha.id) return msgLinha.resultadoIncerto();
      const resultado = await comEstado(p, relida);
      if (
        resultado.ok &&
        (resultado.estado.linha?.transferencia || resultado.estado.linha?.navegador) &&
        (!fim || fim.falhas || fim.adiados || fim.interrompida)
      )
        resultado.estado.linha.transferenciaPendente = true;
      return resultado;
    }
  }
  return comEstado(p, depois);
}

// ---------------------------------------------------------------------------
// O "Conferir linha" (seção 9.7)
// ---------------------------------------------------------------------------

export async function conferirLinhaLogica(
  ctx: ContextoUsuario,
  portas?: Portas,
): Promise<ResultadoDiagnostico> {
  const p = await portasOuProducao(portas);
  if (!p) return TELEFONE_INDISPONIVEL;
  const membro = await exigirAdmin(p, ctx);
  if (typeof membro !== "string") return membro;
  let linha = await lerLinha(p);
  if (ehFalha(linha)) return linha;
  if (!linha) return msgLinha.semLinha();
  const chave = await lerChave(p);
  if (ehFalha(chave)) return chave;
  const itens: ItemDiagnostico[] = [];
  const item = (id: ItemDiagnostico["id"], estado: ItemDiagnostico["estado"], texto: string) =>
    itens.push({ id, estado, texto });

  // as funções da edge, na hora (W6)
  let funcoes = false;
  try {
    funcoes = await p.edgePronta(
      linha.parametros.transferencia
        ? {
            naHora: true,
            transferencia: true,
            ...(linha.parametros.transferencia === "navegador" ? { navegador: true } : {}),
          }
        : { naHora: true },
    );
  } catch {
    funcoes = false;
  }
  item(
    "funcoes",
    funcoes ? "ok" : "erro",
    funcoes
      ? "As funções do servidor estão em dia."
      : "Atualize as funções do servidor para usar a linha.",
  );

  try {
    const g = linha.parametros;
    // P2-11: o agente que o banco manda atender e o gêmeo dele (o número é comparado com este, não com
    // o espelho), e os gêmeos de todos
    const [agentes, gemeosLidos] = await Promise.all([
      p.nina.listarAgentes(),
      p.banco.listarGemeos(),
    ]);
    // P2-31: só vale o gêmeo que esta linha criou (o id alheio conta como sem gêmeo)
    const gemeos = gemeosDaLinha(g, gemeosLidos);
    const atende = agentes.find((x) => x.atende);
    const doAtende = atende ? gemeos.find((x) => x.agenteId === atende.id) : undefined;
    const desejado = doAtende?.linhaIdExterno ?? null;
    // o número: o mesmo número, o rótulo e o tipo da linha, e o agente desejado
    let apontaOutro = false;
    let numeroLido = false;
    if (!chave) {
      item("numero", "nao_verificado", "Sem a chave da ElevenLabs, não dá para conferir o número.");
    } else if (!linha.idExterno) {
      item("numero", "erro", "O número ainda não está na ElevenLabs.");
    } else {
      const n = await lerNumero(chave, linha.idExterno, http(p));
      if (!n.ok && "ausente" in n) {
        item("numero", "erro", "O número não está mais na ElevenLabs.");
      } else if (!n.ok) {
        // nunca o texto do fornecedor: só que não deu para ler
        item("numero", "nao_verificado", "Não deu para ler o número na ElevenLabs agora.");
      } else {
        numeroLido = true;
        const provedor = linha.provedor === "twilio" ? "twilio" : "sip_trunk";
        const certo =
          telefoneCanonico(n.numero.numero) === telefoneCanonico(linha.numero) &&
          n.numero.rotulo === rotuloDoNumero(linha.id) &&
          (n.numero.provedor === null || n.numero.provedor === provedor);
        apontaOutro = !!desejado && n.numero.agenteId !== desejado;
        item(
          "numero",
          certo && !apontaOutro ? "ok" : "atencao",
          certo
            ? apontaOutro
              ? "O número aponta para outro agente. Aplicando quem atende de novo."
              : "O número está ligado na ElevenLabs."
            : "O número na ElevenLabs é outro, ou está com outro nome ou outro tipo.",
        );
      }
    }
    // quem atende: a exceção do diagnóstico (seção 9.7) roda a reconciliação
    // P2-12: a releitura que falha depois da reconciliação é resultado incerto, nunca a foto velha
    let incerto = false;
    if (chave && funcoes && linha.situacao === "ativa" && (g.atendePendente || apontaOutro)) {
      await reconciliarAtende(p, { chave, linhaId: linha.id });
      const l = await relidaPorId(p, linha.id);
      if (l && !ehFalha(l)) linha = l;
      else incerto = true;
    }
    const atendePendente = linha.parametros.atendePendente;
    // P2-11: confirmado só com o número lido agora; sem ele, não dá para dizer
    item(
      "atende",
      incerto
        ? "nao_verificado"
        : atendePendente
          ? "atencao"
          : numeroLido
            ? "ok"
            : "nao_verificado",
      incerto
        ? "Não deu para reler a linha depois de aplicar quem atende. Use Tentar de novo."
        : atendePendente
          ? "Ainda aplicando quem atende no número. Use Tentar de novo."
          : numeroLido
            ? "Quem atende está confirmado no número."
            : "Sem ler o número, não dá para confirmar quem atende.",
    );
    // a entrada SIP (R2): a ElevenLabs não deixa ler o tronco de entrada daqui; vale o cadastrado
    const conexao = linha.parametros.conexao;
    if (conexao?.provedor === "sip") {
      item(
        "entrada_sip",
        "nao_verificado",
        "acl" in conexao.entrada
          ? "Cadastrado na ativação: a operadora chama pelos endereços cadastrados."
          : "Cadastrado na ativação: a operadora chama com usuário e senha.",
      );
    } else {
      item("entrada_sip", "ok", "Na Twilio, a entrada vem pela própria conta.");
    }
    // os gêmeos: todos os que existem são lidos (P2-11), não só o de quem atende. 6ª revisão do Sol
    // no PR #78: atrás é o que não tem a prova de em dia. v2.3 (os limites 5b e 5c do #78): com a
    // chave, a conferência remota compara o GET de cada gêmeo provado com a configuração da prova, e
    // a prova desmentida cai (a 2ª exceção do "só lê"); a foto é a da linha deste "Conferir", depois
    // da reconciliação acima. Sem a chave, nada a ler: não verificado, como antes
    let faltaQuemAtende = !desejado;
    let ausentes = 0;
    let atras = 0;
    let naoLidos = 0;
    if (chave) {
      const { conferirGemeos } = await import("../telefone/gemeos.server");
      // a conferência que não se faz (o banco fora, a linha que mudou no meio) não diz atrás nem em
      // dia: fica não verificado
      const c = await conferirGemeos(p, chave, linha.id).catch(() => null);
      if (c) {
        faltaQuemAtende = c.faltaQuemAtende;
        ausentes = c.ausentes;
        atras = c.atras;
        naoLidos = c.naoVerificados;
      } else {
        // 3ª revisão do Sol no código: nem a falta de quem atende, que é da leitura de antes (a
        // reconciliação acima pode ter criado o gêmeo)
        faltaQuemAtende = false;
        naoLidos = 1;
      }
    }
    item(
      "gemeos",
      faltaQuemAtende
        ? "erro"
        : !chave || naoLidos > 0
          ? "nao_verificado"
          : ausentes > 0 || atras > 0
            ? "atencao"
            : "ok",
      faltaQuemAtende
        ? "O agente que atende não está no telefone."
        : !chave || naoLidos > 0
          ? "Não deu para ler todos os agentes na ElevenLabs agora."
          : ausentes > 0
            ? "Algum agente não está no telefone. Use Atualizar todos."
            : atras > 0
              ? "Algum agente está atrás no telefone. Use Atualizar todos."
              : "Os agentes estão em dia no telefone.",
    );
    // as ferramentas
    const ids = [g.eleven.ferramentaEquipeId, g.eleven.ferramentaNaoLigarId];
    let ferramentas: ItemDiagnostico["estado"] = ids.every(Boolean)
      ? chave
        ? "ok"
        : "nao_verificado"
      : "erro";
    if (chave && ferramentas === "ok") {
      for (const [i, id] of ids.entries()) {
        const r = await lerRecursoLinha(
          chave,
          i === 0 ? "ferramenta_equipe" : "ferramenta_nao_ligar",
          id!,
          http(p),
        );
        if (r === "ausente") ferramentas = "erro";
        else if (r === "erro" && ferramentas === "ok") ferramentas = "nao_verificado";
      }
    }
    item(
      "ferramentas",
      ferramentas,
      ferramentas === "ok"
        ? "As ferramentas da equipe e do não ligar existem."
        : ferramentas === "erro"
          ? "Falta uma ferramenta."
          : "Não deu para ler as ferramentas na ElevenLabs agora.",
    );
    // o webhook: não há leitura conhecida do webhook (seção 16.1); o que a ativação gravou
    item(
      "webhook",
      !g.eleven.webhookId ? "erro" : g.reenvio === "ligado" ? "nao_verificado" : "atencao",
      !g.eleven.webhookId
        ? "Falta o webhook do pós-chamada."
        : g.reenvio === "ligado"
          ? "Cadastrado na ativação, com reenvio. A ElevenLabs não deixa conferir o webhook daqui."
          : "Ligue o reenvio do webhook no painel da ElevenLabs (Developers, Webhooks).",
    );
    // hoje e a última
    const feitas = await p.banco.contarSaidasHoje(linha.id);
    item(
      "hoje",
      feitas >= linha.tetoDiario ? "atencao" : "ok",
      `Hoje: ${feitas} de ${linha.tetoDiario} ligações.`,
    );
    const ultima = await p.banco.ultimaLigacao(linha.id);
    item(
      "ultima",
      !ultima || ultima.status !== "nao_completada" ? "ok" : "atencao",
      !ultima
        ? "Nenhuma ligação ainda."
        : ultima.status === "nao_completada"
          ? `A última ligação não completou${ultima.motivoFim ? ` (${ultima.motivoFim})` : ""}.`
          : "A última ligação terminou bem.",
    );
  } catch {
    return msgLinha.erroAoLer();
  }
  // a chave
  const acesso = chave ? await conferirAcessoAgentes(chave, http(p)) : null;
  item(
    "chave",
    !chave || acesso ? "erro" : "ok",
    !chave ? "Falta a chave da ElevenLabs." : acesso ? acesso.mensagem : "A chave responde.",
  );
  // P3-6: o estado da linha depois da reconciliação, para a tela não precisar de outra leitura. P2-12:
  // sem conseguir reler, sem o estado (a tela relê), nunca a foto de antes
  const final = await relidaPorId(p, linha.id);
  if (!final || ehFalha(final)) return { ok: true, itens };
  const estado = await comEstado(p, final);
  return estado.ok ? { ok: true, itens, estado: estado.estado } : { ok: true, itens };
}

// ---------------------------------------------------------------------------
// O "não ligar" nos Ajustes e os agentes nos canais
// ---------------------------------------------------------------------------

export async function listarOposicoesLogica(
  ctx: ContextoUsuario,
  portas?: Portas,
): Promise<ResultadoOposicoes> {
  const p = await portasOuProducao(portas);
  if (!p) return TELEFONE_INDISPONIVEL;
  const membro = await exigirAdmin(p, ctx);
  if (typeof membro !== "string") return membro;
  try {
    const lista = await p.banco.listarOposicoes();
    return {
      ok: true,
      oposicoes: lista
        .filter((o) => o.situacao === "ativa")
        .map((o) => ({
          numero: o.numero,
          formatado: formatarNumero(o.numero),
          desde: o.desde,
          origem: o.origem,
        })),
    };
  } catch {
    return msgLinha.erroAoLer();
  }
}

export async function liberarNumeroLogica(
  ctx: ContextoUsuario,
  numero: string,
  portas?: Portas,
): Promise<ResultadoLiberarNumero> {
  const p = await portasOuProducao(portas);
  if (!p) return TELEFONE_INDISPONIVEL;
  const membro = await exigirAdmin(p, ctx);
  if (typeof membro !== "string") return membro;
  // Y2: só a forma canônica do Brasil (a telefone_oposicao_liberar não converte)
  if (!ehCanonico(numero)) return msgLinha.numeroInvalido();
  try {
    const r = await p.banco.liberarOposicao(numero, membro);
    if (r === "membro_invalido") return msgLinha.semAcesso();
    if (r === "argumento_invalido") return msgLinha.numeroInvalido();
    return { ok: true, resultado: r };
  } catch {
    return msgLinha.erroAoGravar();
  }
}

function estadoDoCanal(d: {
  id: string | null;
  versao: number;
  atual: number;
  erro: string | null;
}): EstadoDoCanal {
  if (d.erro) return "erro";
  if (!d.id) return "ausente";
  return d.versao < d.atual ? "atras" : "em_dia";
}

export async function agentesNosCanaisLogica(
  ctx: ContextoUsuario,
  portas?: Portas,
): Promise<ResultadoAgentesNosCanais> {
  const aberto = await abrirTelefone(portas);
  if (!aberto.ok) return aberto;
  const p = aberto.portas;
  try {
    if (!(await p.nina.membroAtivo(ctx))) return msgLinha.semAcesso();
    const [agentes, gemeos, linha, ligacoesAtivas] = await Promise.all([
      p.nina.listarAgentes(),
      p.banco.listarGemeos(),
      p.banco.lerLinha(),
      p.nina.ligacoesAtivas(),
    ]);
    const comTelefone = linha?.situacao === "ativa";
    // 6ª revisão do Sol no PR #78: o telefone em dia só com a prova (o hash da configuração que a
    // ElevenLabs confirmou igual ao da configuração de agora); sem ela, atrás. 11ª: numa leitura
    // consistente (o registro igual antes e depois das outras leituras)
    const { lerGemeosEmDia } = await import("../telefone/gemeos.server");
    const provados = comTelefone ? await lerGemeosEmDia(p) : new Set<string>();
    const lista: AgenteNosCanais[] = agentes.map((a) => {
      // P2-25: só vale o gêmeo que esta linha criou
      const gemeo = gemeosDaLinha(linha?.parametros, gemeos).find((x) => x.agenteId === a.id);
      return {
        agenteId: a.id,
        whatsapp: ligacoesAtivas
          ? estadoDoCanal({
              id: a.idExterno,
              versao: a.versaoConfig,
              atual: VERSAO_AGENTE,
              erro: a.erroSincronia,
            })
          : null,
        telefone: comTelefone
          ? estadoDoCanal({
              id: gemeo?.linhaIdExterno ?? null,
              versao: provados.has(a.id) ? (gemeo?.linhaVersaoConfig ?? 0) : 0,
              atual: VERSAO_AGENTE_TELEFONE,
              erro: gemeo?.linhaErroSincronia ?? null,
            })
          : null,
        erroTelefone: gemeo?.linhaErroSincronia ?? null,
        gemeoExiste: comTelefone && !!gemeo?.linhaIdExterno,
      };
    });
    return { ok: true, agentes: lista };
  } catch {
    return msgLinha.erroAoLer();
  }
}
