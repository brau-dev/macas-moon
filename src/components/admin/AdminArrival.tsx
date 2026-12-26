"use client";

import type { ArrivalStatus } from "@/lib/arrival-settings";
import { useState, type FormEvent } from "react";

type Dome = { slug: string; name: string };

export function AdminArrival({ domes, saved, error, enabled, emailReady = true }: {
  domes: Dome[]; saved: Record<string, ArrivalStatus>; error: string; enabled: boolean; emailReady?: boolean;
}) {
  const [configured, setConfigured] = useState(saved);
  const count = domes.filter(dome => configured[dome.slug]).length;
  return <section className="mt-5 rounded-2xl border border-border bg-warm-white p-4 text-sm">
    <h2 className="font-semibold">Correo de llegada · Ingreso, Wi-Fi y Netflix
      <span className="ml-2 font-normal">{error ? "Requiere configuración" : `${count} de ${domes.length} domos configurados`}
        {!enabled ? " · Envío automático inactivo" : ""}</span></h2>
    <p className="mt-3">El huésped recibe las claves vigentes del domo dos días antes de la entrada, a partir de las 3:00 p. m. de Costa Rica.
      Solo aplica a reservas confirmadas en esta web. Cambiar una clave no actualiza correos ya enviados.</p>
    {!enabled && <p className="mt-2 text-amber-900">El envío automático requiere producción, Gmail y la conciliación automática activa.</p>}
    {error && <p className="mt-2 text-amber-900">{error}</p>}
    {!emailReady && <p className="mt-2 text-amber-900">Configura Gmail para enviar correos de prueba.</p>}
    <div className="mt-4 grid items-start gap-4 md:grid-cols-2">
      {domes.map(dome => <DomeForm key={dome.slug} dome={dome} saved={configured[dome.slug]}
        settingsAvailable={!error} emailReady={emailReady}
        onSave={status => setConfigured(current => ({ ...current, [dome.slug]: status }))} />)}
    </div>
  </section>;
}

