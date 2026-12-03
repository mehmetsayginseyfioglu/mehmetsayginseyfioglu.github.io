# mehmetsayginseyfioglu.github.io

Personal research page of Mehmet Saygın Seyfioğlu (Senior Applied Scientist, Amazon), served by
GitHub Pages from this repository at <https://mehmetsayginseyfioglu.github.io/>.

It is one static page: hand-written HTML, one stylesheet and a little vanilla JavaScript. There is no
build step, no framework, nothing to install and no third-party CDN (the font is self-hosted and the
icons are inline SVG). Edit the files, preview locally, then publish everything in one commit
(see [Before you push](#before-you-push)).

## Layout

The page follows the structure of [Wisdom Ikezogwo's site](https://wisdomikezogwo.github.io/),
top to bottom:

1. **Top bar**: only the moon/sun theme toggle (top right).
2. **Header**: the avatar on the left (the photo samples itself out of noise; a "sample" button, the
   timestep readout and a left-to-right denoising slider sit under it), then the name, role, bio,
   status line and an icon row (email, CV, Google Scholar, GitHub, X, LinkedIn).
3. **Research**: one shaded panel of text.
4. **selected publications** on the left, with a 320 px **rail** on the right: news, students
   (Amazon interns, University of Washington), teaching, service. On narrow screens the rail moves
   below the publications.
5. **also**: experience and awards & patents, in two columns.
6. **Footer**.

Files:

```
index.html                       the whole page, one commented block per section
stylesheet.css                   all page styles: fonts, colour variables (light/dark), then one block per section
assets/site.js                   theme toggle, and the avatar outline's slow morph
assets/dz/diffusion-avatar.js    the diffusion avatar component (samples the photo out of Gaussian noise)
assets/dz/diffusion-avatar.css   the component's own CSS; linked before stylesheet.css so the page's rules win
assets/fonts/                    JetBrains Mono woff2 files (latin + latin-ext, weights 400/500/700) and OFL.txt
images/saygin.png                profile photo (400x400; a 600-800 px square export would look sharper)
images/thumbs/<name>.jpg         publication thumbnails, 360x270 JPEG (shown at 104x80)
images/favicon.png               favicon (64x64); images/apple-touch-icon.png (180x180)
images/og.jpg                    social preview (1200x630 JPEG, keep it under 300 KB), referenced by absolute URL
data/saygin_resume.pdf           CV, linked from the icon row
images/*.png (the others)        full-size figures from the previous version of the site; the page no longer
                                 uses them (delete them in a later commit if you like)
```

All paths are relative, and GitHub Pages is case-sensitive: keep file names lower-case and reference
them exactly.

## Editing by hand

Everything lives in `index.html`; each section starts with a comment such as `<!-- HEADER -->` or
`<!-- PUBLICATIONS + RAIL -->`. To add an entry, copy a neighbouring one and change the text.

- **Bio, status line, icons**: the `<!-- HEADER -->` block. **Research**: the `<!-- RESEARCH -->` panel.
- **Publications**: one `<li class="pub">` per paper, newest first.
  - `.t`: the title, linked to the paper. `.a`: authors, with your name in `<b>…</b>` and `*` for equal
    contribution (the "* equal contribution" line under the list explains it).
  - `.v`: the venue. For an Oral or Spotlight, copy the `<span class="badge">…</span>` from an existing
    paper (it includes the small award icon).
  - `.l`: links such as `<a href="…">arxiv</a>`. The brackets around each link come from the CSS.
  - Thumbnail: save `images/thumbs/<name>.jpg` at 360x270 and keep the `width`, `height`,
    `loading="lazy"` and `alt=""` attributes of the `<img class="thumb">`.
- **News**: `<li class="n"><span class="d">Mon YYYY</span> — text</li>`, newest first. Keep about 15
  items; drop the oldest when you add one. One line per item: about 44 characters including the date
  fit the 320 px rail; no trailing period.
- **Students, teaching, service** (rail) and **experience, awards & patents** (also): one
  `<li class="r">` per row; the `<span class="d">` holds the date or label.
- **Colours** are CSS variables at the top of `stylesheet.css`. The dark palette appears twice (the
  `prefers-color-scheme: dark` block and the `:root[data-theme="dark"]` block); keep both identical.
- **Theme**: the page follows the visitor's OS setting until they press the toggle; the choice is then
  stored in `localStorage` under `theme` (`light` or `dark`). Without JavaScript the toggle is hidden,
  since it cannot work.
- **Fonts**: JetBrains Mono (SIL Open Font License, `assets/fonts/OFL.txt`), declared at the top of
  `stylesheet.css`. The two `<link rel="preload">` tags in `<head>` must point at exactly the same files
  as those `url()`s, or browsers download them twice. `.gitattributes` marks `*.woff2` as binary; keep
  that rule.
- **Icons**: an inline SVG sprite at the top of `<body>` (Font Awesome Free 6.5.2 paths, CC BY 4.0). To
  add one, copy the path and `viewBox` of a Font Awesome 6 free icon into a new `<symbol>` and use it as
  `<svg width="20" height="20" viewBox="…" aria-hidden="true"><use href="#i-name"/></svg>`.
- **Browser cache**: GitHub Pages lets browsers reuse a file for up to 10 minutes. The stylesheet is
  linked as `stylesheet.css?v=4`; when a change to `index.html` needs a change to the CSS, bump the
  number (`?v=5`, …) so nobody gets the new page with the old styles. The query string does not change
  which file is served. Do the same for `assets/site.js` or `assets/dz/*` if you ever change them.

### The avatar

- Keep the markup in the header as it is: `.dz-figure` holds `.dz-avatar` (with `data-src` and the
  `<img>`) and `.dz-controls` (the `.dz-play` button, the `.dz-slider` range input and the `.dz-t`
  readout). The controls start `hidden`; the component shows them only once the effect works.
- On first view the photo is sampled out of noise in about 5 s: the photo is a grid of ~15,000
  points that start as a soft Gaussian cloud and flow into place along fixed, smooth paths while their
  colours denoise (`data-mode="particles"`, the default). Then the plain `<img>` remains. "sample" (or a
  click on the photo) runs it again with new noise. The slider runs left to right, from pure noise
  (t = 1000) to the photo (t = 0); the thumb travels right during a run, and dragging sets t directly in
  either direction. Once it settles, the outline finishes its slow pass (below) and then nothing moves.
  With reduced motion there is no automatic run; the slider and the button still work, but the points
  stay in place and only their colours change. Opened from disk (`file://`), it is just the photo.
- `data-mode="pixels"` on `.dz-avatar` brings back the previous look (calm per-pixel noise, sharpening
  coarse to fine), with the same controls.
- `data-srcs="images/a.jpg images/b.jpg"` (same-origin relative paths) makes each "sample" flow fresh
  noise into the next image of the cycle (the photo, a, b, the photo, ...); those images load on the
  first press and are centre-cropped to the avatar's box.
- To change the photo, replace `images/saygin.png` (square, ideally 600-800 px), or point both
  `data-src` and the `<img src>` at the new file.
- Options go on `.dz-avatar` as `data-*` attributes, for example `data-duration="5000"` (ms),
  `data-spacing="2"` (CSS px between points), `data-swirl="50"` (degrees the cloud turns over a run),
  `data-trail="50"` (a faint afterglow in ms; `0` turns it off) and `data-autoplay="false"` (no
  first-view run). The full list and the `dz:*` events are in the header comment of
  `assets/dz/diffusion-avatar.js`.
- The blob outline is the `#amoeba` clip path near the top of `<body>`. It clips the photo and the
  noise canvas. `assets/site.js` morphs it in one slow 32 s pass on load and again after each run
  settles; the pass ends on the base outline (the first and last keyframe), so a page left open does no
  work. Never with reduced motion, and a pass is paused while the avatar samples (`dz:start` until
  `dz:settle`), while it is off screen and while the tab is hidden. Setting `repeatCount="indefinite"` on
  `#amoeba-morph` would loop it forever, but then the avatar repaints every frame while it is on screen.

## Preview locally

From the repository root:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

then open <http://127.0.0.1:8000/>. Opening `index.html` straight from disk mostly works, but browsers
do not let a `file://` page read its own image pixels, so the avatar is only a still photo there. Use
the local server to check it.

## Before you push

GitHub Pages serves exactly what is committed, so every changed, new and deleted file must go up in
the same commit. `git commit -a` and the GitHub web editor skip new files, and this version adds many
(`assets/`, `images/thumbs/`, `images/favicon.png`, `images/apple-touch-icon.png`, `images/og.jpg`).
A push that leaves one out publishes the page without its font, scripts, avatar or thumbnails.

Before running the commands below, open `data/saygin_resume.pdf` (it is linked from the page and is
public once pushed) and make sure it has nothing internal in it: no project code names, no titles of
papers under review, no internal metrics. The CV source lives in Overleaf; after editing it there,
download the PDF and copy it over `data/saygin_resume.pdf`.

From the repository root:

```sh
grep -n 'TODO(owner)' index.html   # must print nothing: resolve each item and delete its comment
                                   # (HTML comments are public in the page source)
git add -A                         # stages new and deleted files too
git status --short                 # review the list: no line may start with ??
git commit -m "Simpler site"       # everything in ONE commit
git push                           # this branch already tracks origin
git status                         # should say: nothing to commit, working tree clean
```

If `git push` is rejected because the copy on GitHub changed, run `git pull --rebase` and push again.

After the Pages build finishes (Actions tab), open <https://mehmetsayginseyfioglu.github.io/> in a
private window: the avatar should sample itself on load, the moon/sun toggle should be at the top right
and the thumbnails should show. <https://mehmetsayginseyfioglu.github.io/assets/site.js> and
<https://mehmetsayginseyfioglu.github.io/images/og.jpg> must load, not 404.

## Analytics

Google Analytics (`G-QD8M9QXJ3S`) is loaded by a small inline script in `<head>` only when
`location.hostname` is `mehmetsayginseyfioglu.github.io`, so local previews are never counted. There are
no other trackers.

## Credits

Layout adapted from [Wisdom Ikezogwo](https://wisdomikezogwo.github.io/)'s site. Font: JetBrains Mono
(SIL OFL 1.1). Icons: Font Awesome Free (CC BY 4.0).
