'use strict';
// Fontes próprias: arquivos de fonte que o dono do painel põe em dados\fontes\ e escolhe no controle (Ajustes → Fontes do painel),
// para os títulos, os textos e os números. O painel baixa a fonte escolhida pelo endereço /fontes/<nome>. Só arquivos dessa
// pasta, com nome simples e extensão de fonte, até 8 MB; nada é baixado da internet.
const fs = require('fs');
const path = require('path');
const { DADOS } = require('./config');

const PASTA = path.join(DADOS, 'fontes');
const RE_NOME = /^[A-Za-z0-9À-ÿ][A-Za-z0-9À-ÿ _.()+,'-]{0,79}\.(woff2|woff|ttf|otf)$/i;
const MAX_BYTES = 8 * 1024 * 1024, MAX_LISTA = 60;
const USOS = { titulo: 'Títulos e números grandes', texto: 'Textos', mono: 'Etiquetas e números pequenos' };

function nomeValido(n) { return typeof n === 'string' && RE_NOME.test(n) && n.indexOf('..') < 0; }
// As fontes da pasta: nomes dos arquivos que servem (os outros são ignorados).
function listar(pasta) {
  pasta = pasta || PASTA;
  let l = [];
  try { l = fs.readdirSync(pasta, { withFileTypes: true }).filter(d => d.isFile() && nomeValido(d.name)).map(d => d.name); } catch (e) { return []; }
  return l.filter(n => { try { return fs.statSync(path.join(pasta, n)).size <= MAX_BYTES; } catch (e) { return false; } })
    .sort((a, b) => a.localeCompare(b, 'pt', { numeric: true })).slice(0, MAX_LISTA);
}
// /fontes/<nome> -> o arquivo, só se o nome tem a forma certa e o arquivo está na lista
function arquivo(caminho, pasta) {
  pasta = pasta || PASTA;
  const m = /^\/fontes\/([^/]+)$/.exec(String(caminho || ''));
  if (!m) return '';
  let n; try { n = decodeURIComponent(m[1]); } catch (e) { return ''; }
  if (!nomeValido(n) || listar(pasta).indexOf(n) < 0) return '';
  return path.join(pasta, n);
}
// O que o painel recebe: para cada uso, o endereço da fonte escolhida, ou '' (a fonte padrão do painel)
function paraPainel(cfg, pasta) {
  const l = listar(pasta), r = {};
  for (const u of Object.keys(USOS)) { const n = cfg['fonte' + u.charAt(0).toUpperCase() + u.slice(1)]; r[u] = n && l.indexOf(n) >= 0 ? '/fontes/' + encodeURIComponent(n) : ''; }
  return r;
}

module.exports = { PASTA, USOS, nomeValido, listar, arquivo, paraPainel };
