// The finder's tables of tag forms (parser/syntax.js), stated here so that the editor's reading of a source
// (shell/editor-codemirror.js) reads the same (#815). Moved from syntax.js, which passes them on unchanged.

// Void elements (#275): a void tag renders to a NATIVE HTML void element (no closing-tag form) —
// `<hr>` today. Its bare form (`<hr>`, `<hr type=scene-break>`) must self-close, NOT be read as a
// long-form opener awaiting a `</hr>` that never comes (which would greedily swallow the rest of the
// document and error). The long-form tokenizer rejects a void tag name so the named-tag tokenizer
// claims the short form (bare / slash / kwargs), exactly as it already does for the `<hr />` slash
// form. NOTE this is NARROWER than the vocab's `content: none` set: `<config>` is also content:none
// but is a NON-native apparatus element that IS authored in long-form (`<config attrs>…</config>`),
// so it must stay long-form-eligible — only native HTML voids (is_html_native + an HTML void element)
// belong here. Hardcoded (the boundary finder stays registry-free); `test/void-elements.test.js`
// guards it against the vocab so a newly-added native-HTML-void element fails loudly until listed.
export const VOID_ELEMENTS = new Set(['hr'])

// Long-form containers whose SAME-NAME nesting is depth-counted by the boundary finder: a nested
// `<tag>…</tag>` balances so the inner `</tag>` binds to the inner open, not the outer (#292). Every
// other long-form tag keeps first-close-closes-outer (`<b>a<b>b</b>c</b>` → the first `</b>` closes the
// outer). One source of truth for the gate; the depth-count machinery downstream is generic over the
// opener's tag name. TRAJECTORY (coding-conventions §1/§3): two members is the right size for an explicit,
// commented set; if it grows beyond {list, nav-group}, derive it from a vocab property (e.g.
// `self_nestable`) with a load-time equality guard rather than hand-encode a larger literal — flagged here,
// not built, for two members.
export const SELF_NESTABLE_CONTAINERS = new Set(['list', 'nav-group'])
