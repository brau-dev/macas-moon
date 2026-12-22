import "server-only";
import { site } from "@/lib/site";
import type { ArrivalDetails } from "@/lib/arrival-settings";
import type { Booking } from "@/lib/booking-db";
import { getDome } from "@/data/domes";
import { nightsBetween } from "@/lib/date-range";
import { refundPolicy } from "@/data/reservation-policies";

const BRAND = "Macas Moon Glampings";
type Row = [string, string, ("link" | "paragraph")?];
const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]!));

function date(value: string) {
  return new Date(`${value}T12:00:00Z`).toLocaleDateString("es-CR", {
    day: "numeric", month: "long", year: "numeric", timeZone: "America/Costa_Rica",
  });
}

function message(title: string, intro: string, rows: Row[], footer: string,
  action?: { label: string; url: string }, receipt = true) {
  const notice = "Este comprobante de reserva no es una factura electrónica tributaria.";
  return {
    text: [BRAND, title, intro, "",
      ...rows.map(([label, value]) => `${label}: ${value}`), "", footer,
      ...(action ? [`${action.label}: ${action.url}`] : []),
      ...(receipt ? [notice] : []), BRAND].join("\n"),
    html: `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f4f1eb;color:#292d25;font-family:Arial,Helvetica,sans-serif;line-height:1.6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #e1ddcf;border-radius:12px">
<tr><td style="padding:28px 32px;background:#35432f;color:#ffffff;border-radius:12px 12px 0 0">
<p style="margin:0;font-size:12px;letter-spacing:2px">MONTEVERDE · COSTA RICA</p>
<p style="margin:6px 0 0;font-family:Georgia,serif;font-size:26px">${BRAND}</p></td></tr>
<tr><td style="padding:28px 32px"><h1 style="margin:0 0 12px;font-family:Georgia,serif;font-size:26px;line-height:1.3">${escape(title)}</h1>
<p style="margin:0 0 20px">${escape(intro)}</p>
<table aria-label="Detalles de la reserva" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px">
${rows.map(([label, value, kind]) => {
  if (kind === "paragraph") return `<tr><td colspan="2" style="padding:14px 0;border-bottom:1px solid #ece9e0">
    <strong style="color:#35432f">${escape(label)}</strong><br>${escape(value)}</td></tr>`;
  const cell = kind === "link" ? `<a href="${escape(value)}" style="color:#35432f">${escape(value)}</a>` : escape(value);
  return `<tr><th scope="row" align="left" style="width:40%;padding:12px 8px 12px 0;vertical-align:top;border-bottom:1px solid #ece9e0;color:#626951;font-weight:normal">${escape(label)}</th><td style="padding:12px 0;border-bottom:1px solid #ece9e0;white-space:pre-wrap;overflow-wrap:anywhere">${cell}</td></tr>`;
}).join("")}
</table><p style="margin:24px 0 12px;font-size:14px">${escape(footer)}</p>
${action ? `<p style="margin:24px 0"><a href="${escape(action.url)}" style="display:inline-block;background:#35432f;color:#ffffff;padding:12px 20px;text-decoration:none;border-radius:6px;font-weight:bold">${escape(action.label)}</a></p>` : ""}
${receipt ? `<p style="margin:24px 0 0;color:#777b70;font-size:12px">${notice}</p>` : ""}
</td></tr></table><p style="font-size:12px;color:#777b70">${BRAND} · Monteverde, Costa Rica</p>
</td></tr></table></body></html>`,
  };
}

export function bookingEmails(booking: Booking, siteOrigin: string | null) {
  const test = booking.payment_provider === "test" || booking.payment_environment !== "Production";
  const reference = booking.id.slice(0, 8).toUpperCase();
  const total = new Intl.NumberFormat("es-CR", { style: "currency", currency: booking.currency }).format(booking.amount_cents / 100);
  const country = /^[A-Z]{2}$/.test(booking.billing_country)
    ? new Intl.DisplayNames(["es"], { type: "region" }).of(booking.billing_country) ?? booking.billing_country
    : booking.billing_country || "No indicado";
  const stay: Row[] = [
    ["Alojamiento", getDome(booking.dome)?.name ?? booking.dome],
    ["Llegada", date(booking.check_in)], ["Salida", date(booking.check_out)],
    ["Noches", String(nightsBetween(booking.check_in, booking.check_out))],
    ["Huéspedes", String(booking.guests)],
  ];
  const payment: Row[] = [
    [test ? "Importe de la estadía" : "Total pagado", `${total} (${booking.currency})`],
    ["Estado", "Reserva confirmada"],
    ["Pago", booking.payment_provider === "test" ? "Reserva sin cobro" : test ? "Operación verificada, sin cargo real" : "Tilopay, pago confirmado"],
  ];
  const welcome = `¡Hola, ${booking.guest_name}! Muchas gracias por reservar en Macas Moon Glamping 🌙✨ Nos alegra saber que pronto nos visitarán. Será un gusto recibirles.`;
  const instructions = "Enviaremos la información para su estadía dos días antes de la llegada. Si reservan después de ese momento, la recibirán tras la confirmación. Si tienen alguna consulta, con gusto les ayudaremos. ¡Los esperamos!";
  const guest = message("Tu reserva está confirmada", test ? welcome : `${welcome} ${instructions}`,
    [["Referencia", reference], ["Titular", booking.guest_name], ...stay, ...payment],
    `${refundPolicy} Conserva este correo como comprobante. Para solicitar ayuda, responde a este mensaje e indica la referencia de tu reserva. Las solicitudes de cambio se revisan según disponibilidad; no garantizan una modificación.`,
    siteOrigin ? { label: "Ver mi reserva", url: `${siteOrigin}/reservar/estado?id=${encodeURIComponent(booking.id)}` } : undefined);
  const owner = message("Nueva reserva confirmada", "Se ha efectuado una reserva directa en la página web. Este es el aviso para el equipo de Macas Moon Glampings:",
    [["ID de reserva", booking.id], ["Titular", booking.guest_name], ["Correo", booking.guest_email],
      ["Teléfono", booking.guest_phone], ["País de residencia", country], ...stay, ...payment,
      ["Origen", "Reserva directa desde la web"], ["Referencia de pago", booking.payment_reference ?? "No aplica"]],
    "Revisa el panel administrativo para gestionar la reserva. La actualización de Airbnb y Expedia depende de sus consultas iCal y no es inmediata.",
    siteOrigin ? { label: "Abrir panel administrativo", url: `${siteOrigin}/admin` } : undefined);
  return {
    guest: { ...guest, subject: `Reserva confirmada · ${BRAND} · ${reference}` },
    owner: { ...owner, subject: `Nueva reserva · ${BRAND} · ${reference}` },
  };
}

