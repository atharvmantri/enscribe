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

-- ── What Pandoc's reader of Word files leaves out ──
--
-- Each kind is found by one function, which reads a part of the file's markup and tells `say` what it finds. A part is read
-- as the document is, without what was deleted or moved away.

local ENTITIES = { amp = '&', lt = '<', gt = '>', quot = '"', apos = "'" }
local function unescape(text) return (text:gsub('&(%a+);', ENTITIES)) end

-- The entries, and `say`, which adds one: a thing named is said once, and a thing counted adds to its count.
local function account()
  local entries, known = {}, {}
  return entries, function(type, found)
    if found.count == 0 then return end
    local key = type .. '\n' .. (found.path or found.name or '')
    if not known[key] then
      found.type = type
      known[key] = found
      entries[#entries + 1] = found
    elseif found.count then
      known[key].count = known[key].count + found.count
    end
  end
end

local function count(xml, pattern) return select(2, xml:gsub(pattern, '')) end

-- The addresses of a part's relationships, by id: { target, held }, held when the file holds what it names, where Pandoc's
-- reader looks for it.
local function relationships(parts, folder, name)
  local out = {}
  for tag in (parts[folder .. '_rels/' .. name .. '.rels'] or ''):gmatch('<Relationship%s[^>]*>') do
    local id, target = tag:match('%sId="([^"]*)"'), tag:match('%sTarget="([^"]*)"')
    if id and target then
      target = unescape(target)
      local path = target:sub(1, 1) == '/' and target:sub(2) or folder .. target
      out[id] = { target = target, path = path, held = not tag:find('TargetMode="External"', 1, true) and parts[path] ~= nil }
    end
  end
  return out
end

-- Word draws some things twice (`mc:AlternateContent`), the second time for older versions (`mc:Fallback`), and Pandoc reads
-- the second. Where that is a picture, it is what the document has; any other shows what the first does.
local TWICE, SECOND = '<mc:AlternateContent[%s>].-</mc:AlternateContent>', '<mc:Fallback>(.-)</mc:Fallback>'
local function drawn_once(xml)
  return (xml:gsub(TWICE, function(drawing)
    local second = drawing:match(SECOND)
    return second and second:find('<a:blip%s') and second or (drawing:gsub(SECOND, ''))
  end))
end

-- The pictures the file links to, and those it holds that Pandoc did not take (`taken`: the paths it took; nil for a part it
-- does not read). A picture names itself by its relationships: held when any of them is (`r:embed`), linked when none is
-- (`r:link`).
local function pictures(xml, rel, taken, say)
  for _, picture in ipairs({ '<a:blip%s[^>]*>', '<v:imagedata%s[^>]*>' }) do
    for tag in xml:gmatch(picture) do
      local held, address = nil, nil
      for id in tag:gmatch('%sr:%a+="([^"]*)"') do
        if rel[id] then held, address = held or (rel[id].held and rel[id].path), address or rel[id].target end
      end
      if address and not held then say('LinkedPicture', { path = address }) end
      if held and taken and not taken[held] then say('UnreadDrawing', { name = 'picture', count = 1 }) end
    end
  end
end

local function charts_and_diagrams(xml, say)
  for _, kind in ipairs({ { 'chart', '/chart"' }, { 'chart', '/chartex"' }, { 'diagram', '/diagram"' } }) do
    say('UnreadDrawing', { name = kind[1], count = count(xml, '<a:graphicData%s[^>]*' .. kind[2]) })
  end
end

-- The text boxes Pandoc does not read. Which those are is its own to say (it depends on the shape, the group and where the box
-- stands), so it is asked: it reads the file once more with each box's words replaced by a number, the same for both
-- drawings of one, and a number its tree does not hold is a box left out. `live`: the parts it reads, by path.
local BOX = '<w:txbxContent>.-</w:txbxContent>'
local function text_boxes(parts, live, say)
  local boxes = {}
  local function numbered(drawing, how_many)
    boxes[#boxes + 1] = how_many
    return (drawing:gsub(BOX, '<w:txbxContent><w:p><w:r><w:t>enscribe:box:' .. #boxes .. ':</w:t></w:r></w:p></w:txbxContent>'))
  end
  local entries = {}
  for path, bytes in pairs(parts) do
    if live[path] then
      bytes = live[path]:gsub(TWICE, function(drawing)
        local once = drawn_once(drawing)
        return once:find(BOX) and numbered(drawing, count(once, BOX)) or nil
      end):gsub(BOX, function(box) return not box:find('enscribe:box:', 1, true) and numbered(box, 1) or nil end)
    end
    entries[#entries + 1] = pandoc.zip.Entry(path, bytes == true and '' or bytes)
  end
  if #boxes == 0 then return end
  local _, read = pandoc.log.silence(pandoc.read, pandoc.zip.Archive(entries):bytestring(), 'docx')
  read:walk({ Str = function(el) for n in el.text:gmatch('enscribe:box:(%d+):') do boxes[tonumber(n)] = boxes[tonumber(n)] - 1 end end })
  for _, left in ipairs(boxes) do say('UnreadDrawing', { name = 'text box', count = left }) end
end

-- The words of a running header or footer, each number Word fills in left out. Nothing for a page number and no more: no
-- letters beside it, or a number out of a total, with at most one word before each.
local NUMBER = '\1'
local function running_words(xml, say)
  for _, field in ipairs({ 'PAGE', 'NUMPAGES', 'SECTIONPAGES' }) do
    xml = xml:gsub('<w:instrText[^>]*>%s*' .. field .. '[%s<].-fldCharType="end"', '<w:t>' .. NUMBER .. '</w:t>')
      :gsub('<w:fldSimple%s[^>]*w:instr="%s*' .. field .. '[%s"].-</w:fldSimple>', '<w:t>' .. NUMBER .. '</w:t>')
  end
  local text = {}
  for piece in xml:gsub('<w:tab/>', '<w:t> </w:t>'):gsub('</w:p>', '<w:t> </w:t>'):gmatch('<w:t[^>]*>([^<]*)</w:t>') do text[#text + 1] = unescape(piece) end
  text = table.concat(text)
  local words = text:gsub(NUMBER, ' '):gsub('%s+', ' '):gsub('^ ', ''):gsub(' $', '')
  -- Letters: any of ASCII's, or a character beyond it that is no punctuation (U+00A0 to U+00BF, U+2000 to U+206F).
  local letters = words:gsub('\194[\160-\191]', ''):gsub('\226[\128\129].', ''):find('[%a\128-\255]')
  if letters and not text:find('^%s*[^%s\1]*%s*\1%s*[^%s\1]*%s*\1%s*$') then say('RunningWords', { name = words }) end
end

-- The citations in a form Pandoc's reader does not read: Word's own field, Mendeley Cite's control, and EndNote's longer form,
-- whose works are encoded in the field's data.
local function unread_citations(xml, say)
  for _, form in ipairs({ '<w:instrText[^>]*>%s*CITATION%s', 'w:val="MENDELEY_CITATION', 'ADDIN EN%.CITE%.DATA' }) do
    say('UnreadCitation', { count = count(xml, form) })
  end
end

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

-- The insertions and deletions, as Pandoc reads the file with its changes kept: changes of one kind that touch are one (an
-- inserted paragraph's words and its mark). The second reading's messages are the first's, not said again.
local CHANGES = { ['insertion'] = 'insertion', ['paragraph-insertion'] = 'insertion', ['deletion'] = 'deletion', ['paragraph-deletion'] = 'deletion' }
local function change_of(el)
  return el and el.t == 'Span' and CHANGES[el.classes[1]] or nil
end
local function tracked_changes(bytes, say)
  local counts = { insertion = 0, deletion = 0 }
  local _, kept = pandoc.log.silence(pandoc.read, bytes, 'docx', { track_changes = 'all-changes' })
  kept:walk({
    Inlines = function(list)
      for i, el in ipairs(list) do
        local kind = change_of(el)
        if kind and kind ~= change_of(list[i - 1]) then counts[kind] = counts[kind] + 1 end
      end
    end,
  })
  for _, kind in ipairs({ 'insertion', 'deletion' }) do say('ReviewMarkup', { name = kind, count = counts[kind] }) end
end

-- The file: its parts by their paths, and the paths of those that hold markup, in order. Of a picture or a font, only that it
-- is there. Word's store of building blocks is no part of the document.
local function read_parts(bytes)
  local parts, markup = {}, {}
  for _, entry in ipairs(pandoc.zip.Archive(bytes).entries) do
    local path = entry.path
    parts[path] = (path:match('%.xml$') or path:match('%.rels$')) and entry:contents() or true
    if path:match('%.xml$') and not path:find('/glossary/', 1, true) then markup[#markup + 1] = path end
  end
  return parts, markup
end

-- What Pandoc's reader leaves out of `doc`, as entries; and, where the numbers of its works cannot be trusted, the document
-- read again without its citations, so that each keeps its words.
local function word_left_out(doc)
  local f = assert(io.open(PANDOC_STATE.input_files[1], 'rb'))
  local bytes = f:read('a')
  f:close()
  local parts, markup = read_parts(bytes)
  local entries, say = account()
  local taken = {}
  for path in pandoc.mediabag.items() do taken['word/' .. path] = true end
  local changed, comments, shared, titles, live = false, 0, false, {}, {}
  for _, path in ipairs(markup) do
    local folder, name = path:match('^(.-)([^/]+)$')
    local xml = parts[path]
    for _, change in ipairs({ '<w:ins%s', '<w:del%s', '<w:moveTo%s', '<w:moveFrom%s' }) do changed = changed or xml:find(change) ~= nil end
    comments = comments + count(drawn_once(xml), '<w:commentReference%s')
    for _, gone in ipairs({ 'del', 'moveFrom' }) do xml = xml:gsub('<w:' .. gone .. '%s[^>]*[^/]>.-</w:' .. gone .. '>', '') end
    -- The parts Pandoc reads: the document's body and its notes.
    if xml:find('<w:document[%s>]') or xml:find('<w:footnotes[%s>]') or xml:find('<w:endnotes[%s>]') then live[path] = xml end
    xml = drawn_once(xml)
    if xml:find('<w:hdr[%s>]') or xml:find('<w:ftr[%s>]') then running_words(xml, say) end
    pictures(xml, relationships(parts, folder, name), live[path] and taken, say)
    if live[path] then charts_and_diagrams(xml, say) end
    unread_citations(xml, say)
    shared = shared or shares_a_number(xml, titles)
  end
  text_boxes(parts, live, say)
  -- Reading the file again takes as long as the first time, and as much memory: only where it holds a change (or a text box).
  if changed then tracked_changes(bytes, say) end
  say('ReviewMarkup', { name = 'comment', count = comments })
  if not shared then return entries, nil end
  doc:walk({ Cite = function() say('UnreadCitation', { count = 1 }) end })
  return entries, select(2, pandoc.log.silence(pandoc.read, bytes, 'docx'))
end

function Pandoc(doc)
  if dir and dir ~= '' then write_pictures() end
  if not left_out or left_out == '' then return nil end
  local entries, plain = word_left_out(doc)
  write_file(left_out, pandoc.json.encode(entries))
  return plain
end
