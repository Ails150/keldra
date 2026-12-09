import { redirect } from "next/navigation";
import OnboardingWizard from "./onboarding-wizard";
import { getSessionState } from "@/lib/auth/profile";
import { createAdminClient } from "@/lib/supabase/admin";
import { isRealWorkspace } from "@/lib/workspace/self-serve";

// The CSV onboarding wizard is for demos. A signed-in member of a real
// workspace is sent to their dashboard's setup path instead.
export default async function OnboardingPage() {
  const state = await getSessionState();
  if (state.status === "ready" && state.profile.org_id && (await isRealWorkspace(createAdminClient(), state.profile.org_id))) {
    redirect("/dashboard");
  }
  return <OnboardingWizard userEmail="" />;
}
