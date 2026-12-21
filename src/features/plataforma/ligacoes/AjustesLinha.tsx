import { useState } from "react";

import { Aviso, Botao, Campo, Giro, cx } from "@/components/subido";
import { formatarNumero } from "@/features/mensageria/telefone/numero";
import {
  destinoDaEquipe,
  ERRO_DESTINO_EQUIPE,
  suportaTransferencia,
} from "@/features/mensageria/telefone/transferencia";
import {
  FAIXA_HORARIO,
  FAIXA_NOME_EMPRESA,
  FAIXA_TENTATIVAS,
  FAIXA_TETO_DIARIO,
  type AjustesLinha as Ajustes,
  type HorarioLinha,
  type LinhaNaTela,
} from "@/features/mensageria/telefone/tipos";

import { dataCurta } from "../comum/tempo";
import { c } from "../configuracao/estilos";
import { DialogoConfirmar } from "../configuracao/pecas";
import { useDados, useModoDados } from "../dados/ProvedorDados";
import { useAcoesLinha, useOposicoesTelefone, type AcoesLinha } from "../dados/telefone";
import { l } from "./estilos";
import { tf } from "./estilosTelefone";
import { Passo, type TomAvisoCurto } from "./pecas";
import { TEXTO_AJUSTES_LINHA as A, TEXTO_LINHA, TEXTO_ORIGEM } from "./textos-telefone";

// O bloco "Linha de telefone" da aba Ajustes (spec, seção 11.1), só para o admin e
// com a linha existente: o nome da empresa, o horário de ligar (semana e sábado, com interruptor), o
// limite de saídas por dia, as tentativas por contato ou por número e as saídas ligadas ou não. Embaixo,
// os números que pediram para não receber ligações, com "Liberar" (e a confirmação): é o único lugar
// para liberar o número de um contato que foi apagado.

const ID_LINHA = "lg-h-linha-ajustes";
const ID_OPOSICOES = "lg-h-oposicoes";
const ID_DESTINO = "lg-linha-destino";

function ajustesDa(ln: LinhaNaTela): Ajustes {
  return {
    nomeEmpresa: ln.nomeEmpresa,
    saidaLigada: ln.saidaLigada,
    tetoDiario: ln.hoje.teto,
    tentativasPorContato: ln.tentativasPorContato,
    horario: ln.horario,
    transferencia: ln.transferencia
      ? formatarNumero(ln.transferencia)
      : ln.transferenciaSemDestino
        ? ""
        : null,
  };
}

/** Os campos na ordem da tela. A transferência é comparada à parte, só pelos dígitos. */
const CAMPOS = [
  "nomeEmpresa",
  "horario",
  "tetoDiario",
  "tentativasPorContato",
  "saidaLigada",
] as const satisfies readonly (keyof Ajustes)[];

/**
 * Só os campos que a pessoa mudou e que diferem do que está gravado agora (P3-4): o resto segue o
 * banco, mesmo que outra sessão o mude com os Ajustes abertos.
 */
function camposMudados(editados: Partial<Ajustes>, salvo: Ajustes): Partial<Ajustes> {
  const campos: Partial<Ajustes> = {};
  for (const k of CAMPOS) {
    const v = editados[k];
    if (v === undefined) continue;
    const valor = k === "nomeEmpresa" ? (v as string).trim() : v;
    if (JSON.stringify(valor) !== JSON.stringify(salvo[k]))
      (campos as Record<string, unknown>)[k] = valor;
  }
  return campos;
}

/** O teto anda de 10 em 10 (de 1 em 1 abaixo de 10), dentro da faixa. */
function passoTeto(v: number, sinal: 1 | -1): number {
  const n = sinal > 0 ? (v < 10 ? v + 1 : v + 10) : v <= 10 ? v - 1 : v - 10;
  return Math.min(FAIXA_TETO_DIARIO.max, Math.max(FAIXA_TETO_DIARIO.min, n));
}

const HORAS = Array.from(
  { length: FAIXA_HORARIO.max - FAIXA_HORARIO.min + 1 },
  (_, i) => FAIXA_HORARIO.min + i,
);

