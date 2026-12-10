'use strict';
// Mixer: controla o Voicemeeter pelo painel. O agente conversa com o Voicemeeter por uma ponte
// pequena (ponte.exe) que usa a API remota oficial. O celular só pode mexer em ganho e mudo dos
// canais, dentro de um teto de volume; qualquer outra coisa é recusada aqui e de novo na ponte.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { DADOS, lerJson, gravarJson, log } = require('./config');

const EXE = path.join(__dirname, 'ponte.exe');
const ARQ = path.join(DADOS, 'mixer.json');
const PASTAS = ['C:\\Program Files (x86)\\VB\\Voicemeeter', 'C:\\Program Files\\VB\\Voicemeeter'];
const VIRTUAIS = { 1: ['VAIO'], 2: ['VAIO', 'AUX'], 3: ['VAIO', 'AUX', 'VAIO3'] };
const SAIDAS = { 1: ['A', 'B'], 2: ['A1', 'A2', 'A3', 'B1', 'B2'], 3: ['A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2', 'B3'] };

function curto(dispositivo) {      // "Alto-falantes (HyperX Cloud Revolver S)" -> "HyperX Cloud Revolver S"
  const m = /\(([^)]+)\)\s*$/.exec(dispositivo || '');
  return (m ? m[1] : dispositivo || '').trim();
}

class Mixer extends EventEmitter {
  constructor() {
    super();
    this.cfg = Object.assign({ teto: 0, nomes: {}, ocultos: [] }, lerJson(ARQ, {}));
    this.proc = null; this.parada = null; this.bruto = null; this.assistindo = 0;
    this.pasta = PASTAS.find(p => fs.existsSync(path.join(p, 'VoicemeeterRemote64.dll'))) || null;
    this.motivo = !this.pasta ? 'Voicemeeter não encontrado neste PC.' : !fs.existsSync(EXE) ? 'Ponte não compilada. Rode: node instalar.js --bandeja' : '';
  }

  disponivel() { return !this.motivo; }

  // Liga a ponte quando há um painel conectado; desliga um pouco depois que o último sai.
  ativar() {
    clearTimeout(this.parada); this.parada = null;
    if (this.proc || !this.disponivel()) return;
    const p = spawn(EXE, [this.pasta], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.proc = p;
    let resto = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => {
      resto += d;
      const linhas = resto.split(/\r?\n/); resto = linhas.pop();
      for (const l of linhas) { if (!l) continue; let j; try { j = JSON.parse(l); } catch (e) { continue; } this.receber(j); }
    });
    p.on('error', e => { log('mixer: a ponte não abriu', e.message); this.proc = null; });
    p.on('exit', () => { if (this.proc === p) { this.proc = null; this.bruto = null; this.emit('estado', this.estado()); } });
    p.stdin.on('error', () => {});
    if (this.assistindo > 0) this.mandar('niveis 1');
  }
  desativar() {
    if (!this.proc || this.parada) return;
    this.parada = setTimeout(() => { this.parada = null; this.mandar('sair'); const p = this.proc; setTimeout(() => { try { if (p) p.kill(); } catch (e) { /* já saiu */ } }, 800); }, 20000);
    if (this.parada.unref) this.parada.unref();
  }
  mandar(linha) { if (this.proc && this.proc.stdin.writable) { try { this.proc.stdin.write(linha + '\n'); } catch (e) { /* ponte fechando */ } } }

  receber(j) {
    if (j.t === 'vm') { this.bruto = j.ok ? j : null; this.vmFechado = !j.ok; this.emit('estado', this.estado()); }
    else if (j.t === 'lv') this.emit('niveis', { s: j.s, b: j.b });
    else if (j.t === 'erro') { log('mixer: ponte avisou', j.m); this.motivo = 'A ponte não conseguiu falar com o Voicemeeter.'; }
  }

