import type { Db } from "mongodb";

export function sanitizeExport(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeExport);
  if (!value || typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  return Object.fromEntries(Object.entries(value).filter(([name]) =>
    !name.startsWith("_") &&
    !/(?:password|hash|secret|token|fingerprint|anti.?abus|(^|_)(?:ip|device_id|user_agent|salt|otp|session_id)(_|$)|_enc$)/i.test(name)
  ).map(([name, entry]) => [name, sanitizeExport(entry)]));
}

export async function messagingAllowed(db: Db, sender: {id:string;is_minor?:boolean}, recipient: {id:string;is_minor?:boolean}) {
  if (sender.id === recipient.id) return true;
  const pair = [{user_id:sender.id,target_id:recipient.id},{user_id:recipient.id,target_id:sender.id}];
  if (await db.collection("blocked_users").findOne({$or:pair}, {projection:{_id:1}})) return false;
  if (!sender.is_minor && !recipient.is_minor) return true;
  const follows = db.collection("follows");
  const [outgoing, incoming] = await Promise.all(pair.map(({user_id,target_id}) =>
    follows.findOne({follower_id:user_id,status:"following",$or:[{followed_id:target_id},{following_id:target_id}]},{projection:{_id:1}})));
  return Boolean(outgoing && incoming);
}
