-- Migration 0002: Create performance/foreign-key indexes and data-integrity triggers.

-- ==========================================
-- Indexes (avoiding duplicates of PK/UNIQUE indexes)
-- ==========================================

-- albums
CREATE INDEX idx_albums_owner_id
    ON public.albums (owner_id);

CREATE INDEX idx_albums_visibility_created_at
    ON public.albums (visibility, created_at DESC);

CREATE INDEX idx_albums_category
    ON public.albums (category);

CREATE INDEX idx_albums_cover_photo_id
    ON public.albums (cover_photo_id)
    WHERE cover_photo_id IS NOT NULL;

-- photos
CREATE INDEX idx_photos_album_id_created_at
    ON public.photos (album_id, created_at DESC);

CREATE INDEX idx_photos_uploaded_by
    ON public.photos (uploaded_by);

CREATE INDEX idx_photos_processing_status
    ON public.photos (processing_status)
    WHERE processing_status IN ('pending', 'processing', 'failed');

-- comments
CREATE INDEX idx_comments_photo_id_created_at
    ON public.comments (photo_id, created_at ASC);

CREATE INDEX idx_comments_user_id
    ON public.comments (user_id);

-- album_shares
CREATE INDEX idx_album_shares_album_id
    ON public.album_shares (album_id);

CREATE INDEX idx_album_shares_created_by
    ON public.album_shares (created_by);

-- notifications
CREATE INDEX idx_notifications_user_unread_created_at
    ON public.notifications (user_id, is_read, created_at DESC);

-- activity_logs
CREATE INDEX idx_activity_logs_album_created_at
    ON public.activity_logs (album_id, created_at DESC);

CREATE INDEX idx_activity_logs_user_id
    ON public.activity_logs (user_id)
    WHERE user_id IS NOT NULL;

CREATE INDEX idx_activity_logs_photo_id
    ON public.activity_logs (photo_id)
    WHERE photo_id IS NOT NULL;

CREATE INDEX idx_activity_logs_type_created_at
    ON public.activity_logs (activity_type, created_at DESC);

-- album_members (album_id is covered by uq_album_members_album_user; index reverse user_id lookups)
CREATE INDEX idx_album_members_user_id
    ON public.album_members (user_id, accepted_at);

-- ==========================================
-- Timestamp Maintenance Trigger
-- ==========================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_profiles_set_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_albums_set_updated_at
    BEFORE UPDATE ON public.albums
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_comments_set_updated_at
    BEFORE UPDATE ON public.comments
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ==========================================
-- Auth Profile Creation Trigger
-- ==========================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_full_name VARCHAR(150);
    v_avatar_url TEXT;
BEGIN
    v_full_name := left(
        COALESCE(
            NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
            NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
            'User'
        ),
        150
    );
    v_avatar_url := NULLIF(trim(NEW.raw_user_meta_data ->> 'avatar_url'), '');

    INSERT INTO public.profiles (id, full_name, avatar_url, role)
    VALUES (NEW.id, v_full_name, v_avatar_url, 'user')
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

-- ==========================================
-- Referential Integrity Triggers
-- ==========================================

-- Ensure an album's cover photo always belongs to that exact album.
CREATE OR REPLACE FUNCTION public.validate_album_cover_photo()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.cover_photo_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.photos p
            WHERE p.id = NEW.cover_photo_id
              AND p.album_id = NEW.id
        ) THEN
            RAISE EXCEPTION 'Cover photo % must belong to album %', NEW.cover_photo_id, NEW.id
                USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_albums_validate_cover_photo
    BEFORE INSERT OR UPDATE OF cover_photo_id ON public.albums
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_album_cover_photo();

-- Prevent moving a photo to another album while it is set as the current album's cover_photo_id.
CREATE OR REPLACE FUNCTION public.prevent_moving_cover_photo()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.album_id IS DISTINCT FROM OLD.album_id THEN
        IF EXISTS (
            SELECT 1
            FROM public.albums a
            WHERE a.id = OLD.album_id
              AND a.cover_photo_id = OLD.id
        ) THEN
            RAISE EXCEPTION 'Cannot move photo % while it is the cover photo of album %', OLD.id, OLD.album_id
                USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_photos_prevent_moving_cover_photo
    BEFORE UPDATE OF album_id ON public.photos
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_moving_cover_photo();

-- Prevent duplicating album owners inside album_members.
CREATE OR REPLACE FUNCTION public.prevent_owner_as_member()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.albums a
        WHERE a.id = NEW.album_id
          AND a.owner_id = NEW.user_id
    ) THEN
        RAISE EXCEPTION 'Album owner % cannot be added as a member of album %', NEW.user_id, NEW.album_id
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_album_members_prevent_owner
    BEFORE INSERT OR UPDATE OF album_id, user_id ON public.album_members
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_owner_as_member();

-- Prevent transferring album ownership to an existing album_members row without removing membership first.
CREATE OR REPLACE FUNCTION public.prevent_owner_transfer_to_member()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
        IF EXISTS (
            SELECT 1
            FROM public.album_members m
            WHERE m.album_id = NEW.id
              AND m.user_id = NEW.owner_id
        ) THEN
            RAISE EXCEPTION 'Remove user % from album_members before transferring ownership of album %', NEW.owner_id, NEW.id
                USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_albums_prevent_owner_in_members
    BEFORE UPDATE OF owner_id ON public.albums
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_owner_transfer_to_member();

-- Prevent non-owners from altering album_id, user_id, or permission when accepting an invitation.
CREATE OR REPLACE FUNCTION public.protect_album_member_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_is_owner BOOLEAN;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.albums a
        WHERE a.id = OLD.album_id
          AND a.owner_id = auth.uid()
    ) INTO v_is_owner;

    IF NOT v_is_owner THEN
        IF NEW.album_id IS DISTINCT FROM OLD.album_id
           OR NEW.user_id IS DISTINCT FROM OLD.user_id
           OR NEW.permission IS DISTINCT FROM OLD.permission
           OR NEW.invited_at IS DISTINCT FROM OLD.invited_at THEN
            RAISE EXCEPTION 'Only the album owner can modify membership permissions or assignments'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_album_members_protect_update
    BEFORE UPDATE ON public.album_members
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_album_member_update();
