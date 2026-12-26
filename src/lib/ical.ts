import "server-only";
import { addDays } from "@/lib/date-range";
import { readBoundedText } from "@/lib/request-body";
import type { AvailabilityResponse, OccupiedRange } from "@/lib/availability-types";

const CACHE_MS = 5 * 60 * 1000;
const MAX_BYTES = 2_000_000;
const calendarUrls = (): Record<string, Array<string | undefined>> => ({
  "domo-romantico": [process.env.ICAL_DOMO_ROMANTICO_AIRBNB_URL, process.env.ICAL_DOMO_ROMANTICO_EXPEDIA_URL],
  "domo-amplio": [process.env.ICAL_DOMO_AMPLIO_AIRBNB_URL, process.env.ICAL_DOMO_AMPLIO_EXPEDIA_URL],
});

export type CalendarSource = { name: "Airbnb" | "Expedia"; status: "ready" | "error" | "unconfigured";
  blocked: OccupiedRange[]; checkedAt: string | null };
const cache = new Map<string, { expires: number; fingerprint: string; result: AvailabilityResponse; sources: CalendarSource[] }>();

function isoDate(raw: string) {
  if (!/^\d{8}$/.test(raw)) throw new Error("Invalid iCal date");
  const iso = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== iso) {
    throw new Error("Invalid iCal date");
  }
  return iso;
}

type Property = { key: string; value: string };
const eventFields = new Set(["DTSTART", "DTEND", "DURATION", "STATUS", "TRANSP"]);
const recurrenceFields = new Set(["RRULE", "RDATE", "EXRULE", "EXDATE", "RECURRENCE-ID"]);

function dateFromProperty({ key, value }: Property) {
  // OTA exports normally use all-day dates. For timed events, use the date part
  // supplied by the source so their booking dates remain stable.
  const type = /;VALUE=([^;]+)/.exec(key)?.[1];
  const timed = /^\d{8}T(?:[01]\d|2[0-3])[0-5]\d[0-5]\dZ?$/.test(value);
  if (type && type !== (timed ? "DATE-TIME" : "DATE")) throw new Error("Invalid iCal date type");
  return { date: isoDate(timed ? value.slice(0, 8) : value), timed };
}

function eventRange(event: Record<string, Property>): OccupiedRange {
  if (!event.DTSTART) throw new Error("iCal event without start date");
  const { date: start, timed } = dateFromProperty(event.DTSTART);
  if (event.DTEND) {
    const { date: end, timed: endTimed } = dateFromProperty(event.DTEND);
    if (event.DURATION || timed !== endTimed || event.DTEND.value.endsWith("Z") !== event.DTSTART.value.endsWith("Z") ||
        event.DTEND.value <= event.DTSTART.value) {
      throw new Error("Invalid iCal interval");
    }
    // A timed closure within one day must not disappear from a nightly calendar.
    if (end > start) return { start, end };
  }
  let days = 1;
  if (event.DURATION) {
    const duration = /^\+?P(\d+)([DW])$/.exec(event.DURATION.value);
    if (!duration) throw new Error("Unsupported iCal duration");
    days = Number(duration[1]) * (duration[2] === "W" ? 7 : 1);
    if (!Number.isSafeInteger(days) || days < 1) throw new Error("Invalid iCal duration");
  }
  const end = addDays(start, days);
  if (end <= start) throw new Error("Invalid iCal end date");
  return { start, end };
}

