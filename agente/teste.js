'use strict';
// Teste automático do agente: sobe tudo numa porta de teste, com dados numa pasta temporária,
// manda eventos de hook simulados e confere estados, falas, progresso, pareamento e WebSocket.
// Rodar: npm run teste
const os = require('os');
const fs = require('fs');
const path = require('path');
const tmp = fs.mkdtempSync(path.join(process.env.PAINEL_S10_TMP || os.tmpdir(), 'painel-s10-teste-'));
process.env.PAINEL_S10_DADOS = tmp;

const { EventEmitter } = require('events');
const WebSocket = require('ws');
const { carregar, TEMAS, temTema, ABAS, temAbas, PASTAS, temPastas, pastaValida, pastaQuadros, QUADROS_PADRAO, PADRAO, PAINEL } = require('./config');
const { Maquina } = require('./estado');
const { Mascote } = require('./mascote');
const { Servidor } = require('./servidor');
const { Resolve, PAGINAS, CORES, COPIAS, FORMATOS, OCUPADO } = require('./resolve');
const zlib = require('zlib');
const crypto = require('crypto');
const { Apps, BLOQUEADAS, destinoValido } = require('./apps');
const { Pc } = require('./pc');
const { Clima, cidadeValida, interpretar: interpretarClima } = require('./clima');
const { Agora, nomeApp, interpretar: interpretarAgora } = require('./agora');
const { Ocioso } = require('./ocioso');
const fontesMod = require('./fontes');
const { Atalho, MODS: AT_MODS, NOMEADAS: AT_NOMEADAS, SINAIS: AT_SINAIS, JANELAS: AT_JANELAS, atalhoValido, atalhoBonito } = require('./atalho');
const { Midia } = require('./midia');
const { Deck, ACOES, ICONES, PADRAO: DECK_PADRAO, LIMITE: DECK_LIMITE, normalizar, todasAs } = require('./deck');
const { UsoLocal, resumo, estatisticas, rotuloModelo } = require('./uso-local');
// a versão pública vem sem o login da conta (uso-conta.js): os testes dele são pulados
let interpretar = null;
try { ({ interpretar } = require('./uso-conta')); } catch (e) { interpretar = null; }
const falas = require('./falas');

