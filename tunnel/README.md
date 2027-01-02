# Remote desktop relay (eddoc-rd)

Access a work PC from outside the hospital LAN with no inbound ports and no DNS
there. The hospital allows outbound TCP 443 only (22 and 7844 are refused, and
`*.tailscale.com` is SNI-filtered), so the PC keeps an outbound WebSocket to a
Cloudflare Worker and a browser runs noVNC against the same Worker.

- Worker: `https://eddoc-rd.adambaik39.workers.dev` (account `adambaik39`)
- PC agent: `agent/` (Go 1.20, Windows 386, GUI build — Win7-safe)
- Browser UI: `worker/public/` = noVNC 1.6.0, patched in `core/rfb.js` to skip
  RA2ne (the work PCs' VNC4 4.3.1 offers RA2ne first and noVNC's RA2ne fails;
  type None works)
- One Durable Object per PC (`pc` query name). Control frames are text
  `join`/`leave` from the Worker to the PC; VNC bytes are binary. Each viewer
  gets a fresh VNC TCP connection because the VNC greeting is per connection.

## Use

Bookmark: `https://eddoc-rd.adambaik39.workers.dev/?pc=<pc>&t=<RD_TOKEN>`

Token is in `~/.hermes/rd-token` on the Mac (not in the repo). Rotate it with
`wrangler secret put RD_TOKEN` and update `rd.txt` on each PC.

## Deploy the Worker

    cd tunnel/worker
    CLOUDFLARE_ACCOUNT_ID=cff1788059ebc353d7e561070dff02c8 npx wrangler deploy
    npx wrangler secret put RD_TOKEN   # value on stdin (no trailing newline)

Deploying drops the PC's WebSocket: restart the agent task on the PC after a
deploy.

## Build and install the PC agent

    cd tunnel/agent
    GOTOOLCHAIN=go1.20.14 CGO_ENABLED=0 GOOS=windows GOARCH=386 \
      go build -trimpath -ldflags "-s -w -H=windowsgui" -o rd.exe .

Copy `rd.exe` and `rd.txt` to `C:\Users\user\rd\`. `rd.txt`:

    worker=wss://eddoc-rd.adambaik39.workers.dev
    pc=red2
    token=<RD_TOKEN>

Task (account `user`, runs at logon in the console session):

    schtasks /create /f /tn "RD relay" /sc onlogon /it /ru user /tr "C:\Users\user\rd\rd.exe"
    schtasks /run /tn "RD relay"

Log: `C:\Users\user\rd\rd.log` (connect + error lines only).
Installed on PC Red 2 (LHDC0401) 2 Jan 2027; the browser URL worked from the
hospital LAN through Cloudflare.

## SSH from outside

A second copy of the same agent, in `C:\Users\user\rd-ssh\rd.exe` + `rd.txt`
(`pc=red2-ssh`, `vnc=127.0.0.1:22`), task `RD relay ssh`. The same Worker/DO
pipes the WebSocket to port 22; no Worker change.

On the Mac, `tunnel/sshbridge.cjs` is the ProxyCommand. An `~/.ssh/config` entry
makes it just `ssh red2`:

    Host red2
      HostName red2
      User user
      ProxyCommand node /Users/muhamadadam/Desktop/clerking_offline/tunnel/sshbridge.cjs red2-ssh
      ServerAliveInterval 30

Or: `ssh -o ProxyCommand="node tunnel/sshbridge.cjs red2-ssh" user@red2`.
Verified 2 Jan 2027 (`hostname` = LHDC0401). Needs Node 22+ (global WebSocket).
