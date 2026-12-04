# Maintaining the user guide

The README, illustrated PDF and AI setup and migration guide document the standalone edition. Review all three whenever user-facing behaviour changes, including source discovery, accepted syntax, identities, compilers, rendering, diagnostics, editing and sync, presenter controls, cache retirement, shutdown and distribution. A change without documentation impact does not require a PDF rebuild.

- Edit the complete copyable examples in `../README.md`. Keep the `guide-example` markers immediately above their fences. The build reads the examples directly from those fences.
- Edit the manual and TikZ diagrams in `user-guide.tex`. For screenshots in `figures/`, use the standalone example in a disposable copy and capture only the browser content. For the live comparison, capture the same reveal in both views with neutral public marks and a neutral private note. Check that the script and toolbar appear only in the presenter capture. Adjust callouts in the TeX source if a control moves.
- For rehearsal PDF illustrations, capture the standalone export dialog and render actual PDFs produced by the browser. Use neutral scripts and notes. Check both layouts and a mathematical script that continues across a page break.
- Rebuild with XeLaTeX from TeX Live with TikZ, TeX Gyre, Latin Modern, AMS math and BBM available. These are maintainer dependencies for the guide. The finished PDF requires an ordinary PDF reader.
- Run the following from the application folder in PowerShell. The script compiles three times to settle navigation in a temporary folder, checks key diagnostics, writes the PDF beside the README and removes its build directory.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\docs\Build-UserGuide.ps1
```

After a user-facing revision, verify the changed workflow, compare the two formats, inspect every rendered page and check links and bookmarks. Review screenshots, PDF metadata, source examples and links for private information before distribution. Keep the final referenced images and editable sources with the PDF.

