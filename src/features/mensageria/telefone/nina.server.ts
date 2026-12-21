// O adaptador real de PortaNina (spec, seção 15): o que a linha de telefone lê e
// grava do que já existe (a base até 0077), pelas funções de hoje, sem consulta nova onde uma já
// existe. O comportamento é o do dublê (telefone/__testes__/mundo.ts); os testes de contrato
// (src/test/banco/telefone-adaptador.test.ts) rodam este arquivo contra o banco local.
//
// Três leituras são novas e pequenas, por não haver função de hoje que as faça sem levar módulos de
// tela aos pacotes da edge: o membro ativo e o admin da sessão (as mesmas consultas de
// configuracao.server.ts, membroAdmin, e de configuracao/saida.server.ts, membroAtivo) e os números
// do contato (seção 8.2, pelo cliente da sessão, P2-4). Duas vão por funções do envio 5
// (nina_telefone_adaptador), para cada uma ser uma instrução só: a garantia de quem atende
// (telefone_garantir_atende) e a prova da janela da Meta (telefone_janela_prova, P2-5, a regra da
// telefone_janela_vale do envio 3). A lista dos agentes é a de hoje, lida por cursor
// (paginaDeAgentes, P2-2 da revisão 2): o teto de linhas do PostgREST não a corta.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { nomeDaEmpresa } from "@/features/plataforma/texto";

import type { ContextoUsuario } from "../configuracao.server";
import { lerConfigVozTela, lerResumoChaveIA } from "../configuracao/banco.server";
import { canalMetaDasLigacoes, espelharAgenteDoTronco } from "../configuracao/tronco-meta.server";
import {
  inserirAgente,
  lerAgente,
  lerLimites,
  paginaDeAgentes,
  type LinhaAgente,
} from "../ligacoes/agentes-banco.server";
import {
  encerrarLigacao,
  lerContextoAtual,
  lerLeadDaLigacao,
  lerModoTeste,
  modoDaConversa,
  passarLigacaoParaEquipe,
  type FimDaLigacao,
} from "../ligacoes/banco.server";
import { lerLigacoesGravadas } from "../ligacoes/gravadas";
import { AGENTE_PADRAO } from "../ligacoes/tipos";
import { destinoDoContato } from "../nucleo/banco.server";
import { colecao, ErroBanco, foraDoFormato } from "../nucleo/erro-banco";
import { conexaoAtiva, lerChaveIA } from "../nucleo/conexoes.server";
import { tocarMotor, type DestinoDoToque } from "../nucleo/motor.server";
import { clienteTelefone, PAGINA_TELEFONE, porInstante, todasPorCursor } from "./banco.server";
import type { AgenteDaTela, JanelaDoContato, NumeroGuardado, PortaNina } from "./portas";

function falha(operacao: string, e?: { code?: string } | null): ErroBanco {
  return new ErroBanco(operacao, e?.code ?? "desconhecido");
}

/** O agente como a porta devolve (sem as colunas de controle de LinhaAgente). */
function daTela(a: LinhaAgente): AgenteDaTela {
  const { criadoEm: _c, atualizadoEm: _a, ...resto } = a;
  return resto;
}

/** O contato da conversa (nome e nome do WhatsApp), pelo servidor. null = a conversa não existe. */
async function contatoDaConversa(
  conversaId: string,
): Promise<{ nome: string | null; nomeWhatsapp: string | null } | null> {
  const conversa = await supabaseAdmin
    .from("conversas")
    .select("contato_id")
    .eq("id", conversaId)
    .maybeSingle();
  if (conversa.error) throw falha("telefone_contato", conversa.error);
  if (!conversa.data) return null;
  const contato = await supabaseAdmin
    .from("contatos")
    .select("nome, nome_whatsapp")
    .eq("id", conversa.data.contato_id)
    .maybeSingle();
  if (contato.error) throw falha("telefone_contato", contato.error);
  return contato.data
    ? { nome: contato.data.nome, nomeWhatsapp: contato.data.nome_whatsapp }
    : null;
}

