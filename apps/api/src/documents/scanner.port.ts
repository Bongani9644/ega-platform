import { Socket } from 'node:net';

export type ScanResult = { status: 'clean' } | { status: 'infected'; signature: string } | { status: 'not_scanned' };

/** Port for malware scanning of uploads. */
export interface ScannerPort {
  readonly configured: boolean;
  scan(bytes: Buffer): Promise<ScanResult>;
}

export const SCANNER_PORT = Symbol('SCANNER_PORT');

/**
 * No scanner configured. Files are stored but marked not_scanned, and the database never
 * shows a not_scanned document to another organisation.
 */
export class NoScanner implements ScannerPort {
  readonly configured = false;
  async scan(): Promise<ScanResult> {
    return { status: 'not_scanned' };
  }
}

/** ClamAV daemon over TCP, using its INSTREAM command. */
export class ClamdScanner implements ScannerPort {
  readonly configured = true;
  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly timeoutMs = 30_000,
  ) {}

  scan(bytes: Buffer): Promise<ScanResult> {
    return new Promise((resolvePromise, reject) => {
      const socket = new Socket();
      const chunks: Buffer[] = [];
      socket.setTimeout(this.timeoutMs);
      socket.on('timeout', () => socket.destroy(new Error('virus scanner timed out')));
      socket.on('error', reject);
      socket.on('data', (d) => chunks.push(d));
      socket.on('end', () => {
        const reply = Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim();
        if (/: OK$/.test(reply)) return resolvePromise({ status: 'clean' });
        const found = reply.match(/: (.+) FOUND$/);
        if (found) return resolvePromise({ status: 'infected', signature: found[1] });
        reject(new Error(`unexpected scanner reply: ${reply}`));
      });
      socket.connect(this.port, this.host, () => {
        socket.write('zINSTREAM\0');
        const size = 64 * 1024;
        for (let i = 0; i < bytes.length; i += size) {
          const part = bytes.subarray(i, i + size);
          const len = Buffer.alloc(4);
          len.writeUInt32BE(part.length);
          socket.write(len);
          socket.write(part);
        }
        socket.write(Buffer.alloc(4));
      });
    });
  }
}
