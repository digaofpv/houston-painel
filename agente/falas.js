'use strict';
// Textos do balão. Tudo gerado localmente a partir dos hooks e da transcrição da sessão.
const fs = require('fs');
const os = require('os');
const path = require('path');

// O caminho da transcrição chega pelo hook. Só vale um .jsonl de dentro da pasta do Claude Code:
// sem esta conferência, um caminho de rede (\\servidor\pasta) faria o Windows tentar se autenticar
// em outro computador, e qualquer arquivo do PC poderia ser lido.
const RAIZES = [path.join(os.homedir(), '.claude')].concat(process.env.CLAUDE_CONFIG_DIR ? [process.env.CLAUDE_CONFIG_DIR] : []).map(p => path.resolve(p));
function caminhoTranscricao(p) {
  if (typeof p !== 'string' || !p || p.length > 1000 || !/\.jsonl$/i.test(p)) return '';
  const alvo = path.resolve(p);
  for (const raiz of RAIZES) {
    const rel = path.relative(raiz, alvo);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return alvo;
  }
  return '';
}

const OCIOSO = [
  'Tudo calmo aqui na órbita.',
  'A Terra está linda hoje.',
  'Daqui de cima seu código parece pequenininho.',
  'Alguém pediu um astronauta?',
  'Foguete abastecido. É só chamar.',
  'Contei 44 estrelas. Faltam algumas.'
];
const DORMINDO = [
  'Zzz… contando estrelas…',
  'Modo hibernação. Me acorda com um prompt.',
  'Sonhando com gravidade zero.'
];

function sortear(lista, evitar) {
  let t = lista[Math.floor(Math.random() * lista.length)];
  if (t === evitar && lista.length > 1) t = lista[(lista.indexOf(t) + 1) % lista.length];
  return t;
}
function curto(txt, max) {
  txt = String(txt || '').replace(/\s+/g, ' ').trim();
  max = max || 64;
  return txt.length > max ? txt.slice(0, max - 1).trimEnd() + '…' : txt;
}
function nomeArquivo(p) { return path.basename(String(p || '').replace(/\\/g, '/')) || 'um arquivo'; }

function deComando(cmd, descricao, priv) {
  const c = String(cmd || '');
  if (/\b(pytest|jest|vitest|mocha|cargo test|go test|npm (run )?test|node --test)\b/i.test(c)) return 'Rodando os testes';
  if (/\b(npm|pnpm|yarn) (i|install|add|ci)\b|\bpip install\b|\bcargo add\b/i.test(c)) return 'Instalando dependências';
  if (/^\s*git\b/i.test(c)) return 'Mexendo no git';
  if (/\b(npm run build|cargo build|tsc|vite build|webpack)\b/i.test(c)) return 'Compilando o projeto';
  if (!priv && descricao) return curto(descricao, 60);
  return 'Rodando um comando';
}

// Frase para a ferramenta que o Claude está usando agora.
function deFerramenta(nome, entrada, priv) {
  entrada = entrada || {};
  switch (nome) {
    case 'Edit': case 'MultiEdit': case 'NotebookEdit':
      return priv ? 'Editando um arquivo' : 'Editando ' + nomeArquivo(entrada.file_path || entrada.notebook_path);
    case 'Write': return priv ? 'Escrevendo um arquivo' : 'Escrevendo ' + nomeArquivo(entrada.file_path);
    case 'Read': return priv ? 'Lendo um arquivo' : 'Lendo ' + nomeArquivo(entrada.file_path);
    case 'Bash': case 'PowerShell': return deComando(entrada.command, entrada.description, priv);
    case 'Grep': case 'Glob': return 'Procurando no código';
    case 'WebSearch': return 'Pesquisando na web';
    case 'WebFetch': return 'Lendo uma página';
    case 'Agent': case 'Task': return 'Chamando um ajudante';
    case 'TodoWrite': case 'TaskCreate': case 'TaskUpdate': return 'Organizando as tarefas';
    case 'Skill': return 'Consultando um manual';
    case 'ToolSearch': return 'Procurando a ferramenta certa';
    default:
      if (/update_plan$/.test(nome)) return 'Organizando as tarefas';
      if (nome && nome.indexOf('mcp__') === 0) {
        const serv = nome.split('__')[1] || '';
        if (/browser|chrome/i.test(serv)) return 'Navegando numa página';
        if (/^[0-9a-f-]{20,}$/i.test(serv)) return 'Usando um conector';
        return 'Usando ' + curto(serv.replace(/[_-]+/g, ' '), 28);
      }
      return 'Usando ' + curto(nome || 'uma ferramenta', 28);
  }
}

function permissao(h, priv) {
  const n = h.tool_name || '';
  if (priv || !n) return 'Houston, preciso de uma permissão.';
  if (n === 'Bash' || n === 'PowerShell') return 'Houston, posso rodar um comando?';
  if (n === 'Edit' || n === 'Write' || n === 'MultiEdit') return 'Houston, posso alterar ' + nomeArquivo((h.tool_input || {}).file_path) + '?';
  return 'Houston, preciso de uma permissão.';
}

// Resume o que o Claude escreveu entre uma ação e outra numa linha curta.
function resumir(texto) {
  let t = String(texto || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[#>\-*\s]+/gm, '')
    .replace(/[*_]{1,3}/g, '')
    .replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const fim = t.search(/[.!?…:](\s|$)/);
  if (fim > 12) t = t.slice(0, fim + 1);
  t = t.replace(/:$/, '.');
  return curto(t, 88);
}

// Lê o fim da transcrição e devolve o último texto visível do assistente (nunca o raciocínio interno).
function ultimoPensamento(transcript, jaVisto) {
  return new Promise(resolve => {
    transcript = caminhoTranscricao(transcript);
    if (!transcript) return resolve(null);
    fs.open(transcript, 'r', (err, fd) => {
      if (err) return resolve(null);
      fs.fstat(fd, (e2, st) => {
        if (e2) { fs.close(fd, () => {}); return resolve(null); }
        const tam = Math.min(st.size, 256 * 1024);
        const buf = Buffer.alloc(tam);
        fs.read(fd, buf, 0, tam, st.size - tam, (e3) => {
          fs.close(fd, () => {});
          if (e3) return resolve(null);
          const linhas = buf.toString('utf8').split('\n');
          for (let i = linhas.length - 1; i >= 1; i--) {   // a linha 0 pode estar cortada
            const l = linhas[i];
            if (l.indexOf('"type":"assistant"') < 0 || l.indexOf('"text"') < 0) continue;
            let j; try { j = JSON.parse(l); } catch (e) { continue; }
            if (j.type !== 'assistant' || j.isSidechain || !j.message || !Array.isArray(j.message.content)) continue;
            const bloco = j.message.content.filter(c => c.type === 'text' && c.text && c.text.trim()).pop();
            if (!bloco) continue;
            if (j.uuid && j.uuid === jaVisto) return resolve(null);
            const txt = resumir(bloco.text);
            return resolve(txt ? { id: j.uuid || '', texto: txt } : null);
          }
          resolve(null);
        });
      });
    });
  });
}

module.exports = { OCIOSO, DORMINDO, sortear, curto, deFerramenta, permissao, resumir, ultimoPensamento, caminhoTranscricao };
