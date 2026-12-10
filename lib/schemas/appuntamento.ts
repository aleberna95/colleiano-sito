import { z } from "zod";
import { auditSchema, timestampSchema, uidSchema } from "./common";

export const tipoAppuntamentoSchema = z.enum(["riunione", "call", "sopralluogo", "incontro", "scadenza", "altro"]);
export type TipoAppuntamento = z.infer<typeof tipoAppuntamentoSchema>;

// feste/{f}/appuntamenti/{id} — interno, mai pubblico (docs/specs/calendario-interno.md).
export const appuntamentoSchema = auditSchema.extend({
  titolo: z.string().trim().min(1).max(120),
  tipo: tipoAppuntamentoSchema,
  inizio: timestampSchema,
  fine: timestampSchema.optional(), // >= inizio; assente = durata non indicata
  tuttoIlGiorno: z.boolean(), // true: si mostra senza orario (inizio = mezzogiorno UTC del giorno, come dataDaInput)
  luogo: z.string().trim().max(200).optional(),
  linkCall: z.url({ protocol: /^https$/ }).max(1000).optional(),
  commissioneId: z.string().min(1).optional(), // assente = tutto il comitato
  partecipantiUids: z.array(uidSchema).max(40), // [] = tutti
  taskId: z.string().min(1).optional(),
  note: z.string().trim().max(2000).optional(),
  annullato: z.boolean(),
});
export type Appuntamento = z.infer<typeof appuntamentoSchema>;

/** Form "Nuovo appuntamento" (scrittura diretta su Firestore, protetta dalle regole). */
export const appuntamentoFormSchema = z
  .object({
    titolo: z.string().trim().min(1, "Scrivi di cosa si tratta").max(120),
    tipo: tipoAppuntamentoSchema,
    giorno: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Scegli il giorno"),
    tuttoIlGiorno: z.boolean(),
    oraInizio: z.string(), // "HH:mm" o "" se tuttoIlGiorno
    oraFine: z.string(), // "HH:mm" o ""
    luogo: z.string().trim().max(200),
    linkCall: z.union([z.url({ protocol: /^https$/, error: "L'indirizzo deve iniziare con https://" }), z.literal("")]),
    commissioneId: z.string(), // "" = tutto il comitato
    partecipantiUids: z.array(z.string()),
    taskId: z.string(), // "" = nessuno
    note: z.string().trim().max(2000),
  })
  .refine((v) => v.tuttoIlGiorno || /^\d{2}:\d{2}$/.test(v.oraInizio), { path: ["oraInizio"], message: "Scegli l'ora" });
export type AppuntamentoForm = z.infer<typeof appuntamentoFormSchema>;

export const NOMI_TIPO_APPUNTAMENTO: Record<TipoAppuntamento, string> = {
  riunione: "Riunione",
  call: "Call",
  sopralluogo: "Sopralluogo",
  incontro: "Incontro",
  scadenza: "Scadenza",
  altro: "Altro",
};
