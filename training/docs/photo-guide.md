# Taking photos for the page detector

The detector learns from rendered pages. Your photos show it, and us, how real paper, real tables and
a real phone look. The first use is the most valuable one: a test set that no training ever sees.

## What to photograph

Print common documents that belong to nobody: letters, invoices and forms with invented names, tables,
recipes, public leaflets, lined notes, blank sheets. The fictional pages from this project work well.
Vary these, one or two at a time:

- **Paper:** A4, A5, receipts, cards; white, coloured, dark; one page or a small stack.
- **Edges:** flat, curled, folded, dog-eared, torn, crumpled, punched. About a third of the pages should
  have edges that are not clean.
- **Background:** wood, white table, tablecloth, tiles, carpet, a cluttered desk, a page held in the hand.
  White paper on a white table is the hardest case, so take plenty.
- **Light:** window, ceiling lamp, desk lamp from the side, evening, the phone's own shadow, some glare.
- **Position:** straight, turned, tilted, near, far. In about one in five photos, let one or two corners
  leave the picture.
- **In the way:** fingers at an edge, a pen across a corner, another sheet partly underneath.
- **No page:** one in ten photos shows the same place without any document. Include things that look like
  one: a tablet, a book, a tile, a place mat.

Hold the phone as you would when scanning. Use the normal camera app at full resolution, main lens, no
filter, no document mode. A little blur is fine.

## How many

| Goal                                   | Scenes | Photos per scene | Photos       |
| -------------------------------------- | ------ | ---------------- | ------------ |
| A useful start, for testing only       | 25     | about 8          | about 200    |
| A good set, for testing and for tuning | 100    | 10 to 15         | 1000 to 1500 |

Until the good set exists, all photos are used for testing only. Many scenes beat many photos: ten pictures of one table teach little more than three. The start takes an
afternoon, labelling about ten seconds per photo.

## How to sort them

A **scene** is one place in one light. Give each scene its own folder and move all its photos there:

```text
training/data/photos/
  kitchen-table-evening/
  kitchen-table-morning/
  office-desk-cluttered/
```

The check script puts whole scenes into training or test, based on the folder's name. So never spread one
place in the same light over two folders, and do not rename a folder later. If you borrow a second phone,
make new scenes with it; the script reads the phone's model from the photo. With a single phone, we cannot
tell how well the detector works on others, and the reports will say so.

`training/data` is ignored by git. The photos stay on your computer until you decide otherwise.

## What never to photograph

- Real letters, invoices, contracts, medical or tax papers, whether yours or anybody else's.
- Identity cards, passports, bank cards, licence plates, addresses, signatures.
- People, faces, children's drawings with names, family photos on the wall, screens with content.
- Book and magazine pages: they belong to their publishers.

Turn off location in the camera app first. The check script reports photos that still contain a place.

## Labelling

1. Open `training/tools/label.html` in Chrome on your computer. It works offline and sends nothing.
2. Choose **Open a scene folder** and allow it to save there.
3. Click the four corners in any order. The magnifier helps; drag a corner to correct it.
4. Press the right arrow key for the next photo. Each step saves to `labels.json` in the folder.

Where exactly is a corner?

- Folded, torn or rounded: where the two edges **would** meet if the page were whole.
- Covered by a finger: where you know it must be.
- Outside the photo: in the dark border, where the edges would meet.
- Curled edges: at the actual tip of the paper.
- Several pages: only the one you meant to scan. Nothing to scan: press **N**.

In other browsers the page cannot write files. Then press **Save** and move the downloaded `labels.json`
into the scene folder.

## Collecting on the phone

The quick way, for you and for others: open <https://stillscan.syncrea.ch/collect-photos/> on a phone.
It scans a page, shows the corners the detector found, and you correct or confirm them. Nothing is sent.
At the end the page hands over one HTML file with all photos (512 pixels on the long side, about 30 to
60 KB each) and their corners. No other page links to it.

Unpack the files into scene folders, then check them like all others:

```sh
uv run stillscan-training import-photos ~/Downloads/stillscan-photos-*.html
uv run stillscan-training check-photos data/photos
```

- Photos taken within ten minutes of each other become one scene. Importing a file twice, or a later file
  with the same photos, adds only the new ones.
- `labels.json` also keeps what the detector had suggested and with which version. Where the two differ,
  it was wrong, or somebody confirmed too quickly. Look at those.
- Corners outside the photo cannot be set there. For pages that are cut off, use `label.html`.
- **Print can still be read at this size,** names, addresses and amounts included. The rules below apply
  here as well.
- The files hold other people's photos. Like `data`, they never go into the repository.

## Checking

```sh
cd training
uv run stillscan-training check-photos data/photos
```

It lists missing labels, crossed corners, small or duplicate photos and location data, and shows which
scenes are for training and which for testing.