/** Uma faixa do horário: "Segunda a sexta  das [9h] até [20h]". */
function Faixa({
  id,
  nome,
  faixa,
  desabilitado,
  aoMudar,
}: {
  id: string;
  nome: string;
  faixa: { inicio: number; fim: number };
  desabilitado: boolean;
  aoMudar: (f: { inicio: number; fim: number }) => void;
}) {
  return (
    <div className={tf.tfFaixa} role="group" aria-labelledby={`${id}-nome`}>
      <span className={tf.tfFaixaNome} id={`${id}-nome`}>
        {nome}
      </span>
      <label htmlFor={`${id}-inicio`}>{A.das}</label>
      <select
        id={`${id}-inicio`}
        className={cx("via-input", tf.tfSelect, tf.tfSelectCurto)}
        value={faixa.inicio}
        disabled={desabilitado}
        onChange={(ev) => {
          const inicio = Number(ev.target.value);
          aoMudar({ inicio, fim: Math.max(faixa.fim, inicio + 1) });
        }}
      >
        {HORAS.slice(0, -1).map((h) => (
          <option key={h} value={h}>
            {h}h
          </option>
        ))}
      </select>
      <label htmlFor={`${id}-fim`}>{A.ate}</label>
      <select
        id={`${id}-fim`}
        className={cx("via-input", tf.tfSelect, tf.tfSelectCurto)}
        value={faixa.fim}
        disabled={desabilitado}
        onChange={(ev) => aoMudar({ inicio: faixa.inicio, fim: Number(ev.target.value) })}
      >
        {HORAS.filter((h) => h > faixa.inicio).map((h) => (
          <option key={h} value={h}>
            {h}h
          </option>
        ))}
      </select>
    </div>
  );
}

/** O interruptor (o desenho do cfChave da Configuração). */
function Interruptor({
  id,
  ligado,
  rotulo,
  desabilitado,
  textos,
  aoAlternar,
}: {
  id: string;
  ligado: boolean;
  rotulo: string;
  desabilitado: boolean;
  textos: { sim: string; nao: string };
  aoAlternar: () => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      className={cx(c.cfChave, tf.tfInterruptor)}
      aria-checked={ligado}
      aria-label={rotulo}
      aria-disabled={desabilitado || undefined}
      onClick={() => {
        if (!desabilitado) aoAlternar();
      }}
    >
      <span className={c.cfChaveTrilho} aria-hidden="true">
        <span className={c.cfChaveBola} />
      </span>
      <span className={c.cfChaveRot} aria-hidden="true">
        {ligado ? textos.sim : textos.nao}
      </span>
    </button>
  );
}

