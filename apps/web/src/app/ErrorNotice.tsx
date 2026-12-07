import type { ApiError } from '../api/types';
import { ErrorLine } from '../components/ui';
import { errorCopy, useSessionGuard, type ErrorContext } from './errors';

/** An error line in the product's words for any contract error, which also handles an expired session. */
export function ApiErrorLine({ error, ctx = 'generic', who }: { error: ApiError | null | undefined; ctx?: ErrorContext; who?: string }) {
  useSessionGuard(error);
  return <ErrorLine text={errorCopy(error, ctx, who)} />;
}

/** A list could not load: say so plainly and offer a retry. */
export function LoadProblem({ error, onRetry, what }: { error: ApiError; onRetry: () => void; what: string }) {
  useSessionGuard(error);
  if (error.code === 'not_authenticated') return null;
  return (
    <div className="empty" role="alert">
      <p>{what} couldn’t load. {errorCopy(error)}</p>
      <div><button type="button" className="btn btn-secondary btn-dense" onClick={onRetry}>Try again</button></div>
    </div>
  );
}
