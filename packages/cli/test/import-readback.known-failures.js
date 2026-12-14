// Known failures of the read-back law (#187) — the import guard's registry.
//
// The guard (import-readback.test.js) holds this file to the rules in round-trip-law.js.
//
// Each entry names the classes that block that input under its command. The lists were
// measured, not guessed (#187, first slice): a class was confirmed by a minimal input that
// shows it alone, or by a scratch prototype that switched its fix on and saw the failure go.
// A class is recorded where its failure starts: a defect that an input meets only because of
// another class's output is recorded under that other class (see R7).
//
// HIDDEN CLASSES were found by switching the hiding class off in a prototype, and an entry that
// lists one says which:
//   ws-collapsed:  R7's, with the XML's layout whitespace collapsed to one space.
//
// CLASSES: the roots new with this law. A root the register guard has already found keeps its
// id in register-roundtrip.known-failures.js, and the guard reads both tables, so a root is
// stated once. The R is for "read-back"; the guard checks that no id is in both tables. Each
// root says where it is: an importer, the import command, the serializer, the parser, the
// reader or the language.
export const CLASSES = {
  R7: { root: 'packages/cli/src/jats-import — text keeps the XML\'s layout whitespace (a line break and the next line\'s indentation), which the parser never produces: a tag\'s content that ends with a line break renders with it directly, and trimmed when it is read back', owner: 'jats-import-gaps (#513)' },
  R9: { root: 'packages/enscribe/src/interpreter/lib/parse-inline.js parseInlineCellToMdast() — it runs recursive content without the flow-tag list the render pipeline passes, so a <note> read in a table cell loses the paragraph the same note keeps in prose; plain .emd shows it too', owner: 'cell-parse-steps (#531)' },
};

// KNOWN_FAILURES: input → command → the classes that block it.
export const KNOWN_FAILURES = {
  'packages/cli/test/fixtures/document-57-jats-complex-table.xml': { 'import-jats --emd': ['R7', 'R9'] },
  'packages/cli/test/fixtures/import-readback/jats/layout-whitespace.xml': { 'import-jats --emd': ['R7'] },
  'packages/cli/test/fixtures/pnas_sample.xml': { 'import-jats --emd': ['R7'] },
};
