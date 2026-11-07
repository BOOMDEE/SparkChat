import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';

export function Button({ children, kind = 'secondary', type = 'button', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'secondary' | 'quiet' | 'danger'; children: ReactNode }) {
  return <button type={type} className={`button button-${kind} focus-ring ${className}`} {...props}>{children}</button>;
}

export function Field({ label, helpText, helpTextId, className = '', ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; helpText?: string; helpTextId?: string; className?: string }) {
  const describedBy = props['aria-describedby'] ?? helpTextId;
  return <label className={`field-label ${className}`}>
    {label}
    <input className="focus-ring" {...props} aria-describedby={describedBy} />
    {helpText && <small id={helpTextId}>{helpText}</small>}
  </label>;
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`panel-card ${className}`}>{children}</section>;
}

export function Notice({ children, tone = 'error' }: { children: ReactNode; tone?: 'error' | 'success' | 'neutral' }) {
  const error = tone === 'error';
  return <div role={error ? 'alert' : 'status'} aria-live={error ? 'assertive' : 'polite'} className={`notice notice-${tone}`}>{children}</div>;
}

export function Avatar({ url, name, size = 'normal' }: { url: string | null | undefined; name: string; size?: 'small' | 'normal' | 'large' }) {
  return <span className={`avatar avatar-${size}`} aria-hidden="true">
    {url ? <img src={url} alt="" /> : <span>{name.trim().slice(0, 1).toUpperCase() || 'S'}</span>}
  </span>;
}

export function PageHeader({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle: string }) {
  return <header className="page-header">
    <div className="eyebrow">{eyebrow}</div>
    <h1>{title}</h1>
    <p>{subtitle}</p>
  </header>;
}

export function EmptyInline({ children }: { children: ReactNode }) {
  return <p className="empty-inline">{children}</p>;
}

export function EmptyBlock({ title, action }: { title: string; action?: ReactNode }) {
  return <div className="empty-block"><p>{title}</p>{action}</div>;
}

export function NavButton({ icon, label, active, onClick, count = 0, onNavigate }: { icon: ReactNode; label: string; active: boolean; onClick: () => void; count?: number; onNavigate?: () => void }) {
  return <button className={`nav-button focus-ring ${active ? 'active' : ''}`} onClick={() => { onClick(); onNavigate?.(); }} aria-current={active ? 'page' : undefined}>
    {icon}<span>{label}</span>{count > 0 && <small className="nav-count">{count}</small>}
  </button>;
}
