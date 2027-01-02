// Remote desktop relay for the work PCs.
// The hospital LAN blocks outbound 22/7844 and filters *.tailscale.com, but
// allows HTTPS 443, so a browser noVNC and a small PC agent (tunnel/agent)
// exchange raw VNC bytes through one Durable Object per PC.
//   browser:   https://<worker>/?pc=red2&t=<token>   (redirects to noVNC)
//   PC agent:  wss://<worker>/agent?pc=red2&t=<token>
//   noVNC:     wss://<worker>/ws?pc=red2&t=<token>
// Control frames are text ("join"/"leave") DO -> agent; VNC bytes are binary.
// Each viewer gets its own VNC TCP connection from the agent, because the VNC
// server's greeting is sent once per TCP connection.
// Deploy from this folder: CLOUDFLARE_ACCOUNT_ID=... npx wrangler deploy
// Secret: npx wrangler secret put RD_TOKEN

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/agent' || url.pathname === '/ws') {
      if (!env.RD_TOKEN || url.searchParams.get('t') !== env.RD_TOKEN) {
        return new Response('forbidden', { status: 403 });
      }
      const pc = url.searchParams.get('pc') || '';
      if (!/^[a-z0-9-]{1,16}$/.test(pc)) return new Response('bad pc', { status: 400 });
      return env.ROOM.get(env.ROOM.idFromName(pc)).fetch(request);
    }
    if (url.pathname === '/') return Response.redirect(url.origin + '/index.html' + url.search, 302);
    return env.ASSETS.fetch(request);
  },
};

// Hibernatable WebSockets: the DO sleeps while idle and wakes on a frame.
export class Room {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const role = new URL(request.url).pathname === '/agent' ? 'agent' : 'viewer';
    const [client, server] = Object.values(new WebSocketPair());
    for (const old of this.state.getWebSockets(role)) old.close(1000, 'replaced');
    this.state.acceptWebSocket(server, [role]);
    const agents = this.state.getWebSockets('agent');
    const viewers = this.state.getWebSockets('viewer');
    if (role === 'viewer') {
      if (!agents.length) server.close(1013, 'pc offline');
      else for (const a of agents) a.send('join');
    } else if (viewers.length) {
      server.send('join');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    const isAgent = this.state.getTags(ws)[0] === 'agent';
    const targets = this.state.getWebSockets(isAgent ? 'viewer' : 'agent');
    for (const t of targets) {
      try { t.send(message); } catch {}
    }
  }

  webSocketClose(ws) {
    if (this.state.getTags(ws)[0] === 'agent') {
      for (const v of this.state.getWebSockets('viewer')) {
        try { v.close(1011, 'pc gone'); } catch {}
      }
    } else if (this.state.getWebSockets('viewer').filter(v => v !== ws).length === 0) {
      for (const a of this.state.getWebSockets('agent')) {
        try { a.send('leave'); } catch {}
      }
    }
  }
}
