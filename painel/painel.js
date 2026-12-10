/* Painel do S10. Recebe o estado do agente pelo WebSocket e só devolve toques.
   Nenhuma credencial passa por aqui: o celular guarda apenas o token de pareamento. */
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function dd(n) { return (n < 10 ? '0' : '') + n; }
  var NOMES = { ocioso: 'Ocioso', trabalhando: 'Trabalhando', intenso: 'Intenso', aguardando: 'Aguardando', cansado: 'Cansado', dormindo: 'Dormindo' };
  var DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'], MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  var CHAVE = 'painel-s10-token';

  var app = $('app'), trilho = $('trilho'), doPc = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
  function esconderTudo(sim) { trilho.style.visibility = $('fundo').style.visibility = sim ? 'hidden' : ''; $('pontos').hidden = !!sim; }
  var token = null; try { token = localStorage.getItem(CHAVE); } catch (e) { /* sem armazenamento */ }
  // Tema: vem dos ajustes do PC (Controle → Ajustes → Tema). Hoje ele troca as cores da cena do Cosmo;
  // o atributo data-tema fica no <html> para o CSS poder acompanhar quando um tema trouxer mais do que cores.
  // O último tema fica guardado no aparelho para a página já abrir na cor certa, antes de o PC responder.
  var CHAVE_TEMA = 'painel-s10-tema', TEMAS = CosmoPoster.PALETAS, temaAtual = 'houston';
  function temTema(nome) { return typeof nome === 'string' && Object.prototype.hasOwnProperty.call(TEMAS, nome); }
  try { var temaSalvo = localStorage.getItem(CHAVE_TEMA); if (temTema(temaSalvo)) temaAtual = temaSalvo; } catch (e) { /* sem armazenamento */ }
  document.documentElement.setAttribute('data-tema', temaAtual);
  // As abas (Uso e Mixer) usam as cores do tema: cada cor da paleta vira uma variável de CSS, e a versão "r,g,b" serve para as transparências.
  var CORES_TEMA = { k: 'fundo', ink: 'tinta', p1: 'p1', p2: 'p2', m: 'm', cr: 'cr', cr2: 'cr2', y: 'y', so: 'sombra' };
  function pintarTema(nome) {
    var p = TEMAS[nome], st = document.documentElement.style, n, h, v;
    for (n in CORES_TEMA) {
      h = p[CORES_TEMA[n]]; if (!/^#[0-9a-f]{6}$/i.test(h)) continue;
      v = parseInt(h.slice(1), 16); st.setProperty('--' + n, h); st.setProperty('--' + n + '-rgb', ((v >> 16) & 255) + ',' + ((v >> 8) & 255) + ',' + (v & 255));
    }
  }
  pintarTema(temaAtual);
  // Visual das abas: também vem dos ajustes do PC (Controle → Ajustes → Visual das abas) e o último fica guardado no aparelho.
  // Cada id tem o seu bloco no painel.css ([data-abas=id]); a lista de verdade é ABAS, em agente\config.js.
  var CHAVE_ABAS = 'painel-s10-abas', ABAS = ['poster', 'console', 'limpo'], abasAtual = 'poster';
  function temAbas(nome) { return typeof nome === 'string' && ABAS.indexOf(nome) >= 0; }
  try { var abasSalvo = localStorage.getItem(CHAVE_ABAS); if (temAbas(abasSalvo)) abasAtual = abasSalvo; } catch (e) { /* sem armazenamento */ }
  document.documentElement.setAttribute('data-abas', abasAtual);
  // Como uma pasta do Deck abre (página, popup ou gaveta): mais um ajuste do PC (Controle → Ajustes → Pastas do Deck abrem como), também guardado no aparelho.
  // A lista de verdade é PASTAS, em agente\config.js; quem usa é o mostrarDeck, mais abaixo.
  var CHAVE_PASTAS = 'painel-s10-pastas', PASTAS = ['pagina', 'popup', 'gaveta'], pastasAtual = 'pagina';
  function temPastas(nome) { return typeof nome === 'string' && PASTAS.indexOf(nome) >= 0; }
  try { var pastasSalvo = localStorage.getItem(CHAVE_PASTAS); if (temPastas(pastasSalvo)) pastasAtual = pastasSalvo; } catch (e) { /* sem armazenamento */ }
  var cosmo;
  try { cosmo = CosmoPoster.criar($('cosmo'), { estado: 'dormindo', paleta: temaAtual, fundoEm: $('fundo') }); }
  catch (e) {      // navegador que não desenha a cena: o painel segue só com os números
    var nada = function () {}; cosmo = { definir: nada, comemorar: nada, nivel: nada, pausar: nada, largura: nada, paleta: nada, aba: nada };
    if (window.console) console.warn('Cosmo: a cena não abriu', e);
  }
  function aplicarTema(nome) {
    if (!temTema(nome) || nome === temaAtual) return;
    temaAtual = nome; cosmo.paleta(nome); pintarTema(nome); document.documentElement.setAttribute('data-tema', nome);
    try { localStorage.setItem(CHAVE_TEMA, nome); } catch (e) { /* ok */ }
  }
  function aplicarAbas(nome) {
    if (!temAbas(nome) || nome === abasAtual) return;
    abasAtual = nome; document.documentElement.setAttribute('data-abas', nome);
    try { localStorage.setItem(CHAVE_ABAS, nome); } catch (e) { /* ok */ }
    regerCena(false);
  }
  function aplicarPastas(nome) {
    if (!temPastas(nome) || nome === pastasAtual) return;
    pastasAtual = nome;
    try { localStorage.setItem(CHAVE_PASTAS, nome); } catch (e) { /* ok */ }
    if (deck) mostrarDeck(deck);      // se há uma pasta aberta, ela passa para a forma nova na hora
  }
  // A cena cobre o quadro inteiro. O Cosmo só precisa saber onde começa o lado dos números, para deixar o fundo mais calmo ali.
  // A medida é tirada em relação à página do meio (.app), não à tela: com o painel numa aba o trilho está deslocado, e uma mudança
  // de tamanho da tela nessa hora (entrar em tela cheia, por exemplo) media o lado dos números fora da tela. Aí, de volta à página
  // do meio, a nebulosa se espalhava por trás dos números.
  function ajustarCena() {
    var w = window.innerWidth || 1, h = window.innerHeight || 1, lado = $('lado').getBoundingClientRect(), base = app.getBoundingClientRect();
    cosmo.largura(w, w > h && lado.width ? lado.left - base.left : w);
  }
  window.addEventListener('resize', ajustarCena);
  window.addEventListener('orientationchange', function () { setTimeout(ajustarCena, 300); });
  var cfg = { limiteCansado: 80, mascotePadrao: 'cosmo', tema: 'houston', abas: 'poster', pastas: 'pagina', brilho: 100, brilhoOcioso: 75, brilhoDormindo: 40 }, manifesto = {}, historico = [], atual = null, versao = 0;
  var ws = null, tentativa = 0, conectado = false, caiuEm = Date.now(), desvio = 0, ultimaMsg = 0, pareando = false;
  function agoraPc() { return Date.now() + desvio; }

  /* ---------- relógio ---------- */
  function tique() {
    var d = new Date(), h = dd(d.getHours()) + ':' + dd(d.getMinutes());
    $('relogio').textContent = h; $('minimo-relogio').textContent = h;
    $('data').textContent = DIAS[d.getDay()] + ' · ' + d.getDate() + ' ' + MESES[d.getMonth()] + (clima && typeof clima.temp === 'number' ? ' · ' + clima.temp + '°' : '');      // na base só a temperatura: o resto está na página do PC
    legenda();
    if (atual && d.getSeconds() % 20 === 0) mostrarUso(atual.uso);
    situacao();
  }

  /* ---------- uso ---------- */
  // Quanto falta para o reset: "42 min", "2h 50m" ou "2d 13h".
  function falta(ts) {
    if (!ts) return '';
    var min = Math.round((ts - agoraPc()) / 60000);
    if (min <= 0) return 'agora';
    if (min < 60) return min + ' min';
    var h = Math.floor(min / 60);
    if (h < 24) return h + 'h ' + dd(min % 60) + 'm';
    return Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
  }
  // Quando é o reset: "16:10" se for hoje, "sex 03:00" se for outro dia.
  function horario(ts) {
    if (!ts) return '';
    var d = new Date(ts), hoje = new Date(), hm = dd(d.getHours()) + ':' + dd(d.getMinutes());
    return d.toDateString() === hoje.toDateString() ? hm : DIAS[d.getDay()] + ' ' + hm;
  }
  function emQuanto(ts) {      // linha única: "reseta em 2d 13h (sex 03:00)"
    if (!ts) return '';
    var f = falta(ts);
    return f === 'agora' ? 'reseta agora' : 'reseta em ' + f + ' (' + horario(ts) + ')';
  }
  function tokens(n) {
    if (!n) return '';
    if (n >= 1e9) return (n / 1e9).toFixed(1).replace('.', ',') + ' bi tokens';
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + ' mi tokens';
    if (n >= 1e3) return Math.round(n / 1e3) + ' mil tokens';
    return n + ' tokens';
  }
  function anel(id, j, tok, estimado, nome) {
    var el = $(id); if (!el) return;
    if (nome) el.querySelector('.rot').textContent = nome;
    var pct = j && typeof j.pct === 'number' ? Math.max(0, Math.min(100, j.pct)) : null;
    var arco = el.querySelector('.arco');
    arco.style.strokeDasharray = (pct === null ? 0 : pct / 100 * 263.9).toFixed(1) + ' 264';
    arco.style.visibility = pct ? '' : 'hidden';
    el.querySelector('.pct').innerHTML = pct === null ? '–' : (estimado ? '~' : '') + Math.round(pct) + '<i>%</i>';
    el.querySelector('.tok').textContent = (pct === null || estimado) ? tokens(tok) : '';
    var f = j ? falta(j.resetEm) : '';
    el.querySelector('.reset').textContent = !f ? '' : f === 'agora' ? 'reseta agora' : 'reseta em ' + f;
    el.querySelector('.quando').textContent = f && f !== 'agora' ? horario(j.resetEm) : '';
    el.classList.toggle('alto', pct !== null && pct >= cfg.limiteCansado && pct < 95);
    el.classList.toggle('cheio', pct !== null && pct >= 95);
    el.classList.toggle('estimado', !!estimado);
  }
  function numero(n) {
    if (!n) return '0';
    if (n >= 1e9) return (n / 1e9).toFixed(2).replace('.', ',') + ' bi';
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + ' mi';
    if (n >= 1e3) return Math.round(n / 1e3) + ' mil';
    return String(n);
  }
  function limitesDe(u) {
    if (u.limites && u.limites.length) return u.limites;
    var l = [];
    if (u.sessao) l.push({ id: 'sessao', nome: 'Sessão', pct: u.sessao.pct, resetEm: u.sessao.resetEm });
    if (u.semana) l.push({ id: 'semana', nome: 'Semana', pct: u.semana.pct, resetEm: u.semana.resetEm });
    return l;
  }
  function nivel(p) { return typeof p !== 'number' ? '' : p >= 95 ? 'cheio' : p >= cfg.limiteCansado ? 'alto' : ''; }
  function dolar(v) {
    if (typeof v !== 'number') return '';
    if (v >= 1000) return 'US$ ' + Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    if (v >= 100) return 'US$ ' + Math.round(v);
    return 'US$ ' + v.toFixed(2).replace('.', ',');
  }
  function parte(nome, p, i) {
    return '<li class="c' + (i % 5) + '"><span>' + esc(nome) + '</span><b>' + Math.round(p) + '%</b><i><u style="width:' + Math.max(0, Math.min(100, p)).toFixed(1) + '%"></u></i></li>';
  }
  // tira com as fatias (quanto de cada um no total); a cor de cada fatia é a mesma da linha de mesmo número (c0, c1…)
  function fatias(lista) {
    return lista.map(function (o, i) { return '<i class="c' + (i % 5) + '" style="flex:' + Math.max(0, Number(o.parte) || 0).toFixed(1) + '"></i>'; }).join('');
  }
  // Página 2: todos os limites da conta e a contagem de tokens dos logs deste PC.
  function mostrarDetalhe(u) {
    var est = u.fonte !== 'real', lims = limitesDe(u);
    $('lista-limites').innerHTML = lims.map(function (l) {
      var p = typeof l.pct === 'number' ? Math.max(0, Math.min(100, l.pct)) : null;
      return '<li class="' + nivel(p) + '"><div class="lin"><span class="nome">' + esc(l.nome) + '</span><b>' + (p === null ? '–' : (est ? '~' : '') + Math.round(p) + '<i>%</i>') + '</b></div>' +
        '<div class="faixa"><i style="width:' + (p || 0).toFixed(1) + '%"></i></div><small>' + esc(emQuanto(l.resetEm) || (p === null ? 'sem % sem a conta' : '')) + '</small></li>';
    }).join('') || '<li class="vazio-txt">Sem dados ainda.</li>';
    // na tela principal, os limites além de sessão e semana viram barrinhas
    $('extras').innerHTML = lims.filter(function (l) { return aneisIds.indexOf(l.id) < 0 && typeof l.pct === 'number'; }).slice(0, 3).map(function (l) {
      var p = Math.round(l.pct), nome = /^Semana · /.test(l.nome) ? l.nome.replace(/^Semana · /, '') + ' · semana' : l.nome;
      var f = falta(l.resetEm);
      return '<span class="extra ' + nivel(l.pct) + '"><em>' + esc(nome) + '</em><i class="mini"><b style="width:' + p + '%"></b></i><strong>' + (est ? '~' : '') + p + '%</strong>' + (f ? '<small>' + esc(f) + '</small>' : '') + '</span>';
    }).join('');
    var s = u.stats;
    if (s) {
      var temUsd = typeof s.d30.usd === 'number';
      var linha = function (rot, o) { return '<dt>' + rot + '</dt><dd><b>' + numero(o.tokens) + '</b><small>' + (temUsd ? '<span class="usd">≈ ' + dolar(o.usd) + '</span>' : '') + '<span>' + numero(o.saida) + ' gerados</span></small></dd>'; };
      $('tokens').innerHTML = linha('Hoje', s.hoje) + linha('7 dias', s.d7) + linha('30 dias', s.d30);
      $('nota-usd2').textContent = temUsd ? 'US$ = custo desse uso na API' + (s.precosEm ? ' (tabela de ' + s.precosEm.split('-').reverse().join('/') + ')' : '') + ' · não é cobrança' + (s.semPreco ? ' · ' + numero(s.semPreco) + ' tokens sem preço na tabela' : '') : '';      // a mesma nota, curta, para o visual Pôster
      $('nota-usd').textContent = temUsd ? 'US$: quanto esse uso custaria na API' + (s.precosEm ? ', pela tabela de ' + s.precosEm.split('-').reverse().join('/') : '') + '. Não é cobrança.' + (s.semPreco ? ' Há ' + numero(s.semPreco) + ' tokens de modelos sem preço na tabela.' : '') : '';
      var max = Math.max.apply(null, s.dias) || 1;
      $('dias').innerHTML = s.dias.map(function (v, i) { return '<i class="' + (i === s.dias.length - 1 ? 'hoje' : v ? 'tem' : 'zero') + '" style="height:' + (v ? Math.max(4, v / max * 100) : 0).toFixed(1) + '%"></i>'; }).join('');
      // cada modelo: a barra é a parte dele nos 30 dias; embaixo, tokens e dólares de 7 e de 30 dias
      var periodo = function (rot, tk, usd) { return '<small><em>' + rot + '</em>' + numero(tk) + (typeof usd === 'number' && temUsd ? ' · ≈ ' + dolar(usd) : '') + '</small>'; };
      $('modelos').innerHTML = s.modelos.length ? s.modelos.map(function (m, i) {
        return '<li class="c' + (i % 5) + '"><span>' + esc(m.nome) + '</span><b>' + Math.round(m.parte) + '%</b><i><u style="width:' + Math.max(0, Math.min(100, m.parte)).toFixed(1) + '%"></u></i>' +
          (typeof m.tokens7 === 'number' ? periodo('7 d', m.tokens7, m.usd7) : '') + periodo('30 d', m.tokens, m.usd) + '</li>';
      }).join('') : '<li class="vazio-txt">Sem uso nos últimos 30 dias.</li>';
      $('modelos-tira').innerHTML = fatias(s.modelos);
    }
    var orig = u.porOrigem || [];
    $('origens-bloco').hidden = !orig.length;
    $('origens').className = 'partes origem';
    $('origens').innerHTML = orig.map(function (o, i) { return parte(o.nome, o.parte, i); }).join('');
    $('origens-tira').innerHTML = fatias(orig);
  }
  // Anéis da tela principal: sessão, semana e, se a conta tiver, um limite por modelo (ex.: Fable).
  var aneisChave = '', aneisIds = ['sessao', 'semana'];
  function mostrarAneis(u, est) {
    var lims = u ? limitesDe(u) : [], por = {}, escolhidos = [];
    lims.forEach(function (l) { por[l.id] = l; });
    escolhidos.push(por.sessao || { id: 'sessao', nome: 'Sessão' }, por.semana || { id: 'semana', nome: 'Semana' });
    lims.forEach(function (l) { if (l.id !== 'sessao' && l.id !== 'semana' && typeof l.pct === 'number' && escolhidos.length < 3) escolhidos.push(l); });
    aneisIds = escolhidos.map(function (l) { return l.id; });
    var chave = aneisIds.join(',');
    if (chave !== aneisChave) {
      aneisChave = chave;
      var box = $('aneis'); box.className = 'uso n' + escolhidos.length;
      box.innerHTML = escolhidos.map(function (l) {
        return '<figure class="anel" id="anel-' + l.id + '"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="trilho-anel" cx="50" cy="50" r="42"/><circle class="arco" cx="50" cy="50" r="42" transform="rotate(-90 50 50)"/></svg>' +
          '<div class="num"><b class="pct">–</b><small class="tok"></small></div><figcaption><span class="rot"></span><span class="reset"></span><span class="quando"></span></figcaption></figure>';
      }).join('');
    }
    escolhidos.forEach(function (l) {
      var tok = u && u.tokens ? (l.id === 'sessao' ? u.tokens.sessao : l.id === 'semana' ? u.tokens.semana : 0) : 0;
      anel('anel-' + l.id, typeof l.pct === 'number' || l.resetEm ? l : null, tok, est, String(l.nome || '').replace(/^Semana · /, ''));
    });
  }
  function mostrarUso(u) {
    var f = $('fonte'); f.className = 'fonte';
    if (!u || u.fonte === 'nenhuma') {
      mostrarAneis(null, false);
      f.textContent = 'Sem dados de uso ainda'; cosmo.nivel(null);
      $('extras').innerHTML = ''; $('fonte2').className = 'fonte'; $('fonte2').textContent = f.textContent;
      if (u) mostrarDetalhe(u);
      return;
    }
    var est = u.fonte !== 'real', temPct = u.sessao && typeof u.sessao.pct === 'number';
    mostrarAneis(u, est);
    if (est) { f.classList.add('estimado'); f.innerHTML = 'Fonte: <b>estimado</b> pelos logs locais' + (temPct ? '' : ' · sem % sem a conta'); }
    else { f.classList.add('real'); f.innerHTML = 'Fonte: <b>real</b> · ' + (u.origem === 'status line' ? 'status line do Claude Code' : 'conta'); }
    if (u.conta && u.conta.erro) { f.classList.add('erro'); f.innerHTML += ' · <b>' + esc(u.conta.erro) + '</b>'; }
    cosmo.nivel(temPct ? 1 - u.sessao.pct / 100 : null);
    $('fonte2').className = f.className; $('fonte2').innerHTML = f.innerHTML + ' · tokens contados dos logs deste PC, com cache';
    mostrarDetalhe(u);
  }

  /* ---------- PC: uso e temperatura de CPU e GPU, e RAM ---------- */
  var pcLinhas = null;
  function mostrarPc(p) {
    var el = $('pc');
    if (!p) { el.hidden = true; return; }
    if (!pcLinhas) {
      el.innerHTML = ['CPU', 'GPU', 'RAM'].map(function (r) { return '<span class="r">' + r + '</span><span class="b"><i></i></span><span class="u">–</span><span class="t"></span>'; }).join('') +
        '<span class="r">Ligado</span><span class="lg" id="pc-ligado"></span>';
      var c = el.children; pcLinhas = {};
      ['cpu', 'gpu', 'ram'].forEach(function (k, i) { pcLinhas[k] = { b: c[i * 4 + 1], u: c[i * 4 + 2], t: c[i * 4 + 3] }; });
    }
    el.hidden = false;
    function linha(k, uso, texto, classe) {
      var l = pcLinhas[k], u = typeof uso === 'number' ? Math.max(0, Math.min(100, uso)) : null;
      l.b.firstChild.style.width = (u || 0).toFixed(0) + '%';
      l.b.className = 'b' + (u !== null && u >= 90 ? ' alto' : '');
      l.u.textContent = u === null ? '–' : Math.round(u) + '%';
      l.t.textContent = texto; l.t.className = 't ' + (classe || '');
    }
    function temp(t, quente, critico) { return typeof t === 'number' ? [Math.round(t) + '°', t >= critico ? 'critico' : t >= quente ? 'quente' : ''] : ['', '']; }
    var tc = temp(p.cpu && p.cpu.temp, 85, 95), tg = temp(p.gpu && p.gpu.temp, 80, 90);
    linha('cpu', p.cpu && p.cpu.uso, tc[0], tc[1]);
    linha('gpu', p.gpu && p.gpu.uso, tg[0], tg[1]);
    linha('ram', p.ram && p.ram.uso, p.ram && typeof p.ram.usadoGb === 'number' ? p.ram.usadoGb.toFixed(1).replace('.', ',') + 'G' : '', '');
    var seg = p.ligadoSeg, lg = '';     // tempo desde que o PC foi ligado: "42 min", "5h 12m" ou "3d 4h"
    if (typeof seg === 'number') { var mi = Math.floor(seg / 60), ho = Math.floor(mi / 60); lg = ho < 1 ? mi + ' min' : ho < 24 ? ho + 'h ' + dd(mi % 60) + 'm' : Math.floor(ho / 24) + 'd ' + (ho % 24) + 'h'; }
    $('pc-ligado').textContent = lg;
    $('pp-sub').textContent = lg ? 'ligado ' + lg : 'agora';
    pcPagina(p);
  }

  /* ---------- página do PC: CPU, GPU e RAM com os últimos 2 minutos (uma barra a cada leitura de 2 s), discos, clima e o que está tocando ---------- */
  var PC_HIST = 60, pcHist = { cpu: [], gpu: [], ram: [] }, pcBarras = null, clima = null, tocando = null;
  var CL_ICO = {
    limpo: '<circle cx="24" cy="24" r="8"/><path d="M24 6v5M24 37v5M6 24h5M37 24h5M11.3 11.3l3.5 3.5M33.2 33.2l3.5 3.5M11.3 36.7l3.5-3.5M33.2 14.8l3.5-3.5"/>',
    noite: '<path d="M30 7a15.5 15.5 0 1 0 11 23A13 13 0 0 1 30 7z"/>',
    parcial: '<circle cx="17" cy="16" r="6"/><path d="M17 4v3M5 16h3M8.5 7.5l2 2M25.5 7.5l-2 2"/><path d="M18 41h17a7 7 0 0 0 .9-13.9A9.5 9.5 0 0 0 18 28a6.5 6.5 0 0 0 0 13z"/>',
    noiteparcial: '<path d="M20 5a10 10 0 1 0 9 15 9 9 0 0 1-9-15z"/><path d="M18 41h17a7 7 0 0 0 .9-13.9A9.5 9.5 0 0 0 18 28a6.5 6.5 0 0 0 0 13z"/>',
    nuvem: '<path d="M14 37h20a8 8 0 0 0 1.2-15.9A11 11 0 0 0 14 23a7 7 0 0 0 0 14z"/>',
    neblina: '<path d="M8 17h32M5 24h38M10 31h28M15 38h18"/>',
    chuva: '<path d="M14 30h20a8 8 0 0 0 1.2-15.9A11 11 0 0 0 14 16a7 7 0 0 0 0 14z"/><path d="M17 35l-2 6M25 35l-2 6M33 35l-2 6"/>',
    neve: '<path d="M14 30h20a8 8 0 0 0 1.2-15.9A11 11 0 0 0 14 16a7 7 0 0 0 0 14z"/><circle class="ch" cx="16" cy="37" r="2"/><circle class="ch" cx="24" cy="41" r="2"/><circle class="ch" cx="32" cy="37" r="2"/>',
    trovoada: '<path d="M14 29h20a8 8 0 0 0 1.2-15.9A11 11 0 0 0 14 15a7 7 0 0 0 0 14z"/><path d="M26 31l-5 8h6l-4 7"/>'
  };
  var TC_PLAY = 'M15 9l24 15-24 15z', TC_PAUSA = 'M12 9h8v30h-8zM28 9h8v30h-8z';
  function gb(v) { return typeof v !== 'number' ? '–' : v >= 1000 ? (v / 1024).toFixed(1).replace('.', ',') + '<i> TB</i>' : v >= 10 ? Math.round(v) + '<i> GB</i>' : v.toFixed(1).replace('.', ',') + '<i> GB</i>'; }
  function pcPagina(p) {
    if (!pcBarras) {
      pcBarras = {};
      ['cpu', 'gpu', 'ram'].forEach(function (k) { var h = $('pp-' + k + '-h'), s = ''; for (var i = 0; i < PC_HIST; i++) s += '<i class="zero"></i>'; h.innerHTML = s; pcBarras[k] = h.children; });
    }
    var cpu = p.cpu || {}, gpu = p.gpu || {}, ram = p.ram || {};
    [['cpu', cpu.uso], ['gpu', gpu.uso], ['ram', ram.uso]].forEach(function (x) {
      var h = pcHist[x[0]], b = pcBarras[x[0]], i, v;
      h.push(typeof x[1] === 'number' ? Math.max(0, Math.min(100, x[1])) : null); while (h.length > PC_HIST) h.shift();
      for (i = 0; i < PC_HIST; i++) {
        v = h[i - (PC_HIST - h.length)];
        b[i].style.height = typeof v === 'number' ? Math.max(2, v).toFixed(0) + '%' : '';
        b[i].className = typeof v !== 'number' ? 'zero' : v >= 90 ? 'alto' : '';
      }
      $('pp-' + x[0] + '-u').innerHTML = typeof x[1] === 'number' ? Math.round(x[1]) + '<i>%</i>' : '–';
    });
    function grau(t, quente, critico) { return typeof t === 'number' ? '<span class="' + (t >= critico ? 'critico' : t >= quente ? 'quente' : '') + '">' + Math.round(t) + '°</span>' : ''; }
    // "Intel(R) Core(TM) i7-6700K CPU @ 4.00GHz" -> "i7-6700K"; "AMD Ryzen 7 5800XT 8-Core Processor" -> "Ryzen 7 5800XT"
    $('pp-cpu-nome').textContent = cpu.nome ? String(cpu.nome).replace(/\((R|TM)\)/gi, '').replace(/^\s*Intel\s+Core\s+|^\s*AMD\s+/i, '').replace(/\s+(CPU|Processor|\d+-Core)\b.*$/i, '').trim().slice(0, 22) : '';
    $('pp-cpu-t').innerHTML = grau(cpu.temp, 85, 95);
    $('pp-gpu-nome').textContent = gpu.nome ? String(gpu.nome).slice(0, 18) : '';
    $('pp-gpu-t').innerHTML = [grau(gpu.temp, 80, 90), typeof gpu.mem === 'number' ? 'VRAM ' + Math.round(gpu.mem) + '%' : ''].filter(Boolean).join(' · ');
    $('pp-ram-t').textContent = typeof ram.usadoGb === 'number' ? ram.usadoGb.toFixed(1).replace('.', ',') + (typeof ram.totalGb === 'number' ? ' de ' + Math.round(ram.totalGb) : '') + ' GB' : '';
    var dl = $('pp-discos'), ds = Array.isArray(p.discos) ? p.discos : null;
    if (ds) {
      dl.innerHTML = ds.length ? ds.map(function (d) {
        var u = typeof d.uso === 'number' ? Math.max(0, Math.min(100, d.uso)) : 0, cheio = u >= 95 || d.livreGb < 10;
        return '<li class="' + (cheio ? 'cheio' : u >= 85 ? 'alto' : '') + '"><span class="dl">' + esc(d.letra) + '</span><span class="faixa"><i style="width:' + u.toFixed(1) + '%"></i></span><b>' + gb(d.livreGb) + '</b></li>';
      }).join('') : '<li class="pc-vazio">Nenhum disco lido.</li>';
    }
  }
  function mostrarClima(c) {
    clima = c && typeof c === 'object' ? c : null;
    var el = $('pp-clima');
    $('pp-cidade').textContent = clima && clima.cidade ? clima.cidade : '';
    if (!clima) el.innerHTML = '<p class="pc-vazio">Desligado. Escolha a cidade no controle do PC, em Ajustes → Clima.</p>';
    else if (typeof clima.temp !== 'number') el.innerHTML = '<p class="pc-vazio">' + esc(clima.erro || 'Lendo o clima…') + '</p>';
    else {
      var extra = [typeof clima.max === 'number' ? 'máx ' + clima.max + '°' : '', typeof clima.min === 'number' ? 'mín ' + clima.min + '°' : '', typeof clima.chuva === 'number' ? 'chuva ' + Math.round(clima.chuva) + '%' : ''].filter(Boolean).join(' · ');
      el.innerHTML = '<div class="cl-ag"><span class="cl-ico"><svg viewBox="0 0 48 48" aria-hidden="true">' + (CL_ICO[clima.ico] || CL_ICO.nuvem) + '</svg></span><b>' + clima.temp + '<i>°</i></b></div>' +
        '<p class="cl-tx">' + esc(clima.texto || '') + '</p>' + (extra ? '<small>' + extra + '</small>' : '') + (typeof clima.sensacao === 'number' && clima.sensacao !== clima.temp ? '<small>sensação ' + clima.sensacao + '°</small>' : '');
    }
    tique();
  }
  function mostrarTocando(a) {
    tocando = a && typeof a === 'object' ? a : null;
    var t = tocando;
    $('pp-app').textContent = t ? [t.app, t.estado === 'pausado' ? 'pausado' : t.estado === 'parado' ? 'parado' : ''].filter(Boolean).join(' · ') : '';
    $('pp-tit').textContent = !t ? 'Nada tocando' : t.privado ? (t.estado === 'tocando' ? 'Tocando' : 'Pausado') : (t.titulo || 'Sem título');
    $('pp-art').textContent = !t ? 'Spotify, navegador ou player' : t.privado ? 'Título escondido pela privacidade' : (t.artista || '');
    $('pp-play-ico').setAttribute('d', t && t.estado === 'tocando' ? TC_PAUSA : TC_PLAY);
  }
  [].forEach.call(document.querySelectorAll('#pag-pc [data-midia]'), function (b) {
    b.addEventListener('click', function () {
      if (!conectado) { negar(b); return; }
      b.classList.add('indo'); setTimeout(function () { b.classList.remove('indo'); }, 260);
      enviar({ t: 'midia', tecla: b.getAttribute('data-midia') });
    });
  });

  /* ---------- mixer do Voicemeeter ---------- */
  var mixer = null, mxEls = {}, mxChave = '', mexendo = null, pendente = null, faderUsado = false, FAIXA = 72;      // o fader vai de -60 a +12 dB
  var travado = false; try { travado = localStorage.getItem('painel-s10-mixer-trava') === '1'; } catch (e) { /* sem armazenamento */ }
  function enviar(o) { if (ws && ws.readyState === 1 && conectado) ws.send(JSON.stringify(o)); }
  function posDe(g) { return ((12 - g) / FAIXA * 100).toFixed(2) + '%'; }
  function pintarGanho(e, g) {
    e.pino.style.top = posDe(g);
    e.cheio.style.height = ((g + 60) / FAIXA * 100).toFixed(2) + '%';
    e.db.textContent = g <= -60 ? '-∞' : (g > 0 ? '+' : '') + g.toFixed(1).replace('.', ',');
  }
  function pintarTrava() {
    $('mx-canais').classList.toggle('travado', travado);
    var b = $('mx-trava'); b.setAttribute('aria-pressed', travado ? 'true' : 'false'); b.textContent = travado ? 'Travado' : 'Travar';
  }
  function mostrarMixer(m) {
    mixer = m;
    var box = $('mx-canais'), av = $('mx-aviso');
    if (!m || !m.ok) {
      box.innerHTML = ''; mxEls = {}; mxChave = ''; av.hidden = false; $('mx-info').textContent = ''; $('mx-trava').hidden = true;
      av.textContent = m ? m.motivo || 'Mixer indisponível.' : 'Mixer indisponível.'; return;
    }
    av.hidden = true; $('mx-trava').hidden = false;
    $('mx-info').textContent = 'Voicemeeter ' + m.versao + ' · teto ' + (m.teto > 0 ? '+' : '') + m.teto + ' dB';
    var chave = m.teto + '|' + m.canais.map(function (c) { return c.id + c.nome; }).join('|');
    if (chave !== mxChave) {            // os canais mudaram: monta os faders de novo
      mxChave = chave; mxEls = {};
      var riscos = [12, 0, -12, -24, -36, -48, -60].map(function (d) { return '<i class="risco' + (d === 0 ? ' zero' : '') + '" style="top:' + posDe(d) + '"></i>'; }).join('') +
        (m.teto !== 0 ? '<i class="risco teto" style="top:' + posDe(m.teto) + '"></i>' : '');
      // régua de dB: um "canal" a mais, só com os números, que se alinha sozinho com os faders (aparece no visual Console)
      var regua = '<div class="canal escala" aria-hidden="true"><div class="nm">&nbsp;</div><div class="curso"><div class="area">' +
        [12, 0, -12, -24, -36, -48, -60].map(function (d) { return '<i class="risco' + (d === 0 ? ' zero' : '') + '" style="top:' + posDe(d) + '">' + (d > 0 ? '+' : '') + Math.abs(d) + '</i>'; }).join('') +
        '</div></div><div class="db">dB</div><button type="button" class="mudo" tabindex="-1" disabled>Mudo</button></div>';
      var grupo = function (titulo, lado) {
        var lista = m.canais.filter(function (c) { return c.lado === lado; });
        if (!lista.length) return '';
        return '<div class="mx-grupo cartao ' + lado + 's" style="flex:' + lista.length + '"><h3><span>' + titulo + '</span></h3><div class="mx-faixa">' + regua + lista.map(function (c) {
          return '<div class="canal ' + c.lado + '" data-id="' + c.id + '"><div class="nm">' + esc(c.nome) + '</div>' +
            '<div class="curso"><div class="area">' + riscos + '<div class="trilha"><div class="cheio"></div></div><div class="vu"><div class="nivel"></div></div><div class="pino"></div></div></div>' +
            '<div class="db">0,0</div><button type="button" class="mudo">Mudo</button></div>';
        }).join('') + '</div></div>';
      };
      box.innerHTML = grupo('Entradas', 'entrada') + grupo('Saídas', 'saida');
      [].forEach.call(box.querySelectorAll('.canal[data-id]'), function (el) {
        mxEls[el.getAttribute('data-id')] = { el: el, pino: el.querySelector('.pino'), cheio: el.querySelector('.cheio'), db: el.querySelector('.db'), nivel: el.querySelector('.nivel'), area: el.querySelector('.area'), ganho: 0, mudo: false };
      });
      pintarTrava();
    }
    m.canais.forEach(function (c) {
      var e = mxEls[c.id]; if (!e) return;
      e.lado = c.lado; e.i = c.i;
      if (mexendo && mexendo.id === c.id) return;        // enquanto o dedo está no fader, vale o dedo
      if (!(e.espera && Date.now() < e.espera)) { e.ganho = c.ganho; pintarGanho(e, c.ganho); e.mudo = c.mudo; e.el.classList.toggle('mudo-on', c.mudo); }
    });
  }
  function mostrarNiveis(n) {
    for (var id in mxEls) {
      var e = mxEls[id], v = (e.lado === 'saida' ? n.b : n.s)[e.i] || 0;
      e.nivel.style.clipPath = 'inset(' + (100 - v * 60 / FAIXA * 100).toFixed(1) + '% 0 0 0)';   // o medidor usa a mesma escala do fader e vai até 0 dB
    }
  }
  function canalDe(alvo) { var el = alvo.closest ? alvo.closest('.canal') : null; return el ? mxEls[el.getAttribute('data-id')] : null; }
  // O toque num fader só vale depois que o dedo mostra para onde vai:
  // movimento vertical move o fader; movimento horizontal é troca de página e não mexe no volume.
  // E o fader anda em relação ao dedo: tocar não faz o volume pular para o ponto tocado.
  $('mx-canais').addEventListener('pointerdown', function (ev) {
    if (travado || !mixer || !ev.target.closest || !ev.target.closest('.curso')) return;
    var e = canalDe(ev.target); if (!e) return;
    pendente = { id: e.el.getAttribute('data-id'), e: e, x0: ev.clientX, y0: ev.clientY, g0: e.ganho, alt: e.area.getBoundingClientRect().height || 1, pid: ev.pointerId, enviado: 0 };
  });
  function moverFader(ev, fim) {
    if (pendente && !mexendo && !fim) {
      var dx = ev.clientX - pendente.x0, dy = ev.clientY - pendente.y0;
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dy) < Math.abs(dx) * 1.3) { pendente = null; return; }        // é um deslize de página
      mexendo = pendente; pendente = null; faderUsado = true;
      mexendo.y0 = ev.clientY;                                                    // começa a contar daqui, sem tranco
      mexendo.e.el.classList.add('mexendo');
      try { mexendo.e.el.querySelector('.curso').setPointerCapture(mexendo.pid); } catch (x) { /* navegador antigo */ }
    }
    if (fim) pendente = null;
    if (!mexendo) return;
    var m = mexendo, g = m.g0 - (ev.clientY - m.y0) / m.alt * FAIXA;
    g = Math.max(-60, Math.min(mixer ? mixer.teto : 0, Math.round(g * 2) / 2));
    if (g !== m.e.ganho) { m.e.ganho = g; pintarGanho(m.e, g); }
    if (fim || Date.now() - m.enviado > 45) { m.enviado = Date.now(); enviar({ t: 'vm', id: m.id, campo: 'ganho', valor: g }); }
    if (fim) { m.e.el.classList.remove('mexendo'); m.e.espera = Date.now() + 350; mexendo = null; arrastou = Date.now(); }
  }
  $('mx-canais').addEventListener('pointermove', function (ev) { moverFader(ev, false); });
  $('mx-canais').addEventListener('pointerup', function (ev) { moverFader(ev, true); });
  $('mx-canais').addEventListener('pointercancel', function (ev) { moverFader(ev, true); });
  $('mx-canais').addEventListener('click', function (ev) {
    if (travado || !ev.target.classList.contains('mudo') || Date.now() - arrastou < 400) return;
    var e = canalDe(ev.target); if (!e) return;
    e.mudo = !e.mudo; e.el.classList.toggle('mudo-on', e.mudo); e.espera = Date.now() + 350;
    enviar({ t: 'vm', id: e.el.getAttribute('data-id'), campo: 'mudo', valor: e.mudo });
  });
  $('mx-trava').addEventListener('click', function () {
    travado = !travado; try { localStorage.setItem('painel-s10-mixer-trava', travado ? '1' : '0'); } catch (e) { /* vale só agora */ }
    pintarTrava();
  });

  /* ---------- deck: teclas de atalho. O painel só diz "apertei a tecla N" e qual versão da lista ele está mostrando; o que a tecla faz está guardado no PC (agente\deck.js).
     A lista vem do PC e pode mudar a qualquer momento (ela é editada no controle): até 3 grupos de até 5 teclas. Grupo com 1 ou 2 teclas ganha teclas largas (classe "apps");
     com 3 fileiras na tela elas ficam baixas (classe "baixa").
     Pastas: uma tecla de tipo "pasta" abre outra lista de grupos, que vem do PC em deck.pastas[número da tecla]. Abrir e fechar acontece só aqui, nada vai para o PC;
     as teclas de dentro são teclas comuns. A forma de abrir vem dos ajustes do PC (pastasAtual): "pagina" põe as teclas da pasta no lugar das do Deck; "gaveta" mantém a
     primeira fileira do Deck e abre a pasta embaixo dela (só cabem 2 grupos: pasta com 3 abre como página); "popup" abre uma folha por cima do Deck.
     Tipos de tecla: "chave" (liga/desliga com luz), "app" (aberto/fechado), "toque" (sem estado), "pasta", "pagina" (página do Resolve: acesa, com "Atual", a da página em que ele está),
     "opcao" (um item do menu Playback do Resolve, como proxy ou cache: acesa, com "Atual", a do item escolhido agora)
     Imagem própria: se a tecla traz "img" (o nome de um PNG guardado no PC), ela entra no lugar do desenho do ícone; se não carregar, volta o desenho.
     e "feito" (o Resolve faz e a tecla confirma por um instante: o PC manda deck.feito = { n, tx }; é o tipo de salvar, marcador, cópia da timeline, quadro e layout).
     Render do Resolve: a tecla "render" manda renderizar a fila e mostra o andamento nela mesma (a tecla enche e o número toma o lugar do nome); a "parar" pede um
     segundo toque. O PC manda tudo em deck.render = { rodando, i, n, pct, falta, nome, tl, fim, prontos, total, pede }; falta vem em segundos e é contado aqui, de um em um,
     entre uma notícia do PC e a outra (o Resolve só atualiza o número a cada 10 s). ---------- */
  var deck = null, dkEls = {}, dkTeclas = [], dkChave = '', dkPrimeiro = true, dkVisto = 0, dkRecado = '', dkRecadoAte = 0, dkRecadoBom = false;
  var dkRdEm = 0, dkRdT = null;      // quando chegou a última notícia do Deck (base da contagem do render) e o relógio que redesenha de segundo em segundo
  var dkAberta = 0, dkPop = false;      // número da tecla-pasta que está aberta (0 = nenhuma) e se ela abriu como popup
  var dkTravado = false; try { dkTravado = localStorage.getItem('painel-s10-deck-trava') === '1'; } catch (e) { /* sem armazenamento */ }
  // desenhos dos ícones das teclas: painel\deck-icones.js. Tecla com ícone desconhecido ganha o genérico.
  var DK_ICO = window.DeckIcones || {}, DK_GENERICO = '<rect x="8" y="8" width="32" height="32" rx="7"/>', DK_TIPOS = ['chave', 'app', 'toque', 'pasta', 'pagina', 'opcao', 'feito', 'render', 'parar'];
  // nomes das páginas do Resolve, para a linha de estado (projeto · timeline · página)
  var DK_PAGINAS = { media: 'Media', photo: 'Photo', cut: 'Cut', edit: 'Edit', fusion: 'Fusion', color: 'Color', fairlight: 'Fairlight', deliver: 'Deliver' };
  // estados que não cabem na etiqueta quando a fileira tem cinco teclas: o CSS mostra a forma curta (data-curto) onde precisa
  var DK_CURTO = { 'Desligado': 'Deslig.', 'Sem Resolve': 'Sem Res.', 'Sem projeto': 'Sem proj.', 'Trocando…': 'Troca…', 'Chamando…': 'Chama…', 'Abrindo…': 'Abre…', 'Salvando…': 'Salva…', 'Marcando…': 'Marca…', 'Copiando…': 'Copia…', 'Exportando…': 'Export…', 'Exportado': 'Export.',
    'Carregando…': 'Carrega…', 'Carregado': 'Carreg.', 'Iniciando…': 'Inicia…', 'Parando…': 'Para…', 'Fila vazia': 'Vazia', 'Nada a fazer': 'Nada', 'Confirma?': 'Conf.?' };
  function dkRelogio(seg) { seg = Math.max(0, Math.round(seg)); return Math.floor(seg / 60) + ':' + (seg % 60 < 10 ? '0' : '') + (seg % 60); }
  function negar(el) { el.classList.remove('nega'); void el.offsetWidth; el.classList.add('nega'); }
  function pintarTravaDeck() {
    $('dk-grupos').classList.toggle('travado', dkTravado); $('dk-pgrupos').classList.toggle('travado', dkTravado);
    var b = $('dk-trava'); b.setAttribute('aria-pressed', dkTravado ? 'true' : 'false'); b.textContent = dkTravado ? 'Travado' : 'Travar';
  }
  // Só os grupos que têm teclas, dentro dos limites que cabem na tela.
  function dkFilas(lista) {
    return (lista && lista.filter ? lista : []).filter(function (g) { return g && g.teclas && g.teclas.length; }).slice(0, 3)
      .map(function (g) { return { nome: g.nome, teclas: g.teclas.slice(0, 5) }; });
  }
  // ordem.n conta as teclas desenhadas: é o número que aparece no canto da tecla no visual Console.
  function dkHtml(grupos, baixa, ordem) {
    return grupos.map(function (g) {
      return '<div class="dk-grupo ' + (g.teclas.length <= 2 ? 'apps' : 'chaves') + (baixa ? ' baixa' : '') + '" data-n="' + g.teclas.length + '"><h3><span>' + esc(g.nome) + '</span></h3><div class="dk-faixa">' + g.teclas.map(function (t) {
        var n = Number(t.n) || 0, ico = Object.prototype.hasOwnProperty.call(DK_ICO, t.ico) ? t.ico : 'outro', tipo = DK_TIPOS.indexOf(t.tipo) >= 0 ? t.tipo : 'toque';
        ordem.n++;
        var rend = tipo === 'render';      // a tecla de render leva o fundo que enche e o número grande; o CSS só mostra os dois enquanto renderiza
        var foto = typeof t.img === 'string' && /^[0-9a-f]{16}$/.test(t.img) ? t.img : '', svg = '<svg viewBox="0 0 48 48" aria-hidden="true">' + (DK_ICO[ico] || DK_GENERICO) + '</svg>';
        return '<button type="button" class="tecla" data-n="' + n + '" data-ico="' + ico + '" data-tipo="' + tipo + '"' + (tipo === 'chave' || tipo === 'pagina' || tipo === 'opcao' ? ' aria-pressed="false"' : tipo === 'pasta' ? ' aria-expanded="false"' : '') + '>' +
          (rend ? '<span class="rd-fundo" aria-hidden="true"><i></i></span>' : '') +
          '<i class="tn">' + (ordem.n < 10 ? '0' : '') + ordem.n + '</i>' + (foto ? '<span class="ico foto"><img src="/deck-img/' + foto + '.png" alt="" draggable="false">' + svg + '</span>' : '<span class="ico">' + svg + '</span>') +
          '<b class="nm">' + esc(t.nome).split(' ').map(function (p) { return '<span>' + p + '</span>'; }).join(' ') + '</b>' +
          (rend ? '<span class="rd-big" aria-hidden="true"><b></b><small></small></span>' : '') + '<em class="est"></em></button>';
      }).join('') + '</div></div>';
    }).join('');
  }
  // Título da página: com uma pasta aberta no lugar do Deck (página ou gaveta), passa a ser o nome dela.
  function dkTitulo(pasta) {
    var tit = $('dk-tit'), nome = pasta || 'Deck';
    tit.textContent = nome;
    // no visual Pôster o título fica em pé, com letras de 17vh: um nome comprido encolhe para caber na altura da tela
    if (nome.length > 4) tit.style.setProperty('--tam', 'min(17vh,' + (74 / nome.length).toFixed(1) + 'vh)'); else tit.style.removeProperty('--tam');
    $('dk-sub').textContent = pasta ? 'pasta' : 'atalhos';
    $('dk-h2').textContent = pasta ? 'Deck › ' + pasta : 'Deck';
  }
  function pintarDeck() {
    var d = deck; if (!d || !dkTeclas.length) return;
    var sem = d.resolve === 'fechado' ? 'Sem Resolve' : d.resolve === 'gerente' ? 'Sem projeto' : '', agora = Date.now();
    // render do Resolve: o andamento vem do PC; os segundos que faltam são contados aqui desde a última notícia
    var R = d.render || {}, rodando = R.rodando === true && !sem, pct = Math.max(0, Math.min(100, Math.round(Number(R.pct) || 0)));
    var falta = !rodando || R.falta == null ? null : Math.max(0, Number(R.falta) - Math.floor((agora - dkRdEm) / 1000));
    dkTeclas.forEach(function (t) {
      var e = dkEls[t.n]; if (!e) return;
      var pasta = t.tipo === 'pasta', chave = t.tipo === 'chave', pagina = t.tipo === 'pagina', feito = t.tipo === 'feito', render = t.tipo === 'render', parar = t.tipo === 'parar', opcao = t.tipo === 'opcao';
      var toque = !pasta && !chave && !pagina && !opcao && !feito && !render && !parar && t.tipo !== 'app';
      // chave, página, "feito", render e parar são teclas do Resolve: sem ele (ou sem projeto aberto) ficam apagadas e dizem por quê.
      // A de parar também fica apagada enquanto não há render em andamento (um toque nela ainda pergunta ao PC)
      var fora = ((chave || pagina || opcao || feito || render || parar) && !!sem) || (parar && !rodando && d.ocupada !== t.n), on = pasta ? dkAberta === t.n : t.lig === true && !fora;
      var pede = parar && rodando && R.pede === t.n && d.ocupada !== t.n;      // o Parar esperando o segundo toque
      // acabou de fazer: a etiqueta confirma ("Salvo") assim que o PC responde, sem esperar o fim da resposta local do toque.
      // A tecla de render fica em "Pronto" até um toque nela
      var ok = (feito && !fora && d.ocupada !== t.n && !!d.feito && d.feito.n === t.n) || (render && !fora && !rodando && R.fim === 'pronto' && d.ocupada !== t.n);
      // toque que o PC resolve na hora (dispensar o "Pronto", armar o Parar) não ganha a etiqueta de espera
      var eco = e.espera > agora && !(render && (rodando || !!R.fim)) && !(parar && rodando);
      var indo = !pasta && !ok && !pede && (d.ocupada === t.n || eco);
      // tecla de página: a etiqueta de "indo" é a do momento do toque e não muda quando a luz acende no meio do caminho
      if (!indo) e.ida = ''; else if (pagina && !e.ida) e.ida = t.lig === true ? 'Chamando…' : 'Indo…';
      e.el.classList.toggle('lig', on); e.el.classList.toggle('fora', fora); e.el.classList.toggle('indo', indo); e.el.classList.toggle('ok', ok);
      if (render) { e.el.classList.toggle('rend', rodando); e.el.classList.toggle('falha', !rodando && !fora && R.fim === 'falha'); }
      if (parar) e.el.classList.toggle('pede', pede);
      if (chave || pagina || opcao) e.el.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (pasta) e.el.setAttribute('aria-expanded', on ? 'true' : 'false');
      // tecla de toque (mídia) não tem estado: a etiqueta fica vazia e o CSS a esconde
      // página: só a atual tem etiqueta; "feito": só enquanto trabalha (o texto vem do PC) e para confirmar
      var tx = pasta ? 'Pasta' : toque ? ''
        : indo ? (chave || opcao ? 'Trocando…' : pagina ? e.ida : feito || render || parar ? (d.ocupada === t.n && d.fazendo ? String(d.fazendo) : '…') : t.lig === true ? 'Chamando…' : 'Abrindo…')
        : fora ? sem
        // render: renderizando, qual item de quantos (o número grande é a porcentagem); parado, quantos itens a tecla mandaria
        : render ? (rodando ? (R.n ? R.i + ' de ' + R.n : 'Render') : R.fim === 'pronto' ? 'Pronto' : R.fim === 'parado' ? 'Parado' : R.fim === 'falha' ? 'Falhou' : R.prontos == null ? '' : R.prontos ? R.prontos + ' na fila' : R.total === 0 ? 'Fila vazia' : 'Nada a fazer')
        : parar ? (pede ? 'Confirma?' : '')
        : ok ? String(d.feito.tx || 'Feito') : pagina || opcao ? (t.lig === true ? 'Atual' : '') : feito ? ''
        : t.lig === true ? (chave ? 'Ligado' : 'Aberto') : t.lig === false ? (chave ? 'Desligado' : 'Fechado') : '—';
      if (e.tx !== tx) { e.tx = tx; e.est.textContent = tx; e.est.setAttribute('data-curto', DK_CURTO[tx] || tx.replace(' na fila', ' fila')); }
      if (render && rodando) {
        e.el.style.setProperty('--pct', pct + '%');
        if (e.big) e.big.textContent = pct + '%';
        if (e.peq) e.peq.textContent = falta == null ? 'calculando' : 'faltam ' + dkRelogio(falta);
      }
    });
    var recado = dkRecadoAte > agora ? dkRecado : '', info = $('dk-info'), pinfo = $('dk-pop-info');
    var geral = d.resolve === 'aberto' ? 'Resolve aberto' : d.resolve === 'fechado' ? 'Resolve fechado' : d.resolve === 'gerente' ? 'Resolve no gerenciador de projetos' : 'Estado do Resolve ainda não lido';
    // com um projeto na tela, a linha diz qual: projeto · timeline · página (com a privacidade ligada o PC manda só a página)
    var L = d.linha;
    if (d.resolve === 'aberto' && L) {
      // nomes compridos são cortados aqui: no visual Console a linha divide a fileira com o botão Travar (cabem uns 85 sinais)
      var curto = function (s) { s = String(s || ''); return s.length > 30 ? s.slice(0, 29).replace(/\s+$/, '') + '…' : s; };
      var onde = [curto(L.projeto), curto(L.tl), DK_PAGINAS[L.pagina] || ''].filter(function (x) { return !!x; });
      if (onde.length) geral = (L.projeto || L.tl ? '' : 'Resolve aberto · ') + onde.join(' · ');
    }
    // renderizando, a linha de estado conta o que está sendo feito (o nome padrão do item, "Job 1", não diz nada e fica de fora)
    if (rodando) geral = 'Renderizando' + (R.n ? ' ' + R.i + ' de ' + R.n : '') + (R.tl ? ' · ' + R.tl : '') + (R.nome && !/^Job \d+$/.test(R.nome) ? ' · ' + R.nome : '') + (falta == null ? '' : ' · faltam ' + dkRelogio(falta));
    // com a pasta em popup, a linha de estado do Deck fica atrás da folha: o recado aparece no cabeçalho dela
    // recado de confirmação ("Projeto salvo") aparece no mesmo lugar, sem a cor de problema
    info.classList.toggle('erro', !!recado && !dkPop && !dkRecadoBom); info.textContent = dkPop ? geral : recado || geral;
    pinfo.classList.toggle('erro', !!recado && dkPop && !dkRecadoBom); pinfo.textContent = dkPop ? recado || geral : '';
  }
  // anima = a mudança veio de um toque aqui (abrir ou fechar uma pasta): as fileiras entram com um movimento curto.
  function receberDeck(d) { dkRdEm = Date.now(); mostrarDeck(d); }      // notícia do PC: a contagem do render recomeça daqui
  function mostrarDeck(d, anima) {
    deck = d;
    // render em andamento: os segundos que faltam andam aqui, de um em um
    var rod = !!(d && d.disponivel && d.render && d.render.rodando);
    if (rod && !dkRdT) dkRdT = setInterval(pintarDeck, 1000); else if (!rod && dkRdT) { clearInterval(dkRdT); dkRdT = null; }
    var box = $('dk-grupos'), pbox = $('dk-pgrupos'), av = $('dk-aviso');
    var grupos = d && d.disponivel ? dkFilas(d.grupos) : [];
    if (!grupos.length) {
      box.innerHTML = ''; pbox.innerHTML = ''; dkEls = {}; dkTeclas = []; dkChave = ''; dkAberta = 0; dkPop = false;
      av.hidden = false; $('dk-info').textContent = ''; $('dk-trava').hidden = true; $('dk-volta').hidden = true; $('dk-pop').hidden = true; dkTitulo('');
      av.textContent = d && d.motivo ? d.motivo : 'Deck indisponível.'; return;
    }
    av.hidden = true; $('dk-trava').hidden = false;
    // a pasta continua aberta enquanto a tecla dela existir na lista e tiver teclas dentro (a lista pode ter sido editada no controle)
    var dona = null, dentro = [];
    if (dkAberta) {
      grupos.forEach(function (g) { g.teclas.forEach(function (t) { if (t.n === dkAberta && t.tipo === 'pasta') dona = t; }); });
      dentro = dona ? dkFilas(d.pastas && d.pastas[dkAberta]) : [];
      if (!dentro.length) { dona = null; dkAberta = 0; }
    }
    var forma = !dona ? '' : pastasAtual === 'gaveta' && dentro.length > 2 ? 'pagina' : pastasAtual;
    // o que está na tela: na forma "pagina" só a pasta; na "gaveta" a primeira fileira do Deck e a pasta; no popup o Deck inteiro e, na folha, a pasta
    var noLugar = forma === 'pagina' ? dentro : forma === 'gaveta' ? [grupos[0]].concat(dentro) : grupos;
    dkPop = forma === 'popup';
    dkTeclas = [];
    noLugar.concat(dkPop ? dentro : []).forEach(function (g) { g.teclas.forEach(function (t) { dkTeclas.push(t); }); });
    var assin = function (gs) { return gs.map(function (g) { return g.nome + ':' + g.teclas.map(function (t) { return [t.n, t.tipo, t.ico, t.nome, t.img || ''].join(','); }).join(';'); }).join('|'); };
    var chave = (d.rev || 0) + '#' + forma + '#' + dkAberta + '#' + assin(grupos) + '#' + assin(dentro);
    if (chave !== dkChave) {            // a lista mudou, ou uma pasta abriu ou fechou: monta de novo
      dkChave = chave; dkEls = {};
      var ordem = { n: 0 }, baixa = noLugar.length >= 3;
      box.setAttribute('data-g', noLugar.length);
      box.innerHTML = forma === 'gaveta'
        ? dkHtml([grupos[0]], baixa, ordem) + '<div class="dk-gaveta" style="flex:' + dentro.length + '"><span class="dk-gv-nome">Pasta · ' + esc(dona.nome) + '</span>' + dkHtml(dentro, baixa, ordem) + '</div>'
        : dkHtml(noLugar, baixa, ordem);
      if (dkPop) { pbox.setAttribute('data-g', dentro.length); pbox.innerHTML = dkHtml(dentro, dentro.length >= 3, { n: 0 }); $('dk-pop-nome').textContent = dona.nome; }
      else pbox.innerHTML = '';
      $('dk-pop').hidden = !dkPop;
      dkTitulo(dona && !dkPop ? dona.nome : '');
      $('dk-volta').hidden = !dona || dkPop;
      // imagem própria que não carregou (apagada no PC, rede): a tecla volta ao desenho do ícone
      [].forEach.call($('pag-deck').querySelectorAll('.ico.foto img'), function (im) { im.addEventListener('error', function () { im.parentNode.classList.add('sem'); }); });
      [].forEach.call($('pag-deck').querySelectorAll('.tecla'), function (el) { dkEls[el.getAttribute('data-n')] = { el: el, est: el.querySelector('.est'), big: el.querySelector('.rd-big b'), peq: el.querySelector('.rd-big small'), espera: 0, tx: null, ida: '' }; });
      pintarTravaDeck();
      if (anima && !dkPop) { box.classList.remove('entra'); void box.offsetWidth; box.classList.add('entra'); }
    }
    // recado do PC (um comando que não deu certo, ou a confirmação de um que deu): aparece por alguns segundos no lugar da linha de estado
    if (dkPrimeiro) { dkPrimeiro = false; dkVisto = d.avisoEm || 0; }
    else if ((d.avisoEm || 0) !== dkVisto) { dkVisto = d.avisoEm || 0; if (d.aviso) { dkRecado = String(d.aviso); dkRecadoBom = d.avisoBom === true; var fica = dkRecadoBom ? 3500 : 5000; dkRecadoAte = Date.now() + fica; setTimeout(pintarDeck, fica + 50); } }
    if (!d.aviso && d.ocupada) dkRecadoAte = 0;
    pintarDeck();
  }
  function abrirPasta(n) { dkAberta = n; if (deck) mostrarDeck(deck, true); }
  $('pag-deck').addEventListener('click', function (ev) {
    var alvo = ev.target, b = alvo.closest ? alvo.closest('.tecla') : null;
    if (Date.now() - arrastou < 400) return;
    if (!b) {
      // sair da pasta: o botão "‹ Deck" (página e gaveta), o "Fechar" do popup ou um toque fora da folha
      if (alvo === $('dk-pop') || (alvo.closest && (alvo.closest('#dk-volta') || alvo.closest('#dk-pop-fecha')))) abrirPasta(0);
      return;
    }
    if (!deck) return;
    if (dkTravado) { negar($('dk-trava')); return; }
    var n = Number(b.getAttribute('data-n')), e = dkEls[n]; if (!e) return;
    if (b.getAttribute('data-tipo') === 'pasta') {            // pasta: abre e fecha aqui mesmo, nada vai para o PC
      if (dkAberta !== n && !dkFilas(deck.pastas && deck.pastas[n]).length) { negar(b); return; }
      abrirPasta(dkAberta === n ? 0 : n); return;
    }
    if (deck.ocupada) return;
    if (!conectado) { negar(b); return; }
    var resposta = b.getAttribute('data-tipo') === 'toque' ? 220 : 600;
    e.espera = Date.now() + resposta; pintarDeck(); setTimeout(pintarDeck, resposta + 50);      // resposta na hora, antes de o PC confirmar
    enviar({ t: 'deck', n: n, rev: deck.rev });      // rev = a versão da lista que está na tela: se o PC já trocou a lista, ele recusa o toque
  });
  $('dk-trava').addEventListener('click', function () {
    dkTravado = !dkTravado; try { localStorage.setItem('painel-s10-deck-trava', dkTravado ? '1' : '0'); } catch (e) { /* vale só agora */ }
    pintarTravaDeck();
  });

  /* ---------- páginas: a base (mascote) fica no meio; -1 = mixer e -2 = deck, à esquerda; 1 = uso detalhado e 2 = PC, à direita ---------- */
  var pag = 0, arrastou = 0, MIXER = -1, DECK = -2, PCPAG = 2;
  function irPara(n) {
    n = Math.max(DECK, Math.min(PCPAG, Math.round(n) || 0));
    var antes = pag; pag = n;
    trilho.style.transform = 'translateX(' + (-pag * 100) + 'vw)';
    [].forEach.call($('pontos').children, function (b) { b.classList.toggle('ativo', Number(b.getAttribute('data-pag')) === pag); });
    if ((antes === MIXER) !== (pag === MIXER)) enviar({ t: 'mixer-ver', on: pag === MIXER });   // medidores só correm com o mixer na tela
    // o PC confere o estado das teclas quando o deck entra na tela e, enquanto ele está nela, acompanha a página do Resolve (para a luz das teclas de página)
    if ((antes === DECK) !== (pag === DECK)) enviar({ t: 'deck-ver', on: pag === DECK });
    if (antes !== pag) { regerCena(true); brilho(); }
  }
  // Encostar na tela nunca troca de página. Só troca um deslize de verdade: um dedo só, que andou de lado aos poucos
  // (o caminho chega por vários touchmove), rápido e por uma boa distância; ou um toque nos pontinhos de baixo.
  // Um salto de coordenada de uma vez só não é deslize: acontece quando a tela muda de tamanho no meio do toque
  // (entrar em tela cheia desloca a página inteira) e era isso que fazia um simples toque pular de página.
  var gesto = null, telaMudou = 0;
  function marcarTela() { telaMudou = Date.now(); gesto = null; }
  window.addEventListener('resize', marcarTela);
  document.addEventListener('fullscreenchange', marcarTela);
  document.addEventListener('touchstart', function (ev) {
    if (ev.touches.length !== 1) { gesto = null; return; }        // segundo dedo na tela: não é deslize
    var t = ev.touches[0];
    gesto = { id: t.identifier, x: t.clientX, y: t.clientY, ux: t.clientX, t0: Date.now(), passos: 0, salto: 0 }; faderUsado = false;
  }, { passive: true });
  document.addEventListener('touchmove', function (ev) {
    var g = gesto, t = ev.touches[0]; if (!g || !t) return;
    if (ev.touches.length !== 1 || t.identifier !== g.id) { gesto = null; return; }
    g.passos++; g.salto = Math.max(g.salto, Math.abs(t.clientX - g.ux)); g.ux = t.clientX;
  }, { passive: true });
  document.addEventListener('touchcancel', function () { gesto = null; }, { passive: true });
  document.addEventListener('touchend', function (ev) {
    var g = gesto, t = ev.changedTouches[0]; gesto = null;
    if (!g || !t || t.identifier !== g.id || ev.touches.length) return;
    if (faderUsado || mexendo) return;                    // o dedo estava movendo um fader: não troca de página
    var dx = t.clientX - g.x, dy = t.clientY - g.y, salto = Math.max(g.salto, Math.abs(t.clientX - g.ux));
    if (Math.abs(dx) < Math.max(70, window.innerWidth * .1) || Math.abs(dx) < Math.abs(dy) * 1.5) return;      // curto demais ou mais vertical do que horizontal
    if (g.passos < 2 || salto > Math.abs(dx) * .6 || Date.now() - g.t0 > 1200 || telaMudou >= g.t0) return;   // salto, toque demorado ou tela mexendo: não é deslize
    if (!$('historico').hidden || !$('parear').hidden) return;
    arrastou = Date.now(); irPara(pag + (dx < 0 ? 1 : -1));
  }, { passive: true });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'ArrowRight') irPara(pag + 1); else if (ev.key === 'ArrowLeft') irPara(pag - 1); });
  $('pontos').addEventListener('click', function (ev) { var b = ev.target.closest('button'); if (b) irPara(Number(b.getAttribute('data-pag'))); });

  /* ---------- barra de progresso ---------- */
  var barra = $('barra'), prog = null, saindo = null;
  function mostrarProgresso(p) {
    if (!p) { if (prog && !saindo) concluir(); prog = null; return; }
    clearTimeout(saindo); saindo = null; prog = p;
    barra.hidden = false; barra.classList.remove('saindo');
    var orbita = p.modo !== 'lista';
    barra.classList.toggle('orbita', orbita);
    if (orbita) { $('paradas').innerHTML = ''; $('foguete').style.left = ''; }
    else {
      var html = '', i;
      for (i = 1; i < p.total; i++) html += '<i class="' + (i <= p.feitas ? 'feita' : '') + '" style="left:' + (i / p.total * 100).toFixed(2) + '%"></i>';
      $('paradas').innerHTML = html;
      $('foguete').style.left = (p.feitas >= p.total ? 100 : (p.feitas + .5) / p.total * 100).toFixed(2) + '%';
    }
    legenda();
  }
  function legenda() {
    if (!prog) return;
    var t = Math.max(0, Math.floor((agoraPc() - prog.inicio) / 1000)), tempo = 'T+ ' + dd(Math.floor(t / 60)) + ':' + dd(t % 60);
    // com lista: número real de tarefas; sem lista: só tempo e ações, nunca uma porcentagem inventada
    $('legenda').innerHTML = prog.modo === 'lista'
      ? '<b>' + prog.feitas + ' de ' + prog.total + '</b>' + (prog.atual ? ' · ' + esc(prog.atual) : '') + ' · ' + tempo
      : '<b>Em órbita</b> · ' + tempo + ' · ' + prog.acoes + (prog.acoes === 1 ? ' ação' : ' ações');
  }
  function concluir() {
    barra.classList.remove('orbita');
    $('foguete').style.left = '100%';
    $('legenda').innerHTML = '<b>Pousamos</b> · tarefa concluída';
    saindo = setTimeout(function () {
      barra.classList.add('saindo');
      saindo = setTimeout(function () { barra.hidden = true; barra.classList.remove('saindo'); saindo = null; }, 1300);
    }, 3500);
  }

  /* ---------- balão de fala ---------- */
  var balao = $('balao'), fila = [], noAr = null, noArDesde = 0, fixo = null, timerBalao = null;
  function pintar(f, preso) {
    balao.hidden = false;
    balao.className = 'balao ' + (f.tipo === 'pensamento' ? 'pensamento ' : '') + (f.tom || '') + (preso ? ' fixo' : '');
    $('balao-txt').textContent = f.texto;
    balao.style.animation = 'none'; void balao.offsetWidth; balao.style.animation = '';
  }
  function proxima() {
    clearTimeout(timerBalao);
    if (fixo) return;
    noAr = fila.shift() || null;
    if (!noAr) { balao.hidden = true; return; }
    noArDesde = Date.now();
    pintar(noAr, false);
    var dur = noAr.tipo === 'personagem' ? 6500 : noAr.tipo === 'pensamento' ? 5000 : fila.length ? 2200 : 4200;
    timerBalao = setTimeout(proxima, dur);
  }
  function receberFala(f) {
    historico.push(f); if (historico.length > 30) historico.shift();
    if (f.importante) { fixo = f; clearTimeout(timerBalao); noAr = null; pintar(f, true); return; }   // avisos importantes furam a fila e ficam até um toque
    if (fixo) return;
    if (f.tipo === 'acao') fila = fila.filter(function (x) { return x.tipo !== 'acao'; });
    fila.push(f); if (fila.length > 3) fila.shift();
    if (!noAr) proxima();
    else if (noAr.tipo === 'acao' && f.tipo === 'acao' && Date.now() - noArDesde > 1400) proxima();
  }
  function soltarFixo() { fixo = null; proxima(); }

  /* ---------- histórico ---------- */
  function abrirHistorico() {
    var itens = historico.slice(-12).reverse().map(function (f) {
      var d = new Date(f.ts - desvio);
      return '<li class="' + esc(f.tipo) + '"><time>' + dd(d.getHours()) + ':' + dd(d.getMinutes()) + '</time><span>' + esc(f.texto) + '</span></li>';
    }).join('');
    $('historico-lista').innerHTML = itens || '<li><span>Nenhuma mensagem ainda.</span></li>';
    $('tela-info').textContent = textoTrava();
    $('historico').hidden = false;
  }

  /* ---------- cena ---------- */
  // Um lugar só decide se a cena roda e o que ela desenha. Na página do Cosmo: tudo. Numa aba do visual Pôster: só a nebulosa,
  // que fica fixa atrás das três páginas e se encolhe para o canto. Nas abas dos outros visuais a cena para: a página é preta e cobre o fundo.
  // cenaSome = há arte própria ou o mascote está desligado: a cena some da página do meio, mas a nebulosa continua atrás das abas do Pôster.
  // foraDoAr = o PC sumiu (modo mínimo por cima de tudo).
  var cenaSome = false, foraDoAr = false, tCena = 0;
  function regerCena(deslizando) {
    clearTimeout(tCena);
    var naAba = pag !== 0, nebulosa = naAba && abasAtual === 'poster', semFundo = cenaSome && !nebulosa;
    $('cosmo').classList.toggle('some', cenaSome); $('fundo').classList.toggle('some', semFundo);
    cosmo.aba(nebulosa ? (pag === MIXER || pag === DECK ? .2 : .22) : null);
    var parar = foraDoAr || semFundo || (naAba && !nebulosa);
    if (parar && deslizando && !foraDoAr && !cenaSome) { cosmo.pausar(false); tCena = setTimeout(function () { regerCena(false); }, 500); return; }   // deixa a página acabar de deslizar antes de parar
    cosmo.pausar(parar);
  }

  /* ---------- arte da pasta mascote\<estado> (substitui o Cosmo quando existe) ---------- */
  var arte = $('arte'), ctx = arte.getContext('2d'), tocador = null;
  function pararArte() { if (tocador) { tocador.vivo = false; clearInterval(tocador.timer); tocador = null; } }
  // Entrada e saída: ao trocar de estado, a arte que sai toca a saída dela (se tiver), a que chega toca a entrada (se tiver) e
  // só então entra em laço. Uma troca no meio da passagem vai direto para a nova (sem repetir a saída).
  function carregarImgs(urls, v, pronto) {
    var imgs = [], falta = urls.length;
    urls.forEach(function (u, k) { var im = new Image(); im.onload = im.onerror = function () { if (--falta === 0) pronto(imgs); }; im.src = u + '?v=' + v; imgs[k] = im; });
  }
  function desenharQuadro(im, sx, sy, sw, sh, escala) {
    var r = arte.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (arte.width !== w || arte.height !== h) { arte.width = w; arte.height = h; }
    ctx.clearRect(0, 0, w, h);
    if (!im || !im.naturalWidth) return;
    if (sw == null) { sx = 0; sy = 0; sw = im.naturalWidth; sh = im.naturalHeight; }
    var k = Math.min(w / sw, h / sh) * (escala || 1), dw = sw * k, dh = sh * k;
    ctx.drawImage(im, sx, sy, sw, sh, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }
  function passagem(t, seq, fim) {
    if (!t.vivo) return;
    if (!seq.length) { fim(); return; }
    var s = seq.shift();
    carregarImgs(s.urls, s.v, function (imgs) {
      if (!t.vivo) return;
      arte.hidden = false; $('vazio').hidden = true; cenaSome = true; regerCena(false);
      var i = 0; desenharQuadro(imgs[0], null, null, null, null, s.escala);
      t.timer = setInterval(function () {
        if (!t.vivo) return;
        if (++i >= imgs.length) { clearInterval(t.timer); t.timer = null; passagem(t, seq, fim); return; }
        desenharQuadro(imgs[i], null, null, null, null, s.escala);
      }, 1000 / s.fps);
    });
  }
  // direto = a passagem já tocou: vai para o laço sem tocar a entrada de novo
  function escolherArte(estado, direto) {
    var item = manifesto[estado];
    if (tocador && tocador.estado === estado && item && tocador.v === item.v) return;
    // a passagem para este mesmo estado já está tocando (o estado chega de novo a cada atualização): deixa terminar
    if (!direto && tocador && tocador.passando && tocador.estado === estado && tocador.alvoV === (item ? item.v : -1)) return;
    var antes = tocador && !tocador.passando && tocador.estado !== estado ? tocador : null;      // a arte que está em laço agora
    pararArte();
    var seq = [];
    if (!direto && antes && antes.item.saida) seq.push({ urls: antes.item.saida.arquivos, fps: antes.item.saida.fps, escala: antes.item.escala, v: antes.item.v });
    if (!direto && item && item.entrada) seq.push({ urls: item.entrada.arquivos, fps: item.entrada.fps, escala: item.escala, v: item.v });
    if (seq.length) {
      var tp = { estado: estado, v: -1, alvoV: item ? item.v : -1, item: item || { escala: 1 }, imgs: [], i: 0, timer: null, vivo: true, passando: true }; tocador = tp;
      passagem(tp, seq, function () { tp.vivo = false; tocador = null; escolherArte(estado, true); });
      return;
    }
    if (!item) {
      arte.hidden = true;
      var semCosmo = cfg.mascotePadrao === 'nenhum' || !NOMES[estado];
      $('vazio').hidden = !semCosmo; $('vazio-nome').textContent = NOMES[estado] || estado;
      cenaSome = semCosmo; regerCena(false);
      return;
    }
    $('vazio').hidden = true;
    var t = { estado: estado, v: item.v, item: item, imgs: [], i: 0, timer: null, vivo: true }; tocador = t;
    carregarImgs(item.tipo === 'sprite' ? [item.url] : item.arquivos, item.v, function (imgs) { if (!t.vivo) return; t.imgs = imgs; tocar(t); });
  }
  function tocar(t) {
    arte.hidden = false; cenaSome = true; regerCena(false);
    var total = t.item.tipo === 'sprite' ? t.item.total : t.imgs.length;
    function desenhar() {
      var im;
      if (t.item.tipo === 'sprite') { im = t.imgs[0]; if (!im || !im.naturalWidth) return; var sw = im.naturalWidth / t.item.colunas, sh = im.naturalHeight / t.item.linhas; desenharQuadro(im, (t.i % t.item.colunas) * sw, Math.floor(t.i / t.item.colunas) * sh, sw, sh, t.item.escala); }
      else desenharQuadro(t.imgs[t.i], null, null, null, null, t.item.escala);
    }
    desenhar();
    if (total > 1) t.timer = setInterval(function () {
      if (document.hidden) return;
      if (t.i + 1 >= total) { if (!t.item.loop) { clearInterval(t.timer); return; } t.i = 0; } else t.i++;
      desenhar();
    }, 1000 / t.item.fps);
  }

  document.addEventListener('pointerdown', function () { var ja = Date.now() - toqueEm <= 60000; toqueEm = Date.now(); if (pcParado && !ja) { brilho(); setTimeout(brilho, 60500); } }, { passive: true });
  // Fontes próprias (Controle → Ajustes → Fontes do painel): um @font-face para cada uso escolhido; '' volta à fonte padrão do painel.
  var fontesAntes = '';
  function aplicarFontes(f) {
    f = f || {}; var css = '', vars = '', nomes = { titulo: 'f-titulo', texto: 'f-texto', mono: 'f-mono' };
    Object.keys(nomes).forEach(function (u) {
      if (typeof f[u] !== 'string' || !/^\/fontes\/[^\/"'()\\]+$/.test(f[u])) return;
      css += '@font-face{font-family:"Houston ' + u + '";src:url("' + f[u] + '");font-display:swap}';
      vars += '--' + nomes[u] + ':"Houston ' + u + '",' + (u === 'mono' ? "'Roboto Mono',ui-monospace,Consolas,monospace" : "'Segoe UI',Roboto,system-ui,sans-serif") + ';';
    });
    var tudo = css + (vars ? ':root{' + vars + '}' : '');
    if (tudo === fontesAntes) return;
    fontesAntes = tudo;
    var el = $('fontes-proprias');
    if (!el) { el = document.createElement('style'); el.id = 'fontes-proprias'; document.head.appendChild(el); }
    el.textContent = tudo;
  }

  /* ---------- estado ---------- */
  // O painel escurece sozinho conforme o estado. Assim o brilho automático do celular pode ficar desligado.
  // PC parado (ninguém mexe no teclado nem no mouse há o tempo dos Ajustes): o painel cai para o brilho de PC parado. Não vale com
  // o Claude esperando resposta (aí ele precisa ser visto), nem por 1 minuto depois de um toque no painel.
  var pcParado = false, toqueEm = 0;
  function brilho() {
    var e = atual ? atual.estado : 'dormindo';
    var p = Number(e === 'dormindo' ? cfg.brilhoDormindo : e === 'ocioso' ? cfg.brilhoOcioso : cfg.brilho);
    if (pcParado && e !== 'aguardando' && Date.now() - toqueEm > 60000) p = Math.min(isFinite(p) ? p : 100, Number(cfg.brilhoPcParado) || 10);
    // Um véu preto por cima escurece por igual a cena, a nebulosa (que fica fora do .app) e a aba de uso. O mixer fica sempre no brilho cheio.
    $('veu').style.opacity = pag === MIXER ? '0' : (1 - Math.max(5, Math.min(100, isFinite(p) ? p : 100)) / 100).toFixed(2);
  }
  function aplicar(e) {
    atual = e; desvio = e.agora - Date.now();
    brilho();
    app.setAttribute('data-estado', e.estado);
    $('estado-nome').textContent = (NOMES[e.estado] || e.estado) + (e.simulado ? ' · teste' : '');
    cosmo.definir(e.estado);
    escolherArte(e.estado);
    mostrarUso(e.uso);
    mostrarProgresso(e.progresso);
    if (e.estado !== 'aguardando' && fixo && fixo.tom === 'espera') soltarFixo();
    if (e.estado === 'aguardando' && estadoAnterior !== 'aguardando') irPara(0);   // precisa de você: volta para o mascote
    estadoAnterior = e.estado;
  }
  var estadoAnterior = '';
  function tratar(m) {
    ultimaMsg = Date.now();
    if (m.t === 'ola') {
      conectado = true; tentativa = 0; caiuEm = 0;
      if (m.versao && versao && m.versao !== versao) { location.reload(); return; }   // o painel foi atualizado no PC
      versao = m.versao || versao;
      cfg = m.cfg || cfg; manifesto = m.mascote || {}; historico = m.historico || [];
      aplicarTema(cfg.tema); aplicarAbas(cfg.abas); aplicarPastas(cfg.pastas); aplicarFontes(cfg.fontes);
      pcParado = !!m.ocioso;
      if (m.nome) document.title = m.nome;
      mostrarPc(m.pc);
      mostrarClima(m.clima); mostrarTocando(m.agora);
      mostrarMixer(m.mixer);
      receberDeck(m.deck);
      if (pag === MIXER) enviar({ t: 'mixer-ver', on: true });
      if (pag === DECK) enviar({ t: 'deck-ver', on: true });
      aplicar(m.estado);
    } else if (m.t === 'estado') aplicar(m.estado);
    else if (m.t === 'pc') mostrarPc(m.pc);
    else if (m.t === 'clima') mostrarClima(m.clima);
    else if (m.t === 'agora') mostrarTocando(m.agora);
    else if (m.t === 'mixer') mostrarMixer(m.mixer);
    else if (m.t === 'niveis') mostrarNiveis(m);
    else if (m.t === 'deck') receberDeck(m.deck);
    else if (m.t === 'ocioso') { pcParado = !!m.on; brilho(); }
    else if (m.t === 'cfg') { cfg = m.cfg || cfg; aplicarTema(cfg.tema); aplicarAbas(cfg.abas); aplicarPastas(cfg.pastas); aplicarFontes(cfg.fontes); if (m.nome) document.title = m.nome; if (atual) aplicar(atual); }
    else if (m.t === 'recarregar') location.reload();
    else if (m.t === 'fala') receberFala(m.fala);
    else if (m.t === 'comemorar') { if (!tocador) cosmo.comemorar(); }
    else if (m.t === 'mascote') { manifesto = m.mascote || {}; if (atual) escolherArte(atual.estado); }
  }

  /* ---------- conexão ---------- */
  function conectar() {
    if (!doPc && !token) { pedirPareamento(); return; }
    try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'); }
    catch (e) { reagendar(); return; }
    var este = ws;
    ws.onopen = function () { este.send(JSON.stringify({ t: 'ola', token: token })); ultimaMsg = Date.now(); };
    ws.onmessage = function (ev) { var m; try { m = JSON.parse(ev.data); } catch (e) { return; } tratar(m); };
    ws.onclose = function (ev) {
      if (ws !== este) return;
      conectado = false; if (!caiuEm) caiuEm = Date.now();
      if (ev.code === 4003) { token = null; try { localStorage.removeItem(CHAVE); } catch (e) { /* ok */ } pedirPareamento(); return; }
      reagendar();
    };
    ws.onerror = function () { /* o onclose cuida */ };
  }
  function reagendar() { tentativa++; setTimeout(conectar, Math.min(10000, 800 * Math.pow(1.7, Math.min(tentativa, 6)))); }
  setInterval(function () {      // PC que dormiu não avisa: confere se a conexão ainda responde
    if (!conectado || !ws || ws.readyState !== 1) return;
    if (Date.now() - ultimaMsg > 70000) { try { ws.close(); } catch (e) { /* ok */ } conectado = false; if (!caiuEm) caiuEm = Date.now(); reagendar(); }
    else if (Date.now() - ultimaMsg > 30000) ws.send('{"t":"ping"}');
  }, 10000);

  // Conectado: painel normal. Queda curta: aviso discreto. Queda longa (PC desligado ou dormindo): modo mínimo.
  function situacao() {
    if (pareando) return;
    var fora = !conectado && caiuEm && Date.now() - caiuEm > 25000;
    $('pilula').hidden = conectado || fora || !caiuEm || Date.now() - caiuEm < 2500;
    $('minimo').hidden = !fora;
    esconderTudo(fora);
    if (!!fora !== foraDoAr) { foraDoAr = !!fora; regerCena(false); }
  }
  setInterval(function () {      // no modo mínimo o relógio passeia pela tela
    var m = $('minimo'); if (m.hidden) return;
    m.style.left = (6 + Math.random() * 50) + 'vw'; m.style.top = (8 + Math.random() * 55) + 'vh';
  }, 30000);

  /* ---------- pareamento ---------- */
  function pedirPareamento() {
    pareando = true; $('parear').hidden = false; esconderTudo(true); $('minimo').hidden = true; $('pilula').hidden = true;
    var m = /c=(\d{6})/.exec(location.hash);
    if (m) { $('parear-codigo').value = m[1]; enviarCodigo(); }
  }
  function enviarCodigo() {
    var cod = $('parear-codigo').value.replace(/\D/g, '');
    if (cod.length !== 6) { $('parear-erro').textContent = 'O código tem 6 números.'; return; }
    $('parear-erro').textContent = '';
    var nome = /SM-G97/.test(navigator.userAgent) ? 'Galaxy S10' : /Android/.test(navigator.userAgent) ? 'Celular Android' : 'Navegador';
    fetch('/api/parear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo: cod, nome: nome }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.token) { $('parear-erro').textContent = j.erro || 'Não deu certo. Confira o código no PC.'; return; }
        token = j.token; try { localStorage.setItem(CHAVE, token); } catch (e) { /* vale só até fechar */ }
        if (history.replaceState) history.replaceState(null, '', location.pathname);
        pareando = false; $('parear').hidden = true; esconderTudo(false); caiuEm = Date.now();
        conectar();
      })
      .catch(function () { $('parear-erro').textContent = 'Sem resposta do PC. O celular está no mesmo Wi-Fi?'; });
  }
  $('parear-form').addEventListener('submit', function (ev) { ev.preventDefault(); enviarCodigo(); });

  /* ---------- toques ---------- */
  $('palco').addEventListener('click', function () { if (Date.now() - arrastou < 400) return; if (fixo) soltarFixo(); else abrirHistorico(); });
  $('historico').addEventListener('click', function () { $('historico').hidden = true; });

  /* ---------- cuidados com a tela ---------- */
  // Trava de tela ligada do navegador. Só existe em página "segura"; numa página HTTP da rede local
  // o navegador não oferece, e aí quem mantém a tela acesa é o ajuste do Android (ver README).
  var trava = null, travaEstado = 'tentando';
  function manterAcesa() {
    if (trava) return;
    if (!('wakeLock' in navigator)) { travaEstado = window.isSecureContext ? 'sem-suporte' : 'insegura'; return; }
    navigator.wakeLock.request('screen').then(function (t) {
      trava = t; travaEstado = 'ativa';
      t.addEventListener('release', function () { trava = null; travaEstado = 'solta'; });
    }).catch(function () { travaEstado = 'recusada'; });
  }
  function textoTrava() {
    if (travaEstado === 'ativa') return 'Tela sempre ligada: ativa pelo navegador';
    if (travaEstado === 'insegura') return 'Tela sempre ligada: o navegador não oferece nesta página. Use o ajuste do Android (README, "Tela do S10")';
    if (travaEstado === 'sem-suporte') return 'Tela sempre ligada: este navegador não tem a trava';
    return 'Tela sempre ligada: inativa (toque na tela para tentar de novo)';
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) manterAcesa(); });
  // tela apagada ou navegador em segundo plano: o PC não precisa acompanhar o Resolve para um Deck que ninguém está vendo
  document.addEventListener('visibilitychange', function () { if (pag === DECK) enviar({ t: 'deck-ver', on: !document.hidden }); });
  // No fim do toque (click), nunca no começo: entrar em tela cheia com o dedo ainda na tela desloca a página debaixo dele.
  document.addEventListener('click', function () {
    manterAcesa();
    var raiz = document.documentElement;
    if (!doPc && !document.fullscreenElement && raiz.requestFullscreen) raiz.requestFullscreen().catch(function () { /* opcional */ });
  });
  // nada fica parado no mesmo lugar: o painel inteiro anda alguns pixels a cada minuto
  var PASSOS = [[0, 0], [5, 2], [9, -3], [4, -7], [-3, -5], [-8, 0], [-5, 5], [2, 7]], passo = 0;
  setInterval(function () { passo = (passo + 1) % PASSOS.length; app.style.transform = 'translate(' + PASSOS[passo][0] + 'px,' + PASSOS[passo][1] + 'px)'; }, 60000);

  window.__painelOk = true;      // avisa a vigia do index.html que o painel iniciou
  ajustarCena();
  tique(); setInterval(tique, 1000);
  manterAcesa();
  conectar();
})();
