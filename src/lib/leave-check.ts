// Lets an open page with unsaved edits ask before the top bar (which sits outside that page) goes elsewhere.
// Only the IPD patient file uses it; on every other page nothing is set and the top bar navigates as usual.

type LeaveCheck = (href: string) => boolean;
let current: LeaveCheck | null = null;

/** Set by the open page. Returns the clean-up. */
export function setLeaveCheck(check: LeaveCheck): () => void {
  current = check;
  return () => { if (current === check) current = null; };
}

/** True when the page has stopped the navigation and is asking the user. */
export function stoppedByPage(href: string): boolean {
  return current?.(href) ?? false;
}