  // Os medidores de nível só correm enquanto algum painel está com a página do mixer aberta.
  assistir(delta) {
    const antes = this.assistindo;
    this.assistindo = Math.max(0, this.assistindo + delta);
    if (!antes && this.assistindo) this.mandar('niveis 1');
    else if (antes && !this.assistindo) this.mandar('niveis 0');
  }

  canais() {
    const b = this.bruto; if (!b) return [];
    const lista = [], nomes = this.cfg.nomes || {};
    let fisica = 0, virtual = 0;
    b.strips.forEach((s, i) => {
      const id = 's' + i, padrao = s.v ? (VIRTUAIS[b.tipo] || [])[virtual++] || 'Virtual ' + (i + 1) : 'Entrada ' + (++fisica);
      lista.push({ id, lado: 'entrada', i, nome: nomes[id] || s.n || padrao, dispositivo: curto(s.d), ganho: s.g, mudo: !!s.m, virtual: !!s.v });
    });
    b.buses.forEach((s, i) => {
      const id = 'b' + i;
      lista.push({ id, lado: 'saida', i, nome: nomes[id] || s.n || (SAIDAS[b.tipo] || [])[i] || 'Saída ' + (i + 1), dispositivo: curto(s.d), ganho: s.g, mudo: !!s.m, virtual: false });
    });
    return lista;
  }
  estado() {
    const ocultos = this.cfg.ocultos || [];
    return {
      disponivel: this.disponivel(), motivo: this.motivo || (this.vmFechado ? 'O Voicemeeter está fechado.' : this.bruto ? '' : 'Conectando ao Voicemeeter…'),
      ok: !!this.bruto, versao: this.bruto ? this.bruto.versao : '', teto: this.cfg.teto,
      canais: this.canais().filter(c => ocultos.indexOf(c.id) < 0)
    };
  }
  // Para o controle no PC: todos os canais, inclusive os escondidos.
  ajustes() { return { teto: this.cfg.teto, ocultos: this.cfg.ocultos || [], nomes: this.cfg.nomes || {}, canais: this.canais(), motivo: this.estado().motivo }; }
  configurar(c) {
    if (c.nomes && typeof c.nomes === 'object') {
      const n = {};
      for (const [k, v] of Object.entries(c.nomes)) if (/^[sb]\d$/.test(k) && String(v).trim()) n[k] = String(v).trim().slice(0, 14);
      this.cfg.nomes = n;
    }
    if (Array.isArray(c.ocultos)) this.cfg.ocultos = c.ocultos.filter(k => /^[sb]\d$/.test(k));
    if (c.teto !== undefined && isFinite(Number(c.teto))) this.cfg.teto = Math.max(-20, Math.min(12, Number(c.teto)));
    gravarJson(ARQ, this.cfg);
    this.emit('estado', this.estado());
  }

  // Pedido vindo do painel. Só ganho e mudo, só de canal visível, e o ganho nunca passa do teto.
  comando(m) {
    if (!this.bruto || !m) return false;
    const id = String(m.id || '');
    if (!/^[sb]\d$/.test(id) || (this.cfg.ocultos || []).indexOf(id) >= 0) return false;
    const lista = id[0] === 's' ? this.bruto.strips : this.bruto.buses, i = Number(id[1]);
    if (i >= lista.length) return false;
    const alvo = (id[0] === 's' ? 'Strip[' : 'Bus[') + i + '].';
    if (m.campo === 'ganho') {
      const v = Number(m.valor); if (!isFinite(v)) return false;
      const g = Math.max(-60, Math.min(this.cfg.teto, v));
      lista[i].g = g; this.mandar('set ' + alvo + 'Gain ' + g.toFixed(1)); return true;
    }
    if (m.campo === 'mudo') { lista[i].m = m.valor ? 1 : 0; this.mandar('set ' + alvo + 'Mute ' + (m.valor ? 1 : 0)); return true; }
    return false;
  }
}

module.exports = { Mixer, curto };
