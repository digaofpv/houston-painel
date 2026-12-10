'use strict';
// Uso e temperatura do PC: CPU, GPU e RAM.
// Fonte principal: o servidor web do LibreHardwareMonitor (gratuito), que já lê todos os sensores,
// inclusive a temperatura da CPU. Se ele não estiver aberto, cai para uma leitura básica:
// CPU e RAM pelo próprio Node e GPU pelo nvidia-smi. Nesse modo não há temperatura da CPU.
// Só mede enquanto houver um painel conectado, para não gastar nada à toa.
// Discos (desde 10/12/2026): espaço livre de cada disco local, a cada 30 s. A lista dos discos vem do Windows (só os
// fixos, nada de rede ou pendrive) a cada 10 min; o espaço, de uma leitura direta e barata de cada um.
const os = require('os');
const fs = require('fs');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { log } = require('./config');

const INTERVALO = 2000;
const DISCOS_CADA = 30000, LISTA_CADA = 600000, MAX_DISCOS = 12;

// A lista dos discos fixos: letra e nome, pelo Windows (Win32_LogicalDisk, tipo 3). Sem ele, as letras de C a Z que responderem.
function listarDiscos() {
  return new Promise(resolve => {
    let saida = '', feito = false;
    const fim = r => { if (!feito) { feito = true; resolve(r); } };
    try {
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { $_.DeviceID + '|' + $_.VolumeName }"],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      p.stdout.on('data', d => { saida += d; if (saida.length > 16384) { try { p.kill(); } catch (e) { /* já saiu */ } } });
      p.on('error', () => fim(null));
      p.on('exit', () => fim(saida.split(/\r?\n/).map(l => /^([A-Z]):\|(.*)$/.exec(l.trim())).filter(Boolean).map(m => ({ letra: m[1] + ':', nome: m[2].trim().slice(0, 32) }))));
      setTimeout(() => { try { p.kill(); } catch (e) { /* já saiu */ } fim(null); }, 15000).unref();
    } catch (e) { fim(null); }
  });
}
async function letrasQueRespondem(statfs) {
  const l = [];
  for (const c of 'CDEFGHIJKLMNOPQRSTUVWXYZ') { try { await statfs(c + ':\\'); l.push({ letra: c + ':', nome: '' }); } catch (e) { /* não existe */ } }
  return l;
}

function num(txt) {
  const n = parseFloat(String(txt || '').replace(/\./g, '').replace(',', '.'));   // "1.234,5 MB" -> 1234.5
  return isFinite(n) ? n : null;
}
function numSimples(txt) {
  const n = parseFloat(String(txt || '').replace(',', '.'));                     // "84,7 °C" -> 84.7
  return isFinite(n) ? n : null;
}
function sensores(no, saida) {
  for (const f of no.Children || []) {
    if (f.Children && f.Children.length) sensores(f, saida);
    else if (f.Type) saida.push(f);
  }
  return saida;
}
function achar(lista, tipo, padroes) {
  const doTipo = lista.filter(s => s.Type === tipo);
  for (const p of padroes) { const s = doTipo.find(x => p.test(x.Text || '')); if (s) return numSimples(s.Value); }
  return null;
}

