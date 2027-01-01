import type { PublishCheck } from '../utils/publishGate';

/** Shows what still blocks Publish. The server checks the same conditions again and decides. */
export function PublishGate({ checks }: { readonly checks: readonly PublishCheck[] }) {
  return (
    <ul className="publish-gate" aria-label="Before marks can be published">
      {checks.map((check) => (
        <li key={check.id} className={`gate-check gate-${check.state}`}>
          <strong>
            {check.state === 'done' ? <span aria-hidden="true">✓ </span> : null}
            {check.title}
          </strong>
          <span>{check.detail}</span>
        </li>
      ))}
    </ul>
  );
}
