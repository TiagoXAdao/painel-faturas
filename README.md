# Painel de Faturas

Painel mês a mês das faturas dos cartões **Bradesco (Amazon Mastercard)** e **Itaú**, com a projeção das compras parceladas nos meses seguintes.

**Acesso:** https://tiagoxadao.github.io/painel-faturas/

## Como funciona

- **Importar faturas (PDF):** o PDF é lido no próprio navegador (pdf.js). O leitor identifica o banco, o vencimento, o total e cada lançamento. Compras parceladas (`03/10`, `(03/10)`) são projetadas nos meses seguintes até a última parcela.
- **Conferência:** antes de salvar, a soma dos lançamentos é comparada com o total da fatura.
- **Projeção:** meses com fatura importada mostram o total real. Os meses depois da última fatura de cada cartão mostram só as parcelas já contratadas (compras novas entram quando você importar a próxima fatura).
- Importar de novo o mesmo cartão e mês substitui a fatura anterior.

## Estrutura

| Arquivo | O que faz |
|---|---|
| `index.html`, `css/estilo.css` | Página |
| `js/app.js` | Login, gráfico, tabelas e importação |
| `js/parser.js` | Leitura das faturas Bradesco/Itaú |
| `js/projecao.js` | Cálculo mês a mês das parcelas |
| `js/config.js` | URL e chave pública do Supabase |
| `supabase/schema.sql` | Tabelas `faturas` e `lancamentos` com RLS |
| `vendor/` | pdf.js (Apache-2.0) |

## Banco de dados (Supabase)

Tabelas `faturas` e `lancamentos` no projeto Supabase, com Row Level Security: cada usuário logado só enxerga as próprias faturas. A chave em `js/config.js` é a chave pública (publishable) — pode ficar no código.
