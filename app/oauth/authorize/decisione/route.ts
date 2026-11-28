import { checkAuthorizeQuery, approveRedirect, denyRedirect, flattenQuery } from "@/lib/mcp/oauth/authorize";
import { statoAccesso, verificaIdToken } from "@/lib/server/admin";

const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Decisione sul consenso. Rivalida tutto dai parametri originali (client in allowlist, redirect_uri, PKCE, risorsa).
 * Approvare vuole l'ID token Firebase della persona: solo chi è attivo e abilitato a Claude ottiene il codice.
 * Risponde con l'URL a cui il browser deve andare.
 */
export async function POST(req: Request): Promise<Response> {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return json(415, { errore: "Richiesta non valida." });
  }
  let body: { query?: unknown; azione?: unknown; idToken?: unknown };
  try {
    body = await req.json();
  } catch {
    return json(400, { errore: "Richiesta non valida." });
  }
  const query = body.query && typeof body.query === "object" ? flattenQuery(body.query as Record<string, string>) : null;
  if (!query) return json(400, { errore: "La richiesta di collegamento non è valida. Riprova da Claude." });

  const check = await checkAuthorizeQuery(query);
  if (check.kind === "page_error") return json(400, { errore: "La richiesta di collegamento non è valida. Riprova da Claude." });
  if (check.kind === "redirect") return json(200, { redirect: check.url });

  if (body.azione !== "consenti") return json(200, { redirect: denyRedirect(check.params) });

  if (typeof body.idToken !== "string" || !body.idToken) return json(401, { errore: "Accedi di nuovo per continuare." });
  let uid: string;
  try {
    ({ uid } = await verificaIdToken(body.idToken));
  } catch {
    return json(401, { errore: "Accedi di nuovo per continuare." });
  }
  const stato = await statoAccesso(uid);
  if (!stato.attivo || !stato.accessoClaude) {
    return json(403, { errore: "Il tuo account non è abilitato a Claude. Chiedi a chi gestisce il gestionale." });
  }
  return json(200, { redirect: await approveRedirect(uid, check.client, check.params) });
}
