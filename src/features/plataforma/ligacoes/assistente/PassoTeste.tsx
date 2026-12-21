import { Copy, Mic, PhoneCall, PhoneOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AncoraBotao, Botao, Campo } from "@/components/subido";
import type { Classes } from "@/components/subido/cx";

import { aberturaEntrada } from "../formularioLinha";
import { IconeTipo, useTelaEstreita } from "./pecas";
import { T, TESTE } from "./textos";
import type { Assistente } from "./useAssistente";
import estilos from "./PassoTelefone.module.css";

// O teste do assistente: a pessoa liga para a Nina, do celular, no número da linha (um toque no
// celular, ou o número para copiar no computador) ou pelo WhatsApp. É a ligação de verdade, pelo
// mesmo caminho dos clientes.
//
// O modo exemplo mostra também o desenho aprovado de dois testes que o servidor ainda não tem, os
// dois de mentira: falar com a Nina aqui no navegador, pelo microfone (pediria ao servidor um link
// assinado da ElevenLabs, GET /v1/convai/conversation/get-signed-url, e o cliente de conversa dela no
// navegador), e "a Nina me liga" (a ligação de saída pelo telefone só liga para um contato que já
// conversou com a empresa, ligarPorTelefone, e não para um número avulso). Fora do modo exemplo, os
// dois ficam escondidos.

const s = estilos as Classes<
  | "testeD"
  | "falar"
  | "orbe"
  | "orbeAnel"
  | "falarTitulo"
  | "falarTexto"
  | "legenda"
  | "relogio"
  | "falarNota"
  | "testeNumero"
  | "testeNumeroCab"
  | "linhaTeste"
  | "linhaTesteTexto"
  | "tocando"
  | "miudo"
  | "formLinha"
  | "sr"
>;

/** Onde fica o celular da última vez (só neste navegador): da segunda vez, ninguém digita. */
const CHAVE_MEU_CELULAR = "nina:ligacoes:meu-celular";

const soDigitos = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

