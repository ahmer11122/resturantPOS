/*
 * "Open this person's profile" from anywhere (the account menu's My profile): the Staff screen picks the request up
 * when it mounts, or straight away if it is already open, and clears it.
 */

let pending: string | null = null;
const listeners = new Set<() => void>();

export function openStaffProfile(memberId: string) {
  pending = memberId;
  listeners.forEach((l) => l());
}

export const subscribeStaffFocus = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export const pendingStaffFocus = () => pending;

export function clearStaffFocus() {
  pending = null;
}
