// A conversa com ajuda da pergunta da vez (spec, seção 2): todo envio
// vai ao servidor, que diz se é resposta, dúvida ou síntese; o "Não entendi" pede a explicação. Nada
// vira resposta sem a pessoa: a falha devolve a decisão a ela, com um botão. Quem confirma e grava é o
// `responder` da tela (`confirmar`); daqui só saem os estados, a conversa de ajuda e as ações.
//
// Cada ação vale para `(conta, q, p, geracao)`: o pedido `p` tem de ser o último da pergunta da vez, e
// a geração muda quando a pessoa passa de pergunta, desfaz, edita no resumo, troca de conta ou sai.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { cortarLetras } from "@/features/plataforma/dados/tipos";

import { semSegredos } from "../ajuda/segredosNaTela";
import { LIMITE_RESPOSTA_CONTEXTO, lerEstadoOnboarding } from "../estado";
import { ROTEIRO, type CampoContexto } from "../roteiro";
import {
  EXPLICACOES_FIXAS,
  FRASE_SEGUIR,
  PRAZO_NAVEGADOR_CONVERSA_MS,
  type ServidorConversa,
  type TipoPedidoConversa,
} from "./ajudar";
import {
  ABERTA,
  AVISO_TEXTO_NA_CAIXA,
  acrescentar,
  ajudaDesligadaAgora,
  chegouNaSexta,
  epocaDasConversas,
  fimDoTeto,
  gravarLoja,
  historicoDoPedido,
  lerLoja,
  lerNaTela,
  respostasDoPedido,
  semTrocas,
  textoDeRecuperacao,
  tirarFala,
  vezOcupada,
  type FalaAjuda,
  type LidoNaTela,
  type LojaConversa,
  type Vez,
} from "./conversaComAjuda";
import { normalizarResposta } from "./texto";

export interface OpcoesConversaComAjuda {
  /** O id de `membros` de quem está na tela (sem ele, a ajuda não roda). */
  conta: string | null;
  /** A função de servidor (sem ela, a conversa é a de antes: todo envio é resposta). */
  servidor: ServidorConversa | undefined;
  /** A pergunta da vez. */
  q: number;
  /** Dá para responder agora: a Nina calada, o chat aberto, antes do fim. */
  podeResponder: boolean;
  /** O texto da caixa agora. */
  naCaixa: string;
  /** A sugestão do chip que abre a caixa agora (o `sugestaoAtiva` da tela), ou null. Lida no envio. */
  chipAtivo: () => string | null;
  /**
   * Confirma a resposta da pergunta da vez (o `responder` da tela) e devolve o id da bolha nova.
   * `firme`: a bolha já estava na tela como mensagem enviada (entra sem a animação de chegada).
   */
  confirmar: (texto: string, firme: boolean) => number | null;
  porNaCaixa: (texto: string) => void;
  limparCaixa: () => void;
  focarCaixa: () => void;
  /** O "Melhorar" da caixa está trabalhando ou em prova: a ação não roda (o grupo pede a escolha). */
  travado: () => boolean;
  /** A pessoa fez algo na pergunta da vez (um envio, um "Não entendi"): o "Desfazer" da anterior sai. */
  aoMexer: () => void;
}

export interface ConversaComAjuda {
  /** Há servidor e conta: todo envio passa pela classificação. Sem isso, nada daqui aparece. */
  ativa: boolean;
  /**
   * Há servidor, mas a conta ainda não chegou (ou sumiu por um instante): o envio espera. Ele não vira
   * resposta direto, como na conversa sem servidor (a bancada, os testes de antes).
   */
  esperandoConta: boolean;
  vez: Vez;
  /** Um pedido no ar (pensando ou explicando): a caixa fica só leitura e nada envia. */
  ocupada: boolean;
  /** A conversa de ajuda de cada pergunta (na memória da aba, por conta). */
  falasDe: (campo: CampoContexto) => readonly FalaAjuda[];
  /** O balão da Nina cujas ações valem agora (o do último pedido da pergunta da vez). */
  acoesDe: number | null;
  /** A pessoa já usou o "Não entendi" na pergunta da vez: a pílula diz "Ainda não entendi". */
  usou: boolean;
  /** Por que a ajuda está sem IA nesta aba (o texto da linha da mensagem pendente), ou null. */
  motivoSemIa: string | null;
  /** O texto de recuperação do rascunho (2.3): o de `m` em pensando e pendente, ou a sugestão na síntese. */
  recuperacao: string | null;
  aviso: string | null;
  fecharAviso: () => void;
  /** O enviar da caixa (com a ajuda ativa). */
  enviar: (texto: string) => void;
  naoEntendi: () => void;
  jaEResposta: (fala: FalaAjuda) => void;
  usarSugestao: (fala: FalaAjuda) => void;
  editarAntes: (fala: FalaAjuda) => void;
  tentarDeNovo: () => void;
  usarComoResposta: () => void;
  /** Muda a geração da pergunta da vez: os pedidos no ar e as ações velhas deixam de valer. */
  invalidar: () => void;
}

