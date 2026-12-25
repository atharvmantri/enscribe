// #33 / #333: margin-column CSS — the layout for margin notes (relocated numbered
// notes: `note-position=margin` for every note, or per-note `<note position=margin>`).
//
// Injected as a scoped <style> ONLY when a document uses the margin — i.e. when
// applySidenotes relocated ≥1 note into the column. A default (bottom-footnote)
// document gets nothing added — the margin is opt-in / additive, and existing
// fixtures stay byte-identical. A STRING CONSTANT, not an fs read, so the browser
// bundle stays fs-free (matching CHAPTER_NAV_JS / SCROLL_SPY_JS).
//
// Reuses the base `.enscribe-layout` / `.enscribe-body` chrome and the
// `--enscribe-*` tokens from the consumer's default.css (the same dependency the
// ToC layout has). Everything is scoped to `.enscribe-layout--margin`, so nothing
// here affects a non-margin document.
//
// Below the breakpoint the relocated `sidenote` copy hides and the bottom
// <note-list> shows (the fallback); at/above it, the copy floats into the right
// margin gutter beside its marker, and its entry in the list hides (#773: that one
// only). Precise top-alignment to a marker's line, and
// pixel-tuning the ToC+margin combination, need JS / further CSS work (deferred #33).

export const MARGIN_CSS = `/* Margin column (#33) — margin notes relocated beside their markers; injected only when used. */

/* ── Default / narrow (the mobile fallback) ────────────────────────────────── */
/* The relocated margin copy hides here; the bottom note-list shows instead. */
sidenote { display: none; }

/* The notes' width, said once: every column, gutter and offset below is worked out from it, and a book's right
   margin is as wide as it (book-navigation.md, "The columns"). */
.enscribe-layout--margin { --enscribe-margin-notes-width: 18rem; }

/* A website resets the body's reading width. Keep a margin-note page within the usual text measure
   there too; a standalone page already inherits that limit from body. */
@media (max-width: 899.98px) {
  .enscribe-site .enscribe-layout--margin {
    max-width: var(--enscribe-content-width);
    margin-left: auto;
    margin-right: auto;
    padding: 0 var(--enscribe-content-padding);
  }
}

@media (min-width: 900px) {
  /* Relax the body cap so body + margin gutter can be wider (mirrors the ToC
     layout); only when a margin layout is present. */
  body:has(.enscribe-layout--margin) { max-width: none; padding: 0; }

  .enscribe-layout--margin {
    margin: 0 auto;
    padding: 0 var(--enscribe-content-padding);
    /* the readable body column plus a margin gutter to its right */
    max-width: calc(var(--enscribe-content-width) + var(--enscribe-space-12) + var(--enscribe-margin-notes-width));
  }

  /* The body keeps the readable measure; the gutter to its right holds the notes. */
  .enscribe-layout--margin .enscribe-body {
    max-width: var(--enscribe-content-width);
    margin-right: calc(var(--enscribe-space-12) + var(--enscribe-margin-notes-width));
  }

  /* The margin copy floats into the right gutter, near its anchor. */
  .enscribe-layout--margin sidenote {
    display: block;
    float: right;
    clear: right;
    width: var(--enscribe-margin-notes-width);
    margin-right: calc(-1 * var(--enscribe-margin-notes-width));
    margin-bottom: var(--enscribe-space-3);
    font-size: var(--enscribe-text-sm);
    line-height: var(--enscribe-line-height-tight);
    color: var(--enscribe-text-secondary);
    text-indent: 0;
  }

  /* The note number, carried verbatim from the bottom-list <sup>. */
  .enscribe-layout--margin sidenote > sup {
    font-family: var(--enscribe-font-sans);
    font-size: var(--enscribe-text-xs);
    color: var(--enscribe-link);
    margin-right: var(--enscribe-space-1);
  }

  /* An entry of the list whose own copy stands in the margin; and a list with nothing else in it. */
  .enscribe-layout--margin note-list li.in-margin,
  .enscribe-layout--margin note-list:not(:has(li:not(.in-margin))) { display: none; }

  /* ── ARTICLE ToC + margin combined (#33 part 2, folded loose end) ───────────
     An ARTICLE with BOTH a ToC sidebar and margin content uses a three-track
     grid — ToC | body | margin gutter, or body | margin gutter | ToC when the
     contents are on the right — so the floats land in a real gutter track
     instead of overrunning the ToC layout's two-column grid.
     #459 part 1: gated :not(.enscribe-layout--book) — a book ALWAYS carries
     .enscribe-layout--toc (BOOK_LAYOUT), so this rule used to match books too and
     manufacture a phantom third track that fought the book's own 3-column grid and
     dropped the on-this-page rail into the note gutter (the "two grids on one
     wrapper" collision). Books now route margin through their own section below. */
  .enscribe-layout--toc.enscribe-layout--margin:not(.enscribe-layout--book) {
    display: grid;
    grid-template-columns: 14rem minmax(0, var(--enscribe-content-width)) var(--enscribe-margin-notes-width);
    grid-template-areas: "contents text notes";
    column-gap: var(--enscribe-space-12);
    max-width: calc(14rem + var(--enscribe-content-width) + var(--enscribe-margin-notes-width) + 2 * var(--enscribe-space-12));
  }
  /* Contents on the right (#705; sidenotes.md, "Beside a contents sidebar"): the notes keep their place next to the
     text, and the contents move to the right edge. default.css places each part by its column's name
     (toc-and-numbering.md, "The columns"); these rules add the notes' column and order the names. */
  .enscribe-layout--toc-right.enscribe-layout--margin:not(.enscribe-layout--book) {
    grid-template-columns: minmax(0, var(--enscribe-content-width)) var(--enscribe-margin-notes-width) 14rem;
    grid-template-areas: "text notes contents";
  }
  /* In a grid with a notes' column — an article's beside its contents, or a book's right margin (below) — the
     notes' column is a track right of the text, on either side the contents stand, so the body keeps no margin
     of its own and the floats cross the column gap, not the single-layout negative margin against the body. */
  .enscribe-layout--toc.enscribe-layout--margin .enscribe-body { margin-right: 0; }
  .enscribe-layout--toc.enscribe-layout--margin sidenote {
    margin-right: calc(-1 * (var(--enscribe-margin-notes-width) + var(--enscribe-space-12)));
  }

  /* ── BOOK + margin notes (book-navigation.md, "The columns"; #952) ───────────
     A book lays out every page in its own three columns (default.css), whatever
     lists it shows, and each margin is as wide as what stands in it. The notes
     stand in the right margin, so here, and only here, that margin is as wide as
     the notes; the text keeps its width and its place. A list in the right margin
     stays in place above the notes, which pass behind it (the stacking rule). */
  .enscribe-layout--book.enscribe-layout--margin { --enscribe-book-margin-right: var(--enscribe-margin-notes-width); }
}
`;
