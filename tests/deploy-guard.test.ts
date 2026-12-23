import { describe, expect, it } from "vitest";
import { assertPreviewIsolated } from "@/lib/deploy-guard";

const PROD = "https://prod.supabase.co";
const preview = { VERCEL_ENV: "preview", PRODUCTION_SUPABASE_URL: PROD };

describe("Isolamento das prévias", () => {
  it("bloqueia prévia apontando para produção, mesmo com sufixo", () => {
    expect(() => assertPreviewIsolated({ ...preview, NEXT_PUBLIC_SUPABASE_URL: `${PROD}/rest/v1/` })).toThrow(/produção/);
  });
  it("bloqueia prévia sem PRODUCTION_SUPABASE_URL", () => {
    expect(() => assertPreviewIsolated({ VERCEL_ENV: "preview", NEXT_PUBLIC_SUPABASE_URL: "https://homolog.supabase.co" })).toThrow(
      /PRODUCTION_SUPABASE_URL/,
    );
  });
  it("aceita prévia em homologação", () => {
    expect(() => assertPreviewIsolated({ ...preview, NEXT_PUBLIC_SUPABASE_URL: "https://homolog.supabase.co" })).not.toThrow();
  });
  it.each(["production", undefined])("não interfere em VERCEL_ENV=%s", (VERCEL_ENV) => {
    expect(() => assertPreviewIsolated({ VERCEL_ENV, NEXT_PUBLIC_SUPABASE_URL: PROD })).not.toThrow();
  });
});
