import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";

export const loginFor = (path) => "/login?redirect=" + encodeURIComponent(path);
export function loginDestination(search) {
  const path = new URLSearchParams(search).get("redirect") || "";
  return /^\/(?:post|profil|profile|clips|nexus-clips|audio)\/[^/\\?#]+$/.test(path) ? path : "/feed";
}
export default function PublicPreview({ children, title, author }) {
  const destination = loginFor(window.location.pathname);
  const install = new URL("/feed?install=1", window.location.origin).href;
  return <main className="min-h-screen bg-black px-4 pb-40 text-white pt-safe">
    <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,650px)_300px]">
      <div className="min-w-0">{children}</div>
      <aside className="sticky top-6 hidden self-start space-y-4 rounded-3xl border border-white/10 bg-zinc-950 p-5 lg:block">
        <h2 className="font-bold">Rejoignez Nexus Social</h2>
        <div className="flex flex-wrap gap-3 text-sm text-sky-300"><Link to={destination}>Connexion</Link><Link to={destination + "&signup=1"}>Inscription</Link></div>
        {author && <section className="space-y-2 border-t border-white/10 pt-3"><h3 className="font-semibold">Personnes pertinentes</h3><Link to={"/profile/" + encodeURIComponent(author.id)}>@{author.username}</Link><Link className="ml-3 text-sky-300" to={destination}>Suivre</Link></section>}
        <div className="rounded-2xl bg-white p-3 w-fit"><QRCodeSVG value={install} size={112} /></div>
        <p className="text-sm text-zinc-300">Scannez pour installer l’app (PWA)</p>
      </aside>
    </div>
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black via-black/95 to-transparent px-4 pt-12 text-center" style={{paddingBottom:"calc(1.5rem + env(safe-area-inset-bottom))"}}>
      <h2 className="mb-3 text-lg font-bold">{title}</h2><Link to={destination} className="pointer-events-auto inline-block rounded-full bg-white px-5 py-2 font-semibold text-black">Continuer sur Nexus Social</Link>
    </div>
  </main>;
}
export function InstallGuide() {
  const [standalone, setStandalone] = useState(() => matchMedia("(display-mode: standalone)").matches || navigator.standalone);
  useEffect(() => {
    const query = matchMedia("(display-mode: standalone)");
    const update = () => setStandalone(query.matches || navigator.standalone);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return !standalone && new URLSearchParams(window.location.search).get("install") === "1" ? <aside className="fixed inset-x-3 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[100] mx-auto max-w-md rounded-2xl border border-white/10 bg-zinc-950 p-4 text-sm text-white"><strong>Installer Nexus Social</strong><p>Sur iPhone, ouvrez le partage de Safari puis « Sur l’écran d’accueil ». Sur Android, ouvrez le menu du navigateur puis « Installer l’application ».</p><button className="mt-2 text-sky-300" onClick={() => setStandalone(true)}>Fermer</button></aside> : null;
}
