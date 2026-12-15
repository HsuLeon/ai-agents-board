"use client";
import { label } from "@/lib/ui-text";

import { useEffect, useState } from "react";
import { roleLabels } from "@/lib/ui-text";
import type { Catalog,OllamaConnection } from "@/lib/chat";
import { toolMode, toolNames, toolsFor } from "@/lib/dispatch";

export function ModelPicker({provider,current,local}:{provider:string;current?:string;local?:string[]}) {
  const [catalog,setCatalog]=useState<Catalog>();
  const [value,setValue]=useState(current??"");
  const cloud=provider==="codex" || provider==="claude";
  useEffect(()=>{
    if (!cloud) return;
    const abort=new AbortController();
    fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json","X-Board-Chat":"1"},
      body:JSON.stringify({action:"catalog",provider}),signal:abort.signal})
      .then(res=>res.json()).then(data=>setCatalog(data.options?data:{options:[]}))
      .catch(()=>{if(!abort.signal.aborted)setCatalog({options:[]});});
    return ()=>abort.abort();
  },[provider,cloud]);
  if (!cloud && provider!=="ollama") return <input id="model" name="model" defaultValue={current} maxLength={120}/>;
  const items=local && !cloud ? local.map(m=>({value:m,label:m})) : catalog?.options??[];
  const existing=current && !items.some(o=>o.value===current);
  const hint=catalog?.defaultModel || (catalog?"CLI 未回報預設名稱":"讀取中…");
  return <>
    <select id="model" aria-label="模型" name={value==="*" ? undefined : "model"} value={value} required={!cloud}
      onChange={e=>setValue(e.target.value)}>
      <option value="">{cloud?"自動選擇（"+hint+"）":"選擇此主機上的模型"}</option>
      {existing && <option value={current}>{current}（已設定）</option>}
      {items.map(m=><option value={m.value} key={m.value}>{m.label}</option>)}
      {cloud && <option value="*">自行輸入模型 ID…</option>}
    </select>
    {value==="*" && <input name="model" aria-label="模型 ID" required maxLength={120} placeholder="輸入 CLI 支援的模型 ID"/>}
    {cloud && catalog && !items.length && <small>無法列出模型。可使用 CLI 預設或填入模型 ID。</small>}
  </>;
}

export function OllamaPicker({initial,current,known=[]}:{initial?:string;current?:string;known?:OllamaConnection[]}){
  const original=initial??known[0]?.ollamaHost??"127.0.0.1";
  const [host,setHost]=useState(original);
  const [attempt,retry]=useState(0);
  const [result,show]=useState<OllamaConnection>();
  const [error,fail]=useState("");
  const [busy,wait]=useState(false);
  const address=host.trim();
  const connection=result?.ollamaHost===address?result:undefined;
  useEffect(()=>{
    if(!address)return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      wait(true);
      try{
        const res=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json","X-Board-Chat":"1"},
          body:JSON.stringify({action:"testOllama",host:address}),signal:controller.signal});
        const data=await res.json();
        if(!res.ok)throw Error(data.error||"無法讀取模型清單");
        if(!controller.signal.aborted)show(data);
      }catch(e){if(!controller.signal.aborted)fail((e as Error).message);}
      finally{if(!controller.signal.aborted)wait(false);}
    },400);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[address,attempt]);
  function reset(){show(undefined);fail("");wait(false);}
  const models=connection?.models??[];
  return <>
    <div className="field ollama-address">
      <label htmlFor="ollamaHost">Ollama 主機 IP</label>
      <div className="host-row">
        <input id="ollamaHost" name="ollamaHost" value={host} required maxLength={15} list="ollama-hosts"
          placeholder="例如 192.168.1.50" autoComplete="off" onChange={e=>{
            if(e.target.value.trim()!==address)reset();
            setHost(e.target.value);
          }}/>
        <datalist id="ollama-hosts">{known.map(h=><option key={h.ollamaHost} value={h.ollamaHost}/>)}</datalist>
        <button type="button" className="outline" disabled={!address||busy} onClick={()=>{reset();retry(n=>n+1);}}>測試連線</button>
      </div>
      <small>只套用於此成員。請輸入可信任的區網 IPv4，本機用 127.0.0.1，連接埠為 11434。</small>
      {error?<small role="alert">{error}</small>:<small role="status">{connection?
        (models.length?"已連線 · "+models.length+" 個可用模型":"已連線，尚無可用的地端模型"):address?"正在讀取模型清單…":""}</small>}
    </div>
    <label className="field" htmlFor="model">模型
      <ModelPicker key={address} provider="ollama" current={initial===address?current:undefined} local={models}/>
    </label>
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

export function AdminModel({providers,initial,model,host}:{providers:string[];initial:string;model?:string;host?:string}) {
  const [provider,setProvider]=useState(initial);
  return <>
    <div className="field"><label htmlFor="provider">模型來源</label>
      <select id="provider" name="provider" value={provider} onChange={e=>setProvider(e.target.value)}>
        {providers.map(p=><option key={p} value={p}>{label(p)}</option>)}
      </select>
    </div>
    {provider==="ollama"?<OllamaPicker initial={host} current={initial===provider?model:undefined}/>:<div className="field"><label htmlFor="model">模型</label>
      <ModelPicker key={provider} provider={provider} current={initial===provider?model:undefined}/>
    </div>}
  </>;
}
