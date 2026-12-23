import { z } from "zod";
import { APP_UTC_OFFSET } from "@/lib/format";
import { optionalEmail, optionalText } from "@/modules/core/validation";
import { isValidPhone, parseMoney } from "./model";

const id = z.uuid("ID inválido");
const optionalId = z
  .string()
  .nullish()
  .transform((v) => (v && v !== "none" ? v : null))
  .refine((v) => v === null || z.uuid().safeParse(v).success, "Opção inválida");

const optionalMoney = z
  .string()
  .trim()
  .nullish()
  .refine((v) => !v || parseMoney(v) !== null, "Valor inválido. Exemplo: 1.500,00")
  .transform((v) => (v ? parseMoney(v) : null));

export const leadSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome").max(160, "Máximo de 160 caracteres"),
  company: optionalText(160),
  phone: optionalText(40).refine((v) => v === null || isValidPhone(v), "Telefone inválido. Inclua o DDD"),
  email: optionalEmail,
  city: optionalText(80),
  value_cents: optionalMoney,
  owner_id: optionalId,
  source: z.enum(["manual", "form", "prospecting", "referral", "whatsapp", "instagram", "event", "other"]).default("manual"),
  campaign: optionalText(200),
  notes: optionalText(5000),
});

export const moveSchema = z.object({ stageId: id, lostReason: optionalText(300) });

export const activitySchema = z.object({
  type: z.enum(["note", "call", "whatsapp", "email", "meeting"]),
  body: z.string().trim().min(1, "Escreva o que aconteceu").max(5000, "Máximo de 5000 caracteres"),
});

export const appointmentSchema = z.object({
  title: z.string().trim().min(1, "Informe o título").max(160, "Máximo de 160 caracteres"),
  // Campo datetime-local: sem fuso. Vale o horário de Brasília, como no resto do app.
  starts_at: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Informe data e hora")
    .transform((v) => `${v}:00${APP_UTC_OFFSET}`)
    .refine((v) => !Number.isNaN(Date.parse(v)), "Data inválida"),
  duration_minutes: z.coerce.number().int().min(5, "Mínimo de 5 minutos").max(1440, "Máximo de 24 horas"),
  location: optionalText(300),
  owner_id: optionalId,
});

export const appointmentStatusSchema = z.enum(["scheduled", "done", "no_show", "canceled"]);

export const proposalSchema = z.object({
  title: z.string().trim().min(1, "Informe o título").max(160, "Máximo de 160 caracteres"),
  amount_cents: z
    .string()
    .refine((v) => parseMoney(v) !== null, "Valor inválido. Exemplo: 1.500,00")
    .transform((v) => parseMoney(v) ?? 0),
  billing: z.enum(["monthly", "one_time"]),
  status: z.enum(["draft", "sent", "accepted", "rejected"]).default("draft"),
  valid_until: optionalText(10).refine((v) => v === null || z.iso.date().safeParse(v).success, "Data inválida"),
  url: optionalText(500).refine((v) => v === null || /^https?:\/\//i.test(v), "Use um link começando com https://"),
});

export const proposalStatusSchema = z.enum(["draft", "sent", "accepted", "rejected"]);
export const stageNameSchema = z.string().trim().min(1, "Informe o nome").max(60, "Máximo de 60 caracteres");
