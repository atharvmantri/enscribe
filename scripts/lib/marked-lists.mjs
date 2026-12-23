// A list of names that a generator writes into a stylesheet between two marker lines, and the check that it is the
// list the code gives. gen-label-rule.mjs (the labels' selectors) and gen-compartment-rules.mjs (the rules for a
// document written in HTML) write theirs so; the declarations stay written in the stylesheet, beside the markers.

import { readFileSync, writeFileSync } from 'node:fs';

/** The stylesheet with one list made again, or a reason it cannot be. */
function written(css, rule) {
  const from = css.indexOf(rule.begin);
  const to = css.indexOf(rule.end);
  if (from < 0 || to < 0 || to < from) return { error: `the stylesheet holds no ${rule.what} marker lines ("${rule.begin.slice(0, 48)}…" and "${rule.end}"), in that order` };
  if (css.indexOf(rule.begin, from + 1) >= 0 || css.indexOf(rule.end, to + 1) >= 0) return { error: `the stylesheet holds the ${rule.what} marker lines more than once` };
  return { css: `${css.slice(0, from)}${rule.begin}\n${rule.names.join(',\n')}\n${css.slice(to)}` };
}

/**
 * Write each rule's list into the stylesheet, or, with `check`, say which lists are not the ones the code gives and
 * stop with exit code 1.
 *
 * @param {object} o
 * @param {string} o.who - the generator's name, which begins each line it prints
 * @param {string} o.path - the stylesheet
 * @param {Array<{ what: string, names: string[], begin: string, end: string }>} o.rules - each list and its markers
 * @param {boolean} o.check - check, and write nothing
 * @param {(stale: object) => string} o.stale - the line for a list that is not the one the code gives
 * @param {() => string} o.fresh - the line when every list is
 */
export function writeMarkedLists({ who, path, rules, check, stale: staleLine, fresh }) {
  const css = readFileSync(path, 'utf8');
  let made = css;
  const stale = [];
  for (const rule of rules) {
    const next = written(made, rule);
    if (next.error) {
      console.error(`${who}: ${next.error}`);
      process.exit(1);
    }
    if (next.css !== made) stale.push(rule);
    made = next.css;
  }
  if (check) {
    if (stale.length) {
      for (const rule of stale) console.error(`${who}: ${staleLine(rule)}`);
      process.exit(1);
    }
    console.log(`${who}: ${fresh()}`);
  } else {
    if (made !== css) writeFileSync(path, made);
    console.log(`${who}: ${made === css ? 'unchanged' : `written (${stale.map((rule) => rule.what).join(', ')})`}`);
  }
}
