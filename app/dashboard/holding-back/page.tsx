import { inRealWorkspace } from "@/lib/workspace/live-screen";
import { LiveHoldingBack } from "../views/live-holdups";
import HoldingBackDemo from "./holding-back-demo";

// Holding back: live hold-ups by company in a real workspace; the demo view otherwise.
export default async function HoldingBackPage() {
  if (await inRealWorkspace()) return <LiveHoldingBack />;
  return <HoldingBackDemo />;
}
