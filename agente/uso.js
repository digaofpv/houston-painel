'use strict';
// Junta as fontes de uso e sempre diz de qual delas veio o número:
//   'real'      -> lido da conta (ou enviado pela status line do Claude Code)
//   'estimado'  -> calculado dos logs locais; o % só aparece depois de calibrado com leituras reais
//   'nenhuma'   -> ainda sem dados
// A contagem de tokens (hoje, 7 dias, 30 dias, por modelo) vem sempre dos logs deste PC.
const path = require('path');
const { EventEmitter } = require('events');
const { DADOS, PACOTE, lerJson, gravarJson, log } = require('./config');
// Versão do pacote de compartilhar sem o login da conta: uma "conta" que nunca está conectada e recusa o login.
const SEM_CONTA = {
  conectada: () => false,
  iniciar() { throw new Error('O login da conta não está disponível nesta versão do Houston.'); },
  concluir: () => Promise.reject(new Error('O login da conta não está disponível nesta versão do Houston.')),
  sair() {},
  lerUso: () => Promise.reject(new Error('sem conta'))
};
// O login da conta (uso-conta.js) não vai na versão pública nem é ligado no pacote de compartilhar: sem ele, o uso fica pela
// estimativa dos logs locais.
let Conta = null;
try { ({ Conta } = require('./uso-conta')); }
catch (e) { if (e && e.code !== 'MODULE_NOT_FOUND') console.error('uso: o módulo da conta não carregou', e.message); Conta = null; }
const { UsoLocal, resumo, estatisticas } = require('./uso-local');

const ARQ_CAL = path.join(DADOS, 'calibracao.json');
const ARQ_AGENDA = path.join(DADOS, 'uso-agenda.json');
const MIN = 60 * 1000;
// Ritmo das consultas à conta, igual ao do Clauddy: o % só anda quando se gastam tokens, e os logs
// locais mostram isso na hora. Então pergunta quando os tokens cresceram, mas nunca mais de uma vez
// a cada 90 s; parado, só um batimento a cada 5 min. Um "muitas requisições" (429) dobra a espera, até 30 min.
const PISO = 90 * 1000, BATIMENTO = 5 * MIN, RECUO_MAX = 30 * MIN, VALIDADE = 12 * MIN, TIQUE = 30 * 1000;

// Decide se é hora de consultar a conta. Função pura, para poder ser testada.
function devePerguntar(ag, agora, tokens, forcar) {
  if (agora < (ag.esperarAte || 0)) return false;                       // dentro de um recuo por 429
  if (forcar || !ag.ultima) return true;
  const desde = agora - ag.ultima;
  if (desde >= (ag.recuo || BATIMENTO)) return true;                    // batimento
  return tokens !== ag.tokens && desde >= PISO;                         // houve gasto novo
}
function registrar(ag, agora, tokens, resultado) {
  ag.ultima = agora; ag.tokens = tokens;
  if (resultado === 'bloqueado') { ag.recuo = Math.min(RECUO_MAX, (ag.recuo || BATIMENTO) * 2); ag.esperarAte = agora + ag.recuo; }
  else if (resultado === 'ok') { ag.recuo = BATIMENTO; ag.esperarAte = 0; }
  return ag;
}

class Uso extends EventEmitter {
  constructor(cfg) {
    super();
    this.cfg = cfg;
    this.conta = PACOTE.conta === false || !Conta ? SEM_CONTA : new Conta();
    this.contaLiberada = this.conta !== SEM_CONTA;      // o controle e as rotas de login perguntam aqui
    this.local = new UsoLocal();
    this.cal = lerJson(ARQ_CAL, {});     // { sessao:{porPct}, semana:{porPct}, sessaoResetEm, semanaResetEm }
    this.atual = { fonte: 'nenhuma', sessao: null, semana: null, limites: [], tokens: null, em: 0, conta: { conectada: this.conta.conectada(), erro: '' } };
    this.real = null;                    // última leitura real e quando chegou
    const salva = lerJson(ARQ_AGENDA, {});   // um recuo por 429 sobrevive a um reinício do agente
    this.agenda = { ultima: 0, tokens: null, recuo: salva.recuo || BATIMENTO, esperarAte: salva.esperarAte || 0 };
    this.rodando = false;
    this.timer = null;
  }

  iniciar() {
    const rodar = () => this.ciclo().catch(e => log('uso: erro no ciclo', e.message));
    setTimeout(rodar, 1500);
    this.timer = setInterval(rodar, TIQUE);
    if (this.timer.unref) this.timer.unref();
  }
  agora() { return this.ciclo(true).catch(e => log('uso: erro no ciclo', e.message)); }

  // Leitura real vinda de fora (status line do Claude Code no terminal, caminho oficial).
  receberReal(sessao, semana, origem) {
    const limites = [];
    if (sessao) limites.push({ id: 'sessao', nome: 'Sessão', pct: sessao.pct, resetEm: sessao.resetEm, grupo: 'session' });
    if (semana) limites.push({ id: 'semana', nome: 'Semana', pct: semana.pct, resetEm: semana.resetEm, grupo: 'weekly' });
    this.real = { sessao, semana, limites, porOrigem: [], em: Date.now(), origem: origem || 'conta' };
  }

