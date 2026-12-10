'use strict';
// Instalador do painel. Tudo fica na pasta do projeto; nada é copiado para outro lugar.
//   node instalar.js                  mostra a situação e o que cada opção faz
//   node instalar.js --bandeja        compila o ícone da bandeja (agente\bandeja.exe)
//   node instalar.js --inicio         faz o agente iniciar com o Windows (chave Run do seu usuário)
//   node instalar.js --hooks          instala os hooks do Claude Code (com backup do settings.json)
//   node instalar.js --tudo           as três coisas acima
//   node instalar.js --remover        desfaz o início com o Windows e os hooks
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { carregar, PACOTE } = require('./agente/config');
const hooks = require('./agente/hooks');

const RAIZ = __dirname;
const CHAVE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const VALOR = PACOTE.nomeInicio || 'PainelS10';      // o pacote de compartilhar usa "Houston", para nunca mexer na chave de uma instalação de desenvolvimento
const arg = new Set(process.argv.slice(2));
const cfg = carregar();

function csc() {
  const base = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET');
  for (const dir of ['Framework64', 'Framework']) {
    const alvo = path.join(base, dir, 'v4.0.30319', 'csc.exe');
    if (fs.existsSync(alvo)) return alvo;
  }
  return null;
}
function inicioAtivo() {
  try { return execFileSync('reg', ['query', CHAVE, '/v', VALOR], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).indexOf(VALOR) >= 0; } catch (e) { return false; }
}
function bandeja() {
  const comp = csc();
  if (!comp) { console.log('Bandeja: não achei o compilador do .NET (csc.exe). O agente funciona sem o ícone.'); return; }
  const saida = path.join(RAIZ, 'agente', 'bandeja.exe');
  execFileSync(comp, ['/nologo', '/target:winexe', '/optimize+', '/out:' + saida, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', path.join(RAIZ, 'agente', 'bandeja.cs')], { stdio: 'inherit' });
  console.log('Bandeja: compilada em ' + saida);
  // a ponte com o Voicemeeter (mixer) é compilada junto
  const ponte = path.join(RAIZ, 'agente', 'ponte.exe');
  execFileSync(comp, ['/nologo', '/platform:x64', '/optimize+', '/out:' + ponte, path.join(RAIZ, 'agente', 'ponte.cs')], { stdio: 'inherit' });
  console.log('Ponte do Voicemeeter: compilada em ' + ponte);
  // o helper que troca o espaço de trabalho do Resolve pelo menu (automação de interface do Windows)
  const wpf = path.join(path.dirname(comp), 'WPF');
  const menu = path.join(RAIZ, 'agente', 'resolve-menu.exe');
  execFileSync(comp, ['/nologo', '/platform:x64', '/optimize+', '/codepage:65001', '/out:' + menu,
    '/r:' + path.join(wpf, 'UIAutomationClient.dll'), '/r:' + path.join(wpf, 'UIAutomationTypes.dll'), '/r:' + path.join(wpf, 'WindowsBase.dll'),
    path.join(RAIZ, 'agente', 'resolve-menu.cs')], { stdio: 'inherit' });
  console.log('Helper do Resolve: compilado em ' + menu);
  // o helper das teclas de acesso rápido: abre o Resolve ou o Claude, ou traz a janela para a frente
  const abrir = path.join(RAIZ, 'agente', 'abrir-app.exe');
  execFileSync(comp, ['/nologo', '/platform:x64', '/optimize+', '/codepage:65001', '/out:' + abrir, path.join(RAIZ, 'agente', 'abrir-app.cs')], { stdio: 'inherit' });
  console.log('Helper de abrir apps: compilado em ' + abrir);
  // as teclas de mídia do Deck (tocar, faixa, mudo, volume): lista fechada dentro do helper
  const midia = path.join(RAIZ, 'agente', 'midia.exe');
  execFileSync(comp, ['/nologo', '/platform:x64', '/optimize+', '/codepage:65001', '/out:' + midia, path.join(RAIZ, 'agente', 'midia.cs')], { stdio: 'inherit' });
  console.log('Helper de mídia: compilado em ' + midia);
  // e o dos atalhos de teclado das teclas do Deck (lista fechada de teclas; nunca manda nada para a janela do Claude)
  const atalho = path.join(RAIZ, 'agente', 'atalho.exe');
  execFileSync(comp, ['/nologo', '/platform:x64', '/optimize+', '/codepage:65001', '/out:' + atalho, path.join(RAIZ, 'agente', 'atalho.cs')], { stdio: 'inherit' });
  console.log('Helper de atalhos: compilado em ' + atalho);
  // e o que lê o "tocando agora" do Windows (só leitura), com os metadados que já vêm no Windows, sem o SDK
  const agora = path.join(RAIZ, 'agente', 'agora.exe'), meta = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WinMetadata');
  execFileSync(comp, ['/nologo', '/platform:x64', '/optimize+', '/codepage:65001', '/out:' + agora,
    '/r:' + path.join(meta, 'Windows.Media.winmd'), '/r:' + path.join(meta, 'Windows.Foundation.winmd'), '/r:' + path.join(path.dirname(comp), 'System.Runtime.dll'),
    path.join(RAIZ, 'agente', 'agora.cs')], { stdio: 'inherit' });
  console.log('Helper do "tocando agora": compilado em ' + agora);
  // e o que diz há quanto tempo ninguém mexe no PC (para o painel escurecer com o PC parado)
  const ocioso = path.join(RAIZ, 'agente', 'ocioso.exe');
  execFileSync(comp, ['/nologo', '/platform:x64', '/optimize+', '/codepage:65001', '/out:' + ocioso, path.join(RAIZ, 'agente', 'ocioso.cs')], { stdio: 'inherit' });
  console.log('Helper do PC parado: compilado em ' + ocioso);
}
function inicio() {
  const cmd = 'wscript.exe "' + path.join(RAIZ, 'iniciar.vbs') + '"';
  execFileSync('reg', ['add', CHAVE, '/v', VALOR, '/t', 'REG_SZ', '/d', cmd, '/f'], { stdio: 'ignore' });
  console.log('Início com o Windows: ligado (' + CHAVE + '\\' + VALOR + ').');
}
function remover() {
  try { execFileSync('reg', ['delete', CHAVE, '/v', VALOR, '/f'], { stdio: 'ignore' }); console.log('Início com o Windows: desligado.'); } catch (e) { console.log('Início com o Windows: já estava desligado.'); }
  const r = hooks.remover();
  console.log('Hooks: removidos. Backup do settings.json em ' + (r.backup || '(não havia arquivo)'));
}

if (arg.has('--remover')) remover();
else {
  if (arg.has('--bandeja') || arg.has('--tudo')) bandeja();
  if (arg.has('--inicio') || arg.has('--tudo')) inicio();
  if (arg.has('--hooks') || arg.has('--tudo')) {
    const r = hooks.instalar(cfg.porta);
    console.log('Hooks: instalados em ' + r.arquivo + '. Backup em ' + (r.backup || '(arquivo novo)'));
  }
}

const h = hooks.estado(cfg.porta);
console.log('\nSituação');
console.log('  Ícone da bandeja:     ' + (fs.existsSync(path.join(RAIZ, 'agente', 'bandeja.exe')) ? 'compilado' : 'não compilado  (node instalar.js --bandeja)'));
console.log('  Início com o Windows: ' + (inicioAtivo() ? 'ligado' : 'desligado      (node instalar.js --inicio)'));
console.log('  Hooks do Claude Code: ' + (h.erro ? 'erro: ' + h.erro : h.instalado ? 'instalados' : 'não instalados (node instalar.js --hooks)') + (h.outros ? '  · outros hooks seus preservados: ' + h.outros : ''));
console.log('  Para ligar o agente agora: dê dois cliques em iniciar.vbs, ou rode "npm start" para ver o log.');
console.log('  Controle: http://127.0.0.1:' + cfg.porta + '/admin');
