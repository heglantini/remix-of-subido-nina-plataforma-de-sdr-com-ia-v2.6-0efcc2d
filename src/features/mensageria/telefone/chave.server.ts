// A linha de telefone na troca da chave da voz (spec, seção 9.10). Os gêmeos e o
// número da linha ficam na conta da ElevenLabs da chave guardada: com a linha, a chave fica presa
// como com as ligações pelo WhatsApp (D22), e a chave nova só entra se lê tudo (D29). Sem as portas
// (a fábrica de produção sem o adaptador), nada é lido.
import type { PortasTelefone } from "./portas";

/**
 * O que a chave nova precisa ler: os gêmeos (linha_id_externo) e o número da linha. "presa" = a
 * linha está num estado que não dá para conferir (ativando, desativando, com_pendencias, ou com uma
 * importação pendente): recusa com a chave presa. null = sem as portas ou sem linha. Lança se o
 * banco falhar.
 */
export async function recursosDaLinha(
  portas?: PortasTelefone | null,
): Promise<{ agentes: string[]; numero: string | null } | "presa" | null> {
  const { portasOuProducao } = await import("./padrao.server");
  const p = await portasOuProducao(portas);
  if (!p) return null;
  const linha = await p.banco.lerLinha();
  if (!linha) return null;
  if (linha.situacao !== "ativa" || linha.parametros.importando) return "presa";
  const gemeos = await p.banco.listarGemeos();
  return {
    agentes: gemeos.flatMap((g) => (g.linhaIdExterno ? [g.linhaIdExterno] : [])),
    numero: linha.idExterno,
  };
}
