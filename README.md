# Radar B3

Painel web local para acompanhar ações brasileiras por cotação, variação diária, P/L, P/VP, dividendos pagos nos últimos 12 meses e preço unitário.

## Iniciar no Windows

1. Instale o **Node.js 18 ou superior**.
2. Dê duplo clique em `Abrir Radar B3.bat`.
3. Mantenha aberta a janela do servidor e use o navegador em `http://localhost:3001`.

Também é possível iniciar pelo terminal:

```powershell
cd "caminho\para\radar-b3"
node server.js
```

O painel consulta a API da **brapi.dev** pelo servidor local. Os quatro tickers iniciais (`PETR4`, `VALE3`, `ITUB4`, `MGLU3`) funcionam no modo público de teste. A frequência de atualização e os tickers permitidos dependem da fonte e do plano; o modo gratuito pode ter atualização de até 30 minutos, então isto **não é um feed de bolsa em tempo real**. O app consulta automaticamente a cada 30 minutos e tem botão para atualizar manualmente; o servidor mantém cache para evitar chamadas repetidas.

## Hospedar como site no GitHub

O GitHub Pages só publica páginas estáticas; ele não executa o `server.js`. A versão publicada consegue consultar os quatro tickers de teste diretamente na brapi.dev. Para usar outras ações com uma chave privada, é necessário manter o servidor num serviço próprio. **Nunca publique `brapi-config.json` nem coloque uma chave dentro de `app.js`.**

## Instalar no celular

- **Android:** abra o site no Chrome, toque no menu e escolha **Instalar app** ou **Adicionar à tela inicial**.
- **iPhone:** abra no Safari, toque em **Compartilhar** e depois em **Adicionar à Tela de Início**.

O app guarda a última consulta neste aparelho. Precisa de internet para buscar preços novos.

## Adicionar outros tickers

1. Crie uma chave no painel da brapi.dev e confirme os limites e permissões do seu plano.
2. Faça uma cópia de `brapi-config.example.json` com o nome `brapi-config.json`.
3. Substitua `COLE_AQUI_SUA_CHAVE_BRAPI` pela chave recebida, sem compartilhá-la.
4. Reinicie o servidor e use o campo **Adicionar ticker** no painel.

A chave é lida pelo servidor e não é enviada ao navegador. Não publique nem compartilhe `brapi-config.json`.

## Comparação de valor e calculadora

- **A empresa valia / vale agora:** compara o valor de todas as ações da empresa no período escolhido. O histórico é trimestral; o preço de uma ação aparece separado.
- **Calculadora de dividendos:** informa quantas ações inteiras cabem no valor digitado e estima quanto elas teriam pago com base nos dividendos e JCP do último ano. É uma conta histórica, não uma promessa.

## Como os indicadores são calculados

- **Cotação e variação:** campos recebidos da API brapi.dev.
- **P/L e P/VP:** múltiplos fornecidos pela API; podem estar ausentes ou ser negativos.
- **DY 12m:** soma de dividendos e JCP em dinheiro pagos nos últimos 365 dias, dividida pela cotação atual. Não é previsão nem garantia de proventos futuros.
- **Menores múltiplos:** apenas uma ordenação para exploração. P/L e P/VP dependem do setor, podem não ser comparáveis entre empresas e não são uma estimativa de valor justo.
- **Preço unitário:** custo por ação; um valor nominal menor não significa que a empresa esteja barata.

O app é informativo, não faz recomendação de compra ou venda. Dados externos podem atrasar, estar incompletos ou ser corrigidos pelo provedor.
