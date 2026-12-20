import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { API } from "@/App";
import { toast } from "sonner";
import UserAvatar from "./UserAvatar";

export default function FollowRequests({ enabled }) {
  const [requests, setRequests] = useState([]);
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    axios.get(API + "/follow-requests").then(({data}) => { if (active) setRequests(data); }).catch(() => {});
    return () => { active = false; };
  }, [enabled]);
  async function decide(id, accept) {
    setBusy(id);
    try {
      await axios[accept ? "post" : "delete"](API + "/follow-requests/" + encodeURIComponent(id));
      setRequests((items) => items.filter((item) => item.id !== id));
      toast.success(accept ? "Demande acceptée." : "Demande supprimée.");
    } catch { toast.error("Impossible de traiter la demande."); }
    finally { setBusy(null); }
  }
  if (!requests.length) return null;
  return <section className="mb-4 space-y-3 rounded-2xl border border-white/10 bg-black p-4">
    <h2 className="font-bold text-white">Demandes d’abonnement</h2>
    {requests.map(({id, requester}) => <div key={id} className="flex flex-wrap items-center gap-2">
      <Link to={"/profile/" + encodeURIComponent(requester.id)} className="flex min-w-0 flex-1 items-center gap-2 text-sm"><UserAvatar name={requester.username} src={requester.profile_pic} className="h-8 w-8 shrink-0" /><span className="truncate">@{requester.username}</span></Link>
      <button disabled={busy !== null} onClick={() => decide(id, true)} className="rounded-full bg-white px-3 py-1 text-xs font-bold text-black">Confirmer</button>
      <button disabled={busy !== null} onClick={() => decide(id, false)} className="rounded-full border border-white/20 px-3 py-1 text-xs">Supprimer</button>
    </div>)}
  </section>;
}
