// A conversa com a Nina de ajuda do onboarding (spec, seção 3), sem a
// tela: as mensagens, o "digitando", a fonte (o cérebro ou a IA do Lovable) e a pergunta com o
// contexto da etapa. A conversa fica só na memória da aba, uma por conta (outra conta na mesma aba
// começa vazia). Cada pergunta leva a geração da conversa: a resposta de uma geração velha (a pessoa
// limpou a conversa ou trocou de conta) é descartada.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { IdClipe } from "@/features/onboarding/clipes";
import type {
  ContextoDaTela,
  EstadoAjuda,
  ErroAjuda,
  FonteAjuda,
  ResultadoAjuda,
  ServidorAjuda,
  TrocaAjuda,
} from "@/features/plataforma/consultora/ajuda";
import { MAX_PERGUNTA_AJUDA, MAX_TROCAS_AJUDA, PRAZO_NAVEGADOR_AJUDA_MS } from "@/features/plataforma/consultora/ajuda";

import type { Etapa, Gateway } from "../estado";
import { erroDaConta, lerErroDaEtapa } from "./erroDaEtapa";
import { semSegredos } from "./segredosNaTela";

export interface MensagemAjuda {
  id: number;
  de: "eu" | "nina";
  texto: string;
  /** Os guias em vídeo que a resposta indica (viram botões). */
  guias?: IdClipe[];
  /** A pergunta foi mandada pela oferta no erro (a tela pode mostrar "Sobre o erro da tela"). */
  sobreOErro?: boolean;
  /** A pergunta que a tela mandou sozinha (aceitar a ajuda no erro): não aparece na conversa. */
  oculta?: boolean;
}

/** O texto da Nina para cada recusa do servidor (fixo; nada do servidor vai para a tela). */
export function textoDoErroAjuda(erro: ErroAjuda): string {
  switch (erro) {
    case "sem_acesso":
      return "Só o admin configura a Nina. Peça ao admin para seguir daqui.";
    case "sem_ia":
      return "Ainda não consigo responder por aqui. Os guias em vídeo de cada etapa mostram o caminho.";
    case "teto":
      return "Por hoje acabaram as perguntas. Amanhã eu volto a responder; os guias em vídeo continuam aqui.";
    case "ocupada":
      return "Ainda estou respondendo a pergunta anterior. Espere um instante.";
    case "demorou":
      return "Demorei demais para responder. Tente de novo.";
    case "pergunta_invalida":
      return `Escreva a pergunta em até ${MAX_PERGUNTA_AJUDA} letras.`;
    default:
      return "Não consegui responder agora. Tente de novo em instantes, ou abra o guia desta etapa.";
  }
}

// `esperando`: há uma pergunta no ar (fica na conversa, não no componente: fechar e abrir o painel
// ou trocar de conta e voltar não perde a resposta nem trava a próxima pergunta).
type Conversa = { mensagens: MensagemAjuda[]; trocas: TrocaAjuda[]; geracao: number; seq: number; esperando: boolean };

const conversas = new Map<string, Conversa>();
const ouvintes = new Set<() => void>();
// sobe a cada esquecimento (o Sair): a resposta de uma pergunta feita antes não recria a conversa
// apagada (a conversa nova começa na geração 0, a mesma da pergunta antiga)
let epoca = 0;
const VAZIA: Conversa = { mensagens: [], trocas: [], geracao: 0, seq: 0, esperando: false };

function chaveDa(conta: string | null): string {
  return conta ?? "";
}

function ler(conta: string | null): Conversa {
  return conversas.get(chaveDa(conta)) ?? VAZIA;
}

function gravar(conta: string | null, c: Conversa) {
  conversas.set(chaveDa(conta), c);
  for (const o of ouvintes) o();
}

function assinar(o: () => void) {
  ouvintes.add(o);
  return () => {
    ouvintes.delete(o);
  };
}

/** O Sair (e os testes): esquece todas as conversas, e as respostas no ar não voltam. */
export function esquecerConversasAjuda(): void {
  epoca += 1;
  conversas.clear();
  for (const o of ouvintes) o();
}

export interface OpcoesConversaAjuda {
  servidor: ServidorAjuda;
  /** O id da conta da sessão (null: desconhecida; a conversa fica numa chave comum da aba). */
  conta: string | null;
  etapa: Etapa;
  gateway: Gateway | null;
}

