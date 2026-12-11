import { addDays, differenceInCalendarDays, format, startOfDay, startOfWeek } from "date-fns";
import { it } from "date-fns/locale";
import { TZDate } from "@date-fns/tz";
import { FUSO } from "./format";
import type { ConId } from "./letture";
import { STATI_APERTI, type Appuntamento, type TimestampLike, type TipoAppuntamento } from "./schemas";
import type { TaskConId } from "./tasks";
import { testi } from "./whatsapp";

// Agenda interna (docs/specs/calendario-interno.md §4.4): funzioni pure, tutto in ora italiana.

const inItalia = (d: Date | TimestampLike | number) =>
  new TZDate(typeof d === "number" ? d : d instanceof Date ? d.getTime() : d.toDate().getTime(), FUSO);
const giornoDi = (d: Date | TimestampLike | number) => format(inItalia(d), "yyyy-MM-dd");
const maiuscola = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const ORA_IN_MS = 3_600_000;

/** Il giorno di oggi ("AAAA-MM-GG", ora italiana) più `n` giorni. */
export const giornoPiu = (ora: Date, n = 0): string => format(addDays(inItalia(ora), n), "yyyy-MM-dd");

/** "2026-12-11" → mezzogiorno italiano di quel giorno (per formattare senza sorprese col cambio d'ora). */
const dataDiGiorno = (giorno: string) => {
  const [a, m, g] = giorno.split("-").map(Number);
  return new TZDate(a, m - 1, g, 12, FUSO);
};

export type VoceAgenda =
  | {
      tipo: "appuntamento";
      id: string;
      inizio: Date;
      fine?: Date;
      tuttoIlGiorno: boolean;
      titolo: string;
      tipoAppuntamento: TipoAppuntamento;
      luogo?: string;
      commissioneId?: string;
      annullato: boolean;
      mio: boolean;
    }
  | {
      tipo: "scadenza";
      id: string; // taskId
      giorno: Date;
      titolo: string;
      commissioneId: string;
      mio: boolean;
      urgente: boolean;
    };

/** Il giorno ("AAAA-MM-GG", ora italiana) di una voce. */
export const giornoVoce = (v: VoceAgenda): string => giornoDi(v.tipo === "appuntamento" ? v.inizio : v.giorno);

/** Tutto il comitato (nessun partecipante indicato), oppure io tra i partecipanti. */
export const partecipo = (a: Pick<Appuntamento, "partecipantiUids">, uid: string) =>
  a.partecipantiUids.length === 0 || a.partecipantiUids.includes(uid);

/** Unisce appuntamenti e scadenze dei task aperti (STATI_APERTI) in un'unica lista ordinata. */
export function vociAgenda(
  app: ConId<Appuntamento>[],
  tasks: TaskConId[],
  uid: string,
  opz: { scadenze: boolean; annullati: boolean },
): VoceAgenda[] {
  const voci: VoceAgenda[] = app
    .filter((a) => opz.annullati || !a.annullato)
    .map((a) => ({
      tipo: "appuntamento",
      id: a.id,
      inizio: a.inizio.toDate(),
      ...(a.fine && { fine: a.fine.toDate() }),
      tuttoIlGiorno: a.tuttoIlGiorno,
      titolo: a.titolo,
      tipoAppuntamento: a.tipo,
      ...(a.luogo && { luogo: a.luogo }),
      ...(a.commissioneId && { commissioneId: a.commissioneId }),
      annullato: a.annullato,
      mio: partecipo(a, uid),
    }));
  if (opz.scadenze) {
    for (const t of tasks) {
      if (t.eliminato || !t.scadenza || !STATI_APERTI.includes(t.stato)) continue;
      voci.push({
        tipo: "scadenza",
        id: t.id,
        giorno: t.scadenza.toDate(),
        titolo: t.titolo,
        commissioneId: t.commissioneId,
        mio: t.responsabileUid === uid,
        urgente: t.priorita === "urgente",
      });
    }
  }
  // Nel giorno: prima "tutto il giorno", poi gli appuntamenti con orario, in fondo le scadenze (a fine giornata).
  const grado = (v: VoceAgenda) => (v.tipo === "scadenza" ? 2 : v.tuttoIlGiorno ? 0 : 1);
  const istante = (v: VoceAgenda) => (v.tipo === "appuntamento" ? v.inizio.getTime() : 0);
  return voci.sort(
    (a, b) =>
      giornoVoce(a).localeCompare(giornoVoce(b)) ||
      grado(a) - grado(b) ||
      istante(a) - istante(b) ||
      a.titolo.localeCompare(b.titolo),
  );
}

