import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import axios from "axios";
import { api, button, categories, EventCard, field, OutingShell } from "./outingUi";

const presets = [["tonight", "Ce soir"], ["tomorrow", "Demain"], ["weekend", "Ce week-end"], ["", "Toutes les dates"]];

export default function OutingsPage() {
  const [params] = useSearchParams();
  const initialCity = params.get("ville")?.trim().slice(0, 80) || "Troyes";
  const [city, setCity] = useState(initialCity);
  const [cityInput, setCityInput] = useState(initialCity);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [date, setDate] = useState("");
  const [preset, setPreset] = useState("");
  const [mine, setMine] = useState(false);
  const [offset, setOffset] = useState(0);
  const [events, setEvents] = useState([]);
  const [status, setStatus] = useState("loading");
  const [filtersOpen, setFiltersOpen] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");
    let timer;
    let polls = 0;
    function load() {
      axios.get(api + "/events", { signal: controller.signal, params: mine ? { mine: 1, offset } : { city, q: query, category, date, date_preset: preset, offset } })
        .then(({ data, status: httpStatus }) => {
          if (controller.signal.aborted) return;
          if (httpStatus === 202) {
            if (++polls <= 45) timer = setTimeout(load, 2000);
            else setStatus("error");
            return;
          }
          setEvents(data);
          setStatus("ready");
        })
        .catch(() => { if (!controller.signal.aborted) setStatus("error"); });
    }
    timer = setTimeout(load, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [city, query, category, date, preset, mine, offset]);
  const change = (setter, value) => { setOffset(0); setter(value); };
  const selectCity = (value) => { setCityInput(value); change(setCity, value.trim()); };
  return <OutingShell>
    <Link to="/search" className="text-sm text-zinc-300">← Recherche</Link>
    <header className="my-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-bold">Sorties</h1>
      <Link className={button + " bg-white text-black"} to={"/sorties/creer?ville=" + encodeURIComponent(city)}>+ Créer une sortie</Link>
    </header>
    <button className={button} aria-pressed={mine} onClick={() => change(setMine, !mine)}>Mes sorties</button>
    {!mine && <>
      <div className="my-4 flex flex-wrap gap-2">{presets.map(([value, label]) => <button key={value} className={button} aria-pressed={!date && preset === value} onClick={() => { setDate(""); change(setPreset, value); }}>{label}</button>)}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <form onSubmit={(e) => { e.preventDefault(); selectCity(cityInput); }}>
          <label htmlFor="outing-city">Ville</label>
          <div className="flex items-center gap-2">
            <input id="outing-city" className={field} value={cityInput} maxLength={80} onChange={(e) => setCityInput(e.target.value)} />
            <button type="submit" className={button}>Rechercher</button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {["Troyes", "Reims", "Paris", "Lyon"].map((name) => <button key={name} type="button" className={button} aria-pressed={city.toLowerCase() === name.toLowerCase()} onClick={() => selectCity(name)}>{name}</button>)}
          </div>
        </form>
        <button type="button" className={button + " justify-self-start sm:hidden"} aria-expanded={filtersOpen} aria-controls="outing-advanced-filters" onClick={() => setFiltersOpen((open) => !open)}>Plus de filtres</button>
        <div id="outing-advanced-filters" className={`${filtersOpen ? "grid" : "hidden"} gap-3 sm:grid sm:grid-cols-3 sm:col-span-2`}>
        <label>Recherche<input className={field} type="search" value={query} onChange={(e) => change(setQuery, e.target.value)} /></label>
        <label>Date<input className={field} type="date" value={date} onChange={(e) => { setPreset(""); change(setDate, e.target.value); }} /></label>
        <label>Catégorie<select className={field} value={category} onChange={(e) => change(setCategory, e.target.value)}><option value="">Toutes</option>{categories.map((name) => <option key={name}>{name}</option>)}</select></label>
        </div>
      </div>
    </>}
    <section className="mt-6 space-y-3" aria-live="polite">
      {status === "loading" && <p>{!mine && city ? `Recherche des sorties à ${city}…` : "Chargement des sorties…"}</p>}
      {status === "error" && <p role="alert">Impossible de charger les sorties.</p>}
      {status === "ready" && !events.length && <p>Aucune sortie à afficher.</p>}
      {status === "ready" && events.map((event) => <EventCard key={event.id} event={event} onChange={(patch) => setEvents((rows) => mine && patch.rsvp_status === null ? rows.filter((item) => item.id !== event.id) : rows.map((item) => item.id === event.id ? { ...item, ...patch } : item))} />)}
      {status === "ready" && <div className="flex gap-2">{offset > 0 && <button className={button} onClick={() => setOffset(offset - 50)}>Précédent</button>}{events.length === 50 && <button className={button} onClick={() => setOffset(offset + 50)}>Suivant</button>}</div>}
    </section>
  </OutingShell>;
}
