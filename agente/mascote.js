'use strict';
// Pasta de animações: mascote\<estado>\ dentro da pasta do painel
// Cada estado pode ter quadros PNG (ordenados pelo nome) ou um sprite sheet, mais um config.json.
// Se a pasta de um estado estiver vazia, o painel usa a animação embutida (Cosmo) ou o placeholder.
// Entrada e saída (desde 10/12/2026): as subpastas <estado>\entrada\ e <estado>\saida\, com quadros soltos, tocam uma vez ao
// chegar e ao sair daquele estado (só nos estados que têm a arte principal).
// Mudou algo na pasta, o painel recarrega sozinho.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { MASCOTE, ESTADOS, lerJson, log } = require('./config');

const IMAGEM = /\.(png|webp|gif|jpg|jpeg)$/i;
const PASSAGENS = ['entrada', 'saida'];
const MAX_QUADROS = 240;
function quadros(dir) {
  try { return fs.readdirSync(dir).filter(f => IMAGEM.test(f)).sort((a, b) => a.localeCompare(b, 'pt', { numeric: true })).slice(0, MAX_QUADROS); } catch (e) { return []; }
}
function carimboDe(dir, arqs) { return arqs.reduce((t, f) => { try { return Math.max(t, fs.statSync(path.join(dir, f)).mtimeMs); } catch (e) { return t; } }, 0); }

class Mascote extends EventEmitter {
  // opc.pasta existe para o teste automático usar uma pasta temporária
  constructor(opc) { super(); this.pasta = (opc && opc.pasta) || MASCOTE; this.manifesto = {}; this.espera = null; this.vigia = null; }

  iniciar() {
    for (const e of ESTADOS) fs.mkdirSync(path.join(this.pasta, e), { recursive: true });
    this.ler();
    try {
      this.vigia = fs.watch(this.pasta, { recursive: true }, () => {
        clearTimeout(this.espera);
        this.espera = setTimeout(() => { this.ler(); this.emit('mudou', this.manifesto); }, 400);
      });
    } catch (e) { log('mascote: não consegui vigiar a pasta', e.message); }
  }

  ler() {
    const m = {};
    let pastas = [];
    try { pastas = fs.readdirSync(this.pasta, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch (e) { /* pasta ausente */ }
    for (const nome of pastas) {
      const dir = path.join(this.pasta, nome);
      const cfg = lerJson(path.join(dir, 'config.json'), {}) || {};
      let arqs = [];
      try { arqs = fs.readdirSync(dir).filter(f => IMAGEM.test(f)).sort((a, b) => a.localeCompare(b, 'pt', { numeric: true })); } catch (e) { continue; }
      if (!arqs.length) continue;
      let carimbo = carimboDe(dir, arqs);
      const base = '/mascote/' + encodeURIComponent(nome) + '/';
      // entrada e saída: quadros soltos nas subpastas; fps próprio no config.json (fpsEntrada, fpsSaida) ou o mesmo da arte
      const passagens = {};
      for (const p of PASSAGENS) {
        const sub = path.join(dir, p), q = quadros(sub);
        if (!q.length) continue;
        carimbo = Math.max(carimbo, carimboDe(sub, q));
        passagens[p] = { fps: clamp(Number(cfg[p === 'entrada' ? 'fpsEntrada' : 'fpsSaida']) || Number(cfg.fps) || 12, 1, 60), arquivos: q.map(f => base + p + '/' + encodeURIComponent(f)) };
      }
      const item = {
        fps: clamp(Number(cfg.fps) || 12, 1, 60),
        loop: cfg.loop !== false,
        escala: clamp(Number(cfg.escala) || 1, 0.1, 4),
        v: Math.round(carimbo)
      };
      const sprite = cfg.sprite && arqs.includes(cfg.sprite) ? cfg.sprite : (arqs.length === 1 && cfg.colunas ? arqs[0] : null);
      if (sprite) {
        item.tipo = 'sprite';
        item.url = base + encodeURIComponent(sprite);
        item.colunas = Math.max(1, Number(cfg.colunas) || 1);
        item.linhas = Math.max(1, Number(cfg.linhas) || 1);
        item.total = Math.max(1, Number(cfg.quadros) || item.colunas * item.linhas);
      } else {
        item.tipo = 'quadros';
        item.arquivos = arqs.map(f => base + encodeURIComponent(f));
      }
      for (const p of PASSAGENS) if (passagens[p]) item[p] = passagens[p];
      m[nome] = item;
    }
    this.manifesto = m;
    return m;
  }

  // Resolve /mascote/<estado>/<arquivo> para um caminho seguro dentro da pasta.
  arquivo(url) {
    let partes;
    try { partes = url.split('/').filter(Boolean).slice(1).map(decodeURIComponent); } catch (e) { return null; }
    // <estado>/<arquivo> ou <estado>/<entrada|saida>/<arquivo>
    if (partes.length === 3 && PASSAGENS.indexOf(partes[1]) < 0) return null;
    if ((partes.length !== 2 && partes.length !== 3) || !IMAGEM.test(partes[partes.length - 1]) || partes.some(p => !p || p === '..' || /[\\/:]/.test(p))) return null;
    const alvo = path.join(this.pasta, ...partes);
    if (path.relative(this.pasta, alvo).startsWith('..')) return null;
    return alvo;
  }
}
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

module.exports = { Mascote };
