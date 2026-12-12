"use client";

import { ArchiveManager } from "@/components/archive-manager";
import { useWorkspace } from "@/components/workspace";

export default function ArchivesPage() {
  const {board,loading,error,setNav,manageRoom}=useWorkspace();
  return <ArchiveManager rooms={board.archives} loading={loading} error={error} openNav={()=>setNav(true)} apply={manageRoom}/>;
}
