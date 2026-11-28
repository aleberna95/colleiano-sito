import { getGrantOwner, listActiveGrants, revokeGrant } from "@/lib/mcp/oauth/store";
import { statoAccesso, verificaIdToken } from "@/lib/server/admin";

// Collegamenti a Claude della persona (e, per il proprietario, di tutti). Le collezioni OAuth restano chiuse alle regole:
// il browser passa da qui con il proprio ID token e si opera solo sui collegamenti di quell'uid.

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function chiChiama(req: Request): Promise<{ uid: string; proprietario: boolean } | null> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  try {
    const { uid, proprietario } = await verificaIdToken(token);
    const stato = await statoAccesso(uid);
    return stato.attivo ? { uid, proprietario } : null;
  } catch {
    return null;
  }
}

/** Mai l'uid verso il browser: solo cosa serve a mostrare il collegamento. */
const senzaUid = (g: Awaited<ReturnType<typeof listActiveGrants>>[number]) => ({
  id: g.id,
  clientName: g.clientName,
  clientHost: g.clientHost,
  createdAt: g.createdAt,
  lastUsedAt: g.lastUsedAt,
});

export async function GET(req: Request): Promise<Response> {
  const io = await chiChiama(req);
  if (!io) return json(401, { errore: "Accedi di nuovo per continuare." });

  const miei = (await listActiveGrants(io.uid)).map(senzaUid);
  if (!io.proprietario) return json(200, { miei });

  // Per il proprietario anche tutti gli altri, con il nome della persona.
  const tutti = await listActiveGrants();
  const nomi = new Map<string, string>();
  for (const uid of new Set(tutti.map((g) => g.uid))) nomi.set(uid, (await statoAccesso(uid)).nomeVisualizzato || "Persona rimossa");
  return json(200, {
    miei,
    tutti: tutti.filter((g) => g.uid !== io.uid).map((g) => ({ ...senzaUid(g), persona: nomi.get(g.uid) ?? "" })),
  });
}

/** Scollega un collegamento: il proprio, oppure uno qualsiasi se si è il proprietario. */
export async function POST(req: Request): Promise<Response> {
  const io = await chiChiama(req);
  if (!io) return json(401, { errore: "Accedi di nuovo per continuare." });
  const body = (await req.json().catch(() => null)) as { grantId?: unknown } | null;
  if (typeof body?.grantId !== "string" || !body.grantId || body.grantId.length > 100) return json(400, { errore: "Richiesta non valida." });

  const proprietarioDelGrant = await getGrantOwner(body.grantId);
  if (!proprietarioDelGrant) return json(200, { ok: true }); // già scollegato
  if (proprietarioDelGrant !== io.uid && !io.proprietario) return json(403, { errore: "Non puoi scollegare questo collegamento." });
  await revokeGrant(body.grantId, "scollegato_dalla_persona");
  return json(200, { ok: true });
}
