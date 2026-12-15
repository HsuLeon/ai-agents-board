import {activeProject} from "@/lib/projects";
import Link from "next/link";
import { Plus } from "lucide-react";
import { TaskCard } from "@/components/task-card";
import { listAgents, listTasks } from "@/lib/db";
import { taskStatusLabels, taskStatusOrder } from "@/lib/workflow";

export const dynamic = "force-dynamic";

export default async function BoardPage({searchParams}:{searchParams:Promise<{project?:string}>}) {
  const projectId=(await activeProject((await searchParams).project)).id;

  const [tasks, agents] = await Promise.all([listTasks(projectId), listAgents(projectId)]);

  return (
    <>
      <section className="page-heading">
        <div>
          <h1>任務看板</h1>
          <p>依階段追蹤任務，從需求規劃到驗收完成。</p>
        </div>
        <Link className="button primary" href={"/tasks/new"+(projectId?"?project="+projectId:"")}><Plus size={16}/>新增任務</Link>
      </section>

      <section className="board" aria-label="任務看板">
        {taskStatusOrder.map((status) => {
          const laneTasks = tasks.filter((task) => task.status === status);
          return (
            <div className="lane" key={status}>
              <div className="lane-title">
                <h2>{taskStatusLabels[status]}</h2>
                <span className="pill">{laneTasks.length}</span>
              </div>
              {laneTasks.map((task) => (
                <TaskCard key={task.id} task={task} agents={agents} />
              ))}
            </div>
          );
        })}
      </section>
    </>
  );
}