// Converte a árvore do LibreHardwareMonitor nos poucos números que o painel mostra.
function interpretarLhm(j) {
  const r = { cpu: { uso: null, temp: null }, gpu: null, ram: { uso: null, usadoGb: null, totalGb: null }, fonte: 'LibreHardwareMonitor' };
  const pcs = (j && j.Children) || [];
  for (const pc of pcs) {
    for (const hw of pc.Children || []) {
      const icone = String(hw.ImageURL || ''), nome = String(hw.Text || ''), s = sensores(hw, []);
      if (/cpu\.png$/i.test(icone)) {
        r.cpu.nome = nome;
        r.cpu.uso = achar(s, 'Load', [/^CPU Total$/i, /total/i]);
        r.cpu.temp = achar(s, 'Temperature', [/^CPU Package$/i, /package/i, /Tctl|Tdie/i, /^Core Max$/i, /average/i, /^CPU Core #1$/i, /core/i]);
      } else if (/(nvidia|amd|ati|intel)\.png$/i.test(icone) && /gpu|geforce|radeon|rtx|gtx|arc/i.test(nome + ' ' + s.map(x => x.Text).join(' '))) {
        const usoGpu = achar(s, 'Load', [/^GPU Core$/i, /^D3D 3D$/i, /core/i]);
        if (r.gpu && (usoGpu === null || usoGpu <= (r.gpu.uso || 0))) continue;   // com duas GPUs fica a mais usada
        const usada = s.find(x => x.Type === 'SmallData' && /^GPU Memory Used$/i.test(x.Text)), total = s.find(x => x.Type === 'SmallData' && /^GPU Memory Total$/i.test(x.Text));
        const u = usada ? num(usada.Value) : null, t = total ? num(total.Value) : null;
        r.gpu = { nome: nome.replace(/^NVIDIA GeForce |^AMD Radeon |^Intel\(R\) /i, ''), uso: usoGpu, temp: achar(s, 'Temperature', [/^GPU Core$/i, /core/i, /gpu/i]), mem: u !== null && t ? Math.round(u / t * 100) : achar(s, 'Load', [/^GPU Memory$/i]) };
      } else if (/ram\.png$/i.test(icone) && /^(Total Memory|Generic Memory|Memory)$/i.test(nome)) {
        r.ram.uso = achar(s, 'Load', [/^Memory$/i, /memory/i]);
        const usado = achar(s, 'Data', [/^Memory Used$/i]), livre = achar(s, 'Data', [/^Memory Available$/i]);
        if (usado !== null) { r.ram.usadoGb = usado; if (livre !== null) r.ram.totalGb = Math.round((usado + livre) * 10) / 10; }
      }
    }
  }
  if (r.cpu.uso === null && r.ram.uso === null && !r.gpu) return null;
  return r;
}

class Pc extends EventEmitter {
  // opc.listar e opc.statfs existem para o teste automático trocar o Windows por respostas prontas
  constructor(cfg, opc) {
    super();
    opc = opc || {};
    this.cfg = cfg;
    this.listar = opc.listar || listarDiscos; this.statfs = opc.statfs || ((p) => fs.promises.statfs(p));
    this.discos = null; this.discosEm = 0; this.letras = null; this.letrasEm = 0;
    this.url = cfg.sensoresUrl || 'http://127.0.0.1:8085/data.json';
    this.timer = null; this.parada = null; this.atual = null;
    this.lhmOk = true; this.lhmTentarEm = 0; this.avisou = false;
    this.cpuAntes = null; this.smi = null; this.gpuBasica = null; this.smiFalhou = false;
  }

  // Liga quando o primeiro painel conecta; desliga um pouco depois que o último sai.
  ativar() {
    clearTimeout(this.parada); this.parada = null;
    if (this.timer) return;
    const rodar = () => {
      if (this.medindo) return;                 // a leitura anterior ainda não voltou
      this.medindo = true;
      this.medir().catch(e => log('pc: erro medindo', e.message)).then(() => { this.medindo = false; });
    };
    rodar();
    this.timer = setInterval(rodar, INTERVALO);
    if (this.timer.unref) this.timer.unref();
  }
  desativar() {
    if (!this.timer || this.parada) return;
    this.parada = setTimeout(() => { clearInterval(this.timer); this.timer = null; this.parada = null; this.fecharSmi(); }, 20000);
    if (this.parada.unref) this.parada.unref();
  }

  async medir() {
    let r = null;
    const agora = Date.now();
    if (this.lhmOk || agora >= this.lhmTentarEm) {
      try {
        const res = await fetch(this.url, { signal: AbortSignal.timeout(4000) });   // com o PC ocupado ele demora a responder
        if (res.ok) r = interpretarLhm(await res.json());
      } catch (e) { r = null; }
      if (r) { if (!this.lhmOk) log('pc: LibreHardwareMonitor voltou'); this.lhmOk = true; this.avisou = false; this.fecharSmi(); }
      else {
        this.lhmOk = false; this.lhmTentarEm = agora + 10000;
        if (!this.avisou) { this.avisou = true; log('pc: LibreHardwareMonitor não respondeu em ' + this.url + '; usando a leitura básica (sem temperatura da CPU)'); }
      }
    }
    if (!r) r = this.basica();
    if (agora - this.discosEm >= DISCOS_CADA) { this.discosEm = agora; await this.lerDiscos().catch(e => log('pc: erro lendo os discos', e.message)); }
    r.discos = this.discos;
    r.em = agora;
    r.ligadoSeg = Math.round(os.uptime());     // há quanto tempo o Windows está ligado
    this.atual = r;
    this.emit('pc', r);
  }

  // Espaço de cada disco local: [{ letra, nome, totalGb, livreGb, uso }]. Disco que não responder fica de fora desta vez.
  async lerDiscos() {
    const agora = Date.now();
    if (!this.letras || agora - this.letrasEm >= LISTA_CADA) {
      this.letrasEm = agora;
      const l = await this.listar();
      this.letras = (Array.isArray(l) && l.length ? l : await letrasQueRespondem(this.statfs)).slice(0, MAX_DISCOS);
    }
    const lista = [];
    for (const d of this.letras) {
      try {
        const s = await this.statfs(d.letra + '\\');
        const total = s.blocks * s.bsize, livre = s.bavail * s.bsize;
        if (!(total > 1e9)) continue;                 // menos de 1 GB: não é disco de trabalho
        // em GB "do Windows" (1024³), para bater com o que o Explorer mostra
        lista.push({ letra: d.letra, nome: d.nome || '', totalGb: Math.round(total / 2 ** 30 * 10) / 10, livreGb: Math.round(livre / 2 ** 30 * 10) / 10, uso: Math.round((1 - livre / total) * 1000) / 10 });
      } catch (e) { /* desconectado agora */ }
    }
    this.discos = lista;
    return lista;
  }

  // Leitura sem o LibreHardwareMonitor: uso de CPU e RAM pelo sistema e GPU pelo nvidia-smi.
  basica() {
    const cpus = os.cpus();
    let ocioso = 0, total = 0;
    for (const c of cpus) { for (const k in c.times) total += c.times[k]; ocioso += c.times.idle; }
    let uso = null;
    if (this.cpuAntes && total > this.cpuAntes.total) uso = Math.round((1 - (ocioso - this.cpuAntes.ocioso) / (total - this.cpuAntes.total)) * 1000) / 10;
    this.cpuAntes = { ocioso, total };
    const tot = os.totalmem(), livre = os.freemem();
    this.abrirSmi();
    return {
      cpu: { uso, temp: null }, gpu: this.gpuBasica,
      ram: { uso: Math.round((1 - livre / tot) * 1000) / 10, usadoGb: Math.round((tot - livre) / 2 ** 30 * 10) / 10, totalGb: Math.round(tot / 2 ** 30 * 10) / 10 },
      fonte: 'básica'
    };
  }
  abrirSmi() {
    if (this.smi || this.smiFalhou) return;
    try {
      const p = spawn('nvidia-smi', ['--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total', '--format=csv,noheader,nounits', '-l', '2'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      this.smi = p;
      let resto = '';
      p.stdout.on('data', d => {
        resto += String(d);
        const linhas = resto.split(/\r?\n/); resto = linhas.pop();
        const ult = linhas.filter(Boolean).pop(); if (!ult) return;
        const c = ult.split(',').map(x => x.trim());
        const usada = parseFloat(c[3]), tot = parseFloat(c[4]);
        this.gpuBasica = { nome: String(c[0] || '').replace(/^NVIDIA GeForce /i, ''), uso: parseFloat(c[1]), temp: parseFloat(c[2]), mem: tot ? Math.round(usada / tot * 100) : null };
      });
      p.on('error', () => { this.smi = null; this.smiFalhou = true; this.gpuBasica = null; });
      p.on('exit', () => { if (this.smi === p) this.smi = null; });
    } catch (e) { this.smiFalhou = true; }
  }
  fecharSmi() { if (this.smi) { try { this.smi.kill(); } catch (e) { /* já saiu */ } this.smi = null; } }
}

module.exports = { Pc, interpretarLhm };
