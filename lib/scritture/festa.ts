// Scritture sulla festa e sul profilo dell'utente, riusabili dal browser e dal server MCP.
import { deleteField, doc, serverTimestamp, Timestamp, updateDoc, type Firestore } from "firebase/firestore";
import type { StatoFesta } from "@/lib/schemas";

export type ImpostazioniFesta = {
  nome: string;
  dataFesta?: Date;
  luogo?: string;
  budgetTotaleCents?: number;
  categorieSpesa: string[];
  stato: Exclude<StatoFesta, "archiviata">;
};

export function aggiornaImpostazioniFesta(db: Firestore, festaId: string, uid: string, v: ImpostazioniFesta) {
  return updateDoc(doc(db, "feste", festaId), {
    nome: v.nome,
    dataFesta: v.dataFesta ? Timestamp.fromDate(v.dataFesta) : deleteField(),
    luogo: v.luogo || deleteField(),
    budgetTotaleCents: v.budgetTotaleCents ?? deleteField(),
    categorieSpesa: v.categorieSpesa.length ? v.categorieSpesa : ["Altro"],
    stato: v.stato,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

/** Chiude ("conclusa") o archivia la festa. */
export function cambiaStatoFesta(db: Firestore, festaId: string, uid: string, stato: StatoFesta) {
  return updateDoc(doc(db, "feste", festaId), { stato, updatedAt: serverTimestamp(), updatedBy: uid });
}

/** Profilo: l'utente ha scelto la sua password. */
export function segnaPasswordCambiata(db: Firestore, uid: string) {
  return updateDoc(doc(db, "users", uid), { devoCambiarePassword: false, updatedAt: serverTimestamp(), updatedBy: uid });
}

/** Profilo: la festa aperta viene ricordata (SPEC 6.1). */
export function ricordaUltimaFesta(db: Firestore, uid: string, festaId: string) {
  return updateDoc(doc(db, "users", uid), { ultimaFestaId: festaId, updatedAt: serverTimestamp(), updatedBy: uid });
}
