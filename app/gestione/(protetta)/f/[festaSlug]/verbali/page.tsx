"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ChipFiltro } from "@/components/agenda";
import { Etichetta, StatoVuoto } from "@/components/comuni";
import { Avviso, Caricamento } from "@/components/stato";
import { useVerbali } from "@/lib/data/verbali";
import { useFesta } from "@/lib/festa-context";
import { FUSO } from "@/lib/format";
import { puoGestireVerbali } from "@/lib/permissions";
import { cercaDecisioni, cercaVerbali, decisioniRecenti } from "@/lib/verbali";
import { format } from "date-fns";
import { it } from "date-fns/locale";
import { TZDate } from "@date-fns/tz";

// Elenco dei verbali (docs/specs/verbali.md §5.2).
export default function VerbaliPage() {
  const { festa, festaId, commissioni, io } = useFesta();
  const verbali = useVerbali(festaId);
  const base = `/gestione/f/${festa.slug}`;
  const puoGestire = puoGestireVerbali(io, festa);
  const [query, setQuery] = useState("");
  const [filtro, setFiltro] = useState<string>("tutte"); // "tutte" | "comitato" | id commissione
  const [tutte, setTutte] = useState(false);

  const lista = useMemo(() => (verbali.stato === "ok" ? verbali.dati : []), [verbali]);
  const cercati = useMemo(() => cercaVerbali(lista, query), [lista, query]);
  const mostrati = cercati.filter((v) => filtro === "tutte" || (filtro === "comitato" ? !v.commissioneId : v.commissioneId === filtro));
  const cerca = query.trim().length > 0;
  const decisioni = useMemo(() => {
    const ids = new Set(mostrati.map((v) => v.id));
    const d = cerca ? cercaDecisioni(lista, query) : decisioniRecenti(lista);
    return d.filter((x) => ids.has(x.verbaleId) || filtro === "tutte");
  }, [lista, query, cerca, mostrati, filtro]);
  const decisioniVisibili = tutte ? decisioni : decisioni.slice(0, 5);

  const commissioniConVerbale = commissioni.filter((c) => lista.some((v) => v.commissioneId === c.id));
  const haComitato = lista.some((v) => !v.commissioneId);
  const nomeComm = (id?: string) => (id ? commissioni.find((c) => c.id === id)?.nome ?? "Commissione" : "Tutto il comitato");
  const giornoBreve = (g: { toDate(): Date }) => format(new TZDate(g.toDate(), FUSO), "d/M", { locale: it });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl">Verbali</h1>
        {puoGestire && (
          <Button asChild size="lg">
            <Link href={`${base}/verbali/nuovo`}>
              <Plus aria-hidden />
              Nuovo verbale
            </Link>
          </Button>
        )}
      </div>

      {verbali.stato === "caricamento" && <Caricamento />}
      {verbali.stato === "errore" && (
        <div className="flex flex-col gap-3">
          <Avviso tipo="errore">Non riesco a caricare i verbali. Controlla la connessione e riprova.</Avviso>
          <Button variant="outline" size="lg" onClick={() => window.location.reload()}>
            Riprova
          </Button>
        </div>
      )}

      {verbali.stato === "ok" && lista.length === 0 && (
        <StatoVuoto titolo="Ancora nessun verbale. Dopo una riunione scrivi qui cosa avete deciso.">
          {puoGestire && (
            <Button asChild size="lg" variant="outline" className="mt-2">
              <Link href={`${base}/verbali/nuovo`}>
                <Plus aria-hidden />
                Nuovo verbale
              </Link>
            </Button>
          )}
        </StatoVuoto>
      )}

      {verbali.stato === "ok" && lista.length > 0 && (
        <>
          <div className="flex flex-col gap-2">
            <Label htmlFor="cerca" className="sr-only">
              Cerca
            </Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                id="cerca"
                type="search"
                autoComplete="off"
                placeholder="Cerca nei verbali e nelle decisioni"
                className="px-10 [&::-webkit-search-cancel-button]:hidden"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  aria-label="Svuota la ricerca"
                  onClick={() => setQuery("")}
                  className="absolute right-0 top-0 flex size-12 items-center justify-center text-muted-foreground"
                >
                  <X className="size-5" aria-hidden />
                </button>
              )}
            </div>
          </div>

          {(commissioniConVerbale.length > 0 || haComitato) && (
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [&>button]:shrink-0" role="group" aria-label="Commissione">
              <ChipFiltro attivo={filtro === "tutte"} onClick={() => setFiltro("tutte")}>Tutte</ChipFiltro>
              {commissioniConVerbale.map((c) => (
                <ChipFiltro key={c.id} attivo={filtro === c.id} onClick={() => setFiltro(c.id)}>
                  {c.nome}
                </ChipFiltro>
              ))}
              {haComitato && (
                <ChipFiltro attivo={filtro === "comitato"} onClick={() => setFiltro("comitato")}>
                  Tutto il comitato
                </ChipFiltro>
              )}
            </div>
          )}

          {decisioni.length > 0 && (
            <section aria-label="Decisioni" className="flex flex-col gap-3 rounded-lg border-2 border-colleiano-forest bg-white p-4">
              <h2 className="text-xl">{cerca ? "Decisioni trovate" : "Decisioni"}</h2>
              <ul className="flex flex-col gap-3">
                {decisioniVisibili.map((d) => (
                  <li key={`${d.verbaleId}-${d.decisione.id}`} className="flex flex-col gap-0.5">
                    <span>{d.decisione.testo}</span>
                    <Link href={`${base}/verbali/${d.verbaleId}`} className="text-sm text-colleiano-forest underline underline-offset-4">
                      {giornoBreve({ toDate: () => d.giorno })} · {d.titoloVerbale}
                    </Link>
                  </li>
                ))}
              </ul>
              {decisioni.length > 5 && (
                <Button variant="outline" size="lg" onClick={() => setTutte((v) => !v)}>
                  {tutte ? "Mostra meno" : `Vedi tutte le decisioni (${decisioni.length})`}
                </Button>
              )}
            </section>
          )}

          {mostrati.length === 0 ? (
            <p className="text-muted-foreground">
              {cerca ? `Nessun verbale contiene «${query.trim()}»` : "Con questo filtro non c'è nessun verbale."}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {mostrati.map((v) => {
                const d = new TZDate(v.giorno.toDate(), FUSO);
                return (
                  <li key={v.id}>
                    <Link href={`${base}/verbali/${v.id}`} className="flex gap-4 rounded-lg border bg-colleiano-surface p-4 shadow-xs">
                      <span className="flex w-14 shrink-0 flex-col items-center leading-none text-colleiano-forest" aria-hidden>
                        <span className="font-heading text-3xl">{format(d, "d")}</span>
                        <span className="text-base uppercase">{format(d, "MMM", { locale: it })}</span>
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="text-lg font-semibold text-colleiano-forest">{v.titolo}</span>
                        <span>
                          <Etichetta colore={commissioni.find((c) => c.id === v.commissioneId)?.colore}>{nomeComm(v.commissioneId)}</Etichetta>
                        </span>
                        <span className="text-muted-foreground">
                          {v.decisioni.length === 1 ? "1 decisione" : `${v.decisioni.length} decisioni`} ·{" "}
                          {v.puntiAperti.length === 1 ? "1 punto aperto" : `${v.puntiAperti.length} punti aperti`}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </>
  );
}
