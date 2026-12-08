/**
 * Every anchors and events document version this build can read: the ONE list
 * of each, on `project-version.ts`'s precedent.
 *
 * ## Why this is its own module with no imports
 *
 * Both lists are read from the transform (`session.ts`'s `loadSession`) AND the
 * Electron main process (`app/src/library-items.ts`, the take scanner).
 * `tsconfig.node.json` refuses anything that reaches DOM-typed code, and
 * `session.ts` does, so the main process cannot import the list from there.
 * A file that imports nothing can be read by both.
 *
 * ## What it is fixing
 *
 * The anchors list used to be restated by hand in both places, with a comment
 * claiming the two "cannot share a constant" and a test that regex-parsed both
 * sources to keep them equal. They had already drifted once (STC-262: the
 * transform was widened to v2 and the scanner was not, so every new recording
 * would have been listed as unsupported). Adding a version is now one edit
 * here; `app/test/take-list.test.ts` holds the list to the schemas on disk.
 */
export const ANCHORS_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] as const;

export type AnchorsVersion = (typeof ANCHORS_VERSIONS)[number];

export function isAnchorsVersion(v: unknown): v is AnchorsVersion {
  return (ANCHORS_VERSIONS as readonly unknown[]).includes(v);
}

export const EVENTS_VERSIONS = [1, 2, 3] as const;

export type EventsVersion = (typeof EVENTS_VERSIONS)[number];

export function isEventsVersion(v: unknown): v is EventsVersion {
  return (EVENTS_VERSIONS as readonly unknown[]).includes(v);
}
