import { z } from "zod";

/**
 * Estrutura JSON de um formulário. Fonte única de verdade usada pelo painel,
 * pelo editor, pelo renderizador e pelo servidor. Tipos derivados com z.infer.
 *
 * Este schema é ESTRUTURAL e tolerante a rascunhos (ex.: alternativa com rótulo
 * vazio é aceita para permitir o salvamento automático durante a edição).
 * As regras de conteúdo exigidas para publicar ficam em ./publish.ts.
 */

export const SCHEMA_VERSION = 1 as const;

export const BLOCK_TYPES = [
  "short_text",
  "long_text",
  "name",
  "email",
  "phone",
  "number",
  "date",
  "multiple_choice",
  "checkboxes",
  "dropdown",
  "rating",
  "opinion_scale",
  "yes_no",
  "file_upload",
  "url",
  "statement",
] as const;

export type BlockType = (typeof BLOCK_TYPES)[number];

const id = z.string().min(1).max(64);
const optionalText = (max: number) => z.string().max(max).optional();
const imageUrl = z.string().url().max(2000).optional().nullable();

export const choiceSchema = z.object({
  id,
  label: z.string().max(500),
});
export type Choice = z.infer<typeof choiceSchema>;

const baseBlock = {
  id,
  title: z.string().max(1000),
  description: optionalText(2000),
  required: z.boolean().default(false),
  imageUrl,
};

const textProps = z
  .object({
    placeholder: optionalText(200),
    minLength: z.number().int().nonnegative().max(20000).optional(),
    maxLength: z.number().int().positive().max(20000).optional(),
  })
  .default({});

export const FILE_CATEGORIES = ["image", "pdf", "document", "spreadsheet", "any"] as const;
export type FileCategory = (typeof FILE_CATEGORIES)[number];

export const blockSchema = z.discriminatedUnion("type", [
  z.object({ ...baseBlock, type: z.literal("short_text"), properties: textProps }),
  z.object({ ...baseBlock, type: z.literal("long_text"), properties: textProps }),
  z.object({ ...baseBlock, type: z.literal("name"), properties: z.object({ placeholder: optionalText(200) }).default({}) }),
  z.object({ ...baseBlock, type: z.literal("email"), properties: z.object({ placeholder: optionalText(200) }).default({}) }),
  z.object({
    ...baseBlock,
    type: z.literal("phone"),
    properties: z.object({ placeholder: optionalText(200) }).default({}),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("number"),
    properties: z
      .object({
        placeholder: optionalText(200),
        min: z.number().optional(),
        max: z.number().optional(),
        integerOnly: z.boolean().optional(),
      })
      .default({}),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("date"),
    properties: z
      .object({
        minDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        maxDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      })
      .default({}),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("multiple_choice"),
    properties: z.object({
      choices: z.array(choiceSchema).max(100),
      allowOther: z.boolean().optional(),
      randomize: z.boolean().optional(),
    }),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("checkboxes"),
    properties: z.object({
      choices: z.array(choiceSchema).max(100),
      minSelections: z.number().int().nonnegative().optional(),
      maxSelections: z.number().int().positive().optional(),
      randomize: z.boolean().optional(),
    }),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("dropdown"),
    properties: z.object({ choices: z.array(choiceSchema).max(500), placeholder: optionalText(200) }),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("rating"),
    properties: z
      .object({
        steps: z.number().int().min(3).max(10).default(5),
        shape: z.enum(["star", "heart", "number"]).default("star"),
      })
      .default({ steps: 5, shape: "star" }),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("opinion_scale"),
    properties: z
      .object({
        from: z.number().int().min(0).max(1).default(0),
        to: z.number().int().min(5).max(10).default(10),
        leftLabel: optionalText(100),
        rightLabel: optionalText(100),
      })
      .default({ from: 0, to: 10 }),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("yes_no"),
    properties: z.object({ yesLabel: optionalText(40), noLabel: optionalText(40) }).default({}),
  }),
  z.object({
    ...baseBlock,
    type: z.literal("file_upload"),
    properties: z
      .object({
        accept: z.array(z.enum(FILE_CATEGORIES)).min(1).default(["any"]),
        maxSizeMb: z.number().min(1).max(10).default(10),
        maxFiles: z.number().int().min(1).max(5).default(1),
      })
      .default({ accept: ["any"], maxSizeMb: 10, maxFiles: 1 }),
  }),
  z.object({ ...baseBlock, type: z.literal("url"), properties: z.object({ placeholder: optionalText(200) }).default({}) }),
  z.object({
    ...baseBlock,
    type: z.literal("statement"),
    properties: z.object({ buttonLabel: optionalText(60) }).default({}),
  }),
]);

