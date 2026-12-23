import { NextResponse } from "next/server";
import { isCron } from "@/lib/cron";
import { runDaily } from "@/modules/optimizer/evaluate";

export const maxDuration = 60;

/** Chamada uma vez por dia pela Vercel, que envia CRON_SECRET. Sem o segredo, a rota não existe. */
export async function GET(request: Request) {
  if (!isCron(request)) return NextResponse.json({ error: "Não encontrado" }, { status: 404 });
  try {
    return NextResponse.json(await runDaily(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[otimização] rotina diária", error instanceof Error ? error.message : (error as { code?: string })?.code);
    return NextResponse.json({ error: "Falha na avaliação" }, { status: 500 });
  }
}
