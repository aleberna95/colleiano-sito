import { format } from "date-fns";
import { it } from "date-fns/locale";
import { TZDate } from "@date-fns/tz";
import { FUSO } from "./format";
import type { ConId } from "./letture";
import type { Decisione, TimestampLike, Verbale } from "./schemas";

// Verbali delle riunioni (docs/specs/verbali.md §4): funzioni pure.

type VerbaleConId = ConId<Verbale>;

/** Scarta righe vuote, rifila, rigenera id mancanti. */
export function pulisciRighe(righe: { id?: string; testo: string }[]): Decisione[] {
  const usati = new Set<string>();
  const out: Decisione[] = [];
  for (const r of righe) {
    const testo = r.testo.trim();
    if (!testo) continue;
    let id = r.id && !usati.has(r.id) ? r.id : "";
    while (!id || usati.has(id)) id = nuovoIdRiga();
    usati.add(id);
    out.push({ id, testo });
  }
  return out;
}

/** Id breve per una riga (8 caratteri). */
export const nuovoIdRiga = (): string => crypto.randomUUID().replace(/-/g, "").slice(0, 8);

const millis = (t: TimestampLike) => t.toMillis();
const attivi = (verbali: VerbaleConId[]) => verbali.filter((v) => !v.eliminato);
const piuRecentiPrima = (a: VerbaleConId, b: VerbaleConId) => millis(b.giorno) - millis(a.giorno) || a.titolo.localeCompare(b.titolo);

export type DecisioneRecente = { verbaleId: string; titoloVerbale: string; giorno: Date; decisione: Decisione };

/** Tutte le decisioni dei verbali non eliminati, dal verbale più recente; dentro lo stesso verbale nell'ordine scritto. */
export function decisioniRecenti(verbali: VerbaleConId[], max?: number): DecisioneRecente[] {
  const tutte = attivi(verbali)
    .sort(piuRecentiPrima)
    .flatMap((v) =>
      v.decisioni.map((decisione) => ({ verbaleId: v.id, titoloVerbale: v.titolo, giorno: v.giorno.toDate(), decisione })),
    );
  return max === undefined ? tutte : tutte.slice(0, max);
}

/** Minuscole e senza accenti, per cercare "perche" e trovare "perché". */
export const normalizza = (s: string): string => s.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");

/** Ricerca senza accenti e maiuscole su titolo, testo, decisioni, punti aperti, altriPresenti. Query vuota = tutti (non eliminati). */
export function cercaVerbali(verbali: VerbaleConId[], query: string): VerbaleConId[] {
  const q = normalizza(query.trim());
  const lista = attivi(verbali).sort(piuRecentiPrima);
  if (!q) return lista;
  return lista.filter((v) =>
    normalizza([v.titolo, v.testo, v.altriPresenti ?? "", ...v.decisioni.map((d) => d.testo), ...v.puntiAperti.map((p) => p.testo)].join("\n")).includes(q),
  );
}

/** Le decisioni che contengono la query (per il riquadro Decisioni quando si cerca). */
export function cercaDecisioni(verbali: VerbaleConId[], query: string): DecisioneRecente[] {
  const q = normalizza(query.trim());
  const tutte = decisioniRecenti(verbali);
  return q ? tutte.filter((d) => normalizza(d.decisione.testo).includes(q)) : tutte;
}

/** "17 dicembre 2026" in ora italiana (il giorno del verbale è a mezzogiorno UTC). */
export const giornoVerbaleInParole = (giorno: TimestampLike | Date): string =>
  format(new TZDate(giorno instanceof Date ? giorno : giorno.toDate(), FUSO), "d MMMM yyyy", { locale: it });

/** Dati per il riassunto WhatsApp (il testo sta in lib/whatsapp.ts, qui solo i dati). */
export function datiCondivisione(v: Pick<Verbale, "titolo" | "giorno" | "decisioni" | "puntiAperti">, link: string) {
  return {
    titolo: v.titolo,
    giorno: giornoVerbaleInParole(v.giorno),
    decisioni: v.decisioni.map((d) => d.testo),
    puntiAperti: v.puntiAperti.length,
    link,
  };
}

/** Coerenza (UI e MCP): almeno uno tra minuta, decisioni e punti aperti. */
export const verbaleHaContenuto = (v: { testo: string; decisioni: unknown[]; puntiAperti: unknown[] }) =>
  v.testo.trim().length > 0 || v.decisioni.length > 0 || v.puntiAperti.length > 0;

/** Le righe della minuta: `* ` o `- ` iniziali = elenco puntato, righe vuote = nuovo paragrafo. */
export type BloccoMinuta = { tipo: "paragrafo"; testo: string } | { tipo: "elenco"; voci: string[] };
export function bloccaMinuta(testo: string): BloccoMinuta[] {
  const blocchi: BloccoMinuta[] = [];
  let par: string[] = [];
  const chiudiPar = () => {
    if (par.length) blocchi.push({ tipo: "paragrafo", testo: par.join("\n") });
    par = [];
  };
  for (const riga of testo.replace(/\r\n?/g, "\n").split("\n")) {
    const voce = /^\s*[*-]\s+(.*\S.*)$/.exec(riga);
    if (voce) {
      chiudiPar();
      const ultimo = blocchi[blocchi.length - 1];
      if (ultimo?.tipo === "elenco") ultimo.voci.push(voce[1].trim());
      else blocchi.push({ tipo: "elenco", voci: [voce[1].trim()] });
    } else if (!riga.trim()) {
      chiudiPar();
    } else {
      par.push(riga);
    }
  }
  chiudiPar();
  return blocchi;
}
