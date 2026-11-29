"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

/** Draws its children directly on the page body. A pop-up built with `fixed inset-0` inside an animated page would otherwise be placed
 *  against that animated block (which is as tall as the page) instead of against the screen, and run off it. */
export function BodyPortal({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready ? createPortal(children, document.body) : null;
}
