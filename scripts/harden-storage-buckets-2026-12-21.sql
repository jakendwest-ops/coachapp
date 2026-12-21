-- Puts a file size limit on both storage buckets, and restricts the progress-photos bucket to image files.
-- Changes configuration only: no stored file, no row of the app's data and no policy is touched.
--
-- WHY. The live capture of 2026-12-21 showed neither bucket with a size limit (file_size_limit is NULL on both), and progress-photos with no file-type
-- list at all, so any signed-in account could upload a file of any size and type into either. Jake chose the limits on 2026-12-21: 2 MB for logos and
-- 10 MB, images only, for progress-photos (that feature was removed from the app on 2026-07-12; the bucket and its one old photo remain).
--
-- WHAT IT DOES.
--   1. logos: file_size_limit = 2 MB (2097152 bytes). Its existing list of allowed types (jpeg, png, webp, svg) is NOT changed.
--   2. progress-photos: file_size_limit = 10 MB (10485760 bytes) and allowed_mime_types = jpeg, png, webp, heic, heif (the last two are what an iPhone
--      produces). Any other type is refused at upload.
--   3. The select at the end reads both buckets back. (The editor's "Success. No rows returned." proves nothing about an update.)
--
-- WHAT IT DOES NOT DO. A bucket limit applies to NEW uploads only. Files already stored stay as they are, whatever their size or type.
--
-- SAFE TO RE-RUN: setting a column to the value it already has changes nothing.
--
-- ROLLBACK (puts both buckets back to how they were on 2026-12-21):
--   update storage.buckets set file_size_limit = null where id = 'logos';
--   update storage.buckets set file_size_limit = null, allowed_mime_types = null where id = 'progress-photos';

update storage.buckets
   set file_size_limit = 2097152
 where id = 'logos';

update storage.buckets
   set file_size_limit = 10485760,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
 where id = 'progress-photos';

select id, public, file_size_limit, allowed_mime_types
  from storage.buckets
 where id in ('logos', 'progress-photos')
 order by id;
