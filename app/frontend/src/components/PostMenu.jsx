import { useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { API } from "@/App";
import { useNavigate } from "react-router-dom";
import { loginFor } from "./PublicPreview";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export default function PostMenu({ id, authorId, username, user, own, pinned, canPin, onPin, onDelete, onHide, editable, createdAt, content, onEdit }) {
  const navigate = useNavigate();
  const [dialog, setDialog] = useState(null);
  const [stats, setStats] = useState(null);
  const [status, setStatus] = useState(null);
  const [canEdit, setCanEdit] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const link = window.location.origin + "/post/" + encodeURIComponent(id);
  const embed = window.location.origin + "/embed/post/" + encodeURIComponent(id);
  const postApi = API + "/posts/" + encodeURIComponent(id);
  const authorApi = API + "/users/" + encodeURIComponent(authorId);
  async function saveEdit(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const { data } = await axios.patch(postApi, { content: draft });
      onEdit(data);
      window.dispatchEvent(new Event("nexus-post-changed"));
      setDialog(null);
      toast.success("Publication modifiée.");
    } catch (error) {
      toast.error(error.response?.data?.detail || "Impossible de modifier la publication.");
    } finally { setSaving(false); }
  }
  async function run(action, auth = true) {
    if (auth && !user) return navigate(loginFor("/post/" + encodeURIComponent(id)));
    try { await action(); } catch { toast.error("Action indisponible."); }
  }
  async function follow() {
    const { data } = status === "following" || status === "pending"
      ? await axios.delete(authorApi + "/follow") : await axios.post(authorApi + "/follow");
    setStatus(data.status);
  }
  function hideAuthor(path) {
    return run(async () => {
      if (path === "block" && !window.confirm("Bloquer @" + username + " ?")) return;
      await axios.post(authorApi + "/" + path);
      window.dispatchEvent(new CustomEvent("nexus-hide-author", { detail: authorId }));
    });
  }
  const action = (icon, label, fn) => <DropdownMenuItem key={icon} onSelect={fn} className="cursor-pointer gap-2"><span className="material-symbols-outlined text-lg" aria-hidden="true">{icon}</span>{label}</DropdownMenuItem>;
  return <>
    <DropdownMenu onOpenChange={(open) => {
      const age = Date.now() - Date.parse(createdAt);
      setCanEdit(Boolean(open && own && editable && (user?.is_admin === true || age >= 0 && age < 900000)));
      if (open && user && !own && authorId) axios.get(authorApi + "/follow-status").then(({data}) => setStatus(data.status)).catch(() => {});
    }}>
      <DropdownMenuTrigger asChild><button type="button" aria-label="Actions de la publication" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-zinc-400 hover:bg-white/10"><span className="material-symbols-outlined">more_horiz</span></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-[90vw] border-zinc-800 bg-zinc-950 text-white">
        {canEdit && action("edit", "Modifier le post", () => { setDraft(content); setDialog("edit"); })}
        {own && canPin && action("push_pin", pinned ? "Désépingler" : "Épingler sur le profil", onPin)}
        {!own && action("visibility_off", "Ce post ne m’intéresse pas", () => run(async () => { await axios.post(postApi + "/not-interested"); onHide(); }))}
        {!own && authorId && action("person_add", status === "following" ? "Ne plus suivre @" + username : status === "pending" ? "Annuler la demande" : "Suivre @" + username, () => run(follow))}
        {!own && authorId && action("volume_off", "Masquer @" + username, () => hideAuthor("mute"))}
        {!own && authorId && action("block", "Bloquer @" + username, () => hideAuthor("block"))}
        {action("analytics", "Voir l’activité du post", () => run(async () => { const {data} = await axios.get(postApi + "/activity"); setStats(data); setDialog("activity"); }))}
        {action("code", "Intégrer ce post", () => setDialog("embed"))}
        {action("link", "Copier le lien", () => run(async () => { await navigator.clipboard.writeText(link); toast.success("Lien copié."); }, false))}
        {own ? action("delete", "Supprimer", onDelete) : action("flag", "Signaler le post", () => run(async () => { await axios.post(postApi + "/report"); toast.success("Signalement envoyé."); }))}
      </DropdownMenuContent>
    </DropdownMenu>
    <Dialog open={Boolean(dialog)} onOpenChange={(open) => { if (!open) setDialog(null); }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto border-zinc-800 bg-black text-white">
        <DialogTitle>{dialog === "edit" ? "Modifier le post" : dialog === "activity" ? "Activité de la publication" : "Intégrer ce post"}</DialogTitle>
        {dialog === "edit" ? <form onSubmit={saveEdit} className="grid gap-3">
          <textarea aria-label="Texte de la publication" rows={5} value={draft} onChange={(event) => setDraft(event.target.value)} className="rounded-xl border border-zinc-700 bg-black p-3" />
          <button type="submit" disabled={saving || draft.replace(/[\r\n]/g, "").trim().length > 275} className="justify-self-end rounded-full bg-white px-4 py-2 font-semibold text-black disabled:opacity-50">Enregistrer</button>
        </form> : dialog === "activity" ? <dl className="grid grid-cols-2 gap-3">{Object.entries({ views:"Vues", likes:"J’aime", replies:"Réponses", reposts:"Reposts", saves:"Signets" }).map(([key,label]) => <div key={key} className="rounded-xl bg-zinc-900 p-3"><dt>{label}</dt><dd className="font-bold">{stats?.[key] ?? 0}</dd></div>)}</dl> : <>
          <iframe src={embed} title="Aperçu de la publication" className="h-72 w-full rounded-xl border border-zinc-800" />
          <button type="button" onClick={() => run(async () => { await navigator.clipboard.writeText('<iframe src="' + embed + '" title="Publication Nexus Social" width="100%" height="420" loading="lazy"></iframe>'); toast.success("Code copié."); }, false)} className="rounded-full bg-white px-4 py-2 font-semibold text-black">Copier le code</button>
        </>}
      </DialogContent>
    </Dialog>
  </>;
}
