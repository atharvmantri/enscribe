-- The Markdown written in an attribute of a file the Quarto reader read, read as Quarto reads it (notes/specs/interchange.md,
-- "Markdown written in an attribute"; #828). The import puts each such text in a block of the class `enscribe-markdown`,
-- holding it as a raw block; this filter reads it with the shipped Quarto reader, as Quarto reads such a text with its
-- own reader of the whole document (`string_to_quarto_ast_inlines`, Quarto 1.11.9), with the options Pandoc gave that
-- reader for the file, which the reader handed on; and puts what it read in the block, as one line of inlines. A text the
-- reader cannot read is left as it was: the import then keeps its words.
-- It runs in the import's one second call, beside latex-pieces.lua ("LaTeX written in Markdown").
--
-- ENSCRIBE_QUARTO_READER: the reader's file; ENSCRIBE_READER_OPTIONS: the file of the options the reader handed on.

local reader_file = os.getenv('ENSCRIBE_QUARTO_READER')
local options = nil
do
  local file = io.open(os.getenv('ENSCRIBE_READER_OPTIONS') or '', 'r')
  if file then options = pandoc.ReaderOptions(pandoc.json.decode(file:read('a'), false)); file:close() end
end
if reader_file and options then dofile(reader_file) end

local function isText(el)
  return el.classes:includes('enscribe-markdown') and #el.content == 1 and el.content[1].t == 'RawBlock'
end

function Div(el)
  if not isText(el) or not Reader or not options then return nil end
  local ok, read = pcall(Reader, { { name = 'attribute', text = el.content[1].text } }, options)
  if not ok then return nil end
  el.content = { pandoc.Plain(pandoc.utils.blocks_to_inlines(read.blocks)) }
  return el
end
