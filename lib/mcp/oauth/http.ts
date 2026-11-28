/** Intestazioni comuni degli endpoint OAuth: niente cache, CORS aperto (client pubblici). */
export function oauthHeaders(): Record<string, string> {
  return {
    "Cache-Control": "no-store",
    Pragma: "no-cache",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

/** Body `application/x-www-form-urlencoded` come oggetto semplice (null se il tipo è un altro). */
export async function readForm(req: Request): Promise<Record<string, string> | null> {
  const ct = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!ct.startsWith("application/x-www-form-urlencoded")) return null;
  return Object.fromEntries(new URLSearchParams(await req.text()));
}
