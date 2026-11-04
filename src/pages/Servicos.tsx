import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertTriangle, CalendarDays, Check, Coins, FileText, Loader2, MessageCircle, Pencil, Plus, ReceiptText,
  RefreshCw, RotateCcw, Search, Users,
} from "lucide-react";
import { WhatsAppPreview } from "@/components/campanhas/WhatsAppPreview";

// Serviços recorrentes (social media e afins). Um contrato com valor e dia de vencimento, e uma
// cobrança por vencimento (servicos_cobrancas). O robô servicos-cobranca manda a cobrança no
// WhatsApp no dia, na hora marcada. Marcar como pago lança a receita em Receitas
// (RPC servicos_marcar_pago) e libera o envio do comprovante.

const TZ = "America/Sao_Paulo";
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const DIAS_FEIRA = ["Todo domingo", "Toda segunda-feira", "Toda terça-feira", "Toda quarta-feira", "Toda quinta-feira", "Toda sexta-feira", "Todo sábado"];
const DIAS_TITULO = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

type Contrato = {
  id: string; numero_contrato: string | null; cliente_nome: string; cliente_telefone: string | null; servico: string;
  descricao: string | null; pacote: string | null; entregas: string | null;
  valor: number; periodicidade: "Semanal" | "Mensal"; dia_semana: number | null; dia_mes: number | null;
  hora_cobranca: string; inicio: string; fim: string | null; cobranca_automatica: boolean;
  mensagem_modelo: string; chave_pix: string | null; status: "ativo" | "pausado" | "encerrado"; observacao: string | null;
};
type Cobranca = {
  id: string; contrato_id: string; vencimento: string; valor: number; status: "pendente" | "pago" | "cancelado";
  pago_em: string | null; forma_pagamento: string | null; receita_id: string | null;
  mensagem_status: "nao_enviada" | "enviando" | "enviada" | "erro" | "pulada";
  mensagem_enviada_em: string | null; mensagem_texto: string | null; mensagem_erro: string | null;
  comprovante_enviado_em: string | null;
};
type Mensagem = { id: string; cobranca_id: string; tipo: "cobranca" | "comprovante"; origem: string; status: "enviada" | "erro"; texto: string | null; erro: string | null; enviado_em: string };

const modeloPadrao = (periodicidade: string) => `Oie, {nome}! Bom dia 💙

Passando pra confirmar ${periodicidade === "Mensal" ? "a mensalidade" : "a semana"} do seu social media que vence {quando}:

📦 Serviço: {servico}
🔢 Contrato: {contrato}
📆 Vencimento: {vencimento}
💵 Valor: {valor}
🔑 Chave Pix: {pix}

Assim que fizer, me manda o comprovante aqui, tá bom? ☺️`;

type Form = {
  id?: string; numero_contrato?: string | null; cliente_nome: string; cliente_telefone: string; servico: string;
  pacote: string; entregas: string; valor: string;
  periodicidade: "Semanal" | "Mensal"; dia_semana: string; dia_mes: string; hora_cobranca: string; inicio: string;
  cobranca_automatica: boolean; mensagem_modelo: string; chave_pix: string; observacao: string;
};

// ---------- datas e números ----------
const hojeBR = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const meioDia = (d: string) => new Date(`${d}T12:00:00`);
const dataBR = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const brl = (v: number) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const diasEntre = (a: string, b: string) => Math.round((meioDia(b).getTime() - meioDia(a).getTime()) / 86400000);
const somarDias = (d: string, n: number) => { const x = meioDia(d); x.setDate(x.getDate() + n); return x.toLocaleDateString("en-CA"); };
const ultimoDia = (d: string) => { const x = meioDia(d); return new Date(x.getFullYear(), x.getMonth() + 1, 0, 12).getDate(); };
const dataHora = (iso: string) => {
  const s = new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return s.replace(",", " às");
};
const iniciais = (n: string) => n.trim().split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
const telefoneBonito = (t: string | null) => {
  const d = (t ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return t ?? "";
};

function venceEm(c: Pick<Contrato, "periodicidade" | "dia_semana" | "dia_mes">, d: string) {
  if (c.periodicidade === "Semanal") return meioDia(d).getDay() === c.dia_semana;
  return Number(d.slice(8, 10)) === Math.min(c.dia_mes ?? 1, ultimoDia(d));
}
const frequencia = (c: Pick<Contrato, "periodicidade" | "dia_semana" | "dia_mes">) =>
  c.periodicidade === "Semanal" ? DIAS_FEIRA[c.dia_semana ?? 2] : `Todo dia ${c.dia_mes}`;

/** Mesma montagem do robô (supabase/functions/servicos-cobranca). */
function montarMensagem(modelo: string, c: Partial<Contrato>, venc: string, hoje: string) {
  const vars: Record<string, string> = {
    nome: (c.cliente_nome ?? "").trim().split(/\s+/)[0] ?? "",
    valor: brl(Number(c.valor) || 0),
    vencimento: dataBR(venc),
    quando: venc === hoje ? "hoje" : `${DIAS[meioDia(venc).getDay()]}, ${ddmm(venc)}`,
    servico: c.servico ?? "",
    contrato: c.numero_contrato ?? "SVC-0000-000",
    pix: c.chave_pix || "[falta a chave Pix]",
  };
  return modelo.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)).replace(/\n{3,}/g, "\n\n").trim();
}

