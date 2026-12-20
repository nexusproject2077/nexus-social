import { useEffect, useState } from "react";
import { applyCookieConsent, getCookieConsent, setCookieConsent, syncConsent, useCookieConsent } from "@/lib/cookieConsent";

export default function CookieConsent() {
  const current = useCookieConsent();
  const [open,setOpen]=useState(false);
  const [custom,setCustom]=useState(false);
  const [error,setError]=useState(false);
  const [busy,setBusy]=useState(false);
  const [analytics,setAnalytics]=useState(false);
  const [ads,setAds]=useState(false);
  useEffect(()=>{
    applyCookieConsent(getCookieConsent());
    syncConsent().catch(()=>setError(true));
    const manage=()=>{setOpen(true);setCustom(true);setAnalytics(Boolean(getCookieConsent()?.purposes.analytics));setAds(Boolean(getCookieConsent()?.purposes.ads));};
    window.addEventListener("nexus-manage-cookies",manage);
    return ()=>window.removeEventListener("nexus-manage-cookies",manage);
  },[]);
  async function save(choice) {
    setBusy(true);setError(false);
    try {await setCookieConsent(choice,{analytics,ads});setOpen(false);setCustom(false);}
    catch {setError(true);setOpen(true);}
    finally {setBusy(false);}
  }
  if (!open && current && !error) return null;
  return <section role="dialog" aria-label="Préférences de confidentialité" className="fixed inset-x-3 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[110] mx-auto max-w-lg space-y-3 rounded-2xl border border-white/15 bg-zinc-950 p-4 text-sm text-white shadow-xl">
    <h2 className="font-bold">Vos choix de confidentialité</h2>
    <p>Les traceurs essentiels maintiennent la connexion. La mesure d’audience (PostHog et temps d’écran) et la publicité (Google AdSense) sont facultatives. <a href="/cookies" className="text-cyan-300 underline">Politique de cookies</a></p>
    {custom && <div className="grid gap-2"><label><input type="checkbox" checked disabled /> Essentiels</label><label><input type="checkbox" checked={analytics} onChange={(e)=>setAnalytics(e.target.checked)} /> Mesure d’audience</label><label><input type="checkbox" checked={ads} onChange={(e)=>setAds(e.target.checked)} /> Publicité et personnalisation</label></div>}
    {error && <p role="alert" className="text-red-300">Choix appliqué sur cet appareil. La preuve n’a pas pu être envoyée. <button className="underline" onClick={()=>syncConsent().then(()=>{setError(false);setOpen(false);}).catch(()=>setError(true))}>Réessayer</button></p>}
    <div className="flex flex-wrap gap-2">{[["rejected","Tout refuser"],["accepted","Tout accepter"]].map(([id,label])=><button key={id} disabled={busy} onClick={()=>save(id)} className="rounded-full border border-white/25 px-3 py-2">{label}</button>)}
      <button disabled={busy} onClick={()=>custom ? save("customized") : setCustom(true)} className="rounded-full border border-white/25 px-3 py-2">{custom ? "Enregistrer mes choix" : "Personnaliser"}</button>
      {current && <button onClick={()=>{setOpen(false);setError(false);}} className="px-2">Fermer</button>}
    </div>
  </section>;
}