/** "(11) 90000-0000" enquanto a pessoa escreve (só o que ela digitou, sem inventar número). */
function mascararCelular(v: string): string {
  const d = soDigitos(v).slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/** O número em E.164 (com o 55 quando vem só com o DDD). */
function e164(numero: string): string {
  const d = soDigitos(numero);
  return `+${d.length <= 11 ? `55${d}` : d}`;
}

function lerCelular(): string {
  try {
    return localStorage.getItem(CHAVE_MEU_CELULAR) ?? "";
  } catch {
    return "";
  }
}

function gravarCelular(numero: string) {
  try {
    localStorage.setItem(CHAVE_MEU_CELULAR, numero);
  } catch {
    // sem onde guardar, da próxima vez a pessoa digita de novo
  }
}

function semMovimento(): boolean {
  return !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function PassoTeste({ a }: { a: Assistente }) {
  const temNumero = a.st.k === "ativo" || a.sw.k === "ativo";
  return (
    <div className={s.testeD}>
      {a.demo ? <FalarAgora a={a} /> : null}
      {temNumero ? <TestarNumero a={a} /> : null}
    </div>
  );
}

/* ---------- falar com a Nina aqui (só no modo exemplo) ---------- */

type Conversa = "parada" | "conectando" | "falando" | "encerrada";

function FalarAgora({ a }: { a: Assistente }) {
  const [c, setC] = useState<Conversa>("parada");
  const [palavras, setPalavras] = useState(0);
  const [segundos, setSegundos] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const empresa = a.controleLinha.rascunho.nomeEmpresa;
  const fala = aberturaEntrada(empresa).split(" ");

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  // enquanto fala: a abertura aparece palavra por palavra, e o relógio anda
  useEffect(() => {
    if (c !== "falando") return;
    const relogio = setInterval(() => setSegundos((x) => x + 1), 1000);
    if (semMovimento()) {
      setPalavras(fala.length);
      return () => clearInterval(relogio);
    }
    const legenda = setInterval(() => setPalavras((x) => (x >= fala.length ? x : x + 1)), 170);
    return () => {
      clearInterval(relogio);
      clearInterval(legenda);
    };
    // a fala é a mesma durante a conversa
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c]);

  // o botão que a pessoa tocou muda ou some: o foco vai para o que vem agora (e não cai no body)
  const titulo = useRef<HTMLHeadingElement>(null);
  const primeira = useRef(true);
  useEffect(() => {
    if (primeira.current) {
      primeira.current = false;
      return;
    }
    if (c === "conectando") titulo.current?.focus();
    else if (c === "falando") document.getElementById("la-d-encerrar")?.focus();
    else if (c === "encerrada") document.getElementById("la-d-falar-botao")?.focus();
  }, [c]);

  const comecar = () => {
    setPalavras(0);
    setSegundos(0);
    setC("conectando");
    timer.current = setTimeout(() => setC("falando"), 1300);
  };
  const encerrar = () => setC("encerrada");
  const mm = String(Math.floor(segundos / 60)).padStart(2, "0");
  const ss = String(segundos % 60).padStart(2, "0");

  return (
    <section className={s.falar} data-estado={c} aria-labelledby="la-d-falar">
      <div className={s.orbe} aria-hidden="true">
        <span className={s.orbeAnel} />
        <span className={s.orbeAnel} />
        <Mic size={30} strokeWidth={1.75} />
      </div>
      <h2 id="la-d-falar" ref={titulo} tabIndex={-1} className={s.falarTitulo}>
        {c === "falando" ? TESTE.falando : c === "conectando" ? TESTE.conectando : TESTE.falar}
      </h2>
      <p role="status" className={s.sr}>
        {c === "falando" ? TESTE.falando : c === "encerrada" ? TESTE.encerrada : ""}
      </p>
      <div className={s.falarTexto}>
        {c === "falando" ? (
          <>
            <p className={s.legenda}>
              <b>Nina:</b> {fala.slice(0, palavras).join(" ")}
            </p>
            <span className={s.relogio} aria-hidden="true">
              {mm}:{ss}
            </span>
          </>
        ) : c === "encerrada" ? (
          <p aria-hidden="true">{TESTE.encerrada}</p>
        ) : (
          <p>{TESTE.falarTexto}</p>
        )}
      </div>
      {c === "falando" ? (
        <Botao
          id="la-d-encerrar"
          variante="contorno"
          tamanho="grande"
          icone={<PhoneOff size={18} strokeWidth={2} aria-hidden="true" />}
          onClick={encerrar}
        >
          {TESTE.encerrar}
        </Botao>
      ) : (
        <Botao
          id="la-d-falar-botao"
          tamanho="grande"
          carregando={c === "conectando"}
          icone={<Mic size={18} strokeWidth={2} aria-hidden="true" />}
          onClick={comecar}
        >
          {c === "encerrada" ? TESTE.deNovo : TESTE.falar}
        </Botao>
      )}
      <p className={s.falarNota}>
        {TESTE.falarNota} {TESTE.exemploFalar}
      </p>
    </section>
  );
}

/* ---------- testar o número ---------- */

function TestarNumero({ a }: { a: Assistente }) {
  const { st, sw } = a;
  const estreita = useTelaEstreita();
  const [numero, setNumero] = useState(() => mascararCelular(lerCelular()));
  const [fase, setFase] = useState<"parado" | "ligando" | "tocando">("parado");
  const [erro, setErro] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const ligar = () => {
    if (soDigitos(numero).length < 10) {
      setErro(T.testar.numeroInvalido);
      document.getElementById("la-teste-numero")?.focus();
      return;
    }
    setErro(null);
    gravarCelular(numero);
    setFase("ligando");
    timer.current = setTimeout(() => setFase("tocando"), 1600);
  };
  const copiar = async (texto: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      a.avisar(TESTE.copiado);
    } catch {
      a.avisar("Não deu para copiar. Selecione o número e copie.", "erro");
    }
  };

  const linha = st.k === "ativo" ? st.numero : null;
  const whats = sw.k === "ativo" ? sw.numero : null;
  return (
    <section className={s.testeNumero} aria-labelledby="la-d-numero">
      <header className={s.testeNumeroCab}>
        <h2 id="la-d-numero">{TESTE.numero}</h2>
        <p>{TESTE.numeroTexto}</p>
      </header>
      {/* "a Nina me liga": só no modo exemplo (o servidor não liga para um número avulso) */}
      {a.demo && st.k === "ativo" ? (
        <form
          noValidate
          onSubmit={(ev) => {
            ev.preventDefault();
            ligar();
          }}
        >
          <div className={s.formLinha}>
            <Campo
              id="la-teste-numero"
              rotulo={T.testar.seuNumero}
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              placeholder="(11) 90000-0000"
              erro={erro ?? undefined}
              value={numero}
              disabled={fase === "ligando"}
              onChange={(ev) => {
                setNumero(mascararCelular(ev.target.value));
                if (erro) setErro(null);
                if (fase === "tocando") setFase("parado");
              }}
            />
            <Botao
              type="submit"
              variante="contorno"
              carregando={fase === "ligando"}
              icone={<PhoneCall size={18} strokeWidth={1.9} aria-hidden="true" />}
            >
              {fase === "ligando" ? T.testar.ligando : TESTE.ligarParaMim}
            </Botao>
          </div>
          {fase === "tocando" ? (
            <p className={s.tocando} role="status">
              {T.testar.tocando(numero)}
            </p>
          ) : null}
          <p className={s.miudo}>{T.testar.exemplo}</p>
        </form>
      ) : null}
      {linha ? (
        <div className={s.linhaTeste}>
          <IconeTipo tipo="telefone" tamanho="p" />
          {a.demo ? (
            // no modo exemplo o número é de mentira: nada de ligar, tocar nem copiar
            <span className={s.linhaTesteTexto}>{TESTE.doCelularExemplo}</span>
          ) : estreita ? (
            <AncoraBotao
              href={`tel:${e164(linha)}`}
              variante="contorno"
              tamanho="compacto"
              icone={<PhoneCall size={14} strokeWidth={2} aria-hidden="true" />}
            >
              {TESTE.ligarParaEla(linha)}
            </AncoraBotao>
          ) : (
            <>
              <span className={s.linhaTesteTexto}>{TESTE.doCelular(linha)}</span>
              <Botao
                variante="discreto"
                tamanho="compacto"
                icone={<Copy size={14} strokeWidth={2} aria-hidden="true" />}
                onClick={() => void copiar(e164(linha))}
              >
                {TESTE.copiar}
              </Botao>
            </>
          )}
        </div>
      ) : null}
      {sw.k === "ativo" ? (
        <div className={s.linhaTeste}>
          <IconeTipo tipo="whatsapp" tamanho="p" />
          <span className={s.linhaTesteTexto}>
            {whats ? `${TESTE.peloWhats}: ${whats}` : T.testar.peloWhats(null)}
          </span>
          {whats && a.demo ? (
            <Botao variante="discreto" tamanho="compacto" onClick={() => a.avisar(TESTE.soExemplo)}>
              {TESTE.abrirWhats}
            </Botao>
          ) : whats ? (
            <AncoraBotao
              href={`https://wa.me/${e164(whats).slice(1)}`}
              externo
              variante="discreto"
              tamanho="compacto"
            >
              {TESTE.abrirWhats}
            </AncoraBotao>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
