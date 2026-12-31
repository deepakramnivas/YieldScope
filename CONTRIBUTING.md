# Contributing

Thank you for helping. Bug reports, sample file formats and code are all welcome.

## Report a problem

Open an issue with the CSV header row, a few rows that show the problem, and what you expected. Remove plant names and anything confidential first. Never post an employer's or client's data without permission.

## Change the code

1. Fork the repository and create a branch.
2. Run `npm start` for the page and `npm test` for the tests. There is nothing to install.
3. Keep `src/engine/` free of browser code, and keep the project free of runtime dependencies.
4. Open a pull request that says what changed and why.

A change to a formula or threshold needs a test with a result worked out by hand, plus an update to `docs/METHODOLOGY.md`. To add a new detector, plant the fault in `src/engine/demo.js`; the tests then check that it is found.
