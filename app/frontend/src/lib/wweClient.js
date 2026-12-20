/**
 * WWE — le calendrier et les résultats officiels sont agrégés par le Worker Nexus.
 * Le navigateur appelle /api/wwe/events : aucune requête directe tierce,
 * donc aucune dépendance aux en-têtes CORS du fournisseur.
 *
 * MMA (UFC) reste sur ESPN — totalement séparé (sport: "mma").
 * WWE utilise sport: "wwe".
 */

import { API } from "@/App";

async function fetchEventsFromNexus({ signal, strict }) {
  try {
    const r = await fetch(`${API}/wwe/events`, {
      headers: { Accept: "application/json" },
      credentials: "include",
      signal,
    });
    if (!r.ok) throw new Error("WWE API: " + r.status);
    return await r.json();
  } catch (error) {
    if (strict) throw error;
    return null;
  }
}

function brandFromName(name = "") {
  const n = name.toUpperCase();
  if (n.includes("SMACKDOWN") || n.includes("SMACK DOWN"))
    return { brand: "SD", color: "#3b82f6" };
  if (n.includes("NXT")) return { brand: "NXT", color: "#fbbf24" };
  if (n.includes("RAW") || n.includes("MONDAY NIGHT"))
    return { brand: "RAW", color: "#e11d48" };
  if (n.includes("EVOLVE")) return { brand: "EVOLVE", color: "#a3e635" };
  // PLE / specials
  if (
    /WRESTLEMANIA|SUMMERSLAM|ROYAL RUMBLE|SURVIVOR|MONEY IN THE BANK|ELIMINATION CHAMBER|CROWN JEWEL|BAD BLOOD|FASTLANE|CLASH|HEATWAVE|HALLOWEEN|SATURDAY NIGHT/i.test(
      name,
    )
  ) {
    return { brand: "PLE", color: "#a855f7" };
  }
  return { brand: "WWE", color: "#e11d48" };
}

function stateFromTimestamp(ts, dateEvent, timeStr) {
  let start;
  if (ts) start = new Date(ts.endsWith("Z") ? ts : ts + "Z");
  else if (dateEvent)
    start = new Date(`${dateEvent}T${(timeStr || "00:00:00").slice(0, 8)}Z`);
  else return "pre";
  if (Number.isNaN(start.getTime())) return "pre";
  const now = Date.now();
  const durationMs = 3.5 * 3600 * 1000; // show ~3h30
  if (now >= start.getTime() && now <= start.getTime() + durationMs)
    return "in";
  if (now > start.getTime() + durationMs) return "post";
  return "pre";
}

function clockLabel(ts, dateEvent, timeStr, state) {
  let start;
  if (ts) start = new Date(ts.endsWith("Z") ? ts : ts + "Z");
  else if (dateEvent)
    start = new Date(`${dateEvent}T${(timeStr || "00:00:00").slice(0, 8)}Z`);
  else return "";
  if (Number.isNaN(start.getTime())) return dateEvent || "";
  if (state === "in") {
    const elapsed = Math.floor((Date.now() - start.getTime()) / 60000);
    const h = Math.floor(elapsed / 60);
    const m = elapsed % 60;
    return h > 0 ? `${h}h ${m}m` : `${m}'`;
  }
  return start.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function normalizeEvent(ev) {
  const name = ev.strEvent || ev.strFilename || "WWE";
  const { brand, color } = brandFromName(name);
  const state = ev.strStatus === "Finished" ? "post" : stateFromTimestamp(ev.strTimestamp, ev.dateEvent, ev.strTime);
  const venue = [ev.strVenue, ev.strCity, ev.strCountry]
    .filter(Boolean)
    .join(" · ");
  const cardHint =
    (ev.strDescriptionEN || "").split("\n").filter(Boolean)[0] || "";
  return {
    id: String(ev.idEvent || name),
    sport: "wwe",
    event: name,
    brand,
    brand_color: color,
    f1: { name: brand, avatar: null, winner: false },
    f2: { name: cardHint.slice(0, 40) || "WWE", avatar: null, winner: false },
    state,
    round: null,
    clock: clockLabel(ev.strTimestamp, ev.dateEvent, ev.strTime, state),
    method: venue,
    winner: null,
    detail: cardHint || venue || name,
    date: ev.strTimestamp || `${ev.dateEvent}T${ev.strTime || "00:00:00"}Z`,
    venue: venue || "",
    is_ple: brand === "PLE",
    poster: ev.strPoster || ev.strThumb || null,
    badge: ev.strLeagueBadge || null,
    description: ev.strDescriptionEN || "",
  };
}

/**
 * Récupère les prochains shows et les résultats WWE récents.
 */
export async function fetchWweEvents({ desktop = false, signal } = {}) {
  const data = await fetchEventsFromNexus({ signal, strict: desktop });
  const raw = (data && data.events) || [];

  const seen = new Set();
  const out = [];
  for (const ev of raw) {
    if (!ev || !ev.idEvent || seen.has(ev.idEvent)) continue;
    seen.add(ev.idEvent);
    out.push(normalizeEvent(ev));
  }

  // Garder les shows en direct, à venir et les résultats des deux dernières semaines.
  const now = Date.now();
  const filtered = out.filter((m) => {
    if (m.state === "in") return true;
    const t = new Date(m.date).getTime();
    if (Number.isNaN(t)) return m.state === "pre";
    if (m.state === "pre") return t - now < 60 * 24 * 3600 * 1000; // 60 jours
    return now - t < 14 * 24 * 3600 * 1000;
  });

  const order = { in: 0, pre: 1, post: 2 };
  filtered.sort(
    (a, b) =>
      (order[a.state] ?? 3) - (order[b.state] ?? 3) ||
      new Date(a.date) - new Date(b.date),
  );

  if (desktop) {
    const upcoming = filtered.filter((event) => event.state !== "post");
    const recent = out.filter((event) => event.state === "post")
      .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    return [...upcoming.slice(0, 3), ...recent.slice(0, 3)];
  }

  const upcoming = filtered.filter((event) => event.state !== "post");
  const recent = filtered.filter((event) => event.state === "post").reverse();
  return [...upcoming.slice(0, 8), ...recent.slice(0, 4)];
}

/** @deprecated alias */
export function buildWweSchedule() {
  return [];
}
