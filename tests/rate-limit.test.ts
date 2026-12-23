import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let reply: () => Promise<{ data: unknown; error: unknown }>;
const calls: Record<string, unknown>[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  getSecretKey: () => "test-secret-key",
  createAdminClient: () => ({
    rpc: (_name: string, args: Record<string, unknown>) => {
      calls.push(args);
      return { abortSignal: () => reply() };
    },
  }),
}));

const { rateLimit } = await import("@/lib/rate-limit");
const { hashIp } = await import("@/lib/form-token");

beforeEach(() => {
  calls.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("rateLimit", () => {
  it("devolve a decisão do banco e nunca envia o IP", async () => {
    reply = async () => ({ data: true, error: null });
    expect(await rateLimit("responses", "203.0.113.7", 60, 60_000)).toBe(true);
    expect(calls[0]).toEqual({ p_key: `responses:${hashIp("203.0.113.7")}`, p_limit: 60, p_window_seconds: 60 });

    reply = async () => ({ data: false, error: null });
    expect(await rateLimit("responses", "203.0.113.7", 60, 60_000)).toBe(false);
    expect(console.warn).toHaveBeenCalledWith("[rate-limit]", "responses");
  });

  it.each([
    ["erro", async () => ({ data: null, error: { message: "função ausente" } })],
    ["exceção", async () => Promise.reject(new Error("timeout"))],
  ])("com %s no banco, usa a memória e não derruba o formulário", async (name, failing) => {
    reply = failing as typeof reply;
    const hit = () => rateLimit(`reserva-${name}`, "203.0.113.8", 2, 60_000);
    expect([await hit(), await hit(), await hit()]).toEqual([true, true, false]);
  });
});

describe("rotas públicas com limite estourado", () => {
  it.each(["responses", "events", "meta", "uploads"])("/%s responde 429 sem tocar no banco", async (route) => {
    reply = async () => ({ data: false, error: null });
    const { POST } = await import(`@/app/api/public/forms/[slug]/${route}/route.ts`);
    const response = await POST(new Request(`http://localhost/api/public/forms/x/${route}`, { method: "POST", body: "{}" }), {
      params: Promise.resolve({ slug: "pesquisa" }),
    });
    expect(response.status).toBe(429);
    expect(calls).toHaveLength(1);
  });
});
