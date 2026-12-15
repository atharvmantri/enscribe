-- The pictures a file holds inside it (#677; notes/specs/interchange.md, "The call to Pandoc"), written out by the one
-- call to Pandoc for a reader whose file holds them (Word, OpenDocument, EPUB, RTF, a notebook): each picture of
-- Pandoc's media bag, which the reader fills from the file alone, into the folder ENSCRIBE_MEDIA names, under its path
-- in the file. The tree is left as it is. An entry that holds no bytes (an OpenDocument file's entry for a picture it
-- links from outside) is no picture the file holds. Pandoc's --extract-media is not used: it fetches a picture named by
-- an address and copies one named by a path outside the file.
local dir = os.getenv('ENSCRIBE_MEDIA')

function Pandoc(doc)
  if not dir or dir == '' then return nil end
  for fp, _, contents in pandoc.mediabag.items() do
    if #contents > 0 and fp ~= '' and fp ~= '.' and fp:sub(-1) ~= '/' then
      local path = pandoc.path.join({ dir, fp })
      pandoc.system.make_directory(pandoc.path.directory(path), true)
      local f = assert(io.open(path, 'wb'))
      f:write(contents)
      f:close()
    end
  end
  return nil
end
