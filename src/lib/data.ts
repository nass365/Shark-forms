import "server-only";
import { requireAdmin } from "@/lib/auth";
import { parseFormSchema, type FormSchema } from "@/lib/form-schema/schema";
import { formatAnswer, isEmptyValue } from "@/lib/form-schema/answers";
import { isFileAnswer, type FileAnswer } from "@/lib/form-schema/files";
import { dateBounds, type ResponseFilters } from "@/lib/responses/filters";
import type { CsvResponse } from "@/lib/responses/csv";
import type { FormStatus, Json, ResponseStatus } from "@/types/database";

/**
 * Consultas do painel. Todas passam por requireAdmin() e usam o cliente com a
 * sessão do usuário — o RLS do Supabase é a garantia final.
 */

export type FormListItem = {
  id: string;
  clientId: string;
  title: string;
  slug: string;
  description: string | null;
  status: FormStatus;
  metaPixelId: string | null;
  questionCount: number;
  responseCount: number;
  publishedAt: string | null;
  updatedAt: string;
  createdAt: string;
};

function questionCount(schema: Json): number {
  return parseFormSchema(schema)?.blocks.filter((b) => b.type !== "statement").length ?? 0;
}

function embeddedCount(value: unknown): number {
  return Array.isArray(value) && value[0] && typeof value[0].count === "number" ? value[0].count : 0;
}

export async function listForms(): Promise<FormListItem[]> {
  const { supabase } = await requireAdmin();
  const { data, error } = await supabase
    .from("forms")
    .select("id, client_id, title, slug, description, status, meta_pixel_id, schema, published_at, updated_at, created_at, responses(count)")
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return data.map((f) => ({
    id: f.id,
    clientId: f.client_id,
    title: f.title,
    slug: f.slug,
    description: f.description,
    status: f.status,
    metaPixelId: f.meta_pixel_id,
    questionCount: questionCount(f.schema),
    responseCount: embeddedCount(f.responses),
    publishedAt: f.published_at,
    updatedAt: f.updated_at,
    createdAt: f.created_at,
  }));
}

export type RecentResponse = {
  id: string;
  formId: string;
  formTitle: string;
  status: ResponseStatus;
  createdAt: string;
  preview: string;
};

function previewOf(answers: Json, schema: FormSchema | null): string {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return "";
  const entries = Object.entries(answers);
  const blocks = new Map(schema?.blocks.map((b) => [b.id, b]) ?? []);
  const textual = entries.find(([key]) => {
    const t = blocks.get(key)?.type;
    return t === "short_text" || t === "email";
  });
  const [, value] = textual ?? entries[0] ?? [];
  if (value === undefined || value === null) return "";
  return (Array.isArray(value) ? value.join(", ") : String(value)).slice(0, 80);
}

export async function getOverview() {
  const { supabase } = await requireAdmin();

  const [forms, published, responses, completed, latest] = await Promise.all([
    supabase.from("forms").select("id", { count: "exact", head: true }),
    supabase.from("forms").select("id", { count: "exact", head: true }).eq("status", "published"),
    supabase.from("responses").select("id", { count: "exact", head: true }),
    supabase.from("responses").select("id", { count: "exact", head: true }).eq("status", "completed"),
    supabase
      .from("responses")
      .select("id, form_id, status, answers, created_at, forms(title, schema, published_schema)")
      .order("created_at", { ascending: false })
      .limit(8),
  ]);

  for (const r of [forms, published, responses, completed, latest]) if (r.error) throw r.error;

  const recent: RecentResponse[] = (latest.data ?? []).map((r) => {
    const form = r.forms as { title: string; schema: Json; published_schema: Json | null } | null;
    const schema = parseFormSchema(form?.published_schema ?? form?.schema);
    return {
      id: r.id,
      formId: r.form_id,
      formTitle: form?.title ?? "Formulário removido",
      status: r.status,
      createdAt: r.created_at,
      preview: previewOf(r.answers, schema),
    };
  });

  return {
    totalForms: forms.count ?? 0,
    publishedForms: published.count ?? 0,
    totalResponses: responses.count ?? 0,
    completedResponses: completed.count ?? 0,
    recent,
  };
}

