"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  MapPinned,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api-client";
import { cleanMoneyInput, parseMoney, rs } from "@/lib/format";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";
import type { DeliveryZoneDto } from "@/server/services/delivery";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

interface ZoneFormState {
  name: string;
  fee: string;
  minOrder: string;
  freeAbove: string;
  etaMins: string;
  sortOrder: string;
  active: boolean;
}

const EMPTY_FORM: ZoneFormState = {
  name: "",
  fee: "150",
  minOrder: "0",
  freeAbove: "",
  etaMins: "35",
  sortOrder: "0",
  active: true,
};

function formFromZone(zone: DeliveryZoneDto): ZoneFormState {
  return {
    name: zone.name,
    fee: String(zone.fee),
    minOrder: String(zone.minOrder),
    freeAbove: zone.freeAbove !== null ? String(zone.freeAbove) : "",
    etaMins: String(zone.etaMins),
    sortOrder: String(zone.sortOrder),
    active: zone.active,
  };
}

export function ZonesEditor({ canManageZones }: { canManageZones: boolean }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<DeliveryZoneDto | null>(null);
  const [form, setForm] = useState<ZoneFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [deletingZone, setDeletingZone] = useState<DeliveryZoneDto | null>(null);

  const zonesQuery = useQuery({
    queryKey: ["delivery", "zones"],
    queryFn: ({ signal }) =>
      apiGet<{ zones: DeliveryZoneDto[] }>("/api/delivery/zones", { signal }),
  });

  const invalidateZones = () => {
    void queryClient.invalidateQueries({ queryKey: ["delivery"] });
  };

  const saveMutation = useMutation({
    mutationFn: async (payload: {
      id: string | null;
      body: {
        name: string;
        fee: number;
        minOrder: number;
        freeAbove: number | null;
        etaMins: number;
        sortOrder: number;
        active: boolean;
      };
    }) => {
      if (payload.id) {
        return apiPatch<{ zone: DeliveryZoneDto }>(
          `/api/delivery/zones/${payload.id}`,
          payload.body,
        );
      }
      return apiPost<{ zone: DeliveryZoneDto }>("/api/delivery/zones", payload.body);
    },
    onSuccess: (res, vars) => {
      invalidateZones();
      setDialogOpen(false);
      setEditing(null);
      setFormError(null);
      toast.success(
        vars.id ? `Updated "${res.zone.name}"` : `Added delivery zone "${res.zone.name}"`,
      );
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : "Could not save delivery zone";
      setFormError(msg);
      toast.error(msg);
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      apiPatch<{ zone: DeliveryZoneDto }>(`/api/delivery/zones/${id}`, { active }),
    onSuccess: (res) => {
      invalidateZones();
      toast.success(
        res.zone.active
          ? `"${res.zone.name}" is now active`
          : `"${res.zone.name}" paused`,
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not update zone status");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiDelete<{ deletedId: string }>(`/api/delivery/zones/${id}`),
    onSuccess: () => {
      const name = deletingZone?.name;
      setDeletingZone(null);
      invalidateZones();
      toast.success(name ? `Deleted "${name}"` : "Delivery zone deleted");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not delete delivery zone");
    },
  });

  const openCreate = () => {
    const nextSort = zonesQuery.data?.zones.length ?? 0;
    setEditing(null);
    setForm({ ...EMPTY_FORM, sortOrder: String(nextSort) });
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (zone: DeliveryZoneDto) => {
    setEditing(zone);
    setForm(formFromZone(zone));
    setFormError(null);
    setDialogOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const name = form.name.trim();
    if (!name) {
      setFormError("Zone name is required.");
      return;
    }
    const fee = parseMoney(form.fee);
    const minOrder = parseMoney(form.minOrder);
    const freeAbove = form.freeAbove.trim() === "" ? null : parseMoney(form.freeAbove);
    const etaMins = Math.round(Number(form.etaMins));
    const sortOrder = Math.max(0, Math.round(Number(form.sortOrder) || 0));

    if (!Number.isFinite(etaMins) || etaMins < 5 || etaMins > 240) {
      setFormError("ETA must be between 5 and 240 minutes.");
      return;
    }

    setFormError(null);
    saveMutation.mutate({
      id: editing?.id ?? null,
      body: {
        name,
        fee,
        minOrder,
        freeAbove,
        etaMins,
        sortOrder,
        active: form.active,
      },
    });
  };

  if (zonesQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-11 w-full max-w-sm rounded-full" />
        <Skeleton className="h-72 w-full rounded-[23px]" />
      </div>
    );
  }

  if (zonesQuery.isError) {
    return (
      <div className="flex flex-col items-center justify-center rounded-[23px] border border-[#ece8e4] bg-white px-6 py-14 text-center dark:border-white/[0.08] dark:bg-card">
        <AlertCircle className="size-8 text-destructive" />
        <h2 className="mt-3 text-base font-semibold">Could not load delivery zones</h2>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">
          {zonesQuery.error instanceof Error
            ? zonesQuery.error.message
            : "Check the server connection and try again."}
        </p>
        <Button
          type="button"
          onClick={() => void zonesQuery.refetch()}
          className="mt-5 min-h-11 rounded-full px-5 transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
        >
          <RefreshCw className="size-4" />
          Retry
        </Button>
      </div>
    );
  }

  const allZones = zonesQuery.data?.zones ?? [];
  const q = search.trim().toLowerCase();
  const filtered = q
    ? allZones.filter((z) => z.name.toLowerCase().includes(q))
    : allZones;

  return (
    <div className="space-y-5">
      {!canManageZones && (
        <div className="rounded-2xl border border-[#ece8e4] bg-[#faf9f7] px-4 py-3 text-sm text-[#57534e] dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-white/70">
          Viewing zones in read-only mode. Managers can add, edit, pause, or delete delivery zones.
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className={cn(SEARCH_FIELD, "min-h-11 w-full sm:w-80")}>
          <Search className={SEARCH_FIELD_ICON} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search zones…"
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </label>

        {canManageZones && (
          <Button
            type="button"
            onClick={openCreate}
            className="min-h-11 rounded-full bg-[#e2541b] px-5 text-white hover:bg-[#c2410c] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] dark:bg-[#e8601f] dark:hover:bg-[#d95216]"
          >
            <Plus className="size-4" />
            <span>New zone</span>
          </Button>
        )}
      </div>

      <div className="overflow-hidden rounded-[23px] bg-white ring-1 ring-[#ece8e4] shadow-[0_1px_2px_rgba(28,25,23,0.03),0_10px_28px_-22px_rgba(28,25,23,0.22)] dark:bg-card dark:shadow-none dark:ring-white/[0.07]">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <span className="grid size-12 place-items-center rounded-full bg-[#fff4ec] text-[#e2541b] dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]">
              <MapPinned className="size-6" />
            </span>
            <h2 className="mt-3 text-base font-semibold">
              {allZones.length === 0 ? "No delivery zones yet" : "No matching zones"}
            </h2>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              {allZones.length === 0
                ? "Add neighborhoods or radii with their delivery fee, minimum order, and free-delivery threshold."
                : "Try clearing the search query to see all configured zones."}
            </p>
            {allZones.length === 0 && canManageZones && (
              <Button
                type="button"
                onClick={openCreate}
                className="mt-5 min-h-11 rounded-full bg-[#e2541b] px-5 text-white hover:bg-[#c2410c] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
              >
                <Plus className="size-4" />
                Add first zone
              </Button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table w-full min-w-[720px] border-collapse">
              <thead>
                <tr>
                  <th>Zone</th>
                  <th>Fee</th>
                  <th>Min order</th>
                  <th>Free above</th>
                  <th>ETA</th>
                  <th>Status</th>
                  <th>Order</th>
                  {canManageZones && <th className="text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((zone) => (
                  <tr
                    key={zone.id}
                    className="transition-colors duration-150 hover:bg-[#faf9f7]/80 dark:hover:bg-white/[0.02]"
                  >
                    <td className="font-medium text-foreground">{zone.name}</td>
                    <td className="font-semibold tabular-nums">{rs(zone.fee)}</td>
                    <td className="tabular-nums text-muted-foreground">
                      {zone.minOrder > 0 ? rs(zone.minOrder) : "—"}
                    </td>
                    <td className="tabular-nums text-muted-foreground">
                      {zone.freeAbove !== null && zone.freeAbove > 0
                        ? rs(zone.freeAbove)
                        : "—"}
                    </td>
                    <td className="tabular-nums text-muted-foreground">
                      {zone.etaMins} min
                    </td>
                    <td>
                      <div className="inline-flex items-center gap-2">
                        {canManageZones && (
                          <Switch
                            checked={zone.active}
                            disabled={toggleMutation.isPending}
                            onCheckedChange={(checked) =>
                              toggleMutation.mutate({ id: zone.id, active: checked })
                            }
                            aria-label={`Toggle ${zone.name} active status`}
                          />
                        )}
                        <Badge
                          variant={zone.active ? "secondary" : "outline"}
                          className={cn(
                            zone.active &&
                              "bg-[#ecfdf5] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]",
                          )}
                        >
                          {zone.active ? "Active" : "Paused"}
                        </Badge>
                      </div>
                    </td>
                    <td className="tabular-nums text-muted-foreground">{zone.sortOrder}</td>
                    {canManageZones && (
                      <td>
                        <div className="inline-flex items-center justify-end gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => openEdit(zone)}
                            aria-label={`Edit ${zone.name}`}
                            className="size-11 rounded-full transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.95]"
                          >
                            <Pencil className="size-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => setDeletingZone(zone)}
                            aria-label={`Delete ${zone.name}`}
                            className="size-11 rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.95]"
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit delivery zone" : "New delivery zone"}</DialogTitle>
            <DialogDescription>
              Configure fee, minimum order subtotal, free-delivery threshold, and estimated time.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="zone-name">Zone name</Label>
              <Input
                id="zone-name"
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="e.g. Gulberg III, DHA Phase 5"
                className="h-11 rounded-xl"
                maxLength={80}
                autoFocus
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="zone-fee">Delivery fee (Rs)</Label>
                <Input
                  id="zone-fee"
                  inputMode="numeric"
                  value={form.fee}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, fee: cleanMoneyInput(e.target.value, 6) }))
                  }
                  className="h-11 rounded-xl tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="zone-min">Min order (Rs)</Label>
                <Input
                  id="zone-min"
                  inputMode="numeric"
                  value={form.minOrder}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      minOrder: cleanMoneyInput(e.target.value, 7),
                    }))
                  }
                  className="h-11 rounded-xl tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="zone-free">Free above (Rs)</Label>
                <Input
                  id="zone-free"
                  inputMode="numeric"
                  value={form.freeAbove}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      freeAbove: cleanMoneyInput(e.target.value, 7),
                    }))
                  }
                  placeholder="Optional"
                  className="h-11 rounded-xl tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="zone-eta">ETA (minutes)</Label>
                <Input
                  id="zone-eta"
                  inputMode="numeric"
                  value={form.etaMins}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      etaMins: e.target.value.replace(/[^\d]/g, "").slice(0, 3),
                    }))
                  }
                  className="h-11 rounded-xl tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 items-end gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="zone-sort">Sort order</Label>
                <Input
                  id="zone-sort"
                  inputMode="numeric"
                  value={form.sortOrder}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      sortOrder: e.target.value.replace(/[^\d]/g, "").slice(0, 4),
                    }))
                  }
                  className="h-11 rounded-xl tabular-nums"
                />
              </div>
              <label className="flex min-h-11 cursor-pointer items-center justify-between rounded-xl border px-3.5">
                <span className="text-sm font-medium">Active</span>
                <Switch
                  checked={form.active}
                  onCheckedChange={(checked) =>
                    setForm((prev) => ({ ...prev, active: checked }))
                  }
                />
              </label>
            </div>

            {formError && (
              <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {formError}
              </p>
            )}

            <DialogFooter className="-mx-6 -mb-6 rounded-b-2xl px-6">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                className="min-h-11 rounded-full px-5 transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saveMutation.isPending}
                className="min-h-11 rounded-full bg-[#e2541b] px-5 text-white hover:bg-[#c2410c] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
              >
                {saveMutation.isPending
                  ? "Saving…"
                  : editing
                    ? "Save changes"
                    : "Create zone"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deletingZone)}
        onOpenChange={(open) => {
          if (!open) setDeletingZone(null);
        }}
      >
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete delivery zone?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{deletingZone?.name}&rdquo; will be removed from active zone choices.
              Existing orders keep the delivery fee already calculated on them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11 rounded-full px-5">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (deletingZone) deleteMutation.mutate(deletingZone.id);
              }}
              className="min-h-11 rounded-full px-5"
            >
              {deleteMutation.isPending ? "Deleting…" : "Delete zone"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
