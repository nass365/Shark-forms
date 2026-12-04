import { checkAdmin } from "@/lib/auth";
import { listResponsesForExport } from "@/lib/data";
import { parseResponseFilters } from "@/lib/responses/filters";
import { buildResponsesCsv } from "@/lib/responses/csv";
import { todayInAppZone } from "@/lib/format";

/**
 * GET /responses/export?form=&status=&period=&from=&to=
 * Exporta em CSV as respostas dos mesmos filtros da página de respostas.
 * Somente o administrador (sessão + app_admins); RLS continua valendo.
 */
export async function GET(request: Request) {
  const auth = await checkAdmin();
  if (auth.status !== "ok") return new Response("Não autorizado", { status: 401 });

  const url = new URL(request.url);
  const filters = parseResponseFilters(Object.fromEntries(url.searchParams));

  try {
    const { rows, truncated } = await listResponsesForExport(filters);
    const csv = buildResponsesCsv(rows);
    const name = `respostas-${todayInAppZone()}.csv`;
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
        ...(truncated ? { "X-Export-Truncated": "true" } : {}),
      },
    });
  } catch (error) {
    console.error("[export] falha ao exportar respostas", error);
    return new Response("Erro ao exportar respostas", { status: 500 });
  }
}
