import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';

export const WEBHOOK_INGRESS_HOST = '127.0.0.1';
export const WEBHOOK_INGRESS_PORT = 8788;
export const DEFAULT_UPSTREAM_HOST = '127.0.0.1';
export const DEFAULT_UPSTREAM_PORT = 8787;
export const ALLOWED_WEBHOOK_PATH = '/v1/webhooks/pey';
export const MAX_WEBHOOK_BODY_BYTES = 1_048_576; // 1 MiB (matches apps/api/src/server.ts)
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 10_000;

export interface WebhookIngressConfig {
  upstreamHost?: string;
  upstreamPort?: number;
  upstreamPath?: string;
  maxBodyBytes?: number;
  upstreamTimeoutMs?: number;
  /** Optional safe logger receiving ONLY sanitized metadata lines (never secrets or bodies). */
  logger?: (line: string) => void;
}

class IngressHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function firstHeaderString(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.length > 0) return value[0];
  return undefined;
}

function readExactRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        fail(new IngressHttpError(413, 'PAYLOAD_TOO_LARGE', 'Webhook body exceeds size limit'));
        req.resume();
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, totalBytes));
    });

    req.on('error', (err) => fail(err));
    req.on('aborted', () => fail(new IngressHttpError(400, 'REQUEST_ABORTED', 'Client aborted request')));
  });
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(payload)),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function forwardRawWebhook(params: {
  upstreamHost: string;
  upstreamPort: number;
  upstreamPath: string;
  rawBody: Buffer;
  headers: Record<string, string>;
  timeoutMs: number;
}): Promise<{ status: number; contentType: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const upstreamReq = httpRequest(
      {
        hostname: params.upstreamHost,
        port: params.upstreamPort,
        path: params.upstreamPath,
        method: 'POST',
        headers: params.headers,
        timeout: params.timeoutMs,
      },
      (upstreamRes) => {
        const resChunks: Buffer[] = [];
        let resBytes = 0;
        upstreamRes.on('data', (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          resBytes += buf.length;
          if (resBytes <= MAX_WEBHOOK_BODY_BYTES) {
            resChunks.push(buf);
          }
        });
        upstreamRes.on('end', () => {
          resolve({
            status: upstreamRes.statusCode ?? 502,
            contentType:
              firstHeaderString(upstreamRes.headers['content-type']) ?? 'application/json; charset=utf-8',
            body: Buffer.concat(resChunks),
          });
        });
        upstreamRes.on('error', reject);
      },
    );

    upstreamReq.on('timeout', () => {
      upstreamReq.destroy(new IngressHttpError(504, 'UPSTREAM_TIMEOUT', 'Backend webhook upstream timed out'));
    });

    upstreamReq.on('error', (err) => {
      if (err instanceof IngressHttpError) {
        reject(err);
        return;
      }
      reject(new IngressHttpError(502, 'UPSTREAM_UNAVAILABLE', 'Backend webhook upstream unreachable'));
    });

    upstreamReq.end(params.rawBody);
  });
}

/**
 * Narrow webhook-only HTTP ingress designed to sit behind Cloudflare Quick Tunnel.
 *
 * Security invariants:
 * - Accepts ONLY exact `POST /v1/webhooks/pey` (rejects all other paths, query strings, and methods).
 * - Forwards the exact unmodified raw HTTP body bytes so backend Standard Webhooks HMAC stays authoritative.
 * - Preserves Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature`).
 * - Adds NO authentication layer that would block `pey` webhook delivery.
 * - Never logs secrets, signatures, or request/response bodies.
 */
