# @syncrea/stillscan-ui

A document scanner as web components, built on [@syncrea/stillscan](https://www.npmjs.com/package/@syncrea/stillscan): live picture, hints, automatic capture, corner correction, looks and several pages. It takes on your colours and your words.

**Status:** an early version. Names may still change before 1.0.

## Install

```sh
npm install @syncrea/stillscan @syncrea/stillscan-ui
```

You also need a page detection model, such as `@syncrea/stillscan-model`. The camera only works on pages served over HTTPS and on `localhost`.

## Use

Give `<stillscan-scanner>` a scanner of the SDK and a size, and listen for the pages. Your app creates the scanner and calls `dispose()` when it no longer needs it. The element starts and stops the camera, and clears the pages once you have them.

In the examples, `scanner` is a `Scanner` from `@syncrea/stillscan`. For a try without a camera, take the simulated one:

```ts
import { createSimulatedScanner } from '@syncrea/stillscan-ui/simulated';

const scanner = createSimulatedScanner();
```

### Plain HTML

```html
<stillscan-scanner style="height: 100dvh"></stillscan-scanner>

<script type="module">
  import '@syncrea/stillscan-ui';

  const element = document.querySelector('stillscan-scanner');
  element.scanner = scanner;
  element.addEventListener('stillscan-complete', ({ detail }) => {
    for (const { image, info } of detail.pages) {
      // image is a Blob, info says how the page came about
    }
  });
</script>
```

To use the whole screen of a phone with a notch, add `viewport-fit=cover` to your viewport meta tag.

### Angular

```ts
import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import '@syncrea/stillscan-ui';
import type { CompleteDetail } from '@syncrea/stillscan-ui';

@Component({
  selector: 'app-scan',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `<stillscan-scanner
    [scanner]="scanner"
    (stillscan-complete)="save($event)"
  />`,
})
export class ScanComponent {
  readonly scanner = scanner;

  save(event: Event): void {
    const { pages } = (event as CustomEvent<CompleteDetail>).detail;
  }
}
```

### React

React 19 sets properties and listens to events of custom elements by itself:

```tsx
import '@syncrea/stillscan-ui';
import type { CompleteDetail } from '@syncrea/stillscan-ui';

export const Scan = () => (
  <stillscan-scanner
    scanner={scanner}
    onstillscan-complete={(event: CustomEvent<CompleteDetail>) =>
      save(event.detail.pages)
    }
  />
);
```

TypeScript needs the element's name once:

```ts
import type { StillscanScanner } from '@syncrea/stillscan-ui';
import type { DetailedHTMLProps, HTMLAttributes } from 'react';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'stillscan-scanner': DetailedHTMLProps<
        HTMLAttributes<StillscanScanner>,
        StillscanScanner
      > &
        Partial<Pick<StillscanScanner, 'scanner' | 'labels' | 'theme'>> & {
          'onstillscan-complete'?: (event: CustomEvent) => void;
        };
    }
  }
}
```

### Register the elements yourself

`@syncrea/stillscan-ui` registers all elements when it is imported. Loading it twice is harmless. `@syncrea/stillscan-ui/elements` has the same exports and registers nothing until you call `defineStillscanElements()`. The scanner element uses the four parts under their standard names, so those have to be registered as well.

## Elements

All elements have the properties `scanner`, `labels` and `theme` (`'light'` or `'dark'`, also as an attribute; without it they follow the system). They fill the width and height of their container.

| Element                     | Further properties                                                                                                                  | Methods              |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `<stillscan-scanner>`       | `exportOptions` for the finished files; `isAutoStarted` (attribute `autostart`) skips the start screen; `preload`: `auto` or `none` | `start()`, `reset()` |
| `<stillscan-viewfinder>`    | `isPaused` (attribute `paused`) pauses the scanner and keeps the camera on; slots `start` and `end` beside the shutter              | `start(deviceId?)`   |
| `<stillscan-corner-editor>` | `pageId` (attribute `page-id`)                                                                                                      |                      |
| `<stillscan-review>`        | `pageId` (attribute `page-id`)                                                                                                      |                      |
| `<stillscan-pages>`         |                                                                                                                                     |                      |

`<stillscan-scanner>` is the complete flow. The parts work alone, with the same `scanner`, if you want to build your own flow. For a retake, call `scanner.setRetake(pageId)` and show the viewfinder: the next picture then replaces that page.

While a page is checked or the list of pages is open, `<stillscan-scanner>` pauses the scanner. The camera stays on, so the next page needs no new start. It is switched off when the person taps Done, cancels, or the element leaves the page.

Finding pages needs about 6 MB (compressed) that are loaded once. `<stillscan-scanner>` begins with it as soon as it can be seen, before anybody taps Start. Set `preload="none"` to wait for the camera instead; a browser that is set to save data does so anyway. If the camera is there first, the hint says that the scanner is getting ready, with a line for the progress. If loading fails, the hint says that the shutter takes the whole picture and offers to try again. The words are `labels.camera.preparing` and `labels.camera.notFinding`.

A capture shows in two steps. While frames are needed, the hint asks to keep holding still, and the ring around the shutter shows how far the picture is. Once it is taken, the live picture freezes with a short flash and the hint says so, until the page is ready or the capture has failed. The words are `labels.camera.capturing` and `labels.camera.processing`.

The review has a button that rotates the page by a quarter clockwise. Fast taps all count, and the main button waits until the last one is done. The rotation stays with another look and with other corners. The corner editor shows the photo as it was taken, not rotated. Your app gets the rotated image, and `info.rotation` tells by how much. The words are `labels.review.rotate` and `labels.review.rotated`.

## Events

Events bubble but stay inside the shadow root they are sent in. `StillscanEventMap` has their types, and `addEventListener` knows them.

| Event                       | Sent by        | `detail`                                       | Meaning                                                                                       |
| --------------------------- | -------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `stillscan-complete`        | scanner        | `{ pages: { image: Blob, info: PageInfo }[] }` | The finished pages in order. They are cleared afterwards, unless you call `preventDefault()`. |
| `stillscan-cancel`          | scanner, pages |                                                | The person leaves. The scanner element asks before it discards pages.                         |
| `stillscan-error`           | all            | `{ error: ScannerError }`                      | Something failed. The scanner element also shows it with a way out. Good for your log.        |
| `stillscan-keep`            | review         | `{ pageId }`                                   | The page is fine.                                                                             |
| `stillscan-retake`          | review         | `{ pageId }`                                   | Take this page again.                                                                         |
| `stillscan-edit-corners`    | review         | `{ pageId }`                                   | Open the corner editor.                                                                       |
| `stillscan-corners-applied` | corner editor  | `{ pageId }`                                   | The page was straightened with the new corners.                                               |
| `stillscan-back`            | corner editor  |                                                | Leave without a change.                                                                       |
| `stillscan-open-page`       | pages          | `{ pageId }`                                   | Look at this page again.                                                                      |
| `stillscan-add-page`        | pages          |                                                | Scan another page.                                                                            |
| `stillscan-done`            | pages          |                                                | All pages are there.                                                                          |

## Words

The package ships English only. `labels` replaces any text, visible or spoken; what you leave out stays in English. Texts with numbers are functions.

```ts
element.labels = {
  hints: { 'hold-still': 'Nicht bewegen' },
  pages: {
    done: 'Fertig',
    title: (count) => (count === 1 ? '1 Seite' : `${count} Seiten`),
  },
};
```

`ScannerLabels` is the type of a complete set, and `DEFAULT_LABELS` holds the defaults:

| Group          | Texts                                                                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `hints`        | One per hint code: `no-page`, `too-dark`, `hold-still` and so on                                                                              |
| `errors`       | `title` and `text` per error code, and for `insecure-page`                                                                                    |
| `looks`        | `original`, `colour`, `grey`, `black-white`                                                                                                   |
| `corners`      | Names of the four corners                                                                                                                     |
| `start`        | Start screen                                                                                                                                  |
| `camera`       | Buttons and states around the live picture                                                                                                    |
| `review`       | Checking a page, with the notes `notDetected` and `blurred`, the name of the rotate button (`rotate`) and what is spoken after it (`rotated`) |
| `cornerEditor` | Correcting corners, with the spoken position                                                                                                  |
| `pages`        | List of pages, its menus and what is spoken after moving and deleting                                                                         |
| `discard`      | The question before pages are discarded                                                                                                       |
| `common`       | Cancel, back, try again, waiting                                                                                                              |

Set `labels` to a new object to change it. Changing a property of the old one is not noticed.

## Look

One token is enough to start with:

```css
stillscan-scanner {
  --stillscan-brand: #1f7a5c;
}
```

Buttons, links, focus rings, the start screen and the tint of all greys follow. So does the text on the brand colour: it turns black or white, whichever is easier to read. That needs a browser that calculates with colours (Safari 18, Chrome 119 or later). In older ones the greys keep their default tint and the text on the brand colour stays white, so set `--stillscan-on-brand` as well if your brand colour is light.

Set tokens on the element or on anything around it. They come in three layers, each one built on the one before:

**Brand**

| Token                | Default                                                                                | What for                                           |
| -------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `--stillscan-brand`  | `#2438e8`                                                                              | The one brand colour. Everything below follows it. |
| `--stillscan-signal` | `#ff5b35`                                                                              | Marks the page that was found, and the shutter.    |
| `--stillscan-font`   | `'Geist Sans', Geist, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif` | Font family. The package loads no fonts.           |
| `--stillscan-radius` | `6px`                                                                                  | Corner radius of controls.                         |
| `--stillscan-space`  | `4px`                                                                                  | Unit of all distances.                             |

**Semantic**

| Token                             | Default                                                               | What for                                                     |
| --------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------ |
| `--stillscan-on-brand`            | black or white                                                        | Text on the brand colour.                                    |
| `--stillscan-brand-text`          | `brand`, adjusted                                                     | The brand colour as text and focus ring on a surface.        |
| `--stillscan-surface`             | brand tint, `#f5f6fb`; dark: brand tint, `#0b0e26`                    | Background of the screens without a camera picture.          |
| `--stillscan-surface-raised`      | `#fff`; dark: brand tint, `#151a3d`                                   | Background of menus and notices.                             |
| `--stillscan-text`                | brand tint, `#0e1233`; dark: brand tint, `#f1f3ff`                    | Text on a surface.                                           |
| `--stillscan-text-soft`           | brand tint, `#3d4368`; dark: brand tint, `#bcc3ea`                    | Longer and less important text.                              |
| `--stillscan-line`                | brand tint, `#8089b8`; dark: brand tint, `#6872a8`                    | Borders and dashed outlines.                                 |
| `--stillscan-danger`              | `#b3202a`; dark: `#ff9a96`                                            | Deleting and discarding.                                     |
| `--stillscan-camera-surface`      | brand tint, `#0c0f24`                                                 | Behind the camera picture and around photos, light and dark. |
| `--stillscan-on-camera`           | `#fff`                                                                | Text and icons on `camera-surface`.                          |
| `--stillscan-paper`               | `#fff`                                                                | Drawn paper: on the start screen and the page counter.       |
| `--stillscan-shadow`              | `0 8px 24px rgb(14 18 51 / 0.2)`; dark: `0 8px 24px rgb(0 0 0 / 0.5)` | Shadow under pages, menus and notices.                       |
| `--stillscan-font-size`           | `1rem`                                                                | Base text size. Other sizes are relative to it.              |
| `--stillscan-font-weight`         | `400`                                                                 | Weight of running text.                                      |
| `--stillscan-font-weight-strong`  | `600`                                                                 | Weight of titles.                                            |
| `--stillscan-font-weight-control` | `500`                                                                 | Weight of buttons and hints.                                 |
| `--stillscan-duration`            | `180ms`                                                               | Length of transitions. Zero with reduced motion.             |
| `--stillscan-safe-top`            | `env(safe-area-inset-top, 0px)`                                       | Space for the notch. Set to 0px if the app keeps it free.    |
| `--stillscan-safe-right`          | `env(safe-area-inset-right, 0px)`                                     | Same for the right edge.                                     |
| `--stillscan-safe-bottom`         | `env(safe-area-inset-bottom, 0px)`                                    | Same for the home indicator.                                 |
| `--stillscan-safe-left`           | `env(safe-area-inset-left, 0px)`                                      | Same for the left edge.                                      |

**Component**

| Token                            | Default          | What for                                                     |
| -------------------------------- | ---------------- | ------------------------------------------------------------ |
| `--stillscan-button-background`  | `brand`          | Main button.                                                 |
| `--stillscan-button-text`        | `on-brand`       | Text of the main button. Set it along with the background.   |
| `--stillscan-button-radius`      | `radius`         | Corner radius of buttons.                                    |
| `--stillscan-button-height`      | `50px`           | Height of the main button. Never below 44px.                 |
| `--stillscan-start-background`   | `brand`          | Background of the start screen.                              |
| `--stillscan-start-text`         | `on-brand`       | Text on the start screen. Set it along with the background.  |
| `--stillscan-hint-background`    | `on-camera`      | The hint over the camera picture.                            |
| `--stillscan-hint-text`          | `camera-surface` | Text of the hint.                                            |
| `--stillscan-hint-radius`        | `radius`         | Corner radius of the hint.                                   |
| `--stillscan-hint-progress`      | `brand`          | Line in the hint that grows with the quality of the picture. |
| `--stillscan-bar-background`     | `camera-surface` | Bar with the shutter.                                        |
| `--stillscan-bar-text`           | `on-camera`      | Text in the bar with the shutter.                            |
| `--stillscan-shutter-color`      | `signal`         | Inside of the shutter.                                       |
| `--stillscan-shutter-size`       | `68px`           | Size of the shutter.                                         |
| `--stillscan-shutter-radius`     | `50%`            | Corner radius of the shutter. 50% is a circle.               |
| `--stillscan-outline-color`      | `signal`         | Outline and corners of the page, and the capture ring.       |
| `--stillscan-outline-width`      | `3px`            | Width of the outline.                                        |
| `--stillscan-handle-size`        | `18px`           | Visible size of a corner. The touch area is always 44px.     |
| `--stillscan-handle-color`       | `#fff`           | Inside of a corner.                                          |
| `--stillscan-magnifier-size`     | `112px`          | Diameter of the magnifier.                                   |
| `--stillscan-segment-background` | `text`           | The chosen look.                                             |
| `--stillscan-segment-text`       | `surface`        | Text of the chosen look.                                     |
| `--stillscan-page-radius`        | `2px`            | Corner radius of page pictures.                              |
| `--stillscan-page-width`         | `116px`          | Smallest width of a page in the list.                        |

Defaults written as "brand tint" follow the hue of the brand colour. The value beside it is for older browsers.

### Parts

For everything else, use `::part()`:

| Element       | Parts                                                                          |
| ------------- | ------------------------------------------------------------------------------ |
| scanner       | `start`, `message`, `notice`, `viewfinder`, `review`, `corner-editor`, `pages` |
| viewfinder    | `video`, `hint`, `bar`, `shutter`, `tool`                                      |
| corner editor | `stage`, `handle`, `magnifier`, `apply`                                        |
| review        | `rotate`, `image`, `looks`, `keep`                                             |
| pages         | `page`, `image`, `menu`, `add`, `done`                                         |

Parts inside the four building blocks are only reachable when you use those elements directly.

## Content security policy

The components set a few inline `style` attributes. A strict `style-src 'self'` blocks them; allow them with `style-src-attr 'unsafe-inline'`.

## Accessibility

- Everything works with a keyboard. Corners move with the arrow keys, in larger steps with Shift, and their position is spoken. Pages move with the menu below each one.
- The focus moves to the title of each new step, but never away from another part of your app.
- Hints are spoken only when they last, and never in quick succession.
- "Picture taken" is spoken at once, and only once.
- After a page was rotated, its rotation is spoken: once, also after several fast taps. The focus stays on the button.
- With reduced motion there is no flash when a picture is taken, the frames around the page do not shake, transitions are off and the waiting sign turns slowly.
- Colours reach a contrast of 4.5:1 with the default tokens. Check it again when you set single colours yourself.

## Without a camera

`createSimulatedScanner()` from `@syncrea/stillscan-ui/simulated` plays a person scanning three made-up documents. `delay` and `processingDelay` set how long a picture and its page take. For tests, `show()` sets what the camera sees and `failNext()` makes the next call fail:

```ts
const scanner = createSimulatedScanner({ isPlaying: false, delay: 0 });
scanner.failNext('start', 'permission-denied');
```

`apps/example` in the repository shows the element in two looks: `pnpm nx dev example`.
