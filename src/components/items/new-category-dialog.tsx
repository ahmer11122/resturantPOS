"use client";

import { useRef, useState } from "react";
import { toast } from "@/lib/toast";
import { Check, Crop, ImageUp, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SectionCover } from "@/components/section-cover";
import { PhotoEditor, type PhotoEdit } from "@/components/items/photo-editor";
import { COST_RATIO_FOR, SECTION_TINTS, addSection, sectionNamed, useSections, type MenuSection } from "@/lib/menu-sections";
import { imageFileToDataUrl } from "@/lib/custom-photos";
import { cn } from "@/lib/utils";

const MAX_NAME = 24;

export function NewCategoryDialog({
  open,
  onOpenChange,
  initialName = "",
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialName?: string;
  onCreated: (section: MenuSection) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        // start in the name field rather than on the close button
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          document.getElementById("cat-name")?.focus();
        }}
        // a stray click outside shouldn't throw the form away; Esc, Cancel and × still close it
        onInteractOutside={(e) => e.preventDefault()}
        className="flex max-h-[min(780px,calc(100svh-2rem))] flex-col gap-0 overflow-hidden rounded-[24px] p-0 shadow-[0_30px_80px_-20px_rgba(28,25,23,0.35)] sm:max-w-[940px]"
      >
        {/* remounts on every open, so the form always starts clean */}
        {open && <Form initialName={initialName} onCancel={() => onOpenChange(false)} onCreated={onCreated} />}
      </DialogContent>
    </Dialog>
  );
}

