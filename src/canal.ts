// O canal desta Nina: a da VIA ou a do Subido. O código é um só para os dois; esta linha decide a marca.
//
// O que o canal muda:
// - a chave da telemetria (o script no <head>, em src/routes/__root.tsx);
// - o data-marca do <html>, que o servidor já entrega: os tokens da marca Subido
//   (src/styles/marcas/subido.css) valem desde a primeira pintura, sem piscar;
// - o logo que assina o login e o menu (src/components/marca/Marca.tsx);
// - o tema escuro: o Subido é sempre claro, sem o botão de tema (src/components/tema/).
//
// O que não muda: os componentes, as regras de CSS, as interações e a fonte (a Geist, nos dois).

export type Canal = "via" | "subido";

export const CANAL: Canal = "subido";

export type ConfigDoCanal = {
  canal: Canal;
  /** A chave da solução na telemetria (o cartão dela na plataforma). */
  telemetria: string;
  /** Se a pessoa pode trocar para o tema escuro. Sem ele, a página é clara desde a primeira pintura. */
  temaEscuro: boolean;
};

const CONFIGS: Record<Canal, ConfigDoCanal> = {
  via: { canal: "via", telemetria: "nina-sdr-viver-de-ia", temaEscuro: true },
  subido: { canal: "subido", telemetria: "nina-sdr-subido", temaEscuro: false },
};

export function configDoCanal(canal: Canal): ConfigDoCanal {
  return CONFIGS[canal];
}

/** A configuração do canal desta Nina. */
export const MARCA = configDoCanal(CANAL);
