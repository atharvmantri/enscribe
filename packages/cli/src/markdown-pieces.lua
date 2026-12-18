-- The Markdown written in an attribute of a file the Quarto reader read, read as Quarto reads it (notes/specs/interchange.md,
-- "Markdown written in an attribute"; #828). The import puts each such text in a block of the class `enscribe-markdown`,
-- holding it as a raw block, after the document's blocks; this filter reads it with the shipped Quarto reader's reading of
-- a text (`ReadText`), as Quarto reads such a text with its own reader (`string_to_quarto_ast_inlines`, Quarto 1.11.9):
-- with the options Pandoc gave that reader for the file, which the reader handed on; with no file pasted in; and with its
-- passages kept or left out by the document's metadata. What it read is put in the block, as one line of inlines. The
-- LaTeX written in it is LaTeX written in Markdown: each raw piece is wrapped as `latex-pieces.lua`'s pieces are, with its
-- text (`tex`), and that filter, which runs after this one in the same call, reads it. A text the reader cannot read, or a
-- reader that cannot be loaded, leaves the block as it was: the import then keeps the text's words, and says so.
--
-- ENSCRIBE_QUARTO_READER: the reader's file; ENSCRIBE_READER_OPTIONS: the file of the options the reader handed on.

local options = nil
do
  local file = io.open(os.getenv('ENSCRIBE_READER_OPTIONS') or '', 'r')
  if file then options = pandoc.ReaderOptions(pandoc.json.decode(file:read('a'), false)); file:close() end
end
local loaded = options ~= nil and pcall(dofile, os.getenv('ENSCRIBE_QUARTO_READER') or '') and type(ReadText) == 'function'

local function isText(el)
  return el.t == 'Div' and el.classes:includes('enscribe-markdown') and #el.content == 1 and el.content[1].t == 'RawBlock'
end
local isTeX = function(el) return el.format == 'tex' or el.format == 'latex' end

function Pandoc(doc)
  if not loaded then return nil end
  for k, el in ipairs(doc.blocks) do
    if isText(el) then
      local ok, read = pcall(ReadText, el.content[1].text, options, doc.meta)
      if ok then
        local j = 0
        local inlines = pandoc.utils.blocks_to_inlines(read.blocks):walk {
          RawInline = function(raw)
            if not isTeX(raw) then return nil end
            j = j + 1
            return pandoc.Span({ raw }, pandoc.Attr('', { 'enscribe-latex' }, { { 'n', 'r' .. k .. '.' .. j }, { 'tex', raw.text } }))
          end,
        }
        el.content = { pandoc.Plain(inlines) }
      end
    end
  end
  return doc
end
