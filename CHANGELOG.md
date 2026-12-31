## 0.1.9 (2026-12-31)

### 🩹 Fixes

- **imaging:** make the paper white in strongly coloured light ([6a9a280](https://github.com/syncrea/stillscan/commit/6a9a280))

### ❤️ Thank You

- Gion @chartist-js

## 0.1.8 (2026-12-30)

### 🚀 Features

- **docs:** shorter addresses for the phone test and the photo collection ([6c2eb85](https://github.com/syncrea/stillscan/commit/6c2eb85))

### 🩹 Fixes

- **docs:** let the page scroll with a finger on the open menu ([cf6d8b7](https://github.com/syncrea/stillscan/commit/cf6d8b7))
- **stillscan:** capture dark clean pages, merge on slow phones only in the dark, keep frames when the outline jumps ([5d7cf48](https://github.com/syncrea/stillscan/commit/5d7cf48))

### ❤️ Thank You

- Gion @chartist-js

## 0.1.7 (2026-12-30)

### 🚀 Features

- **model:** find pages on black backgrounds, in a file of 1 MB ([1a7c07b](https://github.com/syncrea/stillscan/commit/1a7c07b))
- **training:** render black desks, white desks and large plain sheets under the page ([4e7eb56](https://github.com/syncrea/stillscan/commit/4e7eb56))
- **training:** cases with seams under the page, sheets that lie apart, and a side-by-side comparison of models ([25500d9](https://github.com/syncrea/stillscan/commit/25500d9))
- **training:** write weights in 8 or in 4 and 8 bits, and train with the rounding in the loop ([f9decda](https://github.com/syncrea/stillscan/commit/f9decda))
- **training:** settings for training with 4 and 8 bit weights ([12893d6](https://github.com/syncrea/stillscan/commit/12893d6))
- **training:** compare without DocAligner ([6c2d5f7](https://github.com/syncrea/stillscan/commit/6c2d5f7))
- **training:** score any model in the check of the top bar ([215900f](https://github.com/syncrea/stillscan/commit/215900f))
- **training:** a run from the average of two, with black sheets only ([04dde0e](https://github.com/syncrea/stillscan/commit/04dde0e))

### ❤️ Thank You

- Gion Kunz @chartist-js

## 0.1.6 (2026-12-29)

### 🩹 Fixes

- **stillscan:** keep the full camera picture on slow phones ([8793f48](https://github.com/syncrea/stillscan/commit/8793f48))

### ❤️ Thank You

- Gion @chartist-js

## 0.1.5 (2026-12-29)

### 🚀 Features

- **docs:** note steps and memory of every page in the long phone test ([4d11ec3](https://github.com/syncrea/stillscan/commit/4d11ec3))
- **stillscan:** relieve slow phones ([9d192af](https://github.com/syncrea/stillscan/commit/9d192af))

### ❤️ Thank You

- Gion @chartist-js

## 0.1.4 (2026-12-29)

### 🚀 Features

- **docs:** note the browser's picture times in the phone test ([3ee55b3](https://github.com/syncrea/stillscan/commit/3ee55b3))

### 🩹 Fixes

- **camera:** count the time of pictures when the browser tells the same one again ([d190ea9](https://github.com/syncrea/stillscan/commit/d190ea9))

### ❤️ Thank You

- Gion @chartist-js

## 0.1.3 (2026-12-29)

### 🚀 Features

- **docs:** collect photos with the corners of the page for testing the detector ([01120a7](https://github.com/syncrea/stillscan/commit/01120a7))
- **docs:** long phone test that shows whether a phone has enough memory ([6600311](https://github.com/syncrea/stillscan/commit/6600311))
- **stillscan:** save memory where a phone has too little ([fec3aaa](https://github.com/syncrea/stillscan/commit/fec3aaa))

### 🩹 Fixes

- **docs:** say plainly that print can be read in collected photos ([c25bb46](https://github.com/syncrea/stillscan/commit/c25bb46))
- **docs:** let the scanner finish its last frame between two rounds ([3dfb551](https://github.com/syncrea/stillscan/commit/3dfb551))
- **stillscan:** notice a captured corner that is only a little off ([86ea1eb](https://github.com/syncrea/stillscan/commit/86ea1eb))

### 📖 Documentation

- evaluate the page detection model in 8 and 4 bits ([c2fa1b6](https://github.com/syncrea/stillscan/commit/c2fa1b6))
- **research:** score the smaller models on SmartDoc ([e17ac8d](https://github.com/syncrea/stillscan/commit/e17ac8d))
- **research:** recommend smaller weights after the next training ([d940406](https://github.com/syncrea/stillscan/commit/d940406))

### ❤️ Thank You

- Gion @chartist-js

## 0.1.2 (2026-12-29)

### 🚀 Features

- **core:** describe how a page is rotated ([21f6e85](https://github.com/syncrea/stillscan/commit/21f6e85))
- **imaging:** rotate a picture when it is written ([fb1b2c9](https://github.com/syncrea/stillscan/commit/fb1b2c9))
- **stillscan:** rotate pages with setRotation ([1c1d11d](https://github.com/syncrea/stillscan/commit/1c1d11d))
- **ui:** rotate pages in the simulated scanner ([f89661d](https://github.com/syncrea/stillscan/commit/f89661d))
- **ui:** rotate a page in the review ([b3d877a](https://github.com/syncrea/stillscan/commit/b3d877a))

### 🩹 Fixes

- **session:** wait for the first look at a picture before the shutter goes off by itself ([040a584](https://github.com/syncrea/stillscan/commit/040a584))

### 📖 Documentation

- explain how a page is rotated ([0f02a0b](https://github.com/syncrea/stillscan/commit/0f02a0b))
- describe the rotate button of the review ([e871ff1](https://github.com/syncrea/stillscan/commit/e871ff1))
- **model:** prepare the model card and a Python example for Hugging Face ([bab2eb1](https://github.com/syncrea/stillscan/commit/bab2eb1))
- **model:** link the model on Hugging Face ([e6cb5d8](https://github.com/syncrea/stillscan/commit/e6cb5d8))
- **openspec:** plan the rotation of pages ([e3c4d9a](https://github.com/syncrea/stillscan/commit/e3c4d9a))

### ❤️ Thank You

- Gion @chartist-js

## 0.1.1 (2026-12-29)

### 🚀 Features

- **docs:** warn about private pages and report more in the phone test ([2a045ed](https://github.com/syncrea/stillscan/commit/2a045ed))
- **lab:** compare phones by the files of the phone test ([fc17fb3](https://github.com/syncrea/stillscan/commit/fc17fb3))
- **site:** add a phone test for people with other phones ([1fb76e2](https://github.com/syncrea/stillscan/commit/1fb76e2))
- **stillscan:** tell how frames lie, which parts were aligned and how bright each picture is ([0bf837e](https://github.com/syncrea/stillscan/commit/0bf837e))

### 🩹 Fixes

- **camera:** turn the frames of iPhones upright ([dd35476](https://github.com/syncrea/stillscan/commit/dd35476))

### 📖 Documentation

- plan the phone test and note the release of 0.1.0 ([140562d](https://github.com/syncrea/stillscan/commit/140562d))
- name the command that compares phone tests ([26119ab](https://github.com/syncrea/stillscan/commit/26119ab))
- link to the source and drop the last note about development ([452f8c7](https://github.com/syncrea/stillscan/commit/452f8c7))
- hand over the unfinished work for 0.1.x ([dfa0181](https://github.com/syncrea/stillscan/commit/dfa0181))
- write down what the iPhones showed and how lost pictures are handled ([c4a6513](https://github.com/syncrea/stillscan/commit/c4a6513))
- benchmark the moving hand again and bring the handoff up to date ([0973fa6](https://github.com/syncrea/stillscan/commit/0973fa6))

### ❤️ Thank You

- Gion @chartist-js
- Gion Kunz @chartist-js

## 0.1.0 (2026-12-28)

### 🚀 Features

- **benchmark:** measure page detection and words read with the real SDK ([597383f](https://github.com/syncrea/stillscan/commit/597383f))
- **benchmark:** compare both models and count cut off bars ([1654f18](https://github.com/syncrea/stillscan/commit/1654f18))
- **camera:** open, switch and release the camera and hand out owned frames ([dca3792](https://github.com/syncrea/stillscan/commit/dca3792))
- **camera:** ask for the largest 4:3 picture by default ([943ba0c](https://github.com/syncrea/stillscan/commit/943ba0c))
- **camera:** limit the exposure time and follow the light with the ISO ([3ade6bd](https://github.com/syncrea/stillscan/commit/3ade6bd))
- **core:** define the contracts and geometry helpers ([b3203cf](https://github.com/syncrea/stillscan/commit/b3203cf))
- **core:** describe a running stack and why a capture stopped ([e73d4bb](https://github.com/syncrea/stillscan/commit/e73d4bb))
- **core:** allow 305 MB for a stack of the largest pictures ([32f246b](https://github.com/syncrea/stillscan/commit/32f246b))
- **detection:** run a model definition with ONNX Runtime Web and decode its corners ([6831198](https://github.com/syncrea/stillscan/commit/6831198))
- **detection:** smooth the page's corners over time ([7c122e6](https://github.com/syncrea/stillscan/commit/7c122e6))
- **detection:** move found corners onto the paper's edges ([33a53df](https://github.com/syncrea/stillscan/commit/33a53df))
- **docs:** add the mark, icons and sharing image ([4f393c3](https://github.com/syncrea/stillscan/commit/4f393c3))
- **docs:** add tokens, layouts, header and footer in light and dark ([e7f6cd0](https://github.com/syncrea/stillscan/commit/e7f6cd0))
- **docs:** add the landing page ([ed996d8](https://github.com/syncrea/stillscan/commit/ed996d8))
- **docs:** add the guide with its first page ([1c712a0](https://github.com/syncrea/stillscan/commit/1c712a0))
- **example:** show the scanner in two looks ([9d59cbc](https://github.com/syncrea/stillscan/commit/9d59cbc))
- **fusion:** score sharpness without taking noise for it ([703dda8](https://github.com/syncrea/stillscan/commit/703dda8))
- **fusion:** align frames with feature tracking and a robust homography ([7b1e254](https://github.com/syncrea/stillscan/commit/7b1e254))
- **fusion:** merge a fixed burst in WebGL2 ([379e3df](https://github.com/syncrea/stillscan/commit/379e3df))
- **fusion:** capture a fixed burst with a fallback to the sharpest frame ([6c57167](https://github.com/syncrea/stillscan/commit/6c57167))
- **fusion:** stack frames one by one until the picture is good enough ([dc313b8](https://github.com/syncrea/stillscan/commit/dc313b8))
- **fusion:** tell when an offered frame was looked at ([e63e90c](https://github.com/syncrea/stillscan/commit/e63e90c))
- **fusion:** look at eight frames before a picture is good enough ([cf4cd53](https://github.com/syncrea/stillscan/commit/cf4cd53))
- **graphics:** add the WebGL2 pass helper and browser tests in Chromium and WebKit ([d7647ae](https://github.com/syncrea/stillscan/commit/d7647ae))
- **imaging:** straighten pages with their true proportions ([4c5d145](https://github.com/syncrea/stillscan/commit/4c5d145))
- **imaging:** enhance pages without erasing colours or faint print ([a8673b1](https://github.com/syncrea/stillscan/commit/a8673b1))
- **imaging:** export pages as JPEG, PNG or WebP ([718f412](https://github.com/syncrea/stillscan/commit/718f412))
- **lab:** add the device lab page, served over https on the local network ([6e89963](https://github.com/syncrea/stillscan/commit/6e89963))
- **lab:** choose between 4K, the largest 4:3 picture and 1080p only ([5102a62](https://github.com/syncrea/stillscan/commit/5102a62))
- **lab:** scan a page with the public SDK and write down the timings ([0b2db61](https://github.com/syncrea/stillscan/commit/0b2db61))
- **lab:** scan with the complete scanner element on the real SDK ([038d34e](https://github.com/syncrea/stillscan/commit/038d34e))
- **lab:** save the numbers after every page, with the time the picture was taken ([ad5cd95](https://github.com/syncrea/stillscan/commit/ad5cd95))
- **lab:** add a page that measures where the time of a capture goes ([7e1e46d](https://github.com/syncrea/stillscan/commit/7e1e46d))
- **lab:** choose between DocAligner and our own model on the scanner pages ([5817d7c](https://github.com/syncrea/stillscan/commit/5817d7c))
- **lab:** find out on a phone whether a page can limit the exposure time ([f007c34](https://github.com/syncrea/stillscan/commit/f007c34))
- **lab:** test merging in any light and explain frames that do not fit ([170bd5a](https://github.com/syncrea/stillscan/commit/170bd5a))
- **lab:** flag pages that are too bright, and scan without an exposure limit by default ([fca7521](https://github.com/syncrea/stillscan/commit/fca7521))
- **model:** package our own page detection model as @syncrea/stillscan-model ([1930819](https://github.com/syncrea/stillscan/commit/1930819))
- **model-docaligner:** package LCNet100 with float16 weights ([302d8fa](https://github.com/syncrea/stillscan/commit/302d8fa))
- **runtime:** add the worker shell with typed calls, cancellation and newest-frame-wins ([b5da923](https://github.com/syncrea/stillscan/commit/b5da923))
- **runtime:** let the worker call the page through a port ([e90aa32](https://github.com/syncrea/stillscan/commit/e90aa32))
- **session:** judge hints with documented thresholds and hysteresis ([4aabf93](https://github.com/syncrea/stillscan/commit/4aabf93))
- **session:** track steadiness and notice when a captured page changed ([4c44d54](https://github.com/syncrea/stillscan/commit/4c44d54))
- **session:** keep pages in order and release their pictures once ([4fadbcd](https://github.com/syncrea/stillscan/commit/4fadbcd))
- **session:** add the scanner state and its reducer ([d33fedd](https://github.com/syncrea/stillscan/commit/d33fedd))
- **session:** go on after a pause without a second capture ([1251e69](https://github.com/syncrea/stillscan/commit/1251e69))
- **session:** tell taking the picture from making the page ([d945437](https://github.com/syncrea/stillscan/commit/d945437))
- **site:** add a page to try the real scanner ([a28e7b2](https://github.com/syncrea/stillscan/commit/a28e7b2))
- **stillscan:** define the public scanner interface ([d373f76](https://github.com/syncrea/stillscan/commit/d373f76))
- **stillscan:** join camera, detection, stacking and imaging into createScanner ([6bd12b3](https://github.com/syncrea/stillscan/commit/6bd12b3))
- **stillscan:** keep stored pictures better, test photos and a lost GPU, describe the SDK ([2658c4b](https://github.com/syncrea/stillscan/commit/2658c4b))
- **stillscan:** find more pages by giving the model room around the picture ([7e7d475](https://github.com/syncrea/stillscan/commit/7e7d475))
- **stillscan:** export the types of every stage and result ([39717c6](https://github.com/syncrea/stillscan/commit/39717c6))
- **stillscan:** stop live work once the picture is taken ([a36633b](https://github.com/syncrea/stillscan/commit/a36633b))
- **stillscan:** report a timeline of every capture step ([05f01f3](https://github.com/syncrea/stillscan/commit/05f01f3))
- **stillscan:** take the picture as soon as the measured noise allows ([2769e29](https://github.com/syncrea/stillscan/commit/2769e29))
- **stillscan:** prepare shaders while the model loads and say where loading takes its time ([da8297a](https://github.com/syncrea/stillscan/commit/da8297a))
- **stillscan:** keep the exposure short with maxExposureTime, and hold the shutter while it changes ([90d9024](https://github.com/syncrea/stillscan/commit/90d9024))
- **stillscan,ui:** tell whether pages can be found yet and load the model early ([aaed7fe](https://github.com/syncrea/stillscan/commit/aaed7fe))
- **testing:** add fictional documents and a burst simulator with known ground truth ([5702d4e](https://github.com/syncrea/stillscan/commit/5702d4e))
- **training:** add the project, data manifest and asset lock ([906e8fe](https://github.com/syncrea/stillscan/commit/906e8fe))
- **training:** render fictional documents in scenes with exact labels ([e3ae0e1](https://github.com/syncrea/stillscan/commit/e3ae0e1))
- **training:** add the detector network, training loop and scoring ([b78d715](https://github.com/syncrea/stillscan/commit/b78d715))
- **training:** add the photo guide, a labelling page and a photo check ([0e517ae](https://github.com/syncrea/stillscan/commit/0e517ae))
- **training:** export, reports, and scenes with stacked and crossed pages ([10a00c1](https://github.com/syncrea/stillscan/commit/10a00c1))
- **training:** add bands, close crops, printed frames and diamonds, and make runs resumable ([75e51fe](https://github.com/syncrea/stillscan/commit/75e51fe))
- **training:** set the length of the full run ([1ca9ae8](https://github.com/syncrea/stillscan/commit/1ca9ae8))
- **training:** run the exported model in a browser through the SDK's detection ([3e81734](https://github.com/syncrea/stillscan/commit/3e81734))
- **ui:** add design tokens, labels and shared element base ([a537d09](https://github.com/syncrea/stillscan/commit/a537d09))
- **ui:** add the scanner element and its four parts ([331e642](https://github.com/syncrea/stillscan/commit/331e642))
- **ui:** add a simulated scanner for demos and tests ([b5f9843](https://github.com/syncrea/stillscan/commit/b5f9843))
- **ui:** pause the scanner instead of stopping it, and read camera, retake and failures from its snapshot ([0a488b0](https://github.com/syncrea/stillscan/commit/0a488b0))
- **ui:** hold the shutter until the page is seen again after a pause ([0ae6855](https://github.com/syncrea/stillscan/commit/0ae6855))
- **ui:** freeze the picture and say when it is taken ([092d3c3](https://github.com/syncrea/stillscan/commit/092d3c3))

### 🩹 Fixes

- get ready for a first release ([2a96d40](https://github.com/syncrea/stillscan/commit/2a96d40))
- **camera:** start the exposure limit from the light after the torch, not before it ([eb89a6c](https://github.com/syncrea/stillscan/commit/eb89a6c))
- **camera:** keep pages from burning out with the exposure limit ([3473495](https://github.com/syncrea/stillscan/commit/3473495))
- **fusion:** end a capture in time when a timer fires early ([4f5b995](https://github.com/syncrea/stillscan/commit/4f5b995))
- **fusion:** keep a stack in dim light although it is a little less sharp ([752491d](https://github.com/syncrea/stillscan/commit/752491d))
- **fusion,stillscan:** align from the page's corners, give up an early reference and say why a frame did not fit ([0fd0c58](https://github.com/syncrea/stillscan/commit/0fd0c58))
- **site:** break long names in tables only at hyphens ([fcdcafe](https://github.com/syncrea/stillscan/commit/fcdcafe))
- **stillscan:** keep the frames collected before an automatic capture ([ccb0716](https://github.com/syncrea/stillscan/commit/ccb0716))
- **stillscan:** keep a captured page's corners from going astray ([32123d5](https://github.com/syncrea/stillscan/commit/32123d5))
- **stillscan:** wait longer for a first frame and report detections from before it ([2245e57](https://github.com/syncrea/stillscan/commit/2245e57))
- **ui:** give simulated pages the new capture details ([6ed1af3](https://github.com/syncrea/stillscan/commit/6ed1af3))
- **ui:** only freeze the live picture once there is one ([5f16553](https://github.com/syncrea/stillscan/commit/5f16553))

### 🔥 Performance

- **fusion,stillscan:** read camera frames from their own planes ([30e0bb5](https://github.com/syncrea/stillscan/commit/30e0bb5))
- **imaging:** analyse the paper in a third of the time ([4a8d844](https://github.com/syncrea/stillscan/commit/4a8d844))
- **imaging:** keep the straightened page on the GPU for its look ([53fb8bf](https://github.com/syncrea/stillscan/commit/53fb8bf))

### 📖 Documentation

- plan the first version ([41a0c80](https://github.com/syncrea/stillscan/commit/41a0c80))
- keep the plan's answer options in the changebook ([1c43f73](https://github.com/syncrea/stillscan/commit/1c43f73))
- record the owner's decisions on the plan ([55b52ee](https://github.com/syncrea/stillscan/commit/55b52ee))
- tick the brand and docs shell tasks ([3946c92](https://github.com/syncrea/stillscan/commit/3946c92))
- tick the repository task ([48e9f36](https://github.com/syncrea/stillscan/commit/48e9f36))
- record the first device lab run and adjust the burst to it ([3b08355](https://github.com/syncrea/stillscan/commit/3b08355))
- tick the session tasks ([3573a8d](https://github.com/syncrea/stillscan/commit/3573a8d))
- tick the detection tasks ([f58d8c9](https://github.com/syncrea/stillscan/commit/f58d8c9))
- record the 1080p run of the device lab ([0dd1b72](https://github.com/syncrea/stillscan/commit/0dd1b72))
- plan the burst as a progressive stack ([5b319c4](https://github.com/syncrea/stillscan/commit/5b319c4))
- tick the burst tasks ([04bac01](https://github.com/syncrea/stillscan/commit/04bac01))
- describe the architecture ([c05d7d8](https://github.com/syncrea/stillscan/commit/c05d7d8))
- describe how a captured page gets its corners and when a stack counts ([39d003d](https://github.com/syncrea/stillscan/commit/39d003d))
- correct the fallback rule, sizes and the map of the repo ([d4bbc8b](https://github.com/syncrea/stillscan/commit/d4bbc8b))
- explain the processing status ([577db4a](https://github.com/syncrea/stillscan/commit/577db4a))
- describe the two workers and the noise driven capture ([bce6322](https://github.com/syncrea/stillscan/commit/bce6322))
- record the second phone visit and what follows from it ([7229de3](https://github.com/syncrea/stillscan/commit/7229de3))
- record the benchmark of the noise driven capture and the longest hold ([e7c5558](https://github.com/syncrea/stillscan/commit/e7c5558))
- record the third phone visit ([5930173](https://github.com/syncrea/stillscan/commit/5930173))
- describe what the exposure limit needs from a browser, without notes on phones ([aca6331](https://github.com/syncrea/stillscan/commit/aca6331))
- keep notes on phone tests out of the public texts and list what is left to settle ([90e709b](https://github.com/syncrea/stillscan/commit/90e709b))
- use our own model by default and DocAligner as the alternative ([13c66f8](https://github.com/syncrea/stillscan/commit/13c66f8))
- use our own model in the exposure sample ([d070098](https://github.com/syncrea/stillscan/commit/d070098))
- record the visit with both fixes on the phone ([6c49894](https://github.com/syncrea/stillscan/commit/6c49894))
- say on the try-it page, too, that this is an early version ([d06dd60](https://github.com/syncrea/stillscan/commit/d06dd60))
- **benchmark:** add the dark page ([3f48fc8](https://github.com/syncrea/stillscan/commit/3f48fc8))
- **imaging:** describe the package, draw a gallery and tick the tasks ([ad0e592](https://github.com/syncrea/stillscan/commit/ad0e592))
- **lab:** say what the loading times mean ([7d47f0f](https://github.com/syncrea/stillscan/commit/7d47f0f))
- **openspec:** tick the UI package tasks ([34cee7b](https://github.com/syncrea/stillscan/commit/34cee7b))
- **openspec:** decide for our own model as the default ([9d18dcd](https://github.com/syncrea/stillscan/commit/9d18dcd))
- **openspec:** ship the first version with our model as it is, improve it with photos later ([de312ce](https://github.com/syncrea/stillscan/commit/de312ce))
- **site:** write the guide with type-checked samples ([aafd308](https://github.com/syncrea/stillscan/commit/aafd308))
- **site:** add the components page with a theme editor ([41a8c4b](https://github.com/syncrea/stillscan/commit/41a8c4b))
- **site:** check the samples against the real SDK and correct the landing page ([b6a63ba](https://github.com/syncrea/stillscan/commit/b6a63ba))
- **site:** generate the API reference from the published types ([a4336c0](https://github.com/syncrea/stillscan/commit/a4336c0))
- **site:** cover pauses, retakes, diagnostics and a missing model in the guide ([2daba05](https://github.com/syncrea/stillscan/commit/2daba05))
- **stillscan:** describe every public type and name its defaults ([d42bed6](https://github.com/syncrea/stillscan/commit/d42bed6))
- **training:** report the pilot and tick the finished tasks ([20b6b24](https://github.com/syncrea/stillscan/commit/20b6b24))
- **training:** how to stop, resume and run in a browser ([fe51d0b](https://github.com/syncrea/stillscan/commit/fe51d0b))
- **training:** report the full run and measure bars along the top edge ([47ecd38](https://github.com/syncrea/stillscan/commit/47ecd38))
- **ui:** describe elements, events, labels and tokens ([f3b8cb9](https://github.com/syncrea/stillscan/commit/f3b8cb9))

### 🤖 CI

- keep releases and deployments off until they are switched on ([b697570](https://github.com/syncrea/stillscan/commit/b697570))
- run the browser tests in a job of their own, one package at a time ([9939179](https://github.com/syncrea/stillscan/commit/9939179))

### ❤️ Thank You

- Gion Kunz @chartist-js