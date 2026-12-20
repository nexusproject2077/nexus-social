import { hashtagPath } from "./HashtagText";
import WidgetPreferences from "./WidgetPreferences";
import ExtraSport, { extraSports } from "./ExtraSport";
import { useWidgetPreferences, sports } from "@/lib/widgetPreferences";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { API } from "@/App";
import DesktopWeather from "./DesktopWeather";
import LiveScores, { WweCard } from "./LiveScores";
import { fetchWweEvents } from "@/lib/wweClient";

const labels = { outings: "Sorties à proximité", trends: "Tendances", sports: "Scores en direct", weather: "Météo", finance: "Marchés", activity: "Mon activité" };
const dateFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" });
const eur = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 4 });

function useWidgetData(path, delay = 0) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function load() {
      try {
        const { data, status } = await axios.get(API + path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (status === 202) { timer = setTimeout(load, 3000); return; }
        setResult({ path, data });
      } catch {
        if (!controller.signal.aborted) setResult({ path, error: true });
      }
      if (delay && !controller.signal.aborted) timer = setTimeout(load, delay);
    }
    load();
    if (path.startsWith("/trending/")) window.addEventListener("nexus-post-changed", load);
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener("nexus-post-changed", load); };
  }, [path, delay]);
  return result?.path === path ? result : {};
}

function Card({ title, children }) {
  return <section className="space-y-3 rounded-2xl border border-white/10 bg-[#0a0a0a] p-4 text-sm text-zinc-100"><h2 className="text-base font-bold">{title}</h2>{children}</section>;
}
function Status({ result, empty }) {
  return <p className="text-xs text-zinc-400">{result.error ? "Données indisponibles." : result.data ? empty : "Chargement…"}</p>;
}
function Outings({ city }) {
  const result = useWidgetData("/events?city=" + encodeURIComponent(city));
  return <Card title={labels.outings}>
    <p className="text-xs text-zinc-400">{city}</p>
    {result.data?.length ? result.data.slice(0, 3).map((event) => {
      const start = event.occurrences?.map((slot) => slot.start).sort()[0];
      return <Link key={event.id} to={"/sorties/" + encodeURIComponent(event.id)} className="block border-b border-white/10 pb-2">
        <strong className="block break-words">{event.title}</strong>
        <span className="block text-xs text-zinc-400">{start && dateFormat.format(new Date(start))} · {event.venue_name}</span>
        <span className="text-xs text-zinc-400">{event.interested_count ?? 0} intéressé(s)</span>
      </Link>;
    }) : <Status result={result} empty="Aucune sortie à venir." />}
    <Link to={"/sorties?ville=" + encodeURIComponent(city)} className="text-cyan-300">Voir tout</Link>
  </Card>;
}
function Trends() {
  const result = useWidgetData("/trending/hashtags?limit=5");
  return <Card title={labels.trends}>{result.data?.trending?.length ? result.data.trending.map((item) =>
    <Link key={item.normalized || item.tag} to={hashtagPath(item.tag)} className="flex justify-between gap-2">
      <strong className="min-w-0 break-all">{item.tag}</strong><span className="shrink-0 text-zinc-400">{item.post_count}</span>
    </Link>
  ) : <Status result={result} empty="Aucune tendance récente." />}</Card>;
}
function Finance() {
  const result = useWidgetData("/finance", 60000);
  return <Card title={labels.finance}>{result.data?.assets?.length ? result.data.assets.map((asset) =>
    <div key={asset.id} className="flex justify-between gap-2"><span>{asset.name}</span><span>{asset.price_eur == null ? "—" : eur.format(asset.price_eur)}{asset.change_24h != null && <small className={asset.change_24h >= 0 ? "ml-2 text-emerald-300" : "ml-2 text-red-300"}>{asset.change_24h.toFixed(1)} %</small>}</span></div>
  ) : <Status result={result} empty="Aucun cours disponible." />}</Card>;
}
function DesktopAnalytics() {
  const result = useWidgetData("/analytics/me/stats");
  return <Card title="Analyses IA"><Link to="/profile" className="text-xs text-cyan-300">Consulter mon profil</Link>{result.error && <p className="text-xs text-zinc-400">Statistiques indisponibles.</p>}</Card>;
}
function ProfileViews() {
  const result = useWidgetData("/users/me/profile-views", 60000);
  return <Card title="Visites du profil"><strong>{result.data?.count ?? "—"}</strong></Card>;
}
function Activity() {
  const time = useWidgetData("/users/me/screen-time", 60000);
  return <Card title={labels.activity}>
    <p>Temps d’écran aujourd’hui <strong>{time.data ? Math.floor(time.data.seconds / 60) + " min" : "—"}</strong></p>
  </Card>;
}
function DesktopWwe() {
  const [result, setResult] = useState({});
  useEffect(() => {
    const controller = new AbortController();
    fetchWweEvents({ desktop: true, signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setResult({ data }); },
      () => { if (!controller.signal.aborted) setResult({ error: true }); },
    );
    return () => controller.abort();
  }, []);

  const events = result.data || [];
  const sections = [
    ["Direct et prochains shows", events.filter((event) => event.state !== "post").slice(0, 3)],
    ["Derniers shows terminés", events.filter((event) => event.state === "post").slice(0, 3)],
  ];
  return <Card title="Scores en direct · WWE">
    {events.length ? sections.map(([title, shows]) => shows.length > 0 && (
      <div key={title} className="space-y-2">
        <h3 className="text-xs font-semibold text-zinc-400">{title}</h3>
        {shows.map((event) => <WweCard key={event.id} m={event} compact />)}
      </div>
    )) : <Status result={result} empty="Aucun événement WWE disponible." />}
  </Card>;
}

