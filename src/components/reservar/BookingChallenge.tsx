"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";

type Turnstile = {
  render: (element: HTMLElement, options: { sitekey: string; action: string; size: "flexible" }) => string;
  remove: (id: string) => void;
};

// A client-side navigation may mount a new form after the script has already run.
export function BookingChallenge({ siteKey }: { siteKey: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!ready || !container.current) return;
    const api = (window as Window & { turnstile?: Turnstile }).turnstile;
    if (!api) return;
    const id = api.render(container.current, { sitekey: siteKey, action: "booking", size: "flexible" });
    return () => api.remove(id);
  }, [ready, siteKey]);

  return <>
    <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
      strategy="afterInteractive" onReady={() => setReady(true)} onError={() => setFailed(true)} />
    <div ref={container} />
    {failed && <p role="alert" className="text-sm text-red-700">
      No se pudo cargar la verificación de seguridad. Recarga la página para volver a intentarlo.
    </p>}
  </>;
}
