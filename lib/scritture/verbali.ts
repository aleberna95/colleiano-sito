// Scritture sui verbali delle riunioni: funzioni pure su Firestore, senza "use client".
// Le usano sia l'app (con il `db` del browser, via lib/data/verbali.ts) sia il server MCP (con il `db` dell'utente collegato).
// I permessi li decidono le regole (lib/permissions.ts serve solo a mostrare i pulsanti giusti).
import { addDoc, collection, deleteField, doc, serverTimestamp, updateDoc, Timestamp, type FieldValue, type Firestore } from "firebase/firestore";
import type { Decisione, PuntoAperto, Verbale } from "@/lib/schemas";
import { aggiornaTask } from "./tasks";

export type NuovoVerbale = {
  titolo: string;
  giorno: Date;
  commissioneId?: string;
  presentiUids: string[];
  altriPresenti?: string;
  testo: string;
  decisioni: Decisione[];
  puntiAperti: PuntoAperto[];
  appuntamentoId?: string;
};

/** I campi facoltativi entrano nel documento solo se valorizzati (le regole rifiutano le stringhe vuote dove servirebbe un valore). */
function campiVerbale(v: NuovoVerbale) {
  return {
    titolo: v.titolo,
    giorno: Timestamp.fromDate(v.giorno),
    presentiUids: v.presentiUids,
    testo: v.testo,
    decisioni: v.decisioni,
    puntiAperti: v.puntiAperti,
    eliminato: false,
    ...(v.commissioneId && { commissioneId: v.commissioneId }),
    ...(v.altriPresenti && { altriPresenti: v.altriPresenti }),
    ...(v.appuntamentoId && { appuntamentoId: v.appuntamentoId }),
  };
}

export async function creaVerbale(db: Firestore, festaId: string, uid: string, v: NuovoVerbale): Promise<string> {
  const ora = serverTimestamp();
  const r = await addDoc(collection(db, "feste", festaId, "verbali"), {
    ...campiVerbale(v),
    createdAt: ora,
    createdBy: uid,
    updatedAt: ora,
    updatedBy: uid,
  });
  return r.id;
}

export type ModificheVerbale = { [K in keyof Verbale]?: Verbale[K] | FieldValue | null };

/** Campi `undefined` = da togliere (deleteField). */
export function aggiornaVerbale(db: Firestore, festaId: string, id: string, uid: string, modifiche: ModificheVerbale) {
  const dati = Object.fromEntries(Object.entries(modifiche).map(([k, v]) => [k, v === undefined ? deleteField() : v]));
  return updateDoc(doc(db, "feste", festaId, "verbali", id), { ...dati, updatedAt: serverTimestamp(), updatedBy: uid });
}

/** Niente cancellazione fisica: il verbale si "elimina" con un flag, come i task. */
export const eliminaVerbale = (db: Firestore, festaId: string, id: string, uid: string) =>
  aggiornaVerbale(db, festaId, id, uid, { eliminato: true });

/** Collega un task a un verbale (`null` = scollega). Usa `aggiornaTask`, così l'audit resta uguale. */
export const collegaTaskAlVerbale = (db: Firestore, festaId: string, taskId: string, uid: string, verbaleId: string | null) =>
  aggiornaTask(db, festaId, taskId, uid, { verbaleId: verbaleId === null ? undefined : verbaleId });
