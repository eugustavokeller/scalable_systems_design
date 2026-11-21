import { useId, useState } from 'react';
import { api } from '@/lib/account';
import { withLang, useT } from '@/i18n/react';

/** Sugestão de correção enviada direto para o painel de gestão (sem GitHub). Leva junto o passo aberto. */
function SuggestionBox({ slug }: { slug: string }) {
  const t = useT().suggest;
  const KINDS = t.kinds;
  const id = useId();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const m = location.hash.match(/^#passo-(\d+)$/);
    setState('sending');
    setError(null);
    try {
      await api('/api/sugestoes', {
        lesson: slug,
        step: m ? Number(m[1]) - 1 : null,
        kind: f.get('kind'),
        text: f.get('text'),
        email: f.get('email') || undefined,
      });
      setState('sent');
    } catch (err) {
      setError(err instanceof Error ? err.message : t.fail);
      setState('idle');
    }
  };

  if (state === 'sent') {
    return (
      <p className="suggest suggest--done" role="status">
        {t.thanks}
      </p>
    );
  }

  if (!open) {
    return (
      <p className="suggest">
        {t.found}{' '}
        <button type="button" className="linkbtn" onClick={() => setOpen(true)}>
          {t.open}
        </button>
      </p>
    );
  }

  return (
    <form className="suggest suggest--open" onSubmit={submit}>
      <h2>{t.title}</h2>
      <p className="muted">{t.lead}</p>
      <label htmlFor={`${id}-k`}>{t.kind}</label>
      <select id={`${id}-k`} name="kind" defaultValue="texto">
        {KINDS.map((k) => (
          <option key={k.v} value={k.v}>
            {k.label}
          </option>
        ))}
      </select>
      <label htmlFor={`${id}-t`}>{t.what}</label>
      <textarea id={`${id}-t`} name="text" rows={4} minLength={10} maxLength={4000} required />
      <label htmlFor={`${id}-e`}>
        {t.email} <span className="muted">{t.emailOpt}</span>
      </label>
      <input id={`${id}-e`} name="email" type="email" maxLength={200} autoComplete="email" />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="suggest__actions">
        <button type="submit" className="btn btn--primary" disabled={state === 'sending'}>
          {state === 'sending' ? t.sending : t.send}
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}

export default withLang(SuggestionBox);
