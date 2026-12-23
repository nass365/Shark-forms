import type { ProspectStatus } from "@/types/database";

export type Channel = "phone" | "whatsapp" | "email";
export type Signals = {
  whatsapp: string | null;
  hasForm: boolean; hasBooking: boolean; metaPixel: boolean; googleAds: boolean; analytics: boolean; https: boolean; mobile: boolean; description: boolean;
  services: string[];
};
export type SiteData = { name: string; domain: string; siteUrl: string; phone: string | null; email: string | null; instagram: string | null; relevant: boolean; excluded: string | null; signals: Signals };
export type Reason = { text: string; points: number };
export type Strategy = { angle: string; facts: string[]; script: string; permission: string };
export type Answers = { ads?: string; decision?: string };

export const STATUS_LABELS: Record<ProspectStatus, string> = {
  found: "Na fila de pesquisa", no_site: "Sem site no Google", unreachable: "Site não pôde ser lido", rejected: "Descartada", qualified: "Primeiro contato",
  talking: "Em conversa", human: "Com a equipe", meeting: "Reunião marcada", opted_out: "Não contatar", lost: "Encerrada",
};
export const CHANNEL_LABELS: Record<Channel, string> = { phone: "Telefone", whatsapp: "WhatsApp", email: "E-mail" };
export const BASIS_LABELS: Record<string, string> = { legitimate_interest: "Interesse legítimo", consent: "Autorização", inbound: "A clínica procurou" };
export const AGENT_LABELS: Record<string, string> = { researcher: "Researcher", qualifier: "Qualifier", strategist: "Strategist", sdr: "SDR", scheduler: "Scheduler", person: "Equipe", system: "Sistema" };
export const EVENT_LABELS: Record<string, string> = {
  researched: "leu o site", qualified: "qualificou", planned: "definiu a abordagem", rejected: "descartou", no_site: "não achou site", unreachable: "não conseguiu ler o site",
  opt_out: "registrou o pedido de não contato", send_sent: "enviou mensagem", send_failed: "não conseguiu enviar", send_uncertain: "ficou sem confirmação de envio",
  understood: "interpretou a resposta", handoff: "passou para a equipe", booked: "marcou reunião", call: "registrou ligação", took_over: "assumiu a conversa", gave_back: "devolveu ao agente",
};
export const INTENT_LABELS: Record<string, string> = {
  opt_out: "Não quer contato", legal: "Assunto jurídico ou reclamação", wants_human: "Quer falar com uma pessoa", data_source: "Perguntou de onde veio o contato", who: "Perguntou quem é",
  not_interested: "Sem interesse", has_agency: "Já tem agência", price: "Perguntou preço", no_time: "Sem tempo agora", bad_experience: "Experiência ruim anterior", think: "Vai pensar",
  slot: "Escolheu horário", schedule: "Quer marcar", interested: "Demonstrou interesse", how: "Perguntou como funciona", greeting: "Cumprimento", answer: "Respondeu à pergunta", media: "Enviou mídia", unknown: "Não entendida",
};
export const OBJECTIONS: Record<string, string> = { has_agency: "Já tem agência", price: "Preço", no_time: "Falta de tempo", bad_experience: "Experiência ruim anterior", think: "Quer pensar" };

export const TERMS = ["clínica de estética", "clínica de harmonização facial", "clínica de depilação a laser"];
/** Cidade e UF, das maiores para as menores. O Researcher percorre todas e recomeça. */
export const CITIES: [string, string][] = `São Paulo-SP|Rio de Janeiro-RJ|Brasília-DF|Fortaleza-CE|Salvador-BA|Belo Horizonte-MG|Manaus-AM|Curitiba-PR|Recife-PE|Goiânia-GO|Belém-PA|Porto Alegre-RS|Guarulhos-SP|Campinas-SP|São Luís-MA|Maceió-AL|Campo Grande-MS|São Gonçalo-RJ|Teresina-PI|João Pessoa-PB|Duque de Caxias-RJ|Nova Iguaçu-RJ|São Bernardo do Campo-SP|Natal-RN|Santo André-SP|Osasco-SP|Sorocaba-SP|Uberlândia-MG|Ribeirão Preto-SP|São José dos Campos-SP|Cuiabá-MT|Jaboatão dos Guararapes-PE|Contagem-MG|Joinville-SC|Feira de Santana-BA|Aracaju-SE|Londrina-PR|Juiz de Fora-MG|Florianópolis-SC|Aparecida de Goiânia-GO|Serra-ES|Campos dos Goytacazes-RJ|Belford Roxo-RJ|Niterói-RJ|São José do Rio Preto-SP|Ananindeua-PA|Vila Velha-ES|Caxias do Sul-RS|Porto Velho-RO|Mogi das Cruzes-SP|Jundiaí-SP|Macapá-AP|São João de Meriti-RJ|Piracicaba-SP|Campina Grande-PB|Santos-SP|Mauá-SP|Montes Claros-MG|Boa Vista-RR|Betim-MG|Maringá-PR|Anápolis-GO|Diadema-SP|Carapicuíba-SP|Petrolina-PE|Bauru-SP|Caruaru-PE|Vitória da Conquista-BA|Itaquaquecetuba-SP|Rio Branco-AC|Blumenau-SC|Ponta Grossa-PR|Caucaia-CE|Cariacica-ES|Franca-SP|Olinda-PE|Praia Grande-SP|Cascavel-PR|Canoas-RS|Paulista-PE|Uberaba-MG|Santarém-PA|São Vicente-SP|Ribeirão das Neves-MG|São José dos Pinhais-PR|Pelotas-RS|Vitória-ES|Barueri-SP|Taubaté-SP|Suzano-SP|Palmas-TO|Camaçari-BA|Várzea Grande-MT|Juazeiro do Norte-CE|Foz do Iguaçu-PR|Parauapebas-PA|Petrópolis-RJ|Limeira-SP|Santa Maria-RS|São José-SC|Imperatriz-MA|Mossoró-RN|Marabá-PA|Governador Valadares-MG|Rio Verde-GO|Dourados-MS|Chapecó-SC|Itajaí-SC|Balneário Camboriú-SC|Criciúma-SC|Novo Hamburgo-RS|Passo Fundo-RS|Volta Redonda-RJ|Macaé-RJ|Cabo Frio-RJ|Ipatinga-MG|Divinópolis-MG|Sete Lagoas-MG|Presidente Prudente-SP|Araraquara-SP|São Carlos-SP|Americana-SP|Indaiatuba-SP|Marília-SP|Araçatuba-SP|Ilhéus-BA|Itabuna-BA|Sinop-MT|Rondonópolis-MT|Arapiraca-AL|Sobral-CE|Ji-Paraná-RO|Araguaína-TO|Linhares-ES`
  .split("|").map((c) => [c.slice(0, -3), c.slice(-2)]);
export const UFS = [...new Set(CITIES.map(([, uf]) => uf))].sort();

/** Busca número `cursor` da fila, respeitando os estados escolhidos. */
export function searchAt(cursor: number, ufs: string[]) {
  const cities = CITIES.filter(([, uf]) => ufs.length === 0 || ufs.includes(uf));
  const [city, uf] = cities[cursor % cities.length];
  return { city, uf, term: TERMS[Math.floor(cursor / cities.length) % TERMS.length] };
}
/** Abre a ficha oficial no Google Maps a partir do identificador. */
export const mapsUrl = (placeId: string) => `https://www.google.com/maps/search/?api=1&query=clinica&query_place_id=${encodeURIComponent(placeId)}`;
export const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
