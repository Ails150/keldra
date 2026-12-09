import { redirect } from "next/navigation";
import { getSessionState } from "@/lib/auth/profile";
import { landingPathForRole } from "@/lib/auth/landing";
import StartClient from "./start-client";

export const metadata = { title: "Keldra · Set up your workspace" };

// First-run setup, phone-first. Only the workspace's org admin runs it.
export default async function StartPage() {
  const state = await getSessionState();
  if (state.status === "needs-setup") redirect("/finish-setup");
  if (state.status !== "ready") redirect("/");
  if (state.profile.role !== "org_admin") redirect(landingPathForRole(state.profile.role));
  return (
    <div className="flex min-h-[100dvh] flex-col bg-paper">
      <main className="mx-auto w-full max-w-md flex-1 px-6 pb-16 pt-6">
        <StartClient firstName={(state.profile.full_name ?? "").split(" ")[0] || null} />
      </main>
    </div>
  );
}
