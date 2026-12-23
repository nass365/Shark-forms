import { afterEach, describe, expect, it, vi } from "vitest";
import { hashIp, issueFormToken, verifyFormToken, TOKEN_MAX_AGE_MS } from "@/lib/form-token";
import { guardSubmission } from "@/lib/submission-guard";
import { dateBounds, filtersToSearch, parseResponseFilters } from "@/lib/responses/filters";
import { buildResponsesCsv, csvCell, CSV_BOM } from "@/lib/responses/csv";
import { createBlock } from "@/lib/form-schema/factory";
import { emptyFormSchema } from "@/lib/form-schema/schema";
import { formatDateTime } from "@/lib/format";

const FORM = "11111111-1111-4111-8111-111111111111";

describe("token anti-spam", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("aceita página aberta antes da troca do segredo", () => {
    const old = issueFormToken(FORM);
    vi.stubEnv("FORM_TOKEN_SECRET", "segredo-novo");
    expect(verifyFormToken(FORM, old).ok).toBe(true);
  });

  it("token novo não depende da chave do Supabase, e outro segredo é recusado", () => {
    vi.stubEnv("FORM_TOKEN_SECRET", "segredo-novo");
    const token = issueFormToken(FORM);
    vi.stubEnv("SUPABASE_SECRET_KEY", "chave-trocada");
    expect(verifyFormToken(FORM, token).ok).toBe(true);
    vi.stubEnv("FORM_TOKEN_SECRET", "outro-segredo");
    expect(verifyFormToken(FORM, token)).toEqual({ ok: false, reason: "invalid" });
  });

  it("aceita token válido e informa a idade", () => {
    const now = 1_800_000_000_000;
    const token = issueFormToken(FORM, now - 5000);
    expect(verifyFormToken(FORM, token, now)).toEqual({ ok: true, ageMs: 5000 });
  });

  it("recusa token de outro formulário, adulterado, vazio ou expirado", () => {
    const now = 1_800_000_000_000;
    const token = issueFormToken(FORM, now);
    expect(verifyFormToken("22222222-2222-4222-8222-222222222222", token, now)).toEqual({ ok: false, reason: "invalid" });
    expect(verifyFormToken(FORM, token.replace(/.$/, (c) => (c === "A" ? "B" : "A")), now).ok).toBe(false);
    expect(verifyFormToken(FORM, `${now - 1}.${token.split(".")[1]}`, now).ok).toBe(false);
    expect(verifyFormToken(FORM, undefined, now)).toEqual({ ok: false, reason: "invalid" });
    expect(verifyFormToken(FORM, token, now + TOKEN_MAX_AGE_MS + 1)).toEqual({ ok: false, reason: "expired" });
  });

  it("hash de IP é estável e não contém o IP", () => {
    expect(hashIp("10.0.0.1")).toBe(hashIp("10.0.0.1"));
    expect(hashIp("10.0.0.1")).not.toBe(hashIp("10.0.0.2"));
    expect(hashIp("10.0.0.1")).not.toContain("10.0.0.1");
  });
});

describe("guardSubmission", () => {
  const valid = { ok: true as const, ageMs: 10_000 };
  it("descarta honeypot preenchido em silêncio", () => {
    expect(guardSubmission({ token: valid, honeypot: "x", completing: true, minFillMs: 2500 })).toEqual({ action: "drop" });
  });
  it("recusa token inválido ou expirado", () => {
    expect(guardSubmission({ token: { ok: false, reason: "invalid" }, honeypot: "", completing: false, minFillMs: 0 })).toMatchObject({ status: 403 });
    expect(guardSubmission({ token: { ok: false, reason: "expired" }, honeypot: "", completing: false, minFillMs: 0 })).toMatchObject({ status: 403 });
  });
  it("tempo mínimo e limite por IP só valem ao concluir", () => {
    const fast = { ok: true as const, ageMs: 500 };
    expect(guardSubmission({ token: fast, honeypot: undefined, completing: false, minFillMs: 2500 })).toEqual({ action: "accept" });
    expect(guardSubmission({ token: fast, honeypot: undefined, completing: true, minFillMs: 2500 })).toMatchObject({ status: 429 });
    expect(
      guardSubmission({ token: valid, honeypot: undefined, completing: true, minFillMs: 2500, recentCompletionsFromIp: 10, maxCompletionsPerIp: 10 }),
    ).toMatchObject({ status: 429 });
    expect(
      guardSubmission({ token: valid, honeypot: undefined, completing: true, minFillMs: 2500, recentCompletionsFromIp: 9, maxCompletionsPerIp: 10 }),
    ).toEqual({ action: "accept" });
  });
});

