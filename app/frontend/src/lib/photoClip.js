import { compressImage } from "./compressImage";

export const photoTypes = ["image/jpeg", "image/png", "image/webp"];
export const slideDurations = [5, 10, 15, 30];

function imageFrom(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Impossible de lire une photo."));
    image.src = src;
  });
}

export async function prepareSlides(files) {
  return Promise.all(files.map(async file => {
    const src = await compressImage(file);
    return { id: crypto.randomUUID(), src, image: await imageFrom(src), seconds: 10, zoom: 1, x: 0, y: 0, text: "" };
  }));
}

export function paintSlide(ctx, slide, background, scale = 1, offset = 0) {
  const { width, height } = ctx.canvas;
  const { image } = slide;
  ctx.save();
  ctx.translate(offset, 0);
  ctx.fillStyle = "#090909";
  ctx.fillRect(0, 0, width, height);
  if (background === "blur") {
    const ratio = Math.max(width / image.width, height / image.height) * 1.15;
    ctx.filter = "blur(24px) brightness(0.55)";
    ctx.drawImage(image, (width - image.width * ratio) / 2, (height - image.height * ratio) / 2, image.width * ratio, image.height * ratio);
    ctx.filter = "none";
  }
  const ratio = Math.min(width / image.width, height / image.height) * slide.zoom * scale;
  ctx.drawImage(image, (width - image.width * ratio) / 2 + slide.x * width / 100, (height - image.height * ratio) / 2 + slide.y * height / 100, image.width * ratio, image.height * ratio);
  ctx.textAlign = "center";
  ctx.font = "bold 30px sans-serif";
  ctx.fillStyle = "white";
  ctx.shadowColor = "black";
  ctx.shadowBlur = 8;
  slide.text.split("\n").slice(0, 4).forEach((line, index) => ctx.fillText(line, width / 2, height * 0.75 + index * 36, width - 48));
  ctx.restore();
}

export async function renderPhotoClip(slides, settings, signal) {
  const canvas = document.createElement("canvas");
  canvas.width = 540;
  canvas.height = 960;
  if (!canvas.captureStream || !window.MediaRecorder) throw new Error("Ce navigateur ne peut pas créer de clip photo.");
  const ctx = canvas.getContext("2d");
  const stream = canvas.captureStream(24);
  let context, source, recorder, frame;
  try {
    let audio;
    if (settings.audio) {
      context = new AudioContext();
      await context.resume();
      const bytes = await settings.audio.arrayBuffer();
      audio = await context.decodeAudioData(bytes);
      if (settings.start >= audio.duration) throw new Error("Choisissez un début situé dans le fichier audio.");
      const output = context.createMediaStreamDestination();
      const gain = context.createGain();
      gain.gain.value = settings.volume;
      source = context.createBufferSource();
      source.buffer = audio;
      source.connect(gain).connect(output);
      stream.addTrack(output.stream.getAudioTracks()[0]);
    }
    signal.throwIfAborted();
    const mimeType = ["video/mp4", "video/webm;codecs=vp8,opus", "video/webm"].find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw new Error("Aucun format vidéo compatible sur ce navigateur.");
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1800000 });
    const chunks = [];
    paintSlide(ctx, slides[0], settings.background);
    const total = slides.reduce((sum, slide) => sum + slide.seconds, 0);
    const start = performance.now();
    const blob = await new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, {once:true});
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => reject(new Error("Échec de la création de la vidéo."));
      recorder.onstop = () => { signal.removeEventListener("abort", abort); resolve(new Blob(chunks, {type:mimeType.split(";")[0]})); };
      recorder.start();
      if (source) source.start(0, settings.start);
      const draw = now => {
        let elapsed = (now - start) / 1000;
        if (elapsed >= total) { recorder.stop(); return; }
        let index = 0;
        while (index < slides.length - 1 && elapsed >= slides[index].seconds) elapsed -= slides[index++].seconds;
        const slide = slides[index];
        paintSlide(ctx, slide, settings.background, settings.transition === "zoom" ? 1 + .15 * elapsed / slide.seconds : 1);
        const mix = Math.max(0, (elapsed - slide.seconds + .5) * 2);
        if (mix && slides[index + 1] && settings.transition === "fade") {
          ctx.globalAlpha = mix;
          paintSlide(ctx, slides[index + 1], settings.background);
          ctx.globalAlpha = 1;
        }
        if (mix && slides[index + 1] && settings.transition === "slide") paintSlide(ctx, slides[index + 1], settings.background, 1, canvas.width * (1 - mix));
        frame = requestAnimationFrame(draw);
      };
      frame = requestAnimationFrame(draw);
    });
    if (!blob.size) throw new Error("La vidéo générée est vide.");
    return new File([blob], "clip-photo." + (mimeType.startsWith("video/mp4") ? "mp4" : "webm"), {type:blob.type});
  } finally {
    cancelAnimationFrame(frame);
    if (recorder?.state === "recording") recorder.stop();
    stream.getTracks().forEach(track => track.stop());
    if (context) await context.close();
  }
}
