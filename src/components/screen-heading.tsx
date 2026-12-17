import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export interface Crumb {
  label: string;
  /** Pages above this one can link back; the last crumb is the page itself. */
  href?: string;
}

/**
 * The heading every screen starts with: a small breadcrumb (the section, then the page), the page title in big
 * bold type and one grey line saying what the page is for. Screens that have buttons beside it put this in a flex
 * row and the buttons next to it.
 *
 * From md the spacing is measured: 21px of air above the breadcrumb (37px of clear space under the floating top bar
 * to the breadcrumb's capitals), then a 12px breadcrumb, a 30px title 7px below it and the description 5px under that.
 */
export function ScreenHeading({ trail, title, description, className }: { trail: Crumb[]; title: string; description?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 pt-1 md:pt-[21px]", className)}>
      <nav aria-label="Breadcrumb">
        <ol className="flex flex-wrap items-center gap-1.5 text-[12px] leading-4 text-[#78716c] dark:text-white/55">
          {trail.map((c, i) => {
            const last = i === trail.length - 1;
            return (
              <li key={`${c.label}-${i}`} className="flex items-center gap-1.5">
                {i > 0 && <ChevronRight className="size-3.5 text-[#a8a29e] dark:text-white/30" aria-hidden />}
                {c.href && !last ? (
                  <Link href={c.href} className="transition-colors hover:text-foreground">
                    {c.label}
                  </Link>
                ) : (
                  <span aria-current={last ? "page" : undefined} className={last ? "text-[#57534e] dark:text-white/75" : undefined}>
                    {c.label}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
      <h1 className="mt-[7px] text-[30px] leading-[1.05] font-extrabold tracking-[-0.04em] text-foreground">{title}</h1>
      {description && <p className="mt-[5px] text-[13.5px] leading-5 text-[#78716c] dark:text-white/55">{description}</p>}
    </div>
  );
}
