import { useEffect, useState } from "react";
import axios from "axios";
import { API } from "@/App";

export default function ModerationQueue() {
  const [reports, setReports] = useState(null);
  const [reasons, setReasons] = useState({});
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState("");

  async function load() {
    try { setReports((await axios.get(API + "/admin/reports")).data); }
    catch { setMessage("Impossible de charger les signalements."); }
  }
  useEffect(() => { load(); }, []);

  async function decide(id, action) {
    if (busy || action === "delete" && !window.confirm("Supprimer définitivement le contenu signalé ?")) return;
    setBusy(id);
    setMessage("");
    try {
      await axios.post(API + "/admin/reports/" + encodeURIComponent(id), {action, reason:reasons[id]});
      setReports(previous => previous.filter(report => report.id !== id));
      setMessage("Décision enregistrée et notification envoyée.");
    } catch (error) {
      setMessage(error.response?.data?.detail || "Impossible d’enregistrer la décision.");
    } finally { setBusy(null); }
  }

  return <section className="space-y-4 text-white">
    <h2 className="text-xl font-semibold">Signalements en attente</h2>
    <button className="text-sm text-sky-400" onClick={load}>Actualiser</button>
    {message && <p role="status" className="text-sm text-zinc-300">{message}</p>}
    {!reports && !message && <p>Chargement…</p>}
    {reports?.length === 0 && <p className="text-zinc-400">Aucun signalement en attente.</p>}
    {reports?.map(report => <article key={report.id} className="space-y-3 rounded-xl border border-zinc-800 bg-black p-4">
      <p className="text-sm text-zinc-300">{report.type} · {report.created_at && new Date(report.created_at).toLocaleString("fr-FR")}</p>
      <p className="whitespace-pre-wrap break-words">{report.available ? report.preview || "Contenu sans texte" : "Contenu indisponible"}</p>
      {report.reason && <p className="break-words text-sm text-zinc-400">{report.reason}</p>}
      <textarea rows={2} maxLength={1000} aria-label="Motif de la décision" placeholder="Motif communiqué à la personne qui a signalé" value={reasons[report.id] || ""} onChange={event => setReasons(previous => ({...previous,[report.id]:event.target.value}))} className="w-full rounded-lg border border-zinc-700 bg-black p-2" />
      <div className="flex flex-wrap gap-2">
        {[["hide","Masquer"],["delete","Supprimer"],["dismiss","Classer"]].map(([action,label]) =>
          <button key={action} disabled={Boolean(busy) || !reasons[report.id]?.trim() || (action !== "dismiss" && !report.available)} onClick={() => decide(report.id,action)} className="rounded-full border border-zinc-700 px-4 py-2 text-sm disabled:opacity-40">{label}</button>)}
      </div>
    </article>)}
  </section>;
}
