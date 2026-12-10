'use strict';
// Atalho: manda UM atalho de teclado, para as teclas de atalho do Deck. Quem aperta é um helper pequeno (atalho.exe).
// O atalho é escrito no controle do PC e guardado na lista do Deck; o celular nunca o vê nem o manda: só avisa qual
// tecla foi apertada. A lista do que pode é fechada e está aqui e no helper (o teste confere que são iguais):
// até três modificadores (ctrl, shift, alt) e exatamente uma tecla. Sem a tecla Windows, sem texto, sem sequência.
const fs = require('fs');
const path = require('path');
const { log } = require('./config');
const { rodarHelper } = require('./helper');

const EXE = path.join(__dirname, 'atalho.exe');
const MODS = ['ctrl', 'shift', 'alt'];
const NOMEADAS = ['enter', 'esc', 'tab', 'espaco', 'backspace', 'delete', 'insert', 'home', 'end', 'pgup', 'pgdn', 'cima', 'baixo', 'esquerda', 'direita'];
const SINAIS = ',.;/\\\'[]-=`';
// Onde o atalho cai: '' = na janela que estiver na frente; com um programa, a janela dele vem para a frente antes e o
// atalho só sai se ela chegou lá (os nomes são os de apps.js). O Claude não está na lista de propósito, e o helper também
// se recusa a mandar atalho quando a janela da frente é a dele: uma tecla do celular que mandasse Enter para o Claude
// responderia a um pedido de permissão pela rede da casa.
const JANELAS = ['', 'resolve'];
const MAX = 40;
const TEXTOS = { prazo: 'O atalho não respondeu a tempo.', nada: 'O helper de atalhos não respondeu.' };
// Jeitos comuns de escrever a mesma tecla à mão
const APELIDOS = {
  control: 'ctrl', strg: 'ctrl', option: 'alt', return: 'enter', escape: 'esc', space: 'espaco', 'espaço': 'espaco', barra: 'espaco',
  del: 'delete', ins: 'insert', pageup: 'pgup', pagedown: 'pgdn', pgdown: 'pgdn', up: 'cima', down: 'baixo', left: 'esquerda', right: 'direita',
  '↑': 'cima', '↓': 'baixo', '←': 'esquerda', '→': 'direita', virgula: ',', 'vírgula': ',', ponto: '.'
};

function teclaValida(k) {
  if (k.length === 1) return /^[a-z0-9]$/.test(k) || SINAIS.indexOf(k) >= 0;
  return NOMEADAS.indexOf(k) >= 0 || /^f([1-9]|1[0-2])$/.test(k);
}
// Confere um atalho escrito à mão ou capturado no controle ("Ctrl+Shift+S", "alt + ,") e devolve a forma do agente
// ("ctrl+shift+s": minúsculas, modificadores na ordem ctrl, shift, alt), ou '' se não servir.
function atalhoValido(txt) {
  if (typeof txt !== 'string' || txt.length > 60) return '';
  const partes = txt.split('+').map(p => p.trim().toLowerCase()).map(p => Object.prototype.hasOwnProperty.call(APELIDOS, p) ? APELIDOS[p] : p);
  if (!partes.length || partes.some(p => !p)) return '';
  const tecla = partes.pop(), mods = new Set();
  for (const m of partes) { if (MODS.indexOf(m) < 0 || mods.has(m)) return ''; mods.add(m); }
  if (!teclaValida(tecla)) return '';
  const r = MODS.filter(m => mods.has(m)).concat([tecla]).join('+');
  return r.length <= MAX ? r : '';
}
// Como o atalho aparece escrito para a pessoa: "Ctrl+Shift+S"
const BONITAS = { espaco: 'Espaço', pgup: 'PgUp', pgdn: 'PgDn', cima: '↑', baixo: '↓', esquerda: '←', direita: '→' };
function atalhoBonito(a) {
  return String(a || '').split('+').map(p => Object.prototype.hasOwnProperty.call(BONITAS, p) ? BONITAS[p] : p.length === 1 ? p.toUpperCase() : p.charAt(0).toUpperCase() + p.slice(1)).join('+');
}

class Atalho {
  // opc.exe e opc.antes existem para o teste automático trocar o helper por um de mentira.
  constructor(opc) {
    opc = opc || {};
    this.exe = opc.exe || EXE;
    this.antes = opc.antes || [];
  }

  motivo() { return fs.existsSync(this.exe) ? '' : 'Helper de atalhos não compilado. Rode: node instalar.js --bandeja'; }
  disponivel() { return !this.motivo(); }

  // Só confere se o atalho existe neste teclado (um sinal que precise de Shift ou AltGr não serve). Não manda nada.
  ver(atalho) {
    const a = atalhoValido(atalho);
    if (!a) return Promise.resolve({ ok: false, erro: 'Atalho fora da lista.' });
    if (!this.disponivel()) return Promise.resolve({ ok: false, erro: this.motivo() });
    return rodarHelper(this.exe, this.antes.concat([a, '--so-ver']), 8000, TEXTOS);
  }

  // Manda o atalho. Com janela ('resolve'), o helper só manda se a janela da frente for desse programa.
  enviar(atalho, janela) {
    const a = atalhoValido(atalho);
    janela = janela || '';
    if (!a || a !== atalho || JANELAS.indexOf(janela) < 0) return Promise.resolve({ ok: false, erro: 'Atalho fora da lista.' });
    if (!this.disponivel()) return Promise.resolve({ ok: false, erro: this.motivo() });
    return rodarHelper(this.exe, this.antes.concat(janela ? [a, '--janela', janela] : [a]), 8000, TEXTOS).then(r => {
      // o atalho em si não vai para o registro: pode dizer mais do que o registro precisa guardar
      log('atalho: ' + (r.ok ? 'enviado' + (janela ? ' para ' + janela : '') : 'não enviado: ' + (r.erro || '?')));
      return r;
    });
  }
}

module.exports = { Atalho, MODS, NOMEADAS, SINAIS, JANELAS, atalhoValido, atalhoBonito };
