// Scritture sui task: funzioni pure su Firestore, senza "use client".
// Le usano sia l'app (con il `db` del browser, via lib/data/tasks.ts) sia il server MCP (con il `db` dell'utente collegato).
import { addDoc, collection, deleteField, doc, serverTimestamp, updateDoc, type Firestore, type FieldValue } from "firebase/firestore";
import type { Task } from "@/lib/schemas";

export type Modifiche = { [K in keyof Task]?: Task[K] | FieldValue | null };

export type NuovoTask = Pick<Task, "titolo" | "commissioneId" | "responsabileUid" | "priorita"> & {
  descrizione?: string;
  scadenza?: Date;
  richiesta: boolean;
  /** Il verbale da cui nasce (solo admin: lo controllano le regole). */
  verbaleId?: string;
};

export async function creaTask(db: Firestore, festaId: string, uid: string, t: NuovoTask): Promise<string> {
  const ora = serverTimestamp();
  const r = await addDoc(collection(db, "feste", festaId, "tasks"), {
    titolo: t.titolo,
    commissioneId: t.commissioneId,
    responsabileUid: t.richiesta ? null : t.responsabileUid,
    stato: t.richiesta ? "richiesta" : "da_fare",
    priorita: t.priorita,
    checklist: [],
    link: [],
    eliminato: false,
    ...(t.richiesta && { richiestoDa: uid }),
    ...(t.descrizione && { descrizione: t.descrizione }),
    ...(t.scadenza && { scadenza: t.scadenza }),
    ...(t.verbaleId && { verbaleId: t.verbaleId }),
    createdAt: ora,
    createdBy: uid,
    updatedAt: ora,
    updatedBy: uid,
  });
  return r.id;
}

/** Campi `undefined` = da togliere. */
export function aggiornaTask(db: Firestore, festaId: string, taskId: string, uid: string, modifiche: Modifiche) {
  const dati = Object.fromEntries(Object.entries(modifiche).map(([k, v]) => [k, v === undefined ? deleteField() : v]));
  return updateDoc(doc(db, "feste", festaId, "tasks", taskId), { ...dati, updatedAt: serverTimestamp(), updatedBy: uid });
}

export function aggiungiCommento(db: Firestore, festaId: string, taskId: string, uid: string, testo: string) {
  return addDoc(collection(db, "feste", festaId, "tasks", taskId, "commenti"), {
    testo,
    autoreUid: uid,
    createdAt: serverTimestamp(),
  });
}

export function modificaCommento(db: Firestore, festaId: string, taskId: string, commentoId: string, testo: string) {
  return updateDoc(doc(db, "feste", festaId, "tasks", taskId, "commenti", commentoId), {
    testo,
    modificatoAt: serverTimestamp(),
  });
}
