import type { Request, Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { bearer, userFromToken } from '../domain/users.js';
import { buildMcpServer } from './server.js';
import { config } from '../config.js';

/**
 * Stateless Streamable HTTP: every POST carries the bearer token, we resolve the user and build a server
 * bound to that user. No session affinity, so it scales horizontally and survives restarts.
 */
export async function handleMcp(req: Request, res: Response) {
  const user = await userFromToken(bearer(req.headers.authorization));
  if (!user) {
    res.status(401)
      .set('WWW-Authenticate', `Bearer realm="twiggy", error="invalid_token", error_description="Get a token: POST ${config.publicBaseUrl}/api/eval/token or from the Genie app (Profile -> MCP token)"`)
      .json({ jsonrpc: '2.0', error: { code: -32001, message: 'Missing or invalid bearer token' }, id: null });
    return;
  }
  if (req.method !== 'POST') {
    // Stateless server: no standalone SSE stream and no sessions to delete.
    res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
    return;
  }
  const server = buildMcpServer(user);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
