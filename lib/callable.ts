import { creaCallable } from "./callable-base";
import { functions } from "./firebase";

export { creaCallable, erroreCallable } from "./callable-base";

// Le callable del browser: stesse funzioni, con le `functions` dell'app.
const c = creaCallable(functions);

export const { creaFesta, creaPersona, aggiornaRuoli, disattivaPersona, nuovaPasswordTemporanea, impostaSuperadmin } = c;
export const { decidiSpese, ripresentaSpesa, annullaMovimento, registraEntrata, registraRimborso, annullaRimborso } = c;
