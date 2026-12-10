import { redirect } from "next/navigation";
import { inRealWorkspace } from "@/lib/workspace/live-screen";
import { LiveAudit } from "../views/live-holdups";

// Audit for a real workspace: every hold-up and tag history, each chain checked.
// (Demo workspaces keep the Audit tab inside the dashboard.)
export default async function AuditPage() {
  if (!(await inRealWorkspace())) redirect("/dashboard");
  return <LiveAudit />;
}
