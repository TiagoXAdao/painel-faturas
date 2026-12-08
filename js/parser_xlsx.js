// Leitor de fatura do Itaú em planilha (.xlsx) — "Fatura aberta" exportada pelo app/internet banking.
// Só usa o JSZip (para abrir o .xlsx, que é um zip de XMLs); funciona no navegador e no Node.

const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const semAcento = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const decodificar = (t) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&");
const compacto = (t) => t.replace(/\s+/g, "");
const RE_PAGAMENTO = /pagamento(recebido|viaconta|efetuado|sefetuados|comsaldo|dafatura)|pagto/i;

// número de série do Excel -> "AAAA-MM-DD"
function serialParaISO(n) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 864e5);
  return d.toISOString().slice(0, 10);
}
const colNum = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

export async function lerFaturaXlsx(buffer, JSZip) {
  const zip = await JSZip.loadAsync(buffer);
  const ler = async (nome) => (zip.file(nome) ? zip.file(nome).async("string") : "");
  const nomeAba = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort()[0];
  if (!nomeAba) throw new Error("Não consegui abrir esta planilha (nenhuma aba encontrada).");

  const compart = [...(await ler("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => decodificar([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));

  // quais estilos são de data (formato dd/mm/aaaa etc.)
  const estilos = await ler("xl/styles.xml");
  const fmtData = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22]);
  for (const m of estilos.matchAll(/<numFmt\s+numFmtId="(\d+)"\s+formatCode="([^"]*)"/g))
    if (/[dy]/i.test(m[2].replace(/\[[^\]]*\]|"[^"]*"/g, ""))) fmtData.add(+m[1]);
  const xfs = [...((estilos.match(/<cellXfs[\s\S]*?<\/cellXfs>/) || [""])[0]).matchAll(/<xf\b([^>]*?)\/?>/g)]
    .map((m) => +(m[1].match(/numFmtId="(\d+)"/) || [0, 0])[1]);

  // grade: linhas[n] = { colunaNumero: { v, data } }
  const linhas = {};
  for (const c of (await ler(nomeAba)).matchAll(/<c\s+r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, col, lin, attrs, corpo = ""] = c;
    const v = (corpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
    const t = (attrs.match(/\bt="(\w+)"/) || [])[1];
    const s = +(attrs.match(/\bs="(\d+)"/) || [0, 0])[1];
    let valor;
    if (t === "s" && v !== undefined) valor = compart[+v];
    else if (t === "inlineStr") valor = decodificar([...corpo.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(""));
    else if (t === "str") valor = decodificar(v ?? "");
    else if (v !== undefined && v !== "") valor = Number(v);
    else continue;
    (linhas[+lin] ||= {})[colNum(col)] = { v: valor, data: typeof valor === "number" && fmtData.has(xfs[s]) };
  }
  const texto = (cel) => (cel && typeof cel.v === "string" ? cel.v.replace(/\s+/g, " ").trim() : "");
  const nums = Object.keys(linhas).map(Number).sort((a, b) => a - b);

  // título: "Fatura Aberta - Janeiro/2027"
  let aberta = null, mesTitulo = null;
  for (const n of nums) for (const cel of Object.values(linhas[n])) {
    const m = semAcento(texto(cel)).match(/fatura\s+(aberta|fechada)?\s*-?\s*([a-z]+)\s*\/\s*(\d{4})/);
    if (m && MESES.includes(m[2])) { aberta = m[1] !== "fechada"; mesTitulo = `${m[3]}-${String(MESES.indexOf(m[2]) + 1).padStart(2, "0")}`; break; }
  }
  if (!mesTitulo) throw new Error("Não encontrei o título da fatura (ex.: “Fatura Aberta - Janeiro/2027”) nesta planilha.");

  // cabeçalho do cartão: Cartão | Valor (parcial) | Vencimento — valores na linha de baixo
  let cartaoTxt = "", total = null, vencimento = null;
  for (const n of nums) {
    const cab = linhas[n], rot = Object.entries(cab).map(([c, x]) => [+c, semAcento(texto(x))]);
    if (!rot.some(([, t]) => t === "cartao") || !rot.some(([, t]) => t === "vencimento")) continue;
    const baixo = linhas[n + 1] || {};
    for (const [c, t] of rot) {
      if (t === "cartao") cartaoTxt = texto(baixo[c]);
      if (t.startsWith("valor") && typeof baixo[c]?.v === "number") total = baixo[c].v;
      if (t === "vencimento" && typeof baixo[c]?.v === "number") vencimento = serialParaISO(baixo[c].v);
    }
    break;
  }
  const cartao = /ita[uú]/i.test(cartaoTxt) ? "itau" : /bradesc/i.test(cartaoTxt) ? "bradesco" : null;
  if (!cartao) throw new Error("Não reconheci o cartão desta planilha (aceito faturas do Itaú).");
  if (!vencimento) throw new Error("Não encontrei o vencimento nesta planilha.");

  // lançamentos: Data | Lançamento | Parcelamento | Valor
  let cab = null, linhaCab = 0;
  for (const n of nums) {
    const rot = Object.entries(linhas[n]).map(([c, x]) => [semAcento(texto(x)), +c]);
    const col = Object.fromEntries(rot);
    if (col.data && col.lancamento && col.valor) { cab = col; linhaCab = n; break; }
  }
  if (!cab) throw new Error("Não encontrei a tabela de lançamentos (Data / Lançamento / Valor).");
  const lancamentos = [], pagamentos = [];
  for (const n of nums.filter((x) => x > linhaCab)) {
    const l = linhas[n], d = l[cab.data], val = l[cab.valor];
    if (!d?.data || typeof val?.v !== "number") { if (lancamentos.length || pagamentos.length) { if (texto(l[cab.lancamento] || l[cab.parcelamento])) break; } continue; }
    const iso = serialParaISO(d.v), desc = texto(l[cab.lancamento]);
    if (RE_PAGAMENTO.test(compacto(desc))) { pagamentos.push({ iso, valor: Math.abs(val.v) }); continue; }
    const p = texto(l[cab.parcelamento]).match(/(\d+)\s*de\s*(\d+)/i);
    lancamentos.push({
      data_compra: iso.slice(5), descricao: desc, valor: Math.round(val.v * 100) / 100,
      parcela: p ? +p[1] : null, total_parcelas: p ? +p[2] : null,
    });
  }
  if (!lancamentos.length) throw new Error("Não encontrei lançamentos nesta planilha.");
  const soma = Math.round(lancamentos.reduce((s, x) => s + x.valor, 0) * 100) / 100;
  const pg = pagamentos.sort((a, b) => a.iso.localeCompare(b.iso));
  return {
    cartao, vencimento, mes_ref: vencimento.slice(0, 7), mes_titulo: mesTitulo, aberta, total: total ?? soma, soma_lancamentos: soma,
    banco_proxima: null, banco_demais: null, proximo_fechamento: null,
    pagamento_anterior_em: pg.length ? pg[pg.length - 1].iso : null,
    pagamento_anterior_valor: pg.length ? Math.round(pg.reduce((s, x) => s + x.valor, 0) * 100) / 100 : null,
    lancamentos,
  };
}
