import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/server/admin";
import { LOG_TTL_GIORNI } from "./constants";

/** Uid abbreviato (prime 6 lettere): l'unico identificativo che finisce nei log. */
export const abbrevia = (uid: string) => uid.slice(0, 6);

/**
 * Una voce per chiamata in `mcp/log/voci`: uid abbreviato, tool, esito, durata, data. Nient'altro:
 * mai token, codici, email, importi o testi. `scadeAt` serve alla policy TTL di Firestore (90 giorni).
 */
export async function registraChiamata(v: { uid: string; tool: string; esito: string; ms: number }): Promise<void> {
  const now = Date.now();
  try {
    await adminDb()
      .collection("mcp/log/voci")
      .add({
        uid: abbrevia(v.uid),
        tool: v.tool,
        esito: v.esito,
        ms: Math.round(v.ms),
        at: Timestamp.fromMillis(now),
        scadeAt: Timestamp.fromMillis(now + LOG_TTL_GIORNI * 24 * 3600 * 1000),
      });
  } catch {
    console.warn("[mcp] log non scritto", { tool: v.tool });
  }
}
