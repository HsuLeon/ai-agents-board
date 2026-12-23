type RequestHeaders = Pick<Headers,"get">;

export function localOperator(h:RequestHeaders, write:boolean) {
  const host = h.get("host");
  if (!host || !/^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/.test(host)) return false;
  const site = h.get("sec-fetch-site");
  if (site && site !== "same-origin" && (write || site !== "none")) return false;
  const origin = h.get("origin");
  if (h.get("authorization") !== null || h.get("x-agent-id") !== null) return false;
  if (!origin) return !write;
  if (origin === "http://" + host) return true;

  // Some browser profiles omit the port from Origin. Only use this fallback
  // when browser Fetch Metadata confirms the full origins match.
  const hostname = host.replace(/:\d{1,5}$/, "");
  return site === "same-origin" && origin === "http://" + hostname;
}

export function workerEndpoint(path:string, method:string) {
  if (method === "GET") return /^\/api\/agents\/me(?:\/(?:inbox|questions|events|tasks\/(?:available|current)))?$/.test(path)
    || /^\/api\/tasks\/[^/]+(?:\/context)?$/.test(path);
  if (method === "PATCH") return /^\/api\/tasks\/[^/]+\/questions\/[^/]+$/.test(path);
  return method === "POST" && (/^\/api\/tasks\/[^/]+\/(?:claim|acknowledge|heartbeat|release|progress|questions|decisions|reports\/(?:qa|acceptance))$/.test(path)
    || /^\/api\/agents\/me\/events\/[^/]+\/ack$/.test(path));
}
