# Outpost Recorder, the bug-report extension

The Browser panel's Record button, for someone who isn't at the outpost: a teammate records a bug in their own Chrome, and the report comes back as a file to import or through a one-time upload link. It makes the same version-1 report (`src/shared/bugreport.ts`) the in-app recorder does, from the same code: the page-side script is `RECORDER_SCRIPT` as it is, and the steps, masking and redaction are `src/shared/reportbuild.ts`, built into the extension.

## Build it and hand it over

```bash
npm run recorder:build
```

That makes `extension/recorder/dist/`, which Chrome loads with **Load unpacked** on `chrome://extensions` (Developer mode on).

```bash
npm run recorder:pack
```

That builds it and makes `extension/recorder/outpost-recorder-<version>.zip`, with `HOW-TO-INSTALL.txt` inside: send that.

## Getting a report back

- **A file.** The teammate presses "Save as a file" and sends you the `.zip`. In the Browser panel's reports menu, choose **Import a report…**. No network is involved.
- **A link.** In the same menu, choose **Ask for a bug report…**, give the address the teammate reaches your outpost at, and send them the link. They paste it into the extension and press Send. The link takes one report, lasts a day, and opens nothing else (`POST /api/report-inbox`, `src/services/browser/reportlinks.service.ts`).

  A teammate outside your network needs a way to reach the address you give. If something in front of the outpost asks for a password first, an upload can't get through it: the extension says so, and a file is the way.

Either way the outpost trusts none of it: the archive is unpacked in memory, the report is rebuilt field by field and redacted again, the pictures are checked and rewritten, and the report is marked as having come from outside (`src/services/browser/reportimport.service.ts`).

## What it asks of the browser

`activeTab`, `scripting` and `storage`, and nothing standing: pressing its button on a page is what lets it into that page, until the tab goes to another site. Sending through a link asks, at that moment, for leave to reach that one address, and gives it back after the upload, whether it went through or not. The browser may close the popup to ask; the service worker does the sending, so the report still goes once leave is given, and the popup says how it went the next time it's opened.

What follows from that: a recording that crosses to another site waits until the button is pressed there; requests the page made before the recorder was in the page are listed without their bodies; and a request's body is read only for `fetch` and `XMLHttpRequest` (the extension has no debugger access, by choice), for the same requests the in-app recorder keeps bodies of.

## Where things are

- `src/capture.ts` is the recording and the report made of it, with no browser in it (tested by `tests/integration/recorder-capture.test.ts`).
- `src/background.ts` is the service worker: it holds the recording, puts the recorder into the page, takes the pictures and sends the report.
- `src/inpage.js` watches the page's own console and requests; `recorder.js` (made by the build) is the page-side recorder.
- `src/popup.*` is the popup.
- `tests/integration/recorder-extension.test.ts` loads the built extension into a Chromium and records with it.
