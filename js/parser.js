// Leitor de faturas (Bradesco/Bradescard e Itaú) a partir do texto do PDF.
// Funciona no navegador e no Node: recebe o documento já aberto pelo pdf.js.

const VALOR = String.raw`-?\s?\d{1,3}(?:\.\d{3})*,\d{2}`;
// data dd/mm isolada (não pega dd/mm/aaaa), descrição, valor, sinal "-" opcional depois
const RE_LANC = new RegExp(
  String.raw`(?<![\d/])(\d{2})/(\d{2})(?![\d/])\s+(.+?)\s+(${VALOR})(\s+-(?!\s*\d))?(?=\s|$)`,
  "g"
);

export function brl(txt) {
  return Number(txt.replace(/\s/g, "").replace(/\./g, "").replace(",", "."));
}

// Agrupa os itens de texto de uma página em colunas (esquerda/direita) e linhas.
async function paginaEmColunas(page) {
  const vp = page.getViewport({ scale: 1 });
  const W = Math.ceil(vp.width);
  const tc = await page.getTextContent();
  const itens = tc.items
    .filter((it) => it.str && it.str.trim())
    .map((it) => ({ x: it.transform[4], y: it.transform[5], w: it.width || 0, s: it.str }));
  // Colunas de lançamentos começam onde aparecem datas "dd/mm". Agrupa esses x.
  const freq = {};
  for (const it of itens)
    if (/^\d{2}\/\d{2}(?![\d/])/.test(it.s.trim())) {
      const b = Math.round(it.x / 10) * 10;
      freq[b] = (freq[b] || 0) + 1;
    }
  const inicios = Object.keys(freq).map(Number).filter((b) => freq[b] >= 2).sort((a, b) => a - b)
    .filter((b, i, arr) => i === 0 || b - arr[i - 1] > 60);
  const cortes = inicios.slice(1).map((b) => b - 8);
  const cols = Array.from({ length: cortes.length + 1 }, () => []);
  for (const it of itens) {
    let c = 0;
    while (c < cortes.length && it.x >= cortes[c]) c++;
    cols[c].push(it);
  }
  return cols.map((items) => {
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const linhas = [];
    for (const it of items) {
      const l = linhas[linhas.length - 1];
      if (l && Math.abs(l.y - it.y) < 3) l.itens.push(it);
      else linhas.push({ y: it.y, itens: [it] });
    }
    return linhas.map((l) =>
      l.itens.sort((a, b) => a.x - b.x).map((i) => i.s.trim()).join(" ").replace(/\s+/g, " ")
    );
  });
}

export async function extrairTexto(pdf) {
  const blocos = []; // em ordem de leitura: pág1 esq, pág1 dir, pág2 esq...
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    for (const col of await paginaEmColunas(page)) blocos.push(...col);
  }
  return blocos;
}

function detectarCartao(txt) {
  if (/bradescard|bradesco cart/i.test(txt)) return "bradesco";
  if (/ita[uú] unibanco|banco ita[uú]|itau\.com|ita[uú] cart/i.test(txt)) return "itau";
  return null;
}

const IGNORAR = /pagamento recebido|pagamento via conta|pagamento efetuado|pagto|^total|saldo anterior/i;

export function interpretar(linhas) {
  const texto = linhas.join("\n");
  const cartao = detectarCartao(texto);
  if (!cartao) throw new Error("Não reconheci o banco desta fatura (aceito Bradesco e Itaú).");

  const venc = texto.match(/Vencimento[\s\S]*?(\d{2})\/(\d{2})\/(\d{4})/i);
  if (!venc) throw new Error("Não encontrei a data de vencimento.");
  const vencimento = `${venc[3]}-${venc[2]}-${venc[1]}`;

  const tot =
    cartao === "bradesco"
      ? texto.match(/Total da fatura[\s\S]*?R\$\s?(\d{1,3}(?:\.\d{3})*,\d{2})/i)
      : texto.match(/Total desta fatura\s*(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  const total = tot ? brl(tot[1]) : null;
  const pegar = (re) => { const m = texto.match(re); return m ? brl(m[1]) : null; };
  const banco_proxima = pegar(/Pr[oó]xima fatura\s*(?:R\$\s?)?(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  const banco_demais = pegar(/Demais faturas\s*(?:R\$\s?)?(\d{1,3}(?:\.\d{3})*,\d{2})/i);

  const lancamentos = [];
  for (const linha of linhas) {
    // No Itaú, a seção "Compras parceladas - próximas faturas" são parcelas futuras: paramos ali.
    if (cartao === "itau" && /Compras parceladas\s*-\s*pr[oó]ximas faturas/i.test(linha)) break;
    if (cartao === "bradesco" && /^Parcelamento da fatura/i.test(linha) && lancamentos.length) break;
    for (const m of linha.matchAll(RE_LANC)) {
      let desc = m[3].trim();
      if (IGNORAR.test(desc)) continue;
      let valor = brl(m[4]);
      if (m[5]) valor = -Math.abs(valor);
      // parcela: "(03/10)" no Bradesco ou " 03/10" no fim da descrição no Itaú
      let parcela = null, total_parcelas = null;
      const p = desc.match(/\(?\b(\d{2})\/(\d{2})\)?$/);
      if (p && +p[1] >= 1 && +p[2] >= 2 && +p[1] <= +p[2]) {
        parcela = +p[1];
        total_parcelas = +p[2];
        desc = desc.slice(0, p.index).trim();
      }
      desc = desc.replace(/\s+BRA$/, "").replace(/\s*\|\s*/g, " ").trim();
      lancamentos.push({
        data_compra: `${m[2]}-${m[1]}`, // mm-dd
        descricao: desc,
        valor: Math.round(valor * 100) / 100,
        parcela,
        total_parcelas,
      });
    }
  }
  if (!lancamentos.length) throw new Error("Não encontrei lançamentos nesta fatura.");
  const soma = Math.round(lancamentos.reduce((s, l) => s + l.valor, 0) * 100) / 100;
  return { cartao, vencimento, mes_ref: vencimento.slice(0, 7), total, soma_lancamentos: soma, banco_proxima, banco_demais, lancamentos };
}

export async function lerFatura(pdf) {
  return interpretar(await extrairTexto(pdf));
}
