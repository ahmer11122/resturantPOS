"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Popover } from "radix-ui";
import { Award, Check, Loader2, Phone, Plus, Search, UserPlus, UserRound, Wallet, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { apiGet, apiPost } from "@/lib/api-client";
import { rs } from "@/lib/format";
import { phoneText, useSettings } from "@/lib/use-settings";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

export interface CustomerPickerItem {
  id: string;
  homeBranchId: string;
  name: string;
  phone: string;
  area: string;
  address?: string;
  notes?: string;
  creditLimit: number;
  creditBalance: number;
  availableCredit: number;
  loyaltyPoints: number;
}

interface CustomerPickerProps {
  value: CustomerPickerItem | null;
  onChange: (customer: CustomerPickerItem | null) => void;
  onInspect?: (customer: CustomerPickerItem) => void;
  placeholder?: string;
  disabled?: boolean;
  allowClear?: boolean;
  className?: string;
}

/**
 * Reusable customer search + quick-create picker for POS & Bills.
 */
export function CustomerPicker({
  value,
  onChange,
  onInspect,
  placeholder = "Search customer by name or phone…",
  disabled,
  allowClear = true,
  className,
}: CustomerPickerProps) {
  const settings = useSettings();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [area, setArea] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 180);
    return () => clearTimeout(t);
  }, [query]);

  const customersQuery = useQuery({
    queryKey: ["customers", "picker", debounced],
    queryFn: () =>
      apiGet<{ customers: CustomerPickerItem[] }>(
        debounced ? `/api/customers?q=${encodeURIComponent(debounced)}` : "/api/customers",
      ),
    enabled: open,
    staleTime: 10_000,
  });

  const rows = customersQuery.data?.customers ?? [];

  const openQuickCreate = () => {
    const raw = query.trim();
    const digits = raw.replace(/\D/g, "");
    if (digits.length >= 5) {
      setPhone(raw);
      setName("");
    } else {
      setName(raw);
      setPhone("");
    }
    setArea("");
    setFormError(null);
    setCreating(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();
    if (!trimmedName) {
      setFormError("Enter the customer's name.");
      return;
    }
    if (trimmedPhone.length < 5) {
      setFormError("Enter a valid phone number.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const res = await apiPost<{ customer: CustomerPickerItem }>("/api/customers", {
        name: trimmedName,
        phone: trimmedPhone,
        area: area.trim(),
      });
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
      onChange(res.customer);
      setCreating(false);
      setOpen(false);
      setQuery("");
      toast.success(`Added ${res.customer.name}`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not create customer.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={cn("min-w-0", className)}>
      <Popover.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setCreating(false);
            setFormError(null);
          }
        }}
      >
        <div className="flex items-center gap-1.5">
          <Popover.Trigger asChild disabled={disabled}>
            <button
              type="button"
              disabled={disabled}
              aria-label={value ? `Customer: ${value.name}` : "Attach customer"}
              className={cn(
                "flex h-10 min-w-0 flex-1 items-center gap-2 rounded-[12px] border border-input bg-background px-3 text-left text-[13.5px] transition-[border-color,background-color,transform] duration-150 ease-[var(--ease-out)] outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-brand/40 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50",
                value && "border-brand/35 bg-brand-soft/45 dark:bg-brand/10",
              )}
            >
              <UserRound className={cn("size-4 shrink-0", value ? "text-brand" : "text-muted-foreground")} />
              {value ? (
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="truncate font-semibold text-foreground">{value.name}</span>
                  <span className="hidden truncate text-[12px] text-muted-foreground tabular-nums sm:inline">
                    {phoneText(value.phone, settings)}
                  </span>
                  {value.loyaltyPoints > 0 && (
                    <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 tabular-nums dark:bg-amber-500/20 dark:text-amber-200">
                      <Award className="size-3" />
                      {value.loyaltyPoints}
                    </span>
                  )}
                </span>
              ) : (
                <span className="truncate text-muted-foreground">{placeholder}</span>
              )}
            </button>
          </Popover.Trigger>

          {value && onInspect && (
            <button
              type="button"
              onClick={() => onInspect(value)}
              className="inline-flex h-10 shrink-0 items-center rounded-[12px] border border-input bg-background px-3 text-[12.5px] font-semibold text-foreground transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
            >
              Details
            </button>
          )}

          {value && allowClear && !disabled && (
            <button
              type="button"
              aria-label="Remove customer"
              onClick={() => onChange(null)}
              className="grid size-10 shrink-0 place-items-center rounded-[12px] border border-input bg-background text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted hover:text-foreground active:scale-[0.95]"
            >
              <X className="size-4" />
            </button>
          )}
        </div>

        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={6}
            collisionPadding={12}
            className="z-50 w-[min(360px,calc(100vw-1.5rem))] origin-(--radix-popover-content-transform-origin) overflow-hidden rounded-[16px] border bg-popover text-popover-foreground shadow-[0_20px_48px_-18px_rgba(28,25,23,0.32)] duration-[160ms] ease-[var(--ease-out)] outline-none data-[state=closed]:pointer-events-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-closed:duration-[120ms]"
          >
            {creating ? (
              <form onSubmit={(e) => void handleCreate(e)} className="space-y-3 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-[13.5px] font-semibold">
                    <UserPlus className="size-4 text-brand" />
                    Quick add customer
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setCreating(false);
                      setFormError(null);
                    }}
                    className="rounded-lg px-2 py-1 text-[12px] font-medium text-muted-foreground transition-[color,background-color] duration-150 hover:bg-muted hover:text-foreground"
                  >
                    Back
                  </button>
                </div>

                <div className="space-y-2">
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Full name"
                    autoFocus
                    className="h-9 rounded-[10px] text-[13.5px]"
                  />
                  <div className="relative">
                    <Phone className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="Phone (e.g. 0300 1234567)"
                      inputMode="tel"
                      className="h-9 rounded-[10px] pl-8 text-[13.5px] tabular-nums"
                    />
                  </div>
                  <Input
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    placeholder="Area / neighbourhood (optional)"
                    className="h-9 rounded-[10px] text-[13.5px]"
                  />
                </div>

                {formError && <p className="text-[12px] font-medium text-destructive">{formError}</p>}

                <div className="flex justify-end gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setCreating(false)}
                    className="h-9 rounded-[10px] border px-3 text-[12.5px] font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-brand px-3.5 text-[12.5px] font-semibold text-brand-foreground transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97] disabled:opacity-50"
                  >
                    {saving && <Loader2 className="size-3.5 animate-spin" />}
                    Add customer
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex flex-col">
                <div className="flex items-center gap-2 border-b px-3 py-2.5">
                  <Search className="size-4 shrink-0 text-muted-foreground" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Name, phone or area…"
                    autoFocus
                    className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-muted-foreground"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      aria-label="Clear search"
                      className="grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>

                <div className="max-h-[260px] overflow-y-auto p-1.5 [scrollbar-width:thin]">
                  {customersQuery.isLoading ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-[12.5px] text-muted-foreground">
                      <Loader2 className="size-4 animate-spin" />
                      Searching…
                    </div>
                  ) : customersQuery.isError ? (
                    <p className="px-3 py-6 text-center text-[12.5px] text-destructive">
                      Could not load customers.
                    </p>
                  ) : rows.length === 0 ? (
                    <div className="px-3 py-6 text-center">
                      <p className="text-[13px] font-medium text-foreground">
                        {debounced ? `No match for “${debounced}”` : "No customers yet"}
                      </p>
                      <p className="mt-1 text-[12px] text-muted-foreground">
                        Add a customer to track khata balance and loyalty points.
                      </p>
                    </div>
                  ) : (
                    <ul className="space-y-0.5">
                      {rows.map((c) => {
                        const selected = value?.id === c.id;
                        return (
                          <li key={c.id}>
                            <button
                              type="button"
                              onClick={() => {
                                onChange(c);
                                setOpen(false);
                                setQuery("");
                              }}
                              className={cn(
                                "flex w-full items-start gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.985]",
                                selected ? "bg-brand-soft/70 dark:bg-brand/15" : "hover:bg-muted/70",
                              )}
                            >
                              <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-semibold text-foreground uppercase">
                                {c.name.slice(0, 2)}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  <span className="truncate text-[13px] font-semibold text-foreground">
                                    {c.name}
                                  </span>
                                  {selected && <Check className="size-3.5 shrink-0 text-brand" strokeWidth={2.6} />}
                                </span>
                                <span className="block truncate text-[12px] text-muted-foreground tabular-nums">
                                  {phoneText(c.phone, settings)}
                                  {c.area ? ` · ${c.area}` : ""}
                                </span>
                                {(c.creditBalance > 0 || c.loyaltyPoints > 0) && (
                                  <span className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-medium tabular-nums">
                                    {c.creditBalance > 0 && (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-1.5 py-px text-destructive">
                                        <Wallet className="size-2.5" />
                                        {rs(c.creditBalance)} due
                                      </span>
                                    )}
                                    {c.loyaltyPoints > 0 && (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-1.5 py-px text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
                                        <Award className="size-2.5" />
                                        {c.loyaltyPoints} pts
                                      </span>
                                    )}
                                  </span>
                                )}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <div className="border-t bg-muted/30 p-1.5">
                  <button
                    type="button"
                    onClick={openQuickCreate}
                    className="flex h-9 w-full items-center justify-center gap-1.5 rounded-[10px] text-[12.5px] font-semibold text-brand transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-brand-soft/60 active:scale-[0.98]"
                  >
                    <Plus className="size-4" />
                    Quick create customer
                  </button>
                </div>
              </div>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
