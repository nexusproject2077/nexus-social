import { useEffect, useState } from "react";
import axios from "axios";
import { API } from "@/App";
import { formatKickoff } from "./LiveScores";

export const extraSports = {
  nba: [["nba", "NBA"]], f1: [["f1", "Formule 1"]],
  tennis: [["atp", "ATP"], ["wta", "WTA"]],
  rugby: [["top14", "Top 14"], ["sixnations", "Six Nations"], ["championscup", "Champions Cup"]],
  nhl: [["nhl", "NHL"]], nfl: [["nfl", "NFL"]],
};

function rows(data, key, label) {
  return (data.events || []).flatMap((event) => {
    const games = event.groupings?.flatMap((group) => group.competitions || []) || event.competitions || [];
    const selected = key === "f1" ? games.filter((game) => game.type?.abbreviation === "Race" || game.type?.id === "5") : games;
    return (selected.length ? selected : [event]).map((game) => {
      const entries = [...(game.competitors || [])].sort((a, b) => Number(b.homeAway === "home") - Number(a.homeAway === "home"));
      const name = (entry) => entry.team?.shortDisplayName || entry.athlete?.displayName || entry.displayName;
      const names = entries.map(name).filter(Boolean);
      const score = (entry) => typeof entry.score === "object" ? entry.score?.displayValue ?? entry.score?.value : entry.score;
      const state = game.status?.type?.state || event.status?.type?.state;
      const date = game.date || event.date;
      return {
        id: key + "-" + game.id, title: entries.length === 2 && names.length === 2 ? names.join(" · ") : event.name,
        date, state, label,
        detail: entries.length === 2 && state !== "pre" && entries.every((entry) => score(entry) != null)
          ? entries.map(score).join(" – ")
          : key === "f1" && state === "post" ? name(entries.find((entry) => entry.order === 1 || entry.winner) || {}) : "",
      };
    });
  }).slice(0, 8);
}

export default function ExtraSport({ sport, compact }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function load() {
      const feeds = await Promise.allSettled(extraSports[sport].map(async ([key, label]) => {
        const { data } = await axios.get(API + "/sports/data", { params: { resource: "scoreboard", league: key }, signal: controller.signal });
        return rows(data, key, label);
      }));
      if (controller.signal.aborted) return;
      const items = feeds.flatMap((feed) => feed.status === "fulfilled" ? feed.value : []);
      const priority = { in: 0, pre: 1, post: 2 };
      items.sort((a,b) => (priority[a.state] ?? 3) - (priority[b.state] ?? 3));
      setResult({ items, failed: feeds.every((feed) => feed.status === "rejected") });
      timer = setTimeout(load, 60000);
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [sport]);

  if (!result?.items.length) return <p className="p-2 text-xs text-zinc-400">{!result ? "Chargement…" : result.failed ? "Scores indisponibles." : "Aucun événement disponible."}</p>;
  return <div className={compact ? "flex min-h-0 flex-1 snap-x gap-2 overflow-x-auto pr-4 no-scrollbar" : "space-y-2"}>
    {result.items.map((item) => <article key={item.id} className={`flex flex-col justify-between gap-1 rounded-2xl border border-white/10 bg-[#0a0a0a] p-3 ${compact ? "w-[178px] shrink-0 snap-start" : ""}`}>
      <p className="flex items-center justify-between gap-2 text-[10px] font-semibold text-zinc-400"><span>{item.label}</span><span className={item.state === "in" ? "text-green-400" : ""}>{item.state === "in" ? "DIRECT" : item.state === "post" ? "Terminé" : formatKickoff(item.date)}</span></p>
      <p className="line-clamp-2 text-xs font-bold text-white">{item.title}</p>
      {item.detail && <p className="text-xs font-bold text-zinc-300">{item.detail}</p>}
    </article>)}
  </div>;
}
