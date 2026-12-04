export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Converte um título em slug: "Pesquisa de Satisfação!" → "pesquisa-de-satisfacao". */
export function slugify(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
}

/** Sufixo curto e aleatório para evitar colisões de slug. */
export function randomSuffix(length = 5): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/** Gera um slug válido (mín. 3 caracteres) a partir de um título. */
export function slugFromTitle(title: string): string {
  const base = slugify(title);
  return base.length >= 3 ? base : `form-${randomSuffix()}`;
}

export function withSuffix(slug: string): string {
  return `${slug.slice(0, 70)}-${randomSuffix()}`;
}

export function isValidSlug(slug: string): boolean {
  return slug.length >= 3 && slug.length <= 80 && SLUG_PATTERN.test(slug);
}
