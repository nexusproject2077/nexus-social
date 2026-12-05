const KEY = "nexus-interface-sounds";
let context;
let enabled = false;
try { enabled = localStorage.getItem(KEY) === "true"; } catch {}
export const getInterfaceSounds = () => enabled;
export function setInterfaceSounds(value) {
  enabled = Boolean(value);
  try { localStorage.setItem(KEY, String(enabled)); } catch {}
  if (!enabled && context) context.suspend().catch(() => {});
}
export function unlockInterfaceSounds() {
  if (!enabled) return;
  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) context = new Audio();
    if (context.state !== "running") context.resume().catch(() => {});
  } catch {}
}
let last = -Infinity;
export function playInterfaceSound(kind = "tap") {
  if (!enabled || document.hidden) return;
  unlockInterfaceSounds();
  if (!context) return;
  const ctx = context;
  const now = ctx.currentTime;
  if (now - last < 0.075) return;
  last = now;
  try {
    const presets = { tap: [440, 290, .045, .025], like: [420, 680, .09, .035], success: [520, 780, .14, .03], send: [380, 610, .075, .03], menu: [260, 180, .10, .018] };
    const [start, end, duration, volume] = presets[kind] || presets.tap;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
    gain.connect(ctx.destination);
    if (kind === "menu") {
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource(); noise.buffer = buffer;
      const filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 650;
      noise.connect(filter); filter.connect(gain);
      noise.onended = () => { noise.disconnect(); filter.disconnect(); gain.disconnect(); };
      noise.start(now); return;
    }
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(start, now);
    osc.frequency.exponentialRampToValueAtTime(end, now + duration);
    osc.connect(gain);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(now);
    osc.stop(now + duration);
  } catch {}
}
