import type { ReactNode } from 'react'

export function AuthLayout({ title, sub, children, footer }: { title: string; sub?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-card card">
        <div className="card-body stack">
          <div className="auth-brand">
            <img src="/icon.svg" alt="" width={28} height={28} />
            <span>Card Front Office</span>
          </div>
          <div>
            <h1>{title}</h1>
            {sub ? <p className="muted" style={{ marginTop: 4 }}>{sub}</p> : null}
          </div>
          {children}
        </div>
      </div>
      {footer ? <div className="auth-footer">{footer}</div> : null}
    </div>
  )
}

/** Only follow `next` if it is a path on this site: never an open redirect. */
export function safeNext(next: unknown): string {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : '/'
}
