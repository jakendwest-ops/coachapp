// A long list of independent jobs, dealt out over several computers: `--part 2/4` is the second of four shares. Dealt like cards, so a suite of slow jobs is spread
// over all of them. Every job is in exactly one share. Anything but a clear "k/n" throws: a misread share would leave jobs out and still look green.
export function shareOf (list, part) {
  const m = /^([1-9]\d?)\/([1-9]\d?)$/.exec(String(part))
  const [k, n] = m ? [Number(m[1]), Number(m[2])] : []
  if (!m || k > n) throw new Error(`--part must look like 2/4, not "${part}"`)
  return list.filter((_, i) => i % n === k - 1)
}

/** The jobs these arguments ask for: all of them, or the share after `--part`. */
export const asked = (list, argv) => argv.some(a => a.startsWith('--part')) ? shareOf(list, argv[argv.indexOf('--part') + 1]) : list
