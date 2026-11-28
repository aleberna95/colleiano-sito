// Scritture sul sito pubblico (testi, pagina della festa, programma, avvisi), riusabili dal browser e dal server MCP.
import { addDoc, collection, deleteField, doc, serverTimestamp, setDoc, Timestamp, updateDoc, type Firestore } from "firebase/firestore";
import { orariDaInput } from "@/lib/programma";
import type { AvvisoForm, EventoForm, PaginaPubblica, SitoConfig } from "@/lib/schemas";

export type DatiSitoConfig = Omit<SitoConfig, "updatedAt" | "updatedBy">;

/** Riscrive tutto sito/config (solo superadmin). I campi facoltativi vuoti non si mandano. */
export function salvaSitoConfig(db: Firestore, uid: string, dati: DatiSitoConfig) {
  const { festaInEvidenzaId, immagineCopertina, ...resto } = dati;
  return setDoc(doc(db, "sito", "config"), {
    ...resto,
    ...(festaInEvidenzaId ? { festaInEvidenzaId } : {}),
    ...(immagineCopertina ? { immagineCopertina } : {}),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

/** Campi del sito sul documento della festa; la Function li copia in sitoFeste. */
export function aggiornaFestaSito(
  db: Firestore,
  festaId: string,
  uid: string,
  modifiche: { paginaPubblica?: PaginaPubblica; modalitaFesta?: boolean; inArchivioPubblico?: boolean },
) {
  const pagina = modifiche.paginaPubblica;
  return updateDoc(doc(db, "feste", festaId), {
    ...modifiche,
    ...(pagina && {
      paginaPubblica: {
        ...(pagina.testo ? { testo: pagina.testo } : {}),
        ...(pagina.copertina ? { copertina: pagina.copertina } : {}),
        galleria: pagina.galleria,
      },
    }),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

function datiEvento(v: EventoForm) {
  const { inizio, fine } = orariDaInput(v.giorno, v.inizio, v.fine);
  return {
    titolo: v.titolo.trim(),
    inizio: Timestamp.fromDate(inizio),
    fine: fine ? Timestamp.fromDate(fine) : undefined,
    puntoId: v.puntoId || undefined,
    descrizione: v.descrizione.trim() || undefined,
  };
}

/** Crea un evento e ne restituisce l'id. */
export async function creaEvento(db: Firestore, festaId: string, uid: string, v: EventoForm, ordine: number): Promise<string> {
  const ora = serverTimestamp();
  const dati = Object.fromEntries(Object.entries(datiEvento(v)).filter(([, x]) => x !== undefined));
  const r = await addDoc(collection(db, "feste", festaId, "programma"), { ...dati, ordine, createdAt: ora, createdBy: uid, updatedAt: ora, updatedBy: uid });
  return r.id;
}

export function aggiornaEvento(db: Firestore, festaId: string, id: string, uid: string, v: EventoForm) {
  const dati = Object.fromEntries(Object.entries(datiEvento(v)).map(([k, x]) => [k, x ?? deleteField()]));
  return updateDoc(doc(db, "feste", festaId, "programma", id), { ...dati, updatedAt: serverTimestamp(), updatedBy: uid });
}

/** Crea un avviso (acceso) e ne restituisce l'id. */
export async function creaAvviso(db: Firestore, festaId: string, uid: string, { testo, tipo }: AvvisoForm): Promise<string> {
  const ora = serverTimestamp();
  const r = await addDoc(collection(db, "feste", festaId, "avvisi"), {
    testo: testo.trim(), tipo, attivo: true, createdAt: ora, createdBy: uid, updatedAt: ora, updatedBy: uid,
  });
  return r.id;
}

export const mostraAvviso = (db: Firestore, festaId: string, id: string, uid: string, attivo: boolean) =>
  updateDoc(doc(db, "feste", festaId, "avvisi", id), { attivo, updatedAt: serverTimestamp(), updatedBy: uid });
