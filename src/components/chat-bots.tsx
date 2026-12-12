import { useId } from "react";
import type { AgentRole } from "@/lib/types";

const colors = {
  pm: ["#ede9ff", "#a18afe", "#7654dc"],
  engineer: ["#e0efff", "#62b2ff", "#2774e6"],
  qa: ["#d3f7ef", "#4ed6b4", "#11987f"],
  reviewer: ["#ffe8d4", "#ffb773", "#f58138"],
  observer: ["#fbe3f4", "#e49dd9", "#ba51b6"]
};

export function BotFace({role, size = 42}: {role: AgentRole; size?: number}) {
  const id = useId().replaceAll(":", "");
  const [light, color, dark] = colors[role] ?? colors.engineer;
  return <svg aria-hidden width={size} height={size} viewBox="0 0 100 100" fill="none">
    <defs>
      <linearGradient id={id+"a"} x2=".3" y2="1">
        <stop stopColor="white"/><stop offset=".56" stopColor={light}/><stop offset="1" stopColor={color}/>
      </linearGradient>
      <linearGradient id={id+"b"} x2=".2" y2="1">
        <stop stopColor={color}/><stop offset="1" stopColor={dark}/>
      </linearGradient>
      <linearGradient id={id+"c"} x2="0" y2="1">
        <stop stopColor="#121b3d"/><stop offset="1" stopColor="#29385e"/>
      </linearGradient>
    </defs>
    <g stroke={dark} strokeWidth="3.5" strokeLinecap="round">
      <path d="M50 25V12"/>
      {role === "qa" ? <path d="M50 17q18 1 15-13-16 2-15 13ZM49 17Q34 18 35 7q12 0 14 10Z" fill={color} strokeWidth="1"/> :
        <circle cx="50" cy="10" r="6" fill={color} strokeWidth="1.3"/>}
    </g>
    <path d="M22 94C22 63 78 63 78 94Q50 102 22 94" fill={"url(#"+id+"b)"}/>
    <rect x="36" y="82" width="28" height="12" rx="6" fill={light}/>
    <circle cx="50" cy="88" r="3" fill={color}/>
    <rect x="3" y="39" width="94" height="26" rx="10" fill={"url(#"+id+"b)"}/>
    <rect x="10" y="19" width="80" height="60" rx="26" fill={"url(#"+id+"a)"} stroke={color} strokeWidth="1.4"/>
    <rect x="17" y="32" width="66" height="39" rx="17" fill={"url(#"+id+"c)"} stroke="white" strokeWidth="1.8"/>
    <path d="M28 39Q39 34 55 37" stroke="white" opacity=".16" strokeWidth="2" strokeLinecap="round"/>
    {role === "qa" ? <path d="M30 52q5-10 10 0m20 0q5-10 10 0" stroke="#96ffe2" strokeWidth="4.5" strokeLinecap="round"/> :
      [35,65].map(x => <rect key={x} x={x-3.6} y="43" width="7.2" height="13" rx="3.6" fill={role === "pm" ? "#dbcbff" : "#7ceaff"}/>)}
    <path d="M45 57q5 6 10 0" stroke="white" strokeLinecap="round" strokeWidth="2.7"/>
    {role === "pm" && <path d="M28 58h6m32 0h6" stroke="#ff9cc6" strokeWidth="3" strokeLinecap="round"/>}
  </svg>;
}

export function Trio() {
  return <div className="trio" aria-hidden>
    <svg viewBox="0 0 320 140" fill="none">
      <defs><radialGradient id="halo"><stop stopColor="#cfe0ff"/><stop offset="1" stopColor="#e5eeff" stopOpacity="0"/></radialGradient></defs>
      <ellipse cx="160" cy="79" rx="158" ry="72" fill="url(#halo)"/>
      <ellipse cx="160" cy="119" rx="117" ry="11" fill="#e3ecff"/>
      <path d="M38 94Q141 -22 284 82" stroke="#b2caff" strokeDasharray="4 6" strokeWidth="1.6"/>
      <path d="M19 61l3 9 9 3-9 3-3 9-3-9-9-3 9-3ZM228 9l3 8 8 3-8 3-3 8-3-8-8-3 8-3Z" fill="#789cff"/>
      <path d="M285 84l3 9 9 3-9 3-3 9-3-9-9-3 9-3ZM100 6l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="#ffc55a"/>
      <circle cx="254" cy="33" r="3.5" fill="#83d6ca"/><circle cx="42" cy="105" r="3" fill="#9d8ffa"/>
      <g stroke="#91aff8" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M54 27l-8 7 8 7m17-14 8 7-8 7m-6-18-6 22" transform="rotate(-12 54 32)"/>
        <path d="M274 49l8 7-8 7m13 0h9" transform="rotate(12 286 56)"/>
      </g>
    </svg>
    <BotFace role="pm" size={86}/><BotFace role="qa" size={86}/><BotFace role="engineer" size={112}/>
  </div>;
}
