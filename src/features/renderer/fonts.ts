import { DM_Sans, Inter, JetBrains_Mono, Lora, Playfair_Display, Poppins, Space_Grotesk } from "next/font/google";
import type { FontFamily } from "@/lib/form-schema/schema";

const inter = Inter({ subsets: ["latin"], display: "swap", preload: false });
const dmSans = DM_Sans({ subsets: ["latin"], display: "swap", preload: false });
const spaceGrotesk = Space_Grotesk({ subsets: ["latin"], display: "swap", preload: false });
const poppins = Poppins({ subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap", preload: false });
const playfair = Playfair_Display({ subsets: ["latin"], display: "swap", preload: false });
const lora = Lora({ subsets: ["latin"], display: "swap", preload: false });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], display: "swap", preload: false });

export const FONT_CLASS: Record<FontFamily, string> = {
  inter: inter.className,
  dm_sans: dmSans.className,
  space_grotesk: spaceGrotesk.className,
  poppins: poppins.className,
  playfair: playfair.className,
  lora: lora.className,
  jetbrains_mono: jetbrains.className,
};

export const FONT_LABELS: Record<FontFamily, string> = {
  inter: "Inter",
  dm_sans: "DM Sans",
  space_grotesk: "Space Grotesk",
  poppins: "Poppins",
  playfair: "Playfair Display",
  lora: "Lora",
  jetbrains_mono: "JetBrains Mono",
};
