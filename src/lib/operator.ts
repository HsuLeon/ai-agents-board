import { headers } from "next/headers";
import { localOperator } from "./access-policy";
import { notFound } from "next/navigation";

export async function requireOperator() {
  if (process.env.AAB_WORKER_ONLY === "1" || !localOperator(await headers(),true)) notFound();
}
