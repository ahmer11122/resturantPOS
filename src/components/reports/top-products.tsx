"use client";

import { DISH_PHOTO } from "@/lib/dish-media";
import { DISH_BY_ID, type Totals } from "@/lib/reports-data";
import { change, fmtValue } from "./report-format";
import { Delta } from "./report-kpis";

/** The five dishes that brought in the most money in these dates. */
export function TopProducts({ cur, prev }: { cur: Totals["items"]; prev: Totals["items"] | null }) {
  const list = [...cur.entries()]
    .flatMap(([id, v]) => {
      const dish = DISH_BY_ID.get(id);
      return dish ? [{ id, name: dish.name, ...v }] : [];
    })
    .sort((a, z) => z.net - a.net)
    .slice(0, 5);
  const max = list[0]?.net || 1;

  return (
    <>
      <div className="mb-2 flex items-baseline gap-2">
        <h3 className="text-[15px] font-semibold tracking-[-0.015em]">Top 5 products</h3>
        <span className="text-[12.5px] text-muted-foreground">· by sales</span>
      </div>
      {list.length ? (
        <ol>
          {list.map((x, i) => {
            const before = prev?.get(x.id)?.net;
            return (
              <li key={x.id} className="flex items-center gap-3 border-t border-[#f4f1ee] py-[11px] first:border-t-0 dark:border-white/[0.05]">
                <span className="w-3.5 shrink-0 text-center text-[12.5px] font-semibold text-muted-foreground tabular-nums">{i + 1}</span>
                <span className="size-11 shrink-0 rounded-[12px] bg-[#f4f1ee] bg-cover bg-center dark:bg-white/[0.06]" style={DISH_PHOTO[x.id] ? { backgroundImage: `url(${DISH_PHOTO[x.id]})` } : undefined} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-semibold">{x.name}</p>
                  <p className="text-[12px] text-muted-foreground tabular-nums">{Math.round(x.qty).toLocaleString("en-PK")} sold</p>
                  <span className="mt-1.5 block h-[5px] overflow-hidden rounded-full bg-[#f4f1ee] dark:bg-white/[0.06]">
                    <i className="block h-full rounded-full bg-[#ea580c]" style={{ width: `${(x.net / max) * 100}%` }} />
                  </span>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-[13.5px] font-semibold tabular-nums">{fmtValue(x.net, "money")}</span>
                  {prev && <Delta value={change(x.net, before)} />}
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="py-6 text-center text-[13px] text-muted-foreground">No products sold in these dates.</p>
      )}
    </>
  );
}