export function arrivalEmail(booking: Pick<Booking, "guest_name" | "dome" | "check_in" | "check_out">,
  details: ArrivalDetails) {
  const dome = getDome(booking.dome)?.name ?? booking.dome;
  const directions = booking.dome === "domo-romantico"
    ? "Al entrar a la propiedad, sigan hasta el final de la calle. De frente encontrarán el letrero del Domo 2."
    : "Al entrar a la propiedad, busquen el letrero del Domo 1.";
  const { netflixUser: user, netflixPassword: password } = details;
  const netflix: Row[] = user && password ? [["Usuario de Netflix", user], ["Contraseña de Netflix", password]] : [];
  const code = details.entry.trim();
  const rows: Row[] = [
    ["Alojamiento", dome],
    ["Google Maps", "https://maps.app.goo.gl/V6UUmFRRkzL6UZYK9?g_st=iw", "link"],
    ["Waze", "https://waze.com/ul/hd1gdv15mt", "link"],
    ["Entrada", directions, "paragraph"],
    ["Estacionamiento", "Pueden estacionar frente a la pared blanca. Les agradecemos parquear dentro de las áreas señaladas para mantener el espacio organizado y facilitar el acceso.", "paragraph"],
    ["Red Wi-Fi", details.network], ["Contraseña de Wi-Fi", details.wifi],
    ...netflix,
    ["Check-in", `${date(booking.check_in)} · ${site.checkIn}`],
    ["Check-out", `${date(booking.check_out)} · ${site.checkOut}`],
    ["Cerradura inteligente", "Coloquen la palma de la mano sobre la pantalla hasta que aparezcan los números.", "paragraph"],
    ["Código de ingreso", code.endsWith("#") ? code : code + "#"],
    ["Acceso", "Digiten el código completo, incluido el signo #. Escucharán un sonido y la puerta se abrirá. Desde dentro pueden salir libremente. Para entrar desde fuera siempre necesitarán el código.", "paragraph"],
    ["1. Deshumidificador", "Les recomendamos usar el deshumidificador al menos una hora cada noche para mantener el domo cálido y sin humedad.", "paragraph"],
    ["2. Sonidos nocturnos", "Por la noche pueden escuchar animales, viento o vehículos. Les dejamos tapones para los oídos por si tienen el sueño ligero.", "paragraph"],
    ["3. Antifaces", "Les dejamos antifaces para que descansen mejor. Por favor, déjenlos en el alojamiento al finalizar su estancia.", "paragraph"],
    ["4. Jacuzzi", "El jacuzzi está siempre encendido y caliente. Pueden usarlo cuando lo deseen. Manténganlo tapado cuando no lo usen para conservar el calor y evitar que entren insectos.", "paragraph"],
    ["5. Baño", "Por favor, depositen el papel higiénico y las toallas sanitarias en el basurero.", "paragraph"],
  ];
  return {
    subject: `Tu llegada a Macas Moon · ${dome}`,
    ...message("Todo listo para tu llegada",
      `¡Hola, ${booking.guest_name}! Les damos la bienvenida a Macas Moon Glamping 🌙✨ Esperamos que tengan una maravillosa estancia. Les compartimos la información para su llegada y algunas recomendaciones para disfrutar del domo.`,
      rows, `Los horarios corresponden a la hora de Costa Rica. Mantengan las claves en privado. Si tienen dudas o necesitan algo, estamos a su disposición en el ${site.contact.phone}. ¡Les esperamos!`,
      undefined, false),
  };
}
