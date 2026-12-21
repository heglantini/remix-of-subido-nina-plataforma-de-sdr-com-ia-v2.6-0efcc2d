// O "Melhorar" num campo de texto (spec, seção 3): a Nina reescreve o
// texto da pessoa, e o texto novo (o "candidato") fica à parte, em prova, até ela escolher. Ele nunca
// passa pelo onChange do campo enquanto está em prova: o hook o mostra no lugar do valor do pai
// (`value={m.mostrar(valor)}`), e o pai, o rascunho da tela e o banco continuam com o texto da pessoa.
// O texto só passa ao pai com o "Manter" ou com uma edição dela sobre o candidato.
//
// Uso, como no ditado: `const m = useMelhorarCampo({ campo: ref, tipo, limite })`, o campo com
// `value={m.mostrar(valor)}`, `onChange={m.aoMudar(onChange)}` e `readOnly={m.somenteLeitura(daTela)}`,
// e a tela põe `<BotaoMelhorar>` e `<LinhaEmProva>` onde couber. O botão só aparece com um
// ProvedorDitado que tenha `melhorar`.
//
//   livre ── Melhorar ──> trabalhando(de) ── resultado ──> em_prova ── Manter / edição ──> livre (no pai)
//                              │                             └─ Voltar / Ctrl+Z ──> livre (nada muda)
//                              └─ Esc, Cancelar, falha ──> de (sem mudar nada)
//   mudança por fora, troca de dono ou de conta, campo desligado ──> livre (o candidato some)
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import { useProvedorDitado } from "@/components/ditado/ProvedorDitado";
import { movimentoReduzido } from "@/components/nina/VooNina";
import type { CampoContexto } from "@/features/onboarding/roteiro";

import { comparar, type Parte } from "./comparar";
import { prazoDoNavegadorMs, type FonteMelhorar, type SaidaMelhorar, type TipoMelhorar } from "./contrato";
import { useGrupoDoCampo, type GrupoDeMelhorar, type MembroGrupo } from "./grupo";
import {
  AVISO_CANCELADO,
  AVISO_MUDOU,
  AVISO_SEGREDO,
  NOTA_SEM_MUDANCA,
  PEDIDO_DE_ESCOLHA,
  ROTULO_EM_PROVA,
  cabeNoMelhorar,
  conferirSaida,
  mesmoTexto,
  temSegredo,
  textoDoErroMelhorar,
} from "./regras";

export type CampoMelhoravel = HTMLTextAreaElement | HTMLInputElement;
export type EstadoMelhorar = "livre" | "trabalhando" | "em_prova";

/** Um texto da Nina: o candidato, a dica, quem respondeu e o que mudou em relação ao texto da pessoa. */
export interface VersaoMelhorada {
  /** A conta (o id de `membros`) do pedido: com outra conta na tela, o candidato não vale. */
  conta: string;
  texto: string;
  dica: string | null;
  fonte: FonteMelhorar;
  partes: Parte[];
}

export interface AvisoMelhorar {
  texto: string;
  /** `falha` interrompe (alerta); `info` só conta o que houve. */
  tom: "falha" | "info";
}

export interface OpcoesMelhorarCampo {
  campo: RefObject<CampoMelhoravel | null>;
  tipo: TipoMelhorar;
  /** O máximo que o botão aceita; o candidato também tem de caber. */
  limite: number;
  /** De quem é o campo (a conversa, o contato, o item): trocar descarta o candidato, sem aviso. */
  chave?: unknown;
  /** Só no `resposta_onboarding`: a chave do campo do Contexto. */
  campoOnboarding?: CampoContexto | undefined;
  /**
   * O campo saiu da tela ou deixou de ser editável sem desmontar o hook (o "Terminar edição" do
   * Contexto, a tela desligando o campo): cancela o trabalho, descarta o candidato e sai do grupo.
   * Vem só da tela; o só leitura que o hook aplica enquanto a Nina trabalha não conta.
   */
  desligado?: boolean | undefined;
  /**
   * O grupo está salvando ou enviando, gravando áudio, ditando neste campo: o botão fica apagado, sem
   * descartar nada.
   */
  ocupado?: boolean | undefined;
  /** A validação do próprio campo (tabela 4.1), sobre o candidato e o texto que foi pedido. */
  validar?: ((candidato: string, origem: string) => boolean) | undefined;
  /** Depois do "Manter", com o candidato (a gaveta do Kanban grava as notas). */
  aoConfirmar?: ((candidato: string) => void) | undefined;
  /** O grupo do formulário; sem ele, o do contexto em volta (GrupoMelhorar), ou o campo sozinho. */
  grupo?: GrupoDeMelhorar | null | undefined;
}

