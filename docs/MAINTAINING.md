# Maintaining the user guide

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