/**
 * P2-2 da revisão 2 do adaptador: todos os agentes, do mais antigo ao mais novo (a ordem do
 * listarAgentes de hoje), pelo cursor do id: o teto de linhas do PostgREST não corta a lista sem
 * avisar. A ordem (criado_em, id) é feita em memória.
 */
async function todosOsAgentes(): Promise<LinhaAgente[]> {
  const todos = await todasPorCursor(
    "telefone_listar_agentes",
    (a: LinhaAgente) => a.id,
    (depois) => paginaDeAgentes(depois, PAGINA_TELEFONE),
  );
  return todos.sort(
    porInstante(
      (a) => a.criadoEm,
      (a) => a.id,
    ),
  );
}

/**
 * O agente que atende, com o "Nina" padrão se não há nenhum Receptivo (L2). Lança se falhar. Nunca
 * desfaz a escolha de outro pedido: o Receptivo existente passa a atender pela
 * telefone_garantir_atende (envio 5), só se ainda não há quem atende, na mesma instrução; a função
 * devolve quem atende depois (o desta garantia, ou o de outro pedido que ganhou a disputa), lido pelo
 * id. Com a linha, a função também liga o atendePendente (como o Atender). As listas são inteiras
 * (todosOsAgentes): quem atende depois do teto de linhas do PostgREST também é visto.
 */
async function garantirAgenteQueAtende(membroId: string): Promise<AgenteDaTela> {
  // cada volta relê: o Receptivo lido pode sair, ou outro pedido pode criar o que atende no meio
  for (let volta = 0; volta < 3; volta++) {
    const agentes = await todosOsAgentes();
    const ja = agentes.find((a) => a.atende);
    if (ja) return daTela(ja);
    // só um Receptivo pode atender (o check ligacao_agentes_atende_recebe)
    const primeiro = agentes.find((a) => a.uso === "receber");
    if (primeiro) {
      const { data, error } = await clienteTelefone().rpc("telefone_garantir_atende", {
        p_agente: primeiro.id,
      });
      if (error) throw falha("telefone_garantir_atende", error);
      if (typeof data === "string") {
        const quem = await lerAgente(data);
        if (quem?.atende) return daTela(quem);
      }
      continue;
    }
    try {
      return daTela(
        await inserirAgente({ ...AGENTE_PADRAO }, { atende: true, criadoPor: membroId }),
      );
    } catch (e) {
      // outro pedido criou o que atende no meio (o índice único de atende): vale o dele
      const outro = (await todosOsAgentes()).find((a) => a.atende);
      if (outro) return daTela(outro);
      throw e;
    }
  }
  throw new ErroBanco("telefone_garantir_atende", "disputado");
}

/**
 * A porta da Nina. `ref`: o projeto da edge desta instalação (o da fábrica, portasReais): o toque sem
 * destino explícito (o Ligar, as presas da linha) vai pela edge com ele, e sem ele não há toque (a
 * spec da Nina na edge é sem fallback para o site; spec, §3).
 */
