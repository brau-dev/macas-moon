"use client";

import { useState, type FormEvent } from "react";

type Dome = { slug: string; name: string };

export function AdminArrival({ domes, saved, error, enabled }: {
  domes: Dome[]; saved: Record<string, string>; error: string; enabled: boolean;
}) {
  const [configured, setConfigured] = useState(saved);
  const count = domes.filter(dome => configured[dome.slug]).length;
  return <details className="mt-5 rounded-2xl border border-border bg-warm-white p-4 text-sm">
    <summary className="cursor-pointer font-semibold">Correo de llegada · Ingreso y Wi-Fi
      <span className="ml-2 font-normal">{error ? "Requiere configuración" : `${count} de ${domes.length} domos configurados`}
        {!enabled ? " · Envío inactivo" : ""}</span></summary>
    <p className="mt-3">El huésped recibe las claves vigentes del domo a partir de las 3:00 p. m. del día anterior.
      Solo aplica a reservas confirmadas en esta web. Cambiar una clave no actualiza correos ya enviados.</p>
    {!enabled && <p className="mt-2 text-amber-900">El envío requiere producción, Gmail y la conciliación automática activa.</p>}
    {error ? <p className="mt-2 text-amber-900">{error}</p> :
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {domes.map(dome => <DomeForm key={dome.slug} dome={dome} saved={configured[dome.slug]}
          onSave={date => setConfigured(current => ({ ...current, [dome.slug]: date }))} />)}
      </div>}
  </details>;
}

function DomeForm({ dome, saved, onSave }: { dome: Dome; saved?: string; onSave: (date: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/arrival", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dome: dome.slug, ...values }) });
      const result = await response.json();
      if (!response.ok || !result.updatedAt) throw new Error(result.error || "No se pudieron guardar los datos.");
      form.reset();
      onSave(result.updatedAt);
      setMessage("Datos guardados para los próximos envíos.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudieron guardar los datos.");
    } finally { setBusy(false); }
  }
  return <form onSubmit={submit} autoComplete="off" className="rounded-xl border border-border p-4">
    <fieldset disabled={busy}>
      <legend className="font-semibold">{dome.name}</legend>
      <p className="mt-1 text-ink/80">{saved ? `Actualizado el ${new Date(saved).toLocaleString("es-CR", {
        timeZone: "America/Costa_Rica", dateStyle: "short", timeStyle: "short",
      })}. Deja en blanco lo que quieras conservar.` : "Completa todos los campos para activar los envíos de este domo."}</p>
      {[["entry", "Clave de ingreso"], ["network", "Nombre de la red Wi-Fi"], ["wifi", "Clave de Wi-Fi"]].map(([name, label]) =>
        <label key={name} className="mt-3 block">{label}
          <input className="mt-1 w-full rounded-xl border border-border px-3 py-2" name={name} maxLength={128}
            required={!saved} type={name === "network" ? "text" : "password"} autoComplete={name === "network" ? "off" : "new-password"} />
        </label>)}
      <button className="mt-4 rounded-xl bg-olive-700 px-4 py-2 text-white disabled:opacity-50">
        {busy ? "Guardando…" : `Guardar · ${dome.name}`}</button>
    </fieldset>
    <p role="status" className="mt-2">{message}</p>
  </form>;
}
