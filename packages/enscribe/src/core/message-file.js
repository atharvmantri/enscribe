// The file a message is about (#619; delivery-modes.md, "A message names its own file").
//
// A book or an article may be written over several files. Assembly writes each file's one name into every place of
// what it read from that file (master-document.md, "The files assembly reads"; recursive-content-spec.md, "A place
// says its file"), and a message made with a node keeps the node's place. This is the one place that reads the name:
// every channel that turns a message into words asks it (the terminal and its summary, the page's record, the
// browser's console), and so does a step that keeps a count for each file.
//
// POSIX-style, no `node:path`: this module runs in the browser too.

import { composeRel } from './paths.js';

/**
 * The file a place stands in, as the command was given its file: the place's one name joined to the folder of
 * `given`, or `given` itself when the place says no file (the master's own text) or there is no place.
 *
 * @param {object|null|undefined} place - a position `{ start, end }` or a point
 * @param {string} [given] - the path of the file the run was given, as the command spelled it
 * @returns {string|undefined}
 */
export function placeFile(place, given) {
  const point = place && typeof place === 'object' && 'start' in place ? place.start : place;
  const name = point?.file;
  if (!name) return given || undefined;
  return given ? composeRel(String(given), name) : name;
}

/**
 * The file a message is about. VFile sets a message's `file` to the run's own path; the message's place says the
 * file it stands in when that is another file.
 *
 * @param {object} message - a vfile message (or a plain object with `file` and `place`)
 * @returns {string|undefined}
 */
export function messageFile(message) {
  return placeFile(message?.place, message?.file || message?.path);
}
