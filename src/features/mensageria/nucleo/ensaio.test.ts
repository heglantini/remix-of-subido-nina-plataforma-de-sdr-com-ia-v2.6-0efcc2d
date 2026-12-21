// AG5: o valor do segredo NINA_ENSAIO_PAUSA (as etapas pausadas no ensaio da volta de versão).
import { afterEach, describe, expect, it, vi } from "vitest";

import { lerPausaDoEnsaio, pausaDoEnsaio, pegarComTrava } from "./ensaio";

describe("AG5: o valor da trava de ensaio", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("as etapas conhecidas, com espaços e sem diferença de maiúsculas", () => {
    expect(pausaDoEnsaio("envios")).toEqual({ envios: true, rodadas: false, desconhecido: false });
    expect(pausaDoEnsaio("envios,rodadas")).toEqual({
      envios: true,
      rodadas: true,
      desconhecido: false,
    });
    expect(pausaDoEnsaio(" RODADAS , envios ,")).toEqual({
      envios: true,
      rodadas: true,
      desconhecido: false,
    });
    expect(pausaDoEnsaio("rodadas")).toEqual({ envios: false, rodadas: true, desconhecido: false });
  });

  it("ausente, vazio ou só separadores: nada pausado", () => {
    for (const v of [undefined, null, "", " ", ",", " , , ", 1, {}]) {
      expect(pausaDoEnsaio(v)).toEqual({ envios: false, rodadas: false, desconhecido: false });
    }
  });

  it("qualquer item desconhecido pausa as duas", () => {
    for (const v of ["envios,x", "tudo", "envio", "rodada", "envios;rodadas", "fila:abc"]) {
      expect(pausaDoEnsaio(v)).toEqual({ envios: true, rodadas: true, desconhecido: true });
    }
  });

  it("a leitura do ambiente avisa o item desconhecido sem o valor", () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("NINA_ENSAIO_PAUSA", "envios,segredo-123");
    expect(lerPausaDoEnsaio()).toMatchObject({ envios: true, rodadas: true });
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(aviso.mock.calls)).not.toContain("segredo-123");
    aviso.mockClear();
    vi.stubEnv("NINA_ENSAIO_PAUSA", "envios");
    expect(lerPausaDoEnsaio()).toMatchObject({ envios: true, rodadas: false });
    expect(aviso).not.toHaveBeenCalled();
  });

  it("a trava: com a etapa pausada, vazio sem chamar a pegada; senão, a pegada (e o que ela lança)", async () => {
    const pegada = vi.fn(async () => [1, 2]);
    vi.stubEnv("NINA_ENSAIO_PAUSA", "envios");
    expect(await pegarComTrava("envios", pegada)).toEqual([]);
    expect(pegada).not.toHaveBeenCalled();
    expect(await pegarComTrava("rodadas", pegada)).toEqual([1, 2]);
    expect(pegada).toHaveBeenCalledTimes(1);
    vi.stubEnv("NINA_ENSAIO_PAUSA", "");
    expect(await pegarComTrava("envios", pegada)).toEqual([1, 2]);
    await expect(
      pegarComTrava("envios", async () => Promise.reject(new Error("rpc"))),
    ).rejects.toThrow("rpc");
  });
});
