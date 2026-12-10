'use strict';
// Máquina de estados do mascote. Recebe os eventos dos hooks do Claude Code e o uso,
// e decide: ocioso, trabalhando, intenso, aguardando, cansado ou dormindo.
const { EventEmitter } = require('events');
const falas = require('./falas');

const PERGUNTAS = new Set(['AskUserQuestion', 'ExitPlanMode']);
const MIN = 60 * 1000;

class Maquina extends EventEmitter {
  constructor(cfg) {
    super();
    this.cfg = cfg;
    this.sessoes = new Map();
    this.ferramentas = [];        // horários das últimas ferramentas, para medir o ritmo
    this.ultimaAtividade = 0;
    this.intensoAte = 0;
    this.uso = null;
    this.leituras = [];           // histórico curto do % da sessão, para detectar uso subindo rápido
    this.estado = 'dormindo';
    this.desde = Date.now();
    this.historico = [];
    this.seq = 0;
    this.ultimaFala = 0;
    this.proximaOciosa = 0;
    this.avisouLimite = { sessao: false, semana: false };
    this.leitura = { n: 0, em: 0 };
    this.timer = setInterval(() => this.tique(), 2000);
    if (this.timer.unref) this.timer.unref();
  }

  sessao(id, h) {
    let s = this.sessoes.get(id);
    if (!s) {
      s = { id, turno: false, inicio: 0, acoes: 0, esperando: false, ultimo: Date.now(), tarefas: [], transcript: '', visto: '' };
      this.sessoes.set(id, s);
    }
    const transcricao = h ? falas.caminhoTranscricao(h.transcript_path) : '';   // só aceita arquivo de dentro da pasta do Claude Code
    if (transcricao) s.transcript = transcricao;
    s.ultimo = Date.now();
    return s;
  }

  falar(tipo, texto, importante, tom) {
    if (!texto) return;
    const f = { id: ++this.seq, tipo, texto, importante: !!importante, tom: tom || '', ts: Date.now() };
    this.historico.push(f);
    if (this.historico.length > 40) this.historico.shift();
    this.ultimaFala = f.ts;
    this.emit('fala', f);
  }

  // Um evento de hook do Claude Code (o JSON que o hook recebe).
  evento(h) {
    const ev = h && h.hook_event_name;
    if (!ev) return;
    const id = h.session_id || 'sem-sessao';
    const agora = Date.now();
    this.ultimaAtividade = agora;
    if (ev === 'SessionEnd') { this.sessoes.delete(id); return this.reavaliar(); }
    const s = this.sessao(id, h);
    const priv = this.cfg.privacidade;

    switch (ev) {
      case 'UserPromptSubmit':
        s.turno = true; s.inicio = agora; s.acoes = 0; s.esperando = false;
        if (s.tarefas.length && s.tarefas.every(t => t.feita)) s.tarefas = [];
        this.falar('acao', 'Pedido recebido. Vamos lá!');
        break;
      case 'PreToolUse':
        if (!s.turno) { s.turno = true; s.inicio = agora; s.acoes = 0; }
        s.acoes++;
        this.ferramentas.push(agora);
        if (PERGUNTAS.has(h.tool_name)) {
          s.esperando = true;
          this.falar('aviso', 'Tenho uma pergunta pra você.', true, 'espera');
        } else {
          s.esperando = false;
          this.tarefasDeFerramenta(s, h);
          this.falaDeFerramenta(s, h, priv);
        }
        break;
      case 'PostToolUse':
      case 'PostToolUseFailure':
        s.esperando = false;
        break;
      case 'PermissionRequest':
        if (!s.esperando) this.falar('aviso', falas.permissao(h, priv), true, 'espera');
        s.esperando = true;
        break;
      case 'Notification': {
        const tipo = String(h.notification_type || '');
        if (/^(permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input)$/.test(tipo)) {
          if (!s.esperando) this.falar('aviso', 'Houston, preciso de uma permissão.', true, 'espera');
          s.esperando = true;
        } else if (tipo === 'idle_prompt') {
          if (!s.esperando) this.falar('aviso', 'Estou esperando você.', true, 'espera');
          s.esperando = true;
        }
        break;
      }
      case 'Stop': {
        const estava = s.turno;
        s.turno = false; s.esperando = false;
        if (estava) { this.falar('aviso', 'Pousamos! Tarefa concluída.', false, 'ok'); this.emit('comemorar'); }
        break;
      }
      case 'StopFailure':
        s.turno = false; s.esperando = false;
        this.falar('aviso', h.error === 'rate_limit' ? 'Bati no limite de uso.' : 'Algo deu errado nessa tarefa.', true, 'erro');
        break;
      default: break;   // SessionStart, SubagentStop e outros só contam como atividade
    }
    this.reavaliar();
  }

