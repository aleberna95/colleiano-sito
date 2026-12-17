"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Timestamp } from "firebase/firestore";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Campo } from "@/components/campo";
import { AreaTesto, Selezione } from "@/components/comuni";
import { Avviso } from "@/components/stato";
import { useOra } from "@/components/agenda";
import { giornoPredefinito } from "@/lib/agenda";
import { useAppuntamenti, type AppuntamentoConId } from "@/lib/data/appuntamenti";
import { aggiornaVerbale, creaVerbale, type VerbaleConId } from "@/lib/data/verbali";
import { useFesta } from "@/lib/festa-context";
import { dataDaInput, dataPerInput, formatQuando } from "@/lib/format";
import { MESSAGGIO_VERBALE_VUOTO, verbaleFormSchema, type VerbaleForm } from "@/lib/schemas";
import { nuovoIdRiga, pulisciRighe, verbaleHaContenuto } from "@/lib/verbali";

export type InizialiVerbale = { appuntamentoId?: string };

const GIORNI_APPUNTAMENTI = 60;

const messaggioErrore = (e: unknown) =>
  (e as { code?: string })?.code === "permission-denied"
    ? "Non hai il permesso di scrivere verbali in questa festa."
    : "Non sono riuscito a salvare. Controlla la connessione e riprova.";

/**
 * Nuovo verbale o modifica (docs/specs/verbali.md §5.4). `esistente` = modifica.
 * Il controllo "solo admin" lo fa la pagina all'apertura; se il ruolo si perde mentre il form è aperto
 * il salvataggio lo rifiutano le regole e qui si mostra un messaggio chiaro.
 */
export function VerbaleFormView({ esistente, iniziali }: { esistente?: VerbaleConId; iniziali?: InizialiVerbale }) {
  const { festa, festaId, commissioni, membri, io } = useFesta();
  const router = useRouter();
  const appuntamenti = useAppuntamenti(festaId);
  const base = `/gestione/f/${festa.slug}`;
  const [errore, setErrore] = useState<string>();

  const attivi = membri.filter((m) => m.attivo).sort((a, b) => a.nomeVisualizzato.localeCompare(b.nomeVisualizzato));
  const daAppuntamento = !esistente && appuntamenti.stato === "ok" ? appuntamenti.dati.find((a) => a.id === iniziali?.appuntamentoId) : undefined;

  if (!esistente && iniziali?.appuntamentoId && appuntamenti.stato === "caricamento") return null; // si aspetta l'agenda per precompilare

  return (
    <Form
      // Se arriva l'agenda dopo, il form riparte con i valori giusti.
      key={daAppuntamento?.id ?? "vuoto"}
      esistente={esistente}
      daAppuntamento={daAppuntamento}
      attivi={attivi}
      base={base}
      errore={errore}
      setErrore={setErrore}
      router={router}
      festaId={festaId}
      uid={io.uid}
      commissioni={commissioni}
      appuntamentiLista={appuntamenti.stato === "ok" ? appuntamenti.dati : []}
    />
  );
}

type PropsForm = {
  esistente?: VerbaleConId;
  daAppuntamento?: AppuntamentoConId;
  attivi: { uid: string; nomeVisualizzato: string }[];
  base: string;
  errore?: string;
  setErrore: (e?: string) => void;
  router: ReturnType<typeof useRouter>;
  festaId: string;
  uid: string;
  commissioni: { id: string; nome: string }[];
  appuntamentiLista: AppuntamentoConId[];
};