function statusCobranca(cb: Cobranca, hoje: string) {
  if (cb.status === "pago") return { rotulo: "Pago", cor: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400" };
  const atraso = diasEntre(cb.vencimento, hoje);
  if (atraso > 0) return { rotulo: `Atrasado · ${atraso} ${atraso === 1 ? "dia" : "dias"}`, cor: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-400" };
  if (atraso === 0) return { rotulo: "Vence hoje", cor: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400" };
  return { rotulo: "Em aberto", cor: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400" };
}

export default function Servicos() {
  const qc = useQueryClient();
  const hoje = hojeBR();
  const [mes, setMes] = useState(hoje.slice(0, 7));
  const [busca, setBusca] = useState("");
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<"todos" | "aberto" | "pagos">("todos");
  const [form, setForm] = useState<Form | null>(null);
  const [pagar, setPagar] = useState<{ cb: Cobranca; data: string; forma: string } | null>(null);
  const [historico, setHistorico] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["servicos"],
    queryFn: async () => {
      await (supabase as any).rpc("servicos_gerar_cobrancas");
      const [c, cb, m] = await Promise.all([
        (supabase as any).from("servicos_contratos").select("*").order("cliente_nome"),
        (supabase as any).from("servicos_cobrancas").select("*").order("vencimento"),
        (supabase as any).from("servicos_mensagens").select("*").order("enviado_em", { ascending: false }).limit(500),
      ]);
      if (c.error) throw c.error;
      if (cb.error) throw cb.error;
      return { contratos: (c.data ?? []) as Contrato[], cobrancas: (cb.data ?? []) as Cobranca[], mensagens: (m.data ?? []) as Mensagem[] };
    },
  });
  const contratos = data?.contratos ?? [];
  const cobrancas = data?.cobrancas ?? [];
  const mensagens = data?.mensagens ?? [];
  const recarregar = () => qc.invalidateQueries({ queryKey: ["servicos"] });

  useEffect(() => {
    if (!selecionado && contratos.length) setSelecionado((contratos.find((c) => c.status === "ativo") ?? contratos[0]).id);
  }, [contratos, selecionado]);

  const fimMes = `${mes}-${String(ultimoDia(`${mes}-01`)).padStart(2, "0")}`;
  const nomeMes = `${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;

  const meses = useMemo(() => {
    const set = new Set<string>([hoje.slice(0, 7)]);
    cobrancas.forEach((cb) => set.add(cb.vencimento.slice(0, 7)));
    return Array.from(set).sort().reverse();
  }, [cobrancas, hoje]);

  const resumo = useMemo(() => {
    const pagosMes = cobrancas.filter((cb) => cb.status === "pago" && (cb.pago_em ?? "").startsWith(mes));
    const abertas = cobrancas.filter((cb) => cb.status === "pendente" && cb.vencimento <= fimMes);
    const atraso = abertas.filter((cb) => cb.vencimento < hoje);
    const aReceber = cobrancas.filter((cb) => cb.status === "pendente" && cb.vencimento.startsWith(mes) && cb.vencimento >= hoje);
    const soma = (l: Cobranca[]) => l.reduce((s, cb) => s + Number(cb.valor), 0);
    const ativas = contratos.filter((c) => c.status === "ativo").length;
    return { entrou: soma(pagosMes), nPagos: pagosMes.length, aberto: soma(abertas), atraso: soma(atraso), aReceber: soma(aReceber), ativas };
  }, [cobrancas, contratos, mes, fimMes, hoje]);

  const visiveis = contratos.filter((c) => !busca.trim() || c.cliente_nome.toLowerCase().includes(busca.trim().toLowerCase()));
  const atual = contratos.find((c) => c.id === selecionado) ?? null;
  const doAtual = cobrancas.filter((cb) => cb.contrato_id === atual?.id);
  // tabela: o mês escolhido + tudo que ficou atrasado antes dele
  const linhas = doAtual
    .filter((cb) => cb.vencimento.startsWith(mes) || (cb.status === "pendente" && cb.vencimento < `${mes}-01`))
    .filter((cb) => filtro === "todos" || (filtro === "pagos" ? cb.status === "pago" : cb.status === "pendente"));
  const proxima = doAtual.find((cb) => cb.status === "pendente" && cb.vencimento >= hoje && cb.mensagem_status !== "enviada");
  const idsAtual = new Set(doAtual.map((cb) => cb.id));
  const msgsAtual = mensagens.filter((m) => idsAtual.has(m.cobranca_id));
  const ultima = msgsAtual[0];
  // cobrança que o "Reenviar" usa: a de hoje, senão a atrasada mais antiga
  const alvoReenvio = doAtual.find((cb) => cb.status === "pendente" && cb.vencimento === hoje)
    ?? doAtual.find((cb) => cb.status === "pendente" && cb.vencimento < hoje);
  const semPix = !!atual && atual.mensagem_modelo.includes("{pix}") && !atual.chave_pix?.trim();

  // ---------- ações ----------
  const salvar = useMutation({
    mutationFn: async () => {
      if (!form) return;
      if (!form.cliente_nome.trim()) throw new Error("Coloque o nome da cliente");
      const valor = Number(String(form.valor).replace(/\./g, "").replace(",", "."));
      if (!valor || valor <= 0) throw new Error("Coloque o valor");
      if (form.cobranca_automatica && form.cliente_telefone.replace(/\D/g, "").length < 10)
        throw new Error("Pra cobrar sozinho eu preciso do WhatsApp dela com DDD");
      const payload = {
        cliente_nome: form.cliente_nome.trim(),
        cliente_telefone: form.cliente_telefone.replace(/\D/g, "") || null,
        servico: form.servico.trim() || "Criação de conteúdo e social media",
        pacote: form.pacote.trim() || null,
        entregas: form.entregas.trim() || null,
        valor,
        periodicidade: form.periodicidade,
        dia_semana: form.periodicidade === "Semanal" ? Number(form.dia_semana) : null,
        dia_mes: form.periodicidade === "Mensal" ? Math.min(31, Math.max(1, Number(form.dia_mes) || 1)) : null,
        hora_cobranca: form.hora_cobranca || "09:00",
        inicio: form.inicio || hoje,
        cobranca_automatica: form.cobranca_automatica,
        mensagem_modelo: form.mensagem_modelo.trim() || modeloPadrao(form.periodicidade),
        chave_pix: form.chave_pix.trim() || null,
        observacao: form.observacao.trim() || null,
      };
      const r = form.id
        ? await (supabase as any).from("servicos_contratos").update(payload).eq("id", form.id).select("id").single()
        : await (supabase as any).from("servicos_contratos").insert(payload).select("id").single();
      if (r.error) throw r.error;
      if (form.id) {
        // semana futura ainda em aberto acompanha o valor novo
        await (supabase as any).from("servicos_cobrancas").update({ valor }).eq("contrato_id", form.id)
          .eq("status", "pendente").gte("vencimento", hoje);
      }
      return r.data.id as string;
    },
    onSuccess: (id) => { setForm(null); if (id) setSelecionado(id); recarregar(); toast.success("Cliente salva"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const alternarAutomatica = useMutation({
    mutationFn: async (v: boolean) => {
      const { error } = await (supabase as any).from("servicos_contratos").update({ cobranca_automatica: v }).eq("id", atual!.id);
      if (error) throw error;
    },
    onSuccess: (_d, v) => { recarregar(); toast.success(v ? "Cobrança automática ligada" : "Cobrança automática desligada"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const mudarStatus = useMutation({
    mutationFn: async (status: Contrato["status"]) => {
      const { error } = await (supabase as any).from("servicos_contratos").update({ status }).eq("id", form!.id);
      if (error) throw error;
    },
    onSuccess: (_d, s) => { setForm(null); recarregar(); toast.success(s === "ativo" ? "Cliente reativada" : "Cliente pausada, nenhuma cobrança sai"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const marcarPago = useMutation({
    mutationFn: async () => {
      const { error } = await (supabase as any).rpc("servicos_marcar_pago", { p_cobranca: pagar!.cb.id, p_pago_em: pagar!.data, p_forma: pagar!.forma });
      if (error) throw error;
    },
    onSuccess: () => { setPagar(null); recarregar(); toast.success("Pago! A receita já entrou no Financeiro"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const desfazer = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await (supabase as any).rpc("servicos_desfazer_pago", { p_cobranca: id });
      if (error) throw error;
    },
    onSuccess: () => { recarregar(); toast.success("Voltou pra em aberto e saiu das Receitas"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const whatsapp = useMutation({
    mutationFn: async ({ id, acao }: { id: string; acao?: "comprovante" }) => {
      const { data, error } = await supabase.functions.invoke("servicos-cobranca", { body: { cobranca_id: id, acao } });
      if (error) throw error;
      if (data?.erro) throw new Error(data.erro);
      const r = data?.enviados?.[0];
      if (r && !r.ok) throw new Error(r.erro);
    },
    onSuccess: (_d, v) => { recarregar(); toast.success(v.acao === "comprovante" ? "Comprovante enviado no WhatsApp" : "Cobrança enviada no WhatsApp"); },
    onError: (e: Error) => { recarregar(); toast.error(e.message); },
  });

  const abrirNovo = () => setForm({
    cliente_nome: "", cliente_telefone: "", servico: "Criação de conteúdo e social media", pacote: "",
    entregas: "Roteiro, Gravação, Edição, Publicação", valor: "", periodicidade: "Semanal", dia_semana: "2", dia_mes: "10",
    hora_cobranca: "09:00", inicio: hoje, cobranca_automatica: true, mensagem_modelo: modeloPadrao("Semanal"), chave_pix: "", observacao: "",
  });
  const abrirEditar = (c: Contrato) => setForm({
    id: c.id, numero_contrato: c.numero_contrato, cliente_nome: c.cliente_nome, cliente_telefone: telefoneBonito(c.cliente_telefone),
    servico: c.servico, pacote: c.pacote ?? "", entregas: c.entregas ?? "", valor: String(c.valor).replace(".", ","),
    periodicidade: c.periodicidade, dia_semana: String(c.dia_semana ?? 2), dia_mes: String(c.dia_mes ?? 10),
    hora_cobranca: c.hora_cobranca.slice(0, 5), inicio: c.inicio, cobranca_automatica: c.cobranca_automatica,
    mensagem_modelo: c.mensagem_modelo, chave_pix: c.chave_pix ?? "", observacao: c.observacao ?? "",
  });

  const previaForm = useMemo(() => {
    if (!form) return "";
    const fake = { ...form, valor: Number(String(form.valor).replace(/\./g, "").replace(",", ".")) || 0, dia_semana: Number(form.dia_semana), dia_mes: Number(form.dia_mes) } as any;
    let d = hoje;
    for (let i = 0; i < 40 && !venceEm(fake, d); i++) d = somarDias(d, 1);
    return montarMensagem(form.mensagem_modelo, fake, d, d);
  }, [form, hoje]);

  const primeiroNome = atual?.cliente_nome.split(/\s+/)[0] ?? "";

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground">Escritório Virtual <span className="mx-1">/</span> <span className="font-medium text-foreground">Serviços</span></p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight">Serviços</h1>
          <p className="text-sm text-muted-foreground">Clientes, pagamentos e cobranças em um só lugar.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={abrirNovo} className="h-10 px-4"><Plus className="h-4 w-4 mr-1.5" /> Cadastrar cliente</Button>
          <Select value={mes} onValueChange={setMes}>
            <SelectTrigger className="h-10 w-[190px] bg-card">
              <CalendarDays className="h-4 w-4 mr-2 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {meses.map((m) => <SelectItem key={m} value={m}>{MESES[Number(m.slice(5, 7)) - 1]} {m.slice(0, 4)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Resumo */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <CartaoResumo icone={Coins} tom="verde" titulo="Entrou no mês" valor={brl(resumo.entrou)}
          detalhe={resumo.nPagos ? `${resumo.nPagos} ${resumo.nPagos === 1 ? "pagamento recebido" : "pagamentos recebidos"}` : "Nenhum pagamento ainda"} />
        <CartaoResumo icone={FileText} tom="vermelho" titulo="Em aberto" valor={brl(resumo.aberto)}
          detalhe={resumo.atraso ? `${brl(resumo.atraso)} em atraso` : "Nada em atraso"} alerta={resumo.atraso > 0} />
        <CartaoResumo icone={CalendarDays} tom="roxo" titulo="A receber no mês" valor={brl(resumo.aReceber)}
          detalhe={`Próximos vencimentos de ${MESES[Number(mes.slice(5, 7)) - 1].toLowerCase()}`} />
        <CartaoResumo icone={Users} tom="roxo" titulo="Clientes ativas" valor={String(resumo.ativas)}
          detalhe={resumo.ativas === 1 ? "Contrato recorrente" : "Contratos recorrentes"} />
      </div>

      {/* Clientes */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Clientes do serviço</h2>
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-10 bg-card pl-9" placeholder="Buscar cliente..." value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
      ) : contratos.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
          Nenhuma cliente ainda. Clique em <b>Cadastrar cliente</b> pra começar.
        </div>
      ) : (
        <div className="space-y-3">
          {visiveis.map((c) => {
            const ativo = c.id === atual?.id;
            return (
              <div
                key={c.id}
                onClick={() => setSelecionado(c.id)}
                className={`cursor-pointer rounded-2xl border bg-card p-4 transition-shadow md:p-5 ${ativo ? "border-primary/40 shadow-sm ring-1 ring-primary/15" : "border-border hover:shadow-sm"}`}
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
                  <div className="flex min-w-0 items-center gap-4 lg:min-w-[270px] lg:flex-1">
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary/10 text-lg font-bold text-primary">
                      {iniciais(c.cliente_nome)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-lg font-semibold">{c.cliente_nome}</h3>
                        <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${c.status === "ativo" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400" : "bg-muted text-muted-foreground"}`}>
                          {c.status === "ativo" ? "Ativa" : c.status === "pausado" ? "Pausada" : "Encerrada"}
                        </span>
                      </div>
                      <p className="text-sm leading-snug text-muted-foreground">{c.servico}</p>
                      {c.entregas && (
                        <p className="mt-1 text-xs leading-snug text-muted-foreground">{c.entregas.split(",").map((s) => s.trim()).filter(Boolean).join("  •  ")}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-8 gap-y-3 lg:flex-nowrap lg:gap-0 lg:divide-x lg:divide-border">
                    <Coluna titulo="Pacote" valor={c.pacote || "—"} />
                    <Coluna titulo="Valor e frequência" valor={`${brl(c.valor)} / ${c.periodicidade === "Semanal" ? "semana" : "mês"}`} />
                    <Coluna titulo="Vencimento" valor={frequencia(c)} />
                    <Coluna titulo="Contrato" valor={c.numero_contrato ?? "—"} />
                  </div>
                  <Button variant="outline" className="h-10 shrink-0" onClick={(e) => { e.stopPropagation(); abrirEditar(c); }}>
                    <Pencil className="h-4 w-4 mr-1.5" /> Editar cliente
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Detalhe da cliente escolhida */}
      {atual && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
          {/* Pagamentos */}
          <div className="rounded-2xl border border-border bg-card p-4 md:p-5">
            <h2 className="text-xl font-semibold">Pagamentos da {primeiroNome}</h2>
            <p className="text-sm text-muted-foreground">Histórico e próximas {atual.periodicidade === "Semanal" ? "semanas" : "mensalidades"} · {nomeMes}</p>

            <div className="mt-4 flex gap-2">
              {([["todos", "Todos"], ["aberto", "Em aberto"], ["pagos", "Pagos"]] as const).map(([k, r]) => (
                <button key={k} onClick={() => setFiltro(k)}
                  className={`rounded-lg border px-4 py-1.5 text-sm transition-colors ${filtro === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted"}`}>
                  {r}
                </button>
              ))}
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="bg-muted/60 text-left">
                    <th className="rounded-l-lg px-2.5 py-2.5 font-semibold">Vencimento</th>
                    <th className="px-2.5 py-2.5 font-semibold">Valor</th>
                    <th className="px-2.5 py-2.5 font-semibold">Status</th>
                    <th className="px-2.5 py-2.5 font-semibold">Pagamento</th>
                    <th className="rounded-r-lg px-2.5 py-2.5 font-semibold">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {linhas.length === 0 && (
                    <tr><td colSpan={5} className="px-3 py-8 text-center text-muted-foreground">Nada {filtro === "pagos" ? "pago" : filtro === "aberto" ? "em aberto" : ""} em {nomeMes.toLowerCase()}.</td></tr>
                  )}
                  {linhas.map((cb) => {
                    const s = statusCobranca(cb, hoje);
                    const enviando = whatsapp.isPending && whatsapp.variables?.id === cb.id;
                    return (
                      <tr key={cb.id}>
                        <td className="px-2.5 py-3">{dataBR(cb.vencimento)}</td>
                        <td className="px-2.5 py-3">{brl(cb.valor)}</td>
                        <td className="px-2.5 py-3"><span className={`whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium ${s.cor}`}>{s.rotulo}</span></td>
                        <td className="px-2.5 py-3 text-muted-foreground">{cb.status === "pago" && cb.pago_em ? `${ddmm(cb.pago_em)} · ${cb.forma_pagamento ?? "Pix"}` : "—"}</td>
                        <td className="px-2.5 py-3">
                          <div className="flex items-center gap-1">
                            {cb.status === "pendente" ? (
                              <Button size="sm" variant="outline" className="h-8" onClick={() => setPagar({ cb, data: hoje, forma: "Pix" })}>Marcar como pago</Button>
                            ) : (
                              <>
                                <Button size="sm" variant="outline" className="h-8" disabled={enviando} onClick={() => whatsapp.mutate({ id: cb.id, acao: "comprovante" })}>
                                  {enviando ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : cb.comprovante_enviado_em ? <Check className="h-3.5 w-3.5 mr-1.5 text-emerald-600" /> : <ReceiptText className="h-3.5 w-3.5 mr-1.5" />}
                                  {cb.comprovante_enviado_em ? "Comprovante enviado" : "Enviar comprovante"}
                                </Button>
                                <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground" title="Desfazer pagamento"
                                  onClick={() => { if (confirm("Voltar esse pagamento pra em aberto? A receita sai do Financeiro.")) desfazer.mutate(cb.id); }}>
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex items-start gap-3 rounded-xl bg-primary/5 p-4">
              <FileText className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <div className="text-sm">
                <p className="font-semibold text-primary">Marcou como pago? A receita entra no Financeiro.</p>
                <p className="text-muted-foreground">Depois é só enviar o comprovante pra cliente.</p>
              </div>
            </div>
          </div>

          {/* WhatsApp */}
          <div className="rounded-2xl border border-border bg-card p-4 md:p-5">
            <h2 className="flex items-center gap-2 text-xl font-semibold"><MessageCircle className="h-6 w-6 text-emerald-500" /> Cobrança no WhatsApp</h2>

            <div className="mt-4 rounded-xl bg-primary/10 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">Próxima cobrança</p>
              {atual.status !== "ativo" ? (
                <p className="mt-1 text-lg font-semibold">Cliente pausada</p>
              ) : proxima ? (
                <>
                  <p className="mt-1 text-2xl font-bold">{dataBR(proxima.vencimento)} às {atual.hora_cobranca.slice(0, 5)}</p>
                  <p className="text-sm text-muted-foreground">{brl(proxima.valor)} • {frequencia(atual)}</p>
                </>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">Nenhuma cobrança agendada.</p>
              )}
            </div>

            {semPix && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-medium">Falta a chave Pix.</p>
                  <p>Sem ela a cobrança não sai. <button className="underline" onClick={() => abrirEditar(atual)}>Colocar agora</button></p>
                </div>
              </div>
            )}

            <div className="mt-4 flex items-center justify-between border-b border-border pb-4">
              <div>
                <p className="font-semibold">Cobrança automática</p>
                <p className="text-xs text-muted-foreground">Sai do WhatsApp da Worklash (1388) para {telefoneBonito(atual.cliente_telefone) || "a cliente"}</p>
              </div>
              <Switch checked={atual.cobranca_automatica} onCheckedChange={(v) => alternarAutomatica.mutate(v)} />
            </div>

            <div className="mt-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{ultima ? "Última mensagem" : "Prévia da mensagem"}</p>
                  <p className="text-xs text-muted-foreground">
                    {ultima ? `${ultima.tipo === "comprovante" ? "Comprovante · " : ""}${dataHora(ultima.enviado_em)}` : proxima ? `Vai sair ${DIAS[meioDia(proxima.vencimento).getDay()]}, ${ddmm(proxima.vencimento)}` : ""}
                  </p>
                </div>
                {ultima && (
                  ultima.status === "enviada" ? (
                    <span className="flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400"><Check className="h-3.5 w-3.5" /> Enviada</span>
                  ) : (
                    <span className="flex items-center gap-1 rounded-md bg-red-50 px-2 py-1 text-xs font-medium text-red-700 dark:bg-red-500/15 dark:text-red-400"><AlertTriangle className="h-3.5 w-3.5" /> Não saiu</span>
                  )
                )}
              </div>
              {ultima?.status === "erro" && <p className="mt-1 text-xs text-red-600">{ultima.erro}</p>}
              <div className="mt-3 whitespace-pre-wrap rounded-xl bg-emerald-50 p-4 text-sm leading-relaxed text-emerald-950 dark:bg-emerald-500/10 dark:text-emerald-100">
                {ultima?.texto ?? montarMensagem(atual.mensagem_modelo, atual, proxima?.vencimento ?? hoje, proxima?.vencimento ?? hoje)}
              </div>
              {msgsAtual.length > 0 && (
                <button className="mt-3 text-sm font-medium text-primary underline underline-offset-2" onClick={() => setHistorico(true)}>Ver histórico de mensagens</button>
              )}
            </div>

            <Button variant="outline" className="mt-4 h-11 w-full" disabled={!alvoReenvio || whatsapp.isPending}
              onClick={() => alvoReenvio && whatsapp.mutate({ id: alvoReenvio.id })}>
              {whatsapp.isPending && whatsapp.variables?.id === alvoReenvio?.id ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}
              {alvoReenvio ? `${alvoReenvio.mensagem_status === "enviada" ? "Reenviar" : "Enviar"} cobrança de ${ddmm(alvoReenvio.vencimento)}` : "Nada vencido pra cobrar"}
            </Button>
          </div>
        </div>
      )}

      {/* Cadastrar / editar cliente */}
      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{form?.id ? "Editar cliente" : "Cadastrar cliente"}</DialogTitle>
            <DialogDescription>
              {form?.numero_contrato ? `Contrato ${form.numero_contrato}. ` : ""}No dia do vencimento, na hora marcada, a mensagem da direita vai pro WhatsApp dela.
            </DialogDescription>
          </DialogHeader>
          {form && (
            <div className="grid gap-6 md:grid-cols-2">
              <div className="space-y-3">
                <Campo label="Nome da cliente"><Input value={form.cliente_nome} onChange={(e) => setForm({ ...form, cliente_nome: e.target.value })} /></Campo>
                <Campo label="WhatsApp dela (com DDD)"><Input value={form.cliente_telefone} onChange={(e) => setForm({ ...form, cliente_telefone: e.target.value })} placeholder="(18) 99999-9999" /></Campo>
                <Campo label="Serviço"><Input value={form.servico} onChange={(e) => setForm({ ...form, servico: e.target.value })} /></Campo>
                <div className="grid grid-cols-2 gap-3">
                  <Campo label="Pacote"><Input value={form.pacote} onChange={(e) => setForm({ ...form, pacote: e.target.value })} placeholder="20 conteúdos / mês" /></Campo>
                  <Campo label="Valor (R$)"><Input inputMode="decimal" value={form.valor} onChange={(e) => setForm({ ...form, valor: e.target.value })} placeholder="300" /></Campo>
                </div>
                <Campo label="O que a gente faz (separado por vírgula)"><Input value={form.entregas} onChange={(e) => setForm({ ...form, entregas: e.target.value })} /></Campo>
                <div className="grid grid-cols-2 gap-3">
                  <Campo label="Cobrança">
                    <Select value={form.periodicidade} onValueChange={(v: "Semanal" | "Mensal") => setForm({
                      ...form, periodicidade: v,
                      mensagem_modelo: form.mensagem_modelo === modeloPadrao(form.periodicidade) ? modeloPadrao(v) : form.mensagem_modelo,
                    })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="Semanal">Semanal</SelectItem><SelectItem value="Mensal">Mensal</SelectItem></SelectContent>
                    </Select>
                  </Campo>
                  {form.periodicidade === "Semanal" ? (
                    <Campo label="Vence toda">
                      <Select value={form.dia_semana} onValueChange={(v) => setForm({ ...form, dia_semana: v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{DIAS_TITULO.map((d, i) => <SelectItem key={i} value={String(i)}>{d}</SelectItem>)}</SelectContent>
                      </Select>
                    </Campo>
                  ) : (
                    <Campo label="Vence todo dia"><Input type="number" min={1} max={31} value={form.dia_mes} onChange={(e) => setForm({ ...form, dia_mes: e.target.value })} /></Campo>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Campo label="Hora da mensagem"><Input type="time" value={form.hora_cobranca} onChange={(e) => setForm({ ...form, hora_cobranca: e.target.value })} /></Campo>
                  <Campo label="Começa a cobrar em"><Input type="date" value={form.inicio} onChange={(e) => setForm({ ...form, inicio: e.target.value })} /></Campo>
                </div>
                <Campo label="Chave Pix"><Input value={form.chave_pix} onChange={(e) => setForm({ ...form, chave_pix: e.target.value })} placeholder="CPF, CNPJ, e-mail, celular ou chave aleatória" /></Campo>
                <div className="flex items-center justify-between rounded-xl border border-border p-3">
                  <div>
                    <p className="text-sm font-medium">Cobrança automática</p>
                    <p className="text-xs text-muted-foreground">Sai do WhatsApp da Worklash (1388) no dia do vencimento.</p>
                  </div>
                  <Switch checked={form.cobranca_automatica} onCheckedChange={(v) => setForm({ ...form, cobranca_automatica: v })} />
                </div>
              </div>
              <div className="space-y-3">
                <Campo label="Mensagem de cobrança">
                  <Textarea rows={13} value={form.mensagem_modelo} onChange={(e) => setForm({ ...form, mensagem_modelo: e.target.value })} />
                </Campo>
                <p className="text-xs text-muted-foreground">
                  Troca sozinho: <code>{"{nome}"}</code> <code>{"{valor}"}</code> <code>{"{vencimento}"}</code> <code>{"{quando}"}</code> <code>{"{pix}"}</code> <code>{"{contrato}"}</code> <code>{"{servico}"}</code>
                </p>
                <Label className="text-xs text-muted-foreground">Como chega pra ela</Label>
                <WhatsAppPreview texto={previaForm} hora={form.hora_cobranca || "09:00"} />
              </div>
            </div>
          )}
          <DialogFooter className="gap-2 sm:justify-between">
            <div>
              {form?.id && (
                <Button variant="ghost" className="text-muted-foreground" onClick={() => mudarStatus.mutate(contratos.find((c) => c.id === form.id)?.status === "ativo" ? "pausado" : "ativo")}>
                  {contratos.find((c) => c.id === form.id)?.status === "ativo" ? "Pausar cliente" : "Reativar cliente"}
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setForm(null)}>Cancelar</Button>
              <Button onClick={() => salvar.mutate()} disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Salvar</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Marcar como pago */}
      <Dialog open={!!pagar} onOpenChange={(o) => !o && setPagar(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Marcar como pago</DialogTitle>
            <DialogDescription>{pagar && `${brl(pagar.cb.valor)} com vencimento em ${dataBR(pagar.cb.vencimento)}. Entra em Receitas como Social Media.`}</DialogDescription>
          </DialogHeader>
          {pagar && (
            <div className="space-y-3">
              <Campo label="Dia que o dinheiro caiu"><Input type="date" value={pagar.data} onChange={(e) => setPagar({ ...pagar, data: e.target.value })} /></Campo>
              <Campo label="Forma">
                <Select value={pagar.forma} onValueChange={(v) => setPagar({ ...pagar, forma: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{["Pix", "Transferência", "Dinheiro", "Cartão", "Boleto"].map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
                </Select>
              </Campo>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPagar(null)}>Cancelar</Button>
            <Button onClick={() => marcarPago.mutate()} disabled={marcarPago.isPending}>{marcarPago.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Confirmar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Histórico de mensagens */}
      <Dialog open={historico} onOpenChange={setHistorico}>
        <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
          <DialogHeader><DialogTitle>Mensagens pra {primeiroNome}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            {msgsAtual.map((m) => (
              <div key={m.id} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{m.tipo === "comprovante" ? "Comprovante" : "Cobrança"} · {m.origem === "automatica" ? "automática" : "enviada por você"} · {dataHora(m.enviado_em)}</span>
                  <span className={m.status === "enviada" ? "text-emerald-600" : "text-red-600"}>{m.status === "enviada" ? "Enviada" : "Não saiu"}</span>
                </div>
                {m.erro && <p className="text-xs text-red-600">{m.erro}</p>}
                <div className="whitespace-pre-wrap rounded-xl bg-emerald-50 p-3 text-sm text-emerald-950 dark:bg-emerald-500/10 dark:text-emerald-100">{m.texto}</div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const TONS = {
  verde: "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400",
  vermelho: "bg-red-50 text-red-500 dark:bg-red-500/15 dark:text-red-400",
  roxo: "bg-primary/10 text-primary",
};
function CartaoResumo({ icone: Icone, tom, titulo, valor, detalhe, alerta }: {
  icone: React.ElementType; tom: keyof typeof TONS; titulo: string; valor: string; detalhe: string; alerta?: boolean;
}) {
  return (
    <div className="flex items-start gap-4 rounded-2xl border border-border bg-card p-5">
      <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${TONS[tom]}`}><Icone className="h-6 w-6" /></div>
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground">{titulo}</p>
        <p className="text-2xl font-bold tracking-tight">{valor}</p>
        <p className={`text-xs ${alerta ? "font-medium text-red-600" : "text-muted-foreground"}`}>{detalhe}</p>
      </div>
    </div>
  );
}
function Coluna({ titulo, valor }: { titulo: string; valor: string }) {
  return (
    <div className="lg:px-3">
      <p className="whitespace-nowrap text-xs text-muted-foreground">{titulo}</p>
      <p className="mt-1 whitespace-nowrap font-semibold">{valor}</p>
    </div>
  );
}
function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-1.5"><Label className="text-xs">{label}</Label>{children}</div>;
}
