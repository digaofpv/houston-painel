'use strict';
// Roda um dos helpers do agente (resolve-menu.exe, abrir-app.exe, o script da API do Resolve) e devolve a resposta dele.
// Cada helper termina com UMA linha de JSON; o que não for isso vira um erro com texto claro.
const { execFile, spawn } = require('child_process');

function ultimaLinha(saida) {
  const linha = String(saida || '').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean).pop() || '';
  let r = null;
  try { r = JSON.parse(linha); } catch (e) { r = null; }
  return r && typeof r === 'object' && !Array.isArray(r) ? r : null;
}

function rodarHelper(exe, args, prazo, textos) {
  return new Promise(resolver => {
    execFile(exe, args, { windowsHide: true, timeout: prazo, encoding: 'utf8', maxBuffer: 256 * 1024 }, (err, saida) => {
      resolver(ultimaLinha(saida) || { ok: false, erro: err && err.killed ? textos.prazo : textos.nada });
    });
  });
}

// Para um helper que pode ficar preso logo no começo (resolve-api.lua, quando o Resolve não atende a API de scripts): ele escreve a
// linha {"vivo":true} assim que a primeira leitura volta. Sem essa linha em tempos.prova ms, o processo é encerrado e a resposta é
// { ok: false, motivo: 'sem-prova' }: nada foi pedido ao Resolve ainda. Com ela, vale o prazo inteiro (tempos.prazo).
// textos: prova (não deu sinal de vida), prazo (deu, mas não terminou) e nada (terminou sem resposta).
function rodarComProva(exe, args, tempos, textos) {
  return new Promise(resolver => {
    let saida = '', vivo = false, fim = false, matou = '', p = null, tProva = null, tPrazo = null;
    const acabar = r => { if (fim) return; fim = true; clearTimeout(tProva); clearTimeout(tPrazo); resolver(r); };
    try { p = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch (e) { acabar({ ok: false, erro: textos.nada }); return; }
    const matar = por => { if (fim || matou) return; matou = por; try { p.kill(); } catch (e) { /* já saiu */ } };
    tProva = setTimeout(() => { if (!vivo) matar('prova'); }, tempos.prova);
    tPrazo = setTimeout(() => matar('prazo'), tempos.prazo);
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => {
      if (saida.length < 256 * 1024) saida += d;
      if (!vivo && /(^|\n)\{"vivo":true\}\r?\n/.test(saida)) { vivo = true; clearTimeout(tProva); }
    });
    p.on('error', () => acabar({ ok: false, erro: textos.nada }));
    p.on('close', () => {
      const r = ultimaLinha(saida);
      if (r && typeof r.ok === 'boolean') return acabar(r);      // respondeu, mesmo que em cima da hora
      if (matou === 'prova') return acabar({ ok: false, motivo: 'sem-prova', erro: textos.prova });
      acabar({ ok: false, erro: matou === 'prazo' ? textos.prazo : textos.nada });
    });
  });
}

module.exports = { rodarHelper, rodarComProva };
