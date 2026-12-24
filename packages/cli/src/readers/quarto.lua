-- Enscribe's Quarto reader: a Quarto or R Markdown file, read by Pandoc's Markdown reader after a
-- pre-pass for the two text patterns it cannot read (notes/specs/interchange.md, "The Quarto reader").
-- Quarto's own reader does the same (readqmd.lua, Quarto 1.8.27). This file is the one statement of
-- what a cell's fence and a shortcode are; what each becomes is a row of the Quarto table
-- (packages/ehtml/interchange/quarto.yaml), which names this reader: `reader: quarto.lua-smart`.
--
-- Each pattern is hidden behind a placeholder that Pandoc reads as it reads the letters of a word.
-- When Pandoc has read the text, and before its tree leaves this run, each placeholder is put back:
--   - a cell's, where it is a code block's first class: the block's language, the class `cell`, and
--     what followed the language in the header, as written, in the attribute `options`;
--   - a shortcode's, where it stands in running text: a span with the class `shortcode` holding it as
--     written; an escaped shortcode's (`{{{< … >}}}`, `{{</* … */>}}`) is its text, `{{< … >}}`;
--   - any other, wherever a string stands (code, math, raw content, a comment, an id, a class, an
--     attribute, an address, a title, the metadata): the text it hid.
-- Before the pre-pass, the files `{{< include … >}}` lines name are pasted in, as Quarto pastes them, and
-- the child documents knitr's chunks name (`child="part.Rmd"`), as knitr pastes them.
-- After Pandoc has read the text, a passage written for one output (`.content-visible`, `.content-hidden`)
-- is kept or left out as Quarto's web page keeps it, and each passage left out is written as an entry.
-- In an R Markdown file, bookdown's forms are read as bookdown reads them (interchange.md, "The R Markdown
-- table", "bookdown's own forms"; #700): a theorem chunk is written as its block before the pre-pass, and on
-- Pandoc's tree a theorem block takes the label bookdown names it by, a table its caption's label, a text
-- reference its text, and an `(APPENDIX)` heading is read as LaTeX's `\appendix`.
-- A document of a Quarto project takes the project's metadata: as soon as the document is read, what the project's files
-- give it and its own metadata are merged, as Quarto merges them (interchange.md, "A project's metadata"; #906).
-- It runs inside the one call to Pandoc (packages/cli/src/pandoc-import.js), in the source's folder and
-- under its limits; it reads the files it pastes and the project's metadata the call names, and writes only the
-- entries, into the file the call names.

-- The extensions of Pandoc's Markdown, so the reader is named with them (`quarto.lua-smart`).
Extensions = pandoc.format.extensions 'markdown'

-- A cell's opening fence, by the rule Quarto's engines use to find a cell (breakQuartoMd, Quarto
-- 1.8.27): spaces, three or more backticks, spaces, then braces holding a language of letters and,
-- after a space or a comma, the cell's label and options; after the braces, nothing but spaces. A
-- carriage return before the line's end is a space. Not cells: `{=html}`, `{.python}`, `{{python}}`,
-- `{python3}`. Returns the text before the braces, the braces, the text after, the language and the
-- options (what follows the language and the spaces or comma after it), or nil.
local function cell_opener(line)
  local before, braces, after = line:match('^([ \t]*```+[ \t]*)(%{.*%})([ \t\r]*)$')
  if not braces then return nil end
  local lang, rest = braces:sub(2, -2):match('^([A-Za-z]+)(.*)$')
  if not lang or not (rest == '' or rest:match('^ *[ ,]')) then return nil end
  return before, braces, after, lang, (rest:gsub('^ *,? *', ''))
end

-- A shortcode: `{{<` … `>}}` on one line, holding no backtick (no shortcode does; text between two code
-- spans that only looks like one is left to Pandoc). `{{{< … >}}}` and `{{</* … */>}}` are Quarto's two
-- ways to write a shortcode as text.
local SHORTCODE = '{{<[^\n`]->}}'
local ESCAPED = { { '{{{<([^\n`]-)>}}}', '{{{<', '>}}}' }, { '{{</%*([^\n`]-)%*/>}}', '{{</*', '*/>}}' } }

-- Placeholders are characters of the two supplementary private-use planes (U+F0000 to U+10FFFD),
-- which Pandoc reads as the letters of a word, one column wide, and leaves out of an id, as Quarto's
-- id leaves out a shortcode. Each character of a placeholder stands for one column of the text it
-- hides, as Pandoc counts columns (a wide character takes two, a combining one none): so a placeholder
-- is as wide as that text, Pandoc reads a table by its columns as it reads the text, a piece of it that
-- Pandoc cuts at a column is put back as the text Pandoc alone reads there, and lines and columns are
-- the source's. No character of a placeholder is one the source holds. The same text has the same
-- placeholder, so that `[Intro {{< var n >}}]` still names the heading `## Intro {{< var n >}}`.
local HANDED = '[\243\244]' -- the first byte of every character from U+C0000 up

-- Included files (notes/specs/interchange.md, "The Quarto reader", #665), as Quarto 1.11.9 pastes them:
-- a line that starts with `{{< include path >}}` and ends with `>}}` (spaces around it allowed, one space
-- after `{{<`, the path maybe quoted), wherever it stands, is replaced by the file's text, flush left, before
-- anything reads it; what follows the shortcode on the line is not kept, as in Quarto, and said. A path is
-- read from the main file's folder (the run's), in an included file too, and so is one that starts with
-- `/`. A file already in the chain is a loop, a file that cannot be read is said with why, and at most
-- INCLUDE_CAP includes are pasted; each such line stays as typed. The lines the run says are Pandoc's
-- warnings, in the words of Enscribe's own `<include>` (#630).
local INCLUDE_CAP = 64
-- A path as the chain and the run name it: from the main file's folder, `.` and `..` folded.
local function fold_path(path)
  local parts = {}
  for part in (path:gsub('^/+', '')):gmatch('[^/]+') do
    if part == '..' and #parts > 0 and parts[#parts] ~= '..' then parts[#parts] = nil
    elseif part ~= '.' then parts[#parts + 1] = part end
  end
  return table.concat(parts, '/')
end
-- The path a line includes, and what follows the shortcode on the line ('' when nothing does); nil for
-- any other line. The pattern is Quarto's: the line's last `>}}` closes it, so a line with two shortcodes
-- is one, the first's path its path.
local function include_target(line)
  local inner = line:match('^%s*{{< (.-) >}}%s*$')
  if not inner or inner:match('^/%*') then return nil end
  local name, args = inner:match('^(%S+)%s*(.*)$')
  if name ~= 'include' then return nil end
  local path, rest = args:match('^"(.-)"(.*)$')
  if not path then path, rest = args:match("^'(.-)'(.*)$") end
  if not path then path, rest = args:match('^(%S+)(.*)$') end
  if not path then return nil end
  local after = rest:match('^%s*>}}(.*)$')
  if after then rest = after .. ' >}}' end
  return path, rest:match('^%s*(.-)%s*$')
end
-- A file's text as Pandoc reads its own input (a byte-order mark dropped, a Windows line ending read as a
-- line ending), or nil and why it cannot be.
local function read_file(path)
  -- A file that is not there is said in Enscribe's one wording, `file not found` (principles.md; #919).
  local function why(err) return tostring(err):find('No such file', 1, true) and 'file not found'
    or tostring(err):find('Is a directory', 1, true) and 'it is a folder' or 'it cannot be read' end
  local f, err = io.open(path, 'rb')
  if not f then return nil, why(err) end
  local text, rerr = f:read('a')
  f:close()
  if not text then return nil, why(rerr) end
  if not utf8.len(text) then return nil, 'it is not UTF-8 text' end
  text = text:gsub('^\239\187\191', '')
  text = text:gsub('\r\n', '\n')
  return text
end
-- Whether a text starts with a block Pandoc reads as front matter, where such a block may stand: a `---`
-- line, then a line that is not blank, closed by a `---` or `...` line.
local function front_matter(text)
  if not text:match('^%-%-%-[ \t]*\n[ \t]*%S') then return false end
  local rest = text:gsub('^[^\n]*\n', '', 1) .. '\n'
  return rest:find('\n%-%-%-[ \t]*\n') ~= nil or rest:find('\n%.%.%.[ \t]*\n') ~= nil
end
-- Child documents (notes/specs/interchange.md, "The Quarto reader", "Child documents"; #674), as knitr 1.51 and
-- Quarto 1.11.9 paste them. The reader reads two options of a chunk, `child` and `eval`, in the forms below and
-- no others: a second reading beside the importer's (`chunkOptions`, `cellLineOptions`), which one list of chunk
-- headers, run through both, holds to this one (test/quarto-reader.test.js).
local function trim(text) return (text:gsub('^%s+', ''):gsub('%s+$', '')) end
-- A chunk header's options split at the commas outside quotes and brackets, as the importer splits them
-- (`chunkOptions`): `{ name = value }` for each part with a `=`, its name as knitr reads it (a dash is a dot).
local function header_options(header)
  local parts, cur, quote, depth, i = {}, {}, nil, 0, 1
  while i <= #header do
    local c = header:sub(i, i)
    if quote then
      cur[#cur + 1] = c
      if c == '\\' and i < #header then i = i + 1; cur[#cur + 1] = header:sub(i, i)
      elseif c == quote then quote = nil end
    elseif c == ',' and depth == 0 then
      parts[#parts + 1] = trim(table.concat(cur)); cur = {}
    else
      if c == '"' or c == "'" then quote = c
      elseif c == '(' or c == '[' or c == '{' then depth = depth + 1
      elseif c == ')' or c == ']' or c == '}' then depth = depth - 1 end
      cur[#cur + 1] = c
    end
    i = i + 1
  end
  if trim(table.concat(cur)) ~= '' then parts[#parts + 1] = trim(table.concat(cur)) end
  local options = {}
  for _, part in ipairs(parts) do
    local eq = part:find('=', 1, true)
    if eq then options[(trim(part:sub(1, eq - 1)):gsub('%-', '.'))] = trim(part:sub(eq + 1)) end
  end
  return options
end
-- An R string literal's value (`"…"` or `'…'`, with R's backslash escapes), as the importer reads one (`rString`);
-- nil where the text is R code.
local ESCAPES = { n = '\n', t = '\t', r = '\r', ['0'] = '\0' }
local function r_string(code)
  code = trim(code)
  local q = code:sub(1, 1)
  if (q ~= '"' and q ~= "'") or #code < 2 or code:sub(-1) ~= q then return nil end
  local out, i = {}, 2
  while i < #code do
    local c = code:sub(i, i)
    if c == '\\' then
      if i + 1 >= #code then return nil end
      local e = code:sub(i + 1, i + 1)
      out[#out + 1] = ESCAPES[e] or e
      i = i + 2
    elseif c == q then return nil
    else out[#out + 1] = c; i = i + 1 end
  end
  return table.concat(out)
end
-- A list's items: its text split at the commas outside quotes, a backslash keeping the character after it.
local function items_of(text)
  local list, cur, quote, k = {}, {}, nil, 1
  while k <= #text do
    local c = text:sub(k, k)
    if quote then
      cur[#cur + 1] = c
      if c == '\\' and k < #text then k = k + 1; cur[#cur + 1] = text:sub(k, k)
      elseif c == quote then quote = nil end
    elseif c == ',' then list[#list + 1] = table.concat(cur); cur = {}
    else
      if c == '"' or c == "'" then quote = c end
      cur[#cur + 1] = c
    end
    k = k + 1
  end
  list[#list + 1] = table.concat(cur)
  return list
end
-- The strings an R value gives: one string literal, or `c()` of string literals; nil for any other R code.
local function r_strings(code)
  local one = r_string(code)
  if one then return { one } end
  local inner = trim(code):match('^c%((.*)%)$')
  if not inner then return nil end
  local values = {}
  for _, part in ipairs(items_of(inner)) do
    local v = r_string(part)
    if not v then return nil end
    values[#values + 1] = v
  end
  return #values > 0 and values or nil
end
-- A YAML scalar of an option line, as YAML reads it: a quoted string, or a plain one without its comment; `code` for
-- `!expr`, an option given as R code.
local function yaml_scalar(text)
  text = trim(text)
  if text:match('^!expr%f[%s]') or text == '!expr' then return nil, text:gsub('^!expr%s*', '') end
  -- A quoted string, and a comment after it, as YAML reads it (found by the review of #674).
  local double = text:match('^"(.-)"%s*$') or text:match('^"(.-)"%s+#.*$')
  if double then return (double:gsub('\\(.)', function(e) return ESCAPES[e] or e end)) end
  local single = text:match("^'(.-)'%s*$") or text:match("^'(.-)'%s+#.*$")
  if single then return (single:gsub("''", "'")) end
  return (text:gsub('%s+#.*$', ''))
end
-- `child` and `eval` of a chunk's option lines (their texts after `#|`), as YAML gives them: `child` a list of strings or
-- `{ code = … }`; `eval` true, false, or `{ code = … }`; nil where the lines do not give it.
local function line_options(texts)
  local left
  for _, t in ipairs(texts) do if t:match('%S') then local w = #t:match('^%s*'); left = left and math.min(left, w) or w end end
  local child, eval
  for k, t in ipairs(texts) do
    local body = t:sub((left or 0) + 1)
    local name, value = body:match('^([%w%._-]+)%s*:%s*(.-)%s*$')
    name = name and name:gsub('%-', '.')
    if name == 'child' then
      if value == '' then
        child = {}
        for j = k + 1, #texts do
          local item = texts[j]:sub((left or 0) + 1):match('^%s*%- (.*)$')
          if not item then break end
          child[#child + 1] = yaml_scalar(item)
        end
      elseif value:match('^%[.*%]$') then
        child = {}
        for _, item in ipairs(items_of(value:sub(2, -2))) do
          if trim(item) ~= '' then child[#child + 1] = yaml_scalar(item) end
        end
      else
        local one, code = yaml_scalar(value)
        child = one and { one } or { code = code }
      end
    elseif name == 'eval' then
      local one, code = yaml_scalar(value)
      if code then eval = { code = code }
      elseif one == 'false' or one == 'False' or one == 'FALSE' then eval = false
      elseif one == 'true' or one == 'True' or one == 'TRUE' then eval = true
      else eval = { code = value } end
    end
  end
  return child, eval
end
-- A chunk's child documents, as knitr reads its options, the option line's winning: nil for a chunk that names none;
-- else `{ files = … }`, the files in order (one string split at its commas and semicolons, as knitr's `sc_split`
-- splits it), with `eval` false or true, or `{ code = … }` for a child or an `eval` given as R code.
local function child_of(header, texts)
  local lines_child, lines_eval = line_options(texts)
  local options = header_options(header)
  local child = lines_child
  if child == nil and options.child then child = r_strings(options.child) or { code = options.child } end
  if child == nil then return nil end
  local eval = lines_eval
  if eval == nil then
    local e = options.eval and trim(options.eval)
    if e == nil or e == 'TRUE' or e == 'T' then eval = true
    elseif e == 'FALSE' or e == 'F' then eval = false
    else eval = { code = options.eval } end
  end
  if child.code then return { code = child.code, eval = eval } end
  local files = child
  if #files == 1 then
    files = {}
    for part in (child[1] .. ';'):gmatch('([^;,]*)[;,]') do if trim(part) ~= '' then files[#files + 1] = trim(part) end end
  end
  return { files = files, eval = eval }
end
-- The path a child is read from: in an `.Rmd`, from the folder of the file its chunk stands in, as knitr reads it;
-- in a `.qmd`, from the main file's folder, as Quarto reads it; one that starts with `/` as it stands.
local function child_path(target, file, knitr)
  if target:sub(1, 1) == '/' then return target end
  local folder = knitr and file and file:match('^(.*/)[^/]*$') or ''
  -- A child's own child, where the child's path starts with `/`, is read from there (found by the review of #674).
  if folder:sub(1, 1) == '/' then return '/' .. fold_path(folder .. target) end
  return fold_path(folder .. target)
end
-- A child's text as knitr pastes it: where its first line is `---` and a later line is too, the lines from the first to
-- that one blank, whatever they hold (knitr's `knit`, in child mode, for Markdown: measured, words too), so the others
-- keep their numbers. Returns the text, and whether lines were blanked.
local function without_front_matter(text)
  local lines = {}
  for line in (text:sub(-1) == '\n' and text or text .. '\n'):gmatch('(.-)\n') do lines[#lines + 1] = line end
  if not (lines[1] and lines[1]:match('^%-%-%-%s*$')) then return text, false end
  local close
  for k = 2, #lines do if lines[k]:match('^%-%-%-%s*$') then close = k; break end end
  if not close then return text, false end
  for k = 1, close do lines[k] = '' end
  return table.concat(lines, '\n') .. '\n', true
end

-- A line for the run, in the form Pandoc gives its own messages (`[WARNING] …`), which the importer reads
-- (pandoc-import.js, readStderr): pandoc.log.warn would put the reader's own path and line before it.
local function say(text)
  io.stderr:write('[WARNING] ' .. text .. '\n')
end
local function paste_includes(sources)
  local count, capped, files, merged = 0, false, {}, {}
  local pasted_by = {} -- who pasted the files: Quarto (an include) and knitr (a child)
  -- A child's path is read as knitr reads it in an `.Rmd`, as Quarto reads it in a `.qmd` ("Child documents").
  local knitr = (sources[1] and sources[1].name or ''):lower():match('%.rmd$') ~= nil
  local function seen(path) for _, f in ipairs(files) do if f == path then return true end end return false end
  -- `code`: the text starts inside a fenced block; `blank`: what stands before it is a blank line, or
  -- nothing (the two things a block of front matter needs, besides its own form). `file`: the path of the
  -- file the text is, nil for the main file. Returns the text, and where each of its lines came from:
  -- `{ file = …, line = … }`, so that a passage left out is named at its line in its own file.
  local function expand(text, chain, code, blank, file)
    local ends = text:sub(-1) == '\n'
    local origins = {}
    if not text:find('{{< include', 1, true) and not text:find('child', 1, true) then
      local n = 0
      for _ in (ends and text or text .. '\n'):gmatch('(.-)\n') do n = n + 1; origins[n] = { file = file, line = n } end
      return text, origins
    end
    local out = {}
    local fence -- the fence that opened the block the line stands in, when it was opened in this text
    local lines = {}
    for line in (ends and text or text .. '\n'):gmatch('(.-)\n') do lines[#lines + 1] = line end
    local n = 0
    while n < #lines do
      n = n + 1
      local line = lines[n]
      local here = { file = file, line = n }
      -- A chunk that names a child document, outside any fenced block: its lines, to its closing fence.
      local opener = fence == nil and not code and { cell_opener(line) } or {}
      local close
      if opener[1] then
        local ticks = #opener[1]:match('`+')
        for j = n + 1, #lines do
          local mark = lines[j]:match('^%s*(```+)%s*$')
          if mark and #mark >= ticks then close = j; break end
        end
      end
      local texts, codes = {}, {}
      if close then
        local j = n + 1
        while j < close and lines[j]:match('^#%s*|') do texts[#texts + 1] = lines[j]:gsub('^#%s*| ?', '', 1); j = j + 1 end
        for k = j, close - 1 do if lines[k]:match('%S') then codes[#codes + 1] = lines[k] end end
      end
      local childs = close and child_of(opener[5], texts)
      if childs then
        local paste = {}
        local keep = childs.eval == false
        if not keep and childs.code then
          say('child: the chunk names its child document by R code, `' .. childs.code .. '`, which is not run; the chunk is kept as typed.')
          keep = true
        elseif not keep and childs.eval ~= true then
          say('child: the chunk\'s `eval` is R code, `' .. trim(childs.eval.code) .. '`, which is not run, so `' .. table.concat(childs.files, '`, `') .. '` is not read; the chunk is kept as typed.')
          keep = true
        elseif not keep then
          for _, target in ipairs(childs.files) do
            local path = child_path(target, file, knitr)
            local looped = false
            for _, c in ipairs(chain) do if c == path then looped = true end end
            local body, why
            if looped then
              local names = {}
              for _, c in ipairs(chain) do names[#names + 1] = c end
              names[#names + 1] = path
              say('child: cycle detected — the child is skipped: `' .. table.concat(names, ' → ') .. '`; the chunk is kept as typed.')
            elseif count + #paste >= INCLUDE_CAP then
              if not capped then
                say('include: more than ' .. INCLUDE_CAP .. ' includes in one document, the cap; the include lines past it are kept as typed.')
                capped = true
              end
            else
              body, why = read_file(path)
              if not body then say('child: could not load `' .. target .. '`: ' .. why .. '; the chunk is kept as typed.') end
            end
            if not body then keep = true; break end
            paste[#paste + 1] = { path = path, body = body }
          end
        end
        if keep then
          -- The chunk as typed: its lines, each from here.
          for k = n, close do out[#out + 1] = lines[k]; origins[#out] = { file = file, line = k } end
        else
          if #codes > 0 then
            say('child: the chunk that reads `' .. table.concat(childs.files, '`, `') .. '` holds code, which knitr does not run; it is not kept.')
          end
          -- knitr puts each child's output where the chunk stood, after a blank line; a blank line after it.
          for _, child in ipairs(paste) do
            count = count + 1
            if not seen(child.path) then files[#files + 1] = child.path end
            pasted_by.knitr = true
            chain[#chain + 1] = child.path
            local body, opened = without_front_matter(child.body)
            if opened then
              say('child: the lines that open `' .. child.path .. '`, from its first `---` line to the next, are not pasted, as knitr leaves them out.')
            end
            local pasted, from = expand(body, chain, false, true, child.path)
            chain[#chain] = nil
            out[#out + 1] = ''; origins[#out] = here
            local k = 0
            for pasted_line in ((pasted:gsub('\n$', '')) .. '\n'):gmatch('(.-)\n') do
              k = k + 1
              out[#out + 1] = pasted_line
              origins[#out] = from[k] or here
            end
          end
          out[#out + 1] = ''; origins[#out] = here
        end
        n = close
        blank = true
        goto continue
      end
      do
      local before = #out
      local target, rest = include_target(line)
      local path = target and fold_path(target)
      local looped = false
      for _, c in ipairs(chain) do if path and c == path then looped = true end end
      local in_code = code or fence ~= nil
      local pasted_here = false
      if not target then
        out[#out + 1] = line
      elseif looped then
        local names = {}
        for _, c in ipairs(chain) do names[#names + 1] = c end
        names[#names + 1] = path
        say('include: cycle detected — the include is skipped: `' .. table.concat(names, ' → ') .. '`')
        out[#out + 1] = line
      elseif count >= INCLUDE_CAP then
        if not capped then
          say('include: more than ' .. INCLUDE_CAP .. ' includes in one document, the cap; the include lines past it are kept as typed.')
          capped = true
        end
        out[#out + 1] = line
      else
        local body, why = read_file(path)
        if not body then
          say('include: could not load `' .. target .. '`: ' .. why .. '; the line is kept as typed.')
          out[#out + 1] = line
        else
          count = count + 1
          if not seen(path) then files[#files + 1] = path end
          pasted_by.quarto = true
          if rest ~= '' then
            say('include: the rest of the line after the include of `' .. target .. '` is not kept: `' .. rest .. '`')
          end
          if not in_code and blank and not merged[path] and front_matter(body) then
            merged[path] = true
            say('include: the front matter of `' .. path .. '` is merged into the document\'s.')
          end
          chain[#chain + 1] = path
          local pasted, from = expand(body, chain, in_code, blank, path)
          chain[#chain] = nil
          -- Quarto ends what it pastes with a line break and a blank line.
          local k = 0
          for pasted_line in ((pasted:gsub('\n$', '')) .. '\n'):gmatch('(.-)\n') do
            k = k + 1
            out[#out + 1] = pasted_line
            origins[#out] = from[k] or here
          end
          out[#out + 1] = ''
          pasted_here = true
        end
      end
      -- A line of this text kept as it stands is from here; the lines pasted are from their own files.
      for j = before + 1, #out do origins[j] = origins[j] or here end
      if not pasted_here then
        local mark = line:match('^%s*(```+)') or line:match('^%s*(~~~+)')
        if fence == nil and not code and mark then fence = mark
        elseif fence ~= nil and mark and mark:sub(1, 1) == fence:sub(1, 1) and #mark >= #fence and line:match('^%s*[`~]+%s*$') then fence = nil end
      end
      blank = pasted_here or line:match('^%s*$') ~= nil
      end
      ::continue::
    end
    local joined = table.concat(out, '\n')
    return ends and joined .. '\n' or joined, origins
  end
  local out = {}
  for i, source in ipairs(sources) do
    local text, origins = expand(source.text, { fold_path(source.name) }, false, true, i > 1 and source.name or nil)
    out[i] = { name = source.name, text = text, origins = origins }
  end
  if #files > 0 then
    local names = {}
    for _, source in ipairs(sources) do names[#names + 1] = '`' .. source.name .. '`' end
    for _, f in ipairs(files) do names[#names + 1] = '`' .. f .. '`' end
    local as = pasted_by.quarto and pasted_by.knitr and 'as Quarto and knitr paste them' or pasted_by.knitr and 'as knitr pastes them' or 'as Quarto pastes them'
    say('This document is pasted together from several files, ' .. as .. ' (' .. table.concat(names, ', ') .. '); the split into files is not kept.')
  end
  return out
end

-- A passage written for one output (notes/specs/interchange.md, "The Quarto reader"; #825), as Quarto's filter
-- `content-hidden.lua` reads one (Quarto 1.11.9), for the page Quarto makes for the web: its conditions are the
-- attributes CONDITIONS, each given one must hold, and a block, a span or a code block with `.content-visible` is
-- shown where they hold, one with `.content-hidden` where they do not. A format holds where the web page is that
-- format, which is `html` and `html:js` alone (`isFormat`); a key of the metadata where its value is `true`; no
-- profile is active.
local CONDITIONS = { ['when-format'] = true, ['unless-format'] = true, ['when-meta'] = true, ['unless-meta'] = true,
  ['when-profile'] = true, ['unless-profile'] = true }
local WEB_PAGE = { ['html'] = true, ['html:js'] = true }
local PASSAGE = { ['content-visible'] = true, ['content-hidden'] = true }

-- A passage's condition as the author wrote it, and as the run names it: its class, then its conditions in their
-- order (`.content-visible when-format="pdf"`); nil for no passage. `class` and `pairs` as an attribute gives them.
local function condition_of(classes, kvs)
  local class
  for _, c in ipairs(classes) do if PASSAGE[c] then class = c; break end end
  if not class then return nil end
  local out = { '.' .. class }
  for _, kv in ipairs(kvs) do if CONDITIONS[kv[1]] then out[#out + 1] = kv[1] .. '="' .. kv[2] .. '"' end end
  return table.concat(out, ' ')
end

-- An attribute block's classes and key-value pairs, in their order, as Pandoc reads `{…}`: `.class`, `#id`, and
-- `key=value`, the value quoted or not.
local function attributes_of(inner)
  local classes, kvs, i = {}, {}, 1
  while i <= #inner do
    local _, e = inner:find('^%s+', i)
    if e then i = e + 1 end
    if i > #inner then break end
    local class = inner:match('^%.([^%s]+)', i)
    local key, from = inner:match('^([^%s=.#][^%s=]*)=()', i)
    if class then
      classes[#classes + 1] = class
      i = i + 1 + #class
    elseif key then
      local q = inner:sub(from, from)
      if q == '"' or q == "'" then
        local close = inner:find(q, from + 1, true) or #inner + 1
        kvs[#kvs + 1] = { key, inner:sub(from + 1, close - 1) }
        i = close + 1
      else
        local value = inner:match('^[^%s]*', from)
        kvs[#kvs + 1] = { key, value }
        i = from + #value
      end
    else
      i = i + math.max(#inner:match('^[^%s]*', i), 1)
    end
  end
  return classes, kvs
end

-- The passages written in a text, as `{…}` attribute blocks that hold `.content-visible` or `.content-hidden`, outside
-- code (a fenced block's lines and a code span), each added to `found[condition]` with where it stands (`origins`, by
-- line). The tree gives a passage no line: the k-th passage of a condition in the tree is the k-th found here, where
-- the text holds as many as the tree, as a piece of LaTeX is placed ("LaTeX written in Markdown"); else none is placed.
local function passages_written(text, origins, found)
  if not text:find('content-', 1, true) then return end
  local fence
  local n = 0
  for line in (text .. '\n'):gmatch('(.-)\n') do
    n = n + 1
    local mark = line:match('^%s*(```+)') or line:match('^%s*(~~~+)')
    if fence then
      if mark and mark:sub(1, 1) == fence:sub(1, 1) and #mark >= #fence and line:match('^%s*[`~]+%s*$') then fence = nil end
    else
      if mark then fence = mark end
      -- Where Quarto reads a passage: a fenced block's opening line (`:::`), a code block's fence, a span's attributes
      -- (after `]`); not a heading's, which it does not hide. The line without its code spans, so a passage shown as
      -- code is none.
      local bare = line:gsub('(`+).-%1', '')
      local opens = mark or line:match('^%s*:::')
      for block in (opens and bare:gmatch('%b{}') or bare:gmatch('%](%b{})')) do
        local condition = condition_of(attributes_of(block:sub(2, -2)))
        if condition then
          found[condition] = found[condition] or {}
          table.insert(found[condition], origins[n] or { line = n })
        end
      end
    end
  end
end

-- Each passage of the tree, top down, kept or left out by Quarto's rule; each left out written as an entry,
-- `QuartoPassageLeftOut`, with its condition and where it stands, into the file ENSCRIBE_LEFT_OUT names (the call's
-- own; "What the Quarto reader leaves out"), or, with none named, said. `written`: the passages the text holds, by
-- condition (passages_written).
local function passages(doc, written)
  local held, placed, left = {}, {}, {}
  local function count(el) local c = condition_of(el.classes, el.attributes); if c then held[c] = (held[c] or 0) + 1 end end
  doc:walk { Div = count, Span = count, CodeBlock = count }
  -- Where the next passage of a condition stands, in the order of the document; nil where the text and the tree differ.
  local function where_of(condition)
    local k = (placed[condition] or 0) + 1
    placed[condition] = k
    local at = written[condition]
    return at and #at == held[condition] and at[k] or nil
  end
  -- The passages inside one left out take their places too, so that each after it keeps its own.
  local function pass(el) local c = condition_of(el.classes, el.attributes); if c then where_of(c) end end
  local inside = { traverse = 'topdown', Div = pass, Span = pass, CodeBlock = pass }
  -- The ids a passage left out holds, its own among them, so that a link or a reference to one is said to find no target.
  local function ids_in(el)
    local ids = {}
    local function add(x) if x.identifier and x.identifier ~= '' then ids[#ids + 1] = x.identifier end end
    add(el)
    if el.content then
      el.content:walk { Div = add, Span = add, Header = add, CodeBlock = add, Code = add, Figure = add, Table = add, Image = add, Link = add }
    end
    return ids
  end
  local function holds(key, value)
    if key:match('format$') then return WEB_PAGE[value] == true end
    if key:match('profile$') then return false end
    local o = doc.meta
    for part in value:gmatch('[^.]+') do
      if type(o) ~= 'table' then return false end
      o = o[part]
    end
    return o == true
  end
  local filter
  local function resolve(el)
    local condition = condition_of(el.classes, el.attributes)
    if not condition then return nil end
    local at = where_of(condition)
    local class
    for _, c in ipairs(el.classes) do if PASSAGE[c] then class = c; break end end
    -- Each condition given must hold; one given twice holds where either value does.
    local given, rest = {}, {}
    for _, kv in ipairs(el.attributes) do
      if CONDITIONS[kv[1]] then given[kv[1]] = given[kv[1]] or {}; table.insert(given[kv[1]], kv[2]) else rest[#rest + 1] = kv end
    end
    local match = true
    for key, values in pairs(given) do
      local any = false
      for _, v in ipairs(values) do any = any or holds(key, v) end
      match = match and (any ~= (key:sub(1, 7) == 'unless-'))
    end
    if (class == 'content-visible') ~= match then
      if el.content then el.content:walk(inside) end
      local ids = ids_in(el)
      left[#left + 1] = { type = 'QuartoPassageLeftOut', words = condition, line = at and at.line, source = at and at.file, ids = #ids > 0 and ids or nil }
      return {}
    end
    -- Shown: itself, without the class and the conditions; a block with nothing else of its own is its blocks.
    el.classes = el.classes:filter(function(c) return c ~= class end)
    el.attributes = rest
    if el.t == 'Div' and el.identifier == '' and #el.classes == 0 and #el.attributes == 0 then
      return el.content:walk(filter), false
    end
    if el.content then el.content = el.content:walk(filter) end
    return el, false
  end
  filter = { traverse = 'topdown', Div = resolve, Span = resolve, CodeBlock = resolve }
  doc = doc:walk(filter)
  if #left == 0 then return doc end
  local file = os.getenv('ENSCRIBE_LEFT_OUT')
  if file then
    local f = assert(io.open(file, 'w'))
    f:write(pandoc.json.encode(left))
    f:close()
  else
    for _, e in ipairs(left) do
      local where = e.line and (' (' .. (e.source and (e.source .. ', ') or '') .. 'line ' .. e.line .. ')') or ''
      io.stderr:write('[WARNING] A passage written for another output is left out: `' .. e.words .. '`' .. where .. '.\n')
    end
  end
  return doc
end

-- The reading of texts (`pasted`: each `{ name, text }`) as Pandoc's Markdown reader reads them after the pre-pass, each
-- placeholder put back: what Reader does for the document once the files it names are pasted in, and what ReadText does
-- for a text written in an attribute.
local function read_sources(pasted, opts)
  local texts = {}
  for i, source in ipairs(pasted) do texts[i] = source.text end
  local whole = table.concat(texts, '\n')
  local used = {}
  for _, cp in utf8.codes(whole, true) do
    if cp >= 0xF0000 then used[cp] = true end
  end
  local next_cp = 0xF0000
  local function take()
    while used[next_cp] or (next_cp > 0xFFFFD and next_cp < 0x100000) do next_cp = next_cp + 1 end
    if next_cp > 0x10FFFD then
      error('The Quarto reader ran out of placeholders: the document holds more cells and shortcodes than it can read in one file.', 0)
    end
    next_cp = next_cp + 1
    return next_cp - 1
  end
  local handed = {} -- code point → { ph = its placeholder, pos = its column, frag = the text it stands for }
  local by_key, cells = {}, {}
  local function placeholder(kind, written, text)
    local key = kind .. '\0' .. written
    if by_key[key] then return by_key[key].chars end
    local ph = { kind = kind, written = written, text = text, n = 0 }
    -- The written text's columns: each character as wide as Pandoc counts it; one of no width joins
    -- the character before it.
    local clusters = {}
    for _, cp in utf8.codes(written, true) do
      local c = utf8.char(cp)
      local w = pandoc.layout.real_length(c)
      if w == 0 and #clusters > 0 then
        clusters[#clusters].text = clusters[#clusters].text .. c
      else
        clusters[#clusters + 1] = { text = c, width = math.max(w, 1) }
      end
    end
    local chars = {}
    for _, cl in ipairs(clusters) do
      for k = 1, cl.width do
        local cp = take()
        handed[cp] = { ph = ph, pos = ph.n, frag = k == 1 and cl.text or '' }
        ph.n = ph.n + 1
        chars[#chars + 1] = utf8.char(cp)
      end
    end
    ph.chars = table.concat(chars)
    by_key[key] = ph
    return ph.chars
  end

  -- The pre-pass, over each source as Pandoc was given it.
  local function prepass(text)
    local lines = {}
    for line in (text .. '\n'):gmatch('(.-)\n') do
      local before, braces, after, lang, options = cell_opener(line)
      if before then
        local ph = placeholder('cell', braces, braces)
        cells[ph] = { lang = lang, options = options }
        line = before .. ph .. after
      end
      lines[#lines + 1] = line
    end
    text = table.concat(lines, '\n')
    for _, form in ipairs(ESCAPED) do
      text = text:gsub(form[1], function(inner)
        return placeholder('escaped', form[2] .. inner .. form[3], '{{<' .. inner .. '>}}')
      end)
    end
    return (text:gsub(SHORTCODE, function(sc) return placeholder('shortcode', sc, sc) end))
  end
  local sources = {}
  for i, source in ipairs(pasted) do sources[i] = { name = source.name, text = prepass(source.text) } end

  -- Every extension of Pandoc's Markdown, on or off as the reader was named: a list of only the
  -- enabled ones would leave Pandoc's defaults on (`-smart` would not reach the reader).
  local on, extensions = {}, {}
  for _, e in ipairs(opts.extensions) do on[e] = true end
  for name in pairs(Extensions) do extensions[name] = on[name] or false end
  local flavor = { format = 'markdown', extensions = extensions }

  -- The text under the input's name, so Pandoc's messages name the file and the line.
  local doc = pandoc.read(sources, flavor, opts)

  -- A string, each placeholder character put back as the text it stands for: a whole placeholder as
  -- the text as written, a piece as the part of it Pandoc alone reads there.
  local function restore(s)
    if not s:find(HANDED) then return s end
    local out = {}
    for _, cp in utf8.codes(s, true) do
      local h = handed[cp]
      out[#out + 1] = h and h.frag or utf8.char(cp)
    end
    return table.concat(out)
  end
  local function restore_attr(el)
    el.identifier = restore(el.identifier)
    el.classes = el.classes:map(restore)
    for k, v in pairs(el.attributes) do el.attributes[k] = restore(v) end
    return el
  end
  local function restore_text(el) el.text = restore(el.text); return el end
  -- A string of the metadata (a value Pandoc does not read as Markdown), in a map or a list at any depth.
  local function restore_meta(value)
    local kind = pandoc.utils.type(value)
    if kind == 'string' then return restore(value) end
    if kind == 'table' or kind == 'List' or kind == 'Meta' then
      for k, v in pairs(value) do value[k] = restore_meta(v) end
    end
    return value
  end

  -- A word of running text that holds placeholders: a whole shortcode's is its span, a whole escaped
  -- shortcode's its words, a whole cell's (a fence Pandoc did not open) its text, and a piece of one
  -- (cut at a table's column) the text it stands for, each between the words around it.
  local function str(el)
    if not el.text:find(HANDED) then return nil end
    local out, plain, run = pandoc.Inlines{}, {}, nil
    local function flush()
      if #plain > 0 then out:extend(pandoc.Inlines(table.concat(plain))); plain = {} end
    end
    local function close()
      if not run then return end
      local ph, whole_ph = run.ph, run.first == 0 and run.last == run.ph.n - 1
      if whole_ph and ph.kind == 'shortcode' then
        flush(); out:insert(pandoc.Span(pandoc.Inlines(ph.text), pandoc.Attr('', { 'shortcode' })))
      elseif whole_ph and ph.kind == 'escaped' then
        flush(); out:extend(pandoc.Inlines(ph.text))
      else
        -- A piece exists only where Pandoc cut the placeholder at a table's column: each of its ends is
        -- a cell's edge, which Pandoc trims, or the shortcode's own end, which is no space.
        local piece = table.concat(run.frags):gsub('^%s+', ''):gsub('%s+$', '')
        if piece ~= '' then plain[#plain + 1] = piece end
      end
      run = nil
    end
    for _, cp in utf8.codes(el.text, true) do
      local h = handed[cp]
      if h and run and run.ph == h.ph and h.pos == run.last + 1 then
        run.last = h.pos
        run.frags[#run.frags + 1] = h.frag
      elseif h then
        close()
        run = { ph = h.ph, first = h.pos, last = h.pos, frags = { h.frag } }
      else
        close()
        plain[#plain + 1] = utf8.char(cp)
      end
    end
    close()
    flush()
    return out
  end

  doc = doc:walk {
    Meta = restore_meta,
    Str = str,
    CodeBlock = function(el)
      local cell = cells[el.classes[1]]
      el.text = restore(el.text)
      restore_attr(el)
      if cell then
        el.classes = { cell.lang, 'cell' }
        if cell.options ~= '' then el.attributes.options = cell.options end
      end
      return el
    end,
    Code = function(el) return restore_attr(restore_text(el)) end,
    Math = restore_text, RawBlock = restore_text, RawInline = restore_text,
    Link = function(el) el.target = restore(el.target); el.title = restore(el.title); return restore_attr(el) end,
    Image = function(el) el.src = restore(el.src); el.title = restore(el.title); return restore_attr(el) end,
    Cite = function(el)
      for _, c in ipairs(el.citations) do c.id = restore(c.id) end
      return el
    end,
    Header = restore_attr, Div = restore_attr, Span = restore_attr, Table = restore_attr, Figure = restore_attr,
  }
  return doc
end

-- ─── What bookdown does before Pandoc (notes/specs/interchange.md, "The R Markdown table"; #700) ──────────────────────
-- bookdown's theorem kinds, each with the prefix of the label a reference names it by; proof, remark and solution have
-- none, since bookdown numbers none of them and "you cannot reference them" ("Markdown extensions by bookdown").
local BOOKDOWN_KINDS = { theorem = 'thm', lemma = 'lem', corollary = 'cor', proposition = 'prp', conjecture = 'cnj',
  definition = 'def', example = 'exm', exercise = 'exr', hypothesis = 'hyp', proof = false, remark = false, solution = false }
-- A text reference, as bookdown reads its label.
local TEXT_REF = '%(ref:([%w%-/]+)%)'

-- Which lines of a text stand inside a fenced block, its fences excluded.
local function inside_fences(lines)
  local inside, fence = {}, nil
  for n, line in ipairs(lines) do
    local mark = line:match('^%s*(```+)') or line:match('^%s*(~~~+)')
    if fence then
      if mark and mark:sub(1, 1) == fence:sub(1, 1) and #mark >= #fence and line:match('^%s*[`~]+%s*$') then fence = nil else inside[n] = true end
    elseif mark then fence = mark end
  end
  return inside
end

-- An .Rmd's text as knitr hands it to Pandoc, each line in its place: a theorem written as a chunk is written as its block,
-- at the chunk's own indentation, as bookdown's `fence_theorems()` writes it, so that its lines are read as Markdown.
local function bookdown_text(text)
  if not text:find('```', 1, true) then return text end
  local ends = text:sub(-1) == '\n'
  local lines = {}
  for line in (ends and text or text .. '\n'):gmatch('(.-)\n') do lines[#lines + 1] = line end
  local inside = inside_fences(lines)
  local n = 0
  while n < #lines do
    n = n + 1
    local before, _, _, lang, rest = cell_opener(lines[n])
    if before and not inside[n] and BOOKDOWN_KINDS[lang] ~= nil then
      local indent, ticks = before:match('^[ \t]*'), #before:match('`+')
      local close
      for j = n + 1, #lines do
        local mark = lines[j]:match('^%s*(```+)%s*$')
        if mark and #mark >= ticks then close = j; break end
      end
      if close then
        local options = header_options(rest)
        local label = rest:match('^%s*([^,=%s]+)%s*,') or rest:match('^%s*([^,=%s]+)%s*$')
        if options.label then label = r_string(options.label) or label end
        -- A name on one line, so that the block's line is one line too.
        local name = options.name and r_string(options.name)
        local attrs = '.' .. lang .. (label and (' #' .. label) or '')
        if name then attrs = attrs .. ' name="' .. (name:gsub('%s+', ' '):gsub('\\', '\\\\'):gsub('"', '\\"')) .. '"' end
        lines[n] = indent .. '::: {' .. attrs .. '}'
        lines[close] = indent .. ':::'
        n = close
      end
    end
  end
  local joined = table.concat(lines, '\n')
  return ends and joined .. '\n' or joined
end

-- The text references of a tree, as bookdown reads them on what Pandoc made: each defined by a paragraph of one line,
-- `(ref:label) text`, which is not kept; each used anywhere else in the words, the metadata and a table's cells
-- included, as that text, its markup kept; in a chunk's caption (its header's options, its `#|` lines) as that text in
-- Markdown, which the caption is read as. A code span's and a code block's text stay as they are.
local function text_references(doc)
  local defined = {}
  local function definition(para)
    local first = para.content[1]
    local label = first and first.t == 'Str' and first.text:match('^' .. TEXT_REF .. '$')
    if not label or not para.content[2] or para.content[2].t ~= 'Space' then return nil end
    for _, x in ipairs(para.content) do if x.t == 'SoftBreak' or x.t == 'LineBreak' then return nil end end
    return label, pandoc.Inlines({ table.unpack(para.content, 3) })
  end
  doc = doc:walk({ Para = function(para)
    local label, inlines = definition(para)
    if not label then return nil end
    defined[label] = inlines
    return {}
  end })
  if not next(defined) then return doc end
  local markdown = {}
  for label, inlines in pairs(defined) do
    markdown[label] = (pandoc.write(pandoc.Pandoc({ pandoc.Plain(inlines) }), 'markdown-smart'):gsub('%s+$', ''))
  end
  local function in_string(text)
    return (text:gsub(TEXT_REF, function(label)
      local words = markdown[label]
      return words and (words:gsub('\\', '\\\\'):gsub('"', '\\"')) or nil
    end))
  end
  return doc:walk({
    Str = function(str)
      if not str.text:find('(ref:', 1, true) then return nil end
      local out, at = pandoc.Inlines({}), 1
      for s, label, e in str.text:gmatch('()' .. TEXT_REF .. '()') do
        if defined[label] then
          if s > at then out:insert(pandoc.Str(str.text:sub(at, s - 1))) end
          out:extend(defined[label]:clone())
          at = e
        end
      end
      if at == 1 then return nil end
      if at <= #str.text then out:insert(pandoc.Str(str.text:sub(at))) end
      return out
    end,
    CodeBlock = function(block)
      local options = block.attributes.options
      local changed = false
      if options and options:find('(ref:', 1, true) then block.attributes.options = in_string(options); changed = true end
      if block.classes:includes('cell') and block.text:find('(ref:', 1, true) then
        local lines = {}
        for line in (block.text .. '\n'):gmatch('(.-)\n') do
          lines[#lines + 1] = line:match('^#%s*|') and in_string(line) or line
        end
        block.text = table.concat(lines, '\n')
        changed = true
      end
      return changed and block or nil
    end,
  })
end

-- An .Rmd's tree as bookdown reads it, on what Pandoc made: a block of a theorem kind takes the label a reference names it
-- by, its kind's prefix and its own (`thm:pyth`), but one in Quarto's form (`#thm-pyth`) keeps its id; a table with no id
-- takes the label at the start of its caption, `(\#tab:x)`, which leaves the caption; text references are written where
-- they are used (text_references); a first-level heading whose title starts `(APPENDIX)` is read as LaTeX's `\appendix`,
-- which the LaTeX table reads ("LaTeX written in Markdown").
local function bookdown_tree(doc)
  doc = doc:walk({
    Div = function(div)
      local prefix = div.classes[1] and BOOKDOWN_KINDS[div.classes[1]]
      local id = div.identifier
      if prefix and id ~= '' and id:sub(1, #prefix + 1) ~= prefix .. ':' and id:sub(1, #prefix + 1) ~= prefix .. '-' then
        div.identifier = prefix .. ':' .. id
        return div
      end
    end,
    Table = function(tbl)
      local first = tbl.caption.long[1]
      local head = first and (first.t == 'Plain' or first.t == 'Para') and first.content[1]
      local label = tbl.identifier == '' and head and head.t == 'Str' and head.text:match('^%(#([^%)]+)%)$')
      if not label then return nil end
      first.content:remove(1)
      if first.content[1] and first.content[1].t == 'Space' then first.content:remove(1) end
      if #first.content == 0 then tbl.caption.long:remove(1) end
      tbl.identifier = label
      return tbl
    end,
  })
  doc = text_references(doc)
  local done = false
  doc.blocks = doc.blocks:map(function(block)
    if not done and block.t == 'Header' and block.level == 1 and pandoc.utils.stringify(block.content):match('^%(APPENDIX%)') then
      done = true
      return pandoc.RawBlock('latex', '\\appendix')
    end
    return block
  end)
  return doc
end

-- A Quarto project's metadata (interchange.md, "A project's metadata"; #906). The call names a file
-- (`ENSCRIBE_QUARTO_PROJECT`; empty for a document of no project), which the importer wrote: a JSON list of what each of
-- the project's files gives the document, in Quarto's order, each its file and its metadata as front matter alone. Each
-- is read as the document's own front matter is, and they are merged, then the document's own metadata into them, as
-- Quarto merges them (`mergeConfigs`, `mergeArrayCustomizer`, Quarto 1.11.9): a map key by key; a list with none beside
-- it (false, or an empty text: YAML's null is the text "") stays the list; a list with any other value is the two joined,
-- a single value as a list of one, without repeats, the first of two equal items kept; any other value the later one.
-- This is the one place of that rule. Two items are equal where Pandoc writes them the same (`pandoc.json.encode`, which
-- writes a map's keys in order): so, unlike Quarto, which compares the YAML, two maps whose keys differ only in order
-- are one item, as are `*a*` and `_a_`, and a 0 is a text, not none. Pandoc gives a list as a `List` and a map as a
-- table (measured, Pandoc 3.10).
local function same(a, b) return pandoc.json.encode(a) == pandoc.json.encode(b) end
local function is_none(v) return v == false or v == '' or (pandoc.utils.type(v) == 'Inlines' and #v == 0) end
local merged
local function merged_map(a, b)
  local out = {}
  for k, v in pairs(a) do out[k] = v end
  for k, v in pairs(b) do
    if a[k] ~= nil then out[k] = merged(a[k], v) else out[k] = v end
  end
  return out
end
merged = function(a, b)
  if pandoc.utils.type(a) == 'table' and pandoc.utils.type(b) == 'table' then return merged_map(a, b) end
  local la, lb = pandoc.utils.type(a) == 'List', pandoc.utils.type(b) == 'List'
  if not (la or lb) then return b end
  if is_none(a) then return b end
  if is_none(b) then return a end
  local out = pandoc.List{}
  for _, x in ipairs(pandoc.List{}:extend(la and a or { a }):extend(lb and b or { b })) do
    if not out:find_if(function(y) return same(x, y) end) then out:insert(x) end
  end
  return out
end

local function with_project(doc, opts)
  local file = os.getenv('ENSCRIBE_QUARTO_PROJECT') or ''
  if file == '' then return doc end
  local f = assert(io.open(file, 'r'))
  local layers = pandoc.json.decode(f:read('a'), false)
  f:close()
  local meta = {}
  for _, layer in ipairs(layers) do
    meta = merged_map(meta, read_sources({ { name = layer.file, text = layer.text } }, opts).meta)
  end
  doc.meta = merged_map(meta, doc.meta)
  return doc
end

function Reader(inputs, opts)
  local pasted = paste_includes(inputs)
  -- What bookdown does before Pandoc, in an .Rmd ("The R Markdown table"; #700); a .qmd keeps its forms as typed.
  local knitr = (inputs[1] and inputs[1].name or ''):lower():match('%.rmd$') ~= nil
  if knitr then for _, source in ipairs(pasted) do source.text = bookdown_text(source.text) end end
  local written = {} -- the passages written in the text, by their condition: where each stands, in order
  for _, source in ipairs(pasted) do passages_written(source.text, source.origins, written) end
  local doc = with_project(read_sources(pasted, opts), opts)
  if knitr then doc = bookdown_tree(doc) end
  -- The options Pandoc gave this reader for the file, handed on in the tree's metadata: the import takes them out at
  -- once, and its second call reads the Markdown written in an attribute with them, so a caption is read as the body was
  -- ("Markdown written in an attribute"). Every option Pandoc's reader options hold, as Pandoc names them, so none is
  -- named here; each as plain data: a list for a set.
  local options = {}
  for key, value in pairs(opts) do
    if type(value) == 'userdata' or type(value) == 'table' then
      local list = {}
      for _, x in ipairs(value) do list[#list + 1] = x end
      for x in pairs(value) do if type(x) == 'string' then list[#list + 1] = x end end
      value = list
    end
    options[key] = value
  end
  doc.meta['enscribe-reader-options'] = pandoc.json.encode(options)
  return passages(doc, written)
end

-- A text written in an attribute, read as Quarto reads one with its own reader (`string_to_quarto_ast_inlines`, Quarto
-- 1.11.9), by the import's second call ("Markdown written in an attribute"): read as the body is, with no file pasted in
-- (Quarto pastes a file only where a line of the document names it), and its passages kept or left out by the
-- document's metadata (`meta`), each one left out written with no line, since the text stands in no line of its own.
function ReadText(text, opts, meta)
  local doc = read_sources({ { name = 'attribute', text = text } }, opts)
  doc.meta = meta
  return passages(doc, {})
end
