# Jet Lag Planner

A free phone app that plans your sleep and light around a trip, both going and coming back. No account and no ads, and your trip is stored only on your phone.

**[Open the app](https://abhijeetburle.github.io/jetlag/)**

<img src="docs/demo.gif" width="400" alt="The app on a phone: entering a trip from Mumbai to New York via Dubai, getting a day-by-day plan, the body clock counting down to zero hours left, rebuilding the plan after a delay, and planned and past trips">

## What it does
- Plans sleep, bright light, light to avoid, and your last coffee, both ways
- Works out how many days before you leave to start adjusting, or lets you choose
- Handles up to 3 layovers each way, and plans sleep on the ground if a layover is long enough
- Rebuilds the rest of the plan when a flight changes, starting from where your body clock is now
- Keeps several planned trips, and moves finished ones to your history
- Adjusts light times for early birds and night owls
- Shows home and destination time side by side
- Adds reminders to your phone's calendar
- Works offline, in light and dark themes

Your home city, usual sleep times and theme are in Settings, at the top right.

## Your data
Everything is saved only in your browser, on your device. Clearing the browser's data deletes it, so use **Back up** in Settings to save a copy, and **Restore** to load it again or move it to another phone.

## Put it on your phone
Open the app's address, then:
- iPhone (Safari): Share, Add to Home Screen
- Android (Chrome): menu, Add to Home screen

## How the plan works
The body clock's low point is taken as 3 hours before your usual wake time. Light after it moves the clock earlier (about 1 hour a day), and light before it moves the clock later (about 1.5 hours a day). The app picks the quicker direction.

Early birds reach their low point longer before waking, and night owls closer to waking ([Baehr, Revelle and Eastman, 2000](https://www.personality-project.org/revelle/publications/baehr.revelle.eastman.pdf)). The app uses 3.5 and 2.5 hours for them; the half-hour step is this app's own estimate.

The automatic start is 1 day before for each hour of difference up to 3 hours, then 1 more day for every 3 hours beyond that, up to 7. It's never longer than your stay. This is also the app's own estimate.

These are averages, not a measurement of you, and not medical advice. If you work shifts, have a sleep or mood disorder, or take regular medicine, check with your doctor. Never drive when you're sleepy.

## Working on it
- `app/` is the whole app, with nothing to build. `app/engine.js` makes the plan.
- `npm start` runs it at http://localhost:4173
- `npm test` checks the planning logic
- When you change files in `app/`, bump `CACHE` in `app/sw.js`

### Branches
- `main`: the live app, published on every merge. Protected: it only accepts pull requests from `develop` that pass the tests
- `develop`: finished work waiting for the next release
- `feature/<name>`: one change at a time, branched from `develop` and merged back into it

## Developer
[Abhijeet Burle](https://www.linkedin.com/in/abhijeetburle/)
