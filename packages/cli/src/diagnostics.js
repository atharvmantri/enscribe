// The diagnostics seam (#402 + #415) — the ONE place `file.messages` becomes author-visible.
//
// The pipeline accumulates diagnostics on the vfile (the unified model) and, before this
// module, no surface ever printed them — the channel was write-only (#402). Every document-
// emitting command now surfaces the SAME message stream through three channels, all consumed
// here; no pipeline plugin knows channels exist:
//
//   1. Terminal, as they occur — each document's messages print to stderr when that
//      document's run completes (per-document granularity: the vfile model accumulates per
//      run, so "as they occur" means per page in a multi-page build, once for a single
//      document). Format: vfile-reporter, the unified ecosystem's off-the-shelf terminal
//      formatter (delegation principle — one convention authors already know from
//      remark/rehype tooling).
//   2. End-of-run summary — grouped by file, then by kind, with counts; SILENT when there
//      is nothing to say (zero messages ⇒ zero output).
//   Each message names the file it is about (#619): a chapter's or an included file's own, by
//   core/message-file.js, which every channel asks. Channel 1 lists each file's messages under
//   its name, and channel 2 counts each file on its own line.
//   3. Carried into the rendered document (#415) — diagnosticsScript() serializes the same
//      stream into the emitted page as a <script data-enscribe-diagnostics> block that
//      recapitulates each message to the browser console when the document is viewed, with
//      as much provenance as the producer supplied (file, line:column, kind/rule, message —
//      Ariel's #412 principle). Zero messages ⇒ zero bytes (no empty script blocks).
//      --fragment output carries no script (the shell furniture belongs to the host page).
//
// The commands that write source, not a page (lift, lower, the importers' --emd), use channels
// 1 + 2 only: there is no page to carry channel 3 (delivery-modes.md §Diagnostics, #489).
//
// Quiet semantics (two "quiet" notions, two scopes — spec: delivery-modes.md §Diagnostics):
//   - `<config quiet>` (per-document) clears file.messages IN-pipeline
//     (enscribeQuietSuppression), so all three channels are naturally silent for that
//     document — nothing here needs to know.
//   - `--quiet` (per-invocation) silences the TERMINAL channels (1 + 2). It does not touch
//     channel 3: the artifact keeps its record — #415's point is that the terminal can be
//     ignored, the artifact travels.

import { reporter } from 'vfile-reporter';
import { VFile } from 'vfile';
import { messageFile } from '@enscribejs/enscribe/core/message-file';

/**
 * A run's messages by the file each is about (#619; delivery-modes.md, "A message names its own file"): one file
 * object for each, which vfile-reporter lists under the file's name. A run whose messages are all about the file it
 * was given is that file itself, so its lines are what they were.
 *
 * @param {import('vfile').VFile} file - the run's file
 * @param {Array} [messages] - the messages to print (the run's own by default)
 * @returns {import('vfile').VFile[]}
 */
function byFile(file, messages = file.messages) {
  const groups = new Map();
  for (const m of messages) {
    const name = messageFile(m) ?? file.path;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(m);
  }
  if (messages === file.messages && groups.size === 1 && groups.has(file.path)) return [file];
  return [...groups].map(([name, list]) => {
    const named = new VFile(name ? { path: name } : {});
    named.messages = list;
    return named;
  });
}

/** vfile-reporter's lines for a run's files: one file as one, as it always printed it. */
const linesFor = (files) => reporter(files.length === 1 ? files[0] : files);

/**
 * The grouping key for the summary (channel 2): the producer's `source[:ruleId]` when set;
 * else the `producer:` prefix convention most messages already carry ("cite-resolution: …",
 * "library-load: …"); else 'message'.
 */
export function messageKind(m) {
  if (m?.source) return m.ruleId ? `${m.source}:${m.ruleId}` : m.source;
  if (m?.ruleId) return m.ruleId;
  const prefix = /^([a-z][a-z0-9-]*):\s/.exec(String(m?.reason ?? ''));
  return prefix ? prefix[1] : 'message';
}

/**
 * A run-scoped collector for channels 1 + 2. One per CLI invocation.
 *
 * @param {object} [o]
 * @param {boolean} [o.quiet] - the --quiet flag: silence channels 1+2 (channel 3 unaffected).
 * @param {{ write: (s: string) => void }} [o.err] - the stderr sink (injected for tests).
 */
