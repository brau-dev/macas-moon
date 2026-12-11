import { readFileSync } from "node:fs";
import { parseBookingEnv, validateBookingEnv, comparePublishedPricing, validPublishedNightPrice } from "./booking-env.mjs";

const domes = ["domo-amplio", "domo-romantico"];

async function check(target, path, label, inspect) {
  let problem;
  try {
    const response = await fetch(new URL(path, target), {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
    });
    problem = response.ok ? await inspect(response) : `HTTP ${response.status}`;
  } catch {
    problem = "No se pudo consultar o interpretar la respuesta.";
  }
  if (problem) {
    console.error(`${label}: ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(`${label}: comprobación correcta.`);
  }
}

async function main() {
  let values;
  let active = domes;
  try {
    const parsed = parseBookingEnv(readFileSync(".env.netlify", "utf8"));
    const config = validateBookingEnv(parsed.values);
    if (parsed.errors.length || config.errors.length) return "Primero corrige .env.netlify con npm run check:netlify-env.";
    values = parsed.values;
    active = config.active;
  } catch (error) {
    if (error.code !== "ENOENT") return "No se pudo leer .env.netlify.";
  }

  const defaultSite = !values || values.get("TILOPAY_EXPECTED_ENVIRONMENT") === "Production"
    ? "https://macasmoonglampings.com" : "https://macasmoon-reservas-testing.netlify.app";
  const target = URL.parse(process.argv[2] ?? defaultSite);
  if (!target || target.protocol !== "https:" || target.username || target.password || target.port ||
      target.search || target.hash || target.pathname !== "/") {
    return "Indica solo la dirección HTTPS pública del sitio, sin rutas ni parámetros.";
  }

  const priceKeys = { "domo-amplio": "PRICE_DOMO_AMPLIO_CENTS", "domo-romantico": "PRICE_DOMO_ROMANTICO_CENTS" };
  let expectedPrices = values;
  await check(target, "/api/pricing", "Tarifas de reserva", async (response) => {
    const pricing = await response.json();
    if (values) return comparePublishedPricing(values, pricing).join(" ");
    if (!/^[A-Z]{3}$/.test(pricing?.currency ?? "") || !active.every((dome) =>
      Number.isSafeInteger(pricing.perNight?.[dome]) && pricing.perNight[dome] > 0)) {
      return "Verifica BOOKING_ENABLED, BOOKING_CURRENCY, BOOKING_ACTIVE_DOMES y las tarifas de ambos domos.";
    }
    expectedPrices = new Map([["BOOKING_CURRENCY", pricing.currency],
      ...active.map((dome) => [priceKeys[dome], String(pricing.perNight[dome])])]);
  });
  await check(target, "/admin/login", "Acceso administrativo", async (response) => {
    const html = await response.text();
    if (html.includes("El acceso administrativo no está disponible")) {
      return "Revisa ADMIN_USERNAME y ADMIN_PASSWORD_HASH en el alcance Functions del contexto publicado.";
    }
    if (!html.includes('name="username"') || !html.includes('name="password"')) return "Falta el formulario de acceso.";
  });

  const day = new Date(new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Costa_Rica" }).format(new Date()) + "T12:00:00Z");
  day.setUTCDate(day.getUTCDate() + 1);
  const start = day.toISOString().slice(0, 10);
  day.setUTCDate(day.getUTCDate() + 1);
  const end = day.toISOString().slice(0, 10);
  for (const dome of active) {
    await check(target, `/api/availability/${dome}`, `Disponibilidad ${dome}`, async (response) => {
      const availability = await response.json();
      if (availability?.status !== "ready" || !Array.isArray(availability.blocked)) {
        return "Disponibilidad incompleta. Revisa los calendarios iCal de entrada de Airbnb y Expedia en Functions.";
      }
    });
    await check(target, `/api/pricing/${dome}?${new URLSearchParams({ start, end })}`, `Precios por fecha ${dome}`, async (response) => {
      const quote = await response.json();
      if (!expectedPrices || !validPublishedNightPrice(expectedPrices, dome, start, end, quote)) {
        return "No se pudo comprobar la cotización contra las tarifas base.";
      }
    });
  }
  for (const dome of domes) {
    await check(target, `/api/calendar/${dome}/calendar.ics`, `Exportación iCal ${dome}`, async (response) => {
      if (!(response.headers.get("content-type") ?? "").toLowerCase().startsWith("text/calendar")) {
        return "El sitio no responde con text/calendar.";
      }
      const text = await response.text();
      if (text.length > 2_000_000 || !text.startsWith("BEGIN:VCALENDAR\r\n") || !text.endsWith("END:VCALENDAR\r\n")) {
        return "El sitio no devuelve un archivo iCal válido.";
      }
    });
  }
  if (!values) console.log("La comprobación usa las tarifas publicadas como referencia cuando falta .env.netlify.");
  console.log("La prueba consulta rutas públicas. Para validar el acceso, inicia sesión con la cuenta de administrador.");
}

const error = await main();
if (error) {
  console.error(error);
  process.exitCode = 1;
}
