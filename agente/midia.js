'use strict';
// Mídia: as teclas de mídia do Windows (tocar/pausar, anterior, próxima, mudo, volume) para o Deck.
// Quem aperta é um helper pequeno (midia.exe), com a lista fechada das seis teclas dentro dele: daqui só sai
// o nome curto da tecla. São as mesmas teclas de um teclado, então vão para onde as do teclado vão: o tocador
// ativo e o volume do sistema (neste PC o Voicemeeter pega as de volume e mexe na saída A1).
const fs = require('fs');
const path = require('path');
const { log } = require('./config');
const { rodarHelper } = require('./helper');

const EXE = path.join(__dirname, 'midia.exe');
const TECLAS = ['play', 'anterior', 'proxima', 'mudo', 'volmenos', 'volmais'];
const TEXTOS = { prazo: 'A tecla de mídia não respondeu a tempo.', nada: 'O helper de mídia não respondeu.' };

class Midia {
  // opc.exe e opc.antes existem para o teste automático trocar o helper por um de mentira.
  constructor(opc) {
    opc = opc || {};
    this.exe = opc.exe || EXE;
    this.antes = opc.antes || [];
  }

  motivo() { return fs.existsSync(this.exe) ? '' : 'Helper de mídia não compilado. Rode: node instalar.js --bandeja'; }
  disponivel() { return !this.motivo(); }

  tocar(tecla) {
    if (typeof tecla !== 'string' || TECLAS.indexOf(tecla) < 0) return Promise.resolve({ ok: false, erro: 'Tecla de mídia fora da lista.' });
    if (!this.disponivel()) return Promise.resolve({ ok: false, erro: this.motivo() });
    return rodarHelper(this.exe, this.antes.concat([tecla]), 8000, TEXTOS).then(r => {
      if (!r.ok) log('midia: ' + tecla + ' falhou: ' + (r.erro || '?'));
      return r;
    });
  }
}

module.exports = { Midia, TECLAS };
