"use client";
import { label } from "@/lib/ui-text";

import { useEffect, useState } from "react";
import { roleLabels } from "@/lib/ui-text";
import type { Catalog } from "@/lib/chat";
import { toolMode, toolNames, toolsFor } from "@/lib/dispatch";

export function ModelPicker({provider,current,local}:{provider:string;current?:string;local?:string[]}) {
  const [catalog,setCatalog]=useState<Catalog>();
  const [value,setValue]=useState(current??"");
  const cloud=provider==="codex" || provider==="claude";
  useEffect(()=>{
    if (!cloud && (provider!=="ollama" || local)) return;
    const abort=new AbortController();
    fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json","X-Board-Chat":"1"},
      body:JSON.stringify({action:cloud?"catalog":"health",provider}),signal:abort.signal})
      .then(res=>res.json()).then(data=>setCatalog(cloud && data.options ? data :
        {options:(data.models??[]).map((m:string)=>({value:m,label:m}))}))
      .catch(()=>{if(!abort.signal.aborted)setCatalog({options:[]});});
    return ()=>abort.abort();
  },[provider,cloud,local]);
  if (!cloud && provider!=="ollama") return <input id="model" name="model" defaultValue={current} maxLength={120}/>;
  const items=local && !cloud ? local.map(m=>({value:m,label:m})) : catalog?.options??[];
  const existing=current && !items.some(o=>o.value===current);
  const hint=catalog?.defaultModel || (catalog?"CLI 未回報預設名稱":"讀取中…");
  return <>
    <select id="model" aria-label="模型" name={value==="*" ? undefined : "model"} value={value} required={!cloud}
      onChange={e=>setValue(e.target.value)}>
      <option value="">{cloud?"自動選擇（"+hint+"）":"選擇本機模型"}</option>
      {existing && <option value={current}>{current}（已設定）</option>}
      {items.map(m=><option value={m.value} key={m.value}>{m.label}</option>)}
      {cloud && <option value="*">自行輸入模型 ID…</option>}
    </select>
    {value==="*" && <input name="model" aria-label="模型 ID" required maxLength={120} placeholder="輸入 CLI 支援的模型 ID"/>}
    {cloud && catalog && !items.length && <small>無法列出模型。可使用 CLI 預設或填入模型 ID。</small>}
  </>;
}

export function ToolSettings({caps,roles}:{caps:string[];roles:string[]}) {
  const [mode,setMode]=useState<string>(toolMode(caps));
  const [grants,setGrants]=useState(()=>toolsFor(roles,caps));
  const defaults=toolsFor(roles,[]);

  return <div className="board-tools">
    <label>工作模式<select name="toolMode" value={mode} onChange={e=>setMode(e.target.value)}>
      <option value="off">僅對話 · 關閉所有工具</option>
      <option value="role">依角色授權</option>
      <option value="custom">自訂工具權限</option>
    </select></label>
    {mode==="custom" && <fieldset><legend>可使用的工具</legend>
      {(Object.keys(toolNames) as (keyof typeof toolNames)[]).map(k=><label key={k}>
        <input type="checkbox" name="tools" value={k} checked={grants.includes(k)} onChange={e=>setGrants(e.target.checked?[...grants,k]:grants.filter(t=>t!==k))}/>{toolNames[k]}
      </label>)}
    </fieldset>}
    <small>{mode==="role" ? (defaults.map(k=>toolNames[k]).join("、")||"無工具")+"。" : ""}
      {mode==="off"?"仍可參與文字討論與規劃。":"讀取適用於授權的工作區與會前準備。修改必須另外確認，建置僅在自動派工生效。"}</small>
  </div>;
}

export function AdminRoles({caps,initial}:{caps:string[];initial:string[]}) {
  const [roles,setRoles]=useState(initial);
  return <>
    <div className="field">
      <span className="field-label">角色（可複選）</span>
      <div className="checkbox-grid">
        {Object.keys(roleLabels).map(role=><label key={role}>
          <input type="checkbox" name="roles" value={role} checked={roles.includes(role)}
            onChange={e=>setRoles(e.target.checked?[...roles,role]:roles.filter(r=>r!==role))}/>{label(role)}
        </label>)}
      </div>
    </div>
    <ToolSettings caps={caps} roles={roles}/>
  </>;
}

export function AdminModel({providers,initial,model}:{providers:string[];initial:string;model?:string}) {
  const [provider,setProvider]=useState(initial);
  return <>
    <div className="field"><label htmlFor="provider">模型來源</label>
      <select id="provider" name="provider" value={provider} onChange={e=>setProvider(e.target.value)}>
        {providers.map(p=><option key={p} value={p}>{label(p)}</option>)}
      </select>
    </div>
    <div className="field"><label htmlFor="model">模型</label>
      <ModelPicker key={provider} provider={provider} current={initial===provider?model:undefined}/>
    </div>
  </>;
}
