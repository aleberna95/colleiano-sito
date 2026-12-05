import { z } from "zod";
import { auditSchema } from "./common";

// users/{uid}
export const userSchema = auditSchema.extend({
  nome: z.string().trim().min(1),
  cognome: z.string().trim().min(1),
  nomeVisualizzato: z.string().trim().min(1),
  email: z.email(),
  telefono: z.string().trim().min(6), // obbligatorio: serve per WhatsApp
  superadmin: z.boolean(),
  /** Il superadmin che ha il controllo: solo lui nomina o toglie i superadmin (decisione di Alessio, 22/10/2026). */
  proprietario: z.boolean().optional(),
  attivo: z.boolean(),
  devoCambiarePassword: z.boolean(),
  ultimaFestaId: z.string().optional(),
  /** Accesso a Claude (server MCP), tre stati: true = eccezione esplicita, false = bloccato anche se admin, assente = automatico (superadmin e admin di una festa). Lo scrive solo l'Admin SDK: `pnpm accesso-claude`. */
  accessoClaude: z.boolean().optional(),
  /** Quali tool vede su Claude: "completo" o "task". Assente: completo per il superadmin, task per gli altri. Lo scrive solo `pnpm accesso-claude`. */
  profiloClaude: z.enum(["completo", "task"]).optional(),
});
export type User = z.infer<typeof userSchema>;
