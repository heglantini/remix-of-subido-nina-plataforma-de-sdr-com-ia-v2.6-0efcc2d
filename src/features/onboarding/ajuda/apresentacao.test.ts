import { afterEach, describe, expect, it, vi } from "vitest";

import { jaSeApresentou, marcarApresentada, PREFIXO_APRESENTADA } from "./apresentacao";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("apresentação da Nina de ajuda", () => {
  it("uma vez por conta", () => {
    expect(jaSeApresentou("u1")).toBe(false);
    marcarApresentada("u1");
    expect(jaSeApresentou("u1")).toBe(true);
    expect(jaSeApresentou("u2")).toBe(false);
    expect(window.localStorage.getItem(PREFIXO_APRESENTADA + "u1")).toBe("1");
  });

  it("sem conta conhecida, não grava e sempre apresenta", () => {
    marcarApresentada(null);
    expect(jaSeApresentou(null)).toBe(false);
    expect(window.localStorage.length).toBe(0);
  });

  it("localStorage bloqueado não lança", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    expect(() => marcarApresentada("u1")).not.toThrow();
    expect(jaSeApresentou("u1")).toBe(false);
  });
});
