import { CircleAlert, Phone, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useGrupoDoCampo } from "@/components/melhorar";
import { AreaTexto, Botao, Giro } from "@/components/subido";
import type { Classes } from "@/components/subido/cx";
import { textoDaRecusa } from "@/features/mensageria/telefone/mensagens";
import { discavelDoPedido } from "@/features/mensageria/telefone/numero";
import type {
  EstadoLigarTelefone,
  FalhaLigarTelefone,
  MotivoRecusaTelefone,
  NumeroDoContato,
  TelefoneIndisponivel,
} from "@/features/mensageria/telefone/tipos";

import type { LeituraAgentesSaida } from "../dados/ligarSaida";
import {
  prontoNoTelefone as prontoNoCanal,
  semGemeoNoTelefone,
  textoIndisponivel,
  useAgentesNosCanais,
  useLigarTelefone,
  type ResultadoLigarTela,
} from "../dados/telefone";
import { SeloUso } from "../ligacoes/pecas";
import {
  TEXTO_LIGAR_TELEFONE as T,
  TEXTO_LINHA,
  TEXTO_RECUSA_COMPLETA,
} from "../ligacoes/textos-telefone";
import estilosJanela from "./BotaoLigar.module.css";
import {
  MAX_OBJETIVO_LIGACAO,
  objetivoDoPedido,
  objetivoPassou,
  tamanhoObjetivo,
  textoFalhaSaida,
} from "./ligar";
import estilos from "./LigarTelefone.module.css";
import type { TentativaTelefone } from "./tentativasTelefone";

const s = estilosJanela as Classes<
  | "lgrCorpo"
  | "lgrEstado"
  | "lgrEstadoIcone"
  | "lgrEstadoTexto"
  | "lgrTexto"
  | "lgrDetalhe"
  | "lgrGrupo"
  | "lgrLegenda"
  | "lgrOpcoes"
  | "lgrOpcao"
  | "lgrOpcaoTexto"
  | "lgrOpcaoNome"
  | "lgrOpcaoLinha"
  | "lgrOpcaoMotivo"
  | "lgrDica"
  | "lgrConta"
  | "lgrFalha"
  | "lgrPe"
  | "lgrPeAcoes"
  | "lgrLendo"
>;
const lt = estilos as Classes<"ltNumero" | "ltPara" | "ltConfirma" | "ltConfirmaAcoes" | "ltAviso">;

/**
 * Os motivos que são de um número só (o `motivo` do estado lido é do número padrão, e estes não
 * passam para os outros números do contato; o servidor confere de novo ao ligar).
 */
const MOTIVOS_DO_NUMERO: ReadonlySet<MotivoRecusaTelefone> = new Set([
  "numero_invalido",
  "fora_do_brasil",
  "nao_ligar",
  "numero_nao_e_do_contato",
  "fora_do_teste",
  "limite_tentativas_contato",
]);

/** Os motivos gerais que vêm antes do bloqueio do número (a linha fora do ar, as saídas desligadas). */
const GERAIS_PRIMEIRO: ReadonlySet<MotivoRecusaTelefone> = new Set([
  "sem_linha",
  "saida_desligada",
]);

/**
 * O texto de um motivo, legível para quem vai agir: o número da ficha que a linha não disca diz que
 * é para corrigir na ficha (Y2 e Y10).
 */
function textoDoMotivo(m: MotivoRecusaTelefone, texto: string): string {
  // o servidor pode passar a dizer o mesmo (Y10): a frase não se repete
  return m === "numero_invalido" && !texto.includes(T.corrijaNaFicha)
    ? `${texto} ${T.corrijaNaFicha}`
    : texto;
}

/**
 * A frase de uma resposta que não deu certo no Ligar, no Marcar ou no Liberar: a do servidor (o
 * número fora do formato com o "corrija na ficha"; o `argumento_invalido` do banco é o mesmo caso) ou
 * a da indisponibilidade, com o motivo (P3-1).
 */
export function textoDaFalhaTelefone(
  r: FalhaLigarTelefone | { ok: false; erro: string; mensagem: string } | TelefoneIndisponivel,
): string {
  if (!("erro" in r)) return textoIndisponivel(r);
  if (r.erro === "numero_invalido" || r.erro === "argumento_invalido")
    return textoDoMotivo("numero_invalido", r.mensagem);
  // P3-24: a recusa na hora com o texto completo de hoje (a ligação em andamento, os limites)
  return (TEXTO_RECUSA_COMPLETA as Partial<Record<string, string>>)[r.erro] ?? r.mensagem;
}

