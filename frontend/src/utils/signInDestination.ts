const dashboardPath = /^\/dashboard(?:\/(?:identity|profile|christian-life|personal|employment|finance|habits|tasks|planner(?:\/(?:tasks|habits|calendar))?|health|documents|immigration|evidence-of-grace|quarterly-audit|financial|career))?\/?$/;
const allowedParams: Readonly<Record<string, RegExp>> = {
  view: /^[a-z][a-z0-9-]{0,40}$/,
  panel: /^(import|history|upload)$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  year: /^\d{4}$/,
  previous: /^1$/,
  task: /^[\da-f-]{36}$/i,
  document: /^[\da-f-]{36}$/i,
  transaction: /^[\da-f-]{36}$/i,
  record: /^[\da-f-]{36}$/i,
  reminder: /^[\da-f-]{36}$/i,
};

export function signInDestination(pathname: string, search: string) {
  if (!dashboardPath.test(pathname)) return '/dashboard';
  const source = new URLSearchParams(search);
  const safe = new URLSearchParams();
  for (const [key, pattern] of Object.entries(allowedParams)) {
    const value = source.get(key);
    if (value && pattern.test(value)) safe.set(key, value);
  }
  return safe.size ? `${pathname}?${safe}` : pathname;
}

export function signInUrl(pathname: string, search: string) {
  if (!dashboardPath.test(pathname)) return '/login';
  return `/login?${new URLSearchParams({ next: signInDestination(pathname, search) })}`;
}
