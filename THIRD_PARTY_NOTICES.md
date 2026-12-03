# Licensing and third-party notices

## Original project

The original application, documentation and sample materials have no confirmed project-level licence. Obtain the rights holder’s approval of the project licence before publication. The third-party notices below apply to their respective components.

## Included components

| Component | Files and notices | Upstream |
| --- | --- | --- |
| KaTeX 0.18.10 and the associated webfonts | `web/vendor/katex.js`, `web/vendor/katex.css` and `web/vendor/fonts/KaTeX_*.woff2`. Preserve the [bundled MIT and constituent notices](web/vendor/KaTeX-LICENSE.txt). | [KaTeX licence at v0.18.10](https://github.com/KaTeX/KaTeX/blob/v0.18.10/LICENSE) |
| BBM fonts | `web/vendor/fonts/bbm*.woff2` and BBM glyphs embedded in the guide. Preserve the [bundled BBM notice](web/vendor/BBM-LICENSE.txt). | [BBM source and redistribution terms](https://ctan.org/tex-archive/fonts/cm/bbm) |
| English spelling vocabulary | `web/vendor/spelling-words.txt` and the [bundled SCOWL attribution and constituent terms](web/vendor/SPELLING-NOTICE.txt). All 163,004 entries occur in the Debian `wamerican-large` 2020.12.07-2 list after lowercasing and ASCII normalization. The bundled notice matches that package's copyright file. The original selection of the subset has no recorded recipe. | [Debian package](https://packages.debian.org/bookworm/wamerican-large) and [SCOWL copyright record](https://sources.debian.org/src/scowl/2020.12.07-2/Copyright) |
| Typefaces embedded in the PDF guide | TeX Gyre Heros and Pagella, Latin Modern Mono, and Computer Modern and AMS symbols. The PDF embeds font subsets. | [TeX Gyre](https://ctan.org/pkg/tex-gyre), [Latin Modern](https://ctan.org/pkg/lm), [AMSFonts](https://ctan.org/pkg/amsfonts) |

The guide screenshots show the neutral sample. The Windows launcher, authored interface icons and standalone sample are part of the original project materials. Node.js, a desktop browser, TeX and Poppler are host prerequisites. Playwright is optional for maintainers. See the [README](README.md) for what each workflow requires.