/** A chave de um número no seletor: a forma discável, ou o valor gravado quando não dá para discar. */
const chaveDe = (n: NumeroDoContato) => n.discavel ?? n.valor;

/**
 * O número que o "Liberar" manda: a forma canônica, só dígitos, que é como o "não ligar" fica
 * gravado e a única que o servidor aceita (liberarNumeroLogica). O discável tem o "+" e era recusado
 * como número inválido (v2.1, item 3). Sem forma canônica, vai o valor gravado, e a recusa aparece.
 */
export function numeroParaLiberar(n: Pick<NumeroDoContato, "discavel" | "valor">): string {
  const d = discavelDoPedido(n.discavel ?? n.valor);
  return d.ok ? d.digitos : n.valor;
}

/**
 * O número que a janela marca ao abrir: o primeiro discável sem "não ligar"; senão, o primeiro
 * discável (para mostrar por que não dá e, ao admin, o "Liberar"); senão, nenhum.
 */
export function numeroPadrao(numeros: readonly NumeroDoContato[]): NumeroDoContato | null {
  return numeros.find((n) => n.discavel && !n.oposicao) ?? numeros.find((n) => n.discavel) ?? null;
}

/** O que impede só este número (P3-7): o `bloqueio` lido, ou o formato e o "não ligar" dele. */
function bloqueioDe(n: NumeroDoContato): MotivoRecusaTelefone | null {
  return n.bloqueio ?? n.motivo ?? (n.oposicao ? "nao_ligar" : null);
}

/**
 * O que impede ligar para o número escolhido (seção 11.2, P3-7), com o texto pronto, na ordem do
 * servidor: a linha fora do ar e as saídas desligadas; o bloqueio do próprio número (formato, fora do
 * Brasil, "não ligar"); o motivo geral (o limite da linha, o horário). O `motivo` do estado lido é do
 * número padrão: o que ele trouxer além disso vale para ele, e para os outros só quando não é de um
 * número (a ligação em andamento, o contato anterior). O servidor confere tudo de novo ao ligar.
 * O texto (P3-20 e P3-24): o motivo de um número sai dos dados dele (a data e a origem do "não
 * ligar" do número escolhido); o texto do servidor só vale para o número padrão ou para o motivo
 * geral; a ligação em andamento e os limites da conta levam o texto completo de hoje. P3-33: o
 * número de tentativas só sai da leitura que bloqueou (o texto da própria prévia, no número
 * padrão); sem ele na mesma leitura (o número secundário), a frase genérica, e nunca o limite de
 * outra leitura (a da linha, que pode estar velha).
 */
export function motivoDoNumero(
  e: EstadoLigarTelefone,
  n: NumeroDoContato | null,
): { motivo: MotivoRecusaTelefone; texto: string } | null {
  const dados = { horario: e.horario, teto: e.hoje.teto };
  const padrao = e.numeros.find((x) => x.discavel) ?? null;
  const ehPadrao = !n || (padrao !== null && chaveDe(padrao) === chaveDe(n));
  const comTexto = (m: MotivoRecusaTelefone, d: Parameters<typeof textoDaRecusa>[1] = dados) => {
    const doServidor =
      e.motivo === m && e.texto && (ehPadrao || !MOTIVOS_DO_NUMERO.has(m)) ? e.texto : null;
    return {
      motivo: m,
      texto: textoDoMotivo(m, TEXTO_RECUSA_COMPLETA[m] ?? doServidor ?? textoDaRecusa(m, d)),
    };
  };
  const geral = e.motivoGeral ?? null;
  if (geral && GERAIS_PRIMEIRO.has(geral)) return comTexto(geral);
  if (!n) return comTexto(e.motivo ?? "sem_numero");
  const proprio = bloqueioDe(n);
  if (proprio) return comTexto(proprio, { ...dados, oposicao: n.oposicao });
  if (geral) return comTexto(geral);
  if (!e.motivo) return null;
  if (!ehPadrao && MOTIVOS_DO_NUMERO.has(e.motivo)) return null;
  return comTexto(e.motivo);
}

/** O agente marcado ao abrir o canal: o Ativo, senão o que atende, senão o primeiro. */
export function agentePadraoTelefone(
  agentes: readonly { id: string; uso: string; atende: boolean }[],
): string | null {
  return (
    (agentes.find((a) => a.uso === "ligar") ?? agentes.find((a) => a.atende) ?? agentes[0])?.id ??
    null
  );
}

