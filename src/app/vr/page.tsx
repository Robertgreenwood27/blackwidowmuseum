/**
 * /vr — the museum as a building you can walk through, on a desktop or in
 * a headset. The website stays the reference; this is the same collection
 * (src/vr/plan.ts reads the same catalogue) laid out as rooms.
 */
import type { Metadata } from "next";
import { WalkthroughClient } from "@/vr/WalkthroughClient";

export const metadata: Metadata = {
  title: "Walkthrough",
  description: "Walk through the Black Widow Museum in VR or on a desktop: a rotunda, seven vaults and their halls.",
};

export default function WalkthroughPage() {
  return <WalkthroughClient />;
}
