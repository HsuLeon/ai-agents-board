import type { Metadata } from "next";
import { Workspace } from "@/components/workspace";
import "./globals.css";
import "./studio.css";
import "./archives.css";
import "./dispatch.css";
import "./meeting.css";
import "./space.css";
import "./workspace.css";

export const metadata: Metadata = {
  title: "AI Agents Board",
  description: "與 AI 團隊討論需求、分配任務與規劃軟體開發。"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant" suppressHydrationWarning>
      <body suppressHydrationWarning>
        <Workspace>{children}</Workspace>
      </body>
    </html>
  );
}
