// Canonical `enscribeTag` node-shape builders.
//
// The shape is defined by the parser's grammar `makeNode` factory (in
// `packages/enscribe/grammar/enscribe.peggy`) — the ground-truth
// origin of enscribeTag nodes — plus the spec passage in
// `notes/specs/shorthand-syntax.md` §"What the parser produces."
//
// Three named builders cover the three legitimate construction patterns:
//
//   makeTag(tagname, content, opts)
//     General-purpose short-form builder. content is an array of child nodes
//     (default []), the tag is parsed-content (`isOpaqueContent: false`,
//     `contentHandler: 'default'`). Used for synthetic structural wrappers
//     (article, article-body, article-back, section-title, meta, etc.) and
//     for any parsed-content tag whose content is an array.
//
//   makeOpaqueTag(tagname, contentString, opts)
//     Opaque-content short-form builder. content is a raw string (the source
//     verbatim, to be handled later by the named contentHandler). Used by
//     normalize-markdown to wrap delegated-parser nodes (math, math-display,
//     table) as canonical enscribeTag nodes. The caller must supply
//     `contentHandler` in opts; `isOpaqueContent` is set to `true`.
//
//   makeInternalMarker(tagname, opts)
//     Internal-marker short-form builder. content defaults to null. Used by
//     the resolution plugins (cite-resolution, ref-resolution, bibliography)
//     and the note placement plugin to inject `__cite-marker`,
//     `__ref-marker`, `__note-marker`, `__bibliography`, `__note-list`,
//     `__note-list-item`, etc. into the tree. These are `enscribeTag` nodes
//     by type, but their rendering goes through the interpreter's
//     INTERNAL_REGISTRY rather than vocabulary dispatch. content can be
//     overridden via opts when a marker carries content (notes-list,
//     note-list-item).
//
// Every builder produces the full 12-field short-form canonical shape:
//   { type, form, tagname, positional, booleans, kwargs, id, classes,
//     atRefs, content, isOpaqueContent, contentHandler, selfClosing }
//
// Defaults follow the parser's grammar `makeNode` factory:
//   form: 'short', positional: [], booleans: {}, kwargs: {}, id: null,
//   classes: [], atRefs: [], isOpaqueContent: false, selfClosing: false,
//   contentHandler: 'default'  (varies for makeOpaqueTag — caller-supplied).

/**
 * General-purpose short-form enscribeTag builder. Parsed content (array of
 * child nodes); default contentHandler.
 *
 * @param {string} tagname
 * @param {Array} [content] - child nodes (mdast / enscribeTag); default []
 * @param {object} [opts]
 * @param {string|null} [opts.id]
 * @param {string[]}    [opts.classes]
 * @param {object}      [opts.kwargs]
 * @param {Array}       [opts.positional]
 * @param {object}      [opts.booleans]
 * @returns {object} enscribeTag node
 */
export function makeTag(
  tagname,
  content = [],
  { id = null, classes = [], kwargs = {}, positional = [], booleans = {} } = {},
) {
  return {
    type: 'enscribeTag',
    form: 'short',
    tagname,
    positional,
    booleans,
    kwargs,
    id,
    classes,
    atRefs: [],
    content,
    isOpaqueContent: false,
    contentHandler: 'default',
    selfClosing: false,
  };
}

/**
 * Opaque-content short-form enscribeTag builder. Used when the content is a
 * raw string that a named handler ('math', 'math-display', 'table', etc.)
 * will process later. `contentHandler` is required in opts.
 *
 * @param {string} tagname
 * @param {string} contentString - raw verbatim content
 * @param {object} opts
 * @param {string}        opts.contentHandler - REQUIRED ('math', 'table', ...)
 * @param {string|null}   [opts.id]
 * @param {string[]}      [opts.classes]
 * @param {object}        [opts.kwargs]
 * @param {Array}         [opts.positional]
 * @param {object}        [opts.booleans]
 * @returns {object} enscribeTag node
 */
export function makeOpaqueTag(
  tagname,
  contentString,
  { contentHandler, id = null, classes = [], kwargs = {}, positional = [], booleans = {} } = {},
) {
  if (!contentHandler) {
    throw new Error(
      `makeOpaqueTag(${JSON.stringify(tagname)}): contentHandler is required for opaque-content tags`,
    );
  }
  return {
    type: 'enscribeTag',
    form: 'short',
    tagname,
    positional,
    booleans,
    kwargs,
    id,
    classes,
    atRefs: [],
    content: contentString,
    isOpaqueContent: true,
    contentHandler,
    selfClosing: false,
  };
}

/**
 * Internal-marker short-form enscribeTag builder. Used for interpreter-
 * internal node types (`__cite-marker`, `__ref-marker`, `__note-marker`,
 * `__bibliography`, `__note-list`, `__note-list-item`, etc.) dispatched
 * through the interpreter's INTERNAL_REGISTRY. content defaults to null;
 * callers with content (note-list, note-list-item) supply it via opts.
 *
 * @param {string} tagname
 * @param {object} [opts]
 * @param {string|null}   [opts.id]
 * @param {string[]}      [opts.classes]
 * @param {object}        [opts.kwargs]
 * @param {Array|null}    [opts.content]
 * @returns {object} enscribeTag node
 */
/**
 * Predicate: returns true iff `node` is an enscribeTag node. With `name`
 * supplied, additionally requires the node's tagname to match (string for a
 * single tagname; array of strings for "any of these tagnames").
 *
 * Used by the shared walkers and by interpreter query helpers; lives in
 * `tag.js` because it is a primitive on the canonical tag shape.
 *
 * @param {object|null|undefined} node
 * @param {string|string[]} [name]
 * @returns {boolean}
 */
export function isEnscribeTag(node, name) {
  if (!node || node.type !== 'enscribeTag') return false;
  if (name == null) return true;
  if (Array.isArray(name)) return name.includes(node.tagname);
  return node.tagname === name;
}

export function makeInternalMarker(
  tagname,
  { id = null, classes = [], kwargs = {}, content = null } = {},
) {
  return {
    type: 'enscribeTag',
    form: 'short',
    tagname,
    positional: [],
    booleans: {},
    kwargs,
    id,
    classes,
    atRefs: [],
    content,
    isOpaqueContent: false,
    contentHandler: 'default',
    selfClosing: false,
  };
}

/**
 * Does this text open with a tag of this name, past blank lines and spaces: `<name` and then a space, a `|`, a `>` or
 * a `/`? The one test for a child a body opens with (parser/recursive-content.js, takeLeadingChild), a row of data that
 * opens with a `<caption>` (handlers/table.js), a `<caption>` at the start of a drawing's body (the gate's #668 flag),
 * and the writer's choice of where a table's caption goes (serialize-canonical.js). A value in quotes
 * (`"<caption is a word",2`) does not open with one.
 *
 * @param {string} text
 * @param {string} tagname
 * @returns {boolean}
 */
export function opensWithTag(text, tagname) {
  return typeof text === 'string' && text.trimStart().startsWith(`<${tagname}`) && /^[\s|>/]/.test(text.trimStart().slice(tagname.length + 1));
}
