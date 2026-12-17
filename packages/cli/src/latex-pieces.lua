-- The LaTeX written in a Quarto, R Markdown or Markdown file, read as LaTeX (notes/specs/interchange.md,
-- "LaTeX written in Markdown"; #741). The import wraps each piece Pandoc handed over as raw TeX in a block or a span
-- of the class `enscribe-latex`; this filter reads the piece by the LaTeX table's reader, with the preamble the
-- import gives it before the piece (the LaTeX table's macro file and what the document's header defines), and puts
-- what it read in the wrapper, with the messages Pandoc gave while reading it, as Pandoc writes them in its log
-- (`log`), and what the reader made metadata of (`\begin{abstract}`, `\nocite`), as Pandoc writes a document's
-- (`meta`). A piece the reader cannot read is left as it was, the raw node, unwrapped: a marker stands in its place.
--
-- ENSCRIBE_LATEX_PREAMBLE: the file of the preamble; ENSCRIBE_LATEX_READER: the reader, with its extensions.

local preamble = ''
do
  local file = io.open(os.getenv('ENSCRIBE_LATEX_PREAMBLE') or '', 'r')
  if file then preamble = file:read('a'); file:close() end
end
local reader = os.getenv('ENSCRIBE_LATEX_READER') or 'latex'

local function isPiece(el)
  return el.classes:includes('enscribe-latex') and #el.content == 1
    and (el.content[1].t == 'RawBlock' or el.content[1].t == 'RawInline')
end

-- What a piece holds, read, and the messages its reading gave; nil where it cannot be read.
-- The log is read once before and once after (each reading of it makes the whole list).
local function read(text)
  local before = #PANDOC_STATE.log
  local ok, doc = pcall(pandoc.read, preamble .. text, reader)
  if not ok then return nil end
  local log, said = PANDOC_STATE.log, {}
  for i = before + 1, #log do said[#said + 1] = pandoc.json.encode(log[i]) end
  return doc, '[' .. table.concat(said, ',') .. ']'
end

-- The wrapper with what the reading gave: its messages, and its metadata where it made any.
local function put(el, doc, said)
  el.attributes.log = said
  if next(doc.meta) ~= nil then el.attributes.meta = pandoc.json.encode(pandoc.Pandoc({}, doc.meta)) end
  return el
end

return { {
  Div = function(el)
    if not isPiece(el) then return nil end
    local doc, said = read(el.content[1].text)
    if not doc then return el.content[1] end
    el.content = doc.blocks
    return put(el, doc, said)
  end,
  Span = function(el)
    if not isPiece(el) then return nil end
    local doc, said = read(el.content[1].text)
    if not doc then return el.content[1] end
    el.content = pandoc.utils.blocks_to_inlines(doc.blocks)
    return put(el, doc, said)
  end,
} }
