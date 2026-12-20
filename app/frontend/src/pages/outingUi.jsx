import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import UserAvatar from "../components/UserAvatar";

export const api = (process.env.REACT_APP_BACKEND_URL || "https://nexus-social-api-ts.merickoken54.workers.dev").replace(/\/+$/, "") + "/api";
export const categories = ["Concert", "Soirée", "Sport", "Culture", "Rencontre", "Marché", "Autre"];
export const field = "block w-full min-w-0 rounded-xl border border-white/20 bg-zinc-950 p-3 text-white";
export const button = "inline-flex rounded-full border border-white/20 px-4 py-2 text-sm font-semibold aria-pressed:bg-white aria-pressed:text-black disabled:opacity-50";
export const eventPath = (id) => "/sorties/" + encodeURIComponent(id);
export const venuePath = (id) => "/lieux/" + encodeURIComponent(id);
const format = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" });

export function OutingShell({ children }) {
  return <main className="mx-auto min-h-screen max-w-3xl bg-black text-white" style={{ colorScheme: "dark", padding: "calc(1rem + var(--nexus-safe-top)) calc(1rem + var(--nexus-safe-right)) calc(2rem + var(--nexus-safe-bottom)) calc(1rem + var(--nexus-safe-left))" }}>{children}</main>;
}
export function useOutingData(path) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    axios.get(api + path, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setResult({ path, data });
    }).catch(() => { if (!controller.signal.aborted) setResult({ path, error: "Impossible de charger cette page." }); });
    return () => controller.abort();
  }, [path]);
  return result?.path === path ? result : {};
}
export function Dates({ slots = [], full = false }) {
  const sorted = [...slots].sort((a, b) => a.start.localeCompare(b.start));
  return <ul className="flex flex-wrap gap-2">{(full ? sorted : sorted.slice(0, 4)).map(({ start, end }) =>
    <li key={start + end} className="rounded-full bg-white/10 px-3 py-1 text-sm"><time dateTime={start}>{format.format(new Date(start))}</time>{full && <> → <time dateTime={end}>{format.format(new Date(end))}</time></>}</li>
  )}{!full && sorted.length > 4 && <li className="px-2 py-1 text-sm">+{sorted.length - 4}</li>}</ul>;
}
export function People({ people = [] }) {
  return <ul className="flex flex-wrap gap-3">{people.map((person) => <li key={person.id}><Link to={"/profil/" + encodeURIComponent(person.id)} className="flex items-center gap-2 text-sm">
    <UserAvatar src={person.profile_pic} name={person.username} className="h-7 w-7 text-xs" />
    {person.username} <span className="text-zinc-400">· {person.status === "going" ? "J’y vais" : "Intéressé"}</span>
  </Link></li>)}</ul>;
}
export function RsvpButtons({ event, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function save(status) {
    setBusy(true);
    setError(false);
    try {
      const { data } = await axios.post(api + "/events/" + encodeURIComponent(event.id) + "/rsvp", { status: event.rsvp_status === status ? null : status });
      onChange({ ...data, rsvp_status: data.status });
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <div className="flex flex-wrap gap-2">
    <button className={button} disabled={busy} aria-pressed={event.rsvp_status === "interested"} onClick={() => save("interested")}>Ça m’intéresse ({event.interested_count})</button>
    <button className={button} disabled={busy} aria-pressed={event.rsvp_status === "going"} onClick={() => save("going")}>J’y vais ({event.going_count})</button>
    {error && <p role="alert" className="w-full text-red-300">Impossible d’enregistrer ta réponse.</p>}
  </div>;
}
export function EventCard({ event, onChange }) {
  return <article className="space-y-3 rounded-2xl border border-white/10 p-4">
    <h2 className="text-lg font-semibold"><Link to={eventPath(event.id)}>{event.title}</Link></h2>
    {event.venue_id && <Link className="text-sm text-zinc-300 underline" to={venuePath(event.venue_id)}>{event.venue_name}</Link>}
    <Dates slots={event.occurrences} />
    <People people={event.friends} />
    {onChange && <RsvpButtons event={event} onChange={onChange} />}
  </article>;
}
export function formatAddress(address, city) {
  const normalize = (value) => value.normalize("NFD").replace(/\p{M}|['’]/gu, "").toLowerCase().trim();
  const parts = (address || "").split(",").map((part) => part.trim()).filter(Boolean);
  let hasCity = false;
  const unique = parts.filter((part) => {
    if (!city || normalize(part.replace(/^\d{5}\s+/, "")) !== normalize(city)) return true;
    if (hasCity) return false;
    hasCity = true;
    return true;
  });
  if (city && !hasCity) unique.push(city);
  return unique.join(", ");
}
export function Directions({ coordinates, address, city }) {
  const query = coordinates ? coordinates.lat + "," + coordinates.lng : formatAddress(address, city);
  if (!query) return null;
  return <a className={button} href={"https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(query)} target="_blank" rel="noreferrer">Ouvrir dans Google Maps ↗</a>;
}
