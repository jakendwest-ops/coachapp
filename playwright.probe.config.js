// Runs ONLY the git-ignored throwaway probes: any tests/_*.spec.js (one rule, shared with playwright.config.js testIgnore and .gitignore).
//   npx playwright test -c playwright.probe.config.js [tests/_debug-name.spec.js]
// A probe is a scratch file: delete it when done (OneDrive can bring a deleted file back; check `ls tests | grep '^_'` before a release).
const base = require('./playwright.config')
module.exports = { ...base, testIgnore: [], testMatch: '**/_*.spec.js' }
