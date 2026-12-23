import { NextResponse } from "next/server";
import { isCron } from "@/lib/cron";
import { runProspecting } from "@/modules/prospecting/run";

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isCron(request)) return NextResponse.json({ error: "Não encontrado" }, { status: 404 });
  try {
    return NextResponse.json(await runProspecting(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[prospecção] rotina", error instanceof Error ? error.message : (error as { code?: string })?.code);
    return NextResponse.json({ error: "Falha na prospecção" }, { status: 500 });
  }
}
