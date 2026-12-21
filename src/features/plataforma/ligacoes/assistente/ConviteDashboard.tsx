import { useRouter } from "@tanstack/react-router";
import { ArrowRight, X } from "lucide-react";
import { useMemo, useState } from "react";

import { NinaSimbolo } from "@/components/nina/NinaSimbolo";
import type { Classes } from "@/components/subido/cx";

import { useSituacaoLigacoes } from "../../dados/ligacoes";
import { useLinhaTelefone } from "../../dados/telefone";
import { usePapel } from "../../papel";
import estilos from "./ConviteDashboard.module.css";
import { T } from "./textos";
import {
  assistenteEmAndamento,
  conviteFechado,
  fecharConvite,
  pedirAssistente,
  useDonoDoCaminho,
} from "./guardado";

// O convite discreto do assistente "Configurar ligações" no Dashboard, depois do onboarding. Fica
// num arquivo só dele: o Dashboard não carrega o resto do assistente.

const s = estilos as Classes<"faixa" | "texto" | "link" | "fechar">;

/**
 * Uma linha no Dashboard lembra que a Nina também atende ligação. Só o admin vê, enquanto nada está
 * ligado ou enquanto o caminho dele está pela metade (aí ela retoma de onde a pessoa parou), e some ao
 * fechar (nesta aba, para esta conta).
 */
export function ConviteDashboard() {
  const { papel } = usePapel();
  // o atendente não configura ligações: nem lê o estado delas
  return papel === "admin" ? <ConviteDoDono /> : null;
}

/**
 * O caminho, o pedido e a dispensa são desta conta, neste modo: trocou a conta (ou o modo) sem sair
 * da tela, o convite é outro, montado do zero (a dispensa de quem saiu não vale para quem entrou).
 */
function ConviteDoDono() {
  const dono = useDonoDoCaminho();
  return <ConviteAdmin key={dono} dono={dono} />;
}

function ConviteAdmin({ dono }: { dono: string }) {
  const situacao = useSituacaoLigacoes();
  const linha = useLinhaTelefone();
  const router = useRouter({ warn: false }) as ReturnType<typeof useRouter> | undefined;
  const [fechou, setFechou] = useState(false);
  const fechado = useMemo(() => fechou || conviteFechado(dono), [fechou, dono]);
  const emAndamento = useMemo(() => assistenteEmAndamento(dono), [dono]);
  if (fechado) return null;
  // só com as duas leituras feitas; com algo ligado, só se o caminho ficou pela metade
  if (!situacao.dados || linha.disponivel === null) return null;
  const algoLigado = situacao.dados.ativas || linha.estado?.situacao === "ativa";
  if (algoLigado && !emAndamento) return null;
  return (
    <aside
      className={s.faixa}
      aria-label="Ligações"
      data-la-dashboard=""
      data-la-retomar={emAndamento ? "" : undefined}
    >
      <NinaSimbolo decorativo tamanho={28} estado="acordada" />
      <p className={s.texto}>{emAndamento ? `${T.convite.andamento}.` : T.convite.curto}</p>
      <button
        type="button"
        className={s.link}
        onClick={() => {
          pedirAssistente(dono);
          if (router) void router.navigate({ to: "/app/ligacoes" });
          else window.location.assign("/app/ligacoes");
        }}
      >
        <span>{emAndamento ? T.convite.continuar : T.convite.botao}</span>
        <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={s.fechar}
        aria-label="Dispensar o convite das ligações"
        onClick={() => {
          fecharConvite(dono);
          setFechou(true);
        }}
      >
        <X size={16} strokeWidth={2} aria-hidden="true" />
      </button>
    </aside>
  );
}