export interface MelhorarDoCampo {
  /** Há quem melhore (ProvedorDitado com `melhorar`): o botão aparece. */
  disponivel: boolean;
  estado: EstadoMelhorar;
  /** O botão apagado: o campo desligado ou o grupo ocupado. */
  apagado: boolean;
  /** O que o campo mostra: o valor do pai, o texto de onde o pedido partiu ou o candidato. */
  mostrar: (valorDoPai: string) => string;
  /**
   * O `readOnly` do campo: travado se a tela trava (`daTela`) ou se a Nina está trabalhando. Declarativo,
   * pelo próprio React: nada se guarda nem se restaura à mão, então a trava da tela nunca se perde.
   */
  somenteLeitura: (daTela?: boolean) => boolean;
  /** O onChange do pai, com a edição da pessoa sobre o candidato tirando o campo da prova. */
  aoMudar: <A extends unknown[]>(onChange: ((...args: A) => void) | undefined) => (...args: A) => void;
  /** A tela mudou o texto sem o onChange (o emoji): em prova, é a edição da pessoa. */
  marcarEdicao: () => void;
  /** O texto que o campo mostra agora tem tamanho para o "Melhorar" (lido no render do botão). */
  podeMelhorar: () => boolean;
  melhorar: () => void;
  manter: () => void;
  voltar: () => void;
  /** Trabalhando: desiste (o Cancelar e o Esc). */
  cancelar: () => void;
  /** A animação acabou (ou não há animação): o texto novo fica em prova. */
  concluir: () => void;
  fecharAviso: () => void;
  /** Com a Nina trabalhando ou um texto em prova, chama a atenção e devolve `true`: a ação não roda. */
  travar: () => boolean;
  /** O candidato em prova (null fora dela). */
  prova: VersaoMelhorada | null;
  /** O texto novo chegou e a animação o está escrevendo. */
  chegada: VersaoMelhorada | null;
  /** O texto de onde o pedido partiu (o que a animação seleciona e apaga). */
  partiu: string;
  aviso: AvisoMelhorar | null;
  /** O que o leitor de tela ouve. */
  anuncio: string;
  /** Muda a cada chamada de atenção: a linha pisca e pede a escolha. */
  atencao: number;
  /** Muda a cada pedido: a animação recomeça. */
  rodada: number;
  /** A cor do texto do campo, lida antes de ele ficar escondido atrás da animação. */
  cor: string;
  campo: RefObject<CampoMelhoravel | null>;
  botao: RefObject<HTMLButtonElement | null>;
  botaoManter: RefObject<HTMLButtonElement | null>;
  botaoCancelar: RefObject<HTMLButtonElement | null>;
}

/** O tempo máximo da animação: se ela não terminar (aba escondida), o texto entra em prova assim mesmo. */
const TEMPO_MAXIMO_ANIMACAO = 4_500;
const TEMPO_AVISO = { falha: 9_000, info: 4_500 } as const;
const AINDA_TRABALHANDO = "A Nina ainda está melhorando o texto. Espere ou cancele.";

type Pedido = {
  id: number;
  /** A conta do pedido: a resposta só vale com a mesma conta na tela. */
  conta: string;
  de: "livre" | "em_prova";
  origem: string;
  prazo: ReturnType<typeof setTimeout> | null;
  seguranca: ReturnType<typeof setTimeout> | null;
};

/** Escreve o valor no elemento sem evento (o React já mostra o mesmo texto). */
function escreverSemEvento(el: CampoMelhoravel, valor: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, valor);
  else el.value = valor;
}

