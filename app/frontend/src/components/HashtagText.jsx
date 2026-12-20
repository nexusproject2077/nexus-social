import { Link } from "react-router-dom";

export function hashtagPath(tag) {
  return "/hashtag/" + encodeURIComponent(tag.replace(/^#/, "").normalize("NFC"));
}

export default function HashtagText({ text, mentions = false }) {
  const stop = (event) => event.stopPropagation();
  return String(text || "").normalize("NFC").split(/(https?:\/\/\S+|#[\p{L}\p{N}_]+|@[\p{L}\p{N}_]+)/giu).map((part, index) => {
    const className = "text-sky-400 hover:underline";
    if (part.startsWith("#")) return <Link key={index} to={hashtagPath(part)} className={className} onClick={stop}>{part}</Link>;
    if (/^https?:\/\//i.test(part)) return <a key={index} href={part} target="_blank" rel="noopener noreferrer" className={className} onClick={stop}>{part}</a>;
    if (mentions && /^@[\p{L}\p{N}_]+$/u.test(part)) return <Link key={index} to={"/search?q=" + encodeURIComponent(part.slice(1))} className={className} onClick={stop}>{part}</Link>;
    return part;
  });
}