export function parseIcal(text: string): OccupiedRange[] {
  const lines = text.replace(/^\uFEFF/, "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/).filter(Boolean);
  if (lines.shift()?.toUpperCase() !== "BEGIN:VCALENDAR" || lines.pop()?.toUpperCase() !== "END:VCALENDAR") {
    throw new Error("Invalid iCal calendar");
  }

  const ranges: OccupiedRange[] = [];
  const components: string[] = [];
  let event: Record<string, Property> = {};
  let recurring = false;
  for (const line of lines) {
    const separator = line.indexOf(":");
    if (separator < 1) throw new Error("Invalid iCal property");
    const key = line.slice(0, separator).toUpperCase();
    const name = key.split(";")[0];
    if (!/^[A-Z0-9-]+$/.test(name)) throw new Error("Invalid iCal property name");
    const parent = components.at(-1);
    if (!parent && (eventFields.has(name) || recurrenceFields.has(name))) throw new Error("Misplaced iCal property");
    if (name === "BEGIN") {
      const component = line.slice(separator + 1).toUpperCase();
      const supported = !parent ? component === "VEVENT" || component === "VTIMEZONE"
        : (parent === "VEVENT" && component === "VALARM") ||
          (parent === "VTIMEZONE" && (component === "STANDARD" || component === "DAYLIGHT"));
      if (!supported) throw new Error("Unsupported iCal component");
      components.push(component);
      if (component === "VEVENT") {
        event = {};
        recurring = false;
      }
    } else if (name === "END") {
      if (components.pop() !== line.slice(separator + 1).toUpperCase()) throw new Error("Mismatched iCal component");
      if (parent === "VEVENT" && event.STATUS?.value !== "CANCELLED" && event.TRANSP?.value !== "TRANSPARENT") {
        // Accepting just DTSTART could sell a later occurrence of a recurring stay.
        if (recurring) throw new Error("Unsupported iCal recurrence");
        ranges.push(eventRange(event));
      }
    } else if (parent === "VEVENT") {
      if (recurrenceFields.has(name)) recurring = true;
      if (!eventFields.has(name)) continue;
      if (event[name]) throw new Error("Duplicate iCal property");
      event[name] = { key, value: line.slice(separator + 1).trim().toUpperCase() };
    }
  }
  if (components.length) throw new Error("Incomplete iCal component");
  return ranges;
}

export function mergeRanges(ranges: OccupiedRange[]) {
  const sorted = ranges.sort((a, b) => a.start.localeCompare(b.start));
  const merged: OccupiedRange[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range.start <= last.end) last.end = last.end > range.end ? last.end : range.end;
    else merged.push({ ...range });
  }
  return merged;
}

async function readCalendar(rawUrl: string) {
  const url = new URL(rawUrl);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid iCal URL");
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: { Accept: "text/calendar" },
  });
  if (response.status !== 200 || Number(response.headers.get("content-length")) > MAX_BYTES) {
    throw new Error("Calendar unavailable");
  }
  const body = await readBoundedText(response.body, MAX_BYTES);
  return parseIcal(body);
}

async function loadCalendars(dome: string, forceRefresh: boolean) {
  const urlsByDome = calendarUrls();
  const urls = urlsByDome[dome];
  if (!urls) throw new Error("Unknown dome");
  const configured = urls.map((url) => url?.trim()).filter((url): url is string => Boolean(url));
  const existing = cache.get(dome);
  const fingerprint = JSON.stringify(urlsByDome);
  if (!forceRefresh && existing && existing.expires > Date.now() && existing.fingerprint === fingerprint) return existing;

  const allConfigured = Object.values(urlsByDome).flat().map((url) => url?.trim()).filter(Boolean);
  const duplicate = configured.some((url) => allConfigured.filter((value) => value === url).length > 1);
  const sources: CalendarSource[] = await Promise.all(urls.map(async (url, index) => {
    const name = index === 0 ? "Airbnb" as const : "Expedia" as const;
    if (!url?.trim()) return { name, status: "unconfigured" as const, blocked: [], checkedAt: null };
    try {
      if (duplicate) throw new Error("Duplicate calendar URL");
      return { name, status: "ready" as const, blocked: await readCalendar(url.trim()), checkedAt: new Date().toISOString() };
    } catch {
      return { name, status: "error" as const, blocked: [], checkedAt: new Date().toISOString() };
    }
  }));
  const successful = sources.filter((source) => source.status === "ready");
  const status: AvailabilityResponse["status"] = !configured.length ? "unconfigured" : duplicate || !successful.length
    ? "error" : successful.length === urls.length ? "ready" : "partial";
  const result: AvailabilityResponse = {
    status,
    blocked: mergeRanges(successful.flatMap((feed) => feed.blocked)),
    checkedAt: new Date().toISOString(),
  };
  const entry = { expires: Date.now() + CACHE_MS, fingerprint, result, sources };
  cache.set(dome, entry);
  return entry;
}

export async function getAvailability(dome: string, forceRefresh = false): Promise<AvailabilityResponse> {
  return (await loadCalendars(dome, forceRefresh)).result;
}

export async function getCalendarSources(dome: string, forceRefresh = false) {
  return (await loadCalendars(dome, forceRefresh)).sources;
}
