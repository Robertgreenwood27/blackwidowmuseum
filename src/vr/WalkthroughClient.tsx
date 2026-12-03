"use client";
import dynamic from "next/dynamic";

/** Three.js and WebXR live only in the browser. */
const Walkthrough = dynamic(() => import("./Walkthrough"), { ssr: false });

export function WalkthroughClient() {
  return <Walkthrough />;
}