/**
 * Os motivos que passam sozinhos (a hora, o limite do dia, a ligação que termina): o bloqueio tem
 * o "Conferir de novo", que relê sem fechar a janela (P3-2).
 */
const MOTIVOS_QUE_PASSAM: ReadonlySet<MotivoRecusaTelefone> = new Set([
  "fora_do_horario",
  "ligacao_em_andamento",
  "limite_simultaneas",
  "limite_por_dia",
  "limite_por_contato",
  "limite_da_linha",
  "limite_tentativas_contato",
]);

export type { TentativaTelefone } from "./tentativasTelefone";

/** A chave do destino de uma tentativa. */
const chaveTentativa = (conversaId: string, numero: string) => `${conversaId}|${numero}`;

/** A resposta de um pedido de ligação, com a abertura e o destino em que ele saiu. */
export interface RespostaLigarTelefone {
  abertura: number;
  chave: string;
  /** O nome do lead do pedido (o aviso fala dele, mesmo com outra conversa aberta). */
  nome: string;
  resultado: ResultadoLigarTela;
}

/** O texto curto do número no seletor, quando ele não serve (o bloqueio de cada número, P3-7). */
function motivoNoSeletor(n: NumeroDoContato): string | null {
  const b = bloqueioDe(n);
  if (b === "fora_do_brasil") return T.foraDoBrasil;
  if (b === "numero_invalido") return T.invalido;
  if (b === "nao_ligar") return T.bloqueado;
  return b ? textoDaRecusa(b) : null;
}

type Confirmando = { tipo: "marcar" | "liberar"; numero: NumeroDoContato } | null;

interface Props {
  conversaId: string;
  /** O nome do lead ("Ligando para Juliana…"). */
  nome: string;
  aberto: boolean;
  /** O número desta abertura da janela (o BotaoLigar conta): a resposta de outra não mexe nesta. */
  abertura: number;
  /** A lista de agentes da janela (a mesma do WhatsApp). */
  agentes: LeituraAgentesSaida;
  /** O objetivo é o mesmo nos dois canais: trocar de canal não o apaga. */
  objetivo: string;
  aoMudarObjetivo: (v: string) => void;
  /** O prefixo dos ids da janela (useId do BotaoLigar). */
  base: string;
  /** As tentativas de cada destino (guardadas no BotaoLigar, que vive mais que este painel). */
  tentativas: Readonly<Record<string, TentativaTelefone>>;
  aoTentativa: (chave: string, t: TentativaTelefone | null) => void;
  /** A resposta do pedido: o BotaoLigar fecha a janela só se ela ainda for a mesma abertura. */
  aoLigou: (r: RespostaLigarTelefone) => void;
}

/**
 * O canal "Por telefone" da janela do Ligar (spec, seção 11.2): o corpo e o pé.
 * - O número: "Para +55 ..." ou, com mais de um, o seletor (cada número diz se está bloqueado); ao
 *   lado, o "Marcar este número como não ligar", para qualquer membro ativo, com confirmação.
 * - O que impede ligar, de relance, com o texto do motivo; no "não ligar", o admin vê o "Liberar
 *   este número", com confirmação; o motivo que passa sozinho (a hora, o limite) tem o "Conferir de
 *   novo".
 * - Quem liga e o objetivo, como no WhatsApp. O agente sem o gêmeo no telefone (o canal "ausente"
 *   na leitura dos canais) diz que não está pronto e não liga; o padrão escolhe um que esteja. O
 *   servidor confere de novo ao ligar (a recusa `agente_indisponivel` vem com o texto).
 * - O pé: o "Ligar por telefone", desabilitado com o motivo, e a falha da última tentativa.
 * Só disca com uma leitura válida do destino de agora (P3-2 da revisão do Sol no PR 3): depois de
 * marcar, liberar ou de uma recusa, a janela relê antes; a leitura que falha e o canal que some
 * valem mais que o estado anterior. A tentativa pendente ou incerta fica presa ao destino (P3-3).
 * As confirmações ficam dentro da janela, com o foco no Cancelar; o Esc em qualquer ponto da janela
 * cancela a confirmação antes de fechar a janela, e nada disca com uma confirmação aberta (P3-10).
 */