  falaDeFerramenta(s, h, priv) {
    const nome = h.tool_name || '';
    const agora = Date.now();
    // texto que o Claude escreveu antes desta ação, lido da transcrição
    falas.ultimoPensamento(s.transcript, s.visto).then(p => {
      if (p && p.id !== s.visto) { s.visto = p.id; if (!priv) this.falar('pensamento', p.texto); }
    }).catch(() => {});
    if (nome === 'Read') {
      if (agora - this.leitura.em < 6000) this.leitura.n++; else this.leitura.n = 1;
      this.leitura.em = agora;
      if (this.leitura.n >= 2) return this.falar('acao', 'Lendo ' + this.leitura.n + ' arquivos');
    } else this.leitura.n = 0;
    this.falar('acao', falas.deFerramenta(nome, h.tool_input, priv));
  }

  // Lista de tarefas do Claude Code: é dela que sai o progresso real (ex.: 3 de 7).
  tarefasDeFerramenta(s, h) {
    const n = h.tool_name || '', i = h.tool_input || {};
    const item = t => ({ nome: String(t.content || t.subject || t.activeForm || ''), feita: t.status === 'completed', ativa: t.status === 'in_progress' });
    if (n === 'TodoWrite' && Array.isArray(i.todos)) s.tarefas = i.todos.map(item);
    else if (/update_plan$/.test(n)) {
      if (Array.isArray(i.items)) s.tarefas = i.items.map(item);
      if (i.advance) {
        const a = s.tarefas.findIndex(t => t.ativa);
        if (a >= 0) { s.tarefas[a].ativa = false; s.tarefas[a].feita = true; }
        const p = s.tarefas.findIndex(t => !t.feita);
        if (p >= 0) s.tarefas[p].ativa = true;
      }
      if (Array.isArray(i.done)) i.done.forEach(k => { const t = s.tarefas[k - 1]; if (t) { t.feita = true; t.ativa = false; } });
      if (i.start) { s.tarefas.forEach(t => { t.ativa = false; }); const t = s.tarefas[i.start - 1]; if (t && !t.feita) t.ativa = true; }
    } else if (n === 'TaskCreate') {
      s.tarefas.push({ nome: String(i.subject || i.description || ''), feita: false, ativa: false });
    } else if (n === 'TaskUpdate') {
      const t = s.tarefas[Number(i.taskId) - 1];
      if (t && i.status) { t.feita = i.status === 'completed'; t.ativa = i.status === 'in_progress'; if (i.status === 'deleted') t.feita = true; }
    }
  }

  definirUso(u) {
    const antes = this.uso;
    this.uso = u;
    if (u && u.sessao && typeof u.sessao.pct === 'number') {
      const agora = Date.now();
      this.leituras.push([agora, u.sessao.pct]);
      this.leituras = this.leituras.filter(l => agora - l[0] < 15 * MIN);
      const lim = this.cfg.limiteCansado;
      // todos os limites da conta entram: sessão, semana e os limites por modelo (ex.: "Semana · Fable")
      for (const l of limitesDe(u)) {
        const k = l.id, novo = l.pct;
        const ant = antes ? limitesDe(antes).find(x => x.id === k) : null, velho = ant ? ant.pct : null;
        if (typeof novo !== 'number') continue;
        if (novo >= lim && !this.avisouLimite[k]) {
          this.avisouLimite[k] = true;
          const resta = Math.max(0, Math.round(100 - novo));
          const onde = k === 'sessao' ? '.' : k === 'semana' ? ' na semana.' : ' em ' + l.nome + '.';
          this.falar('aviso', 'Oxigênio em ' + resta + '%' + onde + quandoReseta(l.resetEm), true, 'limite');
        }
        if (novo < lim - 5) this.avisouLimite[k] = false;
        if (typeof velho === 'number' && velho >= 20 && novo < velho - 15 && (k === 'sessao' || k === 'semana')) this.falar('aviso', k === 'semana' ? 'Semana nova, tanque cheio.' : 'Tanque cheio de novo.', false, 'ok');
      }
    }
    this.reavaliar();
  }