/** "Oggi", "Domani", "Ieri", altrimenti "Ven 18 dic". */
function etichettaGiorno(giorno: string, ora: Date): string {
  const diff = differenceInCalendarDays(dataDiGiorno(giorno), inItalia(ora));
  if (diff === 0) return "Oggi";
  if (diff === 1) return "Domani";
  if (diff === -1) return "Ieri";
  return maiuscola(format(dataDiGiorno(giorno), "EEE d MMM", { locale: it }));
}

/** Raggruppa per giorno di calendario italiano: [{ giorno: "2026-12-11", etichetta: "Domani", voci }] */
export function perGiornoAgenda(voci: VoceAgenda[], ora: Date): { giorno: string; etichetta: string; voci: VoceAgenda[] }[] {
  const gruppi: { giorno: string; etichetta: string; voci: VoceAgenda[] }[] = [];
  for (const v of voci) {
    const giorno = giornoVoce(v);
    const ultimo = gruppi.at(-1);
    if (ultimo?.giorno === giorno) ultimo.voci.push(v);
    else gruppi.push({ giorno, etichetta: etichettaGiorno(giorno, ora), voci: [v] });
  }
  return gruppi;
}

type Quando = Pick<Appuntamento, "tuttoIlGiorno"> & { inizio: TimestampLike | Date; fine?: TimestampLike | Date };

/** Quando finisce: la fine; senza fine un'ora dopo l'inizio; "tutto il giorno" a mezzanotte italiana. */
export function fineAppuntamento(a: Quando): Date {
  if (a.tuttoIlGiorno) return new Date(addDays(startOfDay(inItalia(a.inizio)), 1).getTime());
  if (a.fine) return a.fine instanceof Date ? a.fine : a.fine.toDate();
  const inizio = a.inizio instanceof Date ? a.inizio : a.inizio.toDate();
  return new Date(inizio.getTime() + ORA_IN_MS);
}

/** Il prossimo appuntamento non annullato che non è ancora finito (in corso compreso). */
export function prossimo(app: ConId<Appuntamento>[], ora: Date): ConId<Appuntamento> | undefined {
  // Come nell'elenco: "tutto il giorno" conta dall'inizio del giorno, prima di quelli con orario.
  const partenza = (a: Quando) => (a.tuttoIlGiorno ? startOfDay(inItalia(a.inizio)).getTime() : (a.inizio instanceof Date ? a.inizio : a.inizio.toDate()).getTime());
  return app
    .filter((a) => !a.annullato && fineAppuntamento(a).getTime() > ora.getTime())
    .sort((x, y) => partenza(x) - partenza(y) || x.titolo.localeCompare(y.titolo))[0];
}

const dataLontana = (giorno: string) => maiuscola(format(dataDiGiorno(giorno), "EEE d MMM", { locale: it }));

/** Il giorno in parole: "Oggi", "Domani", "Giovedì" (entro 6 giorni), "Ven 18 dic". */
function giornoInParole(giorno: string, ora: Date): string {
  const diff = differenceInCalendarDays(dataDiGiorno(giorno), inItalia(ora));
  if (diff === 0) return "Oggi";
  if (diff === 1) return "Domani";
  if (diff === -1) return "Ieri";
  if (diff > 1 && diff <= 6) return maiuscola(format(dataDiGiorno(giorno), "EEEE", { locale: it }));
  return dataLontana(giorno);
}

/** "Adesso", "Tra 25 minuti", "Tra 2 ore", "Oggi alle 18:30", "Domani alle 09:00", "Giovedì alle 21:00" (entro 6 giorni), "Ven 18 dic alle 21:00". */
export function quandoInParole(a: Pick<Appuntamento, "inizio" | "fine" | "tuttoIlGiorno">, ora: Date): string {
  const giorno = giornoInParole(giornoDi(a.inizio), ora);
  if (a.tuttoIlGiorno) return giorno;
  const inizio = a.inizio.toDate().getTime();
  const adesso = ora.getTime();
  if (adesso >= inizio && adesso < fineAppuntamento(a).getTime()) return "Adesso";
  const minuti = Math.ceil((inizio - adesso) / 60_000);
  if (minuti > 0 && minuti < 60) return `Tra ${minuti} ${minuti === 1 ? "minuto" : "minuti"}`;
  if (minuti >= 60 && minuti < 180) {
    const ore = Math.round(minuti / 60);
    return `Tra ${ore} ${ore === 1 ? "ora" : "ore"}`;
  }
  return `${giorno} alle ${format(inItalia(a.inizio), "HH:mm")}`;
}

