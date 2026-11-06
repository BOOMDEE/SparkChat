ALTER TABLE media
ADD COLUMN upload_state TEXT NOT NULL DEFAULT 'ready'
CHECK(upload_state IN ('uploading','ready'));
