import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { API } from "@/App";

function relativeTime(value) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
  if (!Number.isFinite(minutes)) return "Activité inconnue";
  const format = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });
  if (minutes < 1) return "À l’instant";
  if (minutes < 60) return format.format(-minutes, "minute");
  if (minutes < 1440) return format.format(-Math.floor(minutes / 60), "hour");
  return format.format(-Math.floor(minutes / 1440), "day");
}

export default function ActiveSessions() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const endpoint = API + "/users/me/sessions";
  const load = useCallback(async (signal) => {
    try {
      const response = await axios.get(endpoint, { signal });
      if (!signal?.aborted) { setData(response.data); setError(false); }
    } catch {
      if (!signal?.aborted) setError(true);
    }
  }, [endpoint]);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => { if (!document.hidden) load(controller.signal); };
    refresh();
    window.addEventListener("focus", refresh);
    const timer = setInterval(refresh, 60000);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [load]);

  async function revoke(id) {
    if (!window.confirm(id ? "Déconnecter cet appareil ?" : "Déconnecter tous les autres appareils ?")) return;
    setBusy(true);
    try {
      if (id) await axios.delete(endpoint + "/" + encodeURIComponent(id));
      else await axios.post(endpoint + "/logout-others");
      setData((current) => ({...current, sessions: current.sessions.filter((session) => id ? session.id !== id : session.is_current)}));
      toast.success(id ? "Appareil déconnecté." : "Autres appareils déconnectés.");
      await load();
    } catch { toast.error("La déconnexion a échoué."); }
    finally { setBusy(false); }
  }

  return <div className="space-y-3 p-5 text-xs text-zinc-300">
    {error && <p role="alert">Impossible de charger les sessions. <button onClick={() => load()} className="text-cyan-300">Réessayer</button></p>}
    {!data && !error && <p role="status">Chargement…</p>}
    {data && !data.can_logout_others && <p>Reconnectez-vous pour identifier cet appareil.</p>}
    {data?.sessions.length === 0 && <p>Aucune session enregistrée.</p>}
    {data?.sessions.map((session) => <div key={session.id} className="flex items-center gap-3 rounded-xl bg-zinc-900 p-3">
      <span className="material-symbols-outlined text-lg" aria-hidden="true">{session.device_type === "mobile" ? "smartphone" : "laptop"}</span>
      <div className="min-w-0 flex-1">
        <p className="font-bold text-white">{session.device_name}</p>
        <p>{[session.location?.city, session.location?.country].filter(Boolean).join(", ") || "Lieu indisponible"} · <time dateTime={session.last_activity}>{relativeTime(session.last_activity)}</time></p>
        {session.is_current && <p className="mt-1 font-bold text-cyan-300">SESSION ACTUELLE</p>}
      </div>
      {!session.is_current && <button type="button" disabled={busy} onClick={() => revoke(session.id)} className="rounded-full border border-white/15 px-3 py-2 disabled:opacity-50">Déconnecter</button>}
    </div>)}
    {data?.can_logout_others && data.sessions.some((session) => !session.is_current) && <button type="button" disabled={busy} onClick={() => revoke()} className="w-full rounded-xl border border-white/15 p-2 disabled:opacity-50">Déconnecter tous les autres appareils</button>}
  </div>;
}
