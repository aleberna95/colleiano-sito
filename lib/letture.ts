// Letture una tantum di Firestore, con il `db` come argomento (le usa il server MCP; stesse query degli hook di lib/data).
// Niente "use client": girano in Node con l'SDK client collegato come l'utente, quindi valgono le regole.
import { collection, collectionGroup, doc, getDoc, getDocs, query, where, type Firestore, type Query } from "firebase/firestore";
import {
  CONFIG_SITO_VUOTA,
  type AvvisoSito,
  type Appuntamento,
  type Commento,
  type Commissione,
  type EventoProgramma,
  type Festa,
  type MappaConfig,
  type Membro,
  type Movimento,
  type Punto,
  type Rimborso,
  type SitoConfig,
  type Storico,
  type Task,
  type Verbale,
} from "./schemas";

export type ConId<T> = T & { id: string };

async function lista<T>(q: Query): Promise<ConId<T>[]> {
  const s = await getDocs(q);
  return s.docs.map((d) => ({ id: d.id, ...(d.data() as T) }));
}

const millis = (t?: { toMillis(): number }) => t?.toMillis() ?? 0;

/** Le feste che l'utente può aprire: tutte per il superadmin, altrimenti quelle di cui è membro attivo (come feste-context). */
export async function leggiFesteDiUtente(db: Firestore, uid: string, superadmin = false): Promise<ConId<Festa>[]> {
  let feste: ConId<Festa>[];
  if (superadmin) {
    feste = await lista<Festa>(collection(db, "feste"));
  } else {
    const membri = await getDocs(query(collectionGroup(db, "membri"), where("uid", "==", uid)));
    const ids = membri.docs.filter((d) => d.get("attivo") === true).map((d) => d.ref.parent.parent!.id);
    const lette = await Promise.all(ids.map((id) => getDoc(doc(db, "feste", id))));
    feste = lette.filter((f) => f.exists()).map((f) => ({ id: f.id, ...(f.data() as Festa) }));
  }
  return feste.sort((a, b) => millis(b.createdAt) - millis(a.createdAt));
}

export async function leggiFesta(db: Firestore, festaId: string): Promise<ConId<Festa> | null> {
  const s = await getDoc(doc(db, "feste", festaId));
  return s.exists() ? { id: s.id, ...(s.data() as Festa) } : null;
}

/** Tutti i membri, anche disattivati: chi li usa filtra su `attivo`. */
export async function leggiMembri(db: Firestore, festaId: string): Promise<Membro[]> {
  const s = await getDocs(collection(db, "feste", festaId, "membri"));
  return s.docs.map((m) => m.data() as Membro);
}

export async function leggiCommissioni(db: Firestore, festaId: string): Promise<ConId<Commissione>[]> {
  const c = await lista<Commissione>(collection(db, "feste", festaId, "commissioni"));
  return c.sort((a, b) => a.ordine - b.ordine || a.nome.localeCompare(b.nome));
}

/** Task non eliminati (pochi: si filtrano in memoria, SPEC 1.3). */
export const leggiTasks = (db: Firestore, festaId: string) =>
  lista<Task>(query(collection(db, "feste", festaId, "tasks"), where("eliminato", "==", false)));

export async function leggiTask(db: Firestore, festaId: string, taskId: string): Promise<ConId<Task> | null> {
  const s = await getDoc(doc(db, "feste", festaId, "tasks", taskId));
  return s.exists() && (s.data() as Task).eliminato !== true ? { id: s.id, ...(s.data() as Task) } : null;
}

export async function leggiCommenti(db: Firestore, festaId: string, taskId: string): Promise<ConId<Commento>[]> {
  const c = await lista<Commento>(collection(db, "feste", festaId, "tasks", taskId, "commenti"));
  return c.sort((a, b) => millis(a.createdAt) - millis(b.createdAt));
}

/** Dal più recente. */
export async function leggiStoricoTask(db: Firestore, festaId: string, taskId: string): Promise<ConId<Storico>[]> {
  const s = await lista<Storico>(
    query(collection(db, "feste", festaId, "storico"), where("entita", "==", "task"), where("entitaId", "==", taskId)),
  );
  return s.sort((a, b) => millis(b.at) - millis(a.at));
}

