// Local testing only: speaks ClamAV's INSTREAM protocol and flags files containing the EICAR test
// string. Lets the full sharing flow run without installing ClamAV. Never use it in a real environment.
import { createServer } from 'node:net';

const PORT = Number(process.env.FAKE_CLAMD_PORT ?? 3310);
createServer((socket) => {
  let buf = Buffer.alloc(0);
  socket.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    let off = 10; // 'zINSTREAM\0'
    const parts = [];
    while (off + 4 <= buf.length) {
      const len = buf.readUInt32BE(off);
      if (len === 0) return socket.end(Buffer.concat(parts).includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
      if (off + 4 + len > buf.length) return;
      parts.push(buf.subarray(off + 4, off + 4 + len));
      off += 4 + len;
    }
  });
}).listen(PORT, '127.0.0.1', () => console.log(`fake-clamd on 127.0.0.1:${PORT} (testing only)`));
