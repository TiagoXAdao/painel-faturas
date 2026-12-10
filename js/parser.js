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
  const brutos = tc.items
    .filter((it) => it.str && it.str.trim()) // itens só de espaço não entram (senão colam colunas vizinhas)
    .map((it) => ({ x: it.transform[4], y: it.transform[5], w: it.width || 0, h: Math.abs(it.transform[3]) || it.height || 8, s: it.str }));
  // Alguns PDFs quebram as palavras em pedaços ("MIDEA CO M BR IT", "219,4 4").
  // Junta pedaços da mesma linha que estão encostados (sem espaço visual entre eles).
  brutos.sort((a, b) => b.y - a.y || a.x - b.x);
  const itens = [];
  for (const it of brutos) {
    const ant = itens[itens.length - 1];
    const gap = ant ? it.x - (ant.x + ant.w) : Infinity;
    if (ant && Math.abs(ant.y - it.y) < 1.5 && gap < Math.max(0.6, it.h * 0.15) && gap > -it.h) {
      ant.s += it.s;
      ant.w = it.x + it.w - ant.x;
    } else itens.push({ ...it });
  }
  // Colunas de lançamentos começam onde aparecem datas "dd/mm". Agrupa esses x.
  const freq = {};
  for (const it of itens)
    if (/^\d{2} ?\/ ?\d{2}(?![\d/])/.test(it.s.trim())) {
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
      normalizar(l.itens.sort((a, b) => a.x - b.x).map((i) => i.s.trim()).join(" "))
    );
  });
}

