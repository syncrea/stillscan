# @stillscan/testing (internal, never published)

Fictional documents and a burst simulator with known ground truth. Tests and
the benchmark use it as a `devDependency`; nothing published may bundle it.

```ts
const document = createDocument('invoice', 1);
const page = drawDocument(document, 8); // browser: real text, 8 pixels per mm
// const page = drawPatternPage(document, 8); // anywhere: dots instead of text

const burst = createBurst({
  seed: 1,
  imageSize: { width: 1080, height: 1920 },
  page: { image: page, size: document.size },
  tilt: { x: 15, y: 10 },
});
const frame = burst.frame(0); // yours to close
burst.truth[0].quad; // the page's corners in that frame
burst.referenceToFrame(3, 0); // where frame 3's pixels are in frame 0
```

- The same options and seed give the same bytes in the same browser or Node
  version. Between browsers, text is drawn slightly differently.
- Leave out `page` for a scene without a document.
- Frames are rendered when asked for, so a 4K burst does not sit in memory.
- For documents without text files, `documentWords(document)` lists the words
  a text recognition should find.

What it does not simulate: curved paper, glare, moving shadows, rolling
shutter, refocusing, and what a phone does to a picture on its own (noise
removal, sharpening, video compression). Good results here are necessary, not
sufficient.
