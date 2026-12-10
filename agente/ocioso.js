'use strict';
// PC parado: há quanto tempo ninguém mexe no teclado nem no mouse deste PC. Passando do tempo dos Ajustes ("Escurecer com o PC
// parado"), o painel cai para o brilho de PC parado; mexeu no PC, volta. Quem lê é um helper pequeno (ocioso.exe), que fica
// rodando enquanto houver painel conectado e escreve o número a cada 5 s. Ele só lê esse número: não vê teclas nem janelas.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { log } = require('./config');

const EXE = path.join(__dirname, 'ocioso.exe');

class Ocioso extends EventEmitter {
  // opc.exe e opc.antes existem para o teste automático trocar o helper por um de mentira
  constructor(cfg, opc) {
    super();
    opc = opc || {};
    this.cfg = cfg; this.exe = opc.exe || EXE; this.antes = opc.antes || [];
    this.seg = null; this.parado = false; this.proc = null; this.ligado = false; this.parada = null; this.volta = null; this.falhas = 0; this.avisou = false;
  }
  motivo() { return fs.existsSync(this.exe) ? '' : 'Helper do PC parado não compilado. Rode: node instalar.js --bandeja'; }
  // minutos sem mexer no PC para o painel escurecer; 0 = nunca
  limiteSeg() { const m = Number(this.cfg.pcParadoMin); return isFinite(m) && m > 0 ? Math.round(m * 60) : 0; }
  // Confere o número atual contra o limite (também quando o limite muda nos Ajustes) e avisa se mudou.
  avaliar() {
    const lim = this.limiteSeg(), p = lim > 0 && typeof this.seg === 'number' && this.seg >= lim;
    if (p !== this.parado) { this.parado = p; log('pc parado: ' + (p ? 'sim (painel escurece)' : 'não')); this.emit('ocioso', p); }
  }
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
    if (m) { if (!this.avisou) { this.avisou = true; log('ocioso: ' + m); } return; }
    let p;
    try { p = spawn(this.exe, this.antes.slice(), { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); }
    catch (e) { log('ocioso: não abriu o helper', e.message); return; }
    this.proc = p;
    let resto = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => {
      resto += d; if (resto.length > 16384) resto = '';
      const linhas = resto.split(/\r?\n/); resto = linhas.pop();
      for (const l of linhas) {
        let j; try { j = JSON.parse(l); } catch (e) { continue; }
        if (!j || j.ok !== true || typeof j.seg !== 'number' || !isFinite(j.seg) || j.seg < 0) continue;
        this.falhas = 0; this.seg = j.seg; this.avaliar();
      }
    });
    p.stdin.on('error', () => {});
    p.on('error', e => log('ocioso: helper falhou', e.message));
    p.on('exit', () => {
      if (this.proc !== p) return;
      this.proc = null;
      if (!this.ligado) return;
      const espera = Math.min(300000, 5000 * Math.pow(2, Math.min(6, this.falhas++)));
      this.volta = setTimeout(() => { this.volta = null; this.abrir(); }, espera);
      if (this.volta.unref) this.volta.unref();
    });
  }
  fechar() {
    const p = this.proc; this.proc = null;
    // sem helper rodando não se sabe se o PC está parado: o painel volta ao brilho normal
    this.seg = null; this.avaliar();
    if (!p) return;
    try { p.stdin.end(); } catch (e) { /* já fechou */ }
    const t = setTimeout(() => { try { p.kill(); } catch (e) { /* já saiu */ } }, 3000);
    if (t.unref) t.unref();
  }
}

module.exports = { Ocioso };
