// Classifica cada lançamento numa categoria a partir da descrição (palavras-chave).
// Calculado na hora, sem mudar o banco. Ajuste as listas à vontade.

export const CATEGORIAS = [
  { id: "online", nome: "Compras online", cor: "#257de0", re: /AMAZON(?!PRIME)|AMAZONMKTPLC|MERCADOLIVRE|MERCADOL|SHOPEE|TIKTOK|EBN\*|NUVEM|MAGALU|ALIEXPRESS|SHEIN/i },
  { id: "saude", nome: "Saúde e farmácia", cor: "#00b894", re: /RAIA|DROGASIL|FARMAC|DROGARIA|PAGUE MENOS|VACINA|CLINIC|HOSPITAL|LABORAT/i },
  { id: "mercado", nome: "Mercado e alimentação", cor: "#f2a600", re: /ASSAI|ATACAD|MERCAD(?!OLIVRE|OL)|SUPERMERC|ACAI|BURGUER|BURGER|DOCES|BISCOITO|MASSAS|IFOOD|RESTAUR|PADARIA|LANCH|PIZZ/i },
  { id: "casa", nome: "Casa e eletro", cor: "#ee7fac", re: /MIDEA|SAMSUNG|ELECTROLUX|CONDOMIN|LEROY|TOKSTOK|CASAS BAHIA|FAST SHOP/i },
  { id: "vestuario", nome: "Vestuário e bebê", cor: "#6a4ce2", re: /RENNER|RCHLO|RIACHUELO|INDITEX|ZARA|HAVAIANAS|LINGERI|C&A|BABY|KIDS/i },
  { id: "servicos", nome: "Assinaturas e transporte", cor: "#008a17", re: /APPLE\.COM|AMAZONPRIME|NETFLIX|SPOTIFY|GOOGLE|UBER|99APP|PETROBRAS|POSTO|SHELL|IPIRANGA|ACADEM|DUMBBELL|APP \*/i },
];
export const OUTROS = { id: "outros", nome: "Outros", cor: "#9a968c" };

export function categoria(desc) {
  const junto = desc.replace(/\s+/g, "");
  return CATEGORIAS.find((c) => c.re.test(desc) || c.re.test(junto)) || OUTROS;
}