export type Block = z.infer<typeof blockSchema>;
export type BlockOf<T extends BlockType> = Extract<Block, { type: T }>;

/* ---------------------------------------------------------------- Lógica */

export const CONDITION_OPERATORS = [
  "equals",
  "not_equals",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "greater_than",
  "greater_or_equal",
  "less_than",
  "less_or_equal",
  "is_answered",
  "is_not_answered",
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

export const conditionSchema = z.object({
  blockId: id,
  operator: z.enum(CONDITION_OPERATORS),
  value: z.union([z.string().max(500), z.number(), z.boolean()]).optional(),
});
export type Condition = z.infer<typeof conditionSchema>;

export const logicActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("jump_to_block"), to: id }),
  z.object({ type: z.literal("jump_to_ending"), to: id }),
]);
export type LogicAction = z.infer<typeof logicActionSchema>;

/**
 * Regras avaliadas em ordem quando o respondente sai do bloco `from`.
 * A primeira que for satisfeita define o próximo passo. Uma regra sem
 * condições funciona como "em todos os outros casos".
 */
export const logicRuleSchema = z.object({
  id,
  from: id,
  conditions: z.object({
    combinator: z.enum(["and", "or"]),
    items: z.array(conditionSchema).max(20),
  }),
  action: logicActionSchema,
});
export type LogicRule = z.infer<typeof logicRuleSchema>;

/* ---------------------------------------------------------------- Telas */

export const welcomeSchema = z.object({
  id,
  title: z.string().max(500),
  description: optionalText(2000),
  buttonLabel: optionalText(60),
  imageUrl,
});
export type WelcomeScreen = z.infer<typeof welcomeSchema>;

export const endingSchema = z.object({
  id,
  title: z.string().max(500),
  description: optionalText(2000),
  imageUrl,
  buttonLabel: optionalText(60),
  redirectUrl: z.string().url().max(2000).optional().nullable(),
});
export type EndingScreen = z.infer<typeof endingSchema>;

/* ---------------------------------------------------------------- Formulário */

export const formSchemaSchema = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION),
    welcome: welcomeSchema.optional().nullable(),
    blocks: z.array(blockSchema).max(300),
    endings: z.array(endingSchema).max(20).default([]),
    logic: z.array(logicRuleSchema).max(1000).default([]),
  })
  .superRefine((value, ctx) => {
    const ids = new Set<string>();
    value.blocks.forEach((block, index) => {
      if (ids.has(block.id)) {
        ctx.addIssue({ code: "custom", path: ["blocks", index, "id"], message: `ID de bloco duplicado: ${block.id}` });
      }
      ids.add(block.id);
    });
    const endingIds = new Set(value.endings.map((e) => e.id));
    value.logic.forEach((rule, index) => {
      if (!ids.has(rule.from)) {
        ctx.addIssue({ code: "custom", path: ["logic", index, "from"], message: "Regra aponta para bloco inexistente" });
      }
      const target = rule.action.type === "jump_to_block" ? ids : endingIds;
      if (!target.has(rule.action.to)) {
        ctx.addIssue({ code: "custom", path: ["logic", index, "action", "to"], message: "Destino da regra inexistente" });
      }
      rule.conditions.items.forEach((c, ci) => {
        if (!ids.has(c.blockId)) {
          ctx.addIssue({ code: "custom", path: ["logic", index, "conditions", "items", ci], message: "Condição com pergunta inexistente" });
        }
      });
    });
  });

