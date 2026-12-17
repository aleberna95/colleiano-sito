/** Profili di accesso a Claude: decidono quali tool vede la persona collegata. */
export const PROFILI_CLAUDE = ["completo", "task"] as const;
export type ProfiloClaude = (typeof PROFILI_CLAUDE)[number];

/** Tool del profilo "task": task e assegnazioni, agenda, verbali, spese in sola lettura (decisione di Alessio, 05/12/2026). */
export const TOOL_PROFILO_TASK: readonly string[] = [
  "list_feste", "get_festa_overview", "list_commissioni", "list_persone",
  "list_tasks", "get_task", "create_tasks", "update_task", "decide_request", "add_comment",
  "list_spese", "get_cassa",
  // Agenda (decisione di Alessio, 10/12/2026).
  "list_appuntamenti", "upsert_appuntamento",
  // Verbali (decisione di Alessio, 17/12/2026).
  "list_verbali", "get_verbale", "save_verbale",
];

/** Accesso a Claude: esplicito (true/false) vince; assente = automatico per superadmin e admin di una festa. */
export function accessoDa(d: { accessoClaude?: unknown; superadmin?: unknown } | undefined, adminDiUnaFesta: boolean): boolean {
  if (d?.accessoClaude === true) return true;
  if (d?.accessoClaude === false) return false;
  return d?.superadmin === true || adminDiUnaFesta;
}

/** Profilo effettivo dal profilo `users/{uid}`. Campo assente o non valido: completo per il superadmin, task per gli altri. */
export function profiloDa(d: { profiloClaude?: unknown; superadmin?: unknown } | undefined): ProfiloClaude {
  if (d?.profiloClaude === "completo" || d?.profiloClaude === "task") return d.profiloClaude;
  return d?.superadmin === true ? "completo" : "task";
}
