// What still keeps a document of the acceptance set from holding every check (#679; notes/specs/lift-lower-round-trip.md,
// "The acceptance set" and "The real papers"). The guard (import-readback.test.js) fails on a mark or a lost marker this
// file does not list, and on an entry that no longer holds, so the lists only shrink. The finish line's first point holds
// when FAULTS lists nothing.
//
// FAULTS: document → `marks`, each error mark its page shows, and `gone`, each marker gone from its page with no line,
// each with the issue that removes it.
// SAID: document → each marker gone from the page that a line of the run says without quoting it → the row whose line
// that is. Not a fault: the run says what took it.

export const FAULTS = {
};

export const SAID = {
};
