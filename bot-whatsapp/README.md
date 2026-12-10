# Bot WhatsApp: links da Shopee em grupo

Tudo é configurado pelo painel web: links, texto da mensagem, horários e grupo.
Não precisa mexer no código nem subir de novo no GitHub para trocar links.

## Subir no Railway
1. Suba esta pasta para um repositório no GitHub.
2. Railway > New Project > Deploy from GitHub repo (ele usa o Dockerfile).
3. Em Variables: ADMIN_TOKEN (sua senha), DATA_DIR=/data, TZ=America/Sao_Paulo.
4. Em Settings > Volumes, crie um volume montado em /data (guarda sessão e configurações).
5. Em Settings > Networking, gere um domínio público.
6. Abra https://SEU-DOMINIO/?token=SUA_SENHA, escaneie o QR code com o WhatsApp
   (Aparelhos conectados > Conectar aparelho).
7. No painel, escolha o grupo, cole os links, ajuste o texto e os horários e clique em Salvar.

## Painel
- Links: um por linha. "Título | link" ou só o link.
- Modelo: use {titulo} e {link}. Vários modelos separados por uma linha com --- (o bot sorteia).
- Botão "Enviar próximo link agora" serve para testar.

## Avisos
- Biblioteca não oficial: risco de banimento. Use número secundário.
- Varie o texto, evite muitos envios por dia e não mande o mesmo link repetidamente.
