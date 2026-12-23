import { requireMember } from "@/lib/auth";
import { AppNav, type NavGroup } from "@/components/app/app-sidebar";

/** Menu conforme o acesso. Esconder um item é só conforto: cada página confere a permissão. */
export async function MemberNav() {
  const { access, isAgency } = await requireMember();
  const agency = access.find((c) => c.kind === "agency");
  const clients = access.filter((c) => c.kind === "client");

  const crm: NavGroup = { label: "CRM", items: [] };
  if (agency) crm.items.push({ href: `/c/${agency.slug}/pipeline`, match: `/c/${agency.slug}`, label: "Comercial NASS", icon: "commercial" });
  if (isAgency) crm.items.push({ href: "/prospecting", label: "Prospecção", icon: "prospecting" });
  if (isAgency) crm.items.push({ href: "/clients", label: "Clientes", icon: "clients" });
  // Atalhos: os clientes ativos (a agência vê os demais em Clientes).
  for (const c of clients.filter((c) => c.status === "active").slice(0, 8)) {
    crm.items.push({ href: `/c/${c.slug}`, match: `/c/${c.slug}`, label: c.name, icon: "clients" });
  }

  const groups: NavGroup[] = isAgency ? [{ label: "Agência", items: [{ href: "/dashboard", label: "Painel", icon: "panel" }] }, crm] : [crm];
  if (isAgency) {
    groups.push(
      {
        label: "Formulários",
        items: [
          { href: "/overview", label: "Resumo", icon: "overview" },
          { href: "/forms", label: "Meus formulários", icon: "forms" },
          { href: "/templates", label: "Modelos", icon: "templates" },
          { href: "/responses", label: "Respostas", icon: "responses" },
        ],
      },
      { label: "Gestão", items: [{ href: "/agents", label: "Central de agentes", icon: "agents" }, { href: "/team", label: "Equipe", icon: "team" }, { href: "/integrations", label: "Integrações", icon: "integrations" }, { href: "/audit", label: "Auditoria", icon: "audit" }] },
    );
  }
  return <AppNav groups={groups} />;
}
