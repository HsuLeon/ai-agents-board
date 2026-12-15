import type { Coordination, Investigation } from "./coordination";
import type { Space } from "./space";
import type { Member } from "./chat";
import { coordinationLookup, pageSize, type Hit } from "./inquiry";
import { prisma } from "./prisma";

// Reserve examples for every term, even when other terms fill the first pages.
// Keep the original page order and totals intact for browsing and continuation.
async function examples(
  page: Awaited<ReturnType<typeof coordinationLookup>>,
  terms: string[], topic: string, signal: AbortSignal
) {
  if (page.total <= pageSize) return page.hits;

  const hints = [...new Set(topic.toLowerCase().match(/[a-z_][\w]{3,}/g))].slice(0, 32);
  const buckets = new Map(terms.map(term => [term, [] as { hit: Hit; score: number }[]]));
  function consider(hit: Hit) {
    const bucket = buckets.get(hit.term);
    if (!bucket) return;
    // Do not let a root mentioned in the question boost every file equally.
    const path = "/" + hit.file.split("/").slice(2).join("/").toLowerCase();
    const external = /\/(?:third[_-]?party|external|sdk|deps|[^/]*_include)\//.test(path);
    const comment = /^\s*(?:\/\/|\/\*|\*)/.test(hit.text);
    const exactValue = /^0x[\da-f]+$/i.test(hit.term) &&
      new RegExp("\\b" + hit.term + "(?![\\da-f])", "i").test(hit.text);
    const score = Number(hints.some(word => path.includes(word))) * 4
      + Number(exactValue) * 2 - Number(external) * 4 - Number(comment);
    if (bucket.length === pageSize && score <= bucket[pageSize - 1].score) return;
    const index = bucket.findIndex(item => item.score < score);
    bucket.splice(index < 0 ? bucket.length : index, 0, { hit, score });
    if (bucket.length > pageSize) bucket.pop();
  }

  page.hits.forEach(consider);
  for (let start = 2; start <= page.pages; start += 32) {
    signal.throwIfAborted();
    const rows = await prisma.inquiryPage.findMany({
      where: { inquiryId: page.id, page: { gte: start, lt: start + 32 } },
      orderBy: { page: "asc" }, select: { content: true }
    });
    for (const row of rows) (JSON.parse(row.content) as Hit[]).forEach(consider);
  }
  const selected: Hit[] = [];
  for (let index = 0; index < pageSize; index++) {
    for (const bucket of buckets.values()) {
      if (bucket[index]) selected.push(bucket[index].hit);
      if (selected.length === pageSize) return selected;
    }
  }
  return selected;
}

export async function investigate(c: Coordination, space: Space | undefined, signal: AbortSignal, agent: Member) {
  const job = c.investigation;
  if (!job || job.result || c.restricted || c.version !== space?.version || (c.liveSearch && c.shared))
    throw Error("無法使用此工作區進行檢索。");
  const page = await coordinationLookup(c.roomId, agent, space, !!c.liveSearch, job.terms, signal);
  const hits = await examples(page, job.terms, c.topic, signal);
  const { scanned, skipped, limited, time, id, pages } = page;
  const result: NonNullable<Investigation["result"]> = {
    scanned, skipped, limited, time, id, pages,
    matches: job.terms.map(term => {
      const lines = hits.filter(h => h.term === term);
      const count = page.counts[term] ?? 0;
      return { term, count, lines, provided: lines.length, remaining: count - lines.length };
    })
  };
  return result;
}
