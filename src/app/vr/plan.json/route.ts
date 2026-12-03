/**
 * The walkthrough's floor plan, as one static JSON file. It's prerendered at
 * build time (it reads only the catalogue), so the VR page itself stays light
 * and the plan is cached like any other asset.
 */
import { buildPlan } from "@/vr/plan";

export function GET() {
  return Response.json(buildPlan());
}
