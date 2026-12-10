'use strict';
// Instalador e desinstalador do Houston (pacote de compartilhar). Roda com o Node portátil que vem no pacote.
//   node instalador.js instalar    [--pasta <p>] [--porta <n>] [--sim] [--sem-firewall] [--sem-inicio] [--sem-hooks]
//                                  [--sem-atalhos] [--atalhos-em <pasta>] [--nao-ligar] [--nao-abrir]
//   node instalador.js desinstalar [--sim] [--apagar-dados | --manter-dados]
// --sim aceita as respostas padrão sem perguntar; as opções --sem-* respondem "não" a cada pergunta.
// --atalhos-em põe os atalhos numa pasta qualquer em vez da área de trabalho e do menu Iniciar (para testar).
// O que o instalador fez fica em dados\instalacao.json, e o desinstalador desfaz só isso.
// Saída do desinstalar: 0 = feito e a pasta fica; 3 = apagar a pasta inteira; 4 = apagar tudo menos dados (o .cmd termina o serviço).
const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');
const { execFileSync, spawn } = require('child_process');

const AQUI = __dirname;
const NOME = 'Houston';
const REGRA = 'Houston (painel)';
const CHAVE_RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const HELPERS = ['bandeja', 'ponte', 'resolve-menu', 'abrir-app', 'midia', 'atalho', 'agora', 'ocioso'];

const argv = process.argv.slice(2), modo = argv[0];
function opcao(n) { const i = argv.indexOf(n); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null; }
const tem = n => argv.indexOf(n) >= 0;
const SIM = tem('--sim');

