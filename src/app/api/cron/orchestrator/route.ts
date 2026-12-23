import { NextResponse } from "next/server";
import { isCron } from "@/lib/cron";
import { runOrchestrator } from "@/modules/orchestrator/run";

export const maxDuration = 60;

/** Única rotina agendada. A Vercel envia CRON_SECRET; sem o segredo, a rota não existe. */
export async function GET(request: Request) {
  if (!isCron(request)) return NextResponse.json({ error: "Não encontrado" }, { status: 404 });
  try {
    return NextResponse.json(await runOrchestrator(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[central] rotina", error instanceof Error ? error.message : (error as { code?: string })?.code);
    return NextResponse.json({ error: "Falha na central" }, { status: 500 });
  }
}
