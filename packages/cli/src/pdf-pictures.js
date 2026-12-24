// A picture in PDF, shown from the SVG a build makes of it (#907; notes/specs/delivery-modes.md, "A picture in PDF").
// The engine names the SVG (`contour.pdf.svg`) in the page; each surface that places the files a page shows makes it here,
// from the PDF, in place of copying a file. Poppler's pdftocairo makes it, of the first page, to standard output, and the
// build writes it as it writes any file of its output; pdfinfo, which comes with it, counts the pages.
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { mkdirGuarded, writeFileGuarded } from './lib/safe-write.js';

const isFileOn = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

/**
 * The PDF a name the page shows is made from, read from `folder` (`contour.pdf.svg` → `contour.pdf`), where that PDF is
 * there; null for any other name. A file of that name beside the PDF is the SVG made of it, made again at each build.
 */
export const pdfOfShown = (name, folder) => {
  if (!/\.pdf\.svg$/i.test(name)) return null;
  const pdf = name.slice(0, -'.svg'.length);
  return isFileOn(resolve(folder, pdf)) ? pdf : null;
};

/** Whether a file is the SVG made of the PDF beside it, which a copy of its folder leaves out: each build makes it again. */
export const isMadeSvg = (path) => /\.pdf\.svg$/i.test(path) && isFileOn(path.slice(0, -'.svg'.length));

/**
 * What a run says once of its pictures in PDF, each by the name it is said by (from the build's own folder, so that two
 * files of one name stay two): those of several pages, those that could not be read, and those not made for want of the tool.
 */
export const pdfSayings = () => ({ pages: new Map(), unreadable: new Map(), notMade: [] });

/** The SVG of the PDF at `from`, its first page, as bytes; null where it is not made, which `said` keeps under `name`. */
export function pdfSvg(from, name, said) {
  const made = spawnSync('pdftocairo', ['-svg', '-f', '1', '-l', '1', from, '-'], { maxBuffer: 1 << 28 });
  if (made.error?.code === 'ENOENT') { if (!said.notMade.includes(name)) said.notMade.push(name); return null; }
  if (made.error || made.status !== 0) {
    // Poppler's last line says why; the lines before it are warnings it gave on its way ("May not be a PDF file").
    const lines = String(made.error?.message ?? made.stderr ?? '').trim().split('\n').map((l) => l.trim()).filter(Boolean);
    said.unreadable.set(name, lines[lines.length - 1] ?? '');
    return null;
  }
  const info = spawnSync('pdfinfo', [from], { encoding: 'utf8' });
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info.stdout ?? '')?.[1] ?? 1);
  if (pages > 1) said.pages.set(name, pages);
  return made.stdout;
}

/** Make the SVG of the PDF at `from` at `to`, a file of the build's output, written as any is (#413). Whether it was made. */
export function makePdfPicture(from, to, name, said) {
  const svg = pdfSvg(from, name, said);
  if (svg === null) return false;
  mkdirGuarded(dirname(to));
  writeFileGuarded(to, svg, null);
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
