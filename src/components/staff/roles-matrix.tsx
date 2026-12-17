"use client";

import { Check, Lock } from "lucide-react";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { PERMS, type Member } from "@/lib/staff-data";
import { useStaff } from "./staff-store";
import { PERM_ICON } from "./member-panel";

/** Every role against every permission. Ticking a box changes it for everyone in that role. */
export function RolesMatrix({ members }: { members: Member[] }) {
  const { roles, setRolePerm } = useStaff();
  return (
    <div className="overflow-hidden rounded-[20px] bg-white ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
      <div className="overflow-x-auto">
        <table className="data-table w-full min-w-[920px] border-collapse">
          <thead>
            <tr>
              <th>Role</th>
              {PERMS.map((p) => {
                const Icon = PERM_ICON[p.id];
                return (
                  <th key={p.id} className="h-auto px-2 py-3.5">
                    <span className="flex flex-col items-center gap-1.5">
                      <Icon className="size-4" strokeWidth={1.9} />
                      <span className="leading-tight">{p.label}</span>
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {roles.map((r) => {
              const people = members.filter((m) => m.role === r.id && m.active);
              const locked = r.id === "manager";
              return (
                <tr key={r.id} className="h-[68px]">
                  <td>
                    <span className="block text-[14.5px] font-semibold tracking-[-0.01em]">{r.name}</span>
                    <span className="mt-0.5 block text-[12.5px] text-muted-foreground">
                      {people.length ? people.map((m) => m.name.split(" ")[0]).join(", ") : "Nobody yet"}
                    </span>
                  </td>
                  {PERMS.map((p) => {
                    const on = r.perms.includes(p.id);
                    return (
                      <td key={p.id} className="px-2">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={on}
                          aria-label={`${r.name}: ${p.label}`}
                          disabled={locked}
                          title={locked ? "Managers can always do everything" : undefined}
                          onClick={() => {
                            setRolePerm(r.id, p.id, !on);
                            toast.success(`${r.name}s ${on ? "can no longer" : "can now"} ${p.label.toLowerCase()}`, {
                              description: people.length ? `Applies to ${people.length} ${people.length === 1 ? "person" : "people"}.` : undefined,
                            });
                          }}
                          className={cn(
                            "mx-auto grid size-[22px] place-items-center rounded-[7px] transition-colors",
                            on ? "bg-[#1c1917] text-white dark:bg-white dark:text-[#1c1917]" : "border-[1.5px] border-[#e7e2dd] hover:border-[#a8a29e] dark:border-white/15",
                            locked && "opacity-60",
                          )}
                        >
                          {on && <Check className="size-3.5" strokeWidth={3} />}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="flex items-center gap-2 border-t border-[#f1eeeb] px-6 py-3.5 text-[12.5px] text-muted-foreground dark:border-white/[0.06]">
        <Lock className="size-3.5" /> Managers always keep every permission, so nobody gets locked out of the till.
      </p>
    </div>
  );
}
