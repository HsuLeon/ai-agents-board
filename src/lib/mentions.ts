import type { Member } from "./chat";

// Only the human draft controls routing. Ignore email addresses, inline code
// and fenced attachments, even when the latter contain literal @all examples.
function mentionOffsets(value: string) {
  const offsets: number[] = [];
  const tokens = /(^|\n)[ \t]*(```+|~{3,})|`+|@/g;
  let fence = "";
  let inline = "";
  for (const match of value.matchAll(tokens)) {
    const marker = match[2];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = "";
      inline = "";
    } else if (!fence && match[0] !== "@") {
      if (!inline) inline = match[0];
      else if (inline === match[0]) inline = "";
    } else if (!fence && !inline && !/[a-z0-9_+./\\-]/i.test(value[match.index - 1] ?? "")) {
      offsets.push(match.index);
    }
  }
  return offsets;
}

export function mentionQuery(value: string, cursor: number) {
  const before = value.slice(0, cursor);
  const start = mentionOffsets(before).at(-1);
  if (start === undefined) return;
  const query = before.slice(start + 1);
  if (/[\n@，、。！？：,!?]/.test(query) || query.length > 50 || /\s$/.test(query)) return;
  return {start, end: cursor, query: query.toLowerCase()};
}

export function routeDraft(value: string, members: Member[], ready: Member[], hostId?:string) {
  const recipients: Member[] = [];
  const offsets = mentionOffsets(value);
  const names = [...members.map(m => m.name), "all"].sort((a,b) => b.length - a.length);
  const add = (m: Member) => {
    if (!recipients.some(a => a.id === m.id)) recipients.push(m);
  };
  const fail = (issue: string) => ({issue, recipients: [] as Member[]});

  for (const start of offsets) {
    const rest = value.slice(start + 1, start + 52).toLowerCase();
    const name = names.find(n => n && rest.startsWith(n.toLowerCase()) && !/[a-z0-9_-]/i.test(rest[n.length] ?? ""));
    if (!name) return fail("請確認 @ 後方的成員名稱，或輸入 @all。");
    if (name.toLowerCase() === "all") {
      if (!ready.length) return fail("目前沒有可回覆的成員。");
      ready.forEach(add);
      continue;
    }
    const matches = members.filter(m => m.name.toLowerCase() === name.toLowerCase());
    if (matches.length > 1) return fail("有多位成員名為 " + name + "，請先調整名稱。");
    const agent = ready.find(m => m.id === matches[0]?.id);
    if (!agent) return fail(name + " 暫時無法回覆，請檢查連線或移除點名。");
    add(agent);
  }
  if (!offsets.length) {
    const pm = ready.find(m => hostId ? m.id===hostId : m.roles.includes("pm"));
    if (!pm && hostId) return fail("主持人目前無法回覆，請用 @ 指定其他與會成員。");
    if (!pm) return fail("目前沒有可用的 PM，請用 @ 指定成員。");
    add(pm);
  }
  if (recipients.length > 12) return fail("一次最多點名 12 位成員，請分批指定。");
  return {issue:"", recipients};
}

export function attachText(draft: string, filename: string, content: string) {
  const block = filename + "\n" + content;
  const maxRun = Math.max(2, ...(block.match(/`+/g) ?? []).map(run => run.length));
  const fence = "`".repeat(maxRun + 1);
  return [draft, fence, block, fence].join("\n").trim();
}
