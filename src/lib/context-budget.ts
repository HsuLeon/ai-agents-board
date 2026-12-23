// Mandatory content is rendered on every pass. Never trim the flattened prompt.
export type Budget={history:number; notes:number; evidence:number};
export type Prompt=string|((keep:Budget)=>string);
export const full:Budget={history:1,notes:1,evidence:1};
export function latest<T>(items:T[],fraction:number){
  return items.slice(items.length-Math.ceil(items.length*fraction));
}
export function estimate(text:string){
  // Conservative estimate, not a tokenizer. Count CJK and dense punctuation separately.
  let count=0,ascii=0;
  for(const ch of text){
    const code=ch.codePointAt(0)!;
    if(code<128&&/[a-zA-Z0-9 ]/.test(ch))ascii++;
    else count+=code<128?1:code>65535?4:2;
  }
  return count+Math.ceil(ascii/3)+96;
}
export function fit(input:Prompt,context?:number){
  const keep={...full},cuts:string[]=[];
  const render=()=>typeof input==="string"?input:input(keep);
  const reserve=context?Math.min(4096,Math.floor(context/4)):0;
  let text=render(),tokens=estimate(text);
  if(context&&typeof input!=="string"){
    for(const key of ["history","notes","evidence"] as const){
      if(tokens+reserve<=context)break;
      const before=text;
      for(const fraction of [0.75,0.5,0.25,0]){
        keep[key]=fraction;
        text=render();
        tokens=estimate(text);
        if(tokens+reserve<=context)break;
      }
      if(before!==text)cuts.push({history:"較舊對話",notes:"筆記節錄",evidence:"調查證據"}[key]);
    }
  }
  return {text,tokens,reserve,cuts,overflow:!!context&&tokens+reserve>context};
}
