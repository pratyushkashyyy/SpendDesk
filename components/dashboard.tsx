"use client";
import { healthLabel } from "@/lib/connection-health";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  LayoutGrid,
  ChartNoAxesCombined,
  Link2,
  ArrowUpRight,
  ArrowDownUp,
  RefreshCw,
  Search,
  Plus,
  ChevronRight,
  Store as StoreIcon,
  Check,
  Clock3,
  Info,
  ShieldCheck,
  BookOpen,
  LogOut,
  CalendarDays,
  Wallet,
  ShoppingBag,
  Target,
  ArrowRight,
  Globe,
  CheckCircle2,
  AlertCircle,
  Download,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarTrigger,
  SidebarInset,
  useSidebar,
} from "@/components/ui/sidebar";
import { ComparisonValue, OrderFlowIndicator } from "@/components/store-live";
import ExportReports from "@/components/export-reports";
import StoreDetails from "@/components/store-details";
import BudgetHistory, { CurrentBudget } from "@/components/budget-history";
import AdGroupTracker from "@/components/ad-group-tracker";
import InlineStoreCampaigns from "@/components/inline-store-campaigns";
import DateRangeFilter from "@/components/date-range-filter";
import { demoStores } from "@/lib/demo";
import { dateInZone, formatMoney, validDate } from "@/lib/reporting";
import type {
  DashboardData,
  Store,
  Period,
  GoogleAdsAccountOption,
} from "@/lib/types";
import type { ReportSelection } from "@/lib/report-selection";
const initial: DashboardData = {
  stores: [],
  google: [],
  configured: false,
  database: false,
};
function Dot({ good = false }: { good?: boolean }) {
  return <span className={`status-dot ${good ? "good" : ""}`} />;
}
function stale(s: Store) {
  return [s.ads, s.shop].some(
    (r) => r && Date.now() - Date.parse(r.fetchedAt) > 60 * 60 * 1000,
  );
}
function count(v: number | null | undefined) {
  return v == null
    ? "—"
    : new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(v);
}
function SourceIcon({ source }: { source: "google" | "shopify" }) {
  return (
    <span className={`source-icon ${source}`}>
      {source === "google" ? "G" : <ShoppingBag size={17} />}
    </span>
  );
}
function Time({ value }: { value?: string }) {
  return (
    <>
      {value
        ? new Date(value).toLocaleString("en-IN", {
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          })
        : "Not synced"}
    </>
  );
}
function WorkspaceMenuButton(
  props: React.ComponentProps<typeof SidebarMenuButton>,
) {
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenuButton
      {...props}
      onClick={(event) => {
        props.onClick?.(event);
        setOpenMobile(false);
      }}
    />
  );
}