function DomeForm({ dome, saved, onSave, settingsAvailable, emailReady }: {
  dome: Dome; saved?: ArrivalStatus; onSave: (status: ArrivalStatus) => void;
  settingsAvailable: boolean; emailReady: boolean;
}) {
  const [removeNetflix, setRemoveNetflix] = useState(false);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [confirmTest, setConfirmTest] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setConfirmTest(false);
    setBusy("save");
    setMessage("");
    try {
      const response = await fetch("/api/admin/arrival", { method: "POST", redirect: "error", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dome: dome.slug, ...values, removeNetflix }) });
      const result = await response.json();
      if (!response.ok || !result.updatedAt) throw new Error(result.error || "No se pudieron guardar los datos.");
      form.reset();
      setRemoveNetflix(false);
      onSave({ updatedAt: result.updatedAt, netflixConfigured: result.netflixConfigured });
      setMessage("Datos guardados para los próximos envíos.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudieron guardar los datos.");
    } finally { setBusy(null); }
  }
  const canTest = !!saved && settingsAvailable && emailReady && !busy;
  async function sendTest() {
    if (!canTest || !confirmTest) return;
    setConfirmTest(false);
    setBusy("test");
    setMessage("");
    try {
      const response = await fetch("/api/admin/arrival", { method: "POST", redirect: "error", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send-test", dome: dome.slug }) });
      const result = await response.json();
      setMessage(response.ok && result.sent
        ? "Gmail aceptó la prueba. Busca el asunto [PRUEBA] en el correo del propietario."
        : result.error || "No se pudo confirmar el envío de prueba.");
    } catch {
      setMessage("No se pudo confirmar el envío. Revisa el correo antes de reintentar.");
    } finally { setBusy(null); }
  }
  return <div className="rounded-xl border border-border p-4">
    <h3 className="font-semibold">{dome.name}</h3>
    <button type="button" onClick={() => { setMessage(""); setConfirmTest(!confirmTest); }} aria-expanded={confirmTest} disabled={!canTest} aria-label={`Enviar correo de prueba de ${dome.name}`}
      className="mt-3 rounded-xl bg-olive-700 px-4 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60">
      {busy === "test" ? "Enviando…" : "Enviar correo de prueba"}
    </button>
    {confirmTest && <div className="mt-3 rounded-xl bg-sand-50 p-3">
      <p>¿Enviar al propietario las claves guardadas de {dome.name}{saved?.netflixConfigured ? ", incluida la cuenta de Netflix" : ""}?
        Los cambios sin guardar quedan fuera de la prueba.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={sendTest} disabled={!canTest}
          className="rounded-xl bg-olive-700 px-3 py-2 font-semibold text-white">Sí, enviar prueba</button>
        <button type="button" onClick={() => setConfirmTest(false)}
          className="rounded-xl border border-border px-3 py-2">Cancelar</button>
      </div>
    </div>}
    {settingsAvailable && !confirmTest && <p className="mt-2 text-ink/80">{saved
      ? "Solo el propietario recibe la prueba con las claves guardadas y fechas de ejemplo."
      : "Guarda los datos de ingreso y Wi-Fi para habilitar la prueba."}</p>}
    {settingsAvailable && <details className="mt-3 border-t border-border pt-3">
      <summary className="cursor-pointer font-semibold text-olive-800">Configurar ingreso, Wi-Fi y Netflix</summary>
      <form method="post" onSubmit={submit} autoComplete="off">
        <fieldset disabled={!!busy}>
          <p className="mt-1 text-ink/80">{saved ? `Actualizado el ${new Date(saved.updatedAt).toLocaleString("es-CR", {
            timeZone: "America/Costa_Rica", dateStyle: "short", timeStyle: "short",
          })}. Deja en blanco lo que quieras conservar.` : "Completa los tres campos de ingreso y Wi-Fi para configurar este domo."}</p>
          {[["entry", "Clave de ingreso (el correo añade # si falta)"], ["network", "Nombre de la red Wi-Fi"], ["wifi", "Clave de Wi-Fi"]].map(([name, label]) =>
            <label key={name} className="mt-3 block">{label}
              <input className="mt-1 w-full rounded-xl border border-border px-3 py-2" name={name} maxLength={128}
                required={!saved} type={name === "network" ? "text" : "password"} autoComplete={name === "network" ? "off" : "new-password"} />
            </label>)}
          <fieldset className="mt-4 border-t border-border pt-2">
            <legend className="pr-2 font-semibold">Netflix · Opcional</legend>
            <p className="text-ink/80">{saved?.netflixConfigured
              ? "Incluido en el correo. Completa solo los datos que quieras cambiar."
              : "Completa ambos campos para compartir la cuenta con los huéspedes de este domo."}</p>
            <label className="mt-3 block">Usuario de Netflix
              <input className="mt-1 w-full rounded-xl border border-border px-3 py-2" name="netflixUser"
                maxLength={128} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={removeNetflix} />
            </label>
            <label className="mt-3 block">Contraseña de Netflix
              <input className="mt-1 w-full rounded-xl border border-border px-3 py-2" name="netflixPassword"
                type="password" maxLength={128} autoComplete="new-password" disabled={removeNetflix} />
            </label>
            {saved?.netflixConfigured && <label className="mt-3 flex items-start gap-2">
              <input type="checkbox" name="removeNetflix" className="mt-1" checked={removeNetflix}
                onChange={event => setRemoveNetflix(event.target.checked)} />
              Eliminar los datos de Netflix de este domo al guardar
            </label>}
          </fieldset>
          <button type="submit" className="mt-4 rounded-xl border border-olive-700 px-4 py-2 text-olive-800 disabled:opacity-50">
            {busy === "save" ? "Guardando…" : `Guardar · ${dome.name}`}</button>
        </fieldset>
      </form>
    </details>}
    <p role="status" className="mt-2">{message}</p>
  </div>;
}
