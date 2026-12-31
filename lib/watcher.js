// The work PC's link token (table watchers), shared by /api/watch and /api/orders.
// A PC's link token ends 30 days after linking (Set up on this PC again to renew), or after 7 days
// without a check (PC gone). A token copied off a PC cannot feed results to the doctor for long.
const LINK_MAX_MS = 30 * 24 * 3600 * 1000, LINK_IDLE_MS = 7 * 24 * 3600 * 1000;
export const linkEnds = (w) => w.created_at + LINK_MAX_MS;
export const linkOver = (w, now) => now > linkEnds(w) || now - Math.max(w.last_seen || 0, w.created_at) > LINK_IDLE_MS;

// Visits the doctor removed from the tracker (table watch_hidden): the PC does not add them from the ED list again.
export async function hideVisit(env, userId, ld, now) {
  await env.DB.prepare('INSERT INTO watch_hidden (user_id, ld, at) VALUES (?, ?, ?) ON CONFLICT(user_id, ld) DO UPDATE SET at = excluded.at').bind(userId, ld, now).run();
  await env.DB.prepare('DELETE FROM watch_hidden WHERE user_id = ? AND at < ?').bind(userId, now - 14 * 24 * 3600 * 1000).run();
}
export const hiddenVisits = async (env, userId) => (await env.DB.prepare('SELECT ld, at FROM watch_hidden WHERE user_id = ?').bind(userId).all()).results;
// 30 min: the hospital's clocks can run ahead of the server's (ehis-watch.ps1 uses the same)
export const visitHidden = (hidden, ld, arrived) => hidden.some(h => h.ld === ld && Date.parse(arrived) <= h.at + 30 * 60000);
