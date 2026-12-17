import { Suspense } from "react";
import type { Metadata } from "next";
import { ReportDetails } from "@/components/reports/report-details";

export const metadata: Metadata = { title: "Report details · Spice Route" };

export default function ReportDetailsPage() {
  return (
    <Suspense>
      <ReportDetails />
    </Suspense>
  );
}
