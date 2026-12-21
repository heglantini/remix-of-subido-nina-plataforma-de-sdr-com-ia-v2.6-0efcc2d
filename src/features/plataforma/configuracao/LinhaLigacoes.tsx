import { useMemo } from "react";

import { cx } from "@/components/subido";
import { s as lista } from "@/features/onboarding/lista";

import { AtalhoArea } from "../comum/AtalhoArea";
import { useSituacaoLigacoes } from "../dados/ligacoes";
import { useLinhaTelefone } from "../dados/telefone";
import { T as TEXTO_ASSISTENTE } from "../ligacoes/assistente/textos";
import {
  assistenteEmAndamento,
  pedirAssistente,
  useDonoDoCaminho,
} from "../ligacoes/assistente/guardado";
import { c } from "./estilos";
import { ICX, Ic } from "./pecas";

/** O que a linha diz sobre a área nova. */
export const TEXTO_LINHA_LIGACOES =
  "A ativação, os agentes de voz e o histórico das ligações ficam na área Ligações, no menu.";

/**
 * As ligações na Configuração (spec, L1 e 2.3): o cartão saiu para a área
 * Ligações; aqui fica uma linha com o atalho, no lugar dele (depois da Voz). Com a linha de telefone
 * disponível, o meta vira "Ligações pelo WhatsApp e por telefone" (spec, seção
 * 11.3). Enquanto falta ligar algum tipo, o atalho vira "Configurar ligações" e abre o assistente na
 * área Ligações. Com o caminho pela metade, o atalho retoma de onde a pessoa parou, mesmo com os dois
 * tipos já ligados (falta o teste e o resumo). Com tudo ligado e nada pela metade, "Abrir Ligações".
 * O caminho é desta conta, neste modo (guardado.ts). Sem o telefone no assistente (o servidor não o
 * oferece, ou as funções dele são de antes da telefonia), o texto fala só do WhatsApp; o meta fala do
 * telefone sempre que a linha existe para a tela (com as funções velhas, o cartão de emergência).
 */
export function LinhaLigacoes({ oculto }: { oculto: boolean }) {
  const linha = useLinhaTelefone();
  const situacao = useSituacaoLigacoes();
  const dono = useDonoDoCaminho();
  const emAndamento = useMemo(() => assistenteEmAndamento(dono), [dono]);
  // a linha existe para a tela (o meta fala do telefone); o assistente só a liga com as funções novas
  const linhaNaTela = linha.disponivel === true;
  const comTelefone = linhaNaTela && !linha.funcoes;
  const whatsLigado = situacao.dados?.ativas === true;
  const telefoneLigado = linha.estado?.situacao === "ativa";
  const lido = !!situacao.dados && linha.disponivel !== null;
  const tudoLigado = whatsLigado && (telefoneLigado || !comTelefone);
  if (!lido || (tudoLigado && !emAndamento)) return <LinhaDeSempre oculto={oculto} />;
  return (
    <section
      id="cfg-linha-ligacoes"
      className={cx(c.cfCartao, c.cfBlk, oculto && c.cfOculto)}
      aria-labelledby="cfg-m-ligacoes cfg-h-ligacoes"
      data-la-configuracao=""
      data-la-retomar={emAndamento ? "" : undefined}
    >
      <header className={c.cfBlkCab}>
        <span className={lista.linhaIcone} aria-hidden="true">
          <Ic d={ICX.telefone} tamanho="g" />
        </span>
        <div className={c.cfBlkTitulo}>
          <p className={c.cfMeta} id="cfg-m-ligacoes">
            {linhaNaTela ? "Ligações pelo WhatsApp e por telefone" : "Ligações pelo WhatsApp"}
          </p>
          <h2 id="cfg-h-ligacoes" tabIndex={-1} className={c.cfBlkH}>
            {emAndamento
              ? TEXTO_ASSISTENTE.convite.andamento
              : whatsLigado || telefoneLigado
                ? "Falta ligar um tipo"
                : TEXTO_ASSISTENTE.convite.titulo}
          </h2>
        </div>
        <AtalhoArea
          para="/app/ligacoes"
          variante="contorno"
          className={c.cfBtnC}
          onClickCapture={() => pedirAssistente(dono)}
        >
          {emAndamento ? TEXTO_ASSISTENTE.convite.continuar : TEXTO_ASSISTENTE.convite.botao}
        </AtalhoArea>
      </header>
      <p className={c.cfApoio}>
        {emAndamento
          ? TEXTO_ASSISTENTE.convite.andamentoTexto
          : comTelefone
            ? TEXTO_ASSISTENTE.convite.texto
            : TEXTO_ASSISTENTE.convite.textoSoWhatsApp}
      </p>
    </section>
  );
}

function LinhaDeSempre({ oculto }: { oculto: boolean }) {
  const comTelefone = useLinhaTelefone().disponivel === true;
  return (
    <section
      id="cfg-linha-ligacoes"
      className={cx(c.cfCartao, c.cfBlk, oculto && c.cfOculto)}
      aria-labelledby="cfg-m-ligacoes cfg-h-ligacoes"
    >
      <header className={c.cfBlkCab}>
        <span className={lista.linhaIcone} aria-hidden="true">
          <Ic d={ICX.telefone} tamanho="g" />
        </span>
        <div className={c.cfBlkTitulo}>
          <p className={c.cfMeta} id="cfg-m-ligacoes">
            {comTelefone ? "Ligações pelo WhatsApp e por telefone" : "Ligações pelo WhatsApp"}
          </p>
          <h2 id="cfg-h-ligacoes" tabIndex={-1} className={c.cfBlkH}>
            Agora numa área própria
          </h2>
        </div>
        <AtalhoArea para="/app/ligacoes" variante="contorno" className={c.cfBtnC}>
          Abrir Ligações
        </AtalhoArea>
      </header>
      <p className={c.cfApoio}>{TEXTO_LINHA_LIGACOES}</p>
    </section>
  );
}