const PORTA = 4899;
const base = 'http://127.0.0.1:' + PORTA;
let falhas = 0, feitos = 0;
function conferir(nome, cond, extra) { feitos++; if (!cond) { falhas++; console.log('  FALHOU  ' + nome + (extra ? '  -> ' + extra : '')); } else console.log('  ok      ' + nome); }
const dorme = ms => new Promise(r => setTimeout(r, ms));
const hook = (ev, extra) => fetch(base + '/hook/painel-s10', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ hook_event_name: ev, session_id: 's1', cwd: 'F:\\x' }, extra || {})) });
const admin = (acao, corpo) => fetch(base + '/api/admin/' + acao, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-painel': '1' }, body: JSON.stringify(corpo || {}) }).then(r => r.json());

(async () => {
  const cfg = carregar(); cfg.porta = PORTA; cfg.intensoFerramentas = 5;
  const maquina = new Maquina(cfg);
  const uso = new EventEmitter();
  uso.atual = { fonte: 'nenhuma', conta: { conectada: false, erro: '' } };
  uso.conta = { conectada: () => false, iniciar: () => 'https://exemplo', concluir: async () => {}, sair: () => {} };
  uso.agora = async () => {}; uso.receberReal = (s, w, o) => { uso.recebido = { s, w, o }; };
  const mascote = new Mascote(); mascote.ler();
  // helper de mentira no lugar do resolve-menu.exe: anota cada chamada e devolve o que recebeu
  const falso = path.join(tmp, 'helper-falso.js'), chamadas = path.join(tmp, 'helper-chamadas.txt');
  // O marcador ("marcar <Cor>") responde conforme um arquivo de situação ao lado do registro: "semitem" (página sem o item), "gerente", "fechado"; sem ele, marcou.
  // As escolhas do menu Playback ("opcao <grupo> <valor|alternar>") seguem a mesma situação e guardam como ficaram num arquivo ao lado (.op).
  fs.writeFileSync(falso, '(' + String(function (registro) {
    const fs = require('fs'), a = process.argv.slice(2);
    fs.appendFileSync(registro, a.join(' ') + String.fromCharCode(10));
    let r = { ok: true, aberto: true, dual: a[0] === 'alternar' && a[1] === 'dual', timeline: false, cleanFeed: a[0] === 'alternar' && a[1] === 'cleanfeed' ? 'Monitor 2' : '', recebido: a, mudou: ['x=on'] };
    if (a[0] === 'marcar') {
      let sit = ''; try { sit = fs.readFileSync(registro + '.sit', 'utf8').trim(); } catch (x) { sit = ''; }
      r = sit === 'semitem' ? { ok: false, aberto: true, erro: 'Nesta página o Resolve não cria marcador.' }
        : sit === 'gerente' ? { ok: false, aberto: true, erro: 'O Resolve está no gerenciador de projetos: abra um projeto.' }
        : sit === 'fechado' ? { ok: false, aberto: false, erro: 'O Resolve está fechado.' }
        : { ok: true, aberto: true, marcou: a[1], ms: 5 };
    }
    if (a[0] === 'opcao') {
      const LISTA = { proxy: ['proxies', 'originais', 'off'], cache: ['none', 'smart', 'user'], res: ['full', 'half', 'quarter'] };
      let sit = '', op = { proxy: 'originais', cache: 'none', res: 'full' };
      try { sit = fs.readFileSync(registro + '.sit', 'utf8').trim(); } catch (x) { sit = ''; }
      try { op = JSON.parse(fs.readFileSync(registro + '.op', 'utf8')); } catch (x) { /* sem arquivo: como o Resolve vem */ }
      const antes = op[a[1]], alvo = a[2] === 'alternar' ? (antes === LISTA[a[1]][0] ? LISTA[a[1]][1] : LISTA[a[1]][0]) : a[2];
      if (sit === 'fechado') r = { ok: false, aberto: false, erro: 'O Resolve está fechado.' };
      else if (sit === 'gerente') r = { ok: false, aberto: true, erro: 'O Resolve está no gerenciador de projetos: abra um projeto.' };
      else if (sit === 'semitem') r = { ok: false, aberto: true, erro: 'Nesta página o Resolve não troca Render Cache.' };
      else if (sit === 'mudo') r = { ok: true, aberto: true, grupo: a[1], mudou: true, ms: 5 };
      else { op[a[1]] = alvo; fs.writeFileSync(registro + '.op', JSON.stringify(op)); r = { ok: true, aberto: true, grupo: a[1], valor: alvo, antes, mudou: alvo !== antes, ms: 5 }; }
    }
    setTimeout(() => console.log(a[1] === 'timeline' ? 'lixo' : JSON.stringify(r)), 250);
  }) + ')(' + JSON.stringify(chamadas) + ');');
  // e um Resolve de mentira para a API de scripts, no lugar do fuscript.exe + resolve-api.lua. O que ele responde vem de um arquivo de situação:
  // modo "aberto" (projeto na tela), "gerente" (sem página atual), "semnome", "fechado", "lento" (demora 3 s) ou "lixo"; e a página atual.
  // Como o script de verdade, escreve a linha de prova de vida ({"vivo":true}) antes da resposta, menos em "fechado", em "lixo" e em
  // "tocando" (o Resolve com a timeline rodando: a chamada fica presa na primeira leitura, sem sinal de vida).
  // Cópia: a timeline atual é "Filme v11"; "naovolta" = a cópia de segurança não voltou para a original; "semtl" = sem timeline aberta.
  // Quadro: grava um arquivo pequeno na pasta pedida; "semarquivo" = diz que exportou e não grava; "nomeruim" = devolve um nome com pasta.
  // Render: a situação pode trazer rend (renderizando agora), fila (os itens, como o script de verdade devolve) e layouts (os nomes salvos).
  // "render" põe o primeiro item pronto ou parado a renderizar; "render-parar" marca como parado; renderizando, o resto é recusado.
  // Estado: com um projeto na tela vem a timeline atual ("Filme v11"; null em "semtl") e as escolhas do menu Playback (situação "op").
  const falsoApi = path.join(tmp, 'api-falso.js'), chamadasApi = path.join(tmp, 'api-chamadas.txt'), estadoApi = path.join(tmp, 'api-estado.json');
  fs.writeFileSync(falsoApi, '(' + String(function (registro, arqEstado) {
    const fs = require('fs'), path = require('path'), a = process.argv.slice(2);
    fs.appendFileSync(registro, a.join(' ') + String.fromCharCode(10));
    let e = { modo: 'aberto', pagina: 'edit' }, r = null, espera = 120;
    try { e = JSON.parse(fs.readFileSync(arqEstado, 'utf8')); } catch (x) { /* sem arquivo: aberto na página Edit */ }
    if (e.modo === 'fechado') r = { ok: false, aberto: false, erro: 'O Resolve está fechado.' };
    else if (e.modo !== 'lixo') {
      const sem = e.modo === 'gerente', semNome = sem || e.modo === 'semnome';
      r = { ok: false, aberto: true, projeto: semNome ? 'Untitled Project' : 'Projeto Açaí', pagina: sem ? null : e.pagina, semNome };
      const fila = e.fila || [];
      r.rend = !sem && e.rend === true;
      if (r.rend) r.pagina = null;                         // renderizando, o Resolve de verdade não diz a página
      if (a[0] === 'estado') {
        r.ok = true;
        if (r.pagina) { const op = e.op || {}; r.timeline = e.modo === 'semtl' ? null : 'Filme v11'; r.proxy = op.proxy || 'originais'; r.cache = op.cache || 'none'; r.res = op.res || 'full'; }
        if (a[1] === 'fila' && (r.pagina || r.rend)) r.fila = fila;
      }
      else if (a[0] === 'layouts') { r.layouts = e.layouts || []; r.ok = true; }
      else if (a[0] === 'render-parar') {
        if (!r.rend) { r.motivo = 'sem-render'; r.erro = 'Não há render em andamento.'; }
        else { fila.forEach(j => { if (j.st === 'Rendering') j.st = 'Cancelled'; }); e.rend = false; fs.writeFileSync(arqEstado, JSON.stringify(e)); r.rend = false; r.pagina = 'deliver'; r.fila = fila; r.ok = true; }
      }
      else if (r.rend) { r.motivo = 'rendendo'; r.erro = 'O Resolve está renderizando.'; }
      else if (sem) { r.motivo = 'sem-projeto'; r.erro = 'Abra um projeto no Resolve primeiro.'; }
      else if (a[0] === 'pagina') { e.pagina = a[1]; fs.writeFileSync(arqEstado, JSON.stringify(e)); r.pagina = a[1]; r.ok = true; }
      else if (a[0] === 'render') {
        const ids = fila.filter(j => j.st === 'Ready' || j.st === 'Cancelled').map(j => j.id);
        if (!ids.length) { r.motivo = 'fila-vazia'; r.total = fila.length; r.erro = fila.length ? 'Nada a renderizar: o que está na fila já foi concluído ou falhou.' : 'Não há nada na fila de render do Resolve.'; }
        else { fila.find(j => j.id === ids[0]).st = 'Rendering'; e.rend = true; fs.writeFileSync(arqEstado, JSON.stringify(e)); r.rend = true; r.pagina = null; r.iniciados = ids; r.total = fila.length; r.fila = fila; r.ok = true; }
      }
      else if (a[0] === 'layout') {
        const nome = Buffer.from(a[1], 'hex').toString('utf8');
        if ((e.layouts || []).indexOf(nome) < 0) { r.motivo = 'sem-layout'; r.erro = 'O Resolve não tem um layout salvo com este nome.'; } else { r.layout = nome; r.ok = true; }
      }
      else if ((a[0] === 'copia' || a[0] === 'quadro') && e.modo === 'semtl') { r.motivo = 'sem-timeline'; r.erro = 'Abra uma timeline no Resolve primeiro.'; }
      else if (a[0] === 'copia') {
        r.timeline = 'Filme v11'; r.copia = a[1] === 'versao' ? 'Filme v12' : 'Filme v11 (cópia 09-12 12h00)'; r.ok = true;
        if (a[1] === 'seguranca') r.voltou = e.modo !== 'naovolta';
      }
      else if (a[0] === 'quadro') {
        r.timeline = 'Filme v11';
        if (['edit', 'cut', 'color'].indexOf(e.pagina) < 0) { r.motivo = 'pagina'; r.erro = 'Nesta página o Resolve não exporta o quadro: use Edit, Cut ou Color.'; }
        else {
          r.timecode = '01:00:03:10'; r.arquivo = 'Projeto Açaí - Filme v11 - 01000310 - ' + a[3] + '.' + a[1]; r.ok = true;
          if (e.modo === 'nomeruim') r.arquivo = '..' + String.fromCharCode(92) + 'fora.' + a[1];
          else if (e.modo !== 'semarquivo') fs.writeFileSync(path.join(Buffer.from(a[2], 'hex').toString('utf8'), r.arquivo), 'quadro de mentira');
        }
      }
      else if (e.modo === 'semnome') { r.motivo = 'sem-nome'; r.erro = 'Projeto ainda sem nome: salve a primeira vez pelo Resolve.'; }
      else r.ok = true;
      if (e.modo === 'lento') espera = 3000;
      if (e.modo === 'tocando') espera = 6000;
    }
    console.log('Cabeçalho do fuscript de mentira');      // o de verdade escreve um cabeçalho antes da resposta
    if (r && r.aberto && e.modo !== 'tocando') console.log('{"vivo":true}');
    setTimeout(() => console.log(r ? JSON.stringify(r) : 'lixo'), espera);
  }) + ')(' + JSON.stringify(chamadasApi) + ',' + JSON.stringify(estadoApi) + ');');
  const resolve = new Resolve({ exe: process.execPath, antes: [falso], fuscript: process.execPath, antesApi: [falsoApi] });
  // outro helper de mentira, no lugar do abrir-app.exe, com o registro de chamadas dele. Programa com "aberto" no nome conta como rodando; com "nao-existe", o helper diz que não achou.
  const falsoApps = path.join(tmp, 'apps-falso.js'), chamadasApps = path.join(tmp, 'apps-chamadas.txt');
  fs.writeFileSync(falsoApps, '(' + String(function (registro) {
    const fs = require('fs'), a = process.argv.slice(2);
    fs.appendFileSync(registro, a.join(' ') + '\n');
    let r;
    if (a[0] === '--listar') r = { ok: true, programas: [{ nome: 'Bloco de teste', caminho: 'C:\\Teste\\bloco.exe' }, { nome: 'Da rede', caminho: '\\\\servidor\\pasta\\rede.exe' }, { nome: '', caminho: 'C:\\Teste\\sem-nome.exe' }, { nome: 'Sobe pasta', caminho: 'C:\\Teste\\..\\sobe.exe' }, null] };
    else if (a[0] === '--rodando') r = { ok: true, rodando: a.slice(1).map(p => /aberto/.test(p)) };
    else if (a[0] === '--caminho') {
      if (/nao-existe/.test(a[1])) r = { ok: false, app: 'programa', erro: 'Não achei o programa em ' + a[1] };
      else if (a.indexOf('--so-ver') >= 0) r = { ok: true, app: 'programa', caminho: a[1], rodando: /aberto/.test(a[1]), janela: false, titulo: '', naFrente: false };
      else r = { ok: true, app: 'programa', caminho: a[1], acao: 'abriu', titulo: 'Teste', naFrente: true, recebido: a, ms: 12 };
    }
    else if (a[0] === '--abrir') {
      // pasta ou arquivo: com "nao-existe" no caminho o helper diz que não achou; com "reaproveita", que nenhuma janela nova apareceu
      if (/nao-existe/.test(a[2])) r = { ok: false, abrir: a[1], erro: 'Não achei ' + (a[1] === 'pasta' ? 'a pasta ' : 'o arquivo ') + a[2] };
      else if (a.indexOf('--so-ver') >= 0) r = { ok: true, abrir: a[1], caminho: a[2], existe: true };
      else r = { ok: true, abrir: a[1], caminho: a[2], acao: /reaproveita/.test(a[2]) ? 'chamou' : 'abriu', titulo: 'Teste', naFrente: !/reaproveita/.test(a[2]), ms: 12 };
    }
    else if (a.indexOf('--so-ver') >= 0) {
      // situação do Resolve para os testes das teclas de página: um arquivo ao lado do registro ("fechado", "gerente", "atras"). Sem ele: aberto num projeto e na frente.
      let sit = ''; try { sit = fs.readFileSync(registro + '.sit', 'utf8').trim(); } catch (x) { sit = ''; }
      if (a[0] === 'resolve' && sit === 'fechado') r = { ok: true, app: 'resolve', rodando: false, janela: false, titulo: '', naFrente: false };
      else r = { ok: true, app: a[0], rodando: true, janela: true, titulo: a[0] === 'resolve' ? (sit === 'gerente' ? 'Project Manager' : 'DaVinci Resolve - Teste') : 'Claude', naFrente: a[0] === 'resolve' && sit !== 'atras' };
    }
    else r = { ok: true, app: a[0], acao: 'frente', titulo: 'Claude', naFrente: true, recebido: a, ms: 12 };
    setTimeout(() => console.log(JSON.stringify(r)), 250);
  }) + ')(' + JSON.stringify(chamadasApps) + ');');
  const apps = new Apps({ exe: process.execPath, antes: [falsoApps] });
  // e o das teclas de mídia, no lugar do midia.exe
  const falsoMidia = path.join(tmp, 'midia-falso.js'), chamadasMidia = path.join(tmp, 'midia-chamadas.txt');
  fs.writeFileSync(falsoMidia, '(' + String(function (registro) {
    const fs = require('fs'), a = process.argv.slice(2);
    fs.appendFileSync(registro, a.join(' ') + '\n');
    setTimeout(() => console.log(JSON.stringify({ ok: true, tecla: a[0] })), 120);
  }) + ')(' + JSON.stringify(chamadasMidia) + ');');
  const midia = new Midia({ exe: process.execPath, antes: [falsoMidia] });
  const deck = new Deck(resolve, apps, midia);
  // clima com a rede trocada por respostas prontas (registro das URLs pedidas), e o "tocando agora" com um helper de mentira
  // que fica no ar até a entrada fechar e lê de um arquivo a linha que deve escrever (para o teste mudar o que está tocando)
  const urlsClima = [], climaFalso = { modo: 'ok' };
  const buscarClima = url => {
    urlsClima.push(url);
    if (climaFalso.modo === 'erro') return Promise.reject(new Error('sem rede'));
    if (url.indexOf('geocoding') >= 0) return Promise.resolve({ results: [
      { name: 'Cidade Teste', admin1: 'Estado Teste', country: 'País Teste', latitude: -12.3456, longitude: -45.6789 },
      { name: 'Cidade Teste', admin1: 'Cidade Teste', country: 'Outro País', latitude: 10.111, longitude: 20.222 },
      { name: 'Sem posição', country: 'X', latitude: 'a', longitude: 3 }, { name: 'Fora', country: 'Y', latitude: 95, longitude: 3 },
      { name: '<b>Ruim</b>', country: 'Z', latitude: 1, longitude: 1 }] });
    return Promise.resolve({ current: { temperature_2m: 21.6, apparent_temperature: 23.2, weather_code: 2, is_day: climaFalso.noite ? 0 : 1 },
      daily: { temperature_2m_max: [27.4], temperature_2m_min: [15.5], precipitation_probability_max: [40] } });
  };
  const climaT = new Clima(cfg, { buscar: buscarClima });
  const falsoAgora = path.join(tmp, 'agora-falso.js'), linhaAgora = path.join(tmp, 'agora-linha.txt');
  fs.writeFileSync(linhaAgora, JSON.stringify({ ok: true, app: '' }));
  fs.writeFileSync(falsoAgora, '(' + String(function (arqLinha) {
    const fs = require('fs'); let antes = '';
    const ler = () => { let l = ''; try { l = fs.readFileSync(arqLinha, 'utf8').trim(); } catch (e) { l = ''; } if (l && l !== antes) { antes = l; console.log(l); } };
    ler(); const t = setInterval(ler, 60);
    process.stdin.on('data', () => {}); process.stdin.on('end', () => { clearInterval(t); fs.appendFileSync(arqLinha + '.saiu', 'saiu\n'); process.exit(0); });
  }) + ')(' + JSON.stringify(linhaAgora) + ');');
  const agoraT = new Agora({ exe: process.execPath, antes: [falsoAgora] });
  const falsoOcioso = path.join(tmp, 'ocioso-falso.js'), segOcioso = path.join(tmp, 'ocioso-seg.txt');
  fs.writeFileSync(segOcioso, '3');
  fs.writeFileSync(falsoOcioso, '(' + String(function (arq) {
    const fs = require('fs');
    const ler = () => { let s = ''; try { s = fs.readFileSync(arq, 'utf8').trim(); } catch (e) { s = ''; } console.log(s === 'erro' ? '{"ok":false,"erro":"x"}' : JSON.stringify({ ok: true, seg: Number(s) })); };
    ler(); const t = setInterval(ler, 60);
    process.stdin.on('data', () => {}); process.stdin.on('end', () => { clearInterval(t); process.exit(0); });
  }) + ')(' + JSON.stringify(segOcioso) + ');');
  const ociosoT = new Ocioso(cfg, { exe: process.execPath, antes: [falsoOcioso] });
  const srv = new Servidor(cfg, maquina, uso, mascote, null, null, resolve, apps, deck, { clima: climaT, agora: agoraT, midia, ocioso: ociosoT });
  await srv.ouvir();

  console.log('\nEstados pelos hooks');
  conferir('começa dormindo', maquina.estado === 'dormindo', maquina.estado);
  await hook('SessionStart', { source: 'startup' });
  conferir('sessão aberta -> ocioso', maquina.estado === 'ocioso', maquina.estado);
  await hook('UserPromptSubmit', { prompt: 'oi' });
  conferir('prompt -> trabalhando', maquina.estado === 'trabalhando', maquina.estado);
  await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: 'F:\\x\\painel.js' } });
  conferir('fala da ferramenta', maquina.historico.some(f => f.texto === 'Editando painel.js'), JSON.stringify(maquina.historico.map(f => f.texto)));
  await hook('PostToolUse', { tool_name: 'Edit' });
  await hook('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'a.js' } });
  await hook('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'b.js' } });
  await hook('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'c.js' } });
  conferir('leituras seguidas viram "Lendo 3 arquivos"', maquina.historico.some(f => f.texto === 'Lendo 3 arquivos'));
  conferir('sem lista -> progresso indeterminado', maquina.progresso().modo === 'indeterminado' && maquina.progresso().acoes === 4, JSON.stringify(maquina.progresso()));
  await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Run tests' } });
  conferir('muitas ferramentas -> intenso', maquina.estado === 'intenso', maquina.estado);
  conferir('comando de teste reconhecido', maquina.historico.some(f => f.texto === 'Rodando os testes'));

  console.log('\nLista de tarefas');
  await hook('PreToolUse', { tool_name: 'TodoWrite', tool_input: { todos: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'in_progress' }, { content: 'C', status: 'pending' }] } });
  let p = maquina.progresso();
  conferir('TodoWrite -> 1 de 3, atual B', p.modo === 'lista' && p.feitas === 1 && p.total === 3 && p.atual === 'B', JSON.stringify(p));
  await hook('PreToolUse', { tool_name: 'mcp__ccd_turn__update_plan', tool_input: { items: [{ content: 'Um', status: 'in_progress' }, { content: 'Dois', status: 'pending' }, { content: 'Três', status: 'pending' }, { content: 'Quatro', status: 'pending' }] } });
  await hook('PreToolUse', { tool_name: 'mcp__ccd_turn__update_plan', tool_input: { advance: true } });
  p = maquina.progresso();
  conferir('update_plan com advance -> 1 de 4, atual Dois', p.feitas === 1 && p.total === 4 && p.atual === 'Dois', JSON.stringify(p));
  await hook('PreToolUse', { tool_name: 'mcp__ccd_turn__update_plan', tool_input: { done: [2, 3], start: 4 } });
  p = maquina.progresso();
  conferir('update_plan com done/start -> 3 de 4, atual Quatro', p.feitas === 3 && p.atual === 'Quatro', JSON.stringify(p));

  console.log('\nAguardando, fim e cansaço');
  await hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'rm x' } });
  conferir('pedido de permissão -> aguardando', maquina.estado === 'aguardando', maquina.estado);
  conferir('aviso importante de permissão', maquina.historico.some(f => f.importante && /posso rodar um comando/.test(f.texto)));
  await hook('Notification', { notification_type: 'permission_prompt', message: 'x' });
  conferir('notificação não repete o aviso', maquina.historico.filter(f => f.tom === 'espera').length === 1);
  await hook('PostToolUse', { tool_name: 'Bash' });
  conferir('permissão resolvida -> volta a trabalhar', maquina.estado === 'intenso' || maquina.estado === 'trabalhando', maquina.estado);
  let festa = 0; maquina.on('comemorar', () => festa++);
  await hook('Stop', {});
  conferir('Stop -> ocioso e comemora', maquina.estado === 'ocioso' && festa === 1, maquina.estado + ' festa=' + festa);
  maquina.definirUso({ fonte: 'real', sessao: { pct: 86, resetEm: Date.now() + 40 * 60000 }, semana: { pct: 30, resetEm: null } });
  conferir('uso acima do limite -> cansado', maquina.estado === 'cansado', maquina.estado);
  conferir('aviso de oxigênio', maquina.historico.some(f => /Oxigênio em 14%\. A janela reseta em 40 min\./.test(f.texto)), maquina.historico.slice(-1)[0].texto);
  maquina.definirUso({ fonte: 'real', sessao: { pct: 3, resetEm: null }, semana: { pct: 30, resetEm: null } });
  conferir('reset da janela avisa e descansa', maquina.estado === 'ocioso' && maquina.historico.some(f => f.texto === 'Tanque cheio de novo.'));
  maquina.ultimaAtividade = Date.now() - 11 * 60000; maquina.reavaliar();
  conferir('sem atividade -> dormindo', maquina.estado === 'dormindo', maquina.estado);
  await hook('SessionEnd', { reason: 'other' });
  conferir('sessão encerrada some da lista', maquina.sessoes.size === 0);

  console.log('\nPrivacidade e falas');
  conferir('privacidade esconde arquivo', falas.deFerramenta('Edit', { file_path: 'segredo.js' }, true) === 'Editando um arquivo');
  conferir('privacidade esconde comando', falas.deFerramenta('Bash', { command: 'echo oi', description: 'Diz oi' }, true) === 'Rodando um comando');
  conferir('resumo de pensamento em uma linha', falas.resumir('Vou **ajustar** o `servidor`. Depois testo tudo.\n\n- item') === 'Vou ajustar o servidor.', falas.resumir('Vou **ajustar** o `servidor`. Depois testo tudo.\n\n- item'));
  conferir('conector com id vira nome genérico', falas.deFerramenta('mcp__1a59c906-04da-521d-bda7-7f71b9f9e01c__batch', {}) === 'Usando um conector');
  const casa = path.join(os.homedir(), '.claude'), boa = path.join(casa, 'projects', 'F--x', 'abc.jsonl');
  conferir('transcrição: aceita .jsonl de dentro da pasta do Claude Code', falas.caminhoTranscricao(boa) === boa && falas.caminhoTranscricao(boa.replace(/\\/g, '/')) === boa, falas.caminhoTranscricao(boa));
  const ruins = ['\\\\servidor\\pasta\\x.jsonl', '//servidor/pasta/x.jsonl', '\\\\?\\' + boa, 'C:\\Windows\\win.ini', 'C:\\Windows\\x.jsonl', path.join(casa, '..', 'fora.jsonl'), path.join(casa, 'settings.json'), 'solto.jsonl', '', undefined, 42];
  conferir('transcrição: recusa caminho de rede, arquivo de fora e saída com ".."', ruins.every(p => falas.caminhoTranscricao(p) === ''), JSON.stringify(ruins.filter(p => falas.caminhoTranscricao(p) !== '')));
  await hook('SessionStart', { session_id: 'rede', transcript_path: '\\\\servidor\\pasta\\x.jsonl' });
  conferir('hook com caminho de rede não guarda a transcrição', maquina.sessoes.get('rede').transcript === '', maquina.sessoes.get('rede').transcript);
  await hook('SessionStart', { session_id: 'rede', transcript_path: boa });
  conferir('hook com caminho normal guarda a transcrição', maquina.sessoes.get('rede').transcript === boa, maquina.sessoes.get('rede').transcript);
  await hook('SessionEnd', { session_id: 'rede' });

  console.log('\nServidor, pareamento e WebSocket');
  const st = await fetch(base + '/api/admin/estado').then(r => r.json());
  conferir('controle responde no PC', st.nome === 'Houston' && /^\d{6}$/.test(st.codigo.valor) && st.qr.indexOf('<svg') >= 0);
  // "Apoiar o projeto" (12/12/2026): o Pix de doação, com a mesma chave e o mesmo código do Drive Enviar e Baixar, só no controle do PC
  const doa = await fetch(base + '/api/admin/doacao').then(r => r.json()).catch(() => ({}));
  const doaMod = require('./doacao'), PIX_DRIVE = '00020126580014br.gov.bcb.pix0136d03514da-0d0b-4faf-a602-9535738eb698520400005303986540510.005802BR5909DIGAO FPV6008CURITIBA62070503***63046569';
  conferir('doação: o controle recebe a chave, o valor e o Pix copia e cola igual ao do Drive Enviar e Baixar, com o QR em SVG',
    doa.chave === 'd03514da-0d0b-4faf-a602-9535738eb698' && doa.valor === '10.00' && doa.codigo === PIX_DRIVE && String(doa.qr).indexOf('<svg') === 0 && doa.autor && /^https:\/\//.test(doa.autor.url), JSON.stringify(doa).slice(0, 160));
  conferir('doação: o código Pix confere o próprio CRC e limpa nome e cidade como o BR Code pede',
    doaMod.crc16(PIX_DRIVE.slice(0, -4)) === PIX_DRIVE.slice(-4) && doaMod.crc16('123456789') === '29B1' &&
    doaMod.codigoPix(doaMod.CHAVE, 'Jão Água/Ç', 'Vila Fictícia do Sul', null, 'ABC') === '00020126580014br.gov.bcb.pix0136d03514da-0d0b-4faf-a602-9535738eb6985204000053039865802BR5909Jao AguaC6015Vila Ficticia d62070503ABC63045751');
  const doaFora = await new Promise(res => { const r = require('http').request({ host: '127.0.0.1', port: PORTA, path: '/api/admin/doacao', headers: { 'Sec-Fetch-Site': 'cross-site' } }, x => { x.resume(); res(x.statusCode); }); r.on('error', () => res(0)); r.end(); });
  const lerP = f => { try { return fs.readFileSync(path.join(PAINEL, f), 'utf8'); } catch (e) { return ''; } };
  conferir('doação: só no controle do PC (cartão no admin.html; nada no painel do celular; leitura disparada por outro site é recusada)',
    doaFora === 403 && lerP('admin.html').indexOf('id="apoiar"') > 0 && lerP('admin.html').indexOf("fetch('/api/admin/doacao')") > 0 &&
    ['index.html', 'painel.js', 'painel.css'].every(f => { const t = lerP(f); return t && !/doacao|doação|br\.gov\.bcb\.pix|d03514da/i.test(t); }), String(doaFora));
  const semCab = await fetch(base + '/api/admin/sair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  conferir('controle recusa POST sem o cabeçalho próprio', semCab.status === 403, String(semCab.status));
  const hostFalso = await new Promise(res => { const r = require('http').request({ host: '127.0.0.1', port: PORTA, path: '/api/admin/estado', headers: { Host: 'malvado.exemplo' } }, x => res(x.statusCode)); r.end(); });
  conferir('controle recusa Host estranho (rebinding)', hostFalso === 403, String(hostFalso));
  const hookTexto = await fetch(base + '/hook/painel-s10', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
  conferir('hook recusa o que não é JSON', hookTexto.status === 403, String(hookTexto.status));
  const errado = await fetch(base + '/api/parear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo: '000000' === st.codigo.valor ? '111111' : '000000' }) });
  conferir('código errado é recusado', errado.status === 403);
  const par = await fetch(base + '/api/parear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo: st.codigo.valor, nome: 'Galaxy S10 teste' }) }).then(r => r.json());
  conferir('código certo devolve token', typeof par.token === 'string' && par.token.length === 64);
  const reuso = await fetch(base + '/api/parear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo: st.codigo.valor }) });
  conferir('código não vale duas vezes', reuso.status === 403);

  console.log('\nPedidos de outro site e disfarces');
  const cru = (opt, corpo) => new Promise(res => { const r = require('http').request(Object.assign({ host: '127.0.0.1', port: PORTA }, opt), x => { x.resume(); res(x.statusCode); }); r.on('error', () => res(0)); if (corpo) r.write(corpo); r.end(); });
  const postHook = cab => cru({ method: 'POST', path: '/hook/painel-s10', headers: cab }, '{}');
  conferir('hook recusa "text/plain" com application/json escondido', await postHook({ 'Content-Type': 'text/plain;a=application/json' }) === 403);
  conferir('hook recusa pedido vindo de outro site', await postHook({ 'Content-Type': 'application/json', Origin: 'https://outro.exemplo' }) === 403);
  conferir('hook recusa origem "null" (página isolada)', await postHook({ 'Content-Type': 'application/json', Origin: 'null' }) === 403);
  conferir('hook aceita JSON com charset e sem Origin', await postHook({ 'Content-Type': 'application/json; charset=utf-8' }) === 200);
  conferir('pareamento recusa pedido vindo de outro site', await cru({ method: 'POST', path: '/api/parear', headers: { 'Content-Type': 'application/json', Origin: 'https://outro.exemplo' } }, '{"codigo":"000000"}') === 403 && !srv.codigo);
  conferir('controle recusa leitura disparada por outro site', await cru({ path: '/api/admin/estado', headers: { 'Sec-Fetch-Site': 'cross-site' } }) === 403);
  conferir('controle aceita a própria página', await cru({ path: '/api/admin/estado', headers: { 'Sec-Fetch-Site': 'same-origin', Origin: 'http://127.0.0.1:' + PORTA } }) === 200);
  conferir('página do controle não sai por nome em maiúsculas', await cru({ path: '/ADMIN.HTML' }) === 404 && await cru({ path: '/Admin.html' }) === 404 && await cru({ path: '/x/../admin.html' }) === 404 && await cru({ path: '/admin.html' }) === 404);
  conferir('página do controle continua abrindo em /admin', await cru({ path: '/admin' }) === 200);
  const wsCom = origem => new Promise(res => {
    const w = new WebSocket('ws://127.0.0.1:' + PORTA + '/ws', { origin: origem });
    let fim = false; const acabar = v => { if (fim) return; fim = true; try { w.terminate(); } catch (e) { /* já fechou */ } res(v); };
    w.on('open', () => w.send(JSON.stringify({ t: 'ola' })));
    w.on('message', d => { try { if (JSON.parse(String(d)).t === 'ola') acabar('aceito'); } catch (e) { /* ignora */ } });
    w.on('error', () => acabar('recusado')); w.on('close', () => acabar('recusado'));
    setTimeout(() => acabar('sem resposta'), 3000);
  });
  conferir('WebSocket recusa conexão aberta por outro site', await wsCom('https://outro.exemplo') === 'recusado');
  conferir('WebSocket aceita a origem do próprio painel', await wsCom('http://127.0.0.1:' + PORTA) === 'aceito');

  console.log('\nTrava do pareamento');
  const lerEstado = () => fetch(base + '/api/admin/estado').then(r => r.json());
  const tentar = cod => fetch(base + '/api/parear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo: cod, nome: 'teste' }) });
  const antes = await lerEstado(), chute = antes.codigo.valor === '000000' ? '111111' : '000000';
  for (let i = 0; i < 7; i++) await tentar(chute);
  const quase = await lerEstado();
  conferir('7 códigos errados ainda não travam', !quase.pareamentoTravado && quase.codigo.valor === antes.codigo.valor, JSON.stringify([quase.pareamentoTravado, quase.codigo]));
  await tentar(chute);
  const travado = await lerEstado(), certoTravado = await tentar(antes.codigo.valor);
  conferir('o 8º código errado trava: sem código, sem QR, e o código certo é recusado', !!travado.pareamentoTravado && travado.pareamentoTravado.ip === '127.0.0.1' && travado.codigo.valor === '' && travado.qr === '' && certoTravado.status === 403, JSON.stringify([travado.pareamentoTravado, travado.codigo, certoTravado.status]));
  const ainda = await lerEstado();
  conferir('travado, o código não renova sozinho', !!ainda.pareamentoTravado && ainda.codigo.valor === '');
  await admin('codigo');
  const livre = await lerEstado(), depois = await tentar(livre.codigo.valor).then(r => r.json());
  conferir('"Gerar outro código" destrava e o código novo pareia', !livre.pareamentoTravado && /^\d{6}$/.test(livre.codigo.valor) && typeof depois.token === 'string' && depois.token.length === 64, JSON.stringify([livre.pareamentoTravado, livre.codigo]));

  console.log('\nWebSocket e painel');
  const msgs = [];
  const ws = new WebSocket('ws://127.0.0.1:' + PORTA + '/ws');
  await new Promise(r => ws.on('open', r));
  ws.on('message', d => msgs.push(JSON.parse(String(d))));
  ws.send(JSON.stringify({ t: 'ola' }));
  await dorme(300);
  conferir('WebSocket manda boas-vindas com estado e histórico', msgs[0] && msgs[0].t === 'ola' && msgs[0].estado.estado === 'ocioso' && Array.isArray(msgs[0].historico), JSON.stringify(msgs[0] || null).slice(0, 120));
  await hook('UserPromptSubmit', { prompt: 'de novo' });
  await dorme(500);
  conferir('WebSocket recebe mudança de estado e fala', msgs.some(m => m.t === 'estado' && /trabalhando|intenso/.test(m.estado.estado)) && msgs.some(m => m.t === 'fala'));
  await admin('simular', { tipo: 'estado', estado: 'intenso' });
  await dorme(400);
  conferir('simulação do controle chega ao painel', msgs.some(m => m.t === 'estado' && m.estado.estado === 'intenso' && m.estado.simulado));
  await fetch(base + '/statusline', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rate_limits: { five_hour: { used_percentage: 23.5, resets_at: 1738425600 } } }) });
  conferir('status line entrega uso real', uso.recebido && uso.recebido.s.pct === 23.5 && uso.recebido.s.resetEm === 1738425600000);
  const pag = await fetch(base + '/');
  conferir('painel é servido', pag.status === 200 || pag.status === 404, String(pag.status));
  const fuga = await fetch(base + '/..%2Fagente%2Findex.js');
  conferir('não serve arquivo fora da pasta do painel', fuga.status === 404, String(fuga.status));
  ws.close();

  console.log('\nUso');
  if (!interpretar) console.log('  (pulado) leitura da conta: o uso-conta.js não está nesta versão');
  else {
  const r = interpretar({ five_hour: { utilization: 42, resets_at: '2026-12-01T20:00:00Z' }, seven_day: { utilization: 18.2, resets_at: null } });
  conferir('resposta da conta interpretada', r.sessao.pct === 42 && r.sessao.resetEm === Date.parse('2026-12-01T20:00:00Z') && r.semana.pct === 18.2);
  const r2 = interpretar({
    five_hour: { utilization: 44, resets_at: '2026-12-01T19:10:00Z' }, seven_day: { utilization: 35, resets_at: '2026-12-04T06:00:00Z' }, seven_day_opus: null,
    limits: [
      { kind: 'session', group: 'session', percent: 44, resets_at: '2026-12-01T19:10:00Z', scope: null },
      { kind: 'weekly_all', group: 'weekly', percent: 35, resets_at: '2026-12-04T06:00:00Z', scope: null },
      { kind: 'weekly_scoped', group: 'weekly', percent: 57, resets_at: '2026-12-04T06:00:00Z', scope: { model: { id: null, display_name: 'Fable' }, surface: null } }
    ],
    extra_usage: { is_enabled: false, utilization: null },
    seven_day_breakdown: { rows: [{ key: 'claude_code', display_name: 'Claude Code', percent: 87, percent_of_limit: 30 }, { key: 'chat', display_name: 'Chats', percent: 0, percent_of_limit: 0 }, { key: 'other', display_name: 'Other', percent: 13, percent_of_limit: 5 }] }
  });
  conferir('todos os limites da conta: Sessão, Semana e Semana · Fable', r2.limites.length === 3 && r2.limites[2].id === 'semana-fable' && r2.limites[2].nome === 'Semana · Fable' && r2.limites[2].pct === 57 && r2.sessao.pct === 44 && r2.semana.pct === 35, JSON.stringify(r2.limites));
  conferir('semana por origem, com nomes em português', r2.porOrigem.length === 2 && r2.porOrigem[0].nome === 'Claude Code' && r2.porOrigem[1].nome === 'Outros', JSON.stringify(r2.porOrigem));
  const r3 = interpretar({ five_hour: { utilization: 10, resets_at: null }, seven_day: { utilization: 20, resets_at: null }, seven_day_opus: { utilization: 61, resets_at: null } });
  conferir('formato antigo: limite semanal por modelo', r3.limites.length === 3 && r3.limites[2].nome === 'Semana · Opus' && r3.limites[2].pct === 61, JSON.stringify(r3.limites));
  }
  const agora = Date.parse('2026-12-01T15:30:00Z'), H = 3600000;
  const ent = [[agora - 30 * H, 500, 900], [agora - 2 * H, 1000, 3000], [agora - 600000, 2000, 5000]];
  const rs = resumo(ent, {}, agora);
  conferir('janela de 5h começa na hora cheia do primeiro uso', rs.sessao.inicio === Date.parse('2026-12-01T13:00:00Z') && rs.sessao.peso === 3000 && rs.semana.peso === 3500, JSON.stringify(rs));
  const m2 = new Maquina(cfg); m2.ultimaAtividade = Date.now();
  m2.definirUso({ fonte: 'real', sessao: { pct: 10, resetEm: null }, semana: { pct: 20, resetEm: null }, limites: [{ id: 'sessao', nome: 'Sessão', pct: 10 }, { id: 'semana', nome: 'Semana', pct: 20 }, { id: 'semana-fable', nome: 'Semana · Fable', pct: 85, resetEm: null }] });
  conferir('limite de um modelo acima de 80% também cansa e avisa', m2.estado === 'cansado' && m2.historico.some(f => f.texto === 'Oxigênio em 15% em Semana · Fable.'), m2.estado + ' ' + JSON.stringify(m2.historico.map(f => f.texto)));
  const cfgIg = Object.assign({}, cfg, { cansadoIgnorar: ['semana-fable'] });
  const m3 = new Maquina(cfgIg); m3.ultimaAtividade = Date.now();
  m3.definirUso({ fonte: 'real', sessao: { pct: 10, resetEm: null }, semana: { pct: 20, resetEm: null }, limites: [{ id: 'sessao', nome: 'Sessão', pct: 10 }, { id: 'semana', nome: 'Semana', pct: 20 }, { id: 'semana-fable', nome: 'Semana · Fable', pct: 100, resetEm: null }] });
  conferir('limite desmarcado (Fable a 100%) não cansa, mas ainda avisa', m3.estado !== 'cansado' && m3.historico.some(f => f.texto === 'Oxigênio em 0% em Semana · Fable.'), m3.estado);
  m3.definirUso({ fonte: 'real', sessao: { pct: 90, resetEm: null }, semana: { pct: 20, resetEm: null }, limites: [{ id: 'sessao', nome: 'Sessão', pct: 90 }, { id: 'semana', nome: 'Semana', pct: 20 }, { id: 'semana-fable', nome: 'Semana · Fable', pct: 100, resetEm: null }] });
  conferir('com o Fable desmarcado, a sessão alta ainda cansa', m3.estado === 'cansado', m3.estado);
  const rIg = await admin('config', { cansadoIgnorar: ['semana-fable', 'semana-fable', ''] });
  conferir('controle salva a lista de limites ignorados (sem repetidos)', rIg.ok && JSON.stringify(cfg.cansadoIgnorar) === '["semana-fable"]', JSON.stringify(cfg.cansadoIgnorar));
  await admin('config', { cansadoIgnorar: [] });
  const temaAntes = cfg.tema, rTema = await admin('config', { tema: 'noite' });
  const stTema = await lerEstado();
  conferir('controle troca o tema e o painel recebe o novo', rTema.ok && cfg.tema === 'noite' && srv.cfgPainel().tema === 'noite' && stTema.cfg.tema === 'noite' && stTema.temas && stTema.temas.noite === 'Meia-noite', cfg.tema + ' ' + JSON.stringify(stTema.temas || null));
  await admin('config', { tema: 'tema-que-nao-existe' }); await admin('config', { tema: 'constructor' }); await admin('config', { tema: ['noite'] }); await admin('config', { tema: '' });
  conferir('tema que não existe é recusado e o atual continua', cfg.tema === 'noite', String(cfg.tema));
  await admin('config', { tema: temaAntes });
  const janela = {}; require('vm').runInNewContext(fs.readFileSync(path.join(PAINEL, 'cosmo-poster.js'), 'utf8'), { window: janela });
  const paletas = Object.keys((janela.CosmoPoster || {}).PALETAS || {}).sort();
  const abasAntes = cfg.abas, rAbas = await admin('config', { abas: 'console' });
  const stAbas = await lerEstado();
  conferir('controle troca o visual das abas e o painel recebe o novo', rAbas.ok && cfg.abas === 'console' && srv.cfgPainel().abas === 'console' && stAbas.cfg.abas === 'console' && stAbas.visuaisAbas && stAbas.visuaisAbas.console === 'Console', cfg.abas + ' ' + JSON.stringify(stAbas.visuaisAbas || null));
  await admin('config', { abas: 'visual-que-nao-existe' }); await admin('config', { abas: 'constructor' }); await admin('config', { abas: ['limpo'] }); await admin('config', { abas: '' });
  conferir('visual das abas que não existe é recusado e o atual continua', cfg.abas === 'console', String(cfg.abas));
  await admin('config', { abas: abasAntes });
  const cssPainel = fs.readFileSync(path.join(PAINEL, 'painel.css'), 'utf8'), jsPainel = fs.readFileSync(path.join(PAINEL, 'painel.js'), 'utf8');
  const abasCss = (cssPainel.match(/\[data-abas=[\w-]+\]/g) || []).map(s => s.slice(11, -1)).filter((v, i, l) => l.indexOf(v) === i).sort();
  const abasJs = ((/ABAS = \[([^\]]*)\]/.exec(jsPainel) || [])[1] || '').replace(/['\s]/g, '').split(',').filter(Boolean).sort();
  conferir('todo visual das abas do agente tem o seu bloco no painel.css e está na lista do painel.js', abasCss.length > 0 && JSON.stringify(abasCss) === JSON.stringify(Object.keys(ABAS).sort()) && JSON.stringify(abasJs) === JSON.stringify(Object.keys(ABAS).sort()) && temAbas(PADRAO.abas), abasCss.join(',') + ' | ' + abasJs.join(',') + ' x ' + Object.keys(ABAS).sort().join(','));
  const pastasAntes = cfg.pastas, rPastas = await admin('config', { pastas: 'gaveta' });
  const stPastas = await lerEstado();
  conferir('controle troca a forma de abrir as pastas do Deck e o painel recebe a nova', rPastas.ok && cfg.pastas === 'gaveta' && srv.cfgPainel().pastas === 'gaveta' && stPastas.cfg.pastas === 'gaveta' && stPastas.formasPastas && stPastas.formasPastas.gaveta === 'Gaveta', cfg.pastas + ' ' + JSON.stringify(stPastas.formasPastas || null));
  await admin('config', { pastas: 'forma-que-nao-existe' }); await admin('config', { pastas: 'constructor' }); await admin('config', { pastas: ['popup'] }); await admin('config', { pastas: '' });
  conferir('forma de abrir pastas que não existe é recusada e a atual continua', cfg.pastas === 'gaveta', String(cfg.pastas));
  await admin('config', { pastas: pastasAntes });
  const pastasJs = ((/PASTAS = \[([^\]]*)\]/.exec(jsPainel) || [])[1] || '').replace(/['\s]/g, '').split(',').filter(Boolean).sort();
  conferir('as formas de abrir pastas do agente são as mesmas do painel.js, e a padrão é a página', pastasJs.length > 0 && JSON.stringify(pastasJs) === JSON.stringify(Object.keys(PASTAS).sort()) && temPastas(PADRAO.pastas) && PADRAO.pastas === 'pagina' && pastasAntes === 'pagina', pastasJs.join(',') + ' x ' + Object.keys(PASTAS).sort().join(',') + ' ' + pastasAntes);
  conferir('todo tema do agente tem a sua paleta no painel (e vice-versa)', paletas.length > 0 && JSON.stringify(paletas) === JSON.stringify(Object.keys(TEMAS).sort()) && temTema(PADRAO.tema), paletas.join(',') + ' x ' + Object.keys(TEMAS).sort().join(','));
  conferir('nomes de modelo legíveis', rotuloModelo('claude-fable-5-2') === 'Fable 5.2' && rotuloModelo('claude-sonnet-4-5-20250929') === 'Sonnet 4.5' && rotuloModelo('claude-3-5-haiku-20241022') === 'Haiku 3.5' && rotuloModelo('claude-opus-5-5[1m]') === 'Opus 5.5', [rotuloModelo('claude-fable-5-2'), rotuloModelo('claude-sonnet-4-5-20250929'), rotuloModelo('claude-3-5-haiku-20241022'), rotuloModelo('claude-opus-5-5[1m]')].join(' | '));
  const meioDia = new Date(2026, 11, 1, 12, 0, 0).getTime(), D = 86400000;
  const es = estatisticas([[meioDia - 40 * D, 1, 999, 9, 'claude-opus-5-5', 9], [meioDia - 10 * D, 1, 100, 10, 'claude-opus-5-5', 0.5], [meioDia - 2 * D, 1, 300, 30, 'claude-fable-5-2', 1.25], [meioDia - 3600000, 1, 600, 60, 'claude-fable-5-2', 2]], meioDia);
  conferir('por modelo: tokens e dólares de 7 dias separados dos de 30', es.modelos[0].tokens7 === 900 && es.modelos[0].usd7 === 3.25 && es.modelos[1].tokens === 100 && es.modelos[1].tokens7 === 0 && es.modelos[1].usd7 === 0, JSON.stringify(es.modelos));
  conferir('dólares por período e por modelo', es.hoje.usd === 2 && es.d7.usd === 3.25 && es.d30.usd === 3.75 && es.modelos[0].usd === 3.25 && es.modelos[1].usd === 0.5 && es.semPreco === 0, JSON.stringify([es.hoje.usd, es.d7.usd, es.d30.usd, es.modelos]));
  const precos = require('./precos'), tab = precos.carregar();
  const c1 = precos.custo(tab, 'claude-opus-5-5', { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 2e6, cache_creation: { ephemeral_5m_input_tokens: 1e6, ephemeral_1h_input_tokens: 1e6 } });
  conferir('custo na API: Opus 5.5 com entrada, saída, leitura e escrita de cache', Math.abs(c1 - (4 + 20 + 0.2 + 5 + 8)) < 1e-9, String(c1));
  conferir('custo na API: Opus 5 não se confunde com Opus 5.5, e modo rápido dobra', precos.custo(tab, 'claude-opus-5', { input_tokens: 1e6 }) === 5 && precos.custo(tab, 'claude-fable-5-2', { output_tokens: 1e6, speed: 'fast' }) === 80 && precos.custo(tab, 'claude-sonnet-4-5-20250929', { input_tokens: 1e6, cache_read_input_tokens: 1e6 }) === 3.3 && precos.custo(tab, 'modelo-desconhecido', { input_tokens: 5 }) === null);
  conferir('tokens de hoje, 7 e 30 dias', es.hoje.tokens === 600 && es.d7.tokens === 900 && es.d30.tokens === 1000 && es.d30.saida === 100 && es.d30.respostas === 3, JSON.stringify([es.hoje, es.d7, es.d30]));
  conferir('tokens por dia e por modelo', es.dias.length === 30 && es.dias[29] === 600 && es.dias[27] === 300 && es.dias[19] === 100 && es.modelos[0].nome === 'Fable 5.2' && es.modelos[0].parte === 90, JSON.stringify(es.modelos) + ' ' + es.dias.join(','));
  const { interpretarLhm } = require('./pc');
  const folha = (Text, Value, Type) => ({ Text, Value, Type, Children: [] });
  const lhm = interpretarLhm({ Children: [{ Text: 'PC', Children: [
    { Text: 'Placa', ImageURL: 'images_icon/mainboard.png', Children: [{ Text: 'Temperatures', Children: [folha('CPU Core', '99,0 °C', 'Temperature')] }] },
    { Text: 'Intel Core i7-6700K', ImageURL: 'images_icon/cpu.png', Children: [{ Text: 'Temperatures', Children: [folha('Core Max', '96,0 °C', 'Temperature'), folha('CPU Package', '94,0 °C', 'Temperature')] }, { Text: 'Load', Children: [folha('CPU Core Max', '82,9 %', 'Load'), folha('CPU Total', '73,4 %', 'Load')] }] },
    { Text: 'Virtual Memory', ImageURL: 'images_icon/ram.png', Children: [{ Text: 'Load', Children: [folha('Memory', '70,1 %', 'Load')] }] },
    { Text: 'Total Memory', ImageURL: 'images_icon/ram.png', Children: [{ Text: 'Load', Children: [folha('Memory', '65,8 %', 'Load')] }, { Text: 'Data', Children: [folha('Memory Used', '10,5 GB', 'Data'), folha('Memory Available', '5,5 GB', 'Data')] }] },
    { Text: 'NVIDIA GeForce GTX 1080 Ti', ImageURL: 'images_icon/nvidia.png', Children: [{ Text: 'Temperatures', Children: [folha('GPU Core', '54,0 °C', 'Temperature'), folha('GPU Hot Spot', '68,8 °C', 'Temperature')] }, { Text: 'Load', Children: [folha('GPU Core', '3,0 %', 'Load'), folha('GPU Memory', '18,1 %', 'Load')] }, { Text: 'Data', Children: [folha('GPU Memory Used', '2038,0 MB', 'SmallData'), folha('GPU Memory Total', '11264,0 MB', 'SmallData')] }] }
  ] }] });
  conferir('sensores do PC: CPU pelo pacote, não pela placa-mãe', lhm.cpu.uso === 73.4 && lhm.cpu.temp === 94, JSON.stringify(lhm.cpu));
  conferir('sensores do PC: GPU e RAM', lhm.gpu.uso === 3 && lhm.gpu.temp === 54 && lhm.gpu.mem === 18 && lhm.gpu.nome === 'GTX 1080 Ti' && lhm.ram.uso === 65.8 && lhm.ram.usadoGb === 10.5 && lhm.ram.totalGb === 16, JSON.stringify([lhm.gpu, lhm.ram]));
  const { devePerguntar, registrar } = require('./uso');
  const M = 60000, ag = { ultima: 0, tokens: null, recuo: 5 * M, esperarAte: 0 };
  conferir('consulta: a primeira vai na hora', devePerguntar(ag, 1000 * M, 10, false));
  registrar(ag, 1000 * M, 10, 'ok');
  conferir('consulta: sem gasto novo espera o batimento de 5 min', !devePerguntar(ag, 1003 * M, 10, false) && devePerguntar(ag, 1005 * M, 10, false));
  conferir('consulta: com gasto novo, só depois de 90 s', !devePerguntar(ag, 1001 * M, 11, false) && devePerguntar(ag, 1001.5 * M, 11, false));
  registrar(ag, 1002 * M, 11, 'bloqueado');
  conferir('consulta: bloqueio dobra a espera (10 min) e nem pedido forçado passa', ag.recuo === 10 * M && !devePerguntar(ag, 1011 * M, 99, true) && devePerguntar(ag, 1012 * M, 99, false));
  registrar(ag, 1012 * M, 99, 'bloqueado'); registrar(ag, 1040 * M, 99, 'bloqueado');
  conferir('consulta: a espera para em 30 min e volta a 5 depois de um sucesso', ag.recuo === 30 * M && registrar(ag, 1100 * M, 99, 'ok').recuo === 5 * M && ag.esperarAte === 0);
  const t0 = Date.now();
  const loc = new UsoLocal();
  const entradas = await loc.atualizar();
  const real = resumo(entradas, {}, Date.now());
  const er = estatisticas(entradas, Date.now());
  console.log('  info    logs reais: ' + entradas.length + ' respostas em 35 dias, lidas em ' + (Date.now() - t0) + ' ms; janela atual ' + real.sessao.tokens + ' tokens; hoje ' + er.hoje.tokens + ', 7 dias ' + er.d7.tokens + ', 30 dias ' + er.d30.tokens + '; modelos: ' + er.modelos.map(m => m.nome + ' ' + m.parte + '% US$' + m.usd).join(', ') + '; US$ hoje ' + er.hoje.usd + ', 7 dias ' + er.d7.usd + ', 30 dias ' + er.d30.usd + '; sem preco ' + er.semPreco);
  conferir('leitura dos logs locais funciona', Array.isArray(entradas));
  const t1 = Date.now(); await loc.atualizar();
  console.log('  info    segunda leitura (só o que mudou): ' + (Date.now() - t1) + ' ms; memória do processo ' + Math.round(process.memoryUsage().rss / 1048576) + ' MB');

  console.log('\nResolve pelo menu (só no controle do PC)');
  const feitas = () => { try { return fs.readFileSync(chamadas, 'utf8').split('\n').filter(Boolean); } catch (e) { return []; } };
  const rz = await lerEstado();
  conferir('controle mostra o Resolve sem chamar o helper', rz.resolve && rz.resolve.disponivel === true && rz.resolve.ultimo === null && feitas().length === 0, JSON.stringify(rz.resolve) + ' ' + feitas().length);
  const fora = [await admin('resolve/definir', { alvo: 'render', valor: 'on' }), await admin('resolve/definir', { alvo: 'dual', valor: 'talvez' }), await admin('resolve/definir', { alvo: 'dual --voltar', valor: 'on' }), await admin('resolve/definir', {})];
  conferir('comando fora da lista é recusado antes de chegar ao helper', fora.every(r => r.ok === false && /fora da lista/.test(r.erro)) && feitas().length === 0, JSON.stringify(fora));
  conferir('Resolve: pedido sem o cabeçalho do controle é recusado', await cru({ method: 'POST', path: '/api/admin/resolve/definir', headers: { 'Content-Type': 'application/json' } }, '{"alvo":"dual","valor":"on"}') === 403 && feitas().length === 0);
  conferir('Resolve: pedido vindo de outro endereço é recusado', await cru({ method: 'POST', path: '/api/admin/resolve/definir', headers: { 'Content-Type': 'application/json', 'x-painel': '1', Host: '192.168.0.50:' + PORTA } }, '{"alvo":"dual","valor":"on"}') === 403 && feitas().length === 0);
  const [d1, d2] = await Promise.all([admin('resolve/definir', { alvo: 'dual', valor: 'on' }), admin('resolve/definir', { alvo: 'cleanfeed', valor: 'on' })]);
  conferir('comando válido chega ao helper e a resposta volta', d1.ok === true && d1.recebido.join(' ') === 'definir dual on', JSON.stringify(d1));
  conferir('um comando por vez: o segundo é recusado enquanto o primeiro roda', d2.ok === false && /em andamento/.test(d2.erro) && feitas().length === 1, JSON.stringify(d2) + ' ' + feitas().join(' | '));
  const le = await admin('resolve/estado');
  conferir('ler estado chama o helper com --voltar', le.ok === true && le.recebido.join(' ') === 'estado --voltar', JSON.stringify(le));
  const lx = await admin('resolve/definir', { alvo: 'timeline', valor: 'off' });
  conferir('resposta estragada do helper vira erro claro', lx.ok === false && /não respondeu/.test(lx.erro), JSON.stringify(lx));
  const rz2 = await lerEstado();
  conferir('controle guarda o último comando', rz2.resolve.ultimo && rz2.resolve.ultimo.comando === 'definir timeline off' && rz2.resolve.ocupado === false && feitas().length === 3, JSON.stringify(rz2.resolve));
  const semHelper = await new Resolve({ exe: path.join(tmp, 'nao-existe.exe') }).definir('dual', 'on');
  conferir('sem o helper compilado: avisa em vez de tentar', semHelper.ok === false && /não compilado/.test(semHelper.erro), JSON.stringify(semHelper));

  console.log('\nAbrir apps (só no controle do PC)');
  const abertos = () => { try { return fs.readFileSync(chamadasApps, 'utf8').split('\n').filter(Boolean); } catch (e) { return []; } };
  const az = await lerEstado();
  conferir('controle mostra os apps sem chamar o helper', az.apps && az.apps.disponivel === true && Object.keys(az.apps.apps).join(',') === 'resolve,claude' && az.apps.ultimo === null && abertos().length === 0, JSON.stringify(az.apps));
  const foraApps = [await admin('app/abrir', { app: 'notepad' }), await admin('app/abrir', { app: 'C:\\Windows\\System32\\calc.exe' }), await admin('app/abrir', { app: 'resolve --so-ver' }), await admin('app/abrir', { app: 'constructor' }), await admin('app/abrir', { app: ['claude', 'x'] }), await admin('app/abrir', {})];
  conferir('app fora da lista é recusado antes de chegar ao helper', foraApps.every(r => r.ok === false && /fora da lista/.test(r.erro)) && abertos().length === 0, JSON.stringify(foraApps) + ' ' + abertos().join(' | '));
  conferir('abrir app: pedido sem o cabeçalho do controle é recusado', await cru({ method: 'POST', path: '/api/admin/app/abrir', headers: { 'Content-Type': 'application/json' } }, '{"app":"claude"}') === 403 && abertos().length === 0);
  conferir('abrir app: pedido vindo de outro endereço é recusado', await cru({ method: 'POST', path: '/api/admin/app/abrir', headers: { 'Content-Type': 'application/json', 'x-painel': '1', Host: '192.168.0.50:' + PORTA } }, '{"app":"claude"}') === 403 && abertos().length === 0);
  const [a1, a2] = await Promise.all([admin('app/abrir', { app: 'resolve' }), admin('app/abrir', { app: 'claude' })]);
  conferir('app da lista chega ao helper só com o nome curto', a1.ok === true && a1.recebido.join(' ') === 'resolve' && abertos().join('|') === 'resolve', JSON.stringify(a1) + ' ' + abertos().join('|'));
  conferir('um app por vez: o segundo pedido é recusado enquanto o primeiro abre', a2.ok === false && /abrindo outro/.test(a2.erro), JSON.stringify(a2));
  const a3 = await admin('app/abrir', { app: 'claude' });
  const az2 = await lerEstado();
  conferir('controle guarda o último app aberto', a3.ok === true && az2.apps.ultimo && az2.apps.ultimo.app === 'claude' && az2.apps.ultimo.resposta.acao === 'frente' && az2.apps.ocupado === false && abertos().length === 2, JSON.stringify(az2.apps));
  const semAbrir = await new Apps({ exe: path.join(tmp, 'nao-existe.exe') }).abrir('claude');
  conferir('sem o helper de apps compilado: avisa em vez de tentar', semAbrir.ok === false && /não compilado/.test(semAbrir.erro), JSON.stringify(semAbrir));

  console.log('\nDeck (teclas no painel)');
  const tocadas = () => { try { return fs.readFileSync(chamadasMidia, 'utf8').split('\n').filter(Boolean); } catch (e) { return []; } };
  const todasTk = d => ((d && d.grupos) || []).reduce((l, g) => l.concat(g.teclas), []);
  const tk = (d, n) => todasTk(d).find(t => t.n === n) || {};
  const soDesenho = d => todasTk(d).every(t => Object.keys(t).sort().join(',') === 'ico,lig,n,nome,tipo');
  const dMsgs = [], wd = new WebSocket('ws://127.0.0.1:' + PORTA + '/ws');
  await new Promise(r => wd.on('open', r));
  wd.on('message', d => dMsgs.push(JSON.parse(String(d))));
  wd.send(JSON.stringify({ t: 'ola' }));
  await dorme(300);
  const n0 = feitas().length, a0 = abertos().length, doDeck = () => dMsgs.filter(m => m.t === 'deck').map(m => m.deck), fimDeck = () => doDeck().pop() || {};
  const dOla = (dMsgs[0] || {}).deck, rev0 = dOla ? dOla.rev : -1;
  const aperta = (n, rev) => wd.send(JSON.stringify({ t: 'deck', n, rev: rev === undefined ? deck.rev : rev }));
  conferir('boas-vindas trazem o Deck só com o desenho das teclas (sem o comando)', dOla && dOla.disponivel === true && dOla.grupos.length === 2 && todasTk(dOla).length === 5 && typeof rev0 === 'number' && soDesenho(dOla) && todasTk(dOla).every(t => t.lig === null) && !('teclas' in dOla.grupos[0].teclas[0]) && dOla.resolve === '?', JSON.stringify(dOla || null).slice(0, 240));
  conferir('o Deck não chama helper nenhum sozinho', doDeck().length === 0);
  for (const n of [0, 6, -1, 1.5, '1', '2', null, { n: 1 }, [1], 'cleanfeed', 'alternar dual']) aperta(n);
  wd.send(JSON.stringify({ t: 'deck', rev: rev0 })); wd.send(JSON.stringify({ t: 'deck', n: 2, rev: rev0, alvo: 'render', app: 'calc.exe', caminho: 'C:\\Windows\\System32\\calc.exe' }).replace('"n":2', '"n":"2"'));
  await dorme(600);
  conferir('tecla fora da lista não chega a helper nenhum', feitas().length === n0 && abertos().length === a0 && doDeck().length === 0, feitas().slice(n0).join('|') + ' ' + abertos().slice(a0).join('|'));
  const semOla = new WebSocket('ws://127.0.0.1:' + PORTA + '/ws');
  await new Promise(r => semOla.on('open', r));
  semOla.send(JSON.stringify({ t: 'deck', n: 2, rev: rev0 })); semOla.send(JSON.stringify({ t: 'deck-ver', on: true }));
  await dorme(500); semOla.close();
  conferir('conexão que não se apresentou não aperta tecla', feitas().length === n0 && abertos().length === a0);
  wd.send(JSON.stringify({ t: 'deck', n: 2 })); aperta(2, String(rev0)); aperta(2, null);
  await dorme(400);
  conferir('toque sem a versão da lista não vale', feitas().length === n0 && doDeck().length === 0, feitas().slice(n0).join('|'));
  aperta(2, rev0 + 7);
  await dorme(400);
  conferir('toque com a versão errada da lista não vale, e o painel recebe a lista de novo', feitas().length === n0 && doDeck().length === 1 && fimDeck().rev === rev0 && fimDeck().ocupada === 0, feitas().slice(n0).join('|') + ' ' + doDeck().length);
  aperta(2); aperta(1);      // a segunda chega com a primeira em andamento
  await dorme(1000);
  conferir('tecla 2 vira "alternar dual" no helper; o painel vê a tecla ocupada e depois ligada', feitas().slice(n0).join('|') === 'alternar dual' && doDeck().some(d => d.ocupada === 2) && fimDeck().ocupada === 0 && tk(fimDeck(), 2).lig === true && tk(fimDeck(), 1).lig === false && fimDeck().resolve === 'aberto', feitas().slice(n0).join('|') + ' ' + JSON.stringify(fimDeck()).slice(0, 200));
  conferir('uma tecla por vez: a segunda é ignorada enquanto a primeira roda', feitas().length === n0 + 1);
  aperta(3);
  await dorme(1000);
  conferir('comando que falha vira aviso no painel e solta a tecla', feitas().slice(n0).join('|') === 'alternar dual|alternar timeline' && /não respondeu/.test(fimDeck().aviso || '') && fimDeck().ocupada === 0, JSON.stringify(fimDeck()).slice(0, 160));
  aperta(5);
  await dorme(1000);
  conferir('tecla de app chega ao helper só com o nome curto e acende', abertos().slice(a0).join('|') === 'claude' && tk(fimDeck(), 5).lig === true && fimDeck().aviso === '', abertos().slice(a0).join('|') + ' ' + JSON.stringify(fimDeck()).slice(0, 160));
  wd.send(JSON.stringify({ t: 'deck-ver', on: true }));
  await dorme(900);
  conferir('abrir a página logo depois de uma tecla não repete a leitura', feitas().length === n0 + 2 && abertos().length === a0 + 1);
  const dkB = new Deck(resolve, apps, midia), nA = abertos().length, nF = feitas().length;
  await dkB.ler();
  conferir('primeira leitura: confere os apps com --so-ver e lê o menu só com o Resolve na frente', abertos().slice(nA).join('|') === 'claude --so-ver|resolve --so-ver' && feitas().slice(nF).join('|') === 'estado --voltar' && dkB.estado().resolve === 'aberto' && tk(dkB.estado(), 4).lig === true && tk(dkB.estado(), 2).lig === false, abertos().slice(nA).join('|') + ' / ' + feitas().slice(nF).join('|') + ' / ' + JSON.stringify(dkB.estado()).slice(0, 160));
  // toque com a leitura de abertura em andamento. Ela tem dois trechos em que as teclas esperam: as conferências rápidas (uns 500 ms com
  // estes helpers de mentira) e, depois da pergunta à API, a leitura do menu das chaves. Tecla que chega no primeiro passa na frente do menu.
  const ateW = async (f, ms) => { const t0 = Date.now(); while (!f() && Date.now() - t0 < ms) await dorme(15); return !!f(); };
  const dkW = new Deck(resolve, apps, midia, { arq: path.join(tmp, 'deck-espera.json') });
  const nFW = feitas().length, lendoW = dkW.ler();
  await dorme(120);
  const noMeioW = dkW.lendo === true, toqueW = dkW.apertar(2, 'teste', dkW.rev), ocupadaW = dkW.estado().ocupada === 2 && feitas().length === nFW;
  const segundaW = await dkW.apertar(1, 'teste', dkW.rev);
  const foiW = await toqueW; await lendoW;
  conferir('toque logo que o Deck entra na tela: a tecla fica ocupada na hora, espera só as conferências rápidas e passa na frente da leitura do menu; outra tecla nesse meio-tempo é ignorada',
    noMeioW && ocupadaW && segundaW === false && foiW === true && feitas().slice(nFW).join('|') === 'alternar dual' && dkW.estado().ocupada === 0 && tk(dkW.estado(), 2).lig === true,
    [noMeioW, ocupadaW, segundaW, foiW].join(' ') + ' / ' + feitas().slice(nFW).join('|') + ' / ' + JSON.stringify(dkW.estado()).slice(0, 160));
  dkW.lidoEm = 0; dkW.fimEm = 0;
  const nFW3 = feitas().length, lendoW3 = dkW.ler();
  const noMenuW = await ateW(() => feitas().length > nFW3, 5000), lendoMenuW = dkW.lendo === true;      // o menu das chaves está sendo lido agora
  const foiW3 = await dkW.apertar(2, 'teste', dkW.rev); await lendoW3;
  conferir('toque com o menu das chaves sendo lido: a tecla espera a leitura acabar e só então age',
    noMenuW && lendoMenuW && foiW3 === true && feitas().slice(nFW3).join('|') === 'estado --voltar|alternar dual' && dkW.estado().ocupada === 0, [noMenuW, lendoMenuW, foiW3].join(' ') + ' / ' + feitas().slice(nFW3).join('|'));
  dkW.lidoEm = 0; dkW.fimEm = 0; dkW.assistir(1);
  const nFW4 = feitas().length, nAW4 = abertos().length, lendoW4 = dkW.ler();
  await dorme(120);
  const foiW4 = await dkW.apertar(5, 'teste', dkW.rev); await lendoW4;
  const retomouW = await ateW(() => feitas().length > nFW4 && !dkW.abrindo && !dkW.lendo, 6000);
  dkW.assistir(-1);
  conferir('leitura das chaves que deu lugar a uma tecla é retomada quando a tecla acaba, com o Deck ainda na tela',
    foiW4 === true && retomouW && feitas().slice(nFW4).join('|') === 'estado --voltar' && abertos().slice(nAW4).filter(x => x === 'claude').length === 1 && tk(dkW.estado(), 5).lig === true,
    [foiW4, retomouW].join(' ') + ' / ' + feitas().slice(nFW4).join('|') + ' / ' + abertos().slice(nAW4).join('|'));
  dkW.lidoEm = 0; dkW.fimEm = 0;
  const nFW2 = feitas().length, lendoW2 = dkW.ler();
  await dorme(120);
  const toqueW2 = dkW.apertar(1, 'teste', dkW.rev), trocaW = dkW.padrao();      // o controle troca a lista com a tecla ainda esperando
  const foiW2 = await toqueW2; await lendoW2;
  conferir('lista trocada pelo controle enquanto a tecla esperava a leitura: o toque não vale, nada chega ao Resolve e a tecla é solta',
    trocaW.ok === true && foiW2 === false && feitas().length === nFW2 && dkW.estado().ocupada === 0 && dkW.estado().aviso === '', [trocaW.ok, foiW2].join(' ') + ' / ' + feitas().slice(nFW2).join('|') + ' / ' + JSON.stringify(dkW.estado()).slice(0, 160));
  const dkC = new Deck(resolve, apps, midia);
  dkC.absorver({ ok: false, aberto: false, erro: 'O Resolve está fechado.' });
  const fechado = dkC.estado();
  dkC.absorver({ ok: false, aberto: true, erro: 'O Resolve está no gerenciador de projetos: abra um projeto.' });
  conferir('Resolve fechado e gerenciador de projetos viram estados do Deck', fechado.resolve === 'fechado' && tk(fechado, 4).lig === false && dkC.estado().resolve === 'gerente' && tk(dkC.estado(), 1).lig === null, JSON.stringify([fechado.resolve, dkC.estado().resolve]));
  const semDeck = new Deck(new Resolve({ exe: path.join(tmp, 'nao-existe.exe') }), apps, midia);
  conferir('sem o helper compilado o Deck avisa e não tenta', semDeck.estado().disponivel === false && /não compilado/.test(semDeck.estado().motivo) && await semDeck.apertar(1, 'teste', semDeck.rev) === false && await semDeck.ler() === false);
  const deckCss = Object.keys(ABAS).filter(id => cssPainel.indexOf('[data-abas=' + id + '] .pag-deck') < 0);
  conferir('todo visual das abas tem o bloco do Deck no painel.css', deckCss.length === 0, 'faltam: ' + deckCss.join(', '));

  const pastaCss = Object.keys(ABAS).filter(id => ['.dk-volta', '.tecla[data-tipo=pasta]', '.dk-pop-cx', '.dk-pop-topo', '.dk-gaveta', '.dk-gv-nome'].some(s => cssPainel.indexOf('[data-abas=' + id + '] ' + s) < 0));
  const htmlPainel = fs.readFileSync(path.join(PAINEL, 'index.html'), 'utf8'), htmlAdmin = fs.readFileSync(path.join(PAINEL, 'admin.html'), 'utf8');
  const idsDeck = (jsPainel.match(/\$\('dk-[\w-]+'\)/g) || []).map(s => s.slice(3, -2)).concat(['dk-volta', 'dk-pop-fecha']).filter((v, i, l) => l.indexOf(v) === i);
  const idsFora = idsDeck.filter(id => htmlPainel.indexOf('id="' + id + '"') < 0);
  conferir('pastas do Deck: todo visual das abas desenha a tecla-pasta, o voltar, o popup e a gaveta, e a página tem os elementos que o painel.js usa', pastaCss.length === 0 && idsDeck.length >= 12 && idsFora.length === 0 && htmlAdmin.indexOf('id="cfg-pastas"') > 0, 'visuais sem pasta: ' + pastaCss.join(', ') + ' · ids fora: ' + idsFora.join(', '));

  console.log('\nDeck editável (a lista de teclas, só pelo controle do PC)');
  const janelaIco = {}; require('vm').runInNewContext(fs.readFileSync(path.join(PAINEL, 'deck-icones.js'), 'utf8'), { window: janelaIco });
  const semDesenho = Object.keys(ICONES).filter(id => typeof (janelaIco.DeckIcones || {})[id] !== 'string' || janelaIco.DeckIcones[id].length < 10);
  const icoFora = Object.keys(ACOES).filter(id => !Object.prototype.hasOwnProperty.call(ICONES, ACOES[id].ico));
  conferir('todo ícone do catálogo tem desenho, toda ação sugere um ícone do catálogo e o painel e o controle carregam os desenhos', semDesenho.length === 0 && icoFora.length === 0 && /<script src="deck-icones\.js"><\/script>\s*<script src="painel\.js">/.test(fs.readFileSync(path.join(PAINEL, 'index.html'), 'utf8')) && fs.readFileSync(path.join(PAINEL, 'admin.html'), 'utf8').indexOf('<script src="deck-icones.js"></script>') > 0, 'sem desenho: ' + semDesenho.join(',') + ' fora: ' + icoFora.join(','));
  conferir('as teclas padrão passam pela conferência sem nenhum reparo', normalizar({ grupos: DECK_PADRAO }).erros.length === 0 && JSON.stringify(normalizar({ grupos: DECK_PADRAO }).grupos) === JSON.stringify(DECK_PADRAO));
  const umaTecla = t => ({ grupos: [{ nome: 'G', teclas: [t] }] }), prog = c => umaTecla({ nome: 'P', ico: 'app', acao: 'programa', caminho: c });
  const listasRuins = {
    'sem grupos': {}, 'lista vazia': { grupos: [] }, 'grupo sem teclas': { grupos: [{ nome: 'G', teclas: [] }] }, 'grupo sem nome': { grupos: [{ nome: '  ', teclas: [{ nome: 'A', acao: 'app:claude' }] }] },
    'quatro grupos': { grupos: [1, 2, 3, 4].map(i => ({ nome: 'G' + i, teclas: [{ nome: 'A', acao: 'app:claude' }] })) },
    'seis teclas': { grupos: [{ nome: 'G', teclas: [1, 2, 3, 4, 5, 6].map(i => ({ nome: 'A' + i, acao: 'midia:play' })) }] },
    'tecla sem nome': umaTecla({ nome: ' ', acao: 'app:claude' }), 'ação inventada': umaTecla({ nome: 'Calc', acao: 'cmd:calc' }), 'ação constructor': umaTecla({ nome: 'X', acao: 'constructor' }),
    'ação que não é texto': umaTecla({ nome: 'X', acao: ['app:claude'] }), 'tecla que não é objeto': umaTecla('app:claude'),
    'programa sem caminho': umaTecla({ nome: 'P', acao: 'programa' }), 'caminho de rede': prog('\\\\servidor\\pasta\\x.exe'), 'caminho relativo': prog('calc.exe'), 'caminho com ..': prog('C:\\a\\..\\b.exe'),
    'não é .exe': prog('C:\\a\\b.bat'), 'barra normal': prog('C:/a/b.exe'), 'com argumento': prog('C:\\a\\b.exe --apagar'), 'com comando': prog('C:\\a\\b.exe" & calc & "x.exe'), 'com dois-pontos': prog('C:\\a\\b.exe:fluxo.exe'), 'caminho que não é texto': prog({ toString: () => 'C:\\a\\b.exe' })
  };
  const passaram = Object.keys(listasRuins).filter(k => normalizar(listasRuins[k]).erros.length === 0);
  conferir('lista com problema é apontada: grupos e teclas demais, ação fora do catálogo, caminho que não é um .exe deste PC', passaram.length === 0, 'passaram: ' + passaram.join(', '));
  const limpa = normalizar({ rev: 99, lixo: 1, grupos: [{ nome: ' Meu\u0000 grupo\ncomprido demais ', cor: 'x', teclas: [{ id: 3, nome: '  Um   nome comprido demais para caber ', ico: 'inexistente', acao: 'programa', caminho: ' "C:\\Teste\\aberto.exe" ', alvo: 'render', cmd: 'calc', tipo: 'chave', lig: true }, { id: 3, nome: 'Outra', ico: 'giro', acao: 'midia:mudo', caminho: 'C:\\x.exe' }] }] });
  const lt = limpa.grupos[0] ? limpa.grupos[0].teclas : [{}, {}];
  conferir('a conferência devolve só os campos conhecidos, corta os textos e não repete número de tecla', limpa.erros.length === 0 && limpa.grupos[0].nome === 'Meu grupo co' && Object.keys(limpa.grupos[0]).join(',') === 'nome,teclas' && Object.keys(lt[0]).join(',') === 'id,nome,ico,acao,caminho' && lt[0].nome === 'Um nome comprido d' && lt[0].ico === 'app' && lt[0].caminho === 'C:\\Teste\\aberto.exe' && lt[0].id === 3 && Object.keys(lt[1]).join(',') === 'id,nome,ico,acao' && lt[1].id === 0, JSON.stringify(limpa));
  const arqDeck = path.join(tmp, 'deck.json'), arqAntes = path.join(tmp, 'deck.anterior.json');
  const dl = await admin('deck/ler');
  conferir('o controle recebe a lista, o catálogo e os limites; sem arquivo valem as cinco teclas padrão', dl.ok === true && dl.deck.padrao === true && dl.deck.temAnterior === false && dl.deck.rev === rev0 && dl.deck.grupos.length === 2 && dl.deck.grupos[1].teclas[0].acao === 'app:resolve' && dl.deck.acoes.length === Object.keys(ACOES).length && dl.deck.acoes.every(a => Object.keys(a).sort().join(',') === 'atalho,caminho,destino,grupo,ico,id,layout,nome,pasta,rotulo,tipo') && dl.deck.acoes.filter(a => a.pasta).map(a => a.id).join(',') === 'pasta' && dl.deck.limite.grupos === 3 && dl.deck.limite.porGrupo === 5 && dl.deck.limite.pastas === 6 && Object.keys(dl.deck.icones).length === Object.keys(ICONES).length && !fs.existsSync(arqDeck), JSON.stringify(dl).slice(0, 300));
  const nMsg = doDeck().length;
  const recusas = [await admin('deck/gravar', {}), await admin('deck/gravar', listasRuins['ação inventada']), await admin('deck/gravar', listasRuins['caminho de rede']), await admin('deck/gravar', listasRuins['seis teclas']), await admin('deck/gravar', prog('C:\\Teste\\nao-existe.exe'))];
  conferir('gravação com problema é recusada inteira: nada muda, nada vai para o disco', recusas.every(r => r.ok === false && typeof r.erro === 'string' && r.erro.length > 5) && /Não achei/.test(recusas[4].erro) && deck.rev === rev0 && !fs.existsSync(arqDeck) && doDeck().length === nMsg, JSON.stringify(recusas).slice(0, 400));
  conferir('gravar o Deck: pedido sem o cabeçalho do controle é recusado', await cru({ method: 'POST', path: '/api/admin/deck/gravar', headers: { 'Content-Type': 'application/json' } }, JSON.stringify(umaTecla({ nome: 'A', acao: 'app:claude' }))) === 403 && deck.rev === rev0);
  conferir('gravar o Deck: pedido vindo de outro endereço é recusado', await cru({ method: 'POST', path: '/api/admin/deck/gravar', headers: { 'Content-Type': 'application/json', 'x-painel': '1', Host: '192.168.0.50:' + PORTA } }, JSON.stringify(umaTecla({ nome: 'A', acao: 'app:claude' }))) === 403 && deck.rev === rev0);
  wd.send(JSON.stringify({ t: 'deck/gravar', grupos: [] })); wd.send(JSON.stringify({ t: 'deck-gravar', grupos: listasRuins['seis teclas'].grupos })); wd.send(JSON.stringify({ t: 'deck', n: 1, rev: rev0, grupos: [], acao: 'programa', caminho: 'C:\\Teste\\aberto.exe' }).replace('"n":1', '"n":"1"'));
  await dorme(400);
  conferir('pelo WebSocket do painel não dá para mexer na lista', deck.rev === rev0 && !fs.existsSync(arqDeck) && doDeck().length === nMsg);
  const nA2 = abertos().length;
  const gv = await admin('deck/gravar', { grupos: [
    { nome: 'Resolve', teclas: [{ id: 1, nome: 'Clean Feed', ico: 'cleanfeed', acao: 'resolve:cleanfeed' }, { id: 2, nome: 'Dual Screen', ico: 'dual', acao: 'resolve:dual' }] },
    { nome: 'Abrir', teclas: [{ id: 5, nome: 'Claude', ico: 'claude', acao: 'app:claude' }, { nome: 'Giro', ico: 'giro', acao: 'programa', caminho: 'C:\\Teste\\aberto.exe' }, { nome: 'Câmera', ico: 'camera', acao: 'programa', caminho: 'C:\\Teste\\fechado.exe' }] },
    { nome: 'Mídia', teclas: [{ nome: 'Volume +', ico: 'volmais', acao: 'midia:volmais' }, { id: 2, nome: 'Tocar', ico: 'play', acao: 'midia:play' }] }] });
  await dorme(2200);
  const gT = gv.ok ? gv.deck.grupos.reduce((l, g) => l.concat(g.teclas), []) : [], idGiro = (gT.find(t => t.nome === 'Giro') || {}).id, idCam = (gT.find(t => t.nome === 'Câmera') || {}).id, idVol = (gT.find(t => t.nome === 'Volume +') || {}).id;
  const noDisco = (() => { try { return JSON.parse(fs.readFileSync(arqDeck, 'utf8')); } catch (e) { return {}; } })(), antesNoDisco = (() => { try { return JSON.parse(fs.readFileSync(arqAntes, 'utf8')); } catch (e) { return {}; } })();
  conferir('lista válida é gravada: versão nova, teclas novas numeradas acima das antigas, versão anterior guardada', gv.ok === true && gv.deck.rev === rev0 + 1 && gv.deck.padrao === false && gv.deck.temAnterior === true && gT.length === 7 && new Set(gT.map(t => t.id)).size === 7 && gT.filter(t => t.id > 5).length === 4 && noDisco.rev === rev0 + 1 && noDisco.grupos.length === 3 && antesNoDisco.rev === rev0 && JSON.stringify(antesNoDisco.grupos) === JSON.stringify(DECK_PADRAO), JSON.stringify(gT.map(t => t.id)) + ' ' + JSON.stringify(gv).slice(0, 200));
  const msgNova = doDeck().filter(d => d.rev === rev0 + 1), txtNova = JSON.stringify(msgNova);
  conferir('o painel recebe a lista nova na hora, só com o desenho: nem ação nem caminho de programa', msgNova.length >= 1 && fimDeck().grupos.length === 3 && todasTk(fimDeck()).length === 7 && soDesenho(fimDeck()) && txtNova.indexOf('Teste') < 0 && txtNova.indexOf('.exe') < 0 && txtNova.indexOf('acao') < 0 && txtNova.indexOf('midia:') < 0 && tk(fimDeck(), idVol).tipo === 'toque' && tk(fimDeck(), idGiro).tipo === 'app', txtNova.slice(0, 300));
  conferir('ao gravar, o helper confere cada programa e depois lê quais estão abertos: as luzes saem certas', abertos().slice(nA2).filter(l => /--so-ver$/.test(l) && /^--caminho /.test(l)).length === 2 && abertos().slice(nA2).indexOf('--rodando C:\\Teste\\aberto.exe C:\\Teste\\fechado.exe') >= 0 && tk(fimDeck(), idGiro).lig === true && tk(fimDeck(), idCam).lig === false && tk(fimDeck(), idVol).lig === null, abertos().slice(nA2).join(' | '));
  const nA3 = abertos().length, nM3 = doDeck().length;
  aperta(idCam, rev0);
  await dorme(500);
  conferir('toque de um painel que ainda mostra a lista antiga é recusado', abertos().length === nA3 && doDeck().length === nM3 + 1 && fimDeck().rev === rev0 + 1);
  aperta(idCam);
  await dorme(900);
  conferir('tecla de programa chega ao helper só com o caminho guardado no PC e acende', abertos().slice(nA3).join('|') === '--caminho C:\\Teste\\fechado.exe' && tk(fimDeck(), idCam).lig === true && fimDeck().aviso === '' && fimDeck().ocupada === 0, abertos().slice(nA3).join('|') + ' ' + JSON.stringify(fimDeck()).slice(0, 200));
  const nM4 = doDeck().length;
  aperta(idVol);
  await dorme(600);
  conferir('tecla de mídia chega ao helper só com o nome curto, pisca e não tem luz', tocadas().join('|') === 'volmais' && doDeck().slice(nM4).some(d => d.ocupada === idVol) && fimDeck().ocupada === 0 && tk(fimDeck(), idVol).lig === null && fimDeck().aviso === '', tocadas().join('|') + ' ' + JSON.stringify(fimDeck()).slice(0, 160));
  const foraMidia = [await midia.tocar('stop'), await midia.tocar('volmais --ver'), await midia.tocar(['play']), await midia.tocar()];
  conferir('tecla de mídia fora da lista é recusada antes de chegar ao helper', foraMidia.every(r => r.ok === false && /fora da lista/.test(r.erro)) && tocadas().length === 1, JSON.stringify(foraMidia));
  const foraCam = [await apps.abrirCaminho('calc.exe'), await apps.abrirCaminho('\\\\servidor\\x\\y.exe'), await apps.abrirCaminho('C:\\a\\b.exe --x'), await apps.abrirCaminho(), await apps.abrirCaminho(['C:\\a\\b.exe'])], nA4 = abertos().length;
  conferir('caminho de programa inválido é recusado antes de chegar ao helper', foraCam.every(r => r.ok === false && /inválido/.test(r.erro)) && abertos().length === nA4, JSON.stringify(foraCam));
  const ab = await admin('deck/abertos');
  conferir('programas abertos: o controle recebe só os que têm nome e caminho de .exe deste PC', ab.ok === true && JSON.stringify(ab.programas) === JSON.stringify([{ nome: 'Bloco de teste', caminho: 'C:\\Teste\\bloco.exe' }]) && abertos().pop() === '--listar', JSON.stringify(ab));
  const dkD = new Deck(resolve, apps, midia);
  conferir('a lista gravada volta igual quando o agente reinicia', dkD.rev === rev0 + 1 && JSON.stringify(dkD.grupos) === JSON.stringify(deck.grupos) && dkD.problema === '' && dkD.proximo === deck.proximo, dkD.rev + ' ' + dkD.problema);
  const pd = await admin('deck/padrao');
  await dorme(900);
  const pdMsg = fimDeck();
  const an = await admin('deck/anterior');
  await dorme(900);
  conferir('voltar ao padrão e voltar à versão anterior trocam a lista e o painel acompanha', pd.ok === true && pd.deck.padrao === true && pd.deck.rev === rev0 + 2 && todasTk(pdMsg).length === 5 && pdMsg.rev === rev0 + 2 && an.ok === true && an.deck.rev === rev0 + 3 && an.deck.grupos.length === 3 && todasTk(fimDeck()).length === 7 && tk(fimDeck(), idVol).nome === 'Volume +', JSON.stringify([pd.ok, pd.deck && pd.deck.rev, an.ok, an.deck && an.deck.rev]));
  const arqRuim = path.join(tmp, 'deck-ruim.json'), arqMeio = path.join(tmp, 'deck-meio.json');
  fs.writeFileSync(arqRuim, '{ "grupos": [ isto não é json');
  fs.writeFileSync(arqMeio, JSON.stringify({ rev: 41, proximo: 3, grupos: [{ nome: 'Misto', teclas: [{ id: 9, nome: 'Vale', ico: 'play', acao: 'midia:play' }, { id: 2, nome: 'Não vale', acao: 'cmd:calc' }, { nome: 'Rede', acao: 'programa', caminho: '\\\\servidor\\x.exe' }, { nome: 'Nova', acao: 'app:claude' }] }, { nome: 'Vazio', teclas: [] }] }));
  const dkRuim = new Deck(resolve, apps, midia, { arq: arqRuim }), dkMeio = new Deck(resolve, apps, midia, { arq: arqMeio });
  conferir('arquivo do Deck estragado: valem as teclas padrão, o controle avisa e o arquivo fica como está', todasTk(dkRuim.estado()).length === 5 && /deck\.json/.test(dkRuim.problema) && /deck\.json/.test(dkRuim.definicao().problema) && /isto não é json/.test(fs.readFileSync(arqRuim, 'utf8')), dkRuim.problema);
  conferir('arquivo do Deck editado à mão: o que não serve fica de fora, o resto vale e ninguém repete número', dkMeio.rev === 41 && dkMeio.grupos.length === 1 && dkMeio.teclas().map(t => t.nome + ':' + t.id).join(',') === 'Vale:9,Nova:10' && dkMeio.proximo === 11 && /ficaram de fora/.test(dkMeio.problema), JSON.stringify(dkMeio.grupos) + ' ' + dkMeio.proximo + ' ' + dkMeio.problema);

  console.log('\nPastas do Deck (uma tecla que abre outras teclas)');
  const tkP = (nome, grupos) => ({ nome, ico: 'pasta', acao: 'pasta', grupos }), gP = (nome, n, acao) => ({ nome, teclas: Array.from({ length: n }, (x, i) => ({ nome: nome + (i + 1), acao: acao || 'midia:play' })) });
  const comPasta = normalizar({ grupos: [{ nome: 'G', teclas: [{ id: 4, nome: 'Solta', acao: 'app:claude', grupos: [gP('X', 1)] }, Object.assign(tkP('Pasta A', [gP('Um', 2), gP('Dois', 5)]), { id: 4, caminho: 'C:\\x.exe', lixo: 1 })] }] });
  const cp = comPasta.grupos[0] ? comPasta.grupos[0].teclas : [{}, { grupos: [{ teclas: [{}] }, { teclas: [] }] }];
  conferir('pasta válida passa pela conferência: só os campos conhecidos, os grupos de dentro conferidos, número sem repetição; "grupos" numa tecla comum é ignorado', comPasta.erros.length === 0 && Object.keys(cp[0]).join(',') === 'id,nome,ico,acao' && Object.keys(cp[1]).join(',') === 'id,nome,ico,acao,grupos' && cp[1].grupos.length === 2 && cp[1].grupos[1].teclas.length === 5 && Object.keys(cp[1].grupos[0]).join(',') === 'nome,teclas' && Object.keys(cp[1].grupos[0].teclas[0]).join(',') === 'id,nome,ico,acao' && cp[0].id === 4 && cp[1].id === 0 && todasAs(comPasta.grupos).length === 9, JSON.stringify(comPasta).slice(0, 400));
  const seisPastas = { grupos: [{ nome: 'G1', teclas: [1, 2, 3, 4, 5].map(i => tkP('P' + i, [gP('X', 1)])) }, { nome: 'G2', teclas: [tkP('P6', [gP('X', 1)])] }] };
  const pastasRuins = {
    'pasta dentro de pasta': umaTecla(tkP('A', [{ nome: 'X', teclas: [tkP('B', [gP('Y', 1)])] }])),
    'pasta sem grupos': umaTecla(tkP('A', [])), 'pasta sem o campo grupos': umaTecla({ nome: 'A', acao: 'pasta' }), 'pasta com grupos que não é lista': umaTecla(tkP('A', 'x')),
    'pasta com grupo vazio': umaTecla(tkP('A', [gP('X', 1), gP('Y', 0)])), 'pasta com quatro grupos': umaTecla(tkP('A', [gP('1', 1), gP('2', 1), gP('3', 1), gP('4', 1)])),
    'pasta com seis teclas num grupo': umaTecla(tkP('A', [gP('X', 6)])), 'pasta com ação inventada dentro': umaTecla(tkP('A', [gP('X', 1, 'cmd:calc')])),
    'pasta com programa de rede dentro': umaTecla(tkP('A', [{ nome: 'X', teclas: [{ nome: 'P', acao: 'programa', caminho: '\\\\servidor\\x.exe' }] }])),
    'sete pastas': { grupos: [seisPastas.grupos[0], { nome: 'G2', teclas: [6, 7].map(i => tkP('P' + i, [gP('X', 1)])) }] }
  };
  const pastasPassaram = Object.keys(pastasRuins).filter(k => normalizar(pastasRuins[k]).erros.length === 0);
  conferir('pasta com problema é apontada: pasta dentro de pasta, pasta vazia, limites de dentro, mais de seis pastas (seis passam)', pastasPassaram.length === 0 && DECK_LIMITE.pastas === 6 && normalizar(seisPastas).erros.length === 0, 'passaram: ' + pastasPassaram.join(', ') + ' · seis: ' + normalizar(seisPastas).erros.join(' '));
  const nA5 = abertos().length, nT5 = tocadas().length, revP = deck.rev;
  const gp = await admin('deck/gravar', { grupos: [
    { nome: 'Resolve', teclas: [{ id: 1, nome: 'Clean Feed', ico: 'cleanfeed', acao: 'resolve:cleanfeed' }, { id: 2, nome: 'Dual Screen', ico: 'dual', acao: 'resolve:dual' }] },
    { nome: 'Pastas', teclas: [tkP('Som', [{ nome: 'Faixa', teclas: [{ nome: 'Mudo', ico: 'mudo', acao: 'midia:mudo' }, { nome: 'Tocar', ico: 'play', acao: 'midia:play' }] }, { nome: 'Apps', teclas: [{ nome: 'Giro', ico: 'giro', acao: 'programa', caminho: 'C:\\Teste\\aberto.exe' }] }]), { id: 5, nome: 'Claude', ico: 'claude', acao: 'app:claude' }] }] });
  await dorme(2200);
  const gpP = gp.ok ? gp.deck.grupos[1].teclas[0] : { grupos: [{ teclas: [{}, {}] }, { teclas: [{}] }] }, idPasta = gpP.id, idMudo = gpP.grupos[0].teclas[0].id, idGiroP = gpP.grupos[1].teclas[0].id;
  const idsP = gp.ok ? todasAs(gp.deck.grupos).map(t => t.id) : [], discoP = (() => { try { return JSON.parse(fs.readFileSync(arqDeck, 'utf8')); } catch (e) { return {}; } })();
  conferir('lista com pasta é gravada: a pasta e as teclas de dentro ganham número próprio e vão para o disco', gp.ok === true && gp.deck.rev === revP + 1 && gpP.acao === 'pasta' && idsP.length === 7 && new Set(idsP).size === 7 && idsP.every(n => Number.isInteger(n) && n > 0) && discoP.rev === revP + 1 && JSON.stringify(discoP.grupos) === JSON.stringify(gp.deck.grupos), JSON.stringify(idsP) + ' ' + JSON.stringify(gp).slice(0, 300));
  const dP = fimDeck(), pP = (dP.pastas || {})[idPasta] || [], txtP = JSON.stringify(doDeck().filter(d => d.rev === revP + 1));
  const soDesenhoP = pP.length === 2 && pP.every(g => Object.keys(g).join(',') === 'nome,teclas' && g.teclas.every(t => Object.keys(t).sort().join(',') === 'ico,lig,n,nome,tipo'));
  conferir('o painel recebe a pasta só com o desenho: a tecla-pasta sem luz e, em "pastas", as teclas de dentro sem ação nem caminho', dP.rev === revP + 1 && todasTk(dP).length === 4 && soDesenho(dP) && tk(dP, idPasta).tipo === 'pasta' && tk(dP, idPasta).lig === null && Object.keys(dP.pastas || {}).join(',') === String(idPasta) && soDesenhoP && pP[0].teclas.length === 2 && pP[0].teclas[0].n === idMudo && pP[0].teclas[0].tipo === 'toque' && pP[1].teclas[0].n === idGiroP && pP[1].teclas[0].tipo === 'app' && txtP.indexOf('.exe') < 0 && txtP.indexOf('acao') < 0 && txtP.indexOf('midia:') < 0 && txtP.indexOf('Teste') < 0, JSON.stringify(dP).slice(0, 500));
  conferir('ao gravar, o programa de dentro da pasta também é conferido pelo helper e a luz dele sai certa', abertos().slice(nA5).indexOf('--caminho C:\\Teste\\aberto.exe --so-ver') >= 0 && abertos().slice(nA5).indexOf('--rodando C:\\Teste\\aberto.exe') >= 0 && pP.length === 2 && pP[1].teclas[0].lig === true, abertos().slice(nA5).join(' | '));
  const nA6 = abertos().length, nF6 = feitas().length;
  aperta(idPasta);
  await dorme(500);
  conferir('apertar a tecla-pasta não chega a helper nenhum: a pasta abre só no painel', abertos().length === nA6 && feitas().length === nF6 && tocadas().length === nT5 && fimDeck().ocupada === 0 && await deck.apertar(idPasta, 'teste', deck.rev) === false, abertos().slice(nA6).join('|') + ' ' + feitas().slice(nF6).join('|'));
  aperta(idMudo);
  await dorme(600);
  conferir('tecla de mídia de dentro da pasta funciona como qualquer outra', tocadas().slice(nT5).join('|') === 'mudo' && fimDeck().ocupada === 0 && abertos().length === nA6, tocadas().slice(nT5).join('|'));
  aperta(idGiroP);
  await dorme(900);
  conferir('tecla de programa de dentro da pasta chega ao helper só com o caminho guardado no PC', abertos().slice(nA6).join('|') === '--caminho C:\\Teste\\aberto.exe' && fimDeck().ocupada === 0 && fimDeck().aviso === '', abertos().slice(nA6).join('|') + ' ' + JSON.stringify(fimDeck()).slice(0, 160));
  const dkE = new Deck(resolve, apps, midia);
  conferir('a lista com pasta volta igual quando o agente reinicia', dkE.rev === deck.rev && JSON.stringify(dkE.grupos) === JSON.stringify(deck.grupos) && dkE.problema === '' && dkE.proximo === deck.proximo && dkE.teclas().length === 7 && Object.keys(dkE.estado().pastas).join(',') === String(idPasta), dkE.rev + ' ' + dkE.problema);
  const rvP = deck.rev, nMP = doDeck().length;
  const recP = [await admin('deck/gravar', pastasRuins['pasta dentro de pasta']), await admin('deck/gravar', pastasRuins['pasta sem grupos']), await admin('deck/gravar', pastasRuins['sete pastas']), await admin('deck/gravar', umaTecla(tkP('A', [{ nome: 'X', teclas: [{ nome: 'P', acao: 'programa', caminho: 'C:\\Teste\\nao-existe.exe' }] }])))];
  conferir('gravação de pasta com problema é recusada inteira, inclusive programa que não existe dentro de uma pasta', recP.every(r => r.ok === false && typeof r.erro === 'string' && r.erro.length > 5) && /dentro de outra pasta/.test(recP[0].erro) && /Não achei/.test(recP[3].erro) && deck.rev === rvP && doDeck().length === nMP, JSON.stringify(recP).slice(0, 500));
  const arqPasta = path.join(tmp, 'deck-pasta.json');
  fs.writeFileSync(arqPasta, JSON.stringify({ rev: 7, proximo: 2, grupos: [{ nome: 'G', teclas: [{ id: 1, nome: 'Vale', acao: 'app:claude' },
    Object.assign(tkP('Boa', [{ nome: 'X', teclas: [{ id: 1, nome: 'Dentro', acao: 'midia:play' }, { nome: 'Fora', acao: 'cmd:calc' }, tkP('Neta', [gP('Y', 1)])] }]), { id: 3 }),
    tkP('Oca', [{ nome: 'X', teclas: [{ nome: 'Fora', acao: 'cmd:calc' }] }])] }] }));
  const dkMao = new Deck(resolve, apps, midia, { arq: arqPasta }), tMao = dkMao.teclas();
  conferir('arquivo editado à mão com pastas: fica de fora o que não serve (ação inventada, pasta dentro de pasta, pasta que ficou vazia) e ninguém repete número', dkMao.rev === 7 && tMao.map(t => t.nome).join(',') === 'Vale,Boa,Dentro' && new Set(tMao.map(t => t.id)).size === 3 && tMao[0].id === 1 && tMao[1].id === 3 && tMao[2].id > 3 && dkMao.proximo > tMao[2].id && /ficaram de fora/.test(dkMao.problema), JSON.stringify(dkMao.grupos) + ' ' + dkMao.proximo + ' ' + dkMao.problema);


  console.log('\nPáginas do Resolve e Salvar (pela API de scripts do Resolve)');
  {      // escopo próprio: os nomes curtos daqui (m1, nA, gl…) não colidem com os das seções de cima
  const pedidas = () => { try { return fs.readFileSync(chamadasApi, 'utf8').split('\n').filter(Boolean); } catch (e) { return []; } };
  const sitApi = (modo, pagina) => fs.writeFileSync(estadoApi, JSON.stringify({ modo, pagina: pagina || 'edit' }));
  const sitApps = s => fs.writeFileSync(chamadasApps + '.sit', s);
  const acPag = Object.keys(ACOES).filter(id => ACOES[id].tipo === 'pagina'), acFeito = Object.keys(ACOES).filter(id => ACOES[id].tipo === 'feito');
  const lua = fs.readFileSync(path.join(__dirname, 'resolve-api.lua'), 'utf8');
  const tiposPainel = Object.keys(ACOES).map(id => ACOES[id].tipo).filter((v, i, l) => l.indexOf(v) === i).filter(tp => jsPainel.indexOf("'" + tp + "'") < 0);
  // as listas fechadas do script (tabelas "nome = true") têm de ser as mesmas de resolve.js
  const doLua = nome => { const m = new RegExp('local ' + nome + ' = [{]([^}]*)[}]').exec(lua); return m ? m[1].split(',').map(x => x.replace(/= true/, '').trim()).filter(Boolean).sort().join(',') : '?'; };
  conferir('catálogo: uma ação por página do Resolve (a mesma lista em resolve.js e no script) e o Salvar; o painel conhece todos os tipos de tecla',
    acPag.length === 8 && acPag.map(id => ACOES[id].pg).join(',') === PAGINAS.join(',') && doLua('PAGINAS') === PAGINAS.slice().sort().join(',') &&
    acFeito.indexOf('resolve:salvar') >= 0 && ACOES['resolve:salvar'].api === 'salvar' && ['estado', 'pagina', 'salvar'].every(c => lua.indexOf("'" + c + "'") > 0) && tiposPainel.length === 0,
    acPag.join(',') + ' · no script: ' + doLua('PAGINAS') + ' · tipos que o painel não conhece: ' + tiposPainel.join(','));
  const okCss = Object.keys(ABAS).filter(id => cssPainel.indexOf('[data-abas=' + id + '] .tecla.ok') < 0);
  conferir('todo visual das abas desenha a confirmação da tecla ("Salvo")', okCss.length === 0, 'faltam: ' + okCss.join(', '));

  const nP0 = pedidas().length;
  const foraApi = [await resolve.api('renderizar'), await resolve.api('render', 'tudo'), await resolve.api('render-parar', 'x'), await resolve.api('layouts', 'x'), await resolve.api('estado', 'filas'), await resolve.api('layout', '41'), await resolve.api('pagina', 'xyz'), await resolve.api('pagina'), await resolve.api('estado', 'x'), await resolve.api('salvar', '--tudo'), await resolve.api(['estado']), await resolve.api('pagina', ['edit']), await resolve.api('pagina', 'edit color'), await resolve.api('constructor'), await resolve.api()];
  conferir('API: comando ou página fora da lista é recusado antes de chegar ao Resolve', foraApi.every(r => r.ok === false && /fora da lista/.test(r.erro)) && pedidas().length === nP0, JSON.stringify(foraApi) + ' ' + pedidas().slice(nP0).join('|'));
  sitApi('aberto', 'edit');
  const [e1, e2] = await Promise.all([resolve.api('estado'), resolve.api('estado')]);
  conferir('API: "estado" chega ao script só com o comando, o cabeçalho do fuscript é ignorado, o nome com acento volta inteiro e duas leituras juntas andam em fila', e1.ok === true && e1.pagina === 'edit' && e1.projeto === 'Projeto Açaí' && e2.ok === true && pedidas().slice(nP0).join('|') === 'estado|estado', JSON.stringify([e1, e2]) + ' ' + pedidas().slice(nP0).join('|'));
  const nP1 = pedidas().length, nF7 = feitas().length;
  const [m1, m2] = await Promise.all([resolve.definir('dual', 'on'), resolve.api('pagina', 'color')]);
  conferir('API: trocar de página com um comando do menu em andamento é recusado; ler o estado, não', m1.ok === true && m2.ok === false && /em andamento/.test(m2.erro) && pedidas().length === nP1 && feitas().length === nF7 + 1, JSON.stringify([m1.ok, m2]));
  const semFu = new Resolve({ exe: process.execPath, antes: [falso], fuscript: path.join(tmp, 'nao-existe.exe') });
  const rSemFu = await semFu.api('estado');
  conferir('API: sem o fuscript do Resolve, avisa em vez de tentar', rSemFu.ok === false && /fuscript/.test(rSemFu.erro) && semFu.temApi() === false && semFu.disponivel() === true, JSON.stringify(rSemFu));
  sitApi('lento', 'edit');
  const lento = await new Resolve({ exe: process.execPath, antes: [falso], fuscript: process.execPath, antesApi: [falsoApi], prazoApi: 700 }).api('salvar');
  conferir('API: chamada que passa do prazo vira aviso claro', lento.ok === false && /a tempo/.test(lento.erro), JSON.stringify(lento));
  sitApi('lixo', 'edit');
  const lixo = await resolve.api('estado');
  conferir('API: resposta estragada vira erro claro', lixo.ok === false && /não respondeu/.test(lixo.erro), JSON.stringify(lixo));

  // o painel de teste (wd) tinha avisado que o Deck estava na tela: a contagem de quem está olhando é por conexão
  wd.send(JSON.stringify({ t: 'deck-ver', on: true })); wd.send(JSON.stringify({ t: 'deck-ver', on: true }));
  await dorme(1300);
  const vendo1 = deck.vendo;
  wd.send(JSON.stringify({ t: 'deck-ver', on: false })); wd.send(JSON.stringify({ t: 'deck-ver', on: false }));
  await dorme(300);
  const vendo0 = deck.vendo, outro = new WebSocket('ws://127.0.0.1:' + PORTA + '/ws');
  await new Promise(r => outro.on('open', r));
  outro.send(JSON.stringify({ t: 'ola' })); await dorme(200);
  outro.send(JSON.stringify({ t: 'deck-ver', on: true })); await dorme(1300);
  const vendoOutro = deck.vendo;
  outro.close(); await dorme(300);
  conferir('o servidor conta quantos painéis estão com o Deck na tela: um por conexão, e a conexão que cai deixa de contar', vendo1 === 1 && vendo0 === 0 && vendoOutro === 1 && deck.vendo === 0 && deck.vigia === null, [vendo1, vendo0, vendoOutro, deck.vendo].join(','));

  sitApi('aberto', 'edit'); sitApps('');
  const nA7 = abertos().length, nP2 = pedidas().length;
  const gl = await admin('deck/gravar', { grupos: [
    { nome: 'Páginas', teclas: [{ nome: 'Edit', ico: 'pgedit', acao: 'resolve:pg:edit' }, { nome: 'Color', ico: 'pgcolor', acao: 'resolve:pg:color' }, { nome: 'Deliver', ico: 'pgdeliver', acao: 'resolve:pg:deliver' }] },
    { nome: 'Projeto', teclas: [{ nome: 'Salvar', ico: 'salvar', acao: 'resolve:salvar' }, { id: 5, nome: 'Claude', ico: 'claude', acao: 'app:claude' }] }] });
  await dorme(2200);
  const glT = gl.ok ? todasAs(gl.deck.grupos) : [], idDe = nome => (glT.find(t => t.nome === nome) || {}).id, idEdit = idDe('Edit'), idColor = idDe('Color'), idDeliver = idDe('Deliver'), idSalvar = idDe('Salvar');
  const txtL = JSON.stringify(doDeck().filter(d => d.rev === deck.rev));
  conferir('lista com teclas de página e Salvar é gravada e o painel recebe só o desenho, com a página atual acesa', gl.ok === true && soDesenho(fimDeck()) && tk(fimDeck(), idEdit).tipo === 'pagina' && tk(fimDeck(), idSalvar).tipo === 'feito' &&
    tk(fimDeck(), idEdit).lig === true && tk(fimDeck(), idColor).lig === false && tk(fimDeck(), idSalvar).lig === null && fimDeck().resolve === 'aberto' && txtL.indexOf('resolve:') < 0 && txtL.indexOf('acao') < 0 && txtL.indexOf('"pg"') < 0 &&
    pedidas().slice(nP2).join('|') === 'estado' && abertos().slice(nA7).indexOf('resolve --so-ver') >= 0, JSON.stringify(fimDeck()).slice(0, 400) + ' · ' + pedidas().slice(nP2).join('|'));

  let nA = abertos().length, nP = pedidas().length, nM = doDeck().length;
  aperta(idColor);
  await dorme(1300);
  conferir('tecla de página: confere se o Resolve está aberto, pede a página pelo nome curto e a luz muda; com ele já na frente, não chama a janela', abertos().slice(nA).join('|') === 'resolve --so-ver' && pedidas().slice(nP).join('|') === 'pagina color' &&
    doDeck().slice(nM).some(d => d.ocupada === idColor) && fimDeck().ocupada === 0 && tk(fimDeck(), idColor).lig === true && tk(fimDeck(), idEdit).lig === false && fimDeck().aviso === '', abertos().slice(nA).join('|') + ' · ' + pedidas().slice(nP).join('|') + ' · ' + JSON.stringify(fimDeck()).slice(0, 200));
  sitApps('atras'); nA = abertos().length; nP = pedidas().length;
  aperta(idDeliver);
  await dorme(1500);
  conferir('tecla de página com o Resolve atrás de outra janela: troca a página e depois traz o Resolve para a frente', abertos().slice(nA).join('|') === 'resolve --so-ver|resolve' && pedidas().slice(nP).join('|') === 'pagina deliver' && tk(fimDeck(), idDeliver).lig === true && fimDeck().aviso === '', abertos().slice(nA).join('|') + ' · ' + pedidas().slice(nP).join('|'));

  nA = abertos().length; nP = pedidas().length; nM = doDeck().length;
  aperta(idSalvar);
  await dorme(1200);
  const mS = doDeck().slice(nM);
  conferir('Salvar: pede "salvar", a tecla mostra "Salvando…" e depois confirma com "Salvo"; o recado traz o nome do projeto e não é de problema; o Resolve não é chamado para a frente',
    abertos().slice(nA).join('|') === 'resolve --so-ver' && pedidas().slice(nP).join('|') === 'salvar' && mS.some(d => d.ocupada === idSalvar && d.fazendo === 'Salvando…') &&
    mS.some(d => d.ocupada === 0 && d.feito && d.feito.n === idSalvar && d.feito.tx === 'Salvo' && d.avisoBom === true && d.aviso === 'Projeto salvo: Projeto Açaí') && soDesenho(fimDeck()), JSON.stringify(mS).slice(0, 500));
  await dorme(2100);
  conferir('a confirmação some sozinha da tecla', fimDeck().feito === null && fimDeck().ocupada === 0, JSON.stringify(fimDeck().feito));

  sitApi('fechado'); nP = pedidas().length;
  aperta(idEdit);
  await dorme(1200);
  conferir('janela do Resolve na tela mas a API ainda sem atender (ele está carregando): a tecla avisa, o Deck não passa a dizer que ele está fechado e as leituras da página dão um tempo',
    pedidas().slice(nP).join('|') === 'pagina edit' && /não está pronto/.test(fimDeck().aviso) && fimDeck().resolve === 'aberto' && tk(fimDeck(), idEdit).lig === null && deck.semApiAte > Date.now() + 5000, fimDeck().aviso + ' · ' + fimDeck().resolve + ' · ' + pedidas().slice(nP).join('|'));
  nP = pedidas().length;
  await deck.lerPagina();
  conferir('enquanto esse tempo não passa, a releitura da página não chama a API', pedidas().length === nP, pedidas().slice(nP).join('|'));
  deck.semApiAte = 0; sitApi('aberto', 'deliver');

  sitApps('fechado'); nA = abertos().length; nP = pedidas().length;
  aperta(idColor);
  await dorme(900);
  conferir('Resolve fechado: a tecla de página avisa na hora e a API nem é chamada (ela levaria 8 s para desistir)', pedidas().length === nP && abertos().slice(nA).join('|') === 'resolve --so-ver' && fimDeck().aviso === 'O Resolve está fechado.' && fimDeck().avisoBom === false && fimDeck().resolve === 'fechado' && tk(fimDeck(), idDeliver).lig === null, pedidas().slice(nP).join('|') + ' · ' + JSON.stringify(fimDeck()).slice(0, 200));
  sitApps('gerente'); nP = pedidas().length;
  aperta(idSalvar);
  await dorme(900);
  const noGerente = fimDeck();
  aperta(idEdit);
  await dorme(900);
  conferir('gerenciador de projetos: Salvar e página são recusados sem chegar à API (salvar abriria uma janela; trocar de página, um projeto vazio)', pedidas().length === nP && noGerente.aviso === 'Abra um projeto no Resolve primeiro.' && noGerente.resolve === 'gerente' && noGerente.feito === null && fimDeck().aviso === 'Abra um projeto no Resolve primeiro.', pedidas().slice(nP).join('|') + ' · ' + JSON.stringify(noGerente).slice(0, 200));
  sitApps(''); sitApi('gerente'); nP = pedidas().length;
  aperta(idSalvar);
  await dorme(1200);
  conferir('janela do projeto na tela mas a API sem página atual (uma janela aberta por cima): o script recusa e o aviso diz onde olhar', pedidas().slice(nP).join('|') === 'salvar' && /janela aberta/.test(fimDeck().aviso) && fimDeck().feito === null, pedidas().slice(nP).join('|') + ' · ' + fimDeck().aviso);
  sitApi('semnome', 'cut'); nP = pedidas().length;
  aperta(idSalvar);
  await dorme(1200);
  conferir('projeto ainda sem nome: o Salvar é recusado com o motivo, sem confirmação', pedidas().slice(nP).join('|') === 'salvar' && /sem nome/.test(fimDeck().aviso) && fimDeck().feito === null && fimDeck().avisoBom === false, fimDeck().aviso);

  // a releitura da página, numa instância à parte (a do servidor não tem ninguém olhando agora)
  sitApi('aberto', 'fusion'); sitApps('atras');
  const arqVigia = path.join(tmp, 'deck-vigia.json');
  fs.writeFileSync(arqVigia, JSON.stringify({ rev: 3, grupos: [{ nome: 'P', teclas: [{ id: 1, nome: 'Fusion', acao: 'resolve:pg:fusion' }, { id: 2, nome: 'Salvar', acao: 'resolve:salvar' }] }] }));
  const dkV = new Deck(resolve, apps, midia, { arq: arqVigia, vigiaMs: 300, privado: () => true }), nF8 = feitas().length;
  let avisos = 0; dkV.on('estado', () => avisos++);
  const paradaAntes = dkV.vigia === null;
  dkV.assistir(1);
  await dorme(1500);
  const lidaFusion = dkV.pagina, luzFusion = tk(dkV.estado(), 1).lig, avisos1 = avisos;
  sitApi('aberto', 'color');
  await dorme(1300);
  const lidaColor = dkV.pagina, luzColor = tk(dkV.estado(), 1).lig;
  conferir('com o Deck na tela a página do Resolve é relida: a luz acompanha quem troca de página no próprio Resolve, sem abrir menu e avisando o painel só quando muda', paradaAntes && dkV.vigia !== null && lidaFusion === 'fusion' && luzFusion === true && lidaColor === 'color' && luzColor === false && avisos1 === 1 && avisos === 2 && feitas().length === nF8 && dkV.estado().resolve === 'aberto', [lidaFusion, luzFusion, lidaColor, luzColor, avisos1, avisos].join(','));
  await dkV.apertar(2, 'teste', dkV.rev);
  conferir('com a privacidade ligada o nome do projeto não vai para o painel', dkV.estado().aviso === 'Projeto salvo' && dkV.estado().feito && dkV.estado().feito.tx === 'Salvo', dkV.estado().aviso);
  dkV.assistir(-1);
  await dorme(500);
  const nP3 = pedidas().length;
  await dorme(900);
  const dkSemPag = new Deck(resolve, apps, midia, { arq: path.join(tmp, 'nao-existe-deck.json'), vigiaMs: 300 });
  dkSemPag.assistir(1);
  conferir('a releitura para quando ninguém mais está com o Deck na tela, e nem começa se a lista não tem tecla de página', dkV.vigia === null && dkV.vendo === 0 && pedidas().length === nP3 && dkSemPag.vigia === null && dkSemPag.vendo === 1, pedidas().slice(nP3).join('|'));
  const dkSemApi = new Deck(semFu, apps, midia, { arq: arqVigia });
  const apertouSemApi = await dkSemApi.apertar(1, 'teste', dkSemApi.rev);
  conferir('sem o fuscript o Deck continua disponível e a tecla de página só avisa', dkSemApi.estado().disponivel === true && apertouSemApi === true && /fuscript/.test(dkSemApi.estado().aviso) && dkSemApi.vigia === null, dkSemApi.estado().aviso);
  }

  console.log('\nMarcador, cópia da timeline e quadro (lote 2)');
  {      // escopo próprio, como a seção de cima
  const pedidas = () => { try { return fs.readFileSync(chamadasApi, 'utf8').split('\n').filter(Boolean); } catch (e) { return []; } };
  const sitApi = (modo, pagina) => fs.writeFileSync(estadoApi, JSON.stringify({ modo, pagina: pagina || 'edit' }));
  const sitApps = s => fs.writeFileSync(chamadasApps + '.sit', s);
  const sitMenu = s => fs.writeFileSync(chamadas + '.sit', s);
  const lua = fs.readFileSync(path.join(__dirname, 'resolve-api.lua'), 'utf8'), cs = fs.readFileSync(path.join(__dirname, 'resolve-menu.cs'), 'utf8');
  const doLua = nome => { const m = new RegExp('local ' + nome + ' = [{]([^}]*)[}]').exec(lua); return m ? m[1].split(',').map(x => x.replace(/= true/, '').trim()).filter(Boolean).sort().join(',') : '?'; };
  const acMarca = Object.keys(ACOES).filter(id => ACOES[id].marca), coresCs = (/string\[\] CORES = [{]([^}]*)[}]/.exec(cs) || ['', ''])[1].split(',').map(x => x.replace(/"/g, '').trim()).filter(Boolean);
  const novas = ['resolve:copia', 'resolve:versao', 'resolve:quadro:png', 'resolve:quadro:jpg'].concat(acMarca);
  const semCurto = novas.concat(['resolve:salvar']).reduce((l, id) => l.concat([ACOES[id].fazendo, ACOES[id].feito]), []).filter((v, i, l) => v && l.indexOf(v) === i && v.length > 8 && jsPainel.indexOf("'" + v + "':") < 0);
  const defL2 = deck.definicao();
  conferir('catálogo do lote 2: oito marcadores (as mesmas cores em resolve.js e no helper do menu), duas cópias e dois quadros (as mesmas listas no script), todos do tipo "feito", com etiqueta curta no painel e nos grupos certos do controle',
    acMarca.length === 8 && acMarca.map(id => ACOES[id].marca).join(',') === Object.keys(CORES).join(',') && Object.keys(CORES).map(k => CORES[k]).join(',') === coresCs.join(',') &&
    doLua('COPIAS') === COPIAS.slice().sort().join(',') && doLua('FORMATOS') === FORMATOS.slice().sort().join(',') && novas.every(id => ACOES[id] && ACOES[id].tipo === 'feito' && ACOES[id].fazendo && ACOES[id].feito) &&
    ACOES['resolve:copia'].alvo === 'seguranca' && ACOES['resolve:versao'].alvo === 'versao' && ACOES['resolve:quadro:png'].quadro === 'png' && ACOES['resolve:quadro:jpg'].quadro === 'jpg' && semCurto.length === 0 &&
    defL2.acoes.filter(a => a.grupo === 'Resolve · marcador').length === 8 && defL2.acoes.filter(a => a.grupo === 'Resolve · timeline').length === 4 && defL2.icones.marcablue === 'Marcador azul' && defL2.icones.quadro === 'Quadro',
    acMarca.join(',') + ' · helper: ' + coresCs.join(',') + ' · script: ' + doLua('COPIAS') + ' / ' + doLua('FORMATOS') + ' · sem forma curta: ' + semCurto.join(','));
  const nmL2 = normalizar({ grupos: [{ nome: 'M', teclas: [{ nome: 'Azul', ico: 'marcablue', acao: 'resolve:marca:blue' }, { nome: 'Laranja', acao: 'resolve:marca:orange' }, { nome: 'GIF', acao: 'resolve:quadro:gif' }] }] });
  conferir('lista do Deck: tecla de marcador entra com o ícone da cor; cor ou formato que não existe é ação fora da lista', nmL2.grupos.length === 1 && nmL2.grupos[0].teclas.length === 1 && nmL2.grupos[0].teclas[0].ico === 'marcablue' && nmL2.erros.length === 2 && nmL2.erros.every(x => /fora da lista/.test(x)), JSON.stringify(nmL2));

  const boas = ['F:\\Quadros', '"f:\\Trabalho\\quadros do resolve\\"', 'F:/Trabalho/x/', 'D:\\Vídeos\\Ação'];
  const ruins = ['', 'F:', 'F:\\', '\\\\servidor\\pasta', 'F:\\a\\..\\b', 'F:\\a.', 'F:\\con\\x', 'F:\\a:b', 'F:\\a*b', 'relativa\\x', 'F:\\' + 'x'.repeat(130), 'F:\\ a', 5, null, ['F:\\x'], 'F:\\a\\\\b', 'F:\\NUL.txt'];
  conferir('pasta dos quadros: só caminho completo de pasta num disco do PC (sem rede, sem "..", sem nome que o Windows recusa); o que não serve cai na pasta padrão',
    boas.map(pastaValida).join('|') === 'F:\\Quadros|F:\\Trabalho\\quadros do resolve|F:\\Trabalho\\x|D:\\Vídeos\\Ação' && ruins.every(p => pastaValida(p) === '') && pastaQuadros({ pastaQuadros: 'lixo' }) === QUADROS_PADRAO &&
    pastaQuadros({}) === QUADROS_PADRAO && pastaQuadros({ pastaQuadros: 'F:\\Quadros' }) === 'F:\\Quadros' && QUADROS_PADRAO === path.join(tmp, 'quadros'),
    boas.map(pastaValida).join('|') + ' · passaram: ' + ruins.filter(p => pastaValida(p) !== '').join('|') + ' · padrão: ' + QUADROS_PADRAO);

  // o ajuste, pelo controle do PC
  const pastaQ = path.join(tmp, 'quadros é aqui'), stQ0 = await lerEstado(), nMsgQ = dMsgs.length;
  const rQ1 = await admin('config', { pastaQuadros: 'lixo' }), rQ2 = await admin('config', { pastaQuadros: '\\\\servidor\\quadros' }), rQ3 = await admin('config', { pastaQuadros: ['F:\\x'] }), antesQ = cfg.pastaQuadros;
  const rQ4 = await admin('config', { pastaQuadros: '"' + pastaQ + '\\"' }), stQ1 = await lerEstado(), criouQ = fs.existsSync(pastaQ), noArqQ = JSON.parse(fs.readFileSync(path.join(tmp, 'config.json'), 'utf8')).pastaQuadros;
  wd.send(JSON.stringify({ t: 'config', pastaQuadros: 'F:\\x' })); wd.send(JSON.stringify({ t: 'cfg', cfg: { pastaQuadros: 'F:\\x' } }));
  await dorme(300);
  const doCelular = cfg.pastaQuadros, txtQ = JSON.stringify(dMsgs.slice(nMsgQ));
  conferir('controle: a pasta dos quadros começa na padrão; caminho que não serve é recusado com o motivo e nada muda; caminho bom é gravado e a pasta é criada na hora',
    stQ0.quadros && stQ0.quadros.pasta === QUADROS_PADRAO && stQ0.quadros.padrao === QUADROS_PADRAO && stQ0.cfg.pastaQuadros === '' && [rQ1, rQ2, rQ3].every(r => r.ok === false && /Pasta dos quadros/.test(r.erro)) && antesQ === '' &&
    rQ4.ok === true && stQ1.quadros.pasta === pastaQ && criouQ && noArqQ === pastaQ, JSON.stringify([rQ1, rQ2, rQ3, rQ4]) + ' ' + antesQ + ' ' + JSON.stringify(stQ1.quadros));
  conferir('a pasta dos quadros não vai para o celular e ele não tem como trocá-la', doCelular === pastaQ && txtQ.indexOf('é aqui') < 0 && txtQ.indexOf('pastaQuadros') < 0 && txtQ.indexOf('quadros') < 0 && !('pastaQuadros' in srv.cfgPainel()), doCelular + ' ' + txtQ.slice(0, 300));
  const rQ5 = await admin('config', { pastaQuadros: QUADROS_PADRAO }), guardouPadrao = cfg.pastaQuadros;
  await admin('config', { pastaQuadros: pastaQ });
  const rQ6 = await admin('config', { pastaQuadros: '  ' }), stQ2 = await lerEstado();
  conferir('em branco (ou a própria pasta padrão) volta à padrão', rQ5.ok === true && guardouPadrao === '' && rQ6.ok === true && cfg.pastaQuadros === '' && stQ2.quadros.pasta === QUADROS_PADRAO, guardouPadrao + ' ' + cfg.pastaQuadros);

  // resolve.js: listas fechadas, marcador pelo helper, quadro com a pasta conferida
  let nF = feitas().length, nP = pedidas().length;
  const foraM = [await resolve.marcar('orange'), await resolve.marcar('Blue'), await resolve.marcar(), await resolve.marcar('constructor'), await resolve.marcar(['blue']), await resolve.marcar('blue red')];
  const foraA = [await resolve.api('copia'), await resolve.api('copia', 'outra'), await resolve.api('copia', ['versao']), await resolve.api('quadro', 'png'), await resolve.quadro('gif', pastaQ), await resolve.quadro(),
    await resolve.quadro('png', 'lixo'), await resolve.quadro('png', '\\\\servidor\\quadros'), await resolve.quadro('png', pastaQ + '\\..\\fora'), await resolve.quadro('jpg')];
  conferir('cor, cópia, formato ou pasta fora do combinado são recusados antes de chegar ao Resolve', foraM.every(r => r.ok === false && /fora da lista/.test(r.erro)) && foraA.slice(0, 6).every(r => r.ok === false && /fora da lista/.test(r.erro)) &&
    foraA.slice(6).every(r => r.ok === false && /pasta dos quadros/.test(r.erro)) && feitas().length === nF && pedidas().length === nP, JSON.stringify(foraM.concat(foraA)).slice(0, 600) + ' ' + feitas().slice(nF).join('|') + ' ' + pedidas().slice(nP).join('|'));
  const mFu = await resolve.marcar('fuchsia');
  conferir('marcador: chega ao helper só o comando e o nome da cor como está no menu do Resolve', mFu.ok === true && feitas().slice(nF).join('|') === 'marcar Fuchsia', JSON.stringify(mFu) + ' ' + feitas().slice(nF).join('|'));
  sitApi('aberto', 'color'); nP = pedidas().length;
  const subQ = path.join(pastaQ, 'sub'), q1 = await resolve.quadro('png', subQ), q2 = await resolve.quadro('jpg', subQ), pedQ = pedidas().slice(nP), hexQ = Buffer.from(subQ, 'utf8').toString('hex');
  const carimbos = [resolve.carimbo(), resolve.carimbo(), resolve.carimbo()];
  conferir('quadro: a pasta é criada se faltar; o script recebe o formato, a pasta em hexadecimal e um carimbo que não se repete; a resposta só vale com o arquivo no disco',
    q1.ok === true && q1.bytes > 0 && /\.png$/.test(q1.arquivo) && fs.existsSync(path.join(subQ, q1.arquivo)) && q2.ok === true && /\.jpg$/.test(q2.arquivo) && fs.existsSync(path.join(subQ, q2.arquivo)) && q1.arquivo !== q2.arquivo.replace(/jpg$/, 'png') &&
    pedQ.length === 2 && new RegExp('^quadro png ' + hexQ + ' \\d{8}-\\d{6}(-\\d\\d?)?$').test(pedQ[0]) && new RegExp('^quadro jpg ' + hexQ + ' ').test(pedQ[1]) && new Set(carimbos).size === 3 && carimbos.every(c => /^\d{8}-\d{6}(-\d\d?)?$/.test(c)) &&
    resolve.ultimo.comando === 'quadro jpg', JSON.stringify([q1, q2]) + ' ' + pedQ.join('|') + ' ' + carimbos.join(','));
  sitApi('semarquivo', 'edit'); const qSem = await resolve.quadro('png', pastaQ);
  sitApi('nomeruim', 'edit'); const qRuim = await resolve.quadro('png', pastaQ);
  sitApi('aberto', 'fusion'); const qFu = await resolve.quadro('png', pastaQ);
  sitApi('semtl', 'edit'); const qTl = await resolve.quadro('png', pastaQ), cTl = await resolve.api('copia', 'versao');
  conferir('quadro que o Resolve diz ter exportado mas não aparece no disco (ou vem com nome que não é só um nome) não é confirmado; página sem quadro e projeto sem timeline voltam com o motivo',
    qSem.ok === false && /não apareceu/.test(qSem.erro) && qRuim.ok === false && /não apareceu/.test(qRuim.erro) && !fs.existsSync(path.join(tmp, 'fora.png')) && qFu.ok === false && /não exporta o quadro/.test(qFu.erro) &&
    qTl.ok === false && /timeline/.test(qTl.erro) && cTl.ok === false && /timeline/.test(cTl.erro) && resolve.ocupado === false, JSON.stringify([qSem, qRuim, qFu, qTl, cTl]).slice(0, 700));

  // prova de vida: o Resolve com a timeline tocando não responde à API
  const rT = new Resolve({ exe: process.execPath, antes: [falso], fuscript: process.execPath, antesApi: [falsoApi], prova: 500, prazoApi: 1200, prazoCopia: 5000 });
  sitApi('tocando', 'edit');
  const t0 = Date.now(), toc = await rT.api('salvar'), dtToc = Date.now() - t0, tocLe = await rT.api('estado');
  conferir('Resolve tocando: sem sinal de vida do script a chamada é encerrada logo e a resposta diz o motivo, em vez de esperar o prazo inteiro',
    toc.ok === false && toc.motivo === 'sem-prova' && toc.erro === OCUPADO && dtToc < 1150 && tocLe.ok === false && tocLe.motivo === 'sem-prova' && rT.ocupado === false, JSON.stringify([toc, tocLe]) + ' ' + dtToc + ' ms');
  sitApi('lento', 'edit');
  const lentoS = await rT.api('salvar'), lentoC = await rT.api('copia', 'versao');
  conferir('com sinal de vida vale o prazo inteiro, e a cópia tem um prazo maior do que o resto', lentoS.ok === false && /a tempo/.test(lentoS.erro) && lentoS.motivo === undefined && lentoC.ok === true && lentoC.copia === 'Filme v12', JSON.stringify([lentoS, lentoC]));

  // as teclas, numa instância à parte do Deck
  const arq2 = path.join(tmp, 'deck-lote2.json');
  fs.writeFileSync(arq2, JSON.stringify({ rev: 4, grupos: [
    { nome: 'Marca', teclas: [{ id: 1, nome: 'Azul', acao: 'resolve:marca:blue' }, { id: 2, nome: 'Vermelho', acao: 'resolve:marca:red' }] },
    { nome: 'Timeline', teclas: [{ id: 3, nome: 'Cópia', acao: 'resolve:copia' }, { id: 4, nome: 'Nova versão', acao: 'resolve:versao' }, { id: 5, nome: 'Quadro PNG', acao: 'resolve:quadro:png' }, { id: 6, nome: 'Quadro JPG', acao: 'resolve:quadro:jpg' }] },
    { nome: 'Projeto', teclas: [{ id: 7, nome: 'Salvar', acao: 'resolve:salvar' }, { id: 8, nome: 'Edit', acao: 'resolve:pg:edit' }] }] }));
  let priv = false;
  const dk2 = new Deck(rT, apps, midia, { arq: arq2, privado: () => priv, pastaQuadros: () => pastaQ }), vistos = [];
  dk2.on('estado', e => vistos.push(e));
  // aperta uma tecla e devolve o que o painel recebeu durante e depois
  const ap = async n => { await dorme(450); const de = vistos.length, foi = await dk2.apertar(n, 'teste', dk2.rev); return { foi, ms: vistos.slice(de), fim: dk2.estado() }; };
  conferir('as teclas novas chegam ao painel só como desenho: tipo "feito", ícone da ação, sem luz', dk2.problema === '' && soDesenho(dk2.estado()) && tk(dk2.estado(), 1).ico === 'marcablue' && tk(dk2.estado(), 2).ico === 'marcared' && tk(dk2.estado(), 3).ico === 'copia' &&
    tk(dk2.estado(), 4).ico === 'versao' && tk(dk2.estado(), 5).ico === 'quadro' && [1, 2, 3, 4, 5, 6].every(n => tk(dk2.estado(), n).tipo === 'feito' && tk(dk2.estado(), n).lig === null), dk2.problema + ' ' + JSON.stringify(dk2.estado().grupos).slice(0, 300));

  sitApi('aberto', 'edit'); sitApps(''); sitMenu('');
  nF = feitas().length; nP = pedidas().length; let nA = abertos().length;
  const k1 = await ap(1);
  conferir('tecla de marcador: vai pelo menu (helper), sem chamar a API nem conferir janela; mostra "Marcando…" e confirma com "Marcado" e o recado da cor',
    k1.foi === true && feitas().slice(nF).join('|') === 'marcar Blue' && pedidas().length === nP && abertos().length === nA && k1.ms.some(d => d.ocupada === 1 && d.fazendo === 'Marcando…') && k1.fim.feito && k1.fim.feito.n === 1 &&
    k1.fim.feito.tx === 'Marcado' && k1.fim.aviso === 'Marcador azul' && k1.fim.avisoBom === true && dk2.chaves.dual === null && soDesenho(k1.fim), feitas().slice(nF).join('|') + ' ' + JSON.stringify(k1.fim).slice(0, 300));
  sitMenu('semitem'); const k1b = await ap(2);
  sitMenu('gerente'); const k1c = await ap(1);
  sitMenu('fechado'); const k1d = await ap(1);
  sitMenu('');
  conferir('marcador em página sem o item, no gerenciador de projetos e com o Resolve fechado: avisa o motivo e não confirma', k1b.fim.aviso === 'Nesta página o Resolve não cria marcador.' && k1b.fim.feito === null && k1b.fim.avisoBom === false &&
    k1c.fim.aviso === 'Abra um projeto no Resolve primeiro.' && k1c.fim.resolve === 'gerente' && k1c.fim.feito === null && k1d.fim.aviso === 'O Resolve está fechado.' && k1d.fim.resolve === 'fechado', [k1b.fim.aviso, k1c.fim.aviso, k1c.fim.resolve, k1d.fim.aviso, k1d.fim.resolve].join(' · '));

  nP = pedidas().length; nF = feitas().length; nA = abertos().length;
  const k3 = await ap(3), k4 = await ap(4);
  conferir('Cópia e Nova versão: pedem "copia seguranca" e "copia versao", confirmam com "Copiada" e "Criada" e o recado traz o nome que a cópia ganhou; o Resolve não é chamado para a frente',
    pedidas().slice(nP).join('|') === 'copia seguranca|copia versao' && feitas().length === nF && abertos().slice(nA).join('|') === 'resolve --so-ver|resolve --so-ver' && k3.ms.some(d => d.ocupada === 3 && d.fazendo === 'Copiando…') &&
    k3.fim.feito && k3.fim.feito.tx === 'Copiada' && k3.fim.aviso === 'Cópia: Filme v11 (cópia 09-12 12h00)' && k3.fim.avisoBom === true && k3.fim.resolve === 'aberto' && k4.fim.feito && k4.fim.feito.tx === 'Criada' && k4.fim.aviso === 'Nova versão: Filme v12',
    pedidas().slice(nP).join('|') + ' · ' + abertos().slice(nA).join('|') + ' · ' + k3.fim.aviso + ' · ' + k4.fim.aviso);
  sitApi('naovolta', 'edit'); const k3b = await ap(3);
  sitApi('semtl', 'edit'); const k3c = await ap(3);
  conferir('cópia de segurança que não voltou para a original: a tecla confirma a cópia, mas o recado avisa como problema; sem timeline aberta, só o motivo',
    k3b.fim.feito && k3b.fim.feito.tx === 'Copiada' && /ficou nela/.test(k3b.fim.aviso) && k3b.fim.avisoBom === false && k3c.fim.feito === null && k3c.fim.aviso === 'Abra uma timeline no Resolve primeiro.', k3b.fim.aviso + ' · ' + k3c.fim.aviso);

  sitApi('aberto', 'cut'); nP = pedidas().length;
  const antesArq = fs.readdirSync(pastaQ).length, k5 = await ap(5), k6 = await ap(6), novosArq = fs.readdirSync(pastaQ).filter(x => /^Projeto Açaí - Filme v11 - 01000310 - \d{8}-\d{6}(-\d\d?)?\.(png|jpg)$/.test(x)), txtK = JSON.stringify(k5.ms.concat(k6.ms));
  conferir('Quadro PNG e Quadro JPG: gravam na pasta dos ajustes, confirmam com "Exportado" e o recado diz o formato e o timecode; nem a pasta nem o nome do arquivo vão para o painel',
    pedidas().slice(nP).length === 2 && k5.ms.some(d => d.ocupada === 5 && d.fazendo === 'Exportando…') && k5.fim.feito && k5.fim.feito.tx === 'Exportado' && k5.fim.aviso === 'Quadro PNG de 01:00:03:10 exportado' && k5.fim.avisoBom === true &&
    k6.fim.aviso === 'Quadro JPG de 01:00:03:10 exportado' && novosArq.length >= 2 && novosArq.some(x => /png$/.test(x)) && novosArq.some(x => /jpg$/.test(x)) && fs.readdirSync(pastaQ).length >= antesArq + 2 && txtK.indexOf('é aqui') < 0 && txtK.indexOf('.png') < 0 && txtK.indexOf('01000310') < 0,
    k5.fim.aviso + ' · ' + k6.fim.aviso + ' · ' + novosArq.join(', '));
  sitApi('aberto', 'fusion'); const k5b = await ap(5);
  sitApi('semarquivo', 'edit'); const k5c = await ap(6);
  conferir('quadro em página que não exporta e quadro que não apareceu no disco: a tecla avisa e não confirma', /não exporta o quadro/.test(k5b.fim.aviso) && k5b.fim.feito === null && k5b.fim.avisoBom === false && /não apareceu/.test(k5c.fim.aviso) && k5c.fim.feito === null, k5b.fim.aviso + ' · ' + k5c.fim.aviso);

  priv = true; sitApi('aberto', 'edit');
  const p3 = await ap(3), p4 = await ap(4), p5 = await ap(5), p1 = await ap(1);
  priv = false;
  conferir('com a privacidade ligada os recados não trazem nome de timeline nem timecode', p3.fim.aviso === 'Cópia criada' && p4.fim.aviso === 'Nova versão criada' && p5.fim.aviso === 'Quadro exportado' && p1.fim.aviso === 'Marcador azul' && p5.fim.feito && p5.fim.feito.tx === 'Exportado', [p3.fim.aviso, p4.fim.aviso, p5.fim.aviso, p1.fim.aviso].join(' · '));

  sitApi('tocando', 'edit'); nP = pedidas().length; dk2.semApiAte = 0;
  const luzAntes = tk(dk2.estado(), 8).lig, k7 = await ap(7), nP7 = pedidas().length;
  await dk2.lerPagina();
  const semLer = pedidas().length === nP7, k1t = await ap(1);
  conferir('Resolve tocando: Salvar desiste logo e diz que ele está tocando ou ocupado; a luz da página fica como estava e a releitura descansa; o marcador continua funcionando',
    k7.fim.aviso === OCUPADO && k7.fim.avisoBom === false && k7.fim.feito === null && luzAntes === true && tk(k7.fim, 8).lig === true && k7.fim.resolve === 'aberto' && dk2.semApiAte > Date.now() + 5000 && semLer &&
    pedidas().slice(nP).join('|') === 'salvar' && k1t.fim.feito && k1t.fim.feito.tx === 'Marcado' && k1t.fim.aviso === 'Marcador azul', k7.fim.aviso + ' · luz ' + luzAntes + '/' + tk(k7.fim, 8).lig + ' · ' + pedidas().slice(nP).join('|') + ' · ' + k1t.fim.aviso);
  await dorme(450); dk2.semApiAte = 0; nP = pedidas().length;
  const leitura = dk2.lerPagina(), foi8 = await dk2.apertar(3, 'teste', dk2.rev);
  await leitura;
  conferir('tecla apertada com uma leitura da página em andamento que deu com o Resolve tocando: avisa logo, sem pendurar outra chamada', foi8 === true && dk2.estado().aviso === OCUPADO && dk2.estado().feito === null && pedidas().slice(nP).join('|') === 'estado', dk2.estado().aviso + ' · ' + pedidas().slice(nP).join('|'));

  // lista com chave e marcador: antes de abrir o menu das chaves, a pergunta à API (com o Resolve tocando, o menu levaria uns 6 s)
  const arqD4 = path.join(tmp, 'deck-chave-marca.json');
  fs.writeFileSync(arqD4, JSON.stringify({ rev: 2, grupos: [{ nome: 'C', teclas: [{ id: 1, nome: 'Clean Feed', acao: 'resolve:cleanfeed' }, { id: 2, nome: 'Azul', acao: 'resolve:marca:blue' }] }] }));
  const dkD4 = new Deck(rT, apps, midia, { arq: arqD4 }), ateD4 = async (f, ms) => { const t0 = Date.now(); while (!f() && Date.now() - t0 < ms) await dorme(15); return !!f(); };
  sitApi('aberto', 'edit'); sitApps(''); sitMenu(''); nP = pedidas().length; nF = feitas().length;
  await dkD4.ler();
  const luzD4 = tk(dkD4.estado(), 1).lig, paradoD4 = pedidas().slice(nP).join('|') + ' / ' + feitas().slice(nF).join('|') + ' / ' + luzD4 + ' / ' + (dkD4.lidoEm > 0);
  conferir('Deck com chaves aberto com o Resolve parado e na frente: a API é perguntada, responde, e só então o menu das chaves é lido', paradoD4 === 'estado / estado --voltar / false / true', paradoD4);
  sitApi('tocando', 'edit'); dkD4.lidoEm = 0; nP = pedidas().length; nF = feitas().length;
  const lendoD4 = dkD4.ler();
  const perguntouD4 = await ateD4(() => pedidas().length > nP, 5000), livreD4 = dkD4.lendo === false;      // a pergunta à API está no ar e não segura as teclas
  const teclaD4 = await dkD4.apertar(2, 'teste', dkD4.rev), marcouD4 = feitas().slice(nF).join('|');
  await lendoD4;
  conferir('Deck com chaves aberto com o Resolve tocando: a pergunta à API não segura as teclas (o marcador sai na hora); sem sinal de vida o menu não é aberto, as luzes ficam como estavam e a próxima abertura tenta de novo',
    perguntouD4 && livreD4 && teclaD4 === true && marcouD4 === 'marcar Blue' && feitas().slice(nF).join('|') === 'marcar Blue' && pedidas().slice(nP).join('|') === 'estado' && tk(dkD4.estado(), 1).lig === luzD4 && dkD4.lidoEm === 0 &&
    !!dkD4.estado().feito && dkD4.estado().feito.tx === 'Marcado' && dkD4.abrindo === false, [perguntouD4, livreD4, teclaD4].join(' ') + ' / ' + feitas().slice(nF).join('|') + ' / ' + pedidas().slice(nP).join('|') + ' / luz ' + tk(dkD4.estado(), 1).lig + ' / lidoEm ' + dkD4.lidoEm);
  await dorme(450); nP = pedidas().length; nF = feitas().length;
  await dkD4.ler();
  conferir('aberto de novo ainda tocando: pergunta outra vez à API (uma por abertura) e de novo não abre o menu', pedidas().slice(nP).join('|') === 'estado' && feitas().length === nF && dkD4.lidoEm === 0, pedidas().slice(nP).join('|') + ' / ' + feitas().slice(nF).join('|'));

  const arq3 = path.join(tmp, 'deck-so-marca.json');
  fs.writeFileSync(arq3, JSON.stringify({ rev: 2, grupos: [{ nome: 'M', teclas: [{ id: 1, nome: 'Verde', acao: 'resolve:marca:green' }, { id: 2, nome: 'Tocar', acao: 'midia:play' }] }] }));
  const dk3 = new Deck(rT, apps, midia, { arq: arq3, vigiaMs: 300 });
  sitApi('aberto', 'edit'); nP = pedidas().length; nF = feitas().length;
  dk3.assistir(1); await dk3.ler(); await dorme(700);
  conferir('lista só com marcadores: abrir o Deck não chama a API nem abre menu, e a releitura da página nem começa', pedidas().length === nP && feitas().length === nF && dk3.vigia === null, pedidas().slice(nP).join('|') + ' ' + feitas().slice(nF).join('|'));
  dk3.assistir(-1);

  /* ---------- lote 3: render com andamento, parar com segundo toque e layout ---------- */
  {
  console.log('\nDeck: render, parar e layout (lote 3)');
  const { RENDENDO, A_RENDERIZAR, MAX_LAYOUT, nomeLayout } = require('./resolve');
  const sitRender = (fila, rend, layouts, pagina) => fs.writeFileSync(estadoApi, JSON.stringify({ modo: 'aberto', pagina: pagina || 'deliver', rend: !!rend, fila: fila || [], layouts: layouts || [] }));
  const lerSit = () => JSON.parse(fs.readFileSync(estadoApi, 'utf8')), porSit = o => fs.writeFileSync(estadoApi, JSON.stringify(o));
  const job = (id, st, pct, falta, ms) => ({ id, nome: 'Job ' + id.slice(1), tl: 'Filme v1' + id.slice(1), st, pct: pct || 0, falta: falta || 0, ms: ms || 0 });
  const hex = t => Buffer.from(t, 'utf8').toString('hex');
  const ate = async (f, ms) => { const t0 = Date.now(); while (!f() && Date.now() - t0 < ms) await dorme(20); return !!f(); };
  let qP, qF;

  // o script e os limites
  const luaCod = lua.split('\n').map(l => l.replace(/--.*$/, '')).join('\n'), inicios = luaCod.match(/StartRendering\([^)]*\)/g) || [];
  conferir('script: o render só começa com a lista dos itens escolhidos (nunca a fila inteira), a exportação rápida não é usada, e os estados que a tecla manda e o tamanho do nome do layout são os mesmos nos dois lados',
    inicios.length === 1 && inicios[0] === 'StartRendering(ids)' && luaCod.indexOf('QuickExport') < 0 && doLua('A_RENDERIZAR') === A_RENDERIZAR.slice().sort().join(',') && A_RENDERIZAR.join(',') === 'Ready,Cancelled' &&
    /local MAX_LAYOUT = 60\b/.test(lua) && MAX_LAYOUT === 60 && DECK_LIMITE.layout === 60, inicios.join(' ') + ' · ' + doLua('A_RENDERIZAR'));

  sitRender([job('j1', 'Complete', 100, 0, 5000), job('j2', 'Ready')], false, ['Edição Açaí', 'Cor']); sitApps(''); sitMenu('');
  qP = pedidas().length;
  const eF = await resolve.api('estado', 'fila'), eL = await resolve.api('layouts'), eLay = await resolve.layout('Edição Açaí'), eLay2 = await resolve.layout('Não tem'), pedA = pedidas().slice(qP).join('|');
  const ruins = [await resolve.layout(''), await resolve.layout('x'.repeat(61)), await resolve.layout(null), await resolve.layout('   ')];
  conferir('API: "estado fila" traz a fila, "layouts" os nomes, e o nome do layout vai ao script em hexadecimal (acento inteiro); nome vazio ou comprido demais nem chega ao script',
    eF.ok === true && eF.rend === false && Array.isArray(eF.fila) && eF.fila.length === 2 && eL.ok === true && eL.layouts.join('|') === 'Edição Açaí|Cor' && eLay.ok === true && eLay2.ok === false && eLay2.motivo === 'sem-layout' &&
    pedA === 'estado fila|layouts|layout ' + hex('Edição Açaí') + '|layout ' + hex('Não tem') && ruins.every(r => r.ok === false && /nome do layout/.test(r.erro)) && pedidas().slice(qP).join('|') === pedA &&
    nomeLayout('  Meu layout \n') === 'Meu layout' && nomeLayout('é'.repeat(31)) === '' && nomeLayout('é'.repeat(30)).length === 30, pedidas().slice(qP).join('|') + ' ' + JSON.stringify(ruins));

  sitRender([job('j1', 'Rendering', 30, 20000)], true); sitMenu('semitem'); qP = pedidas().length;
  const mR = await resolve.marcar('blue');
  sitRender([], false); const mS = await resolve.marcar('blue');
  sitMenu('');
  conferir('comando de menu que falha com o Resolve renderizando volta dizendo que ele está renderizando; fora do render, o erro do menu fica como veio',
    mR.ok === false && mR.motivo === 'rendendo' && mR.erro === RENDENDO && mS.ok === false && mS.motivo === undefined && /não cria marcador/.test(mS.erro) && pedidas().slice(qP).join('|') === 'estado|estado', JSON.stringify([mR, mS]) + ' ' + pedidas().slice(qP).join('|'));

  // a lista
  const nL = normalizar({ grupos: [{ nome: 'G', teclas: [{ nome: 'A', acao: 'resolve:layout', layout: '  Meu layout  ' }, { nome: 'B', acao: 'resolve:salvar', layout: 'sobra' }] }] });
  const nL2 = normalizar({ grupos: [{ nome: 'G', teclas: [{ nome: 'A', acao: 'resolve:layout' }] }] }), nL3 = normalizar({ grupos: [{ nome: 'G', teclas: [{ nome: 'A', acao: 'resolve:layout', layout: 'x'.repeat(61) }] }] });
  conferir('lista: a tecla de layout guarda o nome sem espaço nas pontas, e só ela guarda; sem nome, ou com nome comprido demais, a lista é recusada',
    nL.erros.length === 0 && nL.grupos[0].teclas[0].layout === 'Meu layout' && !('layout' in nL.grupos[0].teclas[1]) && nL2.grupos.length === 0 && /precisa do nome de um layout/.test(nL2.erros[0]) && nL3.grupos.length === 0 && /precisa do nome de um layout/.test(nL3.erros[0]), JSON.stringify([nL.grupos, nL2.erros, nL3.erros]).slice(0, 500));
  conferir('catálogo: Render, Parar e layout existem com os seus tipos, e só a de layout pede um nome', ACOES['resolve:render'].tipo === 'render' && ACOES['resolve:render:parar'].tipo === 'parar' && ACOES['resolve:layout'].tipo === 'feito' && ACOES['resolve:layout'].layout === true &&
    Object.keys(ACOES).filter(id => ACOES[id].layout).join(',') === 'resolve:layout' && ['render', 'parar', 'layout'].every(i => typeof ICONES[i] === 'string'), Object.keys(ACOES).filter(id => /render|layout/.test(id)).join(','));

  // as teclas, numa instância à parte do Deck. O acompanhamento do render é conduzido à mão (verRender), menos no teste do andamento
  const arqR = path.join(tmp, 'deck-lote3.json');
  fs.writeFileSync(arqR, JSON.stringify({ rev: 7, grupos: [
    { nome: 'Render', teclas: [{ id: 1, nome: 'Render', acao: 'resolve:render' }, { id: 2, nome: 'Parar', acao: 'resolve:render:parar' }, { id: 8, nome: 'Edit', acao: 'resolve:pg:edit' }] },
    { nome: 'Tela', teclas: [{ id: 3, nome: 'Edição', acao: 'resolve:layout', layout: 'Edição Açaí' }, { id: 4, nome: 'Outro', acao: 'resolve:layout', layout: 'Não tem' }, { id: 5, nome: 'Salvar', acao: 'resolve:salvar' }, { id: 6, nome: 'Dual', acao: 'resolve:dual' }, { id: 7, nome: 'Azul', acao: 'resolve:marca:blue' }] }] }));
  let privR = false;
  const festas = [], vistosR = [];
  const dkR = new Deck(rT, apps, midia, { arq: arqR, privado: () => privR, rdPerto: 250, rdLonge: 60000, vigiaMs: 60000 });
  dkR.on('estado', e => vistosR.push(e)); dkR.on('comemorar', () => festas.push(Date.now()));
  const apR = async n => { await dorme(450); const de = vistosR.length, foi = await dkR.apertar(n, 'teste', dkR.rev); return { foi, ms: vistosR.slice(de), fim: dkR.estado() }; };
  const eR0 = dkR.estado();
  conferir('teclas de render e de layout chegam ao painel só como desenho (tipos "render", "parar" e "feito"), sem o nome do layout; antes de ler o Resolve o render vem "não sei", e lista sem tecla de render nem recebe o render',
    dkR.problema === '' && soDesenho(eR0) && tk(eR0, 1).tipo === 'render' && tk(eR0, 1).ico === 'render' && tk(eR0, 2).tipo === 'parar' && tk(eR0, 2).ico === 'parar' && tk(eR0, 3).tipo === 'feito' && tk(eR0, 3).ico === 'layout' && JSON.stringify(eR0).indexOf('Açaí') < 0 &&
    JSON.stringify(eR0.render) === JSON.stringify({ rodando: false, i: 0, n: 0, pct: 0, falta: null, nome: '', tl: '', fim: '', prontos: null, total: null, pede: 0 }) && dk2.estado().render === null, dkR.problema + ' ' + JSON.stringify(eR0.render));

  sitRender([job('j1', 'Complete', 100, 0, 61000), job('j2', 'Ready'), job('j3', 'Cancelled', 40), job('j4', 'Failed')], false, ['Edição Açaí', 'Cor'], 'edit');
  qP = pedidas().length; qF = feitas().length;
  await dkR.ler();
  const eR1 = dkR.estado(), luzDual = dkR.chaves.dual;
  conferir('Deck com tecla de render na tela: a leitura pede "estado fila" e a tecla sabe quantos itens mandaria (pronto e parado; concluído e com falha ficam de fora)',
    pedidas().slice(qP).join('|') === 'estado fila' && feitas().slice(qF).join('|') === 'estado --voltar' && eR1.render.prontos === 2 && eR1.render.total === 4 && eR1.render.rodando === false && eR1.resolve === 'aberto' && tk(eR1, 8).lig === true && luzDual === false, pedidas().slice(qP).join('|') + ' ' + JSON.stringify(eR1.render));

  qP = pedidas().length;
  const r1 = await apR(1), ped1 = pedidas().slice(qP).join('|'), sit1 = lerSit();
  conferir('tecla Render: manda "render" ao script (que escolhe os itens), mostra "Iniciando…" e passa a acompanhar: item 1 de 2, sem estimativa em 0%; a luz da página apaga (o Resolve foi para a Deliver)',
    r1.foi === true && ped1 === 'render' && r1.ms.some(d => d.ocupada === 1 && d.fazendo === 'Iniciando…') && r1.fim.render.rodando === true && r1.fim.render.n === 2 && r1.fim.render.i === 1 && r1.fim.render.pct === 0 && r1.fim.render.falta === null &&
    r1.fim.render.tl === 'Filme v12' && r1.fim.render.nome === 'Job 2' && r1.fim.aviso === 'Render iniciado (2 itens): o Resolve foi para a página Deliver' && r1.fim.avisoBom === true && tk(r1.fim, 8).lig === false && sit1.fila[0].st === 'Complete' && sit1.fila[1].st === 'Rendering' &&
    sit1.fila[3].st === 'Failed' && dkR.rdMs === 60000 && soDesenho(r1.fim), ped1 + ' ' + JSON.stringify(r1.fim.render) + ' ' + r1.fim.aviso);

  const s5 = lerSit(); s5.fila[1].pct = 40; s5.fila[1].falta = 30000; porSit(s5);
  dkR.assistir(1);                                            // com o Deck na tela o render é relido mais depressa (aqui, a cada 250 ms)
  const perto = dkR.rdMs, andou = await ate(() => dkR.estado().render.pct === 40, 4000), eR5 = dkR.estado(), nV5 = vistosR.length;
  await dorme(800);
  const semNovidade = vistosR.length - nV5, eR5b = dkR.estado();
  dkR.assistir(-1);
  privR = true; const eR5p = dkR.estado().render; privR = false;
  conferir('andamento: o Deck relê o render sozinho (mais depressa com o Deck na tela), a porcentagem e o tempo que falta chegam ao painel, leitura sem novidade não vira notícia, e com a privacidade ligada o nome do item e o da timeline não saem',
    perto === 250 && andou && eR5.render.i === 1 && eR5.render.n === 2 && eR5.render.falta >= 28 && eR5.render.falta <= 30 && semNovidade === 0 && eR5b.render.falta <= eR5.render.falta && eR5b.render.falta >= 27 && dkR.rdMs === 60000 &&
    eR5p.nome === '' && eR5p.tl === '' && eR5p.pct === 40 && eR5.render.tl === 'Filme v12', JSON.stringify(eR5.render) + ' notícias a mais: ' + semNovidade + ' ' + JSON.stringify(eR5p));

  qP = pedidas().length; qF = feitas().length;
  // a releitura periódica do render (estado fila) pode cair durante o toque: ela não conta como chamada da tecla
  const r6a = await apR(1), ped6a = pedidas().slice(qP).filter(x => x !== 'estado fila').length;
  const r6b = await apR(5), r6c = await apR(6), r6d = await apR(7), r6e = await apR(3), r6f = await apR(8), ped6 = pedidas().slice(qP).join('|');
  conferir('durante o render: Render de novo só diz a porcentagem, sem chamar o Resolve; Salvar, layout e página voltam com "O Resolve está renderizando."; a chave e o marcador nem abrem o menu (uma pergunta curta à API basta)',
    r6a.foi === true && r6a.fim.aviso === 'Já está renderizando: 40%.' && ped6a === 0 && [r6b, r6c, r6d, r6e, r6f].every(k => k.foi === true && k.fim.aviso === RENDENDO && k.fim.avisoBom === false && k.fim.feito === null && k.fim.render.rodando === true) &&
    // a releitura periódica do render (estado fila, a cada 250 ms) pode cair em qualquer ponto da sequência: ela não conta na ordem
    feitas().length === qF && ped6.split('|').filter(x => x !== 'estado fila').join('|') === 'salvar|layout ' + hex('Edição Açaí') + '|pagina edit' && ped6.split('|').filter(x => x === 'estado fila').length >= 2,
    [r6a, r6b, r6c, r6d, r6e, r6f].map(k => k.fim.aviso).join(' · ') + ' / ' + ped6 + ' / menu: ' + feitas().slice(qF).join('|'));

  qP = pedidas().length;
  const r7a = await apR(2), ped7a = pedidas().length - qP, t7 = Date.now();
  const desarmou = await ate(() => dkR.estado().render.pede === 0, 4500), dt7 = Date.now() - t7, nV7 = vistosR.length;
  const r7b = await apR(2), r7c = await apR(2), ped7 = pedidas().slice(qP).join('|'), sit7 = lerSit();
  conferir('Parar pede o segundo toque: o primeiro só arma (sem chamar o Resolve) e desarma sozinho em 3 s; armado de novo, o segundo manda "render-parar", mostra "Parando…" e o recado diz onde parou',
    r7a.foi === true && r7a.fim.render.pede === 2 && r7a.fim.render.rodando === true && ped7a === 0 && desarmou && dt7 > 2300 && dt7 < 3600 && r7b.fim.render.pede === 2 && r7b.fim.render.rodando === true && r7c.foi === true && ped7 === 'render-parar' &&
    r7c.ms.some(d => d.ocupada === 2 && d.fazendo === 'Parando…') && r7c.fim.render.rodando === false && r7c.fim.render.fim === 'parado' && r7c.fim.render.pede === 0 && r7c.fim.aviso === 'Render parado em 40% (item 1 de 2). O arquivo incompleto fica na pasta.' &&
    r7c.fim.avisoBom === true && r7c.fim.render.prontos === 2 && sit7.fila[1].st === 'Cancelled' && sit7.rend === false && dkR.rdMs === 0 && festas.length === 0, [r7a.fim.render.pede, desarmou, dt7, r7b.fim.render.pede, ped7, r7c.fim.aviso].join(' · ') + ' ' + JSON.stringify(r7c.fim.render));
  const sumiu = await ate(() => dkR.estado().render.fim === '', 4500);

  qP = pedidas().length;
  const r8 = await apR(2), ped8 = pedidas().slice(qP).join('|');
  conferir('o "Parado" some sozinho da tecla; Parar sem render em andamento pergunta ao Resolve, avisa e não manda parar', sumiu && r8.foi === true && r8.fim.aviso === 'Não há render em andamento.' && r8.fim.render.pede === 0 && ped8 === 'estado fila', sumiu + ' ' + r8.fim.aviso + ' ' + ped8);

  sitRender([job('j1', 'Rendering', 10, 50000), job('j2', 'Ready')], true);
  qP = pedidas().length;
  const r8b = await apR(2), ped8b = pedidas().slice(qP).join('|');
  sitRender([job('j1', 'Cancelled', 10), job('j2', 'Ready')], false);
  await dkR.verRender(); const eR8 = dkR.estado();
  conferir('render começado no próprio Resolve: o Parar descobre na hora e arma, o painel mostra o andamento sem dizer de quantos itens; parado lá no Resolve, o Deck percebe, avisa e não comemora',
    r8b.fim.render.rodando === true && r8b.fim.render.pede === 2 && r8b.fim.render.n === 0 && r8b.fim.render.i === 1 && r8b.fim.render.pct === 10 && r8b.fim.render.falta >= 48 && ped8b === 'estado fila' &&
    eR8.render.rodando === false && eR8.render.fim === 'parado' && eR8.render.pede === 0 && eR8.aviso === 'O render foi parado no Resolve.' && festas.length === 0 && dkR.rdMs === 0, JSON.stringify(r8b.fim.render) + ' ' + ped8b + ' ' + JSON.stringify(eR8.render) + ' ' + eR8.aviso);
  await ate(() => dkR.estado().render.fim === '', 4500);

  // até o fim: dois itens mandados e um terceiro que já estava concluído (não entra na conta nem no tempo)
  sitRender([job('j1', 'Ready'), job('j2', 'Ready'), job('j9', 'Complete', 100, 0, 999000)], false);
  const r9 = await apR(1), s9 = lerSit();
  s9.rend = false; s9.fila[0] = job('j1', 'Complete', 100, 0, 40000); porSit(s9);      // entre um item e o seguinte o Resolve pode dizer por um instante que não está renderizando
  await dkR.verRender(); const meio = dkR.estado().render.rodando;
  s9.rend = true; s9.fila[1] = job('j2', 'Rendering', 50, 12000); porSit(s9);
  await dkR.verRender(); const eR9 = dkR.estado();
  s9.rend = false; s9.fila[1] = job('j2', 'Complete', 100, 0, 25000); porSit(s9);
  await dkR.verRender(); const eR9b = dkR.estado();
  await dorme(3300); const fica = dkR.estado().render.fim;
  qP = pedidas().length;
  const r9c = await apR(1), ped9c = pedidas().length - qP;
  conferir('render até o fim: passa para o item 2 de 2 (o intervalo entre os itens não encerra), termina em "Pronto" com o tempo somado só dos itens mandados e comemora uma vez; o "Pronto" fica na tecla até um toque, que não chama o Resolve',
    r9.fim.render.n === 2 && meio === true && eR9.render.i === 2 && eR9.render.n === 2 && eR9.render.pct === 50 && eR9.render.falta >= 10 && eR9b.render.rodando === false && eR9b.render.fim === 'pronto' && eR9b.aviso === 'Render concluído: 2 itens em 1:05' && eR9b.avisoBom === true &&
    festas.length === 1 && fica === 'pronto' && r9c.foi === true && r9c.fim.render.fim === '' && ped9c === 0 && r9c.fim.render.prontos === 0 && r9c.fim.render.total === 3 && dkR.rdMs === 0, [r9.fim.render.n, meio, JSON.stringify(eR9.render), JSON.stringify(eR9b.render), eR9b.aviso, festas.length, fica, ped9c].join(' · '));

  sitRender([job('j1', 'Ready'), job('j2', 'Ready')], false);
  await apR(1);
  sitRender([job('j1', 'Complete', 100, 0, 1000), job('j2', 'Failed')], false);
  await dkR.verRender(); const eR10 = dkR.estado();
  const r10b = await apR(1);                                  // o toque dispensa o "Falhou"
  qP = pedidas().length;
  const r10c = await apR(1);
  sitRender([], false); const r10d = await apR(1), ped10 = pedidas().slice(qP).join('|');
  conferir('render com falha: a tecla diz que falhou, com o recado como problema, e não comemora; com a fila só de concluídos e com falha, ou vazia, a tecla avisa e nada começa (e o painel sabe distinguir "fila vazia" de "nada a fazer")',
    eR10.render.fim === 'falha' && eR10.render.rodando === false && /^O render falhou em 1 item de 2: /.test(eR10.aviso) && eR10.avisoBom === false && festas.length === 1 && r10b.fim.render.fim === '' &&
    r10c.fim.aviso === 'Nada a renderizar: o que está na fila já foi concluído ou falhou.' && r10c.fim.render.rodando === false && r10c.fim.render.prontos === 0 && r10c.fim.render.total === 2 && r10d.fim.aviso === 'Não há nada na fila de render do Resolve.' && r10d.fim.render.total === 0 && ped10 === 'render|render' &&
    jsPainel.indexOf("R.total === 0 ? 'Fila vazia' : 'Nada a fazer'") > 0,
    [eR10.render.fim, eR10.aviso, r10c.fim.aviso, r10d.fim.aviso, ped10].join(' · '));

  sitRender([job('j1', 'Ready')], false); const r11 = await apR(1);
  sitApi('fechado'); await dkR.verRender(); const eR11 = dkR.estado();
  conferir('Resolve fechado no meio do render: o acompanhamento acaba e a tecla avisa', r11.fim.render.rodando === true && eR11.render.rodando === false && eR11.render.fim === 'falha' && eR11.aviso === 'O Resolve fechou durante o render.' && eR11.resolve === 'fechado' && dkR.rdMs === 0 && festas.length === 1,
    JSON.stringify(eR11.render) + ' ' + eR11.aviso + ' ' + eR11.resolve);

  // layout
  sitRender([], false, ['Edição Açaí', 'Cor'], 'edit'); dkR.lidoEm = 0; dkR.semApiAte = 0;
  await dkR.ler(); await apR(1);                              // relê (o Resolve "voltou") e dispensa o aviso de falha
  qP = pedidas().length; qF = feitas().length;
  const luzAntesL = dkR.chaves.dual, r12 = await apR(3), chavesL = JSON.stringify(dkR.chaves), r12b = await apR(4);
  privR = true; const r12c = await apR(3); privR = false;
  const pedL = pedidas().slice(qP).filter(x => /^layout /.test(x)).join('|');
  conferir('tecla de layout: manda o nome ao script, confirma com "Carregado" e o recado diz qual; as luzes das chaves voltam a "não sei" (o layout mexe nelas); layout que não existe só avisa; com a privacidade ligada o recado não diz o nome',
    r12.foi === true && r12.ms.some(d => d.ocupada === 3 && d.fazendo === 'Carregando…') && r12.fim.feito && r12.fim.feito.n === 3 && r12.fim.feito.tx === 'Carregado' && r12.fim.aviso === 'Layout: Edição Açaí' && r12.fim.avisoBom === true && luzAntesL === false &&
    chavesL === JSON.stringify({ cleanfeed: null, dual: null, timeline: null }) && r12b.fim.aviso === 'O Resolve não tem um layout salvo com este nome.' && r12b.fim.feito === null && r12b.fim.avisoBom === false && r12c.fim.aviso === 'Layout carregado' && r12c.fim.feito.tx === 'Carregado' &&
    pedL === ['Edição Açaí', 'Não tem', 'Edição Açaí'].map(n => 'layout ' + hex(n)).join('|') && feitas().length === qF && soDesenho(r12.fim), [r12.fim.aviso, chavesL, r12b.fim.aviso, r12c.fim.aviso, pedL].join(' · '));

  sitRender([], false, ['Edição Açaí', 'Cor', 'x'.repeat(61), ' com espaço ', 7], 'edit');
  const l1 = await dkR.layouts(); sitApps('fechado'); const l2 = await dkR.layouts(); sitApps('gerente'); const l3 = await dkR.layouts(); sitApps('');
  const l4 = await admin('deck/layouts');
  conferir('controle: "Ler do Resolve" devolve os nomes dos layouts salvos (só os que uma tecla consegue guardar); com o Resolve fechado ou no gerenciador de projetos, o motivo',
    l1.ok === true && l1.layouts.join('|') === 'Edição Açaí|Cor' && l2.ok === false && /fechado/.test(l2.erro) && l3.ok === false && /projeto/.test(l3.erro) && l4.ok === true && l4.layouts.join('|') === 'Edição Açaí|Cor', JSON.stringify([l1, l2, l3, l4]));

  // o servidor repassa a comemoração do Deck a todos os painéis
  const mf = [], wf = new WebSocket('ws://127.0.0.1:' + PORTA + '/ws');
  await new Promise(r => wf.on('open', r));
  wf.on('message', d => mf.push(JSON.parse(String(d))));
  wf.send(JSON.stringify({ t: 'ola' }));
  await dorme(300);
  const olaDeck = (mf.find(m => m.t === 'ola' || m.deck) || {}).deck;
  deck.emit('comemorar'); await dorme(300);
  conferir('fim de um render: o servidor repassa a comemoração ao painel, e o estado do Deck que o painel recebe ao conectar já traz o campo do render (vazio na lista padrão, que não tem tecla de render)',
    mf.filter(m => m.t === 'comemorar').length === 1 && !!olaDeck && olaDeck.render === null, JSON.stringify(mf.map(m => m.t)) + ' ' + JSON.stringify(olaDeck && olaDeck.render));
  wf.close();

  // lista que perde as teclas de render
  sitRender([job('j1', 'Ready')], false); dkR.lidoEm = 0; await dkR.ler();
  const r13 = await apR(1), semR = await dkR.gravar({ rev: dkR.rev, grupos: [{ nome: 'S', teclas: [{ nome: 'Salvar', acao: 'resolve:salvar' }] }] });
  conferir('lista que perde as teclas de render no meio de um render: o acompanhamento para e o painel deixa de receber o render', r13.fim.render.rodando === true && semR.ok === true && dkR.estado().render === null && dkR.rd === null && dkR.rdMs === 0 && dkR.tRd === null,
    JSON.stringify(r13.fim.render) + ' ' + JSON.stringify(semR).slice(0, 120));
  await dorme(600); sitApi('aberto', 'edit');

  // o painel, o controle e os helpers
  const semRend = Object.keys(ABAS).filter(id => ['rend', 'pede', 'falha'].some(c => cssPainel.indexOf('[data-abas=' + id + '] .tecla.' + c) < 0) || cssPainel.indexOf('[data-abas=' + id + '] .tecla .rd-fundo i{') < 0 || cssPainel.indexOf('[data-abas=' + id + '] .tecla.rend .rd-big{') < 0);
  const adminHtml = fs.readFileSync(path.join(PAINEL, 'admin.html'), 'utf8');
  conferir('painel e controle: todo visual desenha a tecla renderizando (o fundo que enche e o número), o Parar esperando o segundo toque e a falha; parada, a tecla não mostra nada disso; o controle tem o campo do layout e o "Ler do Resolve"',
    semRend.length === 0 && cssPainel.indexOf('.pag .tecla .rd-fundo,.pag .tecla .rd-big{display:none}') > 0 && jsPainel.indexOf('class="rd-fundo"') > 0 && jsPainel.indexOf('class="rd-big"') > 0 && jsPainel.indexOf("setProperty('--pct'") > 0 &&
    adminHtml.indexOf('data-dkc="layout"') > 0 && adminHtml.indexOf("post('deck/layouts')") > 0 && adminHtml.indexOf('data-dk="layouts"') > 0, 'faltam: ' + semRend.join(', '));
  const csApp = fs.readFileSync(path.join(__dirname, 'abrir-app.cs'), 'utf8'), vivoCs = /static bool Vivo\(Process p\) \{ try \{ return p\.Threads\.Count > 0; \}/;
  conferir('helpers: resto de processo sem thread (o que sobra de uma queda do Resolve) não conta como programa aberto, no abridor e no do menu', vivoCs.test(csApp) && vivoCs.test(cs) && csApp.indexOf('if (!Vivo(p)) continue;') > 0 && csApp.indexOf('if (Vivo(x) && Igual(') > 0 && cs.indexOf('if (Vivo(p)) pids.Add((uint)p.Id);') > 0, '');
  }
  }

  {
    console.log('\nDeck: proxy, cache e resolução de reprodução, e a linha de estado (lote 4)');
    const { OPCOES } = require('./resolve');
    const lerTxt = f => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
    const noMenu = () => lerTxt(chamadas).split('\n').filter(Boolean), naApi = () => lerTxt(chamadasApi).split('\n').filter(Boolean);
    const sitMenu4 = s => fs.writeFileSync(chamadas + '.sit', s), sitApps4 = s => fs.writeFileSync(chamadasApps + '.sit', s);
    const sitApi4 = o => fs.writeFileSync(estadoApi, JSON.stringify(Object.assign({ modo: 'aberto', pagina: 'edit' }, o || {})));
    const arqOp = chamadas + '.op', porOp = o => fs.writeFileSync(arqOp, JSON.stringify(o));
    const ate4 = async (f, ms) => { const t0 = Date.now(); while (!f() && Date.now() - t0 < ms) await dorme(20); return !!f(); };
    const tk4 = (e, n) => { for (const g of e.grupos) for (const t of g.teclas) if (t.n === n) return t; return {}; };
    sitMenu4(''); sitApps4(''); sitApi4(); porOp({ proxy: 'originais', cache: 'none', res: 'full' });

    // as listas: o agente, o helper e o script do Resolve falam dos mesmos grupos e valores; o helper nunca toca em apagar cache
    const cs4 = lerTxt(path.join(__dirname, 'resolve-menu.cs')), lua4 = lerTxt(path.join(__dirname, 'resolve-api.lua'));
    const csCod = cs4.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
    const doCs = {};
    (csCod.match(/new\[\] \{ "(proxy|cache|res)"[^}]*\}/g) || []).forEach(l => { const p = l.match(/"[^"]*"/g).map(x => x.slice(1, -1)); doCs[p[0]] = p.slice(2).filter((x, i) => i % 2 === 0); });
    const doLua4 = nome => { const m = new RegExp('local ' + nome + ' = [{]([^}]*)[}]').exec(lua4); return m ? (m[1].match(/'[a-z]+'(?=\s*[,}]|\s*$)/g) || []).map(x => x.slice(1, -1)).sort().join(',') : '?'; };
    conferir('listas: grupos e valores do menu Playback são os mesmos no agente e no helper (na mesma ordem, que é a do "alternar"); o script do Resolve lê os três ajustes e não muda nenhum; o helper não toca em apagar cache',
      Object.keys(OPCOES).join(',') === 'proxy,cache,res' && Object.keys(OPCOES).every(g => (doCs[g] || []).join(',') === OPCOES[g].join(',')) &&
      doLua4('PROXY') === OPCOES.proxy.slice().sort().join(',') && doLua4('CACHE') === OPCOES.cache.slice().sort().join(',') && doLua4('RES') === OPCOES.res.slice().sort().join(',') &&
      ['perfProxyMediaMode', 'perfRenderCacheMode', 'perfProxyResolutionRatio'].every(k => lua4.indexOf("GetSetting('" + k + "')") > 0) && lua4.split('\n').map(l => l.replace(/--.*$/, '')).join('\n').indexOf('SetSetting') < 0 &&
      csCod.indexOf('Delete Render Cache') < 0 && csCod.indexOf('Manage Render Cache') < 0,
      JSON.stringify(doCs) + ' ' + doLua4('PROXY') + ' ' + doLua4('CACHE') + ' ' + doLua4('RES'));

    let q = noMenu().length;
    const fora4 = [await resolve.opcao('proxy', 'x'), await resolve.opcao('tela', 'full'), await resolve.opcao('cache'), await resolve.opcao('res', 'proxies'), await resolve.opcao('__proto__', 'alternar'), await resolve.opcao('proxy', null)];
    const semChamar = noMenu().length === q;
    const o1 = await resolve.opcao('proxy', 'proxies'), o2 = await resolve.opcao('res', 'alternar'), o3 = await resolve.opcao('res', 'alternar'), o4 = await resolve.opcao('res', 'quarter'), o5 = await resolve.opcao('res', 'alternar');
    conferir('helper: grupo ou valor fora da lista nem chega ao helper; valor direto e "alternar" vão como pedidos, e a resposta diz como ficou (do terceiro valor o alternar volta para o primeiro)',
      fora4.every(r => r.ok === false && r.erro === 'Comando fora da lista.') && semChamar && noMenu().slice(q).join('|') === 'opcao proxy proxies|opcao res alternar|opcao res alternar|opcao res quarter|opcao res alternar' &&
      o1.valor === 'proxies' && o1.mudou === true && o2.valor === 'half' && o3.valor === 'full' && o4.valor === 'quarter' && o5.valor === 'full', JSON.stringify([fora4.map(r => r.erro), noMenu().slice(q), o1, o2, o3, o4, o5]).slice(0, 500));

    porOp({ proxy: 'originais', cache: 'none', res: 'full' });      // o menu de mentira volta ao começo

    // o catálogo
    const ops = Object.keys(ACOES).filter(id => ACOES[id].op), jsIc = lerTxt(path.join(PAINEL, 'deck-icones.js'));
    conferir('catálogo: doze teclas de reprodução (três de liga/desliga, do tipo "chave", e nove de escolha direta, do tipo "opcao"), num grupo só, cada uma com ícone desenhado',
      ops.length === 12 && ops.filter(id => ACOES[id].tipo === 'chave' && ACOES[id].valor === undefined).length === 3 && ops.filter(id => ACOES[id].tipo === 'opcao' && OPCOES[ACOES[id].op].indexOf(ACOES[id].valor) >= 0).length === 9 &&
      ops.every(id => ACOES[id].grupo === 'Resolve · reprodução' && ['proxy', 'cache', 'res'].indexOf(ACOES[id].ico) >= 0 && ACOES[id].nome.length <= DECK_LIMITE.nome) &&
      ['proxy', 'cache', 'res'].every(i => typeof ICONES[i] === 'string' && new RegExp('\\n  ' + i + ": '<").test(jsIc)), ops.join(' '));

    // as teclas, numa instância à parte do Deck
    const arq4 = path.join(tmp, 'deck-lote4.json');
    fs.writeFileSync(arq4, JSON.stringify({ rev: 3, grupos: [
      { nome: 'Proxy', teclas: [{ id: 1, nome: 'Proxies', acao: 'resolve:proxy' }, { id: 2, nome: 'Usar proxies', acao: 'resolve:proxy:proxies' }, { id: 3, nome: 'Originais', acao: 'resolve:proxy:originais' }, { id: 4, nome: 'Cache', acao: 'resolve:cache' }, { id: 5, nome: 'Cache Smart', acao: 'resolve:cache:smart' }] },
      { nome: 'Res', teclas: [{ id: 6, nome: 'Meia', acao: 'resolve:res' }, { id: 7, nome: 'Res 1/4', acao: 'resolve:res:quarter' }, { id: 8, nome: 'Versão', acao: 'resolve:versao' }] }] }));
    let priv4 = false;
    const r4 = new Resolve({ exe: process.execPath, antes: [falso], fuscript: process.execPath, antesApi: [falsoApi], prova: 500, prazoApi: 1500, prazoCopia: 5000 });
    const dk4 = new Deck(r4, apps, midia, { arq: arq4, privado: () => priv4, vigiaMs: 60000 });
    const vistos4 = []; dk4.on('estado', e => vistos4.push(e));
    const ap4 = async n => { await dorme(450); const de = vistos4.length, foi = await dk4.apertar(n, 'teste', dk4.rev); return { foi, ms: vistos4.slice(de), fim: dk4.estado() }; };
    const luzes = e => [1, 2, 3, 4, 5, 6, 7].map(n => { const l = tk4(e, n).lig; return l === true ? 'L' : l === false ? 'd' : '?'; }).join('');
    const e40 = dk4.estado(), campos4 = Object.keys(tk4(e40, 1)).sort().join(',');
    conferir('teclas de reprodução chegam ao painel só como desenho (tipos "chave" e "opcao"), sem grupo nem valor; antes de ler o Resolve todas vêm "não sei" e a linha de estado não vem',
      dk4.problema === '' && campos4 === 'ico,lig,n,nome,tipo' && tk4(e40, 1).tipo === 'chave' && tk4(e40, 2).tipo === 'opcao' && tk4(e40, 7).tipo === 'opcao' && tk4(e40, 1).ico === 'proxy' && tk4(e40, 4).ico === 'cache' && tk4(e40, 6).ico === 'res' &&
      luzes(e40) === '???????' && e40.linha === null && ['"op"', '"valor"', '"acao"', 'quarter', 'originais'].every(x => JSON.stringify(e40).indexOf(x) < 0), campos4 + ' ' + luzes(e40) + ' ' + JSON.stringify(e40.linha));

    // abrir o Deck: as luzes vêm da API, sem abrir menu (a lista não tem chave do menu Workspace), e a linha de estado diz onde o Resolve está
    q = noMenu().length; let qa = naApi().length;
    dk4.assistir(1); const temVigia = dk4.vigia !== null;
    await dk4.ler(); await dorme(100);
    const e41 = dk4.estado();
    conferir('ao abrir o Deck as luzes vêm da leitura de estado da API, sem abrir menu nenhum; a linha de estado traz projeto, timeline e página; a releitura periódica existe para lista só com teclas de reprodução',
      luzes(e41) === 'ddLdddd' && noMenu().length === q && naApi().slice(qa).join('|') === 'estado' && temVigia &&
      e41.linha && e41.linha.projeto === 'Projeto Açaí' && e41.linha.tl === 'Filme v11' && e41.linha.pagina === 'edit' && e41.resolve === 'aberto', luzes(e41) + ' ' + JSON.stringify(e41.linha) + ' ' + naApi().slice(qa).join('|') + ' menu:' + noMenu().slice(q).join('|'));

    // liga/desliga
    q = noMenu().length;
    const a1 = await ap4(1), a1b = await ap4(1), a1c = await ap4(1);
    conferir('tecla Proxies: manda "alternar" ao menu, a luz dela e a da escolha direta acompanham na hora (sem esperar a API), e a linha de estado confirma como ficou',
      a1.foi === true && noMenu().slice(q).join('|') === 'opcao proxy alternar|opcao proxy alternar|opcao proxy alternar' && luzes(a1.fim) === 'LLddddd' && a1.fim.aviso === 'Proxy: preferindo proxies' && a1.fim.avisoBom === true &&
      luzes(a1b.fim) === 'ddLdddd' && a1b.fim.aviso === 'Proxy: preferindo os originais da câmera' && luzes(a1c.fim) === 'LLddddd' && a1.ms.some(d => d.ocupada === 1), luzes(a1.fim) + ' ' + a1.fim.aviso + ' | ' + luzes(a1b.fim) + ' ' + a1b.fim.aviso + ' | ' + noMenu().slice(q).join('|'));

    // escolha direta, e as de liga/desliga que acendem com mais de um valor
    q = noMenu().length;
    const a7 = await ap4(7), a5 = await ap4(5), a3 = await ap4(3), a6 = await ap4(6);
    conferir('escolha direta: manda o valor ao menu e fica acesa a tecla do item em uso; "Meia resolução" acende com qualquer resolução abaixo da cheia e "Cache" com qualquer cache ligado; do um quarto, o liga/desliga volta para a cheia',
      noMenu().slice(q).join('|') === 'opcao res quarter|opcao cache smart|opcao proxy originais|opcao res alternar' && luzes(a7.fim) === 'LLddd' + 'LL' && a7.fim.aviso === 'Reprodução em um quarto da resolução' &&
      luzes(a5.fim) === 'LLdLLLL' && a5.fim.aviso === 'Render Cache: Smart' && luzes(a3.fim) === 'ddLLLLL' && luzes(a6.fim) === 'ddLLLdd' && a6.fim.aviso === 'Reprodução em resolução cheia',
      [luzes(a7.fim), a7.fim.aviso, luzes(a5.fim), a5.fim.aviso, luzes(a3.fim), luzes(a6.fim), a6.fim.aviso].join(' | '));

    // o que muda no próprio Resolve aparece na leitura seguinte
    sitApi4({ op: { proxy: 'off', cache: 'user', res: 'half' } });
    let de4 = vistos4.length; await dk4.lerPagina(); const e42 = dk4.estado(), contou = vistos4.length > de4;
    de4 = vistos4.length; await dk4.lerPagina(); const calado = vistos4.length === de4;
    conferir('troca feita no próprio Resolve (sem proxies, cache User, meia resolução): a leitura seguinte acerta as luzes e avisa o painel; leitura sem novidade não vira notícia',
      luzes(e42) === 'dddLdLd' && contou && calado, luzes(e42) + ' ' + contou + ' ' + calado);
    sitApi4({ op: { proxy: 'esquisito', cache: 'user', res: 'half' } });
    await dk4.lerPagina(); const e42b = dk4.estado();
    conferir('valor desconhecido vindo do Resolve deixa a luz como estava', luzes(e42b) === luzes(e42) && dk4.opcoes.proxy === 'off', luzes(e42b) + ' ' + dk4.opcoes.proxy);
    sitApi4(); porOp({ proxy: 'originais', cache: 'none', res: 'full' }); await dk4.lerPagina();

    // página em que o Resolve não troca o cache, gerenciador de projetos, resposta sem valor
    sitMenu4('semitem'); const a4s = await ap4(4);
    sitMenu4('mudo'); const a4m = await ap4(4);
    sitMenu4('gerente'); const a4g = await ap4(4);
    conferir('Cache em página que não troca: a tecla diz onde funciona e a luz não muda; resposta do menu sem dizer como ficou não acende nada; no gerenciador de projetos, o recado de abrir um projeto e as luzes voltam a "não sei"',
      a4s.fim.aviso === 'Nesta página o Resolve não troca o Render Cache: use Edit ou Color.' && a4s.fim.avisoBom === false && luzes(a4s.fim) === 'ddLdddd' && a4m.fim.aviso === 'O Resolve não disse como ficou.' && luzes(a4m.fim) === 'ddLdddd' &&
      a4g.fim.aviso === 'Abra um projeto no Resolve primeiro.' && luzes(a4g.fim) === '???????' && a4g.fim.linha === null && a4g.fim.resolve === 'gerente', [a4s.fim.aviso, luzes(a4s.fim), a4m.fim.aviso, a4g.fim.aviso, luzes(a4g.fim), JSON.stringify(a4g.fim.linha)].join(' | '));

    // Resolve fechado; depois, renderizando
    sitMenu4('fechado'); const a4f = await ap4(1);
    sitMenu4(''); dk4.lidoEm = 0; await dk4.ler(); await dorme(100); const volta = luzes(dk4.estado());
    sitApi4({ rend: true, fila: [] }); sitMenu4('semitem'); qa = naApi().length;
    const a4r = await ap4(1);
    sitApi4(); sitMenu4('');
    conferir('Resolve fechado: a tecla avisa e as luzes apagam; aberto de novo, a leitura devolve as luzes; com o Resolve renderizando (o menu não atende), a tecla diz que ele está renderizando',
      a4f.fim.aviso === 'O Resolve está fechado.' && a4f.fim.resolve === 'fechado' && luzes(a4f.fim) === '???????' && a4f.fim.linha === null && volta === 'ddLdddd' && a4r.fim.aviso === 'O Resolve está renderizando.' && naApi().slice(qa).indexOf('estado') >= 0,
      [a4f.fim.aviso, luzes(a4f.fim), volta, a4r.fim.aviso, naApi().slice(qa).join('|')].join(' | '));
    await dk4.lerPagina();

    // a linha de estado: privacidade, cópia que muda de timeline, projeto sem timeline
    priv4 = true; const linhaPriv = dk4.estado().linha; priv4 = false;
    const a8 = await ap4(8), linhaCopia = a8.fim.linha;
    sitApi4({ modo: 'semtl' }); await dk4.lerPagina(); const linhaSemTl = dk4.estado().linha;
    sitApi4({ pagina: 'color' }); await dk4.lerPagina(); const linhaColor = dk4.estado().linha;
    conferir('linha de estado: com a privacidade ligada vai só a página; a nova versão da timeline troca o nome da timeline na hora; projeto sem timeline fica sem o nome dela; a página acompanha',
      linhaPriv && linhaPriv.projeto === '' && linhaPriv.tl === '' && linhaPriv.pagina === 'edit' && linhaCopia && linhaCopia.tl === 'Filme v12' && linhaSemTl && linhaSemTl.tl === '' && linhaSemTl.projeto === 'Projeto Açaí' &&
      linhaColor && linhaColor.tl === 'Filme v11' && linhaColor.pagina === 'color', JSON.stringify([linhaPriv, linhaCopia, linhaSemTl, linhaColor]));
    sitApi4();

    // lista sem tecla que acompanha o Resolve não ganha a releitura; chave do menu Playback não faz o Deck abrir o menu Workspace
    const semLuz = await dk4.gravar({ rev: dk4.rev, grupos: [{ nome: 'S', teclas: [{ nome: 'Salvar', acao: 'resolve:salvar' }] }] }), semVigia = dk4.vigia === null;
    const soOp = await dk4.gravar({ rev: dk4.rev, grupos: [{ nome: 'P', teclas: [{ nome: 'Proxies', acao: 'resolve:proxy' }] }] });
    q = noMenu().length; dk4.lidoEm = 0; await dk4.ler(); await dorme(100);
    conferir('lista só com Salvar não ganha a releitura periódica; lista só com a tecla Proxies ganha, e abrir o Deck com ela não abre o menu do Resolve',
      semLuz.ok === true && semVigia && soOp.ok === true && dk4.vigia !== null && noMenu().length === q && dk4.temChaveMenu() === false && dk4.usaApi() === true, semVigia + ' ' + (dk4.vigia !== null) + ' ' + noMenu().slice(q).join('|'));
    dk4.assistir(-1);
    const semNinguem = dk4.vigia === null;

    // o painel e o controle
    const js4 = lerTxt(path.join(PAINEL, 'painel.js')), adm4 = lerTxt(path.join(PAINEL, 'admin.html'));
    conferir('painel e controle: o painel conhece o tipo "opcao" (acesa com "Atual", "Trocando…" enquanto troca) e monta a linha de estado com o que o PC manda; o controle explica as teclas de reprodução; sem ninguém olhando, a releitura para',
      /DK_TIPOS = \[[^\]]*'opcao'/.test(js4) && js4.indexOf("opcao = t.tipo === 'opcao'") > 0 && js4.indexOf("chave || opcao ? 'Trocando…'") > 0 && js4.indexOf("pagina || opcao ? (t.lig === true ? 'Atual' : '')") > 0 &&
      js4.indexOf('var L = d.linha;') > 0 && js4.indexOf('DK_PAGINAS[L.pagina]') > 0 && adm4.indexOf('teclas de <b>reprodução</b>') > 0 && semNinguem, String(semNinguem));
    try { fs.unlinkSync(arqOp); } catch (e) { /* já não existe */ }
    sitMenu4(''); sitApps4(''); sitApi4();
  }

  {
    console.log('\nDeck: abrir pasta ou arquivo, atalho de teclado e imagem própria (sobras do Deck)');
    const lerS = f => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
    const linhas = f => lerS(f).split('\n').filter(Boolean);
    const pastaS = path.join(tmp, 'sobras'); fs.mkdirSync(pastaS, { recursive: true });
    // helper de mentira no lugar do atalho.exe: um sinal ";" "precisa de Shift neste teclado"; com a situação "claude", a janela do Claude está na frente
    const falsoAtalho = path.join(tmp, 'atalho-falso.js'), chamadasAtalho = path.join(tmp, 'atalho-chamadas.txt');
    fs.writeFileSync(falsoAtalho, '(' + String(function (registro) {
      const fs = require('fs'), a = process.argv.slice(2);
      fs.appendFileSync(registro, a.join(' ') + '\n');
      let sit = ''; try { sit = fs.readFileSync(registro + '.sit', 'utf8').trim(); } catch (x) { sit = ''; }
      let r;
      if (a.indexOf('--so-ver') >= 0) r = a[0].indexOf(';') >= 0 ? { ok: false, erro: 'Neste teclado o sinal ; precisa de Shift ou AltGr: escolha outra tecla.' } : { ok: true, atalho: a[0], enviou: false };
      else if (sit === 'claude') r = { ok: false, naFrente: false, erro: 'A janela do Claude não recebe atalho do Deck: nada foi enviado.' };
      else r = { ok: true, atalho: a[0], enviou: true, ms: 5 };
      setTimeout(() => console.log(JSON.stringify(r)), 60);
    }) + ')(' + JSON.stringify(chamadasAtalho) + ');');
    const at = new Atalho({ exe: process.execPath, antes: [falsoAtalho] });
    const sitArq = (arq, s) => { if (s) fs.writeFileSync(arq + '.sit', s); else { try { fs.unlinkSync(arq + '.sit'); } catch (e) { /* já não existe */ } } };
    const mandados = () => linhas(chamadasAtalho), pedidosApps = () => linhas(chamadasApps);
    sitArq(chamadasApps, ''); sitArq(chamadasAtalho, '');

    // as listas fechadas são as mesmas no agente e nos helpers
    const csAbrir = lerS(path.join(__dirname, 'abrir-app.cs')), csAtalho = lerS(path.join(__dirname, 'atalho.cs'));
    const entreChaves = (cs, nome) => { const m = new RegExp(nome + ' = \\{([^}]*)\\}').exec(cs); return m ? (m[1].match(/"[^"]*"/g) || []).map(x => x.slice(1, -1)) : []; };
    const sinaisCs = (/const string SINAIS = "([^\n]*)";/.exec(csAtalho) || [])[1] || '', janelasCs = entreChaves(csAtalho, 'JANELAS').filter((x, i) => i % 3 === 0);
    conferir('listas fechadas iguais no agente e nos helpers: tipos de arquivo que não entram, modificadores, teclas com nome, sinais e janelas; o Claude não é destino de atalho em nenhum dos dois e o helper se recusa quando a janela dele está na frente',
      BLOQUEADAS.length > 40 && entreChaves(csAbrir, 'BLOQUEADAS').join(',') === BLOQUEADAS.join(',') && entreChaves(csAtalho, 'MODS').join(',') === AT_MODS.join(',') && entreChaves(csAtalho, 'NOMEADAS').join(',') === AT_NOMEADAS.join(',') &&
      sinaisCs.replace(/\\\\/g, '\\') === AT_SINAIS && AT_SINAIS.length === 11 && janelasCs.join(',') === AT_JANELAS.filter(Boolean).join(',') && AT_JANELAS.join(',') === ',resolve' && AT_JANELAS.indexOf('claude') < 0 &&
      csAtalho.indexOf('const string PROIBIDA = "claude";') > 0 && csAtalho.indexOf('string.Equals(nome, PROIBIDA, StringComparison.OrdinalIgnoreCase)') > 0,
      [entreChaves(csAbrir, 'BLOQUEADAS').length, BLOQUEADAS.length, sinaisCs, janelasCs.join(',')].join(' '));

    // a conferência da forma: caminho e atalho
    const B = '\\', dv = (t, p) => destinoValido(t, p);
    conferir('caminho de pasta ou arquivo: só disco local com o caminho inteiro; o arquivo precisa de extensão, e programa, script, instalador e atalho (.lnk) não entram',
      dv('pasta', 'D:' + B) === 'D:' + B && dv('pasta', 'D:' + B + 'Jobs' + B + '2026 12 04 - Cliente') === 'D:' + B + 'Jobs' + B + '2026 12 04 - Cliente' && dv('pasta', '"D:' + B + 'Jobs' + B + '"') === 'D:' + B + 'Jobs' &&
      dv('pasta', B + B + 'servidor' + B + 'pasta') === '' && dv('pasta', 'D:' + B + 'a' + B + '..' + B + 'b') === '' && dv('pasta', 'D:/Jobs') === '' && dv('pasta', 'Jobs') === '' && dv('pasta', 'D:' + B + 'a' + B + 'b ') !== 'D:' + B + 'a' + B + 'b ' && dv('pasta', 'D:' + B + 'a|b') === '' &&
      dv('arquivo', 'D:' + B + 'Jobs' + B + 'roteiro final.pdf') === 'D:' + B + 'Jobs' + B + 'roteiro final.pdf' && dv('arquivo', 'D:' + B + 'Jobs' + B + 'semext') === '' && dv('arquivo', 'D:' + B) === '' &&
      ['exe', 'BAT', 'cmd', 'ps1', 'vbs', 'js', 'msi', 'lnk', 'url', 'reg', 'scr', 'jar', 'py', 'hta'].every(x => dv('arquivo', 'D:' + B + 'a' + B + 'x.' + x) === '') && ['mp4', 'pdf', 'drp', 'txt', 'png', 'wav', 'xlsx'].every(x => dv('arquivo', 'D:' + B + 'a' + B + 'x.' + x) !== '') &&
      dv('outro', 'D:' + B + 'a') === '' && dv('pasta', 5) === '' && dv('pasta', 'D:' + B + 'a'.repeat(300)) === '');
    conferir('atalho: até três de Ctrl, Shift e Alt mais uma tecla da lista, escrito de vários jeitos, vira sempre a mesma forma; tecla Windows, duas teclas, modificador repetido e tecla fora da lista não entram',
      atalhoValido('Ctrl+Shift+S') === 'ctrl+shift+s' && atalhoValido('shift + ctrl + s') === 'ctrl+shift+s' && atalhoValido('alt+,') === 'alt+,' && atalhoValido('J') === 'j' && atalhoValido('Espaço') === 'espaco' && atalhoValido('control+PageDown') === 'ctrl+pgdn' &&
      atalhoValido('ctrl+alt+shift+delete') === 'ctrl+shift+alt+delete' && atalhoValido('F12') === 'f12' && atalhoValido('ctrl+' + B) === 'ctrl+' + B && atalhoValido('→') === 'direita' &&
      ['win+r', 'meta+r', 'cmd+r', 'ctrl+ctrl+s', 'a+b', 'ctrl+', 'ctrl++', '', 'f13', 'f0', 'ctrl+shift', 'shift', 'ab', 'ctrl+s+', '+s', 'ctrl+é', 'ctrl+!', 'x'.repeat(61)].every(x => atalhoValido(x) === '') && atalhoValido(null) === '' && atalhoValido(7) === '' &&
      atalhoBonito('ctrl+shift+s') === 'Ctrl+Shift+S' && atalhoBonito('alt+pgdn') === 'Alt+PgDn' && atalhoBonito('ctrl+esquerda') === 'Ctrl+←' && atalhoBonito('espaco') === 'Espaço');

    // catálogo e desenho
    const icoS = lerS(path.join(PAINEL, 'deck-icones.js'));
    conferir('catálogo: "Uma pasta do PC…", "Um arquivo do PC…" e "Atalho de teclado…" são teclas de toque (sem luz), com ícone desenhado no painel',
      ACOES['abrir:pasta'] && ACOES['abrir:pasta'].tipo === 'toque' && ACOES['abrir:pasta'].destino === 'pasta' && ACOES['abrir:arquivo'].tipo === 'toque' && ACOES['abrir:arquivo'].destino === 'arquivo' && ACOES['atalho'].tipo === 'toque' && ACOES['atalho'].atalho === true &&
      ['explorer', 'arquivo', 'teclado'].every(i => ICONES[i] && new RegExp('\\n  ' + i + ': \'').test(icoS)) && Object.keys(ACOES).every(id => ICONES[ACOES[id].ico]));

    // a lista: o que a conferência aceita, limpa e recusa
    const umaS = t => ({ grupos: [{ nome: 'G', teclas: [t] }] }), nS = t => normalizar(umaS(t)), tS = r => r.grupos[0] && r.grupos[0].teclas[0];
    const nP = nS({ nome: 'Jobs', acao: 'abrir:pasta', destino: '"D:' + B + 'Jobs' + B + '"' }), nA = nS({ nome: 'Rot', acao: 'abrir:arquivo', destino: 'D:' + B + 'Jobs' + B + 'roteiro.pdf', caminho: 'C:' + B + 'x.exe', teclas: 'ctrl+s' });
    const nT = nS({ nome: 'Salvar', acao: 'atalho', teclas: ' Shift + Ctrl + S ', para: 'resolve', destino: 'D:' + B + 'Jobs' }), nC = nS({ nome: 'Enter', acao: 'atalho', teclas: 'enter', para: 'claude' });
    const eP = nS({ nome: 'Sem', acao: 'abrir:pasta' }), eA = nS({ nome: 'Bat', acao: 'abrir:arquivo', destino: 'D:' + B + 'a' + B + 'roda.bat' }), eX = nS({ nome: 'Exe', acao: 'abrir:arquivo', destino: 'D:' + B + 'a' + B + 'prog.exe' }), eT = nS({ nome: 'Win', acao: 'atalho', teclas: 'win+r' }), eV = nS({ nome: 'Vazio', acao: 'atalho' });
    const nI = nS({ nome: 'Img', acao: 'app:claude', img: '0123456789abcdef' }), nI2 = nS({ nome: 'Img', acao: 'app:claude', img: '../config' }), nI3 = nS({ nome: 'Img', acao: 'app:claude', img: '0123456789ABCDEF' });
    conferir('lista: a tecla guarda só o caminho limpo (pasta ou arquivo) ou o atalho na forma do agente e a janela de destino; "claude" como destino de atalho não fica; campos de outra ação são descartados; nome de imagem só na forma certa',
      !nP.erros.length && tS(nP).destino === 'D:' + B + 'Jobs' && !nA.erros.length && tS(nA).destino === 'D:' + B + 'Jobs' + B + 'roteiro.pdf' && tS(nA).caminho === undefined && tS(nA).teclas === undefined &&
      !nT.erros.length && tS(nT).teclas === 'ctrl+shift+s' && tS(nT).para === 'resolve' && tS(nT).destino === undefined && !nC.erros.length && tS(nC).teclas === 'enter' && tS(nC).para === '' &&
      !nI.erros.length && tS(nI).img === '0123456789abcdef' && tS(nI2).img === undefined && tS(nI3).img === undefined, JSON.stringify([tS(nP), tS(nA), tS(nT), tS(nC)]));
    conferir('lista: tecla de pasta sem caminho, arquivo que roda comando (.bat), programa (.exe, com a dica de usar "Outro programa…"), atalho com a tecla Windows e atalho vazio são recusados com recado claro',
      [eP, eA, eX, eT, eV].every(e => e.erros.length >= 1 && e.grupos.every(g => !g.teclas.length)) && /Tecla "Sem".*pasta/.test(eP.erros[0]) && /\.bat roda comandos/.test(eA.erros[0]) && /Outro programa/.test(eX.erros[0]) && /"Win" precisa de um atalho/.test(eT.erros[0]) && /"Vazio" precisa de um atalho/.test(eV.erros[0]),
      JSON.stringify([eP.erros, eA.erros, eX.erros, eT.erros, eV.erros]));

    // o Deck com os helpers de mentira
    const arqS = path.join(pastaS, 'deck.json');
    const dkS = new Deck(resolve, apps, midia, { arq: arqS, atalho: at });
    const tkS = (e, nome) => { for (const g of e.grupos) for (const t of g.teclas) if (t.nome === nome) return t; return {}; };
    const apS = async nome => { await dorme(450); const foi = await dkS.apertar(tkS(dkS.estado(), nome).n, 'teste', dkS.rev); await dorme(60); return { foi, fim: dkS.estado() }; };
    let q0 = pedidosApps().length; const rev0S = dkS.rev;
    const semPasta = await dkS.gravar(umaS({ nome: 'Some', acao: 'abrir:pasta', destino: 'D:' + B + 'nao-existe' }));
    const semSinal = await dkS.gravar(umaS({ nome: 'Ponto e vírgula', acao: 'atalho', teclas: 'ctrl+;' }));
    const semModulo = await new Deck(resolve, apps, midia, { arq: path.join(pastaS, 'deck-sem.json') }).gravar(umaS({ nome: 'Salvar', acao: 'atalho', teclas: 'ctrl+s' }));
    conferir('gravar: pasta que o PC não acha e atalho que este teclado não tem (sinal que pede Shift) recusam a lista com o nome da tecla; sem o módulo de atalhos a tecla de atalho não é aceita; nada disso abre pasta nem manda tecla',
      semPasta.ok === false && /Some/.test(semPasta.erro) && /Não achei a pasta/.test(semPasta.erro) && semSinal.ok === false && /Ponto e vírgula/.test(semSinal.erro) && /Ctrl\+;/.test(semSinal.erro) && /Shift ou AltGr/.test(semSinal.erro) &&
      semModulo.ok === false && /não estão disponíveis/.test(semModulo.erro) && dkS.rev === rev0S && pedidosApps().slice(q0).every(l => /--so-ver$/.test(l)) && mandados().every(l => /--so-ver$/.test(l)),
      JSON.stringify([semPasta.erro, semSinal.erro, semModulo.erro]) + ' ' + pedidosApps().slice(q0).join('|') + ' ' + mandados().join('|'));

    const gS = await dkS.gravar({ rev: dkS.rev, grupos: [
      { nome: 'Abrir', teclas: [{ nome: 'Jobs', acao: 'abrir:pasta', destino: 'D:' + B + 'Jobs' + B + '2026 12 04 - Cliente' }, { nome: 'Roteiro', acao: 'abrir:arquivo', destino: '"D:' + B + 'Jobs' + B + 'roteiro final.pdf"' }, { nome: 'Outra', acao: 'abrir:pasta', destino: 'D:' + B + 'Jobs' + B + 'reaproveita' + B }] },
      { nome: 'Teclado', teclas: [{ nome: 'Salvar como', acao: 'atalho', teclas: 'Ctrl+Shift+S' }, { nome: 'Corte', acao: 'atalho', teclas: 'ctrl+b', para: 'resolve' }] }] });
    const eS = dkS.estado(), defS = dkS.definicao(), txtS = JSON.stringify(eS), dS = n => { for (const g of defS.grupos) for (const t of g.teclas) if (t.nome === n) return t; return {}; };
    conferir('gravar: a lista entra; o controle recebe o caminho, o atalho e a janela de destino; o celular recebe só o desenho de sempre (tecla de toque, sem luz), sem caminho, sem atalho e sem destino',
      gS.ok === true && dS('Jobs').destino === 'D:' + B + 'Jobs' + B + '2026 12 04 - Cliente' && dS('Roteiro').destino === 'D:' + B + 'Jobs' + B + 'roteiro final.pdf' && dS('Outra').destino === 'D:' + B + 'Jobs' + B + 'reaproveita' &&
      dS('Salvar como').teclas === 'ctrl+shift+s' && dS('Salvar como').para === '' && dS('Corte').para === 'resolve' && defS.janelas.map(j => j.id).join(',') === ',resolve' && defS.limite.imgLado === 128 &&
      defS.acoes.filter(a => a.destino).map(a => a.id + '=' + a.destino).join(',') === 'abrir:pasta=pasta,abrir:arquivo=arquivo' && defS.acoes.filter(a => a.atalho).map(a => a.id).join(',') === 'atalho' &&
      ['Jobs', 'Roteiro', 'Outra', 'Salvar como', 'Corte'].every(n => { const t = tkS(eS, n); return Object.keys(t).sort().join(',') === 'ico,lig,n,nome,tipo' && t.tipo === 'toque' && t.lig == null; }) &&
      ['roteiro', 'Cliente', 'reaproveita', 'ctrl', '"destino"', '"teclas":"', '"para"', '"acao"', '"resolve"}', ':"resolve"'].every(x => txtS.indexOf(x) < 0), gS.erro || txtS.slice(0, 400));

    q0 = pedidosApps().length;
    const aJobs = await apS('Jobs'), pJobs = pedidosApps().slice(q0).join('|'); q0 = pedidosApps().length;
    const aRot = await apS('Roteiro'), pRot = pedidosApps().slice(q0).join('|'); q0 = pedidosApps().length;
    const aOutra = await apS('Outra'), pOutra = pedidosApps().slice(q0).join('|');
    conferir('tecla de pasta e tecla de arquivo: o helper recebe só o tipo e o caminho guardado no PC; quando o Windows aceita mas nenhuma janela nova aparece, a tecla avisa que pediu',
      aJobs.foi === true && pJobs === '--abrir pasta D:' + B + 'Jobs' + B + '2026 12 04 - Cliente' && aJobs.fim.aviso === '' && aJobs.fim.ocupada === 0 && aRot.foi === true && pRot === '--abrir arquivo D:' + B + 'Jobs' + B + 'roteiro final.pdf' && aRot.fim.aviso === '' &&
      aOutra.foi === true && pOutra === '--abrir pasta D:' + B + 'Jobs' + B + 'reaproveita' && /Pedi ao Windows para abrir a pasta/.test(aOutra.fim.aviso), [pJobs, pRot, pOutra, aOutra.fim.aviso].join(' / '));

    let m0 = mandados().length; q0 = pedidosApps().length;
    const aSalvar = await apS('Salvar como'), mSalvar = mandados().slice(m0).join('|'), pSalvar = pedidosApps().slice(q0).join('|'); m0 = mandados().length; q0 = pedidosApps().length;
    const aCorte = await apS('Corte'), mCorte = mandados().slice(m0).join('|'), pCorte = pedidosApps().slice(q0).join('|'); m0 = mandados().length; q0 = pedidosApps().length;
    sitArq(chamadasApps, 'atras');
    const aAtras = await apS('Corte'), mAtras = mandados().slice(m0).join('|'), pAtras = pedidosApps().slice(q0).join('|'); m0 = mandados().length; q0 = pedidosApps().length;
    sitArq(chamadasApps, 'fechado');
    const aFechado = await apS('Corte'), mFechado = mandados().slice(m0).join('|'), pFechado = pedidosApps().slice(q0).join('|'); m0 = mandados().length;
    sitArq(chamadasApps, ''); sitArq(chamadasAtalho, 'claude');
    const aClaude = await apS('Salvar como'), mClaude = mandados().slice(m0).join('|');
    sitArq(chamadasAtalho, '');
    conferir('tecla de atalho: sem programa escolhido o atalho vai direto (ninguém é trazido para a frente); com o Resolve escolhido ele é conferido, vem para a frente se estiver atrás e o helper recebe "--janela resolve"; com o Resolve fechado nada é enviado nem aberto',
      aSalvar.foi === true && mSalvar === 'ctrl+shift+s' && pSalvar === '' && aSalvar.fim.aviso === '' && mCorte === 'ctrl+b --janela resolve' && pCorte === 'resolve --so-ver' && aCorte.fim.aviso === '' &&
      mAtras === 'ctrl+b --janela resolve' && pAtras === 'resolve --so-ver|resolve' && aAtras.fim.aviso === '' && mFechado === '' && pFechado === 'resolve --so-ver' && /Resolve está fechado/.test(aFechado.fim.aviso),
      [mSalvar, pSalvar, mCorte, pCorte, mAtras, pAtras, mFechado, pFechado, aFechado.fim.aviso].join(' / '));
    conferir('tecla de atalho com a janela do Claude na frente: o helper não manda e a tecla mostra o recado dele; o atalho nunca vai escrito no registro do agente',
      aClaude.foi === true && mClaude === 'ctrl+shift+s' && /janela do Claude/.test(aClaude.fim.aviso) && aClaude.fim.ocupada === 0 && lerS(path.join(__dirname, 'atalho.js')).indexOf("log('atalho: ' + (r.ok ? 'enviado'") > 0, mClaude + ' / ' + aClaude.fim.aviso);
    const foraDaLista = await at.enviar('Ctrl+S', ''), foraJanela = await at.enviar('ctrl+s', 'claude'), semHelper = await new Atalho({ exe: path.join(tmp, 'nao-existe.exe') }).enviar('ctrl+s', '');
    conferir('módulo de atalhos: só manda o atalho já na forma do agente e para uma janela da lista; sem o helper compilado diz como compilar', foraDaLista.ok === false && foraJanela.ok === false && mandados().length === m0 + 1 && semHelper.ok === false && /instalar\.js/.test(semHelper.erro),
      JSON.stringify([foraDaLista, foraJanela, semHelper]));

    // imagem própria
    const png = (larg, alt, recheio) => {
      const pedaco = (tipo, dados) => { const t = Buffer.from(tipo, 'latin1'), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(dados.length); c.writeUInt32BE(zlib.crc32(Buffer.concat([t, dados])) >>> 0); return Buffer.concat([n, t, dados, c]); };
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(larg, 0); ihdr.writeUInt32BE(alt, 4); ihdr[8] = 8; ihdr[9] = 6;
      const px = Buffer.alloc(alt * (1 + larg * 4), 0x80); for (let y = 0; y < alt; y++) px[y * (1 + larg * 4)] = 0;
      const partes = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pedaco('IHDR', ihdr)];
      if (recheio) partes.push(pedaco('tEXt', Buffer.concat([Buffer.from('Comment\0', 'latin1'), crypto.randomBytes(recheio)])));
      partes.push(pedaco('IDAT', zlib.deflateSync(px)), pedaco('IEND', Buffer.alloc(0)));
      return Buffer.concat(partes);
    };
    const b64 = b => b.toString('base64'), p64 = png(64, 64);
    const g1 = dkS.guardarImagem(b64(p64)), g1b = dkS.guardarImagem(b64(p64)), naPasta = () => { try { return fs.readdirSync(dkS.pastaImg).sort(); } catch (e) { return []; } };
    const guardada = g1.ok ? fs.readFileSync(path.join(dkS.pastaImg, g1.img + '.png')) : Buffer.alloc(0);
    conferir('imagem própria: o PNG pequeno e quadrado é guardado ao lado da lista, com o nome tirado do conteúdo; a mesma imagem mandada duas vezes é um arquivo só',
      g1.ok === true && /^[0-9a-f]{16}$/.test(g1.img) && g1b.img === g1.img && naPasta().join(',') === g1.img + '.png' && guardada.equals(p64) && dkS.pastaImg === path.join(pastaS, 'deck-img') &&
      g1.img === crypto.createHash('sha256').update(p64).digest('hex').slice(0, 16), JSON.stringify(g1) + ' ' + naPasta().join(','));
    const ruins = [b64(png(64, 32)), b64(png(300, 300)), b64(png(8, 8)), b64(Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(200)])), 'não é base64!', b64(png(64, 64, 130 * 1024)), b64(p64.slice(0, p64.length - 12)), '', null, 12, b64(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'.repeat(3)))];
    const rRuins = ruins.map(x => dkS.guardarImagem(x));
    conferir('imagem própria: não quadrada, grande demais (lado ou peso), pequena demais, que não é PNG, PNG cortado e pedido malformado são recusados e nada vai para o disco',
      rRuins.every(r => r.ok === false && typeof r.erro === 'string' && r.erro.length > 5) && naPasta().length === 1, JSON.stringify(rRuins.map(r => r.ok)) + ' ' + naPasta().length);

    const comImg = await dkS.gravar({ rev: dkS.rev, grupos: [{ nome: 'I', teclas: [{ nome: 'Logo', acao: 'app:claude', img: g1.img }, { nome: 'Fantasma', acao: 'app:claude', img: 'abcdef0123456789' }] }] });
    const comImg2 = await dkS.gravar({ rev: dkS.rev, grupos: [{ nome: 'I', teclas: [{ nome: 'Logo', acao: 'app:claude', img: g1.img }, { nome: 'Normal', acao: 'app:claude' }] }] });
    const eI = dkS.estado(), temImg = tkS(eI, 'Logo').img, semImg = 'img' in tkS(eI, 'Normal');
    fs.renameSync(path.join(dkS.pastaImg, g1.img + '.png'), path.join(dkS.pastaImg, 'guardada.tmp'));
    const somiu = 'img' in tkS(dkS.estado(), 'Logo');
    fs.renameSync(path.join(dkS.pastaImg, 'guardada.tmp'), path.join(dkS.pastaImg, g1.img + '.png'));
    conferir('imagem própria na tecla: lista com imagem que não está guardada é recusada; com a imagem guardada, o celular recebe só o nome dela (e nada nas teclas sem imagem); se o arquivo some do disco, a tecla volta ao ícone',
      comImg.ok === false && /Fantasma/.test(comImg.erro) && /escolha a imagem de novo/.test(comImg.erro) && comImg2.ok === true && temImg === g1.img && semImg === false && somiu === false && tkS(dkS.estado(), 'Logo').img === g1.img &&
      dkS.definicao().imagens.join(',') === g1.img, [comImg.erro, temImg, semImg, somiu].join(' / '));

    // a limpeza: sai do disco só a imagem sem uso (nem nesta lista nem na anterior) e que já tem mais de uma hora
    const dkL = new Deck(resolve, apps, midia, { arq: path.join(pastaS, 'limpa', 'deck.json') }); fs.mkdirSync(path.join(pastaS, 'limpa'), { recursive: true });
    const iA = dkL.guardarImagem(b64(png(32, 32))).img, iB = dkL.guardarImagem(b64(png(48, 48))).img, iC = dkL.guardarImagem(b64(png(80, 80))).img, iD = dkL.guardarImagem(b64(png(96, 96))).img;
    const l1 = await dkL.gravar({ rev: dkL.rev, grupos: [{ nome: 'L', teclas: [{ nome: 'D', acao: 'app:claude', img: iD }] }] });
    const velho = new Date(Date.now() - 2 * 3600000); [iA, iB, iD].forEach(i => fs.utimesSync(path.join(dkL.pastaImg, i + '.png'), velho, velho));
    const l2 = await dkL.gravar({ rev: dkL.rev, grupos: [{ nome: 'L', teclas: [{ nome: 'A', acao: 'app:claude', img: iA }] }] });
    const ficaram = Array.from(dkL.imagens()).sort().join(','), esperadas = [iA, iC, iD].sort().join(',');
    const l3 = await dkL.gravar({ rev: dkL.rev, grupos: [{ nome: 'L', teclas: [{ nome: 'Sem', acao: 'app:claude' }] }] }), depois3 = Array.from(dkL.imagens()).sort().join(',');
    const l4 = await dkL.gravar({ rev: dkL.rev, grupos: [{ nome: 'L', teclas: [{ nome: 'Sem 2', acao: 'app:claude' }] }] }), depois4 = Array.from(dkL.imagens()).sort().join(',');
    conferir('limpeza das imagens: ao trocar a lista sai do disco só a imagem antiga que nem a lista em uso nem a anterior usam; a recém-mandada (menos de uma hora) e a da lista anterior ficam',
      [iA, iB, iC, iD].every(i => /^[0-9a-f]{16}$/.test(i)) && new Set([iA, iB, iC, iD]).size === 4 && l1.ok && l2.ok && ficaram === esperadas && l3.ok && depois3 === [iA, iC].sort().join(',') && l4.ok && depois4 === iC,
      [ficaram, esperadas, depois3, depois4].join(' / '));
    conferir('pedido de imagem pelo painel: só o nome na forma certa vira caminho de arquivo, sempre dentro da pasta das imagens',
      dkL.arquivoImagem('/deck-img/' + iC + '.png') === path.join(dkL.pastaImg, iC + '.png') && ['/deck-img/' + iC, '/deck-img/' + iC + '.jpg', '/deck-img/../config.json', '/deck-img/' + iC.toUpperCase() + '.png', '/deck-img/' + iC + '.png/x', '/deck-img/a/' + iC + '.png', '/deck-img/%2e%2e/deck.json', '', null].every(c => dkL.arquivoImagem(c) === ''));

    // pelo servidor: a rota do controle e a entrega ao painel
    const grande = png(128, 128, 70 * 1024), viaAdmin = await admin('deck/imagem', { png: b64(grande) });
    const pega = viaAdmin.ok ? await fetch(base + '/deck-img/' + viaAdmin.img + '.png') : null, corpoPega = pega ? Buffer.from(await pega.arrayBuffer()) : Buffer.alloc(0);
    const st = async c => (await fetch(base + c)).status;
    const semCab = await cru({ method: 'POST', path: '/api/admin/deck/imagem', headers: { 'Content-Type': 'application/json' } }, JSON.stringify({ png: b64(p64) }));
    const deFora = await cru({ method: 'POST', path: '/api/admin/deck/imagem', headers: { 'Content-Type': 'application/json', 'x-painel': '1', Host: '192.168.0.50:' + PORTA } }, JSON.stringify({ png: b64(p64) }));
    const gordo = await admin('deck/gravar', { grupos: [{ nome: 'G', teclas: [{ nome: 'A', acao: 'app:claude' }] }], recheio: 'x'.repeat(70 * 1024) });
    const lidoAdm = await admin('deck/ler');
    conferir('servidor: o controle manda a imagem (a única rota do controle que aceita mais de 64 KB) e o painel a busca pelo nome; sem o cabeçalho do controle ou vindo de outro endereço é recusado; nome fora da forma ou inexistente dá 404',
      viaAdmin.ok === true && /^[0-9a-f]{16}$/.test(viaAdmin.img) && grande.length > 64 * 1024 && pega.status === 200 && /^image\/png/.test(pega.headers.get('content-type') || '') && corpoPega.equals(grande) &&
      semCab === 403 && deFora === 403 && gordo.ok === false && await st('/deck-img/' + 'f'.repeat(16) + '.png') === 404 && await st('/deck-img/..%2Fconfig.json') === 404 && await st('/deck-img/' + viaAdmin.img) === 404 &&
      lidoAdm.ok === true && lidoAdm.deck.imagens.indexOf(viaAdmin.img) >= 0 && lidoAdm.deck.janelas.length === 2, JSON.stringify([viaAdmin, pega && pega.status, semCab, deFora, gordo.ok]));

    // o painel e o controle
    const jsS = lerS(path.join(PAINEL, 'painel.js')), cssS = lerS(path.join(PAINEL, 'painel.css')), admS = lerS(path.join(PAINEL, 'admin.html'));
    conferir('painel e controle: o painel desenha a imagem própria no lugar do ícone (e volta ao desenho se ela não carregar) e redesenha quando a imagem muda; o controle tem o campo do caminho, a captura de atalho com a janela de destino e a escolha da imagem',
      jsS.indexOf('<span class="ico foto"><img src="/deck-img/') > 0 && jsS.indexOf("[t.n, t.tipo, t.ico, t.nome, t.img || ''].join(',')") > 0 && jsS.indexOf("im.parentNode.classList.add('sem')") > 0 && cssS.indexOf('.pag .tecla .ico.foto img{') > 0 && cssS.indexOf('.pag .tecla .ico.foto.sem img{display:none}') > 0 &&
      admS.indexOf('data-dkc="destino"') > 0 && admS.indexOf('data-dkc="teclas"') > 0 && admS.indexOf('data-dk="capturar"') > 0 && admS.indexOf('data-dkc="para"') > 0 && admS.indexOf('id="dk-arq-img"') > 0 && admS.indexOf("post('deck/imagem', { png: b64 })") > 0 &&
      admS.indexOf('A janela do Claude nunca recebe atalho do Deck') > 0 && admS.indexOf("avisar('A tecla Windows não entra em atalho do Deck.')") > 0);
    dkS.assistir(-1); dkL.assistir(-1);
  }

  {
    console.log('\nPágina do PC: discos, clima, tocando agora e os botões de mídia');
    const lerP = f => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
    const GiB = 2 ** 30, BS = 4096, ST = { 'C:\\': [100, 5], 'D:\\': [2000, 500], 'Q:\\': [0.5, 0.2], 'F:\\': [1000, 50] };
    const statfsFalso = p => ST[p] ? Promise.resolve({ bsize: BS, blocks: ST[p][0] * GiB / BS, bavail: ST[p][1] * GiB / BS }) : Promise.reject(Object.assign(new Error('não existe'), { code: 'ENOENT' }));
    const pcD = new Pc({ sensoresUrl: 'http://127.0.0.1:1/x' }, { listar: async () => [{ letra: 'C:', nome: 'Sistema' }, { letra: 'D:', nome: 'Dados' }, { letra: 'E:', nome: 'Tirado' }, { letra: 'Q:', nome: 'Pendrive' }], statfs: statfsFalso });
    const dA = await pcD.lerDiscos();
    const pcF = new Pc({ sensoresUrl: 'http://127.0.0.1:1/x' }, { listar: async () => null, statfs: statfsFalso }), dF = await pcF.lerDiscos();
    conferir('discos: espaço livre em GB do Windows (1024³) de cada disco da lista; disco que não responde e disco menor que 1 GB ficam de fora; sem a lista do Windows valem as letras que respondem',
      JSON.stringify(dA) === JSON.stringify([{ letra: 'C:', nome: 'Sistema', totalGb: 100, livreGb: 5, uso: 95 }, { letra: 'D:', nome: 'Dados', totalGb: 2000, livreGb: 500, uso: 75 }]) &&
      dF.map(d => d.letra).join(',') === 'C:,D:,F:' && pcD.discos === dA, JSON.stringify([dA, dF]));

    // clima: a forma da cidade e a leitura da previsão
    const cv = cidadeValida, ic = interpretarClima;
    conferir('clima: cidade guardada só com nome e posição válidos (duas casas); a previsão vira temperatura, texto, desenho de dia ou de noite, máxima, mínima e chuva',
      JSON.stringify(cv({ nome: ' Cidade  Teste, Estado ', lat: -12.3456, lon: -45.6789, extra: 1 })) === JSON.stringify({ nome: 'Cidade Teste, Estado', lat: -12.35, lon: -45.68 }) &&
      cv({ nome: 'A', lat: 91, lon: 0 }) === null && cv({ nome: 'A', lat: 0, lon: 181 }) === null && cv({ nome: '', lat: 0, lon: 0 }) === null && cv({ nome: '<script>', lat: 0, lon: 0 }) === null && cv(null) === null && cv('x') === null &&
      JSON.stringify(ic({ current: { temperature_2m: 21.6, apparent_temperature: 23.2, weather_code: 2, is_day: 1 }, daily: { temperature_2m_max: [27.4], temperature_2m_min: [15.5], precipitation_probability_max: [40] } })) ===
        JSON.stringify({ temp: 22, sensacao: 23, texto: 'Parcialmente nublado', ico: 'parcial', dia: true, max: 27, min: 16, chuva: 40 }) &&
      ic({ current: { temperature_2m: 10, weather_code: 0, is_day: 0 } }).ico === 'noite' && ic({ current: { temperature_2m: 10, weather_code: 95, is_day: 0 } }).ico === 'trovoada' && ic({ current: { temperature_2m: 10, weather_code: 777 } }).texto === '' &&
      ic({ current: { temperature_2m: 'quente' } }) === null && ic({}) === null && ic(null) === null);

    // clima: o módulo com a rede de mentira (sem painel olhando, só pede quando chamado)
    const cfgC = { clima: null }, urlsC = [], cl = new Clima(cfgC, { buscar: u => { urlsC.push(u); return buscarClima(u); } });
    const e0 = cl.estado(), l0 = await cl.ler(), n0 = urlsC.length;
    cfgC.clima = { nome: 'Cidade Teste, Estado Teste, País Teste', lat: -12.35, lon: -45.68 };
    const e1 = await cl.ler(), n1 = urlsC.length, e2 = await cl.ler(), n2 = urlsC.length;
    climaFalso.modo = 'erro'; const e3 = await cl.ler(true); const e4 = await cl.ler(); const n4 = urlsC.length, erroC = cl.erro; climaFalso.modo = 'ok';
    const vistosC = []; cl.on('clima', x => vistosC.push(x));
    cfgC.clima = { nome: 'Outra, Lugar', lat: 1, lon: 2 }; cl.trocou();
    conferir('clima: desligado não pede nada; com a cidade, pede só a posição com duas casas e guarda por 15 min; falha vira "Sem clima agora" e não insiste; trocar a cidade esquece o que tinha e avisa',
      e0 === null && l0 === null && n0 === 0 && e1 && e1.temp === 22 && e1.cidade === 'Cidade Teste' && e1.texto === 'Parcialmente nublado' && n1 === 1 && /latitude=-12\.35&longitude=-45\.68&/.test(urlsC[0]) && urlsC[0].indexOf('Cidade') < 0 &&
      e2.temp === 22 && n2 === 1 && e3 && e3.temp === 22 && e4.temp === 22 && n4 === 2 && erroC === 'Sem clima agora' && vistosC.length === 1 && vistosC[0].cidade === 'Outra' && typeof vistosC[0].temp !== 'number',
      JSON.stringify([e0, e1, e3, n1, n2, n4, vistosC]) + ' ' + urlsC.join(' | '));
    const nA0 = urlsC.length, curto = await cl.procurar('a'), tags = await cl.procurar('<b>'), nP = urlsC.length, achou = await cl.procurar('  Cidade   Teste '), nP2 = urlsC.length;
    climaFalso.modo = 'erro'; const semRede = await cl.procurar('Cidade Teste'); climaFalso.modo = 'ok';
    conferir('clima: a busca pede o nome escrito e devolve só cidades com posição válida e nome sem marcação; texto curto ou com < > nem sai do PC; sem rede, recado claro',
      curto.ok === false && tags.ok === false && nP === nA0 && nP2 === nP + 1 && /name=Cidade%20Teste&count=6&language=pt/.test(urlsC[nP]) &&
      achou.ok === true && JSON.stringify(achou.cidades) === JSON.stringify([{ nome: 'Cidade Teste, Estado Teste, País Teste', lat: -12.35, lon: -45.68 }, { nome: 'Cidade Teste, Outro País', lat: 10.11, lon: 20.22 }]) &&
      semRede.ok === false && /sem internet/.test(semRede.erro), JSON.stringify([curto, achou, semRede]));

    // tocando agora: nomes dos apps e a leitura do helper
    conferir('tocando agora: o id do Windows vira o nome do app; linha de erro não muda nada; nada tocando vira vazio; título e artista cortados e sem caracteres de controle',
      nomeApp('Spotify.exe') === 'Spotify' && nomeApp('SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify') === 'Spotify' && nomeApp('Chrome') === 'Chrome' && nomeApp('308046B0AF4A39CB') === 'Firefox' && nomeApp('msedge.exe') === 'Edge' &&
      nomeApp('Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic') === 'Media Player' && nomeApp('claude.exe') === 'Claude' && nomeApp('C:\\Apps\\MeuPlayer.exe') === 'MeuPlayer' && nomeApp('') === '' &&
      interpretarAgora({ ok: false, erro: 'x' }) === undefined && interpretarAgora({ ok: true, app: '' }) === null &&
      JSON.stringify(interpretarAgora({ ok: true, app: 'Spotify.exe', titulo: 'Faixa\u0007 boa', artista: 'x'.repeat(200), estado: 'voando' })) === JSON.stringify({ app: 'Spotify', titulo: 'Faixa  boa', artista: 'x'.repeat(120), estado: 'parado' }));

    // o servidor: um painel conectado liga o clima e o tocando agora; o controle escolhe a cidade; privacidade; botões de mídia
    const pm = [], wp = new WebSocket('ws://127.0.0.1:' + PORTA + '/ws');
    await new Promise(r => wp.on('open', r));
    wp.on('message', d => pm.push(JSON.parse(String(d))));
    wp.send(JSON.stringify({ t: 'ola' })); await dorme(500);
    const ola = pm.find(m => m.t === 'ola');
    const buscaAdm = await admin('clima/buscar', { texto: 'Cidade Teste' }), nU = urlsClima.length;
    const liga = await admin('config', { clima: buscaAdm.cidades && buscaAdm.cidades[0] }); await dorme(400);
    const cfgSalva = JSON.parse(lerP(path.join(tmp, 'config.json')) || '{}').clima, msgClima = pm.filter(m => m.t === 'clima').pop(), estAdm = await (await fetch(base + '/api/admin/estado')).json();
    const ruim = await admin('config', { clima: { nome: 'X', lat: 300, lon: 1 } }), ruim2 = await admin('config', { clima: 'Cidade' });
    const desl = await admin('config', { clima: null }); await dorme(300); const msgDesl = pm.filter(m => m.t === 'clima').pop();
    conferir('servidor: o "ola" traz o clima (desligado) e o tocando agora; o controle procura e escolhe a cidade, ela fica gravada e o painel recebe o clima na hora; cidade inválida é recusada; desligar manda vazio',
      ola && 'clima' in ola && ola.clima === null && 'agora' in ola && buscaAdm.ok === true && buscaAdm.cidades.length === 2 && liga.ok === true && JSON.stringify(cfgSalva) === JSON.stringify({ nome: 'Cidade Teste, Estado Teste, País Teste', lat: -12.35, lon: -45.68 }) &&
      msgClima && msgClima.clima && msgClima.clima.temp === 22 && msgClima.clima.cidade === 'Cidade Teste' && urlsClima.length === nU + 1 && estAdm.clima && estAdm.clima.cidade.lat === -12.35 && estAdm.clima.agora.temp === 22 &&
      ruim.ok === false && /Clima: escolha a cidade/.test(ruim.erro) && ruim2.ok === false && desl.ok === true && cfg.clima === null && msgDesl && msgDesl.clima === null,
      JSON.stringify([ola && ola.clima, buscaAdm, liga, cfgSalva, msgClima, ruim, desl, msgDesl]).slice(0, 500));

    fs.writeFileSync(linhaAgora, JSON.stringify({ ok: true, app: 'Spotify.exe', titulo: 'Música de teste', artista: 'Banda de teste', estado: 'tocando' })); await dorme(500);
    const ag1 = pm.filter(m => m.t === 'agora').pop();
    await admin('config', { privacidade: true }); await dorme(300); const ag2 = pm.filter(m => m.t === 'agora').pop();
    await admin('config', { privacidade: false }); await dorme(300); const ag3 = pm.filter(m => m.t === 'agora').pop();
    const nAg0 = pm.filter(m => m.t === 'agora').length;
    fs.writeFileSync(linhaAgora, JSON.stringify({ ok: false, erro: 'falha qualquer' })); await dorme(300); const nAg = pm.filter(m => m.t === 'agora').length;
    fs.writeFileSync(linhaAgora, JSON.stringify({ ok: true, app: 'Spotify.exe', titulo: 'Música de teste', artista: 'Banda de teste', estado: 'pausado' })); await dorme(400); const ag4 = pm.filter(m => m.t === 'agora').pop();
    conferir('servidor: o que está tocando chega ao painel; com a privacidade ligada vão só o app e o estado; linha de erro do helper não muda nada; pausar chega',
      ag1 && JSON.stringify(ag1.agora) === JSON.stringify({ app: 'Spotify', titulo: 'Música de teste', artista: 'Banda de teste', estado: 'tocando' }) &&
      ag2 && ag2.agora.titulo === '' && ag2.agora.artista === '' && ag2.agora.privado === true && ag2.agora.app === 'Spotify' && JSON.stringify(ag2).indexOf('Banda') < 0 &&
      ag3 && ag3.agora.titulo === 'Música de teste' && nAg === nAg0 && ag4 && ag4.agora.estado === 'pausado',
      JSON.stringify([ag1, ag2, ag3, ag4]));

    const tm0 = tocadas().length;
    for (const tecla of ['play', 'proxima', 'anterior', 'volmais', 'mudo', 'qualquer', '']) wp.send(JSON.stringify({ t: 'midia', tecla }));
    wp.send(JSON.stringify({ t: 'midia' })); await dorme(900);
    conferir('botões de mídia do painel: só tocar/pausar, próxima e anterior chegam ao helper de mídia; volume, mudo e o resto são ignorados', tocadas().slice(tm0).sort().join('|') === 'anterior|play|proxima', tocadas().slice(tm0).join('|'));

    // o helper do tocando agora sai quando o agente fecha a entrada dele
    const saiuAntes = lerP(linhaAgora + '.saiu').length; agoraT.fechar(); await dorme(800);
    const semExe = new Agora({ exe: path.join(tmp, 'nao-existe.exe') });
    conferir('tocando agora: fechar a entrada encerra o helper; sem o helper compilado diz como compilar e não tenta abrir', lerP(linhaAgora + '.saiu').length > saiuAntes && agoraT.proc === null && /instalar\.js/.test(semExe.motivo()));
    wp.close();

    // o painel, o controle e os helpers
    const ixP = lerP(path.join(PAINEL, 'index.html')), jsP = lerP(path.join(PAINEL, 'painel.js')), cssP = lerP(path.join(PAINEL, 'painel.css')), admP = lerP(path.join(PAINEL, 'admin.html'));
    const csAg = lerP(path.join(__dirname, 'agora.cs')), inst = lerP(path.join(__dirname, '..', 'instalar.js'));
    conferir('painel, controle e helper: a página do PC existe à direita do Uso, com os seis cartões, nos três visuais; recebe clima e tocando agora; os botões mandam só a tecla; a base mostra a temperatura; o controle escolhe a cidade; o helper do tocando agora só lê e é compilado pelo instalar.js',
      /id="pag-pc"/.test(ixP) && /data-pag="2" aria-label="PC agora"/.test(ixP) && ['c-cpu', 'c-gpu', 'c-ram', 'c-dis', 'c-cli', 'c-toc'].every(c => ixP.indexOf('cartao ' + c + '"') > 0) && (ixP.match(/data-midia="/g) || []).length === 3 &&
      jsP.indexOf('PCPAG = 2') > 0 && jsP.indexOf("m.t === 'clima'") > 0 && jsP.indexOf("m.t === 'agora'") > 0 && jsP.indexOf("enviar({ t: 'midia', tecla: b.getAttribute('data-midia') })") > 0 && jsP.indexOf("' · ' + clima.temp + '°'") > 0 &&
      cssP.indexOf('.pag-pc{left:200vw}') > 0 && ['poster', 'console', 'limpo'].every(v => cssP.indexOf('[data-abas=' + v + '] .pag-pc{grid-template-columns') >= 0) &&
      admP.indexOf('id="cfg-clima-busca"') > 0 && admP.indexOf("post('clima/buscar', { texto: t })") > 0 && admP.indexOf('id="btn-clima-desligar"') > 0 &&
      /GetCurrentSession\(\)/.test(csAg) && !/TryTogglePlayPause|TryPlayAsync|TryPauseAsync|TrySkip|TryStop|TryChange/.test(csAg) && inst.indexOf("'agora.cs')") > 0 && inst.indexOf('Windows.Media.winmd') > 0);
  }

  {
    console.log('\nFase 3: PC parado, fontes próprias e entrada e saída da arte do mascote');
    const lerF = f => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
    // PC parado, pelo servidor: um painel conectado liga o helper; passou do limite, o painel recebe "ocioso"
    const om = [], wo = new WebSocket('ws://127.0.0.1:' + PORTA + '/ws');
    await new Promise(r => wo.on('open', r));
    wo.on('message', d => om.push(JSON.parse(String(d))));
    wo.send(JSON.stringify({ t: 'ola' })); await dorme(400);
    const olaO = om.find(m => m.t === 'ola'), lim0 = cfg.pcParadoMin;
    fs.writeFileSync(segOcioso, String(lim0 * 60 + 5)); await dorme(400); const on1 = om.filter(m => m.t === 'ocioso').pop();
    fs.writeFileSync(segOcioso, 'erro'); await dorme(300); const nErro = om.filter(m => m.t === 'ocioso').length;
    fs.writeFileSync(segOcioso, '2'); await dorme(300); const on2 = om.filter(m => m.t === 'ocioso').pop();
    fs.writeFileSync(segOcioso, String(lim0 * 60 + 5)); await dorme(300);
    const zero = await admin('config', { pcParadoMin: 0 }); await dorme(300); const on3 = om.filter(m => m.t === 'ocioso').pop();
    const neg = await admin('config', { pcParadoMin: -3 }), cfgNeg = cfg.pcParadoMin; await admin('config', { pcParadoMin: 999 }); const cfgMax = cfg.pcParadoMin;
    await admin('config', { pcParadoMin: 1 }); await dorme(300); const on4 = om.filter(m => m.t === 'ocioso').pop();
    await admin('config', { pcParadoMin: lim0, brilhoPcParado: 3 }); const brP = cfg.brilhoPcParado; await admin('config', { brilhoPcParado: 10 });
    const estO = await (await fetch(base + '/api/admin/estado')).json(), cfgP = om.filter(m => m.t === 'cfg').pop();
    conferir('PC parado: o painel recebe "parado" ao passar do limite e "voltou" quando mexem; linha de erro do helper não muda nada; limite 0 desliga; minutos fora de 0 a 240 são ignorados ou cortados; brilho mínimo 5%',
      olaO && olaO.ocioso === false && on1 && on1.on === true && om.filter(m => m.t === 'ocioso').length >= 2 && nErro === om.filter(m => m.t === 'ocioso').indexOf(on2) && on2.on === false &&
      zero.ok === true && on3 && on3.on === false && cfgNeg === 0 && neg.ok === true && cfgMax === 240 && on4 && on4.on === true && brP === 5 && cfg.brilhoPcParado === 10 && cfg.pcParadoMin === lim0 &&
      estO.pcParado && typeof estO.pcParado.seg === 'number' && cfgP && cfgP.cfg.brilhoPcParado === 10, JSON.stringify([olaO && olaO.ocioso, on1, on2, on3, on4, cfgNeg, cfgMax, brP]));
    const oc2 = new Ocioso({ pcParadoMin: 1 }); const vistosOc = []; oc2.on('ocioso', p => vistosOc.push(p));
    oc2.seg = 59; oc2.avaliar(); oc2.seg = 60; oc2.avaliar(); oc2.avaliar(); oc2.fechar();
    conferir('PC parado: o limite é em minutos, avisa só quando muda, e sem o helper rodando o painel volta ao brilho normal; sem o helper compilado diz como compilar',
      vistosOc.join(',') === 'true,false' && oc2.seg === null && /instalar\.js/.test(new Ocioso({}, { exe: path.join(tmp, 'nao-existe.exe') }).motivo()));
    wo.close();

    // fontes próprias
    const pf = path.join(tmp, 'fontes'); fs.mkdirSync(pf, { recursive: true });
    for (const n of ['Titulo Bonito.woff2', 'mono.ttf', 'leia.txt', 'sem-extensao', '.escondida.ttf', 'a'.repeat(90) + '.otf']) fs.writeFileSync(path.join(pf, n), 'fonte de teste ' + n);
    fs.mkdirSync(path.join(pf, 'pasta.ttf'), { recursive: true });
    const lista = fontesMod.listar();
    conferir('fontes: a pasta é dados\\fontes; entram só arquivos com nome simples e extensão de fonte; o endereço do painel só abre o que está na lista',
      fontesMod.PASTA === pf && lista.join('|') === 'mono.ttf|Titulo Bonito.woff2' && fontesMod.arquivo('/fontes/mono.ttf') === path.join(pf, 'mono.ttf') && fontesMod.arquivo('/fontes/Titulo%20Bonito.woff2') === path.join(pf, 'Titulo Bonito.woff2') &&
      ['/fontes/leia.txt', '/fontes/..%2Fconfig.json', '/fontes/pasta.ttf', '/fontes/x.ttf', '/fontes/%E0%A4%A', '/fontes/a/mono.ttf', '/fontes/'].every(c => fontesMod.arquivo(c) === '') && !fontesMod.nomeValido('../a.ttf') && !fontesMod.nomeValido('a\\b.ttf'), lista.join('|'));
    const fm = [], wf2 = new WebSocket('ws://127.0.0.1:' + PORTA + '/ws');
    await new Promise(r => wf2.on('open', r)); wf2.on('message', d => fm.push(JSON.parse(String(d)))); wf2.send(JSON.stringify({ t: 'ola' })); await dorme(300);
    const escolhe = await admin('config', { fonteTitulo: 'Titulo Bonito.woff2', fonteMono: 'mono.ttf' }); await dorme(300);
    const cfgF = fm.filter(m => m.t === 'cfg').pop(), fora = await admin('config', { fonteTexto: 'leia.txt' }), fora2 = await admin('config', { fonteTexto: '../config.json' });
    const r1 = await fetch(base + '/fontes/mono.ttf'), r2 = await fetch(base + '/fontes/leia.txt'), r3 = await fetch(base + '/fontes/..%2Fconfig.json');
    const corpo1 = r1.status === 200 ? await r1.text() : '';
    const nAb = abertos().length, abre = await admin('fontes/pasta'), pedAb = abertos().slice(nAb).join('|');
    const volta = await admin('config', { fonteTitulo: '', fonteMono: '' }); await dorme(300); const cfgF2 = fm.filter(m => m.t === 'cfg').pop();
    const estF = await (await fetch(base + '/api/admin/estado')).json();
    conferir('fontes pelo servidor: escolher manda ao painel o endereço de cada uma; arquivo fora da lista é recusado; o painel baixa a fonte com o tipo certo e nada além da pasta; o controle abre a pasta no Explorer; vazio volta à padrão',
      escolhe.ok === true && cfgF && cfgF.cfg.fontes.titulo === '/fontes/Titulo%20Bonito.woff2' && cfgF.cfg.fontes.mono === '/fontes/mono.ttf' && cfgF.cfg.fontes.texto === '' &&
      fora.ok === false && /Fonte: escolha/.test(fora.erro) && fora2.ok === false && cfg.fonteTexto === '' && r1.status === 200 && r1.headers.get('content-type') === 'font/ttf' && corpo1 === 'fonte de teste mono.ttf' && r2.status === 404 && r3.status === 404 &&
      abre.ok === true && pedAb === '--abrir pasta ' + pf && volta.ok === true && cfgF2.cfg.fontes.titulo === '' && cfgF2.cfg.fontes.mono === '' && estF.fontes.lista.join('|') === 'mono.ttf|Titulo Bonito.woff2' && estF.fontes.pasta === pf,
      JSON.stringify([escolhe, cfgF && cfgF.cfg.fontes, fora, r1.status, pedAb, abre]).slice(0, 400));
    wf2.close();

    // arte do mascote: entrada e saída
    const pm3 = path.join(tmp, 'mascote'), png1 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const [d, n] of [['ocioso', '1.png'], ['ocioso', '2.png'], ['ocioso/entrada', '1.png'], ['ocioso/entrada', '2.png'], ['ocioso/entrada', '3.png'], ['ocioso/saida', '1.png'], ['ocioso/outra', '1.png'], ['dormindo/entrada', '1.png'], ['cansado', 'a.png'], ['cansado/saida', 'leia.txt']]) {
      fs.mkdirSync(path.join(pm3, d), { recursive: true }); fs.writeFileSync(path.join(pm3, d, n), png1);
    }
    fs.writeFileSync(path.join(pm3, 'ocioso', 'config.json'), JSON.stringify({ fps: 10, fpsSaida: 20 }));
    const mt = new Mascote({ pasta: pm3 }), man = mt.ler();
    conferir('arte do mascote: as subpastas entrada e saida entram no catálogo com o fps delas; outra subpasta, entrada sem arte principal e arquivo que não é imagem ficam de fora',
      man.ocioso && man.ocioso.arquivos.length === 2 && man.ocioso.entrada && man.ocioso.entrada.arquivos.join('|') === '/mascote/ocioso/entrada/1.png|/mascote/ocioso/entrada/2.png|/mascote/ocioso/entrada/3.png' && man.ocioso.entrada.fps === 10 &&
      man.ocioso.saida && man.ocioso.saida.fps === 20 && man.ocioso.saida.arquivos.length === 1 && !man.dormindo && man.cansado && !man.cansado.saida && JSON.stringify(man).indexOf('outra') < 0, JSON.stringify(man).slice(0, 300));
    conferir('arte do mascote: o endereço aceita estado/arquivo e estado/entrada|saida/arquivo, nada fora da pasta',
      mt.arquivo('/mascote/ocioso/1.png') === path.join(pm3, 'ocioso', '1.png') && mt.arquivo('/mascote/ocioso/entrada/2.png') === path.join(pm3, 'ocioso', 'entrada', '2.png') && mt.arquivo('/mascote/ocioso/saida/1.png') === path.join(pm3, 'ocioso', 'saida', '1.png') &&
      ['/mascote/ocioso/outra/1.png', '/mascote/ocioso/entrada/x.txt', '/mascote/../config.json', '/mascote/ocioso/..%2F..%2Fx.png', '/mascote/ocioso/entrada/a/1.png', '/mascote/%E0%A4%A/1.png', '/mascote/ocioso'].every(u => mt.arquivo(u) === null));

    // o painel e o controle
    const jsF = lerF(path.join(PAINEL, 'painel.js')), admF = lerF(path.join(PAINEL, 'admin.html')), inst3 = lerF(path.join(__dirname, '..', 'instalar.js')), csOc = lerF(path.join(__dirname, 'ocioso.cs'));
    conferir('painel, controle e helper: o painel escurece com o PC parado menos com o Claude esperando e por 1 min depois de um toque; aplica as fontes escolhidas; toca a entrada e a saída e não recomeça a passagem com o mesmo estado; o controle tem os campos; o helper só lê o tempo parado e é compilado pelo instalar.js',
      jsF.indexOf("pcParado && e !== 'aguardando' && Date.now() - toqueEm > 60000") > 0 && jsF.indexOf("m.t === 'ocioso'") > 0 && jsF.indexOf('function aplicarFontes(f)') > 0 && jsF.indexOf('aplicarFontes(cfg.fontes)') > 0 &&
      jsF.indexOf('antes.item.saida') > 0 && jsF.indexOf('item.entrada') > 0 && jsF.indexOf('escolherArte(estado, true)') > 0 && jsF.indexOf('tocador.alvoV === (item ? item.v : -1)') > 0 &&
      admF.indexOf('id="cfg-pcParadoMin"') > 0 && admF.indexOf('id="cfg-brilhoPcParado"') > 0 && ['Titulo', 'Texto', 'Mono'].every(u => admF.indexOf('id="cfg-fonte' + u + '"') > 0) && admF.indexOf("post('fontes/pasta')") > 0 &&
      /GetLastInputInfo/.test(csOc) && !/GetAsyncKeyState|SetWindowsHookEx|GetCursorPos|GetForegroundWindow|keybd_event|SendInput/.test(csOc) && inst3.indexOf("'ocioso.cs')") > 0);
    // 10/12/2026: o cartão do Resolve quebrava com o "mudou" sim/não das teclas do menu Playback, a página parava antes de preencher
    // os Ajustes e o Salvar gravou campos vazios (brilho 5%, PC parado 0, lista de cansaço vazia)
    conferir('controle: os Ajustes são preenchidos antes do resto e cada parte com erro não derruba as outras; o Salvar começa desligado e não grava nada antes do preenchimento; o cartão do Resolve entende o "mudou" sim/não das teclas de proxy, cache e resolução',
      admF.indexOf('id="btn-cfg" disabled') > 0 && admF.indexOf("if (!cfgPreenchida) { avisar(") > 0 && admF.indexOf("seguro('ajustes', function () { preencherAjustes(s); });") > 0 &&
      admF.indexOf("seguro('ajustes'") < admF.indexOf("seguro('resolve'") && admF.indexOf('ignorados = (s.cfg.cansadoIgnorar || []).slice();') > admF.indexOf('function preencherAjustes(s)') &&
      admF.indexOf('Array.isArray(r.mudou)') > 0 && admF.indexOf("r.mudou === true ? 'trocou'") > 0 && admF.indexOf("if (p[0] === 'opcao')") > 0);
  }

  console.log('\n' + (feitos - falhas) + ' de ' + feitos + ' conferências passaram.');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* pasta temporária fica para o sistema limpar */ }
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.error('erro no teste:', e); process.exit(2); });
