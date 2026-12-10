# Houston: o Claude Code num celular ao lado do PC

Um celular Android parado vira um painel sem fio ao lado do PC: mostra o que o Claude Code está fazendo, com um mascote animado (o Cosmo), o uso da sua cota, uma barra de progresso das tarefas, um mixer do Voicemeeter, um Deck de teclas de atalho e uma página com CPU, GPU, RAM, discos, clima e o que está tocando.

Roda inteiro na sua rede de casa: um agente pequeno no PC e uma página web no celular. Nada passa por servidor de fora (a única exceção é o clima, se você ligar).

## Requisitos

- **PC com Windows 10 ou 11** e o **Claude Code** (app desktop ou terminal).
- **Celular Android com o Chrome**, no mesmo Wi-Fi do PC. Serve um celular antigo, deitado num suporte e ligado no carregador.
- Opcionais, para partes do painel:
  - **LibreHardwareMonitor** aberto, com o servidor web ligado: temperatura da CPU;
  - **Voicemeeter**: página do Mixer;
  - **DaVinci Resolve Studio** com a interface em inglês: teclas do Resolve no Deck.

## Instalar

1. Extraia o zip numa pasta qualquer e dê dois cliques em **`Instalar Houston.cmd`**. Se o Windows avisar que o arquivo veio de outro computador, confira que é o pacote que você recebeu e escolha **Executar**.
2. Responda às perguntas. Enter aceita o que está entre colchetes.
3. No fim, o controle abre no navegador do PC.

O instalador põe tudo em `%LOCALAPPDATA%\Houston` (ou na pasta que você escolher) e traz o próprio Node: não é preciso instalar mais nada. Só o firewall pede administrador, e só se você disser sim.

## Parear o celular

1. No celular, abra o **Chrome** e leia o QR do controle (ou digite o endereço que aparece lá).
2. Digite o código de 6 números do controle. Ele vale 10 minutos e uma vez só.

## Deixar a tela do celular sempre acesa

1. Android → Configurações → Sobre o telefone → Informações do software → toque 7 vezes em **Número de compilação**. Depois, em **Opções do desenvolvedor**, ligue **Permanecer ativo**: a tela não apaga no carregador.
2. No Chrome do celular, abra `chrome://flags`, procure **Insecure origins treated as secure**, escreva o endereço do painel (o do controle, por exemplo `http://192.168.0.10:4810`), marque **Enabled** e toque em **Relaunch**. Sem isso o Android escurece a tela depois do tempo limite.
3. Desligue o **Brilho adaptável** do celular: quem escurece é o próprio painel, conforme o que o Claude está fazendo.

Para conferir, toque no mascote: no fim da lista aparece "Tela sempre ligada: ativa pelo navegador".

## O que tem no painel

- **Base:** o Cosmo reage ao que o Claude está fazendo (trabalhando, esperando você, cansado, dormindo), com relógio, uso da cota e CPU, GPU e RAM.
- **Uso:** todos os limites e a contagem de tokens por dia e por modelo.
- **PC:** CPU, GPU e RAM com os últimos 2 minutos, espaço dos discos, clima (escolha a cidade no controle, em Ajustes) e o que está tocando, com anterior, tocar/pausar e próxima.
- **Mixer:** os faders do Voicemeeter.
- **Deck:** até 15 teclas, montadas no controle do PC:
  - abrir programas, pastas e arquivos;
  - atalhos de teclado;
  - teclas de mídia;
  - pastas de teclas;
  - teclas do DaVinci Resolve (páginas, salvar, marcador, cópia da timeline, render, proxy e cache);
  - imagem própria no lugar do ícone.

Visual, tema, brilhos e fontes próprias mudam no controle, em **Ajustes**.

## De onde vem o uso

Esta versão **estima** o uso pelos registros do Claude Code neste PC: tokens contados com exatidão, porcentagem da cota aproximada. O número oficial pode vir pela status line do Claude Code (opcional, só no terminal; veja o controle).

## Segurança

- O painel só responde a aparelhos da rede local, e só a aparelhos pareados com o código do controle.
- O controle (`http://127.0.0.1:4810/admin`) só abre no próprio PC.
- O celular nunca manda comandos: só avisa qual tecla foi apertada. O que cada tecla faz fica guardado no PC e só se muda pelo controle.
- **Sem HTTPS:** o que aparece no painel passa sem criptografia no Wi-Fi de casa. Não use em rede pública ou de trabalho.
- O painel **não** aprova pedidos de permissão do Claude. Para isso, use o app oficial do Claude.

## Desinstalar

Menu Iniciar → **Desinstalar Houston**. Ele:
- tira o início com o Windows, os hooks (com backup), os atalhos e a regra do firewall;
- pergunta se apaga também os seus dados (pareamentos e ajustes).

## Créditos e licenças

Veja `CREDITS`. O Node.js vai junto com a licença dele (`node\LICENSE`).
