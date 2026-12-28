# Device lab

Measures on a real phone what the design only assumes: granted resolution,
frame rate, time and memory for a burst, WebGL2 limits, the speed of merging,
sharpness scoring and page detection. No picture leaves the phone.

## Run it

1. On the computer, in the repository: `pnpm lab`. It builds the page and
   prints its address, for example `https://192.168.1.20:5180/`.
2. On the phone, in the same Wi-Fi, open that address. The browser warns about
   the certificate, because it is self-signed. Choose "Advanced" and continue.
3. Point the main camera at a printed page in normal light, tap **Start
   measuring**, allow the camera and hold still for about 30 seconds.
4. The results appear as text and are saved on the computer in
   `apps/lab/results/` (ignored by git). If saving fails, use the copy button.
5. If the phone has several rear cameras, choose another one and measure
   again. Stop the server with Ctrl+C.

Anyone in the same network can open the page and send it reports while it
runs. It serves only the built page and the model folder.

## Find out where the time goes

`/speed.html` takes one tap and less than a minute. It answers what the
scanner's timeline cannot: which way to read a camera frame is the fastest on
this phone, and how much the two workers of the scanner slow each other down.
It opens the largest 4:3 picture and measures on real, new camera frames:

- several ways to get the brightness that the sharpness is measured on, and to
  get the small picture that the detection starts from,
- the model alone, and while the other worker merges,
- one merge and one read, split into shaders, upload, passes and readback,
- the ways to read a frame once more while the model runs.

It saves by itself, as `...-speed-...`. The stopwatch makes the GPU finish
after every part, so the parts together take a little longer than in the
scanner.

### Test merging in any light

Frames are only merged when they are noisy. The button **Only test merging, in
any light** on `/speed.html` sets that limit to 0, so it works by day too:

1. Point the camera at a printed page and tap the button.
2. Hold still when it says so, for four seconds.

It saves by itself, as `...-speed-...`. The line `merging` tells how many of the
frames that were tried fitted over each other. In the timeline, each frame that
did not fit says why: too few places found again, too large an error, or how far
the page had moved. No picture is saved.

## Find out whether the exposure can be limited

`/exposure.html` takes one tap and less than a minute. In dim light a phone
exposes for long, and a moving hand blurs the picture. The page finds out
whether a web page can prevent that:

1. Lay a printed page under a lamp, best in the evening. Let it fill the picture.
2. Tap **Start** and hold still.
3. After about half a minute the page asks you to move the phone slowly from side
   to side. Go on until it says "Hold still again".
4. Wait for the verdict: works, works in part, has no effect, or not offered. It
   saves by itself, as `...-exposure-...`.

How to read the numbers:

- **Light** is what the frames show, not what the browser says about its
  settings. The camera's tone curve bends it, so 337 % instead of 400 % is fine.
- **Still** compares exposure times at the same light. The noise rises with the
  ISO, and is the figure the scanner decides by.
- **Moving** shows the blur: compare the sharpness of 10 and 33 ms.
- **Stripes** come from lamps that flicker at 100 Hz. Compare with 10 and 20 ms,
  which cannot have any. On an upright phone they mostly run along the width,
  because the sensor lies on its side. At exactly 20 or 25 frames per second they
  stand still and are not seen.

The camera goes back to automatic at the end, also after an error or when you
leave the page.

## Scan with it

The same server has two pages that scan with the published packages, like an
app would:

- `/scanner.html` is the complete `<stillscan-scanner>`. After **Done** it
  shows the pages with their size, a download and the technical facts of each:
  granted camera size, strategy, frames used, why it stopped, noise, and why it
  fell back to a single frame. The numbers are saved in `apps/lab/results/`
  without a tap: after every finished page, and again after **Done** and
  **Cancel**. Each file has all numbers since the page was opened, so the
  newest one is enough. For every capture it says when the picture was taken
  (`shutterToPictureTaken`) and when the page was ready (`shutterToPage`).
  `stillToPictureTaken` is what a person feels: the time from the first frame
  that showed the page at rest. `light` has the noise, the brightness, and the
  exposure if the scanner set it.
  **Save the numbers** saves once more, for example after a failed start.
  `model-loaded` says where the time of loading went: the download of each file
  with its size on the wire, compiling, and starting the model. The server sends
  the files compressed and lets the browser keep them, so the second visit shows
  the time without the network.
- `/scan.html` is a bare page that shows every hint, code and timing while it
  scans, and lets you choose the resolution.

## Phones of other people

The website has a page at `/phone-test/` that leads somebody through three
scans and the merging test on their own phone. No page links to it: send the
address. It sends nothing. People get one HTML file at the end and pass it on
themselves.

1. Put the files you receive into `apps/lab/results/` (ignored by git). Never
   commit them: they can hold pictures of what somebody scanned.
2. Open one with a double click to read it. At the end it has everything the
   scanner reported, as JSON.
3. `pnpm phone-tests` compares all of them, `pnpm phone-tests <file> ...` only
   some. It also reads the text that people copy where they cannot save a file;
   save that as `stillscan-test-<phone>.txt`.

How to read the tables:

- **Held still** is the time from the first frame that showed the page at rest
  until the picture was taken, and **Page ready** the time from the shutter to
  the finished page.
