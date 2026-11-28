import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/server/admin";
import { oggiPerInput } from "@/lib/format";
import { RATE_BURST_MAX, RATE_BURST_WINDOW_MS, RATE_DAILY_MAX } from "./constants";

const BURST = new Map<string, number[]>();

/** Raffica per utente, in memoria (per istanza). */
export function checkBurst(uid: string, now = Date.now()): boolean {
  const recent = (BURST.get(uid) ?? []).filter((t) => now - t < RATE_BURST_WINDOW_MS);
  if (recent.length >= RATE_BURST_MAX) {
    BURST.set(uid, recent);
    return false;
  }
  recent.push(now);
  BURST.set(uid, recent);
  return true;
}

/**
 * Quota giornaliera per utente, persistita in `mcp/uso/giorni/{AAAA-MM-GG}` (un documento per giorno,
 * un contatore per uid) e contata solo sulle `tools/call`. Ritorna false se il limite è superato.
 */
export async function consumeDaily(uid: string, n: number): Promise<boolean> {
  if (n === 0) return true;
  const db = adminDb();
  const ref = db.doc(`mcp/uso/giorni/${oggiPerInput()}`);
  return db.runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data() as { conteggi?: Record<string, number> } | undefined;
    const count = Number(d?.conteggi?.[uid] ?? 0);
    if (count + n > RATE_DAILY_MAX) return false;
    tx.set(ref, { conteggi: { [uid]: count + n }, aggiornatoAt: Timestamp.now() }, { merge: true });
    return true;
  });
}
