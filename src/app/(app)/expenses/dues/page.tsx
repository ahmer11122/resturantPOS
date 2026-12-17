import type { Metadata } from "next";
import { VendorDues } from "@/components/expenses/vendor-dues";

export const metadata: Metadata = { title: "Vendor dues · Spice Route" };

export default function Page() {
  return <VendorDues />;
}
