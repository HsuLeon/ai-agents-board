import { NextResponse, type NextRequest } from "next/server";
import { localOperator, workerEndpoint } from "./lib/access-policy";

export function middleware(req:NextRequest) {
  const {headers, method} = req;
  const path = req.nextUrl.pathname;
  const write = !["GET","HEAD"].includes(method);
  const worker = workerEndpoint(path,method) && headers.has("authorization");
  const deny = (error:string,status:number) => NextResponse.json({error},{status});
  if (!worker && (process.env.AAB_WORKER_ONLY === "1" || !localOperator(headers,write)))
    return deny("管理介面限本機同源操作。",403);
  if (write && path.startsWith("/api/") &&
      (headers.has("transfer-encoding") || Number(headers.get("content-length")) > 0 || headers.has("content-type")) &&
      headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return deny("請使用 JSON。",415);
  const origin = headers.get("origin");
  const host = headers.get("host");
  let result: NextResponse;
  if (!worker && write && origin && host && origin !== "http://" + host) {
    // The operator check has already verified a same-origin browser request.
    // Restore the port for Next.js Server Actions' own Origin validation.
    const forwarded = new Headers(headers);
    forwarded.set("origin", "http://" + host);
    result = NextResponse.next({request: {headers: forwarded}});
  } else {
    result = NextResponse.next();
  }
  result.headers.set("X-Frame-Options","DENY");
  result.headers.set("Referrer-Policy","no-referrer");
  result.headers.set("Cache-Control","private, no-store");
  return result;
}
export const config = {matcher:["/((?!_next/static|_next/image|favicon.ico).*)"]};
