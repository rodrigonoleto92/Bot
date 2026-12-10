# Bot WhatsApp: links da Shopee em grupo

Tudo é configurado pelo painel web: links, texto da mensagem, horários e grupo.

## Rodar no seu computador (Windows, gratuito)
1. Instale o Node.js (versão LTS) em https://nodejs.org
2. Descompacte esta pasta em um lugar fixo (ex.: C:\bot-whatsapp).
3. Abra o arquivo `iniciar.bat` com o Bloco de Notas e troque `troque-esta-senha` pela sua senha.
4. Dê dois cliques em `iniciar.bat`. Na primeira vez ele instala tudo (demora alguns minutos).
5. O painel abre no navegador. Escaneie o QR code (WhatsApp > Aparelhos conectados > Conectar aparelho).
6. No painel: escolha o grupo, cole os links, ajuste texto e horários (ex.: das 08:00 às 19:00) e clique em Salvar.

Regras:
- A janela preta precisa ficar aberta e o PC ligado, com internet, nos horários de envio.
- Desative a suspensão automática do Windows (Configurações > Sistema > Energia) para o PC não dormir.
- Sessão e configurações ficam na pasta `data` dentro do projeto. Não apague.
- Para abrir o painel depois: http://localhost:3000/?token=SUA_SENHA

## Painel
- Links, um por linha. Formatos aceitos:
  - `https://link`
  - `Título | https://link`
  - `Título | R$ 29,90 | https://link`
  - `Título | R$ 29,90 | https://link | https://link-da-imagem.jpg`
  O que você escrever tem prioridade sobre o que o bot encontrar sozinho.
- Busca automática: se marcada, o bot tenta ler o título, a imagem e o preço da página do link e envia a foto do produto com a legenda.
  Se não conseguir (a Shopee às vezes bloqueia), envia só o texto com o link. Use o botão "Ver o que o bot encontra no próximo link" para conferir.
- Modelo: use {titulo}, {preco} e {link}. Linhas com {titulo} ou {preco} somem quando o dado não existe.
  Vários modelos separados por uma linha com --- (o bot sorteia).
- Botão "Enviar próximo link agora" serve para testar.

## Rodar em servidor (Railway, etc.)
Use o Dockerfile. Variáveis: ADMIN_TOKEN, DATA_DIR=/data, TZ. Crie um volume em /data.

## Avisos
- Biblioteca não oficial: risco de banimento. Use número secundário.
- Varie o texto, evite muitos envios por dia e não mande o mesmo link repetidamente.
