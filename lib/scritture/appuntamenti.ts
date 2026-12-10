// Scritture sugli appuntamenti dell'agenda: funzioni pure su Firestore, senza "use client".
// Le usano sia l'app (con il `db` del browser, via lib/data/appuntamenti.ts) sia il server MCP (con il `db` dell'utente collegato).
// I permessi li decidono le regole (lib/permissions.ts serve solo a mostrare i pulsanti giusti).
import { addDoc, collection, deleteField, doc, serverTimestamp, updateDoc, Timestamp, type FieldValue, type Firestore } from "firebase/firestore";
import { TZDate } from "@date-fns/tz";
import { addWeeks } from "date-fns";
import { FUSO } from "@/lib/format";
import type { Appuntamento, TipoAppuntamento } from "@/lib/schemas";

export type NuovoAppuntamento = {
  titolo: string;
  tipo: TipoAppuntamento;
  inizio: Date;
  fine?: Date;
  tuttoIlGiorno: boolean;
  luogo?: string;
  linkCall?: string;
  commissioneId?: string;
  partecipantiUids: string[];
  taskId?: string;
  note?: string;
};

/** I campi facoltativi entrano nel documento solo se valorizzati (le regole rifiutano le stringhe vuote dove servirebbe un valore). */
function campiAppuntamento(a: NuovoAppuntamento) {
  return {
    titolo: a.titolo,
    tipo: a.tipo,
    inizio: Timestamp.fromDate(a.inizio),
    tuttoIlGiorno: a.tuttoIlGiorno,
    partecipantiUids: a.partecipantiUids,
    annullato: false,
    ...(a.fine && { fine: Timestamp.fromDate(a.fine) }),
    ...(a.luogo && { luogo: a.luogo }),
    ...(a.linkCall && { linkCall: a.linkCall }),
    ...(a.commissioneId && { commissioneId: a.commissioneId }),
    ...(a.taskId && { taskId: a.taskId }),
    ...(a.note && { note: a.note }),
  };
}

export async function creaAppuntamento(db: Firestore, festaId: string, uid: string, a: NuovoAppuntamento): Promise<string> {
  const ora = serverTimestamp();
  const r = await addDoc(collection(db, "feste", festaId, "appuntamenti"), {
    ...campiAppuntamento(a),
    createdAt: ora,
    createdBy: uid,
    updatedAt: ora,
    updatedBy: uid,
  });
  return r.id;
}

export type ModificheAppuntamento = { [K in keyof Appuntamento]?: Appuntamento[K] | FieldValue | null };

/** Campi `undefined` = da togliere (deleteField). */
export function aggiornaAppuntamento(db: Firestore, festaId: string, id: string, uid: string, modifiche: ModificheAppuntamento) {
  const dati = Object.fromEntries(Object.entries(modifiche).map(([k, v]) => [k, v === undefined ? deleteField() : v]));
  return updateDoc(doc(db, "feste", festaId, "appuntamenti", id), { ...dati, updatedAt: serverTimestamp(), updatedBy: uid });
}

/** Niente cancellazione: un appuntamento si annulla. */
export const annullaAppuntamento = (db: Firestore, festaId: string, id: string, uid: string) =>
  aggiornaAppuntamento(db, festaId, id, uid, { annullato: true });

export const ripristinaAppuntamento = (db: Firestore, festaId: string, id: string, uid: string) =>
  aggiornaAppuntamento(db, festaId, id, uid, { annullato: false });

/** +7 giorni in ora italiana: alle 21:00 resta alle 21:00 anche se nel mezzo cambia l'ora legale. */
export const settimanaDopo = (d: Date): Date => new Date(addWeeks(new TZDate(d.getTime(), FUSO), 1).getTime());

/** Copia dell'appuntamento una settimana dopo (non annullata). */
export function ripetiSettimanaDopo(db: Firestore, festaId: string, uid: string, a: Appuntamento): Promise<string> {
  return creaAppuntamento(db, festaId, uid, {
    titolo: a.titolo,
    tipo: a.tipo,
    inizio: settimanaDopo(a.inizio.toDate()),
    fine: a.fine ? settimanaDopo(a.fine.toDate()) : undefined,
    tuttoIlGiorno: a.tuttoIlGiorno,
    luogo: a.luogo,
    linkCall: a.linkCall,
    commissioneId: a.commissioneId,
    partecipantiUids: a.partecipantiUids,
    taskId: a.taskId,
    note: a.note,
  });
}
