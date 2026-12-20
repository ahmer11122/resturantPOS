"use client";

import { Archive, ArrowRight, Info, Trash2, X } from "lucide-react";
import { AlertDialog as Primitive } from "radix-ui";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/lib/toast";
import { ApiClientError } from "@/lib/api-client";
import { firstName, type Member } from "@/lib/staff-data";
import { useStaff } from "./staff-store";
import { MemberAvatar } from "./staff-bits";

/** The two footer buttons: same height, flat, fully round. Built on the bare primitives, because the
    shared AlertDialog buttons keep their own colours over any passed in. */
const BTN = "inline-flex h-[46px] items-center justify-center gap-2 rounded-full text-[14.5px] font-semibold outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50";

/** Removing someone for good, with deactivating (which keeps their history) one press away.
    Mount it only while open. */
export function DeleteDialog({ member, onClose, onDeleted }: { member: Member; onClose: () => void; onDeleted?: () => void }) {
  const { remove, setActive } = useStaff();
  const name = firstName(member.name);
  const clockedIn = !!member.in && !member.out;
  return (
    <AlertDialog open onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent className="gap-0 rounded-[30px] px-7 pt-[30px] pb-[22px] text-center data-[size=default]:max-w-[calc(100%-2rem)] data-[size=default]:sm:max-w-[448px]">
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute top-[18px] right-[18px] grid size-[34px] place-items-center rounded-full bg-[#faf8f5] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground dark:bg-white/[0.06]"
        >
          <X className="size-4" />
        </button>

        {/* who is going, with the bin on their picture */}
        <div className="relative mx-auto mt-1 size-[84px]">
          <MemberAvatar name={member.name} photo={member.photo} className="size-[84px] text-[24px] ring-1 ring-[#ece8e4] ring-offset-[5px] ring-offset-popover dark:ring-white/10" />
          <span aria-hidden className="absolute -right-1.5 -bottom-1 grid size-8 place-items-center rounded-full bg-[#dc2626] text-white ring-4 ring-popover">
            <Trash2 className="size-[15px]" />
          </span>
        </div>

        <AlertDialogTitle className="mt-5 text-[21px] font-bold tracking-[-0.025em]">Delete {member.name}?</AlertDialogTitle>
        <AlertDialogDescription className="mt-1.5 text-[13.5px] tabular-nums">
          <b className="font-semibold text-foreground/80">{member.empId}</b> · {member.title} · {member.station} · since {member.joined}
          <span className="sr-only">. This removes them from the team for good, with their PIN and timecards.</span>
        </AlertDialogDescription>

        {member.active && (
          <div className="mt-[22px] flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-2xl bg-[#fff7ed] px-3.5 py-3 text-left text-[13px] text-[#9a3412] dark:bg-[#f26b2a]/10 dark:text-[#fdba74]">
            <Archive className="size-4 shrink-0 text-[#ea580c]" />
            <span className="flex-1">Leaving for a while? Keep everything.</span>
            <button
              type="button"
              onClick={async () => {
                try {
                  await setActive(member.id, false);
                  toast.success(`${name} deactivated`, { description: `Their records are kept${clockedIn ? " and they are clocked out" : ""}. Reactivate them any time from their profile.` });
                  onClose();
                } catch (err) {
                  toast.error("Could not deactivate member", {
                    description: err instanceof ApiClientError ? err.message : "Please try again.",
                  });
                }
              }}
              className="inline-flex items-center gap-1 font-bold whitespace-nowrap text-[#c2410c] hover:underline hover:underline-offset-4 dark:text-[#fdba74]"
            >
              Deactivate <ArrowRight className="size-3.5" />
            </button>
          </div>
        )}

        <div className="mt-[22px] grid grid-cols-2 gap-2.5">
          <Primitive.Cancel className={`${BTN} border border-[#e7e2dd] bg-white hover:bg-[#faf8f5] dark:border-white/10 dark:bg-transparent dark:hover:bg-white/[0.06]`}>Cancel</Primitive.Cancel>
          <Primitive.Action
            className={`${BTN} bg-[#dc2626] text-white hover:bg-[#b91c1c]`}
            onClick={async (e) => {
              e.preventDefault();
              try {
                await remove(member.id);
                toast.success(`${member.name} deleted`);
                onDeleted?.();
                onClose();
              } catch (err) {
                toast.error("Could not delete member", {
                  description: err instanceof ApiClientError ? err.message : "Please try again.",
                });
              }
            }}
          >
            <Trash2 className="size-4" /> Delete
          </Primitive.Action>
        </div>

        <p className="mt-3.5 flex items-center justify-center gap-1.5 text-[12px] text-[#a8a29e]">
          <Info className="size-[13px] shrink-0" />
          {clockedIn ? `${name} is clocked in right now. This can't be undone` : "This can't be undone"}
        </p>
      </AlertDialogContent>
    </AlertDialog>
  );
}
