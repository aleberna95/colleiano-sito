"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Timestamp } from "firebase/firestore";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Campo } from "@/components/campo";
import { AreaTesto, BottoneWhatsApp, Selezione } from "@/components/comuni";
import { ICONE_TIPO, linkAppuntamento, useOra } from "@/components/agenda";
import { Avviso } from "@/components/stato";
import { cambioDaAvvisare, fineAppuntamento, giornoPredefinito, messaggioSpostato } from "@/lib/agenda";
import { aggiornaAppuntamento, creaAppuntamento, type AppuntamentoConId } from "@/lib/data/appuntamenti";
import { useTasks } from "@/lib/data/tasks";
import { useFesta } from "@/lib/festa-context";
import { dataDaInput, dataPerInput, formatOra } from "@/lib/format";
import { orariDaInput } from "@/lib/programma";
import { appuntamentoFormSchema, NOMI_TIPO_APPUNTAMENTO, STATI_APERTI, tipoAppuntamentoSchema, type AppuntamentoForm } from "@/lib/schemas";
import { cn } from "@/lib/utils";

const TIPI = tipoAppuntamentoSchema.options;

export type Iniziali = { taskId?: string; commissioneId?: string };

/** Giorno ("AAAA-MM-GG") e ora ("HH:mm") italiani da un Timestamp. */
const oraPerInput = (t?: { toDate(): Date }) => (t ? formatOra(t.toDate()) : "");

const messaggioErrore = (e: unknown) =>
  (e as { code?: string })?.code === "permission-denied"
    ? "Non hai più il permesso di modificare l'agenda."
    : "Non sono riuscito a salvare. Controlla la connessione e riprova.";

/**
 * Nuovo appuntamento o modifica (docs/specs/calendario-interno.md §6.4).
 * `esistente` = modifica. Il controllo "solo admin" lo fa la pagina all'apertura; se il ruolo si perde mentre il form è aperto
 * il salvataggio lo rifiutano le regole e qui si mostra un messaggio chiaro.
 */
