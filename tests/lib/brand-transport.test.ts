import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { TLSSocket } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createNodeTransport } from '../../src/lib/brand-transport';

const spoof = vi.hoisted(() => ({ remoteAddress: '' }));

vi.mock('node:https', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:https')>();
  const request = ((...args: Parameters<typeof actual.request>) => {
    const outgoing = actual.request(...args);
    if (spoof.remoteAddress) {
      const value = spoof.remoteAddress;
      outgoing.prependListener('response', (response) => {
        Object.defineProperty(response.socket, 'remoteAddress', {
          value,
          configurable: true,
        });
      });
    }
    return outgoing;
  }) as typeof actual.request;
  return { ...actual, default: { ...actual, request }, request };
});

const TEST_ONLY_CERT = `-----BEGIN CERTIFICATE-----
MIIBoTCCAUegAwIBAgIUZ112uEp8hb6LPgEzkYi8jUnx0XQwCgYIKoZIzj0EAwIw
GDEWMBQGA1UEAwwNYnJhbmQuZXhhbXBsZTAgFw0yNjExMjgyMTU3NDdaGA8yMTI2
MTEwNDIxNTc0N1owGDEWMBQGA1UEAwwNYnJhbmQuZXhhbXBsZTBZMBMGByqGSM49
AgEGCCqGSM49AwEHA0IABPRxUrclevSuEigXhkVQ9m3XnIc4FBZx/nJaUB9yI7e4
4+gzF/NOy+M2xQ2TTBS1UDOFp8UcS1W3T4rKz38mnZejbTBrMB0GA1UdDgQWBBSx
+TIcgsVAmKbwuwzn2KuOJHYYLTAfBgNVHSMEGDAWgBSx+TIcgsVAmKbwuwzn2KuO
JHYYLTAPBgNVHRMBAf8EBTADAQH/MBgGA1UdEQQRMA+CDWJyYW5kLmV4YW1wbGUw
CgYIKoZIzj0EAwIDSAAwRQIhAI1R7Kl0VxcmD35MVK+N0jk0X8cLg7gzwc51wRrE
6JZ4AiAQG7D6miD02FxhRJdbmAJ70TInL6iGPHMPYfbwNQcLlw==
-----END CERTIFICATE-----
`;

const TEST_ONLY_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgxqk8My9DIgtPDZhe
97VUBLRRWfltaMHsV6EOMjWT1cmhRANCAAT0cVK3JXr0rhIoF4ZFUPZt15yHOBQW
cf5yWlAfciO3uOPoMxfzTsvjNsUNk0wUtVAzhafFHEtVt0+Kys9/Jp2X
-----END PRIVATE KEY-----
`;

type Seen = {
  host?: string;
  servername?: string;
  path?: string;
  remote?: string;
};

describe('createNodeTransport (T-F09)', () => {
  let server: Server;
  let port = 0;
  const seen: Seen = {};

  beforeAll(async () => {
    server = createServer(
      { cert: TEST_ONLY_CERT, key: TEST_ONLY_KEY },
      (req, res) => {
        seen.host = req.headers.host;
        seen.servername = (req.socket as TLSSocket).servername || undefined;
        seen.path = req.url;
        seen.remote = req.socket.remoteAddress;
        res.writeHead(200, {
          'content-type': 'text/plain',
          'set-cookie': 'a=b',
          'x-multi': ['1', '2'],
        });
        res.end('pinned');
      },
    );
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((done) => server.close(() => done()));
  });

  const call = (address: string, ca?: string) =>
    createNodeTransport({ ca })({
      url: new URL(`https://brand.example:${port}/path?q=1`),
      address,
      family: 4,
      headers: { 'User-Agent': 'test', Accept: 'text/plain' },
      signal: new AbortController().signal,
    });

  it('connects to the pinned address with the host name for SNI and Host', async () => {
    const response = await call('127.0.0.1', TEST_ONLY_CERT);
    const chunks: Uint8Array[] = [];
    for await (const chunk of response.body) {
      chunks.push(chunk);
    }
    expect(Buffer.concat(chunks).toString()).toBe('pinned');
    expect(response.status).toBe(200);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.headers['x-multi']).toBe('1, 2');
    expect(seen).toMatchObject({
      host: `brand.example:${port}`,
      servername: 'brand.example',
      path: '/path?q=1',
    });
  });

  it('keeps the certificate check on', async () => {
    await expect(call('127.0.0.1')).rejects.toMatchObject({
      code: expect.stringMatching(/CERT|SELF_SIGNED/),
    });
  });

  it('aborts when the socket did not reach the pinned address', async () => {
    spoof.remoteAddress = '10.9.9.9';
    try {
      await expect(call('127.0.0.1', TEST_ONLY_CERT)).rejects.toMatchObject({
        code: 'url_blocked',
        details: { reason: 'private_address' },
      });
    } finally {
      spoof.remoteAddress = '';
    }
    const response = await call('127.0.0.1', TEST_ONLY_CERT);
    expect(response.status).toBe(200);
    for await (const _chunk of response.body) {
    }
  });

  it('refuses an invalid pinned address before connecting', async () => {
    await expect(call('brand.example')).rejects.toMatchObject({
      code: 'url_blocked',
    });
  });
});