// Alguns PDFs do Itaú vêm com espaços soltos dentro de números e datas
// ("219, 44", "219,4 4", "24/ 07", "2 026"). Junta esses pedaços.
function normalizar(t) {
  return t
    .replace(/\s+/g, " ")
    .replace(/(\d) ?([.,]) ?(\d)/g, "$1$2$3")
    .replace(/,(\d) (\d)(?!\d)/g, ",$1$2")
    .replace(/(?<![\d/])(\d{2}) ?\/ ?(\d{2})(?![\d])/g, "$1/$2")
    .replace(/(\d{2}\/\d{2}\/)(\d) ?(\d) ?(\d) ?(\d)/g, "$1$2$3$4$5")
    .replace(/(\d)(\d\d)? (\d{1,2}),(\d{2})(?=\s|$)/g, (m, a, b, c, d) => m) // mantém
    .trim();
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

// Comparações de texto ignoram espaços (alguns PDFs separam as letras das palavras).
const compacto = (t) => t.replace(/\s+/g, "");
const RE_PAGAMENTO = /pagamentorecebido|pagamentoviaconta|pagamentoefetuado|pagamentosefetuados|pagamentocomsaldo|pagto/i;
const IGNORAR = /^total|saldoanterior/i;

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
      : texto.match(/Total desta fatura\s*(\d{1,3}(?:\.\d{3})*,\d{2})/i) || texto.match(/T\s*o\s*t\s*a\s*l\s*d\s*e\s*s\s*t\s*a\s*f\s*a\s*t\s*u\s*r\s*a\s*(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  const total = tot ? brl(tot[1]) : null;
  const pegar = (re) => { const m = texto.match(re); return m ? brl(m[1]) : null; };
  const banco_proxima = pegar(/Pr[oó]xima fatura\s*(?:R\$\s?)?(\d{1,3}(?:\.\d{3})*,\d{2})/i);
  const banco_demais = pegar(/Demais faturas\s*(?:R\$\s?)?(\d{1,3}(?:\.\d{3})*,\d{2})/i);

  // Previsão de fechamento da PRÓXIMA fatura. Ex.: Bradesco "A previsão de fechamento da sua próxima
  // fatura é dia 25/12/2026"; Itaú "Previsão próx. Fechamento: 31/12/2026". Se a fatura traz isso,
  // ela própria já está fechada e a próxima fica em aberto até essa data.
  const fch = compacto(texto).match(/previs[aã]o\D{0,40}?fechamento\D{0,30}?(\d{2})\/(\d{2})\/(\d{4})/i);
  const proximo_fechamento = fch ? `${fch[3]}-${fch[2]}-${fch[1]}` : null;

  const lancamentos = [];
  const pagamentos = [];
  for (const linha of linhas) {
    // No Itaú, a seção "Compras parceladas - próximas faturas" são parcelas futuras: paramos ali.
    const c = compacto(linha);
    if (cartao === "itau" && /Compraspareceladas-pr[oó]ximasfaturas|Comprasparceladas-pr[oó]ximasfaturas/i.test(c)) break;
    if (cartao === "bradesco" && /^Parcelamentodafatura/i.test(c) && lancamentos.length) break;
    for (const m of linha.matchAll(RE_LANC)) {
      let desc = m[3].trim();
      let valor = brl(m[4]);
      if (m[5]) valor = -Math.abs(valor);
      // Pagamento da fatura anterior ("Pagamentos efetuados" no Itaú, "PAGAMENTO RECEBIDO - OBRIGADO" no Bradesco)
      if (RE_PAGAMENTO.test(compacto(desc))) {
        pagamentos.push({ dia: +m[1], mes: +m[2], valor: Math.abs(valor) });
        continue;
      }
      if (IGNORAR.test(compacto(desc))) continue;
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

  // Pagamento da fatura anterior: soma os pagamentos e usa a data do último.
  // O ano vem do vencimento desta fatura (pagamento em mês maior que o do vencimento = ano anterior).
  let pagamento_anterior_em = null, pagamento_anterior_valor = null;
  if (pagamentos.length) {
    const [va, vm] = vencimento.split("-").map(Number);
    const datas = pagamentos.map((p) => {
      const ano = p.mes > vm ? va - 1 : va;
      return `${ano}-${String(p.mes).padStart(2, "0")}-${String(p.dia).padStart(2, "0")}`;
    }).sort();
    pagamento_anterior_em = datas[datas.length - 1];
    pagamento_anterior_valor = Math.round(pagamentos.reduce((s, p) => s + p.valor, 0) * 100) / 100;
  }
  return { cartao, vencimento, mes_ref: vencimento.slice(0, 7), total, soma_lancamentos: soma, banco_proxima, banco_demais,
    pagamento_anterior_em, pagamento_anterior_valor, proximo_fechamento, lancamentos };
}

// ---------- Extrato "EM ABERTO" do app Bradesco Cartões ----------
// O banco manda a fatura em dois formatos: o da fatura fechada (acima) e este, do ciclo ainda aberto:
// "Situação do Extrato: EM ABERTO", só com as compras do ciclo, sem vencimento. O app costuma
// repetir a mesma lista duas vezes no PDF; a cópia é ignorada.
async function lerExtratoAberto(pdf) {
  const itens = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    for (const it of tc.items) if (it.str && it.str.trim()) itens.push({ x: it.transform[4], y: it.transform[5] - (p - 1) * 2000, s: it.str.trim() });
  }
  if (!/Situa[cç][aã]odoExtrato:?EMABERTO/i.test(compacto(itens.map((i) => i.s).join(" ")))) return null;
  if (!/bradesco/i.test(itens.map((i) => i.s).join(" "))) throw new Error("Extrato em aberto: só reconheço o do Bradesco.");
  const ehValor = (t) => /^-?\d{1,3}(?:\.\d{3})*,\d{2}$/.test(t);
  const seps = itens.filter((i) => /^Total para/i.test(i.s)).map((i) => i.y).sort((a, b) => b - a);
  const secao = (i) => seps.filter((y) => y > i.y).length;
  const ancoras = itens.filter((i) => i.x < 90 && /^\d{2}\/\d{2}$/.test(i.s)).sort((a, b) => b.y - a.y);
  const linhas = ancoras.map((a) => {
    const valor = itens.filter((i) => i.x > 470 && Math.abs(i.y - a.y) < 5 && ehValor(i.s)).sort((p, q) => q.x - p.x)[0];
    const meus = itens.filter((i) => i.x >= 105 && i.x < 300 && secao(i) === secao(a) &&
      Math.abs(i.y - a.y) <= 14 && ancoras.filter((o) => secao(o) === secao(a)).sort((p, q) => Math.abs(p.y - i.y) - Math.abs(q.y - i.y))[0] === a);
    let desc = meus.sort((p, q) => q.y - p.y).map((i) => i.s).join(" ").replace(/(\d)\s+\/\s*(\d)/g, "$1/$2").replace(/\s+/g, " ").trim();
    let parcela = null, total_parcelas = null;
    const pm = desc.match(/\s*\(?\b(\d{1,2})\/(\d{1,2})\)?$/);
    if (pm && +pm[1] >= 1 && +pm[2] >= 2 && +pm[1] <= +pm[2]) { parcela = +pm[1]; total_parcelas = +pm[2]; desc = desc.slice(0, pm.index).trim(); }
    return { sec: secao(a), data_compra: `${a.s.slice(3, 5)}-${a.s.slice(0, 2)}`, descricao: desc, valor: valor ? brl(valor.s) : NaN, parcela, total_parcelas };
  });
  if (linhas.some((l) => !l.descricao || Number.isNaN(l.valor))) throw new Error("Não consegui ler todas as linhas do extrato em aberto.");
  // A lista aparece repetida no PDF. A cópia é reconhecida por data e valor (a descrição pode vir cortada
  // quando a linha cai na quebra de página) e, entre as cópias, fica a de descrições mais completas.
  const tam = (xs) => xs.reduce((t, l) => t + l.descricao.length, 0);
  const copias = new Map();
  for (const sec of [...new Set(linhas.map((l) => l.sec))]) {
    const doSec = linhas.filter((l) => l.sec === sec).map(({ sec: _, ...l }) => l);
    const assinatura = JSON.stringify(doSec.map((l) => [l.data_compra, l.valor]));
    if (!copias.has(assinatura) || tam(doSec) > tam(copias.get(assinatura))) copias.set(assinatura, doSec);
  }
  const lancamentos = [...copias.values()].flat();
  // "PAGAMENTO RECEBIDO - OBRIGADO" é o pagamento da fatura anterior, não uma compra: sai da lista
  // e vira pagamento_anterior_*, que é o que dá baixa na fatura do mês passado.
  const dt = itens.map((i) => i.s).join(" ").match(/Data:\s*(\d{2})\/(\d{2})\/(\d{4})/);
  let pagamento_anterior_em = null, pagamento_anterior_valor = null;
  const pagos = lancamentos.filter((l) => /^PAGAMENTO RECEBIDO/i.test(l.descricao));
  if (pagos.length) {
    const [pm, pd] = pagos.map((l) => l.data_compra).sort().pop().split("-").map(Number);
    const ano = dt ? (pm > +dt[2] ? +dt[3] - 1 : +dt[3]) : new Date().getFullYear();
    pagamento_anterior_em = `${ano}-${String(pm).padStart(2, "0")}-${String(pd).padStart(2, "0")}`;
    pagamento_anterior_valor = Math.round(pagos.reduce((t, l) => t + Math.abs(l.valor), 0) * 100) / 100;
    lancamentos.splice(0, lancamentos.length, ...lancamentos.filter((l) => !pagos.includes(l)));
  }
  if (!lancamentos.length) throw new Error("Não encontrei lançamentos neste extrato em aberto.");
  const idTotal = itens.find((i) => /^Total da Fatura em Real/i.test(i.s));
  const tv = idTotal && itens.find((i) => i.x > 470 && Math.abs(i.y - idTotal.y) < 5 && /R\$/.test(i.s));
  const soma = Math.round(lancamentos.reduce((t, l) => t + l.valor, 0) * 100) / 100;
  return {
    cartao: "bradesco", formato: "extrato_aberto", aberta: true,
    extrato_em: dt ? `${dt[3]}-${dt[2]}-${dt[1]}` : null,
    total_extrato: tv ? brl(tv.s.replace(/R\$\s*/, "")) : null,
    vencimento: null, mes_ref: null, total: null, soma_lancamentos: soma, soma_pdf: soma,
    banco_proxima: null, banco_demais: null, proximo_fechamento: null, pagamento_anterior_em, pagamento_anterior_valor,
    lancamentos,
  };
}

export async function lerFatura(pdf) {
  return (await lerExtratoAberto(pdf)) || interpretar(await extrairTexto(pdf));
}
