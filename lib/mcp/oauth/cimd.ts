import "server-only";
import { CIMD_CACHE_TTL_MS, CIMD_FETCH_TIMEOUT_MS, CIMD_MAX_BYTES } from "../constants";

/** Scarica il Client ID Metadata Document. Chiamato solo per client_id in allowlist. */
const cache = new Map<string, { at: number; doc: unknown }>();
/** Cache negativa di 60 s dopo un fetch fallito. */
const failures = new Map<string, number>();

async function fetchJsonLimited(url: string): Promise<unknown> {
  const res = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(CIMD_FETCH_TIMEOUT_MS),
    headers: { Accept: "application/json", "User-Agent": "Colleiano-OAuth/1.0" },
  });
  if (res.status !== 200) throw new Error(`status ${res.status}`);
  const ct = (res.headers.get("content-type") ?? "").toLowerCase();
  if (!ct.includes("json")) throw new Error("not json");
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > CIMD_MAX_BYTES) throw new Error("too large");
  if (!res.body) throw new Error("no body");
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > CIMD_MAX_BYTES) {
      await reader.cancel();
      throw new Error("too large");
    }
    chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function fetchClientMetadata(clientId: string): Promise<unknown> {
  const hit = cache.get(clientId);
  if (hit && Date.now() - hit.at < CIMD_CACHE_TTL_MS) return hit.doc;
  const failedAt = failures.get(clientId);
  if (failedAt && Date.now() - failedAt < 60_000) throw new Error("recent failure");
  try {
    const doc = await fetchJsonLimited(clientId);
    cache.set(clientId, { at: Date.now(), doc });
    failures.delete(clientId);
    return doc;
  } catch (err) {
    failures.set(clientId, Date.now());
    throw err;
  }
}