export function PainelTelefone({
  conversaId,
  nome,
  aberto,
  abertura,
  agentes: lista,
  objetivo,
  aoMudarObjetivo,
  base,
  tentativas,
  aoTentativa,
  aoLigou,
}: Props) {
  const controle = useLigarTelefone(conversaId, aberto);
  const { estado, agindo } = controle;
  // o grupo do "Melhorar" da janela (BotaoLigar): com o objetivo em prova, o Ligar pede a escolha antes
  const grupoMelhorar = useGrupoDoCampo();
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const [marcado, setMarcado] = useState<string | null | undefined>(undefined);
  const [confirmando, setConfirmando] = useState<Confirmando>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const caixaNumero = useRef<HTMLDivElement>(null);
  const cancelar = useRef<HTMLButtonElement>(null);
  const agindoRef = useRef(agindo);
  agindoRef.current = agindo;

  // trocar de conversa começa do zero
  useEffect(() => {
    setEscolhido(null);
    setMarcado(undefined);
    setConfirmando(null);
    setAviso(null);
    setFalha(null);
  }, [conversaId]);

  const fecharConfirmacao = () => {
    setConfirmando(null);
    setTimeout(() => caixaNumero.current?.focus({ preventScroll: true }), 0);
  };
  const fecharRef = useRef(fecharConfirmacao);
  fecharRef.current = fecharConfirmacao;

  // a confirmação abre com o foco no Cancelar (a ação que não muda nada)
  useEffect(() => {
    if (confirmando) cancelar.current?.focus({ preventScroll: true });
  }, [confirmando]);

  // Com a confirmação aberta, o Esc em qualquer ponto da janela (mesmo depois de um Tab para fora
  // dela) só a cancela: o ouvinte de captura chega antes do Esc que fecha a janela (BotaoLigar).
  useEffect(() => {
    if (!confirmando) return;
    const tecla = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.defaultPrevented) return;
      const janela = document.getElementById(`${base}-painel`);
      const alvo = ev.target instanceof Node ? ev.target : null;
      if (!janela || !alvo || !(janela.contains(alvo) || alvo === document.body)) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (agindoRef.current === null) fecharRef.current();
    };
    document.addEventListener("keydown", tecla, true);
    return () => document.removeEventListener("keydown", tecla, true);
  }, [confirmando, base]);

  const numeros = estado?.numeros ?? [];
  const numero =
    numeros.find((n) => chaveDe(n) === escolhido) ??
    (escolhido === null ? numeroPadrao(numeros) : null);
  const bloqueio = estado ? motivoDoNumero(estado, numero) : null;
  const agentes = lista.agentes ?? [];
  // os agentes sem o gêmeo no telefone (desvio 3 do PR 3): o servidor recusaria a ligação deles.
  // P3-16: a prontidão tem de estar lida (lendo ou com a leitura falha, nada liga; a falha tem o
  // Tentar de novo). P3-26: a lista posta em dúvida (invalidada, relendo) ainda não vale
  const canais = useAgentesNosCanais(aberto);
  const prontidao: "lendo" | "falhou" | "lida" = canais.erro
    ? "falhou"
    : canais.lida && !canais.invalidada
      ? "lida"
      : "lendo";
  // P3-34: sem o gêmeo comprovado ("ausente", ou o "erro" sem prova), o agente não é oferecido
  const semTelefone = new Set(
    (canais.lista ?? []).filter(semGemeoNoTelefone).map((a) => a.agenteId),
  );
  // P3-26: pronto no telefone é o agente com o registro do canal na leitura e o gêmeo que existe; a
  // lista nula (a telefonia indisponível), o agente omitido e o estado desconhecido não ligam
  const prontoNoTelefone = (id: string) =>
    prontoNoCanal(canais.lista?.find((a) => a.agenteId === id));
  const prontos = agentes.filter((a) => prontoNoTelefone(a.id));
  // sem escolha da pessoa, o padrão segue a leitura dos canais quando ela chega
  const agenteMarcado =
    marcado === undefined ? agentePadraoTelefone(prontos.length > 0 ? prontos : agentes) : marcado;
  const agente = agentes.find((a) => a.id === agenteMarcado) ?? null;
  const agenteSemTelefone = !!agente && semTelefone.has(agente.id);
  // lida, sem o registro do escolhido: não se sabe se ele está pronto, e o Tentar de novo relê
  const agenteSemRegistro =
    prontidao === "lida" && !!agente && !agenteSemTelefone && !prontoNoTelefone(agente.id);
  const idAgente = `${base}-tel-agente-motivo`;
  const passou = objetivoPassou(objetivo);
  const tamanho = tamanhoObjetivo(objetivo);
  const idBloqueio = `${base}-tel-bloqueio`;

  // a tentativa do destino escolhido (presa a ele, e não a este painel)
  const chave = numero?.discavel ? chaveTentativa(conversaId, numero.discavel) : null;
  const tentativa = chave ? (tentativas[chave] ?? null) : null;
  const pendente = tentativa?.estado === "pendente";
  // a incerta se solta com uma leitura válida feita depois dela que mostre o número livre
  const lidaDepois =
    (tentativa?.estado === "incerta" || tentativa?.estado === "ligou") &&
    controle.valido &&
    controle.lidoEm > tentativa.desde;
  const soltou = tentativa?.estado === "incerta" && lidaDepois && !bloqueio;
  const incerta = tentativa?.estado === "incerta" && tentativa.ate > Date.now() && !soltou;
  // P3-15: a que acabou de sair se solta com uma leitura feita depois da resposta (ela mostra a
  // ligação em andamento); a prévia de antes, mesmo livre, não solta o destino
  const soltouLigou = tentativa?.estado === "ligou" && (lidaDepois || tentativa.ate <= Date.now());
  const esperaLeitura = tentativa?.estado === "ligou" && !soltouLigou;
  useEffect(() => {
    if (chave && (soltou || soltouLigou)) aoTentativa(chave, null);
  }, [chave, soltou, soltouLigou, aoTentativa]);
  // a resposta chegou com a janela aberta numa leitura de antes: relê na hora (uma vez por resposta)
  const relerRef = useRef(controle.ler);
  relerRef.current = controle.ler;
  // P3-31: a resposta mais recente desta conversa vale também com a prévia ainda em voo, quando o
  // número escolhido ainda não é conhecido (a tentativa mora no destino)
  const agoraMs = Date.now();
  const daConversa = chaveTentativa(conversaId, "");
  const ultimaSaida = Object.entries(tentativas).reduce(
    (m, [k, t]) =>
      k.startsWith(daConversa) && t.estado === "ligou" && t.ate > agoraMs
        ? Math.max(m, t.desde)
        : m,
    0,
  );
  const desdeLigou = Math.max(esperaLeitura ? tentativa.desde : 0, ultimaSaida);
  const lidoAntes = controle.lidoEm > 0 && controle.lidoEm <= desdeLigou;
  // a leitura em voo que começou antes da resposta também não fala dela; a que começou depois
  // basta (só a geração mais recente vale, e a nova troca a de antes)
  const lendoAntes = controle.lendoDesde > 0 && controle.lendoDesde <= desdeLigou;
  const lendoDepois = controle.lendoDesde > desdeLigou;
  const relerAgora = !!desdeLigou && !lendoDepois && (lidoAntes || lendoAntes);
  // uma vez por resposta: a releitura que falha não relê sem fim (a falha tem o Tentar de novo)
  const relidoPara = useRef(0);
  useEffect(() => {
    if (!aberto || !relerAgora || relidoPara.current === desdeLigou) return;
    relidoPara.current = desdeLigou;
    relerRef.current();
  }, [aberto, relerAgora, desdeLigou]);
  const falhaDoPedido =
    tentativa?.estado === "falhou" && tentativa.abertura === abertura ? tentativa.mensagem : null;
  const ligando = agindo === "ligando" || pendente;
  const ocupado = agindo !== null || pendente;
  // o que vale mais que o estado anterior: o canal que sumiu e a leitura que falhou
  const semCanal = !!controle.indisponivel;
  const leituraFalhou = !semCanal && !!controle.falha && !controle.lendo;
  const reconferindo = !!estado && !controle.valido && !semCanal && !leituraFalhou;
  const podeLigar =
    !!estado &&
    controle.valido &&
    !semCanal &&
    !leituraFalhou &&
    !ocupado &&
    !confirmando &&
    !incerta &&
    !esperaLeitura &&
    prontidao === "lida" &&
    !!numero?.discavel &&
    !!agente &&
    prontoNoTelefone(agente.id) &&
    !passou &&
    !bloqueio;

  const ligar = async () => {
    if (grupoMelhorar?.travar()) return;
    if (!podeLigar || !numero?.discavel || !agente || !chave) return;
    setFalha(null);
    setAviso(null);
    const pedido = {
      numero: numero.discavel,
      agenteId: agente.id,
      ...(objetivoDoPedido(objetivo) ? { objetivo: objetivoDoPedido(objetivo)! } : {}),
    };
    // a abertura, o destino e o nome do pedido: a resposta é dele, mesmo que a janela mude
    const daAbertura = abertura;
    const doNome = nome;
    aoTentativa(chave, { estado: "pendente", abertura: daAbertura });
    const r = await controle.ligar(pedido);
    aoLigou({ abertura: daAbertura, chave, nome: doNome, resultado: r });
  };

  const executar = async () => {
    if (!confirmando) return;
    // com o objetivo em prova no "Melhorar", a gravação (que desliga o campo) pede a escolha antes
    if (grupoMelhorar?.travar()) return;
    const { tipo, numero: n } = confirmando;
    setAviso(null);
    setFalha(null);
    if (tipo === "marcar") {
      const r = await controle.marcar(n.discavel ?? n.valor);
      if (r.ok) setAviso(r.resultado === "ja_marcada" ? T.jaMarcado : T.marcado);
      else setFalha(textoDaFalhaTelefone(r));
    } else {
      const r = await controle.liberar(numeroParaLiberar(n));
      if (r.ok) setAviso(r.resultado === "sem_oposicao" ? T.semLiberar : T.liberado);
      else setFalha(textoDaFalhaTelefone(r));
    }
    fecharConfirmacao();
  };

  // a recusa do pedido desta abertura some quando a pessoa muda o agente
  const limparFalhaDoPedido = () => {
    if (chave && tentativa?.estado === "falhou") aoTentativa(chave, null);
  };

  const falhaVista = falha ?? (incerta && tentativa ? tentativa.mensagem : falhaDoPedido);

  let corpo;
  if (semCanal) {
    corpo = (
      <p className={s.lgrFalha} role="alert" data-lgr-tel-sem-canal="">
        <CircleAlert size={16} aria-hidden="true" />
        {controle.indisponivel ? textoIndisponivel(controle.indisponivel) : null}
      </p>
    );
  } else if (leituraFalhou && controle.falha) {
    corpo = (
      <div className={s.lgrEstado} data-tom="atencao" data-lgr-tel-leitura="falhou">
        <span className={s.lgrEstadoIcone} aria-hidden="true">
          <CircleAlert size={18} strokeWidth={2} />
        </span>
        <div className={s.lgrEstadoTexto}>
          <p className={s.lgrFalha} role="alert">
            {controle.falha.mensagem}
          </p>
          <div>
            <Botao variante="contorno" tamanho="compacto" onClick={controle.ler}>
              {TEXTO_LINHA.tentarDeNovo}
            </Botao>
          </div>
        </div>
      </div>
    );
  } else if (!estado) {
    corpo = (
      <div className={s.lgrLendo}>
        <Giro tamanho={16} />
        <span>{T.conferindo}</span>
      </div>
    );
  } else {
    const podeMarcar = !!numero?.discavel && !numero.oposicao;
    const podeLiberar = estado.podeLiberar && !!numero?.oposicao;
    const passa = !!bloqueio && MOTIVOS_QUE_PASSAM.has(bloqueio.motivo);
    corpo = (
      <>
        <div ref={caixaNumero} tabIndex={-1} className={lt.ltNumero} data-lgr-tel-numero="">
          {numeros.length > 1 ? (
            <fieldset className={s.lgrGrupo} data-lgr-numeros="">
              <legend className={s.lgrLegenda}>{T.escolherNumero}</legend>
              <div className={s.lgrOpcoes}>
                {numeros.map((n) => {
                  const k = chaveDe(n);
                  const motivo = motivoNoSeletor(n);
                  const idMotivo = `${base}-tel-num-${k.replace(/\W/g, "")}`;
                  return (
                    <label
                      key={k}
                      className={s.lgrOpcao}
                      data-lgr-numero={k}
                      data-bloqueado={motivo ? "" : undefined}
                    >
                      <input
                        type="radio"
                        name={`${base}-tel-numero`}
                        value={k}
                        checked={numero !== null && chaveDe(numero) === k}
                        disabled={!n.discavel || ocupado}
                        aria-describedby={motivo ? idMotivo : undefined}
                        onChange={() => {
                          setEscolhido(k);
                          setConfirmando(null);
                          setFalha(null);
                          setAviso(null);
                          // P3-19: o destino mudou: a prévia relê antes de deixar ligar
                          controle.ler();
                        }}
                      />
                      <span className={s.lgrOpcaoTexto}>
                        <span className={s.lgrOpcaoNome}>{n.formatado}</span>
                        {motivo ? (
                          <span className={s.lgrOpcaoMotivo} id={idMotivo}>
                            {motivo}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ) : numero ? (
            <p className={lt.ltPara} data-lgr-para="">
              Para <b>{numero.formatado}</b>
            </p>
          ) : null}
          {podeMarcar && !confirmando ? (
            <Botao
              variante="discreto"
              tamanho="compacto"
              disabled={ocupado}
              data-lgr-marcar=""
              onClick={() => numero && setConfirmando({ tipo: "marcar", numero })}
            >
              {T.marcar}
            </Botao>
          ) : null}
        </div>

        {reconferindo ? (
          <div className={s.lgrLendo} role="status" data-lgr-tel-reconferindo="">
            <Giro tamanho={16} />
            <span>{T.reconferindo}</span>
          </div>
        ) : bloqueio ? (
          <section
            className={s.lgrEstado}
            data-tom="atencao"
            data-lgr-bloqueio={bloqueio.motivo}
            aria-live="polite"
          >
            <span className={s.lgrEstadoIcone} aria-hidden="true">
              <TriangleAlert size={18} strokeWidth={2} />
            </span>
            <div className={s.lgrEstadoTexto}>
              <p className={s.lgrTexto} id={idBloqueio}>
                {bloqueio.texto}
              </p>
              {podeLiberar && !confirmando ? (
                <div>
                  <Botao
                    variante="discreto"
                    tamanho="compacto"
                    disabled={ocupado}
                    data-lgr-liberar=""
                    onClick={() => numero && setConfirmando({ tipo: "liberar", numero })}
                  >
                    {T.liberar}
                  </Botao>
                </div>
              ) : passa ? (
                <div>
                  <Botao
                    variante="contorno"
                    tamanho="compacto"
                    carregando={controle.lendo}
                    disabled={ocupado}
                    data-lgr-reler=""
                    onClick={controle.ler}
                  >
                    {T.conferirDeNovo}
                  </Botao>
                </div>
              ) : null}
            </div>
          </section>
        ) : numero?.fixo ? (
          <p className={s.lgrDetalhe}>{T.fixo}</p>
        ) : null}

        {confirmando ? (
          <div
            className={lt.ltConfirma}
            role="group"
            aria-labelledby={`${base}-tel-pergunta`}
            data-lgr-confirma={confirmando.tipo}
          >
            <p id={`${base}-tel-pergunta`}>
              {confirmando.tipo === "marcar"
                ? T.marcarPergunta(confirmando.numero.formatado)
                : T.liberarPergunta(confirmando.numero.formatado)}
            </p>
            <div className={lt.ltConfirmaAcoes}>
              <Botao
                ref={cancelar}
                variante="contorno"
                tamanho="compacto"
                disabled={ocupado}
                onClick={fecharConfirmacao}
              >
                {T.cancelar}
              </Botao>
              <Botao
                variante={confirmando.tipo === "marcar" ? "perigo" : "principal"}
                tamanho="compacto"
                carregando={agindo === "marcando" || agindo === "liberando"}
                disabled={ocupado}
                onClick={() => void executar()}
              >
                {confirmando.tipo === "marcar" ? T.marcarConfirmar : T.liberarConfirmar}
              </Botao>
            </div>
          </div>
        ) : null}

        {aviso ? (
          <p className={lt.ltAviso} role="status" data-lgr-tel-aviso="">
            {aviso}
          </p>
        ) : null}

        <fieldset className={s.lgrGrupo} data-lgr-agentes="">
          <legend className={s.lgrLegenda}>Quem liga</legend>
          {lista.agentes === null && lista.falha ? (
            <>
              <p className={s.lgrFalha} role="alert">
                {textoFalhaSaida(lista.falha)}
              </p>
              <div>
                <Botao variante="contorno" tamanho="compacto" onClick={lista.ler}>
                  {TEXTO_LINHA.tentarDeNovo}
                </Botao>
              </div>
            </>
          ) : lista.agentes === null ? (
            <div className={s.lgrLendo}>
              <Giro tamanho={16} />
              <span>Carregando os agentes…</span>
            </div>
          ) : agentes.length === 0 ? (
            <p className={s.lgrDetalhe}>
              Nenhum agente de voz ainda. Um admin cria em Ligações → Agentes.
            </p>
          ) : (
            <>
              <div className={s.lgrOpcoes}>
                {agentes.map((a) => (
                  <label key={a.id} className={s.lgrOpcao} data-lgr-agente={a.id}>
                    <input
                      type="radio"
                      name={`${base}-tel-agente`}
                      value={a.id}
                      checked={agenteMarcado === a.id}
                      disabled={ocupado}
                      onChange={() => {
                        setMarcado(a.id);
                        setFalha(null);
                        limparFalhaDoPedido();
                      }}
                    />
                    <span className={s.lgrOpcaoTexto}>
                      <span className={s.lgrOpcaoLinha}>
                        <span className={s.lgrOpcaoNome}>{a.nome}</span>
                        <SeloUso uso={a.uso} />
                      </span>
                      {semTelefone.has(a.id) ? (
                        <span className={s.lgrOpcaoMotivo}>{T.agenteSemTelefone}</span>
                      ) : null}
                    </span>
                  </label>
                ))}
              </div>
              {prontidao === "falhou" || agenteSemRegistro ? (
                <div
                  className={s.lgrEstadoTexto}
                  data-lgr-prontidao={agenteSemRegistro ? "sem-registro" : "falhou"}
                >
                  <p
                    className={s.lgrFalha}
                    role="alert"
                    id={agenteSemRegistro ? idAgente : undefined}
                  >
                    {T.agentesSemLeitura}
                  </p>
                  <div>
                    <Botao
                      variante="contorno"
                      tamanho="compacto"
                      carregando={canais.lendo}
                      onClick={canais.ler}
                    >
                      {TEXTO_LINHA.tentarDeNovo}
                    </Botao>
                  </div>
                </div>
              ) : prontidao === "lendo" ? (
                <div className={s.lgrLendo} role="status" data-lgr-prontidao="lendo">
                  <Giro tamanho={16} />
                  <span>{T.conferindoAgentes}</span>
                </div>
              ) : !agente ? (
                <p className={s.lgrDetalhe}>{T.semAgente}</p>
              ) : agenteSemTelefone ? (
                <p className={s.lgrDetalhe} id={idAgente} data-lgr-agente-sem-telefone="">
                  {textoDaRecusa("agente_indisponivel")}
                </p>
              ) : null}
            </>
          )}
        </fieldset>

        <AreaTexto
          id={`${base}-tel-objetivo`}
          rotulo="Objetivo da ligação (opcional)"
          linhas={2}
          ditar={{ limite: MAX_OBJETIVO_LIGACAO }}
          melhorar={{
            tipo: "objetivo_ligacao",
            chave: conversaId,
            limite: MAX_OBJETIVO_LIGACAO,
            validar: (c) => !objetivoPassou(c),
          }}
          placeholder="Ex.: retomar o orçamento de ontem e combinar a visita"
          value={objetivo}
          disabled={ocupado}
          erro={
            passou
              ? `O objetivo tem ${tamanho} caracteres; o limite é ${MAX_OBJETIVO_LIGACAO}. Encurte para ligar.`
              : undefined
          }
          dica={
            <span className={s.lgrDica}>
              <span>O agente segue este objetivo junto das instruções dele.</span>
              <span className={s.lgrConta}>
                {tamanho}/{MAX_OBJETIVO_LIGACAO}
              </span>
            </span>
          }
          onChange={(ev) => aoMudarObjetivo(ev.target.value)}
        />
      </>
    );
  }

  const mostrarPe = !!estado && !semCanal && !leituraFalhou;
  return (
    <>
      <div className={s.lgrCorpo} data-lgr-telefone="">
        {corpo}
      </div>
      {mostrarPe ? (
        <div className={s.lgrPe}>
          {falhaVista ? (
            <p className={s.lgrFalha} role="alert" data-lgr-tel-falha="">
              <CircleAlert size={16} aria-hidden="true" />
              {falhaVista}
            </p>
          ) : null}
          <div className={s.lgrPeAcoes}>
            <Botao
              icone={<Phone size={16} aria-hidden="true" />}
              carregando={ligando}
              disabled={!podeLigar}
              aria-describedby={
                [
                  bloqueio && !reconferindo ? idBloqueio : null,
                  agenteSemTelefone || agenteSemRegistro ? idAgente : null,
                ]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              data-lgr-tel-ligar=""
              onClick={() => void ligar()}
            >
              {ligando ? T.ligando : T.botao}
            </Botao>
          </div>
        </div>
      ) : null}
    </>
  );
}
