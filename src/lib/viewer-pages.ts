// Every page of the app shows who else is viewing it. On a patient's page that means the same
// file, record or profile; any other page is known by its address.

export type ViewerPageKind = "ipd" | "ot" | "counselling" | "emr" | "profile" | "visits";

/** How often an open page says it is still open. */
export const VIEWER_BEAT_MS = 15_000;

const PATHS: [RegExp, ViewerPageKind][] = [
  [/^\/ipd\/([^/]+)$/, "ipd"],
  [/^\/ot\/([^/]+)$/, "ot"],
  [/^\/counselling\/([^/]+)$/, "counselling"],
  [/^\/emr\/([^/]+)$/, "emr"],
  [/^\/patients\/([^/]+)$/, "profile"],
  [/^\/patients\/([^/]+)\/visits$/, "visits"],
];

/** "/ipd/abc" is "ipd:abc" (one patient's page); "/ipd" is "page:/ipd" (a shared page). */
export function viewerPage(pathname: string): string {
  for (const [path, kind] of PATHS) {
    const m = path.exec(pathname);
    if (m) { try { return `${kind}:${decodeURIComponent(m[1])}`; } catch { break; } }
  }
  return `page:${pathname}`;
}
