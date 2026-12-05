import { expect, test, type Page } from "@playwright/test";
import { controlla, creaFesta, creaUtente, svuotaEmulatori } from "./helpers";

// Il collegamento di Claude (OAuth e MCP) non va mai in cache dal service worker (SPEC MCP, F3.4).

test("/oauth/authorize non finisce nella cache del service worker", async ({ page }) => {
  // Il sito pubblico registra il service worker e lo attiva.
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // dalla seconda apertura il service worker controlla la pagina
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  // Richiesta non valida: la pagina spiega l'errore e non fa altro.
  await page.goto("/oauth/authorize");
  await expect(page.getByRole("heading", { name: "Collegamento non possibile" })).toBeVisible();
  await page.goto("/oauth/authorize?client_id=https://evil.example/x");
  await expect(page.getByRole("heading", { name: "Collegamento non possibile" })).toBeVisible();

  // Nessuna cache contiene qualcosa di /oauth, /api, /mcp o /.well-known.
  const salvati = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const nome of await caches.keys()) {
      for (const richiesta of await (await caches.open(nome)).keys()) urls.push(new URL(richiesta.url).pathname);
    }
    return urls;
  });
  expect(salvati.filter((p) => /^\/(oauth|api|mcp|\.well-known)(\/|$)/.test(p))).toEqual([]);
});

test("metadati OAuth e 401 del server MCP", async ({ request }) => {
  const prm = await request.get("/.well-known/oauth-protected-resource/mcp");
  expect(prm.ok()).toBe(true);
  expect(await prm.json()).toMatchObject({ scopes_supported: ["colleiano", "offline_access"] });
  const as = await request.get("/.well-known/oauth-authorization-server");
  expect(await as.json()).toMatchObject({ code_challenge_methods_supported: ["S256"] });

  // POST /mcp (via rewrite) senza token: vero 401 con la sfida.
  const senza = await request.post("/mcp", { data: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
  expect(senza.status()).toBe(401);
  expect(senza.headers()["www-authenticate"]).toContain("resource_metadata=");
});

async function entraEApri(page: Page, email: string) {
  await page.goto("/gestione/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("password-test");
  await page.getByRole("button", { name: "Entra" }).click();
  await expect(page).toHaveURL(/\/gestione\/f\/prova$/);
  await page.goto("/gestione/f/prova/claude");
  await expect(page.getByRole("heading", { level: 1, name: "Collegamenti a Claude" })).toBeVisible();
}

test("collegamenti a Claude: indirizzo, guide e profilo; l'admin ha l'accesso automatico, un membro no", async ({ page, context }) => {
  await svuotaEmulatori();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const mario = await creaUtente({ email: "mario@test.it", password: "password-test", nome: "Mario", devoCambiarePassword: false });
  const luca = await creaUtente({ email: "luca@test.it", password: "password-test", nome: "Luca", devoCambiarePassword: false });
  await creaFesta("prova", [
    { uid: mario, nome: "Mario", admin: true },
    { uid: luca, nome: "Luca" },
  ]);
  // Mario è admin senza campo `accessoClaude`: l'accesso è automatico (profilo task). Luca è solo membro.

  await entraEApri(page, "mario@test.it");
  await expect(page.getByText("https://colleiano.it/mcp").first()).toBeVisible();
  await expect(page.getByText("Le spese e la cassa le puoi solo consultare")).toBeVisible();
  await page.getByRole("button", { name: "Copia indirizzo" }).click();
  await expect(page.getByRole("button", { name: "Copiato" })).toBeVisible();
  await page.getByText("Claude (sito, app per computer e telefono)").click();
  await expect(page.getByRole("link", { name: "https://claude.ai/customize/connectors" })).toBeVisible();
  await page.getByText("Claude Code (terminale)").click();
  await expect(page.getByRole("button", { name: "Copia comando" })).toBeVisible();
  await controlla(page, "claude-guida");

  // Membro non admin: solo l'avviso, niente indirizzo.
  await page.context().clearCookies();
  await page.evaluate(() => Promise.all([localStorage.clear(), sessionStorage.clear()]));
  await page.goto("/gestione/login");
  await page.evaluate(async () => {
    for (const db of await indexedDB.databases()) if (db.name) indexedDB.deleteDatabase(db.name);
  });
  await page.reload();
  await entraEApri(page, "luca@test.it");
  await expect(page.getByText("Claude è disponibile per gli admin della festa")).toBeVisible();
  await expect(page.getByText("https://colleiano.it/mcp")).toHaveCount(0);
});
