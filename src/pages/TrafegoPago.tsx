import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Area, ComposedChart, CartesianGrid, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import {
  ArrowDownRight, ArrowLeftRight, ArrowUpRight, CalendarDays, Download, Image as ImageIcon, Info,
  Bot, CircleDot, FileText, Loader2, MousePointerClick, Settings2, ShoppingCart, Sparkles, TrendingUp, Users,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// Tráfego pago: o centro de performance dos anúncios.
// Os números vêm da Torre de Controle (gasto da Meta por dia, pixel próprio e vendas das
// plataformas) pela ponte `trafego` no Supabase. Aqui só se desenha. Faturamento, ROAS e
// ticket contam o LÍQUIDO, igual à aba Tráfego da Torre. A meta de ROAS e o limite de
// investimento do mês ficam em `trafego_metas`, porque só ela decide.

// ───────────────────────── tipos ─────────────────────────
type Dia = { dia: string; investimento: number; vendas: number; faturamento: number; visitas: number; cliques: number; roas: number; lucro: number };
type Resumo = {
  periodo: { de: string; ate: string };
  dinheiro: {
    investimento: number; faturamentoBruto: number; faturamentoLiquido: number; custoFixo: number; lucro: number;
    roas: number; ticketMedio: number; cpa: number; custoPorCheckout: number; margem: number;
  };
  vendas: { pagas: number; aguardando: number; valorAguardando: number; reembolsadas: number };
  trafego: {
    impressoes: number; alcance: number; cliques: number; cliquesLink: number; cpm: number; cpc: number; ctr: number;
    visitas: number; leads: number; checkouts: number; aproveitamentoClique: number;
  };
  meta: { lpViews: number; conversas: number };
  confiabilidade: { vendasExatas: number; vendasPorUtm: number; vendasSemOrigem: number; cobertura: number };
  pixelDesde: string | null;
  serie: Dia[];
};
type Peca = {
  id: string; nome: string; thumbUrl: string | null; status: string | null; campanhaNome: string | null;
  investimento: number; impressoes: number; frequencia: number; cliquesLink: number; cliques: number;
  visitas: number; checkouts: number; vendas: number; faturamento: number; roas: number; lucro: number;
  cpa: number; ctr: number; cpc: number; conversas: number;
};
type Analise = { id?: string | number; criada_em?: string; criadoEm?: string; titulo?: string; texto?: string; resumo?: string; conteudo?: string };
type Metas = { meta_roas: number; limite_mensal: number };

// ───────────────────────── ponte ─────────────────────────
async function ponte<T>(corpo: Record<string, unknown>): Promise<T> {
  const { data: sessao } = await supabase.auth.getSession();
  const token = sessao.session?.access_token;
  if (!token) throw new Error("Sessão expirada. Entre de novo.");
  const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/trafego`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(corpo),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(body?.erro ?? "Não consegui falar com a Torre de Controle.");
  return (body?.data ?? body) as T;
}

// ───────────────────────── datas e números ─────────────────────────
const TZ = "America/Sao_Paulo";
const MESES = ["jan.", "fev.", "mar.", "abr.", "mai.", "jun.", "jul.", "ago.", "set.", "out.", "nov.", "dez."];
const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

const hojeSP = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
const paraData = (s: string) => new Date(`${s}T12:00:00`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const somaDias = (s: string, n: number) => { const d = paraData(s); d.setDate(d.getDate() + n); return iso(d); };
const diasEntre = (a: string, b: string) => Math.round((paraData(b).getTime() - paraData(a).getTime()) / 86400000) + 1;

type PeriodoId = "mes" | "mes_passado" | "7" | "30" | "90";
const PERIODOS: { id: PeriodoId; nome: string }[] = [
  { id: "mes", nome: "Este mês" },
  { id: "mes_passado", nome: "Mês passado" },
  { id: "7", nome: "Últimos 7 dias" },
  { id: "30", nome: "Últimos 30 dias" },
  { id: "90", nome: "Últimos 90 dias" },
];

function intervalo(id: PeriodoId): { de: string; ate: string } {
  const hoje = hojeSP();
  if (id === "mes") return { de: hoje.slice(0, 8) + "01", ate: hoje };
  if (id === "mes_passado") {
    const d = paraData(hoje.slice(0, 8) + "01");
    d.setDate(0);
    const fim = iso(d);
    return { de: fim.slice(0, 8) + "01", ate: fim };
  }
  const n = Number(id);
  return { de: somaDias(hoje, -(n - 1)), ate: hoje };
}

function anterior(p: { de: string; ate: string }) {
  const n = diasEntre(p.de, p.ate);
  return { de: somaDias(p.de, -n), ate: somaDias(p.de, -1) };
}

const rotuloPeriodo = (p: { de: string; ate: string }) => {
  const a = paraData(p.de), b = paraData(p.ate);
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear())
    return `${String(a.getDate()).padStart(2, "0")}–${String(b.getDate()).padStart(2, "0")} ${MESES[b.getMonth()]} ${b.getFullYear()}`;
  return `${a.getDate()} ${MESES[a.getMonth()]} – ${b.getDate()} ${MESES[b.getMonth()]} ${b.getFullYear()}`;
};
const diaCurto = (s: string) => { const d = paraData(s); return `${String(d.getDate()).padStart(2, "0")} de ${MESES[d.getMonth()].replace(".", "")}`; };

const reais = (v: number, casas = 2) =>
  (v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: casas, maximumFractionDigits: casas });
const inteiro = (v: number) => Math.round(v ?? 0).toLocaleString("pt-BR");
const pct = (v: number, casas = 1) => `${((v ?? 0) * 100).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`;
const vezes = (v: number) => `${(v ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`;
const milhar = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : inteiro(v));

/** Variação contra o período anterior. `null` quando não dá pra comparar. */
const variacao = (atual: number, antes: number | undefined) => {
  if (antes === undefined || !antes) return null;
  return (atual - antes) / Math.abs(antes);
};

// ───────────────────────── peças visuais ─────────────────────────
function Selo({ v, inverter = false, pontos = false }: { v: number | null; inverter?: boolean; pontos?: boolean }) {
  if (v === null || !Number.isFinite(v)) return null;
  const subiu = v >= 0;
  const bom = inverter ? !subiu : subiu;
  const Icone = subiu ? ArrowUpRight : ArrowDownRight;
  const texto = pontos
    ? `${Math.abs(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} p.p.`
    : `${Math.abs(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${bom ? "bg-[hsl(var(--success)/0.1)] text-[hsl(var(--success))]" : "bg-destructive/10 text-destructive"}`}>
      <Icone className="h-3 w-3" />{texto}
    </span>
  );
}

function Dica({ texto }: { texto: string }) {
  return (
    <span title={texto} className="cursor-help text-muted-foreground/70 hover:text-muted-foreground">
      <Info className="h-4 w-4" />
    </span>
  );
}

function Cartao({ titulo, valor, delta, legenda, dica, extra, destaque = false, inverter = false, pontos = false }: {
  titulo: string; valor: string; delta: number | null; legenda: string; dica: string; extra?: React.ReactNode;
  destaque?: boolean; inverter?: boolean; pontos?: boolean;
}) {
  return (
    <div className={`rounded-2xl border p-5 ${destaque ? "border-primary/25 bg-primary/[0.06]" : "border-border bg-card"}`}>
      <div className="flex items-start justify-between">
        <p className="text-sm text-muted-foreground">{titulo}</p>
        <Dica texto={dica} />
      </div>
      <p className="mt-3 text-[2rem] font-bold leading-none tracking-tight tabular-nums">{valor}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Selo v={delta} inverter={inverter} pontos={pontos} />
        <span>{legenda}</span>
      </div>
      {extra}
    </div>
  );
}

function Bloco({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-border bg-card p-6 ${className}`}>{children}</section>;
}

function Anel({ parte }: { parte: number }) {
  const r = 62, c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(1, parte));
  const passou = parte > 1;
  return (
    <svg viewBox="0 0 160 160" className="h-44 w-44">
      <circle cx="80" cy="80" r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth="14" />
      <circle
        cx="80" cy="80" r={r} fill="none" strokeWidth="14" strokeLinecap="round"
        stroke={passou ? "hsl(var(--destructive))" : "hsl(var(--primary))"}
        strokeDasharray={`${c * p} ${c}`} transform="rotate(-90 80 80)"
      />
      <text x="80" y="82" textAnchor="middle" className="fill-foreground" style={{ fontSize: 30, fontWeight: 700 }}>
        {Math.round(parte * 100)}%
      </text>
      <text x="80" y="102" textAnchor="middle" className="fill-muted-foreground" style={{ fontSize: 10 }}>do orçamento</text>
    </svg>
  );
}

// ───────────────────────── página ─────────────────────────
export default function TrafegoPago() {
  const qc = useQueryClient();
  const [periodoId, setPeriodoId] = useState<PeriodoId>("mes");
  const [origem, setOrigem] = useState<string>("todas");
  const [somentePago, setSomentePago] = useState(true);
  const [comparar, setComparar] = useState(true);
  const [grafico, setGrafico] = useState<"receita" | "roas">("receita");
  const [editarMetas, setEditarMetas] = useState(false);

  const periodo = useMemo(() => intervalo(periodoId), [periodoId]);
  const periodoAntes = useMemo(() => anterior(periodo), [periodo]);
  const mesAtual = useMemo(() => intervalo("mes"), []);
  const filtro = { origem: origem === "todas" ? undefined : origem, somentePago };

  const resumo = useQuery({
    queryKey: ["trafego", "resumo", periodo, filtro],
    queryFn: () => ponte<Resumo>({ rota: "resumo", ...periodo, ...filtro }),
  });
  const resumoAntes = useQuery({
    queryKey: ["trafego", "resumo", periodoAntes, filtro],
    queryFn: () => ponte<Resumo>({ rota: "resumo", ...periodoAntes, ...filtro }),
    enabled: comparar,
  });
  // O controle do orçamento é sempre do mês corrente, sem filtro, pra bater com o limite.
  const resumoMes = useQuery({
    queryKey: ["trafego", "resumo", mesAtual, "mes-cheio"],
    queryFn: () => ponte<Resumo>({ rota: "resumo", ...mesAtual, somentePago: false }),
  });
  const campanhas = useQuery({
    queryKey: ["trafego", "campanhas", periodo, filtro],
    queryFn: () => ponte<Peca[]>({ rota: "hierarquia", nivel: "CAMPANHA", ...periodo, ...filtro }),
  });
  const anuncios = useQuery({
    queryKey: ["trafego", "anuncios", periodo, filtro],
    queryFn: () => ponte<Peca[]>({ rota: "hierarquia", nivel: "ANUNCIO", ...periodo, ...filtro }),
  });
  const analises = useQuery({
    queryKey: ["trafego", "analises"],
    queryFn: () => ponte<Analise[]>({ rota: "analises" }),
  });
  const metas = useQuery({
    queryKey: ["trafego", "metas"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("trafego_metas").select("meta_roas, limite_mensal").eq("id", 1).single();
      if (error) throw error;
      return { meta_roas: Number(data.meta_roas), limite_mensal: Number(data.limite_mensal) } as Metas;
    },
  });

  const r = resumo.data;
  const a = comparar ? resumoAntes.data : undefined;
  const meta = metas.data ?? { meta_roas: 3, limite_mensal: 3000 };

  const custoTotal = r ? r.dinheiro.investimento + r.dinheiro.custoFixo : 0;
  const roi = r && custoTotal ? r.dinheiro.lucro / custoTotal : 0;
  const roiAntes = a && a.dinheiro.investimento + a.dinheiro.custoFixo
    ? a.dinheiro.lucro / (a.dinheiro.investimento + a.dinheiro.custoFixo) : undefined;

  // Série do gráfico: o período anterior entra alinhado dia a dia (1º com 1º).
  const serie = useMemo(() => {
    const atual = r?.serie ?? [];
    const antes = a?.serie ?? [];
    return atual.map((d, i) => ({
      dia: d.dia,
      receita: d.faturamento,
      investimento: d.investimento,
      roas: d.roas,
      receitaAntes: antes[i]?.faturamento ?? null,
      roasAntes: antes[i]?.roas ?? null,
    }));
  }, [r, a]);

  const investidoMes = resumoMes.data?.dinheiro.investimento ?? 0;
  const usoOrcamento = meta.limite_mensal ? investidoMes / meta.limite_mensal : 0;
  const hoje = hojeSP();
  const diaDoMes = Number(hoje.slice(8, 10));
  const diasNoMes = new Date(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)), 0).getDate();
  const projecaoMes = diaDoMes ? (investidoMes / diaDoMes) * diasNoMes : 0;

  const exportar = () => {
    if (!r) return;
    const linhas = [
      ["Tráfego pago", rotuloPeriodo(periodo)],
      [],
      ["Investimento", r.dinheiro.investimento],
      ["Faturamento líquido", r.dinheiro.faturamentoLiquido],
      ["ROAS", r.dinheiro.roas],
      ["Lucro", r.dinheiro.lucro],
      ["Vendas", r.vendas.pagas],
      ["CPA", r.dinheiro.cpa],
      [],
      ["Campanha", "Status", "Investimento", "Faturamento", "ROAS", "Vendas", "CPA", "CTR"],
      ...(campanhas.data ?? []).map((c) => [c.nome, c.status ?? "", c.investimento, c.faturamento, c.roas, c.vendas, c.cpa, c.ctr]),
    ];
    const csv = linhas.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `trafego-pago-${periodo.de}-a-${periodo.ate}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const irPara = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 animate-fade-in">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground">
            Marketing <span className="mx-1.5">/</span> <span className="font-medium text-foreground">Tráfego pago</span>
          </p>
          <p className="mt-5 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Seu centro de performance</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight md:text-4xl">
            Visão de tráfego pago<span className="text-primary">.</span>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">Do primeiro clique ao dinheiro na conta. Tudo o que move o seu resultado.</p>
        </div>
        <Button variant="outline" onClick={exportar} disabled={!r} className="rounded-xl">
          <Download className="mr-2 h-4 w-4" /> Exportar relatório
        </Button>
      </div>

      {/* Filtros */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={periodoId} onValueChange={(v) => setPeriodoId(v as PeriodoId)}>
            <SelectTrigger className="h-10 w-auto min-w-[190px] rounded-xl bg-card">
              <CalendarDays className="mr-2 h-4 w-4 text-muted-foreground" />
              <span>{rotuloPeriodo(periodo)}</span>
            </SelectTrigger>
            <SelectContent>
              {PERIODOS.map((p) => <SelectItem key={p.id} value={p.id}>{p.nome}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={origem} onValueChange={setOrigem}>
            <SelectTrigger className="h-10 w-auto min-w-[180px] rounded-xl bg-card"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="todas">Todas as plataformas</SelectItem>
              <SelectItem value="META">Meta (Instagram e Facebook)</SelectItem>
              <SelectItem value="GOOGLE">Google</SelectItem>
              <SelectItem value="TIKTOK">TikTok</SelectItem>
            </SelectContent>
          </Select>
          <label className="flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-input bg-card px-3 text-sm">
            <Switch checked={somentePago} onCheckedChange={setSomentePago} />
            Só venda que veio de anúncio
          </label>
          <button
            onClick={() => setComparar((c) => !c)}
            className={`ml-auto flex items-center gap-1.5 text-xs ${comparar ? "text-foreground" : "text-muted-foreground"}`}
          >
            <ArrowLeftRight className="h-3.5 w-3.5" /> {comparar ? "vs. período anterior" : "sem comparação"}
          </button>
        </div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1"><Info className="h-3 w-3" /> Dados da Torre de Controle</span>
          <span>· Faturamento líquido, o que cai na conta</span>
          {r && <span>· {pct(r.confiabilidade.cobertura, 0)} das vendas com o anúncio provado</span>}
          {comparar && <span>· Comparando com {rotuloPeriodo(periodoAntes)}</span>}
        </p>
      </div>

      {/* Navegação da página */}
      <nav className="sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto bg-background/90 px-1 py-2 backdrop-blur">
        {[
          ["visao", "Visão geral"], ["funil", "Funil de conversão"], ["campanhas", "Campanhas"],
          ["criativos", "Criativos"], ["publico", "Público"], ["analises", "Análises do agente"], ["fontes", "Fontes de dados"],
        ].map(([id, nome]) => (
          <button key={id} onClick={() => irPara(id)}
            className="whitespace-nowrap rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-muted-foreground hover:border-primary/40 hover:text-foreground">
            {nome}
          </button>
        ))}
      </nav>

      {resumo.isError && (
        <Bloco><p className="text-sm text-destructive">{(resumo.error as Error).message}</p></Bloco>
      )}

      {/* Cartões */}
      <div id="visao" className="grid scroll-mt-16 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {!r ? (
          Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-40 animate-pulse rounded-2xl border border-border bg-card" />)
        ) : (
          <>
            <Cartao
              titulo="Investimento" valor={reais(r.dinheiro.investimento)}
              delta={variacao(r.dinheiro.investimento, a?.dinheiro.investimento)} inverter
              legenda="em mídia paga" dica="Quanto foi gasto nos anúncios no período, direto da Meta."
            />
            <Cartao
              titulo="Receita atribuída" valor={reais(r.dinheiro.faturamentoLiquido)}
              delta={variacao(r.dinheiro.faturamentoLiquido, a?.dinheiro.faturamentoLiquido)}
              legenda={`em ${inteiro(r.vendas.pagas)} ${r.vendas.pagas === 1 ? "venda" : "vendas"}`}
              dica="Faturamento líquido das vendas que vieram de anúncio (já sem a taxa da plataforma)."
            />
            <Cartao
              titulo="ROAS" valor={vezes(r.dinheiro.roas)}
              delta={variacao(r.dinheiro.roas, a?.dinheiro.roas)}
              legenda="retorno sobre mídia"
              dica="Quantos reais voltaram pra cada real investido."
              extra={
                <div className="mt-3 flex items-center gap-2 text-[11px] text-muted-foreground">
                  <span className="h-1 w-8 rounded-full bg-primary" /> Meta {vezes(meta.meta_roas)}
                </div>
              }
            />
            <Cartao
              destaque titulo="ROI" valor={pct(roi)}
              delta={roiAntes !== undefined ? roi - roiAntes : null} pontos
              legenda="retorno sobre o custo total"
              dica="Lucro dividido pelo custo total (anúncio mais o custo fixo por venda configurado na Torre)."
              extra={<p className="mt-2 text-[11px] text-muted-foreground">Lucro estimado: {reais(r.dinheiro.lucro)}</p>}
            />
          </>
        )}
      </div>

      {/* Leitura do período */}
      {r && <Leitura r={r} metaRoas={meta.meta_roas} onAnalisar={() => irPara("campanhas")} />}

      {/* Gráfico + orçamento */}
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Bloco>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Evolução dos resultados</h2>
              <p className="text-sm text-muted-foreground">O que entra e o que volta pro seu negócio.</p>
            </div>
            <div className="flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
              {(["receita", "roas"] as const).map((g) => (
                <button key={g} onClick={() => setGrafico(g)}
                  className={`rounded-md px-3 py-1 ${grafico === g ? "bg-card font-medium shadow-sm" : "text-muted-foreground"}`}>
                  {g === "receita" ? "Receita" : "ROAS"}
                </button>
              ))}
            </div>
          </div>
          {r && (
            <div className="mt-4 flex items-center gap-2">
              <p className="text-3xl font-bold tracking-tight tabular-nums">
                {grafico === "receita" ? reais(r.dinheiro.faturamentoLiquido) : vezes(r.dinheiro.roas)}
              </p>
              <Selo v={grafico === "receita"
                ? variacao(r.dinheiro.faturamentoLiquido, a?.dinheiro.faturamentoLiquido)
                : variacao(r.dinheiro.roas, a?.dinheiro.roas)} />
            </div>
          )}
          <div className="mt-2 flex flex-wrap justify-end gap-4 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-primary" /> {grafico === "receita" ? "Receita atual" : "ROAS"}</span>
            {comparar && <span className="flex items-center gap-1.5"><span className="h-0 w-4 border-t-2 border-dashed border-muted-foreground/60" /> Período anterior</span>}
            {grafico === "receita" && <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[hsl(var(--warning))]" /> Investimento</span>}
            {grafico === "roas" && <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[hsl(var(--warning))]" /> Meta</span>}
          </div>
          <div className="mt-2 h-[260px]">
            {resumo.isLoading ? (
              <div className="flex h-full items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={serie} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="trafegoArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.18} />
                      <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="hsl(var(--border))" />
                  <XAxis dataKey="dia" tickFormatter={diaCurto} tickLine={false} axisLine={false}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} minTickGap={40} />
                  <YAxis tickLine={false} axisLine={false} width={48}
                    tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                    tickFormatter={(v) => (grafico === "receita" ? milhar(v) : `${Number(v).toLocaleString("pt-BR")}x`)} />
                  <Tooltip
                    contentStyle={{ borderRadius: 12, border: "1px solid hsl(var(--border))", fontSize: 12 }}
                    labelFormatter={(l) => diaCurto(String(l))}
                    formatter={(v: number, nome: string) => {
                      const rotulos: Record<string, string> = {
                        receita: "Receita", receitaAntes: "Período anterior", investimento: "Investimento",
                        roas: "ROAS", roasAntes: "Período anterior",
                      };
                      return [nome.startsWith("roas") ? vezes(v) : reais(v), rotulos[nome] ?? nome];
                    }}
                  />
                  {grafico === "receita" ? (
                    <>
                      <Area type="monotone" dataKey="receita" stroke="hsl(var(--primary))" strokeWidth={2.5} fill="url(#trafegoArea)" />
                      {comparar && <Line type="monotone" dataKey="receitaAntes" stroke="hsl(var(--muted-foreground))" strokeOpacity={0.6} strokeDasharray="4 4" dot={false} strokeWidth={1.5} />}
                      <Line type="monotone" dataKey="investimento" stroke="hsl(var(--warning))" dot={false} strokeWidth={1.75} />
                    </>
                  ) : (
                    <>
                      <Area type="monotone" dataKey="roas" stroke="hsl(var(--primary))" strokeWidth={2.5} fill="url(#trafegoArea)" />
                      {comparar && <Line type="monotone" dataKey="roasAntes" stroke="hsl(var(--muted-foreground))" strokeOpacity={0.6} strokeDasharray="4 4" dot={false} strokeWidth={1.5} />}
                      <Line type="monotone" dataKey={() => meta.meta_roas} stroke="hsl(var(--warning))" dot={false} strokeWidth={1.5} />
                    </>
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </Bloco>

        <Bloco>
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-lg font-semibold">Controle do investimento</h2>
              <p className="text-sm text-muted-foreground">Orçamento de mídia de {MESES_LONGOS[Number(hoje.slice(5, 7)) - 1]}</p>
            </div>
            <button onClick={() => setEditarMetas(true)} title="Mudar limite e meta" className="text-muted-foreground hover:text-foreground">
              <Settings2 className="h-5 w-5" />
            </button>
          </div>
          <div className="my-4 flex justify-center">
            {resumoMes.isLoading ? <Loader2 className="my-16 h-5 w-5 animate-spin text-muted-foreground" /> : <Anel parte={usoOrcamento} />}
          </div>
          <dl className="space-y-2.5 text-sm">
            <div className="flex justify-between"><dt className="text-muted-foreground">Investido no mês</dt><dd className="font-semibold tabular-nums">{reais(investidoMes)}</dd></div>
            <div className="flex justify-between"><dt className="text-muted-foreground">Limite mensal</dt><dd className="font-semibold tabular-nums">{reais(meta.limite_mensal)}</dd></div>
            <div className="flex justify-between"><dt className="text-muted-foreground">No ritmo de hoje, fecha o mês em</dt><dd className="font-semibold tabular-nums">{reais(projecaoMes)}</dd></div>
          </dl>
          <div className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
            <p className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${usoOrcamento > 1 ? "bg-destructive" : "bg-[hsl(var(--success))]"}`} />
              {usoOrcamento > 1
                ? `${reais(investidoMes - meta.limite_mensal)} acima do limite`
                : `${reais(meta.limite_mensal - investidoMes)} disponíveis no orçamento`}
            </p>
            <p className="mt-1">Considera todas as campanhas do mês, sem filtro.</p>
          </div>
        </Bloco>
      </div>

      {/* Funil */}
      <div id="funil" className="scroll-mt-16">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold">A atenção que vira oportunidade</h2>
            <p className="text-sm text-muted-foreground">Volume, custo e quanto passa de uma etapa pra outra.</p>
          </div>
        </div>
        {r ? <Funil r={r} a={a} /> : <div className="h-36 animate-pulse rounded-2xl border border-border bg-card" />}
        {r?.pixelDesde && r.pixelDesde.slice(0, 10) > periodo.de && (
          <p className="mt-2 text-[11px] text-muted-foreground">
            O pixel começou a gravar visitas em {new Date(r.pixelDesde).toLocaleDateString("pt-BR")}; antes disso as etapas de visita ficam vazias.
          </p>
        )}
      </div>

      {/* Campanhas */}
      <Bloco className="scroll-mt-16" >
        <div id="campanhas" className="scroll-mt-20" />
        <h2 className="text-lg font-semibold">Campanhas</h2>
        <p className="text-sm text-muted-foreground">Da que mais investiu pra que menos investiu no período.</p>
        <Campanhas linhas={campanhas.data} carregando={campanhas.isLoading} metaRoas={meta.meta_roas} />
      </Bloco>

      {/* Criativos */}
      <div id="criativos" className="scroll-mt-16">
        <h2 className="text-xl font-semibold">Criativos</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Cada anúncio com o que gastou e o que trouxe. Só vale julgar depois de {reais(100, 0)} gastos, e frequência acima de 3 é sinal de cansaço.
        </p>
        <Criativos linhas={anuncios.data} carregando={anuncios.isLoading} metaRoas={meta.meta_roas} />
      </div>

      {/* Público */}
      <Bloco className="scroll-mt-16">
        <div id="publico" className="scroll-mt-20" />
        <Publico periodo={periodo} />
      </Bloco>

      {/* Análises */}
      <Bloco className="scroll-mt-16">
        <div id="analises" className="scroll-mt-20" />
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-semibold">Análises do agente gestor de tráfego</h2>
        </div>
        <p className="text-sm text-muted-foreground">O que o agente leu nas rodadas das 8h, 13h e 19h.</p>
        <Analises itens={analises.data} carregando={analises.isLoading} erro={analises.error as Error | null} />
      </Bloco>

      {/* Fontes de dados */}
      <div id="fontes" className="scroll-mt-16">
        <h2 className="text-xl font-semibold">Fontes de dados</h2>
        <p className="mb-3 text-sm text-muted-foreground">De onde vem cada número desta página e se a ligação está funcionando agora.</p>
        <Fontes />
      </div>

      <MetasDialog
        aberto={editarMetas} onFechar={() => setEditarMetas(false)} metas={meta}
        onSalvo={() => qc.invalidateQueries({ queryKey: ["trafego", "metas"] })}
      />
    </div>
  );
}

// ───────────────────────── leitura do período ─────────────────────────
function Leitura({ r, metaRoas, onAnalisar }: { r: Resumo; metaRoas: number; onAnalisar: () => void }) {
  const d = r.dinheiro;
  let titulo: string, texto: string, bom: boolean;
  if (!d.investimento) {
    titulo = "Nenhum real investido em anúncio neste período.";
    texto = "Quando uma campanha rodar, o retorno aparece aqui.";
    bom = true;
  } else if (!r.vendas.pagas) {
    titulo = "Ainda sem venda de anúncio neste período.";
    texto = `${reais(d.investimento)} investidos, ${inteiro(r.trafego.cliquesLink)} cliques no link e ${inteiro(r.meta.conversas)} conversas iniciadas. Vale olhar o funil pra ver onde a pessoa para.`;
    bom = false;
  } else if (d.roas >= metaRoas) {
    titulo = "Seu retorno está acima da meta de ROAS.";
    texto = `${vezes(d.roas)} de retorno por real investido. CPA de ${reais(d.cpa)}. Compare margem e volume antes de mexer no orçamento.`;
    bom = true;
  } else {
    titulo = "Seu retorno está abaixo da meta de ROAS.";
    texto = `${vezes(d.roas)} contra a meta de ${vezes(metaRoas)}. CPA de ${reais(d.cpa)}. Veja quais campanhas puxam o número pra baixo.`;
    bom = false;
  }
  return (
    <div className={`flex flex-wrap items-center gap-4 rounded-2xl border px-5 py-4 ${bom ? "border-primary/20 bg-primary/[0.05]" : "border-[hsl(var(--warning)/0.3)] bg-[hsl(var(--warning)/0.07)]"}`}>
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${bom ? "bg-primary/10 text-primary" : "bg-[hsl(var(--warning)/0.15)] text-[hsl(var(--warning))]"}`}>
        <Sparkles className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{titulo}</p>
        <p className="text-sm text-muted-foreground">{texto}</p>
      </div>
      <button onClick={onAnalisar} className="flex items-center gap-1.5 text-sm font-medium hover:text-primary">
        Analisar campanhas <ArrowUpRight className="h-4 w-4" />
      </button>
    </div>
  );
}

// ───────────────────────── funil ─────────────────────────
function Funil({ r, a }: { r: Resumo; a?: Resumo }) {
  const inv = r.dinheiro.investimento;
  const cliques = r.trafego.cliquesLink || r.trafego.cliques;
  const cliquesAntes = a ? a.trafego.cliquesLink || a.trafego.cliques : undefined;
  const etapas = [
    { nome: "Impressões", valor: r.trafego.impressoes, antes: a?.trafego.impressoes, custo: `CPM ${reais(r.trafego.cpm)}` },
    { nome: "Cliques no link", valor: cliques, antes: cliquesAntes, custo: `CPC ${reais(r.trafego.cpc)}`, taxa: r.trafego.ctr, taxaNome: "CTR" },
    { nome: "Conversas iniciadas", valor: r.meta.conversas, antes: a?.meta.conversas, custo: `${reais(inv / (r.meta.conversas || 1))} por conversa`, taxa: cliques ? r.meta.conversas / cliques : 0, taxaNome: "dos cliques" },
    { nome: "Visitas na página", valor: r.trafego.visitas, antes: a?.trafego.visitas, custo: `${reais(inv / (r.trafego.visitas || 1))} por visita`, taxa: cliques ? r.trafego.visitas / cliques : 0, taxaNome: "dos cliques" },
    { nome: "Checkouts", valor: r.trafego.checkouts, antes: a?.trafego.checkouts, custo: `${reais(r.dinheiro.custoPorCheckout)} por checkout`, taxa: r.trafego.visitas ? r.trafego.checkouts / r.trafego.visitas : 0, taxaNome: "das visitas" },
    { nome: "Vendas", valor: r.vendas.pagas, antes: a?.vendas.pagas, custo: `CPA ${reais(r.dinheiro.cpa)}`, taxa: r.trafego.checkouts ? r.vendas.pagas / r.trafego.checkouts : 0, taxaNome: "dos checkouts" },
  ];
  const maior = Math.max(...etapas.map((e) => e.valor), 1);
  return (
    <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
      {etapas.map((e, i) => (
        <div key={e.nome} className="rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">{String(i + 1).padStart(2, "0")} · {e.nome}</p>
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums">{inteiro(e.valor)}</p>
          <div className="mt-1"><Selo v={variacao(e.valor, e.antes)} /></div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, Math.sqrt(e.valor / maior) * 100)}%` }} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">{e.custo}</p>
          {e.taxa !== undefined && (
            <p className="text-xs text-muted-foreground"><span className="font-semibold text-foreground">{pct(e.taxa)}</span> {e.taxaNome}</p>
          )}
        </div>
      ))}
    </div>
  );
}

