"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatoVuoto } from "@/components/comuni";
import { Avviso, Caricamento } from "@/components/stato";
import { BottoneMese, CardProssimo, ChipFiltro, RigaAppuntamento, RigaScadenza, Striscia, useOra, VistaMese } from "@/components/agenda";
import { giornoPiu, giornoVoce, perGiornoAgenda, prossimo, vociAgenda } from "@/lib/agenda";
import { useAppuntamenti } from "@/lib/data/appuntamenti";
import { useTasks } from "@/lib/data/tasks";
import { useFesta } from "@/lib/festa-context";
import { puoGestireAppuntamenti } from "@/lib/permissions";
import type { Caricato } from "@/lib/data/tasks";

// Agenda interna (docs/specs/calendario-interno.md §6.2).
export default function AgendaPage() {
  return (
    <Suspense fallback={<Caricamento />}>
      <Agenda />
    </Suspense>
  );
}

const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function Agenda() {
  const { festa, festaId, commissioni, io } = useFesta();
  const app = useAppuntamenti(festaId);
  const tasks = useTasks(festaId);
  const ora = useOra();
  const base = `/gestione/f/${festa.slug}`;
  const puoGestire = puoGestireAppuntamenti(io, festa);

  const [soloMiei, setSoloMiei] = useState(false);
  const [scadenze, setScadenze] = useState(true);
  const [annullati, setAnnullati] = useState(false);
  const [passati, setPassati] = useState(false);
  const [mese, setMese] = useState(false);
  const [selezionato, setSelezionato] = useState(() => giornoPiu(new Date()));

  const appuntamenti = useMemo(() => (app.stato === "ok" ? app.dati : []), [app]);
  const listaTask = useMemo(() => (tasks.stato === "ok" ? tasks.dati : []), [tasks]);
  const prossimoApp = prossimo(appuntamenti, ora);

  // La striscia e il mese mostrano tutto; l'elenco applica i filtri.
  const tutte = useMemo(() => vociAgenda(appuntamenti, listaTask, io.uid, { scadenze, annullati }), [appuntamenti, listaTask, io.uid, scadenze, annullati]);
  const dalGiorno = giornoPiu(ora, passati ? -30 : 0);
  const gruppi = perGiornoAgenda(tutte.filter((v) => !soloMiei || v.mio), ora).filter((g) => g.giorno >= dalGiorno);
  const ciSonoPassati = tutte.some((v) => giornoVoce(v) < giornoPiu(ora));

  function vaiA(giorno: string) {
    setSelezionato(giorno);
    setMese(false);
    const gruppo = gruppi.find((g) => g.giorno >= giorno) ?? gruppi.at(-1);
    // Dopo la chiusura del pannello del mese la pagina si ridisegna: lo scorrimento aspetta il disegno.
    setTimeout(() => {
      document.getElementById(`giorno-${gruppo?.giorno}`)?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    }, 0);
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl">Agenda</h1>
        {puoGestire && (
          <Button asChild size="lg">
            <Link href={`${base}/agenda/nuovo`}>
              <Plus aria-hidden />
              Nuovo
            </Link>
          </Button>
        )}
      </div>

      <Stato stato={app} />
      {app.stato === "ok" && (
        <>
          {prossimoApp ? (
            <section aria-label="Prossimo appuntamento">
              <CardProssimo a={prossimoApp} ora={ora} slug={festa.slug} commissioni={commissioni} puoAvvisare={puoGestire} />
            </section>
          ) : (
            <StatoVuoto titolo="Nessun appuntamento in arrivo.">
              {puoGestire ? (
                <Button asChild size="lg" variant="outline" className="mt-2">
                  <Link href={`${base}/agenda/nuovo`}>
                    <Plus aria-hidden />
                    Aggiungi il primo
                  </Link>
                </Button>
              ) : (
                "Quando un admin fissa una riunione la trovi qui."
              )}
            </StatoVuoto>
          )}

          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <Striscia voci={tutte} ora={ora} selezionato={selezionato} onScegli={vaiA} />
            </div>
            <BottoneMese aperto={mese} onClick={() => setMese((m) => !m)} />
          </div>
          {mese && <VistaMese voci={tutte} ora={ora} onScegli={vaiA} />}

          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtri">
            <ChipFiltro attivo={soloMiei} onClick={() => setSoloMiei((v) => !v)}>Solo i miei</ChipFiltro>
            <ChipFiltro attivo={scadenze} onClick={() => setScadenze((v) => !v)}>Scadenze dei task</ChipFiltro>
            <ChipFiltro attivo={annullati} onClick={() => setAnnullati((v) => !v)}>Annullati</ChipFiltro>
          </div>

          {ciSonoPassati && !passati && (
            <Button variant="ghost" size="lg" onClick={() => setPassati(true)}>
              Mostra quelli passati
            </Button>
          )}

          <div className="flex flex-col gap-5">
            {gruppi.map((g) => (
              <section key={g.giorno} id={`giorno-${g.giorno}`} className="flex scroll-mt-2 flex-col gap-2" aria-label={g.etichetta}>
                <h2 className="sticky top-0 z-[5] -mx-1 bg-colleiano-surface/95 px-1 py-2 text-xl backdrop-blur">{g.etichetta}</h2>
                {g.voci.map((v) =>
                  v.tipo === "appuntamento" ? (
                    <RigaAppuntamento key={`a-${v.id}`} v={v} slug={festa.slug} commissioni={commissioni} />
                  ) : (
                    <RigaScadenza key={`s-${v.id}`} v={v} slug={festa.slug} commissioni={commissioni} />
                  ),
                )}
              </section>
            ))}
            {gruppi.length === 0 && prossimoApp && <p className="text-muted-foreground">Con questi filtri non c&apos;è niente da mostrare.</p>}
          </div>
        </>
      )}
    </>
  );
}

function Stato({ stato }: { stato: Caricato<unknown> }) {
  if (stato.stato === "caricamento") return <Caricamento />;
  if (stato.stato === "errore") {
    return (
      <div className="flex flex-col gap-3">
        <Avviso tipo="errore">Non riesco a caricare l&apos;agenda. Controlla la connessione e riprova.</Avviso>
        <Button variant="outline" size="lg" onClick={() => window.location.reload()}>
          Riprova
        </Button>
      </div>
    );
  }
  return null;
}
