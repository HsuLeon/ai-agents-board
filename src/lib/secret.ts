// Apply to whole source documents and individual messages before excerpting.
const strong = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/i.source,
  /\b[a-z][a-z0-9+.-]{1,30}:\/\/[^\s/@"'<>:]+:[^\s/@"'<>]+@/.source,
  /\bbearer\s+[a-z0-9._~+/-]{6,}=*/.source,
  /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{5,}/.source,
  /\b(?:aab_|sk-(?:proj-|ant-)?|gh[pousr]_|github_pat_|AKIA)[\w-]{16,}/.source
].join("|");
const names = /(?:\b|_)(?:api[_-]?key|passw(?:or)?d|private[_-]?key|(?:access[_-]?|refresh[_-]?)?token|(?:client[_-]?)?secret)/.source;
const assignment = new RegExp("("+names+String.raw`(?:\\*["'])?[ \t]*[:=][ \t]*)(?:(\\*["'])|([^\s"'$<>\\;,{}]+))`,"gi");
export const mask="[已遮蔽]";
export function redact(input:string){
  let high=0,low=0;
  const safe=input.replace(new RegExp(strong,"gi"),match=>{
    high++;
    return mask+(match.match(/\r\n|[\r\n]/g)??[]).join("");
  });
  // Track the escaping depth of quoted values, including JSON inside prompts.
  const pattern=new RegExp(assignment);
  let start=0,text="";
  for(const match of safe.matchAll(pattern)){
    const [all,prefix,quote,bare]=match,index=match.index!;
    if(index<start)continue;
    if(quote){
      const begin=index+all.length;
      let end=begin,slashes=0;
      for(;end<safe.length;end++){
        const c=safe[end];
        if(c==="\n"||c==="\r")break;
        if(c===quote.at(-1)&&slashes%(2*quote.length)===quote.length-1)break;
        slashes=c==="\\"?slashes+1:0;
      }
      const closed=safe[end]===quote.at(-1);
      const value=safe.slice(begin,closed?end-quote.length+1:end);
      if(value&&value!==mask&&!/^(?:example|placeholder|change_me|undefined)$/i.test(value)){
        low++;
        text+=safe.slice(start,begin)+mask+(closed?quote:"");
        start=end+(closed?1:0);
      }
      continue;
    }
    const value=bare;
    if(/^=/.test(value)||value===mask||/^(?:example|placeholder|change_me|undefined)$/i.test(value))continue;
    {
      // Unquoted assignments are ambiguous. Keep ordinary code expressions and type annotations.
      if(/^(?:string|number|boolean|unknown|any|void|never|null|true|false|int|const|char|std::\w+)\??\)?$/i.test(value) ||
        /^(?:process\.env\b|[a-z_$][\w$]*(?:\(|->|::)|(?:m_|this\.|this->))/i.test(value) ||
        /^[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)+$/i.test(value)&&/[;)]/.test(safe[index+all.length]??"") ||
        /^[a-z_$][\w$]*$/i.test(value)&&/^[ \t]*(?:;|\()/.test(safe.slice(index+all.length,index+all.length+80)) ||
        /[^\x00-\x7F]/.test(value)&&/[:]/.test(prefix)&&/[\u3400-\u9fff]/.test(safe.slice(Math.max(0,index-8),index)))continue;
    }
    low++;
    text+=safe.slice(start,index)+prefix+mask;
    start=index+all.length;
  }
  text+=safe.slice(start);
  return {text,high,low};
}
export const secret={test(input:string){const r=redact(input);return !!(r.high||r.low);}};