  usoSubindoRapido() {
    if (this.leituras.length < 2) return false;
    const agora = Date.now();
    const base = this.leituras.find(l => agora - l[0] <= 10 * MIN);
    const fim = this.leituras[this.leituras.length - 1];
    return !!base && fim[1] - base[1] >= 5;
  }

  calcular() {
    const agora = Date.now(), c = this.cfg;
    const sess = [...this.sessoes.values()];
    this.ferramentas = this.ferramentas.filter(t => agora - t < c.intensoJanelaSeg * 1000);
    const turno = sess.some(s => s.turno);
    if (sess.some(s => s.esperando)) return 'aguardando';
    if (!turno && agora - this.ultimaAtividade > c.minutosDormir * MIN) return 'dormindo';
    const ignorar = Array.isArray(c.cansadoIgnorar) ? c.cansadoIgnorar : [];
    const pico = limitesDe(this.uso).reduce((m, l) => typeof l.pct === 'number' && ignorar.indexOf(l.id) < 0 ? Math.max(m, l.pct) : m, 0);
    if (pico >= c.limiteCansado) return 'cansado';
    if (turno) {
      if (this.ferramentas.length >= c.intensoFerramentas || this.usoSubindoRapido()) this.intensoAte = agora + 20000;
      return agora < this.intensoAte ? 'intenso' : 'trabalhando';
    }
    return 'ocioso';
  }

  reavaliar() {
    const novo = this.calcular();
    if (novo !== this.estado) {
      this.estado = novo; this.desde = Date.now();
      this.emit('mudou', novo);
    }
    this.emit('atualizou');
  }

  tique() {
    const agora = Date.now();
    for (const s of this.sessoes.values()) {
      if (s.turno && agora - s.ultimo > 30 * MIN) { s.turno = false; s.esperando = false; }   // turno abandonado
      if (agora - s.ultimo > 12 * 60 * MIN) this.sessoes.delete(s.id);
    }
    // falas de personagem quando não há nada acontecendo
    if (this.estado === 'ocioso' || this.estado === 'dormindo') {
      if (!this.proximaOciosa) this.proximaOciosa = agora + 60000 + Math.random() * 120000;
      if (agora > this.proximaOciosa && agora - this.ultimaFala > 45000) {
        const lista = this.estado === 'dormindo' ? falas.DORMINDO : falas.OCIOSO;
        const ultima = this.historico.length ? this.historico[this.historico.length - 1].texto : '';
        this.falar('personagem', falas.sortear(lista, ultima));
        this.proximaOciosa = agora + (this.estado === 'dormindo' ? 6 : 3) * MIN + Math.random() * 3 * MIN;
      }
    } else this.proximaOciosa = 0;
    this.reavaliar();
  }

  progresso() {
    const s = [...this.sessoes.values()].filter(x => x.turno).sort((a, b) => b.ultimo - a.ultimo)[0];
    if (!s) return null;
    const total = s.tarefas.length;
    if (total) {
      const feitas = s.tarefas.filter(t => t.feita).length;
      const atual = s.tarefas.find(t => t.ativa) || s.tarefas.find(t => !t.feita);
      return { modo: 'lista', feitas, total, atual: atual ? falas.curto(atual.nome, 46) : '', inicio: s.inicio, acoes: s.acoes };
    }
    return { modo: 'indeterminado', inicio: s.inicio, acoes: s.acoes };
  }

  retrato() {
    return {
      estado: this.estado,
      desde: this.desde,
      sessoes: this.sessoes.size,
      progresso: this.progresso(),
      uso: this.uso,
      agora: Date.now()
    };
  }
}

// Lista de limites de uma leitura de uso; aceita também o formato antigo, só com sessão e semana.
function limitesDe(u) {
  if (!u) return [];
  if (Array.isArray(u.limites) && u.limites.length) return u.limites;
  const l = [];
  if (u.sessao) l.push({ id: 'sessao', nome: 'Sessão', pct: u.sessao.pct, resetEm: u.sessao.resetEm });
  if (u.semana) l.push({ id: 'semana', nome: 'Semana', pct: u.semana.pct, resetEm: u.semana.resetEm });
  return l;
}

function quandoReseta(resetEm) {
  if (!resetEm) return '';
  const min = Math.round((resetEm - Date.now()) / MIN);
  if (min <= 0) return '';
  if (min < 60) return ' A janela reseta em ' + min + ' min.';
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 24) return ' A janela reseta em ' + h + 'h' + (m ? ' ' + m + 'm' : '') + '.';
  return ' Reseta em ' + Math.round(h / 24) + ' dias.';
}

module.exports = { Maquina };
