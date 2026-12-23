import { createHmac, timingSafeEqual } from "node:crypto";

/** Brasília não tem horário de verão desde 2019: deslocamento fixo. */
const OFFSET = 3 * 3_600_000;
const DAY = 86_400_000;
export type Hours = { meeting_minutes: number; meeting_from: number; meeting_to: number };
export type Busy = { starts_at: string; minutes: number };

const HOLIDAYS = new Set(["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25"]);
/** Sem fim de semana, feriado nacional, carnaval e Corpus Christi. Recebe a data à meia-noite UTC; espelha private.is_business_day. */
export function isBusinessDay(date: number): boolean {
  const d = new Date(date);
  if ([0, 6].includes(d.getUTCDay()) || HOLIDAYS.has(d.toISOString().slice(5, 10))) return false;
  const y = d.getUTCFullYear();
  const div = (n: number, by: number) => Math.floor(n / by);
  const [a, b, c] = [y % 19, div(y, 100), y % 100];
  const h = (19 * a + b - div(b, 4) - div(b - div(b + 8, 25) + 1, 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * div(c, 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * div(a + 11 * h + 22 * l, 451) + 114;
  return ![-48, -47, -2, 60].includes((date - Date.UTC(y, div(n, 31) - 1, (n % 31) + 1)) / DAY);
}

/** Horários livres nos próximos dias úteis, com 2 horas de antecedência. */
export function freeSlots(settings: Hours, busy: Busy[], now = Date.now(), days = 10): number[] {
  const taken = busy.map((b) => [Date.parse(b.starts_at), Date.parse(b.starts_at) + b.minutes * 60_000]);
  const today = Math.floor((now - OFFSET) / DAY) * DAY + OFFSET;
  const length = settings.meeting_minutes * 60_000;
  const slots: number[] = [];
  for (let d = 0, open = 0; open < days && d < 21; d++) {
    const midnight = today + d * DAY;
    if (!isBusinessDay(midnight - OFFSET)) continue;
    open++;
    for (let at = midnight + settings.meeting_from * 3_600_000; at + length <= midnight + settings.meeting_to * 3_600_000; at += length) {
      if (at >= now + 2 * 3_600_000 + 60_000 && !taken.some(([from, to]) => at < to && at + length > from)) slots.push(at);
    }
  }
  return slots;
}

/** Três opções em dias diferentes: manhã e tarde alternadas. */
export function offerSlots(slots: number[]): number[] {
  const byDay = new Map<number, number[]>();
  for (const s of slots) byDay.set(Math.floor((s - OFFSET) / DAY), [...(byDay.get(Math.floor((s - OFFSET) / DAY)) ?? []), s]);
  return [...byDay.values()].slice(0, 3).map((day, i) => {
    const morning = (s: number) => new Date(s - OFFSET).getUTCHours() < 12;
    return day.find((s) => morning(s) === (i % 2 === 0)) ?? day[0];
  });
}

const format = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
export const slotLabel = (at: number) => format.format(at);

const sign = (id: string, secret: string) => createHmac("sha256", secret).update(`agenda.${id}`).digest("base64url").slice(0, 32);
export const bookingToken = (id: string, secret: string) => `${id}.${sign(id, secret)}`;
export function readBookingToken(token: string, secret: string): string | null {
  const [id, signature = ""] = token.split(".");
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const expected = Buffer.from(sign(id, secret));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? id : null;
}
