// SSH over the eddoc-rd relay: pipes this process's stdin/stdout to a PC's
// /ws WebSocket, for use as an ssh ProxyCommand.
//   ssh -o ProxyCommand="node tunnel/sshbridge.cjs red2-ssh" user@red2
// Token from $RD_TOKEN_FILE or ~/.hermes/rd-token.
const fs = require('fs');
const pc = process.argv[2] || 'red2-ssh';
const token = fs.readFileSync(process.env.RD_TOKEN_FILE || `${process.env.HOME}/.hermes/rd-token`, 'utf8').trim();
const ws = new WebSocket(`wss://eddoc-rd.adambaik39.workers.dev/ws?pc=${encodeURIComponent(pc)}&t=${token}`);
ws.binaryType = 'arraybuffer';
ws.onopen = () => {
  process.stdin.on('data', chunk => ws.send(chunk));
  process.stdin.on('end', () => ws.close());
};
ws.onmessage = e => process.stdout.write(Buffer.from(e.data));
ws.onclose = () => process.exit(0);
ws.onerror = () => process.exit(1);
