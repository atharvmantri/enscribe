/**
 * The word a cross-reference prints for each id prefix (#559): the one statement of it.
 *
 * The colon-prefix of a target id ("eqn" in "eqn:newton") selects the word, and the reference
 * reads "equation 1". The xref-resolution plugin reads it (computeXrefText, the only place
 * reference text is made); a document's `<config xref-prefix-{prefix}=…>` overrides a word for
 * that document. The docs generator publishes it as the table in the `<xref>` reference section
 * (docs-gen/generate-docs.mjs), which `docs:check` holds, so a new prefix is added here once and
 * appears there. Filesystem-free and dependency-free, as everything in core/ is
 * (notes/specs/core.md).
 */
export const DEFAULT_PREFIXES = {
  eqn:  'equation',
  fig:  'figure',
  note: 'note',
  tab:  'table',
  sec:  'section',
  code: 'listing',   // G4: code-block sigil registration (PG-6)
  thm:  'theorem',
  lem:  'lemma',
  cor:  'corollary',     // Phase 3 slice 3a (2026-05-28)
  prop: 'proposition',   // Phase 3 slice 3a (2026-05-28)
  def:  'definition',
  ex:   'example',
  rem:  'remark',        // #374: a numbered remark's xref shows "remark N", not a bare number
  prf:  'proof',         // #374: a numbered proof's xref shows "proof N", not a bare number
  box:  'box',           // #31: numbered <aside> own counter (in-text "box 1"; caption label "Box 1.")
  mp:   'minipage',      // #115: numbered <minipage> own counter (in-text "minipage 1"; caption label "Minipage 1.")
  // #57 Layer 2: book-part headings (registered + numbered when section
  // numbering is on). chapter → arabic, appendix → alphabetic ("A"); a cross-reference to
  // either renders the word + enumerator ("chapter 1", "appendix A").
  chapter: 'chapter',
  app:     'appendix',
  part:    'part',
};
