# Maintaining Beamer Presenter Studio

## Check a change

Run the core tests from the app folder with `node --test`. Record failures and skipped checks separately. For browser tests, use a fresh PowerShell window. Set `STUDIO_BROWSER_PATH` to the full path of the Brave or Chrome executable. If Playwright is installed elsewhere, set `STUDIO_PLAYWRIGHT_MODULE` to its `index.mjs`. These are variables for that PowerShell window only.

| Check | Setting and command |
| --- | --- |
| Private drafts, invalid text encoding and keyboard focus during a file conflict | Set `STUDIO_LIFECYCLE_BROWSER` to `preparation` and run `node --test tests/lifecycle-browser.test.mjs`. |
| Revision switching, slide retirement and restart | Use the same command with `STUDIO_LIFECYCLE_BROWSER` set to `inactive`. Keep the desktop available for the browser windows. Allow several minutes for old slides to expire. |
| Ten consecutive title edits and script associations | Set `STUDIO_IDENTITY_BROWSER` to `1` and run `node --test tests/identity-browser.test.mjs`. |

Those tests create their own temporary apps. For tests that use `STUDIO_BROWSER_TEST_URL`, launch a disposable copy with the sample deck and keep a studio tab open. Use the loopback address printed by that copy. If testing external edits, set `STUDIO_BROWSER_TEST_SCRIPT` to the absolute path of **that copy's** `source/script.md`. Run tests that share the same files one at a time.

`node --test --test-concurrency=1 tests/browser.test.mjs tests/annotation-browser.test.mjs tests/presentation-browser.test.mjs tests/rehearsal-export-browser.test.mjs`

## Measure performance

Use the same deck, browser, display size and power settings for both versions. Time a first build, a launch with prepared slides and reopening a running studio separately. For a rebuild, compare the slide bytes and frame associations before comparing times. For editing, check typing with a large notes file, returning to the original text, and a second edit made while Save is in progress. For projection, measure the time to the correct decoded slide and marks. Record the median and slowest run alongside the number of trials. A faster individual operation alone cannot establish the speed of the whole presentation.

## Media and script colours

Keep data/media out of public builds, including all manifests, originals and posters. Use a disposable neutral workspace for browser tests. Insert a local WebM between reveals, save a coloured explanation, replace the file and check the original frame script, PDF page numbers and metadata after a rebuild. Verify muted Audience View, seeking, blackout, public marks and restoration against Presenter View. Keep the previous manifest and all user imports. Retire only generated previews with verified hashes once both versions release them. For tests/media-browser.test.mjs, set STUDIO_BROWSER_TEST_URL to a disposable workspace with no media and STUDIO_DISPOSABLE_MEDIA_TEST_VIDEO to an absolute path to a seekable local video over three seconds long. The test writes a private cue and leaves the import in that disposable fixture. Run node --test tests/media.test.mjs for deterministic sequence, export, privacy and colour checks.

## Maintaining the user guide

The README, illustrated PDF and AI setup and migration guide document the standalone edition. Review all three whenever user-facing behaviour changes, including source discovery, accepted syntax, identities, compilers, rendering, diagnostics, editing and sync, presenter controls, cache retirement, shutdown and distribution. A change without documentation impact does not require a PDF rebuild.

- Write user-facing PDF and Markdown in plain British English. Explain unfamiliar terms where users first need them. For important workflows, name the actual file, menu or control, state what the reader should see, and include a safe recovery step. Keep beginner instructions together and put technical detail where it can be looked up.
- Keep the manual route complete. In the AI guide, keep each prompt self-contained and selectable, state the required capabilities, and explain inputs and expected results. Keep original files, privacy boundaries and explicit approval requirements inside applicable prompts. Verify real interface labels and treat cloud processing and local file access as separate questions.
- Test a neutral walkthrough against the launcher. When updating a prompt or code example, copy the text in its published form and check the result before using it. Record whether a step was exercised, simulated, or checked against official instructions. Use actual captures for interface illustrations and keep them large enough to read.

- Edit the complete copyable examples in `../README.md`. Keep the `guide-example` markers immediately above their fences. The build reads the examples directly from those fences.
- Edit the manual and TikZ diagrams in `user-guide.tex`. For screenshots in `figures/`, use the standalone example in a disposable copy and capture only the browser content. For the live comparison, capture the same reveal in both views with neutral public marks and a neutral private note. Check that the script and toolbar appear only in the presenter capture. Adjust callouts in the TeX source if a control moves.
- For rehearsal PDF illustrations, capture the standalone export dialog and render actual PDFs produced by the browser. Use neutral scripts and notes. Check both layouts and a mathematical script that continues across a page break.
- Rebuild with XeLaTeX from TeX Live with TikZ, TeX Gyre, Latin Modern, AMS math and BBM available. These are maintainer dependencies for the guide. The finished PDF requires an ordinary PDF reader.
- Run the following from the application folder in PowerShell. The script compiles three times to settle navigation in a temporary folder, checks key diagnostics, writes the PDF beside the README and removes its build directory.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\Build-UserGuide.ps1
```

After a user-facing revision, verify the changed workflow, compare the two formats, inspect every rendered page and check links and bookmarks. Review screenshots, PDF metadata, source examples and links for private information before distribution. Keep the final referenced images and editable sources with the PDF.

For Audience View changes, run the presentation snapshot and browser recovery regressions. Use `STUDIO_LIFECYCLE_BROWSER=inactive` with `node --test tests/lifecycle-browser.test.mjs` and set `STUDIO_BROWSER_PATH` to the installed Chrome or Brave executable to exercise a minimised Windows audience window during revision adoption. For desktop acceptance, use an actual browser window with its ordinary background policies and check both maintained editions. Start a live presentation, minimise its separate audience window using the Windows title-bar button, advance several reveals in the studio, and restore the audience window without navigating again. Check the current reveal, completed public marks and Black Screen. Repeat with an inactive tab and an extended minimisation. Record the browser version and distinguish these checks from controlled interruptions.


For Script Panel and Public Ink control changes, run the browser tests in `tests/script-lock-ink-browser.test.mjs`. Use `STUDIO_BROWSER_TEST_SCRIPT` only with a disposable Markdown source. That test edits the file externally and checks the explicit Save and conflict-review workflows while the panel is locked.
