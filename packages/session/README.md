# @stillscan/session

Scan session state: hints, auto-capture and multiple pages.

- `reduceSession(state, event, settings)` is the whole session as a pure function. Time comes with the observations, and what has to happen outside comes back as effects: `capture` and `release-pages`. `state.scanner` is what subscribers see.
- `createPageSignature` takes a coarse picture of the page, so that a swapped page is noticed. Without it, only movement and leaving the picture count.
- `createPageStore` owns the pictures of the pages and closes each one once. With a `PictureCodec` it keeps only the page used last as pixels.
- `DEFAULT_SESSION_SETTINGS` holds every threshold with its reason.

Internal library of [stillscan](../../README.md), bundled into `@syncrea/stillscan` and not published on its own. Run `pnpm nx test session` to execute its tests.
