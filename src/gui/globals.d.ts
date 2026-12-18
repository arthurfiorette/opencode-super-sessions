// Globals the app's script engine has that neither the ES2023 library nor the app's own
// declarations (opencode.d.ts) name. The window's program loads no DOM or Node.js types, so a
// global that is not here or there, such as `fetch`, `window`, `Intl`, `globalThis` or
// `queueMicrotask`, is a type error instead of a crash in the app. Each one below was read in
// OpenCode Desktop 2.6.4 before it was declared, with the members the window's modules use.

/** A deep copy of plain data. */
declare function structuredClone<T>(value: T): T;

/** The query of a {@link URL}. */
declare class URLSearchParams {
  get(name: string): string | null;
  has(name: string): boolean;
}

/** A parsed URL, as the WHATWG URL Standard defines it. The constructor throws on an invalid one. */
declare class URL {
  constructor(url: string, base?: string);
  hash: string;
  readonly host: string;
  readonly hostname: string;
  readonly href: string;
  password: string;
  pathname: string;
  readonly protocol: string;
  readonly search: string;
  readonly searchParams: URLSearchParams;
  username: string;
}
