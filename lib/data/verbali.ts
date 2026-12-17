"use client";

import { useMemo } from "react";
import { db } from "@/lib/firebase";
import type { Task, Verbale } from "@/lib/schemas";
import * as scr from "@/lib/scritture/verbali";
import type { TaskConId } from "@/lib/tasks";
import { useLista, type Caricato } from "./tasks";

export type VerbaleConId = Verbale & { id: string };
export type { NuovoVerbale, ModificheVerbale } from "@/lib/scritture/verbali";

const perGiornoDesc = (a: VerbaleConId, b: VerbaleConId) => b.giorno.toMillis() - a.giorno.toMillis() || a.titolo.localeCompare(b.titolo);

/**
 * Tutti i verbali della festa, in tempo reale, dal più recente. Ordinati e filtrati (`eliminato`) nel client:
 * niente indice composto (pochi documenti, come per l'agenda). Quelli eliminati non compaiono.
 */
export function useVerbali(festaId: string): Caricato<VerbaleConId[]> {
  const lista = useLista<Verbale>(["feste", festaId, "verbali"], [], perGiornoDesc);
  return useMemo(() => (lista.stato === "ok" ? { stato: "ok", dati: lista.dati.filter((v) => !v.eliminato) } : lista), [lista]);
}

/** Un verbale dalla lista della festa: `null` se non esiste o è eliminato. */
export function useVerbale(festaId: string, id: string): Caricato<VerbaleConId | null> {
  const lista = useVerbali(festaId);
  return useMemo(() => (lista.stato === "ok" ? { stato: "ok", dati: lista.dati.find((v) => v.id === id) ?? null } : lista), [lista, id]);
}

/** Le task collegate a un verbale (query `verbaleId ==`; `eliminato` filtrato nel client). */
export function useTasksDelVerbale(festaId: string, verbaleId: string): Caricato<TaskConId[]> {
  const lista = useLista<Task>(["feste", festaId, "tasks"], [["verbaleId", verbaleId]]);
  return useMemo(() => (lista.stato === "ok" ? { stato: "ok", dati: lista.dati.filter((t) => !t.eliminato) } : lista), [lista]);
}

// ---- Scritture: dirette su Firestore, i permessi li controllano le regole ----
export const creaVerbale = (festaId: string, uid: string, v: scr.NuovoVerbale) => scr.creaVerbale(db, festaId, uid, v);
export const aggiornaVerbale = (festaId: string, id: string, uid: string, m: scr.ModificheVerbale) => scr.aggiornaVerbale(db, festaId, id, uid, m);
export const eliminaVerbale = (festaId: string, id: string, uid: string) => scr.eliminaVerbale(db, festaId, id, uid);
export const collegaTaskAlVerbale = (festaId: string, taskId: string, uid: string, verbaleId: string | null) =>
  scr.collegaTaskAlVerbale(db, festaId, taskId, uid, verbaleId);
