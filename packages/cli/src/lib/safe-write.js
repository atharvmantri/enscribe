// The ONE guarded filesystem-write module for the CLI (#413 no-stack sweep).
//
// Every CLI file write / copy routes through here so that an fs failure — a missing parent directory
// (ENOENT), a directory where a file was expected (EISDIR), a path segment that is not a directory
// (ENOTDIR), no permission (EACCES) — becomes a clean, named `CliError` that names the path and the
// remedy, rather than Node's own message reaching run()'s top-level catch. This
// generalizes emit()'s C1 write-guard (cli.js) to the sibling raw writes the audit found: the
// jats-package XML, the website pages + their asset copies, the separate-pages book pages, and the
// live-shell write. A greppable source guard (test/no-stack.test.js) forbids a bare writeFileSync /
// copyFileSync / cpSync / mkdirSync from reappearing outside this module, keeping the "no CLI path leaks a stack"
// invariant honest as new write sites are added. The importer's temporary files for Pandoc (pandoc-import.js,
// latex-source.js) are written here too, so that a TMPDIR that is not there or a full disk is a refusal, not
// called a fault inside Enscribe (#918).

import { writeFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, statSync, realpathSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { CliError } from './cli-error.js';
import { readFailureReason, FOLDER_NOT_FOUND } from '@enscribejs/enscribe/core/read-failure';

/** Map an fs error to a clean, remedy-bearing CliError. `verb` reads in the message ("write" / "copy to"). */
function fsCliError(verb, path, e) {
  // The folder it goes into is not there: the one wording for a thing that is not there (principles.md; #930).
  if (e.code === 'ENOENT') return new CliError(`cannot ${verb} ${path}: ${FOLDER_NOT_FOUND}`);
  if (e.code === 'EISDIR') return new CliError(`cannot ${verb} ${path}: that path is a directory (give a file path)`);
  if (e.code === 'ENOTDIR') return new CliError(`cannot ${verb} ${path}: a path segment is not a directory`);
  if (e.code === 'EACCES') return new CliError(`cannot ${verb} ${path}: permission denied`);
  return new CliError(`could not ${verb} ${path}: ${readFailureReason(e)}`);
}

/** writeFileSync, but an fs failure becomes a clean CliError naming the path. */
export function writeFileGuarded(path, data, encoding = 'utf8') {
  try { writeFileSync(path, data, encoding); }
  catch (e) { throw fsCliError('write', path, e); }
}

/** copyFileSync, but an fs failure becomes a clean CliError naming the destination, or the source when it is the
 *  source that is not there ("could not read …: file not found"; #919). */
export function copyFileGuarded(src, dest) {
  try { copyFileSync(src, dest); }
  catch (e) { throw e.code === 'ENOENT' && !existsSync(src) ? readError(src, e) : fsCliError('copy to', dest, e); }
}

/** A source that cannot be read, as a clean error naming it (the destination's words, in fsCliError, do not fit). */
function readError(path, e) {
  if (e.code === 'EACCES') return new CliError(`cannot read ${path}: permission denied`);
  return new CliError(`could not read ${path}: ${readFailureReason(e)}`);
}

/**
 * Copy a folder as files (#727): each file inside, at any depth, and each link as the file or folder it points to, as
 * a page's own files are copied (copyFileGuarded follows a link). So a built site holds the files its pages name, not
 * links that lead outside it. What cannot be copied is returned, with what it is, for the caller to say (reply 22:
 * "Just report what actually happened"): a link that points to nothing, a link that leads round in a loop, a link to a
 * folder that holds it (followed, it would never end), and an entry that is neither a file nor a folder. Anything
 * else that cannot be read is a clean error, as a file that cannot be copied is.
 * (Node's cpSync copies a link inside a folder as a link, even when told to follow links.)
 * @returns {Array<{ path: string, why: string }>} paths inside `src` (`sub/old.png`) and what each is
 */
export function copyFolderGuarded(src, dest) {
  const notCopied = [];
  let real;
  try { real = realpathSync(src); } catch (e) { throw readError(src, e); }
  copyInto(src, dest, '', [real], notCopied);
  return notCopied;
}

// `above`: the real paths of this folder and the folders that hold it. A link back to one of them is not followed; a
// link to a folder beside it is copied, under the link's name, as the folder itself is under its own.
function copyInto(src, dest, inside, above, notCopied) {
  let entries;
  try { entries = readdirSync(src, { withFileTypes: true }); } catch (e) { throw readError(src, e); }
  mkdirGuarded(dest);
  for (const entry of entries) {
    const from = join(src, entry.name);
    const path = inside ? `${inside}/${entry.name}` : entry.name;
    let target;
    try { target = statSync(from); } catch (e) {
      if (entry.isSymbolicLink() && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) { notCopied.push({ path, why: 'is a link that points to nothing' }); continue; }
      if (entry.isSymbolicLink() && e.code === 'ELOOP') { notCopied.push({ path, why: 'is a link that leads round in a loop' }); continue; }
      throw readError(from, e);
    }
    if (target.isDirectory()) {
      let real;
      try { real = realpathSync(from); } catch (e) { throw readError(from, e); }
      if (above.includes(real)) { notCopied.push({ path, why: 'is a link to a folder that holds it' }); continue; }
      copyInto(from, join(dest, entry.name), path, [...above, real], notCopied);
    } else if (target.isFile()) copyFileGuarded(from, join(dest, entry.name));
    else notCopied.push({ path, why: 'is neither a file nor a folder' });
  }
}

/** mkdirSync (recursive), but an fs failure becomes a clean CliError naming the path — so a `-o` that
 *  points at an existing FILE (ENOTDIR / EEXIST) errors cleanly rather than leaking a stack. */
export function mkdirGuarded(path, opts = { recursive: true }) {
  try { mkdirSync(path, opts); }
  catch (e) { throw fsCliError('create directory', path, e); }
}

/** mkdtempSync, but an fs failure becomes a clean CliError naming the folder it could not make: the folder a call to
 *  Pandoc works in, under the system's temporary folder (TMPDIR). Returns the folder's path. (#918) */
export function mkdtempGuarded(prefix) {
  try { return mkdtempSync(prefix); }
  catch (e) { throw fsCliError('create directory', `${prefix}XXXXXX`, e); }
}
