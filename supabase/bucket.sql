-- 専用の新規プロジェクトで実行。ブラウザーには直接の権限を付与しない。
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('site-photos','site-photos',false,307200,array['image/jpeg']);
