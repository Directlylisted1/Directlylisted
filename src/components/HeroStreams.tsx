"use client";

import { useEffect, useState } from "react";
import { StreamConvergenceBackground } from "@designcodeio/threeui/components/StreamConvergenceBackground";

// Light streams for the home hero: ThreeUI Community, MIT (github.com/MengTo/threeui).
// Black is blended away over the exchange wall; low saturation keeps its RGB bands near brand teal,
// and the mask fades it out behind the left-aligned hero copy.
// Visitors who prefer reduced motion keep the still backdrop.
export function HeroStreams() {
  const [show, setShow] = useState(false);
  useEffect(() => setShow(!matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  if (!show) return null;
  return (
    <StreamConvergenceBackground
      className="absolute inset-0 mix-blend-screen [mask-image:linear-gradient(to_right,transparent_20%,black_70%)] [&>canvas]:absolute [&>canvas]:inset-0 [&>canvas]:block [&>canvas]:h-full [&>canvas]:w-full"
      speed={0.6}
      opacity={0.45}
      hue={-110}
      saturation={0.4}
    />
  );
}