export function AjustesLinha({
  linha,
  ativa,
  avisar,
}: {
  linha: LinhaNaTela;
  ativa: boolean;
  avisar: (texto: string, tom?: TomAvisoCurto) => void;
}) {
  const acoes = useAcoesLinha();
  const salvo = ajustesDa(linha);
  const exemplo = useModoDados() === "exemplo";
  const dados = useDados();
  const membros = dados.useMembros();
  const ativos = membros.dados?.filter((m) => m.ativo) ?? [];
  // P3-4: o rascunho guarda só os campos que a pessoa mexeu, e a linha que ela abriu
  const [rascunho, setRascunho] = useState<{ linhaId: string; campos: Partial<Ajustes> } | null>(
    null,
  );
  // Remonta os campos de senha sem refletir seus valores em atributos HTML.
  const [versaoChaves, setVersaoChaves] = useState(0);
  const limpar = () => {
    setRascunho(null);
    setVersaoChaves((v) => v + 1);
  };
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<{ texto: string; campo?: string | undefined } | null>(null);
  const r: Ajustes = { ...salvo, ...rascunho?.campos };
  const mudados = rascunho ? camposMudados(rascunho.campos, salvo) : {};
  // Desligar envia null. Apagar o texto com o interruptor ligado pede correção, sem desligar.
  const podeTransferir = ativa && suportaTransferencia(linha);
  const zadarma = podeTransferir && linha.provedor === "sip" && linha.preset === "zadarma";
  const editado = podeTransferir ? rascunho?.campos.transferencia : undefined;
  const web: Ajustes["navegador"] =
    zadarma && editado === undefined ? (rascunho?.campos.navegador ?? linha.navegador) : undefined;
  const ligado = !!web || r.transferencia != null;
  const novoWeb = rascunho?.campos.navegador;
  if (
    web &&
    novoWeb &&
    (novoWeb.ramal !== linha.navegador?.ramal ||
      novoWeb.membroId !== linha.navegador?.membroId ||
      novoWeb.chave ||
      novoWeb.segredo)
  ) {
    mudados.navegador = novoWeb;
  }
  const destino =
    typeof editado === "string" ? destinoDaEquipe(editado, linha.numeroDigitos) : editado;
  const destinoInvalido = typeof editado === "string" && destino === null;
  if (
    !destinoInvalido &&
    destino !== undefined &&
    (destino !== (linha.transferencia ?? null) ||
      ((linha.transferenciaSemDestino || !!linha.navegador) && destino === null))
  )
    mudados.transferencia = destino;
  const mudou = destinoInvalido || Object.keys(mudados).length > 0;
  const erroDestino =
    podeTransferir && !web && r.transferencia != null && erro?.campo === "transferencia"
      ? erro.texto
      : undefined;
  const mudar = (p: Partial<Ajustes>) =>
    setRascunho((x) => ({ linhaId: x?.linhaId ?? linha.id, campos: { ...x?.campos, ...p } }));
  const mudarHorario = (h: Partial<HorarioLinha>) => mudar({ horario: { ...r.horario, ...h } });
  // Os destinos são exclusivos. Trocar de modo também descarta as chaves digitadas.
  const mudarTransferencia = (valor: string | null | NonNullable<Ajustes["navegador"]>) => {
    if (erro?.campo === "transferencia" || erro?.campo === "navegador") setErro(null);
    setRascunho((x) => {
      const campos = { ...x?.campos };
      delete campos.navegador;
      delete campos.transferencia;
      if (valor !== null && typeof valor === "object") campos.navegador = valor;
      else campos.transferencia = valor;
      return { linhaId: x?.linhaId ?? linha.id, campos };
    });
  };
  const padrao = linha.navegador ?? { ramal: "", membroId: "" };

  const salvar = () => {
    if (salvando || !rascunho || !mudou) return;
    if (destinoInvalido) {
      setErro({ campo: "transferencia", texto: ERRO_DESTINO_EQUIPE });
      document.getElementById(ID_DESTINO)?.focus();
      return;
    }
    if (mudados.navegador) {
      const { ramal, membroId, chave, segredo } = mudados.navegador;
      const recusar = (id: string, texto: string) => {
        setErro({ campo: "navegador", texto });
        document.getElementById(id)?.focus();
      };
      if (exemplo) return recusar("lg-modo", A.exemploWeb);
      if (!/^[1-9][0-9]{2}$/.test(ramal)) return recusar("lg-ramal", A.erroRamal);
      if (!ativos.some((m) => m.id === membroId)) return recusar("lg-membro", A.erroMembro);
      if (!linha.navegador || chave || segredo) {
        if (!chave?.trim() || !segredo?.trim())
          return recusar(chave?.trim() ? "lg-segredo" : "lg-chave", A.erroChaves);
        mudados.navegador = { ramal, membroId, chave: chave.trim(), segredo: segredo.trim() };
      } else mudados.navegador = { ramal, membroId };
    }
    setErro(null);
    setSalvando(true);
    void acoes.salvarAjustes({ linhaId: rascunho.linhaId, campos: mudados }).then((res) => {
      setSalvando(false);
      if (!res.ok) {
        // P2-12: os ajustes foram enviados e a releitura falhou. O rascunho fica: com a linha
        // relida, o que já estiver gravado deixa de contar como mudança, e o resto dá para salvar
        if ("erro" in res && res.erro === "resultado_incerto") {
          avisar(TEXTO_LINHA.resultadoIncerto, "info");
          return;
        }
        // a linha trocada entre abrir e salvar: nada foi gravado, e os ajustes voltam aos dela
        if ("erro" in res && res.erro === "linha_mudou") limpar();
        setErro({
          texto: "erro" in res ? res.mensagem : A.naoSalvou,
          campo: "campo" in res ? res.campo : undefined,
        });
        return;
      }
      limpar();
      if (mudados.navegador || mudados.transferencia !== undefined)
        window.dispatchEvent(new Event("nina:ramal-alterado"));
      if (res.estado?.linha?.transferenciaPendente) avisar(A.transferenciaPendente, "info");
      else if (res.estado?.linha?.transferenciaSemDestino)
        avisar(A.transferenciaSemDestino, "info");
      else avisar(A.salvos);
      document.getElementById(ID_LINHA)?.focus({ preventScroll: true });
    });
  };

  return (
    <>
      <section className={l.lgSecao} aria-labelledby={ID_LINHA} data-lg-linha-ajustes="">
        <h2 id={ID_LINHA} tabIndex={-1} className={l.lgSecaoH}>
          {A.titulo}
        </h2>
        <p className={l.lgAjuda}>{A.ajuda}</p>
        {erro &&
        erro.campo !== "nomeEmpresa" &&
        !(web && erro.campo === "navegador") &&
        !erroDestino ? (
          <Aviso tom="erro" compacto>
            {erro.texto}
          </Aviso>
        ) : null}

        <Campo
          id="lg-linha-empresa"
          rotulo={A.empresa}
          maxLength={FAIXA_NOME_EMPRESA.max}
          autoComplete="organization"
          value={r.nomeEmpresa}
          disabled={salvando}
          erro={erro?.campo === "nomeEmpresa" ? erro.texto : undefined}
          dica={A.empresaDica}
          onChange={(ev) => mudar({ nomeEmpresa: ev.target.value })}
        />

        <div className={tf.tfHorario} role="group" aria-labelledby="lg-linha-horario">
          <h3 id="lg-linha-horario" className={tf.tfSubH}>
            {A.horario}
          </h3>
          <Faixa
            id="lg-linha-semana"
            nome={A.semana}
            faixa={r.horario.semana}
            desabilitado={salvando}
            aoMudar={(semana) => mudarHorario({ semana })}
          />
          <div className={tf.tfFaixa}>
            <span className={tf.tfFaixaNome} id="lg-linha-sabado-nome">
              {A.sabado}
            </span>
            <Interruptor
              id="lg-linha-sabado"
              ligado={r.horario.sabado !== null}
              rotulo={`${A.sabado}: liga`}
              desabilitado={salvando}
              textos={{ sim: "Liga", nao: "Não liga" }}
              aoAlternar={() =>
                mudarHorario({
                  sabado: r.horario.sabado
                    ? null
                    : (salvo.horario.sabado ?? { inicio: 10, fim: 16 }),
                })
              }
            />
          </div>
          {r.horario.sabado ? (
            <Faixa
              id="lg-linha-sab"
              nome={`${A.sabado}, horário`}
              faixa={r.horario.sabado}
              desabilitado={salvando}
              aoMudar={(sabado) => mudarHorario({ sabado })}
            />
          ) : null}
          <p className={l.lgAjuda}>{A.horarioAjuda}</p>
        </div>

        <div className={l.lgRegs}>
          <Passo
            id="lg-linha-teto"
            rotulo={A.tetoDiario}
            valor={r.tetoDiario}
            texto={{ numero: r.tetoDiario.toLocaleString("pt-BR"), unidade: "" }}
            ajuda={A.tetoAjuda}
            noMinimo={salvando || r.tetoDiario <= FAIXA_TETO_DIARIO.min}
            noMaximo={salvando || r.tetoDiario >= FAIXA_TETO_DIARIO.max}
            menosAria="Menos ligações de saída por dia"
            maisAria="Mais ligações de saída por dia"
            aoMudar={(sinal) => mudar({ tetoDiario: passoTeto(r.tetoDiario, sinal) })}
          />
          <Passo
            id="lg-linha-tentativas"
            rotulo={A.tentativas}
            valor={r.tentativasPorContato}
            texto={{ numero: String(r.tentativasPorContato), unidade: "" }}
            ajuda={A.tentativasAjuda}
            noMinimo={salvando || r.tentativasPorContato <= FAIXA_TENTATIVAS.min}
            noMaximo={salvando || r.tentativasPorContato >= FAIXA_TENTATIVAS.max}
            menosAria="Uma tentativa a menos"
            maisAria="Uma tentativa a mais"
            aoMudar={(sinal) => mudar({ tentativasPorContato: r.tentativasPorContato + sinal })}
          />
        </div>

        <div className={tf.tfChaves} data-transferencia={podeTransferir || undefined}>
          <div className={tf.tfFaixa}>
            <span className={tf.tfFaixaNome} id="lg-linha-saida-nome">
              {A.saida}
            </span>
            <Interruptor
              id="lg-linha-saida"
              ligado={r.saidaLigada}
              rotulo={A.saida}
              desabilitado={salvando}
              textos={{ sim: A.ligadas, nao: A.desligadas }}
              aoAlternar={() => mudar({ saidaLigada: !r.saidaLigada })}
            />
          </div>
          <p className={l.lgAjuda}>{A.saidaAjuda}</p>
          {podeTransferir ? (
            <div className={tf.tfFaixa}>
              <span className={tf.tfFaixaNome}>{A.transferencia}</span>
              <Interruptor
                id="lg-linha-transferencia"
                ligado={ligado}
                rotulo={A.transferencia}
                desabilitado={salvando}
                textos={{ sim: A.ligadas, nao: A.desligadas }}
                aoAlternar={() =>
                  mudarTransferencia(
                    ligado
                      ? null
                      : zadarma && linha.navegador
                        ? padrao
                        : (salvo.transferencia ?? ""),
                  )
                }
              />
            </div>
          ) : null}
        </div>

        {zadarma && ligado ? (
          <div>
            <label className={tf.tfRotulo} htmlFor="lg-modo">
              {A.modo}
            </label>
            <select
              id="lg-modo"
              className={cx("via-input", tf.tfSelect)}
              disabled={salvando}
              value={web ? "web" : "telefone"}
              onChange={(ev) =>
                mudarTransferencia(ev.target.value === "web" ? padrao : (salvo.transferencia ?? ""))
              }
            >
              <option value="telefone">Telefone</option>
              <option value="web" disabled={exemplo}>
                Na Nina
              </option>
            </select>
            {exemplo && !web ? <p className={l.lgAjuda}>{A.exemploWeb}</p> : null}
          </div>
        ) : null}
        {web ? (
          <>
            <p className={l.lgAjuda}>{A.web}</p>
            <details className={tf.tfNota}>
              <summary>{A.preparar}</summary>
              <p>{A.habilitar}</p>
              <p>
                {typeof window !== "undefined" && window.location.hostname ? (
                  <>
                    {A.dominioAtual} <strong>{window.location.hostname}</strong>
                  </>
                ) : null}
              </p>
              <p>{A.ramalAjuda}</p>
              <a href="https://my.zadarma.com/" target="_blank" rel="noreferrer">
                {A.painel}
              </a>
            </details>
            {linha.transferenciaPendente ? (
              <p className={l.lgAjuda}>{A.transferenciaPendente}</p>
            ) : null}
            {erro?.campo === "navegador" ? (
              <Aviso tom="erro" compacto>
                {erro.texto}
              </Aviso>
            ) : null}
            <div className={tf.tfLinhaCampos}>
              <Campo
                id="lg-ramal"
                rotulo={A.ramal}
                inputMode="numeric"
                value={web.ramal}
                disabled={salvando || exemplo}
                onChange={(ev) => mudarTransferencia({ ...web, ramal: ev.target.value })}
              />
              <div>
                <label className={tf.tfRotulo} htmlFor="lg-membro">
                  {A.atendente}
                </label>
                <select
                  id="lg-membro"
                  className={cx("via-input", tf.tfSelect)}
                  value={ativos.some((m) => m.id === web.membroId) ? web.membroId : ""}
                  disabled={salvando || exemplo || !ativos.length}
                  onChange={(ev) => mudarTransferencia({ ...web, membroId: ev.target.value })}
                >
                  <option value="">
                    {membros.erro
                      ? A.falhaEquipe
                      : !membros.dados
                        ? A.carregando
                        : ativos.length
                          ? A.escolha
                          : A.semAtivos}
                  </option>
                  {ativos.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nome || m.email}
                    </option>
                  ))}
                </select>
                {membros.erro ? (
                  <Botao variante="discreto" tamanho="compacto" onClick={membros.tentarDeNovo}>
                    Tentar de novo
                  </Botao>
                ) : null}
              </div>
            </div>
            {exemplo ? (
              <p className={l.lgAjuda}>{A.exemploWeb}</p>
            ) : (
              <>
                <p className={l.lgAjuda}>{linha.navegador ? A.troca : A.chaves}</p>
                <div className={tf.tfLinhaCampos} key={versaoChaves}>
                  {(["chave", "segredo"] as const).map((k) => (
                    <Campo
                      key={k}
                      id={"lg-" + k}
                      rotulo={A[k]}
                      type="password"
                      autoComplete="new-password"
                      disabled={salvando}
                      onChange={(ev) => mudarTransferencia({ ...web, [k]: ev.target.value })}
                    />
                  ))}
                </div>
              </>
            )}
          </>
        ) : podeTransferir && r.transferencia != null ? (
          <Campo
            id={ID_DESTINO}
            rotulo={A.destino}
            type="tel"
            autoComplete="off"
            placeholder={A.destinoExemplo}
            value={r.transferencia}
            disabled={salvando}
            erro={erroDestino}
            dica={
              linha.transferenciaSemDestino
                ? A.transferenciaSemDestino
                : linha.transferenciaPendente
                  ? A.transferenciaPendente
                  : A.transferenciaAjuda
            }
            onChange={(ev) => mudarTransferencia(ev.target.value)}
          />
        ) : null}

        {mudou ? (
          <div className={l.lgSecaoPe}>
            <p className={l.lgMeta}>{A.naoMudou}</p>
            <Botao
              variante="discreto"
              disabled={salvando}
              onClick={() => {
                limpar();
                if (erro?.campo === "transferencia" || erro?.campo === "navegador") setErro(null);
              }}
            >
              {A.desfazer}
            </Botao>
            <Botao carregando={salvando} onClick={salvar}>
              {A.salvar}
            </Botao>
          </div>
        ) : null}
      </section>

      <Oposicoes acoes={acoes} avisar={avisar} />
    </>
  );
}