/**
 * Versione completa e assoluta, per i messaggi (si leggono anche dopo):
 * "Domani, giovedì 11 dicembre, alle 09:00", "Venerdì 18 dicembre alle 21:00 (fino alle 22:30)", "Oggi, mercoledì 10 dicembre".
 */
export function quandoPerMessaggio(a: Pick<Appuntamento, "inizio" | "fine" | "tuttoIlGiorno">, ora: Date = new Date()): string {
  const giorno = giornoDi(a.inizio);
  const data = format(dataDiGiorno(giorno), "EEEE d MMMM", { locale: it });
  const diff = differenceInCalendarDays(dataDiGiorno(giorno), inItalia(ora));
  const testoGiorno = diff === 0 ? `Oggi, ${data}` : diff === 1 ? `Domani, ${data}` : maiuscola(data);
  if (a.tuttoIlGiorno) return testoGiorno;
  const separatore = diff === 0 || diff === 1 ? ", alle " : " alle ";
  const fine = a.fine ? ` (fino alle ${format(inItalia(a.fine), "HH:mm")})` : "";
  return `${testoGiorno}${separatore}${format(inItalia(a.inizio), "HH:mm")}${fine}`;
}

const contaPerGiorno = (voci: VoceAgenda[]) => {
  const per = new Map<string, { appuntamenti: number; scadenze: number }>();
  for (const v of voci) {
    const g = giornoVoce(v);
    const c = per.get(g) ?? { appuntamenti: 0, scadenze: 0 };
    if (v.tipo === "appuntamento") c.appuntamenti++;
    else c.scadenze++;
    per.set(g, c);
  }
  return per;
};

/** Giorni da mostrare nella striscia: 14 giorni da lunedì della settimana corrente; con conteggio voci per pallini. */
export function giorniStriscia(
  voci: VoceAgenda[],
  ora: Date,
  settimane = 2,
): { giorno: string; numero: string; nome: string; quante: number; appuntamenti: number; scadenze: number; oggi: boolean }[] {
  const per = contaPerGiorno(voci);
  const lunedi = startOfWeek(inItalia(ora), { weekStartsOn: 1 });
  const oggi = giornoDi(ora);
  return Array.from({ length: settimane * 7 }, (_, i) => {
    const d = addDays(lunedi, i);
    const giorno = format(d, "yyyy-MM-dd");
    const c = per.get(giorno) ?? { appuntamenti: 0, scadenze: 0 };
    return {
      giorno,
      numero: format(d, "d"),
      nome: format(d, "EEE", { locale: it }),
      quante: c.appuntamenti + c.scadenze,
      appuntamenti: c.appuntamenti,
      scadenze: c.scadenze,
      oggi: giorno === oggi,
    };
  });
}

/** Griglia del mese (settimane da lunedì) con conteggio voci per giorno. `mese0`: 0 = gennaio. */
export function grigliaMese(
  voci: VoceAgenda[],
  anno: number,
  mese0: number,
  ora: Date = new Date(),
): { giorno: string; delMese: boolean; quante: number; appuntamenti: number; scadenze: number; oggi: boolean }[][] {
  const per = contaPerGiorno(voci);
  const oggi = giornoDi(ora);
  const primo = new TZDate(anno, mese0, 1, 12, FUSO);
  const ultimo = new TZDate(anno, mese0 + 1, 0, 12, FUSO);
  let giorno = startOfWeek(primo, { weekStartsOn: 1 });
  const settimane: ReturnType<typeof grigliaMese> = [];
  while (giorno <= ultimo) {
    settimane.push(
      Array.from({ length: 7 }, (_, i) => {
        const d = addDays(giorno, i);
        const g = format(d, "yyyy-MM-dd");
        const c = per.get(g) ?? { appuntamenti: 0, scadenze: 0 };
        return {
          giorno: g,
          delMese: d.getMonth() === mese0,
          quante: c.appuntamenti + c.scadenze,
          appuntamenti: c.appuntamenti,
          scadenze: c.scadenze,
          oggi: g === oggi,
        };
      }),
    );
    giorno = addDays(giorno, 7);
  }
  return settimane;
}

// ---- File iCalendar (RFC 5545) di un solo appuntamento ----

const escapeIcs = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
const utcIcs = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const giornoIcs = (giorno: string) => giorno.replace(/-/g, "");

