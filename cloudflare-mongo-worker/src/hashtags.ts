export function normalizeHashtag(tag: string) {
  return tag.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function extractHashtags(text: string) {
  const withoutLinks = text.replace(/https?:\/\/\S+/gi, "");
  return [...withoutLinks.normalize("NFC").matchAll(/#([\p{L}\p{N}_]+)/gu)].map(match => match[1]);
}

export function hashtagKeys(text: string) {
  return [...new Set(extractHashtags(text).map(normalizeHashtag))];
}