export type ResponseListItem = {
  id: string;
  formId: string;
  formTitle: string;
  status: ResponseStatus;
  createdAt: string;
  completedAt: string | null;
  answers: Record<string, unknown>;
  metadata: Record<string, unknown>;
  questions: { id: string; title: string; type: string; choices?: { id: string; label: string }[] }[];
};

export const RESPONSES_PAGE_SIZE = 25;
/** Limite de linhas por exportação CSV (protege memória e tempo de resposta). */
export const EXPORT_MAX_ROWS = 20_000;

const RESPONSE_COLUMNS = "id, form_id, status, answers, metadata, created_at, completed_at, forms(title, schema, published_schema)";

type FormJoin = { title: string; schema: Json; published_schema: Json | null } | null;

/** Schema usado para ler respostas: o publicado (o que o visitante viu) ou o rascunho. */
function schemaOf(form: FormJoin): FormSchema | null {
  return parseFormSchema(form?.published_schema ?? form?.schema);
}

type Db = Awaited<ReturnType<typeof requireAdmin>>["supabase"];

function filteredQuery(supabase: Db, filters: ResponseFilters, options?: { count?: boolean }) {
  let query = supabase
    .from("responses")
    .select(RESPONSE_COLUMNS, options?.count ? { count: "exact" } : undefined)
    .order("created_at", { ascending: false });
  if (filters.formId) query = query.eq("form_id", filters.formId);
  if (filters.status) query = query.eq("status", filters.status);
  const { gte, lt } = dateBounds(filters);
  if (gte) query = query.gte("created_at", gte);
  if (lt) query = query.lt("created_at", lt);
  return query;
}

function toListItem(r: {
  id: string;
  form_id: string;
  status: ResponseStatus;
  answers: Json;
  metadata: Json;
  created_at: string;
  completed_at: string | null;
  forms: unknown;
}): ResponseListItem {
  const form = r.forms as FormJoin;
  const schema = schemaOf(form);
  return {
    id: r.id,
    formId: r.form_id,
    formTitle: form?.title ?? "Formulário removido",
    status: r.status,
    createdAt: r.created_at,
    completedAt: r.completed_at,
    answers: (r.answers ?? {}) as Record<string, unknown>,
    metadata: (r.metadata ?? {}) as Record<string, unknown>,
    questions: (schema?.blocks ?? [])
      .filter((b) => b.type !== "statement")
      .map((b) => ({
        id: b.id,
        title: b.title,
        type: b.type,
        choices: "choices" in b.properties ? b.properties.choices : undefined,
      })),
  };
}

export async function listResponses(params: ResponseFilters & { page: number }) {
  const { supabase } = await requireAdmin();
  const from = (params.page - 1) * RESPONSES_PAGE_SIZE;
  const { data, error, count } = await filteredQuery(supabase, params, { count: true }).range(from, from + RESPONSES_PAGE_SIZE - 1);
  if (error) throw error;
  return { items: data.map(toListItem), total: count ?? 0, page: params.page, pageSize: RESPONSES_PAGE_SIZE };
}

