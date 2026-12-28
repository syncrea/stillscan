import { Component, signal, type OnDestroy } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { createScanner } from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';

@Component({
  selector: 'app-root',
  template: `
    <video #video playsinline [muted]="true"></video>
    <button (click)="scanner.start(video)">Start</button>
    <p id="state">{{ state() }}</p>
  `,
})
class App implements OnDestroy {
  protected readonly state = signal('');
  // Angular's build does not copy files that packages refer to, so angular.json does.
  protected readonly scanner = createScanner({
    model: docaligner({ url: '/scanner/lcnet100-256-fp16.onnx' }),
    wasmUrl: '/scanner/ort-wasm-simd-threaded.wasm',
  });

  constructor() {
    this.scanner.subscribe(({ status, hint, pages, lastError }) =>
      this.state.set(
        `${status}, ${pages.length} pages, ${lastError ?? hint ?? ''}`,
      ),
    );
  }

  ngOnDestroy(): void {
    this.scanner.dispose();
  }
}

void bootstrapApplication(App);
