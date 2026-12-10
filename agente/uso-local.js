'use strict';
// Logs locais do Claude Code (%USERPROFILE%\.claude\projects). Servem para duas coisas:
//   1. Plano B: estimar o uso quando a conta não responde (janela de 5 horas, semana e tendência).
//   2. Contagem de tokens: hoje, 7 dias, 30 dias, por dia e por modelo.
// Os arquivos só crescem, então cada passada lê apenas os bytes novos.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { DADOS, lerJson, gravarJson, log } = require('./config');
const precos = require('./precos');

const HORA = 3600 * 1000, DIA = 24 * HORA;
const JANELA = 5 * HORA, GUARDA = 35 * DIA;
const BLOCO = 4 * 1024 * 1024;
const ARQ_CACHE = path.join(DADOS, 'cache-logs.json');
const VERSAO = 3;

// Peso aproximado de cada tipo de token no limite. É estimativa: o número real só a conta sabe.
function peso(u) {
  return (u.input_tokens || 0) + 5 * (u.output_tokens || 0) + 1.25 * (u.cache_creation_input_tokens || 0) + 0.1 * (u.cache_read_input_tokens || 0);
}
function bruto(u) {
  return (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
}

// "claude-fable-5-2" -> "Fable 5.2"; "claude-sonnet-4-5-20250929" -> "Sonnet 4.5"; "claude-3-5-haiku-20241022" -> "Haiku 3.5"
function rotuloModelo(m) {
  const partes = String(m || '').toLowerCase().replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '').split('-').filter(Boolean);
  const nome = partes.find(p => /^[a-z]+$/.test(p));
  if (!nome) return m ? String(m) : 'Desconhecido';
  const versao = partes.filter(p => /^\d+$/.test(p)).join('.');
  return nome.charAt(0).toUpperCase() + nome.slice(1) + (versao ? ' ' + versao : '');
}

class UsoLocal {
  constructor(dir) {
    this.dir = dir || path.join(os.homedir(), '.claude', 'projects');
    this.arquivos = new Map();    // caminho -> { pos, itens: Map(chave -> [ts, peso, bruto, saida, modelo, usd]) }
    this.tabela = precos.carregar();   // preços da API, para a estimativa em dólares
    this.gravadoEm = 0;
    this.ocupado = false;
    const salvo = lerJson(ARQ_CACHE, null);
    if (salvo && salvo.v === VERSAO && salvo.dir === this.dir && salvo.precos === this.tabela.marca) {
      for (const [arq, e] of Object.entries(salvo.arquivos || {})) this.arquivos.set(arq, { pos: e.pos, itens: new Map(e.itens.map(i => [i[0], i.slice(1)])) });
    }
  }

