# Exercise guide pictures

Every how-to guide in `src/lib/exercise-guides.ts` can carry one picture. The first set, for the starter plan moves, is **drafts**: drawn by `design/exercise_pictures.py` and waiting for a person who lifts to check them in `docs/exercise-pictures-review.md`. A guide with no picture looks exactly as it did before.

## What a picture is

One image with **two frames side by side**: the **start** position on the left, the **finish** position on the right. Same person, same camera angle, same scale in both frames, so the only thing that changes is the movement.

- **Line art.** Clean outlines, flat fills, no shading, no photo texture, no background scene. Only the equipment the move needs.
- **No text at all.** No labels, arrows with words, numbers, captions, logos or watermarks. The written steps carry the words; the picture has to work in any language. A plain arrow showing the direction of travel is fine.
- **One neutral figure.** Plain training clothes, no face detail, no brand marks. Use the same figure style across the whole set.
- **Side or three-quarter view,** whichever shows the working joints best. Do not change the view between the two frames.

## Colours

Use the app's colours and nothing else (`src/constants/theme.ts`):

| Use | Colour |
| --- | --- |
| Outlines, the figure | ink `#0E1A2B` |
| The equipment or the working limb, a direction arrow | blue `#2F5BFF` |
| Background, edge to edge | bg `#F4F6F8` |
| Arms and legs on the far side of the body, the floor line, a shadow on a mat | a light mix of ink and bg |

The picture sits on a `#F4F6F8` box, so a background in that colour has no visible edge. White (`#FFFFFF`) may be used as a fill inside the figure.

## Size and file

- **Canvas 1200 × 600 px (2:1).** The screen draws the picture in a 2:1 box at full width, fitted inside it (`contentFit="contain"`), so any other shape is letterboxed.
- Keep the figure inside the middle 90% of each frame so nothing touches the edge or the centre line.
- **PNG, 8-bit, flattened.** No transparency needed.
- **Budget: 60 KB per picture, 100 KB at most.** Line art in three colours compresses well; run it through an optimiser (for example `oxipng` or `pngquant`). With about 95 guides, the full set should stay under 6 MB of app size.
- **Name:** the guide's title in lower case, words joined by hyphens, in `assets/guides/`. "Goblet squat" is `assets/guides/goblet-squat.png`; "One-arm dumbbell row" is `assets/guides/one-arm-dumbbell-row.png`; "Box or chair squat" is `assets/guides/box-or-chair-squat.png`.

## Adding one

In the guide's entry in `src/lib/exercise-guides.ts`:

```ts
{
  title: 'Goblet squat',
  image: require('../../assets/guides/goblet-squat.png'),
  imageAlt: 'Start: standing tall holding one dumbbell against the chest. Finish: hips sat down between the heels, chest up, heels flat.',
  imageAlsoFor: ['dumbbell goblet squat'],
  // ...
}
```

- The path is written from `src/lib`, not with `@/`: the test runner cannot follow `@/assets`.
- Names find a guide by matching words, so different moves can share one guide's steps. The picture shows only for the guide's own title and the names in `imageAlsoFor`, compared whole. List a name there only when the picture shows exactly that move. "Barbell hip thrust" gets the hip thrust steps but not the dumbbell picture.
- `versions` holds a second picture for a version that looks different, like the box squat holding a dumbbell.

- `image` is a bundled asset, so it works offline. Do not use a web address.
- `imageAlt` is what a screen reader says. Describe both frames in a sentence each, in the same plain words as the steps. Leave it out and the app says "<title>: the start and finish positions."
- `guideFor` passes both through, and `src/app/how-to.tsx` shows the picture above the steps.
- Pictures are part of the app bundle, so a new picture reaches people with the next app update.

## Drawing one from code

`python3 design/exercise_pictures.py goblet-squat` draws one picture again (needs Pillow; no name draws them all). Each move is a small function that says where the hips, feet and hands are. The bones keep their lengths and the joints are worked out from there. `--angles` prints the joint angles, and `--sheet out.png` makes a labelled sheet of the set for a reviewer.

## Review checklist, for every picture

A picture that shows the move wrongly is worse than no picture. Before one is committed, a person who knows the lift checks it against the guide's written steps, and ticks each of these in the pull request:

- [ ] **Start frame** matches the guide's first steps (where the weight is, where the feet are).
- [ ] **Finish frame** matches the end of the movement the steps describe, not a midpoint and not a different variation.
- [ ] **Grip:** hand position, width and palm direction are right for this move, and the same hands hold the same things in both frames.
- [ ] **Stance:** foot width, toe angle and which foot is forward match the steps.
- [ ] **Joint angles:** knees, hips, elbows, shoulders and spine are where the steps and form cues say. Back flat where the guide says flat. Nothing shown at an angle the "Stay safe" lines warn against (locked knees, rounded lower back, flared elbows).
- [ ] **Bar or weight path:** the weight finishes where the steps say, and its path between the frames is the one described (close to the legs, over mid-foot, straight up).
- [ ] **Limb count:** two arms, two legs, five fingers where fingers show, in both frames. No extra, missing or merged limbs, and no equipment passing through the body.
- [ ] **Equipment** is the gear the guide lists, drawn plausibly (plates on both ends of a bar, a bench with legs, a cable that goes to a pulley).
- [ ] **No text, logos or watermarks** anywhere in the image.
- [ ] **Colours** are only ink, blue, bg (and white fill), plus the light far-side mix. **Size** is 1200 × 600 and within the budget. **File name** matches the title.
- [ ] `imageAlt` describes what is actually drawn.

If a picture was drawn or generated by a tool, it gets the same checklist. Generated figures most often go wrong on limb count, grip and joint angles, so look at those first.
