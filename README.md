# Beamer Presenter Studio

Rehearse a Beamer presentation with a private speaking script, upcoming slides and a timer. In live Presenter View, draw on the compiled slide from your laptop. A separate Audience View shows the slide and its public marks or a black screen. The Windows launcher opens the studio in your desktop browser.

This distribution is release candidate **0.1.0-rc.2**. See the [changelog](CHANGELOG.md) and [licensing and dependency notes](THIRD_PARTY_NOTICES.md) before publishing or redistributing it.

- [Illustrated User Guide (PDF)](Beamer%20Presenter%20Studio%20-%20User%20Guide.pdf)
- [Setup and migration guide, with optional AI prompts](AI_Setup_and_Migration_Guide.md)
- [Neutral compatibility reference](AI_Setup_and_Migration_Guide.md#neutral-compatibility-reference)

## Quick start

1. Put the complete **Beamer Presenter Studio** folder in a writable location, such as Documents. If it came in a ZIP, use **Extract All** first.
2. Check [the prerequisites below](#install-or-check-the-prerequisites). A prepared sample can open with just Node.js and a browser. A first or replacement build also needs TeX and Poppler.
3. In File Explorer, double-click **Launch Presenter Studio.cmd**. The launcher opens a local browser tab. If the tab does not open, copy the address printed by the launcher into your browser. Allow a few minutes for the first build if the cache is missing.
4. Find *From Samples to Averages* in **Workspace**. Advance with **Right Arrow**. Each overlay is one reveal of a Beamer frame, and the frame keeps its script across those reveals. Open **Rehearsal** and choose **Start timer** to try a timed run.
5. Try **Present → Open audience window**. Return focus to the studio and advance another reveal. The separate audience window follows the slides. When finished, choose **End presentation → End and blank**.
6. Close the audience window and use **Settings → Exit Application**. Save a draft if you want to keep it.

## Install or check the prerequisites

| When | Tools |
| --- | --- |
| Every launch | Windows, its included Windows PowerShell, a current desktop browser and Node.js 20 or later. For a new install, use a currently supported Windows LTS branch. Node 24 LTS was exercised here. |
| First slide build and later rebuilds | A supported engine from a TeX distribution such as TeX Live, the document's packages and fonts, and Poppler's `pdftocairo` and `pdftotext`. An existing Windows TeX Live may provide both Poppler tools. |
| Script maths and language review | Bundled browser fonts, KaTeX, spelling data and local rules. Keep `web/vendor/` with the app. |

Use Windows 11 x64 for the verified workflow. This release has a Windows launcher. Windows 10 x64 and Windows on Arm were not independently verified. It has no supported launcher for macOS or Linux. Display detection depends on browser support and permissions. You can move the Audience View manually when detection is unavailable.

To check installed tools, open **Start**, type **PowerShell**, and run these commands. PATH is the ordered list of folders searched when you run a command. A working version check prints a version. A successful `kpsewhich` prints the matching package's file path.

```powershell
node --version
pdflatex --version
pdftocairo -v
pdftotext -v
kpsewhich beamer.cls
kpsewhich bbm.sty
```

Reuse compatible installations. The [step-by-step installation guide](AI_Setup_and_Migration_Guide.md#check-and-install-the-software) covers official downloads, custom install locations, multiple versions, per-launch PATH, offline use and missing permissions. No npm setup, programming tools or AI account is needed.

## Bring your own deck and script

**Adapt only what is strictly necessary for technical compatibility. Preserve everything else.** Keep the originals byte for byte. Use direct integration or existing configuration first. If technical adaptation is required, use a separate working copy. Keep original themes, layout, typography, maths, spoken wording and formatting. Obtain explicit approval before consequential compromises or replacing a working setup. Use the [migration and validation steps](AI_Setup_and_Migration_Guide.md#migrate-and-check-your-materials) to check the source, rendered slides, script and actual app.

- Use a separate Studio working folder for a different presentation. Keep the complete project under its regular `source/` directory, preserving relative dependencies. A single top-level Beamer main document can keep its `.tex` name. If several qualify, `presentation.tex` is preferred. Keep the sample main out of discovery when you use your own.
- Use a UTF-8 script at `source/script.md`. Each scripted frame can use a `## ` heading and an immediate next-line identity comment pointing to its TeX frame ID or unique frame label. Titles and headings can change independently. Keep existing IDs when retitling or moving a frame. Give independently copied frames and sections fresh IDs.
- pdfLaTeX is the default. To use XeLaTeX or LuaLaTeX, put `% !TeX program = xelatex` or `% !TeX program = lualatex` on its own line in the first 15 lines of the main document. Shell escape is disabled. Compiled PDF, PowerPoint and other non-Beamer decks require a working-copy route such as a Beamer wrapper or reviewed reconstruction. See the [compatibility matrix](AI_Setup_and_Migration_Guide.md#decide-what-can-be-reused).
- Check **Slide build** after the first build. Confirm the file, frame and reveal counts, correct links, visual fidelity and any unmatched content. Leave ambiguous script passages for review.

## Rehearse and present

| To do this | Use this |
| --- | --- |
| Navigate by reveal or logical frame | **Left/Right** for reveals, **Shift + Left/Right** for frames. Use **Show navigator** or **Search** to jump to a slide. |
| View the slide by itself | Press **F** outside the editor. In live slide-only fullscreen, choose **Navigate** to use the left and right edge controls. Press **Esc** to return. |
| Switch between light and dark | Use the moon or sun button next to **Settings** in the main header. The choice is saved in your browser. It changes the Studio interface. Your deck keeps its compiled appearance. |
| Edit or review a script | Choose **Edit** for Markdown and maths with a live preview. Choose **Save** or press **Ctrl+S** to write the draft. Use **Review** for overlapping external edits. The **Script guide** and **Language review** are in Settings. |
| Prepare private material | Use **Presenter notes** for rehearsal annotations, private notes and pronunciation, and **Q&A** for anticipated questions. Save these separately in their dialogs. |
| Project the talk | Use **Win+P → Extend**, open **Present → Open audience window**, and move only that window to the public screen. Enter fullscreen in Audience View, then return focus to the studio to navigate or annotate. Audience View displays public marks with the slide. The script, preparation and editing controls stay on your laptop. |
| Pause or end projection | Use **Black screen** or **B** in the studio to blank the deck. When finished use **End presentation → End and blank** and disconnect or switch off the projector before closing the black window. |

## Annotate a live slide

1. Choose **Present → Open audience window**, place Audience View on the public display, and return focus to your private slide panel. Choose **Public ink** at the upper left of the slide. The toolbar is also available in private slide-only fullscreen.
   Collapse the toolbar to uncover the slide while keeping the current tool. Choose **Navigate**, or press Esc with the annotation surface focused, to stop drawing.
2. Choose **Laser** and move over the equation to point temporarily. Use **Pen** to write or **Highlighter** to trace a hypothesis with a translucent stroke. Click a swatch or **Custom colour** and adjust **Thickness** where available. For a diagram, choose **Shape**, choose a **Shape type**, then drag. The choices are rectangle, circle, ellipse, line and arrow. To shade a closed shape, check **Fill** and adjust **Opacity**.
3. Choose **Text**, click the slide, enter a short label in plain Unicode and choose **Place text** or press **Enter**. Use **Text size** to adjust the size. To change an existing mark, choose **Select** and click the mark. Drag the mark to move it or drag its bottom-right handle to resize. Use **Edit text** for a selected label. Choose **Navigate** to return to ordinary navigation.
4. Use **Eraser** on an incorrect mark, then **Undo** to restore it or **Redo** to repeat the removal. Use **Hide ink** to temporarily hide the live marks and **Show ink** to restore them. **Clear slide** removes the current reveal's marks. **Clear session → Clear all marks** clears the whole session. Choose **Keep marks** to cancel.
5. In **Navigate**, advance to the next reveal and return. Your marks are attached to the reveal on which you made them. Close and reopen Audience View during the same live presentation to recover the active slide and its current public marks.

Public slide annotations belong to the current live presentation session. They disappear when the presentation ends or the app closes. They are separate from your deck files and from the saved preparation under **Presenter notes**. Check the external display before you present. [Illustrated walkthrough and presenter–audience comparison](Beamer%20Presenter%20Studio%20-%20User%20Guide.pdf).

## Export a rehearsal PDF

1. Open **Settings → Export Rehearsal PDF**. Choose the entire presentation, the current frame, or a custom range such as `3-5, 12, 18-21` in a deck of at least 21 frames. For the bundled sample, use `2-4`. A logical frame can have multiple compiled slide pages. Choose compiled pages when you want exact reveals by page number.
2. The default pairs each frame's final reveal with its speaking script on a landscape A4 sheet. Choose first or all overlays for a different reveal sequence. The script appears once per frame, with a reference on later reveals. Use the stacked portrait layout for reading on a narrow screen. Long scripts can continue onto additional PDF pages.
3. Use the saved script or deliberately include the current in-app draft. Exporting a draft leaves the script file as it was. Planned timing, saved private preparation and current committed public ink can be included deliberately. Treat the PDF as private whenever it contains speaking text or private preparation.
4. Open the preview and check the selection and included material. Select **Print / Save PDF** and use the browser's **Save as PDF** destination. In the file dialog, choose a folder and filename, then save. Open the saved `.pdf` in File Explorer to check the result. You can transfer that file to an authorised device and read it with a PDF viewer offline.

Use the print command from the export preview. If the preview is blocked, allow the Studio's local pop-up or try again. Check A4, orientation, margins and **Headers and footers** if the browser overrides the layout. A cancelled print dialog leaves the rehearsal document available to print again. Export uses the desktop browser and the Studio's existing slide and script resources. Compiled SVGs with masks or filters use high-resolution slide images in the print output to preserve their appearance. The speaking script remains selectable. See the [illustrated walkthrough](Beamer%20Presenter%20Studio%20-%20User%20Guide.pdf).

## Rebuild, troubleshoot and move

- **The app will not open.** Run the version checks and use the local address the launcher prints. If your first cache needs building, close the studio, open PowerShell in the app folder and run `node tools/prepare.mjs` to see the build result.
- **Slides look stale or a build failed.** Open **Slide build** and check the first error, then correct the dependency or source and save. A previous valid revision can stay visible. During a live presentation, choose **Review slide update → Use rebuilt slides** when you are ready to switch.
- **A script is missing.** Check `source/script.md`, its adjacent comment and the frame ID. Restore established references and keep unmatched text. Check **Review** after any overlapping external edit.
- **A projector shows the workspace.** Switch Windows from **Duplicate** to **Extend**, move only the separate audience window, then verify the public screen.
- **A public mark is missing.** Check that Presenter View is live and the audience is showing the same reveal. If the toolbar offers **Show ink**, choose it. If the audience window lost its connection, reopen it from Presenter View. An ended session clears its marks.
- **You need to back up, move or update the studio.** Save script and preparation separately and exit through **Settings → Exit Application**. Let the service release the port and files. Back up all of `source/` and `data/`, including `data/Preparation.json`. To move, take the full folder. Browser preferences and your personal dictionary can depend on the profile, address and installation. Preserve user materials and vendor notices when updating. To share the app, use a clean copy and review sources, notes and generated assets for private material.

## Neutral example

In a separate Studio working folder, place these files at `source/presentation.tex` and `source/script.md`. The first frame has two reveals and one script. The second has one reveal. The IDs belong to this example.

<!-- guide-example: beamer -->
```latex
\documentclass{beamer}
\usepackage{amsmath,bbm}
\begin{document}
% presenter-frame-id: f-opening
\begin{frame}{Opening}
  Welcome.
  \pause
  The first example is ready.
\end{frame}
\begin{frame}[label=mean]{The arithmetic mean}
  \[
    \overline{x}=\dfrac{1}{n}\displaystyle\sum_{i=1}^{n}x_i
  \]
\end{frame}
\end{document}
```

<!-- guide-example: script -->
```markdown
# Two frames, three pages

## Opening [0:20]
<!-- presenter-script-id: s-0f573da5-2d02-4ae2-8c1e-5610bb340d50 frame: f-opening -->

Welcome the audience. Advance once for the example.

## The mean [0:30]
<!-- presenter-script-id: s-2da23f83-aa72-4d5f-9743-95e58b026ebb frame: label:mean -->

For $n\ge 1$, take the average $\overline{x}$.

\[
\overline{x}=\dfrac{1}{n}\displaystyle\sum_{i=1}^{n}x_i
\]

An indicator such as $\mathbbm{1}_A$ takes values 0 or 1.
```

On launch, step through both Opening reveals, then verify the mean frame and its maths. Change a title only in a disposable copy and verify that its script stays linked.

## Maintainer checks

Run `node --test` in the application folder. TeX and Poppler are needed for the build and shutdown fixtures. For the optional browser tests, launch a neutral disposable copy with the Windows launcher, set `STUDIO_BROWSER_TEST_URL` to its printed loopback address, and run `node --test tests/annotation-browser.test.mjs tests/presentation-browser.test.mjs tests/rehearsal-export-browser.test.mjs`. Use an available Playwright installation and a compatible Chromium browser. The public launcher needs neither Playwright nor npm.

## Third-party notices

Keep the bundled [KaTeX and mathematical font notice](web/vendor/KaTeX-LICENSE.txt), [BBM font notice](web/vendor/BBM-LICENSE.txt), and [SCOWL spelling word list notice](web/vendor/SPELLING-NOTICE.txt) with their corresponding files. The guide embeds TeX Gyre, Latin Modern, American Mathematical Society and BBM fonts in the PDF. Their font packages are available through TeX Live. [TeX Gyre](https://ctan.org/pkg/tex-gyre), [Latin Modern](https://ctan.org/pkg/lm), [AMSFonts](https://ctan.org/pkg/amsfonts), [BBM](https://ctan.org/pkg/bbm).

For maintainers, see [guide maintenance](docs/MAINTAINING.md). Run `node --test` from the app folder for the core suite. Live-build tests need TeX and Poppler, and opt-in browser tests use a separate Playwright installation and disposable test data.

