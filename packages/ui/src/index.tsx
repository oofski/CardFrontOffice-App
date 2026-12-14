import { useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

/**
 * The shared building blocks. Kept deliberately small: every screen is made of
 * these plus the classes in styles.css, so the whole app reads as one thing.
 *
 * Rule for every component here and in apps/web: hooks go ABOVE any early
 * return. A hook below `if (loading) return ...` runs on one render and not
 * the next, and React answers by unmounting the page (eslint enforces it).
 */

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'support'

export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  block,
  className = '',
  disabled,
  children,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; loading?: boolean; block?: boolean }) {
  const cls = ['btn', `btn-${variant}`, size === 'sm' ? 'btn-sm' : '', block ? 'btn-block' : '', className].filter(Boolean).join(' ')
  return (
    <button type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className={`spinner ${variant === 'primary' ? '' : 'dark'}`} /> : null}
      {children}
    </button>
  )
}

export function Field({ label, hint, error, htmlFor, children }: { label?: string; hint?: ReactNode; error?: string | null; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="field">
      {label ? <label htmlFor={htmlFor}>{label}</label> : null}
      {children}
      {error ? (
        <span className="error-text" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="hint">{hint}</span>
      ) : null}
    </div>
  )
}

export function Input({ invalid, className = '', ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input className={`input ${className} ${invalid ? 'field-error' : ''}`.trim()} aria-invalid={invalid || undefined} {...rest} />
}

export function Textarea({ className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`textarea ${className}`.trim()} {...rest} />
}

export function Select({ invalid, className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  return (
    <select className={`select ${className} ${invalid ? 'field-error' : ''}`.trim()} {...rest}>
      {children}
    </select>
  )
}

export function Checkbox({ label, hint, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; hint?: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" {...rest} />
      <span>
        {label}
        {hint ? <span className="muted small" style={{ display: 'block' }}>{hint}</span> : null}
      </span>
    </label>
  )
}

export function Card({ title, actions, children, flush, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; className?: string }) {
  return (
    <section className={`card ${className}`.trim()}>
      {title || actions ? (
        <div className="card-head">
          {typeof title === 'string' ? <h2>{title}</h2> : title}
          {actions ? <div className="row">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`card-body ${flush ? 'flush' : ''}`.trim()}>{children}</div>
    </section>
  )
}

export function PageHead({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub ? <p>{sub}</p> : null}
      </div>
      {actions ? <div className="row wrap">{actions}</div> : null}
    </div>
  )
}

export type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'support'

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${tone === 'neutral' ? '' : `badge-${tone}`}`.trim()}>{children}</span>
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'success' | 'warning' | 'error' | 'neutral'; children: ReactNode }) {
  return (
    <div className={`notice ${tone === 'neutral' ? '' : `notice-${tone}`}`.trim()} role={tone === 'error' ? 'alert' : undefined}>
      {children}
    </div>
  )
}

export function CenterLoader() {
  return (
    <div className="center-load" role="status" aria-label="Loading">
      <span className="spinner dark" />
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children}
    </div>
  )
}

export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button')?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head">
          <h2>{title}</h2>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">
            ✕
          </Button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>
  )
}

/** A button that copies text and says so for two seconds. */
export function CopyButton({ text, label = 'Copy', size = 'sm' }: { text: string; label?: string; size?: 'sm' | 'md' }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <Button
      size={size}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false))
      }}
    >
      {copied ? 'Copied' : label}
    </Button>
  )
}

/**
 * The Card Front Office mark: a green trading card with "CF" on its top band,
 * as on the website. Fixed brand colours on purpose: the logo stays green
 * whichever colour scheme a person picks.
 */
export function BrandMark({ size = 32, title }: { size?: number; title?: string }) {
  return (
    <svg width={Math.round(size * 0.78)} height={size} viewBox="0 0 39 50" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <rect x="1.5" y="1.5" width="36" height="47" rx="6.5" fill="#e3f6ec" stroke="#008a52" strokeWidth="3" />
      <rect x="6" y="6" width="27" height="10" rx="2.5" fill="#008a52" />
      <text x="8.6" y="14.1" fill="#ffffff" fontFamily="Inter, Arial, sans-serif" fontWeight="800" fontSize="7.6" letterSpacing="0.2">
        CF
      </text>
      <rect x="26.2" y="9.2" width="3.6" height="3.6" rx="0.6" fill="#16c77a" />
      <rect x="9" y="19.5" width="21" height="25" rx="2" fill="#008a52" />
      <path d="M12.6 41.5 L26.4 22.5" stroke="#8fd9b6" strokeWidth="2.6" strokeLinecap="round" opacity="0.7" />
    </svg>
  )
}

/** Mark plus "Card Front Office", as in the website's header. */
export function BrandLogo({ size = 30, sub }: { size?: number; sub?: ReactNode }) {
  return (
    <span className="brand-logo">
      <BrandMark size={size} />
      <span className="brand-words">
        <span className="brand-name">Card Front Office</span>
        {sub ? <span className="brand-sub">{sub}</span> : null}
      </span>
    </span>
  )
}
