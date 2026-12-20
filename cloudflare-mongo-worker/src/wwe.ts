import type { Db } from "mongodb";

const origin = "https://www.wwe.com";
const hour = 3600000;
const freshFor = 3 * hour;
const episodePaths = ["raw", "smackdown", "wwenxt", "survivor-series"];

type WweEvent = {
  idEvent: string;
  strEvent: string;
  strTimestamp: string;
  strVenue: string;
  strCity: string;
  strStatus: "Scheduled" | "Live" | "Finished";
  strDescriptionEN?: string;
  strResultUrl?: string;
};

type Cache = { _id: string; events: WweEvent[]; fetchedAt: Date; expiresAt: Date };

function clean(value = "") {
  const entities: Record<string, string> = { amp: "&", quot: '"', apos: "'", nbsp: " ", rsquo: "’", ndash: "–" };
  return value.replace(/<[^>]*>/g, "").replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (!entity.startsWith("#")) return entities[entity] ?? whole;
    const point = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  }).replace(/\s+/g, " ").trim();
}

async function getPage(path: string) {
  const response = await fetch(origin + path, {
    headers: { Accept: "text/html", "User-Agent": "NexusSocial/1.0 (WWE event calendar)" },
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error("WWE source HTTP " + response.status);
  return response.text();
}

export function parseCalendar(html: string): WweEvent[] {
  const events: WweEvent[] = [];
  for (const [row] of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)) {
    const regular = row.match(/events-search-results--title"[^>]*>\s*<a href="\/event\/([\w-]+)"[^>]*>([\s\S]*?)<\/a>/);
    const path = regular?.[1] ?? row.match(/href="\/event\/([\w-]+)\s*"[^>]*>\s*<img[^>]*information-icon/)?.[1];
    if (!path) continue;
    const pathWithoutSequence = path.replace(/-\d+$/, "");
    const label = pathWithoutSequence.replace(/-/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
    const title = clean(regular?.[2] || label);
    const name = /monday-night-raw/.test(path) && !/\braw\b/i.test(title) ? "Raw · " + title : title;
    const time = row.match(/<time datetime="([^"]+)"[^>]*>[^<]*<\/time>\s*\|\s*([^<]*)/);
    const start = Date.parse(time?.[1] ?? "");
    if (!name || !Number.isFinite(start) || !/raw|smackdown|nxt|wrestle|worlds collide|rumble|survivor|summerslam|classic|elimination|money in the bank|main event|backlash|crown jewel/i.test(label)) continue;
    const city = row.match(/events-search-results--venue"\s*>\s*<p>([^<]*)/)?.[1]
      ?? row.match(/event-breaker--meta-location">([^<]*)/)?.[1];
    events.push({ idEvent: pathWithoutSequence + "-" + start, strEvent: name, strTimestamp: new Date(start).toISOString(),
      strVenue: clean(time?.[2]), strCity: clean(city), strStatus: "Scheduled" });
  }
  return [...new Map(events.reverse().map((event) => [event.idEvent, event])).values()]
    .sort((a, b) => a.strTimestamp.localeCompare(b.strTimestamp));
}

export function parseEpisode(html: string): WweEvent | null {
  const episode = html.match(/href="(\/shows\/[\w/-]+)">\s*([^<]+?)\s+Results\s+for\s+<time datetime="([^"]+)"/i);
  if (!episode) return null;
  const [, path, name, timestamp] = episode;
  const start = Date.parse(timestamp);
  if (!Number.isFinite(start)) return null;
  return { idEvent: path, strEvent: clean(name), strTimestamp: new Date(start).toISOString(),
    strVenue: "", strCity: "", strStatus: "Finished", strResultUrl: origin + path };
}

async function loadEpisode(brand: string) {
  const html = await getPage("/shows/" + brand);
  const event = parseEpisode(html);
  if (!event) throw new Error("WWE result missing: " + brand);
  const path = event.idEvent;
  const resultsPath = html.includes('href="' + path + '/results"') ? path + "/results" : path;
  try {
    const result = await getPage(resultsPath);
    event.strResultUrl = origin + resultsPath;
    event.strDescriptionEN = clean(result.match(/<meta (?:name="description"|property="og:description") content="([^"]*)"/)?.[1]).slice(0, 150);
    event.strVenue = clean(result.match(/(?:field--name-field-venue[^>]*>|class="episode__venue"[^>]*>)\s*([^<]+)/)?.[1]);
  } catch (error) {
    console.warn("WWE result detail unavailable", brand, error);
  }
  return event;
}

async function refresh(db: Db, previous: WweEvent[]) {
  const [calendar, ...results] = await Promise.allSettled([
    getPage("/events").then(parseCalendar), ...episodePaths.map(loadEpisode),
  ]);
  if (calendar.status !== "fulfilled" || !calendar.value.length) throw new Error("WWE calendar unavailable");
  const resultsById = new Map(previous.filter((event) => event.strStatus === "Finished").map((event) => [event.idEvent, event]));
  for (const result of results) {
    if (result.status === "fulfilled") resultsById.set(result.value.idEvent, result.value);
    else console.warn("WWE result unavailable", result.reason);
  }
  const now = new Date();
  const recent = [...resultsById.values()].filter((event) => +now - Date.parse(event.strTimestamp) < 21 * 24 * hour)
    .sort((a, b) => b.strTimestamp.localeCompare(a.strTimestamp)).slice(0, 12);
  const events = [...calendar.value, ...recent];
  const collection = db.collection<Cache>("wwe_cache");
  await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await collection.updateOne({ _id: "official" }, {
    $set: { events, fetchedAt: now, expiresAt: new Date(+now + 7 * 24 * hour) },
  }, { upsert: true });
  return events;
}

export async function wweEvents(db: Db) {
  const collection = db.collection<Cache>("wwe_cache");
  const cached = await collection.findOne({ _id: "official" });
  const now = Date.now();
  let events = cached?.events ?? [];
  let cache = "fresh";
  if (!cached || now - +cached.fetchedAt >= freshFor) {
    // The short Mongo lease prevents simultaneous requests in different isolates
    // from refreshing the same external pages.
    const lease = await db.collection<{ _id: string; retryAt: Date }>("wwe_cache_leases").findOneAndUpdate(
      { _id: "official" },
      [{ $set: { retryAt: { $cond: [{ $lte: [{ $ifNull: ["$retryAt", new Date(0)] }, new Date(now)] }, new Date(now + 120000), "$retryAt"] } } }],
      { upsert: true, returnDocument: "before" },
    ).catch((error: unknown) => {
      if ((error as { code?: number }).code === 11000) return { retryAt: new Date(now + 120000) };
      throw error;
    });
    cache = "stale";
    if (!lease || +lease.retryAt <= now) {
      try {
        events = await refresh(db, events);
        cache = "refreshed";
      } catch (error) {
        console.warn("WWE feed refresh failed", error);
      }
    }
  }
  return {
    cache,
    events: events.flatMap((event) => {
      if (event.strStatus === "Finished") return [event];
      const elapsed = now - Date.parse(event.strTimestamp);
      if (elapsed < 0) return [event];
      if (elapsed <= 3.5 * hour) return [{ ...event, strStatus: "Live" as const }];
      return [];
    }),
  };
}
