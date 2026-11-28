// Le callable Functions come funzioni tipate, con le `functions` passate come argomento:
// il browser usa le sue (lib/callable.ts), il server MCP quelle dell'utente collegato.
import { FirebaseError } from "firebase/app";
import { httpsCallable, type Functions } from "firebase/functions";
import type {
  AggiornaRuoliInput,
  AnnullaMovimentoInput,
  AnnullaRimborsoInput,
  DecidiSpeseInput,
  MovimentoInput,
  RegistraEntrataInput,
  RegistraRimborsoInput,
  CreaFestaInput,
  CreaPersonaInput,
  DisattivaPersonaInput,
  ImpostaSuperadminInput,
  NuovaPasswordInput,
} from "./schemas";

type Credenziali = { email: string; telefono: string; password?: string };

export function creaCallable(functions: Functions) {
  function callable<I, O>(nome: string) {
    const fn = httpsCallable<I, O>(functions, nome);
    return async (input: I): Promise<O> => (await fn(input)).data;
  }

  return {
    creaFesta: callable<CreaFestaInput, { festaId: string; slug: string }>("creaFesta"),
    creaPersona: callable<
      CreaPersonaInput,
      { uid: string; nomeVisualizzato: string; email: string; telefono: string; nuovoAccount: boolean }
    >("creaPersona"),
    aggiornaRuoli: callable<AggiornaRuoliInput, { ok: true }>("aggiornaRuoli"),
    disattivaPersona: callable<DisattivaPersonaInput, { ok: true }>("disattivaPersona"),
    nuovaPasswordTemporanea: callable<NuovaPasswordInput, Credenziali & { password: string; nome: string }>("nuovaPasswordTemporanea"),
    impostaSuperadmin: callable<ImpostaSuperadminInput, { ok: true }>("impostaSuperadmin"),

    decidiSpese: callable<DecidiSpeseInput, { ok: true; quante: number }>("decidiSpese"),
    ripresentaSpesa: callable<MovimentoInput, { ok: true }>("ripresentaSpesa"),
    annullaMovimento: callable<AnnullaMovimentoInput, { ok: true }>("annullaMovimento"),
    registraEntrata: callable<RegistraEntrataInput, { movimentoId: string }>("registraEntrata"),
    registraRimborso: callable<RegistraRimborsoInput, { rimborsoId: string; totaleCents: number }>("registraRimborso"),
    annullaRimborso: callable<AnnullaRimborsoInput, { ok: true }>("annullaRimborso"),
  };
}

/** Messaggio da mostrare: le Functions rispondono già in italiano. */
export function erroreCallable(err: unknown): string {
  if (err instanceof FirebaseError) {
    if (err.code === "functions/unavailable" || err.code === "functions/deadline-exceeded") {
      return "Sei offline o la connessione è debole. Riprova.";
    }
    if (err.code !== "functions/internal" && err.message) return err.message;
  }
  return "Qualcosa è andato storto. Riprova.";
}
