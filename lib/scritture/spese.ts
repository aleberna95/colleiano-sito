// Scritture sulle spese, riusabili dal browser e dal server MCP (vedi lib/scritture/tasks.ts).
import { collection, doc, serverTimestamp, setDoc, updateDoc, type Firestore } from "firebase/firestore";
import type { Movimento, PagatoDa } from "@/lib/schemas";

export type DatiSpesa = Pick<Movimento, "commissioneId" | "descrizione" | "importoCents" | "categoria"> & {
  dataSpesa: Date;
  pagatoDa: PagatoDa;
};

export type ScontrinoSpesa = { path: string; nome: string; mime: string };

/**
 * Nuova spesa "in attesa" (SPEC 6.4). Lo scontrino non si carica qui: chi lo ha già in Storage passa `id` e `scontrini`
 * (lo fa il wrapper del browser in lib/data/spese.ts). Senza, la spesa nasce senza scontrino.
 */
export async function inviaSpesa(
  db: Firestore,
  festaId: string,
  uid: string,
  dati: DatiSpesa,
  opzioni: { id?: string; scontrini?: ScontrinoSpesa[] } = {},
): Promise<string> {
  const d = opzioni.id ? doc(db, "feste", festaId, "movimenti", opzioni.id) : doc(collection(db, "feste", festaId, "movimenti"));
  const ora = serverTimestamp();
  await setDoc(d, {
    tipo: "spesa",
    ...dati,
    stato: "in_attesa",
    scontrini: opzioni.scontrini ?? [],
    eliminato: false,
    createdAt: ora,
    createdBy: uid,
    updatedAt: ora,
    updatedBy: uid,
  });
  return d.id;
}

/** Modifica o ritiro (eliminato) prima dell'approvazione. Lo stato lo cambiano solo le Functions. */
export function aggiornaSpesa(db: Firestore, festaId: string, id: string, uid: string, modifiche: Partial<DatiSpesa & { eliminato: boolean }>) {
  return updateDoc(doc(db, "feste", festaId, "movimenti", id), { ...modifiche, updatedAt: serverTimestamp(), updatedBy: uid });
}
