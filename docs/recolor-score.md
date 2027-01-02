# Recoloring score

The score shows how well Hexmix recolors real sites, and whether a change makes it better or worse. It uses saved copies of the pages, so the same build always gets the same numbers.

```bash
node scripts/record-score-pages.mts            # Save the sites. Needs the network, once.
npm run build:extension
node scripts/score-recolor.mts before          # Score the build.
node scripts/score-recolor.mts after github    # Score one site after a change.
```

Each site is recolored with one light and one dark palette, then put back. A site is clean when it passes every check:

| Check | What is counted | Passes at |
| --- | --- | --- |
| Missed pixels | Pixels that are the same under both palettes and still in the site's own colors | 0 |
| Unreadable text | Text with a contrast under 4.5, or under what it had if that was lower. It's measured against the pixels behind the letters. | 0 |
| Lost controls | Buttons, fields and cards that stood out from their surroundings (1.2 or more) and no longer do | 0 |
| Off-palette color | The average distance of all colors from the palette and its blends, in OKLab | 0.02 |
| Damage | Elements that moved, new page errors, and pixels that differ after closing Hexmix | 0 |
| Work | Elements read and styles written. It replaces time, which changes from run to run. | No more than before |

Text is judged as it's seen:

- Behind a dialog, with the dialog and its dark layer taken away. So are controls.
- On a photo, against the photo. It may keep its own color there, but must stay as readable as it was.
- Under a CSS filter, with the filter applied.
- Faded together with its box, with what's behind the box showing through both.
- Drawn with a gradient, by the clearest pixel in its letters.
- With a line through it, without the line.

## What the score can't see

- Words and logos inside a picture. A recolored picture can pass while its own lettering fades away.
- Whether a photo was wrongly recolored, or a picture with a photo in it, like an app's screenshot with a person's face. That counts as fewer missed pixels.

So look at the pictures from `--shots` too, before keeping a change to how pictures are handled.

## What isn't counted

The scorer decides this from the original page. It never asks Hexmix what it skipped. Each result gives the share of the page left out, as `excluded`.

- Video, canvas and embedded pages. What a canvas drew isn't saved with the page.
- Photos. A picture is a photo when its 24 most common colors leave out at least a tenth of it, or when it's a photo on a plain background.
- JPEG pictures, and pictures at least 200 pixels each way in another format made for photos, such as AVIF, even if they have few colors.
- Maps and charts with links laid over their parts (`usemap`), like a weather warning map. Their colors mean something.
- The few photos in `checkedPhotos`, in `scripts/lib/score-sites.mts`, which the rules above take for artwork. A person has looked at each one.
- Pictures that didn't load. The browser draws its own icon there.
- Up to 4 pixels beside a photo in exactly the color the photo ends in, which are part of the photo to anyone looking.
- A single missed pixel that touches no other. Where two recolored shapes meet, one pixel can land on the color it had.
- What lies under a dialog's dark layer, when it does change color once the dialog is taken away.
- Emoji, and the color of text, logos and icons drawn on a photo.
- Black or white text, where neither the palette's text color nor its background color can be read.
- Pixels the page changes by itself. When something differs after closing Hexmix, the page is visited again without it, and only what differs from that visit too is counted.
- Pixels the browser itself draws slightly differently the second time. Both pages are drawn again from nothing, and only what still differs is counted.

## Keeping it repeatable

The network is off, and the browser, window, time zone, clock and random numbers are fixed. The page's clock only moves when the scorer moves it. Every picture and font is loaded first, and the original is measured only once its layout stays the same when the window changes height. Animations are held still while the page is measured. It's used in a window 800 pixels high, and measured in one as tall as the page, up to 5,000 pixels. To check that a site repeats exactly, score it three times:

```bash
node scripts/score-recolor.mts steady --runs=3
```

A site whose runs differ is left out of the total, and the differences are written beside the results.

`npm run test:score` checks the score itself. It breaks Hexmix in one way at a time, such as a button left in its own color, and makes sure the right check fails.

## Using it to improve Hexmix

Fix the cause that affects the most sites. Don't add rules for one site. Keep a change when it makes more sites clean, or misses less on the same number, and no check gets worse.

`scripts/lib/score-sites.mts` also lists held-out sites. Don't look at them while improving Hexmix. Score them with `--held` to see whether a change helps on pages it wasn't made for.

Add `--previews` to score the sample pages on hexmix.dev instead. Start the site first, and set `APP_URL` if it isn't at `http://127.0.0.1:3000`.

Add `--shots` to save pictures of each site. In the `missed` picture, missed pixels are magenta and pixels that aren't counted are gray. The pages and pictures belong to other people, so they stay in `artifacts/`, which Git ignores.
