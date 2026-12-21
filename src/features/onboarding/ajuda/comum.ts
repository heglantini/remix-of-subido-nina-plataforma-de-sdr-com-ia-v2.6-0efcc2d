import { useEffect, useState } from "react";

import type { Etapa } from "../estado";

/** As etapas com formulário, onde a miniatura fica no canto. Nas outras a Nina já está no palco. */
export const ETAPAS_COM_AJUDA: readonly Etapa[] = ["conexao", "cerebro", "voz"];

/** A consulta de mídia, viva (o desenho do celular não é o do computador encolhido). */
export function useMedia(consulta: string): boolean {
  const ler = () => {
    try {
      return typeof window !== "undefined" && !!window.matchMedia?.(consulta).matches;
    } catch {
      return false;
    }
  };
  const [vale, setVale] = useState(ler);
  useEffect(() => {
    let lista: MediaQueryList | null = null;
    try {
      lista = window.matchMedia(consulta);
    } catch {
      return;
    }
    const aoMudar = () => setVale(lista!.matches);
    aoMudar();
    lista.addEventListener("change", aoMudar);
    return () => lista?.removeEventListener("change", aoMudar);
  }, [consulta]);
  return vale;
}

/** `true` depois de `ms` (e de novo `false` quando `ligado` cai). Para o que entra com atraso. */
export function useDepoisDe(ligado: boolean, ms: number): boolean {
  const [passou, setPassou] = useState(false);
  useEffect(() => {
    if (!ligado) {
      setPassou(false);
      return;
    }
    const t = setTimeout(() => setPassou(true), ms);
    return () => clearTimeout(t);
  }, [ligado, ms]);
  return ligado && passou;
}