export function criarNinaTelefone(ref: string | null): PortaNina {
  return {
    async chaveDaVoz() {
      const k = await lerChaveIA("voz");
      return k && k.provedor === "elevenlabs" && k.chave.trim() ? k.chave : null;
    },

    async chaveDaVozAtiva() {
      // a mesma regra dos requisitos das ligações pelo WhatsApp (configuracao/ligacoes.server.ts)
      const r = await lerResumoChaveIA("voz");
      return r !== null && r.provedor === "elevenlabs" && r.status === "ativa" && r.temChave;
    },

    async vozPadrao() {
      return (await lerConfigVozTela()).voz?.id ?? null;
    },

    contexto: () => lerContextoAtual(),
    limites: () => lerLimites(),

    async ligacoesAtivas() {
      const c = await conexaoAtiva();
      return (c ? lerLigacoesGravadas(c.parametros) : null)?.situacao === "ativa";
    },

    async listarAgentes() {
      return (await todosOsAgentes()).map(daTela);
    },

    garantirAgenteQueAtende,

    async nomeDaEmpresa() {
      // a versão mais recente do Contexto (a mesma de lerContextoAtual), pela resposta do onboarding
      const { data, error } = await supabaseAdmin
        .from("contexto_versoes")
        .select("empresa_oferta")
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw falha("telefone_nome_empresa", error);
      return data ? nomeDaEmpresa({ empresa_oferta: data.empresa_oferta }) : null;
    },

    lead: (conversaId, idExternoAtual) => lerLeadDaLigacao(conversaId, idExternoAtual),

    async primeiroNome(conversaId) {
      // o nome do contato; o servidor tira o primeiro nome (primeiroNome de ligacoes/contexto)
      const c = await contatoDaConversa(conversaId);
      return c ? (c.nome ?? c.nomeWhatsapp ?? null) : null;
    },

    modoDaConversa: (conversaId) => modoDaConversa(conversaId),
    modoTeste: () => lerModoTeste(),

    encerrar: (idExterno, fim) => encerrarLigacao(idExterno, fim as unknown as FimDaLigacao),
    passarParaEquipe: (ligacaoId) => passarLigacaoParaEquipe(ligacaoId),

    async acordar(destino) {
      // o mesmo toque do WhatsApp (ligacoes/rotas.server.ts), com renovar; nunca lança. O destino
      // explícito (o do callback) vale; sem ele, a edge deste ref, que registra o endereço antes do
      // toque (garantirEnderecoEdge) e não toca sem ele. Sem ref, nada: nunca o site legado
      const alvo: DestinoDoToque | null = destino ?? (ref ? { via: "edge", ref } : null);
      if (!alvo) {
        console.error("motor_toque_falhou", "sem_ref_da_edge");
        return;
      }
      try {
        await tocarMotor(alvo, { renovar: true });
      } catch {
        /* o toque é melhor esforço */
      }
    },

    async membroAdmin(ctx) {
      // a mesma consulta de membroAdmin (configuracao.server.ts)
      const admin = await ctx.supabase.rpc("eh_admin");
      if (admin.error || admin.data !== true) return null;
      return membroAtivoDa(ctx);
    },

    membroAtivo: (ctx) => membroAtivoDa(ctx),
    async atendenteAtivo(id) {
      const { error, data } = await supabaseAdmin
        .from("membros")
        .select("id")
        .eq("id", id)
        .eq("ativo", true)
        .maybeSingle();
      return !error && data?.id === id;
    },

    async numerosDoContato(ctx, conversaId) {
      // P2-4: tudo pelo cliente da sessão, com a RLS: a conversa que ele não vê não existe
      const conversa = await ctx.supabase
        .from("conversas")
        .select("contato_id")
        .eq("id", conversaId)
        .maybeSingle();
      if (conversa.error) throw falha("telefone_numeros_contato", conversa.error);
      if (!conversa.data) return null;
      const contatoId = conversa.data.contato_id;
      const [contato, identificadores] = await Promise.all([
        ctx.supabase
          .from("contatos")
          .select("nome, nome_whatsapp, telefone")
          .eq("id", contatoId)
          .maybeSingle(),
        ctx.supabase
          .from("contato_identificadores")
          .select("valor")
          .eq("contato_id", contatoId)
          .eq("tipo", "telefone")
          .order("criado_em", { ascending: true })
          .order("id", { ascending: true }),
      ]);
      if (contato.error) throw falha("telefone_numeros_contato", contato.error);
      if (identificadores.error) throw falha("telefone_numeros_contato", identificadores.error);
      if (!contato.data) return null;
      // Y10, variante B: as duas origens separadas (o identificador e o contatos.telefone). Desvio
      // 124 do PR 2: a regra B compara as duas, então a lista sem representação lança (a lista que
      // faltasse mudaria o que é discável), e só a lista vazia vale como "nenhum identificador"
      const valores: NumeroGuardado[] = colecao(
        "telefone_numeros_contato",
        identificadores.data,
      ).map((i) => ({
        valor: i.valor,
        origem: "identificador",
      }));
      const telefone = contato.data.telefone;
      if (telefone && telefone.trim()) valores.push({ valor: telefone, origem: "contato" });
      return {
        contatoId,
        nome: contato.data.nome ?? contato.data.nome_whatsapp ?? null,
        valores,
      };
    },

    canalMeta: () => canalMetaDasLigacoes(),
    espelharMeta: (conexaoId, troncoId, agenteEleven) =>
      espelharAgenteDoTronco(conexaoId, null, agenteEleven, troncoId),

    conexaoAtiva: () => conexaoAtiva(),
    destinoDoContato: (conversaId, conexaoId) => destinoDoContato(conversaId, conexaoId),

    async janelaDoContato(conversaId, conexaoId): Promise<JanelaDoContato> {
      // P2-5: a prova inteira numa instrução só (um snapshot), pela telefone_janela_prova (envio 5),
      // com a regra das falas da telefone_janela_vale (P1-9)
      const { data, error } = await clienteTelefone().rpc("telefone_janela_prova", {
        p_conversa: conversaId,
        p_conexao: conexaoId,
      });
      if (error) throw falha("telefone_janela_contato", error);
      // desvio 124 do PR 2: a prova decide o texto depois (o false fica gravado no pós), então só a
      // que veio inteira vale; a sem representação ou fora do formato lança, e o pós fica para a
      // próxima passada (P2-7). A função sempre devolve o objeto com as chaves (sem a conversa:
      // telefones [] e os instantes null). Desde a v2.1 (9ª revisão do Sol no PR #75), a fala por
      // autor (falas, com a ligação da empresa atendida pelo número discado, 10ª revisão) e as que
      // contam para qualquer número (ultimaSemAutorEm). O banco de antes do
      // envio da ficha do WhatsApp sem o 9 não grava o autor: só a ultimaFalaEm, que conta para
      // qualquer número, como antes
      const operacao = "telefone_janela_contato";
      const prova = data as {
        telefones?: unknown;
        ultimaFalaEm?: unknown;
        falas?: unknown;
        ultimaSemAutorEm?: unknown;
      } | null;
      if (prova === null || typeof prova !== "object" || Array.isArray(prova)) {
        throw foraDoFormato(operacao);
      }
      const comAutor = Object.hasOwn(prova, "falas");
      const semAutor = comAutor ? prova.ultimaSemAutorEm : prova.ultimaFalaEm;
      if (semAutor !== null && typeof semAutor !== "string") throw foraDoFormato(operacao);
      const f = comAutor ? prova.falas : {};
      if (f === null || typeof f !== "object" || Array.isArray(f)) throw foraDoFormato(operacao);
      const falas: Record<string, string> = {};
      for (const [numero, em] of Object.entries(f as Record<string, unknown>)) {
        if (typeof em !== "string") throw foraDoFormato(operacao);
        falas[numero] = em;
      }
      const telefones = colecao<unknown>(operacao, prova.telefones as unknown[] | null).map((i) => {
        const t = i as { valor?: unknown; conexaoId?: unknown } | null;
        if (
          typeof t?.valor !== "string" ||
          (t.conexaoId !== null && typeof t.conexaoId !== "string")
        ) {
          throw foraDoFormato(operacao);
        }
        return { valor: t.valor, conexaoId: t.conexaoId };
      });
      return { telefones, falas, ultimaSemAutorEm: semAutor };
    },
  };
}

/** O membro ativo da sessão (a mesma consulta de membroAtivo, configuracao/saida.server.ts). */
async function membroAtivoDa(ctx: ContextoUsuario): Promise<string | null> {
  const membro = await ctx.supabase
    .from("membros")
    .select("id")
    .eq("user_id", ctx.userId)
    .eq("ativo", true)
    .maybeSingle();
  if (membro.error || !membro.data) return null;
  return membro.data.id;
}
