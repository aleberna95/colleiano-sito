"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  CalendarClock,
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Handshake,
  MapPin,
  MapPinned,
  SquareCheck,
  Users,
  Video,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { BottoneWhatsApp, Etichetta } from "@/components/comuni";
import { giorniStriscia, grigliaMese, messaggioPromemoria, quandoInParole, type VoceAgenda } from "@/lib/agenda";
import type { AppuntamentoConId } from "@/lib/data/appuntamenti";
import { formatOra } from "@/lib/format";
import { NOMI_TIPO_APPUNTAMENTO, type ColoreCommissione, type TipoAppuntamento } from "@/lib/schemas";
import type { CommissioneConId } from "@/lib/festa-context";
import { cn } from "@/lib/utils";
import { linkPagina } from "@/lib/whatsapp";

/** L'ora di adesso, aggiornata ogni 30 secondi (serve a "Tra 25 minuti", "Adesso" e al pallino della barra). */
export function useOra(): Date {
  const [ora, setOra] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setOra(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return ora;
}

export const ICONE_TIPO: Record<TipoAppuntamento, LucideIcon> = {
  riunione: Users,
  call: Video,
  sopralluogo: MapPinned,
  incontro: Handshake,
  scadenza: CalendarClock,
  altro: CalendarDays,
};

export function IconaTipo({ tipo, className }: { tipo: TipoAppuntamento; className?: string }) {
  const Icona = ICONE_TIPO[tipo];
  return <Icona className={cn("size-5", className)} aria-hidden />;
}

/** Barretta verticale col colore della commissione (grigia per tutto il comitato). */
const COLORE_BARRA: Record<ColoreCommissione, string> = {
  giallo: "bg-yellow-500",
  arancio: "bg-orange-500",
  viola: "bg-violet-500",
  verde: "bg-green-600",
  rosso: "bg-red-500",
  blu: "bg-blue-500",
  teal: "bg-teal-600",
  grigio: "bg-stone-400",
};
const classeBarra = (comm?: CommissioneConId) => (comm ? COLORE_BARRA[comm.colore] : "bg-stone-300");

export const linkAppuntamento = (slug: string, id: string) => linkPagina(`/gestione/f/${slug}/agenda/${id}`);

/**
 * La card "Prossimo": la cosa principale dell'agenda. `evidenza` = verde pieno, altrimenti chiara (secondo appuntamento in home).
 * Tutta la card porta al dettaglio; per l'admin sotto c'è il promemoria nel gruppo, a un tocco.
 */
export function CardProssimo({
  a,
  ora,
  slug,
  commissioni,
  puoAvvisare,
  evidenza = true,
  compatta = false,
}: {
  a: AppuntamentoConId;
  ora: Date;
  slug: string;
  commissioni: CommissioneConId[];
  puoAvvisare: boolean;
  evidenza?: boolean;
  compatta?: boolean;
}) {
  const comm = commissioni.find((c) => c.id === a.commissioneId);
  const quando = quandoInParole(a, ora);
  const inCorso = quando === "Adesso";
  const Icona = ICONE_TIPO[a.tipo];

  return (
    <div
      className={cn(
        "flex flex-col gap-4 rounded-2xl shadow-md",
        compatta ? "p-4" : "p-5",
        evidenza ? "bg-colleiano-forest text-white" : "border bg-white text-colleiano-slate shadow-sm",
      )}
    >
      <Link
        href={`/gestione/f/${slug}/agenda/${a.id}`}
        className="flex flex-col gap-2 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
      >
        <span className={cn("flex items-center gap-2 text-sm font-semibold uppercase tracking-wider", evidenza ? "text-white/85" : "text-muted-foreground")}>
          <Icona className="size-5" aria-hidden />
          {NOMI_TIPO_APPUNTAMENTO[a.tipo]}
          {inCorso && (
            <span className="ml-1 rounded-full bg-colleiano-rust px-2.5 py-0.5 text-sm font-semibold normal-case tracking-normal text-white motion-safe:animate-pulse">
              Adesso
            </span>
          )}
        </span>
        <span className={cn("font-heading leading-tight", compatta ? "text-2xl" : "text-3xl", evidenza ? "text-white" : "text-colleiano-forest")}>{quando}</span>
        <span className={cn("font-medium", compatta ? "text-lg" : "text-xl")}>{a.titolo}</span>
        {(a.luogo || comm) && (
          <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {a.luogo && (
              <span className="flex items-center gap-1.5">
                <MapPin className="size-5 shrink-0" aria-hidden />
                {a.luogo}
              </span>
            )}
            {comm && <Etichetta colore={comm.colore}>{comm.nome}</Etichetta>}
          </span>
        )}
      </Link>
      {puoAvvisare && (
        <BottoneWhatsApp
          testo={messaggioPromemoria(a, linkAppuntamento(slug, a.id), ora)}
          className={cn(evidenza && "border-white/40")}
        >
          Manda promemoria nel gruppo
        </BottoneWhatsApp>
      )}
    </div>
  );
}

/** Riga di un appuntamento nell'elenco: ora a sinistra, titolo e dettagli a destra. */
export function RigaAppuntamento({ v, slug, commissioni }: { v: Extract<VoceAgenda, { tipo: "appuntamento" }>; slug: string; commissioni: CommissioneConId[] }) {
  const comm = commissioni.find((c) => c.id === v.commissioneId);
  return (
    <Link
      href={`/gestione/f/${slug}/agenda/${v.id}`}
      className={cn(
        "flex min-h-16 items-stretch gap-3 rounded-lg border bg-white p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/60",
        v.annullato && "opacity-60",
      )}
    >
      <span aria-hidden className={cn("w-1.5 shrink-0 rounded-full", classeBarra(comm))} />
      <span className="flex w-16 shrink-0 flex-col justify-center text-center">
        {v.tuttoIlGiorno ? (
          <span className="text-sm font-semibold leading-tight text-colleiano-forest">Tutto il giorno</span>
        ) : (
          <>
            <span className="text-xl font-semibold tabular-nums text-colleiano-forest">{formatOra(v.inizio)}</span>
            {v.fine && <span className="text-sm tabular-nums text-muted-foreground">{formatOra(v.fine)}</span>}
          </>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-1">
        <span className={cn("font-medium leading-tight", v.annullato && "line-through")}>
          {v.titolo}
          {v.annullato && <span className="ml-2 text-sm font-semibold text-colleiano-danger no-underline">Annullato</span>}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
          <span className="flex items-center gap-1">
            <IconaTipo tipo={v.tipoAppuntamento} className="size-4" />
            {v.luogo ?? NOMI_TIPO_APPUNTAMENTO[v.tipoAppuntamento]}
          </span>
          {comm && <Etichetta colore={comm.colore}>{comm.nome}</Etichetta>}
        </span>
      </span>
    </Link>
  );
}

/** Riga più leggera: la scadenza di un task, in sola lettura. */
export function RigaScadenza({ v, slug, commissioni }: { v: Extract<VoceAgenda, { tipo: "scadenza" }>; slug: string; commissioni: CommissioneConId[] }) {
  const comm = commissioni.find((c) => c.id === v.commissioneId);
  return (
    <Link
      href={`/gestione/f/${slug}/task/${v.id}`}
      className="flex min-h-14 items-center gap-3 rounded-lg border border-dashed bg-white/60 p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
    >
      <span aria-hidden className={cn("w-1.5 self-stretch shrink-0 rounded-full", classeBarra(comm))} />
      <SquareCheck className="size-5 shrink-0 text-colleiano-rust" aria-hidden />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <span>Scadenza: {v.titolo}</span>
        {v.urgente && <span className="font-semibold text-colleiano-danger">Urgente</span>}
        {comm && <Etichetta colore={comm.colore}>{comm.nome}</Etichetta>}
      </span>
    </Link>
  );
}

/** Pallini sotto il giorno: pieno = appuntamento, vuoto = scadenza di un task (al massimo 3). */
function Pallini({ appuntamenti, scadenze, chiaro }: { appuntamenti: number; scadenze: number; chiaro?: boolean }) {
  const pieni = Math.min(appuntamenti, 3);
  const vuoti = Math.min(scadenze, 3 - pieni);
  return (
    <span className="flex h-2 items-center gap-0.5" aria-hidden>
      {Array.from({ length: pieni }, (_, i) => (
        <span key={`p${i}`} className={cn("size-1.5 rounded-full", chiaro ? "bg-white" : "bg-colleiano-rust")} />
      ))}
      {Array.from({ length: vuoti }, (_, i) => (
        <span key={`v${i}`} className={cn("size-1.5 rounded-full border", chiaro ? "border-white" : "border-colleiano-rust")} />
      ))}
    </span>
  );
}

const parole = (n: number) => (n === 0 ? "niente" : n === 1 ? "1 voce" : `${n} voci`);

/** Striscia di 2 settimane, scorre di lato e si apre centrata su oggi. */
export function Striscia({ voci, ora, selezionato, onScegli }: { voci: VoceAgenda[]; ora: Date; selezionato: string; onScegli: (giorno: string) => void }) {
  const giorni = giorniStriscia(voci, ora);
  const contenitore = useRef<HTMLDivElement>(null);
  const oggiRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const c = contenitore.current;
    const o = oggiRef.current;
    if (c && o) c.scrollLeft = o.offsetLeft - (c.clientWidth - o.offsetWidth) / 2;
  }, []);

  return (
    <div ref={contenitore} className="flex snap-x gap-2 overflow-x-auto pb-2" role="group" aria-label="Giorni">
      {giorni.map((g) => {
        const scelto = g.giorno === selezionato;
        return (
          <button
            key={g.giorno}
            ref={g.oggi ? oggiRef : undefined}
            type="button"
            onClick={() => onScegli(g.giorno)}
            aria-pressed={scelto}
            aria-label={`${g.nome} ${g.numero}, ${parole(g.quante)}${g.oggi ? ", oggi" : ""}`}
            className={cn(
              "flex h-[72px] w-14 shrink-0 snap-center flex-col items-center justify-center gap-0.5 rounded-xl border-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/60",
              scelto ? "border-colleiano-forest bg-colleiano-forest text-white" : g.oggi ? "border-colleiano-rust bg-white" : "border-transparent bg-white",
            )}
          >
            <span className={cn("text-sm uppercase", scelto ? "text-white/85" : "text-muted-foreground")}>{g.nome}</span>
            <span className="text-2xl font-semibold leading-none tabular-nums">{g.numero}</span>
            <Pallini appuntamenti={g.appuntamenti} scadenze={g.scadenze} chiaro={scelto} />
          </button>
        );
      })}
    </div>
  );
}

const NOMI_MESE = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const GIORNI_SETTIMANA = ["lun", "mar", "mer", "gio", "ven", "sab", "dom"];

/** Pannello del mese (si apre sotto la striscia): frecce per cambiare mese, tocco su un giorno = vai lì. */
export function VistaMese({ voci, ora, onScegli }: { voci: VoceAgenda[]; ora: Date; onScegli: (giorno: string) => void }) {
  const [vista, setVista] = useState({ anno: ora.getFullYear(), mese0: ora.getMonth() });
  const sposta = (d: number) =>
    setVista(({ anno, mese0 }) => {
      const n = mese0 + d;
      return { anno: anno + Math.floor(n / 12), mese0: ((n % 12) + 12) % 12 };
    });
  const settimane = grigliaMese(voci, vista.anno, vista.mese0, ora);

  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-white p-2">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="icon" onClick={() => sposta(-1)} aria-label="Mese precedente">
          <ChevronLeft aria-hidden />
        </Button>
        <p className="font-heading text-xl capitalize text-colleiano-forest" aria-live="polite">
          {NOMI_MESE[vista.mese0]} {vista.anno}
        </p>
        <Button variant="ghost" size="icon" onClick={() => sposta(1)} aria-label="Mese successivo">
          <ChevronRight aria-hidden />
        </Button>
      </div>
      <div className="grid grid-cols-7 text-center text-sm uppercase text-muted-foreground" aria-hidden>
        {GIORNI_SETTIMANA.map((g) => (
          <span key={g}>{g}</span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {settimane.flat().map((c) => (
          <button
            key={c.giorno}
            type="button"
            onClick={() => onScegli(c.giorno)}
            aria-label={`${Number(c.giorno.slice(8))} ${NOMI_MESE[Number(c.giorno.slice(5, 7)) - 1]}, ${parole(c.quante)}${c.oggi ? ", oggi" : ""}`}
            className={cn(
              "flex h-12 flex-col items-center justify-center gap-0.5 rounded-lg border-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/60",
              c.oggi ? "border-colleiano-rust" : "border-transparent",
              !c.delMese && "bg-muted/60 text-muted-foreground",
            )}
          >
            <span className="tabular-nums leading-none">{Number(c.giorno.slice(8))}</span>
            <Pallini appuntamenti={c.appuntamenti} scadenze={c.scadenze} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Pulsante "Mese" accanto alla striscia. */
export function BottoneMese({ aperto, onClick }: { aperto: boolean; onClick: () => void }) {
  return (
    <Button variant="outline" size="lg" onClick={onClick} aria-expanded={aperto} className="h-[72px] flex-col gap-1 px-3 text-base">
      <CalendarRange aria-hidden />
      Mese
    </Button>
  );
}

/** Chip di filtro a due stati. */
export function ChipFiltro({ attivo, onClick, children }: { attivo: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      aria-pressed={attivo}
      onClick={onClick}
      className={cn(
        "min-h-12 rounded-full border-2 px-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/60",
        attivo ? "border-colleiano-forest bg-colleiano-forest text-white" : "border-colleiano-forest/25 bg-white text-colleiano-forest",
      )}
    >
      {children}
    </button>
  );
}