export function createDiagnostics({ quiet = false, err = process.stderr } = {}) {
  const files = [];
  return {
    /** Channel 1: print this document's messages now; remember them for the summary. */
    report(file) {
      if (!file || !Array.isArray(file.messages) || file.messages.length === 0) return;
      files.push(file);
      if (!quiet) err.write(linesFor(byFile(file)) + '\n');
    },
    /** #465: deliver messages a LATE producer appended AFTER report() already ran (e.g.
     *  publishBookPages → resolveBookNavConfig's split-by warning, or the unowned-anchor routing
     *  warning). Prints ONLY the delta since `sinceIndex` to stderr (the earlier messages were already
     *  printed by report()), and registers the file for the end-of-run summary exactly once (summary
     *  re-reads the file's CURRENT messages, so the late ones are counted without double-counting). This
     *  is what makes the "always both channels" doctrine hold for a producer that runs after the seam. */
    reportLate(file, sinceIndex = 0) {
      if (!file || !Array.isArray(file.messages)) return;
      const late = file.messages.slice(sinceIndex);
      if (late.length === 0) return;
      if (!quiet) {
        err.write(linesFor(byFile(file, late)) + '\n');   // just the newly-produced messages
      }
      if (!files.includes(file)) files.push(file);   // summary counts the file's full stream once
    },
    /** Channel 2: the grouped end-of-run summary. Silent when there is nothing to say. */
    summary() {
      if (quiet || files.length === 0) return;
      const total = files.reduce((n, f) => n + f.messages.length, 0);
      // Each file once, with the messages of every run about it (#619): two pages of a website can include one file.
      const named = new Map();
      for (const f of files.flatMap((run) => byFile(run))) {
        const name = f.path || f.history?.[0] || '(input)';
        named.set(name, [...(named.get(name) ?? []), ...f.messages]);
      }
      const fileWord = named.size === 1 ? 'file' : 'files';
      const lines = [`enscribe: diagnostics summary — ${total} message${total === 1 ? '' : 's'} in ${named.size} ${fileWord}`];
      for (const [name, messages] of named) {
        const counts = new Map();
        for (const m of messages) counts.set(messageKind(m), (counts.get(messageKind(m)) ?? 0) + 1);
        lines.push(`  ${name}: ${messages.length}`);
        for (const [kind, n] of counts) lines.push(`    ${n} × ${kind}`);
      }
      err.write(lines.join('\n') + '\n');
    },
  };
}

/**
 * Channel 3 (#415): serialize a message stream into the emitted page. Returns '' for an
 * empty stream (zero bytes — no empty script blocks). The payload carries every provenance
 * field the producer supplied; the inline recap prints each to the viewer's console
 * (console.error for a fatal message, console.warn otherwise) in the same
 * "[enscribe] file:line:col — message [kind]" shape the browser engine uses live.
 * Escape-safe: every `<` in the JSON is emitted as <, so `</script>` and `<!--`
 * cannot occur inside the block regardless of message content.
 *
 * @param {Array} messages - vfile messages (or plain objects with the same fields).
 * @returns {string} a `<script>` block, or '' when there is nothing to carry.
 */
export function diagnosticsScript(messages) {
  const list = (messages ?? []).map((m) => {
    const o = { message: String(m.reason ?? m.message ?? m) };
    const file = messageFile(m);
    if (file) o.file = String(file);
    if (m.line != null) o.line = m.line;
    if (m.column != null) o.column = m.column;
    const kind = m.source ? (m.ruleId ? `${m.source}:${m.ruleId}` : m.source) : m.ruleId;
    if (kind) o.kind = kind;
    if (m.fatal) o.fatal = true;
    // A note (a message with no `fatal`, as `file.info` makes): shown as information, not as a warning (#944).
    else if (m.fatal == null) o.info = true;
    return o;
  });
  if (list.length === 0) return '';
  const json = JSON.stringify(list).replace(/</g, '\\u003c');
  return `<script data-enscribe-diagnostics>(function(d){for(var i=0;i<d.length;i++){var m=d[i],w=m.file?m.file+(m.line!=null?":"+m.line+(m.column!=null?":"+m.column:""):"")+" — ":"";(m.fatal?console.error:m.info?console.info:console.warn)("[enscribe] "+w+m.message+(m.kind?" ["+m.kind+"]":""))}})(${json})</script>\n`;
}
