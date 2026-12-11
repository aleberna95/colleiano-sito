"use client";

import { useMemo } from "react";
import { db } from "@/lib/firebase";
import type { Appuntamento } from "@/lib/schemas";
import * as scr from "@/lib/scritture/appuntamenti";
import { useLista, type Caricato } from "./tasks";

export type AppuntamentoConId = Appuntamento & { id: string };
export type { NuovoAppuntamento, ModificheAppuntamento } from "@/lib/scritture/appuntamenti";

const perInizio = (a: AppuntamentoConId, b: AppuntamentoConId) => a.inizio.toMillis() - b.inizio.toMillis() || a.titolo.localeCompare(b.titolo);

/** Tutti gli appuntamenti della festa, in tempo reale e in ordine di inizio (pochi: si filtrano sul telefono, SPEC 1.3). */
export function useAppuntamenti(festaId: string): Caricato<AppuntamentoConId[]> {
  return useLista<Appuntamento>(["feste", festaId, "appuntamenti"], [], perInizio);
}

/** Un appuntamento dalla lista della festa: `null` se non esiste (o è di un'altra festa). */
export function useAppuntamento(festaId: string, id: string): Caricato<AppuntamentoConId | null> {
  const lista = useAppuntamenti(festaId);
  return useMemo(
    () => (lista.stato === "ok" ? { stato: "ok", dati: lista.dati.find((a) => a.id === id) ?? null } : lista),
    [lista, id],
  );
}

// ---- Scritture: dirette su Firestore, i permessi li controllano le regole ----
export const creaAppuntamento = (festaId: string, uid: string, a: scr.NuovoAppuntamento) => scr.creaAppuntamento(db, festaId, uid, a);
export const aggiornaAppuntamento = (festaId: string, id: string, uid: string, m: scr.ModificheAppuntamento) =>
  scr.aggiornaAppuntamento(db, festaId, id, uid, m);
export const annullaAppuntamento = (festaId: string, id: string, uid: string) => scr.annullaAppuntamento(db, festaId, id, uid);
export const ripristinaAppuntamento = (festaId: string, id: string, uid: string) => scr.ripristinaAppuntamento(db, festaId, id, uid);
export const ripetiSettimanaDopo = (festaId: string, uid: string, a: Appuntamento) => scr.ripetiSettimanaDopo(db, festaId, uid, a);
