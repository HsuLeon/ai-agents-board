// Used only by the isolated Next process spawned for --dispatch.
const originalFetch = global.fetch;
let fail = true;
global.fetch = async (url, init) => {
  if (String(url)==="http://127.0.0.1:11434/api/tags") return Response.json({models:[{name:"test-model"}]});
  if (String(url)!=="http://127.0.0.1:11434/api/chat") return originalFetch(url,init);
  const prompt = JSON.parse(init.body).messages[0].content;
  const stage = prompt.split("現在只完成這一步").pop();
  if (prompt.includes("tools-check")) {
    let content="PASS test";
    if (stage.includes("完整修正版")) {
      if(prompt.includes("win-check")) content='```cpp\n#include <windows.h>\nint WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int){MessageBoxW(nullptr,L"Test",L"Test",MB_OK); return 0;}\n```';
      else {
        const code=prompt.includes("測試失敗") ? "return input+1" : prompt.includes("建置失敗") ? "return input" : "return typo";
        content="```ts\nexport function solve(input:number){"+code+";}\n```";
      }
    }
    if(stage.includes("請為 solve")) content='```json\n[{"input":1,"expected":2},{"input":-2,"expected":-1}]\n```';
    if(stage.includes("審核最新") && !prompt.includes("本次工作區已核對的原始碼")) content="REVISE missing file";
    return Response.json({message:{content}});
  }
  if (prompt.includes("stop-check")) await new Promise(resolve=>setTimeout(resolve,900));
  if (prompt.includes("fail-check") && fail) {fail = false;return new Response("",{status:503});}
  if (stage.includes("逐項核對") && !prompt.includes("reverified")) {
    return Response.json({message:{content:"UNVERIFIED test"}});
  }
  const revise = stage.includes("審核最新") && !prompt.includes("REVISE test");
  return Response.json({message:{content:revise?"REVISE test":"PASS integration test"}});
};
