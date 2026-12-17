// Names made from words: a page's file or route, and a heading's address. Two rules, stated here once each.

/** A page's slug from a title: lower case, a run of anything but a to z and digits is one `-`, none at the ends; '' when
 *  nothing is left. Used for what becomes a file name or a route (which letters those keep is #588's question). */
export function slugifyPage(s) {
  return (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** A heading's address from the words of its title (#643; toc-and-numbering.md, "A heading's address"): `sec:`, then the
 *  words in lower case, the letters and digits of every script kept (a vowel sign or an accent belongs to its letter),
 *  a run of anything else one `-`. Null when the words hold no letter and no digit. */
export function headingAddress(words) {
  const kept = words.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  return kept ? `sec:${kept}` : null;
}

/** `candidate`, or with `-2`, `-3`, … the first that is not in `used`; recorded there. */
export function uniqueId(candidate, used) {
  let id = candidate;
  let n = 2;
  while (used.has(id)) id = `${candidate}-${n++}`;
  used.add(id);
  return id;
}
