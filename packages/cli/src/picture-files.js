// The files a converter writes for the pictures a document holds (#677; notes/specs/interchange.md, "Export through
// Pandoc's tree" and "Paths an import writes"): stated once, for the export, the import, and the guards that run an
// import from a stored tree, so that each names the same files.

import { createHash } from 'node:crypto';
import { basename, dirname, extname, join, resolve } from 'node:path';

/** A picture's file name, from its bytes and its kind (its extension): the same picture is one file. */
export const pictureFileName = (bytes, extension) => `${createHash('sha1').update(bytes).digest('hex')}.${extension}`;

/** The name the import gives a picture a file holds inside: from its bytes, with its own extension. */
export const heldPictureName = (path, bytes) => pictureFileName(bytes, (extname(path).slice(1) || 'bin').toLowerCase());

/** Each picture a file holds inside, by its path in the file, and the name the import gives it. */
export const heldPictureNames = (media) => Object.fromEntries(media.map((m) => [m.path, heldPictureName(m.path, m.bytes)]));

/**
 * Where an import writes the pictures its file holds: a folder beside the output, named after it, as the export's
 * (`paper-media/` beside `paper.emd`); for standard output, after the source, in the current folder. `base` is the
 * output's folder, which the output names the pictures from.
 */
export function picturesFolder(input, output, cwd = process.cwd()) {
  const base = output ? dirname(resolve(output)) : cwd;
  const named = basename(output ?? input);
  return { base, folder: join(base, `${basename(named, extname(named))}-media`) };
}
