import { z } from "zod";
import { SLUG_PATTERN } from "@/lib/slug";

/** Validação compartilhada entre o formulário do painel (RHF) e as Server Actions. */
export const formDetailsSchema = z.object({
  title: z.string().trim().min(1, "Informe um título").max(200, "Máximo de 200 caracteres"),
  description: z.string().trim().max(1000, "Máximo de 1000 caracteres"),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "Mínimo de 3 caracteres")
    .max(80, "Máximo de 80 caracteres")
    .regex(SLUG_PATTERN, "Use apenas letras minúsculas, números e hífens"),
  metaPixelId: z
    .string()
    .trim()
    .regex(/^$|^[0-9]{5,20}$/, "O Pixel ID contém apenas números (5 a 20 dígitos)"),
  /** Cliente dono do formulário: define em qual CRM as respostas entram. */
  clientId: z.uuid("Escolha o cliente").optional(),
});

export type FormDetailsInput = z.infer<typeof formDetailsSchema>;

export const createFormSchema = formDetailsSchema.pick({ title: true, description: true }).extend({
  templateId: z.string().max(64).optional(),
});

export type CreateFormInput = z.infer<typeof createFormSchema>;

export const uuidSchema = z.string().uuid("ID inválido");
