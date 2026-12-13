'use strict';
// "Apoiar o projeto": o Pix de doação que aparece no controle do PC (admin.html), nunca no celular.
// Mesma chave do Drive Enviar e Baixar. O código "copia e cola" é o BR Code estático do Banco Central,
// montado aqui do mesmo jeito que o pix_payload do drive_uploader.pyw; o QR é esse mesmo código.
const QRCode = require('qrcode');

const CHAVE = 'd03514da-0d0b-4faf-a602-9535738eb698';   // chave aleatória, pública, só para doações
const NOME = 'DIGAO FPV';                                // nome que vai no QR (o banco mostra o titular de verdade)
const CIDADE = 'CURITIBA';                               // cidade do titular (até 15 letras)
const VALOR = '10.00';                                   // valor sugerido no QR; "só a chave" deixa a pessoa escolher
const AUTOR = { nome: '@digao.fpv', url: 'https://instagram.com/digao.fpv' };

function crc16(txt) {
  let crc = 0xFFFF;
  for (const b of Buffer.from(txt, 'utf8')) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = ((crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
// O BR Code só aceita letras sem acento, números, espaço, ponto e hífen nos campos de nome e cidade.
function simples(t, tam) {
  return String(t).normalize('NFKD').replace(/[^\x00-\x7F]/g, '').replace(/[^A-Za-z0-9 .-]/g, '').trim().slice(0, tam);
}
function codigoPix(chave, nome, cidade, valor, txid) {
  const f = (id, v) => id + String(v.length).padStart(2, '0') + v;
  let p = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('01', String(chave).trim())) + f('52', '0000') + f('53', '986');
  if (valor) p += f('54', valor);
  p += f('58', 'BR') + f('59', simples(nome, 25)) + f('60', simples(cidade, 15)) + f('62', f('05', txid || '***'));
  p += '6304';
  return p + crc16(p);
}

let pronto = null;      // nada aqui muda com o agente ligado: monta uma vez
function dados() {
  if (!pronto) {
    const codigo = codigoPix(CHAVE, NOME, CIDADE, VALOR);
    pronto = QRCode.toString(codigo, { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .catch(() => '')
      .then(qr => ({ chave: CHAVE, valor: VALOR, codigo, qr, autor: AUTOR }));
  }
  return pronto;
}

module.exports = { dados, codigoPix, crc16, CHAVE, VALOR };
