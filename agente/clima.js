'use strict';
// Clima: temperatura e tempo de agora, máxima, mínima e chance de chuva do dia, para o relógio do painel e a página do PC.
// Fonte: open-meteo.com, gratuito e sem chave nem conta. Desligado até a cidade ser escolhida no controle (Ajustes → Clima).
// O que sai do PC: só a latitude e a longitude da cidade escolhida (com duas casas, uns 1 km), e o nome digitado na busca
// quando se procura a cidade. Só pede enquanto houver um painel conectado, e no máximo a cada 15 minutos.
const { EventEmitter } = require('events');
const { log } = require('./config');

const PREVISAO = 'https://api.open-meteo.com/v1/forecast';
const BUSCA = 'https://geocoding-api.open-meteo.com/v1/search';
const INTERVALO = 15 * 60000;
const ESPERA_ERRO = 5 * 60000;
const PRAZO = 8000;

// Códigos WMO do open-meteo: texto curto e o desenho que o painel usa (sol, lua, nuvem, chuva, trovoada, neblina, neve)
const TEMPOS = {
  0: ['Céu limpo', 'limpo'], 1: ['Quase limpo', 'limpo'], 2: ['Parcialmente nublado', 'parcial'], 3: ['Nublado', 'nuvem'],
  45: ['Neblina', 'neblina'], 48: ['Neblina', 'neblina'],
  51: ['Garoa fraca', 'chuva'], 53: ['Garoa', 'chuva'], 55: ['Garoa forte', 'chuva'], 56: ['Garoa gelada', 'chuva'], 57: ['Garoa gelada', 'chuva'],
  61: ['Chuva fraca', 'chuva'], 63: ['Chuva', 'chuva'], 65: ['Chuva forte', 'chuva'], 66: ['Chuva gelada', 'chuva'], 67: ['Chuva gelada', 'chuva'],
  71: ['Neve fraca', 'neve'], 73: ['Neve', 'neve'], 75: ['Neve forte', 'neve'], 77: ['Neve', 'neve'],
  80: ['Pancadas de chuva', 'chuva'], 81: ['Pancadas de chuva', 'chuva'], 82: ['Temporal', 'chuva'], 85: ['Pancadas de neve', 'neve'], 86: ['Pancadas de neve', 'neve'],
  95: ['Trovoada', 'trovoada'], 96: ['Trovoada com granizo', 'trovoada'], 99: ['Trovoada com granizo', 'trovoada']
};
const ICONES = ['limpo', 'parcial', 'nuvem', 'neblina', 'chuva', 'neve', 'trovoada'];

const num = (x, min, max) => typeof x === 'number' && isFinite(x) && x >= min && x <= max ? x : null;
// A cidade guardada na configuração: { nome, lat, lon }, ou null (desligado). Coordenadas com duas casas.
function cidadeValida(c) {
  if (!c || typeof c !== 'object') return null;
  const lat = num(Number(c.lat), -90, 90), lon = num(Number(c.lon), -180, 180), nome = typeof c.nome === 'string' ? c.nome.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
  if (lat === null || lon === null || !nome || /[<>]/.test(nome)) return null;
  return { nome, lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 };
}
// Converte a resposta da previsão no que o painel mostra.
function interpretar(j) {
  const a = j && j.current, d = j && j.daily;
  if (!a || num(a.temperature_2m, -90, 70) === null) return null;
  const cod = Number.isInteger(a.weather_code) && TEMPOS[a.weather_code] ? a.weather_code : null, t = cod === null ? ['', 'nuvem'] : TEMPOS[cod];
  const dia = (k) => d && Array.isArray(d[k]) ? d[k][0] : null;
  let ico = t[1];
  if (a.is_day === 0 && (ico === 'limpo' || ico === 'parcial')) ico = ico === 'limpo' ? 'noite' : 'noiteparcial';
  return {
    temp: Math.round(a.temperature_2m), sensacao: num(a.apparent_temperature, -90, 70) === null ? null : Math.round(a.apparent_temperature),
    texto: t[0], ico, dia: a.is_day !== 0,
    max: num(dia('temperature_2m_max'), -90, 70) === null ? null : Math.round(dia('temperature_2m_max')),
    min: num(dia('temperature_2m_min'), -90, 70) === null ? null : Math.round(dia('temperature_2m_min')),
    chuva: num(dia('precipitation_probability_max'), 0, 100)
  };
}

