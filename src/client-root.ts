import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_CAPABILITIES_META_KEY,
  inputRequired,
  inputResponse,
  type ClientCapabilities,
  type InputRequiredResult,
  type McpServer,
  type ServerContext,
} from '@modelcontextprotocol/server';

/** A client that says it has roots and doesn't answer must not hold up a tool call. */
const ROOTS_TIMEOUT_MS = 5_000;

/**
 * The first of a client's roots that is a folder on this machine, as a real path; null when there is none. A URI that
 * names another host is left out, since Windows would open it as a network share, and so is a whole drive.
 */
export function localRoot(roots: readonly { uri: string }[]): string | null {
  for (const { uri } of roots) {
    try {
      const url = new URL(uri);
      if (url.protocol !== 'file:' || url.host !== '') continue;
      const folder = realpathSync.native(fileURLToPath(url));
      if (statSync(folder).isDirectory() && path.dirname(folder) !== folder) return folder;
    } catch {
      // Not a URI, or nothing that can be read is there; the next root may be the project.
    }
  }
  return null;
}

/**
 * Finds the folder the client has open, for a server whose start command named none. The returned function gives the
 * folder, null when the client has none to offer, or the request the client must answer first.
 */
export function clientRootOf(server: McpServer): (ctx: ServerContext) => Promise<string | null | InputRequiredResult> {
  // Kept only for a client that says when it changes; the others are asked on each call.
  let known: { root: string | null } | null = null;
  let changes = 0;
  server.server.setNotificationHandler('notifications/roots/list_changed', () => {
    known = null;
    changes += 1;
  });

  return async ({ mcpReq }) => {
    if (mcpReq.envelope !== undefined) {
      // From the 2026-07-28 revision, a server can't send requests, and isn't told when the roots change.
      const envelope = mcpReq.envelope as Record<string, ClientCapabilities | undefined>;
      if (!envelope[CLIENT_CAPABILITIES_META_KEY]?.roots) return null;
      if (mcpReq.inputResponses === undefined) {
        return inputRequired({ inputRequests: { roots: inputRequired.listRoots() } });
      }
      const answer = inputResponse(mcpReq.inputResponses, 'roots');
      return answer.kind === 'roots' ? localRoot(answer.roots) : null;
    }
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Clients of the 2025 revisions state them only here.
    const capability = server.server.getClientCapabilities()?.roots;
    if (!capability) return null;
    if (known !== null) return known.root;
    const asked = changes;
    try {
      const { signal } = mcpReq;
      const { roots } = await mcpReq.send({ method: 'roots/list' }, { signal, timeout: ROOTS_TIMEOUT_MS });
      const root = localRoot(roots);
      if (capability.listChanged && asked === changes) known = { root };
      return root;
    } catch (error) {
      if (mcpReq.signal.aborted) throw error;
      return null;
    }
  };
}