export function createWebhookIngressServer(config: WebhookIngressConfig = {}): Server {
  const upstreamHost = config.upstreamHost ?? DEFAULT_UPSTREAM_HOST;
  const upstreamPort = config.upstreamPort ?? DEFAULT_UPSTREAM_PORT;
  const upstreamPath = config.upstreamPath ?? ALLOWED_WEBHOOK_PATH;
  const maxBodyBytes = config.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const upstreamTimeoutMs = config.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const log = config.logger ?? ((line: string) => console.log(line));

  return createServer(async (req, res) => {
    const startedAt = Date.now();
    const method = (req.method ?? 'UNKNOWN').toUpperCase();
    const rawUrl = req.url ?? '';

    // Strict exact match: no trailing slash, no query string, no other route
    if (rawUrl !== ALLOWED_WEBHOOK_PATH) {
      log(`[webhook-ingress] REJECTED method=${method} status=404 reason=PATH_NOT_ALLOWED`);
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return;
    }

    if (method !== 'POST') {
      log(`[webhook-ingress] REJECTED method=${method} status=405 reason=METHOD_NOT_ALLOWED`);
      sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' }, { Allow: 'POST' });
      return;
    }

    try {
      const rawBody = await readExactRawBody(req, maxBodyBytes);

      const webhookId = firstHeaderString(req.headers['webhook-id']);
      const webhookTimestamp = firstHeaderString(req.headers['webhook-timestamp']);
      const webhookSignature = firstHeaderString(req.headers['webhook-signature']);
      const contentType = firstHeaderString(req.headers['content-type']);
      const cfConnectingIp = firstHeaderString(req.headers['cf-connecting-ip']);
      const existingXff = firstHeaderString(req.headers['x-forwarded-for']);

      const forwardHeaders: Record<string, string> = {
        host: `${upstreamHost}:${upstreamPort}`,
        'content-length': String(rawBody.length),
      };
      if (contentType) forwardHeaders['content-type'] = contentType;
      if (webhookId !== undefined) forwardHeaders['webhook-id'] = webhookId;
      if (webhookTimestamp !== undefined) forwardHeaders['webhook-timestamp'] = webhookTimestamp;
      if (webhookSignature !== undefined) forwardHeaders['webhook-signature'] = webhookSignature;

      // Preserve caller IP for backend webhook rate-limit bucket when TRUST_PROXY=true
      const forwardedFor = cfConnectingIp ?? existingXff ?? req.socket.remoteAddress;
      if (forwardedFor) {
        forwardHeaders['x-forwarded-for'] = forwardedFor;
      }

      const upstreamRes = await forwardRawWebhook({
        upstreamHost,
        upstreamPort,
        upstreamPath,
        rawBody,
        headers: forwardHeaders,
        timeoutMs: upstreamTimeoutMs,
      });

      const elapsedMs = Date.now() - startedAt;
      log(
        `[webhook-ingress] FORWARDED POST ${ALLOWED_WEBHOOK_PATH} bytes=${rawBody.length} ` +
          `whId=${webhookId ? 'present' : 'missing'} ` +
          `whTs=${webhookTimestamp ? 'present' : 'missing'} ` +
          `whSig=${webhookSignature ? 'present' : 'missing'} ` +
          `-> status=${upstreamRes.status} (${elapsedMs}ms)`,
      );

      res.writeHead(upstreamRes.status, {
        'Content-Type': upstreamRes.contentType,
        'Content-Length': String(upstreamRes.body.length),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end(upstreamRes.body);
    } catch (err) {
      const elapsedMs = Date.now() - startedAt;
      if (err instanceof IngressHttpError) {
        log(
          `[webhook-ingress] ERROR POST ${ALLOWED_WEBHOOK_PATH} status=${err.status} code=${err.code} (${elapsedMs}ms)`,
        );
        sendJson(res, err.status, { error: err.code });
        return;
      }
      log(`[webhook-ingress] ERROR POST ${ALLOWED_WEBHOOK_PATH} status=502 code=INGRESS_FORWARD_ERROR (${elapsedMs}ms)`);
      sendJson(res, 502, { error: 'INGRESS_FORWARD_ERROR' });
    }
  });
}
