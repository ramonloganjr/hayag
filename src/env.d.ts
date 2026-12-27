/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    user: import('./server/auth.ts').SessionUser | null;
    viewer: import('./server/viewer.ts').Viewer;
    ip: string;
    flash: { kind: 'ok' | 'error'; message: string } | null;
  }
}
declare module '*.js?raw' {
  const text: string;
  export default text;
}
