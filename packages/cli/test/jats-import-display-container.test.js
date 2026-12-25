import assert from 'node:assert/strict';
import { importJats } from '../src/jats-import/index.js';

const formula = '<disp-formula><tex-math>x^2</tex-math></disp-formula>';
for (const [name, wrapper] of [['disp-quote', 'blockquote'], ['boxed-text', 'aside']]) {
  const tree = importJats(`<article><body><${name}>${formula}</${name}></body></article>`);
  const container = tree.children[0];
  assert.equal(container.tagname ?? container.type, wrapper);
  const children = container.children ?? container.content;
  assert.equal(children.length, 1, `${name} has one paragraph`);
  assert.equal(children[0].type, 'paragraph', `${name} wraps a display formula in a paragraph`);
  assert.equal(children[0].children[0].tagname, 'display-math');
}
console.log('PASS: JATS containers wrap display-only formulas in a paragraph');
