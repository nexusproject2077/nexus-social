import type { Db } from "mongodb";

const SESSION_TTL_SECONDS = 7 * 86400;

export async function createAuthSession(db: Db, request: Request, userId: string) {
  const agent = request.headers.get("User-Agent") || "";
  const os = /iPhone/i.test(agent) ? "iPhone" : /iPad/i.test(agent) || /Macintosh.*Mobile/i.test(agent) ? "iPad"
    : /Android/i.test(agent) ? "Android" : /Windows/i.test(agent) ? "Windows" : /Macintosh/i.test(agent) ? "Mac" : /Linux/i.test(agent) ? "Linux" : "Appareil inconnu";
  const browser = /Edg(?:A|iOS)?\//i.test(agent) ? "Edge" : /(?:OPR|Opera)\//i.test(agent) ? "Opera" : /(?:Firefox|FxiOS)\//i.test(agent) ? "Firefox"
    : /(?:Chrome|CriOS)\//i.test(agent) ? "Chrome" : /Safari\//i.test(agent) ? "Safari" : "Navigateur inconnu";
  const cf = (request as Request & { cf?: { city?: unknown; country?: unknown } }).cf;
  const country = typeof cf?.country === "string" && /^[A-Z]{2}$/.test(cf.country) ? cf.country : null;
  const city = typeof cf?.city === "string" ? cf.city.slice(0, 100) : null;
  const id = crypto.randomUUID();
  const now = new Date();
  const expires = Math.floor(+now / 1000) + SESSION_TTL_SECONDS;
  await db.collection("sessions").insertOne({
    id, user_id: userId, kind: "auth", device_name: os + " · " + browser,
    device_type: /iPhone|iPad|Android/i.test(os) ? "mobile" : "desktop",
    location: { city, country }, created_at: now.toISOString(), last_activity: now.toISOString(),
    expires_at: new Date(expires * 1000).toISOString(), is_active: true,
  });
  return { id, expires };
}

export async function activeAuthSession(db: Db, userId: string, id: string, touch = false) {
  const now = new Date();
  const sessions = db.collection("sessions");
  const key = { user_id: userId, id, kind: "auth", is_active: true, expires_at: { $gt: now.toISOString() } };
  const entry = await sessions.findOne(key, { projection: { last_activity: 1 } });
  if (!entry) return false;
  const threshold = new Date(+now - 300000).toISOString();
  if (touch && entry.last_activity <= threshold) {
    await sessions.updateOne({ ...key, last_activity: { $lte: threshold } }, { $set: { last_activity: now.toISOString() } });
  }
  return true;
}
