import { redirect } from "next/navigation";
import { getSessionState, isAdminRole } from "@/lib/auth/profile";
import { inRealWorkspace } from "@/lib/workspace/live-screen";
import { LiveAccountablePeople } from "../views/live-holdups";
import TeamManager from "./team-manager";

// Team management — org_admin only. In a real workspace, also the accountable
// people on the programme with their open hold-ups and escalations.
export default async function PeoplePage() {
  const state = await getSessionState();
  if (state.status === "needs-setup") redirect("/finish-setup");
  if (state.status !== "ready" || !isAdminRole(state.profile.role)) redirect("/dashboard");
  const live = await inRealWorkspace();
  return (
    <>
      <TeamManager />
      {live && <LiveAccountablePeople />}
    </>
  );
}
