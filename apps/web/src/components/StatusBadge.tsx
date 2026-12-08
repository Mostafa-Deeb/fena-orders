import { humanize } from '../lib/format';

/** Coloured pill with a dot. The colour comes from the status name (see .badge-* in styles.css). */
export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`badge badge-${status}`}>
      <span className="badge-dot" aria-hidden="true" />
      {humanize(status)}
    </span>
  );
}
