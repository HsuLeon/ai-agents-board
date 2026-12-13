import { unzipSync } from "fflate";
import { SaxesParser } from "saxes";
import { extname } from "node:path";

function office(data:Buffer,word:boolean) {
  let bytes=0;
  const files=unzipSync(data,{filter:entry=>{
    if(!(word?/^word\/(document|header\d+|footer\d+|footnotes|endnotes)\.xml$/:
      /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/).test(entry.name))return false;
    bytes+=entry.originalSize;
    if(bytes>24*1024*1024)throw Error("解壓後文件過大");
    return true;
  }});
  const strings:string[]=[];
  const output:string[]=[];
  let characters=0;
  function append(text:string) {
    characters+=text.length;
    if (characters>8_000_000) throw Error("擷取的文件文字過長");
    output.push(text);
  }
  for(const name of Object.keys(files).sort()) {
    const xml=new SaxesParser({xmlns:false});
    const shared=name.endsWith("sharedStrings.xml");
    let type="",cell="",value="",capture=false;
    if(!shared)append("\n["+name+"]\n");
    xml.on("doctype",()=>{throw Error("不接受 DTD");});
    xml.on("opentag",tag=>{
      const key=tag.name.split(":").pop();
      if(key==="c"){type=String(tag.attributes.t??"");cell=String(tag.attributes.r??"");value="";}
      if(key==="si")value="";
      if(key==="t" || !word && key==="v")capture=true;
      if(word && (key==="tab"||key==="br"))append(key==="tab"?"\t":"\n");
    });
    xml.on("text",text=>{
      if(capture) {if(word)append(text);else value+=text;}
    });
    xml.on("closetag",tag=>{
      const key=tag.name.split(":").pop();
      if(key==="t"||key==="v")capture=false;
      if(word && key==="p" || key==="row")append("\n");
      if(shared && key==="si")strings.push(value);
      if(!word && key==="c" && value)append(cell+"="+(type==="s"?strings[Number(value)]??"":value)+"\t");
    });
    xml.write(new TextDecoder("utf-8",{fatal:true}).decode(files[name])).close();
  }
  if(!output.some(v=>v.trim()&&!v.startsWith("\n[")))throw Error("無文字");
  return output.join("");
}

export const documentFile=/\.(pdf|docx|xlsx)$/i;
export async function extract(name:string,data:Buffer) {
  const ext=extname(name).toLowerCase();
  if(ext===".pdf"){
    const {extractText,getDocumentProxy}=await import("unpdf");
    const doc=await getDocumentProxy(new Uint8Array(data));
    try {
      if(doc.numPages>500) throw Error("頁數過多");
      const {text}=await extractText(doc,{mergePages:false});
      if(!text.some(t=>t.trim()))throw Error("無文字層");
      return text.map((v,i)=>"[第 "+(i+1)+" 頁]\n"+v).join("\n");
    } finally {await doc.loadingTask.destroy();}
  }
  if(documentFile.test(name))return office(data,ext===".docx");
  const text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(data);
  if(text.includes("\0"))throw Error("不是純文字");
  return text;
}
