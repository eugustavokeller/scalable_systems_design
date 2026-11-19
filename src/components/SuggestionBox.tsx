import { useId, useState } from 'react';
import { api } from '@/lib/account';

const KINDS = [
  { v: 'texto', label: 'Texto errado ou confuso' },
  { v: 'simulacao', label: 'Número da simulação parece errado' },
  { v: 'desafio', label: 'Desafio impossível ou fácil demais' },
  { v: 'quiz', label: 'Pergunta do quiz ambígua' },
  { v: 'outro', label: 'Outra coisa' },
];

/** Sugestão de correção enviada direto para o painel de gestão (sem GitHub). Leva junto o passo aberto. */
export default function SuggestionBox({ slug }: { slug: string }) {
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
      setError(err instanceof Error ? err.message : 'Não consegui enviar.');
      setState('idle');
    }
  };

  if (state === 'sent') {
    return (
      <p className="suggest suggest--done" role="status">
        Obrigado! A sugestão chegou e vai ser revisada.
      </p>
    );
  }

  if (!open) {
    return (
      <p className="suggest">
        Achou um erro ou algo confuso?{' '}
        <button type="button" className="linkbtn" onClick={() => setOpen(true)}>
          Sugerir correção
        </button>
      </p>
    );
  }

  return (
    <form className="suggest suggest--open" onSubmit={submit}>
      <h2>Sugerir correção</h2>
      <p className="muted">O passo aberto agora vai junto. Se for número da simulação, diga os valores dos controles que você usou.</p>
      <label htmlFor={`${id}-k`}>Tipo</label>
      <select id={`${id}-k`} name="kind" defaultValue="texto">
        {KINDS.map((k) => (
          <option key={k.v} value={k.v}>
            {k.label}
          </option>
        ))}
      </select>
      <label htmlFor={`${id}-t`}>O que está errado e o que você esperava</label>
      <textarea id={`${id}-t`} name="text" rows={4} minLength={10} maxLength={4000} required />
      <label htmlFor={`${id}-e`}>
        E-mail <span className="muted">(opcional, para avisarmos quando corrigir)</span>
      </label>
      <input id={`${id}-e`} name="email" type="email" maxLength={200} autoComplete="email" />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="suggest__actions">
        <button type="submit" className="btn btn--primary" disabled={state === 'sending'}>
          {state === 'sending' ? 'Enviando…' : 'Enviar'}
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
