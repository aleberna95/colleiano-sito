// Scritture sulle commissioni, riusabili dal browser e dal server MCP.
import { addDoc, collection, deleteField, doc, serverTimestamp, updateDoc, type Firestore } from "firebase/firestore";
import type { ColoreCommissione } from "@/lib/schemas";

export type DatiCommissione = { nome: string; descrizione?: string; colore: ColoreCommissione; budgetCents?: number };

/** Nuova commissione in fondo all'elenco; restituisce l'id. */
export async function creaCommissione(db: Firestore, festaId: string, uid: string, d: DatiCommissione, ordine: number): Promise<string> {
  const ora = serverTimestamp();
  const r = await addDoc(collection(db, "feste", festaId, "commissioni"), {
    nome: d.nome,
    ...(d.descrizione ? { descrizione: d.descrizione } : {}),
    ...(d.budgetCents !== undefined ? { budgetCents: d.budgetCents } : {}),
    colore: d.colore,
    icona: "users",
    ordine,
    generale: false,
    referentiUids: [],
    componentiUids: [],
    createdAt: ora,
    createdBy: uid,
    updatedAt: ora,
    updatedBy: uid,
  });
  return r.id;
}

/** `soloDescrizione`: il referente cambia solo la descrizione; l'admin tutto. */
export function aggiornaCommissione(db: Firestore, festaId: string, commId: string, uid: string, d: DatiCommissione, soloDescrizione: boolean) {
  const audit = { updatedAt: serverTimestamp(), updatedBy: uid };
  const descrizione = d.descrizione ?? deleteField();
  return updateDoc(
    doc(db, "feste", festaId, "commissioni", commId),
    soloDescrizione
      ? { descrizione, ...audit }
      : { nome: d.nome, descrizione, colore: d.colore, budgetCents: d.budgetCents ?? deleteField(), ...audit },
  );
}
