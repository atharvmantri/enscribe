// The editor's words and its frame (#211 / #216 / #718; notes/specs/delivery-modes.md §"One control: View,
// Edit, Side by side").
//
// The frame is ONE DOM contract: a SOURCE pane (an empty mount the browser entry fills with the editor
// adapter) beside a PREVIEW pane (the page). Which of the two is shown is the frame's
// `data-enscribe-mode`, set by the one control (browser.js `createModeControl`) and drawn by
// enscribe-shell.css. The book's chapter, the article and the website's page all stand in this frame, so
// they cannot drift; only what surrounds it differs (the book wraps it in the chapter rail + book layout).
//
// PURE BY DESIGN (no DOM, no fetch): words and string builders, exactly like live-book.js's view functions.

/** The states of a page that can be edited, and the words on their buttons. */
export const MODES = { view: 'View', edit: 'Edit', side: 'Side by side' };

// The words of the status beside the control (#708, #718): one table, read by browser.js `wireEditStatus` after
// each edit and each save. Each says what happened and no more. None says that a change is in this page's own
// file: the page cannot know it, since the reader may have saved to another file. None names a downloaded file:
// the browser may have given it another name than the one the page asked for.
export const SAVE_STATUS = {
  unchanged: { text: 'saved', title: 'Nothing is unsaved.' },
  unsaved: { text: 'unsaved', title: 'Unsaved edits: click Save to keep them.' },
  /** Saved through the browser's file picker. @param {string} [name] - the file the reader chose. */
  chosen: (name) => ({ text: 'saved', title: name ? `Saved in ${name}, the file you chose.` : 'Saved in the file you chose.' }),
  downloaded: {
    text: 'saved in the downloaded file',
    title: 'Your edits are in the file just downloaded. Load this page again and it shows the old text.',
  },
  // A page with no Save: nothing to say until it is changed.
  nothing: { text: '', title: '' },
  here: {
    text: 'Changed here only',
    title: 'The change is in this browser tab only. Load the page again to bring the published page back.',
  },
  notLoaded: {
    text: 'The editor could not be loaded',
    title: 'Check the connection, then press the button again.',
  },
};

/**
 * The frame that holds the source beside the page.
 *
 * The PREVIEW pane carries the `content` class so the page is framed EXACTLY as reading frames it (the website
 * `.content` rules — the bare-article reading column, and the `.content .enscribe-toc`/`.enscribe-onthispage`
 * sticky-below-nav offsets): the page owns its layout here too. (In a standalone mount the class is inert; the
 * page's own `.enscribe-layout--*` lays it out.) In View the frame draws nothing of its own.
 *
 * @param {string} [page] - the page's HTML; empty where the browser entry moves the page's own nodes in
 * @returns {string} the frame
 */
export function buildEditFrame(page = '') {
  return '<div class="enscribe-edit-main" data-enscribe-mode="view">' +
      '<div class="enscribe-edit-pane enscribe-edit-pane--source" data-edit-pane="source"></div>' +
      `<div class="enscribe-edit-pane enscribe-edit-pane--preview enscribe-body content" data-edit-pane="preview">${page}</div>` +
    '</div>';
}
