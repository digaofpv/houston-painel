'use strict';
// Servidor do agente: entrega o painel para o S10, recebe os hooks do Claude Code
// e mantém o WebSocket. Só aceita conexões da rede local; controle e hooks só do próprio PC.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const { PAINEL, DADOS, PACOTE, PADRAO, TEMAS, temTema, ABAS, temAbas, PASTAS, temPastas, pastaValida, pastaQuadros, QUADROS_PADRAO, lerJson, gravarJson, salvar, log } = require('./config');
const { cidadeValida } = require('./clima');
const fontes = require('./fontes');
const hooks = require('./hooks');
const doacao = require('./doacao');

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf'
};
const ARQ_APARELHOS = path.join(DADOS, 'aparelhos.json');
const AJUSTAVEIS = { limiteCansado: 'n', cansadoIgnorar: 'l', minutosDormir: 'n', intensoFerramentas: 'n', intensoJanelaSeg: 'n', privacidade: 'b', nome: 's', mascotePadrao: 's', tema: 't', abas: 'a', pastas: 'f', pastaQuadros: 'q', brilho: 'p', brilhoOcioso: 'p', brilhoDormindo: 'p', pcParadoMin: 'm', brilhoPcParado: 'p', fonteTitulo: 'o', fonteTexto: 'o', fonteMono: 'o' };   // m minutos de 0 a 240 (0 = nunca), o fonte (só as da pasta dados\fontes, ou '' = padrão)   // n número, l lista, b sim/não, s texto, t tema (só os de TEMAS), a visual das abas (só os de ABAS), f forma de abrir as pastas do Deck (só as de PASTAS), q pasta dos quadros (caminho conferido em config.js, pastaValida), p porcentagem
const EXT_PAINEL = /\.(html|js|css|webmanifest)$/i;

function ip(a) { return String(a || '').replace(/^::ffff:/, ''); }
function doPc(a) { a = ip(a); return a === '127.0.0.1' || a === '::1'; }
function daRede(a) {
  a = ip(a);
  if (doPc(a)) return true;
  if (/^10\./.test(a) || /^192\.168\./.test(a) || /^169\.254\./.test(a)) return true;
  const m = /^172\.(\d+)\./.exec(a);
  if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  return /^fe80:/i.test(a) || /^f[cd][0-9a-f]{2}:/i.test(a);
}
// Navegador sempre manda Origin em WebSocket e em POST; quem não é navegador (Claude Code, curl, a bandeja) não manda.
// Veio Origin e não é a do próprio painel: o pedido partiu de outro site aberto no navegador, e é recusado.
function origemAlheia(req) {
  const o = req.headers.origin;
  if (o === undefined) return false;
  return String(o).toLowerCase() !== 'http://' + String(req.headers.host || '').toLowerCase();
}
// Só "application/json" de verdade. "text/plain;x=application/json" passava no teste antigo,
// e esse tipo o navegador deixa um site qualquer enviar sem pedir licença ao servidor.
function tipoJson(req) { return /^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || '').trim()); }
const MAX_TENTATIVAS = 8;      // códigos errados seguidos antes de travar o pareamento

