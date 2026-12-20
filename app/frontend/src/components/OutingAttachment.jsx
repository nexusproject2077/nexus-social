import { Link } from "react-router-dom";
import { Ticket } from "lucide-react";

export function outingDate(event) {
  const date = new Date(event.date || event.occurrences?.[0]?.start);
  return Number.isFinite(+date) ? date.toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "";
}

export default function OutingAttachment({ event, newTab = false }) {
  if (!event?.id) return null;
  return <Link to={"/sorties/" + encodeURIComponent(event.id)} target={newTab ? "_blank" : undefined} rel={newTab ? "noopener" : undefined} onClick={(e) => e.stopPropagation()} className="my-2 flex min-w-0 items-start gap-3 rounded-2xl border border-white/15 bg-zinc-900/60 p-3 text-left hover:bg-zinc-800">
    <Ticket aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-cyan-300" />
    <span className="min-w-0 space-y-1">
      {event.category && <span className="inline-block rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold">{event.category}</span>}
      <strong className="block break-words text-sm text-white">{event.title}</strong>
      <span className="block break-words text-xs text-zinc-300">{[outingDate(event), event.venue || event.venue_name || event.city].filter(Boolean).join(" · ")}</span>
    </span>
  </Link>;
}
