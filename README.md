# Beamer Presenter Studio

Beamer Presenter Studio is a Windows app for practising and giving a talk. It puts your slides beside your speaking script and a timer. When you present, you can put just the slides and any public marks on a second screen. You can also save slides and scripts together as a rehearsal PDF. The launcher opens the studio in your desktop browser.

- [Illustrated User Guide (PDF)](Beamer%20Presenter%20Studio%20-%20User%20Guide.pdf)
- [Setup and migration guide, with optional AI prompts](AI_Setup_and_Migration_Guide.md)
- [Neutral compatibility reference](AI_Setup_and_Migration_Guide.md#neutral-compatibility-reference)

## Start here

| If you want to… | Start with… |
| --- | --- |
| Try the app before bringing your own files | [Quick start](#quick-start) |
| Find out what is already installed | [Check the software](#install-or-check-the-prerequisites) |
| Bring a Beamer deck, a PDF, PowerPoint slides or existing notes | [Bring your own deck and script](#bring-your-own-deck-and-script) |
| Practise without a projector or save a copy for a phone | [Practise on one screen](#practise-on-one-screen) or [export a rehearsal PDF](#export-a-rehearsal-pdf) |
| Ask an AI assistant for help | [Choose and copy a prompt](#optional-ai-help) |

## Quick start

1. Open **File Explorer** with **Windows key + E** and go to the folder you received. If it came as a ZIP file, right-click the ZIP, choose **Extract All**, choose a folder you can write to, such as Documents, and open the extracted folder. Keep the app's files and folders together. On Windows 11, **View → Show → File name extensions** displays endings such as `.cmd` and `.pdf`. [Microsoft's File Explorer instructions](https://support.microsoft.com/en-gb/windows/experience/fileexplorer/file-explorer-in-windows) · [ZIP instructions](https://support.microsoft.com/en-us/windows/experience/storage-filemanagement/zip-and-unzip-files)
2. Check [the software below](#install-or-check-the-prerequisites). If your copy contains the prepared sample slides, start with Node.js and a browser. Building slides afresh also needs TeX and Poppler.
3. In File Explorer, double-click **Launch Presenter Studio.cmd**. A browser tab should show the studio. If you only see a launcher window, copy the full address it prints, paste it into the browser's address bar and press **Enter**. An address beginning with `http://127.0.0.1:` points back to your own computer. If the launcher reports an error, read that message before retrying.
4. In **Workspace**, find *From Samples to Averages*. The slide is the page shown on the presentation side. The script is the text you read to yourself while speaking. Click **Next reveal**, or click outside the script editor and press **Right Arrow**. The arithmetic mean frame shows how one frame can reveal more of its slide in stages while keeping the same script.
5. Follow [the one-screen practice](#practise-on-one-screen) to try the timer, audience window and normal exit.

## Install or check the prerequisites

Start by checking what is already on your computer. **Node.js** runs the studio behind the browser window. **TeX** builds a Beamer slide deck from its source files. **Poppler** supplies two tools the studio uses to turn those compiled pages into slides it can display and to read their text for search. The prepared sample can be viewed before you set up the slide-building tools.

| When | Tools |
| --- | --- |
| Every launch | Windows, its included Windows PowerShell, a current desktop browser and Node.js 20 or later. For a new install, use a currently supported Windows LTS branch. Node 24 LTS was exercised here. |
| First slide build and later rebuilds | A supported engine from a TeX distribution such as TeX Live, the document's packages and fonts, and Poppler's `pdftocairo` and `pdftotext`. An existing Windows TeX Live may provide both Poppler tools. |
| Script maths and language review | Bundled browser fonts, KaTeX, spelling data and local rules. Keep `web/vendor/` with the app. |

Use Windows 11 x64 for the verified workflow. This release has a Windows launcher. Windows 10 x64 and Windows on Arm were not independently verified. It has no supported launcher for macOS or Linux. Display detection depends on browser support and permissions. You can move the Audience View manually when detection is unavailable.

Open **Start**, type **Windows PowerShell**, and choose the matching app. Paste one line at a time into its window and press **Enter** after each line. To open the prepared sample, start with the first command. If you also want to rebuild slides, try the remaining checks. A version number means Windows found that program. A file path from `kpsewhich` means TeX found the named package. If a command is unrecognised, first find out whether the software is already installed. **PATH** is the list of folders Windows searches when it looks for a command.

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

**Beamer** is a way to make slides with LaTeX. A `.tex` file contains the editable instructions for the slides. A PDF is one possible finished result. **Markdown** is plain text with small formatting marks such as `**bold**`. Studio uses it for your speaking script, in a file ending in `.md`.

**Adapt only what is strictly necessary for technical compatibility. Preserve everything else.** Keep the originals byte for byte. Use direct integration or existing configuration first. If technical adaptation is required, use a separate working copy. Keep original themes, layout, typography, maths, spoken wording and formatting. Obtain explicit approval before consequential compromises or replacing a working setup. Use the [migration and validation steps](AI_Setup_and_Migration_Guide.md#migrate-and-check-your-materials) to check the source, rendered slides, script and actual app.

- Use a separate Studio working folder for a different presentation. Keep the complete project under its regular `source/` directory, preserving relative dependencies. A single top-level Beamer main document can keep its `.tex` name. If several qualify, `presentation.tex` is preferred. Keep the sample main out of discovery when you use your own.
- Use a UTF-8 script at `source/script.md`. Each scripted frame can use a `## ` heading and an immediate next-line identity comment pointing to its TeX frame ID or unique frame label. Titles and headings can change independently. Keep existing IDs when retitling or moving a frame. Give independently copied frames and sections fresh IDs.
- pdfLaTeX is the default. To use XeLaTeX or LuaLaTeX, put `% !TeX program = xelatex` or `% !TeX program = lualatex` on its own line in the first 15 lines of the main document. Shell escape is disabled. Compiled PDF, PowerPoint and other non-Beamer decks require a working-copy route such as a Beamer wrapper or reviewed reconstruction. See the [compatibility matrix](AI_Setup_and_Migration_Guide.md#decide-what-can-be-reused).
- Check **Slide build** after the first build. Confirm the file, frame and reveal counts, correct links, visual fidelity and any unmatched content. Leave ambiguous script passages for review.

If your current talk is in PowerPoint, a PDF or a Word document, keep the editable originals and use the [reuse and conversion table](AI_Setup_and_Migration_Guide.md#decide-what-can-be-reused) before copying or converting anything. For example, a slide PDF can supply fixed pages, while speaker notes still need to be brought across and checked against the correct slides.

## Practise on one screen

1. With the sample open, choose **Rehearsal** in the top bar and **Start timer** in the footer. Advance a slide with **Next reveal**. Check that the timer runs and that the speaking script follows its frame.
2. Choose **Workspace** to bring back the top-bar controls, then choose **Present → Open audience window**. Switch between the two browser windows. **Audience View** should show only the slide. Return to the studio and advance another reveal. Check that the audience window follows.
3. Return to the studio and select **Audience synchronised** in the footer. Choose **End presentation → End and blank**. The audience window should turn black. Close that window, then choose **Settings → Exit Application** in the studio. If it asks about an unsaved draft, save it if you want to keep it.

For a projector rehearsal, connect the display, press **Windows key + P**, and choose **Extend**. If you need to identify the screens, open Windows **Settings → System → Display → Identify**. Drag only the audience window by its title bar onto the external display. **Duplicate** shows the same desktop on both screens and can reveal your script. [Microsoft's multiple-display instructions](https://support.microsoft.com/en-us/windows/hardware/display-graphics/how-to-use-multiple-monitors-in-windows)

If you minimise Audience View or switch to another tab, you can keep changing slides in the studio. The timer keeps running. Restore the window or select its tab and give the browser a moment to display the current reveal. It catches up automatically after a temporary interruption. It also restores the completed public marks, their visibility and the **Black screen** setting. Windows and the browser can pause drawing while the window is hidden. If you actually close Audience View, open a new audience window from **Present**.

## Rehearse and present

| To do this | Use this |
| --- | --- |
| Navigate by reveal or logical frame | **Left/Right** for reveals, **Shift + Left/Right** for frames. Use **Show navigator** or **Search** to jump to a slide. |
| View the slide by itself | Press **F** outside the editor. In live slide-only fullscreen, choose **Navigate** to use the left and right edge controls. Press **Esc** to return. |
| Switch between light and dark | Use the moon or sun button next to **Settings** in the main header. The choice is saved in your browser. It changes the Studio interface. Your deck keeps its compiled appearance. |
| Edit or review a script | Choose **Edit** for Markdown and maths with a live preview. Press **Esc** to return to reading and keep your unsaved draft. If a suggestion menu, formatting toolbar or dialog is open, the first **Esc** closes it. Use **Save** or **Ctrl+S** to write the draft and **Review** for overlapping external edits. |
| Prepare private material | Use **Presenter notes** for rehearsal annotations, private notes and pronunciation, and **Q&A** for anticipated questions. Save these separately in their dialogs. |
| Project the talk | Use **Win+P → Extend**, open **Present → Open audience window**, and move only that window to the public screen. Enter fullscreen in Audience View, then return focus to the studio to navigate or annotate. Audience View displays public marks with the slide. The script, preparation and editing controls stay on your laptop. |
| Pause or end projection | Use **Black screen** or **B** in the studio to blank the deck. When finished use **End presentation → End and blank** and disconnect or switch off the projector before closing the black window. |

### Lock the script before presenting

1. Choose the padlock beside **Edit** in the Script Panel header. A closed padlock means editing is locked. You can still read, scroll, copy and search the script. The same lock works while presenting and is remembered in this browser.
2. If you lock while editing, the reader shows your unsaved draft. Choose **Save** to write that draft while keeping the panel locked. External Markdown changes still follow the usual sync rules. Use **Review** if the file and your draft change the same passage.
3. Choose the closed padlock to unlock, then choose **Edit** when you want to resume. Press **Esc** during editing to return to reading with the panel still unlocked.

## Annotate a live slide

1. Choose **Present → Open audience window**, place Audience View on the public display, and return focus to your private slide panel. Choose **Public ink** at the upper left of the slide. The toolbar is also available in private slide-only fullscreen.
   Pick a tool, then click, tap or draw on the slide. That first gesture closes the floating toolbar and uses the selected tool immediately. Clicking another panel also closes the toolbar and carries out the action you clicked. Controls inside the toolbar stay open as you use them.
2. Choose **Laser** and move over the equation to point temporarily. Use **Pen** to write or **Highlighter** to trace a hypothesis with a translucent stroke. Click a swatch or **Custom colour** and adjust **Thickness** where available. For a diagram, choose **Shape**, choose a **Shape type**, then drag. The choices are rectangle, circle, ellipse, line and arrow. To shade a closed shape, check **Fill** and adjust **Opacity**.
3. Choose **Text**, click the slide, type a short label, and choose **Place text** or press **Enter**. Use **Text size** to adjust the size. To change an existing mark, choose **Select** and click the mark. Drag the mark to move it or drag its bottom-right handle to resize. Reopen **Public ink** to use **Edit text** for a selected label, change tool settings or choose **Navigate** to resume ordinary navigation. The closed toolbar shows the active drawing tool.
4. Use **Eraser** on an incorrect mark, then **Undo** to restore it or **Redo** to repeat the removal. Use **Hide ink** to temporarily hide the live marks and **Show ink** to restore them. **Clear slide** removes the current reveal's marks. **Clear session → Clear all marks** clears the whole session. Choose **Keep marks** to cancel.
5. In **Navigate**, advance to the next reveal and return. Your marks are attached to the reveal on which you made them. Close and reopen Audience View during the same live presentation to recover the active slide and its current public marks.

Public slide annotations belong to the current live presentation session. They disappear when the presentation ends or the app closes. They are separate from your deck files and from the saved preparation under **Presenter notes**. Check the external display before you present. [Illustrated walkthrough and presenter–audience comparison](Beamer%20Presenter%20Studio%20-%20User%20Guide.pdf).

## Edit, colour and read a draft

Choose **Edit**, then select a phrase or a complete formula including its delimiters. Open **Text colour** or **Highlight colour**. Pick a swatch or choose **More colours…**. Try #2864BA, rgb(40,100,186) or hsl(215,65%,44%). Check the preview, adjust highlight opacity if needed and choose **Apply**. To remove a highlight, select the passage again and choose **Highlight colour → Default**. Check readability against the current background. The picker remembers recent colours in this browser. Where Consolas is available, a slashed zero helps distinguish 0 from o in ordinary text. Typeset maths and the original slide keep their own fonts.

Click or tap **Live script preview** or anywhere outside the source editor to read your latest draft. An outside control still works on that click. The preview also dismisses the **Public ink** toolbar without changing tools. Scrolling through the preview keeps the editor open. You can also press **Esc** to read. A menu may close first. Choose **Edit** to return or **Save** to keep your work on disk. The padlock prevents further editing until you unlock it. It still lets you save a draft.

## Demonstrate a video or GIF

1. Before presenting, select the slide and open **Media** in the navigator or use **Settings → Media**. Choose a local MP4, WebM or GIF up to 2 GiB. Wait for the preview. Give it a short title and select **After** the desired step under **Position**. Choose **Insert**. You can also place an item first, last, before a step or between two reveals. Both halves of a split frame share their original script.
2. On the new item choose **Edit**, write a private explanation, then **Save**. The text belongs to this item. The studio keeps it separately from the Beamer script. Private notes also stay with the item.
3. When you reach a video, press **Space** or click anywhere in the slide area, including the margins, to play it. Do the same to pause or resume. You can also use **Play** and **Pause**. Drag the slider to jump to a different moment or choose **Restart** to begin again. While you type, Space inserts a space in your text.
4. For sound, choose your projector, speakers or laptop under **Windows Settings → System → Sound → Output**. Choose **Unmute** in the presenter window and adjust the volume. Audience View stays muted to prevent an echo.
5. Pause on a detail and choose **Public ink → Pen** to draw. The toolbar closes as you draw. Choose **More colours…** to change colour. Marks stay in place as the picture moves, so hide or clear them when you finish. Choose **Navigate** to use clicks for playback again. The audience sees the picture and public marks. Your script and controls stay private.
6. **Black Screen** hides the picture and pauses playback. Clear it and choose **Play** to continue. If you minimise Audience View, it catches up automatically when restored.

Leaving a video stops it. Revisiting starts at the beginning, muted. The defaults wait for **Play** and hold the last frame. You can instead choose automatic start, looping or **Next item** at the end. If the browser blocks automatic playback, press **Play**. GIFs animate and loop as encoded. Use **Restart** or choose video for pause, seeking or closer timing between displays.

### Change, move or repair an item

End Presenter Mode and open **Media**. Select the existing **Item**. Rename it, choose another **Position**, adjust playback or choose a replacement file, then **Save item**. If a rebuild removes a reveal or frame, look for **Check position** and confirm the new location. **Remove…** drops the item and its script from the sequence after confirmation. Keep any explanation you need first. The imported file and original remain on disk.

After saving and closing, move the whole studio folder together, including **data/media**. It contains local copies, previews, private scripts, sequence.json and, after a change, the previous version in previous.json. Keep both versions private. Back up the folder before recovering an earlier list. If a file is missing, select that item and replace the file. A file extension alone cannot guarantee playback. Try exporting a separate H.264 MP4 or VP9 WebM from your video editor. Check it in the browser on the presentation computer. The studio never converts the original.

A rehearsal PDF uses a labelled still or placeholder. It cannot play sound or motion. Choose **Navigator groups** for whole entries or **Sequence steps** to count every reveal and media item. Check the private text and optional marks before sharing.

## Export a rehearsal PDF

1. Open **Settings → Export Rehearsal PDF**. Choose the entire presentation, the current frame, or a custom range such as `3-5, 12, 18-21` in a deck of at least 21 frames. For the bundled sample, use `2-4`. A logical frame can have multiple compiled slide pages. Choose compiled pages when you want exact reveals by page number.
2. The default pairs each frame's final reveal with its speaking script on a landscape A4 sheet. Choose first or all overlays for a different reveal sequence. The script appears once per frame, with a reference on later reveals. Use the stacked portrait layout for reading on a narrow screen. Long scripts can continue onto additional PDF pages.
3. Use the saved script or deliberately include the current in-app draft. Exporting a draft leaves the script file as it was. Planned timing, saved private preparation and current committed public ink can be included deliberately. Treat the PDF as private whenever it contains speaking text or private preparation.
4. Open the preview and check the selection and included material. Select **Print / Save PDF** and use the browser's **Save as PDF** destination. In the file dialog, choose a folder and filename, then save. Open the saved `.pdf` in File Explorer to check the result. You can transfer that file to an authorised device and read it with a PDF viewer offline.

Use the print command from the export preview. If the preview is blocked, allow the Studio's local pop-up or try again. Check A4, orientation, margins and **Headers and footers** if the browser overrides the layout. A cancelled print dialog leaves the rehearsal document available to print again. Export uses the desktop browser and the Studio's existing slide and script resources. Compiled SVGs with masks or filters use high-resolution slide images in the print output to preserve their appearance. The speaking script remains selectable. See the [illustrated walkthrough](Beamer%20Presenter%20Studio%20-%20User%20Guide.pdf).

## Rebuild, troubleshoot and move

- **The app will not open.** Run the [version checks](#install-or-check-the-prerequisites) and try the local address the launcher prints. If the prepared slide files are missing, close the studio. Open its folder in File Explorer, click the address bar, type `powershell`, and press **Enter**. Paste `node tools/prepare.mjs` into the PowerShell window and press **Enter**. A successful build prints the frame and page counts. If it fails, read the first error and use [the troubleshooting guide](AI_Setup_and_Migration_Guide.md#when-a-build-or-association-fails).
- **Slides look stale or a build failed.** Open **Slide build** and check the first error, then correct the dependency or source and save. A previous valid revision can stay visible. During a live presentation, choose **Review slide update → Use rebuilt slides** when you are ready to switch.
- **A script is missing.** Check `source/script.md`, its adjacent comment and the frame ID. Restore established references and keep unmatched text. Check **Review** after any overlapping external edit.
- **A projector shows the workspace.** Switch Windows from **Duplicate** to **Extend**, move only the separate audience window, then verify the public screen.
- **A public mark is missing.** Check that Presenter View is live and the audience is showing the same reveal. If the toolbar offers **Show ink**, choose it. If the audience window lost its connection, reopen it from Presenter View. An ended session clears its marks.
- **You need to back up, move or update the studio.** Save script and preparation separately and exit through **Settings → Exit Application**. Let the service release the port and files. Back up all of `source/` and `data/`, including `data/Preparation.json`. To move, take the full folder. Browser preferences and your personal dictionary can depend on the profile, address and installation. Preserve user materials and vendor notices when updating. To share the app, use a clean copy and review sources, notes and generated assets for private material.
- **Windows says the folder is in use.** Exit the studio, close its browser windows and any file you opened from the folder, then try again. Also check File Explorer's preview pane if it is showing a file from that folder. Leave an unfamiliar process alone and ask for help if the folder remains locked.

## Optional AI help

Start with [Choose an AI workflow](AI_Setup_and_Migration_Guide.md#choose-an-ai-workflow), then open [Copy a prompt](AI_Setup_and_Migration_Guide.md#copy-a-prompt). For installation, start with the setup prompt that matches your tool's access. For your own slides or notes, use a migration prompt. The guide explains the bracketed placeholders, such as `[APPLET_DIRECTORY]`, and which files or messages to provide.

If your AI tool can open a local folder, give it only the working folder and check what it can read or change. If you use a web or mobile chat, give it the guide, a sanitised example or the first error message. Expect an assessment or instructions, then carry out and check any local steps yourself. Local file access can still involve processing by an external service. Keep private notes, unpublished work and credentials out of uploads. All ordinary Studio tasks can be done manually without an AI account.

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

Run `node --test` in the application folder. Build and shutdown tests use TeX and Poppler. Check the skipped count. Browser tests need a separate Playwright installation and a compatible browser. Neither Playwright nor npm is needed to launch the app.

See [maintenance and browser checks](docs/MAINTAINING.md) for the test settings. Use a disposable copy for browser tests because some save changes to the script and private notes.

## Third-party notices

Keep the bundled [KaTeX and mathematical font notice](web/vendor/KaTeX-LICENSE.txt), [BBM font notice](web/vendor/BBM-LICENSE.txt), and [SCOWL spelling word list notice](web/vendor/SPELLING-NOTICE.txt) with their corresponding files. The guide embeds TeX Gyre, Latin Modern, American Mathematical Society and BBM fonts in the PDF. Their font packages are available through TeX Live. [TeX Gyre](https://ctan.org/pkg/tex-gyre), [Latin Modern](https://ctan.org/pkg/lm), [AMSFonts](https://ctan.org/pkg/amsfonts), [BBM](https://ctan.org/pkg/bbm).

