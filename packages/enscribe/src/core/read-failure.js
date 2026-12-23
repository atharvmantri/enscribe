// The reason a file could not be read, in plain words: without Node's error code and without the path
// it tried (principles.md, "A file that cannot be read is said in plain words"; #713, #574).
//
// A Node file-system error reads `ENOENT: no such file or directory, open '/home/…/refs.bib'`: the code,
// Node's own description, then the absolute path on the author's computer. Only the description is
// kept: `no such file or directory`. A message names the file as the author wrote it and stands at the
// line where they wrote it, so the path adds nothing, and a built page that showed it would publish a
// folder of the author's. Other readers' reasons (a browser's `HTTP 404 Not Found`, an editor's map)
// carry no path and pass as they are.
//
// One function for every reader: the reader of named files (interpreter/lib/named-files.js), the
// assembler (master-document/assemble.js) and the website's published sources (the CLI's
// static-website.js).

/**
 * @param {unknown} err - what the read threw
 * @returns {string} the reason, with no error code and no path
 */
export function readFailureReason(err) {
  const message = String(err?.message ?? err);
  if (typeof err?.path === 'string' && err.path !== '') {
    const plain = /^[A-Z][A-Z0-9_]*: ([^,]+)/.exec(message);
    return plain ? plain[1] : message.split(err.path).join('…');
  }
  return message;
}
