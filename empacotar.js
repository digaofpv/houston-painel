'use strict';
// Monta o pacote de compartilhar do Houston (instalador de dois cliques) a partir desta pasta.
//   node empacotar.js [--saida <pasta de trabalho>] [--zip <arquivo.zip>]
// Padrão: monta em tmp\pacote\Houston-instalador-AAAA-MM-DD, na pasta acima da do projeto, e grava o zip em compartilhar\.
// Leva: o código do agente e do painel (sem os .exe: o instalador compila na máquina de quem instala), a pasta mascote
// só com o LEIA-ME e as pastas vazias, as dependências, o Node portátil e os arquivos de pacote\ (instalador, LEIA-ME).
// Nunca leva: dados\ (pareamentos, conta, ajustes, Deck, fontes, quadros, registro), README.md, compartilhar\, previas\,
// as prévias do painel, o teste automático. No fim roda a conferência (conferencia.js): dados pessoais da lista de
// dados\proibidos.txt, segredos e arquivos que não podem sair; se achar algo, não grava o zip.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { conferir } = require('./conferencia');

const RAIZ = __dirname;
const argv = process.argv.slice(2);
function opcao(n) { const i = argv.indexOf(n); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null; }
const hoje = new Date(), dia = hoje.getFullYear() + '-' + String(hoje.getMonth() + 1).padStart(2, '0') + '-' + String(hoje.getDate()).padStart(2, '0');
const NOME = 'Houston-instalador-' + dia;
const SAIDA = path.resolve(opcao('--saida') || path.join(path.dirname(RAIZ), 'tmp', 'pacote', NOME));
const ZIP = path.resolve(opcao('--zip') || path.join(RAIZ, 'compartilhar', NOME + '.zip'));
const ARQ = path.join(SAIDA, 'arquivos');

function copiar(de, para, filtro) {
  const st = fs.statSync(de);
  if (st.isDirectory()) {
    fs.mkdirSync(para, { recursive: true });
    for (const n of fs.readdirSync(de)) { const d = path.join(de, n); if (!filtro || filtro(d, n)) copiar(d, path.join(para, n), filtro); }
  } else fs.copyFileSync(de, para);
}
function todos(dir) { const l = []; for (const n of fs.readdirSync(dir)) { const p = path.join(dir, n); if (fs.statSync(p).isDirectory()) l.push(...todos(p)); else l.push(p); } return l; }

if (fs.existsSync(SAIDA)) fs.rmSync(SAIDA, { recursive: true, force: true });
fs.mkdirSync(ARQ, { recursive: true });

// código do agente: .js (menos o teste), .cs, .lua e a tabela de preços; nada de .exe
copiar(path.join(RAIZ, 'agente'), path.join(ARQ, 'agente'), (p, n) => /\.(js|cs|lua|json)$/i.test(n) && n !== 'teste.js' && n !== 'uso-conta.js');
// painel: os arquivos da raiz (sem as pastas de prévia)
copiar(path.join(RAIZ, 'painel'), path.join(ARQ, 'painel'), (p, n) => fs.statSync(p).isFile());
// mascote: só o LEIA-ME e uma pasta vazia por estado (a arte de quem instala entra depois)
fs.mkdirSync(path.join(ARQ, 'mascote'), { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'mascote', 'LEIA-ME.md'), path.join(ARQ, 'mascote', 'LEIA-ME.md'));
for (const e of require('./agente/config').ESTADOS) fs.mkdirSync(path.join(ARQ, 'mascote', e), { recursive: true });
// dependências e arquivos da raiz
copiar(path.join(RAIZ, 'node_modules'), path.join(ARQ, 'node_modules'));
for (const n of ['instalar.js', 'iniciar.vbs', 'abrir-controle.vbs', 'houston.ico', 'package.json', 'package-lock.json', 'CREDITS']) fs.copyFileSync(path.join(RAIZ, n), path.join(ARQ, n));
// o instalador
fs.copyFileSync(path.join(RAIZ, 'pacote', 'instalador.js'), path.join(ARQ, 'instalador.js'));
fs.copyFileSync(path.join(RAIZ, 'pacote', 'Desinstalar Houston.cmd'), path.join(ARQ, 'Desinstalar Houston.cmd'));
fs.copyFileSync(path.join(RAIZ, 'pacote', 'Instalar Houston.cmd'), path.join(SAIDA, 'Instalar Houston.cmd'));
fs.copyFileSync(path.join(RAIZ, 'pacote', 'LEIA-ME.md'), path.join(SAIDA, 'LEIA-ME.md'));
// a marca de "versão do pacote": sem o login da conta e com a chave de início própria
fs.writeFileSync(path.join(ARQ, 'pacote.json'), JSON.stringify({ versao: dia, conta: false, nomeInicio: 'Houston' }, null, 2));
// o Node portátil e a licença dele
fs.mkdirSync(path.join(ARQ, 'node'), { recursive: true });
fs.copyFileSync(process.execPath, path.join(ARQ, 'node', 'node.exe'));
const licNode = path.join(path.dirname(process.execPath), 'LICENSE');
if (fs.existsSync(licNode)) fs.copyFileSync(licNode, path.join(ARQ, 'node', 'LICENSE'));
fs.appendFileSync(path.join(ARQ, 'CREDITS'), '\n\nNode.js ' + process.version + '\n' + '-'.repeat(13 + process.version.length) + '\nO Node.js vai junto, sem mudanças, em node\\node.exe. Licença em node\\LICENSE (MIT, com as licenças das bibliotecas que ele inclui).\n');

// conferência: nada que identifique o dono ou este PC, nenhum segredo, nada que não deveria estar no pacote
const conf = conferir(SAIDA, { permitirExe: [path.join('arquivos', 'node', 'node.exe')], permitirModulos: true, semConta: true });
if (!conf.temLista) console.log('Aviso: sem a lista de dados pessoais (dados\\proibidos.txt); só segredos e arquivos foram conferidos.');
if (conf.achados.length) { console.log('PARADO: o pacote tem coisas que não podem sair deste PC:\n  ' + conf.achados.join('\n  ')); process.exit(2); }

// o zip
fs.mkdirSync(path.dirname(ZIP), { recursive: true });
if (fs.existsSync(ZIP)) fs.unlinkSync(ZIP);
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Compress-Archive -LiteralPath $env:H_DE -DestinationPath $env:H_ZIP -CompressionLevel Optimal'],
  { env: Object.assign({}, process.env, { H_DE: SAIDA, H_ZIP: ZIP }), stdio: 'inherit' });
const arqs = todos(SAIDA);
console.log('Pacote montado em ' + SAIDA + ' (' + arqs.length + ' arquivos, ' + (arqs.reduce((t, f) => t + fs.statSync(f).size, 0) / 1048576).toFixed(1) + ' MB)');
console.log('Zip: ' + ZIP + ' (' + (fs.statSync(ZIP).size / 1048576).toFixed(1) + ' MB). Conferência de dados pessoais: nada encontrado.');