- **Noise** is that of one frame, and after the arrow what merging left of it.
- **Site build** changes with every deployment. The version of a package does
  not tell two of them apart.
- An iPhone does not name its model, so people type it. Safari also reports an
  old iOS version; its own version is right.
- `page-crashed` means that the page ended without being told, which is most
  likely a lack of memory.

The format is defined in `apps/docs/src/lib/phone-test-report.ts`.

## Choosing the longest exposure

`/scanner.html` can limit the exposure time, so that a moving hand blurs less.
"Longest exposure of a frame" is at the top before the camera starts, next to the
model, and offers off, 10 ms and 5 ms. Changing it reloads the page. The choice
stays in the address (`?exposure=10`, `?exposure=5`; off needs none). It is off by
default until a phone has shown that the limit burns out no page any more.

While you scan, a small line at the top says which model and limit are active and
what the camera is set to right now. In the report:

- `exposureLimit` at the top is what was chosen.
- `Light of the pages` has one line per capture: time, ISO and brightness. "Too
  bright" means above 0.85: thin and light print is lost there.
- `exposure` of every capture is what the scanner set, or "automatic, unknown". In
  dim light it can be longer than the limit.
- `pictureFollowsExposure` is "yes" once the picture was seen to follow. After the
  first page it gets darker for a moment to find that out.
- `Exposure limit` lists every change and the light that caused it. Many changes
  in steady light would mean that the brightness pumps. `givenUp` says why the
  camera stayed automatic.

To compare, scan the same page with 10 ms and with off, once holding still and
once with a slightly moving hand, under a lamp and in dim light.

## Choosing the model

Both pages have a switch between our own model, the default, and DocAligner. On
`/scanner.html` it is above the scanner before the camera starts, together with
the exposure, and above the results. Changing it reloads the page, so download
pages you want to keep first. The choice stays in the address
(`?model=docaligner`), and every saved report names the model.

## Choosing the resolution

"Resolution to ask for" changes what the next run requests:

- **4K, 16:9** is the default of this measurement. The SDK itself asks for the
  largest 4:3 picture, up to 4096 x 3072.
- **Largest 4:3 picture** asks for the camera's reported maximum. It shows
  whether a phone grants it and how fast it is then.
- **1080p only** simulates a phone that offers no more. It accepts nothing but
  1920 x 1080 (1080 x 1920 upright) and prefers a mode of the camera itself.
  Look at `scaling` at the top of the report: with `crop-and-scale` the browser
  made a larger picture smaller, which is cleaner than a real 1080p camera, so
  such a run flatters the result. If the phone refuses, the camera step fails
  and says so.

Every measurement uses the size that was really granted. What was asked for and
what was granted stand at the top of the report and in the file name, for
example `...-android-asked-1080p-got-1080x1920.txt`.

## The detection model

The model is not in the repository. Put any `.onnx` file into
`apps/lab/models/` (ignored by git), for example DocAligner's
`lcnet100_h_e_bifpn_256_fp32.onnx`, and reload the page. Without one, that
measurement is reported as skipped. The input is a test pattern: this measures
time, not whether pages are found.

## When the phone cannot reach the computer

The server runs in WSL2. How the phone gets there depends on the networking
mode in `C:\Users\<you>\.wslconfig`:

- **`networkingMode=mirrored`**: WSL shares the computer's address, and the
  printed address is right. The Hyper-V firewall has to let the port in. Check
  in PowerShell:

  ```powershell
  Get-NetFirewallHyperVVMSetting -PolicyStore ActiveStore -Name '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}'
  ```

  With `DefaultInboundAction : Allow` nothing is needed. With `Block`, allow
  just this port in PowerShell as administrator:

  ```powershell
  New-NetFirewallHyperVRule -Name stillscan-lab -DisplayName 'stillscan device lab' -Direction Inbound -VMCreatorId '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -Protocol TCP -LocalPorts 5180
  # afterwards: Remove-NetFirewallHyperVRule -Name stillscan-lab
  ```

- **NAT (the default without that line)**: WSL has an address of its own that
  only the computer can reach. Forward the port in PowerShell as administrator
  and open the computer's own Wi-Fi address on the phone:

  ```powershell
  netsh interface portproxy add v4tov4 listenport=5180 listenaddress=0.0.0.0 connectport=5180 connectaddress=$((wsl hostname -I).Split()[0])
  New-NetFirewallRule -DisplayName 'stillscan device lab' -Direction Inbound -Protocol TCP -LocalPort 5180 -Action Allow
  # afterwards: netsh interface portproxy delete v4tov4 listenport=5180 listenaddress=0.0.0.0
  #             Remove-NetFirewallRule -DisplayName 'stillscan device lab'
  ```

Also check that the phone is not in a guest Wi-Fi and that no VPN is active on
either side.

## Reading the numbers

- Copying a frame can look almost free, because browsers put the work off. The
  real cost then shows in the upload time of the merge.
- "Megabytes" of a burst is computed at four bytes per pixel. Browsers do not
  tell what bitmaps really take; the heap numbers do not include them.
- Merging is a stand-in for the real one: 10 warps, a mean, then 10 warps with
  outliers weighted down, and one read-back.
