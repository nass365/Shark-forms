import "server-only";
import { placesConfig } from "./config";

export type Place = { id: string; site: string | null };

/**
 * Text Search (New), API oficial. O site é usado na hora, para visitar a página
 * da clínica, e não é gravado: os termos do Google só permitem guardar o id.
 */
export async function searchPlaces(query: { term: string; city: string; uf: string }, pageToken?: string): Promise<{ places: Place[]; next?: string }> {
  const config = placesConfig();
  if (!config) throw new Error("GOOGLE_PLACES_API_KEY ausente");
  const response = await fetch(config.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": config.key, "X-Goog-FieldMask": "places.id,places.websiteUri,places.businessStatus,nextPageToken" },
    body: JSON.stringify({ textQuery: `${query.term} em ${query.city} ${query.uf}`, languageCode: "pt-BR", regionCode: "BR", pageSize: 20, ...(pageToken ? { pageToken } : {}) }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Google Places respondeu ${response.status}`);
  const body = (await response.json()) as { places?: { id?: string; websiteUri?: string; businessStatus?: string }[]; nextPageToken?: string };
  return {
    places: (body.places ?? []).filter((p) => p.id && (!p.businessStatus || p.businessStatus === "OPERATIONAL")).map((p) => ({ id: p.id!, site: p.websiteUri ?? null })),
    next: body.nextPageToken || undefined,
  };
}
