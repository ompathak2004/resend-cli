import { request } from 'node:https';
import type { LookupFunction } from 'node:net';
import {
  CONNECT_TIMEOUT_MS,
  canonicalAddress,
  EngineError,
  type HttpTransport,
} from '../engine/index';

export type NodeTransportOptions = {
  ca?: string | Buffer;
  connectTimeoutMs?: number;
};

const flattenHeaders = (
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined || key.toLowerCase() === 'set-cookie') {
      continue;
    }
    out[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
  }
  return out;
};

export const createNodeTransport =
  (opts: NodeTransportOptions = {}): HttpTransport =>
  (req) =>
    new Promise((resolve, reject) => {
      const { url, address, family, headers, signal } = req;
      const pinned = canonicalAddress(address);
      if (pinned === null) {
        reject(
          new EngineError('url_blocked', 'The pinned address is not valid.', {
            details: { reason: 'private_address' },
          }),
        );
        return;
      }
      const lookup = ((
        _hostname: string,
        options: { all?: boolean } | number | undefined,
        callback: (...args: unknown[]) => void,
      ) => {
        const all =
          typeof options === 'object' && options !== null && options.all;
        if (all) {
          callback(null, [{ address, family }]);
        } else {
          callback(null, address, family);
        }
      }) as unknown as LookupFunction;
      const outgoing = request({
        host: url.hostname,
        servername: url.hostname,
        port: url.port ? Number(url.port) : 443,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers,
        lookup,
        family,
        agent: false,
        signal,
        ca: opts.ca,
      });
      const connectTimer = setTimeout(() => {
        const err = Object.assign(new Error('Connection timed out.'), {
          code: 'ETIMEDOUT',
        });
        outgoing.destroy(err);
      }, opts.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
      outgoing.on('socket', (socket) => {
        socket.once('secureConnect', () => clearTimeout(connectTimer));
      });
      outgoing.on('response', (response) => {
        clearTimeout(connectTimer);
        const remote = canonicalAddress(response.socket?.remoteAddress ?? '');
        if (remote === null || remote !== pinned) {
          response.destroy();
          outgoing.destroy();
          reject(
            new EngineError(
              'url_blocked',
              'The connection did not reach the checked address.',
              { details: { reason: 'private_address' } },
            ),
          );
          return;
        }
        resolve({
          status: response.statusCode ?? 0,
          headers: flattenHeaders(response.headers),
          body: response,
        });
      });
      outgoing.on('error', (err) => {
        clearTimeout(connectTimer);
        reject(err);
      });
      outgoing.end();
    });
