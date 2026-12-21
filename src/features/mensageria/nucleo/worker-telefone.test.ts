// @vitest-environment node
// O worker com a telefonia (spec, seção 9.6): a reconciliação de quem atende corre
// ao lado das presas, com o prazo da passada (o limite duro menos a reserva do fim), e não muda a
// resposta nem derruba o worker. Os mocks seguem os de rota-cron.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rodarLaco: vi.fn(),
  marcarWorkerVisto: vi.fn(),
  conferirChaveDoMotor: vi.fn(),
  prepararCopia: vi.fn(),
  pendenciasDoMotor: vi.fn(),
  acordarMotor: vi.fn(),
  esperarJanelaDoToque: vi.fn(),
  fecharLigacoesPresas: vi.fn(),
  reconciliarNoWorker: vi.fn(),
}));
vi.mock("@/features/mensageria/nucleo/ciclo.server", () => ({
  rodarLaco: m.rodarLaco,
  achouTrabalho: () => false,
  ORCAMENTO_LACO_MS: 45_000,
}));
vi.mock("@/features/mensageria/nucleo/banco.server", () => ({
  marcarWorkerVisto: m.marcarWorkerVisto,
}));
vi.mock("@/features/mensageria/nucleo/motor.server", async (original) => ({
  ...(await original<typeof import("@/features/mensageria/nucleo/motor.server")>()),
  conferirChaveDoMotor: m.conferirChaveDoMotor,
  prepararCopia: m.prepararCopia,
  pendenciasDoMotor: m.pendenciasDoMotor,
  acordarMotor: m.acordarMotor,
  esperarJanelaDoToque: m.esperarJanelaDoToque,
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/features/mensageria/ligacoes/presas.server", () => ({
  fecharLigacoesPresas: m.fecharLigacoesPresas,
}));
vi.mock("@/features/mensageria/telefone/atende.server", () => ({
  reconciliarNoWorker: m.reconciliarNoWorker,
}));

const { processarWorker } = await import("./worker.server");
const { FOLGA_CORTE_MS } = await import("./prazo");

const CHAVE = "a".repeat(64);
const pedido = () =>
  new Request("https://app.exemplo/api/public/cron/mensageria", {
    method: "POST",
    headers: { "x-nina-motor": CHAVE },
  });

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.rodarLaco.mockResolvedValue({ duracao_ms: 1, passadas: 3 });
  m.marcarWorkerVisto.mockResolvedValue(true);
  m.conferirChaveDoMotor.mockImplementation(async (c: string) => c === CHAVE);
  m.prepararCopia.mockResolvedValue("pronta");
  m.pendenciasDoMotor.mockResolvedValue({
    proximoEm: null,
    vencidoDesde: null,
    atrasadoDesde: null,
  });
  m.esperarJanelaDoToque.mockResolvedValue(undefined);
  m.fecharLigacoesPresas.mockResolvedValue("nenhuma");
  m.reconciliarNoWorker.mockResolvedValue("nada");
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("o worker e quem atende na linha (seção 9.6)", () => {
  it("a reconciliação roda ao lado das presas, com o prazo da passada menos a reserva do fim, não o das presas", async () => {
    const inicio = Date.now();
    const r = await processarWorker(pedido(), { via: "site" }, inicio);
    expect(r.status).toBe(200);
    expect(m.reconciliarNoWorker).toHaveBeenCalledTimes(1);
    const { limiteMs } = m.reconciliarNoWorker.mock.calls[0]![0] as { limiteMs: number };
    expect(limiteMs).toBe(inicio + 45_000 + FOLGA_CORTE_MS - 3_000);
    const { fimEm } = m.fecharLigacoesPresas.mock.calls[0]![0] as { fimEm: number };
    expect(limiteMs).toBeGreaterThan(fimEm);
    // a resposta não ganha campo novo
    expect(await r.json()).toEqual({ duracao_ms: 1, passadas: 3, toque: null, presas: "nenhuma" });
  });

  it("a reconciliação que falha não derruba o worker nem muda a resposta", async () => {
    m.reconciliarNoWorker.mockRejectedValue(new Error("fora"));
    const r = await processarWorker(pedido(), { via: "site" }, Date.now());
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ duracao_ms: 1, passadas: 3, toque: null, presas: "nenhuma" });
  });

  it("P2-16: a espera da reconciliação tem teto: a resposta sai no limite mesmo com ela ainda no ar", async () => {
    // a reconciliação que nunca termina, numa passada que já está a 200 ms do limite
    m.reconciliarNoWorker.mockReturnValue(new Promise(() => {}));
    const inicio = Date.now() - (45_000 + FOLGA_CORTE_MS - 3_000) + 200;
    const antes = Date.now();
    const r = await processarWorker(pedido(), { via: "site" }, inicio);
    expect(r.status).toBe(200);
    expect(Date.now() - antes).toBeLessThan(2_000);
    expect(await r.json()).toMatchObject({ presas: "nenhuma" });
  });

  it("pedido recusado não reconcilia", async () => {
    const r = await processarWorker(
      new Request("https://app.exemplo/x", { method: "POST", headers: { "x-nina-motor": "b" } }),
      { via: "site" },
      Date.now(),
    );
    expect(r.status).toBe(401);
    expect(m.reconciliarNoWorker).not.toHaveBeenCalled();
  });
});
