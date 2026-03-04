/**
 * Simple JSON-RPC 2.0 server over stdin/stdout.
 * Each message is a newline-delimited JSON object.
 */

export interface RpcRequest {
  jsonrpc: "2.0";
  id: number | string;
  method: string;
  params?: unknown;
}

export interface RpcResponse {
  jsonrpc: "2.0";
  id: number | string;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface RpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

export type RpcHandler = (
  method: string,
  params: unknown,
) => Promise<unknown>;

export function createRpcResponse(
  id: number | string,
  result: unknown,
): RpcResponse {
  return { jsonrpc: "2.0", id, result };
}

export function createRpcError(
  id: number | string,
  code: number,
  message: string,
  data?: unknown,
): RpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message, data } };
}

export function createRpcNotification(
  method: string,
  params?: unknown,
): RpcNotification {
  return { jsonrpc: "2.0", method, params };
}

function send(msg: RpcResponse | RpcNotification): void {
  const line = JSON.stringify(msg);
  process.stdout.write(line + "\n");
}

export function emitEvent(method: string, params?: unknown): void {
  send(createRpcNotification(method, params));
}

export async function startRpcServer(handler: RpcHandler): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";

  // Read from stdin line by line
  for await (const chunk of Bun.stdin.stream()) {
    buffer += decoder.decode(chunk, { stream: true });

    let newlineIdx: number;
    while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);

      if (!line) continue;

      try {
        const request = JSON.parse(line) as RpcRequest;

        if (request.jsonrpc !== "2.0" || !request.method) {
          if (request.id !== undefined) {
            send(
              createRpcError(
                request.id,
                -32600,
                "Invalid Request",
              ),
            );
          }
          continue;
        }

        // Handle the request
        try {
          const result = await handler(request.method, request.params);
          if (request.id !== undefined) {
            send(createRpcResponse(request.id, result));
          }
        } catch (err) {
          if (request.id !== undefined) {
            send(
              createRpcError(
                request.id,
                -32603,
                err instanceof Error ? err.message : "Internal error",
              ),
            );
          }
        }
      } catch {
        // Parse error — can't determine id
        send(createRpcError(0, -32700, "Parse error"));
      }
    }
  }
}