function Sports({ setUser, preferences, onManage }) {
  const tabs = preferences.sportOrder.filter((id) => !preferences.sportsHidden.includes(id));
  const [selection, setSelection] = useState(null);
  const active = tabs.includes(selection) ? selection : tabs[0];
  return <div className="space-y-2">
    <div className="flex items-center justify-between gap-2"><h2 className="font-bold">Scores en direct</h2><button type="button" onClick={onManage} className="text-xs text-zinc-400 hover:text-white">Gérer les sports</button></div>
    <div className="flex gap-1 overflow-x-auto no-scrollbar">{tabs.map((id) => <button key={id} type="button" aria-pressed={active === id} className="shrink-0 whitespace-nowrap rounded-full border border-white/15 px-2 py-1 text-xs aria-pressed:bg-white aria-pressed:text-black" onClick={() => setSelection(id)}>{sports[id]}</button>)}</div>
    {active === "wwe" ? <DesktopWwe />
      : extraSports[active] ? <ExtraSport key={active} sport={active} />
      : active ? <LiveScores key={active} variant="sidebar" sidebarSport={active === "football" ? "foot" : active} setUser={setUser} />
      : <p className="text-xs text-zinc-400">Aucun sport activé.</p>}
  </div>;
}
export default function DesktopWidgets({ user, setUser }) {
  const preferences = useWidgetPreferences(user);
  const city = preferences.state.weather_city?.name?.split(",")[0] || "Troyes";
  const [editing, setEditing] = useState(null);
  const widgets = {
    outings: <Outings city={city} />, trends: <Trends />,
    sports: <Sports preferences={preferences} setUser={setUser} onManage={() => setEditing("sports")} />,
    weather: <DesktopWeather user={user} />, finance: <Finance />, screentime: <Activity />,
    profile_views: <ProfileViews />, ai_analytics: <DesktopAnalytics />,
  };
  return <div className="space-y-4">
    <button type="button" className="flex items-center gap-1 text-xs text-zinc-400" aria-expanded={!!editing} onClick={() => setEditing("widgets")}><span className="material-symbols-outlined text-base" aria-hidden="true">settings</span>Personnaliser</button>
    {editing && <WidgetPreferences preferences={preferences} initialTab={editing} onClose={() => setEditing(null)} />}
    {preferences.widgetOrder.filter((id) => widgets[id] && !preferences.widgetsHidden.includes(id)).map((id) => <div key={id}>{widgets[id]}</div>)}
  </div>;
}
