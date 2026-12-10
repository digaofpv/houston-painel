'use strict';
// Apps: as teclas de acesso rápido do Deck. Abre um app ou, se ele já estiver aberto, traz a janela
// dele para a frente. Quem faz isso é um helper pequeno (abrir-app.exe).
// Resolve e Claude têm o caminho e o identificador fixos dentro do helper: daqui só sai o nome curto.
// "Outro programa" (Deck editável): o caminho do .exe vem da lista do Deck, que só o controle do PC edita;
// é conferido aqui (forma) e de novo no helper (existe, é .exe, disco local). Nunca vai argumento junto.
// "Uma pasta do PC" e "Um arquivo do PC": o mesmo esquema. O caminho vem da lista do Deck, é conferido aqui (forma, e a
// extensão do arquivo contra a lista do que não entra) e de novo no helper (existe, disco local). O arquivo abre no programa
// padrão dele, como um duplo clique, e a pasta no Explorer.
// Quem chama: o controle do PC e as teclas do Deck (deck.js).
const fs = require('fs');
const path = require('path');
const { log } = require('./config');
const { rodarHelper } = require('./helper');

const EXE = path.join(__dirname, 'abrir-app.exe');
const APPS = { resolve: 'DaVinci Resolve', claude: 'Claude' };
const PRAZO = 230000;                // abrir o Resolve a frio leva uns 20 s; o helper desiste sozinho bem antes disto
const PRAZO_LIVRE = 60000;           // programa escolhido: o helper espera a janela por 15 s e responde
const TEXTOS = { prazo: 'O programa não respondeu a tempo.', nada: 'O helper de abrir apps não respondeu.' };
const DESTINOS = ['pasta', 'arquivo'];
// Tipos de arquivo que não entram no Deck: programas, instaladores, scripts, atalhos e o que mais roda comando ao ser aberto.
// A mesma lista está no helper (abrir-app.cs, BLOQUEADAS); o teste confere.
const BLOQUEADAS = ['exe', 'com', 'scr', 'pif', 'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'ps1xml', 'vbs', 'vbe', 'vb', 'js', 'jse', 'wsf', 'wsh', 'wsc', 'hta', 'msi', 'msp', 'mst', 'msu', 'msix', 'msixbundle', 'appx', 'appxbundle', 'appinstaller', 'application', 'appref-ms', 'jar', 'py', 'pyw', 'pyc', 'sh', 'dll', 'ocx', 'sys', 'drv', 'cpl', 'msc', 'reg', 'inf', 'ins', 'isp', 'lnk', 'url', 'scf', 'website', 'search-ms', 'library-ms', 'settingcontent-ms', 'diagcab', 'gadget', 'chm', 'hlp', 'xbap', 'job', 'cab'];

// Forma de um caminho de programa: letra do disco, pastas, arquivo .exe. Sem rede (\\servidor), sem "..", sem barra normal.
// Devolve o caminho limpo ou '' se não servir. Se o arquivo existe quem confere é o helper.
function caminhoValido(p) {
  if (typeof p !== 'string') return '';
  p = p.trim().replace(/^"(.*)"$/, '$1').trim();      // quem cola do Explorer costuma trazer aspas
  if (p.length < 8 || p.length > 259) return '';
  if (!/^[A-Za-z]:\\(?:[^\\/:*?"<>|\x00-\x1f]+\\)*[^\\/:*?"<>|\x00-\x1f]+\.exe$/i.test(p)) return '';
  if (p.split('\\').some(parte => parte === '..' || parte === '.' || /[ .]$/.test(parte))) return '';
  return p;
}

// Forma do caminho de uma pasta ou de um arquivo: letra do disco e pastas, sem rede, sem "..", sem barra normal. O arquivo
// precisa de extensão, e ela não pode estar na lista das que rodam comando. Devolve o caminho limpo ou '' se não servir.
function destinoValido(tipo, p) {
  if (DESTINOS.indexOf(tipo) < 0 || typeof p !== 'string') return '';
  p = p.trim().replace(/^"(.*)"$/, '$1').trim();
  if (p.length > 3) p = p.replace(/\\+$/, '');      // "D:\Jobs\" vale como "D:\Jobs"
  if (p.length < 3 || p.length > 259) return '';
  if (/^[A-Za-z]:\\$/.test(p)) return tipo === 'pasta' ? p : '';      // o disco inteiro (D:\) vale como pasta
  if (!/^[A-Za-z]:\\(?:[^\\/:*?"<>|\x00-\x1f]+\\)*[^\\/:*?"<>|\x00-\x1f]+$/.test(p)) return '';
  if (p.slice(3).split('\\').some(parte => parte === '..' || parte === '.' || /[ .]$/.test(parte))) return '';
  if (tipo === 'arquivo') {
    const m = /\.([^.\\]+)$/.exec(p);
    if (!m || BLOQUEADAS.indexOf(m[1].toLowerCase()) >= 0) return '';
  }
  return p;
}
// Por que um caminho de arquivo não serviu, para o recado do controle (a forma geral ou a extensão).
function motivoDestino(tipo, p) {
  p = typeof p === 'string' ? p.trim().replace(/^"(.*)"$/, '$1').trim() : '';
  const m = /\.([^.\\]+)$/.exec(p);
  if (tipo === 'arquivo' && m && /^[A-Za-z]:\\/.test(p)) {
    const ext = m[1].toLowerCase();
    if (ext === 'exe') return 'para abrir um programa, use a ação "Outro programa…".';
    if (BLOQUEADAS.indexOf(ext) >= 0) return 'arquivo .' + ext + ' roda comandos ao abrir e não entra no Deck.';
  }
  return tipo === 'pasta' ? 'escreva o caminho completo de uma pasta deste PC, começando pela letra do disco.' : 'escreva o caminho completo de um arquivo deste PC, começando pela letra do disco e com a extensão.';
}

class Apps {
  // opc.exe e opc.antes existem para o teste automático trocar o helper por um de mentira.
  constructor(opc) {
    opc = opc || {};
    this.exe = opc.exe || EXE;
    this.antes = opc.antes || [];
    this.ocupado = false;
    this.ultimo = null;              // { quando, app, resposta }
  }

  motivo() { return fs.existsSync(this.exe) ? '' : 'Helper de abrir apps não compilado. Rode: node instalar.js --bandeja'; }
  disponivel() { return !this.motivo(); }
  resumo() { return { disponivel: this.disponivel(), motivo: this.motivo(), ocupado: this.ocupado, apps: APPS, ultimo: this.ultimo }; }

  // Um abrir por vez. args já vem conferido por quem chama.
  chamar(args, rotulo, prazo) {
    if (!this.disponivel()) return Promise.resolve({ ok: false, erro: this.motivo() });
    if (this.ocupado) return Promise.resolve({ ok: false, erro: 'Ainda estou abrindo outro app.' });
    this.ocupado = true;
    return rodarHelper(this.exe, this.antes.concat(args), prazo, { prazo: rotulo + ' não respondeu a tempo.', nada: TEXTOS.nada }).then(r => {
      this.ocupado = false;
      this.ultimo = { quando: Date.now(), app: rotulo, resposta: r };
      log('apps: ' + rotulo + ' -> ' + (r.ok ? (r.acao || 'ok') + (typeof r.ms === 'number' ? ' em ' + r.ms + ' ms' : '') : 'falhou: ' + (r.erro || '?')));
      return r;
    });
  }

  abrir(app) {
    app = String(app || '');
    if (!Object.prototype.hasOwnProperty.call(APPS, app)) return Promise.resolve({ ok: false, erro: 'App fora da lista.' });
    return this.chamar([app], app, PRAZO);
  }

  // Programa escolhido no controle: abre ou traz para a frente. Só o caminho, nunca argumento.
  abrirCaminho(caminho) {
    const p = caminhoValido(caminho);
    if (!p) return Promise.resolve({ ok: false, erro: 'Caminho de programa inválido.' });
    return this.chamar(['--caminho', p], path.win32.basename(p), PRAZO_LIVRE);
  }

  // Só olha se o app está aberto: não abre nada nem mexe em janela, por isso não entra na fila do "um por vez".
  ver(app) {
    app = String(app || '');
    if (!Object.prototype.hasOwnProperty.call(APPS, app)) return Promise.resolve({ ok: false, erro: 'App fora da lista.' });
    if (!this.disponivel()) return Promise.resolve({ ok: false, erro: this.motivo() });
    return rodarHelper(this.exe, this.antes.concat([app, '--so-ver']), 15000, { prazo: APPS[app] + ' não respondeu a tempo.', nada: TEXTOS.nada });
  }

  // O helper confere o caminho (existe, é .exe, disco local) e diz se o programa está aberto. Não abre nada.
  verCaminho(caminho) {
    const p = caminhoValido(caminho);
    if (!p) return Promise.resolve({ ok: false, erro: 'Escreva o caminho completo do programa, começando pela letra do disco e terminando em .exe.' });
    if (!this.disponivel()) return Promise.resolve({ ok: false, erro: this.motivo() });
    return rodarHelper(this.exe, this.antes.concat(['--caminho', p, '--so-ver']), 15000, TEXTOS);
  }

  // Pasta ou arquivo escolhido no controle: o helper confere (existe, disco local, tipo que pode) e não abre nada.
  verDestino(tipo, caminho) {
    const p = destinoValido(tipo, caminho);
    if (!p) return Promise.resolve({ ok: false, erro: motivoDestino(tipo, caminho).replace(/^./, c => c.toUpperCase()) });
    if (!this.disponivel()) return Promise.resolve({ ok: false, erro: this.motivo() });
    return rodarHelper(this.exe, this.antes.concat(['--abrir', tipo, p, '--so-ver']), 15000, TEXTOS);
  }
  // Abre a pasta no Explorer, ou o arquivo no programa padrão dele. Só o caminho, nunca argumento.
  abrirDestino(tipo, caminho) {
    const p = destinoValido(tipo, caminho);
    if (!p) return Promise.resolve({ ok: false, erro: tipo === 'pasta' ? 'Caminho de pasta inválido.' : 'Caminho de arquivo inválido.' });
    // o nome não vai para o registro: basta dizer que tipo de coisa foi aberta
    return this.chamar(['--abrir', tipo, p], tipo === 'pasta' ? 'uma pasta' : 'um arquivo', PRAZO_LIVRE);
  }

  // Quais destes programas estão rodando agora: uma chamada só, que olha os processos e mais nada.
  // Devolve uma lista de true/false na mesma ordem, ou null se não deu para saber.
  rodando(caminhos) {
    const lista = (Array.isArray(caminhos) ? caminhos : []).slice(0, 20).map(caminhoValido);
    if (!lista.length || !this.disponivel()) return Promise.resolve(null);
    const validos = lista.filter(Boolean);
    if (!validos.length) return Promise.resolve(lista.map(() => false));
    return rodarHelper(this.exe, this.antes.concat(['--rodando'], validos), 15000, TEXTOS).then(r => {
      if (!r.ok || !Array.isArray(r.rodando) || r.rodando.length !== validos.length) return null;
      let i = 0;
      return lista.map(p => p ? r.rodando[i++] === true : false);
    });
  }

  // Programas com janela aberta agora, para o controle oferecer na hora de criar uma tecla.
  listar() {
    if (!this.disponivel()) return Promise.resolve({ ok: false, erro: this.motivo() });
    return rodarHelper(this.exe, this.antes.concat(['--listar']), 15000, TEXTOS).then(r => {
      if (!r.ok || !Array.isArray(r.programas)) return { ok: false, erro: r.erro || 'Não consegui listar os programas abertos.' };
      const programas = r.programas.map(p => ({ nome: String(p && p.nome || '').slice(0, 60), caminho: caminhoValido(p && p.caminho) })).filter(p => p.caminho && p.nome);
      return { ok: true, programas };
    });
  }
}

module.exports = { Apps, APPS, DESTINOS, BLOQUEADAS, caminhoValido, destinoValido, motivoDestino };
