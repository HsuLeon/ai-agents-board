import {activeProject} from "@/lib/projects";
import Link from "next/link";
import { ClipboardCheck, FileText, MessageSquareText } from "lucide-react";
import { DispatchNote, ReportText } from "@/components/rich-text";
import { StatusPill } from "@/components/status-pill";
import { listAgents, listTasks } from "@/lib/db";
import { prisma } from "@/lib/prisma";
import { label } from "@/lib/ui-text";
import { formatDateTime } from "@/lib/activity";

export const dynamic = "force-dynamic";

export default async function ReportsPage({searchParams}:{searchParams:Promise<{type?:string;project?:string}>}) {
  const projectId=(await activeProject((await searchParams).project)).id;
  const [tasks,agents,links,query]=await Promise.all([
    listTasks(projectId), listAgents(projectId),
    prisma.task.findMany({where:{projectId,roomId:{not:null}},select:{id:true,roomId:true}}), searchParams
  ]);
  const rooms=new Map(links.map(t=>[t.id,t.roomId]));
  const reports=tasks.flatMap(task=>[...task.qaReports,...task.acceptanceReports].map(report=>({
    task,report,kind:"recommendation" in report ? "qa":"acceptance",room:rooms.get(task.id),
    agent:agents.find(a=>a.id===report.agentId)
  }))).sort((a,b)=>Date.parse(b.report.createdAt)-Date.parse(a.report.createdAt));
  const filter=query.type==="qa" || query.type==="acceptance" ? query.type:"all";
  const visible=filter==="all"?reports:reports.filter(r=>r.kind===filter);
  const tabs=[["all","全部報告"],["qa","驗測報告"],["acceptance","驗收報告"]];
  return <>
    <section className="page-heading">
      <div>
        <h1>驗測與驗收報告</h1>
        <p>依時間查看測試結果與驗收決定，或回到原討論串補充驗證紀錄。</p>
      </div>
    </section>
    <nav className="section-tabs" aria-label="篩選報告">
      {tabs.map(([value,title])=><Link key={value} href={"/reports?project="+projectId+(value==="all"?"":"&type="+value)}
        aria-current={value===filter?"page":undefined}>
        {title}<span>{value==="all"?reports.length:reports.filter(r=>r.kind===value).length}</span>
      </Link>)}
    </nav>
    <section className="report-list">
      {!visible.length && <article className="report-sheet">
        <ClipboardCheck size={22}/>
        <p className="muted report-empty">尚無{filter==="all"?"":filter==="qa"?"驗測":"驗收"}報告。</p>
      </article>}
      {visible.map(({task,report,agent,room,kind})=>{
        const verdict="recommendation" in report ? report.recommendation : report.decision;
        const tone=["pass","accepted"].includes(verdict)?"done":["fail","rejected"].includes(verdict)?"blocked":"qa";
        return <article key={kind+report.id} className="report-sheet">
          <header>
            <h2><Link href={"/tasks/"+task.id}>{task.title}</Link></h2>
            <time dateTime={report.createdAt}>{formatDateTime(report.createdAt)}</time>
          </header>
          <div className="task-card-meta">
            <b>{kind==="qa"?"驗測報告":"驗收報告"}</b>
            <span className={"pill status-"+tone}>{label(verdict)}</span>
            {agent && <span className="pill">{agent.name}</span>}
            <StatusPill status={task.status}/>
          </div>
          <DispatchNote task={task}/>
          <ReportText summary={report.summary}/>
          {"reason" in report && report.reason && <p>驗收原因 · {report.reason}</p>}
          <footer>
            {room && <Link href={"/?room="+room} className="button primary"><MessageSquareText size={16}/>回到討論串</Link>}
            <Link href={"/tasks/"+task.id} className="button"><FileText size={16}/>查看任務</Link>
          </footer>
        </article>;
      })}
    </section>
  </>;
}
