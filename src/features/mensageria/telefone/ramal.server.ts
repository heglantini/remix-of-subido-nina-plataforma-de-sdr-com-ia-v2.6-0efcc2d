import { abrirTelefoneWeb, conferirRamal } from "@/features/servidor/ramal-zadarma";
import { lerNumero, rotuloDoNumero } from "@/features/servidor/telefone-elevenlabs";
import type { ContextoUsuario } from "../configuracao.server";
import { atualizarPresenca } from "./presenca.server";
import { carimbo } from "./gravada";
import { msgLinha } from "./mensagens";
import { telefoneCanonico } from "./numero";
import { agora, http } from "./operacoes.server";
import { portasOuProducao } from "./padrao.server";
import type { PortasTelefone } from "./portas";
import {
  dominioDoRamal,
  lerRamalProtegido,
  loginDoAtendente,
  VALIDADE_MS,
  type PedidoRamal,
  type ResultadoRamal,
} from "./ramal";
import type { ConfigurarRamal, FalhaLinha, LinhaLida, RamalProtegido } from "./tipos";

export async function prepararRamal(
  p: PortasTelefone,
  linha: LinhaLida,
  entrada: ConfigurarRamal,
  origem: string | null,
  chaveVoz: string,
): Promise<RamalProtegido | FalhaLinha> {
  const erro = (texto: string) => msgLinha.camposInvalidos(texto, "navegador");
  const dominio = dominioDoRamal(origem);
  if (!dominio)
    return erro("Abra a Nina no endereço publicado com HTTPS para configurar o telefone.");
  if (linha.provedor !== "sip" || linha.preset !== "zadarma" || !linha.idExterno)
    return erro("O atendimento na Nina exige uma linha da Zadarma.");
  if (!(await p.nina.atendenteAtivo(entrada.membroId)))
    return erro("Selecione um membro ativo da equipe.");
  const salva =
    !entrada.chave && linha.parametros.transferencia === "navegador"
      ? await p.banco.lerRamalWeb(linha.id)
      : null;
  const chave = entrada.chave || salva?.chave;
  const segredo = entrada.segredo || salva?.segredo;
  if (!chave || !segredo) return erro("Preencha Key e Secret da API Zadarma juntos.");
  const lido = await lerNumero(chaveVoz, linha.idExterno, http(p));
  if (
    !lido.ok ||
    lido.numero.id !== linha.idExterno ||
    lido.numero.provedor !== "sip_trunk" ||
    telefoneCanonico(lido.numero.numero) !== telefoneCanonico(linha.numero) ||
    lido.numero.rotulo !== rotuloDoNumero(linha.id) ||
    !lido.numero.loginZadarma
  )
    return erro("Confira o ramal da linha na ElevenLabs e tente de novo.");
  const { ramal, membroId } = entrada;
  const r = lerRamalProtegido({
    ramal,
    membroId,
    dominio,
    chave,
    segredo,
    loginDaNina: lido.numero.loginZadarma,
  });
  if (!r) return erro("Confira as chaves e use um ramal da equipe diferente do ramal da Nina.");
  const resultado = await conferirRamal(r, r.loginDaNina, r.ramal, r.dominio, http(p));
  if (resultado === "ok") return r;
  return erro(
    {
      conta: "Confira se as chaves são da mesma central da linha.",
      ramal: "Confira se o ramal da equipe existe e está sem desvios.",
      dominio: "Ative o Telefone Web na Zadarma e autorize o domínio desta tela.",
      indisponivel: "Não foi possível conferir o ramal na Zadarma. Tente novamente.",
    }[resultado],
  );
}

async function resumo(aba: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(aba));
  return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, "0")).join("");
}

/** Uma única aba por ramal. O segredo da central nunca vai para o aparelho.
 * A abertura entrega somente a credencial temporária do telefone daquela extensão.
 * A chamada só fica elegível após a confirmação do socket pelo navegador. */
