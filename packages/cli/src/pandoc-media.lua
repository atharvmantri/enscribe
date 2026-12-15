-- What a file holds inside it that Pandoc's tree does not (notes/specs/interchange.md, "The call to Pandoc"), written out
-- by the one call to Pandoc for a reader whose file holds its pictures. The tree is left as it is, but for a Word file whose
-- citations Pandoc's reader cannot tell apart (2).
--
-- 1. The pictures (#677; Word, OpenDocument, EPUB, RTF, a notebook): each picture of Pandoc's media bag, which the reader
--    fills from the file alone, into the folder ENSCRIBE_MEDIA names, under its path in the file. An entry that holds no
--    bytes (an OpenDocument file's entry for a picture it links from outside) is no picture the file holds. Pandoc's
--    --extract-media is not used: it fetches a picture named by an address and copies one named by a path outside the file.
-- 2. What Pandoc's reader of Word files leaves out and does not log ("The Word table"), as entries in the form of Pandoc's
--    log, into the file ENSCRIBE_LEFT_OUT names, which the call gives for a Word file alone.
local dir = os.getenv('ENSCRIBE_MEDIA')
local left_out = os.getenv('ENSCRIBE_LEFT_OUT')

local function write_file(path, bytes)
  local f = assert(io.open(path, 'wb'))
  f:write(bytes)
  f:close()
end

local function write_pictures()
  for fp, _, contents in pandoc.mediabag.items() do
    if #contents > 0 and fp ~= '' and fp ~= '.' and fp:sub(-1) ~= '/' then
      local path = pandoc.path.join({ dir, fp })
      pandoc.system.make_directory(pandoc.path.directory(path), true)
      write_file(path, contents)
    end
  end
end

-- The kind of change a node of Pandoc's reading with the changes kept marks.
local CHANGES = { ['insertion'] = 'insertion', ['paragraph-insertion'] = 'insertion', ['deletion'] = 'deletion', ['paragraph-deletion'] = 'deletion' }
local function change_of(el)
  return el and el.t == 'Span' and CHANGES[el.classes[1]] or nil
end

-- How many insertions and deletions the document holds, as Pandoc reads it with its changes kept: changes of one kind that
-- touch are one (an inserted paragraph's words and its mark). The second reading's messages are the first's, not said again.
local function count_changes(bytes, counts)
  local _, kept = pandoc.log.silence(pandoc.read, bytes, 'docx', { track_changes = 'all-changes' })
  kept:walk({
    Inlines = function(list)
      for i, el in ipairs(list) do
        local kind = change_of(el)
        if kind and kind ~= change_of(list[i - 1]) then counts[kind] = counts[kind] + 1 end
      end
    end,
  })
end

local ENTITIES = { amp = '&', lt = '<', gt = '>', quot = '"', apos = "'" }
local function unescape(text) return (text:gsub('&(%a+);', ENTITIES)) end

-- Whether a number the file's citations give a work stands for two works (two titles). Pandoc's reader knows a work by its
-- number alone, and would take one for the other; Mendeley's older plugin numbers the works of each field afresh, and
-- EndNote those of each library.
local function shares_a_number(xml, titles)
  local text, shared = {}, false
  for piece in xml:gmatch('<w:instrText[^>]*>([^<]*)</w:instrText>') do text[#text + 1] = unescape(piece) end
  text = table.concat(text)
  local function work(id, title)
    if not id or not title then return end
    shared = shared or (titles[id] or title) ~= title
    titles[id] = title
  end
  for json in text:gmatch('CSL_CITATION%s*(%b{})') do
    local read, citation = pcall(pandoc.json.decode, json, false)
    for _, item in ipairs(read and citation.citationItems or {}) do work(tostring(item.id), item.itemData and item.itemData.title) end
  end
  for record in text:gmatch('<record>(.-)</record>') do work(record:match('<rec%-number>(.-)</rec%-number>'), record:match('<title>(.-)</title>')) end
  return shared
end

-- The addresses of a part's relationships, by id: { target, held }, held when the file holds what it names, where Pandoc's
-- reader looks for it.
local function relationships(parts, folder, name)
  local out = {}
  for tag in (parts[folder .. '_rels/' .. name .. '.rels'] or ''):gmatch('<Relationship%s[^>]*>') do
    local id, target = tag:match('%sId="([^"]*)"'), tag:match('%sTarget="([^"]*)"')
    if id and target then
      target = unescape(target)
      local path = target:sub(1, 1) == '/' and target:sub(2) or folder .. target
      out[id] = { target = target, held = not tag:find('TargetMode="External"', 1, true) and parts[path] ~= nil }
    end
  end
  return out
end

-- What Pandoc's reader leaves out of `doc`, as entries; and, where the numbers of its works cannot be trusted, the document
-- read again without its citations, so that each keeps its words.
local function word_left_out(doc)
  local f = assert(io.open(PANDOC_STATE.input_files[1], 'rb'))
  local bytes = f:read('a')
  f:close()
  local names, parts = {}, {}
  for _, entry in ipairs(pandoc.zip.Archive(bytes).entries) do
    names[#names + 1] = entry.path
    -- Only the markup is read; of a picture or a font, that it is there.
    parts[entry.path] = (entry.path:match('%.xml$') or entry.path:match('%.rels$')) and entry:contents() or true
  end
  local entries, said = {}, {}
  local counts = { insertion = 0, deletion = 0, comment = 0 }
  local unread, changed, shared, titles = 0, false, false, {}
  for _, path in ipairs(names) do
    local folder, name = path:match('^(.-)([^/]+%.xml)$')
    if folder then
      -- Word writes what it draws for newer versions a second time for older ones.
      local xml = parts[path]:gsub('<mc:Fallback>.-</mc:Fallback>', '')
      for _, change in ipairs({ '<w:ins%s', '<w:del%s', '<w:moveTo%s', '<w:moveFrom%s' }) do changed = changed or xml:find(change) ~= nil end
      for _ in xml:gmatch('<w:commentReference%s') do counts.comment = counts.comment + 1 end
      -- The rest is read of the document as its changes leave it: without what was deleted, or moved away.
      for _, gone in ipairs({ 'del', 'moveFrom' }) do xml = xml:gsub('<w:' .. gone .. '%s[^>]*[^/]>.-</w:' .. gone .. '>', '') end
      local rel = relationships(parts, folder, name)
      -- A picture names itself by its relationships: held when any of them is (`r:embed`), linked when none is (`r:link`).
      for _, picture in ipairs({ '<a:blip%s[^>]*>', '<v:imagedata%s[^>]*>' }) do
        for tag in xml:gmatch(picture) do
          local held, address = false, nil
          for id in tag:gmatch('%sr:%a+="([^"]*)"') do
            if rel[id] then held, address = held or rel[id].held, address or rel[id].target end
          end
          if address and not held and not said[address] then
            said[address] = true
            entries[#entries + 1] = { type = 'LinkedPicture', path = address }
          end
        end
      end
      shared = shared or shares_a_number(xml, titles)
      -- A citation in a form Pandoc's reader does not read: Word's own field, Mendeley Cite's control, and EndNote's longer
      -- form, whose works are encoded in the field's data.
      for _, form in ipairs({ '<w:instrText[^>]*>%s*CITATION%s', 'w:val="MENDELEY_CITATION', 'ADDIN EN%.CITE%.DATA' }) do
        for _ in xml:gmatch(form) do unread = unread + 1 end
      end
    end
  end
  -- The second reading takes as long as the first, and as much memory again: only for a file that holds a change.
  if changed then count_changes(bytes, counts) end
  for _, kind in ipairs({ 'insertion', 'deletion', 'comment' }) do
    if counts[kind] > 0 then entries[#entries + 1] = { type = 'ReviewMarkup', name = kind, count = counts[kind] } end
  end
  local plain = nil
  if shared then
    doc:walk({ Cite = function() unread = unread + 1 end })
    plain = select(2, pandoc.log.silence(pandoc.read, bytes, 'docx'))
  end
  if unread > 0 then entries[#entries + 1] = { type = 'UnreadCitation', count = unread } end
  return entries, plain
end

function Pandoc(doc)
  if dir and dir ~= '' then write_pictures() end
  if not left_out or left_out == '' then return nil end
  local entries, plain = word_left_out(doc)
  write_file(left_out, pandoc.json.encode(entries))
  return plain
end