describe("filtros de respostas", () => {
  const today = "2026-12-03";
  it("períodos prontos viram datas inclusivas no fuso do app", () => {
    expect(parseResponseFilters({ period: "today" }, today)).toMatchObject({ from: today, to: today });
    expect(parseResponseFilters({ period: "7d" }, today)).toMatchObject({ from: "2026-11-27", to: today });
    expect(parseResponseFilters({ period: "30d" }, today)).toMatchObject({ from: "2026-11-04", to: today });
    expect(dateBounds({ from: "2026-12-01", to: "2026-12-31" })).toEqual({
      gte: "2026-12-01T00:00:00-03:00",
      lt: "2027-01-01T00:00:00-03:00",
    });
  });
  it("período personalizado: inverte datas trocadas e ignora valores inválidos", () => {
    expect(parseResponseFilters({ period: "custom", from: "2026-12-10", to: "2026-12-01" }, today)).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-10",
    });
    expect(parseResponseFilters({ period: "custom", from: "ontem", to: "2026-13-40" }, today)).toMatchObject({ from: undefined, to: undefined });
  });
  it("ignora formulário/status inválidos e reconstrói a query", () => {
    const f = parseResponseFilters({ form: "abc", status: "hack", period: "zzz" }, today);
    expect(f).toEqual({ formId: undefined, status: undefined, period: "all" });
    const g = parseResponseFilters({ form: FORM, status: "completed", period: "custom", from: "2026-12-01", to: "2026-12-02" }, today);
    expect(filtersToSearch(g)).toBe(`form=${FORM}&status=completed&period=custom&from=2026-12-01&to=2026-12-02`);
  });
});

describe("CSV de respostas", () => {
  it("protege contra fórmulas e escapa separadores/aspas", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("+55 11 9999")).toBe("'+55 11 9999");
    expect(csvCell("a;b")).toBe('"a;b"');
    expect(csvCell("linha\nquebra")).toBe('"linha\nquebra"');
    expect(csvCell(null)).toBe("");
  });

  it("gera cabeçalho por pergunta com rótulos de opções e BOM para o Excel", () => {
    const schema = emptyFormSchema();
    const name = createBlock("short_text");
    name.title = "Nome";
    const color = createBlock("multiple_choice");
    color.title = "Cor favorita";
    const when = createBlock("date");
    when.title = "Quando";
    schema.blocks = [name, color, when];
    const choice = color.type === "multiple_choice" ? color.properties.choices[1] : null;

    const csv = buildResponsesCsv([
      {
        id: "r1",
        formId: FORM,
        formTitle: "Pesquisa",
        status: "completed",
        createdAt: "2026-12-03T13:00:00.000Z",
        completedAt: "2026-12-03T13:02:00.000Z",
        answers: { [name.id]: "Ana; Maria", [color.id]: choice!.id, [when.id]: "2026-12-25" },
        metadata: { utm_source: "instagram" },
        schema,
      },
    ]);
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    const [header, row] = csv.slice(1).trim().split("\r\n");
    expect(header).toBe(
      "ID da resposta;Formulário;Status;Iniciada em;Concluída em;Nome;Cor favorita;Quando;utm_source;utm_medium;utm_campaign;utm_content;utm_term;utm_id;Origem (referrer)",
    );
    expect(row).toBe(
      `r1;Pesquisa;Concluída;${formatDateTime("2026-12-03T13:00:00.000Z")};${formatDateTime("2026-12-03T13:02:00.000Z")};"Ana; Maria";${choice!.label};25/12/2026;instagram;;;;;;`,
    );
    expect(formatDateTime("2026-12-03T13:00:00.000Z")).toBe("03/12/2026 às 10:00");
  });
});
