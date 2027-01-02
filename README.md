# Jet Lag Planner

A free, installable web app. No account, no server, no tracking: the trip is stored only on your phone.

- `app/` is the whole app. Upload this folder to any static host with HTTPS.
- `npm start` runs it at http://localhost:4173
- `npm test` checks the scheduling logic

When you change files in `app/`, bump `CACHE` in `app/sw.js`.

## Put it on your phone
Open the hosted address, then:
- iPhone (Safari): Share, Add to Home Screen
- Android (Chrome): menu, Add to Home screen

## How the plan works (`app/engine.js`)
The body clock's low point is taken as 3 hours before usual wake time. Light after it moves the clock earlier (about 1 h a day); light before it moves it later (about 1.5 h a day). The app picks the quicker direction. These are population averages, not a personal measurement.

## Branches
- `main`: the live app, published to https://abhijeetburle.github.io/jetlag/ on every merge. Protected: it only accepts pull requests from `develop` that pass the tests
- `develop`: finished work waiting for the next release
- `feature/<name>`: one change at a time, branched from `develop` and merged back into it