function enderecos(porta) {
  const lista = [];
  for (const [nome, itens] of Object.entries(os.networkInterfaces())) {
    for (const i of itens || []) {
      if (i.family !== 'IPv4' || i.internal || !daRede(i.address) || /^169\.254\./.test(i.address)) continue;
      lista.push({ rede: nome, url: 'http://' + i.address + ':' + porta + '/' });
    }
  }
  // redes virtuais (VPN, WSL, Hyper-V) ficam por último
  lista.sort((a, b) => (/vEthernet|WSL|VirtualBox|VMware|Tailscale|ZeroTier|Hamachi|Loopback/i.test(a.rede) ? 1 : 0) - (/vEthernet|WSL|VirtualBox|VMware|Tailscale|ZeroTier|Hamachi|Loopback/i.test(b.rede) ? 1 : 0));
  return lista;
}
function lerCorpo(req, limite) {
  return new Promise((resolve, reject) => {
    const partes = []; let tam = 0, estourou = false;
    req.on('data', c => { tam += c.length; if (tam > limite) estourou = true; else partes.push(c); });
    req.on('end', () => {
      if (estourou) return resolve(null);
      try { resolve(partes.length ? JSON.parse(Buffer.concat(partes).toString('utf8')) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

// Botões de mídia do cartão "Tocando" da página do PC: só estes três, pelo mesmo helper das teclas de mídia do Deck.
const MIDIA_PAINEL = ['play', 'anterior', 'proxima'];

class Servidor {
  // extras: { clima, agora, midia } (página do PC); todos opcionais
  constructor(cfg, maquina, uso, mascote, pc, mixer, resolve, apps, deck, extras) {
    this.cfg = cfg; this.maquina = maquina; this.uso = uso; this.mascote = mascote; this.pc = pc || null; this.mixer = mixer || null; this.resolve = resolve || null; this.apps = apps || null; this.deck = deck || null;
    extras = extras || {};
    this.clima = extras.clima || null; this.agora = extras.agora || null; this.midia = extras.midia || null; this.ocioso = extras.ocioso || null;
    if (this.ocioso) this.ocioso.on('ocioso', p => this.todos({ t: 'ocioso', on: p }));
    if (this.clima) this.clima.on('clima', () => this.todos({ t: 'clima', clima: this.climaPainel() }));
    if (this.agora) this.agora.on('agora', () => this.todos({ t: 'agora', agora: this.agoraPainel() }));
    if (this.deck) this.deck.on('estado', e => this.todos({ t: 'deck', deck: e }));
    // o render do Resolve que o Deck acompanhava terminou bem: o mascote comemora, como quando o Claude termina uma tarefa
    if (this.deck) this.deck.on('comemorar', () => this.todos({ t: 'comemorar' }));
    if (this.mixer) {
      this.mixer.on('estado', e => this.todos({ t: 'mixer', mixer: e }));
      this.mixer.on('niveis', n => { const txt = JSON.stringify({ t: 'niveis', s: n.s, b: n.b }); for (const c of this.clientes) if (c.ok && c.vendoMixer && c.readyState === 1) c.send(txt); });
    }
    if (this.pc) this.pc.on('pc', r => this.todos({ t: 'pc', pc: r }));
    this.aparelhos = lerJson(ARQ_APARELHOS, []);
    this.codigo = null;
    this.trava = null;            // pareamento travado depois de vários códigos errados: { em, ip }
    this.recusaEm = 0;
    this.clientes = new Set();
    this.ultimoRetrato = '';
    this.pendente = null;
    this.forcado = null;
    this.http = http.createServer((req, res) => this.tratar(req, res).catch(e => { log('http: erro', req.url, e.message); try { res.writeHead(500); res.end(); } catch (x) { /* resposta já enviada */ } }));
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
    this.http.on('upgrade', (req, sock, head) => this.upgrade(req, sock, head));

    maquina.on('atualizou', () => this.agendar());
    maquina.on('fala', f => this.todos({ t: 'fala', fala: f }));
    maquina.on('comemorar', () => this.todos({ t: 'comemorar' }));
    mascote.on('mudou', m => this.todos({ t: 'mascote', mascote: m }));
    // mudou um arquivo do painel no PC: os celulares conectados recarregam sozinhos
    this.versao = this.versaoPainel();
    try {
      let espera = null;
      fs.watch(PAINEL, (ev, nome) => {
        if (nome && !EXT_PAINEL.test(nome)) return;
        clearTimeout(espera);
        espera = setTimeout(() => { const v = this.versaoPainel(); if (v !== this.versao) { this.versao = v; this.todos({ t: 'recarregar', versao: v }); } }, 600);
      });
    } catch (e) { log('painel: não consegui vigiar a pasta', e.message); }
    const pulso = setInterval(() => {
      for (const c of this.clientes) { if (c.vivo === false) { c.terminate(); continue; } c.vivo = false; try { c.ping(); } catch (e) { /* fecha no próximo pulso */ } }
    }, 20000);
    if (pulso.unref) pulso.unref();
  }

  ouvir() {
    return new Promise((resolve, reject) => {
      this.http.once('error', reject);
      this.http.listen(this.cfg.porta, '0.0.0.0', () => { this.http.removeListener('error', reject); resolve(); });
    });
  }

  hostDoPc(req) {
    const h = String(req.headers.host || '').toLowerCase();
    return doPc(req.socket.remoteAddress) && (h === '127.0.0.1:' + this.cfg.porta || h === 'localhost:' + this.cfg.porta || h === '[::1]:' + this.cfg.porta);
  }
  // Anota no log um pedido recusado, no máximo uma vez por minuto (um site insistente não enche o log).
  recusa(motivo, req) {
    const agora = Date.now();
    if (agora - this.recusaEm < 60000) return;
    this.recusaEm = agora;
    log('pedido recusado (' + motivo + ')', String(req.headers.origin || '').slice(0, 80), String(req.url || '').slice(0, 60));
  }

  /* ---------- estado enviado ao painel ---------- */
  retrato() {
    const r = this.maquina.retrato();
    if (this.forcado && Date.now() < this.forcado.ate) { r.estado = this.forcado.estado; r.simulado = true; if (this.forcado.progresso) r.progresso = this.forcado.progresso; if (this.forcado.uso) r.uso = this.forcado.uso; }
    else this.forcado = null;
    return r;
  }
  agendar() {
    if (this.pendente) return;
    this.pendente = setTimeout(() => {
      this.pendente = null;
      const r = this.retrato();
      const chave = JSON.stringify(Object.assign({}, r, { agora: 0 }));
      if (chave === this.ultimoRetrato) return;
      this.ultimoRetrato = chave;
      this.todos({ t: 'estado', estado: r });
    }, 200);
  }
  todos(msg) {
    const txt = JSON.stringify(msg);
    for (const c of this.clientes) if (c.ok && c.readyState === 1) c.send(txt);
  }
  versaoPainel() {
    let v = 0;
    try { for (const f of fs.readdirSync(PAINEL)) if (EXT_PAINEL.test(f) && f !== 'admin.html') v = Math.max(v, fs.statSync(path.join(PAINEL, f)).mtimeMs); } catch (e) { /* pasta ausente */ }
    return Math.round(v);
  }
  // O que o painel recebe do clima e do "tocando agora". Com a privacidade ligada, o título e o artista não saem do PC.
  climaPainel() { return this.clima ? this.clima.estado() : null; }
  agoraPainel() {
    const a = this.agora ? this.agora.atual : null;
    if (!a) return null;
    return this.cfg.privacidade ? { app: a.app, titulo: '', artista: '', estado: a.estado, privado: true } : a;
  }
  // liga e desliga as leituras que só valem com painel olhando
  ligarLeituras(sim) {
    for (const m of [this.pc, this.mixer, this.clima, this.agora, this.ocioso]) if (m) { if (sim) m.ativar(); else m.desativar(); }
  }
  cfgPainel() {
    const c = this.cfg;
    return { limiteCansado: c.limiteCansado, mascotePadrao: c.mascotePadrao, tema: c.tema, abas: c.abas, pastas: c.pastas, brilho: c.brilho, brilhoOcioso: c.brilhoOcioso, brilhoDormindo: c.brilhoDormindo,
      brilhoPcParado: c.brilhoPcParado, fontes: fontes.paraPainel(c) };
  }
  boasVindas(ws) {
    ws.ok = true;
    ws.send(JSON.stringify({
      t: 'ola', nome: this.cfg.nome, versao: this.versao, pc: this.pc ? this.pc.atual : null, mixer: this.mixer ? this.mixer.estado() : null, deck: this.deck ? this.deck.estado() : null,
      clima: this.climaPainel(), agora: this.agoraPainel(), ocioso: this.ocioso ? this.ocioso.parado : false,
      cfg: this.cfgPainel(),
      mascote: this.mascote.manifesto, historico: this.maquina.historico.slice(-20), estado: this.retrato()
    }));
  }

  /* ---------- WebSocket ---------- */
  upgrade(req, sock, head) {
    const caminho = String(req.url || '').split('?')[0];
    if (caminho !== '/ws' || !daRede(req.socket.remoteAddress)) { sock.destroy(); return; }
    if (origemAlheia(req)) { this.recusa('WebSocket aberto por outro site', req); sock.destroy(); return; }
    this.wss.handleUpgrade(req, sock, head, ws => {
      ws.vivo = true; ws.ok = false; ws.doPc = this.hostDoPc(req);
      this.clientes.add(ws);
      ws.on('pong', () => { ws.vivo = true; });
      ws.on('close', () => {
        this.clientes.delete(ws);
        if (ws.vendoMixer && this.mixer) { ws.vendoMixer = false; this.mixer.assistir(-1); }
        if (ws.vendoDeck && this.deck) { ws.vendoDeck = false; this.deck.assistir(-1); }
        if (![...this.clientes].some(c => c.ok)) this.ligarLeituras(false);
      });
      ws.on('error', () => {});
      const prazo = setTimeout(() => { if (!ws.ok) ws.close(4001, 'sem token'); }, 6000);
      ws.on('message', dado => {
        let m; try { m = JSON.parse(String(dado)); } catch (e) { return; }
        if (!ws.ok) {
          if (m.t !== 'ola') return;
          const ap = ws.doPc ? { id: 'pc' } : this.aparelhos.find(a => a.token && m.token && seguroIgual(a.token, String(m.token)));
          if (!ap) { ws.close(4003, 'token inválido'); return; }
          clearTimeout(prazo);
          ws.aparelho = ap.id;
          if (ap.id !== 'pc') { ap.visto = Date.now(); gravarJson(ARQ_APARELHOS, this.aparelhos); }
          this.boasVindas(ws);
          this.ligarLeituras(true);
          return;
        }
        if (m.t === 'ping') ws.send('{"t":"pong"}');
        else if (this.mixer && m.t === 'mixer-ver') { const v = !!m.on; if (v !== !!ws.vendoMixer) { ws.vendoMixer = v; this.mixer.assistir(v ? 1 : -1); } }
        else if (this.mixer && m.t === 'vm') this.mixer.comando(m);
        // Deck: o painel só diz qual tecla foi apertada (e a versão da lista que ele está mostrando); o que ela faz está em deck.js
        else if (this.deck && m.t === 'deck') this.deck.apertar(m.n, ws.aparelho, m.rev);
        // o painel avisa quando o Deck entra e sai da tela: ao entrar, o estado das teclas é conferido; enquanto alguém olha, a página do Resolve é relida (deck.js, assistir)
        // botões do cartão "Tocando": só tocar/pausar, anterior e próxima
        else if (this.midia && m.t === 'midia') { if (MIDIA_PAINEL.indexOf(m.tecla) >= 0) this.midia.tocar(m.tecla).then(r => { if (!r.ok) log('mídia pelo painel: ' + (r.erro || '?')); }); }
        else if (this.deck && m.t === 'deck-ver') { const v = !!m.on; if (v !== !!ws.vendoDeck) { ws.vendoDeck = v; this.deck.assistir(v ? 1 : -1); } if (v) this.deck.ler(); }
      });
    });
  }

  /* ---------- pareamento ---------- */
  // Gerar um código à mão (botão do controle) também destrava o pareamento.
  novoCodigo() {
    this.codigo = { valor: String(crypto.randomInt(0, 1000000)).padStart(6, '0'), expira: Date.now() + 10 * 60 * 1000, tentativas: 0 };
    this.trava = null;
    return this.codigo;
  }
  // Código para mostrar no controle. Vencido por tempo, renova sozinho; travado por códigos errados, não:
  // aí só o botão "Gerar outro código" libera, para ninguém na rede ficar chutando sem parar.
  codigoAtual() {
    if (this.trava) return null;
    if (!this.codigo || Date.now() > this.codigo.expira) this.novoCodigo();
    return this.codigo;
  }
  parear(corpo, req) {
    if (this.trava) return { erro: 'Pareamento travado depois de vários códigos errados. Gere outro código no PC.' };
    const c = this.codigo;
    if (!c || Date.now() > c.expira) return { erro: 'Código vencido. Gere outro no PC.' };
    if (!seguroIgual(c.valor, String(corpo.codigo || '').replace(/\D/g, ''))) {
      if (++c.tentativas >= MAX_TENTATIVAS) {
        this.codigo = null;
        this.trava = { em: Date.now(), ip: ip(req.socket.remoteAddress) };
        log('pareamento travado: ' + MAX_TENTATIVAS + ' códigos errados seguidos, o último de', this.trava.ip);
      }
      return { erro: 'Código errado.' };
    }
    const ap = { id: crypto.randomBytes(4).toString('hex'), nome: String(corpo.nome || 'Aparelho').slice(0, 40), token: crypto.randomBytes(32).toString('hex'), criado: Date.now(), visto: Date.now(), ip: ip(req.socket.remoteAddress) };
    this.aparelhos.push(ap);
    gravarJson(ARQ_APARELHOS, this.aparelhos);
    this.codigo = null;
    log('aparelho pareado', ap.id, ap.nome);
    return { token: ap.token, nome: this.cfg.nome };
  }

  /* ---------- HTTP ---------- */
  async tratar(req, res) {
    if (!daRede(req.socket.remoteAddress)) { res.writeHead(403); return res.end(); }
    if (origemAlheia(req)) { this.recusa('pedido de outro site', req); res.writeHead(403); return res.end(); }
    const caminho = decodeURI(String(req.url || '/').split('?')[0]);
    const pc = this.hostDoPc(req);
    const json = (obj, status) => { res.writeHead(status || 200, { 'Content-Type': TIPOS['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    const ehJson = tipoJson(req);

    if (req.method === 'POST' && caminho.indexOf('/hook') === 0) {
      if (!pc || !ehJson) { res.writeHead(403); return res.end(); }
      let corpo = null;
      try { corpo = await lerCorpo(req, 24 * 1024 * 1024); } catch (e) { /* JSON inválido: ignora */ }
      if (corpo) { try { this.maquina.evento(corpo); } catch (e) { log('hook: erro', e.message); } }
      res.writeHead(200); return res.end();      // corpo vazio = sem decisão, o Claude Code segue normalmente
    }
    if (req.method === 'POST' && caminho === '/statusline') {
      if (!pc || !ehJson) { res.writeHead(403); return res.end(); }
      const corpo = await lerCorpo(req, 1024 * 1024).catch(() => null);
      const rl = corpo && corpo.rate_limits;
      if (rl && (rl.five_hour || rl.seven_day)) {
        const jan = o => o && typeof o.used_percentage === 'number' ? { pct: o.used_percentage, resetEm: o.resets_at ? o.resets_at * 1000 : null } : null;
        this.uso.receberReal(jan(rl.five_hour) || jan(rl.seven_day), jan(rl.seven_day) || jan(rl.five_hour), 'status line');
        this.uso.agora();
      }
      res.writeHead(200); return res.end();
    }
    if (req.method === 'POST' && caminho === '/api/parear') {
      if (!ehJson) { res.writeHead(415); return res.end(); }
      const corpo = await lerCorpo(req, 4096).catch(() => null);
      const r = corpo ? this.parear(corpo, req) : { erro: 'Pedido inválido.' };
      return json(r, r.erro ? 403 : 200);
    }
    if (caminho === '/admin' || caminho.indexOf('/api/admin/') === 0) {
      if (!pc) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('O controle só abre no próprio PC.'); }
      if (caminho === '/admin') return this.arquivo(res, path.join(PAINEL, 'admin.html'));
      // um GET disparado por outro site não leva Origin, mas o navegador marca de onde ele partiu
      const partiu = req.headers['sec-fetch-site'];
      if (partiu !== undefined && partiu !== 'same-origin' && partiu !== 'none') { this.recusa('controle chamado por outro site', req); res.writeHead(403); return res.end(); }
      if (req.method === 'GET' && caminho === '/api/admin/estado') return json(await this.painelAdmin());
      // "Apoiar o projeto": o Pix de doação só existe no controle do PC; a página pede uma vez ao abrir
      if (req.method === 'GET' && caminho === '/api/admin/doacao') return json(await doacao.dados());
      if (req.method !== 'POST' || req.headers['x-painel'] !== '1' || !ehJson) { res.writeHead(403); return res.end(); }
      // a imagem de uma tecla do Deck (PNG pequeno, em base64) é o único pedido do controle que passa de 64 KB
      const corpo = (await lerCorpo(req, caminho === '/api/admin/deck/imagem' ? 256 * 1024 : 64 * 1024).catch(() => null)) || {};
      return json(await this.admin(caminho.slice('/api/admin/'.length), corpo));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    if (caminho.indexOf('/mascote/') === 0) {
      const alvo = this.mascote.arquivo(caminho);
      if (!alvo) { res.writeHead(404); return res.end(); }
      return this.arquivo(res, alvo);
    }
    // fonte própria escolhida no controle: só os arquivos da pasta dados\fontes, pelo nome
    if (caminho.indexOf('/fontes/') === 0) {
      const f = fontes.arquivo(caminho);
      if (!f) { res.writeHead(404); return res.end(); }
      return this.arquivo(res, f);
    }
    // imagem própria de uma tecla do Deck: só o nome na forma certa chega ao disco (dados\deck-img)
    if (caminho.indexOf('/deck-img/') === 0) {
      const img = this.deck ? this.deck.arquivoImagem(caminho) : '';
      if (!img) { res.writeHead(404); return res.end(); }
      return this.arquivo(res, img);
    }
    const rel = caminho === '/' ? 'index.html' : caminho.replace(/^\/+/, '');
    const alvo = path.join(PAINEL, rel);
    // confere o caminho já resolvido e sem diferenciar maiúsculas: no Windows, /ADMIN.HTML abre o mesmo arquivo
    const dentro = path.relative(PAINEL, alvo);
    if (!dentro || dentro.startsWith('..') || path.isAbsolute(dentro) || dentro.toLowerCase() === 'admin.html') { res.writeHead(404); return res.end(); }
    return this.arquivo(res, alvo);
  }

  arquivo(res, alvo) {
    const tipo = TIPOS[path.extname(alvo).toLowerCase()];
    if (!tipo) { res.writeHead(404); return res.end(); }
    fs.readFile(alvo, (err, dados) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': tipo, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(dados);
    });
  }

  async painelAdmin() {
    const c = this.codigoAtual();
    const ends = enderecos(this.cfg.porta);
    const online = new Set([...this.clientes].filter(x => x.ok).map(x => x.aparelho));
    let qr = '';
    if (c && ends.length) { try { qr = await QRCode.toString(ends[0].url + '#c=' + c.valor, { type: 'svg', margin: 1, color: { dark: '#000000', light: '#ffffff' } }); } catch (e) { qr = ''; } }
    return {
      nome: this.cfg.nome, porta: this.cfg.porta, enderecos: ends,
      codigo: { valor: c ? c.valor : '', expiraEm: c ? c.expira : 0 }, qr, pareamentoTravado: this.trava,
      aparelhos: this.aparelhos.map(a => ({ id: a.id, nome: a.nome, criado: a.criado, visto: a.visto, online: online.has(a.id) })),
      hooks: hooks.estado(this.cfg.porta),
      conta: this.uso.atual.conta, uso: this.uso.atual,
      estado: this.retrato(), pc: this.pc ? this.pc.atual : null, mixer: this.mixer ? this.mixer.ajustes() : null,
      resolve: this.resolve ? this.resolve.resumo() : null, apps: this.apps ? this.apps.resumo() : null,
      cfg: Object.keys(AJUSTAVEIS).reduce((o, k) => { o[k] = this.cfg[k]; return o; }, {}), temas: TEMAS, visuaisAbas: ABAS, formasPastas: PASTAS,
      quadros: { pasta: pastaQuadros(this.cfg), padrao: QUADROS_PADRAO },      // a pasta em uso e a padrão; cfg.pastaQuadros vazio = a padrão
      clima: { cidade: cidadeValida(this.cfg.clima), agora: this.climaPainel() }, contaLiberada: !!this.uso.contaLiberada,
      fontes: { lista: fontes.listar(), pasta: fontes.PASTA, usos: fontes.USOS }, pcParado: this.ocioso ? { parado: this.ocioso.parado, seg: this.ocioso.seg } : null,
      memoriaMb: Math.round(process.memoryUsage().rss / 1048576)
    };
  }

  async admin(acao, c) {
    try {
      switch (acao) {
        case 'codigo': this.novoCodigo(); return { ok: true };
        case 'aparelho/remover':
          this.aparelhos = this.aparelhos.filter(a => a.id !== c.id);
          gravarJson(ARQ_APARELHOS, this.aparelhos);
          log('aparelho removido pelo controle', String(c.id));
          for (const ws of this.clientes) if (ws.aparelho === c.id) ws.close(4003, 'removido');
          return { ok: true };
        // versão do pacote de compartilhar: sem o login da conta
        case 'login/iniciar': case 'login/concluir': case 'login/sair':
          if (!this.uso.contaLiberada) return { ok: false, erro: 'O login da conta não está disponível nesta versão do Houston.' };
          if (acao === 'login/iniciar') return { ok: true, url: this.uso.conta.iniciar() };
          if (acao === 'login/concluir') { await this.uso.conta.concluir(c.codigo); await this.uso.agora(); return { ok: true }; }
          this.uso.conta.sair(); this.uso.real = null; await this.uso.agora(); return { ok: true };
        case 'hooks/instalar': return Object.assign({ ok: true }, hooks.instalar(this.cfg.porta));
        case 'hooks/remover': return Object.assign({ ok: true }, hooks.remover());
        case 'config': {
          let recusa = '';
          for (const [k, tipo] of Object.entries(AJUSTAVEIS)) {
            if (!(k in c)) continue;
            if (tipo === 'n') { const n = Number(c[k]); if (isFinite(n) && n > 0) this.cfg[k] = n; }
            else if (tipo === 'p') { const n = Number(c[k]); if (isFinite(n)) this.cfg[k] = Math.max(5, Math.min(100, Math.round(n))); }
            else if (tipo === 'm') { const n = Number(c[k]); if (isFinite(n) && n >= 0) this.cfg[k] = Math.min(240, Math.round(n)); }
            else if (tipo === 'o') { const v = typeof c[k] === 'string' ? c[k] : null; if (v === '' || (v && fontes.listar().indexOf(v) >= 0)) this.cfg[k] = v; else if (v !== null) recusa = 'Fonte: escolha um arquivo da pasta das fontes.'; }
            else if (tipo === 'b') this.cfg[k] = !!c[k];
            else if (tipo === 'l') { if (Array.isArray(c[k])) this.cfg[k] = [...new Set(c[k].map(x => String(x).slice(0, 60)).filter(Boolean))].slice(0, 30); }
            else if (tipo === 't') { if (temTema(c[k])) this.cfg[k] = c[k]; }
            else if (tipo === 'a') { if (temAbas(c[k])) this.cfg[k] = c[k]; }
            else if (tipo === 'f') { if (temPastas(c[k])) this.cfg[k] = c[k]; }
            else if (tipo === 'q') {
              // Pasta dos quadros: vazio volta à padrão; senão tem de ser o caminho completo de uma pasta num disco deste PC, e ela é
              // criada já aqui, para o erro (disco que não existe, por exemplo) aparecer no controle e não só na hora de apertar a tecla.
              const v = typeof c[k] === 'string' ? c[k].trim() : null, p = pastaValida(v);
              if (v === '') this.cfg[k] = '';
              else if (!p) recusa = 'Pasta dos quadros: escreva o caminho completo de uma pasta num disco deste PC, por exemplo D:\\Quadros.';
              else {
                try { fs.mkdirSync(p, { recursive: true }); this.cfg[k] = p.toLowerCase() === QUADROS_PADRAO.toLowerCase() ? '' : p; log('pasta dos quadros trocada pelo controle'); }
                catch (e) { recusa = 'Pasta dos quadros: não consegui criar essa pasta (o disco existe?).'; }
              }
            }
            else if (String(c[k]).trim()) this.cfg[k] = String(c[k]).trim().slice(0, 40);
          }
          // a cidade do clima: um objeto { nome, lat, lon } escolhido na busca, ou null para desligar
          if ('clima' in c) {
            if (c.clima === null) this.cfg.clima = null;
            else { const cid = cidadeValida(c.clima); if (cid) this.cfg.clima = cid; else recusa = 'Clima: escolha a cidade na lista da busca.'; }
          }
          salvar(this.cfg);
          if ('clima' in c && this.clima) this.clima.trocou();
          if ('pcParadoMin' in c && this.ocioso) this.ocioso.avaliar();
          // a privacidade pode ter mudado: o "tocando agora" vai de novo, com ou sem o título
          if ('privacidade' in c && this.agora) this.todos({ t: 'agora', agora: this.agoraPainel() });
          this.todos({ t: 'cfg', cfg: this.cfgPainel(), nome: this.cfg.nome });
          this.maquina.reavaliar();
          return recusa ? { ok: false, erro: recusa } : { ok: true };
        }
        case 'simular': {
          if (c.tipo === 'estado') this.forcado = { estado: String(c.estado), ate: Date.now() + 60000, progresso: c.progresso || null, uso: c.uso || null };
          else if (c.tipo === 'comemorar') this.todos({ t: 'comemorar' });
          else if (c.tipo === 'fala') this.maquina.falar(c.importante ? 'aviso' : 'acao', String(c.texto || 'Teste de fala.').slice(0, 120), !!c.importante, c.importante ? 'espera' : '');
          else this.forcado = null;
          this.ultimoRetrato = ''; this.agendar();
          return { ok: true };
        }
        case 'mixer': if (this.mixer) this.mixer.configurar(c); return { ok: true };
        // a pasta das fontes próprias: o controle pede para abrir no Explorer (criada se faltar)
        case 'fontes/pasta': {
          try { fs.mkdirSync(fontes.PASTA, { recursive: true }); } catch (e) { return { ok: false, erro: 'Não consegui criar a pasta das fontes.' }; }
          return this.apps ? await this.apps.abrirDestino('pasta', fontes.PASTA) : { ok: false, erro: 'Abrir pastas não está disponível neste agente.' };
        }
        // busca da cidade do clima pelo nome (open-meteo): devolve até 6 cidades para escolher
        case 'clima/buscar': return this.clima ? await this.clima.procurar(c.texto) : { ok: false, erro: 'Clima não disponível neste agente.' };
        // Resolve pelo menu Workspace: só aqui, no controle do PC. O celular ainda não tem como pedir isto.
        case 'resolve/estado': return this.resolve ? await this.resolve.estado() : { ok: false, erro: 'Resolve não disponível neste agente.' };
        case 'resolve/definir': return this.resolve ? await this.resolve.definir(c.alvo, c.valor) : { ok: false, erro: 'Resolve não disponível neste agente.' };
        // Acesso rápido: abre o app ou traz a janela dele para a frente. Lista fechada (Resolve e Claude), só no controle do PC.
        case 'app/abrir': return this.apps ? await this.apps.abrir(c.app) : { ok: false, erro: 'Abrir apps não disponível neste agente.' };
        // Deck editável: a lista de teclas só muda por aqui, no controle do PC. deck.js confere tudo de novo antes de gravar.
        case 'deck/ler': return this.deck ? { ok: true, deck: this.deck.definicao() } : { ok: false, erro: 'Deck não disponível neste agente.' };
        case 'deck/gravar': return this.deck ? await this.deck.gravar(c) : { ok: false, erro: 'Deck não disponível neste agente.' };
        case 'deck/padrao': return this.deck ? this.deck.padrao() : { ok: false, erro: 'Deck não disponível neste agente.' };
        case 'deck/anterior': return this.deck ? this.deck.anterior() : { ok: false, erro: 'Deck não disponível neste agente.' };
        // programas com janela aberta agora, para escolher em "Outro programa…" sem digitar o caminho
        case 'deck/abertos': return this.apps ? await this.apps.listar() : { ok: false, erro: 'Abrir apps não disponível neste agente.' };
        // nomes dos layouts salvos no Resolve, para escolher em "Carregar um layout salvo…" sem digitar. Só lê.
        case 'deck/layouts': return this.deck ? await this.deck.layouts() : { ok: false, erro: 'Deck não disponível neste agente.' };
        // imagem própria para uma tecla: o controle manda o PNG já reduzido; o Deck confere e guarda
        case 'deck/imagem': return this.deck ? this.deck.guardarImagem(c.png) : { ok: false, erro: 'Deck não disponível neste agente.' };
        case 'sair': setTimeout(() => process.exit(0), 150); return { ok: true };
        default: return { ok: false, erro: 'Ação desconhecida.' };
      }
    } catch (e) {
      log('admin: erro em', acao, e.message);
      return { ok: false, erro: e.message || 'Falhou.' };
    }
  }
}

function seguroIgual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

module.exports = { Servidor, enderecos, PADRAO };
