'use strict';
// Tocando agora: o que o Windows diz que está tocando (Spotify, navegador, player), para o cartão "Tocando" da página do PC.
// Quem lê é um helper pequeno (agora.exe), que fica rodando enquanto houver painel conectado e escreve uma linha a cada
// mudança. Só leitura: tocar, pausar e pular são as teclas de mídia de sempre (midia.js).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { log } = require('./config');

const EXE = path.join(__dirname, 'agora.exe');
const ESTADOS = ['tocando', 'pausado', 'parado'];
const MAX = 120;
// Nomes conhecidos para o id que o Windows dá a cada app (o resto vira o nome do .exe, ou some)
const NOMES = [
  [/spotify/i, 'Spotify'], [/^chrome(\.exe)?$/i, 'Chrome'], [/msedge/i, 'Edge'], [/^308046B0AF4A39CB$|firefox/i, 'Firefox'], [/opera/i, 'Opera'], [/brave/i, 'Brave'],
  [/ZuneMusic|Media ?Player/i, 'Media Player'], [/ZuneVideo/i, 'Filmes e TV'], [/vlc/i, 'VLC'], [/deezer/i, 'Deezer'], [/tidal/i, 'Tidal'], [/itunes|AppleMusic/i, 'Apple Music'],
  [/^claude(\.exe)?$/i, 'Claude'], [/foobar/i, 'foobar2000'], [/aimp/i, 'AIMP'], [/winamp/i, 'Winamp'], [/youtube/i, 'YouTube']
];
function nomeApp(id) {
  id = String(id || '').slice(0, MAX);
  if (!id) return '';
  for (const [re, nome] of NOMES) if (re.test(id)) return nome;
  const exe = /([^\\/!]+)\.exe$/i.exec(id);
  if (exe) return exe[1].slice(0, 24);
  const pac = /^([A-Za-z0-9]+\.)?([A-Za-z0-9]+)[._]/.exec(id);      // "Empresa.App_hash!App" -> "App"
  return pac ? pac[2].slice(0, 24) : '';
}
const txt = s => typeof s === 'string' ? s.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, MAX) : '';
// Linha do helper -> o que o painel mostra, ou null (nada tocando)
function interpretar(j) {
  if (!j || j.ok !== true) return undefined;      // erro: fica o que havia
  if (!j.app) return null;
  return { app: nomeApp(j.app), titulo: txt(j.titulo), artista: txt(j.artista), estado: ESTADOS.indexOf(j.estado) >= 0 ? j.estado : 'parado' };
}

class Agora extends EventEmitter {
  // opc.exe e opc.antes existem para o teste automático trocar o helper por um de mentira
  constructor(opc) {
    super();
    opc = opc || {};
    this.exe = opc.exe || EXE; this.antes = opc.antes || [];
    this.atual = null; this.proc = null; this.ligado = false; this.parada = null; this.volta = null; this.falhas = 0; this.avisou = false;
  }
  motivo() { return fs.existsSync(this.exe) ? '' : 'Helper do "tocando agora" não compilado. Rode: node instalar.js --bandeja'; }
  ativar() {
    clearTimeout(this.parada); this.parada = null;
    if (this.ligado) return;
    this.ligado = true; this.abrir();
  }
  desativar() {
    if (!this.ligado || this.parada) return;
    this.parada = setTimeout(() => { this.parada = null; this.ligado = false; clearTimeout(this.volta); this.volta = null; this.fechar(); }, 20000);
    if (this.parada.unref) this.parada.unref();
  }
  abrir() {
    if (this.proc || !this.ligado) return;
    const m = this.motivo();
    if (m) { if (!this.avisou) { this.avisou = true; log('agora: ' + m); } return; }
    let p;
    try { p = spawn(this.exe, this.antes.slice(), { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); }
    catch (e) { log('agora: não abriu o helper', e.message); return; }
    this.proc = p;
    let resto = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => {
      resto += d; if (resto.length > 64 * 1024) resto = '';
      const linhas = resto.split(/\r?\n/); resto = linhas.pop();
      for (const l of linhas) {
        if (!l.trim()) continue;
        let j; try { j = JSON.parse(l); } catch (e) { continue; }
        const r = interpretar(j);
        if (r === undefined) { if (j && j.erro && !this.avisou) { this.avisou = true; log('agora: ' + String(j.erro).slice(0, 160)); } continue; }
        this.falhas = 0;
        if (JSON.stringify(r) !== JSON.stringify(this.atual)) { this.atual = r; this.emit('agora', r); }
      }
    });
    p.stdin.on('error', () => {});
    p.on('error', e => { log('agora: helper falhou', e.message); });
    p.on('exit', () => {
      if (this.proc !== p) return;
      this.proc = null;
      if (!this.ligado) return;
      // caiu sozinho: tenta de novo, cada vez esperando mais (até 5 min)
      const espera = Math.min(300000, 5000 * Math.pow(2, Math.min(6, this.falhas++)));
      this.volta = setTimeout(() => { this.volta = null; this.abrir(); }, espera);
      if (this.volta.unref) this.volta.unref();
    });
  }
  fechar() {
    const p = this.proc; this.proc = null;
    if (!p) return;
    try { p.stdin.end(); } catch (e) { /* já fechou */ }
    const t = setTimeout(() => { try { p.kill(); } catch (e) { /* já saiu */ } }, 3000);
    if (t.unref) t.unref();
  }
}

module.exports = { Agora, nomeApp, interpretar, ESTADOS };
