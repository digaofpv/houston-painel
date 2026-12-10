'use strict';
// Estimativa de quanto o uso custaria na API, a partir da tabela em precos.json.
// É só uma conta: quem usa assinatura não é cobrado por token.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ARQ = path.join(__dirname, 'precos.json');

function carregar() {
  const txt = fs.readFileSync(ARQ, 'utf8');
  const t = JSON.parse(txt);
  // os ids mais longos primeiro, para "claude-opus-5-5" não cair em "claude-opus-5"
  t.modelos = (t.modelos || []).slice().sort((a, b) => b.id.length - a.id.length);
  t.marca = crypto.createHash('sha1').update(txt).digest('hex').slice(0, 12);
  return t;
}

function precoDe(tabela, modelo) {
  const m = String(modelo || '').toLowerCase();
  return tabela.modelos.find(p => m === p.id || m.indexOf(p.id + '-') === 0 || m.indexOf(p.id + '[') === 0 || m.indexOf(p.id + '@') === 0) || null;
}

// Custo em dólares de uma resposta, pelo bloco "usage" do log. Devolve null se o modelo não está na tabela.
function custo(tabela, modelo, u) {
  const p = precoDe(tabela, modelo);
  if (!p || !u) return null;
  const cc = u.cache_creation || {};
  const escrita = u.cache_creation_input_tokens || 0;
  const e1h = cc.ephemeral_1h_input_tokens || 0;
  const e5m = cc.ephemeral_5m_input_tokens !== undefined ? cc.ephemeral_5m_input_tokens : Math.max(0, escrita - e1h);
  const leitura = p.leitura !== undefined ? p.leitura : p.entrada * tabela.leituraPadrao;
  let usd = ((u.input_tokens || 0) * p.entrada + (u.output_tokens || 0) * p.saida +
    e5m * p.entrada * tabela.escrita5m + e1h * p.entrada * tabela.escrita1h +
    (u.cache_read_input_tokens || 0) * leitura) / 1e6;
  if (u.speed === 'fast') usd *= tabela.rapido || 1;
  return usd;
}

module.exports = { carregar, precoDe, custo, ARQ };
