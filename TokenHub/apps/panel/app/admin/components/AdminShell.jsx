import { cookies } from "next/headers";
import ThemeToggle from "../theme-toggle";
import { logout } from "../actions";
import CloudMark from "../../components/CloudMark";
import {
  Archive,
  BarChart3,
  BookOpen,
  Database,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  ScrollText,
  Share2,
  ShieldCheck,
} from "lucide-react";

// One frame for every admin screen: the sidebar, sticky top bar and content column.
// Section links point at anchors on the overview page; analytics and audit use the same
// navigation so moving between screens never changes the layout.
export default async function AdminShell({ title, subtitle, active = "", actions, counts, children }) {
  const jar = await cookies();
  const theme = jar.get("th_theme")?.value === "light" ? "light" : "dark";
  const linkClass = (key) => (active === key ? "active" : undefined);

  return (
    <div className="app">
      <aside className="side">
        <a className="side-brand" href="/admin">
          <span className="mark">
            <CloudMark />
          </span>
          <span>
            <span className="side-name" style={{ display: "block" }}>
              Token Hub
            </span>
            <span className="side-sub" style={{ display: "block" }}>
              Панель управления
            </span>
          </span>
        </a>
        <nav className="side-nav" aria-label="Разделы">
          <span className="side-label">Работа</span>
          <a href="/admin" className={linkClass("overview")}>
            <LayoutDashboard size={15} aria-hidden="true" /> Обзор
          </a>
          <a href="/admin#accounts" className={linkClass("clients")}>
            <KeyRound size={15} aria-hidden="true" /> Клиенты
            {counts?.accounts !== undefined && <span className="count">{counts.accounts}</span>}
          </a>
          <a href="/admin#pool" className={linkClass("pool")}>
            <Database size={15} aria-hidden="true" /> Пул
            {counts?.pool !== undefined && <span className="count">{counts.pool}</span>}
          </a>
          <a href="/admin#assignments" className={linkClass("assignments")}>
            <Share2 size={15} aria-hidden="true" /> Выдачи
            {counts?.assignments !== undefined && (
              <span className="count">{counts.assignments}</span>
            )}
          </a>
          <a href="/admin#messages" className={linkClass("content")}>
            <MessageSquare size={15} aria-hidden="true" /> Контент
            {counts?.content !== undefined && <span className="count">{counts.content}</span>}
          </a>
          <a href="/admin#skills">
            <BookOpen size={15} aria-hidden="true" /> Скиллы
          </a>
          <span className="side-label">Аналитика</span>
          <a href="/admin/analytics" className={linkClass("analytics")}>
            <BarChart3 size={15} aria-hidden="true" /> Аналитика
          </a>
          <a href="/admin/audit" className={linkClass("audit")}>
            <ScrollText size={15} aria-hidden="true" /> Журнал
          </a>
          {counts?.apiKeys !== undefined && (
            <>
              <span className="side-label">Система</span>
              <a href="/admin#api-keys">
                <ShieldCheck size={15} aria-hidden="true" /> API-ключи
                <span className="count">{counts.apiKeys}</span>
              </a>
              {counts.archive > 0 && (
                <a href="/admin#archive">
                  <Archive size={15} aria-hidden="true" /> Архив
                  <span className="count">{counts.archive}</span>
                </a>
              )}
            </>
          )}
        </nav>
        <div className="side-foot">
          <ThemeToggle theme={theme} />
          <form action={logout}>
            <button type="submit">
              <LogOut size={15} aria-hidden="true" />
              <span className="theme-label">Выйти</span>
            </button>
          </form>
        </div>
      </aside>

      <div className="app-main">
        <header className="app-top">
          <div>
            <h1>{title}</h1>
            <p className="sub">{subtitle}</p>
          </div>
          {actions && <div className="top-actions">{actions}</div>}
        </header>
        <main className="app-content">{children}</main>
      </div>
    </div>
  );
}
