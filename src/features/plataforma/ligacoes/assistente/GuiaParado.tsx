import { ArrowRight, Check, Minus } from "lucide-react";

import { BarraProgresso, Botao } from "@/components/subido";
import type { Classes } from "@/components/subido/cx";
import { Dobra } from "@/features/onboarding/lista";

import type { IdPasso } from "./logica";
import { IconeTipo, progressoDe, resumoDoTipo, s as p } from "./pecas";
import { T, TEL, textoDoPasso, tituloDoPasso } from "./textos";
import type { Assistente } from "./useAssistente";
import estilos from "./GuiaParado.module.css";

// O guia parado: o assistente fechado no meio do caminho ("Continuar depois") deixa no topo da área a
// lista dos passos, com o progresso, o que cada passo feito deixou e o passo da vez aberto, com o
// "Continuar de onde parei", que reabre a tela cheia nele. Um passo feito também reabre a tela cheia
// nele ("Rever").

const s = estilos as Classes<
  | "guia"
  | "cab"
  | "arte"
  | "cabTexto"
  | "progresso"
  | "passos"
  | "passo"
  | "marca"
  | "corpo"
  | "linha"
  | "linhaTexto"
  | "linhaFim"
  | "resumo"
  | "rever"
  | "dentro"
  | "apoio"
  | "pe"
>;

/** O que o passo deixou, numa linha (aparece ao lado do nome): o feito e o que ficou para depois. */
function resumoDoPasso(a: Assistente, id: IdPasso, pulado: boolean): string | null {
  // pulado: o tipo que ficou para depois ou que não dá agora (com o motivo), o teste que não foi feito
  if (pulado) {
    if (id === "whatsapp" || id === "telefone") return resumoDoTipo(a, id).texto;
    return T.pronto.depois;
  }
  if (id === "escolher") {
    const w = a.marcados.whatsapp || a.ativos.whatsapp;
    const t = a.marcados.telefone || a.ativos.telefone;
    if (w && t) return "WhatsApp e telefone";
    if (w) return "Só o WhatsApp";
    if (t) return "Só o telefone";
    return null;
  }
  if (id === "voz") return a.voz.nome ? T.voz.vozOk(a.voz.nome) : null;
  if (id === "whatsapp")
    return a.sw.k === "ativo" ? (a.sw.numero ? `Ligado no ${a.sw.numero}` : "Ligado") : null;
  if (id === "telefone")
    return a.st.k === "ativo" ? (a.st.numero ? `Ligado no ${a.st.numero}` : "Ligado") : null;
  return null;
}

export function GuiaParado({ a }: { a: Assistente }) {
  const { total, feitos, valor, textoValor, rotulo } = progressoDe(a);
  return (
    <section className={s.guia} aria-labelledby="la-guia-titulo" data-la="guia" data-la-retomar="">
      <header className={s.cab}>
        {/* sem o telefone nesta conta, como no convite: só o WhatsApp */}
        <span className={s.arte} aria-hidden="true">
          <IconeTipo tipo="whatsapp" />
          {a.st.k === "fora" ? null : <IconeTipo tipo="telefone" />}
        </span>
        <div className={s.cabTexto}>
          <h2 id="la-guia-titulo" tabIndex={-1}>
            {T.nome}
          </h2>
          <p>{rotulo}</p>
        </div>
      </header>

      <BarraProgresso
        className={s.progresso}
        valor={valor}
        rotulo="Progresso de configurar as ligações"
        textoValor={textoValor}
        segmentos={total}
        feitos={feitos}
      />

      <ol className={s.passos}>
        {a.passos.map((id, i) => (
          <Passo key={id} a={a} id={id} numero={i + 1} />
        ))}
      </ol>
    </section>
  );
}

function Passo({ a, id, numero }: { a: Assistente; id: IdPasso; numero: number }) {
  // feito só o que foi feito de verdade: o passo pulado leva o traço e diz que ficou para depois
  const estado = a.resultados[numero - 1] ?? "depois";
  const passou = estado === "feito" || estado === "pulado";
  const titulo = tituloDoPasso(id);
  const resumo = passou ? resumoDoPasso(a, id, estado === "pulado") : null;
  const miolo = (
    <>
      <span className={s.linhaTexto}>
        <span className={p.sr}>{`Passo ${numero}: `}</span>
        {titulo}
        {estado === "feito" ? <span className={p.sr}> (feito)</span> : null}
        {estado === "pulado" ? <span className={p.sr}> (ficou para depois)</span> : null}
      </span>
      {passou ? (
        <span className={s.linhaFim}>
          {resumo ? <span className={s.resumo}>{resumo}</span> : null}
          {/* o que diz que a linha é um botão: dá para voltar ao passo e mudar */}
          <span className={s.rever} aria-hidden="true">
            {T.rever}
          </span>
        </span>
      ) : null}
    </>
  );
  return (
    <li
      className={s.passo}
      data-estado={estado}
      data-la-guia-passo={id}
      aria-current={estado === "atual" ? "step" : undefined}
    >
      <span className={s.marca} aria-hidden="true">
        {estado === "feito" ? (
          <Check size={15} strokeWidth={2.6} />
        ) : estado === "pulado" ? (
          <Minus size={15} strokeWidth={2.4} />
        ) : (
          numero
        )}
      </span>
      <div className={s.corpo}>
        {passou ? (
          <button
            type="button"
            className={s.linha}
            onClick={() => {
              // o "Rever" reabre a tela cheia já no passo
              a.irPara(id);
              a.abrir();
            }}
            aria-label={`Voltar ao passo ${numero}: ${titulo}`}
          >
            {miolo}
          </button>
        ) : (
          <h3 className={s.linha} id={`la-guia-passo-${id}`} tabIndex={-1}>
            {miolo}
          </h3>
        )}
        <Dobra aberta={estado === "atual"}>
          <div className={s.dentro}>
            {estado === "atual" ? <ContinuarAqui a={a} id={id} /> : null}
          </div>
        </Dobra>
      </div>
    </li>
  );
}

/** O passo da vez diz onde a pessoa parou e reabre a tela cheia nele. */
function ContinuarAqui({ a, id }: { a: Assistente; id: IdPasso }) {
  // com a linha ligada, a etapa guardada (a conexão) já passou: o que resta é o que falta para ela
  // atender (apontar na Zadarma, o desvio) ou, com tudo conferido, seguir para o teste
  const etapa =
    a.st.k !== "ativo"
      ? a.etapaTelefone
      : (a.faltaTelefone ?? (a.ondeAtende === "meu" ? "prontoDesvio" : "pronto"));
  const onde = id === "telefone" && etapa ? (TEL.retomar[etapa] ?? null) : null;
  return (
    <>
      <p className={s.apoio}>{onde ?? textoDoPasso(id)}</p>
      <div className={s.pe}>
        <Botao
          id="la-abrir"
          iconeDepois={<ArrowRight size={18} strokeWidth={2} aria-hidden="true" />}
          onClick={a.abrir}
        >
          {T.convite.continuar}
        </Botao>
      </div>
    </>
  );
}
