# Changelog

## Unreleased

- Insert, reorder and replace local videos and GIFs between Beamer reveals. Keep media scripts private and show labelled stills in rehearsal PDFs.
- Press Space or click the slide area to play or pause a video. Drawing tools and fullscreen navigation keep their usual controls.
- Synchronise video controls, public ink and blackout with muted Audience View. Recover the current playback position after inactivity.
- Return to reading on outside clicks, expand script and ink colours and distinguish zero in ordinary Windows text.
- Add media and interaction regressions, illustrated instructions and guidance for moving presentations safely.

- Speed up Windows startup, reuse unchanged slide files and reduce repeated work during editing and background checks.
- Keep the script toolbar within narrow panels and preserve keyboard focus when reviewing external note changes.
- Expand regression tests and update maintenance and AI troubleshooting guidance.

- Add a browser-persisted Script Panel lock. Keep draft reading, explicit Save and external Markdown review available while editing is locked.
- Close the floating Public Ink toolbar on outside clicks and taps. Keep the selected tool and pass the first gesture through to the slide or control.
- Add Script Panel and Public Ink browser regressions and update the illustrated User Guide.

- Esc returns from script editing to reading and keeps the unsaved draft. An open suggestion menu, formatting toolbar or dialog is dismissed first.
- The local session announces newer presentation snapshots even if live broadcasts are missed. Audience View can start while hidden and can recover from delayed or failed slide loads.


- Audience View catches up automatically after minimisation, tab inactivity or a temporary interruption. The studio keeps the current reveal, active revision, committed public ink and black-screen state ready while the window is hidden.
- Adds missed-update and stale-state regressions, plus a Windows browser check for adopting a rebuilt deck with Audience View minimised.


## 0.1.0-rc.2 · 4 December 2026

- Adds Rehearsal PDF Export for selected frames or compiled pages. Choose A4 landscape or stacked portrait, review the layout and use the browser’s Save as PDF destination.
- Preserves authored script headings, formatting and maths. Continuation pages and overlay references keep scripts readable without duplicating them. Draft text, timing, private preparation and live public ink have explicit controls.
- Adds illustrated instructions and range, snapshot and browser export regression tests. Export uses the existing desktop browser and bundled rendering assets.

## 0.1.0-rc.1 · 3 December 2026

- Adds a live public annotation layer with a laser, pen, highlighter, text, shapes, selection and an object eraser. Marks are retained per reveal for the presentation session.
- Keeps the audience on the fitted compiled slide with synchronised public marks. Black Screen and audience reconnection preserve the selected reveal and committed marks. Public text accepts Unicode plain text.
- Adds clear, hide, undo and redo controls. When a rebuilt deck is adopted, the studio carries marks to byte-identical slides with matching frame and reveal identities.
- Ships the neutral sample and its single prepared slide revision, an illustrated PDF, a setup and migration guide, and regression tests.

The verified environment uses Windows 11 x64 and Chrome. A physical projector, a separate clean Windows machine, and system-wide DPI changes require separate verification. See the licensing notes for decisions outstanding before publication.
