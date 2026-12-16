// Word files for the tests, made from text (#677; notes/specs/interchange.md, "The Word table", "An example").
//
// Word saves a document in one readable file too, "Word XML Document": a `<pkg:package>` holding every part
// of the document as a `<pkg:part>` (Flat OPC). The Word table's examples are written in it, and so is every
// Word input a test makes, so that a reader of the test sees what the file holds. A `.docx` is the same parts,
// zipped: `wordFile` packs them. Pandoc reads the `.docx`, not the single file.

const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DOC_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
/** The prefixes Word's markup is written with, as each part's root declares them. */
const PREFIXES = [
  ['w', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'],
  ['r', DOC_RELS],
  ['wp', 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'],
  ['a', 'http://schemas.openxmlformats.org/drawingml/2006/main'],
  ['pic', 'http://schemas.openxmlformats.org/drawingml/2006/picture'],
  ['v', 'urn:schemas-microsoft-com:vml'],
  ['mc', 'http://schemas.openxmlformats.org/markup-compatibility/2006'],
  ['m', 'http://schemas.openxmlformats.org/officeDocument/2006/math'],
  ['wps', 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape'],
  ['wpg', 'http://schemas.microsoft.com/office/word/2010/wordprocessingGroup'],
].map(([p, uri]) => `xmlns:${p}="${uri}"`).join(' ');

const attribute = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A zip of `[name, bytes]` entries, each stored as it is, with no time of its own: the same parts give the same bytes. */
function zip(entries) {
  const files = [];
  const directory = [];
  let at = 0;
  for (const [name, bytes] of entries) {
    const path = Buffer.from(name, 'utf8');
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); // the version needed; no flags, stored, 1980-01-01 00:00
    head.writeUInt16LE(0x21, 8);
    head.writeUInt32LE(crc32(bytes), 10);
    head.writeUInt32LE(bytes.length, 14);
    head.writeUInt32LE(bytes.length, 18);
    head.writeUInt16LE(path.length, 22);
    files.push(Buffer.from('PK\x03\x04', 'latin1'), head, path, bytes);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    directory.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, tail, path);
    at += 30 + path.length + bytes.length;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(entries.length, 4);
  end.writeUInt16LE(entries.length, 6);
  end.writeUInt32LE(list.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...files, list, Buffer.from('PK\x05\x06', 'latin1'), end]);
}

/** The `.docx` of a "Word XML Document": each of its parts an entry of the zip, with the list of their types. */
export function wordFile(text) {
  const parts = [...text.matchAll(/<pkg:part\s([^>]*)>\s*<pkg:(xmlData|binaryData)>([\s\S]*?)<\/pkg:\2>\s*<\/pkg:part>/g)].map(([, attrs, kind, data]) => ({
    name: /pkg:name="\/([^"]+)"/.exec(attrs)[1],
    type: /pkg:contentType="([^"]+)"/.exec(attrs)[1],
    bytes: kind === 'binaryData' ? Buffer.from(data, 'base64') : Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${data.trim()}`, 'utf8'),
  }));
  if (!parts.some((p) => p.name === '_rels/.rels')) throw new Error('word-file: a "Word XML Document" with no /_rels/.rels part');
  const types = `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>${
    parts.filter((p) => !p.name.endsWith('.rels')).map((p) => `<Override PartName="/${p.name}" ContentType="${p.type}"/>`).join('')}</Types>`;
  return zip([['[Content_Types].xml', Buffer.from(types, 'utf8')], ...parts.map((p) => [p.name, p.bytes])]);
}

const part = (name, type, xml) => `<pkg:part pkg:name="/${name}" pkg:contentType="${type}"><pkg:xmlData>${xml}</pkg:xmlData></pkg:part>`;
const relationships = (links) => `<Relationships xmlns="${RELS}">${Object.entries(links).map(([id, { type, target, external }]) => (
  `<Relationship Id="${id}" Type="${DOC_RELS}/${type}" Target="${attribute(target)}"${external ? ' TargetMode="External"' : ''}/>`)).join('')}</Relationships>`;

const TITLE_AND_HEADING = '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>';

/**
 * A "Word XML Document" from its body's markup. `links`: the body's relationships, `{ id: { type, target,
 * external } }`. `parts`: other parts under `word/`, `{ 'header1.xml': { root: 'hdr', xml, links } }`. `media`:
 * the files it holds, `{ 'word/media/image1.png': bytes }`. `styles`: the markup of its styles, a title's and a
 * first heading's when none is given.
 */
export function wordDocument(body, { links = {}, parts = {}, media = {}, styles = TITLE_AND_HEADING } = {}) {
  const rels = 'application/vnd.openxmlformats-package.relationships+xml';
  const word = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  const one = (name, root, xml, its, type) => part(`word/${name}`, `${word}.${type}+xml`, `<w:${root} ${PREFIXES}>${xml}</w:${root}>`)
    + (Object.keys(its ?? {}).length ? part(`word/${name.replace(/[^/]+$/, '_rels/$&.rels')}`, rels, relationships(its)) : '');
  return `<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">${
    part('_rels/.rels', rels, relationships({ rId1: { type: 'officeDocument', target: 'word/document.xml' } }))
  }${one('document.xml', 'document', `<w:body>${body}</w:body>`, { rStyles: { type: 'styles', target: 'styles.xml' }, ...links }, 'document.main')
  }${one('styles.xml', 'styles', styles, {}, 'styles')
  }${Object.entries(parts).map(([name, p]) => one(name, p.root, p.xml, p.links, name.replace(/\d*\.xml$/, ''))).join('')
  }${Object.entries(media).map(([name, bytes]) => `<pkg:part pkg:name="/${name}" pkg:contentType="application/octet-stream"><pkg:binaryData>${bytes.toString('base64')}</pkg:binaryData></pkg:part>`).join('')
  }</pkg:package>`;
}

// ─── Word's markup for the shapes the tests hold ──────────────────────────────

const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** A run of words. */
export const words = (s) => `<w:r><w:t xml:space="preserve">${escape(s)}</w:t></w:r>`;
/** A paragraph, in a style (`Title`, `Heading1`) where one is given. */
export const paragraph = (runs, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${runs}</w:p>`;
/** A style of a paragraph, its name and what it is based on; `numbering`, its own (`numbered`). */
export const paragraphStyle = (id, name, { basedOn, numbering = '' } = {}) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${basedOn ? `<w:basedOn w:val="${basedOn}"/>` : ''}${numbering ? `<w:pPr>${numbering}</w:pPr>` : ''}</w:style>`;
/** A numbering: the list (`w:num`) and the level, from 0, that a paragraph or a style takes; list 0 takes none. */
export const numbered = (list, level) => `<w:numPr>${level === undefined ? '' : `<w:ilvl w:val="${level}"/>`}<w:numId w:val="${list}"/></w:numPr>`;
/** The numbering part: each list's levels, by the text each shows (`%1.`, a bullet, nothing). */
export const numberings = (lists) => ({ root: 'numbering', xml: Object.entries(lists).map(([id, texts]) => `<w:abstractNum w:abstractNumId="${id}0">${texts.map((t, k) => `<w:lvl w:ilvl="${k}"><w:numFmt w:val="decimal"/><w:lvlText w:val="${t}"/></w:lvl>`).join('')}</w:abstractNum>`).join('')
  + Object.keys(lists).map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id}0"/></w:num>`).join('') });
