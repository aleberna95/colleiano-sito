import "server-only";
import { getBaseUrl, isEmulator, mcpUrls } from "./urls";

const mcpEnv = {
  MCP_BASE_URL: process.env.MCP_BASE_URL,
  FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
};

/** Origine, URL e modalità emulatore calcolati una volta sola (falliscono subito se la config è sbagliata). */
export const BASE_URL = getBaseUrl(mcpEnv);
export const URLS = mcpUrls(BASE_URL);
export const EMULATOR = isEmulator(mcpEnv);
