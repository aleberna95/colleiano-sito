import { z } from "zod";
import { auditSchema, timestampSchema, uidSchema } from "./common";

export const decisioneSchema = z.object({
  id: z.string().min(1).max(40), // id stabile generato nel client (es. crypto.randomUUID().slice(0, 8))
  testo: z.string().trim().min(1).max(500),
});
export type Decisione = z.infer<typeof decisioneSchema>;

export const puntoApertoSchema = decisioneSchema; // stessa forma: { id, testo }
export type PuntoAperto = Decisione;

// feste/{f}/verbali/{id} — interno, mai pubblico (docs/specs/verbali.md).
export const verbaleSchema = auditSchema.extend({
  titolo: z.string().trim().min(1).max(120), // es. "Riunione commissione intrattenimento"
  giorno: timestampSchema, // mezzogiorno UTC del giorno, come dataDaInput
  commissioneId: z.string().min(1).optional(), // assente = tutto il comitato
  presentiUids: z.array(uidSchema).max(40), // persone del gestionale presenti
  altriPresenti: z.string().trim().max(300).optional(), // chi non è nel gestionale, es. "Simone, Stefano"
  testo: z.string().trim().max(20000), // la minuta così com'è ("" ammesso)
  decisioni: z.array(decisioneSchema).max(50),
  puntiAperti: z.array(puntoApertoSchema).max(50),
  appuntamentoId: z.string().min(1).optional(), // la riunione in agenda, se c'è
  eliminato: z.boolean(),
});
export type Verbale = z.infer<typeof verbaleSchema>;

/** Form "Nuovo verbale" / "Modifica verbale" (scrittura diretta su Firestore, protetta dalle regole). */
export const verbaleFormSchema = z.object({
  titolo: z.string().trim().min(1, "Scrivi di che riunione si tratta").max(120),
  giorno: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Scegli il giorno"),
  commissioneId: z.string(), // "" = tutto il comitato
  presentiUids: z.array(z.string()),
  altriPresenti: z.string().trim().max(300),
  testo: z.string().trim().max(20000, "Il testo è troppo lungo"),
  decisioni: z.array(z.object({ id: z.string(), testo: z.string().trim().max(500) })),
  puntiAperti: z.array(z.object({ id: z.string(), testo: z.string().trim().max(500) })),
  appuntamentoId: z.string(), // "" = nessuno
});
export type VerbaleForm = z.infer<typeof verbaleFormSchema>;

export const MESSAGGIO_VERBALE_VUOTO = "Scrivi almeno la minuta o una decisione";
