declare module '*?inline-worker' {
  /** The bundled worker as text, for `startWorker({ source })`. */
  const source: string;
  // A bundler's text import has to be the default export.
  // eslint-disable-next-line no-restricted-syntax
  export default source;
}