export function AppuntamentoFormView({ esistente, iniziali }: { esistente?: AppuntamentoConId; iniziali?: Iniziali }) {
  const { festa, festaId, commissioni, membri, io } = useFesta();
  const router = useRouter();
  const tasks = useTasks(festaId);
  const ora = useOra();
  const base = `/gestione/f/${festa.slug}`;
  const [errore, setErrore] = useState<string>();
  const [salvato, setSalvato] = useState<AppuntamentoConId>();

  const attivi = membri.filter((m) => m.attivo).sort((a, b) => a.nomeVisualizzato.localeCompare(b.nomeVisualizzato));
  const [soloAlcuni, setSoloAlcuni] = useState((esistente?.partecipantiUids.length ?? 0) > 0);

  const form = useForm<AppuntamentoForm>({
    resolver: zodResolver(appuntamentoFormSchema),
    defaultValues: {
      titolo: esistente?.titolo ?? "",
      tipo: esistente?.tipo ?? "riunione",
      giorno: esistente ? dataPerInput(esistente.inizio) : giornoPredefinito(new Date()),
      tuttoIlGiorno: esistente?.tuttoIlGiorno ?? false,
      oraInizio: esistente && !esistente.tuttoIlGiorno ? oraPerInput(esistente.inizio) : "",
      oraFine: esistente?.fine && !esistente.tuttoIlGiorno ? oraPerInput(esistente.fine) : "",
      luogo: esistente?.luogo ?? "",
      linkCall: esistente?.linkCall ?? "",
      commissioneId: esistente?.commissioneId ?? (commissioni.some((c) => c.id === iniziali?.commissioneId) ? iniziali!.commissioneId! : ""),
      partecipantiUids: esistente?.partecipantiUids ?? [],
      taskId: esistente?.taskId ?? iniziali?.taskId ?? "",
      note: esistente?.note ?? "",
    },
  });
  const { errors, isSubmitting } = form.formState;
  const [tipo, tutto, commissioneId, partecipanti, linkCall, taskId] = useWatch({
    control: form.control,
    name: ["tipo", "tuttoIlGiorno", "commissioneId", "partecipantiUids", "linkCall", "taskId"],
  });

  // Task collegabili: quelli aperti (della commissione scelta, se c'è); il task già collegato resta sempre scegliibile.
  const taskScegliibili = (tasks.stato === "ok" ? tasks.dati : []).filter(
    (t) => t.id === taskId || t.id === esistente?.taskId || (!t.eliminato && STATI_APERTI.includes(t.stato) && (!commissioneId || t.commissioneId === commissioneId)),
  );

  // Le opzioni dei task arrivano dopo il primo render: riapplica il valore, altrimenti il select resterebbe su "Nessuno".
  const tasksPronti = tasks.stato === "ok";
  useEffect(() => {
    if (tasksPronti) form.setValue("taskId", form.getValues("taskId"));
  }, [tasksPronti, form]);

  const onSubmit = form.handleSubmit(async (v) => {
    setErrore(undefined);
    if (soloAlcuni && v.partecipantiUids.length === 0) {
      form.setError("partecipantiUids", { message: "Scegli almeno una persona, oppure seleziona «Tutti»" });
      return;
    }
    let inizio: Date;
    let fine: Date | undefined;
    if (v.tuttoIlGiorno) {
      inizio = dataDaInput(v.giorno);
    } else {
      if (v.oraFine && !/^\d{2}:\d{2}$/.test(v.oraFine)) {
        form.setError("oraFine", { message: "Scegli l'ora" });
        return;
      }
      ({ inizio, fine } = orariDaInput(v.giorno, v.oraInizio, v.oraFine));
    }
    const dati = {
      titolo: v.titolo,
      tipo: v.tipo,
      inizio,
      fine,
      tuttoIlGiorno: v.tuttoIlGiorno,
      luogo: v.luogo || undefined,
      linkCall: v.linkCall || undefined,
      commissioneId: v.commissioneId || undefined,
      partecipantiUids: soloAlcuni ? v.partecipantiUids : [],
      taskId: v.taskId || undefined,
      note: v.note || undefined,
    };
    try {
      if (!esistente) {
        const id = await creaAppuntamento(festaId, io.uid, dati);
        router.push(`${base}/agenda/${id}`);
        return;
      }
      // Campi vuoti = tolti dal documento (undefined → deleteField), mai stringhe vuote.
      await aggiornaAppuntamento(festaId, esistente.id, io.uid, {
        ...dati,
        inizio: Timestamp.fromDate(inizio),
        fine: fine ? Timestamp.fromDate(fine) : undefined,
      });
      const nuovo = { ...esistente, ...dati, inizio: Timestamp.fromDate(inizio), fine: fine ? Timestamp.fromDate(fine) : undefined } as AppuntamentoConId;
      if (cambioDaAvvisare(esistente, nuovo) && fineAppuntamento(nuovo).getTime() > ora.getTime() && !esistente.annullato) {
        setSalvato(nuovo);
      } else {
        router.push(`${base}/agenda/${esistente.id}`);
      }
    } catch (e) {
      setErrore(messaggioErrore(e));
    }
  });

  if (salvato) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Salvato</h2>
          </CardTitle>
          <CardDescription>Giorno, ora o luogo sono cambiati: vuoi avvisare il gruppo?</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <BottoneWhatsApp testo={messaggioSpostato(salvato, linkAppuntamento(festa.slug, salvato.id))}>Avvisa il gruppo del cambio</BottoneWhatsApp>
          <Button asChild variant="outline" size="lg">
            <Link href={`${base}/agenda/${salvato.id}`}>
              <ArrowRight aria-hidden />
              Torna all&apos;appuntamento
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const scegli = (uid: string, su: boolean) =>
    form.setValue("partecipantiUids", su ? [...partecipanti, uid] : partecipanti.filter((u) => u !== uid), { shouldDirty: true });

  return (
    <Card>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
          <Campo id="titolo" label="Cosa" autoFocus autoComplete="off" errore={errors.titolo?.message} {...form.register("titolo")} />

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-base font-medium">Tipo</legend>
            <div className="flex flex-wrap gap-2">
              {TIPI.map((t) => {
                const Icona = ICONE_TIPO[t];
                return (
                  <label key={t} className="cursor-pointer">
                    <input type="radio" value={t} className="peer sr-only" {...form.register("tipo")} />
                    <span
                      className={cn(
                        "inline-flex min-h-12 items-center gap-2 rounded-full border-2 px-4",
                        "border-colleiano-forest/25 bg-white text-colleiano-forest",
                        "peer-checked:border-colleiano-forest peer-checked:bg-colleiano-forest peer-checked:text-white",
                        "peer-focus-visible:ring-3 peer-focus-visible:ring-ring/60",
                      )}
                    >
                      <Icona className="size-5" aria-hidden />
                      {NOMI_TIPO_APPUNTAMENTO[t]}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <Campo id="giorno" label="Giorno" type="date" errore={errors.giorno?.message} {...form.register("giorno")} />
          <label className="flex min-h-12 items-center gap-3">
            <input type="checkbox" className="size-6 accent-colleiano-forest" {...form.register("tuttoIlGiorno")} />
            <span>Tutto il giorno</span>
          </label>
          {!tutto && (
            <div className="grid grid-cols-2 gap-3">
              <Campo id="oraInizio" label="Dalle" type="time" step={300} errore={errors.oraInizio?.message} {...form.register("oraInizio")} />
              <Campo id="oraFine" label="Alle (facoltativo)" type="time" step={300} errore={errors.oraFine?.message} {...form.register("oraFine")} />
            </div>
          )}

          <Campo id="luogo" label="Dove" placeholder="Es. Circolo, piazza, a casa di Marco" autoComplete="off" errore={errors.luogo?.message} {...form.register("luogo")} />
          {(tipo === "call" || linkCall) && (
            <Campo
              id="linkCall"
              label="Link della call"
              type="url"
              inputMode="url"
              placeholder="https://meet.google.com/..."
              autoComplete="off"
              errore={errors.linkCall?.message}
              {...form.register("linkCall")}
            />
          )}

          <Selezione
            id="commissione"
            label="Commissione"
            errore={errors.commissioneId?.message}
            {...form.register("commissioneId", {
              onChange: (e) => {
                const t = tasks.stato === "ok" ? tasks.dati.find((x) => x.id === form.getValues("taskId")) : undefined;
                if (t && e.target.value && t.commissioneId !== e.target.value) form.setValue("taskId", "");
              },
            })}
          >
            <option value="">Tutto il comitato</option>
            {commissioni.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </Selezione>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-base font-medium">Chi partecipa</legend>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Chi partecipa">
              {[
                { valore: false, testo: "Tutti" },
                { valore: true, testo: "Solo alcuni" },
              ].map((o) => (
                <button
                  key={o.testo}
                  type="button"
                  role="radio"
                  aria-checked={soloAlcuni === o.valore}
                  onClick={() => {
                    setSoloAlcuni(o.valore);
                    if (!o.valore) form.setValue("partecipantiUids", []);
                  }}
                  className={cn(
                    "min-h-12 rounded-full border-2 px-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/60",
                    soloAlcuni === o.valore ? "border-colleiano-forest bg-colleiano-forest text-white" : "border-colleiano-forest/25 bg-white text-colleiano-forest",
                  )}
                >
                  {o.testo}
                </button>
              ))}
            </div>
            {soloAlcuni && (
              <ul className="flex flex-col">
                {attivi.map((m) => (
                  <li key={m.uid}>
                    <label className="flex min-h-12 items-center gap-3">
                      <input
                        type="checkbox"
                        className="size-6 accent-colleiano-forest"
                        checked={partecipanti.includes(m.uid)}
                        onChange={(e) => scegli(m.uid, e.target.checked)}
                      />
                      <span>{m.nomeVisualizzato}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {errors.partecipantiUids?.message && <p className="text-colleiano-danger">{errors.partecipantiUids.message}</p>}
          </fieldset>

          <Selezione id="task" label="Task collegato (facoltativo)" errore={errors.taskId?.message} {...form.register("taskId")}>
            <option value="">Nessuno</option>
            {taskScegliibili.map((t) => (
              <option key={t.id} value={t.id}>
                {t.titolo}
              </option>
            ))}
          </Selezione>

          <AreaTesto id="note" label="Note (facoltativo)" errore={errors.note?.message} {...form.register("note")} />

          {errore && <Avviso tipo="errore">{errore}</Avviso>}
          <Button type="submit" size="lg" disabled={isSubmitting}>
            <Check aria-hidden />
            {isSubmitting ? "Salvataggio..." : "Salva"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
