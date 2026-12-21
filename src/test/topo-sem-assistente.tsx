import type { ReactNode } from "react";

import { tf } from "@/features/plataforma/ligacoes/estilosTelefone";

// O topo da área Ligações sem o assistente, para os testes dos cartões de sempre (o das ligações pelo
// WhatsApp e o da linha de telefone). No app, o topo é o do assistente (assistente/Assistente.tsx):
// enquanto um tipo não está ligado, o convite e o "Acrescentar" ficam no lugar do cartão dele. Os
// cartões continuam no app (o tipo ligado, a ativação pela metade, um erro, a pendência, os Ajustes, e
// as gavetas que o assistente abre), e estes testes olham o que eles fazem; então o topo volta a ser os
// dois cartões lado a lado, como antes do assistente. O topo com o assistente tem os testes dele
// (la1-assistente.test.tsx).
//
// Uso, no arquivo de teste:
//   vi.mock("@/features/plataforma/ligacoes/assistente/Assistente", () => import("./topo-sem-assistente"));

export function TopoComAssistente({
  topoWhats,
  cartaoLinha,
}: {
  topoWhats: ReactNode;
  cartaoLinha: ReactNode;
}) {
  if (!cartaoLinha) return <>{topoWhats}</>;
  return (
    <div className={tf.tfTopo} data-lg-topos="">
      {topoWhats}
      {cartaoLinha}
    </div>
  );
}
