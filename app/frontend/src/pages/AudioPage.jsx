import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import axios from "axios";
import { API } from "@/App";
import { clipPoster } from "@/lib/clipPoster";
import { loginFor } from "@/components/PublicPreview";

function formatTime(seconds) {
  const total = Math.floor(seconds || 0);
  return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
}

function AudioPlayer({ source }) {
  const player = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState(false);
  const syncDuration = ({ currentTarget }) => {
    setDuration(Number.isFinite(currentTarget.duration) ? currentTarget.duration : 0);
  };
  const toggle = () => {
    const audio = player.current;
    if (audio.paused) {
      setError(false);
      audio.play().catch(() => setError(true));
    } else audio.pause();
  };

  return <section aria-label="Lecteur audio" className="mb-4 rounded-2xl border border-white/10 bg-zinc-900/60 p-3">
    <audio ref={player} src={source} preload="metadata" onLoadedMetadata={syncDuration} onDurationChange={syncDuration}
      onTimeUpdate={event => setTime(event.currentTarget.currentTime)} onPlaying={() => setPlaying(true)}
      onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onError={() => {setPlaying(false);setError(true);}} />
    <div className="flex items-center gap-3">
      <button type="button" aria-label={playing ? "Mettre en pause" : "Écouter"} onClick={toggle} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-black">
        {playing ? <Pause size={17} /> : <Play size={17} />}
      </button>
      <input type="range" min={0} max={duration || 1} step={0.1} value={Math.min(time,duration)} disabled={!duration} aria-label="Position de lecture"
        aria-valuetext={formatTime(time) + " sur " + formatTime(duration)}
        onChange={event => {const seconds = Number(event.target.value); player.current.currentTime = seconds; setTime(seconds);}}
        className="h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-zinc-700 accent-white disabled:cursor-default [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white" />
      <span className="shrink-0 text-xs tabular-nums text-zinc-300">{formatTime(time)} / {formatTime(duration)}</span>
    </div>
    {error && <p role="status" className="mt-2 text-xs text-zinc-300">Lecture de cet audio indisponible.</p>}
  </section>;
}

export default function AudioPage({ user }) {
  const { id } = useParams();
  const endpoint = API + "/audio/" + encodeURIComponent(id);
  const [audio, setAudio] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    axios.get(endpoint, {signal:controller.signal}).then(({data}) => setAudio(data))
      .catch(() => { if (!controller.signal.aborted) setError("Cet audio est indisponible."); });
    return () => controller.abort();
  }, [endpoint]);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const {data} = await axios.put(endpoint + "/save", {saved:!audio.saved});
      setAudio(previous => ({...previous,saved:data.saved}));
    } catch { setError("Impossible de modifier l’enregistrement."); }
    finally { setBusy(false); }
  }

  async function more() {
    setBusy(true);
    try {
      const {data} = await axios.get(endpoint, {params:{skip:audio.clips.length}});
      setAudio(previous => ({...previous,has_more:data.has_more,clips:[...previous.clips,...data.clips]}));
    } catch { setError("Impossible de charger la suite."); }
    finally { setBusy(false); }
  }

  return <main className="mx-auto min-h-screen max-w-3xl bg-black px-4 pb-20 pt-[calc(1.5rem_+_env(safe-area-inset-top))] text-white">
    <Link to="/nexus-clips" className="text-sm text-zinc-300">← Nexus Clips</Link>
    {error && <p role="alert" className="my-4 text-zinc-300">{error}</p>}
    {!audio && !error && <p role="status" className="my-4">Chargement…</p>}
    {audio && <>
      <header className="my-6 flex items-center gap-4">
        <div className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-xl border border-white/15 bg-zinc-900">
          {audio.cover_url ? <img alt="" src={audio.cover_url} className="h-full w-full object-cover" /> : <span aria-hidden="true">♫</span>}
        </div>
        <div className="min-w-0">
          <h1 className="text-xl font-bold">Audio d’origine</h1>
          <Link to={"/profile/" + audio.author.id} className="text-sm text-zinc-300">@{audio.author.username}</Link>
        </div>
      </header>
      <AudioPlayer key={audio.id} source={audio.media_url} />
      <div className="mb-6 flex flex-wrap gap-2 text-sm font-semibold">
        {user ? <button type="button" disabled={busy} onClick={save} aria-pressed={audio.saved} className="rounded-full border border-white/20 px-4 py-2">{audio.saved ? "Audio enregistré" : "Enregistrer l’audio"}</button> :
          <Link to={loginFor("/audio/" + id)} className="rounded-full border border-white/20 px-4 py-2">Enregistrer l’audio</Link>}
        <Link to={user ? "/nexus-clips?audio=" + encodeURIComponent(id) : loginFor("/audio/" + id)} className="rounded-full bg-white px-4 py-2 text-black">Utiliser cet audio</Link>
      </div>
      <h2 className="mb-3 text-base font-semibold">Clips utilisant cet audio</h2>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {audio.clips.map(clip => <Link key={clip.id} to={"/clips/" + encodeURIComponent(clip.id)} className="relative grid aspect-[9/16] place-items-center overflow-hidden rounded-lg bg-zinc-900">
          {clipPoster(clip) ? <img src={clipPoster(clip)} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span aria-hidden="true">▶</span>}
          <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 text-xs">{clip.views} vues</span>
        </Link>)}
      </div>
      {audio.has_more && <button type="button" disabled={busy} onClick={more} className="mt-4 text-sm text-cyan-300">Afficher plus</button>}
    </>}
  </main>;
}
