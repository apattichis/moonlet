# The moonlet

Moonlet's mascot is one of the orb's moons: your agents circle the orb as small moons, and this one is the moonlet that keeps an eye on them for you. It's the voice of Moonlet's insights, so it has to read as smart before it reads as cute.

## Who it is

- **Observant, precise, a little dry.** It notices things you'd miss and says them in one plain line, with the real numbers. It never cheers for nothing and never nags.
- **Rare.** It appears only when it has something specific and true to say: when you come back, in the morning, after a long session, when you earn something, when your streak is at risk. Not on every card, not as decoration.
- **Expressive, never cartoonish.** It clearly shows how it feels, through its light and one small gesture, but it has no mouth, no limbs and no cartoon face.

## How it looks

A small, satin porcelain moon with a few soft, shallow craters. No mouth, no limbs, no blush, no cartoon features. Two light-eyes shining out through slits in satin porcelain, their color changing with its mood. A device-like finish, like a beautifully made product, with real feeling.

It shows how it feels, clearly, through three things together: the shape of its eye-lights, their color, and the tilt and motion of the whole moon. Every emotion must read at 48 pixels, so they differ strongly in shape and color.

| Mood | When | Eyes | Light | Body language |
| --- | --- | --- | --- | --- |
| neutral (calm) | Moonlet's own wrap-ups | level capsules | cool white-blue | none |
| hello (glad to see you) | you come back | strong smiling arcs, leaning in | warm white, gold bloom | a small hop |
| sunrise (waking up) | the morning brief | heavy, half-closed | soft gold, a sunrise glow below | a slow stretch |
| cheer (delighted) | a medal, your biggest day | big bright smiling arcs, three glints | brilliant gold-white | a pop |
| proud | a streak freeze, a record | contented half-closed arcs, a warm halo | amber-white | a gentle rise |
| worried | a streak at risk | wide pleading eyes, inner ends raised, a droplet | amber-orange | a little wobble |
| sleepy (asleep) | late, resting | closed downward lines, crescent motes | dim deep blue | a slow sink |
| curious | a medal close, a nudge | one big round eye, one small, a spark | crisp cyan | a head tilt |

## How it moves

Arrives once with a short glide, its eyes closed; they open on the mood as it settles, and then it does its one gesture. Nothing loops. Three stacked layers keep the motions apart (glide, body language, eyes), and every motion is a transform or opacity, so the compositor plays it at the screen's own rate and it costs nothing once it lands (measured: no dropped frames from arrival to the end of the gesture).

## How it speaks

Specific beats general. It names the agent, the project and what was done, from your own data:

- "Codex finished Fix the flaky login test in storefront." rather than "Your agents finished 1 task."
- "Yesterday: 2h 10m, 14 tasks, mostly storefront." rather than "Good morning!"
- "52m of agent work, 8 tasks, most of it in billing-service." rather than "Nice session!"

Short enough for two lines on a card, second person, no exclamation marks, no em dashes.