/** Todas as respostas dos filtros, em lotes, para o CSV. */
export async function listResponsesForExport(filters: ResponseFilters): Promise<{ rows: CsvResponse[]; truncated: boolean }> {
  const { supabase } = await requireAdmin();
  const rows: CsvResponse[] = [];
  const batch = 1000;
  for (let offset = 0; offset < EXPORT_MAX_ROWS; offset += batch) {
    const { data, error } = await filteredQuery(supabase, filters).range(offset, offset + batch - 1);
    if (error) throw error;
    for (const r of data) {
      const form = r.forms as FormJoin;
      rows.push({
        id: r.id,
        formId: r.form_id,
        formTitle: form?.title ?? "Formulário removido",
        status: r.status,
        createdAt: r.created_at,
        completedAt: r.completed_at,
        answers: (r.answers ?? {}) as Record<string, unknown>,
        metadata: (r.metadata ?? {}) as Record<string, unknown>,
        schema: schemaOf(form),
      });
    }
    if (data.length < batch) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export type ResponseDetail = {
  id: string;
  formId: string;
  formTitle: string;
  formSlug: string | null;
  status: ResponseStatus;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  metadata: Record<string, unknown>;
  /** Perguntas na ordem do formulário, com a resposta formatada. */
  items: {
    id: string;
    number: number;
    title: string;
    type: string;
    answered: boolean;
    text: string;
    files?: { name: string; size: number; type: string; url: string | null }[];
  }[];
  /** Respostas a perguntas que não existem mais no formulário. */
  orphans: { key: string; text: string }[];
  previousId: string | null;
  nextId: string | null;
};

/** Uma resposta, com links temporários (10 min) para os arquivos enviados. */
export async function getResponseDetail(id: string): Promise<ResponseDetail | null> {
  const { supabase } = await requireAdmin();
  const { data: r, error } = await supabase
    .from("responses")
    .select("id, form_id, status, answers, metadata, created_at, updated_at, completed_at, forms(title, slug, schema, published_schema)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!r) return null;

  const form = r.forms as (FormJoin & { slug: string }) | null;
  const schema = schemaOf(form);
  const answers = (r.answers ?? {}) as Record<string, unknown>;

  // Navegação entre respostas do mesmo formulário (mais nova ↔ mais antiga).
  const [newer, older] = await Promise.all([
    supabase.from("responses").select("id").eq("form_id", r.form_id).gt("created_at", r.created_at).order("created_at").limit(1).maybeSingle(),
    supabase.from("responses").select("id").eq("form_id", r.form_id).lt("created_at", r.created_at).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);

  const filePaths = Object.values(answers)
    .filter((v): v is FileAnswer[] => Array.isArray(v) && v.every(isFileAnswer))
    .flat()
    .map((f) => f.path);
  const signed = new Map<string, string>();
  if (filePaths.length > 0) {
    const { data: urls } = await supabase.storage.from("form-uploads").createSignedUrls(filePaths, 600, { download: true });
    for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl);
  }

  const blocks = (schema?.blocks ?? []).filter((b) => b.type !== "statement");
  const known = new Set(blocks.map((b) => b.id));

  return {
    id: r.id,
    formId: r.form_id,
    formTitle: form?.title ?? "Formulário removido",
    formSlug: form?.slug ?? null,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    completedAt: r.completed_at,
    metadata: (r.metadata ?? {}) as Record<string, unknown>,
    items: blocks.map((b, i) => {
      const value = answers[b.id];
      const files = Array.isArray(value) && value.every(isFileAnswer) ? value : undefined;
      return {
        id: b.id,
        number: i + 1,
        title: b.title || "Pergunta sem título",
        type: b.type,
        answered: !isEmptyValue(value),
        text: isEmptyValue(value) ? "" : formatAnswer(b, value),
        files: files?.map((f) => ({ name: f.name, size: f.size, type: f.type, url: signed.get(f.path) ?? null })),
      };
    }),
    orphans: Object.keys(answers)
      .filter((k) => !known.has(k))
      .map((k) => ({ key: k, text: formatAnswer(undefined, answers[k]) })),
    previousId: newer.data?.id ?? null,
    nextId: older.data?.id ?? null,
  };
}

export type Funnel = { views: number; starts: number; completes: number };

/**
 * Funil de analytics (tabela form_events, uma linha por sessão e tipo):
 * - views: formulário exibido;
 * - starts: primeira interação (resposta ou clique em "Começar");
 * - completes: resposta concluída e aceita pelo servidor.
 * Respeita os filtros de formulário e período (não o de status).
 */
export async function getFunnel(filters: Pick<ResponseFilters, "formId" | "from" | "to">): Promise<Funnel> {
  const { supabase } = await requireAdmin();
  const { gte, lt } = dateBounds(filters);
  const count = async (type: "view" | "start" | "complete") => {
    let query = supabase.from("form_events").select("id", { count: "exact", head: true }).eq("event_type", type);
    if (filters.formId) query = query.eq("form_id", filters.formId);
    if (gte) query = query.gte("created_at", gte);
    if (lt) query = query.lt("created_at", lt);
    const { count: n, error } = await query;
    if (error) throw error;
    return n ?? 0;
  };
  const [views, starts, completes] = await Promise.all([count("view"), count("start"), count("complete")]);
  return { views, starts, completes };
}

export async function listFormOptions(): Promise<{ id: string; title: string }[]> {
  const { supabase } = await requireAdmin();
  const { data, error } = await supabase.from("forms").select("id, title").order("title");
  if (error) throw error;
  return data;
}
