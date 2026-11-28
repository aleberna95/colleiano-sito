"use client";

import { collection, doc } from "firebase/firestore";
import { ref, uploadBytes } from "firebase/storage";
import { db, storage } from "@/lib/firebase";
import type { Movimento, Rimborso, Storico } from "@/lib/schemas";
import * as scr from "@/lib/scritture/spese";
import type { DatiSpesa } from "@/lib/scritture/spese";
import type { MovimentoConId, RimborsoConId } from "@/lib/spese";
import { useLista, type Caricato } from "./tasks";

/** Tutti i movimenti della festa (qualche centinaio al massimo, SPEC 1.3). */
export function useMovimenti(festaId: string): Caricato<MovimentoConId[]> {
  return useLista<Movimento>(["feste", festaId, "movimenti"], [["eliminato", false]]);
}

export function useRimborsi(festaId: string): Caricato<RimborsoConId[]> {
  return useLista<Rimborso>(["feste", festaId, "rimborsi"]);
}

export function useStoricoMovimento(festaId: string, movimentoId: string) {
  return useLista<Storico>(
    ["feste", festaId, "storico"],
    [["entita", "movimento"], ["entitaId", movimentoId]],
    (a, b) => (b.at?.toMillis() ?? Date.now()) - (a.at?.toMillis() ?? Date.now()),
  );
}

export type { DatiSpesa };

/** Nuova spesa "in attesa": prima la foto dello scontrino in Storage, poi il documento (SPEC 6.4). */
export async function inviaSpesa(festaId: string, uid: string, dati: DatiSpesa, foto?: File): Promise<string> {
  const id = doc(collection(db, "feste", festaId, "movimenti")).id;
  const scontrini = [];
  if (foto) {
    const path = `feste/${festaId}/movimenti/${id}/${Date.now()}`;
    await uploadBytes(ref(storage, path), foto, { contentType: foto.type });
    scontrini.push({ path, nome: foto.name.slice(0, 200) || "scontrino", mime: foto.type });
  }
  return scr.inviaSpesa(db, festaId, uid, dati, { id, scontrini });
}

/** Modifica o ritiro (eliminato) prima dell'approvazione. Lo stato lo cambiano solo le Functions. */
export const aggiornaSpesa = (festaId: string, id: string, uid: string, modifiche: Partial<DatiSpesa & { eliminato: boolean }>) =>
  scr.aggiornaSpesa(db, festaId, id, uid, modifiche);
