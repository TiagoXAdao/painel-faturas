// Monta a visão mês a mês: meses com fatura importada usam o total real;
// meses depois da última fatura de cada cartão recebem as parcelas restantes.

export const CARTOES = {
  bradesco: { nome: "Bradesco", sigla: "B", cor: "--serie-1" },
  itau: { nome: "Itaú", sigla: "I", cor: "--serie-2" },
};

export function somaMes(mes, n) {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(a, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export function rotuloMes(mes, longo = false) {
  const [a, m] = mes.split("-").map(Number);
  return longo ? `${MESES[m - 1]}/${a}` : `${MESES[m - 1]}/${String(a).slice(2)}`;
}

const r2 = (v) => Math.round(v * 100) / 100;

export function projetar(faturas, lancamentos) {
  const porFatura = {};
  for (const l of lancamentos) (porFatura[l.fatura_id] ||= []).push(l);

  const meses = {}; // mes -> { bradesco: {valor, tipo}, itau: {...}, itens: [] }
  const garantir = (mes) => (meses[mes] ||= { mes, cartoes: {}, parcelas: [] });
  const parcelasAtivas = [];

  for (const cartao of Object.keys(CARTOES)) {
    const fs = faturas.filter((f) => f.cartao === cartao).sort((a, b) => a.mes_ref.localeCompare(b.mes_ref));
    if (!fs.length) continue;
    for (const f of fs) garantir(f.mes_ref).cartoes[cartao] = { valor: Number(f.total ?? f.soma_lancamentos), tipo: "real", fatura: f };

    const ultima = fs[fs.length - 1];
    for (const l of porFatura[ultima.id] || []) {
      if (!l.parcela || !l.total_parcelas || l.parcela >= l.total_parcelas) continue;
      const restantes = l.total_parcelas - l.parcela;
      parcelasAtivas.push({
        cartao,
        descricao: l.descricao,
        valor: Number(l.valor),
        parcela: l.parcela,
        total_parcelas: l.total_parcelas,
        faltam: restantes,
        restante: r2(Number(l.valor) * restantes),
        ultima_parcela: somaMes(ultima.mes_ref, restantes),
      });
      for (let i = 1; i <= restantes; i++) {
        const mes = somaMes(ultima.mes_ref, i);
        const m = garantir(mes);
        const c = (m.cartoes[cartao] ||= { valor: 0, tipo: "previsto" });
        c.valor = r2(c.valor + Number(l.valor));
        m.parcelas.push({ cartao, descricao: l.descricao, valor: Number(l.valor), parcela: l.parcela + i, total_parcelas: l.total_parcelas });
      }
    }
  }

  // Preenche meses sem nenhuma fatura entre o primeiro e o último (ex.: um mês não importado)
  const chaves = Object.keys(meses).sort();
  for (let m = chaves[0]; m && m < chaves[chaves.length - 1]; m = somaMes(m, 1)) garantir(m);
  const lista = Object.values(meses).sort((a, b) => a.mes.localeCompare(b.mes));
  for (const m of lista) m.total = r2(Object.values(m.cartoes).reduce((s, c) => s + c.valor, 0));
  // Terminando primeiro: menos parcelas faltando; empate -> parcela mais adiantada; depois maior valor.
  parcelasAtivas.sort((a, b) => a.faltam - b.faltam || b.parcela / b.total_parcelas - a.parcela / a.total_parcelas || b.valor - a.valor);
  return { meses: lista, parcelasAtivas };
}

// Fatura EM ABERTO do cartão na data `hoje` (YYYY-MM-DD): a seguinte à última importada, enquanto a
// data de fechamento prevista não chegar; passou dela, a aberta é a do mês seguinte.
export function faturaEmAberto(cartao, faturas, hoje) {
  const fs = faturas.filter((f) => f.cartao === cartao).sort((a, b) => a.mes_ref.localeCompare(b.mes_ref));
  const ult = fs[fs.length - 1];
  if (!ult) return null;
  // Se a última importada é a própria fatura aberta (planilha), é ela que está em aberto; o fechamento
  // dela vem da fatura anterior (que avisou "previsão de fechamento da próxima fatura").
  let mes = ult.aberta ? ult.mes_ref : somaMes(ult.mes_ref, 1);
  let fecha = (ult.aberta ? fs[fs.length - 2]?.proximo_fechamento : ult.proximo_fechamento) || null;
  while (fecha && fecha < hoje) { // já fechou e ainda não foi importada
    mes = somaMes(mes, 1);
    const [a, m, d] = fecha.split("-").map(Number);
    const prox = new Date(a, m, Math.min(d, new Date(a, m + 1, 0).getDate()));
    fecha = `${prox.getFullYear()}-${String(prox.getMonth() + 1).padStart(2, "0")}-${String(prox.getDate()).padStart(2, "0")}`;
  }
  return { cartao, mes, fecha };
}

export function mesEmAberto(cartoes, faturas, hoje) {
  const abertas = cartoes.map((c) => faturaEmAberto(c, faturas, hoje)).filter(Boolean);
  return abertas.length ? abertas.map((a) => a.mes).sort()[0] : null;
}

// "Resumo financeiro · já comprometido", total de todos os cartões: soma da fatura em aberto em diante.
export function totalComprometido(faturas, lancamentos, hoje) {
  const ref = mesEmAberto(Object.keys(CARTOES), faturas, hoje);
  const futuros = projetar(faturas, lancamentos).meses.filter((m) => ref && m.mes >= ref);
  return { total: r2(futuros.reduce((s, m) => s + m.total, 0)), ate: futuros.filter((m) => m.total).pop()?.mes || null };
}

// Quadro "Fatura em aberto · mês": total, valor de cada cartão (parcial = ainda não fechou) e fechamentos.
export function resumoFaturaAberta(faturas, lancamentos, hoje, cartoes = Object.keys(CARTOES)) {
  const mes = mesEmAberto(cartoes, faturas, hoje);
  if (!mes) return null;
  const m = projetar(faturas, lancamentos).meses.find((x) => x.mes === mes) || { cartoes: {}, total: 0 };
  return {
    mes,
    total: m.total,
    cartoes: cartoes.filter((c) => m.cartoes[c]).map((c) => ({
      cartao: c, valor: m.cartoes[c].valor, parcial: faturas.some((f) => f.cartao === c && f.mes_ref === mes && f.aberta),
    })),
    fechamentos: cartoes.map((c) => faturaEmAberto(c, faturas, hoje)).filter((a) => a && a.mes === mes && a.fecha)
      .map((a) => ({ cartao: a.cartao, data: a.fecha })),
  };
}