// ───────────────────────── campanhas ─────────────────────────
function StatusPill({ status }: { status: string | null }) {
  if (!status) return <span className="text-xs text-muted-foreground">—</span>;
  const ativo = status === "ACTIVE";
  const nome: Record<string, string> = {
    ACTIVE: "Ativa", PAUSED: "Pausada", CAMPAIGN_PAUSED: "Campanha pausada", ADSET_PAUSED: "Conjunto pausado",
    ARCHIVED: "Arquivada", DELETED: "Apagada", WITH_ISSUES: "Com problema", IN_PROCESS: "Em análise",
    PENDING_REVIEW: "Em análise", DISAPPROVED: "Reprovada",
  };
  return (
    <span className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold ${ativo ? "bg-[hsl(var(--success)/0.1)] text-[hsl(var(--success))]" : "bg-muted text-muted-foreground"}`}>
      {nome[status] ?? status}
    </span>
  );
}

function Campanhas({ linhas, carregando, metaRoas }: { linhas?: Peca[]; carregando: boolean; metaRoas: number }) {
  if (carregando) return <div className="mt-4 flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  const lista = (linhas ?? []).filter((l) => l.investimento > 0 || l.vendas > 0).sort((x, y) => y.investimento - x.investimento);
  if (!lista.length) return <p className="mt-4 text-sm text-muted-foreground">Nenhuma campanha com gasto no período.</p>;
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead>
          <tr className="rounded-lg bg-muted/50 text-left text-xs text-muted-foreground">
            <th className="rounded-l-lg px-3 py-2.5 font-medium">Campanha</th>
            <th className="px-3 py-2.5 font-medium">Status</th>
            <th className="px-3 py-2.5 text-right font-medium">Investimento</th>
            <th className="px-3 py-2.5 text-right font-medium">Receita</th>
            <th className="px-3 py-2.5 text-right font-medium">ROAS</th>
            <th className="px-3 py-2.5 text-right font-medium">Vendas</th>
            <th className="px-3 py-2.5 text-right font-medium">CPA</th>
            <th className="rounded-r-lg px-3 py-2.5 text-right font-medium">CTR</th>
          </tr>
        </thead>
        <tbody>
          {lista.map((c) => (
            <tr key={c.id} className="border-b border-border last:border-0">
              <td className="max-w-[320px] truncate px-3 py-3 font-medium" title={c.nome}>{c.nome}</td>
              <td className="px-3 py-3"><StatusPill status={c.status} /></td>
              <td className="px-3 py-3 text-right tabular-nums">{reais(c.investimento)}</td>
              <td className="px-3 py-3 text-right tabular-nums">{reais(c.faturamento)}</td>
              <td className={`px-3 py-3 text-right font-semibold tabular-nums ${c.vendas ? (c.roas >= metaRoas ? "text-[hsl(var(--success))]" : "text-[hsl(var(--warning))]") : "text-muted-foreground"}`}>
                {c.vendas ? vezes(c.roas) : "—"}
              </td>
              <td className="px-3 py-3 text-right tabular-nums">{inteiro(c.vendas)}</td>
              <td className="px-3 py-3 text-right tabular-nums">{c.vendas ? reais(c.cpa) : "—"}</td>
              <td className="px-3 py-3 text-right tabular-nums">{pct(c.ctr, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ───────────────────────── criativos ─────────────────────────
function Criativos({ linhas, carregando, metaRoas }: { linhas?: Peca[]; carregando: boolean; metaRoas: number }) {
  if (carregando) return <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  const lista = (linhas ?? []).filter((l) => l.investimento > 0).sort((x, y) => y.investimento - x.investimento);
  if (!lista.length) return <Bloco><p className="text-sm text-muted-foreground">Nenhum anúncio com gasto no período.</p></Bloco>;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {lista.map((c) => {
        const cedo = c.investimento < 100;
        const cansado = c.frequencia > 3;
        let selo: { texto: string; cor: string };
        if (cedo) selo = { texto: "Cedo pra julgar", cor: "bg-muted text-muted-foreground" };
        else if (c.vendas && c.roas >= metaRoas) selo = { texto: "Acima da meta", cor: "bg-[hsl(var(--success)/0.1)] text-[hsl(var(--success))]" };
        else if (c.vendas) selo = { texto: "Abaixo da meta", cor: "bg-[hsl(var(--warning)/0.15)] text-[hsl(var(--warning))]" };
        else selo = { texto: "Sem venda ainda", cor: "bg-destructive/10 text-destructive" };
        return (
          <article key={c.id} className="overflow-hidden rounded-2xl border border-border bg-card">
            <div className="p-4">
              <div className="flex items-start gap-3">
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-muted">
                  {c.thumbUrl ? (
                    <img src={c.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center text-muted-foreground"><ImageIcon className="h-5 w-5" /></div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap gap-1">
                    <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${selo.cor}`}>{selo.texto}</span>
                    {cansado && <span className="rounded-md bg-destructive/10 px-1.5 py-0.5 text-[10px] font-semibold text-destructive">Cansando</span>}
                  </div>
                  <p className="mt-1 truncate text-sm font-semibold" title={c.nome}>{c.nome}</p>
                  <p className="truncate text-xs text-muted-foreground" title={c.campanhaNome ?? ""}>{c.campanhaNome ?? "—"}</p>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-muted/50 py-2">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Gasto</p>
                  <p className="text-sm font-semibold tabular-nums">{reais(c.investimento, 0)}</p>
                </div>
                <div className="rounded-lg bg-muted/50 py-2">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">ROAS</p>
                  <p className="text-sm font-semibold tabular-nums">{c.vendas ? vezes(c.roas) : "—"}</p>
                </div>
                <div className="rounded-lg bg-muted/50 py-2">
                  <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Vendas</p>
                  <p className="text-sm font-semibold tabular-nums">{inteiro(c.vendas)}</p>
                </div>
              </div>
              <div className="mt-3 flex justify-between text-xs text-muted-foreground">
                <span>CTR <b className="text-foreground">{pct(c.ctr, 2)}</b></span>
                <span>CPC <b className="text-foreground">{reais(c.cpc)}</b></span>
                <span>Freq. <b className={cansado ? "text-destructive" : "text-foreground"}>{c.frequencia.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}</b></span>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

// ───────────────────────── análises ─────────────────────────
function Analises({ itens, carregando, erro }: { itens?: Analise[]; carregando: boolean; erro: Error | null }) {
  const [aberta, setAberta] = useState(0);
  if (carregando) return <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  if (erro) return <p className="mt-3 text-sm text-destructive">{erro.message}</p>;
  const lista = (itens ?? []).slice(0, 5);
  if (!lista.length) return <p className="mt-3 text-sm text-muted-foreground">Nenhuma análise ainda.</p>;
  return (
    <div className="mt-4 space-y-2">
      {lista.map((x, i) => {
        const quando = x.criada_em ?? x.criadoEm;
        const texto = x.texto ?? x.conteudo ?? x.resumo ?? "";
        const titulo = x.titulo ?? (quando ? new Date(quando).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : `Rodada ${i + 1}`);
        return (
          <div key={String(x.id ?? i)} className="rounded-xl border border-border">
            <button onClick={() => setAberta(aberta === i ? -1 : i)} className="flex w-full items-center justify-between px-4 py-3 text-left">
              <span className="flex items-center gap-2 text-sm font-medium"><TrendingUp className="h-4 w-4 text-primary" />{titulo}</span>
              {quando && x.titulo && <span className="text-xs text-muted-foreground">{new Date(quando).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</span>}
            </button>
            {aberta === i && (
              <div className="whitespace-pre-wrap border-t border-border px-4 py-3 text-sm leading-relaxed text-muted-foreground">
                {texto.split("**").map((parte, k) => (k % 2 ? <b key={k} className="text-foreground">{parte}</b> : <span key={k}>{parte}</span>))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ───────────────────────── metas ─────────────────────────
function MetasDialog({ aberto, onFechar, metas, onSalvo }: { aberto: boolean; onFechar: () => void; metas: Metas; onSalvo: () => void }) {
  const [roas, setRoas] = useState(String(metas.meta_roas));
  const [limite, setLimite] = useState(String(metas.limite_mensal));
  const salvar = useMutation({
    mutationFn: async () => {
      const { data: u } = await supabase.auth.getUser();
      const { error } = await (supabase as any).from("trafego_metas").update({
        meta_roas: Number(roas.replace(",", ".")),
        limite_mensal: Number(limite.replace(/\./g, "").replace(",", ".")),
        atualizado_em: new Date().toISOString(),
        atualizado_por: u.user?.email ?? null,
      }).eq("id", 1);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Metas salvas"); onSalvo(); onFechar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open={aberto} onOpenChange={(v) => { if (v) { setRoas(String(metas.meta_roas)); setLimite(String(metas.limite_mensal)); } else onFechar(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Metas do tráfego</DialogTitle>
          <DialogDescription>Valem pra todos que veem a página.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label>Meta de ROAS</Label>
            <Input inputMode="decimal" value={roas} onChange={(e) => setRoas(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label>Limite de investimento por mês (R$)</Label>
            <Input inputMode="decimal" value={limite} onChange={(e) => setLimite(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button onClick={() => salvar.mutate()} disabled={salvar.isPending}>
            {salvar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── público ─────────────────────────
type LinhaPublico = {
  chave: string; investimento: number; impressoes: number; alcance: number; cliquesLink: number;
  conversas: number; leads: number; compras: number; ctr: number; cpc: number; custoPorConversa: number; custoPorLead: number;
};
type Quebra = "idade" | "genero" | "regiao" | "posicao";
const QUEBRAS: { id: Quebra; nome: string }[] = [
  { id: "idade", nome: "Idade" }, { id: "genero", nome: "Gênero" }, { id: "regiao", nome: "Estado" }, { id: "posicao", nome: "Posição" },
];
const POSICOES: Record<string, string> = {
  feed: "Feed", instagram_stories: "Stories", instagram_reels: "Reels", facebook_reels: "Reels", story: "Stories",
  instagram_explore: "Explorar", instagram_explore_grid_home: "Explorar", instagram_profile_feed: "Perfil",
  marketplace: "Marketplace", video_feeds: "Vídeos", search: "Busca", an_classic: "Rede de público",
  facebook_profile_feed: "Perfil", instream_video: "Vídeo in-stream", facebook_stories: "Stories", messenger_inbox: "Messenger",
  instagram_search: "Busca", threads_feed: "Feed", status: "Status", facebook_reels_overlay: "Reels (sobreposição)",
};
const PLATAFORMAS: Record<string, string> = {
  instagram: "Instagram", facebook: "Facebook", audience_network: "Audience Network", messenger: "Messenger", threads: "Threads", whatsapp: "WhatsApp",
};
function nomeDaFatia(q: Quebra, chave: string) {
  if (q === "genero") return chave === "female" ? "Mulheres" : chave === "male" ? "Homens" : "Não informado";
  if (q === "idade") return chave === "Unknown" ? "Não informado" : `${chave} anos`;
  if (q === "regiao") return chave.replace(/\s*\((state|estado)\)\s*$/i, "").replace(/^Federal District$/, "Distrito Federal").replace(/^Unknown$/, "Não informado");
  const [plat, pos] = chave.split("|");
  return `${PLATAFORMAS[plat] ?? plat} · ${POSICOES[pos] ?? pos.replace(/_/g, " ")}`;
}

function Publico({ periodo }: { periodo: { de: string; ate: string } }) {
  const [quebra, setQuebra] = useState<Quebra>("idade");
  const consulta = useQuery({
    queryKey: ["trafego", "publico", quebra, periodo],
    queryFn: () => ponte<{ linhas: LinhaPublico[] }>({ rota: "publico", quebra, ...periodo }),
    staleTime: 10 * 60 * 1000,
  });
  const linhas = (consulta.data?.linhas ?? []).filter((l) => l.investimento > 0 || l.conversas > 0 || l.leads > 0);
  const total = linhas.reduce((t, l) => t + l.investimento, 0) || 1;
  const mostrar = quebra === "regiao" ? linhas.slice(0, 12) : linhas;
  // O que a campanha está comprando: lead (formulário) ou conversa (direct/WhatsApp).
  const somaLeads = linhas.reduce((t, l) => t + l.leads, 0);
  const somaConversas = linhas.reduce((t, l) => t + l.conversas, 0);
  const porLead = somaLeads >= somaConversas && somaLeads > 0;
  const custo = (l: LinhaPublico) => (porLead ? l.custoPorLead : l.custoPorConversa);
  const resultado = (l: LinhaPublico) => (porLead ? l.leads : l.conversas);
  // A Meta não entrega conversa nem lead quebrado por estado: tudo volta zero.
  // Sem esta trava, a tela diria que São Paulo gastou e não trouxe ninguém.
  const semAcoes = quebra === "regiao";
  const candidatas = semAcoes ? [] : linhas.filter((l) => l.investimento >= 30 && resultado(l) > 0);
  const melhor = candidatas.sort((a, b) => custo(a) - custo(b))[0];
  const semResultado = semAcoes ? undefined : linhas.filter((l) => l.investimento >= 30 && resultado(l) === 0).sort((a, b) => b.investimento - a.investimento)[0];

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2"><Users className="h-5 w-5 text-primary" /><h2 className="text-lg font-semibold">Público</h2></div>
          <p className="text-sm text-muted-foreground">Quem viu e respondeu aos anúncios no período, direto da Meta.</p>
        </div>
        <div className="flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
          {QUEBRAS.map((q) => (
            <button key={q.id} onClick={() => setQuebra(q.id)}
              className={`rounded-md px-3 py-1 ${quebra === q.id ? "bg-card font-medium shadow-sm" : "text-muted-foreground"}`}>
              {q.nome}
            </button>
          ))}
        </div>
      </div>

      {consulta.isLoading ? (
        <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : consulta.isError ? (
        <p className="mt-4 text-sm text-destructive">{(consulta.error as Error).message}</p>
      ) : !linhas.length ? (
        <p className="mt-4 text-sm text-muted-foreground">Sem anúncio rodando no período.</p>
      ) : (
        <>
          {(melhor || semResultado) && (
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {melhor && (
                <div className="rounded-xl bg-[hsl(var(--success)/0.08)] px-4 py-3 text-sm">
                  <p className="text-xs text-muted-foreground">{porLead ? "Lead" : "Conversa"} mais barata</p>
                  <p className="font-semibold">{nomeDaFatia(quebra, melhor.chave)}: {reais(custo(melhor))} {porLead ? "por lead" : "por conversa"}</p>
                </div>
              )}
              {semResultado && (
                <div className="rounded-xl bg-[hsl(var(--warning)/0.1)] px-4 py-3 text-sm">
                  <p className="text-xs text-muted-foreground">Gastou e não trouxe {porLead ? "lead" : "conversa"}</p>
                  <p className="font-semibold">{nomeDaFatia(quebra, semResultado.chave)}: {reais(semResultado.investimento)}</p>
                </div>
              )}
            </div>
          )}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <th className="rounded-l-lg px-3 py-2.5 font-medium">{QUEBRAS.find((q) => q.id === quebra)?.nome}</th>
                  <th className="px-3 py-2.5 font-medium">Parte do investimento</th>
                  <th className="px-3 py-2.5 text-right font-medium">Investimento</th>
                  <th className="px-3 py-2.5 text-right font-medium">CTR</th>
                  {semAcoes ? (
                    <>
                      <th className="px-3 py-2.5 text-right font-medium">Cliques no link</th>
                      <th className="rounded-r-lg px-3 py-2.5 text-right font-medium">Por clique</th>
                    </>
                  ) : (
                    <>
                      <th className="px-3 py-2.5 text-right font-medium">Conversas</th>
                      <th className="px-3 py-2.5 text-right font-medium">Por conversa</th>
                      <th className="px-3 py-2.5 text-right font-medium">Leads</th>
                      <th className="rounded-r-lg px-3 py-2.5 text-right font-medium">Por lead</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {mostrar.map((l) => {
                  const parte = l.investimento / total;
                  return (
                    <tr key={l.chave} className="border-b border-border last:border-0">
                      <td className="px-3 py-3 font-medium">{nomeDaFatia(quebra, l.chave)}</td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <div className="h-2 w-28 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, parte * 100)}%` }} />
                          </div>
                          <span className="text-xs tabular-nums text-muted-foreground">{pct(parte, 0)}</span>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{reais(l.investimento)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{pct(l.ctr, 2)}</td>
                      {semAcoes ? (
                        <>
                          <td className="px-3 py-3 text-right tabular-nums">{inteiro(l.cliquesLink)}</td>
                          <td className="px-3 py-3 text-right tabular-nums">{l.cliquesLink ? reais(l.cpc) : "—"}</td>
                        </>
                      ) : (
                        <>
                          <td className="px-3 py-3 text-right tabular-nums">{inteiro(l.conversas)}</td>
                          <td className="px-3 py-3 text-right tabular-nums">{l.conversas ? reais(l.custoPorConversa) : "—"}</td>
                          <td className="px-3 py-3 text-right tabular-nums">{inteiro(l.leads)}</td>
                          <td className="px-3 py-3 text-right tabular-nums">{l.leads ? reais(l.custoPorLead) : "—"}</td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {quebra === "regiao" && linhas.length > 12 && (
              <p className="mt-2 text-xs text-muted-foreground">Mostrando os 12 estados com mais investimento, de {linhas.length}.</p>
            )}
          </div>
          <p className="mt-3 text-[11px] text-muted-foreground">
            {semAcoes
              ? "Por estado a Meta só entrega gasto e clique. Conversa e lead aparecem nas outras abas."
              : "Conversa e lead aqui são o que a Meta contou. Venda não aparece por idade ou estado porque a Kiwify não manda esse dado."}
          </p>
        </>
      )}
    </>
  );
}

// ───────────────────────── fontes de dados ─────────────────────────
type FontesResp = {
  agora: string;
  meta: { contas: { id: string; nome: string; ativa: boolean; ultimaSync: string | null; ultimoErro: string | null }[]; ultimoDiaComGasto: string | null; gasto7: number; cliques7: number };
  pixel: {
    ultima: string | null; visitasDia: number; visitasSemana: number; visitasPagasSemana: number;
    cliquesComPagina?: number; paginas?: { link: string; cliques: number; visitas: number }[];
  };
  plataformas: { plataforma: string; ultimo: string | null; semana: number; falhas: number }[];
  formulario: { ultima: string | null; semana: number; enviadosMeta: number; qualificadas: number } | null;
  agente: { ultima: string | null; hoje: number } | null;
};
type Saude = "ok" | "atencao" | "falha";

function haQuanto(iso: string | null, agora: string) {
  if (!iso) return "nunca";
  const min = Math.max(0, Math.round((new Date(agora).getTime() - new Date(iso).getTime()) / 60000));
  if (min < 2) return "agora há pouco";
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `há ${h} h`;
  return `há ${Math.round(h / 24)} dias`;
}
const horas = (iso: string | null, agora: string) =>
  iso ? (new Date(agora).getTime() - new Date(iso).getTime()) / 3600000 : Infinity;

function CartaoFonte({ icone: Icone, nome, papel, saude, quando, linhas, aviso }: {
  icone: React.ElementType; nome: string; papel: string; saude: Saude; quando: string; linhas: string[]; aviso?: string;
}) {
  const cor = saude === "ok" ? "bg-[hsl(var(--success))]" : saude === "atencao" ? "bg-[hsl(var(--warning))]" : "bg-destructive";
  const rotulo = saude === "ok" ? "Funcionando" : saude === "atencao" ? "Atenção" : "Com problema";
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icone className="h-5 w-5" /></div>
          <div>
            <p className="text-sm font-semibold">{nome}</p>
            <p className="text-xs text-muted-foreground">{papel}</p>
          </div>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium">
          <span className={`h-2 w-2 rounded-full ${cor}`} />{rotulo}
        </span>
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Última informação: <span className="font-medium text-foreground">{quando}</span></p>
      <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
        {linhas.map((l) => <li key={l}>{l}</li>)}
      </ul>
      {aviso && <p className={`mt-3 rounded-lg px-3 py-2 text-xs ${saude === "falha" ? "bg-destructive/10 text-destructive" : "bg-[hsl(var(--warning)/0.12)] text-foreground"}`}>{aviso}</p>}
    </div>
  );
}

function Fontes() {
  const consulta = useQuery({
    queryKey: ["trafego", "fontes"],
    queryFn: () => ponte<FontesResp>({ rota: "fontes" }),
    refetchInterval: 5 * 60 * 1000,
  });
  if (consulta.isLoading) return <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  if (consulta.isError) return <Bloco><p className="text-sm text-destructive">{(consulta.error as Error).message}</p></Bloco>;
  const f = consulta.data!;
  const agora = f.agora;
  const anunciando = f.meta.gasto7 > 0;

  const cartoes: React.ComponentProps<typeof CartaoFonte>[] = [];

  for (const c of f.meta.contas) {
    const h = horas(c.ultimaSync, agora);
    const saude: Saude = c.ultimoErro ? "falha" : !c.ativa ? "atencao" : h > 3 ? "falha" : h > 1.5 ? "atencao" : "ok";
    cartoes.push({
      icone: CircleDot, nome: `Meta Ads · ${c.nome}`, papel: "Investimento, impressões e cliques de cada anúncio",
      saude, quando: haQuanto(c.ultimaSync, agora),
      linhas: [`Atualiza a cada 30 minutos`, `${reais(f.meta.gasto7)} investidos nos últimos 7 dias`],
      aviso: c.ultimoErro ? `A Meta recusou a última leitura: ${c.ultimoErro}` : h > 3 ? "Faz mais de 3 horas sem atualizar. O investimento da página pode estar atrasado." : undefined,
    });
  }

  {
    // Só conta clique de anúncio que leva pra uma página. Post impulsionado não tem página.
    const paginas = f.pixel.paginas ?? [];
    const dominio = (u: string) => { try { return new URL(u).host.replace(/^www\./, ""); } catch { return u; } };
    // Anúncio que leva direto pro checkout não passa por página nossa: a venda casa
    // com o anúncio pela UTM que a Kiwify/Hotmart devolve. Não é pixel faltando.
    const checkout = (u: string) => /(^|\.)(pay\.kiwify\.com\.br|kiwify\.app|pay\.hotmart\.com|hotmart\.com|eduzz\.com|sun\.eduzz\.com)$/.test(dominio(u));
    const cegas = paginas.filter((p) => !checkout(p.link) && p.cliques >= 30 && p.visitas / p.cliques < 0.3);
    const cliquesPagina = f.pixel.cliquesComPagina ?? 0;
    cartoes.push({
      icone: MousePointerClick, nome: "Pixel nas páginas", papel: "Visitas, checkouts e qual anúncio trouxe cada venda",
      saude: cegas.length ? "falha" : horas(f.pixel.ultima, agora) > 48 && cliquesPagina > 0 ? "atencao" : "ok",
      quando: haQuanto(f.pixel.ultima, agora),
      linhas: [
        `${inteiro(f.pixel.visitasSemana)} visitas gravadas em 7 dias, ${inteiro(f.pixel.visitasPagasSemana)} vindas de anúncio`,
        `${inteiro(cliquesPagina)} cliques em anúncios que levam pra uma página (os outros ${inteiro(Math.max(0, f.meta.cliques7 - cliquesPagina))} são de post impulsionado, que não tem página)`,
        ...paginas.map((p) => checkout(p.link)
          ? `${dominio(p.link)}: ${inteiro(p.cliques)} cliques direto no checkout (a venda casa pela UTM)`
          : `${dominio(p.link)}: ${inteiro(p.cliques)} cliques, ${inteiro(p.visitas)} visitas gravadas`),
      ],
      aviso: cegas.length
        ? `${cegas.map((p) => dominio(p.link)).join(", ")} não grava visita: a página não tem o pixel da Torre. O funil e a origem das vendas desse anúncio ficam no escuro.`
        : undefined,
    });
  }

  for (const p of f.plataformas) {
    const h = horas(p.ultimo, agora);
    const nome = p.plataforma.charAt(0) + p.plataforma.slice(1).toLowerCase();
    cartoes.push({
      icone: ShoppingCart, nome: `Vendas · ${nome}`, papel: "Cada venda, pix e boleto, com a taxa da plataforma",
      saude: p.falhas ? "falha" : h > 72 ? "atencao" : "ok",
      quando: haQuanto(p.ultimo, agora),
      linhas: [`${inteiro(p.semana)} avisos recebidos em 7 dias`],
      aviso: p.falhas ? `${p.falhas} avisos falharam ao processar nos últimos 7 dias.` : h > 72 ? "Mais de 3 dias sem nenhum aviso de venda." : undefined,
    });
  }

  if (f.formulario) {
    const h = horas(f.formulario.ultima, agora);
    cartoes.push({
      icone: FileText, nome: "Formulário da mentoria", papel: "Aplicações e o Lead que vai pra Meta pela API de Conversões",
      saude: anunciando && h > 24 ? "atencao" : "ok",
      quando: haQuanto(f.formulario.ultima, agora),
      linhas: [`${inteiro(f.formulario.semana)} aplicações em 7 dias, ${inteiro(f.formulario.qualificadas)} qualificadas`, `${inteiro(f.formulario.enviadosMeta)} enviadas pra Meta como Lead`],
      aviso: anunciando && h > 24 ? "O anúncio está gastando e faz mais de um dia sem aplicação nova." : undefined,
    });
  }

  if (f.agente) {
    const h = horas(f.agente.ultima, agora);
    cartoes.push({
      icone: Bot, nome: "Agente gestor de tráfego", papel: "Leitura das 8h, 13h e 19h com o que pausar e o que manter",
      saude: h > 12 ? "atencao" : "ok",
      quando: haQuanto(f.agente.ultima, agora),
      linhas: [`${inteiro(f.agente.hoje)} ${f.agente.hoje === 1 ? "rodada" : "rodadas"} nas últimas 24 horas`],
      aviso: h > 12 ? "Faz mais de 12 horas sem rodada nova." : undefined,
    });
  }

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {cartoes.map((c) => <CartaoFonte key={c.nome} {...c} />)}
    </div>
  );
}
