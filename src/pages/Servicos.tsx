import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  CalendarClock, Check, Clapperboard, Loader2, MessageCircle, Pause, Pencil, Play, Plus, RotateCcw, Send, AlertTriangle,
} from "lucide-react";
import { WhatsAppPreview } from "@/components/campanhas/WhatsAppPreview";

// Serviços recorrentes (social media e afins): um contrato com valor e dia de vencimento, e uma
// cobrança por vencimento. O robô servicos-cobranca manda a mensagem no WhatsApp no dia, na hora
// marcada. Marcar como pago lança a receita no financeiro (RPC servicos_marcar_pago).

const TZ = "America/Sao_Paulo";
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const DIAS_TITULO = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

type Contrato = {
  id: string; cliente_nome: string; cliente_telefone: string | null; servico: string; descricao: string | null;
  valor: number; periodicidade: "Semanal" | "Mensal"; dia_semana: number | null; dia_mes: number | null;
  hora_cobranca: string; inicio: string; fim: string | null; cobranca_automatica: boolean;
  mensagem_modelo: string; chave_pix: string | null; status: "ativo" | "pausado" | "encerrado"; observacao: string | null;
};
type Cobranca = {
  id: string; contrato_id: string; vencimento: string; valor: number; status: "pendente" | "pago" | "cancelado";
  pago_em: string | null; forma_pagamento: string | null; receita_id: string | null;
  mensagem_status: "nao_enviada" | "enviando" | "enviada" | "erro" | "pulada";
  mensagem_enviada_em: string | null; mensagem_texto: string | null; mensagem_erro: string | null;
};

const modeloPadrao = (periodicidade: string) =>
  `Oie, {nome}! Tudo bem?

Passando aqui pra te lembrar que {quando} vence ${periodicidade === "Mensal" ? "a mensalidade" : "a semaninha"} do social media, que é {valor}.

Chave Pix: {pix}

Assim que fizer, me manda o comprovante aqui, tá bom? Obrigada, viu!`;

type Form = {
  id?: string; cliente_nome: string; cliente_telefone: string; servico: string; descricao: string; valor: string;
  periodicidade: "Semanal" | "Mensal"; dia_semana: string; dia_mes: string; hora_cobranca: string; inicio: string;
  cobranca_automatica: boolean; mensagem_modelo: string; chave_pix: string; observacao: string;
};

const hojeBR = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const meioDia = (d: string) => new Date(`${d}T12:00:00`);
const ddmm = (d: string) => d.slice(8, 10) + "/" + d.slice(5, 7);
const reais = (v: number) =>
  "R$ " + Number(v).toLocaleString("pt-BR", { minimumFractionDigits: Number(v) % 1 ? 2 : 0, maximumFractionDigits: 2 });
const reais2 = (v: number) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const diasEntre = (a: string, b: string) => Math.round((meioDia(b).getTime() - meioDia(a).getTime()) / 86400000);
const somarDias = (d: string, n: number) => { const x = meioDia(d); x.setDate(x.getDate() + n); return x.toLocaleDateString("en-CA"); };
const ultimoDia = (d: string) => { const x = meioDia(d); return new Date(x.getFullYear(), x.getMonth() + 1, 0, 12).getDate(); };

function venceEm(c: Pick<Contrato, "periodicidade" | "dia_semana" | "dia_mes">, d: string) {
  if (c.periodicidade === "Semanal") return meioDia(d).getDay() === c.dia_semana;
  return Number(d.slice(8, 10)) === Math.min(c.dia_mes ?? 1, ultimoDia(d));
}
function proximoVencimento(c: Contrato, aPartirDe: string) {
  let d = aPartirDe < c.inicio ? c.inicio : aPartirDe;
  for (let i = 0; i < 400; i++) { if (venceEm(c, d)) return d; d = somarDias(d, 1); }
  return null;
}
const regra = (c: Pick<Contrato, "periodicidade" | "dia_semana" | "dia_mes">) =>
  c.periodicidade === "Semanal" ? `toda ${DIAS[c.dia_semana ?? 2]}` : `todo dia ${c.dia_mes}`;

