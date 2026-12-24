/** How the homepage's scroll maps to its story, from 0 to 1. Lengths are in hundredths of the screen's height. */
const pace = 540, perChange = 72;
/** The part of the story in which the palettes change. */
export const changing = [0.29, 0.65] as const;

export function layerTour(palettes: number) {
  const changes = palettes - 1, start = changing[0] * pace, middle = changes * perChange, extra = middle - (changing[1] - changing[0]) * pace;
  const step = (changing[1] - changing[0] - 0.03) / changes;
  return {
    changes,
    /** How far the page scrolls until the finished site has landed and its toolbar has arrived. */
    travel: pace + extra,
    /** How far it scrolls after that, while the site comes apart again into its code. */
    ending: 150,
    /** Where in the story a change starts, and how much of the story it may take. */
    change: (index: number) => changing[0] + index * step, step,
    storyAt: (travelled: number) => travelled < start ? travelled / pace : travelled < start + middle ? changing[0] + (travelled - start) / middle * (changing[1] - changing[0]) : Math.min(1, (travelled - extra) / pace),
    travelledAt: (story: number) => story < changing[0] ? story * pace : story < changing[1] ? start + (story - changing[0]) / (changing[1] - changing[0]) * middle : story * pace + extra,
  };
}