export function useMelhorarCampo({
  campo,
  tipo,
  limite,
  chave,
  campoOnboarding,
  desligado = false,
  ocupado = false,
  validar,
  aoConfirmar,
  grupo: grupoDaTela,
}: OpcoesMelhorarCampo): MelhorarDoCampo {
  const provedor = useProvedorDitado();
  const disponivel = !!provedor?.melhorar;
  // a conta de quem está na tela (o serviço do provedor a leva): é parte da identidade do pedido e do
  // candidato, como a chave do campo
  const conta = provedor?.melhorar?.conta ?? null;
  const grupoEmVolta = useGrupoDoCampo();
  const grupo = grupoDaTela === undefined ? grupoEmVolta : grupoDaTela;

  const [estado, setEstadoReal] = useState<EstadoMelhorar>("livre");
  const [prova, setProvaReal] = useState<VersaoMelhorada | null>(null);
  const [chegada, setChegadaReal] = useState<VersaoMelhorada | null>(null);
  const [partiu, setPartiu] = useState("");
  const [aviso, setAvisoReal] = useState<AvisoMelhorar | null>(null);
  const [anuncio, setAnuncio] = useState("");
  const [atencao, setAtencao] = useState(0);
  const [rodada, setRodada] = useState(0);
  const [cor, setCor] = useState("");
  const botao = useRef<HTMLButtonElement>(null);
  const botaoManter = useRef<HTMLButtonElement>(null);
  const botaoCancelar = useRef<HTMLButtonElement>(null);
  const [dono] = useState(() => ({}));

  // o estado também em refs: os handlers leem o mais novo (o clique duplo, a resposta que chega)
  const estadoRef = useRef(estado);
  const provaRef = useRef(prova);
  const chegadaRef = useRef(chegada);
  const setEstado = useCallback((e: EstadoMelhorar) => {
    estadoRef.current = e;
    setEstadoReal(e);
  }, []);
  const setProva = useCallback((v: VersaoMelhorada | null) => {
    provaRef.current = v;
    setProvaReal(v);
  }, []);
  const setChegada = useCallback((v: VersaoMelhorada | null) => {
    chegadaRef.current = v;
    setChegadaReal(v);
  }, []);

  /** O valor do pai no último render (o `mostrar` o recebe). */
  const ultimoPai = useRef("");
  /** O valor do pai quando o "Melhorar" começou: o texto da pessoa. */
  const base = useRef("");
  const pedido = useRef<Pedido | null>(null);
  const geracao = useRef(0);
  /** O onChange do pai (o "Manter" o chama com o candidato). */
  const onChangeDoPai = useRef<((...args: unknown[]) => void) | undefined>(undefined);
  const focarNoFim = useRef(false);
  /** O texto do campo quando o aviso apareceu: ele some quando a pessoa volta a escrever. */
  const textoDoAviso = useRef("");

  const provedorRef = useRef(provedor);
  provedorRef.current = provedor;
  /** A conta na tela agora (a do último render). */
  const contaAgora = useCallback(() => provedorRef.current?.melhorar?.conta ?? null, []);
  const limiteRef = useRef(limite);
  limiteRef.current = limite;
  const validarRef = useRef(validar);
  validarRef.current = validar;
  const aoConfirmarRef = useRef(aoConfirmar);
  aoConfirmarRef.current = aoConfirmar;
  const desligadoRef = useRef(desligado);
  desligadoRef.current = desligado;
  const ocupadoRef = useRef(ocupado);
  ocupadoRef.current = ocupado;
  const tipoRef = useRef(tipo);
  tipoRef.current = tipo;
  const campoOnboardingRef = useRef(campoOnboarding);
  campoOnboardingRef.current = campoOnboarding;

  const avisar = useCallback((a: AvisoMelhorar | null) => {
    textoDoAviso.current = ultimoPai.current;
    setAvisoReal(a);
  }, []);

  /** O pedido em curso acaba: os relógios param e a vez fica livre. */
  const largarPedido = useCallback(() => {
    const p = pedido.current;
    if (p?.prazo) clearTimeout(p.prazo);
    if (p?.seguranca) clearTimeout(p.seguranca);
    pedido.current = null;
    provedorRef.current?.soltarVez(dono);
  }, [dono]);

  /** Tudo some, sem mudar o texto do pai (nada foi trocado). */
  const descartar = useCallback(
    (avisoDeFora: AvisoMelhorar | null) => {
      largarPedido();
      setEstado("livre");
      setProva(null);
      setChegada(null);
      setAtencao(0);
      avisar(avisoDeFora);
      setAnuncio("");
    },
    [largarPedido, setEstado, setProva, setChegada, avisar],
  );

  const focarCampo = useCallback(() => {
    const el = campo.current;
    if (!el || !el.isConnected) return;
    el.focus({ preventScroll: true });
    const fim = el.value.length;
    try {
      el.setSelectionRange(fim, fim);
    } catch {
      // campo que não tem seleção
    }
  }, [campo]);

  // ---------- o que muda por fora ----------

  // A cada render: a troca de dono ou de conta descarta em silêncio; o valor do pai que mudou por fora
  // durante o trabalho ou a prova descarta com o aviso. A mudança que o próprio hook manda ao pai (o
  // "Manter", a edição) já deixa o campo livre no mesmo render, e não conta. O aviso sai quando a
  // pessoa escreve.
  const chaveRef = useRef(chave);
  const contaRef = useRef(conta);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a cada render, de propósito (o aviso só muda com o pai)
  useLayoutEffect(() => {
    if (!Object.is(chaveRef.current, chave) || contaRef.current !== conta) {
      chaveRef.current = chave;
      contaRef.current = conta;
      if (estadoRef.current !== "livre" || aviso) descartar(null);
      return;
    }
    if (estadoRef.current !== "livre" && ultimoPai.current !== base.current) {
      descartar({ texto: AVISO_MUDOU, tom: "falha" });
      return;
    }
    if (aviso && estadoRef.current === "livre" && ultimoPai.current !== textoDoAviso.current) setAvisoReal(null);
    if (focarNoFim.current) {
      focarNoFim.current = false;
      focarCampo();
    }
  });

  // o aviso sai sozinho depois de um tempo
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAvisoReal(null), TEMPO_AVISO[aviso.tom]);
    return () => clearTimeout(t);
  }, [aviso]);

  // o campo saiu da tela ou foi desligado por ela: o trabalho e a prova acabam (e o campo sai do grupo)
  useEffect(() => {
    if (desligado && estadoRef.current !== "livre") descartar(null);
  }, [desligado, descartar]);

  // ao sair da tela: o pedido acaba (a resposta que chegar depois não acha ninguém) e a vez fica livre
  useEffect(() => () => largarPedido(), [largarPedido]);

  // ---------- trabalhando: o campo escondido atrás da animação, e o Esc ----------
  // (o só leitura vem pelo `somenteLeitura`, na prop do campo)

  useLayoutEffect(() => {
    if (estado !== "trabalhando") return;
    const el = campo.current;
    if (!el) return;
    el.style.setProperty("color", "transparent", "important");
    el.style.setProperty("caret-color", "transparent", "important");
    el.setAttribute("aria-busy", "true");
    return () => {
      el.style.removeProperty("color");
      el.style.removeProperty("caret-color");
      el.removeAttribute("aria-busy");
    };
  }, [estado, campo]);

  // ---------- em prova: o desfazer do teclado é o "Voltar ao meu texto" ----------

  const voltarRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (estado !== "em_prova") return;
    const el: HTMLElement | null = campo.current;
    if (!el) return;
    // o candidato não entrou pela pilha de desfazer do navegador: o desfazer nativo não serve
    const tecla = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "z") {
        ev.preventDefault();
        voltarRef.current();
      }
    };
    const antes = (ev: Event) => {
      if ((ev as InputEvent).inputType === "historyUndo") {
        ev.preventDefault();
        voltarRef.current();
      }
    };
    el.addEventListener("keydown", tecla);
    el.addEventListener("beforeinput", antes);
    return () => {
      el.removeEventListener("keydown", tecla);
      el.removeEventListener("beforeinput", antes);
    };
  }, [estado, campo]);

  // ---------- as ações ----------

  /** O pedido acabou sem texto novo: volta ao estado de onde partiu, com o candidato de antes. */
  const sair = useCallback(
    (p: Pedido, a: AvisoMelhorar) => {
      largarPedido();
      setChegada(null);
      setEstado(p.de);
      if (p.de === "livre") setProva(null);
      avisar(a);
      // a falha é um alerta (a linha já é ouvida); o resto vai pela região de estado
      setAnuncio(a.tom === "falha" ? "" : a.texto);
    },
    [largarPedido, setChegada, setEstado, setProva, avisar],
  );

  const entrarEmProva = useCallback(
    (v: VersaoMelhorada) => {
      largarPedido();
      setProva(v);
      setChegada(null);
      setEstado("em_prova");
      setAnuncio(`${ROTULO_EM_PROVA}. ${PEDIDO_DE_ESCOLHA}.`);
    },
    [largarPedido, setProva, setChegada, setEstado],
  );

  const concluir = useCallback(() => {
    const p = pedido.current;
    const v = chegadaRef.current;
    if (!p || !v || estadoRef.current !== "trabalhando") return;
    entrarEmProva(v);
  }, [entrarEmProva]);

  /** A resposta do servidor (ou o prazo vencido): só vale a do pedido em curso. */
  const responder = useCallback(
    (id: number, r: SaidaMelhorar | null) => {
      const p = pedido.current;
      if (!p || p.id !== id || p.conta !== contaAgora() || estadoRef.current !== "trabalhando" || chegadaRef.current)
        return;
      if (p.prazo) clearTimeout(p.prazo);
      p.prazo = null;
      const c = conferirSaida(r, {
        geracao: id,
        limite: limiteRef.current,
        origem: p.origem,
        validar: validarRef.current,
      });
      if (!c.ok) return sair(p, { texto: textoDoErroMelhorar(c.erro), tom: "falha" });
      if (mesmoTexto(c.candidato.texto, p.origem)) return sair(p, { texto: NOTA_SEM_MUDANCA, tom: "info" });
      const v: VersaoMelhorada = { ...c.candidato, conta: p.conta, partes: comparar(base.current, c.candidato.texto) };
      if (movimentoReduzido()) return entrarEmProva(v);
      // a animação escreve o texto novo à vista e chama `concluir` no fim
      setChegada(v);
      p.seguranca = setTimeout(concluir, TEMPO_MAXIMO_ANIMACAO);
    },
    [sair, entrarEmProva, setChegada, concluir, contaAgora],
  );

  const cancelar = useCallback(
    (porOutro = false) => {
      const p = pedido.current;
      if (!p || estadoRef.current !== "trabalhando") return;
      sair(p, { texto: AVISO_CANCELADO, tom: "info" });
      if (!porOutro) focarNoFim.current = true;
    },
    [sair],
  );
  const cancelarRef = useRef(cancelar);
  cancelarRef.current = cancelar;

  const melhorar = useCallback(() => {
    const servico = provedorRef.current?.melhorar;
    const est = estadoRef.current;
    const el = campo.current;
    if (!servico || !el || el.disabled || est === "trabalhando" || desligadoRef.current || ocupadoRef.current) return;
    const atual = provaRef.current;
    const origem = est === "em_prova" && atual ? atual.texto : ultimoPai.current;
    if (!cabeNoMelhorar(origem, limiteRef.current)) return;
    if (temSegredo(origem)) {
      avisar({ texto: AVISO_SEGREDO, tom: "falha" });
      setAnuncio("");
      return;
    }
    // a base é o texto da pessoa: um 2º "Melhorar" parte do candidato, mas a base não muda
    if (est === "livre") base.current = ultimoPai.current;
    const id = ++geracao.current;
    const p: Pedido = { id, conta: servico.conta, de: est, origem, prazo: null, seguranca: null };
    pedido.current = p;
    p.prazo = setTimeout(() => responder(id, { ok: false, erro: "demorou", geracao: id }), prazoDoNavegadorMs(origem));
    setCor(getComputedStyle(el).color);
    setPartiu(origem);
    setChegada(null);
    setRodada((n) => n + 1);
    setAtencao(0);
    avisar(null);
    setEstado("trabalhando");
    setAnuncio("A Nina está melhorando o texto. Esc cancela.");
    // uma operação por vez na aba: o ditado ou o "Melhorar" de outro campo para
    provedorRef.current?.tomarVez(dono, () => cancelarRef.current(true));
    const co = campoOnboardingRef.current;
    let resposta: Promise<SaidaMelhorar>;
    try {
      resposta = servico.melhorarTexto({
        conta: servico.conta,
        tipo: tipoRef.current,
        texto: origem,
        limite: limiteRef.current,
        ...(co ? { campo: co } : {}),
        geracao: id,
      });
    } catch {
      resposta = Promise.reject(new Error("melhorar"));
    }
    resposta.then(
      (r) => responder(id, r),
      () => responder(id, null),
    );
  }, [campo, dono, avisar, setChegada, setEstado, responder]);

  const manter = useCallback(() => {
    const v = provaRef.current;
    if (estadoRef.current !== "em_prova" || !v || v.conta !== contaAgora()) return;
    const el = campo.current;
    setEstado("livre");
    setProva(null);
    setAtencao(0);
    if (el) {
      if (el.value !== v.texto) escreverSemEvento(el, v.texto);
      // o onChange do pai, como se a pessoa tivesse escrito o texto (o mesmo evento que o campo daria)
      onChangeDoPai.current?.({ target: el, currentTarget: el, type: "change" });
    }
    aoConfirmarRef.current?.(v.texto);
    setAnuncio("O texto da Nina ficou.");
    focarCampo();
  }, [campo, setEstado, setProva, focarCampo, contaAgora]);

  const voltar = useCallback(() => {
    if (estadoRef.current !== "em_prova") return;
    setEstado("livre");
    setProva(null);
    setAtencao(0);
    setAnuncio("Seu texto voltou.");
    // o campo volta a mostrar o valor do pai no próximo render; o foco vai depois dele
    focarNoFim.current = true;
  }, [setEstado, setProva]);
  voltarRef.current = voltar;

  const marcarEdicao = useCallback(() => {
    if (estadoRef.current !== "em_prova") return;
    setEstado("livre");
    setProva(null);
    setAtencao(0);
    setAnuncio("");
  }, [setEstado, setProva]);

  const aoMudar = useCallback(
    <A extends unknown[]>(onChange: ((...args: A) => void) | undefined) => {
      onChangeDoPai.current = onChange as ((...args: unknown[]) => void) | undefined;
      return (...args: A) => {
        // trabalhando, o campo é só de leitura: nada passa ao pai
        if (estadoRef.current === "trabalhando") return;
        // em prova, a edição da pessoa sobre o candidato é a escolha: o texto passa a ser dela
        if (estadoRef.current === "em_prova") marcarEdicao();
        onChange?.(...args);
      };
    },
    [marcarEdicao],
  );

  const fecharAviso = useCallback(() => {
    setAvisoReal(null);
    focarCampo();
  }, [focarCampo]);

  // ---------- o grupo ----------

  const chamarAtencao = useCallback(() => {
    const est = estadoRef.current;
    if (est === "livre") return;
    setAtencao((n) => n + 1);
    const dito = est === "em_prova" ? PEDIDO_DE_ESCOLHA : AINDA_TRABALHANDO;
    // o mesmo aviso duas vezes seguidas: o espaço no fim faz o leitor de tela ouvir de novo
    setAnuncio((a) => (a === dito ? `${dito}\u00a0` : dito));
    (est === "em_prova" ? botaoManter : botaoCancelar).current?.focus();
  }, []);

  const membro = useMemo<MembroGrupo>(
    () => ({
      pendente: () => !desligadoRef.current && estadoRef.current !== "livre",
      chamarAtencao,
    }),
    [chamarAtencao],
  );
  useEffect(() => (grupo ? grupo.entrar(membro) : undefined), [grupo, membro]);

  const travar = useCallback(() => {
    if (!membro.pendente()) return false;
    chamarAtencao();
    return true;
  }, [membro, chamarAtencao]);

  // ---------- o Esc, só enquanto a Nina trabalha (em prova, ele fica com a tela) ----------

  useEffect(() => {
    if (estado !== "trabalhando") return;
    const tecla = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.isComposing) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      cancelarRef.current();
    };
    window.addEventListener("keydown", tecla, true);
    return () => window.removeEventListener("keydown", tecla, true);
  }, [estado]);

  const mostrar = (valorDoPai: string): string => {
    ultimoPai.current = valorDoPai;
    // o texto da Nina só aparece para a conta que o pediu (a troca de conta o descarta logo depois)
    if (estado === "em_prova" && prova) return prova.conta === conta ? prova.texto : valorDoPai;
    if (estado === "trabalhando") return chegada ? (chegada.conta === conta ? chegada.texto : valorDoPai) : partiu;
    return valorDoPai;
  };

  const somenteLeitura = (daTela?: boolean): boolean => !!daTela || estado === "trabalhando";

  const podeMelhorar = () => {
    if (!disponivel || desligadoRef.current || ocupadoRef.current || estadoRef.current === "trabalhando") return false;
    const atual = provaRef.current;
    const texto = estadoRef.current === "em_prova" && atual ? atual.texto : ultimoPai.current;
    return cabeNoMelhorar(texto, limiteRef.current);
  };

  return {
    disponivel,
    estado,
    apagado: desligado || ocupado,
    mostrar,
    somenteLeitura,
    aoMudar,
    marcarEdicao,
    podeMelhorar,
    melhorar,
    manter,
    voltar,
    cancelar: () => cancelar(),
    concluir,
    fecharAviso,
    travar,
    prova,
    chegada,
    partiu,
    aviso,
    anuncio,
    atencao,
    rodada,
    cor,
    campo,
    botao,
    botaoManter,
    botaoCancelar,
  };
}
