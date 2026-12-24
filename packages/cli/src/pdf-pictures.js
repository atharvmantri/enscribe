// A picture in PDF, shown from the SVG a build makes of it (#907; notes/specs/delivery-modes.md, "A picture in PDF").
// The engine names the SVG (`contour.pdf.svg`) in the page; each surface that places the files a page shows makes it here,
// from the PDF, in place of copying a file, into its own output. Poppler's pdftocairo makes it, of the first page; pdfinfo,
// which comes with it, counts the pages.
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { mkdirGuarded } from './lib/safe-write.js';

/** The PDF a name the page shows is made from (`contour.pdf.svg` → `contour.pdf`), or null for a file of the author's. */
export const pdfOfShown = (name) => (/\.pdf\.svg$/i.test(name) ? name.slice(0, -'.svg'.length) : null);

/** What a run says once of its pictures in PDF: those of several pages, and those not made for want of the tool. */
export const pdfSayings = () => ({ pages: new Map(), notMade: [], unreadable: new Map() });

/**
 * Make the SVG of the PDF at `from`, its first page, at `to`. `name` is the PDF as the document names it, for what the run
 * says (`said`, pdfSayings). Returns whether it was made.
 */
export function makePdfPicture(from, to, name, said) {
  mkdirGuarded(dirname(to));
  const made = spawnSync('pdftocairo', ['-svg', '-f', '1', '-l', '1', from, to], { encoding: 'utf8' });
  if (made.error?.code === 'ENOENT') { if (!said.notMade.includes(name)) said.notMade.push(name); return false; }
  // A PDF pdftocairo cannot read is the author's file: said, and the build goes on.
  if (made.error || made.status !== 0) { said.unreadable.set(name, (made.error?.message ?? made.stderr ?? '').trim().split('\n')[0]); return false; }
  const info = spawnSync('pdfinfo', [from], { encoding: 'utf8' });
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info.stdout ?? '')?.[1] ?? 1);
  if (pages > 1) said.pages.set(name, pages);
  return true;
}

/** The lines a run says of its pictures in PDF, each once (conditions 2 and 3 of reply 70). */
export function pdfLines(said) {
  const lines = [...said.pages].map(([name, pages]) => `${name} has ${pages} pages: the page shows its first`);
  for (const [name, why] of said.unreadable) lines.push(`${name} could not be read as a PDF, so the page does not show it${why ? `: ${why}` : ''}`);
  if (said.notMade.length) {
    lines.push(`pdftocairo is not found, so the page does not show its ${said.notMade.length === 1 ? 'picture' : 'pictures'} in PDF: ${said.notMade.join(', ')}. `
      + 'pdftocairo comes with Poppler (https://poppler.freedesktop.org); install it and build again.');
  }
  return lines;
}
