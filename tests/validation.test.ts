import { describe, expect, it } from "vitest";
import { isValidSlug, slugFromTitle, slugify, withSuffix } from "@/lib/slug";
import { formDetailsSchema } from "@/lib/validation/forms";
import { eventPayloadSchema, responsePayloadSchema } from "@/lib/validation/public-api";

describe("slug", () => {
  it("remove acentos e símbolos", () => {
    expect(slugify("Pesquisa de Satisfação 2026!")).toBe("pesquisa-de-satisfacao-2026");
    expect(slugify("  --Olá   Mundo--  ")).toBe("ola-mundo");
  });

  it("gera slug válido mesmo para títulos curtos", () => {
    expect(isValidSlug(slugFromTitle("A"))).toBe(true);
    expect(isValidSlug(slugFromTitle("Formulário de contato"))).toBe(true);
  });

  it("withSuffix mantém slug válido e dentro do limite", () => {
    const s = withSuffix("a".repeat(80));
    expect(isValidSlug(s)).toBe(true);
    expect(s.length).toBeLessThanOrEqual(80);
  });
});

describe("formDetailsSchema", () => {
  it("aceita dados válidos e Pixel vazio", () => {
    expect(formDetailsSchema.safeParse({ title: "X", description: "", slug: "meu-form", metaPixelId: "" }).success).toBe(true);
  });

  it("rejeita slug e Pixel inválidos", () => {
    const r = formDetailsSchema.safeParse({ title: "X", description: "", slug: "Meu Form!", metaPixelId: "abc" });
    expect(r.success).toBe(false);
    if (!r.success) {
      const fields = r.error.flatten().fieldErrors;
      expect(fields.slug).toBeDefined();
      expect(fields.metaPixelId).toBeDefined();
    }
  });
});

describe("payloads públicos", () => {
  it("valida eventos", () => {
    expect(eventPayloadSchema.safeParse({ sessionId: "abc12345", type: "view" }).success).toBe(true);
    expect(eventPayloadSchema.safeParse({ sessionId: "abc", type: "view" }).success).toBe(false);
    expect(eventPayloadSchema.safeParse({ sessionId: "abc12345", type: "delete" }).success).toBe(false);
    expect(eventPayloadSchema.safeParse({ sessionId: "abc12345'; drop", type: "view" }).success).toBe(false);
  });

  it("valida respostas", () => {
    expect(responsePayloadSchema.safeParse({ sessionId: "abc12345", status: "completed", answers: { a: 1 } }).success).toBe(true);
    expect(responsePayloadSchema.safeParse({ sessionId: "abc12345", status: "done", answers: {} }).success).toBe(false);
  });
});