class Clima extends EventEmitter {
  // opc.buscar existe para o teste automático trocar a rede por uma resposta pronta
  constructor(cfg, opc) {
    super();
    opc = opc || {};
    this.cfg = cfg; this.buscar = opc.buscar || ((url) => fetch(url, { signal: AbortSignal.timeout(PRAZO) }).then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))));
    this.atual = null; this.em = 0; this.erroEm = 0; this.erro = ''; this.timer = null; this.parada = null; this.pedindo = null; this.chave = '';
    this.intervalo = opc.intervalo || INTERVALO;
  }
  cidade() { return cidadeValida(this.cfg.clima); }
  // O que vai para o painel: null com o clima desligado; senão o último lido (e o nome curto da cidade)
  estado() {
    const c = this.cidade();
    if (!c) return null;
    return this.atual ? Object.assign({ cidade: c.nome.split(',')[0] }, this.atual, { em: this.em }) : { cidade: c.nome.split(',')[0], erro: this.erro || '' };
  }
  ativar() {
    clearTimeout(this.parada); this.parada = null;
    if (this.timer) return;
    this.timer = setInterval(() => this.ler(), 60000);
    if (this.timer.unref) this.timer.unref();
    this.ler();
  }
  desativar() {
    if (!this.timer || this.parada) return;
    this.parada = setTimeout(() => { clearInterval(this.timer); this.timer = null; this.parada = null; }, 20000);
    if (this.parada.unref) this.parada.unref();
  }
  // A cidade mudou no controle: esquece o que tinha e lê de novo (se houver painel olhando).
  trocou() {
    const c = this.cidade(), chave = c ? c.lat + ',' + c.lon : '';
    if (chave === this.chave) return;
    this.chave = chave; this.atual = null; this.em = 0; this.erroEm = 0; this.erro = '';
    this.emit('clima', this.estado());
    if (this.timer && c) this.ler(true);
  }
  // Lê se já passou o intervalo (ou se forçar). Uma leitura por vez.
  ler(forcar) {
    const c = this.cidade();
    if (!c) return Promise.resolve(null);
    const agora = Date.now(), chave = c.lat + ',' + c.lon;
    if (chave !== this.chave) { this.chave = chave; this.atual = null; this.em = 0; this.erroEm = 0; }
    if (this.pedindo) return this.pedindo;
    if (!forcar && (agora - this.em < this.intervalo || agora - this.erroEm < ESPERA_ERRO)) return Promise.resolve(this.estado());
    const url = PREVISAO + '?latitude=' + c.lat + '&longitude=' + c.lon + '&current=temperature_2m,apparent_temperature,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1';
    this.pedindo = Promise.resolve().then(() => this.buscar(url)).then(j => {
      const r = interpretar(j);
      if (!r) throw new Error('resposta sem a temperatura');
      if (this.chave !== chave) return;       // a cidade mudou no meio do pedido
      this.atual = r; this.em = Date.now(); this.erro = ''; this.erroEm = 0;
    }).catch(e => {
      this.erroEm = Date.now(); this.erro = 'Sem clima agora';
      log('clima: não consegui ler a previsão (' + (e && e.message || e) + ')');
    }).then(() => { this.pedindo = null; const e = this.estado(); this.emit('clima', e); return e; });
    return this.pedindo;
  }
  // Busca de cidade pelo nome, para o controle escolher: até 6 resultados com nome, estado e país.
  async procurar(texto) {
    texto = typeof texto === 'string' ? texto.trim().replace(/\s+/g, ' ') : '';
    if (texto.length < 2 || texto.length > 60 || /[<>]/.test(texto)) return { ok: false, erro: 'Escreva o nome da cidade (de 2 a 60 letras).' };
    let j;
    try { j = await this.buscar(BUSCA + '?name=' + encodeURIComponent(texto) + '&count=6&language=pt&format=json'); }
    catch (e) { log('clima: busca de cidade falhou (' + (e && e.message || e) + ')'); return { ok: false, erro: 'Não consegui procurar a cidade agora (sem internet?).' }; }
    const lista = (j && Array.isArray(j.results) ? j.results : []).map(r => cidadeValida({
      nome: [r.name, r.admin1, r.country].filter(x => typeof x === 'string' && x.trim()).filter((x, i, l) => l.indexOf(x) === i).join(', '), lat: r.latitude, lon: r.longitude
    })).filter(Boolean).slice(0, 6);
    return { ok: true, cidades: lista };
  }
}

module.exports = { Clima, TEMPOS, ICONES, cidadeValida, interpretar };
