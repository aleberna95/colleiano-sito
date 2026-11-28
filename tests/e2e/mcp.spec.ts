import { expect, test } from "@playwright/test";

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
