import { describe, expect, it, vi } from "vitest";
import { buildCapiPayload, capiAvailability, getCapiToken, sendCapiEvents, type ServerEvent } from "@/lib/tracking/capi";
import { browserMirrorEvent, completionServerEvents } from "@/lib/tracking/server-events";
import { isContactRequested, parseTrackingSettings, toTrackingConfig, trackingConfigSchema } from "@/lib/tracking/settings";
import { createBlock } from "@/lib/form-schema/factory";
import { emptyFormSchema } from "@/lib/form-schema/schema";
import { funnelRates, formatRate } from "@/lib/responses/funnel";

vi.mock("next/server", () => ({ after: vi.fn() }));

const event: ServerEvent = {
  eventName: "Lead",
  eventId: "lead.r1",
  eventTime: 1_800_000_000,
  eventSourceUrl: "https://forms.exemplo.com/f/avaliacao",
  clientIpAddress: "203.0.113.5",
  clientUserAgent: "Mozilla/5.0",
  fbp: "fb.1.1700000000000.123456",
  customData: { content_name: "Avaliação", content_category: "form" },
};

describe("Conversions API", () => {
  it("monta o payload no formato do Meta, com event_id e sem dados do formulário", () => {
    expect(buildCapiPayload([event], "TEST123")).toEqual({
      data: [
        {
          event_name: "Lead",
          event_time: 1_800_000_000,
          event_id: "lead.r1",
          event_source_url: "https://forms.exemplo.com/f/avaliacao",
          action_source: "website",
          user_data: { client_ip_address: "203.0.113.5", client_user_agent: "Mozilla/5.0", fbp: "fb.1.1700000000000.123456" },
          custom_data: { content_name: "Avaliação", content_category: "form" },
        },
      ],
      test_event_code: "TEST123",
    });
  });

  it("token: específico do Pixel tem prioridade; disponibilidade não expõe o valor", () => {
    const env = { META_CAPI_ACCESS_TOKEN: "padrao", META_CAPI_ACCESS_TOKEN_999999: "especifico" } as unknown as NodeJS.ProcessEnv;
    expect(getCapiToken("999999", env)).toBe("especifico");
    expect(getCapiToken("111111", env)).toBe("padrao");
    const availability = capiAvailability(env);
    expect(availability).toEqual({ defaultToken: true, pixelIds: ["999999"] });
    expect(JSON.stringify(availability)).not.toContain("especifico");
  });

  it("sem token não chama a rede", async () => {
    const fetchImpl = vi.fn();
    const result = await sendCapiEvents("123456", [event], { env: {} as NodeJS.ProcessEnv, fetchImpl });
    expect(result).toMatchObject({ ok: false, skipped: true });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("envia para a Graph API com o token no corpo (nunca na URL)", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ events_received: 1 }), { status: 200 }));
    const env = { META_CAPI_ACCESS_TOKEN: "segredo", META_GRAPH_API_VERSION: "v99.0" } as unknown as NodeJS.ProcessEnv;
    const result = await sendCapiEvents("123456", [event], { env, fetchImpl });
    expect(result).toEqual({ ok: true, received: 1 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v99.0/123456/events");
    expect(url).not.toContain("segredo");
    expect(JSON.parse(init.body as string)).toMatchObject({ access_token: "segredo", data: [{ event_id: "lead.r1" }] });
  });

  it("erro da API vira resultado de erro (sem lançar)", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { message: "Invalid token" } }), { status: 400 }));
    const env = { META_CAPI_ACCESS_TOKEN: "x" } as unknown as NodeJS.ProcessEnv;
    expect(await sendCapiEvents("123456", [event], { env, fetchImpl })).toEqual({ ok: false, error: "Invalid token" });
  });
});

