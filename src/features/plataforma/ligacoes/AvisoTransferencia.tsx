import { PhoneForwarded, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Classes } from "@/components/subido/cx";
import { Botao, BotaoIcone } from "@/components/subido";
import { INICIO_PEDIDO_EQUIPE } from "@/features/mensageria/telefone/transferencia";
import { useOuvirAvisos, type AvisoMudanca } from "../dados/tempoReal";
import estilos from "./AvisoTransferencia.module.css";

const s = estilos as Classes<"cartao" | "icone" | "conteudo" | "titulo" | "texto">;
type Pedido = { id: string; conversa: string; motivo: string; final: string };

function pedidoAoVivo(aviso: AvisoMudanca): Pedido | null {
  const n = aviso.new;
  if (
    aviso.table !== "ligacoes" ||
    aviso.eventType !== "UPDATE" ||
    !n ||
    n["canal"] !== "telefone" ||
    n["status"] !== "em_andamento" ||
    n["passou_equipe"] !== true ||
    typeof n["id"] !== "string" ||
    typeof n["conversa_id"] !== "string" ||
    typeof n["resumo"] !== "string" ||
    !n["resumo"].startsWith(INICIO_PEDIDO_EQUIPE)
  )
    return null;
  const final =
    typeof n["numero_externo"] === "string" ? n["numero_externo"].replace(/\D/g, "").slice(-4) : "";
  return {
    id: n["id"],
    conversa: n["conversa_id"],
    motivo: n["resumo"].slice(INICIO_PEDIDO_EQUIPE.length),
    final,
  };
}

// Já existe uma assinatura de ligacoes na casca. Sem consultas periódicas, som ou captura do foco.
// O fim da participação da Nina pode ser o começo da chamada humana. O aviso fica por um minuto.
export function AvisoTransferencia({ abrir }: { abrir: (conversa: string) => void }) {
  const [fila, definir] = useState<Pedido[]>([]);
  const vistos = useRef(new Set<string>());
  useOuvirAvisos((aviso) => {
    const pedido = pedidoAoVivo(aviso);
    if (!pedido || vistos.current.has(pedido.id)) return;
    if (vistos.current.size >= 200) vistos.current.delete(vistos.current.values().next().value!);
    vistos.current.add(pedido.id);
    definir((atuais) => [...atuais, pedido]);
  });
  const atual = fila[0];
  useEffect(() => {
    if (!atual) return;
    const relogio = setTimeout(() => definir((xs) => xs.filter((x) => x.id !== atual.id)), 60000);
    return () => clearTimeout(relogio);
  }, [atual]);
  if (!atual) return null;
  const fechar = () => definir((xs) => xs.filter((x) => x.id !== atual.id));
  return (
    <aside className={s.cartao} aria-label="Pedido de atendimento por telefone">
      <span className={s.icone}>
        <PhoneForwarded size={19} aria-hidden="true" />
      </span>
      <div className={s.conteudo}>
        <div role="status" aria-atomic="true">
          <strong className={s.titulo}>
            Pedido por telefone{atual.final ? " · final " + atual.final : ""}
            {fila.length > 1 ? " · +" + (fila.length - 1) : ""}
          </strong>
          <p className={s.texto}>{atual.motivo}</p>
        </div>
        <Botao
          variante="contorno"
          tamanho="compacto"
          onClick={() => {
            fechar();
            abrir(atual.conversa);
          }}
        >
          Abrir conversa
        </Botao>
      </div>
      <BotaoIcone
        variante="discreto"
        ladoDica="baixo"
        alinharDica="fim"
        tamanho="compacto"
        rotulo={fila.length > 1 ? "Próximo pedido (" + (fila.length - 1) + ")" : "Fechar aviso"}
        onClick={fechar}
        icone={<X size={16} aria-hidden="true" />}
      />
    </aside>
  );
}
