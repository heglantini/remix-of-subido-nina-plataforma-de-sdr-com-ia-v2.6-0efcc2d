import { Giro } from "@/components/subido/Giro";
import { Headset, Phone, PhoneOff, PhoneIncoming } from "lucide-react";
import { createPortal } from "react-dom";
import { Botao } from "@/components/subido/Botao";
import { BotaoIcone } from "@/components/subido/BotaoIcone";
import { usarRamal } from "./usarRamal";
import type { Classes } from "@/components/subido/cx";
import estilos from "./RamalNaNina.module.css";

const s = estilos as Classes<"controle" | "cartao" | "titulo" | "mensagem" | "acoes">;

type Props = {
  membroId: string;
  barra: HTMLElement | null;
  barraMovel: HTMLElement | null;
};

// As duas barras existem ao mesmo tempo. A mudança de largura mantém a mesma chamada.
export function RamalNaNina({ membroId, barra, barraMovel }: Props) {
  const { fase, mensagem, final, ligar, desligar, atender, encerrar } = usarRamal(membroId);
  if (fase === "oculto") return null;

  const livre = fase === "livre";
  const tocando = fase === "tocando";
  const chamada = tocando || fase === "atendendo" || fase === "conversa";
  const erro = fase === "erro";
  const rotulo = {
    desligado: "Ficar disponível para ligações (usa o microfone)",
    conectando: "Conectando o ramal. Cancelar",
    livre: "Disponível para ligações. Ficar indisponível",
    tocando: "Ligação recebida",
    atendendo: "Atendendo ligação…",
    conversa: "Ligação em andamento",
    erro: "Tentar conectar o ramal de novo",
  }[fase];
  const controle = (
    <BotaoIcone
      className={s.controle}
      rotulo={rotulo}
      tamanho="compacto"
      variante={livre || chamada ? "principal" : "discreto"}
      ladoDica="baixo"
      alinharDica="fim"
      disabled={chamada}
      icone={
        fase === "conectando" ? <Giro tamanho={16} /> : <Headset size={20} aria-hidden="true" />
      }
      onClick={livre || fase === "conectando" ? desligar : ligar}
    />
  );

  return (
    <>
      {barra && createPortal(controle, barra)}
      {barraMovel && createPortal(controle, barraMovel)}
      {chamada || erro ? (
        <aside className={s.cartao} aria-label="Ligações na Nina">
          <div role={tocando || erro ? "alert" : "status"} aria-atomic="true">
            <strong className={s.titulo}>
              <PhoneIncoming size={18} aria-hidden="true" />
              {erro ? "Ramal indisponível" : rotulo}
              {chamada && final ? " · final " + final : ""}
            </strong>
            {mensagem && <p className={s.mensagem}>{mensagem}</p>}
          </div>
          <div className={s.acoes}>
            {erro ? (
              <>
                <Botao tamanho="compacto" onClick={ligar}>
                  Tentar de novo
                </Botao>
                <Botao tamanho="compacto" variante="discreto" onClick={desligar}>
                  Fechar
                </Botao>
              </>
            ) : (
              <>
                {tocando && (
                  <Botao
                    tamanho="compacto"
                    icone={<Phone size={16} aria-hidden="true" />}
                    onClick={atender}
                  >
                    Assumir ligação
                  </Botao>
                )}
                <Botao
                  tamanho="compacto"
                  variante={tocando ? "contorno" : "perigo"}
                  icone={<PhoneOff size={16} aria-hidden="true" />}
                  onClick={encerrar}
                >
                  {tocando ? "Recusar" : "Desligar ligação"}
                </Botao>
              </>
            )}
          </div>
        </aside>
      ) : null}
    </>
  );
}
