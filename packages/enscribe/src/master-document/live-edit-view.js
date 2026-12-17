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
/** Two columns need this much width. */
export const TWO_COLUMNS = '(min-width: 60rem)';

// The words of the status beside the control (#708, #718): one table, read by browser.js `pageChanges` and
// `wireSave` after each edit and each save. Each says what happened and no more. None says that a change is in this page's own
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
  // A built page (#469): the browser stores nothing for the site, or has no room left; the page was published anew.
  untilYouLeave: {
    text: 'Changed here, until you leave',
    title: 'This browser keeps nothing for this site. The change is gone when you go to another page, or load this one again.',
  },
  gone: {
    text: 'Your change is gone',
    title: 'This page was published again since you changed it.',
  },
  // A page whose editor is not there yet.
  opening: { text: 'Opening…', title: 'The editor is on its way.' },
  notLoaded: {
    text: 'The editor could not be loaded',
    title: 'Check the connection, then press the button again.',
  },
  fromDisk: {
    text: 'The editor could not be loaded',
    title: 'This page was opened from a folder on your computer. The editor needs the page to come from a web server.',
  },
};

/**
 * The frame that holds the source beside the page.
 *
 * The PREVIEW pane carries the `content` class so the page is framed EXACTLY as reading frames it (the website
 * `.content` rules — the bare-article reading column, and the `.content .enscribe-toc`/`.enscribe-onthispage`
 * sticky-below-nav offsets): the page owns its layout here too. (In a standalone mount the class is inert; the
 * page's own `.enscribe-layout--*` lays it out.) In View the frame draws nothing of its own.
 * The browser entry moves the page's own nodes into it.
 *
 * @returns {string} the empty frame
 */
export function buildEditFrame() {
  return '<div class="enscribe-edit-main" data-enscribe-mode="view">' +
      '<div class="enscribe-edit-pane enscribe-edit-pane--source" data-edit-pane="source"></div>' +
      `<div class="enscribe-edit-pane enscribe-edit-pane--preview content" data-edit-pane="preview"></div>` +
    '</div>';
}
