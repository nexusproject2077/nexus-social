import { useEffect, useMemo, useState } from "react";
import { fetchFootballTeamOverview, localizeLeagueName } from "@/lib/espnClient";

const ACCENT = "#4ade80";

const kickoff = (date) => {
  const d = new Date(date || "");
  if (Number.isNaN(d.getTime())) return "Date à confirmer";
  return d.toLocaleString("fr-FR", { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

const TeamLogo = ({ src, name, size = 42 }) => src
  ? <img src={src} alt="" className="object-contain flex-shrink-0" style={{ width: size, height: size }} loading="lazy" />
  : <span className="flex items-center justify-center rounded-full font-black flex-shrink-0" style={{ width: size, height: size, background: "#202733", color: "#dbeafe" }}>{String(name || "?").slice(0, 1)}</span>;

function MatchRow({ match, team }) {
  const ownHome = String(match.home_id) === String(team.id);
  const ownScore = ownHome ? match.home_score : match.away_score;
  const otherScore = ownHome ? match.away_score : match.home_score;
  const finished = match.state === "post";
  const won = finished && ownScore != null && otherScore != null && Number(ownScore) > Number(otherScore);
  const lost = finished && ownScore != null && otherScore != null && Number(ownScore) < Number(otherScore);
  return <article className="min-w-0 rounded-2xl p-3" style={{ background: "#0d0d0d", border: "1px solid rgba(255,255,255,.08)" }}>
    <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-semibold" style={{ color: match.state === "in" ? ACCENT : "#a1a1aa" }}>
      <span className="truncate">{match.league}</span><span className="whitespace-nowrap">{match.state === "in" ? `Direct · ${match.clock || ""}` : finished ? "Terminé" : `À venir · ${kickoff(match.date)}`}</span>
    </div>
    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
      <span className="flex min-w-0 items-center gap-2 font-bold text-sm text-white"><TeamLogo src={match.home_logo} name={match.home} size={25} /><span className="truncate">{match.home}</span></span>
      <span className="text-center font-black text-base text-white">{finished || match.state === "in" ? `${match.home_score ?? "–"} – ${match.away_score ?? "–"}` : "vs"}</span>
      <span className="flex min-w-0 items-center justify-end gap-2 font-semibold text-sm text-white"><span className="truncate text-right">{match.away}</span><TeamLogo src={match.away_logo} name={match.away} size={25} /></span>
    </div>
    {finished && <span className="mt-2 inline-block rounded-full px-2 py-0.5 text-[10px] font-black" style={{ color: won ? "#86efac" : lost ? "#fca5a5" : "#fde68a", background: won ? "#14532d55" : lost ? "#7f1d1d55" : "#713f1255" }}>{won ? "VICTOIRE" : lost ? "DÉFAITE" : "NUL"}</span>}
  </article>;
}

function Standings({ rows, team, compact = false }) {
  const shown = compact ? rows.filter((row) => Number(row.rank) <= 4 || String(row.id) === String(team.id)).slice(0, 5) : rows;
  if (!shown.length) return <p className="py-8 text-center text-sm" style={{ color: "#a1a1aa" }}>Classement indisponible pour cette compétition.</p>;
  return <div className="overflow-auto no-scrollbar">
    <div className="min-w-[510px] divide-y" style={{ borderColor: "rgba(255,255,255,.07)" }}>
      <div className="grid grid-cols-[28px_minmax(175px,1fr)_repeat(6,34px)] gap-1 px-2 py-2 text-[10px] font-black uppercase" style={{ color: "#8b8b96" }}><span>#</span><span>Club</span><span className="text-center">MJ</span><span className="text-center">V</span><span className="text-center">N</span><span className="text-center">D</span><span className="text-center">DB</span><span className="text-center">Pts</span></div>
      {shown.map((row) => { const isTeam = String(row.id) === String(team.id); return <div key={row.id || row.name} className="grid grid-cols-[28px_minmax(175px,1fr)_repeat(6,34px)] items-center gap-1 px-2 py-2.5 text-xs" style={{ background: isTeam ? "#4ade8016" : "transparent" }}><span className="text-center font-black" style={{ color: isTeam ? ACCENT : "#d4d4d8" }}>{row.rank}</span><span className="flex min-w-0 items-center gap-2"><TeamLogo src={row.logo} name={row.name} size={23} /><span className="truncate font-bold text-white">{row.name}</span></span><span className="text-center">{row.played}</span><span className="text-center">{row.wins}</span><span className="text-center">{row.draws}</span><span className="text-center">{row.losses}</span><span className="text-center">{row.goalDifference}</span><span className="text-center font-black" style={{ color: isTeam ? ACCENT : "#fff" }}>{row.points}</span></div>; })}
    </div>
  </div>;
}

export default function FootballTeamCenter({ team, onClose, favorite, onToggleFavorite }) {
  const [tab, setTab] = useState("overview");
  const [competition, setCompetition] = useState(team.league_slug);
  const [data, setData] = useState({ matches: [], standings: [], competitions: [team.league_slug] });
  const [competitions, setCompetitions] = useState([team.league_slug]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchFootballTeamOverview({ ...team, league_slug: competition }).then((next) => { if (active) { setData(next); setCompetitions((current) => [...new Set([team.league_slug, ...current, ...(next.competitions || [])])]); } }).finally(() => { if (active) setLoading(false); });
    const escape = (event) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", escape);
    return () => { active = false; window.removeEventListener("keydown", escape); };
  }, [team, competition, onClose]);
  useEffect(() => { setCompetition(team.league_slug); setCompetitions([team.league_slug]); }, [team.id, team.league_slug]);
  const chronological = useMemo(() => data.matches || [], [data.matches]);
  const recent = useMemo(() => chronological.filter((m) => m.state === "post").slice(-3).reverse(), [chronological]);
  const upcoming = useMemo(() => chronological.filter((m) => m.state !== "post").slice(0, 3), [chronological]);
  const tabs = [["overview", "Aperçu"], ["matches", "Matchs"], ["standings", "Classement"], ["team", "Équipe"]];
  return <div className="fixed inset-0 z-[90] overflow-y-auto bg-black/90 p-0 sm:p-6" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <main className="mx-auto min-h-full w-full max-w-6xl bg-[#080808] px-4 pb-8 pt-[max(1rem,env(safe-area-inset-top))] sm:min-h-0 sm:rounded-3xl sm:border sm:border-white/10 sm:p-6">
      <header className="flex items-start gap-3 border-b border-white/10 pb-4"><TeamLogo src={team.logo} name={team.name} size={58} /><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><h1 className="truncate text-xl font-black text-white sm:text-2xl">{team.name}</h1>{team.verified && <span className="material-symbols-outlined text-base" style={{ color: "#60a5fa", fontVariationSettings: "'FILL' 1" }} title="Équipe certifiée">verified</span>}</div><p className="mt-1 text-sm" style={{ color: "#a1a1aa" }}>{localizeLeagueName(team.league_slug, team.league || "Compétition")}</p></div><button onClick={onToggleFavorite} aria-label="Favori" className="material-symbols-outlined rounded-xl p-2 text-xl" style={{ color: favorite ? "#facc15" : "#d4d4d8", background: "#ffffff0a", fontVariationSettings: `'FILL' ${favorite ? 1 : 0}` }}>star</button><button onClick={onClose} aria-label="Fermer" className="material-symbols-outlined rounded-xl p-2 text-xl text-white" style={{ background: "#ffffff0a" }}>close</button></header>
      <nav className="mt-4 flex gap-2 overflow-x-auto no-scrollbar pb-1">{tabs.map(([key, label]) => <button key={key} onClick={() => setTab(key)} className="flex-shrink-0 rounded-full px-4 py-2 text-sm font-bold" style={{ background: tab === key ? "#fff" : "#ffffff12", color: tab === key ? "#050505" : "#e4e4e7" }}>{label}</button>)}</nav>
      {loading ? <p className="py-16 text-center text-sm" style={{ color: "#a1a1aa" }}>Chargement de la fiche équipe…</p> : <section className="mt-5">{tab === "overview" && <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(360px,1fr)]"><div className="rounded-3xl border border-white/10 p-4"><h2 className="mb-3 font-black text-white">Matchs</h2><div className="grid gap-3 sm:grid-cols-2">{[...upcoming, ...recent].length ? [...upcoming, ...recent].map((match) => <MatchRow key={`${match.id}-${match.date}`} match={match} team={{ ...team, league_slug: competition }} />) : <p className="py-8 text-sm" style={{ color: "#a1a1aa" }}>Aucun match disponible pour cette équipe.</p>}</div></div><aside className="rounded-3xl border border-white/10 p-4"><h2 className="mb-3 font-black text-white">Classement</h2><Standings rows={data.standings} team={team} compact /></aside></div>}{tab === "matches" && <div className="rounded-3xl border border-white/10 p-4"><h2 className="mb-3 font-black text-white">Tous les matchs</h2><div className="grid gap-3 md:grid-cols-2">{chronological.length ? chronological.map((match) => <MatchRow key={`${match.id}-${match.date}`} match={match} team={{ ...team, league_slug: competition }} />) : <p className="py-8 text-sm" style={{ color: "#a1a1aa" }}>Le calendrier n’est pas encore fourni par la source.</p>}</div></div>}{tab === "standings" && <div className="rounded-3xl border border-white/10 p-4"><h2 className="mb-3 font-black text-white">Classement</h2><Standings rows={data.standings} team={team} /></div>}{tab === "team" && <div className="rounded-3xl border border-white/10 p-5"><div className="flex items-center gap-4"><TeamLogo src={team.logo} name={team.name} size={72} /><div><h2 className="text-xl font-black text-white">{team.name}</h2><p className="mt-1 text-sm" style={{ color: "#a1a1aa" }}>{localizeLeagueName(competition, team.league || "Compétition")}</p>{team.verified && <p className="mt-2 flex items-center gap-1 text-xs font-bold" style={{ color: "#60a5fa" }}><span className="material-symbols-outlined text-sm">verified</span>Équipe certifiée</p>}</div></div><p className="mt-6 text-sm leading-6" style={{ color: "#a1a1aa" }}>Les résultats, le calendrier et le classement sont actualisés automatiquement depuis la source sportive. L’effectif détaillé s’affichera lorsqu’il sera fourni de façon fiable par cette source.</p></div>}</section>}
      {competitions.length > 1 && <div className="sticky bottom-0 mt-5 flex items-center gap-2 border-t border-white/10 bg-[#080808]/95 py-3 backdrop-blur"><span className="text-xs font-bold text-slate-400">Compétition</span>{competitions.map((slug) => <button key={slug} onClick={() => setCompetition(slug)} className="rounded-full px-3 py-2 text-xs font-bold" style={{ background: competition === slug ? "#fff" : "#ffffff12", color: competition === slug ? "#050505" : "#fff" }}>{localizeLeagueName(slug, slug === "uefa.champions" ? "Ligue des Champions" : slug)}</button>)}</div>}
    </main>
  </div>;
}