export async function ramalLogica(
  ctx: ContextoUsuario,
  pedido: PedidoRamal,
  origem: string | null,
  portas?: PortasTelefone | null,
): Promise<ResultadoRamal> {
  const oculto = { estado: "oculto" } as const;
  const erro = { estado: "erro" } as const;
  try {
    const dominio = dominioDoRamal(origem);
    if (!dominio) return oculto;
    const p = await portasOuProducao(portas);
    if (!p) return oculto;
    const linha = await p.banco.lerLinha();
    if (
      !linha ||
      linha.situacao !== "ativa" ||
      linha.provedor !== "sip" ||
      linha.preset !== "zadarma" ||
      linha.parametros.transferencia !== "navegador"
    )
      return oculto;
    const membro = await p.nina.membroAtivo(ctx);
    if (!membro || membro !== pedido.membroId) return oculto;
    const r = await p.banco.lerRamalWeb(linha.id);
    if (!r || r.membroId !== membro || r.dominio !== dominio) return oculto;
    const { acao } = pedido;
    if (acao === "consultar") return { estado: "disponivel" };
    const aba = await resumo(pedido.aba);
    const g = linha.parametros;
    const anterior = g.presencaRamal;
    if (acao !== "abrir") {
      if (!anterior || anterior.aba !== aba) return oculto;
      if (acao === "assumir") {
        // A sessão do atendente decide o responsável. A função do banco trava a
        // espera original e refaz a conferência antes de registrar o evento do Chat.
        if (
          anterior.estado !== "ocupado" ||
          anterior.toque !== pedido.toque ||
          anterior.pedido?.membro !== membro ||
          anterior.ate <= agora(p) ||
          anterior.reservadoAte <= agora(p)
        )
          return { estado: "chat", assumiu: false };
        const { data, error } = await ctx.supabase.rpc("telefone_assumir_ramal", {
          p_linha: linha.id,
          p_aba: pedido.aba,
          p_toque: pedido.toque,
          p_origem: pedido.origem,
        });
        return { estado: "chat", assumiu: !error && data === true };
      }
      const sinal = "sequencia" in pedido ? pedido : undefined;
      return (await atualizarPresenca(p, linha, () => agora(p), acao, aba, sinal))
        ? { estado: "ok" }
        : erro;
    }
    if (anterior && anterior.ate > agora(p)) return { estado: "ocupado" };
    if (!(await p.edgePronta({ naHora: true, transferencia: true, navegador: true }))) return erro;
    if ((await conferirRamal(r, r.loginDaNina, r.ramal, r.dominio, http(p))) !== "ok") return erro;
    // Só o vencedor da reserva pode pedir a credencial do telefone.
    const novo = {
      ...g,
      atualizadaEm: carimbo(g.atualizadaEm, agora(p)),
      presencaRamal: {
        aba,
        sequencia: 0,
        estado: "conectando" as const,
        ate: agora(p) + VALIDADE_MS,
        reservadoAte: 0,
      },
    };
    if (!(await p.banco.gravarLinha(linha.id, novo, g.atualizadaEm))) return { estado: "ocupado" };
    const login = loginDoAtendente(r);
    let aberto = false;
    try {
      const chave = await abrirTelefoneWeb(r, login, http(p));
      if (!chave || (await p.nina.membroAtivo(ctx)) !== membro) return erro;
      const atual = await p.banco.lerLinhaPorId(linha.id);
      if (
        atual?.situacao !== "ativa" ||
        atual.parametros.atualizadaEm !== novo.atualizadaEm ||
        novo.presencaRamal.ate <= agora(p)
      )
        return erro;
      aberto = true;
      return { estado: "aberto", login, chave };
    } finally {
      if (!aberto)
        await atualizarPresenca(p, { ...linha, parametros: novo }, () => agora(p), "sair", aba);
    }
  } catch {
    return erro;
  }
}
