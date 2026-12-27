// The work PC's link token (table watchers), shared by /api/watch and /api/orders.
// A PC's link token ends 30 days after linking (Set up on this PC again to renew), or after 7 days
// without a check (PC gone). A token copied off a PC cannot feed results to the doctor for long.
const LINK_MAX_MS = 30 * 24 * 3600 * 1000, LINK_IDLE_MS = 7 * 24 * 3600 * 1000;
export const linkEnds = (w) => w.created_at + LINK_MAX_MS;
export const linkOver = (w, now) => now > linkEnds(w) || now - Math.max(w.last_seen || 0, w.created_at) > LINK_IDLE_MS;
