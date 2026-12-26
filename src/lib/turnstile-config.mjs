// Cloudflare publishes these keys for testing. Never accept them for checkout.
// https://developers.cloudflare.com/turnstile/troubleshooting/testing/
const dummySiteKeys = new Set(["1x00000000000000000000AA", "2x00000000000000000000AB", "1x00000000000000000000BB", "2x00000000000000000000BB", "3x00000000000000000000FF"]);
const dummySecrets = new Set(["1x0000000000000000000000000000000AA", "2x0000000000000000000000000000000AA", "3x0000000000000000000000000000000AA"]);

/** @param {string | undefined} value */
export function isDemoTurnstileKey(value) {
  const normalized = value?.trim() ?? "";
  return dummySiteKeys.has(normalized) || dummySecrets.has(normalized);
}
