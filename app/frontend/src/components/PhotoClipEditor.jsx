import { useEffect, useRef, useState } from "react";
import { paintSlide, renderPhotoClip, slideDurations } from "@/lib/photoClip";

export default function PhotoClipEditor({ photos, onClose, onReady }) {
  const [slides, setSlides] = useState(photos);
  const [selected, setSelected] = useState(photos[0].id);
  const [background, setBackground] = useState("blur");
  const [transition, setTransition] = useState("fade");
  const [audio, setAudio] = useState(null);
  const [start, setStart] = useState(0);
  const [volume, setVolume] = useState(.75);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canvas = useRef(null);
  const job = useRef(null);
  const dragged = useRef(null);
  const slide = slides.find(item => item.id === selected);
  const total = slides.reduce((sum, item) => sum + item.seconds, 0);

  useEffect(() => { paintSlide(canvas.current.getContext("2d"), slide, background); }, [slide, background]);
  useEffect(() => () => job.current?.abort(), []);
  const update = (key, value) => setSlides(list => list.map(item => item.id === selected ? {...item,[key]:value} : item));
  function move(from, to) {
    if (busy || from < 0 || to < 0 || to >= slides.length || from === to) return;
    setSlides(list => {
      const next = [...list];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  }
  async function render() {
    if (total > 120) { setError("Le montage est limité à deux minutes."); return; }
    const controller = new AbortController();
    job.current = controller;
    setError("");
    setBusy(true);
    try {
      const file = await renderPhotoClip(slides, {background,transition,audio,start,volume}, controller.signal);
      if (!controller.signal.aborted) onReady(file, {durations:slides.map(item=>item.seconds),transition,background,has_audio:Boolean(audio),audio_start:start,audio_volume:volume});
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message || "Impossible de créer le clip photo.");
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <section className="fixed inset-0 z-[90] overflow-y-auto bg-black px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] text-white">
    <div className="mx-auto max-w-lg space-y-4">
      <header className="flex items-center justify-between"><h1 className="text-xl font-bold">Montage photo</h1><button type="button" onClick={onClose}>Fermer</button></header>
      <canvas ref={canvas} width="540" height="960" className="mx-auto aspect-[9/16] h-[35dvh] rounded-xl bg-zinc-900" aria-label="Aperçu de la photo cadrée" />
      <fieldset disabled={busy} className="space-y-4">
        <div className="flex gap-2 overflow-x-auto py-1">
          {slides.map((item, index) => <button key={item.id} draggable onDragStart={() => {dragged.current=index;}} onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();move(dragged.current ?? -1,index);}} type="button" onClick={()=>setSelected(item.id)} aria-pressed={selected===item.id} className="shrink-0 rounded-lg border border-white/20 p-1 aria-pressed:border-cyan-300"><img src={item.src} alt={"Photo " + (index + 1)} className="h-14 w-12 rounded object-cover" /></button>)}
        </div>
        {slides.length > 1 && <div className="flex gap-4 text-sm"><button type="button" onClick={()=>{const i=slides.indexOf(slide);move(i,i-1);}}>Déplacer avant</button><button type="button" onClick={()=>{const i=slides.indexOf(slide);move(i,i+1);}}>Déplacer après</button></div>}
        <div className="flex flex-wrap gap-3 text-sm">
          <label>Durée <select className="bg-zinc-900 p-2" value={slide.seconds} onChange={event=>update("seconds",Number(event.target.value))}>{slideDurations.map(value=><option key={value} value={value}>{value} s</option>)}</select></label>
          <label>Fond <select className="bg-zinc-900 p-2" value={background} onChange={event=>setBackground(event.target.value)}><option value="blur">Flou</option><option value="solid">Uni</option></select></label>
          <label>Transition <select className="bg-zinc-900 p-2" value={transition} onChange={event=>setTransition(event.target.value)}><option value="fade">Fondu</option><option value="slide">Glissement</option><option value="zoom">Zoom lent</option><option value="none">Aucune</option></select></label>
        </div>
        {[["zoom","Zoom",1,4,.05],["x","Cadrage horizontal",-50,50,1],["y","Cadrage vertical",-50,50,1]].map(([key,label,min,max,step])=><label key={key} className="flex justify-between gap-2 text-sm">{label}<input type="range" min={min} max={max} step={step} value={slide[key]} onChange={event=>update(key,Number(event.target.value))}/></label>)}
        <label className="block text-sm">Texte, mention ou emoji sur la photo<textarea maxLength={140} className="mt-1 w-full rounded-lg bg-zinc-900 p-2" value={slide.text} onChange={event=>update("text",event.target.value)}/></label>
        <div className="flex items-center gap-2 text-sm" aria-label="Stickers emoji">{["❤️","✨","🎉","📍"].map(sticker => <button key={sticker} type="button" className="rounded-lg bg-zinc-900 p-2" onClick={()=>update("text",(slide.text + " " + sticker).slice(0,140))}>{sticker}</button>)}</div>
        <label className="block text-sm">Musique ou audio (facultatif)<input className="mt-1 block max-w-full" type="file" accept="audio/*" onChange={event=>{setAudio(event.target.files?.[0] || null);setStart(0);}} /></label>
        {audio && <div className="flex flex-wrap gap-3 text-sm"><label>Début (s) <input className="w-16 bg-zinc-900" type="number" min="0" value={start} onChange={event=>setStart(Math.max(0,Number(event.target.value)||0))}/></label><label>Volume <input type="range" min="0" max="1" step=".05" value={volume} onChange={event=>setVolume(Number(event.target.value))}/></label><button type="button" onClick={()=>setAudio(null)}>Retirer l’audio</button></div>}
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <button type="button" disabled={busy} onClick={render} className="w-full rounded-full bg-white px-4 py-3 font-semibold text-black disabled:opacity-50">{busy ? "Création en cours… gardez cette page ouverte" : "Continuer · " + total + " s"}</button>
    </div>
  </section>;
}