const BY = 'w:id="1" w:author="Rae Quist" w:date="2026-12-14T10:00:00Z"';
/** A tracked insertion, and a tracked deletion. */
export const inserted = (s) => `<w:ins ${BY}>${words(s)}</w:ins>`;
export const deleted = (s) => `<w:del ${BY}><w:r><w:delText xml:space="preserve">${escape(s)}</w:delText></w:r></w:del>`;
/** A paragraph whose mark (its end) was inserted or deleted (`ins`, `del`) with changes tracked. */
export const markChanged = (kind, runs) => `<w:p><w:pPr><w:rPr><w:${kind} ${BY}/></w:rPr></w:pPr>${runs}</w:p>`;
/** Where comment `id` stands. */
export const commentAt = (id) => `<w:r><w:commentReference w:id="${id}"/></w:r>`;
/** A picture: `refs` names it by the body's relationships (`r:embed="rId1"` held, `r:link="rId2"` linked). */
export const picture = (refs, alt) => `<w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="457200"/><wp:docPr id="1" name="Picture" descr="${attribute(alt)}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip ${refs}/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
/** An SVG picture, with the PNG Word keeps of it: `png` and `svg` name them by the body's relationships. */
export const svgPicture = (png, svg) => picture(`r:embed="${png}"`, 'An SVG.').replace(/(<a:blip [^>]*)\/>/, `$1><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${svg}"/></a:ext></a:extLst></a:blip>`);
/** A picture in the markup older Words write. */
export const oldPicture = (refs) => `<w:r><w:pict><v:shape style="width:72pt;height:36pt"><v:imagedata ${refs}/></v:shape></w:pict></w:r>`;
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006';
const drawn = (uri, xml) => `<w:drawing><wp:inline><wp:extent cx="914400" cy="457200"/><wp:docPr id="2" name="Drawing"/><a:graphic><a:graphicData uri="${uri}">${xml}</a:graphicData></a:graphic></wp:inline></w:drawing>`;
/** A chart, and a SmartArt diagram, each as Word names it in the text. */
export const chart = () => `<w:r>${drawn(`${DRAWING}/chart`, `<c:chart xmlns:c="${DRAWING}/chart" r:id="rIdChart"/>`)}</w:r>`;
export const diagram = () => `<w:r>${drawn(`${DRAWING}/diagram`, `<dgm:relIds xmlns:dgm="${DRAWING}/diagram" r:dm="rIdData"/>`)}</w:r>`;
/** What Word draws twice: for itself, and for versions before 2010. Word declares the prefixes on the document's root (PREFIXES); declared
 *  on the drawing instead, Pandoc does not read the second one. */
