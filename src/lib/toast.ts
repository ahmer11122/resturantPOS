import { toast as sonner, type ExternalToast } from "sonner";

/**
 * Screen-scoped toasts.
 *
 * Every toast is stamped with the screen it was raised on (its route), and each screen's <Toaster>
 * only renders toasts carrying its own stamp. So a kitchen toast shows on the Kitchen screen only,
 * a Tables toast on Tables only, and nothing "follows" the cashier to another screen after they
 * navigate away.
 *
 * Use this instead of importing `toast` from "sonner" directly. The API is identical.
 */

/** The scope id of a route: "/kitchen/" and "/kitchen" are the same screen, "" is the overview "/". */
export function screenScope(pathname: string): string {
  const clean = pathname.split(/[?#]/)[0].replace(/\/+$/, "");
  return clean || "/";
}

/** The screen the user is looking at right now (read at call time, so it is never stale). */
function currentScope(): string | undefined {
  return typeof window === "undefined" ? undefined : screenScope(window.location.pathname);
}

/** Ids of the toasts raised on each screen, so they can all be dismissed when the user leaves it. */
const live = new Map<string, Set<string | number>>();

/** Close every toast that belongs to a screen (called when the user navigates away from it). */
export function dismissScope(scope: string) {
  live.get(scope)?.forEach((id) => sonner.dismiss(id));
  live.delete(scope);
}

type Msg = Parameters<typeof sonner>[0];
type Fn = (message: Msg, data?: ExternalToast) => string | number;

/** Stamp the toast with the current screen and remember its id under that screen. */
const scoped =
  (fn: Fn) =>
  (message: Msg, data?: ExternalToast) => {
    const toasterId = data?.toasterId ?? currentScope();
    const id = fn(message, { ...data, toasterId });
    if (toasterId) {
      const set = live.get(toasterId) ?? new Set();
      set.add(id);
      live.set(toasterId, set);
    }
    return id;
  };

export const toast = Object.assign(scoped(sonner), {
  success: scoped(sonner.success),
  error: scoped(sonner.error),
  info: scoped(sonner.info),
  warning: scoped(sonner.warning),
  message: scoped(sonner.message),
  loading: scoped(sonner.loading),
  dismiss: sonner.dismiss,
});
