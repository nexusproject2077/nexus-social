export function clipPoster(clip) {
  if (clip.cover_url) return clip.cover_url;
  const url = clip.media_url || "";
  if (!/^https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\//i.test(url)) return null;
  return url.replace("/video/upload/", "/video/upload/so_0,c_fill,w_360,h_640/").replace(/\.[a-z0-9]+$/i, ".jpg");
}
