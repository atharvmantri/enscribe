// The reason a file could not be read, in plain words: without Node's error code and without the path
// it tried (principles.md, "A file that cannot be read is said in plain words"; #713, #574).
//
// A Node file-system error reads `EACCES: permission denied, open '/home/…/refs.bib'`: the code, Node's own
// description, then the absolute path on the author's computer. Only the description is kept: `permission
// denied`. A message names the file as the author wrote it and stands at the line where they wrote it, so the
// path adds nothing, and a built page that showed it would publish a folder of the author's. Other readers'
// reasons (a fetch's `HTTP 500 Internal Server Error`, an editor's map) carry no path and pass as they are.
//
// A file that is not there has one reason, whoever reads it (#919): `file not found`, for the disk's ENOENT and
// for a fetch answered "not found" (HTTP 404, the status kept on the error by the fetch that threw it). Each
// message keeps its own sentence around the reason (principles.md, "A file that is not there is `file not found`,
// wherever it is said").
//
// One function for every reader: the reader of named files (interpreter/lib/named-files.js), the
// assembler (master-document/assemble.js), and in the command line the website's published sources
// (static-website.js), the input's read and the JATS package's copies (cli.js), the guarded writes and
// copies (lib/safe-write.js), a failure to write the output (bin/enscribe.js), and the fetches of the browser and
// the command line (lib/preload-library-sources.js; a live page's main file and its website's pages, browser.js).

/** The reason for a file that is not there, on the disk or on the web (#919). */
export const FILE_NOT_FOUND = 'file not found';

/** The reason for a folder that is not there: one a file is to be written into (#930). */
export const FOLDER_NOT_FOUND = 'folder not found';

/**
 * @param {unknown} err - what the read threw
 * @returns {string} the reason, with no error code and no path
 */
export function readFailureReason(err) {
  if (err?.code === 'ENOENT' || err?.status === 404) return FILE_NOT_FOUND;
  const message = String(err?.message ?? err);
  // Node's own error: `<code>: <description>, <syscall> <paths>`. The code and the syscall with its paths go, whether
  // or not the error names a path (`EISDIR: illegal operation on a directory, read` names none).
  if (typeof err?.code === 'string' && message.startsWith(`${err.code}: `)) {
    const rest = message.slice(err.code.length + 2);
    const tail = typeof err.syscall === 'string' ? rest.lastIndexOf(`, ${err.syscall}`) : -1;
    return tail >= 0 ? rest.slice(0, tail) : rest;
  }
  if (typeof err?.path === 'string' && err.path !== '') return message.split(err.path).join('…');
  return message;
}
