import { assertPermission, checkMember, UnauthorizedError } from "@/lib/auth";
import { todayInAppZone } from "@/lib/format";
import { buildLeadsCsv } from "@/modules/crm/csv";
import { listLeadsForExport, listPeople, listStages } from "@/modules/crm/data";
import { parseLeadFilters } from "@/modules/crm/filters";

/** Exporta os leads dos filtros da tela. Exige leads.export e fica registrado na auditoria. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const member = await checkMember();
    const access = member.status === "ok" ? member.session.access.find((c) => c.slug === slug) : undefined;
    if (!access) return new Response("Não encontrado", { status: 404 });
    const session = await assertPermission(access.clientId, "leads.export");

    const filters = parseLeadFilters(Object.fromEntries(new URL(request.url).searchParams));
    const [stages, people] = await Promise.all([listStages(session), listPeople(session)]);
    const leads = await listLeadsForExport(session, filters, stages);
    // Sem registro na auditoria, não exporta.
    const { error } = await session.supabase.rpc("log_crm_export", { p_client: access.clientId, p_rows: leads.length });
    if (error) throw error;

    return new Response(buildLeadsCsv(leads, stages, people), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="leads-${slug}-${todayInAppZone()}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) return new Response("Sem permissão para exportar", { status: 403 });
    console.error("[crm] falha ao exportar", (error as { code?: string }).code);
    return new Response("Erro ao exportar", { status: 500 });
  }
}