export default function Dashboard({
  initialRange,
  initialView = "overview",
}: {
  initialView?: string;
  initialRange: ReportSelection;
}) {
  const [expandedStores, setExpandedStores] = useState<string[]>([]);
  const openStore = (s: Store) =>
    setExpandedStores((ids) =>
      ids.includes(s.id) ? ids.filter((id) => id !== s.id) : [...ids, s.id],
    );
  const [view, setViewState] = useState(initialView),
    [period, setPeriod] = useState<Period>(initialRange.period),
    [from, setFrom] = useState(initialRange.from),
    [to, setTo] = useState(initialRange.to),
    [search, setSearch] = useState(""),
    [group, setGroup] = useState("all"),
    [sort, setSort] = useState("name"),
    [descending, setDescending] = useState(false),
    [demo, setDemo] = useState(false),
    [data, setData] = useState(initial),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [syncing, setSyncing] = useState(false),
    [exporting, setExporting] = useState(false),
    [selected, setSelected] = useState<Store | null>(null),
    [edit, setEdit] = useState<Store | null>(null),
    [addOpen, setAddOpen] = useState(false),
    [apiOpen, setApiOpen] = useState(false);
  const setView = useCallback((next: string) => {
    setViewState(next);
    const url = new URL(window.location.href);
    url.pathname = next === "ad-group-tracker" ? "/ad-group-tracker" : "/";
    if (next === "connections" || next === "guide")
      url.searchParams.set("view", next);
    else url.searchParams.delete("view");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, []);
  const [checkingConnections, setCheckingConnections] = useState(false);
  async function checkAccess() {
    setCheckingConnections(true);
    try {
      const res = await fetch("/api/connections/check", { method: "POST" });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      setNotice(result.message);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCheckingConnections(false);
    }
  }
  const [exportRefreshKey, setExportRefreshKey] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportDays, setExportDays] = useState("7");
  const [exportEnd, setExportEnd] = useState(() =>
    dateInZone("Asia/Kolkata", -1),
  );
  const [exportError, setExportError] = useState("");
  const requestSequence = useRef(0);
  const load = useCallback(
    async (requestedFrom = from, requestedTo = to) => {
      const sequence = ++requestSequence.current;
      try {
        const res = await fetch(
          `/api/dashboard?from=${requestedFrom}&to=${requestedTo}${view === "ad-group-tracker" ? "&savedOnly=1" : ""}`,
          { signal: AbortSignal.timeout(20000) },
        );
        if (res.status === 401) {
          window.location.assign("/login");
          return;
        }
        const body = await res.json();
        if (sequence !== requestSequence.current) return;
        if (!res.ok) throw new Error(body.error);
        setData(body);
        setError("");
      } catch (e) {
        if (sequence === requestSequence.current)
          setError((e as Error).message);
      } finally {
        if (sequence === requestSequence.current) setLoading(false);
      }
    },
    [from, to, view],
  );
  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    if (!data.connectionCheck?.running) return;
    const timer = setInterval(() => load(), 2000);
    return () => clearInterval(timer);
  }, [data.connectionCheck?.running, load]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedView = params.get("view");
    if (requestedView === "connections" || requestedView === "guide")
      setView(requestedView);
    const n = params.get("notice");
    if (n) setNotice(n.replaceAll("-", " "));
  }, []);
  const stores = useMemo(
    () =>
      demo
        ? demoStores(
            to === dateInZone("Asia/Kolkata"),
            from === to ? from : undefined,
          )
        : data.stores,
    [demo, from, to, data.stores],
  );
  useEffect(() => {
    setSelected((old) =>
      old ? stores.find((s) => s.id === old.id) || null : null,
    );
  }, [stores]);
  const showHourAgo = from === to && from === dateInZone("Asia/Kolkata");
  const connections = demo
    ? [1, 2, 3].map((group) => ({
        group,
        email: `team${group}@example.com`,
        connected: true,
      }))
    : data.google;
  const reauthGoogle = data.google.filter(
    (c) => c.health?.status === "reauthorization_required",
  ).length;
  const reauthShop = data.stores.filter(
    (s) => s.shopHealth?.status === "reauthorization_required",
  ).length;
  const accountLabel = (id: number) =>
    connections.find((c) => c.group === id)?.email || `Account ${id}`;
  const rows = useMemo(
    () =>
      stores
        .filter(
          (s) =>
            (group === "all" || s.group === Number(group)) &&
            `${s.name} ${s.domain} ${s.cid}`
              .toLowerCase()
              .includes(search.toLowerCase()),
        )
        .sort((a, b) => {
          let av: any, bv: any;
          if (sort === "name") {
            av = a.name;
            bv = b.name;
          } else if (sort === "spend") {
            av = a.ads?.spend;
            bv = b.ads?.spend;
          } else if (sort === "orders") {
            av = a.shop?.orders;
            bv = b.shop?.orders;
          } else if (sort === "purchases") {
            av = a.ads?.purchases;
            bv = b.ads?.purchases;
          } else {
            av = a.ads?.costPerPurchase;
            bv = b.ads?.costPerPurchase;
          }
          if (av == null) return bv == null ? 0 : 1;
          if (bv == null) return -1;
          const cmp = typeof av === "string" ? av.localeCompare(bv) : av - bv;
          return descending ? -cmp : cmp;
        }),
    [stores, group, search, sort, descending],
  );
  const sortBy = (field: string) => {
    setDescending(sort === field ? !descending : field !== "name");
    setSort(field);
  };
  const activeCount = data.stores.filter(
    (s) => s.ads && s.shop && !s.adsError && !s.shopError && !stale(s),
  ).length;
  async function refresh(nextFrom = from, nextTo = to) {
    if (demo) {
      setNotice(
        "Example data is a preview. Switch to live data to sync your accounts.",
      );
      return;
    }
    setSyncing(true);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: nextFrom, to: nextTo }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setNotice(body.message);
      await load(nextFrom, nextTo);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setSyncing(false);
    }
  }
  async function exportReport() {
    const days = Number(exportDays);
    if (
      !Number.isInteger(days) ||
      days < 1 ||
      days > 366 ||
      !validDate(exportEnd) ||
      exportEnd > dateInZone("Asia/Kolkata")
    ) {
      setExportError("Choose 1–366 days and an end date up to today.");
      return;
    }
    const start = new Date(`${exportEnd}T12:00:00Z`);
    start.setUTCDate(start.getUTCDate() - days + 1);
    const from = start.toISOString().slice(0, 10);
    const to = exportEnd;
    setExportError("");
    setExporting(true);
    try {
      const response = await fetch("/api/exports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from, to }),
        signal: AbortSignal.timeout(20000),
      });
      if (response.status === 401) {
        window.location.assign("/login");
        return;
      }
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setExportOpen(false);
      setExportRefreshKey((key) => key + 1);
      setNotice(
        "Report queued. You can keep using the dashboard; a Download CSV button will appear when it is ready.",
      );
    } catch (error) {
      setExportError((error as Error).message);
    } finally {
      setExporting(false);
    }
  }
  function add() {
    setEdit(null);
    setAddOpen(true);
  }
  return (
    <SidebarProvider
      defaultOpen={false}
      style={{ "--sidebar-width": "248px" } as React.CSSProperties}
    >
      <Sidebar className="app-sidebar" collapsible="icon">
        <SidebarHeader className="side-header">
          <SidebarTrigger label="Sidebar" className="sidebar-toggle" />
          <div className="brand">
            <span className="brand-mark">
              <LayoutGrid size={18} />
            </span>
            SpendDesk<span className="brand-dot">.</span>
          </div>
          <div className="workspace-chip">
            <span className="workspace-avatar">P</span>
            <div>
              <strong>Personal workspace</strong>
              <small>
                {stores.length} stores · {connections.length} Google accounts
              </small>
            </div>
            <ShieldCheck size={14} />
          </div>
        </SidebarHeader>
        <SidebarContent className="side-content">
          <p className="nav-label">WORKSPACE</p>
          <SidebarMenu>
            {[
              { id: "overview", label: "Overview", icon: ChartNoAxesCombined },
              {
                id: "ad-group-tracker",
                label: "Ad Group Tracker",
                icon: ChartNoAxesCombined,
              },
              { id: "connections", label: "Connections", icon: Link2 },
              { id: "guide", label: "Setup guide", icon: BookOpen },
            ].map((item) => (
              <SidebarMenuItem key={item.id}>
                <WorkspaceMenuButton
                  isActive={view === item.id}
                  onClick={() => setView(item.id)}
                  className="nav-button"
                  tooltip={item.label}
                  aria-label={item.label}
                >
                  <item.icon size={18} />
                  <span>{item.label}</span>
                  {item.id === "connections" && (
                    <span className="nav-badge">{data.google.length}</span>
                  )}
                </WorkspaceMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
          <div className="side-logins">
            <p className="nav-label">GOOGLE LOGINS</p>
            {connections.map((connection) => (
              <button
                key={connection.group}
                title={connection.email}
                className={
                  group === String(connection.group) ? "account-selected" : ""
                }
                onClick={() => {
                  setView("overview");
                  setGroup(String(connection.group));
                }}
              >
                <span
                  className="login-dot"
                  style={{
                    background: ["#8b7ef8", "#59b9a3", "#eba869"][
                      connection.group % 3
                    ],
                  }}
                />
                <span className="account-email">{connection.email}</span>
                <small>
                  {stores.filter((s) => s.group === connection.group).length}
                </small>
              </button>
            ))}
            {!connections.length && (
              <p className="sidebar-empty">
                Connect your first Google account.
              </p>
            )}
            <button
              className="sidebar-add-account"
              onClick={() => setView("connections")}
            >
              <Plus size={14} />
              Add Google account
            </button>
          </div>
        </SidebarContent>
        <SidebarFooter className="side-footer">
          <div className="private-note">
            <ShieldCheck size={15} />
            <span>Private workspace</span>
          </div>
          <button
            className="profile"
            aria-label="Sign out"
            onClick={async () => {
              await fetch("/api/auth/logout", { method: "POST" });
              window.location.assign("/login");
            }}
          >
            <span className="profile-avatar">P</span>
            <span>
              <strong>My dashboard</strong>
              <small>Sign out</small>
            </span>
            <LogOut size={15} />
          </button>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="app-main">
        <header className="topbar">
          <SidebarTrigger
            label="Sidebar"
            className="sidebar-toggle md:hidden"
          />
          <div className="breadcrumbs">
            <span>Workspace</span>
            <ChevronRight size={13} />
            <strong>
              {view === "overview"
                ? "Overview"
                : view === "ad-group-tracker"
                  ? "Ad Group Tracker"
                  : view === "connections"
                    ? "Connections"
                    : "Setup guide"}
            </strong>
          </div>
          <div className="topbar-right">
            <span className="private-pill">
              <ShieldCheck size={13} />
              Only you
            </span>
            <span className="avatar-small">P</span>
          </div>
        </header>
        <main className="workspace-content">
          <div className="page-heading">
            <div>
              <p className="eyebrow">YOUR DAILY CHECK-IN</p>
              <h1>
                {view === "overview"
                  ? "Store overview"
                  : view === "ad-group-tracker"
                    ? "Ad Group Tracker"
                    : view === "connections"
                      ? "Your connections"
                      : "Let’s connect your stores"}
              </h1>
              <p className="muted">
                {view === "overview"
                  ? "Every store. Every ad account. One clear view."
                  : view === "ad-group-tracker"
                    ? "Track the last verified ad group creation for each campaign."
                    : view === "connections"
                      ? "Manage your Google accounts and store connections."
                      : "Start with one store, verify its numbers, then connect the rest."}
              </p>
            </div>
            {view !== "ad-group-tracker" && (
              <Button
                variant="outline"
                className="refresh-button"
                onClick={() => refresh()}
                disabled={
                  syncing || data.sync?.running || !data.stores.length || demo
                }
              >
                <RefreshCw size={15} className={syncing ? "spin" : ""} />
                {syncing
                  ? "Requesting…"
                  : data.sync?.running
                    ? "Syncing…"
                    : "Refresh data"}
              </Button>
            )}
          </div>
          {view !== "ad-group-tracker" && !demo && (
            <ExportReports refreshKey={exportRefreshKey} />
          )}
          {view !== "ad-group-tracker" && notice && (
            <div className="notice" role="status">
              <Info size={16} />
              <span>{notice}</span>
              <button
                onClick={() => setNotice("")}
                aria-label="Dismiss notification"
              >
                ×
              </button>
            </div>
          )}
          {view !== "ad-group-tracker" && !demo && data.googleQuota && (
            <div className="sync-status-line" role="status">
              <Info size={13} />
              Google API: {data.googleQuota.used.toLocaleString()} /{" "}
              {data.googleQuota.limit.toLocaleString()} operations in the last
              24 hours
              {data.googleQuota.exhausted
                ? " · All Google requests paused: daily allowance exhausted."
                : data.googleQuota.backgroundPaused
                  ? " · Automatic Google sync paused at 90%. The last 10% is reserved for manual syncs."
                  : data.googleQuota.warning
                    ? " · Warning: 70% of the daily budget used."
                    : ""}
              {data.googleQuota.cooldownUntil &&
                !data.googleQuota.exhausted && (
                  <>
                    {" "}
                    · Google requests cooling down until{" "}
                    <Time value={data.googleQuota.cooldownUntil} />
                  </>
                )}
              {data.googleQuota.trackedSince &&
              Date.now() - Date.parse(data.googleQuota.trackedSince) < 86400000
                ? " · Tracking started recently; earlier API usage is not included."
                : ""}
            </div>
          )}
          {view !== "ad-group-tracker" && data.sync && (
            <div className="sync-status-line" role="status">
              <Clock3 size={13} />
              {data.sync.running
                ? "Sync in progress"
                : data.sync.failed
                  ? "Last sync failed"
                  : data.sync.deferred
                    ? "Last sync finished · Ads paused"
                    : data.sync.errors
                      ? "Last sync finished with source issues"
                      : "Last sync finished"}{" "}
              · {data.sync.synced} source reports fetched · {data.sync.errors}{" "}
              source errors
              {!!data.sync.detailsSynced && (
                <> · {data.sync.detailsSynced} campaign/product reports saved</>
              )}
              {!!data.sync.deferred && (
                <> · {data.sync.deferred} Ads reports deferred</>
              )}
              {data.sync.adsPause?.resumeAt && (
                <>
                  {" "}
                  · Ads eligible to retry after{" "}
                  <Time value={data.sync.adsPause.resumeAt} />
                </>
              )}
              {data.sync.finishedAt && (
                <>
                  {" "}
                  · <Time value={data.sync.finishedAt} />
                </>
              )}
            </div>
          )}
          {view !== "ad-group-tracker" && !!data.sync?.issues?.length && (
            <div className="notice error" role="alert">
              <AlertCircle size={16} className="shrink-0" />
              <div>
                <strong>Some sources need attention</strong>
                <p>
                  Other stores and sources continue syncing. Previously saved
                  data remains available for the affected sources.
                </p>
                <ul className="mt-2 space-y-2">
                  {data.sync.issues.map((issue, index) => (
                    <li key={`${issue.storeId}:${issue.source}:${index}`}>
                      <strong>
                        {issue.storeName} ·{" "}
                        {
                          {
                            ads: "Google Ads reports",
                            shop: "Shopify reports",
                            campaigns: "Campaign reports",
                            catalog: "Shopify catalog",
                          }[issue.source]
                        }
                      </strong>
                      {" — "}
                      {issue.message}
                      <div className="text-xs mt-1">
                        {issue.from === issue.to
                          ? issue.from
                          : `${issue.from} – ${issue.to}`}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          {view !== "ad-group-tracker" && error && (
            <div className="notice error" role="alert">
              <AlertCircle size={16} />
              {error}
              <Button variant="ghost" onClick={() => load()}>
                Retry
              </Button>
            </div>
          )}
          {view === "ad-group-tracker" && <AdGroupTracker />}
          {view === "overview" && (
            <>
              {demo && (
                <div className="connection-banner demo-banner">
                  <div className="banner-icon">
                    <Info size={20} />
                  </div>
                  <div>
                    <strong>You’re viewing example data</strong>
                    <p>
                      These 25 stores and figures are illustrative. They are not
                      your accounts.
                    </p>
                  </div>
                  <Button variant="outline" onClick={() => setDemo(false)}>
                    Back to live data <ArrowRight size={14} />
                  </Button>
                </div>
              )}
              <div className="overview-strip">
                <div>
                  <span className="stat-icon">
                    <StoreIcon size={19} />
                  </span>
                  <div>
                    <p>Store accounts</p>
                    <strong>{demo ? "25" : data.stores.length}</strong>
                  </div>
                </div>
                <div>
                  <span className="stat-icon">
                    <Link2 size={19} />
                  </span>
                  <div>
                    <p>Google logins</p>
                    <strong>
                      {connections.length}
                      <small> connected</small>
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="stat-icon">
                    <CheckCircle2 size={19} />
                  </span>
                  <div>
                    <p>Reports available</p>
                    <strong>
                      {demo ? "25" : activeCount}
                      <small> stores</small>
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="stat-icon">
                    <Clock3 size={19} />
                  </span>
                  <div>
                    <p>Scheduled sync</p>
                    <strong className="text-stat">Automatic</strong>
                    <small>
                      {demo
                        ? "Example preview"
                        : "Frequency fits your API allowance"}
                    </small>
                  </div>
                </div>
              </div>
              <section className="report-panel">
                <div className="panel-heading">
                  <div>
                    <h2>
                      Store performance{" "}
                      <span className="count-pill">
                        {demo ? 25 : data.stores.length}
                      </span>
                    </h2>
                    <p>Source-reported orders and ad spend, side by side.</p>
                    <div className="comparison-legend">
                      <span className="comparison-primary-dot" />
                      {showHourAgo ? "Latest saved figures" : "Selected period"}
                      <span className="comparison-secondary-dot" />
                      {showHourAgo
                        ? "About 1 hour earlier below"
                        : "Today's figures below"}
                    </div>
                  </div>
                  <DateRangeFilter
                    period={period}
                    from={from}
                    to={to}
                    onApply={(nextPeriod, nextFrom, nextTo) => {
                      setPeriod(nextPeriod);
                      setFrom(nextFrom);
                      setTo(nextTo);
                      const url = new URL(window.location.href);
                      url.searchParams.set("period", nextPeriod);
                      if (nextPeriod === "custom") {
                        url.searchParams.set("from", nextFrom);
                        url.searchParams.set("to", nextTo);
                      } else {
                        url.searchParams.delete("from");
                        url.searchParams.delete("to");
                      }
                      window.history.replaceState(null, "", url);
                    }}
                  />
                </div>
                <div className="report-toolbar">
                  <div className="search-box">
                    <Search size={16} />
                    <input
                      aria-label="Search stores or CIDs"
                      placeholder="Search stores or CIDs…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    {search && (
                      <button
                        aria-label="Clear search"
                        onClick={() => setSearch("")}
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <Select
                    value={group}
                    onValueChange={(v) => setGroup(v || "all")}
                  >
                    <SelectTrigger
                      className="login-filter"
                      aria-label="Filter by Google login"
                    >
                      <SelectValue>
                        {group === "all"
                          ? "All Google accounts"
                          : accountLabel(Number(group))}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Google accounts</SelectItem>
                      {connections.map((c) => (
                        <SelectItem key={c.group} value={String(c.group)}>
                          {c.email}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Button
                    variant="outline"
                    disabled={demo || exporting || !data.database}
                    onClick={() => {
                      setExportError("");
                      setExportOpen(true);
                    }}
                  >
                    <Download size={14} />
                    {exporting ? "Preparing…" : "Export report"}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={add}
                    disabled={demo || !data.database}
                  >
                    <Plus size={14} />
                    Add store
                  </Button>
                </div>
                <Table className="performance-table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>
                        <button onClick={() => sortBy("name")}>
                          Store / Ads CID <ArrowDownUp size={12} />
                        </button>
                      </TableHead>
                      <TableHead>
                        Total budget<small>Google Ads · ran in period</small>
                      </TableHead>
                      {[
                        {
                          id: "spend",
                          label: "Ad spend",
                          source: "Google Ads",
                        },
                        { id: "orders", label: "Orders", source: "Shopify" },
                        {
                          id: "purchases",
                          label: "Purchases",
                          source: "Google Ads",
                        },
                        {
                          id: "cost",
                          label: "Cost / purchase",
                          source: "Google Ads",
                        },
                      ].map((c) => (
                        <TableHead
                          key={c.id}
                          aria-sort={
                            sort === c.id
                              ? descending
                                ? "descending"
                                : "ascending"
                              : "none"
                          }
                        >
                          <button onClick={() => sortBy(c.id)}>
                            {c.label}
                            <ArrowDownUp size={11} />
                          </button>
                          <small>{c.source}</small>
                        </TableHead>
                      ))}
                      <TableHead
                        className="order-flow-column"
                        title={
                          showHourAgo
                            ? "Latest vs previous hour"
                            : "Today vs yesterday · same time"
                        }
                      >
                        Order flow
                      </TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>
                        <span className="sr-only">Details</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((s, i) => (
                      <Fragment key={s.id}>
                        <TableRow
                          key={s.id}
                          className="store-navigation-row"
                          onClick={(event) => {
                            event.stopPropagation();
                            openStore(s);
                          }}
                        >
                          <TableCell>
                            <button
                              className="store-cell"
                              aria-expanded={expandedStores.includes(s.id)}
                              aria-controls={`campaigns-${s.id}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                openStore(s);
                              }}
                            >
                              <span className={`store-avatar tone-${i % 5}`}>
                                {s.name.slice(0, 1)}
                              </span>
                              <span>
                                <strong>{s.name}</strong>
                                <small>
                                  <span
                                    className="login-dot"
                                    style={{
                                      background: [
                                        "#8b7ef8",
                                        "#59b9a3",
                                        "#eba869",
                                      ][s.group % 3],
                                    }}
                                  />
                                  {s.cid.replace(
                                    /(\d{3})(\d{3})(\d{4})/,
                                    "$1-$2-$3",
                                  )}
                                </small>
                              </span>
                            </button>
                          </TableCell>
                          <TableCell>
                            <CurrentBudget store={s} />
                            <BudgetHistory store={s} />
                          </TableCell>
                          <TableCell className="numeric">
                            <span className="metric-primary">
                              {formatMoney(s.ads?.spend, s.ads?.currency)}
                            </span>
                            <ComparisonValue
                              store={s}
                              source="ads"
                              metric="spend"
                              hourAgo={showHourAgo}
                            />
                          </TableCell>
                          <TableCell className="numeric">
                            <span className="metric-primary">
                              {count(s.shop?.orders)}
                            </span>
                            <ComparisonValue
                              store={s}
                              source="shop"
                              metric="orders"
                              hourAgo={showHourAgo}
                            />
                          </TableCell>
                          <TableCell className="numeric">
                            <span className="metric-primary">
                              {count(s.ads?.purchases)}
                            </span>
                            <ComparisonValue
                              store={s}
                              source="ads"
                              metric="purchases"
                              hourAgo={showHourAgo}
                            />
                          </TableCell>
                          <TableCell
                            className="numeric"
                            title={s.ads?.costNote}
                          >
                            <span className="metric-primary">
                              {formatMoney(
                                s.ads?.costPerPurchase,
                                s.ads?.currency,
                              )}
                            </span>
                            <ComparisonValue
                              store={s}
                              source="ads"
                              metric="costPerPurchase"
                              hourAgo={showHourAgo}
                            />
                          </TableCell>
                          <TableCell className="order-flow-column">
                            <OrderFlowIndicator
                              store={s}
                              hourAgo={showHourAgo}
                              range={{ period, from, to }}
                              demo={demo}
                            />
                          </TableCell>
                          <TableCell>
                            <span
                              className={`row-status ${s.ads?.alerts?.length || s.adsError || s.shopError ? "needs-attention" : ""}`}
                            >
                              <Dot
                                good={
                                  !!s.ads &&
                                  !!s.shop &&
                                  !s.ads.alerts?.length &&
                                  !s.adsError &&
                                  !s.shopError &&
                                  !stale(s)
                                }
                              />
                              {s.ads?.alerts?.length
                                ? `Policy alert (${s.ads.alerts.length})`
                                : s.adsError || s.shopError
                                  ? "Check connection"
                                  : stale(s)
                                    ? "Out of date"
                                    : s.ads && s.shop
                                      ? "Synced"
                                      : "Pending"}
                            </span>
                          </TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Edit ${s.name}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                setSelected(s);
                              }}
                            >
                              Edit
                            </Button>
                          </TableCell>
                        </TableRow>
                        {expandedStores.includes(s.id) && (
                          <TableRow>
                            <TableCell
                              colSpan={9}
                              className="inline-store-cell"
                            >
                              <div id={`campaigns-${s.id}`}>
                                <InlineStoreCampaigns
                                  key={`${s.id}:${from}:${to}`}
                                  store={s}
                                  demo={demo}
                                  initialRange={{ period, from, to }}
                                />
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    ))}
                  </TableBody>
                </Table>
                {!rows.length && (
                  <div className="empty-state">
                    <div className="empty-symbol">
                      <StoreIcon size={26} />
                      <span>
                        <Plus size={13} />
                      </span>
                    </div>
                    <h3>
                      {loading
                        ? "Loading your workspace…"
                        : search || group !== "all"
                          ? "No matching stores"
                          : "Your stores belong here"}
                    </h3>
                    <p>
                      {search || group !== "all"
                        ? "Try another store name, CID, or Google login."
                        : "Connect your first store to see its orders, daily budget, and ad spend in one row."}
                    </p>
                    {!(search || group !== "all") && (
                      <div>
                        <Button onClick={() => setView("connections")}>
                          <Plus size={15} />
                          Connect your first store
                        </Button>
                        <Button variant="ghost" onClick={() => setDemo(true)}>
                          Preview with example data
                          <ArrowUpRight size={14} />
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                <div className="table-footer">
                  <span>
                    {rows.length
                      ? `Showing ${rows.length} ${demo ? "example " : ""}stores`
                      : "No live reports yet"}
                  </span>
                  <span>
                    <Clock3 size={12} />
                    Figures may update as platforms finish reporting
                  </span>
                </div>
              </section>
              <div className="report-notes">
                <Info size={15} />
                <p>
                  Budgets show the current configuration. Orders come from
                  Shopify; purchases come from Google Ads. Today shows the
                  order-count change between saved updates about an hour apart.
                  Historical views compare today with yesterday at the same
                  local time (±15 minutes); “Slower” means more than 20% below
                  yesterday. Each source uses its own time zone. Missing
                  snapshots need history from hourly syncs.{" "}
                  <button onClick={() => setView("guide")}>
                    About your data <ArrowUpRight size={12} />
                  </button>
                </p>
              </div>
              <div className="bottom-grid">
                <div className="mini-card">
                  <div className="mini-card-heading">
                    <SourceIcon source="google" />
                    <strong>Google Ads</strong>
                    <span className="subtle-tag">
                      {data.google.length} logins
                    </span>
                  </div>
                  <p>Daily budgets, spend, and purchase reporting.</p>
                  <button
                    className="text-link"
                    onClick={() => setView("connections")}
                  >
                    Manage connections
                    <ArrowRight size={13} />
                  </button>
                </div>
                <div className="mini-card">
                  <div className="mini-card-heading">
                    <SourceIcon source="shopify" />
                    <strong>Shopify</strong>
                    <span className="subtle-tag">
                      {data.stores.filter((s) => s.shopConnected).length}/
                      {data.stores.length}
                      stores
                    </span>
                  </div>
                  <p>Store orders, straight from your reports.</p>
                  <button
                    className="text-link"
                    onClick={() => setView("connections")}
                  >
                    Connect your stores
                    <ArrowRight size={13} />
                  </button>
                </div>
                <div className="mini-card quiet-card">
                  <div className="mini-card-heading">
                    <ShieldCheck size={20} />
                    <strong>Your numbers, as reported.</strong>
                  </div>
                  <p>
                    No calculated profit, blended ROAS, or combined budgets.
                    Just the figures you asked for.
                  </p>
                </div>
              </div>
            </>
          )}
          {view === "connections" && (
            <>
              {(data.google.some(
                (c) => c.health?.status === "reauthorization_required",
              ) ||
                data.stores.some(
                  (s) => s.shopHealth?.status === "reauthorization_required",
                )) && (
                <div className="notice connection-health-notice" role="status">
                  <AlertCircle size={16} />
                  <span>
                    {reauthGoogle} Google{" "}
                    {reauthGoogle === 1 ? "account" : "accounts"} and{" "}
                    {reauthShop} Shopify {reauthShop === 1 ? "store" : "stores"}{" "}
                    need reauthorization. Reconnect the flagged Google accounts
                    or open the flagged stores to update credentials.
                  </span>
                </div>
              )}
              <div className="connections-heading">
                <h2>Google Ads accounts</h2>
                <Button
                  variant="outline"
                  onClick={checkAccess}
                  disabled={
                    !data.database ||
                    checkingConnections ||
                    data.connectionCheck?.running ||
                    (!data.google.length && !data.stores.length)
                  }
                >
                  <RefreshCw
                    size={14}
                    className={data.connectionCheck?.running ? "spin" : ""}
                  />
                  {checkingConnections || data.connectionCheck?.running
                    ? "Checking access…"
                    : "Check access"}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setApiOpen(true)}
                  disabled={!data.database}
                >
                  {data.configured
                    ? "Update API settings"
                    : "Set up Google API"}
                  <ChevronRight size={14} />
                </Button>
              </div>
              <div className="connection-grid">
                {data.google.map((connection) => (
                  <section
                    className={`connection-card ${connection.health?.status === "reauthorization_required" ? "connection-reauth" : ""}`}
                    key={connection.group}
                  >
                    <div className="connection-card-top">
                      <SourceIcon source="google" />
                      <span
                        className={`connected-tag health-tag health-${connection.health?.status || "unchecked"}`}
                      >
                        {connection.health?.status ===
                          "reauthorization_required" ||
                        connection.health?.status === "attention" ||
                        connection.health?.status === "rate_limited" ? (
                          <AlertCircle size={12} />
                        ) : (
                          <Check size={12} />
                        )}
                        {healthLabel(connection.health)}
                      </span>
                    </div>
                    <h3 title={connection.email}>{connection.email}</h3>
                    <p className="connection-health-message">
                      {connection.health?.message ||
                        "Refresh data to verify this Google account’s access."}
                    </p>
                    {connection.health?.checkedAt && (
                      <small className="connection-checked-at">
                        Last checked{" "}
                        {new Date(connection.health.checkedAt).toLocaleString(
                          "en-IN",
                          { timeZone: "Asia/Kolkata" },
                        )}{" "}
                        IST
                      </small>
                    )}
                    <div className="connection-card-footer">
                      <span>
                        {
                          data.stores.filter(
                            (s) => s.group === connection.group,
                          ).length
                        }{" "}
                        stores mapped
                      </span>
                      <a
                        className="button-link"
                        href={`/api/google/start?group=${connection.group}`}
                      >
                        Reconnect
                        <RefreshCw size={13} />
                      </a>
                    </div>
                  </section>
                ))}
                <section className="connection-card add-connection-card">
                  <div className="add-account-icon">
                    <Plus size={22} />
                  </div>
                  <h3>Add a Google account</h3>
                  <p>Connect another login and assign its stores.</p>
                  {data.configured ? (
                    <a
                      className="button-link add-account-link"
                      href="/api/google/start"
                    >
                      Connect Google
                      <ArrowUpRight size={14} />
                    </a>
                  ) : (
                    <Button
                      variant="outline"
                      onClick={() => setApiOpen(true)}
                      disabled={!data.database}
                    >
                      Configure Google API
                      <ArrowRight size={14} />
                    </Button>
                  )}
                </section>
              </div>
              <div className="connections-heading">
                <div>
                  <h2>
                    Store mappings{" "}
                    <span className="count-pill">{data.stores.length}</span>
                  </h2>
                  <p className="muted">
                    One Shopify store linked to one Google Ads CID.
                  </p>
                </div>
                <Button onClick={add} disabled={!data.database}>
                  <Plus size={15} />
                  Add store
                </Button>
              </div>
              <div className="mapping-list">
                {data.stores.length ? (
                  data.stores.map((s) => (
                    <button
                      className="mapping-row"
                      key={s.id}
                      onClick={() => {
                        setEdit(s);
                        setAddOpen(true);
                      }}
                    >
                      <span className="store-avatar tone-0">{s.name[0]}</span>
                      <span>
                        <strong>{s.name}</strong>
                        <small>{s.domain}</small>
                        {s.shopHealth && (
                          <small className="mapping-health-detail">
                            {s.shopHealth.message}
                            {s.shopHealth.checkedAt
                              ? ` · Checked ${new Date(s.shopHealth.checkedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST`
                              : ""}
                          </small>
                        )}
                      </span>
                      <span className="mapping-cid">
                        {s.cid} · {accountLabel(s.group)}
                      </span>
                      <span className="mapping-health-tags">
                        <span
                          className={`subtle-tag health-tag health-${s.shopHealth?.status || "unchecked"}`}
                        >
                          Shopify ·{" "}
                          {s.shopConnected
                            ? healthLabel(s.shopHealth)
                            : "Setup needed"}
                        </span>
                        {data.google.find((c) => c.group === s.group)?.health
                          ?.status === "reauthorization_required" && (
                          <span className="subtle-tag health-tag health-reauthorization_required">
                            Google account needs reconnecting
                          </span>
                        )}
                      </span>
                      <ChevronRight size={16} />
                    </button>
                  ))
                ) : (
                  <div className="empty-state compact">
                    <Link2 size={26} />
                    <h3>No stores connected yet</h3>
                    <p>
                      Add a store name, Shopify domain, and its matching CID.
                    </p>
                    <Button onClick={add} disabled={!data.database}>
                      Add your first store
                      <Plus size={14} />
                    </Button>
                  </div>
                )}
              </div>
              {!data.database && (
                <div className="notice">
                  <Info size={16} />
                  Database setup is required before saving connections. The
                  local preview is available on Overview.
                </div>
              )}
            </>
          )}
          {view === "guide" && (
            <div className="guide-layout">
              <section className="guide-steps">
                <article>
                  <span className="step-number">01</span>
                  <div>
                    <h2>Enable Google Ads API access</h2>
                    <p>
                      Create a Google Cloud project, enable Google Ads API, and
                      request Explorer access on its API Overview page to read a
                      live account. Developer tokens were retired on September
                      9, 2026. Your existing Ads logins stay the same.
                    </p>
                    <a
                      href="https://developers.google.com/google-ads/api/docs/api-policy/access-levels"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Google’s API access guide <ArrowUpRight size={14} />
                    </a>
                  </div>
                </article>
                <article>
                  <span className="step-number">02</span>
                  <div>
                    <h2>Create your Google authorization app</h2>
                    <p>
                      In Google Cloud, enable Google Ads API, configure the
                      OAuth consent screen, and create a Web application OAuth
                      client. Add both Google emails as test users while
                      testing. Testing-mode refresh tokens can expire; use the
                      appropriate production consent configuration for ongoing
                      reporting.
                    </p>
                    <p>Add this exact authorized redirect URI:</p>
                    <code>
                      {typeof window !== "undefined"
                        ? window.location.origin
                        : ""}
                      /api/google/callback
                    </code>
                    <p>
                      Save the OAuth client ID and client secret in API
                      settings. Then connect each Google login separately.
                    </p>
                    <Button
                      variant="outline"
                      onClick={() => setApiOpen(true)}
                      disabled={!data.database}
                    >
                      Open API settings
                      <ArrowRight size={14} />
                    </Button>
                  </div>
                </article>
                <article>
                  <span className="step-number">03</span>
                  <div>
                    <h2>Connect a Shopify store</h2>
                    <p>
                      In Shopify’s Dev Dashboard, create and install an app for
                      the store with reporting access. The integration uses{" "}
                      <strong>read_reports</strong> and ShopifyQL, which
                      requires Level 2 protected customer data access.
                      Availability and approval must be confirmed for each
                      store.
                    </p>
                    <p>
                      For apps and stores in the same organization, enter the
                      app’s client ID and secret in the store form. If they are
                      in different organizations, a separately authorized Admin
                      API access token is required.
                    </p>
                    <a
                      href="https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Shopify connection guide
                      <ArrowUpRight size={14} />
                    </a>
                    <Button
                      className="mt-4"
                      onClick={add}
                      disabled={!data.database}
                    >
                      Add your first store
                      <Plus size={14} />
                    </Button>
                  </div>
                </article>
                <article>
                  <span className="step-number">04</span>
                  <div>
                    <h2>Verify one pair, then connect the rest</h2>
                    <p>
                      Refresh the reports and compare yesterday’s figures with
                      Google Ads and Shopify. The detail view shows each
                      source’s currency, time zone, date, and last successful
                      sync. Once verified, add the remaining store mappings.
                    </p>
                  </div>
                </article>
              </section>
              <aside className="guide-aside">
                <h3>How your data is shown</h3>
                <div>
                  <Wallet size={18} />
                  <p>
                    <strong>Daily budget</strong>Current daily amounts for
                    campaigns that ran during the selected dates. Full-day
                    pauses are excluded; shared budgets count once.
                  </p>
                </div>
                <div>
                  <ShoppingBag size={18} />
                  <p>
                    <strong>Orders</strong>Shopify’s reported order count. No
                    order totals are added by this dashboard.
                  </p>
                </div>
                <div>
                  <Target size={18} />
                  <p>
                    <strong>Cost per purchase</strong>Google’s cost / conversion
                    is shown only when all reported conversions for that period
                    are purchases. Otherwise the field stays blank.
                  </p>
                </div>
                <div>
                  <Globe size={18} />
                  <p>
                    <strong>Dates and currencies</strong>Each source keeps its
                    own time zone and currency. Mismatches are shown in store
                    details.
                  </p>
                </div>
                <div>
                  <Clock3 size={18} />
                  <p>
                    <strong>Data freshness</strong>Local refresh frequency
                    scales with your store count and API allowance. Today and
                    the prior three days are fetched again to pick up reporting
                    updates.
                  </p>
                </div>
              </aside>
            </div>
          )}
          <footer className="workspace-footer">
            <span>
              SpendDesk <span>·</span> Your personal workspace
            </span>
            <span>
              <ShieldCheck size={12} />
              Private by design
            </span>
          </footer>
        </main>
      </SidebarInset>
      <StoreDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        store={edit}
        connections={data.google}
        onSaved={() => {
          load();
          setNotice(
            "Store mapping saved. Refresh data after connecting both sources.",
          );
        }}
        onRemoved={(store) => {
          ++requestSequence.current;
          setData((current) => ({
            ...current,
            stores: current.stores.filter((s) => s.id !== store.id),
          }));
          setExpandedStores((ids) => ids.filter((id) => id !== store.id));
          setEdit(null);
          setNotice(`${store.name} removed from your dashboard.`);
          void load();
        }}
      />
      <ApiDialog
        open={apiOpen}
        onOpenChange={setApiOpen}
        onSaved={() => {
          load();
          setNotice("API settings saved. You can now add Google accounts.");
        }}
      />
      <Sheet
        open={!!selected}
        onOpenChange={(v) => {
          if (!v) setSelected(null);
        }}
      >
        <SheetContent className="store-sheet">
          {selected && (
            <>
              <SheetHeader>
                <p className="eyebrow">
                  STORE DETAILS {demo ? "· EXAMPLE DATA" : ""}
                </p>
                <SheetTitle>{selected.name}</SheetTitle>
                <SheetDescription>
                  {selected.domain} · {accountLabel(selected.group)}
                </SheetDescription>
              </SheetHeader>
              <StoreDetails
                selected={selected}
                demo={demo}
                from={from}
                to={to}
                onEdit={() => {
                  setEdit(selected);
                  setSelected(null);
                  setAddOpen(true);
                }}
              />
            </>
          )}
        </SheetContent>
      </Sheet>
      <Dialog
        open={exportOpen}
        onOpenChange={(open) => {
          if (!exporting) setExportOpen(open);
        }}
      >
        <DialogContent className="setup-dialog" showCloseButton={!exporting}>
          <DialogTitle>Export report</DialogTitle>
          <DialogDescription>
            Choose how many days to include. The CSV includes all stores and
            Google accounts.
          </DialogDescription>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void exportReport();
            }}
            className="grid gap-4"
          >
            <label className="grid gap-2">
              How many days?
              <input
                className="rounded-md border px-3 py-2"
                type="number"
                min="1"
                max="366"
                step="1"
                required
                value={exportDays}
                onChange={(event) => setExportDays(event.target.value)}
                disabled={exporting}
              />
            </label>
            <label className="grid gap-2">
              End date
              <input
                className="rounded-md border px-3 py-2"
                type="date"
                required
                max={dateInZone("Asia/Kolkata")}
                value={exportEnd}
                onChange={(event) => setExportEnd(event.target.value)}
                disabled={exporting}
              />
            </label>
            <p className="text-sm text-muted-foreground">
              Includes the end date. Dates use India time. Reports are prepared
              automatically if needed.
            </p>
            {exportError && <p role="alert">{exportError}</p>}
            {exporting && <p role="status">Queueing your report…</p>}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={exporting}
                onClick={() => setExportOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={exporting}>
                {exporting ? "Queueing…" : "Generate report"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </SidebarProvider>
  );
}
function StoreDialog({
  open,
  onOpenChange,
  store,
  connections,
  onSaved,
  onRemoved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  store: Store | null;
  connections: DashboardData["google"];
  onSaved: () => void;
  onRemoved: (store: Store) => void;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [confirmRemove, setConfirmRemove] = useState(false),
    [group, setGroup] = useState("");
  const [cid, setCid] = useState("");
  const [accounts, setAccounts] = useState<GoogleAdsAccountOption[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountsError, setAccountsError] = useState("");
  const [scanVersion, setScanVersion] = useState(0);
  const accountSequence = useRef(0);
  useEffect(() => {
    setError("");
    setConfirmRemove(false);
    setGroup(store ? String(store.group) : "");
    setCid(store?.cid || "");
    setAccounts([]);
    setAccountsError("");
    setAccountsLoading(false);
    setScanVersion(0);
  }, [open, store?.id]);
  useEffect(() => {
    if (!open || !group) return;
    const controller = new AbortController();
    const sequence = ++accountSequence.current;
    setAccountsLoading(true);
    setAccountsError("");
    void (async () => {
      try {
        const response = await fetch("/api/google/accounts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            group: Number(group),
            refresh: scanVersion > 0,
          }),
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (sequence !== accountSequence.current || controller.signal.aborted)
          return;
        setAccounts(result.accounts);
        setAccountsError((result.errors || []).join(" "));
      } catch (error) {
        if (!controller.signal.aborted && sequence === accountSequence.current)
          setAccountsError((error as Error).message);
      } finally {
        if (!controller.signal.aborted && sequence === accountSequence.current)
          setAccountsLoading(false);
      }
    })();
    return () => controller.abort();
  }, [open, group, scanVersion]);
  const savedAccount =
    store && String(store.group) === group && store.cid === cid;
  const selectedAccount = accounts.find((account) => account.cid === cid);
  const savedAccountAvailable = store && String(store.group) === group;
  const canSaveAccount =
    savedAccount ||
    (selectedAccount &&
      (!selectedAccount.mappedStoreId ||
        selectedAccount.mappedStoreId === store?.id));
  async function remove() {
    if (!store || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/stores", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: store.id }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      onOpenChange(false);
      onRemoved(store);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/stores", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...Object.fromEntries(f),
          group: Number(group),
          cid,
          ...(store ? { id: store.id } : {}),
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      onOpenChange(false);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) onOpenChange(value);
      }}
    >
      <DialogContent className="setup-dialog" showCloseButton={!busy}>
        <DialogTitle>
          {confirmRemove
            ? "Remove store?"
            : store
              ? "Edit store connection"
              : "Add a store"}
        </DialogTitle>
        <DialogDescription>
          {confirmRemove
            ? `Remove ${store?.name} (${store?.domain}) from this dashboard? Its saved credentials, reports, product data and budget history will be permanently deleted. Your Shopify store and Google Ads account will stay unchanged. Previously generated exports are kept.`
            : "Choose a Google email, select its Ads account, then link your Shopify store."}
        </DialogDescription>
        {confirmRemove ? (
          <div className="setup-form">
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="form-actions">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setConfirmRemove(false);
                  setError("");
                }}
              >
                Keep store
              </Button>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() => void remove()}
              >
                <Trash2 size={15} />
                {busy ? "Removing…" : "Remove store"}
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={save} className="setup-form" key={store?.id || "new"}>
            <label>
              Google email
              <Select
                value={group}
                onValueChange={(value) => {
                  accountSequence.current++;
                  setGroup(value || "");
                  setCid("");
                  setAccounts([]);
                  setAccountsError("");
                  setScanVersion(0);
                }}
                disabled={busy}
              >
                <SelectTrigger aria-label="Google email">
                  <SelectValue>
                    {connections.find(
                      (connection) => String(connection.group) === group,
                    )?.email || "Choose Google email"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {connections.map((connection) => (
                    <SelectItem
                      key={connection.group}
                      value={String(connection.group)}
                    >
                      {connection.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            {!connections.length && (
              <p className="muted">
                Connect a Google email in Connections before adding a store.
              </p>
            )}
            <label>
              Google Ads account
              <Select
                value={cid}
                onValueChange={(value) => setCid(value || "")}
                disabled={!group || accountsLoading || busy}
              >
                <SelectTrigger aria-label="Google Ads account">
                  <SelectValue>
                    {selectedAccount
                      ? `${selectedAccount.name} · ${selectedAccount.cid}`
                      : savedAccount
                        ? `Saved account · ${store.cid}`
                        : accountsLoading
                          ? "Finding Ads accounts…"
                          : "Choose Google Ads account"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {savedAccountAvailable &&
                    !accounts.some((account) => account.cid === store.cid) && (
                      <SelectItem value={store.cid}>
                        Saved account · {store.cid}
                      </SelectItem>
                    )}
                  {accounts.map((account) => (
                    <SelectItem
                      key={account.cid}
                      value={account.cid}
                      disabled={
                        !!account.mappedStoreId &&
                        account.mappedStoreId !== store?.id
                      }
                    >
                      {account.name} · {account.cid}
                      {account.mappedStoreId &&
                      account.mappedStoreId !== store?.id
                        ? ` · Linked to ${account.mappedStoreName}`
                        : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            {group && (
              <div>
                {accountsLoading && (
                  <p className="muted" role="status">
                    Scanning accounts accessible to this email, including
                    manager accounts…
                  </p>
                )}
                {accountsError && (
                  <p className="form-error" role="alert">
                    {accountsError}
                  </p>
                )}
                {!accountsLoading && !accountsError && !accounts.length && (
                  <p className="muted">
                    No enabled Ads accounts found for this email. Check its
                    Google Ads access, then rescan.
                  </p>
                )}
                {!accountsLoading && accounts.length > 0 && (
                  <p className="muted">
                    {accounts.length} Ads{" "}
                    {accounts.length === 1 ? "account" : "accounts"} found.
                    Accounts linked to another store are unavailable.
                  </p>
                )}
                {selectedAccount?.managerCid && (
                  <p className="muted">
                    Access through manager {selectedAccount.managerCid} is
                    configured automatically.
                  </p>
                )}
                <Button
                  type="button"
                  variant="outline"
                  disabled={accountsLoading || busy}
                  onClick={() => setScanVersion((version) => version + 1)}
                >
                  <RefreshCw size={13} /> Rescan accounts
                </Button>
              </div>
            )}
            <label>
              Store name
              <input
                name="name"
                defaultValue={store?.name}
                placeholder="Your store name"
                required
                maxLength={80}
              />
            </label>
            <label>
              Shopify domain
              <input
                name="domain"
                defaultValue={store?.domain}
                placeholder="your-store.myshopify.com"
                required
              />
            </label>
            <div className="form-divider" />
            <h3>Shopify app credentials</h3>
            <p className="muted">
              For an app installed in the same organization as this store.{" "}
              {store?.shopConnected
                ? "Leave blank to keep saved credentials."
                : "You can save the mapping now and add credentials later."}
            </p>
            <label>
              Client ID
              <input
                name="clientId"
                autoComplete="off"
                placeholder="App client ID"
              />
            </label>
            <label>
              Client secret
              <input
                name="clientSecret"
                type="password"
                autoComplete="new-password"
                placeholder="Stored encrypted"
              />
            </label>
            <details>
              <summary>Use an existing Admin API access token</summary>
              <label>
                Access token
                <input
                  name="accessToken"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Authorized token for this store"
                />
              </label>
              <small>
                Use only an already authorized token. Expiring tokens need to be
                replaced.
              </small>
            </details>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="form-actions">
              {store && (
                <Button
                  variant="destructive"
                  type="button"
                  className="mr-auto"
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setConfirmRemove(true);
                  }}
                >
                  <Trash2 size={15} />
                  Remove store
                </Button>
              )}
              <Button
                variant="outline"
                type="button"
                disabled={busy}
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy || !group || !canSaveAccount}
              >
                {busy ? "Saving…" : "Save store"}
                <Check size={15} />
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
function ApiDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      onOpenChange(false);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="setup-dialog">
        <DialogTitle>Google Ads API settings</DialogTitle>
        <DialogDescription>
          These credentials identify your reporting app. Connect your Google
          logins after saving.
        </DialogDescription>
        <form onSubmit={save} className="setup-form">
          <label>
            OAuth client ID
            <input
              name="clientId"
              required
              placeholder="…apps.googleusercontent.com"
              autoComplete="off"
            />
          </label>
          <label>
            OAuth client secret
            <input
              type="password"
              name="clientSecret"
              required
              autoComplete="new-password"
            />
          </label>
          <p className="muted">
            Both OAuth values are required to save or replace settings. Secrets
            are encrypted and are never returned to the browser.
          </p>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <Button
              variant="outline"
              type="button"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save API settings"}
              <Check size={15} />
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
