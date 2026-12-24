// #133 / #626: the async load of the files a document names, for the runtimes that must fetch them.
//
// The interpreter pipeline is synchronous, but a browser read (and any URL, in either runtime) needs an
// async fetch that cannot run inside it. So the runtimes read, then fetch what they missed: the global
// pass reads each file through the one reader (lib/named-files.js), which keeps the run's record; the
// names the record says nobody could read are loaded here (`preloadSources(names, loadOne)` → a name →
// { content } | { error } map), and the pass runs again with them given (file.data
// [ENSCRIBE_LOADED_SOURCES]), until nothing is missing. A file that fails to load renders visibly
// (always-renders). The sync pipeline is untouched; the async work is confined to this step.

import { readFailureReason } from '../../core/read-failure.js';

/**
 * Load every unique src via `loadOne`, returning a src → result map. always-
 * resolves: a load failure is captured as `{ error }` (never throws), so the
 * downstream sync render can show a visible error for that source rather than
 * aborting the whole document.
 *
 * @param {string[]} srcs - src strings to load (deduped here).
 * @param {(src: string) => Promise<string>} loadOne - runtime loader (fetch / fs read).
 * @returns {Promise<Record<string, { content: string } | { error: string }>>}
 */
export async function preloadSources(srcs, loadOne) {
  const out = {};
  await Promise.all(
    [...new Set(srcs)].map(async (src) => {
      try {
        out[src] = { content: await loadOne(src) };
      } catch (err) {
        // The reason in plain words: a fetch answered "not found" is `file not found`, as a file not on the disk is (#919).
        out[src] = { error: readFailureReason(err), ...(err?.status ? { status: err.status } : {}) };   // a fetch's HTTP status
      }
    }),
  );
  return out;
}
