"use client";

import { useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { CalendarCheck2, ChartNoAxesColumn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDashboard } from "./dashboard-context";

gsap.registerPlugin(useGSAP);

export function PageHeader() {
  const { branch, now } = useDashboard();
  const root = useRef<HTMLDivElement>(null);

  // GSAP intro: stagger the heading lines in
  useGSAP(
    () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      gsap.from("[data-intro]", { y: 14, opacity: 0, duration: 0.7, ease: "power3.out", stagger: 0.08 });
    },
    { scope: root },
  );

  const h = now?.getHours() ?? 12;
  const greeting = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const date = now?.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) ?? "";

  return (
    <div ref={root} className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p data-intro className="text-sm text-muted-foreground">
          {greeting}, <span className="font-medium text-foreground">Ali</span>
          {date && <> · {date}</>}
        </p>
        <h1 data-intro className="mt-1 text-3xl font-semibold tracking-tight sm:text-[34px]">
          {branch.name}
        </h1>
      </div>
      <div data-intro className="flex gap-2">
        <Button variant="outline" className="h-10 rounded-full px-4 shadow-none">
          <CalendarCheck2 /> Day close
        </Button>
        <Button className="h-10 rounded-full px-4">
          <ChartNoAxesColumn /> Reports
        </Button>
      </div>
    </div>
  );
}
