import type { Coordination, Investigation } from "./coordination";
import type { Space } from "./space";
import type { Member } from "./chat";
import {coordinationLookup} from "./inquiry";
import {examples} from "./inquiry-rank";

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
