'use strict';
// Conferência usada pelo empacotar.js e pelo publicar.js antes de qualquer coisa sair deste PC:
//  - dados pessoais: a lista de dados\proibidos.txt (uma expressão por linha; # comenta). O arquivo fica só neste PC,
//    fora do repositório e do pacote, para os nomes que ele protege não aparecerem em lugar nenhum;
//  - segredos: padrões de tokens e chaves;
//  - arquivos que nunca podem sair: dados\, .exe (menos o Node portátil do pacote), .zip, node_modules\, o login da conta.
const fs = require('fs');
const path = require('path');

const ARQ_LISTA = path.join(__dirname, 'dados', 'proibidos.txt');
const SEGREDOS = /sk-ant-[A-Za-z0-9_-]{10,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|"(access|refresh)_token"\s*:\s*"[A-Za-z0-9._-]{10,}"|Bearer [A-Za-z0-9._-]{20,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}/;
const TEXTO = /\.(js|cs|lua|html|css|json|md|vbs|cmd|webmanifest|txt|gitignore|gitattributes)$|^(CREDITS|LICENSE)$/i;

// A lista de dados pessoais, ou null se o arquivo não existe (num PC que não é o do dono não há o que proteger).
function proibidos() {
  let txt;
  try { txt = fs.readFileSync(ARQ_LISTA, 'utf8'); } catch (e) { return null; }
  const partes = txt.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  return partes.length ? new RegExp(partes.join('|'), 'i') : null;
}
function todos(dir) {
  const l = [];
  for (const n of fs.readdirSync(dir)) { const p = path.join(dir, n); if (fs.statSync(p).isDirectory()) { if (n !== '.git') l.push(...todos(p)); } else l.push(p); }
  return l;
}
function lerTexto(f) {
  const b = fs.readFileSync(f);
  return b[0] === 0xFF && b[1] === 0xFE ? b.slice(2).toString('utf16le') : b.toString('utf8');
}
// Procura tudo isso numa pasta montada. opc.permitirExe: caminhos (relativos) de .exe que podem estar lá (o Node do pacote);
// opc.semConta: o login da conta não pode estar. Devolve a lista do que achou (vazia = pode sair).
function conferir(dir, opc) {
  opc = opc || {};
  const lista = proibidos(), achados = [];
  for (const f of todos(dir)) {
    const rel = path.relative(dir, f), nome = path.basename(f);
    if (/(^|[\\/])dados([\\/]|$)/i.test(rel)) achados.push(rel + '  (a pasta dados nunca sai)');
    if (/\.exe$/i.test(nome) && (opc.permitirExe || []).indexOf(rel) < 0) achados.push(rel + '  (programa compilado)');
    if (/\.zip$/i.test(nome)) achados.push(rel + '  (zip)');
    if (opc.semConta && nome === 'uso-conta.js') achados.push(rel + '  (o login da conta)');
    if (/(^|[\\/])node_modules([\\/]|$)/.test(rel) && !opc.permitirModulos) achados.push(rel + '  (dependência instalada)');
    if (!TEXTO.test(nome) || /(^|[\\/])node_modules[\\/]/.test(rel) || /node[\\/]LICENSE$/.test(rel)) continue;
    lerTexto(f).split(/\r?\n/).forEach((l, i) => {
      if (lista && lista.test(l)) achados.push(rel + ':' + (i + 1) + '  dado pessoal: ' + l.trim().slice(0, 100));
      if (SEGREDOS.test(l)) achados.push(rel + ':' + (i + 1) + '  parece um segredo: ' + l.trim().slice(0, 60));
    });
  }
  return { achados, temLista: !!lista };
}

module.exports = { conferir, proibidos, todos, ARQ_LISTA, SEGREDOS };
