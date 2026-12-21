import { useEffect, useRef, useState, type ReactNode, type Ref, type TextareaHTMLAttributes } from "react";
import { BotaoDitar, FaixaDitado, useDitarCampo, type OpcoesDitarCampo } from "@/components/ditado/Ditar";
import { BotaoMelhorar, LinhaEmProva, useMelhorarCampo, type OpcoesMelhorarCampo } from "@/components/melhorar";
import { MensagemCampo, classesCampo as campo } from "./Campo";
import { cx, type Classes } from "./cx";
import estilos from "./AreaTexto.module.css";

const s = estilos as Classes<"area" | "contador" | "topoFim">;

/** O ditado do campo: o limite (quando não é o `maxCaracteres`) e de quem é o texto. */
export type DitarAreaTexto = boolean | Pick<OpcoesDitarCampo, "limite" | "chave">;

/**
 * O "Melhorar" do campo: o tipo do texto, o limite (padrão: o `maxCaracteres`), de quem é o texto, a
 * validação do candidato, o que roda depois do "Manter" e o grupo ocupado (salvando, enviando).
 */
export type MelhorarAreaTexto = Pick<
  OpcoesMelhorarCampo,
  "tipo" | "chave" | "validar" | "aoConfirmar" | "ocupado" | "campoOnboarding"
> & {
  limite?: number | undefined;
};

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id" | "rows" | "maxLength"> & {
  id: string;
  rotulo: string;
  erro?: string | undefined;
  dica?: ReactNode;
  /** Altura inicial em linhas (padrão 4). Onde há `field-sizing`, cresce com o texto. */
  linhas?: number | undefined;
  /** Limite de caracteres. Com `value` controlado, mostra "n/máx"; sem ele, "Até máx". */
  maxCaracteres?: number | undefined;
  /**
   * O botão Ditar na linha do rótulo: o texto falado entra no cursor, sem passar do `maxCaracteres`
   * (ou do `limite` dado). Só em campo de frase, nunca em nome, telefone, e-mail ou número. Aparece só
   * com um ProvedorDitado em volta e num navegador que grava áudio.
   */
  ditar?: DitarAreaTexto | undefined;
  /**
   * A varinha "Melhorar" ao lado do Ditar: a Nina reescreve o texto, que fica em prova embaixo do campo
   * ("Manter" ou "Voltar ao meu texto") sem passar pelo `onChange` antes da escolha. Aparece só com um
   * ProvedorDitado que tenha `melhorar`.
   */
  melhorar?: MelhorarAreaTexto | undefined;
};

/**
 * Texto longo. Raio de item e não pílula: pílula com três linhas lê como balão.
 * O contador só conta quando o pai controla o valor.
 */
export function AreaTexto({ ditar, melhorar, ...props }: Props) {
  if (melhorar) {
    return <AreaTextoMelhoravel {...props} melhorar={melhorar} ditar={ditar === true ? {} : ditar || null} />;
  }
  if (ditar) return <AreaTextoDitavel {...props} opcoes={ditar === true ? {} : ditar} />;
  return <Area {...props} />;
}

/** O campo com o "Melhorar" (e o Ditar, se pedido): o candidato em prova fica no hook, não no pai. */
function AreaTextoMelhoravel({
  melhorar: opcoes,
  ditar,
  value,
  onChange,
  ...props
}: Omit<Props, "ditar" | "melhorar"> & {
  melhorar: MelhorarAreaTexto;
  ditar: Pick<OpcoesDitarCampo, "limite" | "chave"> | null;
}) {
  const campoRef = useRef<HTMLTextAreaElement>(null);
  const desligado = !!props.disabled || !!props.readOnly;
  // ditando neste campo, a varinha fica apagada; com a Nina trabalhando, o Ditar (um desliga o outro)
  const [ditando, setDitando] = useState(false);
  const { limite, ...resto } = opcoes;
  const melhoria = useMelhorarCampo({
    campo: campoRef,
    ...resto,
    limite: limite ?? props.maxCaracteres ?? 2_000,
    desligado,
    ocupado: !!opcoes.ocupado || ditando,
  });
  const ditado = useDitarCampo({
    campo: campoRef,
    ...(ditar ?? {}),
    desligado: desligado || melhoria.estado === "trabalhando",
  });
  useEffect(() => setDitando(ditado.fase !== "parado"), [ditado.fase]);
  return (
    <Area
      {...props}
      value={typeof value === "string" ? melhoria.mostrar(value) : value}
      readOnly={melhoria.somenteLeitura(props.readOnly)}
      onChange={melhoria.aoMudar(onChange)}
      campoRef={campoRef}
      acao={
        <>
          <BotaoMelhorar melhoria={melhoria} />
          {ditar ? <BotaoDitar ditado={ditado} /> : null}
        </>
      }
      faixa={
        <>
          {ditar ? <FaixaDitado ditado={ditado} /> : null}
          <LinhaEmProva melhoria={melhoria} />
        </>
      }
    />
  );
}

function AreaTextoDitavel({
  opcoes,
  ...props
}: Omit<Props, "ditar" | "melhorar"> & { opcoes: Pick<OpcoesDitarCampo, "limite" | "chave"> }) {
  const campoRef = useRef<HTMLTextAreaElement>(null);
  const ditado = useDitarCampo({
    campo: campoRef,
    ...opcoes,
    desligado: !!props.disabled || !!props.readOnly,
  });
  return (
    <Area
      {...props}
      campoRef={campoRef}
      acao={<BotaoDitar ditado={ditado} />}
      faixa={<FaixaDitado ditado={ditado} />}
    />
  );
}

function Area({
  id,
  rotulo,
  erro,
  dica,
  linhas = 4,
  maxCaracteres,
  className,
  campoRef,
  acao,
  faixa,
  ...area
}: Omit<Props, "ditar" | "melhorar"> & {
  campoRef?: Ref<HTMLTextAreaElement> | undefined;
  /** O controle na linha do rótulo, antes do contador (o Ditar). */
  acao?: ReactNode;
  /** O que fica logo abaixo da caixa, antes da dica (a faixa do ditado). */
  faixa?: ReactNode;
}) {
  const idContador = `${id}-contador`;
  const descricao = [
    erro ? `${id}-erro` : dica ? `${id}-dica` : null,
    maxCaracteres ? idContador : null,
  ]
    .filter(Boolean)
    .join(" ");
  const usados = typeof area.value === "string" ? area.value.length : null;
  const perto = maxCaracteres && usados !== null && usados >= maxCaracteres * 0.9;

  const contador = maxCaracteres ? (
    <span
      id={idContador}
      className={s.contador}
      data-perto={perto || undefined}
      aria-live={perto ? "polite" : undefined}
    >
      {usados !== null ? `${usados}/${maxCaracteres}` : `Até ${maxCaracteres} caracteres`}
    </span>
  ) : null;

  return (
    <div className={cx(campo.campo, className)} data-campo data-invalido={erro ? "" : undefined}>
      <div className={campo.topo}>
        <label htmlFor={id} className={campo.rotulo}>
          {rotulo}
        </label>
        {acao ? (
          <span className={s.topoFim}>
            {acao}
            {contador}
          </span>
        ) : (
          contador
        )}
      </div>
      <textarea
        {...area}
        ref={campoRef}
        id={id}
        rows={linhas}
        maxLength={maxCaracteres}
        className={s.area}
        aria-invalid={erro ? true : undefined}
        aria-describedby={descricao || undefined}
      />
      {faixa}
      <MensagemCampo id={id} erro={erro} dica={dica} />
    </div>
  );
}
