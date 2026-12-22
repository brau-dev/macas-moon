import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { getDome } from "@/data/domes";
import { getPool, transaction } from "@/lib/booking-db";
import { BookingError } from "@/lib/booking-error";
import { logServerError } from "@/lib/safe-log";

export type ArrivalDetails = {
  entry: string; network: string; wifi: string;
  netflixUser?: string; netflixPassword?: string;
};

export type ArrivalStatus = { updatedAt: string; netflixConfigured: boolean };

function publicStatus(updatedAt: Date, details: ArrivalDetails): ArrivalStatus {
  return { updatedAt: updatedAt.toISOString(), netflixConfigured: !!(details.netflixUser && details.netflixPassword) };
}

export function arrivalKey() {
  const value = process.env.BOOKING_ARRIVAL_KEY;
  return value && /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, "hex") : null;
}

function encrypt(key: Buffer, dome: string, details: ArrivalDetails) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(dome));
  return Buffer.concat([iv, cipher.update(JSON.stringify(details)), cipher.final(), cipher.getAuthTag()]).toString("base64");
}

export function readArrivalDetails(key: Buffer, dome: string, value: string): ArrivalDetails {
  const data = Buffer.from(value, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  cipher.setAAD(Buffer.from(dome));
  cipher.setAuthTag(data.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString("utf8"));
}

// Only status and timestamps may cross the server/client boundary.
export async function arrivalStatus() {
  const key = arrivalKey();
  if (!key) return { error: "Configura BOOKING_ARRIVAL_KEY en Netlify para habilitar las claves.", saved: {} };
  const saved: Record<string, ArrivalStatus> = {};
  try {
    const { rows } = await getPool().query("SELECT dome, encrypted_details, updated_at FROM dome_arrival_settings");
    for (const row of rows) {
      try {
        saved[row.dome] = publicStatus(row.updated_at, readArrivalDetails(key, row.dome, row.encrypted_details));
      } catch { logServerError("Arrival settings unreadable", null); }
    }
    return { saved, error: "" };
  } catch (error) {
    logServerError("Arrival settings unavailable", error);
    return { saved, error: "No se pudo consultar la configuración. Revisa la migración 0013." };
  }
}

export async function saveArrivalDetails(input: Record<string, unknown>) {
  const key = arrivalKey();
  if (!key) throw new BookingError("Falta configurar BOOKING_ARRIVAL_KEY.", 503);
  const { dome, entry = "", network = "", wifi = "", netflixUser = "", netflixPassword = "", removeNetflix = false } = input;
  if (typeof dome !== "string" || !getDome(dome) || typeof removeNetflix !== "boolean" ||
    typeof entry !== "string" || typeof network !== "string" || typeof wifi !== "string" ||
    typeof netflixUser !== "string" || typeof netflixPassword !== "string" ||
    [entry, network, wifi, netflixUser, netflixPassword].some(v => v.length > 128 || /[\r\n\0]/.test(v) || (v && !v.trim())) ||
    (removeNetflix && (netflixUser || netflixPassword)) ||
    !(entry || network || wifi || netflixUser || netflixPassword || removeNetflix)) {
    throw new BookingError("Revisa los datos de llegada.", 400);
  }

  return transaction(async client => {
    const { rows } = await client.query("SELECT encrypted_details FROM dome_arrival_settings WHERE dome = $1 FOR UPDATE", [dome]);
    let previous: ArrivalDetails | undefined;
    if (rows.length) {
      try { previous = readArrivalDetails(key, dome, rows[0].encrypted_details); }
      catch { /* After a key change all three fields must be supplied again. */ }
    }
    const details: ArrivalDetails = {
      entry: entry || previous?.entry || "",
      network: network || previous?.network || "",
      wifi: wifi || previous?.wifi || "",
    };
    if (!details.entry || !details.network || !details.wifi) {
      throw new BookingError("Completa la clave de ingreso, la red y la contraseña de Wi-Fi.", 400);
    }
    if (!removeNetflix) {
      details.netflixUser = netflixUser.trim() || previous?.netflixUser;
      details.netflixPassword = netflixPassword || previous?.netflixPassword;
      if (Boolean(details.netflixUser) !== Boolean(details.netflixPassword)) {
        throw new BookingError("Para incluir Netflix, completa el usuario y la contraseña.", 400);
      }
    }
    const result = await client.query(`INSERT INTO dome_arrival_settings (dome, encrypted_details) VALUES ($1, $2)
      ON CONFLICT (dome) DO UPDATE SET encrypted_details = EXCLUDED.encrypted_details, updated_at = now()
      RETURNING updated_at`, [dome, encrypt(key, dome, details)]);
    return publicStatus(result.rows[0].updated_at, details);
  });
}