/** Mesma montagem do robô (supabase/functions/servicos-cobranca). */
function montarMensagem(modelo: string, c: { cliente_nome: string; valor: number; servico: string; chave_pix: string | null }, venc: string, hoje: string) {
  const quando = venc === hoje ? "hoje" : `${DIAS[meioDia(venc).getDay()]}, ${ddmm(venc)}`;
  let txt = modelo
    .split("{nome}").join((c.cliente_nome ?? "").trim().split(/\s+/)[0] ?? "")
    .split("{valor}").join(reais(c.valor || 0))
    .split("{vencimento}").join(`${ddmm(venc)}/${venc.slice(0, 4)}`)
    .split("{quando}").join(quando)
    .split("{servico}").join(c.servico ?? "");
  if (c.chave_pix) txt = txt.split("{pix}").join(c.chave_pix);
  else txt = txt.split("\n").filter((l) => !l.includes("{pix}")).join("\n");
  return txt.replace(/\n{3,}/g, "\n\n").trim();
}

const telefoneBonito = (t: string | null) => {
  const d = (t ?? "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return t ?? "";
};

function situacao(cb: Cobranca, hoje: string) {
  if (cb.status === "pago") return { rotulo: `Pago em ${ddmm(cb.pago_em ?? cb.vencimento)}`, cor: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30" };
  if (cb.status === "cancelado") return { rotulo: "Cancelada", cor: "bg-muted text-muted-foreground border-border line-through" };
  const atraso = diasEntre(cb.vencimento, hoje);
  if (atraso > 0) return { rotulo: `Atrasada há ${atraso} ${atraso === 1 ? "dia" : "dias"}`, cor: "bg-red-500/15 text-red-600 border-red-500/30" };
  return { rotulo: "Vence hoje", cor: "bg-amber-500/15 text-amber-600 border-amber-500/30" };
}

function mensagemRotulo(cb: Cobranca) {
  if (cb.mensagem_status === "enviada" && cb.mensagem_enviada_em) {
    const quando = new Date(cb.mensagem_enviada_em).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    return { texto: `Cobrança enviada ${quando.replace(",", " às")}`, erro: false };
  }
  if (cb.mensagem_status === "erro") return { texto: `Mensagem não saiu: ${cb.mensagem_erro ?? "erro"}`, erro: true };
  if (cb.mensagem_status === "enviando") return { texto: "Enviando a cobrança…", erro: false };
  if (cb.mensagem_status === "pulada") return { texto: "Sem mensagem (lançada depois do vencimento)", erro: false };
  return { texto: "Cobrança ainda não enviada", erro: false };
}

export default function Servicos() {
  const qc = useQueryClient();
  const hoje = hojeBR();
  const [form, setForm] = useState<Form | null>(null);
  const [pagar, setPagar] = useState<{ cb: Cobranca; data: string; forma: string } | null>(null);
  const [verMsg, setVerMsg] = useState<Cobranca | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["servicos"],
    queryFn: async () => {
      await (supabase as any).rpc("servicos_gerar_cobrancas");
      const [c, cb] = await Promise.all([
        (supabase as any).from("servicos_contratos").select("*").order("status").order("cliente_nome"),
        (supabase as any).from("servicos_cobrancas").select("*").order("vencimento", { ascending: false }),
      ]);
      if (c.error) throw c.error;
      if (cb.error) throw cb.error;
      return { contratos: (c.data ?? []) as Contrato[], cobrancas: (cb.data ?? []) as Cobranca[] };
    },
  });
  const contratos = data?.contratos ?? [];
  const cobrancas = data?.cobrancas ?? [];
  const recarregar = () => qc.invalidateQueries({ queryKey: ["servicos"] });

  const resumo = useMemo(() => {
    const ativos = contratos.filter((c) => c.status === "ativo");
    const porMes = ativos.reduce((s, c) => s + (c.periodicidade === "Semanal" ? (Number(c.valor) * 52) / 12 : Number(c.valor)), 0);
    const abertas = cobrancas.filter((cb) => cb.status === "pendente");
    const atrasadas = abertas.filter((cb) => cb.vencimento < hoje);
    const mes = hoje.slice(0, 7);
    const recebidoMes = cobrancas.filter((cb) => cb.status === "pago" && (cb.pago_em ?? "").startsWith(mes)).reduce((s, cb) => s + Number(cb.valor), 0);
    return {
      ativos: ativos.length, porMes,
      emAberto: abertas.reduce((s, cb) => s + Number(cb.valor), 0), atrasadas: atrasadas.length, recebidoMes,
    };
  }, [contratos, cobrancas, hoje]);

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
        descricao: form.descricao.trim() || null,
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
      const { error } = form.id
        ? await (supabase as any).from("servicos_contratos").update(payload).eq("id", form.id)
        : await (supabase as any).from("servicos_contratos").insert(payload);
      if (error) throw error;
      // cobrança futura ainda em aberto acompanha o valor novo
      if (form.id) {
        await (supabase as any).from("servicos_cobrancas").update({ valor }).eq("contrato_id", form.id)
          .eq("status", "pendente").gte("vencimento", hoje);
      }
    },
    onSuccess: () => { setForm(null); recarregar(); toast.success("Serviço salvo"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const mudarStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: Contrato["status"] }) => {
      const { error } = await (supabase as any).from("servicos_contratos").update({ status }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_d, v) => { recarregar(); toast.success(v.status === "ativo" ? "Serviço retomado" : "Serviço pausado, nenhuma cobrança sai"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const marcarPago = useMutation({
    mutationFn: async () => {
      if (!pagar) return;
      const { error } = await (supabase as any).rpc("servicos_marcar_pago", { p_cobranca: pagar.cb.id, p_pago_em: pagar.data, p_forma: pagar.forma });
      if (error) throw error;
    },
    onSuccess: () => { setPagar(null); recarregar(); toast.success("Pago! Já entrou em Receitas"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const desfazer = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await (supabase as any).rpc("servicos_desfazer_pago", { p_cobranca: id });
      if (error) throw error;
    },
    onSuccess: () => { recarregar(); toast.success("Voltou pra em aberto e saiu de Receitas"); },
    onError: (e: Error) => toast.error(e.message),
  });

  const cobrarAgora = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.functions.invoke("servicos-cobranca", { body: { cobranca_id: id } });
      if (error) throw error;
      const r = data?.enviados?.[0];
      if (data?.erro) throw new Error(data.erro);
      if (r && !r.ok) throw new Error(r.erro);
    },
    onSuccess: () => { recarregar(); toast.success("Cobrança enviada no WhatsApp"); },
    onError: (e: Error) => { recarregar(); toast.error(e.message); },
  });

  const abrirNovo = () => setForm({
    cliente_nome: "", cliente_telefone: "", servico: "Criação de conteúdo e social media", descricao: "", valor: "",
    periodicidade: "Semanal", dia_semana: "2", dia_mes: "10", hora_cobranca: "09:00", inicio: hoje,
    cobranca_automatica: true, mensagem_modelo: modeloPadrao("Semanal"), chave_pix: "", observacao: "",
  });
  const abrirEditar = (c: Contrato) => setForm({
    id: c.id, cliente_nome: c.cliente_nome, cliente_telefone: telefoneBonito(c.cliente_telefone), servico: c.servico,
    descricao: c.descricao ?? "", valor: String(c.valor).replace(".", ","), periodicidade: c.periodicidade,
    dia_semana: String(c.dia_semana ?? 2), dia_mes: String(c.dia_mes ?? 10), hora_cobranca: c.hora_cobranca.slice(0, 5),
    inicio: c.inicio, cobranca_automatica: c.cobranca_automatica, mensagem_modelo: c.mensagem_modelo,
    chave_pix: c.chave_pix ?? "", observacao: c.observacao ?? "",
  });

  const previa = useMemo(() => {
    if (!form) return "";
    const fake = {
      ...form, valor: Number(String(form.valor).replace(/\./g, "").replace(",", ".")) || 0,
      dia_semana: Number(form.dia_semana), dia_mes: Number(form.dia_mes), chave_pix: form.chave_pix || null,
    };
    let d = hoje;
    for (let i = 0; i < 40 && !venceEm(fake as any, d); i++) d = somarDias(d, 1);
    return montarMensagem(form.mensagem_modelo, fake as any, d, d);
  }, [form, hoje]);

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Clapperboard className="h-6 w-6 text-primary" /> Serviços
          </h1>
          <p className="text-sm text-muted-foreground">
            Social media e outros serviços que a gente cobra por semana ou por mês. A cobrança sai sozinha no WhatsApp no dia do vencimento.
          </p>
        </div>
        <Button onClick={abrirNovo}><Plus className="h-4 w-4 mr-1" /> Novo serviço</Button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Resumo titulo="Clientes ativas" valor={String(resumo.ativos)} />
        <Resumo titulo="Entra por mês (previsto)" valor={reais2(resumo.porMes)} detalhe="semanal conta 52 semanas ÷ 12" />
        <Resumo titulo="Recebido este mês" valor={reais2(resumo.recebidoMes)} />
        <Resumo titulo="Em aberto" valor={reais2(resumo.emAberto)} detalhe={resumo.atrasadas ? `${resumo.atrasadas} atrasada(s)` : "nada atrasado"} alerta={resumo.atrasadas > 0} />
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : contratos.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          Nenhum serviço ainda. Clique em <b>Novo serviço</b> pra cadastrar a primeira cliente.
        </div>
      ) : (
        <div className="space-y-4">
          {contratos.map((c) => {
            const minhas = cobrancas.filter((cb) => cb.contrato_id === c.id);
            const prox = c.status === "ativo" ? proximoVencimento(c, minhas.some((cb) => cb.vencimento === hoje) ? somarDias(hoje, 1) : hoje) : null;
            const abertas = minhas.filter((cb) => cb.status === "pendente");
            return (
              <div key={c.id} className={`rounded-xl border border-border bg-card p-4 md:p-5 ${c.status !== "ativo" ? "opacity-70" : ""}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-semibold">{c.cliente_nome}</h2>
                      {c.status === "ativo" ? (
                        <Badge variant="outline" className="bg-emerald-500/15 text-emerald-600 border-emerald-500/30">Ativo</Badge>
                      ) : (
                        <Badge variant="outline" className="bg-muted text-muted-foreground">{c.status === "pausado" ? "Pausado" : "Encerrado"}</Badge>
                      )}
                      {abertas.length > 0 && (
                        <Badge variant="outline" className="bg-amber-500/15 text-amber-600 border-amber-500/30">
                          {abertas.length} em aberto · {reais2(abertas.reduce((s, x) => s + Number(x.valor), 0))}
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground">{c.servico}{c.descricao ? ` · ${c.descricao}` : ""}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => abrirEditar(c)}><Pencil className="h-4 w-4 mr-1" /> Editar</Button>
                    {c.status === "ativo" ? (
                      <Button variant="outline" size="sm" onClick={() => mudarStatus.mutate({ id: c.id, status: "pausado" })}><Pause className="h-4 w-4 mr-1" /> Pausar</Button>
                    ) : (
                      <Button variant="outline" size="sm" onClick={() => mudarStatus.mutate({ id: c.id, status: "ativo" })}><Play className="h-4 w-4 mr-1" /> Retomar</Button>
                    )}
                  </div>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <Info titulo="Valor" valor={`${reais2(c.valor)} ${c.periodicidade === "Semanal" ? "por semana" : "por mês"}`} />
                  <Info titulo="Vencimento" valor={`${c.periodicidade === "Semanal" ? DIAS_TITULO[c.dia_semana ?? 2] : "Dia " + c.dia_mes}, ${regra(c)}`} />
                  <Info
                    titulo="Cobrança no WhatsApp"
                    valor={c.cobranca_automatica ? `Automática às ${c.hora_cobranca.slice(0, 5)} · ${telefoneBonito(c.cliente_telefone)}` : "Desligada (só manual)"}
                  />
                </div>

                {prox && (
                  <p className="mt-3 flex items-center gap-2 text-sm">
                    <CalendarClock className="h-4 w-4 text-primary" />
                    Próxima cobrança: <b>{DIAS[meioDia(prox).getDay()]}, {ddmm(prox)}</b>
                    {c.cobranca_automatica ? ` às ${c.hora_cobranca.slice(0, 5)}` : " (sem mensagem automática)"}
                  </p>
                )}

                <div className="mt-4 divide-y divide-border rounded-lg border border-border">
                  {minhas.length === 0 && (
                    <p className="p-3 text-sm text-muted-foreground">Nenhuma cobrança venceu ainda. A primeira aparece aqui no dia do vencimento.</p>
                  )}
                  {minhas.slice(0, 12).map((cb) => {
                    const s = situacao(cb, hoje);
                    const m = mensagemRotulo(cb);
                    return (
                      <div key={cb.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{DIAS[meioDia(cb.vencimento).getDay()]}, {ddmm(cb.vencimento)}</span>
                            <span className="text-sm text-muted-foreground">{reais2(cb.valor)}</span>
                            <Badge variant="outline" className={s.cor}>{s.rotulo}</Badge>
                          </div>
                          <button
                            type="button"
                            onClick={() => cb.mensagem_texto && setVerMsg(cb)}
                            className={`mt-0.5 flex items-center gap-1 text-xs ${m.erro ? "text-red-600" : "text-muted-foreground"} ${cb.mensagem_texto ? "hover:underline" : "cursor-default"}`}
                          >
                            {m.erro ? <AlertTriangle className="h-3 w-3" /> : <MessageCircle className="h-3 w-3" />} {m.texto}
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {cb.status === "pendente" && (
                            <>
                              <Button size="sm" variant="outline" disabled={cobrarAgora.isPending} onClick={() => cobrarAgora.mutate(cb.id)}>
                                {cobrarAgora.isPending && cobrarAgora.variables === cb.id ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Send className="h-4 w-4 mr-1" />}
                                {cb.mensagem_status === "enviada" ? "Cobrar de novo" : "Cobrar agora"}
                              </Button>
                              <Button size="sm" onClick={() => setPagar({ cb, data: hoje, forma: "Pix" })}>
                                <Check className="h-4 w-4 mr-1" /> Marcar como pago
                              </Button>
                            </>
                          )}
                          {cb.status === "pago" && (
                            <Button size="sm" variant="ghost" onClick={() => { if (confirm("Voltar essa semana pra em aberto? A receita sai do financeiro.")) desfazer.mutate(cb.id); }}>
                              <RotateCcw className="h-4 w-4 mr-1" /> Desfazer
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Novo / editar serviço */}
      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{form?.id ? "Editar serviço" : "Novo serviço"}</DialogTitle>
            <DialogDescription>No dia do vencimento, na hora marcada, a mensagem da direita vai pro WhatsApp da cliente.</DialogDescription>
          </DialogHeader>
          {form && (
            <div className="grid gap-6 md:grid-cols-2">
              <div className="space-y-3">
                <Campo label="Nome da cliente">
                  <Input value={form.cliente_nome} onChange={(e) => setForm({ ...form, cliente_nome: e.target.value })} placeholder="Rafaela Valereto" />
                </Campo>
                <Campo label="WhatsApp dela (com DDD)">
                  <Input value={form.cliente_telefone} onChange={(e) => setForm({ ...form, cliente_telefone: e.target.value })} placeholder="(18) 99999-9999" />
                </Campo>
                <Campo label="Serviço">
                  <Input value={form.servico} onChange={(e) => setForm({ ...form, servico: e.target.value })} />
                </Campo>
                <Campo label="O que está incluso (opcional)">
                  <Input value={form.descricao} onChange={(e) => setForm({ ...form, descricao: e.target.value })} placeholder="20 conteúdos por mês" />
                </Campo>
                <div className="grid grid-cols-2 gap-3">
                  <Campo label="Valor (R$)">
                    <Input inputMode="decimal" value={form.valor} onChange={(e) => setForm({ ...form, valor: e.target.value })} placeholder="300" />
                  </Campo>
                  <Campo label="Cobrança">
                    <Select
                      value={form.periodicidade}
                      onValueChange={(v: "Semanal" | "Mensal") => setForm({
                        ...form, periodicidade: v,
                        mensagem_modelo: form.mensagem_modelo === modeloPadrao(form.periodicidade) ? modeloPadrao(v) : form.mensagem_modelo,
                      })}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Semanal">Semanal</SelectItem>
                        <SelectItem value="Mensal">Mensal</SelectItem>
                      </SelectContent>
                    </Select>
                  </Campo>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  {form.periodicidade === "Semanal" ? (
                    <Campo label="Vence toda">
                      <Select value={form.dia_semana} onValueChange={(v) => setForm({ ...form, dia_semana: v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>{DIAS_TITULO.map((d, i) => <SelectItem key={i} value={String(i)}>{d}</SelectItem>)}</SelectContent>
                      </Select>
                    </Campo>
                  ) : (
                    <Campo label="Vence todo dia">
                      <Input type="number" min={1} max={31} value={form.dia_mes} onChange={(e) => setForm({ ...form, dia_mes: e.target.value })} />
                    </Campo>
                  )}
                  <Campo label="Hora da mensagem">
                    <Input type="time" value={form.hora_cobranca} onChange={(e) => setForm({ ...form, hora_cobranca: e.target.value })} />
                  </Campo>
                  <Campo label="Começa a cobrar em">
                    <Input type="date" value={form.inicio} onChange={(e) => setForm({ ...form, inicio: e.target.value })} />
                  </Campo>
                </div>
                <Campo label="Chave Pix (opcional, entra na mensagem)">
                  <Input value={form.chave_pix} onChange={(e) => setForm({ ...form, chave_pix: e.target.value })} />
                </Campo>
                <div className="flex items-center justify-between rounded-lg border border-border p-3">
                  <div>
                    <p className="text-sm font-medium">Mandar a cobrança sozinho</p>
                    <p className="text-xs text-muted-foreground">Sai do seu WhatsApp pessoal (0079) no dia do vencimento.</p>
                  </div>
                  <Switch checked={form.cobranca_automatica} onCheckedChange={(v) => setForm({ ...form, cobranca_automatica: v })} />
                </div>
                <Campo label="Observação interna (opcional)">
                  <Input value={form.observacao} onChange={(e) => setForm({ ...form, observacao: e.target.value })} />
                </Campo>
              </div>
              <div className="space-y-3">
                <Campo label="Mensagem de cobrança">
                  <Textarea rows={9} value={form.mensagem_modelo} onChange={(e) => setForm({ ...form, mensagem_modelo: e.target.value })} />
                </Campo>
                <p className="text-xs text-muted-foreground">
                  Troca sozinho: <code>{"{nome}"}</code> primeiro nome, <code>{"{valor}"}</code>, <code>{"{quando}"}</code> (vira "hoje"),{" "}
                  <code>{"{vencimento}"}</code> data, <code>{"{pix}"}</code> chave (a linha some se não tiver chave), <code>{"{servico}"}</code>.
                </p>
                <Label className="text-xs text-muted-foreground">Como chega pra ela</Label>
                <WhatsAppPreview texto={previa} hora={form.hora_cobranca || "09:00"} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>Cancelar</Button>
            <Button onClick={() => salvar.mutate()} disabled={salvar.isPending}>
              {salvar.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Marcar como pago */}
      <Dialog open={!!pagar} onOpenChange={(o) => !o && setPagar(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Marcar como pago</DialogTitle>
            <DialogDescription>
              {pagar && `${reais2(pagar.cb.valor)} da ${DIAS[meioDia(pagar.cb.vencimento).getDay()]}, ${ddmm(pagar.cb.vencimento)}. Entra em Receitas como Social Media.`}
            </DialogDescription>
          </DialogHeader>
          {pagar && (
            <div className="space-y-3">
              <Campo label="Dia que o dinheiro caiu">
                <Input type="date" value={pagar.data} onChange={(e) => setPagar({ ...pagar, data: e.target.value })} />
              </Campo>
              <Campo label="Forma">
                <Select value={pagar.forma} onValueChange={(v) => setPagar({ ...pagar, forma: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["Pix", "Transferência", "Dinheiro", "Cartão", "Boleto"].map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Campo>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPagar(null)}>Cancelar</Button>
            <Button onClick={() => marcarPago.mutate()} disabled={marcarPago.isPending}>
              {marcarPago.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mensagem que saiu */}
      <Dialog open={!!verMsg} onOpenChange={(o) => !o && setVerMsg(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Mensagem que foi pra ela</DialogTitle></DialogHeader>
          {verMsg && <WhatsAppPreview texto={verMsg.mensagem_texto ?? ""} hora={verMsg.mensagem_enviada_em ? new Date(verMsg.mensagem_enviada_em).toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }) : ""} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Resumo({ titulo, valor, detalhe, alerta }: { titulo: string; valor: string; detalhe?: string; alerta?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-xs text-muted-foreground">{titulo}</p>
      <p className="mt-1 text-xl font-bold">{valor}</p>
      {detalhe && <p className={`text-xs ${alerta ? "text-red-600" : "text-muted-foreground"}`}>{detalhe}</p>}
    </div>
  );
}
function Info({ titulo, valor }: { titulo: string; valor: string }) {
  return (
    <div className="rounded-lg bg-muted/40 p-3">
      <p className="text-xs text-muted-foreground">{titulo}</p>
      <p className="text-sm font-medium">{valor}</p>
    </div>
  );
}
function Campo({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-1.5"><Label className="text-xs">{label}</Label>{children}</div>;
}
