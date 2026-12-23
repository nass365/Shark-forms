import { describe, expect, it } from "vitest";
import { parseLeadFilters } from "@/modules/crm/filters";
import { describeActivity, formatPhone, isValidPhone, parseMoney, searchTerm } from "@/modules/crm/model";
import { appointmentSchema, leadSchema } from "@/modules/crm/validation";

describe("CRM: regras puras", () => {
  it("lê valores em reais", () => {
    expect(["1.500,50", "R$ 1500", "1500.5", "1.500", "0", "12.345.678,90"].map(parseMoney)).toEqual([150050, 150000, 150050, 150000, 0, 1234567890]);
    expect(["", "abc", "-5", "1,234", "10,5,5"].map(parseMoney)).toEqual([null, null, null, null, null]);
  });

  it("valida e formata telefones", () => {
    expect(["(11) 90000-0000", "+351 912 345 678", "011 3333-4444"].every(isValidPhone)).toBe(true);
    expect(["90000-0000", "12", ""].some(isValidPhone)).toBe(false);
    expect(formatPhone("+5511900000000")).toBe("(11) 90000-0000");
    expect(formatPhone("+351912345678")).toBe("+351912345678");
  });

  it("normaliza a pesquisa e neutraliza curingas", () => {
    expect(searchTerm("  JOSÉ  ")).toBe("jose");
    expect(searchTerm("(11) 9000-0000")).toBe("1190000000");
    expect(searchTerm("50%_a")).toBe("50\\%\\_a");
  });

  it("ignora filtros inválidos da URL", () => {
    expect(parseLeadFilters({ stage: "x'; drop", source: "hack", owner: "none", kind: "zzz" })).toMatchObject({ stageId: undefined, source: undefined, ownerId: "none", kind: undefined, period: "all" });
  });

  it("transforma os campos do cadastro", () => {
    const ok = leadSchema.parse({ name: " Ana ", phone: "", email: "", value_cents: "1.500,00", owner_id: "none" });
    expect(ok).toMatchObject({ name: "Ana", phone: null, email: null, value_cents: 150000, owner_id: null, source: "manual" });
    expect(leadSchema.safeParse({ name: "Ana", email: "x" }).success).toBe(false);
  });

  it("agenda no horário de Brasília", () => {
    const a = appointmentSchema.parse({ title: "Reunião", starts_at: "2027-01-10T14:30", duration_minutes: "30" });
    expect(new Date(a.starts_at).toISOString()).toBe("2027-01-10T17:30:00.000Z");
    expect(appointmentSchema.safeParse({ title: "x", starts_at: "", duration_minutes: "30" }).success).toBe(false);
  });

  it("descreve o histórico", () => {
    expect(describeActivity("stage_change", "Preço", { from: "Novo", to: "Perdido" })).toBe("Mudou de Novo para Perdido. Motivo: Preço");
  });
});
