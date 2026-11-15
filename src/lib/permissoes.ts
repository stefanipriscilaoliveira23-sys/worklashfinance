export type ModuloDef = { key: string; label: string; setor: string };

/** Módulos controláveis por usuário (a chave é a rota). */
export const MODULOS: ModuloDef[] = [
  { key: "/", label: "Início", setor: "Geral" },
  { key: "/dashboard", label: "Dashboard", setor: "Geral" },
  { key: "/pesquisas", label: "Pesquisas e Documentos", setor: "Geral" },
  { key: "/receitas", label: "Receitas", setor: "Financeiro" },
  { key: "/parcelas", label: "Parcelas de Mentoria", setor: "Financeiro" },
  { key: "/despesas-empresa", label: "Despesas Empresa", setor: "Financeiro" },
  { key: "/despesas-pessoal", label: "Despesas Pessoal", setor: "Financeiro" },
  { key: "/dre", label: "DRE", setor: "Financeiro" },
  { key: "/projecao", label: "Projeção", setor: "Financeiro" },
  { key: "/pl-diario", label: "P&L Diário", setor: "Financeiro" },
  { key: "/cofrinho", label: "Cofrinho", setor: "Financeiro" },
  { key: "/dividas", label: "Dívidas", setor: "Financeiro" },
  { key: "/eventos", label: "Eventos Especiais", setor: "Financeiro" },
  { key: "/mentoria", label: "Mentoria", setor: "Mentoria" },
  { key: "/biblioteca", label: "Biblioteca de POP", setor: "Mentoria" },
  { key: "/servicos", label: "Serviços (social media)", setor: "Mentoria" },
  { key: "/scripts", label: "Scripts", setor: "Comercial" },
  { key: "/iscas", label: "Iscas", setor: "Comercial" },
  { key: "/produtos", label: "Nossos Produtos", setor: "Comercial" },
  { key: "/formularios", label: "Formulários", setor: "Comercial" },
  { key: "/agenda-reels", label: "Agenda de Reels", setor: "Marketing" },
  { key: "/campanhas", label: "Campanhas", setor: "Marketing" },
  { key: "/proibidos", label: "Números proibidos", setor: "Marketing" },
  { key: "/clientes", label: "Clientes", setor: "Clientes" },
  { key: "/agenda", label: "Agenda", setor: "Agenda" },
  { key: "/bi", label: "Business Intelligence", setor: "Administração" },
];

export const SETORES_MODULOS = Array.from(new Set(MODULOS.map((m) => m.setor)));
