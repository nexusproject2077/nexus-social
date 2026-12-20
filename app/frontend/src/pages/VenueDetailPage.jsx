import { Link, useParams } from "react-router-dom";
import { Directions, EventCard, formatAddress, OutingShell, useOutingData } from "./outingUi";

export default function VenueDetailPage() {
  const { id } = useParams();
  const { data, error } = useOutingData("/venues/" + encodeURIComponent(id));
  return <OutingShell>
    <Link to="/sorties" className="text-sm text-zinc-300">← Sorties</Link>
    {!data ? <p className="mt-4" role="status">{error || "Chargement…"}</p> : <div className="mt-5 space-y-4">
      <h1 className="text-3xl font-bold">{data.venue.name}</h1>
      <p className="text-zinc-300">{formatAddress(data.venue.address, data.events[0]?.city_display || data.venue.city)}</p>
      <Directions {...data.venue} />
      <h2 className="text-xl font-semibold">Programmation à venir</h2>
      {data.events.length ? data.events.map((event) => <EventCard key={event.id} event={event} />) : <p>Aucune sortie programmée.</p>}
    </div>}
  </OutingShell>;
}
