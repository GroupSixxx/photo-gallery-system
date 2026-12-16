-- Migration 0001: Create the 8 approved Photo Gallery System tables,
-- primary keys, foreign keys, unique constraints, and check constraints.

-- 1. profiles (1:1 extension of auth.users; no passwords stored here)
CREATE TABLE public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name VARCHAR(150) NOT NULL DEFAULT '',
    avatar_url TEXT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'user',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_profiles_role CHECK (role IN ('user', 'admin'))
);

-- 2. albums (cover_photo_id FK is added after photos table exists)
CREATE TABLE public.albums (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    title VARCHAR(150) NOT NULL,
    description TEXT NULL,
    category VARCHAR(30) NOT NULL,
    visibility VARCHAR(20) NOT NULL DEFAULT 'private',
    cover_photo_id UUID NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_albums_title_not_blank CHECK (char_length(trim(title)) > 0),
    CONSTRAINT chk_albums_category CHECK (
        category IN ('wedding', 'exhibition', 'friends', 'individual', 'group')
    ),
    CONSTRAINT chk_albums_visibility CHECK (visibility IN ('public', 'private'))
);

-- 3. photos (stores Cloudinary asset references & metadata; controlled deletion via RESTRICT)
CREATE TABLE public.photos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    album_id UUID NOT NULL REFERENCES public.albums(id) ON DELETE RESTRICT,
    uploaded_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    original_public_id VARCHAR(255) NOT NULL,
    original_url TEXT NOT NULL,
    thumbnail_url TEXT NULL,
    resized_url TEXT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_size BIGINT NOT NULL,
    width INTEGER NULL,
    height INTEGER NULL,
    processing_status VARCHAR(20) NOT NULL DEFAULT 'pending',
    processing_error TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_photos_file_size CHECK (file_size >= 0),
    CONSTRAINT chk_photos_width CHECK (width IS NULL OR width > 0),
    CONSTRAINT chk_photos_height CHECK (height IS NULL OR height > 0),
    CONSTRAINT chk_photos_processing_status CHECK (
        processing_status IN ('pending', 'processing', 'completed', 'failed')
    )
);

-- Resolve circular FK: albums.cover_photo_id -> photos.id
ALTER TABLE public.albums
    ADD CONSTRAINT fk_albums_cover_photo
    FOREIGN KEY (cover_photo_id)
    REFERENCES public.photos(id)
    ON DELETE SET NULL;

-- 4. comments
CREATE TABLE public.comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    photo_id UUID NOT NULL REFERENCES public.photos(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_comments_content_not_blank CHECK (char_length(trim(content)) > 0)
);

-- 5. album_shares (stores only hashed share tokens, never raw tokens)
CREATE TABLE public.album_shares (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    album_id UUID NOT NULL REFERENCES public.albums(id) ON DELETE CASCADE,
    created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NULL,
    revoked_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_album_shares_token_hash UNIQUE (token_hash)
);

-- 6. notifications
CREATE TABLE public.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    type VARCHAR(30) NOT NULL,
    message TEXT NOT NULL,
    related_album_id UUID NULL REFERENCES public.albums(id) ON DELETE SET NULL,
    related_photo_id UUID NULL REFERENCES public.photos(id) ON DELETE SET NULL,
    is_read BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_notifications_type_not_blank CHECK (char_length(trim(type)) > 0),
    CONSTRAINT chk_notifications_message_not_blank CHECK (char_length(trim(message)) > 0)
);

-- 7. activity_logs
CREATE TABLE public.activity_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
    album_id UUID NOT NULL REFERENCES public.albums(id) ON DELETE CASCADE,
    photo_id UUID NULL REFERENCES public.photos(id) ON DELETE SET NULL,
    activity_type VARCHAR(30) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_activity_logs_type CHECK (
        activity_type IN ('view', 'download', 'upload', 'share')
    )
);

-- 8. album_members (junction table between profiles and albums; owners are excluded via trigger)
CREATE TABLE public.album_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    album_id UUID NOT NULL REFERENCES public.albums(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    permission VARCHAR(20) NOT NULL,
    invited_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    accepted_at TIMESTAMPTZ NULL,
    CONSTRAINT uq_album_members_album_user UNIQUE (album_id, user_id),
    CONSTRAINT chk_album_members_permission CHECK (
        permission IN ('viewer', 'contributor')
    )
);