export const drawnTwice = (first, second) => `<w:r><mc:AlternateContent><mc:Choice Requires="wps">${first}</mc:Choice><mc:Fallback>${second}</mc:Fallback></mc:AlternateContent></w:r>`;
const MS = 'http://schemas.microsoft.com/office/word/2010/wordprocessing';
const older = (paragraphs, shape) => `<v:${shape} style="width:72pt"><v:textbox><w:txbxContent>${paragraphs}</w:txbxContent></v:textbox></v:${shape}>`;
const newer = (paragraphs) => `<wps:wsp><wps:txbx><w:txbxContent>${paragraphs}</w:txbxContent></wps:txbx></wps:wsp>`;
/** A text box of some paragraphs, in a shape of the older drawing (`shape`, the usual one; `oval`); and one as older versions draw it. */
export const textBox = (paragraphs, shape = 'shape') => drawnTwice(drawn(`${MS}Shape`, newer(paragraphs)), `<w:pict>${older(paragraphs, shape)}</w:pict>`);
/** The same with its place on the page as Word's cover pages give it: drawn twice itself, inside the first drawing. */
export const placedTextBox = (paragraphs, shape) => textBox(paragraphs, shape).replace('<wp:inline>', `<wp:inline>${drawnTwice('<wp:positionH/>', '<wp:positionH><wp:posOffset>1</wp:posOffset></wp:positionH>').slice('<w:r>'.length, -'</w:r>'.length)}`);
export const oldTextBox = (paragraphs) => `<w:r><w:pict>${older(paragraphs, 'shape')}</w:pict></w:r>`;
/** A group of text boxes, and a group of pictures the file holds, by their relationships. */
export const boxGroup = (...boxes) => drawnTwice(drawn(`${MS}Group`, `<wpg:wgp>${boxes.map(newer).join('')}</wpg:wgp>`), `<w:pict><v:group>${boxes.map((b) => older(b, 'shape')).join('')}</v:group></w:pict>`);
export const pictureGroup = (...ids) => drawnTwice(drawn(`${MS}Group`, `<wpg:wgp>${ids.map((id) => `<pic:pic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic>`).join('')}</wpg:wgp>`),
  `<w:pict><v:group>${ids.map((id) => `<v:shape style="width:72pt"><v:imagedata r:id="${id}"/></v:shape>`).join('')}</v:group></w:pict>`);
/** A chart of the newer kinds, with the picture of it Word keeps for older versions. */
const CHARTEX = 'http://schemas.microsoft.com/office/drawing/2014/chartex';
export const newerChart = () => `<w:r>${drawn(CHARTEX, `<cx:chart xmlns:cx="${CHARTEX}" r:id="rIdChart"/>`)}</w:r>`;
const pictured = (id) => drawn(`${DRAWING}/picture`, `<pic:pic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic>`);
export const picturedChart = (id) => drawnTwice(newerChart().slice('<w:r>'.length, -'</w:r>'.length), pictured(id));
/** A text box with a picture of it for older versions, as Google Docs writes one. */
export const picturedTextBox = (paragraphs, id) => drawnTwice(drawn(`${MS}Shape`, newer(paragraphs)), pictured(id));
/** An equation in a line; and an emoji as Word writes one, a picture font's symbol with the character for older versions. */
export const equation = (s) => `<m:oMath><m:r><m:t>${escape(s)}</m:t></m:r></m:oMath>`;
export const emoji = (s) => drawnTwice('', `<w:t>${s}</w:t>`);
/** A field: its instruction, and the words Word shows for it. */
export const field = (instruction, shown) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${escape(instruction)} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${words(shown)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
/** A citation as Zotero, or (`by: ''`) Mendeley's older plugin, writes it: the works it cites, in CSL-JSON, in its field. */
export const managerCitation = (items, shown, by = 'ZOTERO_ITEM ') => field(`ADDIN ${by}CSL_CITATION ${JSON.stringify({ properties: { plainCitation: shown }, citationItems: items })}`, shown);
