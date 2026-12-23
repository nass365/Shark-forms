import { z } from "zod";
import { SLUG_PATTERN } from "@/lib/slug";

/** Texto opcional de formulário: vazio vira null. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo de ${max} caracteres`)
    .nullish()
    .transform((v) => v || null);

export const optionalEmail = optionalText(200).refine((v) => v === null || z.email().safeParse(v).success, "E-mail inválido");

export const clientSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome").max(120, "Máximo de 120 caracteres"),
  slug: z.string().trim().toLowerCase().min(2, "Mínimo de 2 caracteres").max(60, "Máximo de 60 caracteres").regex(SLUG_PATTERN, "Use letras minúsculas, números e hífens"),
  status: z.enum(["active", "paused", "archived"]).default("active"),
  segment: optionalText(80),
  city: optionalText(80),
  contact_name: optionalText(120),
  contact_email: optionalEmail,
  contact_phone: optionalText(40),
});

export const memberSchema = z
  .object({
    email: z.string().trim().toLowerCase().pipe(z.email("E-mail inválido")),
    fullName: z.string().trim().min(1, "Informe o nome").max(120, "Máximo de 120 caracteres"),
    role: z.enum(["owner", "admin", "traffic_manager", "sdr", "client_viewer"]),
    clientId: z
      .string()
      .optional()
      .transform((v) => v || undefined)
      .pipe(z.uuid().optional()),
  })
  .refine((v) => v.role === "owner" || v.role === "admin" || v.clientId, { message: "Escolha o cliente", path: ["clientId"] });
