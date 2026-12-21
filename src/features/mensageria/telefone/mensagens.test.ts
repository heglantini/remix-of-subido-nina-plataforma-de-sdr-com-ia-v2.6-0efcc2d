// As mensagens fixas da linha: sem travessão, sem texto cru do provedor, e o rótulo do número
// achado na conta (S3) limpo antes de entrar no texto.
import { describe, expect, it } from "vitest";

import { FALA_NAO_LIGAR_OBRIGADA, FALA_NAO_LIGAR_REGISTRADO } from "./falas";
import { msgLigarTelefone, msgLinha, textoDaRecusa, textoManualDaLinha } from "./mensagens";
import { MENSAGEM_FUNCOES_VELHAS, MOTIVOS_RECUSA_TELEFONE } from "./tipos";

describe("as mensagens da linha", () => {
  it("nenhum texto tem travessão", () => {
    const textos: string[] = [
      MENSAGEM_FUNCOES_VELHAS,
      FALA_NAO_LIGAR_REGISTRADO,
      FALA_NAO_LIGAR_OBRIGADA,
      textoManualDaLinha("abcdef00-0000-4000-8000-000000000000"),
      ...MOTIVOS_RECUSA_TELEFONE.map((m) => textoDaRecusa(m)),
    ];
    for (const fn of Object.values(msgLinha))
      textos.push((fn as (t: string) => { mensagem: string })("Texto do campo.").mensagem);
    for (const fn of Object.values(msgLigarTelefone)) {
      const r = (fn as (m?: string) => { mensagem: string })("sem_linha");
      textos.push(r.mensagem);
    }
    for (const t of textos) expect(t).not.toContain("—");
  });

  it("U8: a confirmação da voz fala só desta linha", () => {
    expect(FALA_NAO_LIGAR_REGISTRADO).toBe(
      "Anotei: não vamos mais ligar para este número por esta linha.",
    );
  });

  it("S3: numero_ja_na_conta com o rótulo, limpo e curto", () => {
    expect(msgLinha.numeroJaNaConta("Recepção").mensagem).toContain('com o nome "Recepção"');
    const sujo = msgLinha.numeroJaNaConta('a"b\u0007c\n  d').mensagem;
    expect(sujo).toContain('com o nome "a b c d"');
    const longo = msgLinha.numeroJaNaConta("x".repeat(200)).mensagem;
    expect(longo).toContain(`"${"x".repeat(59)}…"`);
    expect(msgLinha.numeroJaNaConta().mensagem).not.toContain("com o nome");
    expect(msgLinha.numeroJaNaConta("  ").mensagem).not.toContain("com o nome");
    expect(msgLinha.numeroJaNaConta().campo).toBe("numero");
  });

  it("os textos novos da importação incerta (S3 e U4)", () => {
    expect(msgLinha.numeroAindaNaoAparece()).toEqual({
      ok: false,
      erro: "numero_ainda_nao_aparece",
      mensagem: "A ElevenLabs ainda não mostra o número. Tente de novo em alguns minutos.",
    });
    expect(msgLinha.numeroDuplicadoNaConta().erro).toBe("numero_duplicado_na_conta");
    expect(msgLinha.cedoParaDesistir().erro).toBe("cedo_para_desistir");
    expect(msgLinha.importacaoPendente().erro).toBe("com_pendencias");
  });
});