export interface ConversaAjuda {
  mensagens: readonly MensagemAjuda[];
  digitando: boolean;
  /** null enquanto o estado não chegou. */
  disponivel: boolean | null;
  /** Por que não atende (sem IA ou acabaram as perguntas do dia). */
  motivo: "sem_ia" | "teto" | null;
  fonte: FonteAjuda | null;
  restantes: number | null;
  /** Pergunta. O erro da etapa na tela (e o diagnóstico) vai sempre no contexto; `sobreOErro` só marca a mensagem. */
  perguntar: (texto: string, opcoes?: { sobreOErro?: boolean; oculta?: boolean }) => void;
  /** Lê de novo se a ajuda atende (ao abrir o painel). */
  conferir: () => void;
  limpar: () => void;
}

export function useConversaAjuda({ servidor, conta, etapa, gateway }: OpcoesConversaAjuda): ConversaAjuda {
  const conversa = useSyncExternalStore(
    assinar,
    () => ler(conta),
    () => VAZIA,
  );
  const [estado, setEstado] = useState<Extract<EstadoAjuda, { ok: true }> | null>(null);
  const montado = useRef(true);
  const contaRef = useRef(conta);
  contaRef.current = conta;

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  // cada mudança do estado sobe a versão: a leitura do estado que saiu antes dela chega velha (ela
  // não religa a ajuda depois do teto nem troca a fonte que a resposta da pergunta acabou de dar)
  const versaoDoEstado = useRef(0);

  // a disponibilidade é de quem está na tela: trocou a conta, volta a não se saber
  const contaVista = useRef(conta);
  useEffect(() => {
    if (contaVista.current === conta) return;
    contaVista.current = conta;
    versaoDoEstado.current += 1;
    setEstado(null);
  }, [conta]);

  const conferir = useCallback(() => {
    const dono = contaRef.current;
    // sem a conta, a ajuda não responde (o servidor confere a conta de cada pergunta)
    if (dono === null) return;
    const versao = ++versaoDoEstado.current;
    servidor.estado().then(
      (r) => {
        // a resposta que chega depois de trocar a conta era da outra; a que chega depois de outra
        // mudança do estado é velha
        if (!montado.current || contaRef.current !== dono || versaoDoEstado.current !== versao) return;
        if (r.ok) setEstado(r);
        else if (r.erro === "sem_acesso") setEstado({ ok: true, disponivel: false, fonte: null, motivo: null, restantes: null });
      },
      () => {},
    );
  }, [servidor]);

  const limpar = useCallback(() => {
    const c = ler(contaRef.current);
    gravar(contaRef.current, { mensagens: [], trocas: [], geracao: c.geracao + 1, seq: c.seq, esperando: false });
  }, []);

  const perguntar = useCallback(
    (texto: string, opcoes: { sobreOErro?: boolean; oculta?: boolean } = {}) => {
      // sem segredo antes de tudo: o chat, o histórico e o servidor só veem "[chave apagada]"
      const pergunta = semSegredos(texto.trim()).slice(0, MAX_PERGUNTA_AJUDA);
      const dono = contaRef.current;
      const antes = ler(dono);
      if (!pergunta || antes.esperando || dono === null) return;
      const geracao = antes.geracao;
      const epocaDaPergunta = epoca;
      const idEu = antes.seq + 1;
      gravar(dono, {
        ...antes,
        seq: idEu,
        esperando: true,
        mensagens: [
          ...antes.mensagens,
          {
            id: idEu,
            de: "eu",
            texto: pergunta,
            ...(opcoes.sobreOErro ? { sobreOErro: true } : {}),
            ...(opcoes.oculta ? { oculta: true } : {}),
          },
        ],
      });
      // só o erro desta etapa e da conta que pergunta: o de outra conta não vai ao servidor
      const erro = erroDaConta(lerErroDaEtapa(), dono);
      const daEtapa = erro && erro.etapa === etapa ? erro : null;
      const contexto: ContextoDaTela = {
        etapa,
        gateway: daEtapa?.gateway ?? gateway,
        // o erro que está na tela vai sempre: a Nina responde já sabendo dele
        erro: daEtapa ? { titulo: daEtapa.titulo, texto: daEtapa.texto } : null,
        // o servidor refaz o diagnóstico e só os códigos vão ao modelo (lerContextoAjuda)
        diagnostico: daEtapa ? daEtapa.diagnostico : null,
      };
      const fim = (nina: Omit<MensagemAjuda, "id" | "de">, troca: TrocaAjuda | null) => {
        // as conversas foram esquecidas (o Sair) depois da pergunta: a resposta não volta
        if (epoca !== epocaDaPergunta) return;
        const agora = ler(dono);
        // a conversa foi limpa depois da pergunta: a resposta não vale mais
        if (agora.geracao !== geracao) return;
        const id = agora.seq + 1;
        // grava na conversa de quem perguntou, mesmo que a tela já mostre outra conta
        gravar(dono, {
          ...agora,
          seq: id,
          esperando: false,
          mensagens: [...agora.mensagens, { id, de: "nina", ...nina }],
          trocas: troca ? [...agora.trocas, troca].slice(-MAX_TROCAS_AJUDA) : agora.trocas,
        });
      };
      // o histórico passa de novo pelos valores da tela de agora: o que foi escrito antes de virar
      // segredo (a pessoa perguntou "casa verde" e depois pôs esse valor no campo da chave) não vai
      const historico = antes.trocas
        .slice(-MAX_TROCAS_AJUDA)
        .map((t) => ({ pergunta: semSegredos(t.pergunta), resposta: semSegredos(t.resposta) }));
      // o servidor tem prazo, mas o pedido inteiro (o login, a rede) também precisa de um: a tela
      // nunca fica "digitando" para sempre, e a resposta que chegar depois é descartada
      let relogio: ReturnType<typeof setTimeout> | undefined;
      const demorou = new Promise<ResultadoAjuda>((ok) => {
        relogio = setTimeout(() => ok({ ok: false, erro: "demorou", geracao }), PRAZO_NAVEGADOR_AJUDA_MS);
      });
      Promise.race([servidor.perguntar({ pergunta, historico, contexto, geracao, conta: dono }), demorou])
        .finally(() => clearTimeout(relogio))
        .then(
          (r) => {
            if (r.geracao !== geracao || epoca !== epocaDaPergunta) return;
            // a disponibilidade só vale para a conversa que perguntou e ainda está na tela: a resposta
            // de uma conversa já limpa (outra etapa) não desliga o campo da conversa nova
            const daTela = montado.current && contaRef.current === dono && ler(dono).geracao === geracao;
            if (r.ok) {
              if (daTela) {
                versaoDoEstado.current += 1;
                setEstado((e) =>
                  e ? { ...e, fonte: r.fonte, restantes: r.restantes } : { ok: true, disponivel: true, fonte: r.fonte, motivo: null, restantes: r.restantes },
                );
              }
              // o servidor já filtrou o que parece chave, mas não conhece o valor dos campos da tela:
              // a resposta passa por eles antes de aparecer e de entrar no histórico
              const texto = semSegredos(r.texto);
              fim({ texto, ...(r.guias.length ? { guias: r.guias } : {}) }, { pergunta, resposta: texto });
            } else {
              if (daTela && (r.erro === "teto" || r.erro === "sem_ia" || r.erro === "sem_acesso")) {
                versaoDoEstado.current += 1;
                const motivo = r.erro === "sem_acesso" ? null : r.erro;
                setEstado((e) => ({ ok: true, disponivel: false, fonte: e?.fonte ?? null, motivo, restantes: r.erro === "teto" ? 0 : (e?.restantes ?? null) }));
              }
              fim({ texto: textoDoErroAjuda(r.erro) }, null);
            }
          },
          () => fim({ texto: textoDoErroAjuda("falha") }, null),
        );
    },
    [servidor, etapa, gateway],
  );

  return {
    mensagens: conversa.mensagens,
    digitando: conversa.esperando,
    // sem saber a conta, a ajuda não responde: a pergunta vai com ela, e o servidor a confere
    disponivel: conta === null ? false : estado ? estado.disponivel : null,
    motivo: estado?.motivo ?? null,
    fonte: estado?.fonte ?? null,
    restantes: estado?.restantes ?? null,
    perguntar,
    conferir,
    limpar,
  };
}
