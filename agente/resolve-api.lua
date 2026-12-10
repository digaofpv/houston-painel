-- resolve-api.lua: o que o agente pede ao DaVinci Resolve pela API de scripts dele (páginas, salvar, cópia da timeline, quadro,
-- render e layouts).
-- Quem roda é o fuscript.exe que vem com o Resolve, com o Lua embutido:
--   fuscript.exe -l lua resolve-api.lua estado                              só lê: projeto, timeline, página atual, se está renderizando e as escolhas de proxy, cache e resolução de reprodução
--   fuscript.exe -l lua resolve-api.lua estado fila                         o mesmo, mais a fila de render (item a item)
--   fuscript.exe -l lua resolve-api.lua pagina <nome>                       vai para a página (lista fechada abaixo)
--   fuscript.exe -l lua resolve-api.lua salvar                              salva o projeto aberto
--   fuscript.exe -l lua resolve-api.lua copia <seguranca|versao>            duplica a timeline atual (e volta para a original, ou fica na cópia)
--   fuscript.exe -l lua resolve-api.lua quadro <png|jpg> <pasta> <carimbo>  grava o quadro do visor; a pasta vem em hexadecimal (UTF-8)
--   fuscript.exe -l lua resolve-api.lua render                              renderiza o que está pronto ou parado na fila (nunca a fila inteira)
--   fuscript.exe -l lua resolve-api.lua render-parar                        para o render em andamento
--   fuscript.exe -l lua resolve-api.lua layouts                             só lê: os nomes dos layouts salvos
--   fuscript.exe -l lua resolve-api.lua layout <nome>                       carrega um layout salvo; o nome vem em hexadecimal (UTF-8)
-- A lista de comandos é fechada aqui e de novo em resolve.js. Saída: linhas de JSON; a ÚLTIMA é a resposta
-- (o fuscript escreve um cabeçalho antes delas).
--
-- Prova de vida: assim que a primeira leitura volta, sai a linha {"vivo":true}. Medido no Resolve 21.1.1: com a timeline
-- tocando (e em alguns estados do visor de origem) toda chamada da API fica esperando; quem chama desiste se essa linha
-- não chegar logo. Como nada é mandado antes dela, desistir nesse ponto não deixa pedido pendurado.
--
-- Sempre lê antes de agir, por dois motivos medidos no Resolve 21.1.1:
--   no gerenciador de projetos (GetCurrentPage devolve nil), SaveProject abre a janela "Create New Project" e trava
--   a chamada, e OpenPage abre um projeto vazio. Sem página atual, este script não manda nada.
--   projeto novo ainda sem nome ("Untitled Project"): salvar abriria a mesma janela. Também é recusado.
-- Com o Resolve fechado o fuscript leva uns 8 s para desistir: quem chama confere antes se ele está aberto.
--
-- Render (medido no 21.1.1, em 09/12/2026):
--   durante um render a API responde, mas GetCurrentPage devolve nil, como no gerenciador de projetos. O que separa os dois é
--   IsRenderingInProgress: toda resposta traz "rend", e os comandos que não cabem durante o render dizem que ele está renderizando.
--   StartRendering() sem lista, ou com a lista VAZIA, refaz a fila inteira, inclusive o que já estava concluído, e grava por cima
--   sem perguntar. Aqui ele só é chamado com a lista exata do que está pronto ou parado, e nunca com ela vazia.
--   RenderWithQuickExport chamado na página Deliver derrubou o Resolve (2 de 2): não é usado.

local PAGINAS = { media = true, photo = true, cut = true, edit = true, fusion = true, color = true, fairlight = true, deliver = true }
local COPIAS = { seguranca = true, versao = true }
local FORMATOS = { png = true, jpg = true }
local SEM_ALVO = { salvar = true, render = true, ['render-parar'] = true, layouts = true }
local A_RENDERIZAR = { Ready = true, Cancelled = true }       -- estados da fila que a tecla Render manda: pronto e parado. Concluído e com falha ficam de fora
local MAX_FILA = 40                          -- itens da fila que saem na resposta
local MAX_LAYOUTS = 40                       -- nomes de layout que saem na resposta
local MAX_LAYOUT = 60                        -- tamanho do nome de um layout, em bytes
local COM_QUADRO = { edit = true, cut = true, color = true }   -- medido: Fusion, Fairlight e Deliver recusam; na Media sairia o clipe do visor, não a timeline
local SEM_NOME = 'Untitled Project'
-- Escolhas do menu Playback, como os ajustes do projeto as guardam (medido no 21.1.1, em 10/12/2026) → como o agente as chama.
-- Aqui só são lidas: quem troca é o menu (resolve-menu.exe), que funciona com a timeline tocando.
local PROXY = { ['0'] = 'off', ['1'] = 'proxies', ['2'] = 'originais' }       -- perfProxyMediaMode
local CACHE = { none = 'none', smart = 'smart', user = 'user' }               -- perfRenderCacheMode
local RES = { original = 'full', half = 'half', quarter = 'quarter' }         -- perfProxyResolutionRatio
local BARRA = string.char(92)
local NULO = {}                              -- marca um campo que sai como null

