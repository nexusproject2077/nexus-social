import type { Db, MongoClient, Filter } from "mongodb";

type Coordinates = { lat: number; lng: number };
type Occurrence = { start: string; end: string };
type Status = "interested" | "going";
type Venue = {
  id: string; external_location_uid?: string; name: string; address: string;
  city: string; coordinates: Coordinates | null; cover_image: string | null;
};
type Outing = {
  conditions?: string;
  id: string; external_uid?: string; source: "openagenda" | "user"; series_key: string;
  title: string; description: string; category: string; cover_image: string | null;
  external_url: string | null; source_url?: string | null; venue_id: string; venue_name: string; city: string;
  city_display: string; address: string; coordinates: Coordinates | null;
  occurrences: Occurrence[]; creator_id?: string; group_chat_id?: string;
  interested_count: number; going_count: number; created_at: string; updated_at: string;
};
type Rsvp = { event_id: string; user_id: string; status: Status; created_at: string };
type Viewer = { id: string; is_admin?: boolean; username?: string; profile_pic?: string; is_verified?: boolean };
type Input = Record<string, unknown>;
const str = (v: unknown, length = 200) => typeof v === "string" ? v.trim().slice(0, length) : "";
const normal = (s: string) => s.normalize("NFD").replace(/\p{M}|['’]/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
function cleanAddress(address: string, city: string) {
  let seen = false;
  return address.split(",").map((part) => part.trim()).filter((part) => {
    if (!part) return false;
    if (normal(part.replace(/^\d{5}\s+/, "")) !== normal(city)) return true;
    if (seen) return false;
    seen = true;
    return true;
  }).join(", ");
}
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const dbEvents = (db: Db) => db.collection<Outing>("events");
const dbVenues = (db: Db) => db.collection<Venue>("venues");
const dbRsvps = (db: Db) => db.collection<Rsvp>("event_rsvps");
type CitySync = { _id: string; city_normalized: string; last_synced_at?: Date; lease_until?: Date; lease_id?: string };
const citySyncs = (db: Db) => db.collection<CitySync>("event_city_syncs");
const freshness = 6 * 60 * 60 * 1000;
const stamp = () => new Date().toISOString();
const safeUrl = (v: unknown) => { try { const u = new URL(str(v, 2048)); return u.protocol === "https:" && !u.username && !u.password ? u.href : null; } catch { return null; } };
const cover = (v: unknown) => { const url = safeUrl(v); return url && new URL(url).hostname === "res.cloudinary.com" ? url : null; };
function coordinates(v: unknown): Coordinates | null {
  if (!v || typeof v !== "object") return null;
  const { lat, lng, lon } = v as Input;
  const x = lng ?? lon;
  return typeof lat === "number" && typeof x === "number" && Math.abs(lat) <= 90 && Math.abs(x) <= 180 ? { lat, lng: x } : null;
}
function occurrences(value: unknown): Occurrence[] {
  if (!Array.isArray(value)) return [];
  const result = new Map<string, Occurrence>();
  for (const pair of value) {
    const start = Date.parse(str(pair?.start ?? pair?.begin));
    const end = Date.parse(str(pair?.end));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    result.set(start + ":" + end, { start: new Date(start).toISOString(), end: new Date(end).toISOString() });
  }
  return [...result.values()].sort((a, b) => a.start.localeCompare(b.start));
}
const initialized = new Map<string, Promise<unknown>>();
export async function initEvents(db: Db) {
  if (!initialized.has(db.databaseName)) {
    initialized.set(db.databaseName, Promise.all([
      dbEvents(db).createIndex({ id: 1 }, { unique: true }),
      dbEvents(db).createIndex({ external_uid: 1 }, { unique: true, sparse: true }),
      dbEvents(db).createIndex({ city: 1, "occurrences.end": 1 }),
      dbEvents(db).createIndex({ venue_id: 1, "occurrences.end": 1 }),
      dbEvents(db).createIndex({ series_key: 1 }),
      dbVenues(db).createIndex({ id: 1 }, { unique: true }),
      dbVenues(db).createIndex({ external_location_uid: 1 }, { unique: true, sparse: true }),
      dbRsvps(db).createIndex({ event_id: 1, user_id: 1 }, { unique: true }),
      db.collection("group_chats").createIndex({ outing_event_id: 1 }, { unique: true, sparse: true }),
    ]).catch((error) => { initialized.delete(db.databaseName); throw error; }));
  }
  await initialized.get(db.databaseName);
}
const formatter = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
function parisTime(day: string, hour = 0) {
  const target = Date.parse(day + "T" + String(hour).padStart(2, "0") + ":00:00Z");
  let time = target;
  for (let i = 0; i < 3; i++) time += target - Date.parse(formatter.format(new Date(time)).replace(" ", "T") + "Z");
  return time;
}
const shiftDay = (day: string, days: number) => new Date(Date.parse(day + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
function windowFor(params: URLSearchParams, now: Date): [string, string] | null {
  const date = params.get("date");
  const preset = params.get("date_preset");
  let day = formatter.format(now).slice(0, 10);
  let length = 1;
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw new RangeError();
    day = date;
  } else if (preset === "tomorrow") day = shiftDay(day, 1);
  else if (preset === "weekend") {
    const weekday = new Date(day).getUTCDay();
    day = shiftDay(day, weekday === 0 ? -1 : 6 - weekday);
    length = 2;
  } else if (!preset) return null;
  else if (preset !== "tonight") throw new RangeError();
  const tonight = !date && preset === "tonight";
  const start = parisTime(day, tonight ? 18 : 0);
  return [new Date(tonight ? Math.max(start, now.getTime()) : start).toISOString(), new Date(parisTime(shiftDay(day, length))).toISOString()];
}
async function venueFor(db: Db, fields: Omit<Venue, "id">) {
  const key = fields.external_location_uid
    ? { external_location_uid: fields.external_location_uid }
    : { city: fields.city, name: fields.name, address: fields.address };
  const identity = fields.external_location_uid || JSON.stringify([fields.city, fields.name, fields.address]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const id = "venue-" + hash;
  const update = fields.external_location_uid ? { $setOnInsert: { id }, $set: fields } : { $setOnInsert: { id, ...fields } };
  const venue = await dbVenues(db).findOneAndUpdate(fields.external_location_uid ? key : { id }, update, { upsert: true, returnDocument: "after" });
  if (!venue) throw new Error("Venue unavailable");
  return venue;
}
async function attachSocial(db: Db, events: Outing[], uid: string) {
  const [following, followers, rsvps, viewer] = await Promise.all([
    db.collection("follows").find({ follower_id: uid, status: "following" }).toArray(),
    db.collection("follows").find({ followed_id: uid, status: "following" }).toArray(),
    dbRsvps(db).find({ event_id: { $in: events.map((e) => e.id) } }).toArray(),
    db.collection("users").findOne({ id: uid }, { projection: { privacy_settings: 1, blocked_users: 1, blocked_user_ids: 1 } }),
  ]);
  const inbound = new Set(followers.map((f) => f.follower_id));
  const blocked = new Set([...(viewer?.privacy_settings?.blocked_users || []), ...(viewer?.blocked_users || []), ...(viewer?.blocked_user_ids || [])]);
  const mutual = following.map((f) => f.followed_id).filter((id) => inbound.has(id) && !blocked.has(id));
  const people = await db.collection("users").find({
    id: { $in: mutual }, privacy_strict: { $ne: true }, is_minor: { $ne: true },
    blocked_users: { $ne: uid }, blocked_user_ids: { $ne: uid }, "privacy_settings.blocked_users": { $ne: uid },
  }, { projection: { _id: 0, id: 1, username: 1, profile_pic: 1 } }).toArray();
  const byId = new Map(people.map((p) => [p.id, p]));
  return events.map(({ _id, ...event }: Outing & { _id?: unknown }) => {
    const rows = rsvps.filter((r) => r.event_id === event.id);
    return {
      ...event, rsvp_status: rows.find((r) => r.user_id === uid)?.status ?? null,
      friends: rows.filter((r) => byId.has(r.user_id)).map((r) => ({ ...byId.get(r.user_id), status: r.status })),
    };
  });
}
export async function eventRoutes(request: Request, db: Db, client: MongoClient, viewer: Viewer, cities?: string): Promise<{ data: unknown; status: number } | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const route = path.match(/^\/api\/(events|venues)\/([\w%.-]+)(?:\/(rsvp|chat|share))?$/);
  if (!route && !["/api/events", "/api/admin/events/sync"].includes(path)) return null;
  const uid = viewer.id;
  const reply = (data: unknown, status = 200) => ({ data, status });
  const fail = (detail: string, status = 400) => reply({ detail }, status);
  if (path === "/api/admin/events/sync") {
    if (method !== "POST") return fail("Méthode non autorisée", 405);
    if (viewer.is_admin !== true) return fail("Accès administrateur requis", 403);
    return reply(await syncEvents(db, cities));
  }
  await initEvents(db);
  const now = stamp();
  if (path === "/api/events" && method === "GET") {
    let window: [string, string] | null;
    try { window = windowFor(url.searchParams, new Date(now)); } catch { return fail("Date invalide"); }
    const filter: Filter<Outing> = { occurrences: { $elemMatch: window ? { start: { $lt: window[1] }, end: { $gt: window[0] } } : { end: { $gt: now } } } };
    const city = normal(str(url.searchParams.get("city"), 80));
    const venue = str(url.searchParams.get("venue_id"), 800);
    const category = str(url.searchParams.get("category"), 60);
    const q = str(url.searchParams.get("q"), 100);
    if (city) filter.city = city;
    if (venue) filter.venue_id = venue;
    if (category) filter.category = { $regex: "^" + escapeRegex(category) + "$", $options: "i" };
    if (q) filter.$or = ["title", "description", "venue_name"].map((field) => ({ [field]: { $regex: escapeRegex(q), $options: "i" } }));
    const creator = str(url.searchParams.get("creator_id"), 120);
    if (creator) {
      if (creator !== uid) {
        const author = await db.collection("users").findOne({ id: creator }, { projection: { is_private: 1 } });
        if (!author) return fail("Profil introuvable", 404);
        if (author.is_private && !await db.collection("follows").findOne({ follower_id: uid, followed_id: creator, status: "following" })) return fail("Profil privé", 403);
      }
      filter.creator_id = creator;
    }
    const mine = url.searchParams.get("mine") === "1";
    if (mine) {
      filter.id = { $in: await dbRsvps(db).distinct("event_id", { user_id: uid }) };
    }
    if (!mine && city.length >= 2 && /^[\p{L}\p{M}\d .-]+$/u.test(city) && !await refreshCity(db, str(url.searchParams.get("city"), 80), city)) {
      const cached = await dbEvents(db).findOne({ city }, { projection: { _id: 1 } });
      if (!cached) return reply([], 202);
    }
    const events = await dbEvents(db).aggregate<Outing>([
      { $match: filter },
      { $set: { matching: { $filter: { input: "$occurrences", as: "slot", cond: { $and: [
        { $gt: ["$$slot.end", window?.[0] ?? now] }, ...(window ? [{ $lt: ["$$slot.start", window[1]] }] : []),
      ] } } } } },
      { $set: { next: { $min: "$matching.start" } } },
      { $sort: { next: 1, id: 1 } },
      { $group: { _id: mine || creator ? "$id" : "$series_key", event: { $first: "$$ROOT" }, slots: { $push: "$matching" } } },
      { $set: { "event.occurrences": { $reduce: { input: "$slots", initialValue: [], in: { $setUnion: ["$$value", "$$this"] } } } } },
      { $replaceWith: "$event" }, { $sort: { next: 1, id: 1 } },
      { $skip: Math.min(10000, Math.max(0, parseInt(url.searchParams.get("offset") || "", 10) || 0)) },
      { $limit: 50 }, { $unset: ["next", "matching"] },
    ]).toArray();
    return reply(await attachSocial(db, events, uid));
  }
  if (route?.[1] === "venues" && !route[3] && method === "GET") {
    const venue = await dbVenues(db).findOne({ id: decodeURIComponent(route[2]) }, { projection: { _id: 0 } });
    if (!venue) return fail("Lieu introuvable", 404);
    const events = await dbEvents(db).find({ venue_id: venue.id, "occurrences.end": { $gt: now } }).toArray();
    for (const event of events) event.occurrences = event.occurrences.filter((slot) => slot.end > now);
    events.sort((a, b) => a.occurrences[0].start.localeCompare(b.occurrences[0].start));
    return reply({ venue, events: await attachSocial(db, events, uid) });
  }
  let body: Input = {};
  if (method === "POST" && (path === "/api/events" || route?.[3] === "rsvp")) {
    try { body = await request.json() as Input; if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error(); }
    catch { return fail("Corps JSON invalide"); }
  }
  if (path === "/api/events" && method === "POST") {
    const title = str(body.title), cityDisplay = str(body.city_display ?? body.city, 80);
    const name = str(body.venue_name), address = cleanAddress(str(body.address), cityDisplay);
    const slots = occurrences(body.occurrences);
    if (!title || !cityDisplay || !name || !Array.isArray(body.occurrences) || !slots.length || body.occurrences.length > 100 || !slots.some((slot) => slot.end > now)) return fail("Titre, ville, lieu et créneaux futurs requis");
    if (body.cover_image && !cover(body.cover_image)) return fail("Image Cloudinary invalide");
    const city = normal(cityDisplay);
    const venue = await venueFor(db, { name, address, city, coordinates: coordinates(body.coordinates), cover_image: null });
    const event: Outing = {
      id: crypto.randomUUID(), source: "user", series_key: JSON.stringify([uid, venue.id, normal(title)]),
      title, description: str(body.description, 10000), category: str(body.category, 60),
      conditions: str(body.conditions, 2000),
      cover_image: cover(body.cover_image), external_url: safeUrl(body.external_url),
      venue_id: venue.id, venue_name: name, city, city_display: cityDisplay, address, coordinates: venue.coordinates,
      occurrences: slots, creator_id: uid, interested_count: 0, going_count: 0, created_at: now, updated_at: now,
    };
    await dbEvents(db).insertOne(event);
    const [result] = await attachSocial(db, [event], uid);
    return reply(result, 201);
  }
  if (route?.[1] !== "events") return fail("Méthode non autorisée", 405);
  const id = decodeURIComponent(route[2]);
  const event = await dbEvents(db).findOne({ id });
  if (!event) return fail("Sortie introuvable", 404);
  if (route[3] === "share" && method === "POST") {
    const post = {
      id: crypto.randomUUID(), author_id: uid, author_username: viewer.username,
      author_profile_pic: viewer.profile_pic || null, author_is_verified: Boolean(viewer.is_verified),
      content: "Qui veut venir à cette sortie ?", likes_count: 0, comments_count: 0, shares_count: 0,
      media_type: null, media_url: null, created_at: now,
      outing_preview: { id: event.id, title: event.title, venue: event.venue_name, city: event.city_display },
    };
    await db.collection("posts").insertOne(post);
    return reply({ id: post.id }, 201);
  }
  if (!route[3] && method === "GET") {
    const [detail] = await attachSocial(db, [event], uid);
    const venue = await dbVenues(db).findOne({ id: event.venue_id }, { projection: { _id: 0 } });
    return reply({ ...detail, venue, participants: detail.friends.filter((p) => p.status === "going") });
  }
  if (route[3] === "rsvp" && method === "POST") {
    const status = body.status;
    if (status !== null && status !== "going" && status !== "interested") return fail("Statut invalide");
    const session = client.startSession();
    try {
      return reply(await session.withTransaction(async () => {
        const key = { event_id: id, user_id: uid };
        const old = await dbRsvps(db).findOne(key, { session });
        if (status !== (old?.status ?? null)) {
          if (status === null) await dbRsvps(db).deleteOne(key, { session });
          else await dbRsvps(db).updateOne(key, { $set: { status }, $setOnInsert: { ...key, created_at: now } }, { upsert: true, session });
          const creator = event.creator_id;
          if (status && creator && creator !== uid) {
            const allowed = await db.collection("follows").countDocuments({ status: "following", $or: [{ follower_id: uid, followed_id: creator }, { follower_id: creator, followed_id: uid }] }, { session });
            const actor = await db.collection("users").findOne({ id: uid, privacy_strict: { $ne: true }, is_minor: { $ne: true }, blocked_users: { $ne: creator }, blocked_user_ids: { $ne: creator }, "privacy_settings.blocked_users": { $ne: creator } }, { session });
            const recipient = await db.collection("users").findOne({ id: creator, blocked_users: { $ne: uid }, blocked_user_ids: { $ne: uid }, "privacy_settings.blocked_users": { $ne: uid } }, { session });
            if (allowed === 2 && actor && recipient) await db.collection("notifications").insertOne({ id: crypto.randomUUID(), user_id: creator, type: "event_rsvp", event_id: id, from_user_id: uid, from_username: actor.username, read: false, created_at: now }, { session });
          }
        }
        const interested_count = await dbRsvps(db).countDocuments({ event_id: id, status: "interested" }, { session });
        const going_count = await dbRsvps(db).countDocuments({ event_id: id, status: "going" }, { session });
        await dbEvents(db).updateOne({ id }, { $set: { interested_count, going_count } }, { session });
        return { status, interested_count, going_count };
      }));
    } finally { await session.endSession(); }
  }
  if (route[3] === "chat" && method === "POST") {
    const actor = await db.collection("users").findOne({ id: uid }, { projection: { is_minor: 1 } });
    if (actor?.is_minor) return fail("Discussion publique indisponible pour les mineurs", 403);
    const groups = db.collection("group_chats");
    const key = { outing_event_id: id };
    const group = await groups.findOneAndUpdate(key, {
      $setOnInsert: {
        id: "outing-" + id, name: event.title, avatar_url: event.cover_image,
        creator_id: event.creator_id ?? null, admin_ids: event.creator_id ? [event.creator_id] : [],
        settings: { allow_members_to_add: false, allow_members_to_send_media: true }, created_at: now,
      },
      $set: { updated_at: now }, $addToSet: { member_ids: uid },
    }, { upsert: true, returnDocument: "after" });
    if (!group) throw new Error("Event chat unavailable");
    await dbEvents(db).updateOne({ id }, { $set: { group_chat_id: group.id } });
    return reply({ group_chat_id: group.id });
  }
  return fail("Méthode non autorisée", 405);
}

const defaultCities = "Troyes,La Chapelle-Saint-Luc,Les Noës-près-Troyes,La Rivière-de-Corps,Sainte-Savine,Saint-André-les-Vergers,Saint-Julien-les-Villas,Rosières-près-Troyes,Pont-Sainte-Marie,Saint-Parres-aux-Tertres,Barberey-Saint-Sulpice,Reims";
async function refreshCity(db: Db, display: string, city: string) {
  const now = new Date();
  const key = { _id: city };
  const leaseId = crypto.randomUUID();
  try {
    await citySyncs(db).updateOne({
      ...key,
      $and: [
        { $or: [{ last_synced_at: { $exists: false } }, { last_synced_at: { $lte: new Date(+now - freshness) } }] },
        { $or: [{ lease_until: { $exists: false } }, { lease_until: { $lte: now } }] },
      ],
    }, { $set: { lease_id: leaseId, lease_until: new Date(+now + 120000) }, $setOnInsert: { city_normalized: city } }, { upsert: true });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const state = await citySyncs(db).findOne(key);
    return Boolean(state?.last_synced_at && +state.last_synced_at > +now - freshness);
  }
  try {
    await syncEvents(db, display, city);
    await citySyncs(db).updateOne({ ...key, lease_id: leaseId }, { $set: { last_synced_at: new Date() }, $unset: { lease_id: "", lease_until: "" } });
    return true;
  } catch (error) {
    console.warn("OpenAgenda city refresh failed", { type: error instanceof Error ? error.name : "Unknown" });
    await citySyncs(db).updateOne({ ...key, lease_id: leaseId }, { $unset: { lease_id: "", lease_until: "" } });
    if (await dbEvents(db).findOne({ city }, { projection: { _id: 1 } })) return true;
    throw error;
  }
}

export async function syncEvents(db: Db, configuredCities?: string, requestedCity?: string) {
  await initEvents(db);
  const now = stamp();
  const cities = [...new Set((configuredCities || defaultCities).split(",").map((city) => city.trim()).filter(Boolean))];
  const cityFilter = cities.map((city) => JSON.stringify(city)).join(",");
  let offset = 0;
  let imported = 0;
  let skipped = 0;
  // Keyset pagination stays below the provider's offset ceiling.
  let cursor: number | null = null;
  for (;;) {
    const where = requestedCity
      ? 'lastdate_end >= "' + now + '" AND search(location_city, ' + JSON.stringify(configuredCities || "") + ')'
      : 'lastdate_end >= "' + now + '" AND location_city IN (' + cityFilter + ')' + (cursor === null ? "" : " AND uid > " + cursor);
    const params = new URLSearchParams({
      where, order_by: requestedCity ? "lastdate_end ASC, uid ASC" : "uid ASC", limit: "100",
      select: "uid,title_fr,description_fr,conditions_fr,category,canonicalurl,image,location_uid,location_name,location_address,location_city,location_coordinates,timings",
    });
    const response = await fetch("https://public.opendatasoft.com/api/explore/v2.1/catalog/datasets/evenements-publics-openagenda/records?" + params, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error("OpenAgenda HTTP " + response.status);
    const { results } = await response.json() as { results: Input[] };
    if (!results.length) break;
    for (const row of results) {
      const external_uid = String(row.uid ?? "");
      const title = str(row.title_fr), cityDisplay = str(row.location_city), city = normal(cityDisplay);
      if (requestedCity && city !== requestedCity) { skipped++; continue; }
      let timings = row.timings;
      if (typeof timings === "string") {
        try { timings = JSON.parse(timings); } catch { timings = []; }
      }
      const slots = occurrences(timings);
      if (!external_uid || !title || !city || !slots.some((slot) => slot.end > now)) { skipped++; continue; }
      const name = str(row.location_name) || cityDisplay;
      const address = cleanAddress(str(row.location_address), cityDisplay);
      const locationUid = String(row.location_uid ?? "");
      const coords = coordinates(row.location_coordinates);
      const venue = await venueFor(db, {
        ...(locationUid ? { external_location_uid: locationUid } : {}),
        name, address, city, coordinates: coords, cover_image: null,
      });
      await dbEvents(db).updateOne({ external_uid }, {
        $setOnInsert: { id: crypto.randomUUID(), external_uid, source: "openagenda", created_at: now, interested_count: 0, going_count: 0 },
        $set: {
          series_key: JSON.stringify(["openagenda", venue.id, normal(title)]),
          title, description: str(row.description_fr, 10000), category: str(row.category, 60),
          conditions: str(row.conditions_fr, 2000),
          cover_image: cover(row.image), external_url: safeUrl(row.canonicalurl), source_url: safeUrl(row.canonicalurl),
          venue_id: venue.id, venue_name: name, city, city_display: cityDisplay, address,
          coordinates: coords, occurrences: slots, updated_at: now,
        },
      }, { upsert: true });
      imported++;
    }
    offset += results.length;
    if (requestedCity) break;
    const last = Number(results[results.length - 1].uid);
    if (!Number.isSafeInteger(last) || last <= (cursor ?? 0)) throw new Error("OpenAgenda pagination stalled");
    cursor = last;
    if (results.length < 100) break;
  }
  if (!requestedCity && cities.length) {
    await citySyncs(db).bulkWrite(cities.map((city) => ({
      updateOne: { filter: { _id: normal(city) }, update: { $set: { city_normalized: normal(city), last_synced_at: new Date() } }, upsert: true },
    })));
  }
  return { scanned: offset, imported, skipped };
}
