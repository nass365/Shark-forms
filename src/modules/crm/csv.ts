import { formatDateTime } from "@/lib/format";
import { CSV_BOM, csvRow } from "@/lib/responses/csv";
import type { LeadItem, Person, Stage } from "./data";
import { SOURCE_LABELS } from "./model";

export function buildLeadsCsv(leads: LeadItem[], stages: Stage[], people: Person[]): string {
  const stage = new Map(stages.map((s) => [s.id, s.name]));
  const owner = new Map(people.map((p) => [p.user_id, p.full_name]));
  const header = ["Nome", "Empresa", "Telefone", "E-mail", "Cidade", "Etapa", "Responsável", "Origem", "Campanha", "Formulário", "Valor", "Criado em"];
  const rows = leads.map((l) => [
    l.name, l.company, l.phone, l.email, l.city, stage.get(l.stage_id), l.owner_id ? owner.get(l.owner_id) : "", SOURCE_LABELS[l.source], l.campaign, l.form_title,
    l.value_cents === null ? "" : (l.value_cents / 100).toFixed(2).replace(".", ","), formatDateTime(l.created_at),
  ]);
  return CSV_BOM + [header, ...rows].map(csvRow).join("\r\n") + "\r\n";
}
