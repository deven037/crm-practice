import { Link } from 'react-router-dom';

/** 403, or with notFound a page that does not exist (fix batch 4, F18). */
export function Forbidden({ notFound = false }: { notFound?: boolean }) {
  return (
    <div className="forbidden" data-testid={notFound ? 'not-found-page' : 'forbidden-page'}>
      <h1>{notFound ? '404' : '403'}</h1>
      <p>{notFound ? 'There is no page at this address. It may have moved, or the link has a typo.' : "You don't have permission to view this page."}</p>
      <Link to="/" className="btn btn-primary">
        Back to dashboard
      </Link>
    </div>
  );
}