/** Spese ed entrate non ritirate (qualche centinaio al massimo, SPEC 1.3). */
export const leggiMovimenti = (db: Firestore, festaId: string) =>
  lista<Movimento>(query(collection(db, "feste", festaId, "movimenti"), where("eliminato", "==", false)));

export const leggiRimborsi = (db: Firestore, festaId: string) => lista<Rimborso>(collection(db, "feste", festaId, "rimborsi"));

/** In ordine di orario. */
export async function leggiProgramma(db: Firestore, festaId: string): Promise<ConId<EventoProgramma>[]> {
  const e = await lista<EventoProgramma>(collection(db, "feste", festaId, "programma"));
  return e.sort((a, b) => millis(a.inizio) - millis(b.inizio) || a.ordine - b.ordine);
}

/** Dal più recente. */
export async function leggiAvvisi(db: Firestore, festaId: string): Promise<ConId<AvvisoSito>[]> {
  const a = await lista<AvvisoSito>(collection(db, "feste", festaId, "avvisi"));
  return a.sort((x, y) => millis(y.createdAt) - millis(x.createdAt));
}

/** I punti della mappa, in ordine alfabetico. */
export async function leggiPunti(db: Firestore, festaId: string): Promise<ConId<Punto>[]> {
  const p = await lista<Punto>(collection(db, "feste", festaId, "mappa", "config", "punti"));
  return p.sort((a, b) => a.nome.localeCompare(b.nome));
}

/** Disegno e Wi-Fi della festa; null se non c'è ancora nulla. */
export async function leggiMappaConfig(db: Firestore, festaId: string): Promise<MappaConfig | null> {
  const s = await getDoc(doc(db, "feste", festaId, "mappa", "config"));
  return s.exists() ? (s.data() as MappaConfig) : null;
}

/** sito/config; se non esiste ancora, i campi vuoti. */
export async function leggiSitoConfig(db: Firestore): Promise<Omit<SitoConfig, "updatedAt" | "updatedBy">> {
  const s = await getDoc(doc(db, "sito", "config"));
  return s.exists() ? (s.data() as SitoConfig) : CONFIG_SITO_VUOTA;
}

/** Tutti gli appuntamenti dell'agenda, in ordine di inizio (pochi: si filtrano in memoria, SPEC 1.3). */
export async function leggiAppuntamenti(db: Firestore, festaId: string): Promise<ConId<Appuntamento>[]> {
  const a = await lista<Appuntamento>(collection(db, "feste", festaId, "appuntamenti"));
  return a.sort((x, y) => millis(x.inizio) - millis(y.inizio) || x.titolo.localeCompare(y.titolo));
}

export async function leggiAppuntamento(db: Firestore, festaId: string, id: string): Promise<ConId<Appuntamento> | null> {
  const s = await getDoc(doc(db, "feste", festaId, "appuntamenti", id));
  return s.exists() ? { id: s.id, ...(s.data() as Appuntamento) } : null;
}

/** Verbali non eliminati, dal più recente (pochi: si filtrano in memoria; `eliminato` si filtra qui, niente indice composto). */
export async function leggiVerbali(db: Firestore, festaId: string): Promise<ConId<Verbale>[]> {
  const v = await lista<Verbale>(collection(db, "feste", festaId, "verbali"));
  return v.filter((x) => !x.eliminato).sort((a, b) => millis(b.giorno) - millis(a.giorno) || a.titolo.localeCompare(b.titolo));
}

/** Un verbale; `null` se non esiste o è eliminato. */
export async function leggiVerbale(db: Firestore, festaId: string, id: string): Promise<ConId<Verbale> | null> {
  const s = await getDoc(doc(db, "feste", festaId, "verbali", id));
  return s.exists() && (s.data() as Verbale).eliminato !== true ? { id: s.id, ...(s.data() as Verbale) } : null;
}

/** Task non eliminati collegati a un verbale. */
export async function leggiTasksDelVerbale(db: Firestore, festaId: string, verbaleId: string): Promise<ConId<Task>[]> {
  const t = await lista<Task>(query(collection(db, "feste", festaId, "tasks"), where("verbaleId", "==", verbaleId)));
  return t.filter((x) => !x.eliminato);
}
