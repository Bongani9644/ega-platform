import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClamdScanner } from '../src/documents/scanner.port';
import { cleanFileName, detectFileType } from '../src/documents/file-types';

/** A stand-in for clamd that speaks the INSTREAM protocol and flags the EICAR test string. */
function fakeClamd(): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      let buf = Buffer.alloc(0);
      socket.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        const cmd = 'zINSTREAM\0';
        if (buf.length < cmd.length) return;
        let off = cmd.length;
        const parts: Buffer[] = [];
        while (off + 4 <= buf.length) {
          const len = buf.readUInt32BE(off);
          if (len === 0) {
            const body = Buffer.concat(parts).toString();
            socket.end(body.includes('EICAR') ? 'stream: Eicar-Signature FOUND\0' : 'stream: OK\0');
            return;
          }
          if (off + 4 + len > buf.length) return;
          parts.push(buf.subarray(off + 4, off + 4 + len));
          off += 4 + len;
        }
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as { port: number }).port }));
  });
}

describe('ClamAV scanner adapter', () => {
  let clamd: { server: Server; port: number };
  beforeAll(async () => {
    clamd = await fakeClamd();
  });
  afterAll(() => clamd.server.close());

  it('reports clean and infected files, including multi-chunk uploads', async () => {
    const scanner = new ClamdScanner('127.0.0.1', clamd.port);
    expect(await scanner.scan(Buffer.from('%PDF-1.4 hello'))).toEqual({ status: 'clean' });
    expect(await scanner.scan(Buffer.concat([Buffer.alloc(200_000, 'a'), Buffer.from('EICAR')]))).toEqual({ status: 'infected', signature: 'Eicar-Signature' });
  });

  it('fails loudly when the scanner cannot be reached', async () => {
    await expect(new ClamdScanner('127.0.0.1', 1, 2000).scan(Buffer.from('x'))).rejects.toThrow();
  });
});

describe('file checks', () => {
  it('matches content to extension', () => {
    expect(detectFileType('a.PDF', Buffer.from('%PDF-1.7'))).toEqual({ contentType: 'application/pdf' });
    expect(detectFileType('a.pdf', Buffer.from('<html>'))).toBeNull();
    expect(detectFileType('a.svg', Buffer.from('<svg>'))).toBeNull();
  });
  it('cleans file names', () => {
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('Bank "letter"\r\n.pdf')).toBe('Bank _letter___.pdf');
    expect(cleanFileName('Sertifikaat ñ.pdf')).toBe('Sertifikaat ñ.pdf');
  });
});