-- Texto para JSON só com ASCII: aspas e barra escapadas, controle vira espaço, o resto (acentos do nome do projeto)
-- sai como \uXXXX, para não depender da página de código do console.
local function js(s)
  s = tostring(s)
  local out, i, n = {}, 1, #s
  while i <= n do
    local b = s:byte(i)
    if b < 0x80 then
      local c = s:sub(i, i)
      if c == '"' or c == BARRA then out[#out + 1] = BARRA .. c
      elseif b < 0x20 or b == 0x7f then out[#out + 1] = ' '
      else out[#out + 1] = c end
      i = i + 1
    else
      local extra, cp = 0, 0xFFFD
      if b >= 0xF8 then extra = 0
      elseif b >= 0xF0 then extra, cp = 3, b - 0xF0
      elseif b >= 0xE0 then extra, cp = 2, b - 0xE0
      elseif b >= 0xC0 then extra, cp = 1, b - 0xC0 end
      for k = 1, extra do
        local c = s:byte(i + k)
        if not c or c < 0x80 or c > 0xBF then cp = 0xFFFD; extra = k - 1; break end
        cp = cp * 64 + (c - 0x80)
      end
      if cp >= 0x10000 then
        cp = cp - 0x10000
        out[#out + 1] = string.format(BARRA .. 'u%04x' .. BARRA .. 'u%04x', 0xD800 + math.floor(cp / 0x400), 0xDC00 + cp % 0x400)
      else
        out[#out + 1] = string.format(BARRA .. 'u%04x', cp)
      end
      i = i + 1 + extra
    end
  end
  return '"' .. table.concat(out) .. '"'
end

local r, ordem = {}, {}
local function por(k, v) if r[k] == nil then ordem[#ordem + 1] = k end r[k] = v end
-- número inteiro para o JSON; o que não for número (ou não couber) sai como null
local function num(v)
  if type(v) ~= 'number' or v ~= v or v > 9007199254740000 or v < -9007199254740000 then return 'null' end
  return string.format('%d', math.floor(v + 0.5))
end
local function cru(t) return { cru = t } end      -- um pedaço de JSON já pronto (lista de itens)
local function valor(v)
  if v == NULO then return 'null' end
  if type(v) == 'boolean' then return v and 'true' or 'false' end
  if type(v) == 'number' then return num(v) end
  if type(v) == 'table' and type(v.cru) == 'string' then return v.cru end
  return js(v)
end
-- os valores de uma lista que veio da API, na ordem (as chaves são 1, 2, 3…)
local function emOrdem(t)
  local ks, out = {}, {}
  if type(t) ~= 'table' then return out end
  for k in pairs(t) do if type(k) == 'number' then ks[#ks + 1] = k end end
  table.sort(ks)
  for _, k in ipairs(ks) do out[#out + 1] = t[k] end
  return out
end
local function linha(t) print(t) if io and io.stdout then io.stdout:flush() end end
local function sair()
  local p = {}
  for _, k in ipairs(ordem) do p[#p + 1] = '"' .. k .. '":' .. valor(r[k]) end
  linha('{' .. table.concat(p, ',') .. '}')
end

local cmd = arg and arg[1] or ''
local alvo = arg and arg[2] or ''

-- O que vem a mais em cada comando. Devolve false se o pedido não é exatamente um dos da lista.
local function pedidoCerto()
  local extra = arg and arg[3]
  local quarto = arg and arg[4]
  if arg and arg[5] ~= nil then return false end
  if cmd == 'quadro' then
    if not FORMATOS[alvo] then return false end
    if type(extra) ~= 'string' or #extra < 2 or #extra % 2 ~= 0 or extra:find('[^0-9a-fA-F]') then return false end
    return type(quarto) == 'string' and (quarto:match('^%d%d%d%d%d%d%d%d%-%d%d%d%d%d%d$') ~= nil or quarto:match('^%d%d%d%d%d%d%d%d%-%d%d%d%d%d%d%-%d%d?$') ~= nil)
  end
  if extra ~= nil then return false end
  if cmd == 'pagina' then return PAGINAS[alvo] == true end
  if cmd == 'copia' then return COPIAS[alvo] == true end
  if cmd == 'estado' then return alvo == '' or alvo == 'fila' end
  if cmd == 'layout' then return #alvo >= 2 and #alvo <= MAX_LAYOUT * 2 and #alvo % 2 == 0 and not alvo:find('[^0-9a-fA-F]') end
  if SEM_ALVO[cmd] then return alvo == '' end
  return false
end

-- Nome de arquivo do Windows: tira o que não pode (barras, dois-pontos, aspas, sinais e caracteres de controle) e corta em
-- MAX_NOME bytes sem partir uma letra acentuada ao meio, para o caminho inteiro caber (a pasta tem limite em config.js).
local MAX_NOME = 40
local function nomeLimpo(s)
  s = tostring(s):gsub('[' .. BARRA .. '/:%*%?"<>|%c]', '_')
  s = s:gsub('^%s+', '')
  if #s > MAX_NOME then
    local f = MAX_NOME
    while f > 0 and s:byte(f + 1) >= 0x80 and s:byte(f + 1) < 0xC0 do f = f - 1 end
    s = s:sub(1, f)
  end
  s = s:gsub('[%s%.]+$', '')
  if s == '' then s = '_' end
  return s
end

-- Nome da nova versão: sobe o número de um "vN" no fim (mantendo os zeros à esquerda); sem isso, acrescenta " v2".
-- O "v" só conta como versão se não estiver colado numa letra ("Filme v11" e "Filme_v11" sim; "nov2026" não).
local function nomeVersao(base, existe)
  local raiz, v, num = base:match('^(.-)([vV])(%d+)$')
  if raiz then
    local ultimo = raiz:byte(#raiz)
    if ultimo and (ultimo >= 128 or string.char(ultimo):match('%a')) then raiz = nil end
  end
  local k = raiz and (tonumber(num) + 1) or 2
  local nome
  repeat
    if raiz then nome = raiz .. v .. string.format('%0' .. #num .. 'd', k) else nome = base .. ' v' .. k end
    k = k + 1
  until not existe[nome]
  return nome
end

-- A fila de render do projeto, item a item: id, nome, timeline, estado (Ready, Rendering, Complete, Cancelled ou Failed, em inglês),
-- porcentagem, tempo que falta e tempo já gasto (ms). Medido: cada leitura de estado leva de 2 a 10 ms.
local function lerFila(proj)
  local itens = {}
  for _, j in ipairs(emOrdem(proj:GetRenderJobList())) do
    local id = type(j) == 'table' and j.JobId or nil
    if type(id) == 'string' and id ~= '' then
      local e = proj:GetRenderJobStatus(id)
      if type(e) ~= 'table' then e = {} end
      itens[#itens + 1] = { id = id, nome = j.RenderJobName, tl = j.TimelineName, st = e.JobStatus, pct = e.CompletionPercentage, falta = e.EstimatedTimeRemainingInMs, ms = e.TimeTakenToRenderInMs }
    end
  end
  return itens
end
local function filaJson(itens)
  local p = {}
  for i, it in ipairs(itens) do
    if i > MAX_FILA then break end
    p[#p + 1] = '{"id":' .. js(it.id) .. ',"nome":' .. js(it.nome or '') .. ',"tl":' .. js(it.tl or '') .. ',"st":' .. js(it.st or '') ..
      ',"pct":' .. num(it.pct) .. ',"falta":' .. num(it.falta) .. ',"ms":' .. num(it.ms) .. '}'
  end
  return cru('[' .. table.concat(p, ',') .. ']')
end

local function principal()
  por('ok', false)
  if not pedidoCerto() then por('erro', 'Comando fora da lista.') return end

  local resolve = nil
  if bmd and bmd.scriptapp then resolve = bmd.scriptapp('Resolve') end
  if not resolve and Resolve then resolve = Resolve() end
  if not resolve then por('aberto', false); por('erro', 'O Resolve está fechado.') return end
  por('aberto', true)

  local pm = resolve:GetProjectManager()
  local proj = pm and pm:GetCurrentProject() or nil
  local nome = proj and proj:GetName() or nil
  local pagina = resolve:GetCurrentPage()
  linha('{"vivo":true}')
  if type(pagina) ~= 'string' or pagina == '' then pagina = nil end
  -- durante um render não há página atual (medido): é esta pergunta que diz que não é o gerenciador de projetos
  local rend = proj ~= nil and proj:IsRenderingInProgress() == true
  por('projeto', nome or NULO)
  por('pagina', pagina or NULO)
  por('semNome', nome == SEM_NOME)
  por('rend', rend)
  if cmd == 'estado' then
    if proj and pagina then
      local tl = proj:GetCurrentTimeline()
      local tn = tl and tl:GetName() or nil
      por('timeline', type(tn) == 'string' and tn ~= '' and tn or NULO)
      por('proxy', PROXY[tostring(proj:GetSetting('perfProxyMediaMode'))] or NULO)
      por('cache', CACHE[tostring(proj:GetSetting('perfRenderCacheMode'))] or NULO)
      por('res', RES[tostring(proj:GetSetting('perfProxyResolutionRatio'))] or NULO)
    end
    if alvo == 'fila' and proj and (pagina or rend) then por('fila', filaJson(lerFila(proj))) end
    por('ok', true)
    return
  end

  if cmd == 'layouts' then
    if not proj or not (pagina or rend) then por('motivo', 'sem-projeto'); por('erro', 'Abra um projeto no Resolve primeiro.') return end
    local p = {}
    for _, n in ipairs(emOrdem(resolve:GetLayoutPresetList())) do
      if type(n) == 'string' and n ~= '' and #p < MAX_LAYOUTS then p[#p + 1] = js(n) end
    end
    por('layouts', cru('[' .. table.concat(p, ',') .. ']'))
    por('ok', true)
    return
  end

  if cmd == 'render-parar' then
    if not proj or not rend then por('motivo', 'sem-render'); por('erro', 'Não há render em andamento.') return end
    proj:StopRendering()                               -- medido: para em 0,1 a 0,3 s; o item fica "Cancelled" e o arquivo incompleto fica na pasta
    local agora = resolve:GetCurrentPage()
    por('pagina', type(agora) == 'string' and agora ~= '' and agora or NULO)
    por('rend', proj:IsRenderingInProgress() == true)
    por('fila', filaJson(lerFila(proj)))
    por('ok', true)
    return
  end

  -- renderizando: página, salvar, cópia, quadro, layout e um novo render ficam para depois (não medidos durante o render)
  if rend then por('motivo', 'rendendo'); por('erro', 'O Resolve está renderizando.') return end

  -- sem página atual: gerenciador de projetos, ou uma janela aberta por cima do Resolve. Nada é mandado.
  if not pagina or not proj then por('motivo', 'sem-projeto'); por('erro', 'Abra um projeto no Resolve primeiro.') return end

  if cmd == 'render' then
    local itens = lerFila(proj)
    local ids, meus = {}, {}
    for _, it in ipairs(itens) do
      if A_RENDERIZAR[it.st] and #ids < MAX_FILA then ids[#ids + 1] = it.id; meus[it.id] = true end
    end
    por('total', #itens)
    if #ids == 0 then
      por('motivo', 'fila-vazia')
      por('erro', #itens == 0 and 'Não há nada na fila de render do Resolve.' or 'Nada a renderizar: o que está na fila já foi concluído ou falhou.')
      return
    end
    -- a lista exata, nunca vazia (ver o cabeçalho). O Resolve vai sozinho para a página Deliver e fica nela.
    if not proj:StartRendering(ids) then por('erro', 'O Resolve não começou o render.') return end
    -- conferência: nada fora da lista pode estar renderizando. Se estiver, para na hora.
    local depois = lerFila(proj)
    for _, it in ipairs(depois) do
      if it.st == 'Rendering' and not meus[it.id] then
        proj:StopRendering()
        por('motivo', 'fora-da-lista'); por('erro', 'O Resolve começou um item que não foi pedido: o render foi parado.')
        return
      end
    end
    local p = {}
    for _, id in ipairs(ids) do p[#p + 1] = js(id) end
    local agora = resolve:GetCurrentPage()             -- a página lida antes de começar já não vale
    por('pagina', type(agora) == 'string' and agora ~= '' and agora or NULO)
    por('iniciados', cru('[' .. table.concat(p, ',') .. ']'))
    por('fila', filaJson(depois))
    por('rend', true)
    por('ok', true)
    return
  end

  if cmd == 'layout' then
    -- só carrega um layout que existe na lista do Resolve, com o nome igual. Medido: nome desconhecido devolve false na hora;
    -- carregar leva de 0,1 a 0,5 s, não troca de página e devolve junto Dual Screen, Timeline cheia e Clean Feed.
    local pedido = alvo:gsub('%x%x', function(h) return string.char(tonumber(h, 16)) end)
    local tem = false
    for _, n in ipairs(emOrdem(resolve:GetLayoutPresetList())) do if n == pedido then tem = true end end
    if not tem then por('motivo', 'sem-layout'); por('erro', 'O Resolve não tem um layout salvo com este nome.') return end
    if resolve:LoadLayoutPreset(pedido) then por('ok', true) else por('erro', 'O Resolve não carregou o layout.') end
    return
  end

  if cmd == 'pagina' then
    local foi = resolve:OpenPage(alvo)
    local agora = resolve:GetCurrentPage()
    por('pagina', type(agora) == 'string' and agora or NULO)
    if foi and agora == alvo then por('ok', true) else por('erro', 'O Resolve não trocou de página.') end
    return
  end

  if cmd == 'salvar' then
    if nome == SEM_NOME then por('motivo', 'sem-nome'); por('erro', 'Projeto ainda sem nome: salve a primeira vez pelo Resolve.') return end
    if pm:SaveProject() then por('ok', true) else por('erro', 'O Resolve não salvou o projeto.') end
    return
  end

  -- cópia e quadro precisam de uma timeline aberta
  local tl = proj:GetCurrentTimeline()
  local base = tl and tl:GetName() or nil
  if not tl or type(base) ~= 'string' or base == '' then por('motivo', 'sem-timeline'); por('erro', 'Abra uma timeline no Resolve primeiro.') return end
  por('timeline', base)

  if cmd == 'copia' then
    -- Medido: nome repetido o Resolve recusa (devolve nil), por isso o nome livre é escolhido aqui; a cópia vira a timeline
    -- atual e vai para o bin da original; SetCurrentTimeline(original) volta com o cursor no mesmo ponto.
    local existe = {}
    for i = 1, (proj:GetTimelineCount() or 0) do
      local t = proj:GetTimelineByIndex(i)
      local n = t and t:GetName()
      if n then existe[n] = true end
    end
    local novo
    if alvo == 'seguranca' then
      local carimbo = os.date('%d-%m %Hh%M')
      novo = base .. ' (cópia ' .. carimbo .. ')'
      local k = 2
      while existe[novo] do novo = base .. ' (cópia ' .. carimbo .. ' ' .. k .. ')'; k = k + 1 end
    else
      novo = nomeVersao(base, existe)
    end
    por('copia', novo)
    if not tl:DuplicateTimeline(novo) then por('erro', 'O Resolve não duplicou a timeline.') return end
    if alvo == 'seguranca' then
      proj:SetCurrentTimeline(tl)
      local atual = proj:GetCurrentTimeline()
      por('voltou', atual ~= nil and atual:GetName() == base)
    end
    por('ok', true)
    return
  end

  -- quadro
  if not COM_QUADRO[pagina] then por('motivo', 'pagina'); por('erro', 'Nesta página o Resolve não exporta o quadro: use Edit, Cut ou Color.') return end
  local pasta = arg[3]:gsub('%x%x', function(h) return string.char(tonumber(h, 16)) end)
  local tc = tl:GetCurrentTimecode()
  if type(tc) ~= 'string' or tc == '' then por('erro', 'O Resolve não disse onde o cursor está.') return end
  local arquivo = nomeLimpo(nome) .. ' - ' .. nomeLimpo(base) .. ' - ' .. tc:gsub('[:;]', '') .. ' - ' .. arg[4] .. '.' .. alvo
  por('timecode', tc)
  por('arquivo', arquivo)
  -- Medido: o Resolve grava por cima sem perguntar. O carimbo (data, hora e, no mesmo segundo, um número) vem de quem chama e já
  -- não se repete; esta conferência é só mais uma trava (em pasta com acento o io.open pode não enxergar o arquivo).
  local ja = io.open(pasta .. BARRA .. arquivo, 'rb')
  if ja then ja:close(); por('erro', 'Já existe um arquivo com este nome na pasta dos quadros.') return end
  if proj:ExportCurrentFrameAsStill(pasta .. BARRA .. arquivo) then por('ok', true) else por('erro', 'O Resolve não exportou o quadro.') end
end

local certo, falha = pcall(principal)
if not certo then por('ok', false); por('erro', 'O script do Resolve falhou.'); por('detalhe', tostring(falha):sub(1, 160)) end
sair()
