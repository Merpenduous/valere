# Starting weights: the rules and where they come from

The first time someone does an exercise, “Find your starting weight” sits above its sets. The numbers live in `src/lib/starting-weight.ts` and the one-rep max math in `src/lib/one-rep-max.ts`. Progress draws its estimated one-rep max with the same math and the same age rule. This is general guidance, not medical advice, and nothing about health is asked or kept.

## Who gets what

| Person | Way there | Starts at |
| --- | --- | --- |
| Under 18, or age unknown | A light set of 8 to 15 clean reps, up or down one small step. No max is worked out. An adult is there | The weight that leaves 2 or 3 clean reps |
| New to lifting, or away for years | A lighter set, stopped with 2 or 3 reps left | 50% of the estimated max |
| Lifting for less than 6 months | The same | 60% |
| 6 months or more | The same, or a real one-rep max test | 70% |
| 65 and up | The same ways, by experience | 10 points less: 40, 50 or 60% |
| A sore knee, back or shoulder this move loads | A lighter set, no max test | 10 points less, never under 40% |

The weight is always rounded down, and is never more than the reps in the plan allow with some to spare.

## Sources

| Number | Source |
| --- | --- |
| New lifters start at 50 to 60% or less, then 60 to 70% for 8 to 12 reps. Novice means no experience, or none for several years; intermediate is about 6 months. | [ACSM position stand, 2009](https://pubmed.ncbi.nlm.nih.gov/19204579/) |
| Healthy adults start at 40 to 60%. | [American Heart Association, 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC11209834) |
| Go up 2 to 10% when 1 or 2 extra reps are there two workouts in a row. | ACSM 2009; the AHA’s “2 for 2” rule |
| For more strength, 80% and up; muscle grows across loads; training to failure isn’t needed; bands count. It updates 2009, and says the older loads may still suit some people as a starting point. | [ACSM position stand, 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823) |
| Older beginners: 10 to 15 reps at a lighter weight, 1 set at first, not to failure. Later 70 to 85%. Frail adults from 20 to 30%. | [NSCA, older adults, 2019](https://www.nsca.com/contentassets/2a4112fb355a4a48853bbafbe070fb8e/resistance_training_for_older_adults__position.1.pdf) |
| Children and teens: light load first, 1 or 2 sets of 10 to 15, up 5 to 10% at a time, a qualified adult there. A max test never without a professional. | [NSCA, youth, 2009](https://dxpprod.nsca.com/globalassets/about/position-statements/position_stand_youth_resistance_training---2009.pdf) |
| No one-rep maxes before the skeleton is mature. | [American Academy of Pediatrics](https://www.healthychildren.org/English/healthy-living/sports/Pages/strength-training.aspx) |
| Share of a max for 1 to 10 and 12 reps. | [NSCA Training Load Chart](https://dxpprod.nsca.com/contentassets/61d813865e264c6e852cadfe247eae52/nsca_training_load_chart.pdf) |
| Estimates get worse with more reps; no more than 10 in the set. | [Reynolds and others, 2006](https://www.unm.edu/~rrobergs/478RMStrengthPrediction.pdf) |
| New lifters guess 4 to 5 reps too few, experienced ones 1 or 2. So an estimate for a new lifter comes out low, not high. | [Steele and others, 2017](https://pmc.ncbi.nlm.nih.gov/articles/PMC5712461/) |
| Max test: 50% for 5 to 10, 70 to 75% for 3 to 5, 85 to 90% for 2 or 3, then singles 5 to 10 lb apart, 2 to 4 minutes’ rest, fewer than five. Not for beginners. | [American Council on Exercise](https://www.acefitness.org/fitness-certifications/ace-answers/exam-preparation-blog/2894/understanding-1-rm-and-predicted-1-rm-assessments/) |
| Steps up while testing: 10 to 20 lb upper body, 30 to 40 lb lower. A set of several reps when there is no spotter. | [HPRC, from the NSCA](https://www.hprc-online.org/articles/one-rep-max-for-strength) |
| Who should ask a doctor first, and the signs to stop. | [ACSM brochure](https://acsm.org/docs/default-source/files-for-resource-library/cpi-who-needs-a-stress-test-before-exercising-brochure.pdf); NSCA older adults |

## Chosen here, not taken from a source

- One number inside each published range: 50, 60 and 70%.
- 10 points off from 65 and for a sore spot, and 40% as the lowest.
- A max test only for adults with 6 months of regular lifting, on barbell and machine lifts, away from sore spots. Dumbbells, kettlebells, bands and small one-joint moves use the lighter set.
- Age comes from a birth year, so 18 counts from the year after.
- “6 months or more” is picked for someone with 40 workouts with weights over at least 26 weeks. It can be changed on the screen.
- Four tries at most, up by no more than half at a time.
- Estimates count the reps left as well as the reps done, up to 12 together.
- 60% at 20 reps and 50% at 30, past the end of the chart.
- The light first weight to try, from a similar lift or the plan.
- Pregnancy and recent surgery are in the doctor line out of caution; no lifting rule for them was looked up.
- Weights a gym is likely to have: 5 lb steps, small dumbbells of 2, 3, 5, 8, 10, 12 and 15 lb, a 45 lb bar.
