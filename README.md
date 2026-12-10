# Houston: o Claude Code num celular ao lado do PC

Um celular Android parado vira um painel sem fio ao lado do PC. Ele mostra:
- o que o Claude Code está fazendo, com um mascote animado (o Cosmo);
- o uso da sua cota e uma barra de progresso das tarefas;
- um mixer do Voicemeeter e um Deck de teclas de atalho;
- uma página do PC com CPU, GPU, RAM, discos, clima e o que está tocando.

Roda inteiro na sua rede de casa: um agente pequeno em Node no PC (Windows) e uma página web no celular.

> Projeto pessoal, **não oficial**: não tem ligação com a Anthropic. "Claude" e "Claude Code" são marcas da Anthropic.

## Instalar (sem mexer em código)

Baixe o zip mais recente em **Releases**, extraia e dê dois cliques em `Instalar Houston.cmd`. O instalador traz o próprio Node, compila o que precisa com o que já vem no Windows e abre o controle para parear o celular. Os detalhes, os requisitos e como deixar a tela do celular sempre acesa estão no `LEIA-ME.md` do zip.

## Rodar a partir do código

Requisitos: Windows 10 ou 11, Node 22 e o Claude Code.

```
npm install
node instalar.js --bandeja      compila o ícone da bandeja e os helpers (.cs -> .exe) com o csc do Windows
npm start                       liga o agente com o registro na tela
```

Abra `http://127.0.0.1:4810/admin` no PC e pareie o celular pelo QR. Depois, pelo controle, instale os hooks do Claude Code.

- `node instalar.js --inicio`: liga o agente junto com o Windows.
- `node instalar.js --remover`: desfaz o início automático e os hooks.
- `npm run teste`: roda o teste automático do agente (cerca de 5 minutos; usa a porta 4899 e uma pasta temporária).
- `node empacotar.js`: gera o seu próprio zip de instalação.

## Como é por dentro

```
agente\       o servidor (Node), os estados do mascote, o uso, os hooks e os helpers em C# (.cs), compilados no seu PC
painel\       o que o celular abre (index.html, painel.js, painel.css, cosmo-poster.js, deck-icones.js) e o controle do PC (admin.html)
mascote\      uma pasta por estado para a sua própria arte (veja o LEIA-ME de lá)
pacote\       o instalador de dois cliques; o empacotar.js monta o zip
```

- **O celular nunca manda comandos.** Ele só avisa "apertei a tecla N"; o que cada tecla faz fica guardado no PC e só muda pelo controle, que só abre no próprio PC.
- **Os helpers em C#** têm listas fechadas do que podem fazer:
  - abrir apps, pastas e arquivos, com 59 tipos de arquivo bloqueados;
  - atalhos de teclado, que nunca vão para a janela do Claude;
  - teclas de mídia;
  - o menu do DaVinci Resolve pela acessibilidade do Windows;
  - ler o que está tocando e há quanto tempo o PC está parado.
- **Os dados ficam em `dados\`**, que é criada no primeiro uso e nunca vai para o repositório: pareamentos, ajustes, o Deck, as fontes e o registro.

## O uso da cota

Esta versão **estima** o uso pelos registros do Claude Code no seu PC: os tokens são contados com exatidão e a porcentagem da cota é aproximada. O número oficial pode chegar pela status line do Claude Code (opcional, só no terminal).

## Segurança

- Responde só à rede local, e o celular só depois de parear com o código de 6 números do controle (vale 10 minutos e trava depois de 8 erros seguidos).
- Recusa pedidos de outros sites (origem conferida) e só aceita hooks com JSON de verdade.
- **Sem HTTPS:** o que aparece no painel passa sem criptografia no Wi-Fi de casa. Não use em rede pública ou de trabalho.
- **Não aprova pedidos de permissão do Claude.** Para isso, use o app oficial do Claude.

Encontrou um problema de segurança? Abra uma issue sem detalhes e peça um contato.

## Limites conhecidos

- **Só Windows.**
- **Teclas do DaVinci Resolve:** Resolve Studio com a interface em inglês.
- **Mixer:** só com o Voicemeeter.
- **Temperatura da CPU:** só com o LibreHardwareMonitor aberto (servidor web ligado).
- **Navegador do celular:** o Chrome, porque o Brave não deixa a tela sempre acesa por esta página.

## Licença

MIT (veja `LICENSE`). Créditos em `CREDITS`.
