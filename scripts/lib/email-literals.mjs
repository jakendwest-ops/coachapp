// ONE definition of "an email address" for the database blueprint (supabase/schema.sql), shared by everything that touches it:
//   - scripts/schema-from-catalog.mjs REPLACES every address it finds, anywhere in the generated text;
//   - scripts/check-rls-coverage.mjs REFUSES a file that still holds one;
//   - scripts/schema-review.mjs COUNTS the policies that carry one.
// Until 2026-12-21 each had its own copy of a quote-bound pattern, and a review showed what that cost: an address in a function body, a
// column default or a policy NAME was never replaced, and one inside a literal with a space ('Jake West <j@x.com>') was missed by both
// the generator and the gate. This pattern does not care about quotes at all: any local-part@domain.tld anywhere in the text counts.
//
// KNOWN LIMITS (said out loud, not hidden): an address built at run time ('a' || '@' || 'b.com'), one written as a unicode escape
// (E'\u0040'), and a domain with no dot (x@localhost) are not recognised. None can come out of a catalog capture of ordinary policies.

// The local part may contain a doubled quote ('o''brien@x.com'), so the replacement never leaves half of an address behind. The lookbehind
// makes the scan start only at the start of a run of local-part characters, which keeps it linear on long unbroken text.
const ADDRESS = /(?<![A-Za-z0-9._%+-])(?:[A-Za-z0-9._%+-]|'')+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g

// The only address allowed in the file, and only exactly this one.
export const EMAIL_PLACEHOLDER = 'owner@example.invalid'

// Every address in `text` other than the exact placeholder: [{ match, domain, line }] (line is 1-based).
export function findEmails(text) {
  const found = []
  for (const m of String(text).matchAll(ADDRESS)) {
    if (m[0] === EMAIL_PLACEHOLDER) continue
    found.push({ match: m[0], domain: m[0].slice(m[0].lastIndexOf('@') + 1), line: text.slice(0, m.index).split('\n').length })
  }
  return found
}

// `text` with every address except the exact placeholder replaced by it, and how many were replaced.
export function redactEmails(text) {
  let count = 0
  const out = String(text).replace(ADDRESS, m => { if (m === EMAIL_PLACEHOLDER) return m; count++; return EMAIL_PLACEHOLDER })
  return { text: out, count }
}
