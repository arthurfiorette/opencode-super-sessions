// The web helpers the Desktop plugin's engine provides beyond ES2022 (Psychoscript's README lists
// `URL` and `URLSearchParams` among its built-ins), as far as the shared modules it bundles use
// them. opencode.d.ts declares only the app's own globals.

declare class URLSearchParams {
  constructor(init?: string);
  get(name: string): string | null;
  has(name: string): boolean;
  toString(): string;
}

declare class URL {
  constructor(url: string, base?: string);
  hash: string;
  host: string;
  hostname: string;
  href: string;
  readonly origin: string;
  password: string;
  pathname: string;
  port: string;
  protocol: string;
  search: string;
  readonly searchParams: URLSearchParams;
  username: string;
  toString(): string;
}
