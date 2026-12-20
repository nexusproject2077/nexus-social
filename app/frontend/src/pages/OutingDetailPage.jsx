import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import axios from "axios";
import { api, button, Dates, Directions, formatAddress, OutingShell, People, RsvpButtons, useOutingData, venuePath } from "./outingUi";

const icons = { Concert: "music_note", Soirée: "nightlife", Sport: "sports_soccer", Culture: "museum", Rencontre: "groups", Marché: "storefront" };
const tones = { Concert: "#332044", Rencontre: "#352327", Sport: "#173429", Culture: "#192e47" };

export default function OutingDetailPage() {
  const { id } = useParams();
  return <OutingDetail key={id} id={id} />;
}

function OutingDetail({ id }) {
  const path = "/events/" + encodeURIComponent(id);
  const { data, error } = useOutingData(path);
  const [patch, setPatch] = useState({});
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState("");
  const [share, setShare] = useState(null);
  const navigate = useNavigate();
  const event = data && { ...data, ...patch };
  const category = Object.keys(icons).find((key) => key.toLowerCase() === event?.category?.toLowerCase()) || "Sortie";
  async function publishShare() {
    setShare({ pending: true });
    try {
      const { data: post } = await axios.post(api + path + "/share");
      setShare({ id: post.id });
    } catch { setShare({ error: "Impossible de publier la sortie." }); }
  }
  async function join() {
    setChatBusy(true);
    setChatError("");
    try {
      const { data: group } = await axios.post(api + path + "/chat");
      navigate("/messages/group/" + encodeURIComponent(group.group_chat_id));
    } catch { setChatError("Impossible de rejoindre la discussion."); }
    finally { setChatBusy(false); }
  }
  return <OutingShell>
    <Link to="/sorties" className="text-sm text-zinc-300">← Sorties</Link>
    {!event ? <p className="mt-4" role="status">{error || "Chargement…"}</p> : <div className="mt-5 space-y-5">
      {event.cover_image ? <img src={event.cover_image} alt="" className="aspect-video w-full rounded-2xl object-cover" /> :
        <div className="flex items-center justify-between rounded-2xl border border-white/10 px-5 py-5" style={{ background: `linear-gradient(115deg, ${tones[category] || "#252632"}, #080808)` }}>
          <span className="rounded-full bg-black/50 px-3 py-1 text-sm font-semibold">{event.category || category}</span>
          <span aria-hidden className="material-symbols-outlined text-3xl">{icons[category] || "event"}</span>
        </div>}
      <header>{event.cover_image && <p className="text-zinc-400">{event.category}</p>}<h1 className="text-3xl font-bold">{event.title}</h1></header>
      <Dates slots={event.occurrences} full />
      <p className="whitespace-pre-wrap">{event.description}</p>
      {event.conditions && <section><h2 className="font-semibold">Conditions d’accès</h2><p className="whitespace-pre-wrap text-zinc-300">{event.conditions}</p></section>}
      <section className="space-y-2 rounded-2xl border border-white/10 p-4">
        <h2 className="font-semibold">Lieu</h2>
        <Link className="underline" to={venuePath(event.venue_id)}>{event.venue?.name || event.venue_name}</Link>
        <p className="text-zinc-400">{formatAddress(event.venue?.address || event.address, event.city_display)}</p>
        <Directions coordinates={event.venue?.coordinates || event.coordinates} address={event.venue?.address || event.address} city={event.city_display} />
      </section>
      <RsvpButtons event={event} onChange={setPatch} />
      <section><h2 className="mb-2 font-semibold">Participants visibles</h2>
        {event.participants?.length ? <People people={event.participants} /> : <p className="text-zinc-400">Aucun participant visible.</p>}
      </section>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={Boolean(share?.pending || share?.id)} onClick={publishShare}>{share?.pending ? "Publication…" : "Partager sur mon fil"}</button>
        <button className={button} disabled={chatBusy} onClick={join}>Rejoindre la discussion de groupe</button>
        {event.source === "openagenda" && <p className="text-sm text-zinc-400">Source · <a className="text-sky-400 hover:underline" href={(event.source_url || event.external_url)?.startsWith("https://") ? event.source_url || event.external_url : "https://openagenda.com/"} target="_blank" rel="noreferrer">OpenAgenda{(event.source_url || event.external_url)?.startsWith("https://") ? " · Annonce officielle ↗" : " ↗"}</a></p>}
        {event.source !== "openagenda" && event.external_url?.startsWith("https://") && <a className={button} href={event.external_url} target="_blank" rel="noreferrer">Billetterie / Annonce officielle ↗</a>}
      </div>
      {chatError && <p role="alert">{chatError}</p>}
      {share?.error && <p role="alert">{share.error}</p>}
      {share?.id && <p role="status">Sortie publiée. <Link className="underline" to={"/post/" + encodeURIComponent(share.id)}>Voir la publication</Link></p>}
    </div>}
  </OutingShell>;
}
