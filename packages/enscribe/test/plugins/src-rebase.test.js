import assert from 'node:assert/strict';
import { makeTag } from '../../src/core/tag.js';
import { enscribeSrcRebase } from '../../src/interpreter/plugins/src-rebase.js';

export function run() {
  const captionFigure = makeTag('fig', [], { kwargs: { src: 'cap.png' } });
  const paragraphFigure = makeTag('fig', [], { kwargs: { src: 'para.png' } });
  const table = makeTag('table', [paragraphFigure]);
  table.parts = [makeTag('caption', [captionFigure])];
  table._srcDir = 'ch';

  enscribeSrcRebase()({ type: 'root', children: [table] });

  assert.equal(captionFigure.kwargs.src, 'ch/cap.png', 'a path in a caption resolves from the chapter folder');
  assert.equal(paragraphFigure.kwargs.src, 'ch/para.png', 'a path in the table body still resolves from the chapter folder');
}
