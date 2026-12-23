"use client";
import {useActionState} from "react";
export function TokenReset({reset}:{reset:()=>Promise<string>}){
  const [token,action,pending]=useActionState(async()=>reset(),"");
  return <form action={action} className="stack">
    {token && <label>新權杖，請立即複製並妥善保存<textarea readOnly value={token}/></label>}
    <button className="button danger" disabled={pending}>重設 API 權杖</button>
  </form>;
}