/** O número de cada pedido (enviar ou explicar), único na aba. */
let ultimoPedido = 0;
const novoPedido = () => ++ultimoPedido;

/** O motivo da ajuda sem IA, no texto da linha da mensagem pendente. */
const MOTIVOS: Readonly<Record<"sem_acesso" | "sem_ia" | "teto", string>> = {
  sem_acesso: "Só o admin configura a Nina. Peça ao admin para seguir daqui.",
  teto: "Por hoje acabou a minha ajuda. É a sua resposta?",
  sem_ia: "Agora eu não consigo ler por aqui. É a sua resposta?",
};

type DaPergunta = { q: number; conta: string | null; vez: Vez; intacta: string | null };

export function useConversaComAjuda(opcoes: OpcoesConversaComAjuda): ConversaComAjuda {
  const o = useRef(opcoes);
  o.current = opcoes;
  const { conta, servidor, q, podeResponder } = opcoes;
  const ativa = !!servidor && !!conta;
  const esperandoConta = !!servidor && !conta;
  const campo = ROTEIRO[q]?.campo ?? null;

  // a pergunta da vez: outra pergunta, ou outra conta, começa aberta (as falas da anterior ficam na
  // conversa; a conta nova não herda o pedido no ar nem a mensagem pendente da anterior). Até o efeito
  // da troca (logo abaixo) gravar o estado novo, a tela já o deriva; depois dele, o estado velho não
  // existe mais: a conta que some por um instante e volta não reencontra o pedido que a geração recusou
  const [bruto, setBruto] = useState<DaPergunta>(() => ({ q, conta, vez: ABERTA, intacta: null }));
  const st: DaPergunta = bruto.q === q && bruto.conta === conta ? bruto : { q, conta, vez: ABERTA, intacta: null };
  const stRef = useRef(st);
  stRef.current = st;
  const mudar = useCallback((parte: Partial<Omit<DaPergunta, "q" | "conta">>) => {
    const novo = { ...stRef.current, q: o.current.q, conta: o.current.conta, ...parte };
    stRef.current = novo;
    setBruto(novo);
  }, []);

  // a conversa de ajuda mora fora do componente (memória da aba, por conta): a versão só pinta de novo
  const [, setVersao] = useState(0);
  const loja = lerLoja(conta);
  const gravar = useCallback((nova: LojaConversa) => {
    gravarLoja(o.current.conta, nova);
    setVersao((v) => v + 1);
  }, []);

  // A falta de IA (`sem_ia`: sem cérebro que leia) desliga a ajuda só enquanto a etapa fica aberta. Para
  // arrumar o cérebro, a pessoa sai da conversa (volta à etapa dele) e, ao reabrir, a ajuda tenta de
  // novo. O teto (com hora para acabar) e o sem_acesso (a conta não é admin) continuam valendo na aba.
  useEffect(() => {
    const l = lerLoja(conta);
    if (l.desligada?.motivo === "sem_ia") gravar({ ...l, desligada: null });
  }, [conta, gravar]);

  // a geração da pergunta da vez: muda com a pergunta, a conta, o `invalidar` e o desmontar. Na troca
  // de pergunta ou de conta, o estado guardado recomeça junto com a geração (A6)
  const geracao = useRef(0);
  const montado = useRef(true);
  const esperas = useRef(new Set<ReturnType<typeof setTimeout>>());
  useLayoutEffect(() => {
    geracao.current += 1;
    // o estado guardado passa a ser o derivado desta renderização (a pergunta aberta)
    if (bruto.q !== q || bruto.conta !== conta) setBruto(stRef.current);
    // só na troca de pergunta ou de conta: o `bruto` é o do instante dela
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, conta]);
  useEffect(() => {
    montado.current = true;
    const lista = esperas.current;
    return () => {
      montado.current = false;
      geracao.current += 1;
      lista.forEach(clearTimeout);
      lista.clear();
    };
  }, []);

  // o aviso da caixa sai quando ela muda, ou sozinho
  const [aviso, setAviso] = useState<string | null>(null);
  const caixaDoAviso = useRef("");
  useEffect(() => {
    if (!aviso) return;
    caixaDoAviso.current = o.current.naCaixa;
    const t = setTimeout(() => setAviso(null), 6000);
    return () => clearTimeout(t);
  }, [aviso]);
  useEffect(() => {
    if (aviso && opcoes.naCaixa !== caixaDoAviso.current) setAviso(null);
  }, [aviso, opcoes.naCaixa]);

  /** A caixa está vazia ou com o mesmo texto: confirmar `texto` (que tira o texto da caixa) não apaga nada dela. */
  const caixaSemOutroTexto = (texto: string): boolean => {
    const naCaixa = normalizarResposta(o.current.naCaixa);
    return !naCaixa || naCaixa === normalizarResposta(texto);
  };

  /** A caixa está vazia ou com o mesmo texto da ação: nenhuma ação apaga o que a pessoa escreveu. */
  const caixaLivre = (texto: string): boolean => {
    if (caixaSemOutroTexto(texto)) return true;
    setAviso(AVISO_TEXTO_NA_CAIXA);
    o.current.focarCaixa();
    return false;
  };

  /** Confirma a resposta (pelo `responder` da tela) e a pergunta seguinte começa aberta. */
  const confirmar = (texto: string, firme: boolean): boolean => {
    const id = o.current.confirmar(texto, firme);
    if (id === null) return false;
    geracao.current += 1;
    setAviso(null);
    mudar({ vez: ABERTA, intacta: null });
    return true;
  };

  /** A ajuda desta pergunta já não passa pela IA: desligada nesta aba ou depois da 6ª troca. */
  const semIa = (l: LojaConversa, c: CampoContexto) => ajudaDesligadaAgora(l) || semTrocas(l, c);

  /** A resposta do servidor chegou, ainda válida: o estado seguinte (tabela 2.2). */
  const tratar = (pedido: TipoPedidoConversa, p: number, m: string | null, c: CampoContexto, lido: LidoNaTela) => {
    let l = lerLoja(o.current.conta);
    if (!lido.ok) {
      const desligar = lido.erro === "sem_acesso" || lido.erro === "teto" || lido.erro === "sem_ia";
      if (desligar) {
        const ate = lido.erro === "teto" ? fimDoTeto(lido.voltaEm) : null;
        l = { ...l, desligada: { motivo: lido.erro as "sem_acesso" | "teto" | "sem_ia", ate } };
      }
      if (pedido === "enviar" && m !== null) {
        gravar(l);
        mudar({ vez: { fase: "pendente", p, m, podeTentar: !semIa(l, c) } });
        return;
      }
      // o explicar que falha mostra a explicação fixa da pergunta (não conta como troca)
      const r = acrescentar(l, c, [{ de: "nina", tipo: "fixa", texto: EXPLICACOES_FIXAS[c] }]);
      gravar(r.loja);
      mudar({ vez: { fase: "ajuda", p, m: null, idFala: null } });
      return;
    }
    if (lido.tipo === "resposta") {
      if (m === null) return;
      // a confirmação tira o texto da caixa: se entrou outro texto nela enquanto a Nina lia, ele não
      // some, e a decisão volta para a pessoa (a mensagem fica pendente, com "Usar como resposta")
      if (!caixaSemOutroTexto(m)) {
        mudar({ vez: { fase: "pendente", p, m, podeTentar: !semIa(l, c) } });
        return;
      }
      confirmar(m, true);
      return;
    }
    const trocas = (l.trocas[c] ?? 0) + 1;
    l = { ...l, trocas: { ...l.trocas, [c]: trocas } };
    const seguir = chegouNaSexta(trocas) ? [{ de: "nina" as const, tipo: "seguir" as const, texto: FRASE_SEGUIR }] : [];
    const g = geracao.current;
    if (lido.tipo === "explicacao") {
      const r = acrescentar(l, c, [{ de: "nina", tipo: "explicacao", texto: lido.fala, p, g, fonte: lido.fonte }, ...seguir]);
      gravar(r.loja);
      mudar({ vez: { fase: "ajuda", p, m: null, idFala: r.ids[0]! } });
      return;
    }
    if (m === null) return;
    // dúvida ou síntese: a mensagem fica como fala da ajuda (sem check) e a Nina responde embaixo
    const comM = acrescentar(l, c, [{ de: "eu", texto: m }]);
    const idM = comM.ids[0]!;
    const sugestao = lido.tipo === "sintese" ? lido.sugestao : lido.sugestao;
    const r = acrescentar(comM.loja, c, [
      { de: "nina", tipo: lido.tipo, texto: lido.fala, ...(sugestao ? { sugestao } : {}), p, g, idM, fonte: lido.fonte },
      ...seguir,
    ]);
    gravar(r.loja);
    const idFala = r.ids[0]!;
    if (lido.tipo === "sintese") mudar({ vez: { fase: "sintese", p, m, idFala, sugestao: lido.sugestao } });
    else mudar({ vez: { fase: "ajuda", p, m, idFala } });
  };

  /** Um pedido ao servidor. A resposta só vale se `(conta, q, p, geracao)` ainda forem os atuais. */
  const pedir = (pedido: TipoPedidoConversa, p: number, m: string | null) => {
    const srv = o.current.servidor;
    const dono = o.current.conta;
    const indice = o.current.q;
    const c = ROTEIRO[indice]?.campo;
    if (!srv || !dono || !c) return;
    const g = geracao.current;
    const epoca = epocaDasConversas();
    let encerrado = false;
    const fim = (lido: LidoNaTela) => {
      if (encerrado) return;
      encerrado = true;
      clearTimeout(prazo);
      esperas.current.delete(prazo);
      const v = stRef.current.vez;
      const valida =
        montado.current &&
        geracao.current === g &&
        o.current.conta === dono &&
        o.current.q === indice &&
        epocaDasConversas() === epoca &&
        "p" in v &&
        v.p === p &&
        vezOcupada(v);
      if (valida) tratar(pedido, p, m, c, lido);
    };
    const prazo = setTimeout(() => fim({ ok: false, erro: "demorou", voltaEm: null }), PRAZO_NAVEGADOR_CONVERSA_MS[pedido]);
    esperas.current.add(prazo);
    const entrada = {
      conta: dono,
      indice,
      pedido,
      texto: pedido === "enviar" ? (m ?? "") : "",
      ajuda: historicoDoPedido(lerLoja(dono).falas[c] ?? []),
      respostas: respostasDoPedido(lerEstadoOnboarding().conversa.respostas),
      geracao: g,
    };
    let promessa: Promise<unknown>;
    try {
      promessa = srv.ajudar(entrada);
    } catch {
      promessa = Promise.reject(new Error("falha"));
    }
    promessa.then(
      (r) => fim(lerNaTela(r, pedido, g)),
      () => fim({ ok: false, erro: "falha", voltaEm: null }),
    );
  };

  /** A pergunta da vez aceita uma ação agora: há ajuda, a vez é da pessoa e nada está no ar. */
  const livre = () =>
    ativa && o.current.podeResponder && !vezOcupada(stRef.current.vez) && !o.current.travado();

  const enviar = (bruta: string) => {
    const c = ROTEIRO[o.current.q]?.campo;
    if (!c || !livre()) return;
    // o texto enviado passa pelos filtros antes de virar bolha, resposta, rascunho ou pedido (5.2)
    const m = cortarLetras(semSegredos(normalizarResposta(bruta)), LIMITE_RESPOSTA_CONTEXTO);
    if (!m.trim()) return;
    o.current.aoMexer();
    const { vez, intacta } = stRef.current;
    let l = lerLoja(o.current.conta);
    // a mensagem que esperava a decisão fica como fala da ajuda
    if (vez.fase === "pendente") l = acrescentar(l, c, [{ de: "eu", texto: vez.m }]).loja;
    // a sugestão posta na caixa pelo "Editar antes", sem mudança, e o texto exato do chip: sem IA
    const chip = o.current.chipAtivo();
    if (
      (intacta !== null && normalizarResposta(intacta) === m) ||
      (chip !== null && normalizarResposta(chip) === m)
    ) {
      gravar(l);
      confirmar(m, false);
      return;
    }
    gravar(l);
    o.current.limparCaixa();
    const p = novoPedido();
    // da 6ª troca em diante (ou com a ajuda desligada): direto para pendente, sem IA
    if (semIa(l, c)) {
      mudar({ vez: { fase: "pendente", p, m, podeTentar: false }, intacta: null });
      return;
    }
    mudar({ vez: { fase: "pensando", p, m }, intacta: null });
    pedir("enviar", p, m);
  };

  const naoEntendi = () => {
    const c = ROTEIRO[o.current.q]?.campo;
    if (!c || !livre()) return;
    o.current.aoMexer();
    const { vez } = stRef.current;
    let l = lerLoja(o.current.conta);
    // a mensagem pendente vira fala da ajuda; o texto de recuperação volta para a caixa vazia (2.3)
    if (vez.fase === "pendente") l = acrescentar(l, c, [{ de: "eu", texto: vez.m }]).loja;
    const recuperar = textoDeRecuperacao(vez);
    if (recuperar && (vez.fase === "pendente" || vez.fase === "sintese") && !o.current.naCaixa.trim()) {
      o.current.porNaCaixa(recuperar);
    }
    l = { ...l, usou: { ...l.usou, [c]: true } };
    const p = novoPedido();
    if (semIa(l, c)) {
      const r = acrescentar(l, c, [{ de: "nina", tipo: "fixa", texto: EXPLICACOES_FIXAS[c] }]);
      gravar(r.loja);
      mudar({ vez: { fase: "ajuda", p, m: null, idFala: null } });
      return;
    }
    gravar(l);
    mudar({ vez: { fase: "explicando", p } });
    pedir("explicar", p, null);
  };

  const vez = st.vez;
  const ocupada = ativa && vezOcupada(vez);
  const acoesDe = ativa && (vez.fase === "ajuda" || vez.fase === "sintese") ? vez.idFala : null;

  /** A ação pertence ao balão do último pedido da pergunta da vez, e nada está no ar. */
  const vale = (fala: FalaAjuda): fala is Extract<FalaAjuda, { de: "nina" }> => {
    const v = stRef.current.vez;
    return (
      fala.de === "nina" &&
      (v.fase === "ajuda" || v.fase === "sintese") &&
      v.idFala === fala.id &&
      fala.g === geracao.current &&
      livre()
    );
  };

  const jaEResposta = (fala: FalaAjuda) => {
    const c = ROTEIRO[o.current.q]?.campo;
    // na síntese, a mensagem que a gerou ("sim") não é resposta: só a resposta montada (2.2)
    if (!c || !vale(fala) || fala.idM === undefined || fala.tipo === "sintese") return;
    const minha = lerLoja(o.current.conta).falas[c]?.find((f) => f.id === fala.idM);
    if (!minha || minha.de !== "eu" || !caixaLivre(minha.texto)) return;
    // a mensagem sai da ajuda: é ela que vira a resposta, com o check
    const antes = lerLoja(o.current.conta);
    gravar(tirarFala(antes, c, minha.id));
    if (!confirmar(minha.texto, false)) gravar(antes);
  };

  const usarSugestao = (fala: FalaAjuda) => {
    if (!vale(fala) || !fala.sugestao || !caixaLivre(fala.sugestao)) return;
    confirmar(fala.sugestao, false);
  };

  const editarAntes = (fala: FalaAjuda) => {
    if (!vale(fala) || !fala.sugestao || !caixaLivre(fala.sugestao)) return;
    mudar({ intacta: fala.sugestao });
    o.current.porNaCaixa(fala.sugestao);
  };

  const tentarDeNovo = () => {
    const v = stRef.current.vez;
    // a tentativa pode virar a resposta (que tira o texto da caixa): com outro texto nela, ela não roda
    if (v.fase !== "pendente" || !v.podeTentar || !livre() || !caixaLivre(v.m)) return;
    o.current.aoMexer();
    const p = novoPedido();
    mudar({ vez: { fase: "pensando", p, m: v.m } });
    pedir("enviar", p, v.m);
  };

  const usarComoResposta = () => {
    const v = stRef.current.vez;
    if (v.fase !== "pendente" || !livre() || !caixaLivre(v.m)) return;
    confirmar(v.m, true);
  };

  const invalidar = useCallback(() => {
    geracao.current += 1;
    mudar({ vez: ABERTA, intacta: null });
  }, [mudar]);

  const desligada = ajudaDesligadaAgora(loja) ? loja.desligada : null;
  return {
    ativa,
    esperandoConta,
    vez: ativa ? vez : ABERTA,
    ocupada,
    falasDe: (c) => (ativa ? (lerLoja(conta).falas[c] ?? []) : []),
    acoesDe: podeResponder ? acoesDe : null,
    usou: ativa && !!campo && !!loja.usou[campo],
    motivoSemIa: desligada ? MOTIVOS[desligada.motivo] : null,
    recuperacao: ativa ? textoDeRecuperacao(vez) : null,
    aviso,
    fecharAviso: () => setAviso(null),
    enviar,
    naoEntendi,
    jaEResposta,
    usarSugestao,
    editarAntes,
    tentarDeNovo,
    usarComoResposta,
    invalidar,
  };
}