/** Os números que pediram para não receber ligações, com o "Liberar" (só aqui para os apagados). */
function Oposicoes({ acoes, avisar }: { acoes: AcoesLinha; avisar: (texto: string) => void }) {
  const leitura = useOposicoesTelefone(true);
  const [confirmar, setConfirmar] = useState<{ numero: string; formatado: string } | null>(null);
  const [liberando, setLiberando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const lista = leitura.oposicoes;

  const liberar = () => {
    const alvo = confirmar;
    if (!alvo) return;
    setConfirmar(null);
    setErro(null);
    setLiberando(alvo.numero);
    void acoes.liberar(alvo.numero).then((r) => {
      setLiberando(null);
      if (!r.ok) {
        setErro("erro" in r ? r.mensagem : A.naoLiberou);
        return;
      }
      avisar(A.liberado);
      document.getElementById(ID_OPOSICOES)?.focus({ preventScroll: true });
    });
  };

  return (
    <section className={l.lgSecao} aria-labelledby={ID_OPOSICOES} data-lg-oposicoes="">
      <h2 id={ID_OPOSICOES} tabIndex={-1} className={l.lgSecaoH}>
        {A.oposicoes}
      </h2>
      <p className={l.lgAjuda}>{A.oposicoesAjuda}</p>
      {erro ? (
        <Aviso tom="erro" compacto>
          {erro}
        </Aviso>
      ) : null}
      {leitura.falha ? (
        <Aviso
          tom="erro"
          compacto
          acao={
            <Botao
              variante="contorno"
              tamanho="compacto"
              carregando={leitura.lendo}
              onClick={leitura.ler}
            >
              Tentar de novo
            </Botao>
          }
        >
          <span data-lg-oposicoes-erro="">{leitura.falha.mensagem}</span>
        </Aviso>
      ) : null}
      {leitura.indisponivel ? (
        <p className={tf.tfNota} data-lg-oposicoes-indisponivel="">
          {TEXTO_LINHA.edgeAtendente}
        </p>
      ) : !lista && !leitura.falha ? (
        <p className={tf.tfNota} role="status">
          <Giro tamanho={16} /> {A.oposicoesLendo}
        </p>
      ) : null}
      {lista && lista.length === 0 ? <p className={tf.tfNota}>{A.oposicoesVazio}</p> : null}
      {lista && lista.length > 0 ? (
        <ul className={tf.tfOposicoes} aria-labelledby={ID_OPOSICOES}>
          {lista.map((o) => (
            <li key={o.numero} className={tf.tfOposicao} data-oposicao={o.numero}>
              <span className={tf.tfOposicaoTexto}>
                <b>{o.formatado}</b>
                <span>
                  {dataCurta(o.desde, true)}, {TEXTO_ORIGEM[o.origem]}
                </span>
              </span>
              <Botao
                id={`lg-liberar-${o.numero}`}
                variante="contorno"
                tamanho="compacto"
                carregando={liberando === o.numero}
                disabled={liberando !== null}
                aria-label={`${A.liberar} ${o.formatado}`}
                onClick={() => setConfirmar({ numero: o.numero, formatado: o.formatado })}
              >
                {A.liberar}
              </Botao>
            </li>
          ))}
        </ul>
      ) : null}
      {confirmar ? (
        <DialogoConfirmar
          titulo={A.liberarTitulo}
          texto={A.liberarTexto(confirmar.formatado)}
          acao={A.liberar}
          aoCancelar={() => {
            const id = `lg-liberar-${confirmar.numero}`;
            setConfirmar(null);
            setTimeout(() => document.getElementById(id)?.focus(), 0);
          }}
          aoConfirmar={liberar}
        />
      ) : null}
    </section>
  );
}
