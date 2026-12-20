import { useState } from "react";

export default function UserAvatar({ src, name, className = "", style, onClick }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const initial = Array.from(String(name || "").trim())[0]?.toUpperCase() || "?";
  return <span aria-hidden="true" onClick={onClick} style={{ background: "linear-gradient(135deg, var(--nexus-accent, #93c5fd), #3b82f6)", color: "#050505", ...style }} className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold leading-none ${className}`}>
    {src && src !== failedSrc ? <img src={src} alt="" className="h-full w-full object-cover" onError={() => setFailedSrc(src)} /> : initial}
  </span>;
}
