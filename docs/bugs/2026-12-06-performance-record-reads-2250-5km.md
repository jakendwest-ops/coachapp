---
id: 2026-12-06-performance-record-reads-2250-5km
status: fixed-awaiting-jake
priority: low
reported: 2026-12-06
status_detail: "Read 2026-12-06: the row is value 2250, unit '5km', category cardio, logged 2026-07-08, before the unit became a fixed list (min, sec, km, mi). One other legacy row has unit 'Kg'. The form cannot make this any more; the fix is to correct the row, which needs Jake to say what 2250 was. Jake 2026-12-06: 22:50 for 5 km. Correction given to Jake: name 5K SkiErg, 22.83 min (decimal minutes, as his 5K Run rows are stored). Jake ran it 2026-12-06; its RETURNING read back 5K SkiErg, 22.83, min, 2026-07-08. Awaiting Jake on the screen."
closing_conditions: "The row reads as a time or distance a person would write, from the stored data, with a spec."
---

# A SkiErg record reads '2250 5km'

Seen in Jake's screenshot of Progress > Performance: the SkiErg row's best reads '2250 5km' with a PB badge. The row prints value then unit (js/app-progress.js:602), so the stored unit is likely '5km'. Unverified: the row has not been read from the database yet.
