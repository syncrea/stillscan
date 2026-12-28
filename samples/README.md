# Sample apps

One small app per build tool. Each starts the camera and captures the first page that is held still. They show what a build has to do so that the browser finds the model and the WASM file:

- **Vite** and **webpack** copy both on their own.
- **Angular** does not. [angular.json](angular/angular.json) copies them as assets, and the app passes their addresses.

`pnpm samples` packs the packages as npm would, installs them in a copy of each app, builds it and scans a simulated page with it in Chromium. The apps are not part of the workspace, so that they resolve the packages like any other app.
