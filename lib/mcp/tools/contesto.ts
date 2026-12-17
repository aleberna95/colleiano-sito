// Aiuti comuni dei tool: festa, persone e commissioni per nome o id, euro, date e link.
// Niente Admin SDK qui: tutto passa dalla sessione dell'utente collegato.
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { FUSO, oggiPerInput } from "@/lib/format";
import { leggiCommissioni, leggiFesta, leggiFesteDiUtente, leggiMembri, type ConId } from "@/lib/letture";
import type { Io } from "@/lib/permissions";
import type { Commissione, Festa, Membro } from "@/lib/schemas";
import { linkPagina, linkWhatsApp } from "@/lib/whatsapp";
import { MCP_BASE_URL_DEFAULT } from "../constants";
import type { Sessione } from "../identita";
import { ToolError } from "./define";

/** Minuscolo, senza accenti né spazi doppi: per confrontare i nomi come li scrive una persona. */
export function normalizza(testo: string): string {
  return testo
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Trova un elemento per id oppure per nome (senza maiuscole/accenti; anche solo il nome di battesimo o un pezzo
 * del nome, se è l'unico a corrispondere). Più candidati → `ToolError` con l'elenco.
 */
export function trovaPerNome<T>(elementi: T[], richiesto: string, id: (x: T) => string, nome: (x: T) => string, cosa: string): T {
  const r = richiesto.trim();
  const perId = elementi.find((x) => id(x) === r);
  if (perId) return perId;
  const n = normalizza(r);
  const esatti = elementi.filter((x) => normalizza(nome(x)) === n);
  if (esatti.length === 1) return esatti[0]!;
  const candidati = esatti.length > 1 ? esatti : elementi.filter((x) => n && (normalizza(nome(x)).split(" ").includes(n) || normalizza(nome(x)).startsWith(n)));
  if (candidati.length === 1) return candidati[0]!;
  if (candidati.length > 1) {
    throw new ToolError(`AMBIGUO: "${r}" corrisponde a più ${cosa}: ${candidati.map((x) => `${nome(x)} (${id(x)})`).join(", ")}. Indica l'id.`);
  }
  const tutti = elementi.map((x) => nome(x)).join(", ") || "nessuno";
  throw new ToolError(`NON_TROVATO: nessun/a ${cosa} "${r}". Disponibili: ${tutti}.`);
}

/** Euro (anche con decimali) → centesimi interi. */
export function euroInCents(euro: number): number {
  const c = Math.round(Number((euro * 100).toPrecision(12)));
  if (!Number.isFinite(c) || c <= 0) throw new ToolError("IMPORTO_NON_VALIDO: l'importo deve essere maggiore di zero.");
  return c;
}

/** Scegli la festa: quella chiesta (slug o id) oppure l'unica non archiviata. */
export function scegliFesta<F extends { id: string; slug: string; nome: string; stato: string }>(feste: F[], richiesta?: string): F {
  if (richiesta?.trim()) {
    const r = richiesta.trim();
    const trovata = feste.find((f) => f.slug === r || f.id === r) ?? feste.find((f) => normalizza(f.nome) === normalizza(r));
    if (!trovata) throw new ToolError(`NON_TROVATO: festa "${r}". Disponibili: ${feste.map((f) => f.slug).join(", ") || "nessuna"}.`);
    return trovata;
  }
  const attive = feste.filter((f) => f.stato !== "archiviata");
  if (attive.length === 1) return attive[0]!;
  if (!feste.length) throw new ToolError("NESSUNA_FESTA: non fai parte di nessuna festa.");
  const elenco = (attive.length ? attive : feste).map((f) => `${f.nome} (${f.slug})`).join(", ");
  throw new ToolError(`FESTA_DA_SCEGLIERE: indica il parametro "festa" (slug). Disponibili: ${elenco}.`);
}

/** Link assoluto a una pagina del gestionale. */
export function linkAssoluto(percorso: string): string {
  const l = linkPagina(percorso);
  return l.startsWith("/") ? `${MCP_BASE_URL_DEFAULT}${l}` : l;
}

export type Whatsapp = { a: string; link: string };

/** Proposta di messaggio WhatsApp: il telefono sta solo dentro il link, mai nel testo della risposta. */
export function proposta(m: Pick<Membro, "nomeVisualizzato" | "telefono">, testo: string): Whatsapp {
  return { a: m.nomeVisualizzato, link: linkWhatsApp(testo, m.telefono) };
}

/** Giorno `YYYY-MM-DD` → mezzogiorno UTC (come `dataDaInput`), con controllo che esista davvero. */
export function giornoValido(giorno: string): Date {
  const d = new Date(`${giorno}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== giorno) throw new ToolError(`DATA_NON_VALIDA: "${giorno}" non esiste. Usa YYYY-MM-DD.`);
  return d;
}

export const oggi = (): string => oggiPerInput();

/** "2027-07-10" da un istante, in ora italiana. */
export const giornoItaliano = (d: Date): string => format(new TZDate(d, FUSO), "yyyy-MM-dd");

export type Contesto = {
  sessione: Sessione;
  festa: ConId<Festa>;
  membri: Membro[];
  commissioni: ConId<Commissione>[];
  io: Io;
  base: string;
  nomeDi: (uid: string | null | undefined) => string;
  nomeCommissione: (id: string) => string;
  persona: (richiesta: string) => Membro;
  commissione: (richiesta: string) => ConId<Commissione>;
};

/** Festa, membri e commissioni di una chiamata, con "io" calcolato dalla sessione. */
export async function risolviFesta(sessione: Sessione, richiesta?: string): Promise<Contesto> {
  const feste = await leggiFesteDiUtente(sessione.db, sessione.uid, sessione.superadmin);
  const scelta = scegliFesta(feste, richiesta);
  const festa = (await leggiFesta(sessione.db, scelta.id)) ?? scelta;
  const [membri, commissioni] = await Promise.all([leggiMembri(sessione.db, festa.id), leggiCommissioni(sessione.db, festa.id)]);
  const attivi = membri.filter((m) => m.attivo);
  const io: Io = { uid: sessione.uid, superadmin: sessione.superadmin, membro: membri.find((m) => m.uid === sessione.uid) };
  const perUid = new Map(membri.map((m) => [m.uid, m]));
  return {
    sessione,
    festa,
    membri,
    commissioni,
    io,
    base: `/gestione/f/${festa.slug}`,
    nomeDi: (uid) => (uid ? (perUid.get(uid)?.nomeVisualizzato ?? "Persona rimossa") : "Nessuno"),
    nomeCommissione: (id) => commissioni.find((c) => c.id === id)?.nome ?? "un'altra commissione",
    persona: (r) => trovaPerNome(attivi, r, (m) => m.uid, (m) => m.nomeVisualizzato, "persona"),
    commissione: (r) => trovaPerNome(commissioni, r, (c) => c.id, (c) => c.nome, "commissione"),
  };
}

export const linkTask = (c: Pick<Contesto, "base">, taskId: string) => linkAssoluto(`${c.base}/task/${taskId}`);
export const linkAppuntamento = (c: Pick<Contesto, "base">, id: string) => linkAssoluto(`${c.base}/agenda/${id}`);
export const linkVerbale = (c: Pick<Contesto, "base">, id: string) => linkAssoluto(`${c.base}/verbali/${id}`);
export const linkSpesa = (c: Pick<Contesto, "base">, movId: string) => linkAssoluto(`${c.base}/spese/${movId}`);

/** Un `ToolError` NON_PERMESSO con il motivo in italiano semplice. */
export const nonPermesso = (motivo: string) => new ToolError(`NON_PERMESSO: ${motivo}`);