describe("regras de envio pelo servidor", () => {
  const schema = emptyFormSchema();
  const wants = createBlock("yes_no");
  wants.title = "Quer contato?";
  schema.blocks = [wants];
  const form = (settings: Record<string, unknown>, pixel: string | null = "123456") => ({
    title: "Avaliação",
    meta_pixel_id: pixel,
    tracking_settings: { enabled: true, conversionsApi: true, ...settings },
  });
  const visitor = { ip: "203.0.113.5", userAgent: "UA", consent: true };
  const url = "https://x/f/avaliacao";

  it("Lead (+Contact quando pedido) com event_id da resposta", () => {
    const f = form({ events: { pageView: true, viewContent: true, lead: true, contact: true }, contactBlockIds: [wants.id] });
    const yes = completionServerEvents(f, schema, { [wants.id]: true }, "r9", visitor, url, 1_800_000_000_000);
    expect(yes?.events.map((e) => [e.eventName, e.eventId])).toEqual([
      ["Lead", "lead.r9"],
      ["Contact", "contact.r9"],
    ]);
    const no = completionServerEvents(f, schema, { [wants.id]: false }, "r9", visitor, url);
    expect(no?.events.map((e) => e.eventName)).toEqual(["Lead"]);
  });

  it("não envia sem consentimento, com CAPI desligada, rastreamento inativo ou evento desligado", () => {
    expect(completionServerEvents(form({}), schema, {}, "r", { ...visitor, consent: false }, url)).toBeNull();
    expect(completionServerEvents(form({ conversionsApi: false }), schema, {}, "r", visitor, url)).toBeNull();
    expect(completionServerEvents(form({ enabled: false }), schema, {}, "r", visitor, url)).toBeNull();
    expect(completionServerEvents(form({}, null), schema, {}, "r", visitor, url)).toBeNull();
    expect(browserMirrorEvent(form({ events: { pageView: false, viewContent: true, lead: true, contact: false } }), "PageView", "pv.x", visitor, url)).toBeNull();
  });

  it("sem exigir consentimento, o servidor envia mesmo sem a flag", () => {
    expect(completionServerEvents(form({ requireConsent: false }), schema, {}, "r", { ...visitor, consent: false }, url)?.events).toHaveLength(1);
  });
});

describe("configuração de rastreamento", () => {
  it("padrões seguros: desligado, consentimento exigido, Lead/PageView/ViewContent ativos", () => {
    expect(parseTrackingSettings({})).toEqual({
      enabled: false,
      requireConsent: true,
      events: { pageView: true, viewContent: true, lead: true, contact: false },
      contactBlockIds: [],
      conversionsApi: false,
    });
    expect(parseTrackingSettings("lixo").enabled).toBe(false);
  });

  it("ID do Pixel inválido é descartado", () => {
    expect(toTrackingConfig("abc", {}).pixelId).toBeNull();
    expect(trackingConfigSchema.safeParse({ pixelId: "12" }).success).toBe(false);
  });

  it("pedido de contato: texto preenchido conta; Sim/Não só com Sim", () => {
    const schema = emptyFormSchema();
    const phone = createBlock("phone");
    const yn = createBlock("yes_no");
    schema.blocks = [phone, yn];
    const s = parseTrackingSettings({ contactBlockIds: [phone.id, yn.id] });
    expect(isContactRequested(s, schema, {})).toBe(false);
    expect(isContactRequested(s, schema, { [phone.id]: "  " })).toBe(false);
    expect(isContactRequested(s, schema, { [yn.id]: false })).toBe(false);
    expect(isContactRequested(s, schema, { [yn.id]: true })).toBe(true);
    expect(isContactRequested(s, schema, { [phone.id]: "+55 11 99999-0000" })).toBe(true);
  });
});

describe("analytics: taxas do funil", () => {
  it("calcula conversão, início e conclusão", () => {
    const r = funnelRates({ views: 200, starts: 80, completes: 50 });
    expect(r).toEqual({ conversion: 25, startRate: 40, completionRate: 62.5 });
    expect(formatRate(r.completionRate)).toBe("62,5%");
  });
  it("sem visualizações não divide por zero", () => {
    expect(funnelRates({ views: 0, starts: 0, completes: 0 }).conversion).toBeNull();
    expect(formatRate(null)).toBe("—");
  });
});
