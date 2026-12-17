"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Ban, CalendarPlus, ExternalLink, MapPin, NotebookText, Navigation, Pencil, Repeat, Undo2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { BottoneWhatsApp, ConfermaAzione, Etichetta, StatoVuoto } from "@/components/comuni";
import { IconaTipo, linkAppuntamento, useOra } from "@/components/agenda";
import { Avviso, Caricamento } from "@/components/stato";
import {
  fileIcs,
  fineAppuntamento,
  giornoPiu,
  linkMaps,
  messaggioAnnullato,
  messaggioPromemoria,
  nomeFileIcs,
  quandoPerMessaggio,
} from "@/lib/agenda";
import {
  annullaAppuntamento,
  ripetiSettimanaDopo,
  ripristinaAppuntamento,
  useAppuntamento,
  type AppuntamentoConId,
} from "@/lib/data/appuntamenti";
import { useTasks } from "@/lib/data/tasks";
import { useVerbali } from "@/lib/data/verbali";
import { useFesta } from "@/lib/festa-context";
import { formatGiorno } from "@/lib/format";
import { puoGestireAppuntamenti, puoGestireVerbali } from "@/lib/permissions";
import { NOMI_TIPO_APPUNTAMENTO } from "@/lib/schemas";
import { cn } from "@/lib/utils";

export default function AppuntamentoPage() {
  return (
    <Suspense fallback={<Caricamento />}>
      <Dettaglio />
    </Suspense>
  );
}

const messaggioErrore = (e: unknown) =>
  (e as { code?: string })?.code === "permission-denied"
    ? "Non hai più il permesso di modificare l'agenda."
    : "Non sono riuscito a salvare. Controlla la connessione e riprova.";

function Dettaglio() {
  const { appuntamentoId } = useParams<{ appuntamentoId: string }>();
  const { festa, festaId } = useFesta();
  const stato = useAppuntamento(festaId, appuntamentoId);
  const indietro = `/gestione/f/${festa.slug}/agenda`;

  const Indietro = (
    <Link href={indietro} className="inline-flex min-h-12 items-center gap-2 self-start text-colleiano-forest underline-offset-4 hover:underline">
      <ArrowLeft className="size-5" aria-hidden />
      Indietro
    </Link>
  );

  if (stato.stato === "caricamento") return <Caricamento />;
  if (stato.stato === "errore") {
    return (
      <>
        {Indietro}
        <Avviso tipo="errore">Non riesco a caricare l&apos;appuntamento. Controlla la connessione e riprova.</Avviso>
      </>
    );
  }
  if (!stato.dati) {
    return (
      <>
        {Indietro}
        <StatoVuoto titolo="Questo appuntamento non esiste più.">
          <Link href={indietro} className="underline">
            Torna all&apos;agenda
          </Link>
        </StatoVuoto>
      </>
    );
  }
  return (
    <>
      {Indietro}
      <Appuntamento a={stato.dati} />
    </>
  );
}