/** Piega la riga a 75 ottetti (UTF-8) senza spezzare un carattere; le continuazioni iniziano con uno spazio. */
function piega(riga: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(riga).length <= 75) return riga;
  const pezzi: string[] = [];
  let corrente = "";
  let ottetti = 0;
  for (const c of riga) {
    const n = encoder.encode(c).length;
    const limite = pezzi.length === 0 ? 75 : 74; // la continuazione perde un ottetto per lo spazio iniziale
    if (ottetti + n > limite) {
      pezzi.push(corrente);
      corrente = "";
      ottetti = 0;
    }
    corrente += c;
    ottetti += n;
  }
  pezzi.push(corrente);
  return pezzi.join("\r\n ");
}

/** File iCalendar di UN appuntamento: lo scarica il telefono e lo apre nel calendario. */
export function fileIcs(a: ConId<Appuntamento>, link: string, adesso: Date): string {
  const righe = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Colleiano Hub//Agenda//IT", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT"];
  righe.push(`UID:${a.id}@colleiano.it`, `DTSTAMP:${utcIcs(adesso)}`);
  if (a.tuttoIlGiorno) {
    const giorno = giornoDi(a.inizio);
    righe.push(`DTSTART;VALUE=DATE:${giornoIcs(giorno)}`, `DTEND;VALUE=DATE:${giornoIcs(format(addDays(dataDiGiorno(giorno), 1), "yyyy-MM-dd"))}`);
  } else {
    righe.push(`DTSTART:${utcIcs(a.inizio.toDate())}`, `DTEND:${utcIcs(fineAppuntamento(a))}`);
  }
  righe.push(`SUMMARY:${escapeIcs(a.titolo)}`);
  if (a.luogo) righe.push(`LOCATION:${escapeIcs(a.luogo)}`);
  const descrizione = [a.note, a.linkCall && `Call: ${a.linkCall}`, `Dettagli: ${link}`].filter(Boolean).join("\n\n");
  righe.push(`DESCRIPTION:${escapeIcs(descrizione)}`, `URL:${link}`);
  if (a.annullato) righe.push("STATUS:CANCELLED");
  righe.push("END:VEVENT", "END:VCALENDAR");
  return righe.map(piega).join("\r\n") + "\r\n";
}

// ---- Messaggi per il gruppo (testi in lib/whatsapp.ts) ----

type PerMessaggio = Pick<Appuntamento, "titolo" | "inizio" | "fine" | "tuttoIlGiorno" | "luogo" | "linkCall" | "note">;

/** "Promemoria: ..." da mandare nel gruppo. */
export const messaggioPromemoria = (a: PerMessaggio, link: string, ora: Date = new Date()) =>
  testi.promemoriaAppuntamento({ titolo: a.titolo, quando: quandoPerMessaggio(a, ora), luogo: a.luogo, linkCall: a.linkCall, note: a.note, link });

/** "Annullato: ..." da mandare nel gruppo. */
export const messaggioAnnullato = (a: PerMessaggio, ora: Date = new Date()) =>
  testi.appuntamentoAnnullato({ titolo: a.titolo, quando: quandoPerMessaggio(a, ora) });

/** "Cambio di programma: ..." da mandare nel gruppo. */
export const messaggioSpostato = (a: PerMessaggio, link: string, ora: Date = new Date()) =>
  testi.appuntamentoSpostato({ titolo: a.titolo, quando: quandoPerMessaggio(a, ora), luogo: a.luogo, link });

/** Il cambio che merita un avviso al gruppo: giorno, ora o luogo. */
export function cambioDaAvvisare(
  prima: Pick<Appuntamento, "inizio" | "fine" | "tuttoIlGiorno" | "luogo">,
  dopo: Pick<Appuntamento, "inizio" | "fine" | "tuttoIlGiorno" | "luogo">,
): boolean {
  return (
    prima.inizio.toMillis() !== dopo.inizio.toMillis() ||
    prima.tuttoIlGiorno !== dopo.tuttoIlGiorno ||
    (prima.luogo ?? "") !== (dopo.luogo ?? "") ||
    (prima.fine?.toMillis() ?? 0) !== (dopo.fine?.toMillis() ?? 0)
  );
}

// ---- Aiuti per le pagine ----

/** Apre il luogo in Google Maps. */
export const linkMaps = (luogo: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(luogo)}`;

/** Nome del file .ics dal titolo: "Riunione di team" → "riunione-di-team.ics". */
export function nomeFileIcs(titolo: string): string {
  const slug = titolo
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return `${slug || "appuntamento"}.ics`;
}

/** Giorno proposto nel form: domani se sono passate le 18:00 (ora italiana), altrimenti oggi. */
export const giornoPredefinito = (ora: Date): string => giornoPiu(ora, inItalia(ora).getHours() >= 18 ? 1 : 0);