let rl = null;
function perguntar(texto, padrao) {
  if (SIM) { console.log(texto + ' ' + padrao); return Promise.resolve(padrao); }
  if (!rl) rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(r => rl.question(texto + ' ', resp => r(String(resp || '').trim() || padrao)));
}
async function simNao(texto, padrao, desligado) {
  if (desligado) { console.log(texto + ' N (pela opção)'); return false; }
  const r = await perguntar(texto + ' (S/N) [' + (padrao ? 'S' : 'N') + ']:', padrao ? 'S' : 'N');
  return /^s/i.test(r);
}
const espera = ms => new Promise(r => setTimeout(r, ms));
function lerJson(arq, padrao) { try { return JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (e) { return padrao; } }
function gravarJson(arq, obj) { fs.mkdirSync(path.dirname(arq), { recursive: true }); fs.writeFileSync(arq, JSON.stringify(obj, null, 2), 'utf8'); }

async function agenteNoAr(porta) {
  try { const r = await fetch('http://127.0.0.1:' + porta + '/api/admin/estado', { signal: AbortSignal.timeout(1500) }); return r.ok; } catch (e) { return false; }
}
async function pararAgente(porta) {
  if (!(await agenteNoAr(porta))) return false;
  try { await fetch('http://127.0.0.1:' + porta + '/api/admin/sair', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-painel': '1' }, body: '{}', signal: AbortSignal.timeout(3000) }); } catch (e) { /* já caiu */ }
  for (let i = 0; i < 20 && await agenteNoAr(porta); i++) await espera(300);
  await espera(800);      // a bandeja e os helpers saem logo depois do agente
  return true;
}
// Roda um PowerShell curto, passando os valores por variáveis de ambiente (nada de aspas dentro do comando).
function powershell(script, env) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { encoding: 'utf8', env: Object.assign({}, process.env, env || {}), stdio: ['ignore', 'pipe', 'pipe'] });
}
// netsh como administrador: o Windows mostra o pedido de permissão; volta true se a regra existe no fim
function firewall(criar, nodeExe, porta) {
  const cmds = ['netsh advfirewall firewall delete rule name="' + REGRA + '"'];
  if (criar) cmds.push('netsh advfirewall firewall add rule name="' + REGRA + '" dir=in action=allow program="' + nodeExe + '" protocol=TCP localport=' + porta +
    ' remoteip=LocalSubnet profile=private,public enable=yes description="Houston: o celular pareado fala com o agente. So TCP ' + porta + ' e so da rede local."');
  try {
    powershell("Start-Process -FilePath cmd.exe -ArgumentList ('/c ' + $env:H_CMDS) -Verb RunAs -WindowStyle Hidden -Wait", { H_CMDS: cmds.join(' & ') });
  } catch (e) { return null; }      // pedido de administrador recusado
  try { return execFileSync('netsh', ['advfirewall', 'firewall', 'show', 'rule', 'name=' + REGRA], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).indexOf(REGRA) >= 0; }
  catch (e) { return false; }
}
function criarAtalho(lnk, alvo, args, pastaTrabalho, icone, descricao) {
  fs.mkdirSync(path.dirname(lnk), { recursive: true });
  powershell('$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:H_LNK); $s.TargetPath = $env:H_ALVO; $s.Arguments = $env:H_ARGS; $s.WorkingDirectory = $env:H_DIR; $s.IconLocation = $env:H_ICO; $s.Description = $env:H_DESC; $s.Save()',
    { H_LNK: lnk, H_ALVO: alvo, H_ARGS: args, H_DIR: pastaTrabalho, H_ICO: icone, H_DESC: descricao });
  return fs.existsSync(lnk);
}
function pastasDoWindows() {
  const saida = powershell("[Environment]::GetFolderPath('Desktop'); [Environment]::GetFolderPath('Programs')").split(/\r?\n/).filter(Boolean);
  return { area: saida[0], menu: saida[1] };
}
function abrirNoNavegador(url) { spawn('cmd.exe', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); }

/* ---------------- instalar ---------------- */
async function instalar() {
  console.log('\n ' + NOME + ' - painel do Claude Code num celular Android');
  console.log(' ===================================================\n');
  if (process.platform !== 'win32') { console.log(' Este instalador é só para Windows.'); return 1; }
  const padrao = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), NOME);
  let destino = opcao('--pasta') || await perguntar(' Pasta de instalação [' + padrao + ']:', padrao);
  destino = path.resolve(destino.replace(/^"(.*)"$/, '$1'));
  const rel = path.relative(AQUI, destino);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) { console.log(' Escolha uma pasta fora da pasta do instalador.'); return 1; }
  const arqCfg = path.join(destino, 'dados', 'config.json'), cfgAntes = lerJson(arqCfg, null);
  const portaPedida = opcao('--porta'), porta = Number(portaPedida || (cfgAntes && cfgAntes.porta) || 4810);
  if (!Number.isInteger(porta) || porta < 1024 || porta > 65535) { console.log(' Porta inválida: ' + portaPedida); return 1; }
  const instAntes = lerJson(path.join(destino, 'dados', 'instalacao.json'), null);
  if (instAntes) console.log(' Já instalado nesta pasta: vou atualizar os arquivos e manter os seus dados.');

  // atualização: o agente desta pasta precisa estar desligado para os arquivos serem trocados
  if (await pararAgente(porta)) console.log(' Agente desligado para a atualização.');

  process.stdout.write(' Copiando os arquivos... ');
  fs.mkdirSync(destino, { recursive: true });
  for (const nome of fs.readdirSync(AQUI)) fs.cpSync(path.join(AQUI, nome), path.join(destino, nome), { recursive: true, force: true });
  if (!cfgAntes || portaPedida) gravarJson(arqCfg, Object.assign({}, cfgAntes || {}, { porta }));
  console.log('ok');

  process.stdout.write(' Compilando os helpers com o compilador que já vem no Windows... ');
  const nodeExe = path.join(destino, 'node', 'node.exe');
  try { execFileSync(nodeExe, [path.join(destino, 'instalar.js'), '--bandeja'], { cwd: destino, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { /* conta abaixo */ }
  const feitos = HELPERS.filter(h => fs.existsSync(path.join(destino, 'agente', h + '.exe')));
  console.log(feitos.length === HELPERS.length ? 'ok (' + feitos.length + ' de ' + HELPERS.length + ')' : 'faltaram ' + HELPERS.filter(h => feitos.indexOf(h) < 0).join(', ') + ' (o resto do painel funciona)');

  const inst = { versao: (lerJson(path.join(destino, 'pacote.json'), {}) || {}).versao || '', em: new Date().toISOString(), pasta: destino, porta, firewall: false, inicio: false, hooks: false, atalhos: [] };
  if (instAntes) { inst.firewall = !!instAntes.firewall; inst.inicio = !!instAntes.inicio; inst.hooks = !!instAntes.hooks; inst.atalhos = Array.isArray(instAntes.atalhos) ? instAntes.atalhos : []; }

  console.log('');
  if (await simNao(' Liberar o painel no firewall? Só a porta ' + porta + ' e só para a rede da sua casa.\n O Windows vai pedir permissão de administrador.', true, tem('--sem-firewall'))) {
    const r = firewall(true, nodeExe, porta);
    if (r) { inst.firewall = true; console.log(' Regra "' + REGRA + '" criada.'); }
    else console.log(' A regra não foi criada (permissão recusada?). Na primeira vez que o agente ligar, o Windows pergunta: marque "redes privadas".');
  }
  if (await simNao(' Ligar o painel quando o Windows iniciar?', true, tem('--sem-inicio'))) {
    execFileSync(nodeExe, [path.join(destino, 'instalar.js'), '--inicio'], { cwd: destino, stdio: 'ignore' });
    inst.inicio = true; console.log(' Início com o Windows ligado.');
  }
  if (await simNao(' Instalar os hooks do Claude Code (o painel acompanha o que o Claude faz)?\n Seus outros hooks são preservados e o arquivo atual ganha um backup.', true, tem('--sem-hooks'))) {
    execFileSync(nodeExe, [path.join(destino, 'instalar.js'), '--hooks'], { cwd: destino, stdio: 'ignore' });
    inst.hooks = true; console.log(' Hooks instalados. Valem para as próximas sessões do Claude Code.');
  }

  if (!tem('--sem-atalhos')) {
    const onde = opcao('--atalhos-em'), p = onde ? { area: onde, menu: onde } : pastasDoWindows();
    const wscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe'), ico = path.join(destino, 'houston.ico');
    const lista = [
      [path.join(p.area, NOME + '.lnk'), wscript, '"' + path.join(destino, 'abrir-controle.vbs') + '"', 'Liga o painel (se estiver desligado) e abre o controle'],
      [path.join(p.menu, NOME, NOME + '.lnk'), wscript, '"' + path.join(destino, 'abrir-controle.vbs') + '"', 'Liga o painel (se estiver desligado) e abre o controle'],
      [path.join(p.menu, NOME, 'Desinstalar ' + NOME + '.lnk'), path.join(destino, 'Desinstalar Houston.cmd'), '', 'Desinstala o painel']
    ];
    for (const [lnk, alvo, args, desc] of lista) {
      try { if (criarAtalho(lnk, alvo, args, destino, ico, desc) && inst.atalhos.indexOf(lnk) < 0) inst.atalhos.push(lnk); } catch (e) { console.log(' Não consegui criar o atalho ' + lnk); }
    }
    console.log('\n Atalho "' + NOME + '" criado' + (onde ? ' em ' + onde : ' na área de trabalho e no menu Iniciar') + '.');
  }
  gravarJson(path.join(destino, 'dados', 'instalacao.json'), inst);

  if (!tem('--nao-ligar')) {
    process.stdout.write(' Ligando o agente... ');
    spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe'), [path.join(destino, 'iniciar.vbs')], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    let ok = false;
    for (let i = 0; i < 40 && !ok; i++) { await espera(500); ok = await agenteNoAr(porta); }
    console.log(ok ? 'ok' : 'não respondeu: veja ' + path.join(destino, 'dados', 'agente.log'));
    if (ok && !tem('--nao-abrir')) abrirNoNavegador('http://127.0.0.1:' + porta + '/admin');
  }
  console.log('\n Pronto. No controle (http://127.0.0.1:' + porta + '/admin) está o QR para parear o celular.');
  console.log(' Para desinstalar: "Desinstalar ' + NOME + '" no menu Iniciar, ou o arquivo de mesmo nome em ' + destino + '.');
  return 0;
}

/* ---------------- desinstalar ---------------- */
async function desinstalar() {
  console.log('\n Desinstalar o ' + NOME + '\n');
  const inst = lerJson(path.join(AQUI, 'dados', 'instalacao.json'), {}) || {}, cfg = lerJson(path.join(AQUI, 'dados', 'config.json'), {}) || {};
  const porta = Number(inst.porta || cfg.porta || 4810);
  if (!SIM && !/^s/i.test(await perguntar(' Desinstalar o ' + NOME + ' desta pasta (' + AQUI + ')? (S/N) [N]:', 'N'))) { console.log(' Nada foi mudado.'); return 1; }
  if (await pararAgente(porta)) console.log(' Agente desligado.');
  const pacote = lerJson(path.join(AQUI, 'pacote.json'), {}) || {}, valor = pacote.nomeInicio || NOME;
  if (inst.inicio) {
    try { execFileSync('reg', ['delete', CHAVE_RUN, '/v', valor, '/f'], { stdio: 'ignore' }); console.log(' Início com o Windows: desligado.'); } catch (e) { console.log(' Início com o Windows: já estava desligado.'); }
  }
  if (inst.hooks) {
    try { const r = require(path.join(AQUI, 'agente', 'hooks')).remover(); console.log(' Hooks do Claude Code: removidos (backup em ' + (r.backup || 'nenhum') + ').'); } catch (e) { console.log(' Hooks: não consegui remover (' + e.message + ').'); }
  }
  for (const lnk of inst.atalhos || []) { try { fs.unlinkSync(lnk); } catch (e) { /* já não existia */ } }
  for (const lnk of inst.atalhos || []) { const d = path.dirname(lnk); if (path.basename(d) === NOME) { try { fs.rmdirSync(d); } catch (e) { /* tem outra coisa dentro */ } } }
  if ((inst.atalhos || []).length) console.log(' Atalhos: apagados.');
  if (inst.firewall) {
    const r = firewall(false, '', porta);
    console.log(r === false ? ' Regra do firewall: apagada.' : r === null ? ' Regra do firewall: não apagada (permissão recusada). Apague "' + REGRA + '" no Firewall do Windows.' : ' Regra do firewall: ainda existe; apague "' + REGRA + '" no Firewall do Windows.');
  }
  inst.desinstalado = new Date().toISOString();
  try { gravarJson(path.join(AQUI, 'dados', 'instalacao.json'), inst); } catch (e) { /* a pasta vai embora mesmo */ }
  const apagarDados = tem('--apagar-dados') ? true : tem('--manter-dados') ? false : await simNao(' Apagar também os seus dados (pareamentos e ajustes)?', false, false);
  if (rl) rl.close();
  if (apagarDados) return 3;
  // apaga o programa e deixa a pasta dados; o node e este .cmd saem pelo próprio .cmd, depois que o Node fechar
  for (const nome of fs.readdirSync(AQUI)) {
    if (['dados', 'node', 'Desinstalar Houston.cmd'].indexOf(nome) >= 0) continue;
    try { fs.rmSync(path.join(AQUI, nome), { recursive: true, force: true }); } catch (e) { /* fica */ }
  }
  console.log(' Os seus dados ficaram em ' + path.join(AQUI, 'dados') + '.');
  return 4;
}

(modo === 'instalar' ? instalar() : modo === 'desinstalar' ? desinstalar() : Promise.resolve(console.log('uso: node instalador.js instalar|desinstalar [opções]') || 1))
  .then(c => { if (rl) rl.close(); process.exitCode = c; })
  .catch(e => { if (rl) rl.close(); console.log('\n Falhou: ' + (e && e.message || e)); process.exitCode = 1; });
