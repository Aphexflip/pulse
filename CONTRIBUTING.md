# Contributing

Thanks for helping. Pulse is small on purpose: plain JavaScript, no build step.

## Set up

```
npm install
npm test
npm start
```

`pulse --replay demo/sample-session.jsonl` shows the dashboard without using Claude.

## Before you open a pull request

- `npm test` passes. Add a test for what you change: the rules live in `*-model.js` and `server/*.mjs` so they can be tested without a browser.
- Never show a number or a fact Pulse cannot actually see. Label estimates, and say when there is no reading.
- Page text goes in through `textContent`, never as HTML.
- No new outside connections or AI calls without saying so in the README's safety model.
- Do not put real prompts, file paths or account details in tests, recordings or screenshots.