export type FormSchema = z.infer<typeof formSchemaSchema>;

/* ---------------------------------------------------------------- Design */

export const FONT_FAMILIES = ["inter", "dm_sans", "space_grotesk", "poppins", "playfair", "lora", "jetbrains_mono"] as const;
export type FontFamily = (typeof FONT_FAMILIES)[number];

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const designObject = z.object({
  fontFamily: z.enum(FONT_FAMILIES).default("inter"),
  backgroundColor: hex.default("#ffffff"),
  backgroundImageUrl: imageUrl,
  backgroundOverlay: z.number().min(0).max(0.9).default(0.3),
  questionColor: hex.default("#0f172a"),
  answerColor: hex.default("#4f46e5"),
  buttonColor: hex.default("#4f46e5"),
  buttonTextColor: hex.default("#ffffff"),
  buttonStyle: z.enum(["filled", "outline", "soft"]).default("filled"),
  inputStyle: z.enum(["underline", "box"]).default("underline"),
  borderWidth: z.number().int().min(1).max(3).default(1),
  radius: z.number().int().min(0).max(32).default(10),
  alignment: z.enum(["left", "center"]).default("left"),
  logoUrl: imageUrl,
  logoSize: z.enum(["sm", "md", "lg"]).default("md"),
  showProgressBar: z.boolean().default(true),
  progressPosition: z.enum(["top", "bottom"]).default("top"),
  showQuestionNumbers: z.boolean().default(true),
});

/** Aceita o formato antigo (primaryColor/textColor) e converte. */
export const designSettingsSchema = z.preprocess((raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const value = { ...(raw as Record<string, unknown>) };
  if (typeof value.primaryColor === "string") {
    value.buttonColor ??= value.primaryColor;
    value.answerColor ??= value.primaryColor;
  }
  if (typeof value.textColor === "string") value.questionColor ??= value.textColor;
  if (value.fontFamily === "serif") value.fontFamily = "lora";
  if (value.fontFamily === "mono") value.fontFamily = "jetbrains_mono";
  delete value.primaryColor;
  delete value.textColor;
  return value;
}, designObject);

export type DesignSettings = z.infer<typeof designObject>;

/* ---------------------------------------------------------------- Utilidades */

export function emptyFormSchema(): FormSchema {
  return { schemaVersion: SCHEMA_VERSION, welcome: null, blocks: [], endings: [], logic: [] };
}

export function defaultDesignSettings(): DesignSettings {
  return designObject.parse({});
}

/** Lê um JSON vindo do banco com tolerância: retorna null se for inválido. */
export function parseFormSchema(value: unknown): FormSchema | null {
  const result = formSchemaSchema.safeParse(value);
  return result.success ? result.data : null;
}

export function parseDesignSettings(value: unknown): DesignSettings {
  const result = designSettingsSchema.safeParse(value);
  return result.success ? result.data : defaultDesignSettings();
}

/** Blocos que recebem resposta (exclui telas informativas). */
export function isAnswerable(block: Block): boolean {
  return block.type !== "statement";
}

export function hasChoices(block: Block): block is BlockOf<"multiple_choice" | "checkboxes" | "dropdown"> {
  return block.type === "multiple_choice" || block.type === "checkboxes" || block.type === "dropdown";
}

export const BLOCK_TYPE_LABELS: Record<BlockType, string> = {
  short_text: "Texto curto",
  long_text: "Texto longo",
  name: "Nome",
  email: "E-mail",
  phone: "Telefone",
  number: "Número",
  date: "Data",
  multiple_choice: "Seleção única",
  checkboxes: "Múltipla seleção",
  dropdown: "Dropdown",
  rating: "Escala de avaliação",
  opinion_scale: "Nota de 0 a 10",
  yes_no: "Sim ou não",
  file_upload: "Upload de arquivos",
  url: "URL",
  statement: "Texto informativo",
};
