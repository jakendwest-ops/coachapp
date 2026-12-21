// Deliberate breakages of scripts/harden-storage-buckets-2026-12-21.sql. run-mutations.mjs applies each one and requires the verifier to FAIL.
export const MUTATIONS = {
  m1: { why: 'the logos size limit is gone',
        pairs: [['   set file_size_limit = 2097152\n where id = \'logos\';', '   set file_size_limit = file_size_limit\n where id = \'logos\';']] },
  m2: { why: 'the logos limit is 20 MB, not 2 MB',
        pairs: [['set file_size_limit = 2097152', 'set file_size_limit = 20971520']] },
  m3: { why: 'the progress-photos size limit is gone',
        pairs: [['   set file_size_limit = 10485760,\n', '   set ']] },
  m4: { why: 'progress-photos accepts any type again (the allowed list is not set)',
        pairs: [[',\n       allowed_mime_types = array[\'image/jpeg\', \'image/png\', \'image/webp\', \'image/heic\', \'image/heif\']', '']] },
  m5: { why: 'iPhone photos (heic, heif) are left out of the allowed list',
        pairs: [[', \'image/heic\', \'image/heif\'', '']] },
  m6: { why: 'the logos update has no WHERE, so it caps EVERY bucket at 2 MB',
        pairs: [['   set file_size_limit = 2097152\n where id = \'logos\';', '   set file_size_limit = 2097152;']] },
  m7: { why: 'the logos update also wipes the logos allowed-type list',
        pairs: [['   set file_size_limit = 2097152\n where id = \'logos\';', '   set file_size_limit = 2097152, allowed_mime_types = null\n where id = \'logos\';']] },
  m8: { why: 'the closing read-back no longer reads the two buckets',
        pairs: [[' where id in (\'logos\', \'progress-photos\')\n', ' where id = \'nothing\'\n']] },
}
