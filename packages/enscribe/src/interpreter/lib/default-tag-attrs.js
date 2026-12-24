// Single factory for the enscribeTag default-attribute block (#256).
//
// The micromark handlers (parser/from-markdown.js: buildShortcutNode,
// buildItemMarkerNode, enterEnscribeLongFormTag) emit the same node shape
// field-for-field from this one definition. (The grammar built a `^{…}` / `_{…}`
// node of its own until #799; it keeps the shortcut as typed now, so
// buildShortcutNode is the one place such a node is made.)
//
// Returns a FRESH object on every call, so the mutable `[]` / `{}` fields are never
// aliased across nodes (a shared array/object would let one node's positionals or
// kwargs leak into another).

/** A fresh default-attribute block for an enscribeTag node. */
export function defaultEnscribeTagAttrs() {
  return {
    positional: [],
    booleans: {},
    kwargs: {},
    id: null,
    classes: [],
    atRefs: [],
    rawArgs: '',
    selfClosing: false,
  };
}