function Form({ initialName, onCancel, onCreated }: { initialName: string; onCancel: () => void; onCreated: (s: MenuSection) => void }) {
  const sections = useSections();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initialName.slice(0, MAX_NAME));
  const [look, setLook] = useState<"colour" | "photo">("photo");
  const [tint, setTint] = useState(SECTION_TINTS[sections.filter((s) => s.custom).length % SECTION_TINTS.length]);
  const [photo, setPhoto] = useState<string | undefined>();
  // the original behind the cropped photo, so "Crop" reopens where it was left
  const [original, setOriginal] = useState<{ src: string; edit: PhotoEdit }>();
  const [cropping, setCropping] = useState<{ src: string; edit?: PhotoEdit } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  const label = name.trim().replace(/\s+/g, " ");
  const taken = label ? sectionNamed(label) : undefined;
  const error = !label ? "Give the category a name." : taken ? `"${taken.label}" is already a category.` : null;
  const usePhoto = look === "photo" && !!photo;
  const draft = { label: label || "New category", emoji: "🍽️", photo: usePhoto ? photo : undefined, tint: usePhoto ? undefined : tint };

  const takeFile = async (file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast.error("Choose a JPG, PNG or WebP image.");
    if (file.size > 5 * 1024 * 1024) return toast.error("That photo is over 5 MB. Pick a smaller one.");
    try {
      // keep a sharp original to crop from; PhotoEditor uploads the cropped WebP via /api/uploads
      setCropping({ src: await imageFileToDataUrl(file, 1600) });
      setLook("photo");
    } catch {
      toast.error("Couldn't read that photo. Try another file.");
    }
  };

  const submit = async () => {
    if (saving) return;
    setTried(true);
    if (error) {
      document.getElementById("cat-name")?.focus();
      return;
    }
    setSaving(true);
    try {
      // dishes start on the standard setup; sizes and prep station are chosen per dish on Add item
      const s = await addSection({
        label,
        emoji: draft.emoji,
        photo: draft.photo && !draft.photo.startsWith("data:") && !draft.photo.startsWith("blob:") ? draft.photo : undefined,
        tint: draft.tint,
        foodType: "desi",
        station: "Kitchen",
        costRatio: COST_RATIO_FOR.desi,
      });
      toast.success(`${s.label} added`, { description: "It's on the POS and on Menu now." });
      onCreated(s);
    } catch (err) {
      toast.error("Category not saved", {
        description: err instanceof Error ? err.message : "Check permissions and try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  const showError = (tried && !!error) || !!taken;
  const neighbours = sections.slice(-2);

  return (
    <>
      {/* outside the form, so the editor's keys and drops don't reach it */}
      <PhotoEditor
        round
        src={cropping?.src ?? null}
        initial={cropping?.edit}
        onCancel={() => setCropping(null)}
        onApply={(result, edit) => {
          setPhoto(result);
          setOriginal({ src: cropping!.src, edit });
          setCropping(null);
        }}
      />
      <form
        noValidate
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void submit();
          }
        }}
      >
        {/* header */}
        <header className="flex items-start justify-between gap-4 border-b border-[#f0eeec] px-6 py-5 sm:px-7 dark:border-white/[0.07]">
          <div className="min-w-0">
            <DialogTitle className="text-[20px] font-semibold tracking-[-0.02em] text-[#1c1917] dark:text-white">New category</DialogTitle>
            <DialogDescription className="mt-0.5 text-[13px] text-[#78716c] dark:text-white/55">Groups dishes on the POS. It&apos;s live on every till as soon as you add it.</DialogDescription>
          </div>
          <button type="button" onClick={onCancel} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-[#a8a29e] transition-colors hover:bg-[#f5f5f4] hover:text-[#1c1917] dark:hover:bg-white/10 dark:hover:text-white">
            <X className="size-[18px]" />
          </button>
        </header>

        {/* body: form | preview (stacked and scrolling together on phones) */}
        <div className="grid min-h-0 flex-1 overflow-y-auto [scrollbar-width:none] md:grid-cols-[minmax(0,1fr)_320px] md:overflow-hidden [&::-webkit-scrollbar]:hidden">
          <div className="min-w-0 overscroll-contain px-6 py-6 [scrollbar-width:none] sm:px-7 md:overflow-y-auto [&::-webkit-scrollbar]:hidden">
            {/* POS button */}
            <section>
              <label htmlFor="cat-name" className="mb-1.5 flex items-baseline justify-between text-[13px] font-medium text-[#44403c] dark:text-white/80">
                Name
                <span className={cn("text-[12px] font-normal tabular-nums", label.length >= MAX_NAME ? "text-[#c2410c] dark:text-[#fdba74]" : "text-[#a8a29e]")}>
                  {label.length}/{MAX_NAME}
                </span>
              </label>
              <input
                id="cat-name"
                value={name}
                onChange={(e) => setName(e.target.value.slice(0, MAX_NAME))}
                placeholder="e.g. Shawarma, Chinese, Family deals"
                autoComplete="off"
                aria-invalid={showError}
                aria-describedby={showError ? "cat-name-error" : undefined}
                className={cn(
                  "h-12 w-full rounded-xl border bg-white px-4 text-[15px] font-medium text-[#1c1917] shadow-[0_1px_2px_rgba(28,25,23,0.04)] outline-none placeholder:font-normal placeholder:text-[#c4c0bc] focus:border-[#ea580c] focus:ring-4 focus:ring-[#ea580c]/12 dark:bg-white/[0.04] dark:text-white",
                  showError ? "border-red-300" : "border-[#e7e5e4] dark:border-white/10",
                )}
              />
              {showError && (
                <p id="cat-name-error" className="mt-1.5 text-[12.5px] text-red-600">
                  {error}
                </p>
              )}

              {/* look: colour or photo */}
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                <span className="text-[13px] font-medium text-[#44403c] dark:text-white/80">Button look</span>
                <div role="tablist" aria-label="Button look" className="flex rounded-full bg-[#f5f5f4] p-1 dark:bg-white/[0.06]">
                  {(["photo", "colour"] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      role="tab"
                      aria-selected={look === l}
                      onClick={() => setLook(l)}
                      className={cn(
                        "h-8 rounded-full px-4 text-[12.5px] font-medium capitalize transition-colors",
                        look === l ? "bg-white text-[#1c1917] shadow-sm dark:bg-white/15 dark:text-white" : "text-[#78716c] hover:text-[#1c1917] dark:hover:text-white",
                      )}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>

              {look === "colour" ? (
                <div role="radiogroup" aria-label="Button colour" className="mt-3 flex flex-wrap items-center gap-2.5 rounded-2xl border border-[#f0eeec] bg-[#fafaf9] p-3 dark:border-white/[0.07] dark:bg-white/[0.03]">
                  <SectionCover section={{ label: draft.label, emoji: draft.emoji, tint }} className="mr-1 size-12 text-[18px]" />
                  {SECTION_TINTS.map((c) => {
                    const on = c === tint;
                    return (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        aria-label={`Colour ${c}`}
                        onClick={() => setTint(c)}
                        className={cn("grid size-8 place-items-center rounded-full ring-offset-2 ring-offset-[#fafaf9] transition-[box-shadow,transform] hover:scale-110 dark:ring-offset-[#1c1917]", on && "ring-2")}
                        style={{ backgroundColor: c, ["--tw-ring-color" as string]: c }}
                      >
                        {on && <Check className="size-3.5 text-white" strokeWidth={3} />}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    takeFile(e.dataTransfer.files?.[0]);
                  }}
                  className={cn(
                    "mt-3 flex items-center gap-4 rounded-2xl border border-dashed p-3 transition-colors",
                    dragging ? "border-[#ea580c] bg-[#fff7ed] dark:bg-[#ea580c]/10" : "border-[#e2deda] bg-[#fafaf9] dark:border-white/10 dark:bg-white/[0.03]",
                  )}
                >
                  {photo ? (
                    <SectionCover section={{ label: draft.label, emoji: draft.emoji, photo }} className="size-14" />
                  ) : (
                    <span className="grid size-14 shrink-0 place-items-center rounded-full bg-white text-[#a8a29e] ring-1 ring-[#e7e5e4] dark:bg-white/[0.06] dark:ring-white/10">
                      <ImageUp className="size-5" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-medium text-[#1c1917] dark:text-white">{photo ? "Photo added" : "Drop a photo here"}</p>
                    <p className="text-[12px] text-[#a8a29e]">{photo ? "Ready for the POS" : "You can crop it next · JPG, PNG or WebP"}</p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    {photo && (
                      <button type="button" onClick={() => setPhoto(undefined)} className="h-9 rounded-full px-3 text-[12.5px] font-medium text-[#78716c] hover:bg-white hover:text-[#1c1917] dark:hover:bg-white/10 dark:hover:text-white">
                        Remove
                      </button>
                    )}
                    {photo && original && (
                      <button type="button" onClick={() => setCropping(original)} className="flex h-9 items-center gap-1.5 rounded-full border border-[#e7e5e4] bg-white px-3.5 text-[12.5px] font-medium text-[#1c1917] shadow-sm hover:border-[#a8a29e] dark:border-white/10 dark:bg-white/10 dark:text-white">
                        <Crop className="size-3.5" /> Crop
                      </button>
                    )}
                    <button type="button" onClick={() => fileRef.current?.click()} className="h-9 rounded-full border border-[#e7e5e4] bg-white px-3.5 text-[12.5px] font-medium text-[#1c1917] shadow-sm hover:border-[#a8a29e] dark:border-white/10 dark:bg-white/10 dark:text-white">
                      {photo ? "Replace" : "Upload"}
                    </button>
                  </div>
                  <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => (takeFile(e.target.files?.[0]), (e.target.value = ""))} />
                </div>
              )}
            </section>

          </div>

          {/* live preview */}
          <aside aria-label="Preview" className="overscroll-contain border-t border-[#f0eeec] bg-[#fafaf9] px-6 py-6 [scrollbar-width:none] md:overflow-y-auto md:border-t-0 md:border-l [&::-webkit-scrollbar]:hidden dark:border-white/[0.07] dark:bg-white/[0.02]">
            <p className="flex items-center gap-2 text-[11.5px] font-medium tracking-[0.08em] text-[#a8a29e] uppercase">
              <span className="size-1.5 rounded-full bg-[#22c55e]" /> Live preview
            </p>

            {/* the POS category row */}
            <div className="mt-3 rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(28,25,23,0.05),0_8px_24px_-16px_rgba(28,25,23,0.25)] ring-1 ring-black/[0.04] dark:bg-card dark:ring-white/[0.06]">
              <p className="text-[12px] font-medium text-[#78716c] dark:text-white/55">On the POS</p>
              <div className="mt-3 flex items-start justify-between gap-2" aria-hidden>
                {neighbours.map((n) => (
                  <span key={n.id} className="flex w-[64px] flex-col items-center gap-1.5 opacity-40">
                    <SectionCover section={n} className="size-[52px] text-[18px]" />
                    <span className="w-full truncate text-center text-[11px] font-medium text-[#3f3f46] dark:text-white/70">{n.label}</span>
                  </span>
                ))}
                <span className="flex w-[80px] flex-col items-center gap-1.5">
                  <span className="rounded-full ring-2 ring-[#f26b2a] ring-offset-2 ring-offset-white dark:ring-offset-card">
                    <SectionCover section={draft} className="size-[52px] text-[18px]" />
                  </span>
                  <span className={cn("w-full truncate text-center text-[11.5px] font-semibold", label ? "text-[#e2541b]" : "text-[#c4c0bc]")}>{draft.label}</span>
                </span>
              </div>
              <div className="mt-4 rounded-xl border border-dashed border-[#e7e5e4] px-3 py-3 text-center text-[12px] text-[#a8a29e] dark:border-white/10">
                No dishes yet. The next item you save here shows up in this tab.
              </div>
            </div>

          </aside>
        </div>

        {/* footer */}
        <footer className="flex items-center justify-between gap-3 border-t border-[#f0eeec] bg-white px-6 py-4 sm:px-7 dark:border-white/[0.07] dark:bg-popover">
          <p className="hidden items-center gap-1.5 text-[12px] text-[#a8a29e] sm:flex">
            <kbd className="rounded-md border border-[#e7e5e4] bg-[#fafaf9] px-1.5 py-0.5 font-sans text-[11px] text-[#57534e] dark:border-white/10 dark:bg-white/5 dark:text-white/60">Esc</kbd> to close
            <span className="mx-1">·</span>
            <kbd className="rounded-md border border-[#e7e5e4] bg-[#fafaf9] px-1.5 py-0.5 font-sans text-[11px] text-[#57534e] dark:border-white/10 dark:bg-white/5 dark:text-white/60">Ctrl ↵</kbd> to add
          </p>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={onCancel} className="h-11 rounded-full px-5 text-[13.5px] font-medium text-[#57534e] transition-colors hover:bg-[#f5f5f4] dark:text-white/70 dark:hover:bg-white/10">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex h-11 items-center gap-2 rounded-full bg-[#ea580c] px-6 text-[13.5px] font-semibold text-white transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-[#c2410c] active:scale-[0.97] disabled:opacity-60"
            >
              {saving ? "Adding…" : "Add"}
            </button>
          </div>
        </footer>
      </form>
    </>
  );
}
