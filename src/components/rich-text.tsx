import type { Task } from "@/lib/types";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function RichText({text}:{text:string}) {
  return <div className="markdown">
    <Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
      img:()=>null,
      a:({href,children})=>href?.match(/^https?:\/\//)
        ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>
    }}>{text}</Markdown>
  </div>;
}

export function DispatchNote({task}:{task:Task}) {
  const state=task.artifacts.find(item=>item.id.startsWith("auto:"))?.content;
  if (!state || typeof state!=="object" || !("note" in state) || typeof state.note!=="string" || !state.note.trim()) return null;
  return <aside className="dispatch-note"><strong>最新派工說明</strong>{state.note}</aside>;
}

export function ReportText({summary}:{summary:string}) {
  // Treat the agent's leading verdict as a label; leave code and quoted results intact.
  const verdicts:Record<string,string>={PASS:"通過",UNVERIFIED:"尚未驗證",REVISE:"需要修正",FAIL:"未通過"};
  const text=summary.replace(/^\s*(PASS|UNVERIFIED|REVISE|FAIL)\b[ \t]*[:：]?[ \t]*/i,
    (_,key:string)=>"**"+verdicts[key.toUpperCase()]+"**\n\n");
  return <RichText text={text}/>;
}