  async ciclo(forcar) {
    if (this.rodando) { if (forcar) this.denovo = true; return; }
    this.rodando = true;
    try {
      await this.passo(forcar);
      if (this.denovo) { this.denovo = false; await this.passo(true); }   // um pedido forçado chegou no meio do ciclo
    } finally { this.rodando = false; }
  }

  async passo(forcar) {
    const agora = Date.now();
    let erro = this.erroConta || '';
    // primeiro os logs locais: são eles que dizem se houve gasto novo
    const entradas = await this.local.atualizar();
    const stats = estatisticas(entradas, agora);
    stats.precosEm = this.local.tabela.atualizadoEm;   // data da tabela usada na estimativa em dólares
    const marca = stats.d30.tokens;
    if (this.conta.conectada() && devePerguntar(this.agenda, agora, marca, forcar)) {
      let resultado = 'falhou';
      try {
        const r = await this.conta.lerUso();
        this.real = { sessao: r.sessao, semana: r.semana, limites: r.limites, porOrigem: r.porOrigem, em: Date.now(), origem: 'conta' };
        resultado = 'ok'; erro = '';
      } catch (e) {
        erro = e.message || 'falha';
        if (e.status === 401) erro = 'Login expirado. Conecte a conta de novo.';
        if (e.status === 429) { resultado = 'bloqueado'; erro = 'A Anthropic pediu para esperar. Volto a consultar em breve.'; }
        log('uso: conta falhou', e.status || 0, erro);
      }
      registrar(this.agenda, agora, marca, resultado);
      if (resultado !== 'falhou') gravarJson(ARQ_AGENDA, { recuo: this.agenda.recuo, esperarAte: this.agenda.esperarAte });
      this.erroConta = erro;
    }
    if (!this.conta.conectada()) { erro = ''; this.erroConta = ''; }
    const fresca = this.real && agora - this.real.em < Math.max(VALIDADE, (this.agenda.recuo || 0) + 2 * MIN);
    if (fresca) {
      // calibra a estimativa: quantos tokens (com peso) valem 1% em cada janela
      this.cal.sessaoResetEm = this.real.sessao && this.real.sessao.resetEm || this.cal.sessaoResetEm;
      this.cal.semanaResetEm = this.real.semana && this.real.semana.resetEm || this.cal.semanaResetEm;
      const loc = resumo(entradas, this.cal, agora);
      this.calibrar('sessao', loc.sessao.peso, this.real.sessao);
      this.calibrar('semana', loc.semana.peso, this.real.semana);
      gravarJson(ARQ_CAL, this.cal);
      this.publicar({
        fonte: 'real', origem: this.real.origem,
        sessao: this.real.sessao, semana: this.real.semana, limites: this.real.limites || [], porOrigem: this.real.porOrigem || [],
        tokens: { sessao: loc.sessao.tokens, semana: loc.semana.tokens }, ritmoPorMin: loc.ritmoPorMin, stats, erro: ''
      });
    } else {
      const loc = resumo(entradas, this.cal, agora);
      const sessao = { pct: this.estimar('sessao', loc.sessao.peso), resetEm: loc.sessao.resetEm };
      const semana = { pct: this.estimar('semana', loc.semana.peso), resetEm: loc.semana.resetEm };
      this.publicar({
        fonte: entradas.length ? 'estimado' : 'nenhuma',
        sessao, semana,
        limites: [Object.assign({ id: 'sessao', nome: 'Sessão', grupo: 'session' }, sessao), Object.assign({ id: 'semana', nome: 'Semana', grupo: 'weekly' }, semana)],
        porOrigem: [],
        tokens: { sessao: loc.sessao.tokens, semana: loc.semana.tokens }, ritmoPorMin: loc.ritmoPorMin, stats, erro
      });
    }
  }

  calibrar(k, pesoLocal, real) {
    if (!real || typeof real.pct !== 'number' || real.pct < 5 || pesoLocal <= 0) return;
    const medido = pesoLocal / real.pct;
    const c = this.cal[k] || {};
    c.porPct = c.porPct ? c.porPct * 0.7 + medido * 0.3 : medido;
    c.em = Date.now();
    this.cal[k] = c;
  }
  estimar(k, pesoLocal) {
    const c = this.cal[k];
    if (!c || !c.porPct) return null;      // sem calibração não se inventa porcentagem
    return Math.max(0, Math.min(100, Math.round(pesoLocal / c.porPct)));
  }

  publicar(u) {
    u.em = Date.now();
    u.conta = { conectada: this.conta.conectada(), erro: u.erro || '' };
    delete u.erro;
    this.atual = u;
    this.emit('uso', u);
  }
}

module.exports = { Uso, devePerguntar, registrar, PISO, BATIMENTO, RECUO_MAX };
