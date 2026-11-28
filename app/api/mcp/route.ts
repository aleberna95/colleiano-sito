import { handleMcpRequest } from "@/lib/mcp/handler";

/** Server MCP stateless (raggiungibile anche come /mcp, vedi `rewrites` in next.config.ts). */
export const POST = handleMcpRequest;
export const GET = handleMcpRequest;
export const OPTIONS = handleMcpRequest;
