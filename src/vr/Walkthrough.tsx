"use client";
/**
 * The walkthrough's frame on the page: loads the floor plan, starts the
 * engine (WebGL never renders on the server), and keeps a small overlay in
 * step with where the visitor is standing.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { markVisited } from "@/museum/visits";
import type { Plan } from "./types";
import s from "./Walkthrough.module.css";

type Engine = Awaited<ReturnType<typeof import("./engine").startEngine>>;

export default function Walkthrough() {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [here, setHere] = useState<{ title: string; href: string | null }>({ title: "The Rotunda", href: null });
  const [vr, setVr] = useState(false);
  const [inVr, setInVr] = useState(false);
  const [holding, setHolding] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let e: Engine | null = null;
    // Arriving from another VR page (Vesper) on a browser that supports WebXR
    // navigation: the headset session is offered to us, so step straight back
    // into the building instead of asking for a button press. Listen at once;
    // the engine may still be loading when it fires.
    let granted = false;
    const onGranted = () => {
      granted = true;
      engine.current?.enterVR().catch(() => undefined); // not granted after all: the button still works
    };
    navigator.xr?.addEventListener("sessiongranted", onGranted);
    (async () => {
      const [{ startEngine }, plan] = await Promise.all([
        import("./engine"),
        fetch("/vr/plan.json").then((r) => r.json() as Promise<Plan>),
      ]);
      if (cancelled) return;
      // ?at=<exhibit id> starts you in front of that exhibit
      const at = new URLSearchParams(window.location.search).get("at") ?? undefined;
      const room = (at && plan.where[at]) || "rotunda";
      e = await startEngine(host.current!, plan, { room, at }, {
        onRoom: (_, title, href) => setHere({ title, href }),
        onRead: (id) => markVisited(id),
        onXR: setInVr,
        onInspect: setHolding,
      });
      if (cancelled) return e.dispose();
      engine.current = e;
      setState("ready");
      if (granted) e.enterVR().catch(() => undefined);
      setVr(await e.vrSupported);
    })().catch((err) => {
      console.error("[walkthrough]", err);
      if (!cancelled) setState("error");
    });
    return () => {
      cancelled = true;
      navigator.xr?.removeEventListener("sessiongranted", onGranted);
      e?.dispose();
      engine.current = null;
    };
  }, []);

  return (
    <div className={s.root}>
      <div ref={host} className={s.canvas} />
      <div className={s.top}>
        <span className="label">Walkthrough · {here.title}</span>
        {here.href ? <Link className="label" href={here.href}>Read this room on the website →</Link> : <Link className="label" href="/">Back to the website →</Link>}
      </div>
      <div className={s.bottom}>
        {state === "loading" && <span className="label">Opening the doors…</span>}
        {state === "error" && <span className="label">The walkthrough could not start (WebGL unavailable?).</span>}
        {state === "ready" && !inVr && (
          <>
            <span className={`label ${s.help}`}>
              {holding
                ? "Holding the specimen · move the mouse to turn her over · click to put her back"
                : "Click to look · WASD to walk · Shift to hurry · click a case to read it, a doorway to go through, a specimen to hold it · Esc to let go"}
            </span>
            {vr ? (
              <button className={s.vr} onClick={() => engine.current?.enterVR()}>Enter VR</button>
            ) : (
              <span className={`label ${s.help}`}>Open this page in a headset browser (Quest) to walk it in VR.</span>
            )}
          </>
        )}
      </div>
    </div>
  );
}
