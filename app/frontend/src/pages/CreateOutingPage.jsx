import { uploadImage } from "@/lib/uploadImage";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";
import { api, button, categories, eventPath, field, OutingShell } from "./outingUi";


export default function CreateOutingPage() {
  const [params] = useSearchParams();
  const [slots, setSlots] = useState([0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const occurrences = slots.map((key) => {
        const start = new Date(form.get("start-" + key));
        const end = new Date(form.get("end-" + key));
        if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start) throw new Error("Chaque fin doit être après le début du créneau.");
        return { start: start.toISOString(), end: end.toISOString() };
      });
      if (!occurrences.some((slot) => Date.parse(slot.start) > Date.now())) throw new Error("Ajoute au moins un créneau à venir.");
      const file = form.get("cover");
      if (file?.size && (!file.type.startsWith("image/") || file.size > 10 * 1024 * 1024)) throw new Error("Choisis une image de 10 Mo maximum.");
      const body = Object.fromEntries(["title", "category", "description", "conditions", "venue_name", "address", "city_display", "external_url"].map((key) => [key, String(form.get(key) || "").trim()]));
      if (!body.title || !body.venue_name || !body.address || !body.city_display) throw new Error("Renseigne le titre et l’adresse du lieu.");
      if (body.external_url && !body.external_url.startsWith("https://")) throw new Error("Utilise un lien HTTPS pour la billetterie.");
      const cover_image = file?.size ? await uploadImage(file) : null;
      const { data } = await axios.post(api + "/events", { ...body, occurrences, cover_image });
      navigate(eventPath(data.id), { replace: true });
    } catch (failure) { setError(failure.response?.data?.detail || (failure.response ? "Création impossible." : failure.message)); }
    finally { setBusy(false); }
  }
  return <OutingShell>
    <Link to="/sorties" className="text-sm text-zinc-300">← Sorties</Link>
    <h1 className="my-5 text-3xl font-bold">Créer une sortie</h1>
    <form onSubmit={submit}>
      <fieldset disabled={busy} className="space-y-4">
        <label>Titre<input className={field} name="title" required maxLength={200} /></label>
        <label>Catégorie<select className={field} name="category">{categories.map((name) => <option key={name}>{name}</option>)}</select></label>
        <label>Description<textarea className={field} name="description" rows={5} required maxLength={10000} /></label>
        <label>Conditions d’accès<textarea className={field} name="conditions" maxLength={2000} /></label>
        <p className="text-sm text-zinc-400">Saisis les créneaux dans le fuseau horaire de ton appareil.</p>
        {slots.map((key, index) => <fieldset className="space-y-2 rounded-xl border border-white/10 p-3" key={key}>
          <legend>Créneau {index + 1}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <label>Début<input className={field} type="datetime-local" name={"start-" + key} required /></label>
            <label>Fin<input className={field} type="datetime-local" name={"end-" + key} required /></label>
          </div>
          {slots.length > 1 && <button className={button} type="button" onClick={() => setSlots((items) => items.filter((item) => item !== key))}>Retirer ce créneau</button>}
        </fieldset>)}
        <button className={button} type="button" disabled={slots.length >= 100} onClick={() => setSlots((items) => [...items, Math.max(...items) + 1])}>+ Ajouter un créneau</button>
        <label>Nom du lieu<input className={field} name="venue_name" required maxLength={200} /></label>
        <label>Adresse<input className={field} name="address" required maxLength={200} /></label>
        <label>Ville<input className={field} name="city_display" defaultValue={params.get("ville") || "Troyes"} required maxLength={80} /></label>
        <label>Affiche ou photo<input className={field} name="cover" type="file" accept="image/*" /></label>
        <label>Lien billetterie ou réservation<input className={field} name="external_url" type="url" maxLength={2048} /></label>
        {error && <p role="alert" className="text-red-300">{error}</p>}
        <button className={button + " bg-white text-black"}>{busy ? "Publication…" : "Publier la sortie"}</button>
      </fieldset>
    </form>
  </OutingShell>;
}