  listar(dir, nivel, desde, saida) {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (nivel < 5) this.listar(p, nivel + 1, desde, saida); }
      else if (e.name.endsWith('.jsonl')) {
        try { const st = fs.statSync(p); if (st.mtimeMs >= desde) saida.push([p, st.size]); } catch (err) { /* sumiu no meio */ }
      }
    }
  }

  linha(est, l, corte) {
    if (l.indexOf('"usage"') < 0 || l.indexOf('"assistant"') < 0) return;
    let j; try { j = JSON.parse(l); } catch (e) { return; }
    if (j.type !== 'assistant' || !j.message || !j.message.usage) return;
    if (j.message.model === '<synthetic>') return;
    const ts = Date.parse(j.timestamp || '');
    if (!ts || ts < corte) return;
    const u = j.message.usage;
    const chave = (j.message.id || '') + ':' + (j.requestId || j.uuid || '');
    const usd = precos.custo(this.tabela, j.message.model, u);
    est.itens.set(chave, [ts, Math.round(peso(u)), bruto(u), u.output_tokens || 0, j.message.model || '', usd === null ? null : Math.round(usd * 1e5) / 1e5]);
  }

  async lerArquivo(arq, tam, corte) {
    let est = this.arquivos.get(arq);
    if (!est || tam < est.pos) { est = { pos: 0, itens: new Map() }; this.arquivos.set(arq, est); }
    if (tam <= est.pos) return;
    let fd;
    try { fd = await fs.promises.open(arq, 'r'); } catch (e) { return; }
    try {
      let resto = Buffer.alloc(0);
      while (est.pos + resto.length < tam) {
        const inicio = est.pos + resto.length;
        const n = Math.min(BLOCO, tam - inicio);
        const buf = Buffer.alloc(n);
        const { bytesRead } = await fd.read(buf, 0, n, inicio);
        if (!bytesRead) break;
        const tudo = resto.length ? Buffer.concat([resto, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
        const fim = tudo.lastIndexOf(10);
        if (fim < 0) { resto = tudo; continue; }
        const texto = tudo.subarray(0, fim).toString('utf8');
        let a = 0;
        while (a < texto.length) {
          let b = texto.indexOf('\n', a);
          if (b < 0) b = texto.length;
          if (b > a) this.linha(est, texto.slice(a, b), corte);
          a = b + 1;
        }
        est.pos += fim + 1;
        resto = tudo.subarray(fim + 1);
        await new Promise(r => setImmediate(r));   // não segura o agente em arquivos grandes
      }
    } catch (e) { log('uso local: erro lendo', path.basename(arq), e.message); }
    finally { await fd.close().catch(() => {}); }
  }

  // Lê o que mudou e devolve todas as entradas guardadas, em ordem de tempo.
  async atualizar() {
    if (this.ocupado) return this.entradas();
    this.ocupado = true;
    try {
      const agora = Date.now(), corte = agora - GUARDA;
      const lista = [];
      this.listar(this.dir, 0, corte, lista);
      const vivos = new Set(lista.map(l => l[0]));
      for (const arq of [...this.arquivos.keys()]) if (!vivos.has(arq)) this.arquivos.delete(arq);
      for (const [arq, tam] of lista) await this.lerArquivo(arq, tam, corte);
      for (const est of this.arquivos.values()) for (const [k, v] of est.itens) if (v[0] < corte) est.itens.delete(k);
      if (agora - this.gravadoEm > 5 * 60 * 1000) { this.gravadoEm = agora; this.gravar(); }
    } finally { this.ocupado = false; }
    return this.entradas();
  }

  gravar() {
    const arquivos = {};
    for (const [arq, est] of this.arquivos) arquivos[arq] = { pos: est.pos, itens: [...est.itens].map(([k, v]) => [k].concat(v)) };
    try { gravarJson(ARQ_CACHE, { v: VERSAO, dir: this.dir, precos: this.tabela.marca, arquivos }); } catch (e) { log('uso local: não gravou o cache', e.message); }
  }

  entradas() {
    const todas = [];
    for (const est of this.arquivos.values()) for (const v of est.itens.values()) todas.push(v);
    todas.sort((a, b) => a[0] - b[0]);
    return todas;
  }
}

// Monta a janela de 5 horas atual. Se a conta já informou quando a janela reseta, usa esse horário.
function resumo(entradas, ref, agora) {
  agora = agora || Date.now();
  let inicio = null, ultimo = 0;
  if (ref && ref.sessaoResetEm && ref.sessaoResetEm > agora) inicio = ref.sessaoResetEm - JANELA;
  else {
    for (const e of entradas) {
      if (agora - e[0] > 2 * DIA) continue;
      if (inicio === null || e[0] >= inicio + JANELA || e[0] - ultimo > JANELA) inicio = Math.floor(e[0] / HORA) * HORA;
      ultimo = e[0];
    }
    if (inicio !== null && agora >= inicio + JANELA) inicio = null;   // a última janela já fechou
  }
  let semIni = agora - 7 * DIA;
  if (ref && ref.semanaResetEm) {
    let r = ref.semanaResetEm;
    while (r <= agora) r += 7 * DIA;
    semIni = r - 7 * DIA;
    ref = Object.assign({}, ref, { semanaResetEm: r });
  }
  const s = { peso: 0, bruto: 0 }, w = { peso: 0, bruto: 0 };
  let ritmo = 0;
  for (const e of entradas) {
    if (inicio !== null && e[0] >= inicio) { s.peso += e[1]; s.bruto += e[2]; }
    if (e[0] >= semIni) { w.peso += e[1]; w.bruto += e[2]; }
    if (agora - e[0] <= 15 * 60 * 1000) ritmo += e[1];
  }
  return {
    sessao: { peso: s.peso, tokens: s.bruto, inicio, resetEm: inicio !== null ? inicio + JANELA : null },
    semana: { peso: w.peso, tokens: w.bruto, resetEm: ref && ref.semanaResetEm ? ref.semanaResetEm : null },
    ritmoPorMin: ritmo / 15
  };
}

// Contagem de tokens deste PC: hoje, 7 dias, 30 dias, um total por dia e a divisão por modelo.
function estatisticas(entradas, agora) {
  agora = agora || Date.now();
  const d = new Date(agora), meia = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const zero = () => ({ tokens: 0, saida: 0, respostas: 0, usd: 0 });
  const soma = (o, e) => { o.tokens += e[2]; o.saida += e[3] || 0; o.respostas++; if (typeof e[5] === 'number') o.usd += e[5]; };
  let semPreco = 0;
  const hoje = zero(), d7 = zero(), d30 = zero();
  const dias = new Array(30).fill(0), porModelo = new Map();
  for (const e of entradas) {
    const atras = Math.floor((meia + DIA - 1 - e[0]) / DIA);      // 0 = hoje, 1 = ontem...
    if (atras < 0 || atras > 29) continue;
    soma(d30, e);
    if (atras <= 6) soma(d7, e);
    if (atras === 0) soma(hoje, e);
    dias[29 - atras] += e[2];
    const nome = rotuloModelo(e[4]);
    const pm = porModelo.get(nome) || { tokens: 0, usd: 0, tokens7: 0, usd7: 0 };
    const usd = typeof e[5] === 'number' ? e[5] : 0;
    pm.tokens += e[2]; pm.usd += usd; if (typeof e[5] !== 'number') semPreco += e[2];
    if (atras <= 6) { pm.tokens7 += e[2]; pm.usd7 += usd; }      // os mesmos 7 dias do total "7 dias"
    porModelo.set(nome, pm);
  }
  const parte = t => d30.tokens ? Math.round(t / d30.tokens * 1000) / 10 : 0, r2 = v => Math.round(v * 100) / 100;
  let modelos = [...porModelo].sort((a, b) => b[1].tokens - a[1].tokens).map(([nome, m]) => ({ nome, tokens: m.tokens, usd: r2(m.usd), tokens7: m.tokens7, usd7: r2(m.usd7), parte: parte(m.tokens) }));
  if (modelos.length > 5) {
    const resto = modelos.slice(4), tot = k => resto.reduce((t, m) => t + m[k], 0);
    modelos = modelos.slice(0, 4).concat([{ nome: 'Outros', tokens: tot('tokens'), usd: r2(tot('usd')), tokens7: tot('tokens7'), usd7: r2(tot('usd7')), parte: parte(tot('tokens')) }]);
  }
  for (const o of [hoje, d7, d30]) o.usd = r2(o.usd);
  return { hoje, d7, d30, dias, modelos, semPreco };
}

module.exports = { UsoLocal, resumo, estatisticas, rotuloModelo, JANELA };
