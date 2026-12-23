import {
  AlignLeft,
  AtSign,
  Calendar,
  CheckSquare,
  ChevronDownSquare,
  CircleDot,
  Flag,
  Gauge,
  Hand,
  Hash,
  Link2,
  type LucideIcon,
  Phone,
  Star,
  TextCursorInput,
  ThumbsUp,
  Upload,
  User,
  Info,
} from "lucide-react";
import type { BlockType } from "@/lib/form-schema/schema";

export type LibraryItem =
  | { kind: "block"; type: BlockType; label: string; description: string; icon: LucideIcon; tint: string }
  | { kind: "welcome" | "ending"; label: string; description: string; icon: LucideIcon; tint: string };

/** Cores de identificação por categoria (ícones do editor). */
const TINT = {
  screen: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
  contact: "bg-sky-500/12 text-sky-600 dark:text-sky-300",
  text: "bg-violet-500/12 text-violet-600 dark:text-violet-300",
  choice: "bg-amber-500/14 text-amber-700 dark:text-amber-300",
  scale: "bg-rose-500/12 text-rose-600 dark:text-rose-300",
  other: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
};

export const BLOCK_ICON: Record<BlockType, LucideIcon> = {
  short_text: TextCursorInput,
  long_text: AlignLeft,
  name: User,
  email: AtSign,
  phone: Phone,
  number: Hash,
  date: Calendar,
  multiple_choice: CircleDot,
  checkboxes: CheckSquare,
  dropdown: ChevronDownSquare,
  rating: Star,
  opinion_scale: Gauge,
  yes_no: ThumbsUp,
  file_upload: Upload,
  url: Link2,
  statement: Info,
};

export const BLOCK_TINT: Record<BlockType, string> = {
  short_text: TINT.text,
  long_text: TINT.text,
  name: TINT.contact,
  email: TINT.contact,
  phone: TINT.contact,
  url: TINT.contact,
  number: TINT.other,
  date: TINT.other,
  file_upload: TINT.other,
  multiple_choice: TINT.choice,
  checkboxes: TINT.choice,
  dropdown: TINT.choice,
  yes_no: TINT.choice,
  rating: TINT.scale,
  opinion_scale: TINT.scale,
  statement: TINT.screen,
};

export const SCREEN_ICON = { welcome: Hand, ending: Flag };
export const SCREEN_TINT = TINT.screen;

const block = (type: BlockType, label: string, description: string): LibraryItem => ({
  kind: "block",
  type,
  label,
  description,
  icon: BLOCK_ICON[type],
  tint: BLOCK_TINT[type],
});

export const LIBRARY: { group: string; items: LibraryItem[] }[] = [
  {
    group: "Telas",
    items: [
      { kind: "welcome", label: "Boas-vindas", description: "Tela de abertura", icon: Hand, tint: TINT.screen },
      { kind: "ending", label: "Tela de encerramento", description: "Mensagem final ou redirecionamento", icon: Flag, tint: TINT.screen },
    ],
  },
  {
    group: "Contato",
    items: [
      block("name", "Nome", "Nome completo"),
      block("email", "E-mail", "Endereço validado"),
      block("phone", "Telefone", "Número com DDD"),
      block("url", "URL", "Link de site"),
    ],
  },
  {
    group: "Texto",
    items: [block("short_text", "Texto curto", "Uma linha"), block("long_text", "Texto longo", "Parágrafos")],
  },
  {
    group: "Escolha",
    items: [
      block("multiple_choice", "Seleção única", "Uma alternativa"),
      block("checkboxes", "Múltipla seleção", "Várias alternativas"),
      block("dropdown", "Dropdown", "Lista com busca"),
      block("yes_no", "Sim ou não", "Duas opções"),
    ],
  },
  {
    group: "Avaliação",
    items: [block("rating", "Escala de avaliação", "Estrelas, corações ou números"), block("opinion_scale", "Nota de 0 a 10", "NPS e escalas")],
  },
  {
    group: "Outros",
    items: [block("number", "Número", "Valor numérico"), block("date", "Data", "Calendário"), block("file_upload", "Upload de arquivos", "Documentos e imagens")],
  },
];