function Appuntamento({ a }: { a: AppuntamentoConId }) {
  const { festa, festaId, commissioni, membri, io } = useFesta();
  const tasks = useTasks(festaId);
  const verbali = useVerbali(festaId);
  const ora = useOra();
  const router = useRouter();
  const creato = useSearchParams().get("creato") === "1";
  const [errore, setErrore] = useState<string>();
  const [inCorso, setInCorso] = useState(false);
  const base = `/gestione/f/${festa.slug}`;
  const link = linkAppuntamento(festa.slug, a.id);
  const puoGestire = puoGestireAppuntamenti(io, festa);
  const finito = fineAppuntamento(a).getTime() <= ora.getTime();
  // Verbale della riunione: il più recente non eliminato che punta a questo appuntamento (docs/specs/verbali.md §5.1).
  const verbale = verbali.stato === "ok" ? verbali.dati.find((v) => v.appuntamentoId === a.id) : undefined;
  const puoScrivereVerbale =
    verbali.stato === "ok" &&
    !verbale &&
    puoGestireVerbali(io, festa) &&
    ["riunione", "call", "incontro"].includes(a.tipo) &&
    !a.annullato &&
    giornoPiu(a.inizio.toDate()) <= giornoPiu(ora);
  const comm = commissioni.find((c) => c.id === a.commissioneId);
  const task = a.taskId && tasks.stato === "ok" ? tasks.dati.find((t) => t.id === a.taskId) : undefined;
  const partecipanti = a.partecipantiUids.map((uid) => {
    const m = membri.find((x) => x.uid === uid);
    return m?.attivo ? m.nomeVisualizzato : "Ex membro";
  });

  async function esegui(azione: () => Promise<unknown>) {
    setInCorso(true);
    setErrore(undefined);
    try {
      await azione();
    } catch (e) {
      setErrore(messaggioErrore(e));
    } finally {
      setInCorso(false);
    }
  }

  function salvaNelCalendario() {
    const blob = new Blob([fileIcs(a, link, new Date())], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const el = document.createElement("a");
    el.href = url;
    el.download = nomeFileIcs(a.titolo);
    document.body.appendChild(el);
    el.click();
    el.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <>
      {creato && <Avviso tipo="ok">Creato per {formatGiorno(a.inizio)}.</Avviso>}

      <header className="flex flex-col gap-2 rounded-2xl bg-colleiano-forest p-5 text-white shadow-md">
        <span className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-white/85">
          <IconaTipo tipo={a.tipo} />
          {NOMI_TIPO_APPUNTAMENTO[a.tipo]}
          {a.annullato && <span className="rounded-full bg-colleiano-danger px-2.5 py-0.5 text-sm font-semibold normal-case tracking-normal text-white">Annullato</span>}
        </span>
        <p className="font-heading text-2xl leading-tight">{quandoPerMessaggio(a, ora)}</p>
        <h1 className={cn("text-xl font-medium leading-tight text-white", a.annullato && "line-through")}>{a.titolo}</h1>
      </header>

      <Card>
        <CardContent className="flex flex-col gap-4">
          {a.luogo && (
            <Blocco titolo="Dove">
              <p className="flex items-start gap-2">
                <MapPin className="mt-1 size-5 shrink-0" aria-hidden />
                {a.luogo}
              </p>
              <Button asChild variant="outline" size="lg">
                <a href={linkMaps(a.luogo)} target="_blank" rel="noopener noreferrer">
                  <Navigation aria-hidden />
                  Apri in Maps
                </a>
              </Button>
            </Blocco>
          )}
          {a.linkCall && (
            <Blocco titolo="Call">
              <Button asChild variant="outline" size="lg">
                <a href={a.linkCall} target="_blank" rel="noopener noreferrer">
                  <Video aria-hidden />
                  Entra nella call
                </a>
              </Button>
            </Blocco>
          )}
          {comm && (
            <Blocco titolo="Commissione">
              <div>
                <Etichetta colore={comm.colore}>{comm.nome}</Etichetta>
              </div>
            </Blocco>
          )}
          <Blocco titolo="Partecipanti">
            <p>{partecipanti.length ? partecipanti.join(", ") : "Tutto il comitato"}</p>
          </Blocco>
          {a.taskId && (
            <Blocco titolo="Task collegato">
              {task ? (
                <Link href={`${base}/task/${task.id}`} className="inline-flex min-h-12 items-center gap-2 text-colleiano-forest underline underline-offset-4">
                  <ExternalLink className="size-5" aria-hidden />
                  {task.titolo}
                </Link>
              ) : (
                <p className="text-muted-foreground">{tasks.stato === "ok" ? "Il task non c'è più." : "Caricamento..."}</p>
              )}
            </Blocco>
          )}
          {a.note && (
            <Blocco titolo="Note">
              <p className="whitespace-pre-wrap">{a.note}</p>
            </Blocco>
          )}
        </CardContent>
      </Card>

      {errore && <Avviso tipo="errore">{errore}</Avviso>}

      <div className="flex flex-col gap-3">
        {verbale && (
          <Button asChild size="lg">
            <Link href={`${base}/verbali/${verbale.id}`}>
              <NotebookText aria-hidden />
              Apri il verbale
            </Link>
          </Button>
        )}
        {puoScrivereVerbale && (
          <Button asChild size="lg">
            <Link href={`${base}/verbali/nuovo?appuntamento=${a.id}`}>
              <NotebookText aria-hidden />
              Scrivi il verbale
            </Link>
          </Button>
        )}
        {puoGestire && !a.annullato && !finito && (
          <BottoneWhatsApp testo={messaggioPromemoria(a, link, ora)}>Manda promemoria nel gruppo</BottoneWhatsApp>
        )}
        {!a.annullato && (
          <Button variant="outline" size="lg" onClick={salvaNelCalendario}>
            <CalendarPlus aria-hidden />
            Salva nel mio calendario
          </Button>
        )}
        {puoGestire && (
          <>
            <Button asChild variant="outline" size="lg">
              <Link href={`${base}/agenda/${a.id}/modifica`}>
                <Pencil aria-hidden />
                Modifica
              </Link>
            </Button>
            <Button
              variant="outline"
              size="lg"
              disabled={inCorso}
              onClick={() =>
                esegui(async () => {
                  const id = await ripetiSettimanaDopo(festaId, io.uid, a);
                  router.push(`${base}/agenda/${id}?creato=1`);
                })
              }
            >
              <Repeat aria-hidden />
              Ripeti la settimana dopo
            </Button>
            {a.annullato ? (
              <>
                <BottoneWhatsApp testo={messaggioAnnullato(a, ora)}>Avvisa il gruppo che è annullato</BottoneWhatsApp>
                <Button variant="outline" size="lg" disabled={inCorso} onClick={() => esegui(() => ripristinaAppuntamento(festaId, a.id, io.uid))}>
                  <Undo2 aria-hidden />
                  Ripristina
                </Button>
              </>
            ) : (
              <ConfermaAzione
                etichetta="Annulla appuntamento"
                domanda="Vuoi annullare questo appuntamento? Resta in agenda, segnato come annullato."
                conferma="Sì, annulla"
                icona={<Ban aria-hidden />}
                disabled={inCorso}
                onConferma={() => esegui(() => annullaAppuntamento(festaId, a.id, io.uid))}
              />
            )}
          </>
        )}
      </div>
    </>
  );
}

function Blocco({ titolo, children }: { titolo: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg text-muted-foreground">{titolo}</h2>
      {children}
    </section>
  );
}
