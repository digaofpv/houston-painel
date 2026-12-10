'use strict';
// Agente do painel: um processo leve que fica em segundo plano no PC.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { carregar, pastaQuadros, log } = require('./config');
const { Maquina } = require('./estado');
const { Uso } = require('./uso');
const { Mascote } = require('./mascote');
const { Pc } = require('./pc');
const { Mixer } = require('./mixer');
const { Resolve } = require('./resolve');
const { Apps } = require('./apps');
const { Midia } = require('./midia');
const { Atalho } = require('./atalho');
const { Deck } = require('./deck');
const { Clima } = require('./clima');
const { Agora } = require('./agora');
const { Ocioso } = require('./ocioso');
const { Servidor, enderecos } = require('./servidor');

async function principal() {
  const cfg = carregar();
  const maquina = new Maquina(cfg);
  const uso = new Uso(cfg);
  const mascote = new Mascote();
  const pc = new Pc(cfg);
  const mixer = new Mixer();
  const resolve = new Resolve();
  const apps = new Apps();
  const midia = new Midia();
  const deck = new Deck(resolve, apps, midia, { privado: () => !!cfg.privacidade, pastaQuadros: () => pastaQuadros(cfg), atalho: new Atalho() });
  const servidor = new Servidor(cfg, maquina, uso, mascote, pc, mixer, resolve, apps, deck, { clima: new Clima(cfg), agora: new Agora(), midia, ocioso: new Ocioso(cfg) });

  try { await servidor.ouvir(); }
  catch (e) {
    if (e.code === 'EADDRINUSE') { log('porta ' + cfg.porta + ' em uso: o agente já está rodando. Saindo.'); process.exit(0); }
    throw e;
  }
  mascote.iniciar();
  uso.on('uso', u => maquina.definirUso(u));
  uso.iniciar();

  log(cfg.nome + ' no ar na porta ' + cfg.porta + '. Controle: http://127.0.0.1:' + cfg.porta + '/admin');
  for (const e of enderecos(cfg.porta)) log('endereço para o celular (' + e.rede + '): ' + e.url);

  const exe = path.join(__dirname, 'bandeja.exe');
  if (process.platform === 'win32' && !process.argv.includes('--sem-bandeja')) {
    if (!fs.existsSync(exe)) log('bandeja: ícone ainda não compilado (node instalar.js --bandeja). O agente segue sem ele.');
    else {
      try {
        const b = spawn(exe, [String(cfg.porta), cfg.nome, String(process.pid)], { stdio: 'ignore', windowsHide: true });
        b.on('error', e => log('bandeja: não abriu', e.message));
        process.on('exit', () => { try { b.kill(); } catch (e) { /* já fechou */ } });
      } catch (e) { log('bandeja: não abriu', e.message); }
    }
  }
}

process.on('uncaughtException', e => log('erro não tratado', e && e.stack || String(e)));
process.on('unhandledRejection', e => log('promessa rejeitada', e && e.stack || String(e)));
principal().catch(e => { log('falha ao iniciar', e && e.stack || String(e)); process.exit(1); });
