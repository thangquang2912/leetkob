import { useState, type FormEvent } from 'react';

interface AppealFormProps {
  /** The constraints the student can pick; with a single one there is nothing to pick. */
  readonly constraints: readonly { readonly id: string; readonly text: string }[];
  readonly onSubmit: (constraintId: string, message: string) => Promise<void>;
}

export function AppealForm({ constraints, onSubmit }: AppealFormProps) {
  const [open, setOpen] = useState(false);
  const [constraintId, setConstraintId] = useState(constraints[0]?.id ?? '');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    setSending(true);
    setError(null);
    try {
      await onSubmit(constraintId, message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Appeal failed');
    } finally {
      setSending(false);
    }
  };

  if (!open) {
    return (
      <div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => {
            setOpen(true);
          }}
        >
          Appeal
        </button>
      </div>
    );
  }

  return (
    <form
      className="stack-sm"
      onSubmit={(ev) => {
        void handleSubmit(ev);
      }}
    >
      {constraints.length > 1 ? (
        <label className="field">
          <span>Constraint</span>
          <select
            value={constraintId}
            onChange={(e) => {
              setConstraintId(e.target.value);
            }}
          >
            {constraints.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id}: {c.text}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="field">
        <span>Why is this deduction wrong?</span>
        <textarea
          rows={3}
          maxLength={2000}
          required
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
          }}
          placeholder="Point to the lines that satisfy the constraint."
        />
      </label>
      {error ? (
        <div className="appeal-error" role="alert">
          {error}
        </div>
      ) : null}
      <div className="row-end">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          Cancel
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={sending}>
          {sending ? 'Sending...' : 'Send Appeal'}
        </button>
      </div>
    </form>
  );
}