function Form({ esistente, daAppuntamento, attivi, base, errore, setErrore, router, festaId, uid, commissioni, appuntamentiLista }: PropsForm) {
  const ora = useOra();
  const form = useForm<VerbaleForm>({
    resolver: zodResolver(verbaleFormSchema),
    defaultValues: {
      titolo: esistente?.titolo ?? daAppuntamento?.titolo ?? "",
      giorno: esistente ? dataPerInput(esistente.giorno) : daAppuntamento ? dataPerInput(daAppuntamento.inizio) : giornoPredefinito(new Date()),
      commissioneId: esistente?.commissioneId ?? (commissioni.some((c) => c.id === daAppuntamento?.commissioneId) ? daAppuntamento!.commissioneId! : ""),
      presentiUids: esistente?.presentiUids ?? daAppuntamento?.partecipantiUids ?? [],
      altriPresenti: esistente?.altriPresenti ?? "",
      testo: esistente?.testo ?? "",
      decisioni: esistente?.decisioni.length ? esistente.decisioni : [{ id: nuovoIdRiga(), testo: "" }],
      puntiAperti: esistente?.puntiAperti.length ? esistente.puntiAperti : [{ id: nuovoIdRiga(), testo: "" }],
      appuntamentoId: esistente?.appuntamentoId ?? daAppuntamento?.id ?? "",
    },
  });
  const { errors, isSubmitting } = form.formState;
  const decisioni = useFieldArray({ control: form.control, name: "decisioni" });
  const punti = useFieldArray({ control: form.control, name: "puntiAperti" });
  const [presenti, testo, appuntamentoId] = useWatch({ control: form.control, name: ["presentiUids", "testo", "appuntamentoId"] });

  // Appuntamenti degli ultimi 60 giorni (e quelli futuri); quello già scelto resta sempre scegliibile.
  const limite = ora.getTime() - GIORNI_APPUNTAMENTI * 86_400_000;
  const scegliibili = appuntamentiLista
    .filter((a) => a.id === appuntamentoId || a.id === esistente?.appuntamentoId || a.inizio.toMillis() >= limite)
    .sort((a, b) => b.inizio.toMillis() - a.inizio.toMillis());

  const onSubmit = form.handleSubmit(async (v) => {
    setErrore(undefined);
    const dati = {
      titolo: v.titolo,
      giorno: dataDaInput(v.giorno),
      commissioneId: v.commissioneId || undefined,
      presentiUids: v.presentiUids,
      altriPresenti: v.altriPresenti || undefined,
      testo: v.testo,
      decisioni: pulisciRighe(v.decisioni),
      puntiAperti: pulisciRighe(v.puntiAperti),
      appuntamentoId: v.appuntamentoId || undefined,
    };
    if (!verbaleHaContenuto(dati)) {
      setErrore(MESSAGGIO_VERBALE_VUOTO);
      return;
    }
    try {
      if (!esistente) {
        const id = await creaVerbale(festaId, uid, dati);
        router.push(`${base}/verbali/${id}`);
        return;
      }
      // Campi vuoti = tolti dal documento (undefined → deleteField), mai stringhe vuote.
      await aggiornaVerbale(festaId, esistente.id, uid, { ...dati, giorno: Timestamp.fromDate(dati.giorno) });
      router.push(`${base}/verbali/${esistente.id}`);
    } catch (e) {
      setErrore(messaggioErrore(e));
    }
  });

  const scegli = (u: string, su: boolean) =>
    form.setValue("presentiUids", su ? [...presenti, u] : presenti.filter((x) => x !== u), { shouldDirty: true });

  return (
    <Card>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
          <Campo id="titolo" label="Titolo" autoFocus autoComplete="off" placeholder="Es. Riunione commissione intrattenimento" errore={errors.titolo?.message} {...form.register("titolo")} />
          <Campo id="giorno" label="Giorno" type="date" errore={errors.giorno?.message} {...form.register("giorno")} />

          <Selezione id="commissione" label="Commissione" errore={errors.commissioneId?.message} {...form.register("commissioneId")}>
            <option value="">Tutto il comitato</option>
            {commissioni.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </Selezione>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-base font-medium">Presenti</legend>
            <ul className="flex flex-col">
              {attivi.map((m) => (
                <li key={m.uid}>
                  <label className="flex min-h-12 items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-6 accent-colleiano-forest"
                      checked={presenti.includes(m.uid)}
                      onChange={(e) => scegli(m.uid, e.target.checked)}
                    />
                    <span>{m.nomeVisualizzato}</span>
                  </label>
                </li>
              ))}
            </ul>
            <Campo id="altriPresenti" label="Altri presenti (chi non è nel gestionale)" autoComplete="off" placeholder="Es. Simone, Stefano" errore={errors.altriPresenti?.message} {...form.register("altriPresenti")} />
          </fieldset>

          <ElencoRighe titolo="Decisioni" aggiungi="Aggiungi una decisione" nome="decisioni" campi={decisioni} form={form} />
          <ElencoRighe titolo="Punti aperti" aggiungi="Aggiungi un punto aperto" nome="puntiAperti" campi={punti} form={form} />

          <div className="flex flex-col gap-2">
            <AreaTesto id="testo" label="Minuta" rows={10} placeholder="Incolla qui il resoconto della riunione" errore={errors.testo?.message} {...form.register("testo")} />
            {testo.length > 18000 && (
              <p className={testo.length > 20000 ? "text-colleiano-danger" : "text-muted-foreground"}>
                {testo.length} caratteri su 20000
              </p>
            )}
          </div>

          <Selezione id="appuntamento" label="Riunione in agenda" errore={errors.appuntamentoId?.message} {...form.register("appuntamentoId")}>
            <option value="">Nessuna</option>
            {scegliibili.map((a) => (
              <option key={a.id} value={a.id}>
                {a.titolo} · {formatQuando(a.inizio)}
              </option>
            ))}
          </Selezione>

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

function ElencoRighe({
  titolo,
  aggiungi,
  nome,
  campi,
  form,
}: {
  titolo: string;
  aggiungi: string;
  nome: "decisioni" | "puntiAperti";
  campi: ReturnType<typeof useFieldArray<VerbaleForm, "decisioni" | "puntiAperti">>;
  form: ReturnType<typeof useForm<VerbaleForm>>;
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-base font-medium">{titolo}</legend>
      {campi.fields.map((campo, i) => (
        <div key={campo.id} className="flex items-start gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Label htmlFor={`${nome}-${i}`} className="sr-only">
              {titolo} {i + 1}
            </Label>
            <Input id={`${nome}-${i}`} autoComplete="off" maxLength={500} {...form.register(`${nome}.${i}.testo`)} />
          </div>
          <Button type="button" variant="outline" size="icon" aria-label={`Togli ${titolo.toLowerCase()} ${i + 1}`} onClick={() => campi.remove(i)}>
            <Trash2 aria-hidden />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="lg" onClick={() => campi.append({ id: nuovoIdRiga(), testo: "" })}>
        <Plus aria-hidden />
        {aggiungi}
      </Button>
    </fieldset>
  );
}
