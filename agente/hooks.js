'use strict';
// Instala e remove os hooks do Claude Code em %USERPROFILE%\.claude\settings.json.
// Nunca apaga hooks que já existem: só acrescenta os nossos (marcados com "painel-s10")
// e guarda um backup do arquivo antes de cada alteração.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { DADOS, log } = require('./config');

const MARCA = 'painel-s10';
const ARQ = process.env.PAINEL_S10_SETTINGS || path.join(os.homedir(), '.claude', 'settings.json');   // a variável serve só para os testes
// SessionStart só aceita hook do tipo "command"; os outros usam HTTP direto, sem abrir processo.
const HTTP = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Notification', 'Stop', 'StopFailure', 'SessionEnd'];
const COMANDO = ['SessionStart'];

function url(porta) { return 'http://127.0.0.1:' + porta + '/hook/' + MARCA; }
function nosso(grupo) {
  return grupo && Array.isArray(grupo.hooks) && grupo.hooks.some(h => String(h.url || h.command || '').indexOf('/hook/' + MARCA) >= 0);
}
function ler() {
  let txt;
  try { txt = fs.readFileSync(ARQ, 'utf8'); } catch (e) { return {}; }
  txt = txt.replace(/^﻿/, '');
  if (!txt.trim()) return {};
  return JSON.parse(txt);   // se o arquivo estiver inválido, o erro sobe e nada é alterado
}
function backup() {
  if (!fs.existsSync(ARQ)) return null;
  const dir = path.join(DADOS, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, 'settings-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  fs.copyFileSync(ARQ, dest);
  return dest;
}
function gravar(cfg) {
  fs.mkdirSync(path.dirname(ARQ), { recursive: true });
  const tmp = ARQ + '.painel-s10.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, ARQ);
}
function limpar(cfg) {
  if (!cfg.hooks || typeof cfg.hooks !== 'object') return;
  for (const ev of Object.keys(cfg.hooks)) {
    if (!Array.isArray(cfg.hooks[ev])) continue;
    cfg.hooks[ev] = cfg.hooks[ev].filter(g => !nosso(g));
    if (!cfg.hooks[ev].length) delete cfg.hooks[ev];
  }
  if (!Object.keys(cfg.hooks).length) delete cfg.hooks;
}

function estado(porta) {
  let cfg;
  try { cfg = ler(); } catch (e) { return { instalado: false, erro: 'settings.json inválido: ' + e.message, arquivo: ARQ }; }
  const hooks = cfg.hooks || {};
  const eventos = [...HTTP, ...COMANDO].filter(ev => Array.isArray(hooks[ev]) && hooks[ev].some(g => nosso(g) && JSON.stringify(g).indexOf(':' + porta + '/') >= 0));
  const outros = Object.keys(hooks).reduce((n, ev) => n + (Array.isArray(hooks[ev]) ? hooks[ev].filter(g => !nosso(g)).length : 0), 0);
  return { instalado: eventos.length === HTTP.length + COMANDO.length, eventos: eventos.length, total: HTTP.length + COMANDO.length, outros, arquivo: ARQ };
}

function instalar(porta) {
  const cfg = ler();
  const copia = backup();
  limpar(cfg);
  cfg.hooks = cfg.hooks || {};
  for (const ev of HTTP) {
    (cfg.hooks[ev] = cfg.hooks[ev] || []).push({ hooks: [{ type: 'http', url: url(porta), timeout: 2 }] });
  }
  for (const ev of COMANDO) {
    (cfg.hooks[ev] = cfg.hooks[ev] || []).push({
      hooks: [{ type: 'command', command: 'curl.exe -s -m 2 -o NUL -X POST -H "Content-Type: application/json" --data-binary "@-" ' + url(porta), timeout: 4 }]
    });
  }
  gravar(cfg);
  log('hooks instalados em', ARQ, 'backup', copia || '(arquivo novo)');
  return { backup: copia, arquivo: ARQ };
}

function remover() {
  const cfg = ler();
  const copia = backup();
  limpar(cfg);
  gravar(cfg);
  log('hooks removidos de', ARQ, 'backup', copia || '');
  return { backup: copia, arquivo: ARQ };
}

module.exports = { estado, instalar, remover, ARQ, MARCA };
